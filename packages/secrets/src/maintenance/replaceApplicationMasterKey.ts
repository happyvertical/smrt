/**
 * Replace the application master key (AMK) — a maintenance operation (#6464).
 *
 * Only the wrapping of the data keys changes: no secret value is decrypted, so
 * no plaintext secret is ever produced. This is deliberately a plain function
 * with both keys as arguments, not a method on a `@smrt()` object or service:
 * nothing generates an API route, MCP tool, CLI command or agent tool for it.
 *
 * It reads and writes every tenant's rows with raw SQL, so no tenant,
 * soft-delete or list-limit filter can hide a row from it.
 *
 * @packageDocumentation
 */

import { timingSafeEqual } from 'node:crypto';
import { EnvelopeEncryption } from '@happyvertical/secrets';
import {
  isEmbeddedDatabase,
  usesPostgresDialect,
  withEmbeddedWriteTransaction,
} from '@happyvertical/smrt-core';
import { withSystemContext } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';

/**
 * Tables holding AMK-wrapped material. `tenant_encryption_keys` must come first:
 * it decides the final wrapped form the other two are matched to.
 */
const TABLES = [
  { name: 'tenant_encryption_keys', column: 'wrapped_key', optional: false },
  { name: 'secrets', column: 'encrypted_value', optional: false },
  { name: 'tenant_keys', column: 'wrapped_key', optional: true },
] as const;

/** A table that holds material wrapped by the application master key. */
export type AmkWrappedTable = (typeof TABLES)[number]['name'];

export interface ReplaceApplicationMasterKeyOptions {
  /** Root database handle (not a transaction handle). */
  db: DatabaseInterface;
  /** The key being replaced: 64 hex characters or 32 bytes. */
  oldKey: string | Uint8Array;
  /** The replacement key: 64 hex characters or 32 bytes. */
  newKey: string | Uint8Array;
  /** Write the changes. Without it this is a dry run. */
  apply?: boolean;
  /**
   * AMK key id to record on every wrapped row and envelope. Left unchanged when
   * omitted; pass it only when also changing `SecretServiceOptions.amkKeyId`.
   */
  newAmkKeyId?: string;
}

/**
 * Row counts. `total` is always the sum of `openedByOldKey`, `openedByNewKey`,
 * `unopenable` and `empty`.
 */
export interface AmkRowCounts {
  total: number;
  openedByOldKey: number;
  openedByNewKey: number;
  /** Opens with neither key, or is not a readable wrapped value. */
  unopenable: number;
  /** No wrapped material stored. */
  empty: number;
  /** Rows an apply writes (or wrote). */
  rewrite: number;
  /** Openable rows whose data key is in no `tenant_encryption_keys` row. */
  unmatched: number;
}

export type AmkTableCounts = Record<AmkWrappedTable, AmkRowCounts>;

export interface AmkReplacementReport {
  /** True when the changes were committed. */
  applied: boolean;
  tables: AmkTableCounts;
  tenants: Record<string, AmkTableCounts>;
  /** Rows neither key opens. Any entry means an apply writes nothing. */
  unopenable: Array<{ table: AmkWrappedTable; id: string; tenantId: string }>;
}

/** Refusal from {@link replaceApplicationMasterKey}. Never carries key material. */
export class AmkReplacementError extends Error {
  readonly code = 'AMK_REPLACEMENT_REFUSED';

  constructor(
    message: string,
    readonly report?: AmkReplacementReport,
  ) {
    super(message);
    this.name = 'AmkReplacementError';
  }
}

type Table = (typeof TABLES)[number];

interface Row {
  id: string;
  tenantId: string;
  /** The stored column text. */
  stored: string;
  amkKeyId: string | null;
}

interface Write {
  table: Table;
  id: string;
  stored: string;
  dataKey: Buffer;
}

