import { error } from '@sveltejs/kit';
import { canonicalLocale } from '$lib/i18n/locales';
import { languageSettings } from '$lib/server/languages';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url, depends }) => {
  depends('smrt:language-settings');
  const locale = canonicalLocale(url.searchParams.get('locale') ?? locals.i18n.locale);
  if (!locale) error(400, 'Invalid language');
  const appScope = url.searchParams.get('scope') === 'app';
  const service = await languageSettings(locals, appScope);
  return { inventory: await service.list({ locale }), locale, appScope };
};
