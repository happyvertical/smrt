// The welcome step's "Local model" buttons: which default servers answer, and
// binding one as the local model server. The probe is faked; the owner's saved
// choice, the assistant status and finishing onboarding are real.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const probe = vi.hoisted(() => ({
  answers: [] as Array<{ service: string; models: string[] }>,
}));
vi.mock('@happyvertical/smrt-core/byo-inference', () => ({
  discoverLocalInferenceModels: async () =>
    ['ollama', 'lemonade'].map((service) => {
      const hit = probe.answers.find((a) => a.service === service);
      return hit
        ? {
            service,
            baseUrl: `http://127.0.0.1/${service}`,
            available: true,
            models: hit.models,
          }
        : { service, baseUrl: `http://127.0.0.1/${service}`, available: false };
    }),
}));

import { CUSTOMIZE_INFERENCE_PERMISSION } from '@happyvertical/smrt-inference/server';
import { resolveAssistantOptions } from '../lib/server/assistant/config.ts';
import {
  installShellInference,
  ownerSession,
  readShellInferenceDefaults,
  shellInferenceController,
} from '../lib/server/inference.ts';
import { mountOnboardingRoutes } from '../lib/server/onboarding.ts';
import { runAs } from '../lib/server/owner.ts';
import { openShell, type ShellHarness } from '../lib/server/test-support.ts';

const routes = mountOnboardingRoutes({ config: { env: {} } });
let h: ShellHarness;
const unavailableVault = vi.fn(async (): Promise<string> => {
  throw new Error('Test secrets vault is unavailable');
});
beforeAll(async () => {
  h = await openShell({ secretMasterKey: unavailableVault });
  // What `smrt.ts` does at startup.
  installShellInference();
});
afterAll(async () => {
  await h.close();
});

