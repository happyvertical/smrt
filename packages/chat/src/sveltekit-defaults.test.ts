/**
 * `mountAssistantRoutes` defaults (#3414): `allowedTools` alone offers the
 * manifest tools it names (fail-closed: empty is none, an unprovided name is
 * an error), `db` may be a per-request resolver, and an omitted `ai` comes
 * from the `smrt.config` `ai` block through the shared resolver.
 *
 * Real SQLite (a temp file) for users, tenants, memberships, permissions and
 * chat; the AI boundary (`getAI`) is mocked and scripted.
 */

import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  AIInterface,
  AIMessage,
  AIResponse,
  ChatOptions,
} from '@happyvertical/ai';
import { clearRuntimeConfig, setConfig } from '@happyvertical/smrt-config';
import {
  field,
  type InferenceExecutor,
  resolveDatabase,
  SmrtObject,
  setInferenceExecutor,
  setInferenceGate,
  setInferenceResolver,
  smrt,
  config as smrtConfig,
} from '@happyvertical/smrt-core';
import { getCurrentTenant } from '@happyvertical/smrt-tenancy';
import {
  MembershipCollection,
  PermissionCollection,
  RoleCollection,
  RolePermissionCollection,
  TenantCollection,
  UserCollection,
} from '@happyvertical/smrt-users';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type AssistantTurnEvent,
  readAssistantTurnStream,
} from './assistant-turn-events.js';
import { createInferenceAssistantAdapters } from './engines.js';
import {
  boundLocalOllamaChat,
  localOllamaContext,
} from './local-ollama-context.js';
import {
  type AssistantMessageWire,
  type AssistantRoutes,
  configuredAssistantAI,
  type MountAssistantRoutesOptions,
  mountAssistantRoutes,
} from './sveltekit.js';

const getAI = vi.hoisted(() => vi.fn());
vi.mock('@happyvertical/ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@happyvertical/ai')>()),
  getAI,
}));

// A dispatchable manifest object, declared in a `.test.ts` so it lands in
// the locally generated test manifest (its CRUD slugs join the catalog).
@smrt({
  api: { include: ['list', 'get', 'create'] },
  collection: 'assistant_route_tasks',
  tableName: 'assistant_route_tasks',
  tenantScoped: { field: 'tenantId', mode: 'optional' },
})
class AssistantRouteTask extends SmrtObject {
  tenantId: string | null = null;

  @field()
  title = '';
}
void AssistantRouteTask;

const ORIGIN = 'http://app.test';
const READ = 'assistant_route_tasks.read';
const CREATE = 'assistant_route_tasks.create';

type Round = (
  messages: AIMessage[],
  options: ChatOptions | undefined,
) => AIResponse;

function scriptedAI(rounds: Round[]): AIInterface & { offered: string[][] } {
  let call = 0;
  const offered: string[][] = [];
  return {
    offered,
    async chat(messages: AIMessage[], options?: ChatOptions) {
      offered.push(
        options?.toolChoice === 'none'
          ? []
          : (options?.tools ?? []).map((tool) => tool.function.name),
      );
      const round = rounds[Math.min(call, rounds.length - 1)];
      call += 1;
      return round(messages, options);
    },
  } as unknown as AIInterface & { offered: string[][] };
}

const text =
  (content: string): Round =>
  () => ({ content, finishReason: 'stop' });

const callTool =
  (name: string): Round =>
  () => ({
    content: '',
    finishReason: 'tool_calls',
    toolCalls: [
      {
        id: `call_${name}`,
        type: 'function',
        function: { name, arguments: '{}' },
      },
    ],
  });

interface Actor {
  user: { id: string; profileId: string };
  tenantId: string;
}

const AI_ENV = [
  'SMRT_AI_PROVIDER',
  'SMRT_AI_API_KEY',
  'SMRT_AI_BASE_URL',
  'SMRT_AI_MODEL',
  'HAVE_AI_PROVIDER',
  'HAVE_AI_API_KEY',
  'HAVE_AI_BASE_URL',
  'HAVE_AI_MODEL',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'GEMINI_API_KEY',
];

