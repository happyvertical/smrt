import {
  type AppDefinition,
  builtInFields,
  type FieldDef,
  visible,
} from './definition.ts';
import { AppError } from './errors.ts';
import { slugFor } from './permissions.ts';
import { type EnginePrincipal, holds } from './principal.ts';
import {
  displayRecordLabel,
  isRecordSearchField,
  parseRecordLink,
  RECORD_SEARCH_PAGE_SIZE,
  RECORD_SEARCH_QUERY_LENGTH,
  type RecordSearchInput,
  type RecordSearchResult,
  recordDateField,
  recordLabelFields,
  type SearchRecord,
} from './record-search-contract.ts';

import {
  ISSUED_DOCUMENT_STATUS,
  issuedStatusField,
} from './transaction-document.ts';

const BATCH = 128;
const TIME_BUDGET_MS = 5_000;
const RANK_BUDGET_BYTES = 24 * 1024 * 1024;
const MAX_MATCHES = 100_000;

const fold = (value: string) => value.normalize('NFC').toLowerCase();
const POSTGRES_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type SearchWhere = Record<string, string | string[] | number>;

interface SearchContext {
  def: AppDefinition;
  project: (
    model: string,
    select: string[],
    where: SearchWhere,
    limit: number,
  ) => Promise<SearchRecord[]>;
  tenantId: string | null;
  principal: EnginePrincipal;
  hydrate: (model: string, ids: string[]) => Promise<SearchRecord[]>;
}

function timestamp(value: unknown): number {
  return value instanceof Date
    ? value.getTime()
    : Date.parse(String(value ?? ''));
}

function newestFirst(left: unknown, right: unknown): number {
  const a = timestamp(left);
  const b = timestamp(right);
  if (!Number.isFinite(a)) return Number.isFinite(b) ? 1 : 0;
  return Number.isFinite(b) ? b - a : -1;
}

function compareValues(
  field: FieldDef,
  left: unknown,
  right: unknown,
  collator: Intl.Collator,
): number {
  if (left == null || right == null)
    return left == null ? (right == null ? 0 : -1) : 1;
  if (typeof left === 'number' && typeof right === 'number')
    return left - right;
  switch (field.type) {
    case 'date': {
      const a = timestamp(left);
      const b = timestamp(right);
      if (Number.isFinite(a) && Number.isFinite(b)) return a - b;
      break;
    }
    case 'boolean':
      return (
        Number(left === true || left === 1) -
        Number(right === true || right === 1)
      );
  }
  return collator.compare(String(left), String(right));
}

