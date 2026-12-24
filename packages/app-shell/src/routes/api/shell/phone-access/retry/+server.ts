/**
 * Owner only, local profile only: `POST /api/shell/phone-access/retry` -> the
 * new state. Starts phone access again after a problem, or tries the relay
 * again now.
 */
import { guarded, ownerOf } from '#lib/server/http.js';
import { phoneAccessResponse } from '#lib/server/phone-access.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = guarded(async (event) => {
  const { tenantId } = await ownerOf(event);
  return phoneAccessResponse((phones) => phones.retry(tenantId));
});
