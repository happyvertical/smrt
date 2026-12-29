import { randomUUID } from 'node:crypto';
import type { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  createSqliteOwnerApprovalStore,
  LOCAL_MCP_TOKEN_PRINCIPAL,
  OwnerApprovalAuthority,
} from '@happyvertical/smrt-app-runtime';
import type { SmrtSvelteKitRuntime } from '@happyvertical/smrt-app-runtime/sveltekit';
import {
  type AssistantTurnEvent,
  readAssistantTurnStream,
} from '@happyvertical/smrt-chat/assistant-turn';
import { Customer } from '@happyvertical/smrt-commerce';
import {
  field,
  getAiRun,
  ObjectRegistry,
  readAiRunCheckpoint,
  resolveInferenceTarget,
  smrt,
} from '@happyvertical/smrt-core';
import {
  getTestDatabase,
  snapshotObjectRegistryState,
} from '@happyvertical/smrt-core/testing';
import type {
  LocalChatReply,
  LocalChatRequest,
  LocalInferenceReadiness,
  LocalTextProvider,
  ManagedLocalInferenceAvailability,
} from '@happyvertical/smrt-desktop/local-inference';
import { createAgentCliService } from '@happyvertical/smrt-inference/server';
import { listJobHandlers, TaskRunner } from '@happyvertical/smrt-jobs';
import { ProfileTypeCollection } from '@happyvertical/smrt-profiles';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import {
  MembershipCollection,
  MembershipStatus,
  PermissionResolver,
  RoleCollection,
  TenantCollection,
  UserCollection,
  UserStatus,
} from '@happyvertical/smrt-users';
import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
} from '@modelcontextprotocol/server';
import type { RequestEvent } from '@sveltejs/kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { testHomeEnvironment } from '../../vitest/src/test-home.js';
import { INTAKE_JOB_HANDLER } from '../host/intake.js';
import { createCookbookHost } from '../host/server.js';
import { createInferenceSettingsPage } from '../host/settings.js';
import {
  createCookbookHostState,
  readCookbookEngineBinding,
} from '../host/state.js';
import { withApprovalRevision } from './support/approvalRevision.js';
import { checkpointFault } from './support/cookbookHostFault.js';
import {
  CUSTOMER,
  catalog,
  cookbook,
  json,
  PROFILE,
  Profile,
  text,
  tool,
} from './support/cookbookHostFixtures.js';

vi.mock('@happyvertical/smrt-workflows', async (importOriginal) =>
  (await import('./support/cookbookHostFault.js')).wrapWorkflows(
    await importOriginal<typeof import('@happyvertical/smrt-workflows')>(),
  ),
);

let origin = 'http://127.0.0.1:4999';
type Host = ReturnType<typeof createCookbookHost>;
let host: Host;
let db: Awaited<ReturnType<typeof getTestDatabase>>;
let owner: { id: string; profileId: string };
let tenantId: string;
let permissions: string[];
let profileTypeId: string;
let response: (
  messages: Array<{ role: string; content: string }>,
  options: { tools?: Array<{ function: { name: string } }> },
) => unknown;
const errors: unknown[] = [];
let stateDirectory: string;
let cli: ReturnType<typeof createAgentCliService>;
let restoreRegistry: (() => void) | undefined;
const activeTurns = new Map<AbortController, Promise<unknown>>();
let http: Server | undefined;
let issued: Array<{
  token: string;
  holder?: string;
  scopes: readonly string[];
  expiresInSeconds?: number;
}>;
let revoked: string[];
let tokens: Map<string, { holder?: string; scopes: readonly string[] }>;

