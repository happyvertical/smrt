// Replayable data commands. Every handle here is the boot migration's executor;
// previews use a read transaction and the same preparation path as apply.
import { createHash } from 'node:crypto';
import {
  ObjectRegistry,
  withCallerOwnedDatabaseTransaction,
} from '@happyvertical/smrt-core/app-engine';
import { dialectOf, tableColumns } from './db/index.ts';
import {
  type AppDefinition,
  builtInFields,
  classNameFor,
  coerceValue,
  type FieldDef,
  snake,
  tableFor,
  USER_PKG,
  visible,
} from './definition.ts';
import { AppError } from './errors.ts';

export type Row = Record<string, unknown>;
export interface LoadRecordsCommand {
  type: 'loadRecords';
  model: string;
  rows: Row[];
  key?: string[];
  mode: 'insert' | 'upsert';
  references?: Record<string, { model: string; by: string }>;
}
export interface LoadPreview {
  insert: number;
  update: number;
  unchanged: number;
  rejected: number;
  problems: { row: number; field: string; reason: string }[];
}
export const LOAD_LIMITS = {
  rows: 10000,
  bytes: 8 * 1024 * 1024,
  problems: 100,
} as const;
/** All data commands share the load-sized undo journal budget. */
export const JOURNAL_LIMITS = {
  rows: LOAD_LIMITS.rows,
  bytes: LOAD_LIMITS.bytes,
} as const;
export function assertJournalBounds(rows: Row[]) {
  if (rows.length > JOURNAL_LIMITS.rows)
    throw new AppError(
      `undo journal accepts at most ${JOURNAL_LIMITS.rows} rows`,
    );
  if (Buffer.byteLength(JSON.stringify(rows)) > JOURNAL_LIMITS.bytes)
    throw new AppError(
      `undo journal accepts at most ${JOURNAL_LIMITS.bytes} bytes`,
    );
}
export async function assertStoredJournalBounds(db: any, version: number) {
  const count = (
    await db.query(
      `SELECT SUM(CASE WHEN col = '$row' THEN 1 ELSE 0 END) AS n, SUM(${dialectOf(db).byteLength('value')}) AS bytes FROM _archive WHERE version = ? AND col IN ('$row', '$after', '$deleted')`,
      [version],
    )
  ).rows[0];
  if (
    Number(count.n) > JOURNAL_LIMITS.rows ||
    Number(count.bytes) > JOURNAL_LIMITS.bytes
  )
    throw new AppError(
      `undo journal accepts at most ${JOURNAL_LIMITS.rows} rows and ${JOURNAL_LIMITS.bytes} bytes`,
    );
}
export const quote = (s: string) => `"${s.replace(/"/g, '""')}"`;
export const fieldsOf = (def: AppDefinition, model: string) => {
  const md = def.models[model];
  if (!Object.hasOwn(def.models, model))
    throw new AppError(`no model ${model}`);
  return { ...builtInFields(model, md), ...visible(md.fields) };
};
export const collectionFor = (def: AppDefinition, db: any, model: string) => {
  fieldsOf(def, model);
  return ObjectRegistry.getCollection(
    `${USER_PKG}:${classNameFor(model, def.models[model])}`,
    { db },
  );
};

/** Raw rows preserve every storage column for exact undo, scoped to the app subtype. */
export async function rawRows(
  def: AppDefinition,
  db: any,
  model: string,
): Promise<Row[]> {
  const collection = await collectionFor(def, db, model);
  const type = collection.getStiChildMetaType();
  return (
    await db.query(
      `SELECT * FROM ${quote(tableFor(model, def.models[model]))}${type ? ' WHERE _meta_type = ?' : ''}`,
      type ? [type] : [],
    )
  ).rows;
}
export function stored(value: unknown): unknown {
  return value instanceof Date
    ? value.toISOString()
    : typeof value === 'boolean'
      ? Number(value)
      : value !== null && typeof value === 'object'
        ? JSON.stringify(value)
        : value;
}
// Compared in the stored form: PostgreSQL hands back Dates, booleans and
// parsed JSON where SQLite has text and numbers, and a journal holds JSON.
// A server's BIGINT may arrive as digits: 5 and "5" are the same stored value.
export const same = (a: unknown, b: unknown) => {
  const x = stored(a) ?? null;
  const y = stored(b) ?? null;
  if (x === y) return true;
  return (
    (typeof x === 'number' && typeof y === 'string' && String(x) === y) ||
    (typeof y === 'number' && typeof x === 'string' && String(y) === x)
  );
};
const keyFor = (values: unknown[]) => JSON.stringify(values);
/**
 * A value in the one form existing rows and incoming rows are matched in: the
 * stored form, with an integer or money field's digits (a server's BIGINT) as
 * a number. Both sides of every key and lookup go through it.
 */
