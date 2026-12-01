import type { RequestHandler } from './$types';
import { languagePreferences } from '$lib/server/languages';
import { enabledLocale, languageCookie } from '$lib/i18n/locales';

/** Native POST works before hydration and reloads a newly resolved SSR snapshot. */
export const POST: RequestHandler = async ({ request, url, cookies, locals }) => {
  if (request.headers.get('origin') !== url.origin) {
    return new Response('Forbidden', { status: 403 });
  }
  const form = await request.formData();
  const preferences = await languagePreferences(locals.tenantId ?? null);
  const configuration = await preferences.getPreferences();
  const locale = enabledLocale(String(form.get('locale') ?? ''), configuration);
  if (!locale) return new Response('Unsupported language', { status: 400 });
  cookies.set(languageCookie, locale, {
    path: '/', httpOnly: true, sameSite: 'lax', secure: url.protocol === 'https:',
    maxAge: 60 * 60 * 24 * 365,
  });
  // Only same-origin paths; remove an explicit preference that would mask the cookie.
  const referer = request.headers.get('referer');
  let location = '/';
  if (referer) {
    try {
      const destination = new URL(referer);
      if (destination.origin === url.origin && !destination.pathname.startsWith('//')) {
        destination.searchParams.delete('lang');
        location = destination.pathname + destination.search + destination.hash;
      }
    } catch { /* Invalid referers fall back to home. */ }
  }
  return new Response(null, { status: 303, headers: { location } });
};
