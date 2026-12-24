/**
 * Owner only, local profile only: `POST /api/shell/backup/restore/find`
 * `{ folder }` -> `{ sets: { id, needsCode, snapshots: { id, at, byteSize }[] }[] }`,
 * this app's backups in that folder. Reads only; a POST because a path does not
 * belong in a URL.
 */
import { BackupRefusal, backupResponse } from '#lib/server/backup.js';
import { guarded, ownerOf, readJson } from '#lib/server/http.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = guarded(async (event) => {
  await ownerOf(event);
  const { folder } = await readJson(event.request);
  return backupResponse((backup) => {
    if (typeof folder !== 'string') throw new BackupRefusal('invalid');
    return backup.look(folder);
  });
});
