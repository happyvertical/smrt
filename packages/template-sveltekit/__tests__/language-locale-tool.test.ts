import { afterEach, describe, expect, it, vi } from 'vitest';
import { installWebMcpPageToolRegistry } from '@happyvertical/smrt-web/webmcp-page-tools';
import { registerLocaleTool } from '../template/src/lib/i18n/locale-tool.js';
vi.mock('#lib/server/languages.js', () => ({ languagePreferences: async () => ({ getPreferences: async () => ({ defaultLocale: 'en', enabledLocales: ['en', 'es'] }) }) }));
import { POST } from '../template/src/routes/language/+server.js';
let registry: ReturnType<typeof installWebMcpPageToolRegistry>;
afterEach(() => { registry?.uninstall(); vi.unstubAllGlobals(); });
function event(input: unknown, json = true, origin = 'https://app.test', referer = 'https://app.test/settings/languages?lang=en&locale=es#preview') {
  const url = new URL('https://app.test/language');
  const cookies = { set: vi.fn() };
  const request = new Request(url, { method: 'POST', headers: { origin, referer, 'content-type': json ? 'application/json' : 'application/x-www-form-urlencoded' }, body: json ? JSON.stringify(input) : new URLSearchParams(input as Record<string, string>) });
  return { url, request, cookies, locals: { tenantId: 'verified-tenant' } };
}
describe('active browser locale preference parity', () => {
  it('registers, actually invokes JSON cookie POST and reloads safe URL; disposal releases the tool name', async () => {
    vi.stubGlobal('document', {});
    registry = installWebMcpPageToolRegistry();
    const navigate = vi.fn(async () => {});
    const request = vi.fn(async (_url: unknown, options?: RequestInit) => {
      const serverEvent = event(JSON.parse(String(options?.body)));
      const response = await POST(serverEvent as never);
      expect(serverEvent.cookies.set).toHaveBeenCalledWith('smrt-locale', 'es', expect.objectContaining({ path: '/', httpOnly: true, sameSite: 'lax', secure: true }));
      return response;
    });
    const dispose = registerLocaleTool(navigate, request as typeof fetch);
    await dispose.ready;
    expect(registry?.list().map((entry) => [entry.name, entry.effect])).toEqual([['languages_locale_set', 'write']]);
    expect(await registry?.execute('languages_locale_set', { locale: 'es' })).toBe('{"locale":"es"}');
    expect(request).toHaveBeenCalledWith('/language', expect.objectContaining({ method: 'POST', credentials: 'same-origin' }));
    expect(navigate).toHaveBeenCalledWith('/settings/languages?locale=es#preview');
    dispose(); dispose();
    expect(registry?.list()).toEqual([]);
    const again = registerLocaleTool(navigate, request as typeof fetch);
    await again.ready; again();
  });
  it('retains native redirect/cookie behavior and refuses disabled, malformed, forged, and cross-origin inputs', async () => {
    const native = event({ locale: 'es' }, false);
    const response = await POST(native as never);
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/settings/languages?locale=es#preview');
    for (const input of [{ locale: 'fr' }, { locale: 'invalid_locale' }, { locale: 'es', tenantId: 'foreign' }, { locale: 42 }, null, []]) {
      const invalid = event(input);
      expect((await POST(invalid as never)).status).toBe(400);
      expect(invalid.cookies.set).not.toHaveBeenCalled();
    }
    const foreign = event({ locale: 'es' }, true, 'https://evil.test');
    expect((await POST(foreign as never)).status).toBe(403);
    expect(foreign.cookies.set).not.toHaveBeenCalled();
    const redirected = await POST(event({ locale: 'es' }, false, 'https://app.test', 'https://evil.test/x') as never);
    expect(redirected.headers.get('location')).toBe('/');
  });
});
