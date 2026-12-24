/**
 * Owner only, local profile only: restore.
 *
 * `POST { source: 'folder' | 'vault', folder?, set?, snapshot?, code?,
 * originRetired?, expectHead?, acceptUnverifiedHead? }` fetches and checks the
 * backup and leaves it for the next start, which puts it in place; the desktop
 * app starts again by itself. The replaced data is kept. -> the state.
 * `DELETE` forgets a restore that waits. -> the state.
 */
import { backupResponse, parseRestoreChoice } from '#lib/server/backup.js';
import { guarded, ownerOf, readJson } from '#lib/server/http.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = guarded(async (event) => {
  const { tenantId } = await ownerOf(event);
  const body = await readJson(event.request);
  return backupResponse((backup) =>
    backup.prepareRestore(tenantId, parseRestoreChoice(body)),
  );
});

export const DELETE: RequestHandler = guarded(async (event) => {
  const { tenantId } = await ownerOf(event);
  return backupResponse((backup) => backup.cancelRestore(tenantId));
});
