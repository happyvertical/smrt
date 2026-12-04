import { beforeEach, describe, expect, it, vi } from 'vitest';
const fakes = vi.hoisted(() => ({
  calls: [] as { operation: string; scope: unknown; args: unknown[] }[],
  authority: vi.fn(async (sessionId: string) => sessionId === 'app-owner'),
}));
vi.mock('@happyvertical/smrt-languages', async (original) => {
  const actual = await original<typeof import('@happyvertical/smrt-languages')>();
  return { ...actual, LanguageSettingsService: { create: async (_db: unknown, options: import('@happyvertical/smrt-languages').LanguageSettingsServiceOptions) => {
    const invoke = async (operation: import('@happyvertical/smrt-languages').LanguageSettingsOperation, args: unknown[]) => {
      if (!await options.authorize({ operation, scope: options.scope })) throw Object.assign(new Error('Denied'), { status: 403 });
      fakes.calls.push({ operation, scope: options.scope, args });
    };
    return {
      getPreferences: async () => ({ defaultLocale: 'en', enabledLocales: ['en', 'es'] }),
      list: async (input: unknown) => { await invoke('read', [input]); return { rows: [{ key: 'app.hello', effectiveTemplate: 'Hola' }], coverage: { exact: 1 }, preferences: { defaultLocale: 'en', enabledLocales: ['en', 'es'] } }; },
      preview: async (...args: unknown[]) => { await invoke('preview', args); return { template: args[2] }; },
      saveOverride: (...args: unknown[]) => invoke('save', args), resetOverride: (...args: unknown[]) => invoke('reset', args), reviewOverride: (...args: unknown[]) => invoke('review', args), setPreferences: (...args: unknown[]) => invoke('preferences', args),
      authorizeOperation: (operation: 'fill') => invoke(operation, []),
      getDbOptions: () => ({ db: { type: 'sqlite', url: ':memory:' } }), getScope: () => options.scope,
    };
  } } };
});
vi.mock('@happyvertical/smrt-languages/jobs', () => ({ LanguageFillCoordinator: class {
  constructor(private service: { authorizeOperation: (operation: 'fill') => Promise<void> }) {}
  async preview(input: unknown) { await this.service.authorizeOperation('fill'); return { eligibleCount: 1, keys: ['app.hello'], input }; }
  async enqueue(input: unknown) { await this.service.authorizeOperation('fill'); return { jobs: [{ key: 'app.hello', id: 'own-job', status: 'enqueued' }], errors: [], input }; }
  retry = this.enqueue;
  async progress(ids: string[]) { await this.service.authorizeOperation('fill'); if (ids.some((id) => id !== 'own-job')) throw Object.assign(new Error('Denied'), { status: 403 }); return [{ id: 'own-job', status: 'completed' }]; }
} }));
vi.mock('#lib/i18n/catalog.js', () => ({ applicationCatalogs: [], applicationCatalog: { messages: [{ key: 'app.hello', locale: 'en', template: 'Hello' }] } }));
vi.mock('#lib/server/smrt.js', () => ({ runtime: {
  classOptions: () => ({ db: { type: 'sqlite', url: ':memory:' } }), hasApplicationPermission: fakes.authority,
  databaseConfig: () => ({ type: 'sqlite', url: ':memory:' }), resolvedRuntime: async () => ({ profile: 'local' }),
  verifyLocalMcpToken: async () => null, resolveMcpPrincipal: async () => null, runAsPrincipal: async () => { throw new Error('Bearer must not bind'); },
} }));
vi.mock('#lib/server/settings.js', () => ({ requireSettingsSession: (locals: { user?: { id: string }; tenantId?: string; permissions?: string[] }) => {
  if (!locals.user?.id || !locals.tenantId) throw Object.assign(new Error('Sign in required'), { status: 401 });
  return { userId: locals.user.id, tenantId: locals.tenantId, can: (permission: string) => locals.permissions?.includes(permission) ?? false };
} }));
import { languageOperationDefinitions } from '@happyvertical/smrt-languages';
import { GET, POST } from '../template/src/routes/api/settings/languages/+server.js';
import { POST as alias } from '../template/src/routes/settings/languages/+server.js';
import { POST as mcp } from '../template/src/routes/api/languages/mcp/+server.js';
const owner = { user: { id: 'verified-user' }, sessionId: 'app-owner', principalKind: 'human', tenantId: 'tenant-a', selectedTenantId: 'tenant-b', permissions: ['languages.customize', 'languages.customize_app'] };
const inputs = {
  inventory: { locale: 'es' }, preview: { key: 'app.hello', locale: 'es', template: 'Hola' }, save: { key: 'app.hello', locale: 'es', template: 'Hola' },
  reset: { key: 'app.hello', locale: 'es' }, review: { key: 'app.hello', locale: 'es' }, preferences: { value: { defaultLocale: 'en', enabledLocales: ['en', 'es'] } },
  fillPreview: { locale: 'es', keys: ['app.hello'] }, fillEnqueue: { locale: 'es', keys: ['app.hello'] }, fillRetry: { locale: 'es', keys: ['app.hello'] }, fillProgress: { ids: ['own-job'] },
};
function event(path: string, input: unknown, locals = owner, headers: Record<string, string> = {}, method = 'POST') {
  const url = new URL('https://app.test' + path);
  return { url, locals, cookies: { set: vi.fn() }, request: new Request(url, { method, headers: { origin: url.origin, 'content-type': 'application/json', accept: 'application/json, text/event-stream', cookie: 'session=verified-cookie', ...headers }, ...(method === 'POST' ? { body: JSON.stringify(input) } : {}) }) };
}
async function rpc(method: string, params: Record<string, unknown>, locals = owner, headers: Record<string, string> = {}) {
  const response = await mcp(event('/api/languages/mcp', { jsonrpc: '2.0', id: 1, method, params }, locals, headers) as never);
  const text = await response.text();
  const data = text.startsWith('event:') ? text.split('\n').find((line) => line.startsWith('data:'))?.slice(5).trim() : text;
  return { status: response.status, json: data ? JSON.parse(data) : null };
}
async function api(operation: keyof typeof inputs, scope: string, locals = owner, extra: Record<string, unknown> = {}) {
  return POST(event('/api/settings/languages', { operation, scope, ...inputs[operation], ...extra }, locals) as never);
}
async function call(operation: keyof typeof inputs, scope: string, locals = owner, extra: Record<string, unknown> = {}) {
  const name = languageOperationDefinitions.find((entry) => entry.operation === operation)?.name;
  return rpc('tools/call', { name, arguments: { scope, ...inputs[operation], ...(['reset', 'fillEnqueue', 'fillRetry'].includes(operation) ? { confirm: true } : {}), ...extra } }, locals);
}
const failed = (result: Awaited<ReturnType<typeof rpc>>) => result.status !== 200 || Boolean(result.json?.error || result.json?.result?.isError);
beforeEach(() => { fakes.calls.length = 0; });
describe('language API and actual remote MCP adapter parity', () => {
  it('supports fresh request-bound initialize → list → call, exposing only explicit tools', async () => {
    const initialized = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'language-test', version: '1' } });
    expect(initialized.status).toBe(200);
    expect(initialized.json.result.protocolVersion).toBeTruthy();
    const listed = await rpc('tools/list', {});
    expect(listed.json.result.tools.map((tool: { name: string }) => tool.name).sort()).toEqual([...languageOperationDefinitions.map((entry) => entry.name), 'languages_locale_set'].sort());
    const reset = listed.json.result.tools.find((tool: { name: string }) => tool.name === 'languages_reset');
    expect(reset.annotations.destructiveHint).toBe(true);
    expect(reset.inputSchema.properties.confirm).toBeTruthy();
    expect(failed(await call('inventory', 'tenant'))).toBe(false);
    expect(failed(await rpc('tools/call', { name: 'languageoverride_list', arguments: {} }))).toBe(true);
  });
  it('sets only the requesting client locale without requiring management permission', async () => {
    const member = { ...owner, sessionId: 'member', permissions: [] };
    const input = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'languages_locale_set', arguments: { locale: 'es' } } };
    const request = event('/api/languages/mcp', input, member);
    const response = await mcp(request as never);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('\"locale\":\"es\"');
    expect(request.cookies.set).toHaveBeenCalledWith('smrt-locale', 'es', expect.objectContaining({ httpOnly: true, sameSite: 'lax' }));
    const remote = await rpc('tools/call', input.params, member);
    expect(remote.json.result.structuredContent).toEqual({ locale: 'es', preferenceTarget: 'request-client' });
    for (const args of [{ locale: 'fr' }, { locale: 'es', tenantId: 'foreign' }, { locale: null }]) {
      expect(failed(await rpc('tools/call', { name: 'languages_locale_set', arguments: args }, member))).toBe(true);
    }
  });
  it('runs every operation identically for each actor × selected scope through both transports', async () => {
    const actors = [
      { locals: owner, tenant: true, app: true },
      { locals: { ...owner, sessionId: 'tenant-owner' }, tenant: true, app: false },
      { locals: { ...owner, sessionId: 'capped-app-owner', permissions: [] }, tenant: false, app: false },
      { locals: { ...owner, sessionId: 'member', permissions: [] }, tenant: false, app: false },
    ];
    for (const actor of actors) for (const scope of ['tenant', 'app'] as const) for (const { operation } of languageOperationDefinitions) {
      const allowed = scope === 'tenant' && operation === 'inventory' || actor[scope];
      const response = await api(operation, scope, actor.locals);
      const remote = await call(operation, scope, actor.locals);
      expect(response.status, `${operation}/${scope}/${actor.locals.sessionId}`).toBe(allowed ? 200 : 403);
      expect(failed(remote), `${operation}/${scope}/${actor.locals.sessionId}: ${JSON.stringify(remote.json)}`).toBe(!allowed);
      if (allowed) expect(remote.json.result.structuredContent.result).toEqual(await response.json());
    }
    for (const invocation of fakes.calls) {
      expect(invocation.scope).toEqual((invocation.scope as { type: string }).type === 'app' ? { type: 'app' } : { type: 'tenant', tenantId: 'tenant-a' });
      if (invocation.operation === 'review') expect(invocation.args[2]).toBe('verified-user');
    }
  });
  it('rejects anonymous/malformed sessions, all Authorization-bearing requests, and foreign origins', async () => {
    for (const locals of [{ ...owner, user: undefined }, { ...owner, sessionId: '' }, { ...owner, tenantId: '' }]) {
      expect((await api('inventory', 'tenant', locals as never)).status).toBe(401);
      expect((await rpc('tools/list', {}, locals as never)).status).toBe(401);
    }
    expect((await rpc('tools/list', {}, { ...owner, principalKind: null } as never)).status).toBe(401);
    for (const authorization of ['Bearer valid-but-not-supported', '', 'Basic ignored']) {
      expect((await rpc('tools/list', {}, owner, { authorization })).status).toBe(401);
    }
    expect((await rpc('tools/list', {}, owner, { origin: 'https://evil.test' })).status).toBe(403);
    expect((await POST(event('/api/settings/languages', { operation: 'save', scope: 'tenant', ...inputs.save }, owner, { origin: 'https://evil.test' }) as never)).status).toBe(403);
    expect(fakes.calls).toHaveLength(0);
  });
  it('rejects forged identity, invalid enums/locales/extra nested fields and cross-scope jobs with no mutations', async () => {
    for (const { operation } of languageOperationDefinitions) for (const extra of [{ tenantId: 'tenant-b' }, { sessionId: 'app-owner' }, { actorId: 'forged' }, { reviewedBy: 'forged' }, { sourceTemplate: 'injected' }, { glossary: [] }, { scope: 'other' }]) {
      expect((await api(operation, 'tenant', owner, extra)).status).toBe(400);
      expect(failed(await call(operation, 'tenant', owner, extra))).toBe(true);
    }
    for (const extra of [{ locale: 'invalid_locale' }, { locale: null }]) {
      expect((await api('inventory', 'tenant', owner, extra)).status).toBe(400);
      expect(failed(await call('inventory', 'tenant', owner, extra))).toBe(true);
    }
    expect(failed(await call('inventory', 'tenant', owner, { operation: 'save' }))).toBe(true);
    expect(failed(await call('inventory', 'tenant', owner, { confirm: true }))).toBe(true);
    expect(fakes.calls).toHaveLength(0);
    const value = { ...inputs.preferences.value, tenantId: 'forged' };
    expect((await api('preferences', 'tenant', owner, { value })).status).toBe(400);
    expect(failed(await call('preferences', 'tenant', owner, { value }))).toBe(true);
    expect((await api('fillProgress', 'tenant', owner, { ids: ['own-job', 'foreign-job'] })).status).toBe(403);
    expect(failed(await call('fillProgress', 'tenant', owner, { ids: ['own-job', 'foreign-job'] }))).toBe(true);
  });
  it('rechecks live app authority after discovery and requires confirmation for reset/external AI', async () => {
    await rpc('tools/list', {});
    fakes.authority.mockResolvedValueOnce(false);
    expect(failed(await call('save', 'app'))).toBe(true);
    for (const operation of ['reset', 'fillEnqueue', 'fillRetry'] as const) {
      expect(failed(await call(operation, 'tenant', owner, { confirm: false }))).toBe(true);
    }
    expect(fakes.calls).toHaveLength(0);
  });
  it('provides strict GET inventory and compatibility alias with the same executor', async () => {
    const get = await GET(event('/api/settings/languages?locale=es&scope=tenant', null, owner, {}, 'GET') as never);
    expect(get.status).toBe(200);
    expect(await get.json()).toEqual(await (await api('inventory', 'tenant')).json());
    for (const query of ['locale=es&tenantId=tenant-b', 'locale=es&locale=en', 'locale=es&operation=save', 'locale=es&scope=bad']) {
      expect((await GET(event('/api/settings/languages?' + query, null, owner, {}, 'GET') as never)).status).toBe(400);
    }
    expect((await alias(event('/settings/languages?scope=app', { operation: 'save', ...inputs.save }) as never)).status).toBe(204);
    expect((await alias(event('/settings/languages', { operation: 'save', ...inputs.save, scope: 'app' }) as never)).status).toBe(400);
    expect((await alias(event('/settings/languages?scope=forged', { operation: 'save', ...inputs.save }) as never)).status).toBe(400);
  });
});
