/**
 * Old-format commerce money data detection (#4021).
 *
 * The runtime knows one money model. Data written by an earlier version is
 * refused here, never read or computed: this module only answers "does this
 * database or tenant still hold old-format money data?" and raises
 * {@link CommerceDataNeedsUpgradeError} with the upgrade command.
 *
 * Old-format data has one of two shapes:
 *
 * - **Pre-#4021 schema.** A database last migrated by a version with the
 *   per-tenant money switch still has its columns (`tax_settings.money_model`,
 *   `tax_settings.money_migration_id`, `*_line_items.legacy_amount`) or the
 *   `commerce_money_migration_documents` table. The upgrade converts every tenant and
 *   drops them, so their presence means the database has not been upgraded.
 * - **Pre-settings tenant.** A tenant with Invoice or Contract rows but no
 *   `tax_settings` row. Its documents predate tenant tax settings.
 * - **Tenantless documents.** An Invoice or Contract row (header or line)
 *   without a tenant. The current model writes none; such rows must be
 *   assigned to a tenant or deleted. Like the old schema, they refuse the
 *   whole database.
 * - **Old-format documents.** An issued Invoice or Contract without a money
 *   snapshot, or a line with neither a tax code nor a component snapshot.
 *   The current model never writes either, so they remain detectable after a
 *   `db:migrate --drop-columns` has removed the old columns.
 *
 * Delete this module, the `upgrade/` directory and its call sites together
 * once no supported version can have written old-format data.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import {
  isPostgresDatabase,
  usesPostgresDialect,
} from '@happyvertical/smrt-core';
import {
  type DatabaseInterface,
  permissionIndependentScanFor,
} from '@happyvertical/smrt-core/migrations';
import { rootMoneyDatabase } from '../document-money-internal.js';

/** The stable code on {@link CommerceDataNeedsUpgradeError}. */
export const COMMERCE_DATA_NEEDS_UPGRADE = 'COMMERCE_DATA_NEEDS_UPGRADE';

/** The CLI command that converts old-format data, optionally for one tenant. */
export function commerceMoneyUpgradeCommand(tenantId?: string): string {
  return tenantId
    ? `smrt db:upgrade-commerce-money --tenant-id ${tenantId}`
    : 'smrt db:upgrade-commerce-money';
}

/** Commerce found money data written by an earlier version. */
export class CommerceDataNeedsUpgradeError extends Error {
  readonly code = COMMERCE_DATA_NEEDS_UPGRADE;

  constructor(
    readonly detail: string,
    readonly tenantId?: string,
  ) {
    super(
      `${COMMERCE_DATA_NEEDS_UPGRADE}: ${detail} Run ${commerceMoneyUpgradeCommand(tenantId)} to upgrade it.`,
    );
    this.name = 'CommerceDataNeedsUpgradeError';
  }
}

/** Header and line tables whose rows carry tenant money. */
export const MONEY_DOCUMENT_TABLES = [
  'invoices',
  'invoice_line_items',
  'contracts',
  'contract_line_items',
] as const;

/** Columns only a pre-#4021 schema has. The upgrade drops each one. */
export const OLD_MONEY_COLUMNS = [
  ['tax_settings', 'money_model'],
  ['tax_settings', 'money_migration_id'],
  ['invoice_line_items', 'legacy_amount'],
  ['contract_line_items', 'legacy_amount'],
] as const;

/** Tables only a pre-#4021 schema has. The upgrade drops each one. */
export const OLD_MONEY_TABLES = ['commerce_money_migration_documents'] as const;

function rowsOf(result: { rows: unknown[] }): Array<Record<string, unknown>> {
  return result.rows as Array<Record<string, unknown>>;
}

async function tableExists(
  db: DatabaseInterface,
  table: string,
): Promise<boolean> {
  return !db.tableExists || (await db.tableExists(table));
}

/**
 * Every pre-#4021 column (`table.column`) and table still in the schema, in
 * one catalog query. Empty means the schema carries no old money storage.
 */
