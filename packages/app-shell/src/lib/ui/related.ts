import type { AppDefinition } from '../../engine/definition.ts';
import {
  WORKBOOK_LOOKUP,
  WORKBOOK_ROW,
} from '../../engine/import-bookkeeping.ts';
import { parseRecordLink } from '../../engine/record-search-contract.ts';
// Related records on a record page: the reverse of link (reference) fields.
// Pure helpers; the shell route and the components only call these.
import { type Column, mainDateField, referencedModels } from './columns.ts';
import { fieldLabel } from './fields.ts';
import { modelHref } from './menu.ts';
import type { Description, ModelInfo, RecordRow } from './types.ts';

/** One reverse relation: `model.field` points at the record's model. */
export interface Relation {
  /** `Model.field`, unique and stable. */
  key: string;
  model: string;
  field: string;
  /** The related model's label. */
  modelLabel: string;
  /** The link field's label. */
  fieldLabel: string;
  /** The model label, plus the field label only when two fields clash. */
  tabLabel: string;
}

/** Most tabs shown before the rest move under "More". */
export const MAX_TABS = 4;
/** Rows a tab shows. */
export const TAB_ROWS = 8;
/** Columns a tab shows. */
export const TAB_COLUMNS = 4;
/** Most rows the records route scans to filter by a link. */
export const FILTER_SCAN_LIMIT = 1000;

/**
 * Every visible link field of a model that points at `target`, in model then
 * field order. One level only: callers never ask for the relations of a
 * related record.
 */
export function reverseRelations(
  models: Record<string, ModelInfo>,
  target: string,
): Relation[] {
  const found: Omit<Relation, 'tabLabel'>[] = [];
  for (const [model, info] of Object.entries(models)) {
    for (const [field, def] of Object.entries(info.fields)) {
      if (def.type !== 'reference' || def.ref !== target || def.hidden)
        continue;
      found.push({
        key: `${model}.${field}`,
        model,
        field,
        modelLabel: info.label,
        fieldLabel: fieldLabel(field, def),
      });
    }
  }
  const perModel = new Map<string, number>();
  for (const r of found)
    perModel.set(r.model, (perModel.get(r.model) ?? 0) + 1);
  return found.map((r) => ({
    ...r,
    tabLabel:
      (perModel.get(r.model) ?? 0) > 1
        ? `${r.modelLabel} (${r.fieldLabel})`
        : r.modelLabel,
  }));
}

export interface Counted {
  key: string;
  count: number;
}

/**
 * Tabs by count (highest first, then declared order), at most `max`;
 * relations with no records and the overflow go under "More".
 */
export function arrangeTabs(
  items: Counted[],
  max = MAX_TABS,
): { tabs: string[]; more: string[] } {
  const filled = items
    .map((item, order) => ({ ...item, order }))
    .filter((i) => i.count > 0)
    .sort((a, b) => b.count - a.count || a.order - b.order);
  const tabs = filled.slice(0, Math.max(0, max)).map((i) => i.key);
  const shown = new Set(tabs);
  return {
    tabs,
    more: items.map((i) => i.key).filter((k) => !shown.has(k)),
  };
}

/**
 * A few useful columns for a related table: the record's own name first (it
 * is the link to the record), then its date, amounts and state (choice
 * fields), then the rest in declared order. Never the link back to the record
 * the table is shown on (every row would repeat it), hidden or json fields.
 * Columns keep declared order, the name first.
 */
export function relatedColumns(
  info: Pick<ModelInfo, 'fields'>,
  backField: string,
  max = TAB_COLUMNS,
): Column[] {
  const all = Object.entries(info.fields)
    .filter(
      ([name, def]) => name !== backField && !def.hidden && def.type !== 'json',
    )
    .map(([name, def], order) => ({
      name,
      label: fieldLabel(name, def),
      def,
      order,
    }));
  const title = all.find((c) => c.def.type === 'text') ?? all[0];
  const date = mainDateField(info);
  const rank = (c: (typeof all)[number]) =>
    c === title
      ? 0
      : c.name === date
        ? 1
        : c.def.type === 'money'
          ? 2
          : c.def.type === 'choice'
            ? 3
            : c.def.type === 'reference'
              ? 5
              : 4;
  return [...all]
    .sort((a, b) => rank(a) - rank(b) || a.order - b.order)
    .slice(0, Math.max(0, max))
    .sort((a, b) => (a === title ? -1 : b === title ? 1 : a.order - b.order))
    .map(({ name, label, def }) => ({ name, label, def }));
}

export function saleItemRelation(
  posting: Description['salePosting'],
  target: string,
  relation: Pick<Relation, 'model' | 'field'>,
) {
  return posting?.sale.model === target &&
    posting.line.model === relation.model &&
    posting.line.sale === relation.field
    ? posting.line
    : undefined;
}

