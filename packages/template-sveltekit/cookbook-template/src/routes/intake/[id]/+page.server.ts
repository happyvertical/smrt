import { error, redirect } from '@sveltejs/kit';
import { host } from '#lib/server/smrt.js';
import type { PageServerLoad } from './$types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * One document, for the owner. Only the id reaches the page; what the
 * document holds is read by the review component through `/api/intake/**`.
 */
export const load: PageServerLoad = async (event) => {
  if (!event.locals.user) redirect(303, '/setup');
  if (!UUID.test(event.params.id)) error(404);
  if (!(await host.attention.state(event))) error(403);
  return { id: event.params.id };
};
