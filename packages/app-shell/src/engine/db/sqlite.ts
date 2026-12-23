// SQLite: the desktop database, and every SQLite-only construct of the engine
// (`VACUUM INTO` snapshots and copies, `sqlite_master`, PRAGMAs, rowid). Nothing
// outside `engine/db/` may contain SQLite SQL.

import { join } from 'node:path';
import { getDatabase } from '@happyvertical/sql';

/**
 * How app.db of a data directory opens.
 *
 * LibSQL publishes no Android build, so there app.db opens on Node's built-in
 * SQLite through the SDK's secure driver, which requires the app's private
 * directory and refuses a database outside it.
 */
export function sqliteOptions(
  dataDir: string,
  platform: string = process.platform,
  env: NodeJS.ProcessEnv = process.env,
) {
  const url = join(dataDir, 'app.db');
  if (platform !== 'android') return { type: 'sqlite', url };
  return {
    type: 'sqlite',
    url,
    secureFile: {
      driver: 'node:sqlite',
      custody: 'trusted-parent',
      root: dataDir,
      appPrivateRoot: env.SMRT_APP_PRIVATE_ROOT,
    },
  };
}

/** Open app.db of a data directory. */
export function openSqlite(dataDir: string) {
  return getDatabase(sqliteOptions(dataDir) as any);
}

const literal = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** One consistent standalone copy of the database at `file` (`VACUUM INTO`). */
export async function copyDatabaseTo(db: any, file: string): Promise<void> {
  await db.query(`VACUUM INTO ${literal(file)}`);
}

// ---------- portable export: the pragmas (the tables: sqlite-portable.ts) ----------

type Handle = any;

export async function integrityCheck(h: Handle) {
  return (await h.query('PRAGMA integrity_check')).rows as Array<
    Record<string, unknown>
  >;
}

export async function checkpoint(h: Handle) {
  await h.query('PRAGMA wal_checkpoint(TRUNCATE)');
}

export async function foreignKeysOff(h: Handle) {
  await h.query('PRAGMA foreign_keys = OFF');
}
