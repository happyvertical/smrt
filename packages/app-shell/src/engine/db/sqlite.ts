// SQLite: the desktop database, and every SQLite-only construct of the engine
// (`VACUUM INTO` snapshots and copies, `sqlite_master`, PRAGMAs, rowid). Nothing
// outside `engine/db/` may contain SQLite SQL.

import { join } from 'node:path';
import {
  windowsSqliteOptions,
  writeWindowsSqliteCopy,
} from '@happyvertical/smrt-app-runtime/windows-storage';
import { getDatabase, type SqliteOptions } from '@happyvertical/sql';
import { useWindowsBuiltinSqlite } from './sqlite-storage.ts';

/**
 * How app.db of a data directory opens.
 *
 * LibSQL has no Android or Windows ARM64 binding. On those targets, open
 * through the SDK's secure built-in driver with the platform's custody rule.
 */
export function sqliteOptions(
  dataDir: string,
  platform: string = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  arch: string = process.arch,
): SqliteOptions & { type: 'sqlite' } {
  const url = join(dataDir, 'app.db');
  if (useWindowsBuiltinSqlite(platform, arch))
    return { type: 'sqlite', url, secureFile: windowsSqliteOptions(url) };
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
  return getDatabase(sqliteOptions(dataDir));
}

const literal = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** One consistent standalone copy of the database at `file` (`VACUUM INTO`). */
export async function copyDatabaseTo(db: any, file: string): Promise<void> {
  const copy = async () => {
    await db.query(`VACUUM INTO ${literal(file)}`);
  };
  if (useWindowsBuiltinSqlite()) await writeWindowsSqliteCopy(file, copy);
  else await copy();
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
