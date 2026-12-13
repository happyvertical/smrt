import { error, redirect } from '@sveltejs/kit';
import { loadError, ownerOf } from '#lib/server/http.js';
import { productManual } from '#lib/server/manual.js';
import type { PageServerLoad } from './$types';

/** Help opens on its first chapter; a product with no manual has no Help. */
export const load: PageServerLoad = async (event) => {
  await ownerOf(event).catch((cause) => loadError(cause, event));
  const first = productManual()?.chapters[0];
  if (!first) error(404, 'This app has no Help.');
  redirect(303, first.url);
};