interface KnownDataKey {
  dataKey: Buffer;
  /** Wrapped forms under the new key that key rows hold after this run. */
  wrapped: string[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseKey(name: string, value: string | Uint8Array): Buffer {
  try {
    const key =
      typeof value === 'string'
        ? EnvelopeEncryption.parseHexKey(value)
        : Buffer.from(value);
    if (key.length === 32) return key;
  } catch {
    // Fall through: the underlying message is not repeated.
  }
  throw new AmkReplacementError(
    `Invalid ${name}: expected 32 bytes, or 64 hex characters`,
  );
}

function unwrap(wrapped: string, amk: Buffer): Buffer | null {
  try {
    const parts = EnvelopeEncryption.parseWrappedKey(wrapped);
    return EnvelopeEncryption.unwrapKey(
      parts.wrappedKey,
      parts.iv,
      parts.authTag,
      amk,
    );
  } catch {
    return null;
  }
}

function wrap(dataKey: Buffer, amk: Buffer): string {
  const parts = EnvelopeEncryption.wrapKey(dataKey, amk);
  return `${parts.wrappedKey}:${parts.iv}:${parts.authTag}`;
}

function parseEnvelope(stored: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(stored);
    return value &&
      typeof value === 'object' &&
      typeof (value as { wrappedKey?: unknown }).wrappedKey === 'string'
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function emptyCounts(): AmkTableCounts {
  return Object.fromEntries(
    TABLES.map(({ name }) => [
      name,
      {
        total: 0,
        openedByOldKey: 0,
        openedByNewKey: 0,
        unopenable: 0,
        empty: 0,
        rewrite: 0,
        unmatched: 0,
      },
    ]),
  ) as AmkTableCounts;
}

/**
 * The schema an unqualified table name resolves to on PostgreSQL, read from the
 * catalogs; `null` when there is no table for this app. `tableExists()` reads
 * `information_schema`, and name resolution skips schemas without USAGE; both
 * hide tables the role has no privileges on, which would leave their keys under
 * the old AMK. So look without privileges first, then refuse anything this role
 * cannot fully process.
 *
 * A same-named table in a schema outside the configured `search_path` belongs to
 * something else when the table is optional. `appSchemas` are those holding the
 * required tables (all on the path): a table there must be the one processed.
 */
async function findPostgresTable(
  db: DatabaseInterface,
  { name, optional }: Table,
  appSchemas: ReadonlySet<string>,
): Promise<string | null> {
  const setting = await db.query(
    `SELECT current_setting('search_path') AS path, current_user AS role`,
  );
  const { path, role } = setting.rows[0] as { path: string; role: string };
  const searchPath = Array.from(
    path.matchAll(/"((?:[^"]|"")*)"|([^,\s"]+)/g),
    ([, quoted, bare]) =>
      quoted === undefined ? bare.toLowerCase() : quoted.replaceAll('""', '"'),
  ).map((schema) => (schema === '$user' ? role : schema));

  const found = await db.query(
    `SELECT n.nspname AS schema, c.relkind AS kind,
       has_schema_privilege(n.oid, 'USAGE')
         AND has_table_privilege(c.oid, 'SELECT')
         AND has_table_privilege(c.oid, 'UPDATE') AS usable
     FROM pg_catalog.pg_class c
     JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relname = ? AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
       AND n.nspname <> 'information_schema' AND left(n.nspname, 3) <> 'pg_'`,
    name,
  );
  const relations = found.rows as Array<{
    schema: string;
    kind: string;
    usable: boolean;
  }>;
  if (relations.length === 0) return null;

  const resolved = searchPath
    .map((schema) => relations.find((relation) => relation.schema === schema))
    .find((relation) => relation !== undefined);
  if (!resolved) {
    if (optional) return null;
    throw new AmkReplacementError(
      `Table ${name} exists only in a schema outside search_path; nothing was written`,
    );
  }
  const shadowed = relations.some(
    ({ schema }) => schema !== resolved.schema && appSchemas.has(schema),
  );
  if (optional && shadowed) {
    throw new AmkReplacementError(
      `${name} beside the other key tables is hidden by one earlier on search_path; nothing was written`,
    );
  }
  if (resolved.kind !== 'r' && resolved.kind !== 'p') {
    throw new AmkReplacementError(
      `${name} is not an ordinary table; nothing was written`,
    );
  }
  if (!resolved.usable) {
    throw new AmkReplacementError(
      `This role cannot process ${name}: it needs USAGE on its schema and SELECT and UPDATE on the table`,
    );
  }
  return resolved.schema;
}

async function readRows(
  db: DatabaseInterface,
  table: Table,
  id?: string,
): Promise<Row[]> {
  // `secrets` keeps the AMK key id inside the envelope, not in a column.
  const keyId = table.name === 'secrets' ? '' : ', amk_key_id';
  const result = await db.query(
    `SELECT id, tenant_id, ${table.column} AS stored${keyId} FROM "${table.name}"${
      id === undefined ? '' : ' WHERE id = ?'
    }`,
    ...(id === undefined ? [] : [id]),
  );
  return (result.rows as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id),
    tenantId: String(row.tenant_id ?? ''),
    stored: String(row.stored ?? ''),
    amkKeyId: typeof row.amk_key_id === 'string' ? row.amk_key_id : null,
  }));
}

/**
 * Classify every wrapped value and plan the writes. Each distinct data key gets
 * one wrapped form under the new key, shared by its key row and every envelope
 * using it: `SecretService` only decrypts an envelope whose wrapped key matches
 * a `tenant_encryption_keys` row of the same tenant.
 */
