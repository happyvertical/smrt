import { error } from '@sveltejs/kit';
import { canonicalLocale } from '$lib/i18n/locales';
import { languageSettings } from '$lib/server/languages';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url, depends, parent }) => {
  depends('smrt:language-settings');
  const layout = await parent();
  const locale = canonicalLocale(url.searchParams.get('locale') ?? layout.i18n.locale);
  if (!locale) error(400, 'Invalid language');
  const appScope = url.searchParams.get('scope') === 'app';
  const service = await languageSettings(locals, appScope);
  return { inventory: await service.list({ locale }), locale, appScope };
};
