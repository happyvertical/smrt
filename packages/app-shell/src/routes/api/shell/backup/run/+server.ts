/**
 * Owner only, local profile only: `POST /api/shell/backup/run` starts a backup
 * and answers at once with the state; `running` turns false when it is done.
 */
import { backupResponse } from '#lib/server/backup.js';
import { guarded, ownerOf } from '#lib/server/http.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = guarded(async (event) => {
  const { tenantId } = await ownerOf(event);
  return backupResponse((backup) => backup.run(tenantId));
});