export async function findOldMoneySchema(
  db: DatabaseInterface,
): Promise<string[]> {
  const found: string[] = [];
  if (usesPostgresDialect(db)) {
    const result = await db.query(
      `SELECT table_name AS "table", column_name AS "column"
         FROM information_schema.columns
        WHERE table_schema = ANY (current_schemas(false))
          AND ((table_name = 'tax_settings'
                AND column_name IN ('money_model', 'money_migration_id'))
            OR (table_name IN ('invoice_line_items', 'contract_line_items')
                AND column_name = 'legacy_amount'))
       UNION ALL
       SELECT table_name AS "table", '' AS "column"
         FROM information_schema.tables
        WHERE table_schema = ANY (current_schemas(false))
          AND table_name = 'commerce_money_migration_documents'`,
    );
    for (const row of rowsOf(result))
      found.push(row.column ? `${row.table}.${row.column}` : String(row.table));
  } else {
    for (const [table, column] of OLD_MONEY_COLUMNS) {
      if (!(await tableExists(db, table))) continue;
      const result = await db.query(
        `SELECT name FROM pragma_table_info('${table}') WHERE name = ?`,
        column,
      );
      if (result.rows.length > 0) found.push(`${table}.${column}`);
    }
    for (const table of OLD_MONEY_TABLES) {
      const result = await db.query(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
        table,
      );
      if (result.rows.length > 0) found.push(table);
    }
  }
  return found.sort();
}

/**
 * Run a scan whose answer must not depend on the caller's table permissions.
 *
 * Under the PostgreSQL permission policies a principal sees only the rows it
 * may read, so a caller without invoice access would find no documents. On
 * PostgreSQL a host that declared how to run such a scan on this handle
 * (`declarePermissionIndependentScan`; an app-shell worker holds no connection
 * or address of its own, #6515) runs it, and may show it the caller's own
 * uncommitted rows. Otherwise the scan runs on a connection of its own, in a
 * transaction of its own that raises `smrt.system_context`, and sees committed
 * rows only. Either way no other statement of the caller runs with raised
 * rights, so concurrent statements on the caller's transaction keep their row
 * policies. With neither it throws: it never scans with the caller's own row
 * permissions, whose passing answer would be wrong and cached.
 * Callers return booleans or ids from the scan, never row data. SQLite and
 * other engines have no row policies and scan on `db` directly.
 */
async function withPermissionIndependentScan<T>(
  db: DatabaseInterface,
  scan: (db: DatabaseInterface) => Promise<T>,
): Promise<T> {
  if (!isPostgresDatabase(db)) return scan(db);
  const root = rootMoneyDatabase(db);
  const hostScan =
    permissionIndependentScanFor(db) ?? permissionIndependentScanFor(root);
  if (hostScan) return hostScan(scan);
  const url = (root as { url?: unknown }).url;
  if (typeof url !== 'string' || !url)
    throw new Error(
      'Commerce money detection on PostgreSQL needs a database with a connection URL, to scan on a connection of its own.',
    );
  const { getDatabase } = await import('@happyvertical/sql');
  // Uncached: the adapter caches pools by URL, so a cached handle would be
  // the caller's own pool, and closing it would wait on the caller's open
  // transaction. A one-connection pool of our own closes on its own.
  const own = (await getDatabase({
    type: 'postgres',
    url,
    cache: false,
    max: 1,
  } as Parameters<typeof getDatabase>[0])) as unknown as DatabaseInterface & {
    close?: () => Promise<void>;
  };
  try {
    if (!own.transaction)
      throw new Error('Commerce money detection needs transaction support.');
    return await own.transaction(async (tx) => {
      await tx.query("SELECT set_config('smrt.system_context', 'true', true)");
      return scan(tx);
    });
  } finally {
    await own.close?.();
  }
}

/** Whether any Invoice or Contract row, header or line, exists for a tenant. */
export async function tenantHasMoneyDocuments(
  db: DatabaseInterface,
  tenantId: string,
): Promise<boolean> {
  return withPermissionIndependentScan(db, async (scanDb) => {
    for (const table of MONEY_DOCUMENT_TABLES) {
      if (!(await tableExists(scanDb, table))) continue;
      const result = await scanDb.query(
        `SELECT 1 AS found FROM ${table} WHERE CAST(tenant_id AS TEXT) = ? LIMIT 1`,
        tenantId,
      );
      if (result.rows.length > 0) return true;
    }
    return false;
  });
}

/**
 * SQL selecting the tenant ids that hold old-format documents: an issued
 * header without a money snapshot, or a line with neither a tax code nor a
 * component snapshot (the current model writes one on every line it
 * computes). `tenantFilter` is appended to each branch's WHERE clause.
 */
