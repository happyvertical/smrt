import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

/** Direct section links use the same verified session as the navigation. */
export const load: PageServerLoad = async ({ locals, parent }) => {
  if (!locals.user) redirect(303, '/setup');
  if (!(await parent()).cookbookApp) error(404, 'This app has no sections.');
  return {};
};
