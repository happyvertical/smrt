// The owner pastes a provider key in Settings and the assistant uses it.
// Real SQLite shell.db, real SecretService sealed under a test master key,
// the real registered user resolver and the real route actions; the model is
// a stub, so nothing reaches a network.
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { callTool } from '#lib/server/policy.js';
import { POST as readHistory } from '../../api/inference/history/+server.ts';

const getAI = vi.fn();
vi.mock('@happyvertical/ai', () => ({ getAI }));

import {
  resolveInference,
  withEmbeddedWriteTransaction,
} from '@happyvertical/smrt-core';
import {
  CUSTOMIZE_INFERENCE_PERMISSION,
  createInferenceSettingsHost,
} from '@happyvertical/smrt-inference/server';
import { createPreferenceStore } from '@happyvertical/smrt-preferences';
import type { ApiKeyChange } from '@happyvertical/smrt-svelte/connect-ai';
import { saveApiKeyChoice } from '@happyvertical/smrt-svelte/connect-ai/server';
import {
  asSettingsOwner,
  assistantSettings,
} from '#lib/server/agent-cli/service.js';
import {
  assistantStatus,
  resolveAssistantOptions,
} from '#lib/server/assistant/config.js';
import {
  createAiModelFactory,
  isTrackedAssistantModel,
} from '#lib/server/assistant/model.js';
import { getShellDb } from '#lib/server/host.js';
import {
  installShellInference,
  ownerSession,
  shellInference,
  shellInferenceController,
} from '#lib/server/inference.js';
import { runAs } from '#lib/server/owner.js';
import {
  openShell,
  type ShellHarness,
  TEST_MASTER_KEY,
} from '#lib/server/test-support.js';
import { actions, load } from './+page.server';

const API_KEY = 'sk-test-shell-roundtrip-0123456789';
// Native refusals resolve the current request locale, just like real Kit events.
const nativeContext = () => ({
  url: new URL('http://localhost/settings/inference'),
  cookies: { get: () => undefined },
  request: new Request('http://localhost/settings/inference'),
});

const ENV_KEY = 'sk-ant-env-0123456789';

let h: ShellHarness;
const output: string[] = [];

const localsOf = (who: { id: string; tenantId: string }) => ({
  user: { id: who.id },
  tenantId: who.tenantId,
  permissions: [] as string[],
});

function form(payload: unknown): Request {
  const body = new FormData();
  body.set('payload', JSON.stringify(payload));
  return new Request('http://localhost/settings/inference?/saveKey', {
    method: 'POST',
    body,
  });
}

async function saveKey(
  who: { id: string; tenantId: string },
  payload: unknown,
) {
  return (actions.saveKey as (e: unknown) => Promise<unknown>)({
    ...nativeContext(),
    request: form(payload),
    locals: localsOf(who),
  });
}

async function loadAs(who: { id: string; tenantId: string }) {
  return (await (load as (e: unknown) => unknown)({
    ...nativeContext(),
    locals: localsOf(who),
    url: new URL('http://localhost/settings/inference'),
    depends: () => {},
  })) as { defaults: { keySet: boolean } };
}

beforeAll(async () => {
  h = await openShell();
  for (const stream of [process.stdout, process.stderr]) {
    vi.spyOn(stream, 'write').mockImplementation(((chunk: unknown) => {
      output.push(String(chunk));
      return true;
    }) as never);
  }
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      output.push(args.map(String).join(' '));
    });
  }
  // What `smrt.ts` does at startup.
  installShellInference();
});
afterAll(async () => {
  vi.restoreAllMocks();
  await h.close();
});
afterEach(() => getAI.mockReset());

