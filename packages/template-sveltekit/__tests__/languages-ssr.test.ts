import { describe, expect, it, vi } from 'vitest';

const fakes = vi.hoisted(() => ({
  snapshot: vi.fn(async (options: { locale: string; tenantId: string; db: unknown }) => ({ locale: options.locale, messages: { 'app.nav.settings': `${options.tenantId}:${options.locale}` } })),
  configuration: { defaultLocale: 'en', enabledLocales: ['en', 'es', 'ar'] },
  preferenceReads: vi.fn(),
}));
vi.mock('#lib/i18n/catalog.js', () => ({ applicationCatalog: { packageName: 'app', messages: [] } }));
vi.mock('#lib/server/languages.js', () => ({ languagePreferences: async () => { fakes.preferenceReads(); return { getPreferences: async () => fakes.configuration }; } }));
vi.mock('#lib/server/settings.js', () => ({ installInferenceOverrides: () => {} }));
vi.mock('@happyvertical/smrt-svelte/i18n/server', () => ({ buildI18nSnapshot: fakes.snapshot }));
vi.mock('#lib/server/smrt.js', () => ({ runtime: {
  init: () => {},
  classOptions: () => ({ db: { type: 'sqlite', url: ':memory:' } }),
  handle: ({ event, resolve }: { event: unknown; resolve: (event: unknown) => unknown }) => resolve(event),
} }));
import { load } from '../template/src/routes/+layout.server';
import { handle } from '../template/src/hooks.server';

async function request(tenantId: string, language: string) {
  const event = {
    locals: { tenantId, selectedTenantId: 'untrusted-tenant' },
    request: new Request('https://app.test/', { headers: { 'accept-language': language } }),
    url: new URL('https://app.test/'), cookies: { get: () => undefined },
  };
  return handle({ event, resolve: async (resolved: { locals: { i18n: { locale: string; messages: Record<string, string> } } }, options: { transformPageChunk: (chunk: { html: string; done: boolean }) => string }) => {
    // Page/data resolution invokes the root load; endpoint resolution does not.
    await load({ ...event, depends: vi.fn() } as never);
    await Promise.resolve();
    const document = await options.transformPageChunk({ html: '<html lang="%smrt.locale%" dir="%smrt.direction%">', done: true });
    return new Response(document + resolved.locals.i18n.messages['app.nav.settings']);
  } } as never);
}
describe('request-local starter SSR', () => {
  it('resolves document language/direction before the first HTML and isolates tenants', async () => {
    const [spanish, english, arabic] = await Promise.all([request('tenant-a', 'es-MX'), request('tenant-b', 'en'), request('tenant-c', 'ar-EG')]);
    expect(await spanish.text()).toBe('<html lang="es" dir="ltr">tenant-a:es');
    expect(await english.text()).toBe('<html lang="en" dir="ltr">tenant-b:en');
    expect(await arabic.text()).toBe('<html lang="ar" dir="rtl">tenant-c:ar');
    expect(fakes.snapshot.mock.calls.map(([options]) => options.tenantId).sort()).toEqual(['tenant-a', 'tenant-b', 'tenant-c']);
    for (const [options] of fakes.snapshot.mock.calls) expect(options.db).toEqual({ type: 'sqlite', url: ':memory:' });
  });
  it('does zero snapshot or preference work for anonymous APIs and nonpage POSTs', async () => {
    fakes.snapshot.mockClear();
    fakes.preferenceReads.mockClear();
    for (const [path, method] of [['/api/_runtime/health', 'GET'], ['/api/notes', 'GET'], ['/settings/languages', 'POST']]) {
      const response = await handle({
        event: { locals: { tenantId: null }, url: new URL('https://app.test' + path), request: new Request('https://app.test' + path, { method }), cookies: { get: () => undefined } },
        resolve: async () => Response.json({ ok: true }),
      } as never);
      expect(response.status).toBe(200);
    }
    expect(fakes.snapshot).not.toHaveBeenCalled();
    expect(fakes.preferenceReads).not.toHaveBeenCalled();
  });
});