/** Use the same caller-bound handle for projected scans, labels and page hydration. */
export async function searchModelRecords(
  { def, project, tenantId, principal, hydrate }: SearchContext,
  model: string,
  input: RecordSearchInput,
): Promise<RecordSearchResult> {
  const started = performance.now();
  let rankBudget = RANK_BUDGET_BYTES;
  const checkBudget = () => {
    if (performance.now() - started > TIME_BUDGET_MS || rankBudget < 0)
      throw new AppError(
        'Record search could not finish within its resource limit.',
      );
  };

  const md = Object.hasOwn(def.models, model) ? def.models[model] : undefined;
  if (!md || md.extends)
    throw new AppError('Search requires an app-owned model.');
  const fields = visible(md.fields);
  if (
    !input ||
    typeof input.field !== 'string' ||
    !Object.hasOwn(fields, input.field) ||
    !isRecordSearchField(fields[input.field])
  )
    throw new AppError('Unknown searchable field.');
  if (
    typeof input.query !== 'string' ||
    input.query.length > RECORD_SEARCH_QUERY_LENGTH ||
    !input.query.trim()
  )
    throw new AppError('Invalid record search query.');
  if (!Number.isSafeInteger(input.page) || input.page < 1)
    throw new AppError('Invalid record search page.');

  const sort = input.sort;
  const sortField =
    sort && typeof sort.field === 'string' && Object.hasOwn(fields, sort.field)
      ? fields[sort.field]
      : undefined;
  if (
    sort &&
    (!sortField ||
      sortField.type === 'json' ||
      !['asc', 'desc'].includes(sort.direction))
  )
    throw new AppError('Unknown record search sort.');
  const where = input.where;
  const link = where && parseRecordLink(`${where.field}:${where.id}`, fields);
  if (where && (!link || where.field !== link.field || where.id !== link.id))
    throw new AppError('Unknown record search relationship.');

  const collator = new Intl.Collator(input.locale ?? 'en');
  const field = fields[input.field];
  const scope: SearchWhere = tenantId === null ? {} : { tenantId };
  const filters: SearchWhere = { ...scope };
  if (link) {
    // Hosted references have UUID storage. A stale/missing legacy URL id has
    // no matches, just as the existing literal relationship filter would.
    if (tenantId !== null && !POSTGRES_ID.test(link.id))
      return { rows: [], references: {}, total: 0, page: 1 };
    filters[link.field] = link.id;
  }
  if (field.type === 'integer') {
    const value = Number(input.query);
    if (!/^[+-]?\d+$/.test(input.query) || !Number.isSafeInteger(value))
      throw new AppError('Search requires a whole number.');
    filters[input.field] = value;
  }
  if (field.type === 'choice') {
    const officialStatus =
      input.query === ISSUED_DOCUMENT_STATUS &&
      input.field === issuedStatusField(def, model);
    if (!officialStatus && !field.choices?.includes(input.query))
      throw new AppError('Search requires a listed choice.');
    filters[input.field] = input.query;
  }

  const date = recordDateField(fields);
  const keys = new Set([
    ...(field.type === 'text' ? [input.field] : []),
    ...(date ? [date] : []),
    ...(sort ? [sort.field] : []),
  ]);
  const select = ['id', 'created_at', ...keys];

  async function referenceRows(
    target: string,
    ids: string[],
  ): Promise<SearchRecord[]> {
    if (!ids.length || !Object.hasOwn(def.models, target)) return [];
    if (
      principal.kind !== 'system' &&
      !holds(principal, slugFor(def, target, 'list'))
    )
      return [];
    const targetModel = def.models[target];
    const labels = recordLabelFields({
      ...builtInFields(target, targetModel),
      ...visible(targetModel.fields),
    });
    return project(
      target,
      ['id', ...labels],
      { ...scope, id: ids },
      ids.length,
    );
  }

  const matches: SearchRecord[] = [];
  const needle = fold(input.query);
  let cursor: string | undefined;
  while (true) {
    checkBudget();
    const where = cursor ? { ...filters, 'id >': cursor } : filters;
    const records = await project(model, select, where, BATCH);
    for (const record of records) {
      const value = record[input.field];
      if (
        field.type === 'text' &&
        (typeof value !== 'string' || !fold(value).includes(needle))
      )
        continue;
      const projected: SearchRecord = {
        id: record.id,
        created_at: record.created_at,
      };
      if (date) projected[date] = record[date];
      if (sort) projected[sort.field] = record[sort.field];
      rankBudget -=
        224 +
        Object.values(projected).reduce<number>(
          (size, value) =>
            size + (typeof value === 'string' ? value.length * 2 : 0),
          0,
        );
      matches.push(projected);
      if (matches.length > MAX_MATCHES)
        throw new AppError(
          'Record search matched too many records. Enter a narrower query.',
        );
      checkBudget();
    }
    if (!records.length) break;
    const next = records[records.length - 1].id;
    if (typeof next !== 'string' || !next || next === cursor)
      throw new AppError('Record search could not advance the scan.');
    cursor = next;
  }

  const labels = new Map<string, string>();
  if (sort && sortField?.type === 'reference' && sortField.ref) {
    const target = sortField.ref;
    const targetModel = Object.hasOwn(def.models, target)
      ? def.models[target]
      : undefined;
    const targetFields = targetModel
      ? {
          ...builtInFields(target, targetModel),
          ...visible(targetModel.fields),
        }
      : {};
    const ids = [
      ...new Set(
        matches
          .map((row) => row[sort.field])
          .filter(
            (id): id is string => typeof id === 'string' && id.length > 0,
          ),
      ),
    ];
    for (let i = 0; i < ids.length; i += BATCH) {
      checkBudget();
      for (const row of await referenceRows(target, ids.slice(i, i + BATCH))) {
        const label = displayRecordLabel(
          targetFields,
          row,
          targetModel?.titleField,
        );
        rankBudget -= 96 + label.length * 2;
        checkBudget();
        labels.set(row.id, label);
      }
    }
  }

  const direction = sort?.direction === 'desc' ? -1 : 1;
  matches.sort((a, b) => {
    if (sort && sortField) {
      const x = a[sort.field];
      const y = b[sort.field];
      const compared = compareValues(
        sortField,
        sortField.type === 'reference' && typeof x === 'string'
          ? (labels.get(x) ?? x)
          : x,
        sortField.type === 'reference' && typeof y === 'string'
          ? (labels.get(y) ?? y)
          : y,
        collator,
      );
      if (compared) return direction * compared;
    }
    return (
      (date ? newestFirst(a[date], b[date]) : 0) ||
      newestFirst(a.created_at, b.created_at) ||
      (a.id === b.id ? 0 : a.id < b.id ? -1 : 1)
    );
  });
  checkBudget();
  const total = matches.length;
  const page = Math.min(
    input.page,
    Math.max(1, Math.ceil(total / RECORD_SEARCH_PAGE_SIZE)),
  );
  const start = (page - 1) * RECORD_SEARCH_PAGE_SIZE;
  const ids = matches
    .slice(start, start + RECORD_SEARCH_PAGE_SIZE)
    .map((row) => row.id);
  const hydrated = new Map(
    (await hydrate(model, ids)).map((row) => [row.id, row]),
  );
  const rows = ids.map((id) => {
    const row = hydrated.get(id);
    if (!row)
      throw new AppError(
        'The matching records changed during search. Try again.',
      );
    return row;
  });

  const refs = new Map<string, Set<string>>();
  for (const [name, field] of Object.entries(fields)) {
    if (field.type !== 'reference' || !field.ref) continue;
    const ids = refs.get(field.ref) ?? new Set<string>();
    for (const row of rows)
      if (typeof row[name] === 'string' && row[name])
        ids.add(row[name] as string);
    refs.set(field.ref, ids);
  }
  const references: [string, SearchRecord[]][] = [];
  for (const [target, ids] of refs) {
    const idsToRead = [...ids];
    const targetRows: SearchRecord[] = [];
    for (let i = 0; i < idsToRead.length; i += BATCH) {
      checkBudget();
      targetRows.push(
        ...(await referenceRows(target, idsToRead.slice(i, i + BATCH))),
      );
    }
    references.push([target, targetRows]);
  }
  checkBudget();
  return { rows, references: Object.fromEntries(references), total, page };
}