describe('Inference settings for the shell owner', () => {
  it('uses the native request locale for owned probe details and tier captions before serialization', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input) => {
        expect(String(input)).toBe('https://probe.example.test/models');
        return new Response('{}', { status: 200 });
      });
    try {
      const probe = async (
        name: 'testConnection' | 'testCandidate',
        locale: 'en' | 'es',
      ) => {
        const url = new URL(
          `http://localhost/settings/inference?/${name}&lang=${locale}`,
        );
        const body = new FormData();
        body.set(
          'payload',
          JSON.stringify({
            provider: 'openai',
            baseUrl: 'https://probe.example.test',
          }),
        );
        const outcome = await (
          actions[name] as (event: unknown) => Promise<unknown>
        )({
          ...nativeContext(),
          url,
          request: new Request(url, { method: 'POST', body }),
          locals: localsOf(h.owner),
        });
        return JSON.parse(JSON.stringify(outcome));
      };
      const [connection, candidate] = await Promise.all([
        probe('testConnection', 'es'),
        probe('testCandidate', 'en'),
      ]);
      expect(connection).toMatchObject({
        ok: true,
        result: {
          reachable: true,
          detail: 'https://probe.example.test respondió 200',
        },
      });
      expect(candidate).toMatchObject({
        ok: true,
        result: {
          reachable: true,
          detail: 'https://probe.example.test answered 200',
        },
      });
      expect(fetch).toHaveBeenCalledTimes(2);

      const page = await (load as (event: unknown) => unknown)({
        ...nativeContext(),
        url: new URL('http://localhost/settings/inference?lang=es'),
        locals: localsOf(h.owner),
        depends: () => {},
      });
      expect(JSON.parse(JSON.stringify(page)).tiers).toContainEqual(
        expect.objectContaining({
          effectiveTarget: null,
          effectiveLabel:
            'Igual que el valor predeterminado (cliente configurado)',
        }),
      );
    } finally {
      fetch.mockRestore();
    }
  });

  it('serves the same owner-scoped historical read through HTTP and MCP', async () => {
    const request = new Request('http://localhost/api/inference/history', {
      method: 'POST',
      headers: {
        origin: 'http://localhost',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ promptKey: 'test.history' }),
    });
    const response = await (
      readHistory as (event: unknown) => Promise<Response>
    )({ request, url: new URL(request.url), locals: localsOf(h.owner) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      tenantId: h.owner.tenantId,
      hashes: [],
    });
    const mcp = await callTool(h.owner, 'inference_prompt_history', {
      promptKey: 'test.history',
    });
    expect(mcp.structuredContent).toMatchObject({
      tenantId: h.owner.tenantId,
      hashes: [],
    });
    await expect(
      callTool(h.member, 'inference_prompt_history', {
        promptKey: 'test.history',
      }),
    ).rejects.toMatchObject({ status: 403 });
    const denied = await (readHistory as (event: unknown) => Promise<Response>)(
      {
        request: new Request(request.url, {
          method: 'POST',
          headers: {
            origin: 'http://localhost',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ promptKey: 'test.history' }),
        }),
        url: new URL(request.url),
        locals: localsOf(h.member),
      },
    );
    expect(denied.status).toBe(403);
  });

  it('rejects historical-read tenant authority supplied by the client', async () => {
    const request = new Request('http://localhost/api/inference/history', {
      method: 'POST',
      headers: {
        origin: 'http://localhost',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        promptKey: 'test.history',
        tenantId: h.stranger.tenantId,
      }),
    });
    const response = await (
      readHistory as (event: unknown) => Promise<Response>
    )({
      request,
      url: new URL(request.url),
      locals: localsOf(h.owner),
    });
    expect(response.status).toBe(400);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('keeps concurrent native policy refusals request-local and leaves denied payloads unread', async () => {
    const messages = [
      'Acceso denegado para esta solicitud.',
      'This request requires its owner.',
    ];
    await Promise.all(
      messages.map(async (message) => {
        const request = form({
          provider: 'openai',
          key: 'sk-denied-request-local',
        });
        const locals = {
          ...localsOf(h.member),
          i18n: {
            messages: {
              'app_shell.native.policy.owner_only': message,
              'app_shell.native.policy.not_member': message,
            },
          },
        };
        await expect(
          (actions.saveKey as (event: unknown) => Promise<unknown>)({
            ...nativeContext(),
            request,
            locals,
          }),
        ).rejects.toMatchObject({ status: 403, body: { message } });
        expect(request.bodyUsed).toBe(false);
        await expect(
          (load as (event: unknown) => Promise<unknown>)({
            ...nativeContext(),
            locals,
            depends: () => {},
          }),
        ).rejects.toMatchObject({ status: 403, body: { message } });
      }),
    );
  });

  it('has no key and an unconfigured assistant on a fresh app', async () => {
    expect((await loadAs(h.owner)).defaults.keySet).toBe(false);
    await expect(
      resolveAssistantOptions(h.owner, { env: {} }),
    ).rejects.toMatchObject({ code: 'assistant_not_configured' });
    expect(await assistantStatus(h.owner, { env: {} })).toMatchObject({
      configured: false,
    });
  });

  it('saves a key, shows it as set, and the assistant resolves and runs on it', async () => {
    const saved = await saveKey(h.owner, { provider: 'openai', key: API_KEY });
    expect(saved).toMatchObject({ ok: true });

    const page = await loadAs(h.owner);
    expect(page.defaults.keySet).toBe(true);
    // The browser never receives a key.
    expect(JSON.stringify(page)).not.toContain(API_KEY);

    // Same process, no restart: the assistant's resolver finds the key.
    const options = await resolveAssistantOptions(h.owner, { env: {} });
    expect(options).toMatchObject({ apiKey: API_KEY });
    expect(await assistantStatus(h.owner, { env: {} })).toEqual({
      configured: true,
    });

    // The production factory builds a tracked model over those options (#5005):
    // the client is built, by core's tracked client, when a call is made.
    const chat = vi.fn(async () => ({ content: 'hi there', toolCalls: [] }));
    getAI.mockResolvedValue({ chat, embed: () => {} });
    const model = await createAiModelFactory({ env: {} })({
      principal: h.owner,
    });
    expect(isTrackedAssistantModel(model)).toBe(true);
    const reply = await model.complete({
      messages: [],
      tools: [],
      maxTokens: 10,
      signal: new AbortController().signal,
      onText: () => {},
    });
    expect(getAI).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: API_KEY }),
    );
    expect(reply.text).toBe('hi there');
  });

  it('seals the key at rest and keeps it out of every log', async () => {
    const rows = await h.db.query('SELECT * FROM secrets');
    expect(JSON.stringify(rows.rows)).not.toContain(API_KEY);
    const written = output.join('\n');
    expect(written).not.toContain(API_KEY);
    expect(written).not.toContain(TEST_MASTER_KEY);
  });

  it('prefers the saved key over the environment, and the environment still works without one', async () => {
    const env = { ANTHROPIC_API_KEY: ENV_KEY };
    // The saved key wins over config/env for the owner.
    expect(await resolveAssistantOptions(h.owner, { env })).toMatchObject({
      apiKey: API_KEY,
    });
    // Another principal (no saved key) falls through to the environment.
    const fallback = await resolveAssistantOptions(
      { ...h.owner, id: 'u-someone-else' },
      { env },
    );
    expect(fallback).toMatchObject({ apiKey: ENV_KEY });
  });

  it('refuses a key it cannot bind without echoing it', async () => {
    const outcome = (await saveKey(h.owner, {
      provider: 'no-such-provider-xyz',
      key: API_KEY,
    })) as { status: number; data: { error: string } };
    expect(outcome.status).toBeGreaterThanOrEqual(400);
    expect(outcome.data.error).not.toContain(API_KEY);
  });

  it('refuses a member and a stranger before reading the request, and writes nothing', async () => {
    for (const who of [h.member, h.stranger]) {
      const request = form({
        provider: 'openai',
        key: 'sk-intruder-0123456789',
      });
      await expect(
        (actions.saveKey as (e: unknown) => Promise<unknown>)({
          ...nativeContext(),
          request,
          locals: localsOf(who),
        }),
      ).rejects.toMatchObject({ status: 403 });
      expect(request.bodyUsed).toBe(false);
      await expect(loadAs(who)).rejects.toMatchObject({ status: 403 });
    }
    // Nobody signed in.
    await expect(
      (actions.saveKey as (e: unknown) => Promise<unknown>)({
        ...nativeContext(),
        request: form({}),
        locals: { user: null, tenantId: null, permissions: [] },
      }),
    ).rejects.toMatchObject({ status: 401 });
    // The intruder's key was never stored: the member resolves nothing of its own.
    const bindings = await shellInference().userResolver().resolveBindings();
    expect(JSON.stringify(bindings)).not.toContain('sk-intruder');
  });
});