async function plan(
  db: DatabaseInterface,
  tables: readonly Table[],
  oldKey: Buffer,
  newKey: Buffer,
  newAmkKeyId: string | undefined,
  dataKeys: Buffer[],
): Promise<{ report: AmkReplacementReport; writes: Write[] }> {
  const report: AmkReplacementReport = {
    applied: false,
    tables: emptyCounts(),
    // Tenant ids are row values: no inherited `constructor` or `__proto__`.
    tenants: Object.create(null) as Record<string, AmkTableCounts>,
    unopenable: [],
  };
  const writes: Write[] = [];
  const known = new Map<string, KnownDataKey[]>();

  for (const table of tables) {
    const isKeyRows = table.name === 'tenant_encryption_keys';
    const rows = (await readRows(db, table)).map((row) => {
      const envelope =
        table.name === 'secrets' ? parseEnvelope(row.stored) : null;
      const wrapped =
        table.name === 'secrets'
          ? ((envelope?.wrappedKey as string | undefined) ?? null)
          : row.stored;
      let dataKey = wrapped === null ? null : unwrap(wrapped, newKey);
      const current = dataKey !== null;
      if (!dataKey && wrapped !== null) dataKey = unwrap(wrapped, oldKey);
      if (dataKey) dataKeys.push(dataKey);
      // UUIDs differ only in case between the TEXT and UUID tenant columns.
      const tenantId = UUID.test(row.tenantId)
        ? row.tenantId.toLowerCase()
        : row.tenantId;
      return { ...row, tenantId, envelope, wrapped, dataKey, current };
    });

    const find = (tenantId: string, dataKey: Buffer) =>
      known
        .get(tenantId)
        ?.find((entry) => timingSafeEqual(entry.dataKey, dataKey));
    const remember = (tenantId: string, entry: KnownDataKey) => {
      const entries = known.get(tenantId);
      if (entries) entries.push(entry);
      else known.set(tenantId, [entry]);
    };

    // Wrapped forms already under the new key are reused, never replaced.
    if (isKeyRows) {
      for (const row of rows) {
        if (!row.current || !row.dataKey || row.wrapped === null) continue;
        const entry = find(row.tenantId, row.dataKey);
        if (entry) entry.wrapped.push(row.wrapped);
        else {
          remember(row.tenantId, {
            dataKey: row.dataKey,
            wrapped: [row.wrapped],
          });
        }
      }
    }

    for (const row of rows) {
      report.tenants[row.tenantId] ??= emptyCounts();
      const counts = [
        report.tables[table.name],
        report.tenants[row.tenantId][table.name],
      ];
      const count = (field: keyof AmkRowCounts) => {
        for (const entry of counts) entry[field] += 1;
      };
      count('total');

      if (row.stored === '') {
        count('empty');
        continue;
      }
      if (!row.dataKey || row.wrapped === null) {
        count('unopenable');
        report.unopenable.push({
          table: table.name,
          id: row.id,
          tenantId: row.tenantId,
        });
        continue;
      }
      count(row.current ? 'openedByNewKey' : 'openedByOldKey');

      let entry = find(row.tenantId, row.dataKey);
      let wrapped = row.wrapped;
      if (isKeyRows) {
        if (!row.current) {
          if (!entry) {
            entry = {
              dataKey: row.dataKey,
              wrapped: [wrap(row.dataKey, newKey)],
            };
            remember(row.tenantId, entry);
          }
          wrapped = entry.wrapped[0];
        }
      } else if (entry) {
        if (!entry.wrapped.includes(wrapped)) wrapped = entry.wrapped[0];
      } else {
        count('unmatched');
        if (!row.current) wrapped = wrap(row.dataKey, newKey);
      }

      const amkKeyId = row.envelope ? row.envelope.amkKeyId : row.amkKeyId;
      const renamed = newAmkKeyId !== undefined && amkKeyId !== newAmkKeyId;
      if (wrapped === row.wrapped && !renamed) continue;

      count('rewrite');
      writes.push({
        table,
        id: row.id,
        dataKey: row.dataKey,
        stored: row.envelope
          ? JSON.stringify({
              ...row.envelope,
              wrappedKey: wrapped,
              ...(renamed ? { amkKeyId: newAmkKeyId } : {}),
            })
          : wrapped,
      });
    }
  }

  return { report, writes };
}

async function write(
  db: DatabaseInterface,
  change: Write,
  newAmkKeyId: string | undefined,
): Promise<void> {
  const { table, id, stored } = change;
  const setKeyId = table.name !== 'secrets' && newAmkKeyId !== undefined;
  await db.query(
    `UPDATE "${table.name}" SET ${table.column} = ?${
      setKeyId ? ', amk_key_id = ?' : ''
    } WHERE id = ?`,
    ...(setKeyId ? [stored, newAmkKeyId, id] : [stored, id]),
  );
}

