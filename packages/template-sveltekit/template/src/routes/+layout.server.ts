import { createSessionLayoutLoad } from '@happyvertical/smrt-app-runtime/sveltekit';
import { buildI18nSnapshot } from '@happyvertical/smrt-svelte/i18n/server';
import type { ServerLoadEvent } from '@sveltejs/kit';
import { applicationCatalog } from '#lib/i18n/catalog.js';
import { languageCookie, localeDirection, resolveRequestLocale } from '#lib/i18n/locales.js';
import { languagePreferences } from '#lib/server/languages.js';
import { runtime } from '#lib/server/smrt.js';

const sessionLoad = createSessionLayoutLoad();

/** Page/data loads own tracked locale state; endpoint requests never build a snapshot. */
export const load = async (event: Pick<ServerLoadEvent, 'locals' | 'url' | 'request' | 'cookies' | 'depends'>) => {
  // Read the tracked URL here, rather than only in a handle hook. A same-path
  // goto('?lang=...') must rerun this layout and replace the client snapshot.
  const explicit = event.url.searchParams.get('lang');
  event.depends('smrt:i18n');
  const tenantId = event.locals.tenantId ?? null;
  const preferences = await languagePreferences(tenantId);
  const languageConfiguration = await preferences.getPreferences();
  const locale = resolveRequestLocale({
    explicit,
    cookie: event.cookies.get(languageCookie),
    acceptLanguage: event.request.headers.get('accept-language'),
  }, languageConfiguration);
  const i18n = await buildI18nSnapshot({
    locale, tenantId, defaultLocale: languageConfiguration.defaultLocale,
    db: runtime.classOptions('LanguageOverride').db, catalog: applicationCatalog,
  });
  const direction = localeDirection(locale);
  event.locals.i18n = i18n;
  event.locals.direction = direction;
  event.locals.languageConfiguration = languageConfiguration;
  return { ...sessionLoad(event), i18n, direction, languageConfiguration };
};