describe('local profile: the one owner is the deployment', () => {
  it('still writes the app scope (cloud refuses it, #5191)', async () => {
    const body = new FormData();
    body.set(
      'payload',
      JSON.stringify({
        tier: 'good',
        scope: 'app',
        target: { provider: 'openai', model: 'gpt-4o-mini' },
      }),
    );
    const outcome = await (
      actions.saveTier as (e: unknown) => Promise<unknown>
    )({
      ...nativeContext(),
      request: new Request('http://localhost/settings/inference?/saveTier', {
        method: 'POST',
        body,
      }),
      locals: localsOf(h.owner),
    });
    expect(outcome).toMatchObject({ ok: true });
  });
});

describe('first-start schema', () => {
  it('creates the inference, preference and secrets tables', async () => {
    const tables = (
      await h.db.query("SELECT name FROM sqlite_master WHERE type = 'table'")
    ).rows.map((row) => String(row.name));
    expect(tables).toEqual(
      expect.arrayContaining([
        '_smrt_inference_overrides',
        'secrets',
        'secret_audit_logs',
        'tenant_keys',
      ]),
    );
    expect(tables.some((name) => name.includes('preference'))).toBe(true);
  });
  it('uses a newly saved API credential after an explicit keyless local choice', async () => {
    const owner = {
      ...h.owner,
      scopes: [CUSTOMIZE_INFERENCE_PERMISSION],
    };
    expect(
      await runAs(owner, () =>
        shellInferenceController().saveDefaults(ownerSession(owner), {
          mode: 'local',
          provider: 'ollama',
          baseUrl: 'http://127.0.0.1:11434',
          model: 'qwen3:4b',
        }),
      ),
    ).toMatchObject({ ok: true });
    expect(await resolveAssistantOptions(h.owner, { env: {} })).toMatchObject({
      provider: 'ollama',
      model: 'qwen3:4b',
    });
    const key = 'sk-test-reselect-after-local-012345';
    expect(await saveKey(h.owner, { provider: 'openai', key })).toMatchObject({
      ok: true,
    });
    expect(await resolveAssistantOptions(h.owner, { env: {} })).toMatchObject({
      provider: 'openai',
      apiKey: key,
    });
    expect(JSON.stringify(await loadAs(h.owner))).not.toContain(key);
  });
});

