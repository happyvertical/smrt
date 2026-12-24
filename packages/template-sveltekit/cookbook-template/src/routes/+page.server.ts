import { templateText } from '#lib/i18n/messages.js';
import { error, redirect } from '@sveltejs/kit';
import { homePath } from '#lib/server/cookbook.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, parent, url }) => {
  if (!locals.user) redirect(303, '/setup');
  const { compositionConfigured, cookbookApp, i18n, phonePages } = await parent();
  if (!cookbookApp) error(404, templateText(i18n, 'app.cookbook.missing'));
  if (!compositionConfigured) return { fresh: true };
  // A link that asks for the assistant still opens it on the home page.
  const first = homePath(cookbookApp);
  // Without lists that is Settings, which a paired phone cannot open.
  const home = phonePages && first === '/settings' ? '/attention' : first;
  redirect(303, url.searchParams.get('assistant') === '1' ? `${home}${home.includes('?') ? '&' : '?'}assistant=1` : home);
};
