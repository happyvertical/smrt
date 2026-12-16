import { templateText } from '#lib/i18n/messages.js';
import { error, redirect } from '@sveltejs/kit';
import { homePath } from '#lib/server/cookbook.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, parent }) => {
  if (!locals.user) redirect(303, '/setup');
  const { compositionConfigured, cookbookApp, i18n } = await parent();
  if (!cookbookApp) error(404, templateText(i18n, 'app.cookbook.missing'));
  if (!compositionConfigured) return { fresh: true };
  redirect(303, homePath(cookbookApp));
};