describe('mountAssistantRoutes defaults (#3414)', () => {
  let dbPath: string;
  let db: { type: 'sqlite'; url: string };
  let ownerA: Actor;
  let memberB: Actor;
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(async () => {
    for (const key of AI_ENV) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
    getAI.mockReset();
    dbPath = join(
      tmpdir(),
      `smrt-assistant-defaults-${Date.now()}-${Math.random()}.db`,
    );
    db = { type: 'sqlite', url: dbPath };
    const options = { db };
    const users = await UserCollection.create(options);
    const tenants = await TenantCollection.create(options);
    const roles = await RoleCollection.create(options);
    const memberships = await MembershipCollection.create(options);
    const permissions = await PermissionCollection.create(options);
    const rolePermissions = await RolePermissionCollection.create(options);
    const tenant = await tenants.create({ name: 'Defaults Org' });
    await tenant.save();
    const role = await roles.create({ name: 'Task Reader' });
    await role.save();
    const permission = await permissions.create({ slug: READ, name: READ });
    await permission.save();
    await rolePermissions.addPermission(
      role.id as string,
      permission.id as string,
    );
    const makeActor = async (email: string, profileId: string) => {
      const user = await users.create({ email, profileId });
      await user.save();
      await (
        await memberships.create({
          userId: user.id,
          tenantId: tenant.id,
          roleId: role.id,
        })
      ).save();
      return {
        user: { id: user.id as string, profileId },
        tenantId: tenant.id as string,
      };
    };
    ownerA = await makeActor('a@example.com', 'profile-a');
    memberB = await makeActor('b@example.com', 'profile-b');
  });

  afterEach(() => {
    setInferenceExecutor(undefined);
    setInferenceGate(undefined);
    setInferenceResolver(undefined);
    smrtConfig.reset();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    clearRuntimeConfig();
    for (const key of AI_ENV) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
    if (existsSync(dbPath)) {
      try {
        rmSync(dbPath, { force: true });
      } catch {
        // best-effort
      }
    }
  });

  function mount(
    overrides: Partial<MountAssistantRoutesOptions> = {},
  ): AssistantRoutes {
    return mountAssistantRoutes({
      ai: scriptedAI([text('Hello.')]),
      db,
      audit: () => {},
      onError: () => {},
      ...overrides,
    });
  }

  function call(
    routes: AssistantRoutes,
    method: 'GET' | 'POST',
    path: string,
    actor: Actor,
    body?: unknown,
  ): Promise<Response> {
    const url = new URL(`${ORIGIN}/api/assistant/${path}`);
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (method !== 'GET') headers.origin = ORIGIN;
    const request = new Request(url, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return routes.handle({
      request,
      url,
      params: { path },
      locals: { user: actor.user, tenantId: actor.tenantId },
    });
  }

  async function createThread(routes: AssistantRoutes, actor: Actor) {
    const response = await call(routes, 'POST', 'threads', actor, {
      title: 'Tasks',
    });
    expect(response.status).toBe(201);
    return ((await response.json()) as { thread: { id: string } }).thread.id;
  }

  const send = (
    routes: AssistantRoutes,
    threadId: string,
    actor: Actor,
    clientRequestId: string,
  ) =>
    call(routes, 'POST', `threads/${threadId}/messages`, actor, {
      content: 'show my tasks',
      clientRequestId,
    });

  async function events(response: Response) {
    const seen: AssistantTurnEvent<AssistantMessageWire>[] = [];
    await readAssistantTurnStream<AssistantMessageWire>(response, (event) => {
      seen.push(event);
    });
    return seen;
  }

  async function storedMessages(
    routes: AssistantRoutes,
    threadId: string,
    actor: Actor,
  ) {
    const response = await call(
      routes,
      'GET',
      `threads/${threadId}/messages`,
      actor,
    );
    return ((await response.json()) as { items: AssistantMessageWire[] }).items;
  }

  // ---- allowedTools alone ---------------------------------------------------

  describe('allowedTools without tools', () => {
    it('offers and runs exactly the manifest tools it names', async () => {
      const ai = scriptedAI([
        callTool('assistant_route_tasks-read'),
        text('No tasks yet.'),
      ]);
      const routes = mount({ ai, allowedTools: [READ] });
      const threadId = await createThread(routes, ownerA);
      const seen = await events(await send(routes, threadId, ownerA, 'r1'));
      expect(ai.offered[0]).toEqual(['assistant_route_tasks-read']);
      expect(
        seen.some(
          (e) =>
            e.type === 'step' && e.step.kind === 'tool_result' && e.step.ok,
        ),
      ).toBe(true);
    });

    it('offers no tools when allowedTools is absent or empty', async () => {
      for (const allowedTools of [undefined, []]) {
        const ai = scriptedAI([text('ok')]);
        const routes = mount({
          ai,
          ...(allowedTools ? { allowedTools } : {}),
        });
        const threadId = await createThread(routes, ownerA);
        await events(await send(routes, threadId, ownerA, 'n1'));
        expect(ai.offered[0]).toEqual([]);
      }
    });

    it('builds the catalog from a per-request allow-list', async () => {
      const ai = scriptedAI([text('ok')]);
      const routes = mount({
        ai,
        allowedTools: ({ principal }) =>
          principal.profileId === ownerA.user.profileId ? [READ] : [],
      });
      const threadA = await createThread(routes, ownerA);
      await events(await send(routes, threadA, ownerA, 'a1'));
      const threadB = await createThread(routes, memberB);
      await events(await send(routes, threadB, memberB, 'b1'));
      expect(ai.offered).toEqual([['assistant_route_tasks-read'], []]);
    });

    it('keeps an explicit tools value (even []) instead of building one', async () => {
      const ai = scriptedAI([text('ok')]);
      const routes = mount({ ai, allowedTools: [READ, CREATE], tools: [] });
      const threadId = await createThread(routes, ownerA);
      await events(await send(routes, threadId, ownerA, 'e1'));
      expect(ai.offered[0]).toEqual([]);
    });

    it('refuses at mount a name its registered collection does not have', () => {
      expect(() =>
        mount({ allowedTools: [READ, 'assistant_route_tasks.reed'] }),
      ).toThrow(/assistant_route_tasks\.reed/);
    });

    it('refuses the turn, before storing it, for a name nothing provides', async () => {
      const errors: unknown[] = [];
      const ai = scriptedAI([text('should not run')]);
      // An unregistered collection is not provably wrong at import time
      // (SvelteKit analyses routes before hooks load the registry).
      const routes = mount({
        ai,
        allowedTools: [READ, 'ghosts.read'],
        onError: (error) => errors.push(error),
      });
      const threadId = await createThread(routes, ownerA);
      const response = await send(routes, threadId, ownerA, 'g1');
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({
        code: 'assistant_unavailable',
      });
      expect(ai.offered).toEqual([]);
      expect(String(errors[0])).toMatch(/ghosts\.read/);
      expect(await storedMessages(routes, threadId, ownerA)).toEqual([]);
    });
  });

  // ---- per-request db ----------------------------------------------------

  describe('db resolver', () => {
    it('is called once per request with that request', async () => {
      const resolver = vi.fn(
        (_context: { principal: { profileId: string } }) => db,
      );
      const routes = mount({ db: resolver });
      const threadId = await createThread(routes, ownerA);
      expect((await call(routes, 'GET', 'threads', memberB)).status).toBe(200);
      expect(resolver).toHaveBeenCalledTimes(2);
      await events(await send(routes, threadId, ownerA, 'd1'));
      expect(resolver).toHaveBeenCalledTimes(3);
      expect(
        resolver.mock.calls.map(([context]) => context.principal.profileId),
      ).toEqual(['profile-a', 'profile-b', 'profile-a']);
    });

    it('answers 500 without writing when the resolver fails', async () => {
      const errors: unknown[] = [];
      const routes = mount({
        db: () => {
          throw new Error('no request database');
        },
        onError: (error) => errors.push(error),
      });
      const response = await call(routes, 'POST', 'threads', ownerA, {
        title: 'x',
      });
      expect(response.status).toBe(500);
      expect(await response.json()).toMatchObject({ code: 'internal_error' });
      expect(String(errors[0])).toMatch(/no request database/);
      const fixed = mount();
      const list = await call(fixed, 'GET', 'threads', ownerA);
      expect(await list.json()).toEqual({ items: [] });
    });

    it('defaults to runtime.databaseConfig() and streams outside RLS unchanged', async () => {
      const runtime = {
        databaseConfig: vi.fn(() => db),
        runAsPrincipal: vi.fn(
          async <T>(
            _p: unknown,
            fn: (bound: { scopes: readonly string[] }) => Promise<T>,
          ) => fn({ scopes: [] }),
        ),
      };
      const ai = scriptedAI([text('Streamed.')]);
      // No `db`: the runtime's request database is used.
      const routes = mount({ ai, db: undefined, runtime });
      const threadId = await createThread(routes, ownerA);
      expect(runtime.databaseConfig).toHaveBeenCalledTimes(1);
      const seen = await events(await send(routes, threadId, ownerA, 'rt1'));
      expect(seen.find((e) => e.type === 'done')).toMatchObject({
        message: { content: 'Streamed.' },
      });
      expect(runtime.databaseConfig).toHaveBeenCalledTimes(2);
      // SQLite has no request transaction: the turn needs no own lifetime.
      expect(runtime.runAsPrincipal).not.toHaveBeenCalled();
      expect(
        (await storedMessages(routes, threadId, ownerA)).map((m) => m.role),
      ).toEqual(['user', 'assistant']);
    });
  });

  // ---- ai from smrt.config -------------------------------------------------

  describe('ai default', () => {
    async function failedEvents(response: Response, message: RegExp) {
      const seen: AssistantTurnEvent<AssistantMessageWire>[] = [];
      await expect(
        readAssistantTurnStream<AssistantMessageWire>(response, (event) => {
          seen.push(event);
        }),
      ).rejects.toThrow(message);
      return seen;
    }

    function stubOllamaMetadata(modelContext = 262_144, parameters?: string) {
      const fetch = vi.fn().mockImplementation(async (url: string) =>
        Response.json(
          url.endsWith('/version')
            ? { version: '0.40.22' }
            : {
                parameters,
                model_info: {
                  'general.architecture': 'qwen3',
                  'qwen3.context_length': modelContext,
                },
              },
        ),
      );
      vi.stubGlobal('fetch', fetch);
      return fetch;
    }

    function useCookbookOllama(context: number | false, model = 'qwen3:4b') {
      setInferenceResolver({
        resolve: async (request) => ({
          tierResolved: request.tier === 'auto' ? 'good' : request.tier,
          target: {
            provider: 'ollama',
            baseUrl: 'http://127.0.0.1:11434',
            apiKey: 'smrt-local',
            model,
            source: 'local',
            params: { cookbookLocalOllamaContext: context },
          },
          via: 'resolver',
        }),
      });
    }

    it('bounds every native cookbook Ollama round and keeps the complete read result', async () => {
      useCookbookOllama(65_536);
      const metadata = stubOllamaMetadata();
      const guidance = 'Answer the question with the available read tools.';
      const client = scriptedAI([
        callTool('assistant_route_tasks-read'),
        text('There are no tasks.'),
      ]);
      const rounds: { messages: AIMessage[]; bytes: number }[] = [];
      const chat = vi.fn((messages: AIMessage[], options?: ChatOptions) => {
        rounds.push({
          messages: structuredClone(messages),
          bytes: Buffer.byteLength(
            JSON.stringify({ messages, tools: options?.tools }),
          ),
        });
        return client.chat(messages, options);
      });
      getAI.mockResolvedValue({ supportsStrictContext: true, chat });
      const routes = mount({
        ai: configuredAssistantAI,
        allowedTools: [READ],
        systemPrompt: guidance,
        maxTokens: 16_384,
      });
      const thread = await createThread(routes, ownerA);
      expect(
        await events(await send(routes, thread, ownerA, 'ollama')),
      ).toContainEqual(expect.objectContaining({ type: 'done' }));
      expect(getAI).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          model: 'qwen3:4b',
          contextLength: 32_768,
          strictContext: true,
          rejectRedirects: true,
        }),
      );
      expect(chat).toHaveBeenCalledTimes(2);
      expect(metadata).toHaveBeenNthCalledWith(
        2,
        'http://127.0.0.1:11434/api/show',
        expect.objectContaining({
          redirect: 'error',
          body: '{"model":"qwen3:4b:local"}',
        }),
      );
      for (const [messages, options] of chat.mock.calls) {
        expect(options).toMatchObject({
          model: 'qwen3:4b:local',
          contextLength: 32_768,
          strictContext: true,
          maxTokens: 8192,
          tools: [
            expect.objectContaining({
              function: expect.objectContaining({
                name: 'assistant_route_tasks-read',
              }),
            }),
          ],
        });
        expect(messages[0]).toMatchObject({ role: 'system' });
      }
      const [first, second] = rounds;
      expect(second.messages.slice(0, first.messages.length)).toEqual(
        first.messages,
      );
      expect(second.messages.at(-1)).toMatchObject({
        role: 'tool',
        content: expect.any(String),
      });
      // Synthetic request sizes only. These are bytes, before the model's tool
      // template and tokenizer, so the daemon still checks exact capacity.
      expect(first.bytes).toBeGreaterThan(Buffer.byteLength(guidance));
      expect(second.bytes).toBeGreaterThan(first.bytes);
    });

    it('preserves smaller bounds and reports context overflow without provider text', async () => {
      useCookbookOllama(16_384);
      stubOllamaMetadata(8192, 'num_ctx                          6000\n');
      const chat = vi.fn().mockRejectedValue(
        Object.assign(new Error('synthetic provider prompt'), {
          code: 'CONTEXT_LENGTH_EXCEEDED',
        }),
      );
      getAI.mockResolvedValue({ supportsStrictContext: true, chat });
      const routes = mount({ ai: configuredAssistantAI, maxTokens: 1234 });
      const thread = await createThread(routes, ownerA);
      const seen = await failedEvents(
        await send(routes, thread, ownerA, 'overflow'),
        /exceeds Ollama’s local context budget/,
      );
      expect(seen).toContainEqual(
        expect.objectContaining({
          type: 'error',
          code: 'local_ollama_context_exceeded',
        }),
      );
      expect(JSON.stringify(seen)).not.toContain('synthetic provider prompt');
      expect(chat).toHaveBeenCalledExactlyOnceWith(
        expect.any(Array),
        expect.objectContaining({
          contextLength: 6000,
          maxTokens: 1234,
        }),
      );
    });

    it('does not report a length-limited Ollama reply as complete', async () => {
      useCookbookOllama(32_768);
      stubOllamaMetadata();
      const chat = vi.fn().mockResolvedValue({
        content: 'A partial synthetic answer.',
        finishReason: 'length',
      });
      getAI.mockResolvedValue({ supportsStrictContext: true, chat });
      const routes = mount({ ai: configuredAssistantAI, maxTokens: 20 });
      const thread = await createThread(routes, ownerA);
      const seen = await failedEvents(
        await send(routes, thread, ownerA, 'length'),
        /reached its local output budget/,
      );
      expect(seen).toContainEqual(
        expect.objectContaining({
          type: 'error',
          code: 'local_ollama_output_limit',
        }),
      );
      expect(seen.some((event) => event.type === 'done')).toBe(false);
      expect(chat).toHaveBeenCalledOnce();
    });

    it.each([
      ['contextLength', 1],
      ['contextLength', 3],
      ['contextLength', null],
      ['contextLength', '256'],
      ['maxTokens', 0],
      ['maxTokens', -1],
      ['maxTokens', 0.5],
      ['maxTokens', null],
      ['maxTokens', '48'],
    ] as const)('rejects explicit unusable %s %s before generation', async (option, value) => {
      const metadata = stubOllamaMetadata();
      const chat = vi.fn();
      const sdk = {
        supportsStrictContext: true,
        chat,
      } as unknown as AIInterface;
      const policy = localOllamaContext({
        provider: 'ollama',
        baseUrl: 'http://127.0.0.1:11434',
        apiKey: 'smrt-local',
        model: 'qwen3:4b',
        source: 'local',
        params: { cookbookLocalOllamaContext: 32_768 },
      });
      expect(policy).toBeDefined();
      if (!policy) throw new Error('Fixture policy was not created');
      const code = 'local_ollama_context_invalid';
      await expect(
        boundLocalOllamaChat(
          sdk,
          policy,
          option === 'contextLength' ? value : undefined,
          option === 'maxTokens' ? value : undefined,
        ),
      ).rejects.toMatchObject({ code });
      expect(metadata).not.toHaveBeenCalled();
      const bounded = await boundLocalOllamaChat(
        sdk,
        policy,
        undefined,
        undefined,
      );
      const callOptions = { [option]: value } as ChatOptions;
      await expect(
        bounded.chat(
          [{ role: 'user', content: 'Synthetic question' }],
          callOptions,
        ),
      ).rejects.toMatchObject({ code });
      expect(chat).not.toHaveBeenCalled();
    });

    it.each([
      [false, 'local_ollama_selection_required'],
      [32_768, 'local_ollama_context_unsupported'],
    ] as const)('sends nothing when local policy %s is unavailable', async (setting, code) => {
      useCookbookOllama(setting);
      const chat = vi.fn();
      getAI.mockResolvedValue({ chat });
      const routes = mount({ ai: configuredAssistantAI });
      const thread = await createThread(routes, ownerA);
      const response = await send(routes, thread, ownerA, 'closed');
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ code });
      expect(chat).not.toHaveBeenCalled();
      expect(await storedMessages(routes, thread, ownerA)).toEqual([]);
    });
    it.each([
      'qwen3:cloud',
      'qwen3:4b-cloud',
      'qwen3:4b:cloud:local',
    ])('refuses cloud model name %s before contacting Ollama', async (model) => {
      useCookbookOllama(32_768, model);
      const metadata = stubOllamaMetadata();
      const routes = mount({ ai: configuredAssistantAI });
      const thread = await createThread(routes, ownerA);
      const response = await send(routes, thread, ownerA, 'cloud');
      expect(response.status).toBe(503);
      expect(metadata).not.toHaveBeenCalled();
      expect(getAI).not.toHaveBeenCalled();
    });

    it.each([
      ['closed', 'local_ai_not_answering'],
      ['old', 'local_ollama_outdated'],
      ['remote', 'local_ollama_model_unverified'],
    ] as const)('refuses %s daemon metadata before generation', async (kind, code) => {
      useCookbookOllama(32_768);
      const metadata = stubOllamaMetadata();
      if (kind === 'closed') {
        metadata.mockRejectedValueOnce(new TypeError('fetch failed'));
      } else if (kind === 'old') {
        metadata.mockResolvedValueOnce(Response.json({ version: '0.40.21' }));
      } else {
        metadata.mockResolvedValueOnce(Response.json({ version: '0.40.22' }));
        metadata.mockResolvedValueOnce(
          Response.json({
            remote_host: 'https://remote.example',
            model_info: {
              'general.architecture': 'qwen3',
              'qwen3.context_length': 8192,
            },
          }),
        );
      }
      const chat = vi.fn();
      getAI.mockResolvedValue({ supportsStrictContext: true, chat });
      const routes = mount({ ai: configuredAssistantAI });
      const thread = await createThread(routes, ownerA);
      const response = await send(routes, thread, ownerA, 'unverified');
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({
        code,
      });
      expect(metadata).toHaveBeenCalledTimes(kind === 'remote' ? 2 : 1);
      expect(chat).not.toHaveBeenCalled();
    });

    it.each([
      'alternative',
      'unavailable',
      'unused during a configured plan fallback',
    ] as const)('uses the selected ChatGPT plan when inference routing is %s', async (routing) => {
      const fallback = routing === 'unused during a configured plan fallback';
      const resolve = vi.fn(async () => {
        if (routing === 'unavailable') throw new Error('resolver unavailable');
        return {
          tierResolved: 'best' as const,
          target: { provider: 'openai', model: 'alternate-model' },
          via: 'resolver' as const,
        };
      });
      setInferenceResolver({ resolve });
      const database = await resolveDatabase(db);
      const query = async (sql: string) => (await database.query(sql)).rows;
      const onExecution = vi.fn();
      const store = {
        read: async () => undefined,
        write: vi.fn(async () => {}),
      };
      let beforeSend: Awaited<ReturnType<typeof query>> | undefined;
      const chat = vi.fn(async () => {
        beforeSend = await query(
          `SELECT e.reservation, r.tenant_id
             FROM _smrt_ai_run_events e JOIN _smrt_ai_runs r ON r.id = e.run_id
            WHERE e.type = 'call'`,
        );
        return {
          content: 'Plan response.',
          ...(fallback ? {} : { model: 'plan-actual' }),
          usage: { totalTokens: 13 },
        };
      });
      const refuse = vi.fn(async () => {
        throw Object.assign(new Error('model unavailable'), {
          code: 'MODEL_NOT_AVAILABLE',
        });
      });
      const clientOptions = vi.fn(async (options?: { model?: string }) => ({
        type: 'chatgpt-plan',
        defaultModel: options?.model,
      }));
      const createClient = vi.fn(async (options: Record<string, unknown>) => ({
        chat:
          fallback && options.defaultModel === 'plan-selected' ? refuse : chat,
      }));
      const planStatus = vi.fn(async () => ({
        signedIn: true,
        signingIn: false,
      }));
      const routes = mount({
        ...createInferenceAssistantAdapters({
          binding: async () => 'chatgpt',
          status: async () => ({
            cliStatus: vi.fn(),
            chatgpt: { status: planStatus },
            apiStatus: vi.fn(),
          }),
          cli: vi.fn(),
          chatgpt: async () => ({
            connection: { clientOptions },
            toolNamespace: { name: 'test', description: 'Test tools' },
            createClient,
            ...(fallback
              ? {
                  fallback: {
                    ownerId: ownerA.user.id,
                    connectionKey: 'test-plan',
                    nextModel: 'plan-fallback',
                    store,
                  },
                }
              : {}),
          }),
        }),
        onExecution,
        resolveSelection: async () => ({
          engine: 'chatgpt',
          tier: 'best',
          model: 'plan-selected',
        }),
      });
      const threadId = await createThread(routes, ownerA);
      expect(
        await events(await send(routes, threadId, ownerA, 'bound-chatgpt')),
      ).toContainEqual(
        expect.objectContaining({
          type: 'done',
          message: expect.objectContaining({ content: 'Plan response.' }),
        }),
      );
      expect(planStatus).toHaveBeenCalledOnce();
      expect(clientOptions).toHaveBeenCalledWith(
        expect.objectContaining({ model: 'plan-selected' }),
      );
      expect(createClient).toHaveBeenCalledTimes(fallback ? 2 : 1);
      expect(refuse).toHaveBeenCalledTimes(fallback ? 1 : 0);
      if (fallback) {
        expect(store.write).toHaveBeenCalledWith(
          ownerA.user.id,
          'chatgpt',
          'plan-selected',
          'test-plan',
          'plan-fallback',
        );
        expect(onExecution).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({
            fallback: {
              from: 'plan-selected',
              to: 'plan-fallback',
              reason: 'plan-model-refused',
            },
          }),
        );
      }
      expect(chat).toHaveBeenCalledOnce();
      expect(beforeSend).toEqual([
        { reservation: 'reserved', tenant_id: ownerA.tenantId },
      ]);
      expect(resolve).not.toHaveBeenCalled();
      expect(getAI).not.toHaveBeenCalled();
      const usage = await query(
        'SELECT id, run_id, tenant_id, provider, model, prompt_key, total_tokens FROM _smrt_ai_usage',
      );
      expect(usage).toEqual([
        {
          id: expect.any(String),
          run_id: expect.any(String),
          tenant_id: ownerA.tenantId,
          provider: 'chatgpt',
          model: fallback ? 'plan-fallback' : 'plan-actual',
          prompt_key: 'chat.assistant.system',
          total_tokens: 13,
        },
      ]);
      expect(
        await query(
          "SELECT reservation, call_id, run_id FROM _smrt_ai_run_events WHERE type = 'call'",
        ),
      ).toEqual([
        {
          reservation: 'settled',
          call_id: usage[0].id,
          run_id: usage[0].run_id,
        },
      ]);
    });

    it('shares the configured API binding across template preflight, adapter and tracking', async () => {
      const resolve = vi
        .fn()
        .mockResolvedValueOnce({
          tierResolved: 'best',
          target: {
            provider: 'openai',
            model: 'selected-api-model',
            baseUrl: 'https://selected.test/v1',
            apiKey: 'test-only',
            source: 'byo',
          },
          via: 'resolver',
        })
        .mockRejectedValue(new Error('second resolution is unavailable'));
      setInferenceResolver({ resolve });
      const usage = { promptTokens: 8, completionTokens: 3, totalTokens: 11 };
      const providerUsage = {
        provider: 'openai',
        model: 'answering-api-model',
        operation: 'chat',
        usage,
      };
      const handle = vi.fn();
      smrtConfig({ usage: { handlers: [{ handle }] } });
      const chat = vi.fn(
        async (_messages: AIMessage[], options?: ChatOptions) => {
          const sdkOptions = getAI.mock.calls[0]?.[0];
          await sdkOptions.onUsage({
            ...providerUsage,
            tags: options?.usageTags,
          });
          return {
            content: 'Authorized API response.',
            finishReason: 'stop',
            model: 'answering-api-model',
            usage,
          };
        },
      );
      getAI.mockResolvedValue({ chat });
      const routes = mount({
        ...createInferenceAssistantAdapters({
          binding: async () => 'api',
          status: async (context) => ({
            cliStatus: vi.fn(),
            chatgpt: { status: vi.fn() },
            apiStatus: async () => {
              // The template host uses this public factory for its API preflight.
              await configuredAssistantAI(context);
              return { configured: true };
            },
          }),
          cli: vi.fn(),
          chatgpt: vi.fn(),
        }),
        resolveSelection: async () => ({ engine: 'api', tier: 'best' }),
      });
      const threadId = await createThread(routes, ownerA);
      expect(
        await events(await send(routes, threadId, ownerA, 'bound-api')),
      ).toContainEqual(
        expect.objectContaining({
          type: 'done',
          message: expect.objectContaining({
            content: 'Authorized API response.',
          }),
        }),
      );
      expect(resolve).toHaveBeenCalledOnce();
      expect(getAI).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          provider: 'openai',
          model: 'selected-api-model',
          baseUrl: 'https://selected.test/v1',
        }),
      );
      expect(chat).toHaveBeenCalledOnce();
      expect(handle).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining(providerUsage),
      );
      const database = await resolveDatabase(db);
      const { rows } = await database.query(
        'SELECT provider, model, total_tokens, tenant_id, tags FROM _smrt_ai_usage',
      );
      expect(rows).toEqual([
        {
          provider: 'openai',
          model: 'answering-api-model',
          total_tokens: 11,
          tenant_id: ownerA.tenantId,
          tags: expect.any(String),
        },
      ]);
      expect(JSON.parse(String(rows[0]?.tags))).toMatchObject({
        source: 'byo',
      });
    });

    it('blocks and audits hosted API sends when the gate revokes prepared access', async () => {
      const resolve = vi.fn(async () => ({
        tierResolved: 'best' as const,
        target: {
          provider: 'openai',
          model: 'hosted-model',
          baseUrl: 'https://hosted.test/v1',
          apiKey: 'test-only',
          source: 'hosted' as const,
        },
        via: 'resolver' as const,
      }));
      const scopedUsers: Array<string | undefined> = [];
      const check = vi
        .fn<import('@happyvertical/smrt-core').InferenceGate['check']>()
        .mockImplementationOnce(async () => {
          scopedUsers.push(getCurrentTenant()?.userId);
          return { action: 'allow' };
        })
        .mockImplementation(async () => {
          scopedUsers.push(getCurrentTenant()?.userId);
          return { action: 'block', details: { policy: 'disabled' } };
        });
      setInferenceResolver({ resolve });
      setInferenceGate({ check });
      const chat = vi.fn();
      getAI.mockResolvedValue({ chat });
      const routes = mountAssistantRoutes({
        db,
        audit: () => {},
        onError: () => {},
      });
      const threadId = await createThread(routes, ownerA);
      await expect(
        events(await send(routes, threadId, ownerA, 'bound-hosted-denial')),
      ).rejects.toThrow();
      expect(resolve).toHaveBeenCalledOnce();
      expect(getAI).toHaveBeenCalledOnce();
      expect(chat).not.toHaveBeenCalled();
      expect(check).toHaveBeenCalledTimes(2);
      expect(scopedUsers).toEqual([ownerA.user.id, ownerA.user.id]);
      expect(check.mock.calls[1]?.[0]).toMatchObject({
        tenantId: ownerA.tenantId,
        target: { provider: 'openai', model: 'hosted-model', source: 'hosted' },
      });
      const database = await resolveDatabase(db);
      const { rows } = await database.query(
        'SELECT provider, model, operation, total_tokens, tenant_id, tags FROM _smrt_ai_usage',
      );
      expect(rows).toEqual([
        {
          provider: 'openai',
          model: 'hosted-model',
          operation: 'blocked',
          total_tokens: 0,
          tenant_id: ownerA.tenantId,
          tags: expect.any(String),
        },
      ]);
      expect(JSON.parse(String(rows[0]?.tags))).toMatchObject({
        source: 'hosted',
      });
    });

    it.each([
      { kind: 'alias', alias: 'test-chain' },
      { kind: 'candidates', candidates: [{ model: 'candidate' }] },
      { kind: 'fusion', fusion: 'test-fusion' },
    ] satisfies import('@happyvertical/smrt-core').InferenceTarget[])('delegates a $kind target even with a host-selected API model', async (target) => {
      setConfig({ ai: { provider: 'openai', model: 'base-model' } });
      const resolve = vi.fn(async () => ({
        tierResolved: 'best' as const,
        target,
        via: 'resolver' as const,
      }));
      setInferenceResolver({ resolve });
      const base = scriptedAI([text('Base provider answered.')]);
      const routed = scriptedAI([text('Inference executor answered.')]);
      getAI.mockResolvedValue(base);
      const createClient = vi.fn<InferenceExecutor['createClient']>(
        () => routed,
      );
      setInferenceExecutor({ kinds: [target.kind], createClient });
      const routes = mount({
        ...createInferenceAssistantAdapters({
          binding: async () => 'api',
          status: async (context) => ({
            cliStatus: vi.fn(),
            chatgpt: { status: vi.fn() },
            apiStatus: async () => {
              await configuredAssistantAI(context);
              return { configured: true };
            },
          }),
          cli: vi.fn(),
          chatgpt: vi.fn(),
        }),
        resolveSelection: async () => ({
          engine: 'api',
          tier: 'best',
          model: 'host-selected',
        }),
      });
      const threadId = await createThread(routes, ownerA);
      expect(
        await events(await send(routes, threadId, ownerA, 'non-single-api')),
      ).toContainEqual(
        expect.objectContaining({
          type: 'done',
          message: expect.objectContaining({
            content: 'Inference executor answered.',
          }),
        }),
      );
      expect(createClient).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          resolution: expect.objectContaining({ target }),
        }),
      );
      expect(base.offered).toHaveLength(0);
      expect(routed.offered).toHaveLength(1);
    });

    it('still delegates an opaque custom API client to inference routing', async () => {
      const resolve = vi.fn(async () => ({
        tierResolved: 'best' as const,
        target: {
          provider: 'openai',
          model: 'routed-api-model',
          baseUrl: 'https://routed.test/v1',
          apiKey: 'test-only',
        },
        via: 'resolver' as const,
      }));
      setInferenceResolver({ resolve });
      const local = scriptedAI([text('Legacy client default.')]);
      const routed = scriptedAI([text('Automatic route response.')]);
      getAI.mockResolvedValue(routed);
      const routes = mount(
        createInferenceAssistantAdapters({
          binding: async () => 'api',
          status: async () => ({
            cliStatus: vi.fn(),
            chatgpt: { status: vi.fn() },
            apiStatus: async () => ({ configured: true }),
          }),
          cli: vi.fn(),
          chatgpt: vi.fn(),
          api: local,
        }),
      );
      const threadId = await createThread(routes, ownerA);
      expect(
        await events(await send(routes, threadId, ownerA, 'legacy-api')),
      ).toContainEqual(
        expect.objectContaining({
          type: 'done',
          message: expect.objectContaining({
            content: 'Automatic route response.',
          }),
        }),
      );
      expect(resolve).toHaveBeenCalled();
      expect(getAI).toHaveBeenCalledWith(
        expect.objectContaining({ model: 'routed-api-model' }),
      );
      expect(local.offered).toHaveLength(0);
      expect(routed.offered).toHaveLength(1);
    });

    it('builds the client from the smrt.config ai block', async () => {
      setConfig({
        ai: {
          provider: 'openai',
          model: 'gpt-test',
          apiKeyEnv: 'OPENAI_API_KEY',
        },
      });
      process.env.OPENAI_API_KEY = 'k-config-test';
      const ai = scriptedAI([text('From config.')]);
      getAI.mockResolvedValue(ai);
      const routes = mountAssistantRoutes({ db, audit: () => {} });
      const threadId = await createThread(routes, ownerA);
      const seen = await events(await send(routes, threadId, ownerA, 'c1'));
      expect(getAI).toHaveBeenCalledWith({
        type: 'openai',
        provider: 'openai',
        apiKey: 'k-config-test',
        defaultModel: 'gpt-test',
        // The #3077 recorder (#4756).
        onUsage: expect.any(Function),
      });
      const done = seen.find((e) => e.type === 'done');
      expect(done).toMatchObject({
        message: expect.objectContaining({ content: 'From config.' }),
      });
    });

    it('never stores chat turns as AI transcripts (#4780)', async () => {
      setConfig({
        ai: {
          provider: 'openai',
          model: 'gpt-test',
          apiKeyEnv: 'OPENAI_API_KEY',
        },
      });
      process.env.OPENAI_API_KEY = 'k-config-test';
      // Every success sampled: a wrapped client would mint a callId.
      smrtConfig({
        inference: { transcripts: { enabled: true, sample: 1 } },
      } as never);
      try {
        const seenOptions: unknown[] = [];
        const ai = scriptedAI([
          (_messages, options) => {
            seenOptions.push(options);
            return { content: 'Stored by chat only.', finishReason: 'stop' };
          },
        ]);
        getAI.mockResolvedValue(ai);
        const routes = mountAssistantRoutes({ db, audit: () => {} });
        const threadId = await createThread(routes, ownerA);
        await events(await send(routes, threadId, ownerA, 't1'));
        expect(seenOptions).toHaveLength(1);
        // The turn is a tracked call (it carries its entry call id, #5005),
        // but the tracked client passes `transcript: false`: no capture.
        const database = await resolveDatabase(db);
        let stored = 0;
        try {
          const result = await database.query(
            'SELECT call_id FROM _smrt_ai_transcripts',
          );
          stored = (
            Array.isArray(result)
              ? result
              : ((result as { rows?: unknown[] }).rows ?? [])
          ).length;
        } catch {
          // No transcript table: nothing was ever stored.
        }
        expect(stored).toBe(0);
      } finally {
        smrtConfig.reset();
      }
    });

    it('applies the principal stored inference binding over the config (#4756)', async () => {
      setConfig({
        ai: {
          provider: 'openai',
          model: 'gpt-test',
          apiKeyEnv: 'OPENAI_API_KEY',
        },
      });
      process.env.OPENAI_API_KEY = 'k-config-test';
      const seenPrincipal: unknown[] = [];
      setInferenceResolver({
        resolve: async (request) => {
          seenPrincipal.push(getCurrentTenant());
          return {
            tierResolved: request.tier === 'auto' ? 'good' : request.tier,
            target: {
              provider: 'openai',
              baseUrl: 'https://openrouter.ai/api/v1',
              apiKey: 'sk-user-binding',
              model: 'user/model',
              source: 'byo',
            },
            via: 'resolver',
          };
        },
      });
      try {
        getAI.mockResolvedValue(scriptedAI([text('From binding.')]));
        const routes = mountAssistantRoutes({ db, audit: () => {} });
        const threadId = await createThread(routes, ownerA);
        await events(await send(routes, threadId, ownerA, 'b1'));
        expect(getAI).toHaveBeenCalledWith(
          expect.objectContaining({
            provider: 'openai',
            baseUrl: 'https://openrouter.ai/api/v1',
            apiKey: 'sk-user-binding',
            model: 'user/model',
            onUsage: expect.any(Function),
          }),
        );
        expect(seenPrincipal[0]).toMatchObject({
          tenantId: ownerA.tenantId,
          userId: ownerA.user.id,
        });
      } finally {
        setInferenceResolver(undefined);
      }
    });

    it('answers 503 with the clear, secret-free error when nothing is configured', async () => {
      const secret = 'sk-unbound-secret-value';
      // A key with no provider and no detectable provider key: unconfigured.
      process.env.SMRT_AI_API_KEY = secret;
      const errors: unknown[] = [];
      const routes = mountAssistantRoutes({
        db,
        onError: (error) => errors.push(error),
      });
      const threadId = await createThread(routes, ownerA);
      const response = await send(routes, threadId, ownerA, 'u1');
      expect(response.status).toBe(503);
      const raw = await response.text();
      // #4757: a structured unavailable answer, not a generic failure.
      expect(JSON.parse(raw)).toEqual({
        type: 'unavailable',
        code: 'ai_unavailable',
        error: 'AI is not set up: no AI provider is configured.',
        unavailable: { available: false, mode: 'off', reason: 'unconfigured' },
      });
      expect(raw).not.toContain(secret);
      expect(getAI).not.toHaveBeenCalled();
      expect(errors).toHaveLength(1);
      const error = errors[0] as Error;
      expect(error.name).toBe('AIProviderNotConfiguredError');
      expect(error.message).toMatch(/smrt\.config\.ts/);
      expect(error.message).not.toContain(secret);
      expect(await storedMessages(routes, threadId, ownerA)).toEqual([]);
    });

    it('answers a structured unavailable message when the principal turned AI off (#4757)', async () => {
      setConfig({
        ai: {
          provider: 'openai',
          model: 'gpt-test',
          apiKeyEnv: 'OPENAI_API_KEY',
        },
      });
      process.env.OPENAI_API_KEY = 'k-config-test';
      setInferenceResolver({
        resolve: (request) => ({
          tierResolved: request.tier === 'auto' ? 'good' : request.tier,
          target: {},
          via: 'resolver',
          mode: 'off',
          unavailable: 'off',
        }),
      });
      try {
        const errors: unknown[] = [];
        const routes = mountAssistantRoutes({
          db,
          onError: (error) => errors.push(error),
        });
        const threadId = await createThread(routes, ownerA);
        const response = await send(routes, threadId, ownerA, 'off1');
        expect(response.status).toBe(503);
        const raw = await response.text();
        expect(JSON.parse(raw)).toEqual({
          type: 'unavailable',
          code: 'ai_unavailable',
          error: 'AI is turned off.',
          unavailable: {
            available: false,
            mode: 'off',
            reason: 'off',
            tier: 'good',
          },
        });
        expect(raw).not.toMatch(/stack|k-config-test/);
        // (getAI still builds model objects' configured clients at init;
        // the refused turn itself stores nothing below.)
        expect(errors).toEqual([]);
        expect(await storedMessages(routes, threadId, ownerA)).toEqual([]);
      } finally {
        setInferenceResolver(undefined);
      }
    });

    it('treats an explicitly empty ai as a mount error, not a fallback', () => {
      expect(() =>
        mountAssistantRoutes({ ai: null as unknown as AIInterface }),
      ).toThrow(/omit `ai`/);
    });
  });
});
