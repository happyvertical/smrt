/**
 * Owner only, local profile only: the recovery code. Page only, no MCP tool.
 *
 * `POST` -> `{ code }`: a new code, shown this once. A secret: never logged or
 * stored, and refused (409 `code_exists`) once one was confirmed.
 * `PUT { code }` -> the state: the typed code proves that it was kept, or joins
 * this computer to the vault account it belongs to.
 */
import { backupResponse } from '#lib/server/backup.js';
import { guarded, ownerOf, readJson } from '#lib/server/http.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = guarded(async (event) => {
  const { tenantId } = await ownerOf(event);
  return backupResponse((backup) => backup.createCode(tenantId));
});

export const PUT: RequestHandler = guarded(async (event) => {
  const { tenantId } = await ownerOf(event);
  const { code } = await readJson(event.request);
  return backupResponse((backup) => backup.confirmCode(tenantId, code));
});
