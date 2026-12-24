import { error, redirect } from '@sveltejs/kit';
import { host } from '#lib/server/smrt.js';
import type { PageServerLoad } from './$types';

/** Help opens on its first chapter; an app without a manual has no Help. */
export const load: PageServerLoad = (event) => {
  if (!event.locals.user) redirect(303, '/setup');
  const first = host.help?.chapters[0];
  if (!first) error(404);
  redirect(303, first.url);
};
