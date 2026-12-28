import type { DatabaseInterface } from '@happyvertical/sql';
import { isPerConnectionMemoryUrl } from './utils/database-url.js';

/**
 * Cache for verified table existence checks.
 *
 * Prevents redundant `tableExists()` round-trips in `Collection.create()` and
 * `SmrtObject.save()`. On high-latency connections (e.g. Postgres over Tailscale),
 * each check adds ~100ms — this eliminates all but the first check per table per DB.
 *
 * Scoped per database URL to prevent cross-database contamination in multi-DB
 * scenarios. PostgreSQL callers scope to the handle because credentials and
 * search_path defaults can differ between handles for the same database.
 * Tests can clear both caches with `resetVerifiedTables()`.
 *
 * @see https://github.com/happyvertical/smrt/issues/970
 * @packageDocumentation
 */

/**
 * Map of dbUrl → Set<tableName>.
 * Keyed by table name (not class name) so STI classes sharing a table only check once.
 */
const verifiedTablesByUrl = new Map<string, Set<string>>();
let verifiedTablesByHandle = new WeakMap<DatabaseInterface, Set<string>>();

type VerificationKey = string | DatabaseInterface;

function tablesFor(key: VerificationKey): Set<string> | undefined {
  return typeof key === 'string'
    ? verifiedTablesByUrl.get(key)
    : verifiedTablesByHandle.get(key);
}

/**
 * Check if a table has been verified for a given database.
 */
export function isTableVerified(
  key: VerificationKey,
  tableName: string,
): boolean {
  return tablesFor(key)?.has(tableName) ?? false;
}

/**
 * Mark a table as verified for a given database.
 */
export function markTableVerified(
  key: VerificationKey,
  tableName: string,
): void {
  let tables = tablesFor(key);
  if (!tables) {
    tables = new Set();
    if (typeof key === 'string') verifiedTablesByUrl.set(key, tables);
    else verifiedTablesByHandle.set(key, tables);
  }
  tables.add(tableName);
}

/**
 * Clear all verified table caches.
 * Call this in test setup to ensure isolation between test files.
 */
export function resetVerifiedTables(): void {
  verifiedTablesByUrl.clear();
  verifiedTablesByHandle = new WeakMap();
}

const memoryVerificationKeys = new WeakMap<DatabaseInterface, string>();
let nextMemoryVerificationId = 0;

export function getVerificationKey(db: DatabaseInterface): string {
  const dbWithConfig = db as DatabaseInterface & {
    dbid?: string;
    config?: { dbid?: string; url?: string };
  };

  const dbid = dbWithConfig.dbid || dbWithConfig.config?.dbid;
  if (dbid) {
    return dbid;
  }

  const dbUrl = db.url || dbWithConfig.config?.url;
  if (dbUrl && !isPerConnectionMemoryUrl(dbUrl)) {
    return dbUrl;
  }

  let memoryKey = memoryVerificationKeys.get(db);
  if (!memoryKey) {
    nextMemoryVerificationId += 1;
    memoryKey = `memory:${nextMemoryVerificationId}`;
    memoryVerificationKeys.set(db, memoryKey);
  }

  return memoryKey;
}