async function oldFormatDocumentQueries(
  db: DatabaseInterface,
  tenantFilter: string,
): Promise<string[]> {
  const queries: string[] = [];
  const issued = (table: string, extra: string) =>
    `SELECT DISTINCT CAST(tenant_id AS TEXT) AS "tenantId" FROM ${table}
      WHERE tenant_id IS NOT NULL
        AND (status <> 'draft'${extra})
        AND COALESCE(CAST(money_snapshot_id AS TEXT), '') = ''${tenantFilter}`;
  const taxed = (table: string) =>
    `SELECT DISTINCT CAST(tenant_id AS TEXT) AS "tenantId" FROM ${table}
      WHERE tenant_id IS NOT NULL
        AND tax_code_id IS NULL
        AND tax_components_json IS NULL${tenantFilter}`;
  if (await tableExists(db, 'invoices'))
    queries.push(
      issued('invoices', " OR COALESCE(CAST(ar_journal_id AS TEXT), '') <> ''"),
    );
  if (await tableExists(db, 'contracts')) queries.push(issued('contracts', ''));
  for (const table of ['invoice_line_items', 'contract_line_items'])
    if (await tableExists(db, table)) queries.push(taxed(table));
  return queries;
}

/** A money row without a tenant: the current model never writes one. */
export interface TenantlessMoneyDocument {
  table: (typeof MONEY_DOCUMENT_TABLES)[number];
  id: string;
}

/**
 * @internal Operator-only: every Invoice or Contract row, header or line,
 * that has no tenant. It ignores the caller's row permissions and returns
 * document ids, so it is not exported from the package entry.
 */
export async function findTenantlessMoneyDocuments(
  db: DatabaseInterface,
  limit?: number,
): Promise<TenantlessMoneyDocument[]> {
  return withPermissionIndependentScan(db, async (scanDb) => {
    const found: TenantlessMoneyDocument[] = [];
    for (const table of MONEY_DOCUMENT_TABLES) {
      if (!(await tableExists(scanDb, table))) continue;
      const result = await scanDb.query(
        `SELECT CAST(id AS TEXT) AS id FROM ${table} WHERE tenant_id IS NULL ORDER BY id${
          limit ? ` LIMIT ${Math.trunc(limit)}` : ''
        }`,
      );
      for (const row of rowsOf(result))
        found.push({ table, id: String(row.id) });
      if (limit && found.length >= limit) return found.slice(0, limit);
    }
    return found;
  });
}

/** Why one tenant needs the upgrade. */
export interface TenantMoneyUpgradeNeed {
  tenantId: string;
  /**
   * - `legacy-marker`: the pre-#4021 switch keeps the tenant's documents in
   *   the old tax-inclusive line format.
   * - `interrupted-migration`: a pre-#4021 tenant migration never finished.
   * - `missing-settings`: documents but no tenant tax settings.
   * - `old-format-documents`: an issued document without a money snapshot,
   *   or a line with neither a tax code nor a component snapshot.
   */
  reason:
    | 'legacy-marker'
    | 'interrupted-migration'
    | 'missing-settings'
    | 'old-format-documents';
}

/** The full database view: old schema storage and every tenant to convert. */
export interface CommerceMoneyUpgradeStatus {
  oldSchema: string[];
  /** Money rows without a tenant; assign or delete them (not converted). */
  tenantlessDocuments: TenantlessMoneyDocument[];
  tenants: TenantMoneyUpgradeNeed[];
}

/**
 * Operator-only: scan the whole database for old-format money data. For
 * `smrt db:status`, `smrt app doctor` and the upgrade command; never wire it
 * into a principal-facing surface, because it ignores the caller's row
 * permissions and returns tenant and document ids. The runtime uses the
 * cached per-tenant check {@link assertTenantMoneyCurrent} instead.
 */
