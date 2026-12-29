/**
 * Owner only, local profile only: this computer's place at the product's hosted
 * service. Page only, no MCP tool: the one-time code is a credential.
 *
 * `POST { code? }` connects with the code; without one it finishes a try that
 * was cut off, or asks about the plan again. `DELETE` disconnects this
 * computer. Both answer with the backup state; `account` in it is null when
 * the product has no such service.
 */
import { backupResponse, parseConnect } from '#lib/server/backup.js';
import { guarded, ownerOf, readJson } from '#lib/server/http.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = guarded(async (event) => {
  const { tenantId } = await ownerOf(event);
  const body = await readJson(event.request);
  return backupResponse((backup) =>
    backup.connect(tenantId, parseConnect(body)),
  );
});

export const DELETE: RequestHandler = guarded(async (event) => {
  const { tenantId } = await ownerOf(event);
  return backupResponse((backup) => backup.disconnect(tenantId));
});
