import { error, redirect } from '@sveltejs/kit';
import { host } from '#lib/server/smrt.js';
import type { PageServerLoad } from './$types';

/**
 * The owner's documents. The page holds nothing itself: it only checks that
 * the session is the owner's, and every read or change goes through
 * `/api/intake/**`, which asks again. Anyone else gets a 403, not an empty page.
 */
export const load: PageServerLoad = async (event) => {
  if (!event.locals.user) redirect(303, '/setup');
  // `null` for anyone who is not this tenant's owner.
  if (!(await host.attention.state(event))) error(403);
  return {};
};
