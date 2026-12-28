// A private, consistent copy of the running app's data for one backup (#6445).
//
// The CLI's backup reads a stopped app's data root. This app is running, so it
// gets a copy instead: each open SQLite database is written by the connection
// that owns it (`VACUUM INTO`, one committed state), never read as a file, and
// every other file is copied while the app's change queue waits. A second
// SQLite library never touches a live database file.
import { chmod, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  leaveOutIssuedAccess,
  PHONE_ACCESS_STATE_PATHS,
} from '@happyvertical/smrt-app-runtime';
import {
  copyTree,
  APPLICATION_DATABASE as SHELL_DATABASE,
} from '@happyvertical/smrt-cli/local-services';
import type { DatabaseInterface } from '@happyvertical/sql';
import {
  prepareSqliteDirectory,
  useWindowsBuiltinSqlite,
} from '../../engine/db/sqlite-storage.ts';
import { DRAFT_DIRNAME, getDraftSlot, getHost, getShellDb } from './host.ts';

/** The engine's database file, under the live app's directory. */
const APP_DATABASE = 'app.db';
/** The live app's directory under the data root (host.ts). */
export const USER_APP_DIRNAME = 'user-app';
const SIDECARS = ['', '-wal', '-shm', '-journal'];

async function copyShellDatabase(
  db: DatabaseInterface,
  path: string,
): Promise<void> {
  await db.query(`VACUUM INTO '${path.replaceAll("'", "''")}'`);
  await chmod(path, 0o600);
}

/** Copy the running local app's data root to the new directory `destination`. */
export async function copyRunningApp(
  root: string,
  destination: string,
): Promise<void> {
  const privateDirectory = async (directory: string) => {
    if (useWindowsBuiltinSqlite())
      prepareSqliteDirectory(directory, { exclusive: true });
    else await mkdir(directory, { mode: 0o700 });
  };
  await privateDirectory(destination);
  try {
    const db = await getShellDb();
    // An app that cannot open has no one writing its file: it is copied as it
    // is, because its backup may be what repairs it.
    const live = await getHost().catch(() => null);
    const draft = live ? ((await getDraftSlot())?.host ?? null) : null;
    // Which phones may connect is this computer's own, not its data.
    const skip = new Set<string>(PHONE_ACCESS_STATE_PATHS);
    const open = (path: string) => {
      for (const suffix of SIDECARS) skip.add(`${path}${suffix}`);
      return join(destination, path);
    };
    const rest = async () => {
      if (draft) {
        await privateDirectory(join(destination, DRAFT_DIRNAME));
        await draft.copyDatabase(open(`${DRAFT_DIRNAME}/${APP_DATABASE}`));
      }
      const shell = open(SHELL_DATABASE);
      await copyShellDatabase(db, shell);
      // Nor are its app tokens and its signed-in sessions.
      await leaveOutIssuedAccess(shell);
      await copyTree(root, destination, skip);
    };
    if (!live) return await rest();
    await privateDirectory(join(destination, USER_APP_DIRNAME));
    await live.copyDatabase(open(`${USER_APP_DIRNAME}/${APP_DATABASE}`), rest);
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw error;
  }
}
