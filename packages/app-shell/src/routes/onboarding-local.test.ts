// The welcome step's "Local model" buttons: which default servers answer, and
// binding one as the local model server. The probe is faked; the owner's saved
// choice, the assistant status and finishing onboarding are real.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const probe = vi.hoisted(() => ({
  answers: [] as Array<{ service: string; models: string[] }>,
}));
vi.mock('@happyvertical/smrt-core/byo-inference', () => ({
  discoverLocalInferenceModels: async () =>
    ['ollama', 'lemonade', 'lm-studio', 'llama.cpp'].map((service) => {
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

import { resolveAssistantOptions } from '../lib/server/assistant/config.ts';
import { installShellInference } from '../lib/server/inference.ts';
import { mountOnboardingRoutes } from '../lib/server/onboarding.ts';
import { openShell, type ShellHarness } from '../lib/server/test-support.ts';

const routes = mountOnboardingRoutes({ config: { env: {} } });
let h: ShellHarness;
beforeAll(async () => {
  h = await openShell();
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

  it('always offers the four defaults, and says which answer', async () => {
    probe.answers = [];
    const none = await list();
    expect(
      none.body.servers.map((s: any) => [s.id, s.address, s.available]),
    ).toEqual([
      ['ollama', 'localhost:11434', false],
      ['lm-studio', 'localhost:1234', false],
      ['llama.cpp', 'localhost:8080', false],
      ['lemonade', 'localhost:13305', false],
    ]);
    expect(none.body.active).toBeNull();
    probe.answers = [{ service: 'lm-studio', models: ['qwen3-4b'] }];
    const some = await list();
    expect(
      some.body.servers.find((s: any) => s.id === 'lm-studio').available,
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

  it('binds the detected server as the local model server and the assistant is configured', async () => {
    probe.answers = [
      { service: 'llama.cpp', models: ['has space', 'tiny-q4'] },
    ];
    const done = await connect('llama.cpp');
    expect(done.status).toBe(200);
    expect(done.body).toEqual({ engine: 'api', server: 'llama.cpp' });
    expect((await list()).body.active).toBe('llama.cpp');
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
    ['lm-studio', 'http://127.0.0.1:1234/v1'],
    ['llama.cpp', 'http://127.0.0.1:8080/v1'],
    ['lemonade', 'http://127.0.0.1:13305/v1'],
  ])("%s: the assistant runs on that server's own address", async (id, url) => {
    probe.answers = [{ service: id, models: ['m1'] }];
    expect((await connect(id)).status).toBe(200);
    const options = await resolveAssistantOptions(h.owner, { env: {} });
    expect(JSON.stringify(options)).toContain(url);
  });
});
