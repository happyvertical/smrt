// What must NOT exist in the cloud profile (#5191): the loopback owner link,
// the local owner bootstrap page, any engine that runs a program or signs in
// on the server's machine, an operator-paid assistant key, the desktop's
// workbook import runner. Each is refused as a 404 (or "unavailable") before
// anything of the runtime is touched, and each still works in the local
// profile (the desktop is unchanged).
import { listJobHandlers } from '@happyvertical/smrt-jobs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The runtime stand-in records every property a route reads from it. In the
// cloud profile the owner link and setup page must read none at request time.
const touched = vi.hoisted(() => [] as string[]);
vi.mock('#lib/server/smrt.js', () => ({
  runtime: new Proxy(
    {},
    {
      get(_target, prop) {
        touched.push(String(prop));
        return () => {
          throw new Error(`the runtime was reached: ${String(prop)}`);
        };
      },
    },
  ),
}));

import * as ownerLink from '../../routes/api/_runtime/owner-link/+server.ts';
import * as signInCallback from '../../routes/auth/[provider]/callback/+server.ts';
import * as signInLogin from '../../routes/auth/[provider]/login/+server.ts';
import { resolveAssistantOptions } from './assistant/config.ts';
import { cloudSignInOptions } from './cloud-auth.ts';
import { type CloudHarness, openCloudShell } from './cloud-test-support.ts';
import {
  documentSession,
  documentsAvailable,
  documentTools,
  registerDocumentJobs,
  startDocuments,
} from './documents.ts';
import { requireLocalProfile } from './host.ts';
import { mountOnboardingRoutes } from './onboarding.ts';

const SECRET_ENV = 'SMRT_DESKTOP_OWNER_LINK_SECRET';
const SECRET = 'c'.repeat(64);

function linkEvent() {
  const url = new URL(
    `http://127.0.0.1:3000/api/_runtime/owner-link?launch=${SECRET}`,
  );
  return {
    url,
    request: new Request(url, { headers: { host: url.host } }),
    getClientAddress: () => '127.0.0.1',
  } as never;
}

function setupEvent(locale: string, method: 'GET' | 'POST') {
  const url = new URL(`http://127.0.0.1/setup?lang=${locale}`);
  const request = new Request(url, {
    method,
    headers: { origin: url.origin, 'accept-language': locale },
    ...(method === 'POST'
      ? { body: new URLSearchParams({ token: 'unread' }) }
      : {}),
  });
  const unused = (): never => {
    throw new Error('Cloud setup touched a forbidden capability');
  };
  return {
    url,
    request,
    locals: {
      user: null,
      tenantId: null,
      permissions: [],
      sessionId: null,
      selectedTenantId: null,
      selectedTenantSlug: null,
    },
    cookies: {
      get: () => undefined,
      getAll: () => [],
      set: unused,
      delete: unused,
      serialize: unused,
      parse: unused,
    },
    getClientAddress: () => '127.0.0.1',
    fetch: unused,
    params: {},
    platform: undefined,
    route: { id: null },
    setHeaders: unused,
    isDataRequest: false,
    isSubRequest: false,
    isRemoteRequest: false,
    tracing: {
      enabled: false,
      get root() {
        return unused();
      },
      get current() {
        return unused();
      },
    },
  };
}

describe('cloud profile', () => {
  let h: CloudHarness;
  beforeEach(async () => {
    h = await openCloudShell();
    vi.stubEnv(SECRET_ENV, SECRET);
    touched.length = 0;
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await h.close();
  });

  it('has no owner link: a loopback peer with the right secret still gets a 404', async () => {
    const response = await ownerLink.GET(linkEvent());
    expect(response.status).toBe(404);
    expect(touched).toEqual([]);
  });

  it.each([
    'en',
    'es',
    'en',
  ])('has no local owner setup page for a valid %s native request', async (locale) => {
    const setup = await import('../../routes/setup/+page.server.ts');
    touched.length = 0;
    const message = locale === 'es' ? 'No se ha encontrado' : 'Not found';
    const loadEvent = setupEvent(locale, 'GET');
    await expect(setup.load(loadEvent)).rejects.toMatchObject({
      status: 404,
      body: { message },
    });
    const actionEvent = setupEvent(locale, 'POST');
    const readBody = vi.spyOn(actionEvent.request, 'formData');
    await expect(setup.actions.default(actionEvent)).rejects.toMatchObject({
      status: 404,
      body: { message },
    });
    expect(readBody).not.toHaveBeenCalled();
    expect(actionEvent.request.bodyUsed).toBe(false);
    expect(touched).toEqual([]);
  });

  it('never reads or writes app_imports (the one shell table with no tenancy or policy)', async () => {
    const { createShellImportService } = await import('./import-workflow.ts');
    const service = createShellImportService({
      db: h.db,
      root: h.dir,
    } as never);
    await expect(service.current(h.a)).rejects.toMatchObject({
      code: 'not_found',
    });
    service.dispose();
  });

  it('serves the account sign-in routes (cloud only)', async () => {
    expect(typeof signInLogin.GET).toBe('function');
    expect(typeof signInCallback.GET).toBe('function');
    await expect(cloudSignInOptions()).resolves.toBeTruthy();
  });

  it('refuses every local engine route (agent CLI and Sign in with ChatGPT)', async () => {
    const routes = mountOnboardingRoutes();
    const event = {
      url: new URL('https://app.example.test/api/shell/onboarding'),
      request: new Request('https://app.example.test/api/shell/onboarding', {
        method: 'POST',
      }),
      locals: {},
      params: {},
    } as never;
    for (const name of [
      'connect',
      'engine',
      'chatgpt',
      'chatgptState',
    ] as const) {
      const response = await routes[name](event);
      expect(response.status, name).toBe(404);
    }
    await expect(requireLocalProfile('x')).rejects.toMatchObject({
      code: 'not_found',
    });
  });

  it('uses no key but the owner’s own: the deployment’s key is ignored', async () => {
    await expect(
      resolveAssistantOptions(h.a, {
        env: { ANTHROPIC_API_KEY: 'sk-ant-operator-key' },
      }),
    ).rejects.toMatchObject({ code: 'assistant_not_configured' });
  });
});

describe('cloud profile, with document intake configured (#6711)', () => {
  let h: CloudHarness;
  beforeEach(async () => {
    h = await openCloudShell({ documents: true });
  });
  afterEach(async () => {
    await h.close();
  });

  it('has no document intake: it keeps files in a profile folder the hosted app does not have', async () => {
    expect(await documentsAvailable()).toBe(false);
    expect(await documentTools()).toEqual([]);
    const url = new URL('http://localhost/api/shell/documents/items');
    await expect(
      documentSession(
        {
          url,
          request: new Request(url),
          locals: {
            user: { id: h.a.id },
            tenantId: h.a.tenantId,
            principalKind: 'human',
          },
        },
        false,
      ),
    ).rejects.toMatchObject({ code: 'not_found' });
    // No job handler is registered and no queue starts on the hosted app.
    await registerDocumentJobs();
    await startDocuments();
    expect(listJobHandlers().join(' ')).not.toMatch(/local-intake/);
  });
});