function event(
  path: string,
  method = 'GET',
  body?: unknown,
  authenticated = true,
): RequestEvent {
  const url = new URL(path, origin);
  return {
    url,
    request: new Request(url, {
      method,
      headers: {
        origin,
        host: url.host,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    params: { path: url.pathname.replace('/api/assistant/', '') },
    locals: authenticated
      ? {
          user: owner,
          tenantId,
          permissions,
          sessionId: 'verified-owner-session-id',
        }
      : { user: null },
  } as unknown as RequestEvent;
}
async function request(e: RequestEvent, handler: (e: RequestEvent) => unknown) {
  return host.handle({
    event: e,
    resolve: async (e) => (await handler(e)) as Response,
  });
}
async function chat(path: string, body?: unknown, method = 'POST') {
  const sent = await withApprovalRevision(path, body, () =>
    request(event('/api/assistant/approvals', 'GET'), (e) =>
      host.assistant.handle(e),
    ),
  );
  return request(event(`/api/assistant/${path}`, method, sent), (e) =>
    host.assistant.handle(e),
  );
}
async function thread() {
  const r = await chat('threads', { title: 'Host test' });
  expect(r.status, JSON.stringify(errors)).toBe(201);
  return (await r.json()).thread.id as string;
}
async function turn(
  id: string,
  content: string,
  onEvent?: (event: AssistantTurnEvent) => void,
) {
  const controller = new AbortController();
  const pending = (async () => {
    const original = event(`/api/assistant/threads/${id}/messages`, 'POST', {
      content,
      clientRequestId: randomUUID(),
    });
    const e: RequestEvent = {
      ...original,
      request: new Request(original.request, { signal: controller.signal }),
    };
    const r = await request(e, host.assistant.handle);
    expect(r.status, JSON.stringify(errors)).toBe(200);
    const events: Array<Record<string, unknown>> = [];
    try {
      await readAssistantTurnStream(r, (e) => {
        const current = e as unknown as Record<string, unknown>;
        events.push(current);
        onEvent?.(e);
      });
    } catch (error) {
      throw new Error(
        `${String(error)}; fixture errors: ${JSON.stringify(errors)}`,
      );
    }
    return events;
  })();
  activeTurns.set(controller, pending);
  try {
    return await pending;
  } finally {
    activeTurns.delete(controller);
  }
}
async function mcp(
  method = 'tools/list',
  params?: unknown,
  token = 'owner-token-fixture-123456789',
) {
  const e = event(
    '/mcp',
    'POST',
    {
      jsonrpc: '2.0',
      id: 1,
      method,
      params: {
        ...((params as object) ?? {}),
        _meta: {
          [PROTOCOL_VERSION_META_KEY]: '2026-07-28',
          [CLIENT_INFO_META_KEY]: { name: 'host-test', version: '1' },
          [CLIENT_CAPABILITIES_META_KEY]: {},
        },
      },
    },
    false,
  );
  e.request.headers.set('authorization', `Bearer ${token}`);
  e.request.headers.delete('accept');
  e.request.headers.set('mcp-protocol-version', '2026-07-28');
  e.request.headers.set('mcp-method', method);
  if (method === 'tools/call')
    e.request.headers.set(
      'mcp-name',
      String((params as { name: string }).name),
    );
  const r = await request(e, host.mcp);
  const raw = await r.text();
  if (r.status === 200) expect(raw, `MCP response ${r.status}`).not.toBe('');
  return { status: r.status, body: raw ? JSON.parse(raw) : null };
}

beforeEach(async ({ task }) => {
  restoreRegistry = snapshotObjectRegistryState();
  enableTenancy();
  origin = 'http://127.0.0.1:4999';
  stateDirectory = await mkdtemp(join(tmpdir(), 'cookbook-host-cli-'));
  const bin = join(stateDirectory, 'bin');
  await mkdir(bin);
  const stub = await readFile(
    new URL(
      '../../inference/src/agent-cli/test-fixtures/stub-cli.mjs',
      import.meta.url,
    ),
    'utf8',
  );
  // Both fixtures accept the secured invocation and exercise actual app MCP.
  // Claude has no built-ins; Codex enables the required code host with native
  // sandbox containment. Inference separately tests incidental builtin items.
  const fixture = stub.replace(
    '#!/usr/bin/env node',
    `#!${process.execPath}\nObject.assign(process.env, ${JSON.stringify(Object.fromEntries([['SMRT_FORBIDDEN_STATE_BASES', process.env.SMRT_FORBIDDEN_STATE_BASES]]))});\nif (process.argv.includes('--version')) { console.log('1.2.3'); process.exit(0); }\nif (process.argv.slice(2).join(' ') === 'auth status') { console.log('{"loggedIn":true}'); process.exit(0); }\nif (process.argv.slice(2).join(' ') === 'login status') { console.log('Logged in using ChatGPT'); process.exit(0); }`,
  );
  for (const binary of ['claude', 'codex'])
    await writeFile(join(bin, binary), fixture, { mode: 0o700 });
  cli = createAgentCliService({
    env: Object.fromEntries([
      ...Object.entries(testHomeEnvironment()),
      ['HOME', stateDirectory],
      ['PATH', `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`],
    ]),
    platform: process.platform,
    home: stateDirectory,
    loginShell: false,
    systemDirs: [],
  });
  issued = [];
  revoked = [];
  tokens = new Map();
  errors.length = 0;
  db = await getTestDatabase(
    task.name.includes('simulated worker death')
      ? { type: 'sqlite', url: join(stateDirectory, 'crash.sqlite') }
      : {},
  );
  const tenants = await TenantCollection.create({ db });
  const tenant = await tenants.create({ name: 'Host business' });
  await tenant.save();
  tenantId = tenant.id!;
  const profileType = await (
    await ProfileTypeCollection.create({ db })
  ).getOrCreateBySlug('person', { name: 'Person' });
  profileTypeId = profileType.id!;
  const profile = await (
    await ObjectRegistry.getCollection(PROFILE, { db })
  ).create({ name: 'Owner', typeId: profileTypeId });
  await profile.save();
  const user = await (await UserCollection.create({ db })).create({
    profileId: profile.id!,
    email: `${randomUUID()}@test.invalid`,
    status: UserStatus.ACTIVE,
  });
  await user.save();
  owner = { id: user.id!, profileId: profile.id! };
  response = text;
  const runtime = {
    init: async () => {},
    resolvedRuntime: async () => ({ profile: 'local' }),
    database: async () => db,
    databaseConfig: () => db,
    classOptions: () => ({ db }),
    secretMasterKey: async () => null,
    signInLocalOwner: async () => {
      throw new Error('Owner-link is covered by runtime and app smoke tests');
    },
    handle: async ({
      event: e,
      resolve,
    }: {
      event: RequestEvent;
      resolve(e: RequestEvent): Promise<Response>;
    }) =>
      withTenant(
        { tenantId, userId: owner.id, permissions: new Set(permissions) },
        () => resolve(e),
      ),
    runAsPrincipal: async (
      p: { id: string; tenantId: string; scopes?: string[] },
      run: (p: unknown) => Promise<unknown>,
    ) => {
      const live = (
        await (
          await PermissionResolver.create({ db })
        ).resolvePermissions(p.id, p.tenantId)
      ).permissions;
      const scopes = [...live].filter((s) => !p.scopes || p.scopes.includes(s));
      return withTenant(
        { tenantId: p.tenantId, userId: p.id, permissions: new Set(scopes) },
        () => run({ ...p, scopes }),
      );
    },
    verifyLocalMcpToken: async (token: string) =>
      token === 'owner-token-fixture-123456789'
        ? Object.freeze({
            ...owner,
            tenantId,
            scopes: Object.freeze([...permissions]),
            kind: 'human',
            tenantBinding: 'direct',
            [LOCAL_MCP_TOKEN_PRINCIPAL]: true,
          })
        : null,
    resolveMcpPrincipal: async () => null,
    localRuntime: async () => ({
      paths: { root: stateDirectory },
      mcpTokens: {
        issue: async (input: {
          holder?: string;
          scopes: readonly string[];
          expiresInSeconds?: number;
        }) => {
          const value = { ...input, token: randomUUID() + randomUUID() };
          issued.push(value);
          tokens.set(value.token, input);
          return value;
        },
        revokeHolder: async (holder: string) => {
          revoked.push(holder);
          for (const [token, value] of tokens)
            if (value.holder === holder) tokens.delete(token);
          return 'revoked';
        },
      },
    }),
    sessionCookie: { name: 'session' },
  } as unknown as SmrtSvelteKitRuntime;
  runtime.verifyLocalMcpToken = async (token) => {
    const scopes =
      token === 'owner-token-fixture-123456789'
        ? permissions
        : tokens.get(token)?.scopes.filter((s) => permissions.includes(s));
    return scopes
      ? Object.freeze({
          id: owner.id,
          tenantId,
          scopes: Object.freeze([...scopes]),
          kind: 'human',
          tenantBinding: 'direct',
          [LOCAL_MCP_TOKEN_PRINCIPAL]: true as const,
        })
      : null;
  };
  host = createCookbookHost({
    onboarding: true,
    runtime,
    cli,
    app: { cookbook, catalog },
    assistant: {
      ai: {
        chat: async (m: unknown, o: unknown) =>
          response(m as never, o as never),
      } as never,
      onError: (e) => {
        errors.push(String(e));
      },
    },
  });
  const roles = await RoleCollection.create({ db });
  await roles.seedSystemRoles({ seedPermissions: true });
  const role = await roles.findSystemRoleBySlug('owner');
  const membership = await (await MembershipCollection.create({ db })).create({
    userId: owner.id,
    tenantId,
    roleId: role!.id!,
    status: MembershipStatus.ACTIVE,
  });
  await membership.save();
  permissions = [
    ...(
      await (
        await PermissionResolver.create({ db })
      ).resolvePermissions(owner.id, tenantId)
    ).permissions,
  ];
  await host.init();
});
afterEach(async () => {
  // Abort and settle streamed turns before closing their database or restoring
  // the process-wide registry used by this one-host-per-process fixture.
  for (const controller of activeTurns.keys()) controller.abort();
  await Promise.allSettled(activeTurns.values());
  checkpointFault.errors.length = 0;
  checkpointFault.afterCheck = undefined;
  await host?.shutdown();
  if (http) {
    http.closeAllConnections();
    await new Promise<void>((resolve) => http!.close(() => resolve()));
    http = undefined;
  }
  host?.dispose();
  disableTenancy();
  await db?.close?.();
  await rm(stateDirectory, { recursive: true, force: true });
  vi.restoreAllMocks();
  restoreRegistry?.();
  restoreRegistry = undefined;
});

// The host owns two runners: `default` and the `ingestion` queue's. Shutdown
// must stop each exactly once, as distinct instances, and await both (neither
// still running once shutdown resolved).
function expectBothRunnersStoppedOnce(stop: {
  mock: { contexts: unknown[] };
  (...a: never[]): unknown;
}) {
  expect(stop).toHaveBeenCalledTimes(2);
  const [first, second] = stop.mock.contexts as TaskRunner[];
  expect(first).toBeInstanceOf(TaskRunner);
  expect(second).toBeInstanceOf(TaskRunner);
  expect(first).not.toBe(second);
  expect(first.isRunning()).toBe(false);
  expect(second.isRunning()).toBe(false);
}

describe('local cookbook host composition (SQLite, fake model, no providers)', () => {
  it('serves the conventional favicon request from the shipped SVG without owner authorization', async () => {
    const response = await request(
      event('/favicon.ico', 'GET', undefined, false),
      async () => new Response(null, { status: 404 }),
    );
    expect(response.status).toBe(308);
    expect(response.headers.get('location')).toBe('/favicon.svg');
    expect(response.headers.get('cache-control')).toContain('public');
  });
  it('stops the real task runner on adapter-node shutdown and detaches its listener', async () => {
    const stop = vi.spyOn(TaskRunner.prototype, 'stop');
    const before = process.listenerCount('sveltekit:shutdown');
    expect(before).toBeGreaterThan(0);
    (process as EventEmitter).emit('sveltekit:shutdown', 'SIGTERM');
    await host.shutdown();
    expectBothRunnersStoppedOnce(stop);
    expect(process.listenerCount('sveltekit:shutdown')).toBe(before - 1);
    await host.shutdown();
    expect(stop).toHaveBeenCalledTimes(2);
    await expect(host.init()).rejects.toThrow('shutting down');
    host.dispose();
    expect(process.listenerCount('sveltekit:shutdown')).toBe(before - 1);
  });

  it('drains a runner whose initialization overlaps adapter-node shutdown', async () => {
    const runtime = host.runtime;
    await host.shutdown();
    host.dispose();
    let reachedStart!: () => void;
    const reached = new Promise<void>((resolve) => {
      reachedStart = resolve;
    });
    let releaseStart!: () => void;
    const released = new Promise<void>((resolve) => {
      releaseStart = resolve;
    });
    const realStart = TaskRunner.prototype.start;
    const start = vi
      .spyOn(TaskRunner.prototype, 'start')
      .mockImplementationOnce(async function (this: TaskRunner) {
        reachedStart();
        await released;
        return realStart.call(this);
      });
    const stop = vi.spyOn(TaskRunner.prototype, 'stop');
    host = createCookbookHost({ runtime, app: { cookbook, catalog } });
    const initializing = host.init();
    let inFlightAccess: Promise<void> | undefined;
    try {
      await reached;
      (process as EventEmitter).emit('sveltekit:shutdown', 'SIGTERM');
      inFlightAccess = host.init();
    } finally {
      releaseStart();
    }
    await Promise.all([initializing, inFlightAccess]);
    await host.shutdown();
    // default and ingestion runners, each started exactly once
    expect(start).toHaveBeenCalledTimes(2);
    expectBothRunnersStoppedOnce(stop);
    host.dispose();
    expect(process.listenerCount('sveltekit:shutdown')).toBe(0);
  });

  it('does not initialize a new runner after adapter-node shutdown', async () => {
    const runtime = host.runtime;
    await host.shutdown();
    host.dispose();
    const start = vi.spyOn(TaskRunner.prototype, 'start');
    host = createCookbookHost({ runtime, app: { cookbook, catalog } });
    (process as EventEmitter).emit('sveltekit:shutdown', 'SIGTERM');
    await expect(host.init()).rejects.toThrow('shutting down');
    await host.shutdown();
    expect(start).not.toHaveBeenCalled();
  });

  it('leaves no intake job handler behind when initialization fails after registering it', async () => {
    const runtime = host.runtime;
    await host.shutdown();
    host.dispose();
    vi.spyOn(TaskRunner.prototype, 'start').mockRejectedValueOnce(
      new Error('Fixture initialization failed before runner start'),
    );
    host = createCookbookHost({ runtime, app: { cookbook, catalog } });
    await expect(host.init()).rejects.toThrow(
      'Fixture initialization failed before runner start',
    );
    expect(listJobHandlers()).not.toContain(INTAKE_JOB_HANDLER);
  });

  it('cleans a partially-started runner after failed initialization on adapter-node shutdown', async () => {
    const runtime = host.runtime;
    await host.shutdown();
    host.dispose();
    const realStart = TaskRunner.prototype.start;
    vi.spyOn(TaskRunner.prototype, 'start').mockImplementationOnce(
      async function (this: TaskRunner) {
        await realStart.call(this);
        throw new Error('Fixture initialization failed after runner start');
      },
    );
    const stop = vi.spyOn(TaskRunner.prototype, 'stop');
    host = createCookbookHost({ runtime, app: { cookbook, catalog } });
    await expect(host.init()).rejects.toThrow(
      'Fixture initialization failed after runner start',
    );
    const exitCode = process.exitCode;
    (process as EventEmitter).emit('sveltekit:shutdown', 'SIGTERM');
    await expect(host.shutdown()).resolves.toBeUndefined();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(stop.mock.contexts[0]).toBeInstanceOf(TaskRunner);
    expect((stop.mock.contexts[0] as TaskRunner).isRunning()).toBe(false);
    expect(process.exitCode).toBe(exitCode);
  });

  beforeEach(async () => {
    // These scenarios model the ordinary daily app; the separate onboarding
    // suite retains fresh progress. Seed only the fixture's owner progress.
    await request(event('/api/onboarding'), host.onboarding);
    await db.query(
      `UPDATE _smrt_cookbook_onboarding SET state = ? WHERE tenant_id = ? AND user_id = ?`,
      JSON.stringify({
        step: 'done',
        completed: true,
        rerunning: false,
        selected: null,
        approvalId: null,
        preview: null,
      }),
      tenantId,
      owner.id,
    );
  });
  async function durableWorkflowHost(preview = true, steps: number | null = 3) {
    const runtime = host.runtime;
    await host.shutdown();
    host.dispose();
    const calls = vi.fn(async (messages: unknown, options: unknown) =>
      response(messages as never, options as never),
    );
    host = createCookbookHost({
      runtime,
      packageName: '@fixture/host-app',
      app: { cookbook, catalog },
      assistant: { ai: { chat: calls } as never },
      ...(steps === null ? {} : { workflowBudget: { steps } }),
    });
    await host.init();
    await request(event('/'), async (e) => json(await host.load(e)));
    permissions = [
      ...(
        await (
          await PermissionResolver.create({ db })
        ).resolvePermissions(owner.id, tenantId)
      ).permissions,
    ];
    await request(event('/settings/inference'), async (e) => {
      const saved = await host.assistantSettings.read(e);
      expect(
        (
          await host.assistantSettings.write(e, {
            settings: { previewBeforeApply: preview },
            revision: saved.revision,
          })
        ).ok,
      ).toBe(true);
      return new Response();
    });
    return calls;
  }
  /** A workflow run as core records it: run row plus checkpoint state. */
  async function workflowState(id: string) {
    const run = await getAiRun(db, id);
    const checkpoint = await readAiRunCheckpoint(db, id);
    const state = checkpoint?.state as {
      stepIndex: number;
      phase: 'call' | 'check';
      outputs: unknown[];
      pending: { output: unknown } | null;
      input: Record<string, unknown>;
    };
    return {
      id,
      status: run?.status,
      stopReason: run?.stopReason ?? null,
      budget: run?.budget ?? {},
      tokens: run?.inclusiveTokens ?? 0,
      calls: run?.inclusiveCalls ?? 0,
      definitionVersion: checkpoint?.definitionVersion ?? null,
      lease: checkpoint?.lease ?? null,
      stepIndex: state.stepIndex,
      phase: state.phase,
      input: state.input as Record<string, any>,
      /** Accepted outputs, then the output awaiting its check. */
      outputs: (state.pending
        ? [...state.outputs.slice(0, state.stepIndex), state.pending.output]
        : state.outputs) as any[],
    };
  }

  it("binds the assistant's best tier to the strongest ranked ChatGPT account model, never the first catalog entry", async () => {
    const runtime = host.runtime;
    await host.shutdown();
    host.dispose();
    const clientOptions = vi.fn(async () => {
      throw new Error('stop before a provider call');
    });
    host = createCookbookHost({
      runtime,
      app: { cookbook, catalog },
      chatgpt: {
        status: async () => ({ signedIn: true, signingIn: false }),
        models: async () => [
          { id: 'small', label: 'Small', intelligenceRank: 1 },
          { id: 'strong', label: 'Strong', intelligenceRank: 3 },
        ],
        defaultModel: async () => 'strong',
        clientOptions,
        start: vi.fn(),
        cancel: vi.fn(),
        signOut: vi.fn(),
      } as never,
    });
    await host.init();
    expect(
      (
        await request(
          event('/api/connect-ai', 'POST', {
            action: 'select',
            engine: 'chatgpt',
          }),
          host.connectAi.POST,
        )
      ).status,
    ).toBe(200);
    const id = await thread();
    // The stub stops before a provider call: the route answers 503.
    const refused = await request(
      event(`/api/assistant/threads/${id}/messages`, 'POST', {
        content: 'Hello',
        clientRequestId: randomUUID(),
      }),
      host.assistant.handle,
    );
    expect(refused.status).toBe(503);
    expect(clientOptions).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'strong' }),
    );
  });

  it('resolves saved local Ollama settings for the real cookbook readiness route', async () => {
    const runtime = host.runtime;
    await host.shutdown();
    host.dispose();
    host = createCookbookHost({ runtime, cli, app: { cookbook, catalog } });
    await host.init();
    const route = '/api/connect-ai';
    const status = async () =>
      (await request(event(route), host.connectAi.GET)).json();
    const { actions } = createInferenceSettingsPage(host.inferenceSettings);
    const save = async (change: Record<string, string>) =>
      request(event('/settings/inference'), async (e) => {
        const form = new FormData();
        form.set('payload', JSON.stringify(change));
        const req = new Request(e.url, { method: 'POST', body: form });
        const result = await actions.saveDefaults({ ...e, request: req });
        expect(result).toMatchObject({ ok: true });
        return new Response();
      });

    await expect(status()).resolves.toMatchObject({ apiReady: false });
    const local = {
      mode: 'local',
      provider: 'ollama',
      baseUrl: 'http://127.0.0.1:11434',
      model: 'qwen3:4b',
    };
    await save(local);
    const shown = await status();
    expect(shown).toMatchObject({ apiReady: true, apiLocalProvider: 'ollama' });
    expect(shown.apiLocalRevision).toMatch(/^[a-f0-9]{64}$/);
    const selectApi = async (localRevision?: string) =>
      request(
        event(route, 'POST', {
          action: 'select',
          engine: 'api',
          localRevision,
        }),
        host.connectAi.POST,
      );
    expect((await selectApi()).status).toBe(409);
    await save({ ...local, model: 'qwen3:8b' });
    expect((await selectApi(shown.apiLocalRevision)).status).toBe(409);
    await expect(status()).resolves.toMatchObject({ engine: null });
    const current = await status();
    expect(current.apiLocalRevision).not.toEqual(shown.apiLocalRevision);
    const resolve = () =>
      withTenant({ tenantId, userId: owner.id }, () =>
        resolveInferenceTarget({
          className: 'AssistantRoute',
          tenantId,
          tier: 'great',
          base: {
            provider: 'openai',
            model: 'cloud-model',
            apiKey: 'fixture-key',
          },
        }),
      );

    // Interleave the other tab's save at the engine row's actual write.
    const originalQuery = db.query.bind(db);
    const write = vi.spyOn(db, 'query').mockImplementation(async (...args) => {
      if (args[0].includes('$.localRevision')) {
        write.mockRestore();
        // The app's own connection answers for this service without a saved key.
        vi.stubEnv('SMRT_AI_PROVIDER', 'openai');
        await save({ mode: 'byo', provider: 'openai', model: 'cloud-model' });
        vi.stubEnv('SMRT_AI_PROVIDER', undefined);
      }
      return originalQuery(...args);
    });
    expect((await selectApi(current.apiLocalRevision)).status).toBe(409);
    expect(await readCookbookEngineBinding(db, tenantId, owner.id)).toEqual({
      engine: 'api',
      localRevision: current.apiLocalRevision,
    });
    await expect(resolve()).rejects.toMatchObject({ reason: 'unconfigured' });

    await save(local);
    const repaired = await status();
    expect(repaired).toMatchObject({
      engine: null,
      configured: false,
      apiLocalProvider: 'ollama',
    });
    expect((await selectApi(repaired.apiLocalRevision)).status).toBe(200);
    await expect(status()).resolves.toMatchObject({
      apiReady: true,
      engine: 'api',
      configured: true,
    });
    expect((await resolve()).options).toMatchObject({
      provider: 'ollama',
      model: 'qwen3:4b',
    });

    await save({ ...local, baseUrl: 'http://localhost.evil.test:11434' });
    await expect(status()).resolves.not.toHaveProperty('apiLocalProvider');
    await expect(status()).resolves.toMatchObject({
      apiReady: false,
      engine: null,
      configured: false,
    });
    await expect(resolve()).rejects.toMatchObject({ reason: 'unconfigured' });
  });

  it('binds the managed download to a desktop owner session and changes engine only on verified use', async () => {
    const runtime = host.runtime;
    await host.shutdown();
    host.dispose();
    let authMethod = 'local-bootstrap';
    let sessionId = 'verified-owner-session';
    const local = await runtime.localRuntime();
    vi.spyOn(runtime, 'localRuntime').mockResolvedValue({
      ...local,
      restoreSession: vi.fn(async (token: string) => ({
        sessionId: `${token}-id`,
        user: owner,
        tenantId,
        authMethod,
        permissionCeiling: null,
      })),
    } as unknown as Awaited<ReturnType<typeof runtime.localRuntime>>);
    const availability: ManagedLocalInferenceAvailability = {
      target: { id: 'test-model', label: 'Test local model', kind: 'managed' },
      model: {
        revision: 'test-model-r1',
        license: {
          id: 'Apache-2.0',
          notice: 'https://example.invalid/license',
        },
        expectedBytes: 100,
      },
      readiness: { state: 'license-required' },
    };
    const complete = vi.fn(async () => ({ text: 'Local greeting' }));
    const replies: LocalChatReply[] = [];
    const localChat = vi.fn(
      async (_request: LocalChatRequest): Promise<LocalChatReply> =>
        replies.shift() ?? { text: 'Local greeting', toolCalls: [] },
    );
    const managedLocalModel = {
      status: async () => structuredClone(availability),
      acknowledgeLicense: vi.fn(async () => {}),
      install: vi.fn(async () => {
        availability.readiness = {
          state: 'installing',
          progress: { expectedBytes: 100, bytesWritten: 20 },
        };
        return structuredClone(availability);
      }),
      cancel: vi.fn(async () => {
        availability.readiness = { state: 'cancelled' };
        return true;
      }),
      activate: vi.fn(async () => structuredClone(availability)),
      selected: async (id: string, revision: string) =>
        availability.readiness.state === 'ready' &&
        id === availability.target.id &&
        revision === availability.model.revision
          ? {
              target: availability.target,
              status: async () => availability,
              complete,
              chat: localChat,
            }
          : null,
      unload: vi.fn(async (_keep?: string) => {}),
      stop: vi.fn(async () => {}),
    };
    host = createCookbookHost({
      runtime,
      cli,
      packageName: '@fixture/host-app',
      app: { cookbook, catalog },
      managedLocalModel,
      nativeRecipes: { providers: [], installed: [] },
    });
    await host.init();
    await request(event('/'), async (e) => json(await host.load(e)));
    permissions = [
      ...(
        await (
          await PermissionResolver.create({ db })
        ).resolvePermissions(owner.id, tenantId)
      ).permissions,
    ];
    const state = await createCookbookHostState(db, catalog, cookbook);
    await state.select(tenantId, owner.id, 'chatgpt');
    const route = '/api/connect-ai/managed-local-model';
    const desktopEvent = (
      path: string,
      method = 'GET',
      body?: unknown,
    ): RequestEvent => {
      const base = event(path, method, body);
      return {
        ...base,
        locals: { ...base.locals, sessionId: `${sessionId}-id` },
        getClientAddress: () => '127.0.0.1',
        cookies: { get: () => sessionId } as unknown as RequestEvent['cookies'],
      };
    };
    const get = async () => {
      const response = await request(
        desktopEvent(route),
        host.managedLocalModel.GET,
      );
      expect(response.status).toBe(200);
      return response.json();
    };
    const post = (action: string, offer: string, other: object = {}) =>
      request(
        desktopEvent(route, 'POST', {
          action,
          offer,
          targetId: availability.target.id,
          revision: availability.model.revision,
          ...other,
        }),
        host.managedLocalModel.POST,
      );

    const readyToDownload = await get();
    const license = { licenseId: 'Apache-2.0', acceptLicense: true };
    expect(await readCookbookEngineBinding(db, tenantId, owner.id)).toEqual({
      engine: 'chatgpt',
    });
    authMethod = 'password';
    expect(await get()).toMatchObject({
      blockedReason: 'desktop-required',
      selected: false,
    });
    expect(await get()).not.toHaveProperty('offer');
    expect(
      (await post('download', readyToDownload.offer, license)).status,
    ).toBe(403);
    authMethod = 'local-bootstrap';
    sessionId = 'new-owner-session';
    expect(
      (await post('download', readyToDownload.offer, license)).status,
    ).toBe(409);
    sessionId = 'verified-owner-session';
    expect(
      (
        await post('download', readyToDownload.offer, {
          ...license,
          revision: 'old',
        })
      ).status,
    ).toBe(409);
    expect(managedLocalModel.install).not.toHaveBeenCalled();
    const downloading = await post('download', readyToDownload.offer, license);
    expect(downloading.status).toBe(200);
    expect(
      managedLocalModel.acknowledgeLicense,
    ).toHaveBeenCalledExactlyOnceWith(
      'test-model',
      'test-model-r1',
      'Apache-2.0',
    );
    expect(await readCookbookEngineBinding(db, tenantId, owner.id)).toEqual({
      engine: 'chatgpt',
    });
    const downloadStatus = await downloading.json();
    expect(downloadStatus).toMatchObject({
      availability: { readiness: { state: 'installing' } },
      selected: false,
    });
    expect((await post('cancel', downloadStatus.offer)).status).toBe(200);
    const retryable = await get();
    expect((await post('download', retryable.offer, license)).status).toBe(200);
    expect(managedLocalModel.install).toHaveBeenCalledTimes(2);

    availability.readiness = { state: 'ready' };
    expect((await post('use', (await get()).offer)).status).toBe(200);
    expect(await readCookbookEngineBinding(db, tenantId, owner.id)).toEqual({
      engine: 'api',
      managedTarget: { id: 'test-model', revision: 'test-model-r1' },
    });
    expect(
      await (
        await request(desktopEvent('/api/connect-ai'), host.connectAi.GET)
      ).json(),
    ).toMatchObject({
      engine: null,
      configured: true,
      managedModelActive: true,
    });
    const id = await thread();
    const send = (content = 'Hello privately') =>
      request(
        desktopEvent(`/api/assistant/threads/${id}/messages`, 'POST', {
          content,
          clientRequestId: randomUUID(),
        }),
        host.assistant.handle,
      );
    const chat = await send();
    expect(chat.status).toBe(200);
    await chat.text();
    expect(complete).not.toHaveBeenCalled();
    expect(localChat).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ maxOutputTokens: 4096 }),
    );
    const offered = localChat.mock.calls[0][0];
    expect(offered.messages.at(-1)).toEqual({
      role: 'user',
      content: 'Hello privately',
    });
    // Everything its permissions allow; one held way to change the lists.
    expect(offered.tools.map(({ name }) => name).sort()).toEqual([
      'cookbook_apply',
      'cookbook_list_templates',
      'customers_create',
      'customers_delete',
      'customers_update',
      'documents_find',
      'documents_read',
      'lists_change',
      'lists_describe',
      'recipes_configure',
      'recipes_describe',
      'recipes_disable',
      'recipes_enable',
      'recipes_search',
      'records_find',
      'records_report',
      'waiting_list',
      'waiting_raise',
      'waiting_read',
    ]);

    // It looks up at once; every change waits for the owner.
    const customers = async () =>
      (await db.query('SELECT id, payment_terms FROM customers')).rows;
    const before = await customers();
    const call = (name: string, args: object) => ({
      text: '',
      toolCalls: [{ id: randomUUID(), name, arguments: JSON.stringify(args) }],
    });
    replies.push(
      call('customers_read', {}),
      call('customers_create', {
        profileId: owner.profileId,
        paymentTerms: 'Net 30',
      }),
    );
    const held = await (await send('Add Maple Cafe')).text();
    expect(held).toContain('approval_needed');
    expect(localChat.mock.calls.at(-1)?.[0].messages.at(-1)).toMatchObject({
      role: 'tool',
    });
    expect(await customers()).toEqual(before);
    const approvals = async () =>
      (
        await (
          await request(
            desktopEvent(`/api/assistant/threads/${id}/approvals`),
            host.assistant.handle,
          )
        ).json()
      ).approvals;
    const [waiting] = await approvals();
    expect(waiting).toMatchObject({
      status: 'pending',
      presentation: {
        summary: 'Add to Customers',
        details: [
          {
            label: 'Profile',
            value: `Unknown record (${owner.profileId})`,
          },
          { label: 'Payment terms', value: 'Net 30' },
        ],
      },
    });
    const decide = (
      approve: boolean,
      approval: { id: string; revision: string },
    ) =>
      request(
        desktopEvent(`/api/assistant/approvals/${approval.id}/decide`, 'POST', {
          approve,
          expectedRevision: approval.revision,
        }),
        host.assistant.handle,
      );
    expect(await (await decide(true, waiting)).json()).toMatchObject({
      approval: { status: 'succeeded' },
    });
    const added = (await customers()).filter(
      (row) => !before.some(({ id }) => id === row.id),
    );
    expect(added).toHaveLength(1);
    // An update and a removal wait too, even where removals in chat do not.
    await request(desktopEvent('/', 'POST', {}), async (e) => {
      const saved = await host.assistantSettings.read(e);
      await host.assistantSettings.write(e, {
        settings: { ...saved.settings, requireRemovalApproval: false },
        revision: saved.revision,
      });
      return new Response();
    });
    for (const [name, args] of [
      ['customers_update', { id: added[0].id, paymentTerms: 'Net 7' }],
      ['customers_delete', { id: added[0].id }],
    ] as const) {
      replies.push(call(name, args));
      expect(await (await send(name)).text()).toContain('approval_needed');
      const pending = (await approvals()).find(
        ({ status }: { status: string }) => status === 'pending',
      );
      expect((await decide(false, pending)).status).toBe(200);
    }
    expect((await customers()).filter(({ id }) => id === added[0].id)).toEqual(
      added,
    );
    // A new field waits too, names what it adds, and applies once approved.
    const describeCustomers = async () => {
      replies.push(call('lists_describe', { list: 'Customers' }));
      await (await send('What fields do customers have?')).text();
      return String(
        localChat.mock.calls.at(-1)?.[0].messages.at(-1)?.content ?? '',
      );
    };
    const addField = (field: string) =>
      call('lists_change', {
        action: 'add_field',
        list: 'customers',
        field,
        kind: 'choice',
        options: ['None', 'Nuts'],
      });
    const pendingChange = async () =>
      (await approvals()).filter(
        ({ status }: { status: string }) => status === 'pending',
      );
    replies.push(addField('Allergies'));
    expect(await (await send('Track allergies')).text()).toContain(
      'approval_needed',
    );
    expect(await describeCustomers()).not.toContain('Allergies');
    const [first] = await pendingChange();
    expect(first.presentation).toEqual({
      summary: 'Add Allergies to Customers.',
      details: [
        { label: 'List', value: 'Customers' },
        { label: 'Field', value: 'Allergies' },
        { label: 'Kind', value: 'Choice: None, Nuts' },
      ],
    });
    // Asked for while the first still waits: it was planned on the old app.
    replies.push(addField('Diet'));
    await (await send('And diet')).text();
    const second = (await pendingChange()).find(
      ({ id }: { id: string }) => id !== first.id,
    );
    expect(await (await decide(true, first)).json()).toMatchObject({
      approval: { status: 'succeeded' },
    });
    expect(await describeCustomers()).toContain('Allergies');
    await (await decide(true, second)).text();
    expect(
      (await approvals()).find(({ id }: { id: string }) => id === second.id),
    ).toMatchObject({ status: 'failed' });
    expect(await describeCustomers()).not.toContain('Diet');
    // Removing and undoing wait exactly once, and a denial changes nothing. A
    // removed field is hidden with its data kept.
    for (const [args, approve, hidden] of [
      [{ action: 'remove_field', field: 'Allergies' }, false, false],
      [{ action: 'hide_field', field: 'Allergies' }, true, true],
      [{ action: 'undo' }, true, false],
      [{ action: 'remove_field', field: 'Allergies' }, true, true],
    ] as const) {
      replies.push(call('lists_change', { list: 'Customers', ...args }));
      await (await send(args.action)).text();
      const waitingNow = await pendingChange();
      expect(waitingNow).toHaveLength(1);
      expect(await (await decide(approve, waitingNow[0])).json()).toMatchObject(
        {
          approval: { status: approve ? 'succeeded' : 'denied' },
        },
      );
      const { fields } = JSON.parse(await describeCustomers());
      expect(
        fields.find(({ name }: { name: string }) => name === 'Allergies'),
      ).toMatchObject(hidden ? { hidden: true } : { kind: 'choice' });
      expect(
        fields.some(
          (field: { name: string; hidden?: boolean }) =>
            field.name === 'Allergies' && !!field.hidden === hidden,
        ),
      ).toBe(true);
    }
    // A field linking to the owner's own list takes a record, not a name.
    const change = async (args: Record<string, unknown>) => {
      replies.push(call('lists_change', args));
      await (await send('Change my lists')).text();
      const [held] = await pendingChange();
      expect(await (await decide(true, held)).json()).toMatchObject({
        approval: { status: 'succeeded' },
      });
    };
    await change({ action: 'add_list', newName: 'hives' });
    await change({
      action: 'add_field',
      list: 'Customers',
      field: 'homeHive',
      kind: 'link',
      linkTo: 'hives',
    });
    permissions = [
      ...(
        await (
          await PermissionResolver.create({ db })
        ).resolvePermissions(owner.id, tenantId)
      ).permissions,
    ];
    const hiveId = await withTenant(
      { tenantId, userId: owner.id, permissions: new Set(permissions) },
      async () => {
        const hives = await ObjectRegistry.getCollection(
          '@fixture/host-app:Hives',
          { db },
        );
        const hive = await hives.create({ name: 'North Field', tenantId });
        await hive.save();
        return String(hive.id);
      },
    );
    const linkTo = async (homeHive: string) => {
      replies.push(
        call('customers_create', { profileId: owner.profileId, homeHive }),
      );
      await (await send('Add a customer with a hive')).text();
      return pendingChange();
    };
    expect(await linkTo('North Field')).toEqual([]);
    expect(
      String(localChat.mock.calls.at(-1)?.[0].messages.at(-1)?.content),
    ).toContain('links to a record in another list');
    const [linked] = await linkTo(hiveId);
    expect(linked.presentation.details).toContainEqual({
      label: 'Home hive',
      value: 'North Field',
    });
    await (await decide(false, linked)).text();
    // A name field the owner hides is not shown through a link either.
    await change({ action: 'hide_field', list: 'Hives', field: 'Name' });
    const [unnamed] = await linkTo(hiveId);
    expect(unnamed.presentation.details).toContainEqual({
      label: 'Home hive',
      value: `Unknown record (${hiveId})`,
    });
    await (await decide(false, unnamed)).text();
    // Undo reaches lists and fields only, not a change to the recipes.
    await withTenant({ tenantId, userId: owner.id }, async () => {
      const editor = await host.modelEditor(tenantId);
      if (!editor) throw new Error('No editor');
      const { cookbook: current, revision } = editor.snapshot();
      await editor.apply(
        { type: 'import', cookbook: { ...current, recipes: [] } },
        {
          actor: owner.id,
          tenantId,
          requestId: randomUUID(),
          expectedRevision: revision,
        },
      );
    });
    replies.push(call('lists_change', { action: 'undo' }));
    await (await send('Undo that')).text();
    expect(await pendingChange()).toEqual([]);
    expect(
      String(localChat.mock.calls.at(-1)?.[0].messages.at(-1)?.content),
    ).toContain('not to a list or field');
    // A question goes back to the model; the owner is not asked to approve it.
    replies.push(call('lists_change', { action: 'remove_list', list: 'Bees' }));
    await (await send('Remove bees')).text();
    expect(await pendingChange()).toEqual([]);
    // A tool it was not offered is refused, not run.
    replies.push(call('app_add_list', { name: 'Notes' }));
    await (await send('Add a list')).text();
    expect(localChat.mock.calls.at(-1)?.[0].messages.at(-1)).toMatchObject({
      role: 'tool',
      content: expect.stringContaining('not permitted'),
    });
    const workflow = await request(
      desktopEvent('/api/assistant/runs', 'POST', {
        threadId: id,
        content: 'Read my records',
      }),
      host.assistant.handle,
    );
    expect(workflow.status).toBe(202);
    // Its background steps reach the same model. An answer in prose is asked
    // for once more in the step's form, without tools.
    const steps = () => localChat.mock.calls.map(([asked]) => asked);
    await vi.waitFor(
      () => expect(steps().some(({ schema }) => schema)).toBe(true),
      { timeout: 20_000 },
    );
    const shaped = steps().find(({ schema }) => schema);
    expect(shaped?.tools).toEqual([]);
    expect(shaped?.schema).toMatchObject({ type: 'object' });
    await vi.waitFor(
      async () => {
        const status = await request(
          desktopEvent(`/api/assistant/runs?threadId=${id}`),
          host.assistant.handle,
        );
        expect(JSON.stringify(await status.json())).toMatch(
          /"status":"(failed|error|completed|cancelled)"/,
        );
      },
      { timeout: 20_000 },
    );
    // Choosing the downloaded model keeps it; any other choice frees it.
    const { unload } = managedLocalModel;
    expect(unload).toHaveBeenCalled();
    for (const [keep] of unload.mock.calls) expect(keep).toBe('test-model');
    const connect = async (body: object) =>
      expect(
        (
          await request(
            desktopEvent('/api/connect-ai', 'POST', body),
            host.connectAi.POST,
          )
        ).status,
      ).toBe(200);
    const stopUsing = async () => {
      const { selection } = await (
        await request(desktopEvent('/api/connect-ai'), host.connectAi.GET)
      ).json();
      await connect({ action: 'stop', selection });
    };
    unload.mockClear();
    let finish = (_reply: LocalChatReply) => {};
    const asked = localChat.mock.calls.length;
    localChat.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const answering = send();
    await vi.waitFor(() => expect(localChat).toHaveBeenCalledTimes(asked + 1));
    await stopUsing();
    expect(unload).toHaveBeenCalledExactlyOnceWith(undefined);
    finish({ text: 'The answer already asked for', toolCalls: [] });
    await expect((await answering).text()).resolves.toContain(
      'The answer already asked for',
    );
    expect((await send()).status).toBe(503);
    expect(localChat).toHaveBeenCalledTimes(asked + 1);
    expect((await post('use', (await get()).offer)).status).toBe(200);
    unload.mockClear();
    await connect({ action: 'select', engine: 'claude-code' });
    expect(unload).toHaveBeenCalledExactlyOnceWith(undefined);
    expect((await post('use', (await get()).offer)).status).toBe(200);
    // The control itself is only shut down with the app.
    expect(managedLocalModel.stop).not.toHaveBeenCalled();

    availability.readiness = { state: 'incompatible' };
    expect((await send()).status).toBe(503);
    expect(localChat).toHaveBeenCalledTimes(asked + 1);
    await state.select(tenantId, owner.id, 'chatgpt');
    expect(await readCookbookEngineBinding(db, tenantId, owner.id)).toEqual({
      engine: 'chatgpt',
    });
  }, 120_000);

  it("uses this Mac's built-in AI only by the owner's choice, within its limits, and never replaces it", async () => {
    const runtime = host.runtime;
    await host.shutdown();
    host.dispose();
    let authMethod = 'local-bootstrap';
    const local = await runtime.localRuntime();
    vi.spyOn(runtime, 'localRuntime').mockResolvedValue({
      ...local,
      restoreSession: vi.fn(async (token: string) => ({
        sessionId: `${token}-id`,
        user: owner,
        tenantId,
        authMethod,
        permissionCeiling: null,
      })),
    } as unknown as Awaited<ReturnType<typeof runtime.localRuntime>>);
    const target = {
      id: 'apple-foundation-models',
      label: 'Apple Foundation Models',
      kind: 'system' as const,
    };
    const ready: LocalInferenceReadiness = { state: 'ready' };
    const gone = (
      reason: LocalInferenceReadiness['reason'],
    ): LocalInferenceReadiness => ({ state: 'unavailable', reason });
    let readiness: () => Promise<LocalInferenceReadiness> = async () => ready;
    const complete = vi.fn<LocalTextProvider['complete']>(async () => ({
      text: 'Hello from this Mac',
    }));
    const network = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('Nothing may leave this computer');
    });
    host = createCookbookHost({
      runtime,
      cli,
      app: { cookbook, catalog },
      builtInModel: {
        target,
        status: async () => ({ target, readiness: await readiness() }),
        complete,
      },
      nativeRecipes: { providers: [], installed: [] },
    });
    await host.init();
    const state = await createCookbookHostState(db, catalog, cookbook);
    await state.select(tenantId, owner.id, 'claude-code');
    const binding = () => readCookbookEngineBinding(db, tenantId, owner.id);
    const route = '/api/connect-ai/built-in-model';
    const desktopEvent = (
      path: string,
      method = 'GET',
      body?: unknown,
      headers: Record<string, string> = {},
    ): RequestEvent => {
      const base = event(path, method, body);
      for (const [name, value] of Object.entries(headers))
        base.request.headers.set(name, value);
      return {
        ...base,
        getClientAddress: () => '127.0.0.1',
        cookies: {
          get: () => 'verified-owner-session',
        } as unknown as RequestEvent['cookies'],
      };
    };
    const read = async () =>
      (await request(desktopEvent(route), host.builtInModel.GET)).json();
    const use = (offer: string, headers = {}, other = {}) =>
      request(
        desktopEvent(
          route,
          'POST',
          {
            action: 'use',
            offer,
            targetId: target.id,
            revision: 'macos-system-1',
            ...other,
          },
          headers,
        ),
        host.builtInModel.POST,
      );
    const connection = async () =>
      (
        await request(desktopEvent('/api/connect-ai'), host.connectAi.GET)
      ).json();
    const page = async () => {
      let data: Awaited<ReturnType<typeof host.load>> | undefined;
      await request(desktopEvent('/'), async (e) => {
        data = await host.load(e as never);
        return new Response();
      });
      return data?.assistantIntroduction;
    };

    // Each state comes from the helper; none but ready carries an offer.
    for (const reason of [
      'apple-intelligence-disabled',
      'model-not-ready',
      'unsupported-hardware',
    ] as const) {
      readiness = async () => gone(reason);
      const off = await read();
      expect(off.availability.readiness).toEqual(
        gone(
          reason === 'unsupported-hardware' ? 'runtime-unavailable' : reason,
        ),
      );
      expect(off).not.toHaveProperty('offer');
    }
    readiness = async () => {
      throw new Error('private crash');
    };
    expect(JSON.stringify(await read())).toContain('runtime-unavailable');
    readiness = async () => ready;

    // Looking changes nothing; only the owner's own desktop session may choose.
    const { offer } = await read();
    expect(await binding()).toEqual({ engine: 'claude-code' });
    expect((await use(offer, { origin: 'http://evil.test' })).status).toBe(403);
    expect(
      (
        await use(offer, {
          authorization: 'Bearer owner-token-fixture-123456789',
        })
      ).status,
    ).toBe(403);
    authMethod = 'password';
    expect(await read()).toMatchObject({ blockedReason: 'desktop-required' });
    expect((await use(offer)).status).toBe(403);
    authMethod = 'local-bootstrap';
    expect((await use(offer, {}, { revision: 'macos-system-0' })).status).toBe(
      409,
    );
    expect((await use(offer, {}, { targetId: 'other' })).status).toBe(409);
    // The download route cannot select it either.
    expect(
      (
        await request(
          desktopEvent('/api/connect-ai/managed-local-model', 'POST', {
            action: 'use',
            offer,
            targetId: target.id,
            revision: 'macos-system-1',
          }),
          host.managedLocalModel.POST,
        )
      ).status,
    ).toBe(409);
    const { body: listed } = await mcp();
    expect(JSON.stringify(listed)).not.toMatch(/built.?in.?model|apple/i);
    expect(await binding()).toEqual({ engine: 'claude-code' });

    const chosen = await use(offer);
    expect(chosen.status).toBe(200);
    expect(await chosen.json()).toMatchObject({ selected: true });
    const pinned = {
      engine: 'api',
      managedTarget: { id: target.id, revision: 'macos-system-1' },
    };
    expect(await binding()).toEqual(pinned);
    expect((await use(offer)).status).toBe(409);
    expect(await connection()).toMatchObject({
      engine: null,
      configured: true,
      managedModelActive: true,
      builtInModelActive: true,
    });
    expect(await page()).toMatchObject({ configured: true, textOnly: true });

    const send = async (id: string, content: string) => {
      const reply = await request(
        desktopEvent(`/api/assistant/threads/${id}/messages`, 'POST', {
          content,
          clientRequestId: randomUUID(),
        }),
        host.assistant.handle,
      );
      return { status: reply.status, text: await reply.text() };
    };
    const id = await thread();
    expect((await send(id, 'What is VAT?')).text).toContain(
      'Hello from this Mac',
    );
    expect(complete).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        prompt: 'What is VAT?',
        system: expect.stringContaining('no app tools'),
        maxOutputTokens: 512,
      }),
    );
    const workflow = await request(
      desktopEvent('/api/assistant/runs', 'POST', {
        threadId: id,
        content: 'Add a list',
      }),
      host.assistant.handle,
    );
    expect(workflow.status).toBe(409);
    expect((await workflow.json()).message).toContain(
      "can't make changes in the app",
    );

    // Too long is said, never cut: one long message, then a long history.
    const retried = await thread();
    expect((await send(retried, 'x'.repeat(8_200))).text).toContain(
      'That message is too long',
    );
    // The shorter one it asks for works in the same conversation.
    expect((await send(retried, 'Hello')).text).toContain(
      'Hello from this Mac',
    );
    expect(complete).toHaveBeenLastCalledWith(
      expect.objectContaining({ prompt: 'Hello' }),
    );
    const long = await thread();
    expect((await send(long, 'y'.repeat(4_500))).text).toContain('Hello from');
    expect((await send(long, 'z'.repeat(4_500))).text).toContain(
      'This conversation is now too long',
    );
    expect(complete).toHaveBeenCalledTimes(3);
    for (const [code, words] of [
      ['os-refusal', "can't answer that"],
      ['timeout', "didn't finish its answer"],
      ['runtime-unavailable', "isn't available right now"],
    ]) {
      complete.mockRejectedValueOnce(
        Object.assign(new Error('private detail'), { code }),
      );
      const failed = await send(await thread(), 'Hello');
      expect(failed.text).toContain(words);
      expect(failed.text).not.toContain('private detail');
    }

    // Gone: the choice stays, the words are plain, and nothing else answers,
    // not even a cloud model this app has a key for.
    await expect(
      withTenant({ tenantId, userId: owner.id }, () =>
        resolveInferenceTarget({
          className: 'AssistantRoute',
          tenantId,
          tier: 'great',
          base: {
            provider: 'openai',
            model: 'cloud-model',
            apiKey: 'fixture-key',
          },
        }),
      ),
    ).rejects.toMatchObject({ reason: 'unconfigured' });
    const calls = complete.mock.calls.length;
    for (const [reason, words] of [
      ['apple-intelligence-disabled', 'Turn on Apple Intelligence'],
      ['model-not-ready', 'still getting its built-in AI ready'],
      ['runtime-unavailable', "isn't available right now"],
    ] as const) {
      readiness = async () => gone(reason);
      const refused = await send(await thread(), 'Hello');
      expect(refused.status).toBe(503);
      expect(JSON.parse(refused.text)).toEqual({
        error: expect.stringContaining(words),
        code: 'built_in_ai_unavailable',
      });
    }
    expect(await connection()).toMatchObject({
      configured: false,
      builtInModelActive: false,
    });
    expect(await page()).toMatchObject({
      configured: false,
      unavailable: 'built-in',
    });
    expect(await binding()).toEqual(pinned);
    expect(complete).toHaveBeenCalledTimes(calls);

    // A helper that hangs holds up no page and no other request for long.
    let answer: (value: LocalInferenceReadiness) => void = () => {};
    const hung = new Promise<LocalInferenceReadiness>((resolve) => {
      answer = resolve;
    });
    readiness = () => hung;
    await page();
    const settled = await Promise.race([
      page().then(() => 'page'),
      new Promise((resolve) => setTimeout(resolve, 1_500, 'late')),
    ]);
    expect(settled).toBe('page');
    expect(await read()).not.toHaveProperty('offer');
    readiness = async () => ready;
    answer(ready);
    await vi.waitFor(async () =>
      expect(await page()).toMatchObject({ configured: true }),
    );

    // "Stop using this" is the owner's own act, on the choice they were shown.
    const { selection } = await connection();
    const stop = (value: string, headers = {}) =>
      request(
        desktopEvent(
          '/api/connect-ai',
          'POST',
          { action: 'stop', selection: value },
          headers,
        ),
        host.connectAi.POST,
      );
    expect((await stop(selection, { origin: 'http://evil.test' })).status).toBe(
      403,
    );
    expect(
      (
        await stop(selection, {
          authorization: 'Bearer owner-token-fixture-123456789',
        })
      ).status,
    ).toBe(403);
    expect((await stop('0'.repeat(64))).status).toBe(409);
    expect(await binding()).toEqual(pinned);
    const asked = complete.mock.calls.length;
    expect((await stop(selection)).status).toBe(200);
    expect(await binding()).toEqual({ engine: null, stopped: true });
    const off = await connection();
    expect(off).toMatchObject({ engine: null, configured: false });
    for (const key of ['selection', 'managedModelActive', 'builtInModelActive'])
      expect(off).not.toHaveProperty(key);
    const pane = await page();
    expect(pane).toMatchObject({ configured: false });
    expect(pane).not.toHaveProperty('textOnly');
    expect(pane).not.toHaveProperty('unavailable');
    expect((await send(await thread(), 'Hello')).status).toBe(503);
    expect(complete).toHaveBeenCalledTimes(asked);
    // Still offered, and choosing it again works.
    const again = await read();
    expect(again).toMatchObject({ selected: false });
    expect((await use(again.offer)).status).toBe(200);
    expect(await binding()).toEqual(pinned);

    // Switching back is the ordinary choice, and leaves nothing pinned.
    const back = await request(
      desktopEvent('/api/connect-ai', 'POST', {
        action: 'select',
        engine: 'claude-code',
      }),
      host.connectAi.POST,
    );
    expect(back.status).toBe(200);
    expect(await binding()).toEqual({ engine: 'claude-code' });
    expect(await read()).toMatchObject({ selected: false });
    expect(await connection()).not.toHaveProperty('builtInModelActive');
    expect(network).not.toHaveBeenCalled();
    network.mockRestore();
  });

  it('loads the owner assistant settings, rejects stale saves and resets to all on', async () => {
    await request(event('/settings/inference'), async (e) => {
      const before = await host.assistantSettings.read(e);
      expect(before.settings).toEqual({});
      expect(before.editable).toBe(true);
      const settings = { escalateToWorkflow: false, previewBeforeApply: false };
      expect(
        (
          await host.assistantSettings.write(e, {
            settings,
            revision: before.revision,
          })
        ).ok,
      ).toBe(true);
      const saved = await host.assistantSettings.read(e);
      expect(saved.settings).toEqual(settings);
      const { actions } = createInferenceSettingsPage(
        host.inferenceSettings,
        host.assistantSettings,
      );
      for (const [name, payload] of [
        ['saveAssistant', { settings: {}, revision: before.revision }],
        ['resetAssistant', { revision: before.revision }],
      ] as const) {
        const form = new FormData();
        form.set('payload', JSON.stringify(payload));
        const request = new Request(e.url, { method: 'POST', body: form });
        expect(await actions[name]({ ...e, request })).toMatchObject({
          status: 409,
          data: {
            error: 'The change was refused.',
            errorPresentation: {
              key: 'template_sveltekit.inference_settings_page.the_change_was_refused',
              variables: {},
            },
          },
        });
        expect(await host.assistantSettings.read(e)).toEqual(saved);
      }
      expect((await host.assistantSettings.reset(e, saved.revision)).ok).toBe(
        true,
      );
      expect((await host.assistantSettings.read(e)).settings).toEqual({});
      return new Response();
    });
  });

  it('steps a refused model down the tier binding order only within its exact memo scope', async () => {
    const state = await createCookbookHostState(db, catalog, cookbook);
    expect(
      (
        await request(
          event('/api/connect-ai', 'POST', {
            action: 'select',
            engine: 'claude-code',
          }),
          host.connectAi.POST,
        )
      ).status,
    ).toBe(200);
    const version = (await cli.cliStatus('claude-code')).version ?? 'unknown';
    const generation = await state.engineGeneration(tenantId, owner.id);
    const connection = `${version}:${generation}`;
    const store = state.fallbackStore(tenantId);
    // Memos of another scope never apply.
    await store.write(
      owner.id,
      'claude-code',
      'fable',
      `other:${generation}`,
      'opus',
    );
    await store.write(
      owner.id,
      'claude-code',
      'fable',
      `${version}:other`,
      'opus',
    );
    await store.write(randomUUID(), 'claude-code', 'fable', connection, 'opus');
    await state
      .fallbackStore(randomUUID())
      .write(owner.id, 'claude-code', 'fable', connection, 'opus');
    const path = join(stateDirectory, 'bin', 'claude');
    const binary = await readFile(path, 'utf8');
    await writeFile(
      path,
      binary.replace(
        "if (head === 'say') {",
        "if (head === 'selected-model') { say(argv[argv.indexOf('--model') + 1]); } else if (head === 'say') {",
      ),
      { mode: 0o700 },
    );
    response = () => {
      throw new Error('API fallback is forbidden');
    };
    const first = await turn(await thread(), 'selected-model');
    // No memo: the best tier of Claude Code's default binding answers.
    expect(first.find((value) => value.type === 'done')).toMatchObject({
      message: { content: 'fable' },
    });
    await store.write(owner.id, 'claude-code', 'fable', connection, 'opus');
    issued.length = 0;
    const actual = await turn(await thread(), 'selected-model');
    expect(actual.find((value) => value.type === 'done')).toMatchObject({
      message: { content: 'opus' },
    });
    expect(issued).toHaveLength(1);
    expect(revoked).toContain(issued[0].holder);
  });

  it('admits a durable design proposal before a structural tool executes', async () => {
    await durableWorkflowHost();
    await request(event('/api/onboarding'), host.onboarding);
    await db.query(
      `UPDATE _smrt_cookbook_onboarding SET state = ? WHERE tenant_id = ? AND user_id = ?`,
      JSON.stringify({
        step: 'done',
        completed: true,
        rerunning: false,
        selected: null,
        approvalId: null,
        preview: null,
      }),
      tenantId,
      owner.id,
    );
    const id = await thread();
    const privateReasoning =
      '@happyvertical/smrt-commerce:Customer app.addField expectedRevision 2 cookbook';
    response = (messages) =>
      messages.some((m) => m.content.includes('Workflow step '))
        ? {
            content: JSON.stringify({
              summary: privateReasoning,
              personSummary: privateReasoning,
              checks: ['Recipe exists'],
              ready: true,
              operations: [
                {
                  tool: 'recipes.enable',
                  args: { id: 'host.memos', expectedRevision: 0 },
                },
              ],
            }),
            finishReason: 'stop',
          }
        : tool('recipes.enable', { id: 'host.memos', expectedRevision: 0 });
    const events = await turn(id, 'Enable memos');
    const done = events.find((e) => e.type === 'done');
    expect(done?.runId).toBeTruthy();
    expect((await host.cookbookApp(tenantId)).cookbook.recipes).not.toContain(
      'host.memos',
    );
    await vi.waitFor(
      async () => {
        const response = await chat(`runs?threadId=${id}`, undefined, 'GET');
        expect(response.status).toBe(200);
        const body = await response.json();
        expect(body.run.runId).toBe(done?.runId);
        expect(['done', 'waiting-approval']).toContain(body.run.status);
        expect(body.run.note).toBe('Your changes are ready for your review.');
        expect(
          /smrt-commerce|app\.addField|expectedRevision|cookbook/.test(
            JSON.stringify(body),
          ),
        ).toBe(false);
      },
      { timeout: 15000 },
    );
    expect((await host.cookbookApp(tenantId)).cookbook.recipes).not.toContain(
      'host.memos',
    );
    const raw = await workflowState(done?.runId as string);
    expect(raw.outputs).toHaveLength(3);
    for (const output of raw.outputs) {
      expect(output.summary).toBe(privateReasoning);
      expect(output.personSummary).toBe(privateReasoning);
    }
    const reloaded = await chat(`threads/${id}/messages`, undefined, 'GET');
    expect(reloaded.status).toBe(200);
    expect(
      /smrt-commerce|app\.addField|expectedRevision|cookbook/.test(
        JSON.stringify(await reloaded.json()),
      ),
    ).toBe(false);
    expect(
      /smrt-commerce|app\.addField|expectedRevision|cookbook/.test(
        JSON.stringify(events),
      ),
    ).toBe(false);
  });

  it('admits a direct owner design request with concrete structural schemas and read-only model tools', async () => {
    const runtime = host.runtime;
    await host.shutdown();
    host.dispose();
    const calls: Array<{
      messages: Array<{ role: string; content: string }>;
      options: { tools?: Array<{ function: { name: string } }> };
    }> = [];
    host = createCookbookHost({
      runtime,
      packageName: '@fixture/host-app',
      app: { cookbook, catalog },
      workflowBudget: { steps: 3 },
      assistant: {
        ai: {
          chat: async (messages: never, options: never) => {
            calls.push({ messages, options });
            return {
              content: JSON.stringify({
                summary: 'Add Birthday to Customers.',
                personSummary: 'I’m checking the requested changes.',
                checks: ['Customers exists.'],
                ready: true,
                operations: [
                  {
                    tool: 'app.addField',
                    args: {
                      list: 'Customers',
                      label: 'Birthday',
                      kind: 'date',
                      expectedRevision: 0,
                    },
                  },
                ],
              }),
              finishReason: 'stop',
            };
          },
        } as never,
      },
    });
    await host.init();
    await request(event('/'), async (e) => json(await host.load(e)));
    permissions = [
      ...(
        await (
          await PermissionResolver.create({ db })
        ).resolvePermissions(owner.id, tenantId)
      ).permissions,
    ];
    const id = await thread();
    const admitted = await chat('runs', {
      threadId: id,
      content: 'Add a birthday field to Customers.',
    });
    expect(admitted.status).toBe(202);
    const runId = (await admitted.json()).run.runId;
    await vi.waitFor(
      async () => {
        const state = await workflowState(runId);
        expect(state.status).toBe('waiting-approval');
        expect(state.definitionVersion).toBe('1/steps-3');
        expect(state.outputs[2].operations[0].tool).toBe('app.addField');
      },
      { timeout: 15000 },
    );
    expect(calls).toHaveLength(3);
    for (const call of calls) {
      expect(JSON.stringify(call.messages)).toContain('app.addField');
      expect(
        call.options.tools?.some(
          (tool) => tool.function.name === 'app_add_field',
        ),
      ).not.toBe(true);
    }
    const history = await mcp('tools/call', {
      name: 'app_history',
      arguments: {},
    });
    expect(history.body.result.structuredContent.changes).toEqual([]);
    const pending = await chat(`threads/${id}/approvals`, undefined, 'GET');
    expect(pending.status).toBe(200);
    const approvals = (await pending.json()).approvals;
    expect(approvals).toHaveLength(1);
    const before = await workflowState(runId);
    const decision = await chat(`approvals/${approvals[0].id}/decide`, {
      approve: true,
    });
    expect(decision.status).toBe(200);
    expect((await decision.json()).approval.status).toBe('succeeded');
    await vi.waitFor(
      async () => expect((await workflowState(runId)).status).toBe('done'),
      { timeout: 15000 },
    );
    const done = await workflowState(runId);
    expect(done.outputs).toEqual(before.outputs);
    // The approval re-ran only the check: no further model call or usage.
    expect(done.tokens).toBe(before.tokens);
    expect(done.calls).toBe(3);
    expect(calls).toHaveLength(3);
    const applied = await mcp('tools/call', {
      name: 'app_history',
      arguments: {},
    });
    expect(applied.body.result.structuredContent.changes).toHaveLength(1);
    expect(done.input.results).toHaveLength(1);
    const historyResponse = await request(event('/api/history'), host.history);
    expect(historyResponse.status).toBe(200);
    const visibleHistory = await historyResponse.json();
    expect(visibleHistory.entries).toEqual([
      {
        id: '1',
        action: expect.stringContaining('Birthday'),
        resourceType: 'Your app',
        resourceId: 'Changes',
        actorLabel: 'You',
      },
    ]);
    expect(JSON.stringify(visibleHistory)).not.toContain('before');
    expect(JSON.stringify(visibleHistory)).not.toContain('timestamp');
  });

  it('rejects forged direct design authority, foreign threads and cross-origin admission before any model call', async () => {
    const calls = vi.fn();
    response = calls;
    const id = await thread();
    for (const key of [
      'profile',
      'execution',
      'budget',
      'fixedPasses',
      'listCatalog',
      'expanded',
      'engine',
      'actionKey',
      'actionId',
      'runId',
      'workflowAction',
      'approvalId',
      'ownerId',
      'userId',
      'tenantId',
    ]) {
      expect(
        (
          await chat('runs', {
            threadId: id,
            content: 'Review Customers.',
            [key]: 'forged',
          })
        ).status,
      ).toBe(400);
    }
    expect(
      (
        await chat('runs', {
          threadId: randomUUID(),
          content: 'Review Customers.',
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await chat('runs', {
          threadId: id,
          content: 'x'.repeat(140_000),
        })
      ).status,
    ).toBe(413);
    const crossOrigin = event('/api/assistant/runs', 'POST', {
      threadId: id,
      content: 'Review Customers.',
    });
    crossOrigin.request.headers.set('origin', 'https://other.invalid');
    expect((await request(crossOrigin, host.assistant.handle)).status).toBe(
      403,
    );
    expect(
      (
        await request(
          event(
            '/api/assistant/runs',
            'POST',
            { threadId: id, content: 'Review Customers.' },
            false,
          ),
          host.assistant.handle,
        )
      ).status,
    ).toBe(403);
    expect(calls).not.toHaveBeenCalled();
    expect(
      (await db.query('SELECT run_id FROM _smrt_ai_run_checkpoints')).rows,
    ).toHaveLength(0);
  });
  it('replaces unsafe canonical business captions separately from private design reasoning', async () => {
    await durableWorkflowHost();
    const id = await thread();
    let label = 'Tenant Id';
    response = () => ({
      content: JSON.stringify({
        summary: 'Private implementation reasoning.',
        personSummary: 'Private presentation suggestion.',
        checks: ['Customers exists.'],
        ready: true,
        operations: [
          {
            tool: 'app.addField',
            args: {
              list: 'Customers',
              label,
              kind: 'text',
              expectedRevision: 0,
            },
          },
        ],
      }),
      finishReason: 'stop',
    });
    const refused = await chat('runs', {
      threadId: id,
      content: 'Add a Tenant Id field',
    });
    expect(refused.status).toBe(202);
    const refusedId = (await refused.json()).run.runId;
    await vi.waitFor(
      async () =>
        expect((await workflowState(refusedId)).status).toBe('failed'),
      { timeout: 15000 },
    );
    // The real core refuses this reserved existing field before a hold exists.
    expect(
      checkpointFault.errors.some((error) => error.includes('already used')),
    ).toBe(true);
    expect(
      (await (await chat(`threads/${id}/approvals`, undefined, 'GET')).json())
        .approvals,
    ).toEqual([]);
    label = 'Birthday';
    const admitted = await chat('runs', {
      threadId: id,
      content: 'Add a birthday field',
    });
    expect(admitted.status).toBe(202);
    const runId = (await admitted.json()).run.runId;
    await vi.waitFor(
      async () =>
        expect((await workflowState(runId)).status).toBe('waiting-approval'),
      { timeout: 15000 },
    );
    const pending = (
      await (await chat(`threads/${id}/approvals`, undefined, 'GET')).json()
    ).approvals;
    expect(pending).toHaveLength(1);
    expect(pending[0].summary).toContain('Birthday');
    expect(pending[0].summary).toContain('Customers');
    const authority = new OwnerApprovalAuthority(
      await createSqliteOwnerApprovalStore(db),
      async () => true,
    );
    const held = (await authority.get(tenantId, pending[0].id))!;
    expect(held).toMatchObject({
      tool: 'app.addField',
      args: { label: 'Birthday' },
      status: 'pending',
    });
    // Presentation-only records use the real canonical hold envelope. No decision
    // or execution is made on these deliberately unsafe historical captions.
    for (const caption of [
      'Tenant Id',
      'Profile Id',
      'app.addField',
      'CustomerClass',
      '@happyvertical/smrt-commerce:Customer',
    ]) {
      const saved = await authority.request({
        tenantId,
        requestedBy: owner.id,
        tool: held.tool,
        callId: randomUUID(),
        args: held.args,
        summary: `Added ${caption} to Customers.`,
        context: held.context,
        continuation: held.continuation,
      });
      const { approvals } = await (
        await chat(`threads/${id}/approvals`, undefined, 'GET')
      ).json();
      const projected = approvals.filter(
        (approval: { id: string }) => approval.id === saved.id,
      );
      expect(projected).toHaveLength(1);
      expect(projected[0]).toMatchObject({
        tool: 'change',
        summary: 'Review this change',
        status: 'pending',
      });
      expect((await authority.get(tenantId, saved.id))?.summary).toBe(
        `Added ${caption} to Customers.`,
      );
    }
    const history = await request(event('/api/history'), host.history);
    expect((await history.json()).entries).toEqual([]);
  });

  it('presents prospective canonical app, recipe and template captions without changing the ledger', async () => {
    await durableWorkflowHost();
    const id = await thread();
    const user = await (await UserCollection.create({ db })).get({
      id: owner.id,
    });
    const authority = new OwnerApprovalAuthority(
      await createSqliteOwnerApprovalStore(db),
      async () => true,
    );
    // Projection-only requests exercise canonical records without inventing
    // successful effects. Real execution and history are checked below in Stop.
    for (const item of [
      {
        tool: 'app.addField',
        args: {},
        summary: 'Added Visit note to Customers.',
        expected: 'Add Visit note to Customers.',
      },
      {
        tool: 'app.renameField',
        args: {},
        summary: 'Renamed Note to Visit note.',
        expected: 'Rename Note to Visit note.',
      },
      {
        tool: 'app.removeField',
        args: {},
        summary: 'Removed Size from Loaner mats and kept its data.',
        expected: 'Remove Size from Loaner mats and keep its data.',
      },
      {
        tool: 'app.hideField',
        args: {},
        summary: 'Hid Email in Customers.',
        expected: 'Hide Email in Customers.',
      },
      {
        tool: 'app.showField',
        args: {},
        summary: 'Showed Email in Customers.',
        expected: 'Show Email in Customers.',
      },
      {
        tool: 'app.undo',
        args: {},
        summary: 'Undid change 2: Added hidden implementation details.',
        expected: 'Reverse the last structure change',
      },
      {
        tool: 'recipes.configure',
        args: { id: 'host.memos' },
        summary: 'Configured Memos.',
        expected: 'Configure Memos.',
      },
      {
        tool: 'recipes.enable',
        args: { id: 'host.memos' },
        summary: 'Internal receipt @fixture/host:Memos',
        expected: 'Enable Memos.',
      },
      {
        tool: 'recipes.disable',
        args: { id: 'host.customers' },
        summary: 'Internal receipt @fixture/host:Customer',
        expected: 'Disable Customers.',
      },
      {
        tool: 'cookbook.apply',
        args: { id: 'mechanic' },
        summary: 'Use Mechanic.',
        expected: 'Use Mechanic.',
      },
    ]) {
      const saved = await authority.request({
        tenantId,
        requestedBy: owner.id,
        tool: item.tool,
        args: item.args,
        summary: item.summary,
        callId: randomUUID(),
        context: {
          threadId: id,
          principal: { userId: owner.id, tenantId, profileId: user!.profileId },
        },
        continuation: {
          executor: 'cookbook',
          consumption: 'executor',
          principal: {
            id: owner.id,
            tenantId,
            permissions: [...permissions],
            allowedTools: [item.tool],
          },
        },
      });
      const { approvals } = await (
        await chat(`threads/${id}/approvals`, undefined, 'GET')
      ).json();
      const card = approvals.find(
        (record: { id: string }) => record.id === saved.id,
      );
      expect(card).toMatchObject({
        status: 'pending',
        summary: item.expected,
        presentation: { summary: item.expected },
      });
      expect((await authority.get(tenantId, saved.id))?.summary).toBe(
        item.summary,
      );
    }
    expect(
      (await (await request(event('/api/history'), host.history)).json())
        .entries,
    ).toEqual([]);
  });

  it('keeps structure history owner-scoped and permission-bound without leaking change documents', async () => {
    await durableWorkflowHost();
    const own = await request(event('/api/history'), host.history);
    expect(own.status).toBe(200);
    expect(await own.json()).toEqual({ revision: 0, entries: [] });
    expect(
      (
        await request(
          event('/api/history', 'GET', undefined, false),
          host.history,
        )
      ).status,
    ).toBe(403);
    const foreign = event('/api/history');
    (foreign.locals as { tenantId: string }).tenantId = randomUUID();
    expect((await request(foreign, host.history)).status).toBe(403);
    const withoutPermission = event('/api/history');
    (withoutPermission.locals as { permissions: string[] }).permissions = [];
    expect((await request(withoutPermission, host.history)).status).toBe(403);
    expect(
      (await request(event('/api/history', 'POST', {}), host.history)).status,
    ).toBe(405);
    const editor = (await withTenant({ tenantId, userId: owner.id }, () =>
      host.modelEditor(tenantId),
    ))!;
    await withTenant({ tenantId, userId: owner.id }, async () => {
      await editor.apply(
        {
          type: 'add_field',
          model: CUSTOMER,
          name: 'extraNote',
          field: { type: 'text' },
          label: 'Extra note',
          summary: 'Added Tenant Id to Customers.',
        },
        {
          actor: owner.id,
          tenantId,
          requestId: randomUUID(),
          expectedRevision: editor.snapshot().revision,
        },
      );
      return new Response();
    });
    expect(JSON.parse((await editor.history())[0].command).summary).toBe(
      'Added Tenant Id to Customers.',
    );
    const safeHistory = await (
      await request(event('/api/history'), host.history)
    ).json();
    expect(safeHistory.entries).toEqual([
      {
        id: '1',
        action: 'Changed your app',
        resourceType: 'Your app',
        resourceId: 'Changes',
        actorLabel: 'You',
      },
    ]);
  });
});

