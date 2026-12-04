// Preference-operation tests isolate presentation storage; native-copy.test exercises request presentation.
vi.mock('#lib/server/i18n.js', () => ({ nativeLanguageSnapshot: async () => ({locale: 'en', messages: {}}) }));
import { describe, expect, it, vi } from 'vitest';
import { canonicalLocale, enabledLocale, languageCookie, localeDirection, resolveRequestLocale } from '../template/src/lib/i18n/locales.js';
import { POST } from '../template/src/routes/language/+server.js';

vi.mock('#lib/server/languages.js', () => ({ languagePreferences: async () => ({ getPreferences: async () => ({ defaultLocale: 'en', enabledLocales: ['en', 'es'] }) }) }));

const configuration = { defaultLocale: 'en', enabledLocales: ['en', 'es'] };
describe('starter language policy', () => {
  it('uses explicit > cookie > browser > default with regional fallback', () => {
    expect(resolveRequestLocale({ explicit: 'es-MX', cookie: 'en', acceptLanguage: 'en' })).toBe('es');
    expect(resolveRequestLocale({ cookie: 'es', acceptLanguage: 'en' })).toBe('es');
    expect(resolveRequestLocale({ acceptLanguage: 'fr, es-AR;q=0.8,en;q=0.5' })).toBe('es');
    expect(resolveRequestLocale({ acceptLanguage: 'es;q=0,en;q=.5' })).toBe('en');
    expect(resolveRequestLocale({ explicit: 'de', cookie: '<bad>', acceptLanguage: '*' })).toBe('en');
    expect(resolveRequestLocale({}, { defaultLocale: 'es', enabledLocales: ['en', 'es'] })).toBe('es');
  });
  it('ignores malformed weights/tags and never enables a disabled locale', () => {
    expect(resolveRequestLocale({ acceptLanguage: 'es;q=NaN,en;q=1' })).toBe('en');
    expect(resolveRequestLocale({ acceptLanguage: 'es;q=2' })).toBe('en');
    expect(enabledLocale('ar', configuration)).toBeUndefined();
    expect(() => resolveRequestLocale({}, { defaultLocale: 'en', enabledLocales: [] })).toThrow('Configure at least one valid enabled language');
    expect(canonicalLocale('<script>')).toBeUndefined();
    expect(canonicalLocale('es-mx')).toBe('es-MX');
  });
  it('uses a script-aware RTL direction and enabled regional tags', () => {
    expect(localeDirection('es-MX')).toBe('ltr');
    expect(localeDirection('ar-EG')).toBe('rtl');
    expect(localeDirection('az-Arab')).toBe('rtl');
    expect(localeDirection('az-Latn')).toBe('ltr');
    expect(resolveRequestLocale({ cookie: 'ar-EG' }, { defaultLocale: 'en', enabledLocales: ['en', 'ar'] })).toBe('ar');
  });
});

function event(locale = 'es', origin = 'https://app.test', referer = 'https://app.test/settings?lang=en') {
  const cookies = { get: vi.fn(), set: vi.fn() };
  return { request: new Request('https://app.test/language', { method: 'POST', headers: { origin, referer }, body: new URLSearchParams({ locale }) }), url: new URL('https://app.test/language'), cookies, locals: { languageConfiguration: configuration } };
}
describe('persisted language switch', () => {
  it('persists, redirects without masking query, and reload selects the preference', async () => {
    const input = event('es-MX');
    const response = await POST(input as never);
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/settings');
    expect(input.cookies.set).toHaveBeenCalledWith(languageCookie, 'es', expect.objectContaining({ httpOnly: true, sameSite: 'lax', secure: true, path: '/' }));
    expect(resolveRequestLocale({ cookie: input.cookies.set.mock.calls[0][1], acceptLanguage: 'en' })).toBe('es');
  });
  it('refuses cross-origin and unsupported mutations without setting a cookie', async () => {
    for (const input of [event('es', 'https://evil.test'), event('de')]) {
      const response = await POST(input as never);
      expect([400, 403]).toContain(response.status);
      expect(input.cookies.set).not.toHaveBeenCalled();
    }
  });
  it('does not redirect to an external referer', async () => {
    for (const referer of ['https://evil.test/steal', 'https://app.test//evil.test/steal']) {
      const response = await POST(event('es', 'https://app.test', referer) as never);
      expect(response.headers.get('location')).toBe('/');
    }
  });
});
