/**
 * The template's server wiring onto `@happyvertical/smrt-app-runtime/sveltekit`
 * (#3369). Request ordering, tenant selection, session/tenant authorization,
 * owner bootstrap, health, and diagnostics authorization are proven in
 * app-runtime's `src/sveltekit.test.ts`; the M5 browser gate proves them end
 * to end in a served copy. This file proves the template mounts that runtime
 * and its handlers rather than a local copy, using only paths that never
 * initialize application storage.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';
vi.mock('#lib/server/languages.js', () => ({ languagePreferences: async () => ({ getPreferences: async () => ({ defaultLocale: 'en', enabledLocales: ['en', 'es'] }) }) }));
vi.mock('@happyvertical/smrt-svelte/i18n/server', () => ({ buildI18nSnapshot: async ({ locale }: { locale: string }) => ({ locale, messages: {} }) }));

vi.mock('#lib/server/smrt.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../template/src/lib/server/smrt.js')>();
  // The runtime proxy exposes nonconfigurable storage methods. Delegate through
  // a test facade rather than redefining or initializing application storage.
  return { runtime: new Proxy({}, { get: (_target, key) => key === 'classOptions'
    ? () => ({ db: { type: 'sqlite', url: ':memory:' } })
    : Reflect.get(actual.runtime, key) }) };
});

import templateConfig from '../template/smrt.config.js';
import * as hooks from '../template/src/hooks.server.js';
import * as smrtModule from '../template/src/lib/server/smrt.js';
import { runtime } from '../template/src/lib/server/smrt.js';
import { load as layoutLoad } from '../template/src/routes/+layout.server.js';
import { GET as diagnosticsGet } from '../template/src/routes/api/_runtime/diagnostics/+server.js';
import {
  actions as setupActions,
  load as setupLoad,
} from '../template/src/routes/setup/+page.server.js';

import { POST as confirmReport } from '../template/src/routes/api/_reports/runtime/confirm/+server.js';

const anonymousLocals = {
  i18n: { locale: 'en', messages: {} },
  direction: 'ltr' as const,
  languageConfiguration: { defaultLocale: 'en', enabledLocales: ['en', 'es'] },
  user: null,
  membership: null,
  permissions: [],
  tenantId: null,
  sessionId: null,
  selectedTenantId: null,
  selectedTenantSlug: null,
};

describe('template runtime entry', () => {
  it('reduces smrt.ts to the runtime and its options (#3416)', () => {
    // Generated routes resolve collections through runtime.getCollection(),
    // the smrt() plugin injects the generated registration, and the runtime
    // holds the local writer lease by default: none of it is app code.
    expect(Object.keys(smrtModule)).toEqual(['runtime']);
    expect(typeof runtime.getCollection).toBe('function');
    const source = readFileSync(
      join(process.cwd(), 'template/src/lib/server/smrt.ts'),
      'utf8',
    );
    expect(source).not.toContain('smrt-register');
    expect(source).not.toContain('isMissingRegisterModule');
    expect(source).not.toContain('loadManifestFromPathSync');
    expect(source).not.toMatch(/acquireWriterLease\(/);
    expect(source).not.toMatch(/export (async )?function/);
  });

  it('mounts the shared runtime handle and startup gate', () => {
    expect(typeof hooks.handle).toBe('function');
    // The locale wrapper resolves only after runtime authorization.
    const source = readFileSync(join(process.cwd(), 'template/src/hooks.server.ts'), 'utf8');
    expect(source).toContain('withLanguageDocument(runtime.handle)');
    expect(hooks.init).toBe(runtime.init);
    expect(Object.keys(hooks).sort()).toEqual(['handle', 'init']);
  });

  it('keeps the selected URL tenant out of the authorized session summary', async () => {
    expect(
      await layoutLoad({
        url: new URL('https://app.test/'),
        request: new Request('https://app.test/'),
        cookies: { get: () => undefined } as never,
        depends: () => {},
        locals: {
          ...anonymousLocals,
          selectedTenantId: 'tenant-from-hostname',
          selectedTenantSlug: 'acme',
        },
      }),
    ).toMatchObject({
      session: {
        authenticated: false,
        activeTenantId: null,
        selectedTenantSlug: 'acme',
        user: null,
      },
    });
  });

  it('projects optional desktop product branding for the setup page', async () => {
    const event = {
      url: new URL('https://app.test/setup'),
      request: new Request('https://app.test/setup'),
      cookies: { get: () => undefined } as never,
      depends: () => {},
      locals: anonymousLocals,
    };
    try {
      vi.stubEnv('SMRT_APP_SHELL_NAME', ' Tricia ');
      expect(await layoutLoad(event)).toMatchObject({ productName: 'Tricia' });
      vi.stubEnv('SMRT_APP_SHELL_NAME', '  ');
      expect(await layoutLoad(event)).toMatchObject({ productName: null });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('rejects unauthenticated diagnostics before reading the runtime', async () => {
    const response = (await diagnosticsGet({
      locals: anonymousLocals,
    } as never)) as Response;
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      schemaVersion: 1,
      error: { code: 'authentication_required' },
    });
  });

  it('mounts report confirmation and refuses an anonymous request before opening storage', async () => {
    expect(templateConfig.consumer.packages).toContain(
      '@happyvertical/smrt-reports',
    );
    const response = await confirmReport({
      request: new Request('https://app.test/api/_reports/runtime/confirm', {
        method: 'POST',
        headers: { origin: 'https://app.test' },
        body: '{}',
      }),
      locals: anonymousLocals,
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: 'unauthenticated' });
  });

  it('sends a signed-in visitor away from owner setup', async () => {
    await expect(
      setupLoad({
        url: new URL('http://127.0.0.1:5173/setup?token=abc'),
        locals: { ...anonymousLocals, user: { id: 'owner' } },
        getClientAddress: () => '127.0.0.1',
      }),
    ).rejects.toMatchObject({ status: 303, location: '/' });
  });

  it('refuses owner setup from a non-loopback client before reading the form', async () => {
    let bodyRead = false;
    const request = new Request('http://127.0.0.1:5173/setup', {
      method: 'POST',
      body: new URLSearchParams({ token: 't', name: 'n', email: 'a@b.c' }),
    });
    const result = await setupActions.default({
      url: new URL('http://127.0.0.1:5173/setup'),
      locals: anonymousLocals,
      getClientAddress: () => '203.0.113.7',
      request: new Proxy(request, {
        get(target, property) {
          if (property === 'formData') bodyRead = true;
          const value = Reflect.get(target, property, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      }),
      cookies: {
        get: () => undefined,
        getAll: () => [],
        parse() { throw new Error('no cookie parser may be used'); },
        serialize: () => '',
        delete() { throw new Error('no cookie may be deleted'); },
        set() {
          throw new Error('no session may be issued');
        },
      },
    });
    expect(result).toMatchObject({
      status: 403,
      data: { code: 'setup_unavailable' },
    });
    expect(bodyRead).toBe(false);
  });
});