export function relatedColumnsFor(
  description: Pick<Description, 'models' | 'salePosting' | 'transactions'>,
  target: string,
  relation: Pick<Relation, 'model' | 'field'>,
): Column[] {
  const info = description.models[relation.model];
  const columns = relatedColumns(info, relation.field);
  const line = saleItemRelation(description.salePosting, target, relation);
  if (!line) {
    const reference = relatedDocumentReference(description, relation);
    const def = reference ? info.fields[reference] : undefined;
    return reference && def
      ? [
          { name: reference, label: fieldLabel(reference, def), def },
          ...columns.filter(({ name }) => name !== reference),
        ].slice(0, TAB_COLUMNS)
      : columns;
  }
  // A sale item is identified by its product. Ancillary sheet text (such as
  // a unit of measure) should not displace it or the amounts.
  const primary = [line.product, line.quantity, line.unitPrice].flatMap(
    (name) => {
      const def = info.fields[name];
      return def && !def.hidden
        ? [{ name, label: fieldLabel(name, def), def }]
        : [];
    },
  );
  const names = new Set(primary.map(({ name }) => name));
  const rest = columns.filter(({ name }) => !names.has(name));
  return [
    ...primary,
    ...rest.filter(({ def }) => def.type === 'money'),
    ...rest.filter(({ def }) => def.type !== 'money'),
  ].slice(0, TAB_COLUMNS);
}

/** The authoring definition carries private provenance fields. Return only
 * readable model names, never expose those fields through the record page. */
export function internalWorkbookSources(
  definition: Pick<AppDefinition, 'experience' | 'models'>,
  readable: Readonly<Record<string, unknown>>,
): string[] {
  return (definition.experience?.navigation ?? []).flatMap((entry) => {
    if (
      entry.visible ||
      !entry.internal ||
      !Object.hasOwn(readable, entry.model)
    )
      return [];
    const fields = definition.models[entry.model]?.fields;
    return fields?.[WORKBOOK_ROW]?.hidden && fields?.[WORKBOOK_LOOKUP]?.hidden
      ? [entry.model]
      : [];
  });
}

export function relatedDocumentReference(
  description: Pick<Description, 'models' | 'transactions'>,
  relation: Pick<Relation, 'model' | 'field'>,
) {
  const document = description.transactions?.find(
    ({ model, kind }) =>
      model === relation.model &&
      (kind === 'invoice' || kind === 'purchase-order'),
  );
  const field = document?.header.reference;
  const def = field
    ? description.models[relation.model]?.fields[field]
    : undefined;
  return field && field !== relation.field && def && !def.hidden
    ? field
    : undefined;
}

/** Models whose records label the reference cells of these columns. */
export function columnReferenceModels(columns: Column[]): string[] {
  return referencedModels(
    Object.fromEntries(columns.map((c) => [c.name, c.def])),
  );
}

/** `field:id` for a `?where=` / `?with=` query value. */
export function linkParam(field: string, id: string): string {
  return `${field}:${id}`;
}

/**
 * Read a `field:id` value for `info`: the field must be a visible link field
 * of that model and the id plain. Anything else is ignored.
 */
export function parseLinkParam(
  raw: string | null | undefined,
  info: Pick<ModelInfo, 'fields'>,
): { field: string; id: string; ref: string } | null {
  return parseRecordLink(raw, info.fields);
}

/** Link to a model's table filtered by one of its link fields. */
export function filteredHref(model: string, field: string, id: string) {
  return `${modelHref(model)}?where=${encodeURIComponent(linkParam(field, id))}`;
}

/** Link to a new record with that link field already set. */
export function prefilledNewHref(model: string, field: string, id: string) {
  return `${modelHref(model)}/new?with=${encodeURIComponent(linkParam(field, id))}`;
}

/** Rows whose `field` equals `id`: the first `limit` and the full count. */
export function matchLink<T extends Record<string, unknown>>(
  rows: T[],
  field: string,
  id: string,
  limit: number,
): { records: T[]; total: number } {
  const hits = rows.filter((r) => r[field] === id);
  return { records: hits.slice(0, Math.max(0, limit)), total: hits.length };
}

/**
 * A count for a badge: `N+` when the route only scanned part of the table, so
 * the real count may be higher.
 */
export function countLabel(total: number, truncated: boolean): string {
  return truncated ? `${total}+` : String(total);
}

/** One relation's loaded data, from the filtered records route. */
export interface RelatedData {
  key: string;
  total: number;
  /** The route scanned its row limit, so the total may be higher. */
  truncated: boolean;
  records: RecordRow[];
}
