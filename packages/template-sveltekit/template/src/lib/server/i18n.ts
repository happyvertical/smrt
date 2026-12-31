import { buildI18nSnapshot } from '@happyvertical/smrt-svelte/i18n/server';
import type { ServerLoadEvent } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { applicationCatalog } from '#lib/i18n/catalog.js';
import {
  languageCookie,
  localeDirection,
  resolveRequestLocale,
} from '#lib/i18n/locales.js';
import { languagePreferences } from '#lib/server/languages.js';
import { runtime } from '#lib/server/smrt.js';
import { documentLocaleTransform } from './document-locale.js';

/** Shared page-load contract for ordinary and cookbook hosts; authority stays in locals. */
export async function loadLanguageState(
  event: Pick<ServerLoadEvent, 'locals' | 'url' | 'request' | 'cookies'> &
    Partial<Pick<ServerLoadEvent, 'depends'>>,
) {
  const explicit = event.url.searchParams.get('lang');
  event.depends?.('smrt:i18n');
  const tenantId = event.locals.tenantId ?? null;
  const preferences = await languagePreferences(tenantId);
  const languageConfiguration = await preferences.getPreferences();
  const locale = resolveRequestLocale(
    {
      explicit,
      cookie: event.cookies.get(languageCookie),
      acceptLanguage: event.request.headers.get('accept-language'),
    },
    languageConfiguration,
  );
  const i18n = await buildI18nSnapshot({
    locale,
    tenantId,
    defaultLocale: languageConfiguration.defaultLocale,
    db: runtime.classOptions('LanguageOverride').db,
    catalog: applicationCatalog,
  });
  const direction = localeDirection(locale);
  event.locals.i18n = i18n;
  event.locals.direction = direction;
  event.locals.languageConfiguration = languageConfiguration;
  return { i18n, direction, languageConfiguration };
}

/** Keep the host's authentication and resolve options, then fill document attributes. */
export function withLanguageDocument(handle: Handle): Handle {
  return ({ event, resolve }) =>
    handle({
      event,
      resolve: async (authorizedEvent, options) => {
        const transform = documentLocaleTransform(() => ({
          locale: authorizedEvent.locals.i18n?.locale ?? 'en',
          direction: authorizedEvent.locals.direction ?? 'ltr',
        }));
        return resolve(authorizedEvent, {
          ...options,
          transformPageChunk: async (chunk) => {
            const html = options?.transformPageChunk
              ? ((await options.transformPageChunk(chunk)) ?? chunk.html)
              : chunk.html;
            return transform({ ...chunk, html });
          },
        });
      },
    });
}

/** Native POSTs do not run page loads. Resolve the same verified request policy. */
export async function nativeLanguageSnapshot(
  event: Parameters<typeof loadLanguageState>[0],
) {
  return (await loadLanguageState(event)).i18n;
}
