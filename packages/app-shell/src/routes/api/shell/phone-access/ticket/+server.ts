/**
 * The installation's owner only, local profile only: `POST /api/shell/phone-access/ticket`
 * -> `{ ticket, endpoints, expiresAt }`, a new single-use pairing ticket.
 * Whoever holds it can pair a phone until it expires: it is never logged, and
 * there is no tool for it (`phoneAccessMcpTools`).
 */
import { guarded, ownerOf } from '#lib/server/http.js';
import { phoneAccessResponse } from '#lib/server/phone-access.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  return phoneAccessResponse((phones) => phones.createTicket(owner));
});
