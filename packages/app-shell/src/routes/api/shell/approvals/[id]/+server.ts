/**
 * `POST /api/shell/approvals/<id>` body `{ "approve": true | false }`: the
 * owner decides. Approve applies the change; deny only records. Goes through
 * `Approval.decide` -> `decideApproval`, the only place the engine's
 * `approved` flag is set (its one other caller is the owner's review-page
 * Publish, `publishOwnDraft`).
 * -> { id, status: 'approved' | 'denied' | 'failed' | 'unknown', result?, error? }
 * (`unknown`: the change's outcome could not be told; the app's next open settles it)
 * 404 unknown id, 409 already decided.
 */

import { ApprovalCollection } from '#lib/objects/Approval.js';
import { type ApprovalAction, parseJson } from '#lib/server/approvals.js';
import { getShellDb } from '#lib/server/host.js';
import {
  guarded,
  HttpError,
  ident,
  json,
  ownerOf,
  readJson,
} from '#lib/server/http.js';
import { runAs } from '#lib/server/owner.js';
import { isPhoneRequest } from '#lib/server/phone-sessions.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  const id = ident(event.params.id, 'id');
  const body = await readJson(event.request);
  if (typeof body.approve !== 'boolean')
    throw new HttpError(400, '`approve` must be true or false');
  const approval = await (
    await ApprovalCollection.create({ db: await getShellDb() })
  ).get(id);
  if (!approval) throw new HttpError(404, 'approval not found');
  if (approval.status !== 'pending')
    throw new HttpError(409, `approval is already ${approval.status}`);
  // A backup is restored from this computer only.
  if (
    (parseJson(approval.command) as ApprovalAction | null)?.kind ===
      'restore-backup' &&
    (await isPhoneRequest(event))
  )
    throw new HttpError(403, 'decide this on the computer the app runs on');
  return json(
    await runAs(owner, () => approval.decide(body.approve as boolean)),
  );
});