export async function findCommerceMoneyUpgradeNeeds(
  db: DatabaseInterface,
): Promise<CommerceMoneyUpgradeStatus> {
  const oldSchema = await findOldMoneySchema(db);
  const tenants = await withPermissionIndependentScan(db, async (scanDb) => {
    const needs = new Map<string, TenantMoneyUpgradeNeed['reason']>();
    const hasSettings = await tableExists(scanDb, 'tax_settings');
    if (hasSettings && oldSchema.includes('tax_settings.money_model')) {
      const markers = await scanDb.query(
        `SELECT CAST(tenant_id AS TEXT) AS "tenantId", money_model AS "model"
           FROM tax_settings
          WHERE money_model <> 'v2'`,
      );
      for (const row of rowsOf(markers))
        needs.set(
          String(row.tenantId),
          row.model === 'migrating' ? 'interrupted-migration' : 'legacy-marker',
        );
    }
    for (const table of ['invoices', 'contracts'] as const) {
      if (!(await tableExists(scanDb, table))) continue;
      const orphans = await scanDb.query(
        hasSettings
          ? `SELECT DISTINCT CAST(d.tenant_id AS TEXT) AS "tenantId"
               FROM ${table} d
              WHERE d.tenant_id IS NOT NULL
                AND NOT EXISTS (
                  SELECT 1 FROM tax_settings s
                   WHERE CAST(s.tenant_id AS TEXT) = CAST(d.tenant_id AS TEXT))`
          : `SELECT DISTINCT CAST(tenant_id AS TEXT) AS "tenantId"
               FROM ${table} WHERE tenant_id IS NOT NULL`,
      );
      for (const row of rowsOf(orphans)) {
        const tenantId = String(row.tenantId);
        if (!needs.has(tenantId)) needs.set(tenantId, 'missing-settings');
      }
    }
    for (const sql of await oldFormatDocumentQueries(scanDb, '')) {
      for (const row of rowsOf(await scanDb.query(sql))) {
        const tenantId = String(row.tenantId);
        if (!needs.has(tenantId)) needs.set(tenantId, 'old-format-documents');
      }
    }
    return [...needs]
      .map(([tenantId, reason]) => ({ tenantId, reason }))
      .sort((left, right) =>
        left.tenantId < right.tenantId
          ? -1
          : left.tenantId > right.tenantId
            ? 1
            : 0,
      );
  });
  const tenantlessDocuments = await findTenantlessMoneyDocuments(db);
  return { oldSchema, tenantlessDocuments, tenants };
}

/**
 * Databases and tenants already proven current. A database is keyed by its
 * connection URL when it has a durable one (so every request executor of a
 * PostgreSQL app shares one entry), else by its root executor object.
 */
const currentByUrl = new Map<
  string,
  { schema: boolean; tenants: Set<string> }
>();
const currentByObject = new WeakMap<
  object,
  { schema: boolean; tenants: Set<string> }
>();
/**
 * Checks in flight, by database key and tenant (`''` for the schema check):
 * concurrent callers share one scan instead of racing their own.
 */
const inFlight = new Map<string, Promise<void>>();
const objectKeys = new WeakMap<object, string>();
let nextObjectKey = 0;

function inFlightKey(db: DatabaseInterface, tenantId: string): string {
  const root = rootMoneyDatabase(db);
  const url = (root as { url?: unknown }).url;
  let base: string;
  if (typeof url === 'string' && url && !url.includes(':memory:'))
    base = `url:${url}`;
  else {
    base = objectKeys.get(root as object) ?? `object:${nextObjectKey++}`;
    objectKeys.set(root as object, base);
  }
  return `${base}\0${tenantId}`;
}

async function shareInFlight(
  key: string,
  check: () => Promise<void>,
): Promise<void> {
  const running = inFlight.get(key);
  if (running) return running;
  const started = check().finally(() => inFlight.delete(key));
  inFlight.set(key, started);
  return started;
}

function currentState(db: DatabaseInterface): {
  schema: boolean;
  tenants: Set<string>;
} {
  const root = rootMoneyDatabase(db);
  const url = (root as { url?: unknown }).url;
  if (typeof url === 'string' && url && !url.includes(':memory:')) {
    let state = currentByUrl.get(url);
    if (!state) {
      state = { schema: false, tenants: new Set() };
      currentByUrl.set(url, state);
    }
    return state;
  }
  let state = currentByObject.get(root as object);
  if (!state) {
    state = { schema: false, tenants: new Set() };
    currentByObject.set(root as object, state);
  }
  return state;
}

/**
 * @internal Forget every passing result, as a process restart would. For
 * tests that rewrite a database into an old format mid-process.
 */
export function forgetCommerceMoneyChecks(): void {
  currentByUrl.clear();
}

/** Set while an upgrade converts old-format data in this async context. */
const upgradeScope = new AsyncLocalStorage<true>();

/**
 * @internal Run the upgrade's own work past the old-format checks, so it can
 * seed settings and recompute converted drafts through the runtime. Only the
 * async context of `operation` is exempt; `tx` documents the executor.
 */
