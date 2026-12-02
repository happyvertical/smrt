import type { I18nSnapshot } from '@happyvertical/smrt-ui/i18n';
import { assembleApplicationCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
import { packageCatalogs } from './catalogs.js';

const catalog = assembleApplicationCatalog(packageCatalogs);

/** Resolve a fresh request snapshot; explicit host templates win, including empty text. */
export function resolvePlannerSnapshot(
  locale = 'en',
  overrides: Readonly<Record<string, string>> = {},
): I18nSnapshot {
  const canonical = Intl.getCanonicalLocales(locale)[0] ?? 'en';
  const languages = [...new Set(['en', canonical.split('-')[0], canonical])];
  const messages: Record<string, string> = {};
  for (const language of languages) {
    for (const message of catalog.messages) {
      if (message.locale === language) messages[message.key] = message.template;
    }
  }
  return { locale: canonical, messages: { ...messages, ...overrides } };
}
