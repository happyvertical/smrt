/** Windows storage custody for a local app's additional SQLite files. */
import { win32 } from 'node:path';
import type { SecureSqliteFileOptions } from '@happyvertical/sql';
import { custodyContext } from './custody-context.js';
import { unsafeFilesystemEntry } from './local-runtime-error.js';
import { buildAllowListedEnvironment } from './windows-acl-inspector.js';
import {
  createWindowsDatabaseVerifier,
  preparePrivateWindowsTree,
  walkWindowsChain,
} from './windows-custody.js';
import { validateWindowsPath, windowsPathComponents } from './windows-paths.js';

const SIDECARS = ['-journal', '-wal', '-shm'];

/** Pass just the OS inputs Windows custody needs through a worker boundary. */
export { buildAllowListedEnvironment as windowsCustodyEnvironment };

function windowsRuntime() {
  const context = custodyContext();
  if (context.platform !== 'win32')
    throw unsafeFilesystemEntry('Windows storage custody requires Windows.');
  return context.windows;
}

/** Lock a new directory before writing into it, or verify an existing directory. */
export function prepareWindowsStorageDirectory(
  path: string,
  exclusive = false,
): void {
  const directory = validateWindowsPath(path, 'Local application directory');
  preparePrivateWindowsTree(windowsRuntime(), { directory, exclusive });
}

/** Apply the runtime's private-directory and file policy during SDK acquisition. */
export function windowsSqliteOptions(path: string) {
  // Reserve room for the longest of SQLite's sidecar suffixes.
  const database = validateWindowsPath(path, 'Local application database', 8);
  const root = win32.dirname(database);
  return {
    driver: 'node:sqlite',
    custody: 'trusted-parent',
    root,
    windowsCustody: {
      verify: createWindowsDatabaseVerifier(windowsRuntime(), {
        custodyRoot: root,
        database,
        sidecars: SIDECARS,
      }),
    },
  } satisfies SecureSqliteFileOptions;
}

/** Bracket a SQLite copy with custody and verify that it creates a new file. */
export async function writeWindowsSqliteCopy(
  path: string,
  write: () => Promise<void>,
): Promise<void> {
  const database = validateWindowsPath(
    path,
    'Local application database copy',
    8,
  );
  const rt = windowsRuntime();
  const { root, windowsCustody } = windowsSqliteOptions(database);
  const chain = windowsPathComponents(root);
  windowsCustody.verify(chain);
  for (const file of [database, ...SIDECARS.map((suffix) => database + suffix)])
    if (walkWindowsChain(rt, file, 'file').complete)
      throw unsafeFilesystemEntry(
        `The database copy target already exists: ${file}`,
      );
  await write();
  windowsCustody.verify([...chain, database]);
}
