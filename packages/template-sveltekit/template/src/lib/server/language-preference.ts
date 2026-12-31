import type { RequestEvent } from '@sveltejs/kit';
import { enabledLocale, languageCookie } from '#lib/i18n/locales.js';
import { languagePreferences } from './languages.js';

/** The preference belongs to this HTTP client; scope/policy always comes from verified locals. */
export async function setLanguagePreference(
  input: unknown,
  event: Pick<RequestEvent, 'request' | 'url' | 'cookies' | 'locals'>,
) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => key !== 'locale') ||
    typeof (input as { locale?: unknown }).locale !== 'string'
  )
    throw new TypeError('Invalid language');
  const value = (input as { locale: string }).locale;
  if (value.length > 100) throw new TypeError('Invalid language');
  const preferences = await languagePreferences(event.locals.tenantId ?? null);
  const locale = enabledLocale(value, await preferences.getPreferences());
  if (!locale) throw new TypeError('Unsupported language');
  event.cookies.set(languageCookie, locale, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: event.url.protocol === 'https:',
    maxAge: 60 * 60 * 24 * 365,
  });
  // Only same-origin paths; a URL override must not mask the newly persisted cookie.
  const referer = event.request.headers.get('referer');
  let location = '/';
  if (referer) {
    try {
      const destination = new URL(referer);
      if (
        destination.origin === event.url.origin &&
        !destination.pathname.startsWith('//')
      ) {
        destination.searchParams.delete('lang');
        location = destination.pathname + destination.search + destination.hash;
      }
    } catch {
      /* Invalid referers fall back to home. */
    }
  }
  return { locale, location, preferenceTarget: 'request-client' as const };
}
