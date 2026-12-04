import { templateText } from '#lib/i18n/messages.js';
import { error, redirect } from '@sveltejs/kit';
import { homePath } from '#lib/server/cookbook.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, parent }) => {
  if (!locals.user) redirect(303, '/setup');
  const { cookbookApp, i18n } = await parent();
  if (!cookbookApp) error(404, templateText(i18n, 'app.cookbook.missing'));
  if (
    !cookbookApp.cookbook.recipes.length &&
    !cookbookApp.cookbook.features.length
  )
    return { fresh: true };
  redirect(303, homePath(cookbookApp));
};