const ORIGIN = 'http://localhost:5173';
type Who = { id: string; tenantId: string } | null;
function event(who: Who, method: string, path: string, body?: unknown) {
  const url = new URL(path, ORIGIN);
  return {
    request: new Request(url, {
      method,
      headers: {
        origin: ORIGIN,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    url,
    params: {},
    locals: who
      ? { user: { id: who.id }, tenantId: who.tenantId, permissions: [] }
      : { user: null, tenantId: null, permissions: [] },
  } as never;
}
async function call(
  who: Who,
  fn: (e: never) => Promise<Response>,
  method: string,
  path: string,
  body?: unknown,
) {
  const res = await fn(event(who, method, path, body));
  return {
    status: res.status,
    body: (await res.json()) as Record<string, any>,
  };
}
const list = (who: Who = h.owner) =>
  call(who, routes.localState, 'GET', '/api/shell/onboarding/local');
const connect = (server: unknown, who: Who = h.owner) =>
  call(who, routes.local, 'POST', '/api/shell/onboarding/local', { server });

describe('local model buttons', () => {
  it('owner only', async () => {
    expect((await list(null)).status).toBe(401);
    expect((await list(h.member)).status).toBe(403);
    expect((await connect('ollama', null)).status).toBe(401);
    expect((await connect('ollama', h.member)).status).toBe(403);
  });

  it('lists the servers the existing detection knows, and says which answer', async () => {
    probe.answers = [];
    const none = await list();
    expect(
      none.body.servers.map((s: any) => [s.id, s.address, s.available]),
    ).toEqual([
      ['ollama', 'localhost:11434', false],
      ['lemonade', 'localhost:13305', false],
    ]);
    expect(none.body.active).toBeNull();
    probe.answers = [{ service: 'lemonade', models: ['qwen3-4b'] }];
    const some = await list();
    expect(
      some.body.servers.find((s: any) => s.id === 'lemonade').available,
    ).toBe(true);
    expect(JSON.stringify(some.body)).not.toContain('qwen3-4b');
  });

  it('a server that is not running (or lists no model) is refused and binds nothing', async () => {
    probe.answers = [{ service: 'ollama', models: [] }];
    expect((await connect('ollama')).status).toBe(409);
    expect((await connect('lemonade')).status).toBe(409);
    expect((await list()).body.active).toBeNull();
  });

  it('refuses an unknown server and never takes an address or model from the browser', async () => {
    expect((await connect('evil')).status).toBe(400);
    expect((await connect(undefined)).status).toBe(400);
  });

  it('retries a prior partial Ollama save with the key store unavailable', async () => {
    probe.answers = [{ service: 'ollama', models: ['qwen3:4b'] }];
    const owner = {
      ...h.owner,
      scopes: [CUSTOMIZE_INFERENCE_PERMISSION],
    };
    expect(
      await runAs(owner, () =>
        shellInferenceController().saveDefaults(ownerSession(owner), {
          mode: 'local',
          provider: 'ollama',
          model: 'qwen3:4b',
          defaultTier: 'great',
        }),
      ),
    ).toMatchObject({ ok: true });
    expect((await list()).body.active).toBeNull();
    const done = await call(
      h.owner,
      routes.local,
      'POST',
      '/api/shell/onboarding/local',
      {
        server: 'ollama',
        baseUrl: 'https://ignored.example.test',
        model: 'ignored',
      },
    );
    expect(done).toMatchObject({
      status: 200,
      body: { engine: 'api', server: 'ollama' },
    });
    expect((await list()).body.active).toBe('ollama');
    expect(await runAs(owner, readShellInferenceDefaults)).toMatchObject({
      defaultTier: 'great',
    });
    unavailableVault.mockClear();
    expect(await resolveAssistantOptions(h.owner, { env: {} })).toMatchObject({
      provider: 'ollama',
      model: 'qwen3:4b',
      baseUrl: 'http://127.0.0.1:11434',
    });
    expect(unavailableVault).not.toHaveBeenCalled();
  });

  it('keeps an explicit owner disable ahead of the local model and does not open the vault', async () => {
    probe.answers = [{ service: 'ollama', models: ['qwen3:4b'] }];
    expect((await connect('ollama')).status).toBe(200);
    const owner = { ...h.owner, scopes: [CUSTOMIZE_INFERENCE_PERMISSION] };
    expect(
      await runAs(owner, () =>
        shellInferenceController().saveDefaults(ownerSession(owner), {
          mode: 'off',
        }),
      ),
    ).toMatchObject({ ok: true });
    unavailableVault.mockClear();
    expect((await list()).body.active).toBeNull();
    await expect(
      resolveAssistantOptions(h.owner, { env: {} }),
    ).rejects.toMatchObject({ name: 'InferenceUnavailableError' });
    expect(unavailableVault).not.toHaveBeenCalled();
  });

  it('binds the detected server as the local model server and the assistant is configured', async () => {
    probe.answers = [{ service: 'lemonade', models: ['has space', 'tiny-q4'] }];
    const done = await connect('lemonade');
    expect(done.status).toBe(200);
    expect(done.body).toEqual({ engine: 'api', server: 'lemonade' });
    expect((await list()).body.active).toBe('lemonade');
    const state = await call(
      h.owner,
      routes.state,
      'GET',
      '/api/shell/onboarding',
    );
    expect(state.body.engine).toBe('api');
    expect(state.body.apiReady).toBe(true);
    // the step can now be finished
    const fin = await call(
      h.owner,
      routes.complete,
      'POST',
      '/api/shell/onboarding/complete',
      {
        start: 'fresh',
      },
    );
    expect(fin.status).toBe(200);
  });

  it.each([
    ['ollama', 'http://127.0.0.1:11434'],
    ['lemonade', 'http://127.0.0.1:13305/v1'],
  ])("%s: the assistant runs on that server's own address", async (id, url) => {
    probe.answers = [{ service: id, models: ['m1'] }];
    expect((await connect(id)).status).toBe(200);
    const options = await resolveAssistantOptions(h.owner, { env: {} });
    expect(JSON.stringify(options)).toContain(url);
  });
});