/** Re-read a written row and prove the new key opens the same data key. */
async function verify(
  db: DatabaseInterface,
  change: Write,
  newKey: Buffer,
  newAmkKeyId: string | undefined,
): Promise<void> {
  const [row, ...rest] = await readRows(db, change.table, change.id);
  const wrapped =
    change.table.name === 'secrets'
      ? (parseEnvelope(row?.stored ?? '')?.wrappedKey as string | undefined)
      : row?.stored;
  const dataKey = wrapped ? unwrap(wrapped, newKey) : null;
  const matches = dataKey !== null && timingSafeEqual(dataKey, change.dataKey);
  dataKey?.fill(0);
  const keyIdKept =
    change.table.name === 'secrets' ||
    newAmkKeyId === undefined ||
    row?.amkKeyId === newAmkKeyId;
  if (
    !matches ||
    rest.length > 0 ||
    row.stored !== change.stored ||
    !keyIdKept
  ) {
    throw new AmkReplacementError(
      `Verification failed for ${change.table.name} row ${change.id}; nothing was written`,
    );
  }
}

/**
 * Rewrap every tenant data key and secret envelope from `oldKey` to `newKey`.
 *
 * Dry run unless `apply: true`. An apply runs in one transaction with the three
 * tables locked against writes on PostgreSQL, verifies every rewritten row, and
 * throws {@link AmkReplacementError} without writing anything if any row opens
 * with neither key. Running it again after success changes nothing; swapping the
 * keys reverses it.
 *
 * Stop web and worker processes first: one still holding the old key can save an
 * envelope after the commit. A rerun finds and repairs it.
 */
export async function replaceApplicationMasterKey(
  options: ReplaceApplicationMasterKeyOptions,
): Promise<AmkReplacementReport> {
  const { db, newAmkKeyId } = options;
  const apply = options.apply === true;
  const oldKey = parseKey('oldKey', options.oldKey);
  const newKey = parseKey('newKey', options.newKey);
  const dataKeys: Buffer[] = [];

  try {
    if (timingSafeEqual(oldKey, newKey)) {
      throw new AmkReplacementError('oldKey and newKey are the same key');
    }

    const postgres = usesPostgresDialect(db);

    // Before the transaction: a failed statement would abort it on PostgreSQL.
    const tables: Table[] = [];
    const appSchemas = new Set<string>();
    for (const table of TABLES) {
      let exists: boolean;
      if (postgres) {
        const schema = await findPostgresTable(db, table, appSchemas);
        exists = schema !== null;
        if (schema !== null && !table.optional) appSchemas.add(schema);
      } else {
        exists = await db.tableExists(table.name);
      }
      if (exists) tables.push(table);
      else if (!table.optional) {
        throw new AmkReplacementError(
          `Table ${table.name} does not exist; is this the application database?`,
        );
      }
    }

    return await withSystemContext(() =>
      withEmbeddedWriteTransaction(db, isEmbeddedDatabase(db), async (tx) => {
        // The lock is the first statement: under REPEATABLE READ or stricter,
        // an earlier query would fix a snapshot that misses later commits.
        if (apply) {
          await tx.query(
            postgres
              ? `LOCK TABLE ${tables
                  .map(({ name }) => `"${name}"`)
                  .join(', ')} IN EXCLUSIVE MODE`
              : // A no-op write takes SQLite's write lock before reading.
                'UPDATE "tenant_encryption_keys" SET id = id WHERE 1 = 0',
          );
        }
        if (postgres) {
          // Row-level security would silently hide rows, leaving them behind.
          for (const { name } of tables) {
            const result = await tx.query(
              'SELECT row_security_active(?) AS active',
              `"${name}"`,
            );
            if (result.rows[0]?.active) {
              throw new AmkReplacementError(
                `Row-level security applies to ${name} for this role; connect as a role that bypasses it`,
              );
            }
          }
        }

        const { report, writes } = await plan(
          tx,
          tables,
          oldKey,
          newKey,
          newAmkKeyId,
          dataKeys,
        );
        if (!apply) return report;
        if (report.unopenable.length > 0) {
          throw new AmkReplacementError(
            `${report.unopenable.length} wrapped value(s) open with neither key; nothing was written`,
            report,
          );
        }
        for (const change of writes) await write(tx, change, newAmkKeyId);
        for (const change of writes) {
          await verify(tx, change, newKey, newAmkKeyId);
        }
        return { ...report, applied: true };
      }),
    );
  } finally {
    for (const key of [oldKey, newKey, ...dataKeys]) key.fill(0);
  }
}
