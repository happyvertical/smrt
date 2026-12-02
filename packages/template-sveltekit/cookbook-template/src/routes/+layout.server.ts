import {buildI18nSnapshot} from '@happyvertical/smrt-svelte/i18n/server';
import {applicationCatalog} from '$lib/i18n/catalog';
import {languageCookie,localeDirection,resolveRequestLocale} from '$lib/i18n/locales';
import {languagePreferences} from '$lib/server/languages';
import {runtime} from '$lib/server/smrt';
import { redirect } from '@sveltejs/kit';
import { loadCookbook } from '$lib/server/cookbook';
import { host } from '$lib/server/smrt';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async (event) => {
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

  const data = await host.load(event);
  if (
    data.onboarding &&
    !data.onboarding.completed &&
    !['/onboarding', '/settings/inference'].includes(event.url.pathname)
  )
    redirect(303, '/onboarding');
  return {
    ...data, i18n, direction, languageConfiguration,
    embed: event.url.searchParams.get('embed') === '1',
    /** The project's cookbook and recipe catalog; `null` without a cookbook. */
    cookbookApp: data.session.authenticated
      ? await loadCookbook({
          signedIn: true,
        })
      : data.cookbookApp,
  };
};
