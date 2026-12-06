import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { english, spanish } from '../template/src/lib/i18n/messages.catalog.js';
import { M } from '../template/src/lib/i18n/messages.js';

const fakes = vi.hoisted(() => ({
  collection: vi.fn(),
  classOptions: vi.fn(() => ({})),
  permission: vi.fn(),
  preferences: vi.fn(),
}));
vi.mock('#lib/server/smrt.js', () => ({
  runtime: { getCollection: fakes.collection, classOptions: fakes.classOptions },
}));
// Only the public locale-policy/storage boundary is simulated. The native
// request resolver, route, and templateText remain real; Note data is a canary.
vi.mock('#lib/server/languages.js', () => ({
  languagePreferences: () => ({ getPreferences: fakes.preferences }),
}));
vi.mock('@happyvertical/smrt-svelte/i18n/server', () => ({
  buildI18nSnapshot: async ({ locale }: { locale: string }) => snapshot(locale),
}));
vi.mock('@happyvertical/smrt-users', () => ({
  assertOperationPermission: fakes.permission,
}));
function snapshot(locale: string) {
  const messages = locale === 'es' ? spanish : english;
  const ids = new Map(Object.entries(M));
  return {
    locale,
    messages: Object.fromEntries(Object.entries(messages).map(([key, value]) => {
      const id = ids.get(key);
      if (!id) throw new Error(`Missing owned message ID: ${key}`);
      return [id, value];
    })),
  };
}
function unused(): never { throw new Error('Unexpected unused request capability'); }
function noteEvent(locale: string, method: 'GET' | 'POST') {
  const url = new URL('https://app.test/notes');
  url.searchParams.set('lang', locale);
  if (method === 'POST') url.searchParams.set('/create', '');
  const otherLocale = locale === 'es' ? 'en' : 'es';
  const request = new Request(url, {
    method,
    headers: { origin: url.origin, 'accept-language': otherLocale },
    ...(method === 'POST' ? { body: new URLSearchParams({
      title: 'Authentication required. {literal}', body: '0 false $value',
    }) } : {}),
  });
  return {
    url, request,
    cookies: {
      get: vi.fn((name: string) => name === 'smrt-locale' ? otherLocale : undefined),
      getAll: vi.fn(() => []), set: unused, delete: unused, serialize: unused,
    },
    locals: {
      user: null, membership: null, permissions: [], tenantId: null,
      sessionId: null, selectedTenantId: null, selectedTenantSlug: null,
    },
    depends: vi.fn(),
    parent: vi.fn(async () => ({ i18n: snapshot(locale) })),
    fetch: unused, getClientAddress: () => '127.0.0.1',
    params: {}, platform: undefined, route: { id: null }, setHeaders: unused,
    isDataRequest: false, isSubRequest: false, isRemoteRequest: false,
    untrack: <T>(fn: () => T) => fn(),
    tracing: { enabled: false, get root() { return unused(); }, get current() { return unused(); } },
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  fakes.preferences.mockResolvedValue({ defaultLocale: 'en', enabledLocales: ['en', 'es'] });
  fakes.collection.mockImplementation(() => { throw new Error('Anonymous request touched Note data'); });
  fakes.permission.mockImplementation(() => { throw new Error('Anonymous request reached write permission dispatch'); });
});

const __dirname = dirname(fileURLToPath(import.meta.url));
// The Notes page is the opt-in example (`examples/notes`), not part of the
// template; the template's own home page is an empty state.
const routesDir = join(__dirname, '..', 'examples', 'notes', 'src', 'routes', 'notes');
const templateRoutesDir = join(__dirname, '..', 'template', 'src', 'routes');

describe('template home page', () => {
  it('is an empty state with no object, load, or create form', () => {
    const home = readFileSync(join(templateRoutesDir, '+page.svelte'), 'utf8');
    expect(existsSync(join(templateRoutesDir, '+page.server.ts'))).toBe(false);
    expect(home).toContain('<EmptyState');
    expect(home).not.toMatch(/note/i);
    expect(readFileSync(join(templateRoutesDir, '+layout.svelte'), 'utf8')).not.toMatch(
      /Notes/,
    );
  });
});

describe('example notes page server-load convention', () => {
  const pageServer = readFileSync(join(routesDir, '+page.server.ts'), 'utf8');
  const page = readFileSync(join(routesDir, '+page.svelte'), 'utf8');

  it('uses depends and targeted invalidation', () => {
    expect(pageServer).toContain("depends('smrt:notes')");
    expect(page).toContain("invalidate('smrt:notes')");
  });

  it('hydrates server data without a mount-time initial fetch', () => {
    expect(page).toMatch(/\$props\(\)/);
    expect(page).not.toMatch(/\$effect\s*\(/);
    expect(page).not.toMatch(/onMount/);
    expect(page).not.toMatch(/fetch\(\s*['"`]\/api\/items/);
  });

  it('guards reads and hand-written writes with manifest-derived permissions', () => {
    expect(pageServer).toContain("const READ_PERMISSION = 'notes.read'");
    expect(pageServer).toContain('assertOperationPermission');
    expect(pageServer).toContain('permissionSet: locals.permissions');
  });
});

describe('example notes page server load and action', () => {
  it.each(['en', 'es', 'en'])('does not query tenant Note data for an anonymous %s load', async (locale) => {
    const { load } = await import('../examples/notes/src/routes/notes/+page.server.js');
    const event = noteEvent(locale, 'GET');
    const result = await load(event);

    expect(event.parent).toHaveBeenCalledOnce();
    expect(event.depends).toHaveBeenCalledWith('smrt:notes');
    expect(result).toMatchObject({
      notes: [], authenticated: false, canCreate: false, loadError: null,
      accessMessage: locale === 'es'
        ? 'Inicia sesión antes de cargar los datos del espacio de trabajo.'
        : 'Sign in before loading tenant data.',
    });
    expect(fakes.collection).not.toHaveBeenCalled();
    expect(fakes.classOptions).not.toHaveBeenCalled();
  });

  it.each(['en', 'es', 'en'])('rejects an anonymous %s create before reading its body or Note data', async (locale) => {
    const { actions } = await import('../examples/notes/src/routes/notes/+page.server.js');
    const event = noteEvent(locale, 'POST');
    const readBody = vi.spyOn(event.request, 'formData');
    const result = await actions.create(event);

    expect(result).toMatchObject({
      status: 401,
      data: { error: locale === 'es'
        ? 'Debes iniciar sesión y tener un espacio de trabajo activo.'
        : 'Authentication and an active tenant are required.' },
    });
    // Native error copy may read public language policy, never tenant Note data.
    expect(fakes.preferences).toHaveBeenCalledOnce();
    expect(fakes.classOptions).toHaveBeenCalledWith('LanguageOverride');
    expect(fakes.classOptions).not.toHaveBeenCalledWith('Note');
    expect(fakes.collection).not.toHaveBeenCalled();
    expect(fakes.permission).not.toHaveBeenCalled();
    expect(readBody).not.toHaveBeenCalled();
    expect(event.request.bodyUsed).toBe(false);
    expect(event.locals).toMatchObject({ user: null, tenantId: null, permissions: [] });
  });
});
