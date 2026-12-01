/**
 * `POST /api/shell/undo?target=live|draft` (no body): undo the last change of
 * that copy (default `live`; refused, naming the draft, while a draft is open).
 * -> the change result { version, summary, statements,
 *    appRestartMs, ... }; 409 when the change was purged by clean up.
 *    Undoing a type change would overwrite newer data with the archived
 *    originals, so that one is an Approval: 202
 *    `{ status: 'pending_approval', approvalId, summary, preview }`.
 */

import { isPending, runCommand } from '#lib/server/builder.js';
import { guarded, json, ownerOf } from '#lib/server/http.js';
import { runAs } from '#lib/server/owner.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  const target = 'live';
  const out = await runAs(owner, () =>
    runCommand({ type: 'undo' }, owner, target, 'owner'),
  );
  return isPending(out) ? json(out, 202) : json(out);
});