describe('an API key and the choice to use it', () => {
  const act = (name: string, payload: unknown) =>
    (actions[name] as (e: unknown) => Promise<unknown>)({
      ...nativeContext(),
      request: form(payload),
      locals: localsOf(h.owner),
    });
  const everything = async () => ({
    settings: await asSettingsOwner(h.owner, () => assistantSettings().read()),
    defaults: (await loadAs(h.owner)).defaults,
    options: await resolveAssistantOptions(h.owner, { env: {} }).then(
      ({ apiKey }) => apiKey,
      () => null,
    ),
  });
  const useChatGPT = () =>
    asSettingsOwner(h.owner, () =>
      assistantSettings().write({ engine: 'chatgpt' }),
    );
  const NEW_KEY = 'sk-test-atomic-0123456789';

  it('leaves the older key and the engine alone when a new key is refused', async () => {
    await act('connectKey', { provider: 'openai', key: API_KEY });
    await useChatGPT();
    const before = await everything();
    expect(before).toMatchObject({
      settings: { engine: 'chatgpt' },
      options: API_KEY,
    });
    for (const [change, key] of [
      [
        { provider: 'openrouter', preset: 'openrouter', key: NEW_KEY },
        'key_model_needed',
      ],
      [
        {
          provider: 'openai',
          key: NEW_KEY,
          baseUrl: 'http://192.168.1.20:8000/v1',
        },
        'key_address_insecure',
      ],
      [{ provider: 'anthropic' }, 'key_needed'],
    ] as const) {
      expect(await act('connectKey', change)).toMatchObject({
        status: 400,
        data: { errorPresentation: { key: `ui.connect_ai.${key}` } },
      });
      expect(await everything()).toEqual(before);
    }
  });

  it('undoes the service when saving its key fails, and saves both next time', async () => {
    await useChatGPT();
    const before = await everything();
    const db = await getShellDb();
    await db.query(
      "CREATE TRIGGER no_key BEFORE UPDATE ON secrets BEGIN SELECT RAISE(ABORT, 'disk full'); END",
    );
    const change = { provider: 'anthropic', key: NEW_KEY };
    expect(await act('connectKey', change)).toMatchObject({ status: 500 });
    await db.query('DROP TRIGGER no_key');
    expect(await everything()).toEqual(before);
    expect(await act('connectKey', change)).toEqual({ ok: true });
    expect(await everything()).toMatchObject({
      settings: { engine: 'api' },
      defaults: { provider: 'anthropic', keySet: true },
      options: NEW_KEY,
    });
  });

  it('never answers with another service’s key than the one named', async () => {
    const owner = { ...h.owner, scopes: [CUSTOMIZE_INFERENCE_PERMISSION] };
    expect(
      await runAs(owner, () =>
        shellInferenceController().saveDefaults(ownerSession(owner), {
          mode: 'byo',
          provider: 'gemini',
        }),
      ),
    ).toMatchObject({ ok: true });
    expect(await everything()).toMatchObject({
      defaults: { provider: 'gemini', keySet: false },
      options: null,
    });
  });

  it('keeps the key another tab saved while this one saves without typing one', async () => {
    await act('connectKey', { provider: 'openai', key: API_KEY });
    const db = await getShellDb();
    const owner = { ...h.owner, scopes: [CUSTOMIZE_INFERENCE_PERMISSION] };
    const save = (change: ApiKeyChange, otherTab: ApiKeyChange) =>
      runAs(owner, () =>
        saveApiKeyChoice({
          session: ownerSession(owner),
          change,
          resolver: shellInference().userResolver(),
          // The other tab gets the database first.
          transaction: async (work) => {
            expect(await act('connectKey', otherTab)).toEqual({ ok: true });
            return withEmbeddedWriteTransaction(db, true, (tx) =>
              work({
                resolver: createInferenceSettingsHost({
                  database: async () => tx,
                  masterKeyProvider: () => TEST_MASTER_KEY,
                  overrides: () => ({ db: tx }),
                }).userResolver(),
                preferences: createPreferenceStore({ db: tx }),
              }),
            );
          },
        }),
      );
    expect(
      await save(
        { provider: 'openai', model: 'gpt-fixture' },
        { provider: 'openai', key: NEW_KEY },
      ),
    ).toEqual({ ok: true });
    expect(await everything()).toMatchObject({
      defaults: { provider: 'openai', model: 'gpt-fixture', keySet: true },
      options: NEW_KEY,
    });
    // Another service's key took its place: this one has none to use again.
    expect(
      await save(
        { provider: 'openai' },
        { provider: 'anthropic', key: ENV_KEY },
      ),
    ).toMatchObject({
      status: 400,
      errorPresentation: { key: 'ui.connect_ai.key_needed' },
    });
    expect(await everything()).toMatchObject({
      defaults: { provider: 'anthropic', keySet: true },
      options: ENV_KEY,
    });
  });

  it('keeps a working local AI until its replacement has a key', async () => {
    const choose = (payload: unknown) =>
      (actions.saveDefaults as (e: unknown) => Promise<unknown>)({
        ...nativeContext(),
        request: form(payload),
        locals: {
          ...localsOf(h.owner),
          permissions: [CUSTOMIZE_INFERENCE_PERMISSION],
        },
      });
    const Ollama = {
      mode: 'local',
      provider: 'ollama',
      baseUrl: 'http://127.0.0.1:11434',
      model: 'qwen3:4b',
    };
    const Router = {
      mode: 'byo',
      provider: 'openrouter',
      model: 'vendor/model',
      defaultTier: 'great',
    };
    await runAs(h.owner, () => shellInference().userResolver().remove('user'));
    expect(await choose(Ollama)).toMatchObject({ ok: true });
    const before = await everything();
    expect(before).toMatchObject({ options: 'smrt-local' });
    const refused = (key: string) => ({
      status: 400,
      data: { errorPresentation: { key: `ui.connect_ai.${key}` } },
    });
    expect(await choose(Router)).toMatchObject(refused('key_needed'));
    const key = { provider: 'openrouter', preset: 'openrouter', key: NEW_KEY };
    expect(
      await act('saveKey', { ...Router, ...key, model: undefined }),
    ).toMatchObject(refused('key_model_needed'));
    expect(await everything()).toEqual(before);
    // The service waits for its key, and both are saved together.
    expect(await act('saveKey', { ...Router, ...key })).toEqual({ ok: true });
    expect(await everything()).toMatchObject({
      settings: before.settings,
      defaults: { ...Router, keySet: true },
      options: NEW_KEY,
    });
    // A service that has its key, or the app's own connection, needs no other.
    await choose(Ollama);
    expect(await choose(Router)).toMatchObject({ ok: true });
    await choose(Ollama);
    vi.stubEnv('OPENAI_API_KEY', 'sk-env-openai-0123456789');
    expect(await choose({ mode: 'byo', provider: 'anthropic' })).toMatchObject(
      refused('key_needed'),
    );
    expect(await choose({ mode: 'byo', provider: 'openai' })).toMatchObject({
      ok: true,
    });
    vi.unstubAllEnvs();
  });

  describe('which connection may answer for the saved choice', () => {
    const OPENAI_ENV = { OPENAI_API_KEY: 'sk-env-openai-0123456789' };
    const ANTHROPIC_ENV = { ANTHROPIC_API_KEY: ENV_KEY };
    const Elsewhere = {
      mode: 'local' as const,
      provider: 'openai',
      baseUrl: 'http://127.0.0.1:8123/v1',
      model: 'my-model',
    };
    const choose = async (
      choices: Parameters<
        ReturnType<typeof shellInferenceController>['saveDefaults']
      >[1],
    ) => {
      const owner = { ...h.owner, scopes: [CUSTOMIZE_INFERENCE_PERMISSION] };
      expect(
        await runAs(owner, () =>
          shellInferenceController().saveDefaults(ownerSession(owner), choices),
        ),
      ).toMatchObject({ ok: true });
    };
    /** What answers the assistant, and what answers every other AI call. */
    const answer = async (env: Record<string, string> = {}) => {
      // `best` has no binding of its own, so only a key can answer it.
      const assistant = await resolveAssistantOptions(h.owner, {
        env,
        tier: 'best',
      }).catch(() => null);
      for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
      const other = await runAs(h.owner, () =>
        resolveInference(
          { tier: 'great', tenantId: h.owner.tenantId, className: 'Other' },
          { resolver: shellInference().userResolver() },
        ),
      );
      vi.unstubAllEnvs();
      return { assistant, other };
    };
    const refused = {
      assistant: null,
      other: { target: {}, unavailable: 'unconfigured' },
    };
    const removeKey = () =>
      runAs(h.owner, () => shellInference().userResolver().remove('user'));

    it('sends nothing for a local address to an older cloud key', async () => {
      await act('connectKey', { provider: 'openai', key: API_KEY });
      await choose(Elsewhere);
      expect(await answer()).toMatchObject(refused);
      expect(await answer(OPENAI_ENV)).toMatchObject(refused);
    });

    it('uses the key that was saved for that local address', async () => {
      await act('connectKey', {
        provider: 'openai',
        key: NEW_KEY,
        baseUrl: Elsewhere.baseUrl,
        model: Elsewhere.model,
      });
      await choose(Elsewhere);
      expect(await answer(ANTHROPIC_ENV)).toMatchObject({
        assistant: { apiKey: NEW_KEY, baseUrl: Elsewhere.baseUrl },
        other: { target: { apiKey: NEW_KEY, baseUrl: Elsewhere.baseUrl } },
      });
    });

    it('never lets an environment key answer for a local address', async () => {
      await removeKey();
      await choose(Elsewhere);
      expect(await answer()).toMatchObject(refused);
      expect(await answer(OPENAI_ENV)).toMatchObject(refused);
      expect(
        await answer({
          ...OPENAI_ENV,
          SMRT_AI_PROVIDER: 'openai',
          SMRT_AI_BASE_URL: Elsewhere.baseUrl,
        }),
      ).toMatchObject(refused);
    });

    it('lets only the named service’s environment key answer without a saved key', async () => {
      await removeKey();
      await choose({ mode: 'off' });
      await choose({ mode: 'byo', provider: 'openai' });
      const wrong = await answer(ANTHROPIC_ENV);
      expect(wrong).toMatchObject(refused);
      expect(JSON.stringify(wrong)).not.toContain(ENV_KEY);
      // The same company at an address the owner did not name.
      expect(
        await answer({
          ...OPENAI_ENV,
          SMRT_AI_PROVIDER: 'openai',
          SMRT_AI_BASE_URL: 'https://elsewhere.example/v1',
        }),
      ).toMatchObject(refused);
      const own = await answer(OPENAI_ENV);
      expect(own.assistant).toMatchObject({
        provider: 'openai',
        apiKey: OPENAI_ENV.OPENAI_API_KEY,
      });
      expect(own.other.unavailable).toBeUndefined();
    });

    it('answers with the chosen service’s environment key beside another one', async () => {
      const both = { ...OPENAI_ENV, ...ANTHROPIC_ENV };
      const Anthropic = { mode: 'byo' as const, provider: 'anthropic' };
      await removeKey();
      await choose({ mode: 'off' });
      for (const [name, value] of Object.entries(both)) vi.stubEnv(name, value);
      await choose(Anthropic);
      // `best` has no binding of its own, so only a key can answer it.
      const best = { tier: 'best' as const };
      expect(await resolveAssistantOptions(h.owner, best)).toMatchObject({
        provider: 'anthropic',
        apiKey: ENV_KEY,
      });
      expect(await assistantStatus(h.owner, best)).toEqual({
        configured: true,
      });
      // A whole turn, which picks its connection once more.
      getAI.mockReset().mockResolvedValue({
        chat: async () => ({ content: 'hi there', finishReason: 'stop' }),
      });
      const model = await createAiModelFactory(best)({ principal: h.owner });
      await model.complete({
        messages: [],
        tools: [],
        maxTokens: 10,
        signal: new AbortController().signal,
        onText: () => {},
      });
      expect(getAI).toHaveBeenCalled();
      for (const [options] of getAI.mock.calls)
        expect(options).toMatchObject({ apiKey: ENV_KEY });
      vi.unstubAllEnvs();

      // Leaving a local AI for it needs no key typed either.
      await choose({ ...Elsewhere });
      for (const [name, value] of Object.entries(both)) vi.stubEnv(name, value);
      await choose(Anthropic);
      vi.unstubAllEnvs();
    });

    it('never answers for the chosen service with a key that is not its own', async () => {
      await removeKey();
      await choose({ mode: 'off' });
      await choose({ mode: 'byo', provider: 'anthropic' });
      for (const env of [
        { ...OPENAI_ENV, GEMINI_API_KEY: 'env-gemini-0123456789' },
        // A key with no service named is not known to be Anthropic's.
        { ...OPENAI_ENV, SMRT_AI_API_KEY: 'sk-env-unnamed-0123456789' },
        // The SDK would send Anthropic's key to this address.
        {
          ...OPENAI_ENV,
          ...ANTHROPIC_ENV,
          HAVE_AI_BASE_URL: 'https://elsewhere.example/v1',
        },
      ])
        expect((await answer(env)).assistant).toBeNull();
      // Named at an address of its own, the service's usual key stays home.
      await choose({ mode: 'off' });
      await choose({
        mode: 'byo',
        provider: 'anthropic',
        baseUrl: 'https://elsewhere.example/v1',
      });
      expect(
        (await answer({ ...OPENAI_ENV, ...ANTHROPIC_ENV })).assistant,
      ).toBeNull();
    });

    it('keeps a tier bound to another service from using that service’s key', async () => {
      const both = { ...OPENAI_ENV, ...ANTHROPIC_ENV };
      await removeKey();
      await choose({ mode: 'off' });
      await choose({ mode: 'byo', provider: 'anthropic' });
      const resolver = {
        resolve: async () => ({
          tierResolved: 'good' as const,
          target: { provider: 'openai', model: 'm', source: 'app' as const },
          via: 'resolver' as const,
        }),
      };
      for (const [name, value] of Object.entries(both)) vi.stubEnv(name, value);
      await expect(
        resolveAssistantOptions(h.owner, { resolver, tier: 'good' }),
      ).rejects.toMatchObject({ name: 'AssistantNotConfiguredError' });
      vi.unstubAllEnvs();
    });
  });
});