export function matchValue(fd: FieldDef | undefined, value: unknown): unknown {
  const v = stored(value);
  if (
    typeof v === 'string' &&
    (fd?.type === 'integer' || fd?.type === 'money') &&
    /^-?\d+$/.test(v) &&
    Number.isSafeInteger(Number(v))
  )
    return Number(v);
  return v;
}

/** Stable per-command ids: later draft commands can refer to loaded rows. */
export function replayId(seed: string, key: string): string {
  const hex = createHash('sha256').update(`${seed}:${key}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
/** Bound the whole call before it is cloned or sent to the worker. */
export function assertLoadBounds(cmd: LoadRecordsCommand) {
  if (!Array.isArray(cmd.rows) || cmd.rows.length > LOAD_LIMITS.rows)
    throw new AppError(`loadRecords accepts at most ${LOAD_LIMITS.rows} rows`);
  let bytes: number;
  try {
    bytes = Buffer.byteLength(JSON.stringify(cmd));
  } catch {
    throw new AppError('loadRecords needs JSON command data');
  }
  if (bytes > LOAD_LIMITS.bytes)
    throw new AppError(
      `loadRecords accepts at most ${LOAD_LIMITS.bytes} bytes`,
    );
}

export async function prepareLoad(
  def: AppDefinition,
  db: any,
  cmd: LoadRecordsCommand,
) {
  assertLoadBounds(cmd);
  if (!['insert', 'upsert'].includes(cmd.mode))
    throw new AppError('loadRecords mode must be insert or upsert');
  const fields = fieldsOf(def, cmd.model);
  if (cmd.mode === 'upsert' && (!Array.isArray(cmd.key) || !cmd.key.length))
    throw new AppError('upsert needs key fields');
  for (const key of cmd.key ?? [])
    if (!Object.hasOwn(fields, key) || fields[key].calculated)
      throw new AppError(`invalid key field '${key}'`);
  const lookups = new Map<string, Row[]>();
  const referenceMaps = new Map<string, Map<string, string[]>>();
  for (const [field, lookup] of Object.entries(cmd.references ?? {})) {
    if (
      !lookup ||
      !Object.hasOwn(fields, field) ||
      fields[field]?.type !== 'reference' ||
      fields[field].ref !== lookup.model
    )
      throw new AppError(`invalid reference lookup '${field}'`);
    const targetFields = fieldsOf(def, lookup.model);
    if (
      !Object.hasOwn(targetFields, lookup.by) ||
      targetFields[lookup.by].calculated
    )
      throw new AppError(`invalid lookup field '${lookup.by}'`);
  }
  // One query per referenced model, including references supplied directly by id.
  for (const [field, fd] of Object.entries(fields)) {
    if (
      fd.type !== 'reference' ||
      !fd.ref ||
      !cmd.rows.some((r) => r && Object.hasOwn(r, field))
    )
      continue;
    if (!lookups.has(fd.ref))
      lookups.set(fd.ref, await rawRows(def, db, fd.ref));
    const by = cmd.references?.[field]?.by;
    const map = new Map<string, string[]>();
    const byField = by ? fieldsOf(def, fd.ref)[by] : undefined;
    for (const row of lookups.get(fd.ref) ?? []) {
      const value = by ? row[snake(by)] : row.id;
      const key = keyFor([matchValue(byField, value)]);
      const ids = map.get(key) ?? [];
      ids.push(String(row.id));
      map.set(key, ids);
    }
    referenceMaps.set(field, map);
  }
  const existing =
    cmd.mode === 'upsert' ? await rawRows(def, db, cmd.model) : [];
  const keys = new Map<string, Row[]>();
  for (const row of existing) {
    const key = keyFor(
      (cmd.key ?? []).map((k) => matchValue(fields[k], row[snake(k)])),
    );
    const group = keys.get(key) ?? [];
    group.push(row);
    keys.set(key, group);
  }
  const seenKeys = new Set<string>();
  const preview: LoadPreview = {
    insert: 0,
    update: 0,
    unchanged: 0,
    rejected: 0,
    problems: [],
  };
  const writes: { index: number; id?: string; data: Row; before?: Row }[] = [];
  for (const [index, row] of cmd.rows.entries()) {
    let rejected = false;
    const problem = (field: string, reason: string) => {
      rejected = true;
      if (preview.problems.length < LOAD_LIMITS.problems)
        preview.problems.push({ row: index, field, reason });
    };
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      problem('', 'row must be an object');
      preview.rejected++;
      continue;
    }
    const data: Row = {};
    for (const [field, value] of Object.entries(row)) {
      if (!Object.hasOwn(fields, field)) {
        problem(field, 'unknown or hidden field');
        continue;
      }
      const fd = fields[field];
      const lookup = cmd.references?.[field];
      let input = value;
      if (lookup && value != null && value !== '') {
        const converted = coerceValue(
          fieldsOf(def, lookup.model)[lookup.by],
          value,
        );
        if (!converted.ok) {
          problem(field, converted.error);
          continue;
        }
        const ids =
          referenceMaps
            .get(field)
            ?.get(
              keyFor([
                matchValue(
                  fieldsOf(def, lookup.model)[lookup.by],
                  converted.value,
                ),
              ]),
            ) ?? [];
        if (ids.length !== 1) {
          problem(
            field,
            ids.length
              ? 'ambiguous reference lookup'
              : 'unresolved reference lookup',
          );
          continue;
        }
        input = ids[0];
      }
      const coerced = coerceValue(fd, input);
      if (!coerced.ok) {
        problem(field, coerced.error);
        continue;
      }
      if (
        !lookup &&
        fd.type === 'reference' &&
        coerced.value != null &&
        !referenceMaps.get(field)?.has(keyFor([coerced.value]))
      ) {
        problem(field, 'unresolved reference');
        continue;
      }
      data[field] = coerced.value;
    }
    let before: Row | undefined;
    if (cmd.mode === 'upsert') {
      for (const key of cmd.key ?? [])
        if (data[key] == null || data[key] === '')
          problem(key, 'key value is required');
      const key = keyFor(
        (cmd.key ?? []).map((k) => matchValue(fields[k], data[k])),
      );
      if (seenKeys.has(key))
        problem((cmd.key ?? []).join(','), 'duplicate key in load');
      seenKeys.add(key);
      const found = keys.get(key) ?? [];
      if (found.length > 1)
        problem((cmd.key ?? []).join(','), 'ambiguous existing key');
      before = found[0];
    }
    if (!before)
      for (const [field, fd] of Object.entries(fields))
        if (
          fd.required &&
          !fd.calculated &&
          (data[field] == null || data[field] === '')
        )
          problem(field, 'is required');
    // Updating a required field to empty is refused too (same record contract).
    for (const [field, value] of Object.entries(data))
      if (fields[field].required && (value == null || value === ''))
        problem(field, 'is required');
    if (rejected) {
      preview.rejected++;
      continue;
    }
    if (
      before &&
      Object.entries(data).every(([f, value]) =>
        same(stored(value), before?.[snake(f)]),
      )
    ) {
      preview.unchanged++;
      continue;
    }
    if (before) preview.update++;
    else preview.insert++;
    writes.push({
      index,
      data,
      ...(before ? { id: String(before.id), before } : {}),
    });
  }
  // Only schema metadata and affected row originals enter the exact journal budget.
  // Generated SDK values are represented by fixed-size hashes, never rehearsed.
  const columns = await tableColumns(
    db,
    tableFor(cmd.model, def.models[cmd.model]),
  );
  let journalBytes = 0;
  for (const write of writes) {
    journalBytes += Buffer.byteLength(JSON.stringify(write.before ?? null));
    journalBytes += Buffer.byteLength(loadPostimage(write, columns));
  }
  if (
    writes.length > JOURNAL_LIMITS.rows ||
    journalBytes > JOURNAL_LIMITS.bytes
  )
    throw new AppError(
      `undo journal accepts at most ${JOURNAL_LIMITS.rows} rows and ${JOURNAL_LIMITS.bytes} bytes`,
    );
  return { preview, writes, columns, journalBytes };
}

// SDK-generated defaults, timestamps, slugs and hooks can change any stored
// value. Fixed-size digests make the stored postimage's size exact without
// predicting those values or running save hooks during a read-only preview.
interface LoadPostimage {
  $load: 1;
  hashes: Record<string, string>;
}
const valueHash = (value: unknown) =>
  createHash('sha256')
    .update(JSON.stringify(value ?? null))
    .digest('base64');
function loadPostimage(
  write: { before?: Row },
  columns: { name: string; generated: boolean }[],
  after?: Row,
): string {
  const hashes: Record<string, string> = {};
  for (const { name, generated } of columns) {
    if (write.before && generated) continue;
    hashes[name] = after ? valueHash(after[name]) : '0'.repeat(44);
  }
  return JSON.stringify({ $load: 1, hashes } satisfies LoadPostimage);
}
function isLoadPostimage(after: Row): after is Row & LoadPostimage {
  return after.$load === 1 && !!after.hashes;
}
export function ownedColumns(after: Row, before: Row | null): string[] {
  if (!isLoadPostimage(after)) return Object.keys(after);
  return Object.keys(after.hashes).filter(
    (column) => !before || after.hashes[column] !== valueHash(before[column]),
  );
}
function matchesPostimage(after: Row, row: Row, before: Row | null) {
  return ownedColumns(after, before).every(
    (column) =>
      column === 'updated_at' ||
      (isLoadPostimage(after)
        ? valueHash(row[column]) === after.hashes[column]
        : same(row[column], after[column])),
  );
}

// A single row journal entry per version/table/id, including NULL originals.
// These entries live in the engine's existing purgeable archive, not app data.
export async function archiveRow(
  db: any,
  version: number,
  model: string,
  id: string,
  before: Row | null,
) {
  const exists = (
    await db.query(
      'SELECT 1 FROM _archive WHERE version = ? AND tbl = ? AND col = ? AND record_id = ?',
      [version, model, '$row', id],
    )
  ).rows.length;
  if (!exists)
    await db.query(
      'INSERT INTO _archive (version, tbl, col, record_id, value, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [
        version,
        model,
        '$row',
        id,
        JSON.stringify(before),
        new Date().toISOString(),
      ],
    );
}
export async function applyLoad(
  def: AppDefinition,
  db: any,
  cmd: LoadRecordsCommand,
  version: number,
  seed: string,
  defaults: Row = {},
  maxUpdates?: number,
  checkWrite?: (before: Row | undefined, data: Row) => Promise<void>,
) {
  const { preview, writes, columns, journalBytes } = await prepareLoad(
    def,
    db,
    cmd,
  );
  if (maxUpdates !== undefined && preview.update > maxUpdates)
    throw new AppError(
      `loadRecords preview became stale: ${preview.update} updates exceed the ${maxUpdates} reviewed updates; plan again for approval`,
    );
  if (preview.rejected)
    throw new AppError(
      `loadRecords rejected ${preview.rejected} rows; no rows loaded`,
    );
  const prepared = writes.map((write) => ({
    ...write,
    id: write.id ?? replayId(seed, String(write.index)),
  }));
  if (checkWrite)
    for (const write of prepared)
      await checkWrite(
        write.before,
        write.before ? write.data : { ...defaults, ...write.data },
      );
  const inserted = prepared.filter((w) => !w.before).map((w) => w.id);
  for (let offset = 0; offset < inserted.length; offset += 500) {
    const ids = inserted.slice(offset, offset + 500);
    if (
      (
        await db.query(
          `SELECT 1 FROM ${quote(tableFor(cmd.model, def.models[cmd.model]))} WHERE id IN (${ids.map(() => '?').join(',')}) LIMIT 1`,
          ids,
        )
      ).rows.length
    )
      throw new AppError('loaded record id already exists');
  }
  // Every input key is unique after preparation. Journal in bounded SDK batches
  // before any record writes, on the same executor and transaction.
  const stamp = new Date().toISOString();
  for (let offset = 0; offset < prepared.length; offset += 100)
    await db.insert(
      '_archive',
      prepared.slice(offset, offset + 100).map((write) => ({
        version,
        tbl: cmd.model,
        col: '$row',
        record_id: write.id,
        value: JSON.stringify(write.before ?? null),
        created_at: stamp,
      })),
    );
  // Bounded savepoint scopes keep the SDK's operation bookkeeping bounded.
  // Releasing a savepoint never commits: any later failure rolls back the one
  // outer migration transaction, including all earlier batches and archives.
  for (let offset = 0; offset < prepared.length; offset += 100) {
    await db.transaction((batch: any) =>
      withCallerOwnedDatabaseTransaction(batch, async () => {
        const collection = await collectionFor(def, batch, cmd.model);
        const slice = prepared.slice(offset, offset + 100);
        // New records go in as core batches (same rows, ids, defaults and
        // change-feed entries as creating them one by one). Input order is
        // kept: a run of creates is flushed before each update.
        let pending: never[] = [];
        const flush = async () => {
          if (pending.length > 0) await collection.createMany(pending);
          pending = [];
        };
        for (const write of slice) {
          if (write.before) {
            await flush();
            await collection.update(write.id, write.data as never);
          } else {
            pending.push({ ...defaults, ...write.data, id: write.id } as never);
          }
        }
        await flush();
        const batchWrites = prepared.slice(offset, offset + 100);
        const byId = new Map(batchWrites.map((write) => [write.id, write]));
        const rows = (
          await batch.query(
            `SELECT * FROM ${quote(tableFor(cmd.model, def.models[cmd.model]))} WHERE id IN (${batchWrites.map(() => '?').join(',')})`,
            batchWrites.map((write) => write.id),
          )
        ).rows as Row[];
        await batch.insert(
          '_archive',
          rows.map((after) => {
            const write = byId.get(String(after.id));
            if (!write)
              throw new AppError('loaded row missing from prepared batch');
            const value = loadPostimage(write, columns, after);
            return {
              version,
              tbl: cmd.model,
              col: '$after',
              record_id: write.id,
              value,
              created_at: stamp,
            };
          }),
        );
      }),
    );
  }
  await assertStoredJournalBounds(db, version);
  // The preparation arithmetic and persisted representation must agree exactly.
  const actual = (
    await db.query(
      `SELECT SUM(${dialectOf(db).byteLength('value')}) AS bytes FROM _archive WHERE version = ? AND col IN ('$row', '$after')`,
      [version],
    )
  ).rows[0];
  if (Number(actual.bytes ?? 0) !== journalBytes)
    throw new AppError('load journal size changed during persistence');
  return preview;
}

/** Save only command-owned columns' postimages; multiple writes share one row. */
export async function archiveAfter(
  db: any,
  version: number,
  model: string,
  id: string,
  after: Row,
) {
  const existing = (
    await db.query(
      "SELECT value FROM _archive WHERE version = ? AND tbl = ? AND col = '$after' AND record_id = ?",
      [version, model, id],
    )
  ).rows[0];
  const value = JSON.stringify({
    ...(existing ? JSON.parse(existing.value) : {}),
    ...after,
  });
  if (existing)
    await db.query(
      "UPDATE _archive SET value = ? WHERE version = ? AND tbl = ? AND col = '$after' AND record_id = ?",
      [value, version, model, id],
    );
  else
    await db.query(
      'INSERT INTO _archive (version, tbl, col, record_id, value, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [version, model, '$after', id, value, new Date().toISOString()],
    );
}

/** Restore owned columns only. Conflicts refuse the entire migration transaction. */
/** PostgreSQL: the tenant of the running operation (core's tenancy, set by the worker); null elsewhere. */
async function currentTenant(db: any): Promise<string | null> {
  if (dialectOf(db).name !== 'postgres') return null;
  const { getTenantId } = await import('@happyvertical/smrt-tenancy');
  return getTenantId() ?? null;
}

export async function undoRows(
  def: AppDefinition,
  db: any,
  version: number,
  options: {
    skipDeletedReferrers?: { model: string; keep: string };
    previewOnly?: boolean;
    checkWrite?: (
      model: string,
      before: Row | undefined,
      after: Row | null,
    ) => Promise<void>;
  } = {},
) {
  const entries = (
    await db.query(
      "SELECT tbl, record_id, value FROM _archive WHERE version = ? AND col = '$row' ORDER BY id DESC",
      [version],
    )
  ).rows as Row[];
  const metadata = (
    await db.query(
      "SELECT tbl, record_id, col, value FROM _archive WHERE version = ? AND col IN ('$after', '$deleted')",
      [version],
    )
  ).rows as Row[];
  const post = new Map(
    metadata
      .filter((e) => e.col === '$after')
      .map((e) => [
        `${e.tbl}:${e.record_id}`,
        JSON.parse(String(e.value)) as Row,
      ]),
  );
  const deleted = new Set(
    metadata
      .filter((e) => e.col === '$deleted')
      .map((e) => `${e.tbl}:${e.record_id}`),
  );
  const current = new Map<string, Map<string, Row>>();
  for (const model of new Set(entries.map((e) => String(e.tbl))))
    current.set(
      model,
      new Map(
        (Object.hasOwn(def.models, model)
          ? await rawRows(def, db, model)
          : ((
              await db.query(
                `SELECT * FROM ${quote(tableFor(model, def.models[model]))}`,
              )
            ).rows as Row[])
        ).map((row) => [String(row.id), row]),
      ),
    );
  // Validate every row first and collect a bounded, owner-readable refusal.
  const skipped = new Set<string>();
  const conflicts: string[] = [];
  let conflictCount = 0;
  const conflict = (entry: Row, row: Row | undefined, reason: string) => {
    conflictCount++;
    if (conflicts.length >= 10) return;
    const model = String(entry.tbl);
    const md = def.models[model];
    const before = JSON.parse(String(entry.value)) as Row | null;
    const title =
      md?.titleField ??
      Object.entries(
        md ? { ...builtInFields(model, md), ...visible(md.fields) } : {},
      ).find(([, fd]) => !fd.hidden && fd.type === 'text')?.[0];
    const label = title
      ? (row?.[snake(title)] ?? before?.[snake(title)])
      : undefined;
    conflicts.push(
      `${md?.label ?? model}${label == null || label === '' ? ' record' : ` “${String(label).slice(0, 120)}”`}: ${reason}`,
    );
  };
  for (const entry of entries) {
    const key = `${entry.tbl}:${entry.record_id}`;
    const row = current.get(String(entry.tbl))?.get(String(entry.record_id));
    if (deleted.has(key)) {
      if (row) conflict(entry, row, 'a removed record has been replaced');
      continue;
    }
    const after = post.get(key);
    if (!after) {
      conflict(
        entry,
        row,
        'the saved information needed to safely undo is unavailable',
      );
      continue;
    }
    if (!row) {
      const merge = options.skipDeletedReferrers;
      if (
        merge &&
        (entry.tbl !== merge.model || entry.record_id !== merge.keep)
      ) {
        skipped.add(key);
        continue;
      }
      conflict(entry, row, 'deleted since the command; undo would recreate it');
      continue;
    }
    if (
      !matchesPostimage(
        after,
        row,
        JSON.parse(String(entry.value)) as Row | null,
      )
    )
      conflict(
        entry,
        row,
        'changed since the command; undo would lose those edits',
      );
  }
  // Restoring a removed row or command-owned reference must not resurrect a
  // dangling reference. Assess the final id sets, including rows recreated or
  // removed by this same undo, before any write takes place.
  const targetIds = new Map<string, Set<string>>();
  for (const entry of entries) {
    const model = String(entry.tbl);
    const key = `${model}:${entry.record_id}`;
    if (skipped.has(key)) continue;
    const before = JSON.parse(String(entry.value)) as Row | null;
    if (!before) continue;
    const md = def.models[model];
    if (!md) continue;
    const columns = deleted.has(key)
      ? Object.keys(before)
      : ownedColumns(post.get(key) ?? {}, before);
    for (const [field, fd] of Object.entries({
      ...builtInFields(model, md),
      ...md.fields,
    })) {
      const column = snake(field);
      if (fd.type !== 'reference' || !columns.includes(column)) continue;
      const target = before[column];
      if (target == null || target === '') continue;
      const ref = fd.ref as string;
      let ids = targetIds.get(ref);
      if (!ids) {
        ids = new Set(
          (await rawRows(def, db, ref)).map((row) => String(row.id)),
        );
        for (const saved of entries) {
          if (saved.tbl !== ref) continue;
          if (saved.value === 'null') ids.delete(String(saved.record_id));
          else if (deleted.has(`${saved.tbl}:${saved.record_id}`))
            ids.add(String(saved.record_id));
        }
        targetIds.set(ref, ids);
      }
      if (!ids.has(String(target)))
        conflict(
          entry,
          current.get(model)?.get(String(entry.record_id)),
          `${field}: the referenced ${ref} record no longer exists`,
        );
    }
  }
  if (conflictCount)
    throw new AppError(
      `Cannot undo: ${conflictCount} ${conflictCount === 1 ? 'record needs' : 'records need'} attention. ${conflicts.join('; ')}${conflictCount > conflicts.length ? `; ${conflictCount - conflicts.length} more records` : ''}`,
    );
  if (options.previewOnly) return { skipped: skipped.size };
  if (options.checkWrite)
    for (const entry of entries) {
      const model = String(entry.tbl);
      const id = String(entry.record_id);
      if (skipped.has(`${model}:${id}`)) continue;
      await options.checkWrite(
        model,
        current.get(model)?.get(id),
        JSON.parse(String(entry.value)) as Row | null,
      );
    }
  const removals = new Map<string, unknown[]>();
  let tenant: string | null | undefined;
  const generatedByTable = new Map<string, Set<string>>();
  for (const entry of entries) {
    if (skipped.has(`${entry.tbl}:${entry.record_id}`)) continue;
    const model = String(entry.tbl);
    const table = tableFor(model, def.models[model]);
    const before = JSON.parse(String(entry.value)) as Row | null;
    const key = `${model}:${entry.record_id}`;
    if (before === null) {
      const ids = removals.get(table) ?? [];
      ids.push(entry.record_id);
      removals.set(table, ids);
      continue;
    }
    let generated = generatedByTable.get(table);
    if (!generated) {
      generated = new Set<string>(
        (await tableColumns(db, table))
          .filter((c) => c.generated)
          .map((c) => c.name),
      );
      generatedByTable.set(table, generated);
    }
    if (deleted.has(key)) {
      const pairs = Object.entries(before).filter(([f]) => !generated.has(f));
      // A row image archived before its table carried a tenant (or moved in
      // from SQLite) has none: it goes back into the app's own.
      tenant ??= await currentTenant(db);
      if (tenant && !pairs.some(([f, v]) => f === 'tenant_id' && v != null)) {
        const known = (await tableColumns(db, table)).some(
          (c) => c.name === 'tenant_id',
        );
        if (known)
          pairs.splice(
            0,
            pairs.length,
            ...pairs.filter(([f]) => f !== 'tenant_id'),
            ['tenant_id', tenant],
          );
      }
      // Plain INSERT refuses an id reused since the command removed this row.
      await db.query(
        `INSERT INTO ${quote(table)} (${pairs.map(([f]) => quote(f)).join(',')}) VALUES (${pairs.map(() => '?').join(',')})`,
        pairs.map(([, v]) => v),
      );
    } else {
      const after = post.get(key) as Row;
      const row = current.get(model)?.get(String(entry.record_id)) as Row;
      const columns = ownedColumns(after, before).filter(
        (c) =>
          c !== 'id' &&
          !generated.has(c) &&
          (c !== 'updated_at' ||
            (isLoadPostimage(after)
              ? valueHash(row[c]) === after.hashes[c]
              : same(row[c], after[c]))),
      );
      if (columns.length)
        await db.query(
          `UPDATE ${quote(table)} SET ${columns.map((c) => `${quote(c)} = ?`).join(',')} WHERE id = ?`,
          [...columns.map((c) => before[c] ?? null), entry.record_id],
        );
    }
  }
  for (const [table, ids] of removals)
    for (let offset = 0; offset < ids.length; offset += 500) {
      const batch = ids.slice(offset, offset + 500);
      await db.query(
        `DELETE FROM ${quote(table)} WHERE id IN (${batch.map(() => '?').join(',')})`,
        batch,
      );
    }
  await db.query(
    "DELETE FROM _archive WHERE version = ? AND col IN ('$row', '$after', '$deleted')",
    [version],
  );
  return { skipped: skipped.size };
}