export async function withCommerceMoneyUpgradeExecutor<T>(
  _tx: DatabaseInterface,
  operation: () => Promise<T>,
): Promise<T> {
  return upgradeScope.run(true, operation);
}

/**
 * Refuse a database whose schema still carries pre-#4021 money storage, or
 * that holds money documents without a tenant.
 * Only a passing result is cached, so a database upgraded while the process
 * runs is accepted on the next call.
 */
export async function assertCommerceMoneySchemaCurrent(
  db: DatabaseInterface,
): Promise<void> {
  if (upgradeScope.getStore()) return;
  const state = currentState(db);
  if (state.schema) return;
  await shareInFlight(inFlightKey(db, ''), () =>
    checkCommerceMoneySchema(db, state),
  );
}

async function checkCommerceMoneySchema(
  db: DatabaseInterface,
  state: { schema: boolean },
): Promise<void> {
  const old = await findOldMoneySchema(db);
  if (old.length > 0)
    throw new CommerceDataNeedsUpgradeError(
      `The database holds commerce money data from an earlier version (${old.join(', ')}).`,
    );
  // The refusal names no document: the scan ignores the caller's row
  // permissions, so only the upgrade report lists identities.
  if ((await findTenantlessMoneyDocuments(db, 1)).length > 0)
    throw new CommerceDataNeedsUpgradeError(
      'The database holds commerce money documents without a tenant; the upgrade lists them to assign to a tenant or delete.',
    );
  state.schema = true;
}

/**
 * Refuse a tenant whose money data predates the current model: first the
 * database-wide schema check, then old-format documents and documents
 * without tenant tax settings. Each database and tenant is checked once per
 * process once it passes.
 */
export async function assertTenantMoneyCurrent(
  db: DatabaseInterface,
  tenantId: string,
): Promise<void> {
  if (upgradeScope.getStore()) return;
  const state = currentState(db);
  if (state.tenants.has(tenantId)) return;
  await assertCommerceMoneySchemaCurrent(db);
  await shareInFlight(inFlightKey(db, tenantId), () =>
    checkTenantMoney(db, tenantId, state),
  );
}

async function checkTenantMoney(
  db: DatabaseInterface,
  tenantId: string,
  state: { tenants: Set<string> },
): Promise<void> {
  if (state.tenants.has(tenantId)) return;
  const stale = await withPermissionIndependentScan(db, async (scanDb) => {
    const settings = (await tableExists(scanDb, 'tax_settings'))
      ? await scanDb.query(
          'SELECT 1 AS found FROM tax_settings WHERE CAST(tenant_id AS TEXT) = ? LIMIT 1',
          tenantId,
        )
      : { rows: [] };
    if (settings.rows.length === 0) {
      for (const table of MONEY_DOCUMENT_TABLES) {
        if (!(await tableExists(scanDb, table))) continue;
        const found = await scanDb.query(
          `SELECT 1 AS found FROM ${table} WHERE CAST(tenant_id AS TEXT) = ? LIMIT 1`,
          tenantId,
        );
        if (found.rows.length > 0) return 'missing-settings' as const;
      }
      return null;
    }
    for (const sql of await oldFormatDocumentQueries(
      scanDb,
      ' AND CAST(tenant_id AS TEXT) = ?',
    ))
      if ((await scanDb.query(`${sql} LIMIT 1`, tenantId)).rows.length > 0)
        return 'old-format-documents' as const;
    return null;
  });
  if (stale === 'old-format-documents')
    throw new CommerceDataNeedsUpgradeError(
      `Tenant ${tenantId} has commerce documents in an earlier version's money format.`,
      tenantId,
    );
  if (stale === 'missing-settings')
    throw new CommerceDataNeedsUpgradeError(
      `Tenant ${tenantId} has commerce documents but no tenant tax settings.`,
      tenantId,
    );
  state.tenants.add(tenantId);
}

/**
 * Refuse a money document row hydrated from the database while its tenant (or,
 * for a tenantless row, the database) still holds old-format money data.
 * Models call it from `initialize()`, so every collection read is covered,
 * including generated STI subtype collections and unscoped reads.
 */
export async function assertHydratedMoneyRowCurrent(row: {
  readonly db: DatabaseInterface;
  readonly tenantId: string | null;
}): Promise<void> {
  if (upgradeScope.getStore()) return;
  if (row.tenantId) await assertTenantMoneyCurrent(row.db, row.tenantId);
  else await assertCommerceMoneySchemaCurrent(row.db);
}
