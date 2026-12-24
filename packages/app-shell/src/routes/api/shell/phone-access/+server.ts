/**
 * Owner only, local profile only (a 404 in the hosted app): phone access.
 *
 * `GET /api/shell/phone-access` -> `PhoneAccessState` (`phone-access.ts`):
 * `{ available, enabled, running, problem, port, lan, tailnet, tailnetHost,
 * relay, phones }`. `relay` is null unless the product has a relay and the
 * account includes it.
 *
 * `PUT /api/shell/phone-access` `{ enabled?, tailnetHost?, relayEnabled? }`
 * -> the new state. Turning it on answers 200 also when the listener could not
 * start: `problem` says why. Refusals carry a `code`.
 */
import { guarded, ownerOf, readJson } from '#lib/server/http.js';
import {
  parsePhoneAccessChanges,
  phoneAccessResponse,
} from '#lib/server/phone-access.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = guarded(async (event) => {
  const { tenantId } = await ownerOf(event);
  return phoneAccessResponse((phones) => phones.state(tenantId));
});

export const PUT: RequestHandler = guarded(async (event) => {
  const { tenantId } = await ownerOf(event);
  const body = await readJson(event.request);
  return phoneAccessResponse((phones) =>
    phones.update(tenantId, parsePhoneAccessChanges(body)),
  );
});
