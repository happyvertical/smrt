import { error } from '@sveltejs/kit';
import { canonicalLocale } from '$lib/i18n/locales';
import { languageOperations } from '$lib/server/languages';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url, depends, parent }) => {
  depends('smrt:language-settings');
  const layout = await parent();
  const locale = canonicalLocale(url.searchParams.get('locale') ?? layout.i18n.locale);
  if (!locale) error(400, 'Invalid language');
  const scope = url.searchParams.get('scope') ?? 'tenant';
  if (scope !== 'tenant' && scope !== 'app') error(400, 'Invalid language scope');
  const inventory = await languageOperations(locals)({ operation: 'inventory', scope, locale });
  return { inventory: inventory as import('@happyvertical/smrt-languages').LanguageSettingsInventory, locale, appScope: scope === 'app' };
};
