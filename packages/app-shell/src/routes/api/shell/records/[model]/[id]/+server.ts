/**
 * One record (GET and PUT: the owner, or staff within the models the owner
 * granted them, #5197; DELETE: the owner only). The copy is named by
 * `?target=live|draft` (default `live`).
 *
 * `GET    /api/shell/records/<Model>/<id>` -> the record
 * `PUT    /api/shell/records/<Model>/<id>` body = changed fields -> the record
 * `DELETE /api/shell/records/<Model>/<id>`
 *   live:  does NOT delete: it creates an Approval and answers 202
 *          { status: 'pending_approval', approvalId, summary, preview }. The
 *          record goes only when the owner approves.
 *   draft: deletes at once (a draft's records are throw-away test data) and
 *          answers 200 { deleted: id }.
 */

import { isPending, requestRecordDelete } from '#lib/server/builder.js';
import { guestPreflight, runGuestRead } from '#lib/server/guest-access.js';
import { hostFor } from '#lib/server/host.js';
import {
  callerOf,
  guarded,
  ident,
  json,
  ownerOf,
  principalOfCaller,
  readJson,
} from '#lib/server/http.js';
import type { RequestHandler } from './$types';

export const OPTIONS: RequestHandler = (event) => guestPreflight(event);

export const GET: RequestHandler = guarded(async (event) => {
  const who = await callerOf(event, { allowGuest: true });
  const model = ident(event.params.model, 'model');
  const id = ident(event.params.id, 'id');
  if (who.kind === 'guest') {
    return runGuestRead(event, who.guest, async ({ host, caller }) =>
      json(await host.get(caller, model, id)),
    );
  }
  const host = await hostFor('live');
  return json(
    await host.get(await principalOfCaller(who, host.def), model, id),
  );
});

export const PUT: RequestHandler = guarded(async (event) => {
  const who = await callerOf(event);
  const data = await readJson(event.request);
  const host = await hostFor('live');
  return json(
    await host.update(
      await principalOfCaller(who, host.def),
      ident(event.params.model, 'model'),
      ident(event.params.id, 'id'),
      data,
    ),
  );
});

export const DELETE: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  const out = await requestRecordDelete(
    ident(event.params.model, 'model'),
    ident(event.params.id, 'id'),
    owner,
    'live',
  );
  return isPending(out) ? json(out, 202) : json(out);
});
