import { describe, expect, it, vi } from 'vitest';
const fakes = vi.hoisted(() => ({
  saveOverride: vi.fn(async () => {}), resetOverride: vi.fn(async () => {}),
  reviewOverride: vi.fn(async () => {}), setPreferences: vi.fn(async () => {}),
  languageSettings: vi.fn(),
  fillConstruct: vi.fn(), fillPreview: vi.fn(async () => ({ eligibleCount: 1 })),
  fillEnqueue: vi.fn(async () => ({ jobs: [], errors: [] })), fillProgress: vi.fn(async () => []),
  getDbOptions: () => ({ db: { type: 'sqlite', url: ':memory:' } }),
  getScope: () => ({ type: 'tenant', tenantId: 'tenant-a' }),
}));
vi.mock('@happyvertical/smrt-languages/jobs', () => ({ LanguageFillCoordinator: class {
  constructor(...args: unknown[]) { fakes.fillConstruct(...args); }
  preview = fakes.fillPreview; enqueue = fakes.fillEnqueue; retry = fakes.fillEnqueue; progress = fakes.fillProgress;
} }));
vi.mock('$lib/i18n/catalog', () => ({ applicationCatalog: { messages: [{ key: 'app.home.empty', locale: 'en', template: 'Nothing here yet' }, { key: 'app.home.empty', locale: 'es', template: 'Todavía no hay nada aquí' }] } }));
vi.mock('$lib/server/languages', () => ({ languageSettings: fakes.languageSettings, applicationLanguagePermission: async (locals: { sessionId?: string }) => locals.sessionId === 'application-owner' }));
vi.mock('$lib/server/settings', () => ({ requireSettingsSession: (locals: { user?: { id: string }; tenantId?: string; permissions?: string[] }) => {
  if (!locals.user?.id || !locals.tenantId) throw Object.assign(new Error('Sign in required'), { status: 401 });
  return { userId: locals.user.id, tenantId: locals.tenantId, can: (permission: string) => locals.permissions?.includes(permission) };
} }));
import { POST } from '../template/src/routes/settings/languages/+server';
const owner = { user: { id: 'owner' }, sessionId: 'application-owner', tenantId: 'tenant-a', permissions: ['languages.customize', 'languages.customize_app'] };
function event(payload: unknown, locals = owner, origin = 'https://app.test', scope = '') {
  const url = new URL(`https://app.test/settings/languages${scope}`);
  return { url, locals, request: new Request(url, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(payload) }) };
}
describe('generated language management boundary', () => {
  it('uses current verified tenant and explicit app scope, ignoring posted tenant identity', async () => {
    fakes.languageSettings.mockResolvedValue(fakes);
    const tenant = event({ operation: 'save', tenantId: 'tenant-b', scope: { type: 'app' }, key: 'app.home.title', locale: 'es', template: 'Inicio' });
    expect((await POST(tenant as never)).status).toBe(204);
    expect(fakes.languageSettings).toHaveBeenLastCalledWith(owner, false);
    expect(fakes.saveOverride).toHaveBeenLastCalledWith('app.home.title', 'es', 'Inicio');
    expect((await POST(event({ operation: 'reset', key: 'app.home.title', locale: 'es' }, owner, 'https://app.test', '?scope=app') as never)).status).toBe(204);
    expect(fakes.languageSettings).toHaveBeenLastCalledWith(owner, true);
    expect(fakes.resetOverride).toHaveBeenLastCalledWith('app.home.title', 'es');
  });
  it('denies unauthenticated, member and cross-origin writes before service access', async () => {
    fakes.languageSettings.mockClear();
    await expect(POST(event({}, { ...owner, user: undefined } as never) as never)).rejects.toMatchObject({ status: 401 });
    expect((await POST(event({}, { ...owner, permissions: [] }) as never)).status).toBe(403);
    expect((await POST(event({}, owner, 'https://evil.test') as never)).status).toBe(403);
    expect(fakes.languageSettings).not.toHaveBeenCalled();
    const tenantAdmin = { ...owner, sessionId: 'tenant-admin', user: { id: 'tenant-admin' }, permissions: ['languages.customize', 'languages.customize_app'] };
    for (const operation of ['save', 'reset', 'review', 'preferences', 'fillPreview', 'fillEnqueue', 'fillRetry', 'fillProgress']) {
      expect((await POST(event({ operation }, tenantAdmin, 'https://app.test', '?scope=app') as never)).status).toBe(403);
    }
    expect(fakes.languageSettings).not.toHaveBeenCalled();
  });
  it('binds fill to trusted sources and scope, and rejects posted authority', async () => {
    fakes.languageSettings.mockResolvedValue(fakes);
    const response = await POST(event({ operation: 'fillPreview', locale: 'es', keys: ['app.home.empty'] }) as never);
    expect(await response.json()).toEqual({ eligibleCount: 1 });
    expect(fakes.fillConstruct).toHaveBeenLastCalledWith(fakes, fakes.getDbOptions(), fakes.getScope(), [{ key: 'app.home.empty', locale: 'en', template: 'Nothing here yet' }]);
    expect(fakes.fillPreview).toHaveBeenLastCalledWith({ locale: 'es', keys: ['app.home.empty'], search: undefined, packageName: undefined });
    const calls = fakes.fillConstruct.mock.calls.length;
    expect((await POST(event({ operation: 'fillPreview', locale: 'es', tenantId: 'tenant-b' }) as never)).status).toBe(400);
    expect(fakes.fillConstruct.mock.calls).toHaveLength(calls);
    expect((await POST(event({ operation: 'fillEnqueue', locale: 'es' }, { ...owner, permissions: [] }) as never)).status).toBe(403);
  });
  it('refuses unknown operations, invalid payload and server validation errors', async () => {
    fakes.languageSettings.mockResolvedValue(fakes);
    expect((await POST(event({ operation: 'unknown' }) as never)).status).toBe(400);
    expect((await POST(event(null) as never)).status).toBe(400);
    fakes.saveOverride.mockRejectedValueOnce(new Error('Private internal details'));
    const response = await POST(event({ operation: 'save' }) as never);
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain('Private internal details');
  });
});
