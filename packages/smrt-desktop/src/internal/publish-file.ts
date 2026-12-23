import { lstatSync, renameSync } from 'node:fs';
import { link } from 'node:fs/promises';

/**
 * Move a complete file to `path`, or throw `EEXIST` when `path` exists. The
 * caller still removes `temporary`.
 *
 * A hard link does this atomically. Android refuses hard links to apps; there
 * the app's one server process is the only writer of its private storage, so
 * checking first and renaming is enough.
 */
export async function publishFile(
  temporary: string,
  path: string,
  platform: NodeJS.Platform = process.platform,
): Promise<void> {
  if (platform !== 'android') return link(temporary, path);
  // Synchronous, so no other call in this process runs between the two steps.
  const exists = lstatSync(path, { throwIfNoEntry: false }) !== undefined;
  if (exists) {
    throw Object.assign(new Error('the file already exists'), {
      code: 'EEXIST',
    });
  }
  renameSync(temporary, path);
}
