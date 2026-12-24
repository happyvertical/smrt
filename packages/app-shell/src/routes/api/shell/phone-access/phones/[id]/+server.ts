/**
 * Owner only, local profile only: `DELETE /api/shell/phone-access/phones/<id>`
 * -> the new state. Unpairs the phone at once, on every way in; 404 if it is
 * not paired.
 */
import { guarded, ident, ownerOf } from '#lib/server/http.js';
import { phoneAccessResponse } from '#lib/server/phone-access.js';
import type { RequestHandler } from './$types';

export const DELETE: RequestHandler = guarded(async (event) => {
  const { tenantId } = await ownerOf(event);
  const id = ident(event.params.id, 'phone');
  return phoneAccessResponse((phones) => phones.revoke(tenantId, id));
});
