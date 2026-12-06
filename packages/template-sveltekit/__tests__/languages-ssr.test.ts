import { documentLocaleTransform } from '../template/src/lib/server/document-locale.js';
import { describe, expect, it, vi } from 'vitest';
import type { Handle } from '@sveltejs/kit/hooks';
import { withLanguageDocument } from '../template/src/lib/server/i18n.js';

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
import { load } from '../template/src/routes/+layout.server.js';
import { handle } from '../template/src/hooks.server.js';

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


it('composes the actual shared document wrapper after host authorization without discarding host resolve options', async () => {
  fakes.snapshot.mockClear();
  fakes.preferenceReads.mockClear();
  const original = { locals: { tenantId: 'untrusted-selected-tenant' } };
  const authorized = { locals: { tenantId: 'verified-tenant', i18n: { locale: 'ar', messages: {} }, direction: 'rtl' } };
  const allowHeader = (name: string) => name === 'x-safe';
  const hostHandle: Handle = ({ resolve }) => resolve(authorized as never, {
    filterSerializedResponseHeaders: allowHeader,
    transformPageChunk: ({ html }) => html.replace('%host%', 'authorized'),
  });
  const wrapped = withLanguageDocument(hostHandle);
  const response = await wrapped({ event: original, resolve: async (
    resolved: unknown,
    options: { filterSerializedResponseHeaders: unknown; transformPageChunk: (chunk: { html: string; done: boolean }) => string | Promise<string> },
  ) => {
    expect(resolved).toBe(authorized);
    expect(options.filterSerializedResponseHeaders).toBe(allowHeader);
    return new Response(await options.transformPageChunk({ html: '<html lang="%smrt.locale%" dir="%smrt.direction%">%host%', done: true }));
  } } as never);
  expect(await response.text()).toBe('<html lang="ar" dir="rtl">authorized');
  expect(original.locals).toEqual({ tenantId: 'untrusted-selected-tenant' });
  expect(fakes.snapshot).not.toHaveBeenCalled();
  expect(fakes.preferenceReads).not.toHaveBeenCalled();
});


it('projects only the opening HTML lang/dir attributes at every chunk boundary', () => {
  const literal = '%smrt.locale% %smrt.direction%';
  const root = `<!-- ${literal} --><!doctype html><HTML data-raw='lang="%smrt.locale%">' lang='%smrt.locale%' dir=%smrt.direction%>`;
  const body = `<body><p>${literal}</p><script>const raw=${JSON.stringify(literal)}</script></body></HTML>`;
  const html = root + body;
  const expected = root.replace("lang='%smrt.locale%'", "lang='es'").replace('dir=%smrt.direction%', 'dir=rtl') + body;
  for (let split = 0; split <= html.length; split += 1) {
    const transform = documentLocaleTransform(() => ({ locale: 'es', direction: 'rtl' }));
    expect(transform({html: html.slice(0,split),done:false}) + transform({html:html.slice(split),done:true})).toBe(expected);
  }
});

it('isolates concurrent document transforms and flushes missing or oversized roots unchanged', () => {
  const en=documentLocaleTransform(()=>({locale:'en',direction:'ltr'}));
  const es=documentLocaleTransform(()=>({locale:'es',direction:'rtl'}));
  expect(en({html:'<html lang="%smrt.',done:false})).toBe('');
  expect(es({html:'<html lang="%smrt.locale%" dir="%smrt.direction%">',done:true})).toBe('<html lang="es" dir="rtl">');
  expect(en({html:'locale%">%smrt.locale%',done:true})).toBe('<html lang="en">%smrt.locale%');
  for (const text of ['literal %smrt.locale%', '<body>%smrt.locale%</body>', '<html lang="%smrt.locale%', '<!--'+ 'x'.repeat(65536)]) {
    const transform=documentLocaleTransform(()=>({locale:'es',direction:'rtl'}));
    expect(transform({html:text,done:true})).toBe(text);
  }
});

it('reads the authorized locale after layout resolution without changing body or hydration data', async () => {
  const authorized={locals:{tenantId:'verified',i18n:{locale:'en',messages:{}},direction:'ltr'}};
  const handle:Handle=({resolve})=>resolve(authorized as never);
  const body='<body>%smrt.locale%<script>{"raw":"%smrt.direction%"}</script></body>';
  const response=await withLanguageDocument(handle)({event:authorized,resolve:async(_event:unknown,options:{transformPageChunk:(chunk:{html:string;done:boolean})=>Promise<string>})=>{
    authorized.locals.i18n.locale='es';authorized.locals.direction='rtl';
    const first=await options.transformPageChunk({html:'<html lang="%smrt.',done:false});
    const second=await options.transformPageChunk({html:'locale%" dir="%smrt.direction%">'+body,done:true});
    return new Response(first+second);
  }} as never);
  expect(await response.text()).toBe('<html lang="es" dir="rtl">'+body);
});

it('projects a small opening root even when one chunk contains a large opaque body', () => {
  const body='<body>'+ 'x'.repeat(70000) + '%smrt.locale%</body>';
  const transform=documentLocaleTransform(()=>({locale:'es',direction:'rtl'}));
  expect(transform({html:'<html lang="%smrt.locale%">'+body,done:true})).toBe('<html lang="es">'+body);
});
