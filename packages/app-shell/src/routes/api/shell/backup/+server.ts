/**
 * Owner only, local profile only (a 404 in the hosted app): backup.
 *
 * `GET /api/shell/backup` -> `BackupState` (`backup.ts`): `{ target, folder,
 * schedule, vaultOffered, code, running, nextRunAt, last, problem, vault,
 * restore }`.
 *
 * `PUT /api/shell/backup` `{ target?, folder?, schedule? }` -> the new state.
 * Refusals carry a `code`.
 */

import { backupResponse, parseBackupChanges } from '#lib/server/backup.js';
import { guarded, ownerOf, readJson } from '#lib/server/http.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = guarded(async (event) => {
  const { tenantId } = await ownerOf(event);
  return backupResponse((backup) => backup.state(tenantId));
});

export const PUT: RequestHandler = guarded(async (event) => {
  const { tenantId } = await ownerOf(event);
  const body = await readJson(event.request);
  return backupResponse((backup) =>
    backup.update(tenantId, parseBackupChanges(body)),
  );
});
