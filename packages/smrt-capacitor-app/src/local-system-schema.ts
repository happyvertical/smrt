import type { DatabaseInterface } from '@happyvertical/sql';

/** The installed runtime owns these three system tables. Product migrations
 * run separately inside the same setup transaction. */
export async function createLocalSystemTables(executor: DatabaseInterface) {
  await executor.query(`CREATE TABLE _smrt_mobile_profile (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1), application TEXT NOT NULL,
    datasetId TEXT NOT NULL, actorUserId TEXT NOT NULL, tenantId TEXT NOT NULL UNIQUE, ownerName TEXT NOT NULL
  )`);
  await executor.query(
    `CREATE TABLE _smrt_mobile_migrations (version INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE)`,
  );
  await executor.query(`CREATE TABLE _smrt_mobile_assets (
    tenantId TEXT NOT NULL, key TEXT NOT NULL, ordinal INTEGER NOT NULL,
    byteLength INTEGER NOT NULL, payload TEXT NOT NULL,
    PRIMARY KEY (tenantId, key, ordinal),
    FOREIGN KEY (tenantId) REFERENCES _smrt_mobile_profile (tenantId)
  )`);
}

export async function hasExistingData(executor: DatabaseInterface) {
  // Android creates its locale table even in a brand new database. Exempt
  // only that system schema, never arbitrary data under the same name.
  const existing = await executor.query(
    `SELECT 1 FROM sqlite_master
       WHERE type IN ('table', 'view') AND substr(name, 1, 7) != 'sqlite_'
       AND NOT (type = 'table' AND name = 'android_metadata'
                AND sql = 'CREATE TABLE android_metadata (locale TEXT)')
       LIMIT 1`,
  );
  return existing.rows.length > 0;
}