it('exposes tenant-bound historical reads through cookbook HTTP and MCP (#5055)', async () => {
  expect(permissions).toContain('inference.customize');
  const response = await request(
    event('/api/inference/history', 'POST', { promptKey: 'history.fixture' }),
    async () => new Response(null, { status: 404 }),
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ tenantId, hashes: [] });
  const listed = (await mcp()).body.result.tools;
  expect(
    listed.some(
      (tool: { name: string }) => tool.name === 'inference_prompt_history',
    ),
  ).toBe(true);
  const read = await mcp('tools/call', {
    name: 'inference_prompt_history',
    arguments: { promptKey: 'history.fixture' },
  });
  expect(read.body.result.structuredContent).toMatchObject({
    tenantId,
    hashes: [],
  });
  const forged = await mcp('tools/call', {
    name: 'inference_prompt_history',
    arguments: { promptKey: 'history.fixture', allowCrossTenant: true },
  });
  expect(forged.body.result.isError).toBe(true);
  const denied = event('/api/inference/history', 'POST', {
    promptKey: 'history.fixture',
  });
  (denied.locals as { permissions: string[] }).permissions = [];
  const refusal = await request(
    denied,
    async () => new Response(null, { status: 404 }),
  );
  expect(refusal.status).toBe(403);
});
