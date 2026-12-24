import { randomUUID } from 'node:crypto';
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
  crossPackageRef,
  field,
  linkedWritePermissions,
  ObjectRegistry,
  readAiRunCheckpoint,
  resolveInferenceTarget,
  SmrtCollection,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import { APIGenerator } from '@happyvertical/smrt-core/generators/rest';
import { isRuntimeModelEnabled } from '@happyvertical/smrt-core/runtime-exposure';
import {
  getTestDatabase,
  snapshotObjectRegistryState,
} from '@happyvertical/smrt-core/testing';
import { LLAMA_MODEL_CATALOG } from '@happyvertical/smrt-desktop/local-llama';
import { createAgentCliService } from '@happyvertical/smrt-inference/server';
import { LanguagesSettingsRecipe } from '@happyvertical/smrt-languages';
import { languageSettingsRecipeSurface } from '@happyvertical/smrt-languages/switching';
import { ProfileTypeCollection } from '@happyvertical/smrt-profiles';
import { buildCookbookShell } from '@happyvertical/smrt-svelte/cookbook/server';
import { applyShellLayout } from '@happyvertical/smrt-svelte/workspace/layout';
import {
  disableTenancy,
  enableTenancy,
  TenantScoped,
  tenantId as tenantField,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { Cookbook } from '@happyvertical/smrt-types';
import {
  DEFAULT_ROLE_PERMISSION_PATTERNS,
  MembershipCollection,
  MembershipStatus,
  PermissionCollection,
  PermissionResolver,
  RoleCollection,
  RolePermissionCollection,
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
  MEMO,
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

/** Its name makes every change to it wait for the owner; it writes its contact. */
@TenantScoped({ mode: 'optional' })
@smrt({
  packageName: '@fixture/host',
  tableName: 'host_drop_offs',
  collection: 'host_drop_offs',
  writeThrough: { profileId: { fields: ['name'] } },
  mcp: { include: ['list', 'get', 'update'] },
})
class HostDropOff extends SmrtObject {
  @tenantField({ nullable: true }) tenantId: string | null = null;
  @crossPackageRef(PROFILE) profileId: string | null = null;
  @field() note = '';
}
const DROP_OFF = '@fixture/host:HostDropOff';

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
          sessionId: 'verified-owner-session',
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

describe('local cookbook host composition (SQLite, fake model, no providers)', () => {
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
  it('continues a native cookbook disable without a thread or double consumption', async () => {
    const disableName = (await mcp()).body.result.tools.find(
      (t: { name: string }) => t.name.endsWith('recipes_disable'),
    )?.name;
    expect(disableName).toBeTruthy();
    const held = await mcp('tools/call', {
      name: disableName,
      arguments: { id: 'host.customers', expectedRevision: 0 },
    });
    expect(held.body.result, JSON.stringify(held.body)).toBeTruthy();
    const pending = JSON.parse(held.body.result.content[0].text);
    expect(pending.status).toBe('approval_required');
    const runtime = host.runtime;
    host.dispose();
    await host.shutdown();
    host.dispose();
    host = createCookbookHost({ runtime, app: { cookbook, catalog } });
    await host.init();
    const decision = await chat(`approvals/${pending.approvalId}/decide`, {
      approve: true,
    });
    expect(decision.status).toBe(200);
    expect((await decision.json()).approval.status).toBe('succeeded');
    expect((await host.cookbookApp(tenantId)).cookbook.recipes).toEqual([]);
    expect(
      (await chat(`approvals/${pending.approvalId}/decide`, { approve: true }))
        .status,
    ).toBe(409);
  });

  it('edits models with a shared frozen catalog without changing the compiled snapshot', async () => {
    const runtime = host.runtime;
    // The next host registers its job handler only once this one's runners stop.
    await host.shutdown();
    host.dispose();
    const app = JSON.parse(
      JSON.stringify({ cookbook, catalog }),
      (_key, value) =>
        value && typeof value === 'object' ? Object.freeze(value) : value,
    );
    const original = JSON.stringify(app);
    host = createCookbookHost({
      runtime,
      packageName: '@fixture/frozen-catalog',
      app,
    });
    await host.init();
    let editor: Awaited<ReturnType<typeof host.modelEditor>>;
    await request(event('/'), async () => {
      editor = await host.modelEditor(tenantId);
      return new Response();
    });
    await editor!.apply(
      {
        type: 'create_list',
        name: 'FrozenCatalogMat',
        list: {
          label: 'Shared catalog mats',
          icon: 'layers',
          displayField: 'size',
          fields: { size: { type: 'text' } },
        },
      },
      {
        actor: owner.id,
        tenantId,
        requestId: randomUUID(),
        expectedRevision: 0,
      },
    );
    expect(editor!.snapshot().revision).toBe(1);
    expect(
      (await host.cookbookApp(tenantId)).catalog.models.some(
        (model) => model.id === '@fixture/frozen-catalog:FrozenCatalogMat',
      ),
    ).toBe(true);
    expect(JSON.stringify(app)).toBe(original);
    expect(Object.isFrozen(app.catalog.models)).toBe(true);
  });

  it('resumes app remove-field and remove-list holds through the shared owner route across restart', async () => {
    const runtime = host.runtime;
    host.dispose();
    const app = { cookbook, catalog: structuredClone(catalog) };
    await host.shutdown();
    host.dispose();
    host = createCookbookHost({
      runtime,
      packageName: '@fixture/host-remove',
      app,
      assistant: {
        ai: {
          chat: async (m: unknown, o: unknown) =>
            response(m as never, o as never),
        } as never,
      },
    });
    await host.init();
    let editor: Awaited<ReturnType<typeof host.modelEditor>>;
    await request(event('/'), async () => {
      editor = await host.modelEditor(tenantId);
      return new Response();
    });
    await editor!.apply(
      {
        type: 'create_list',
        name: 'ApprovalMat',
        list: {
          label: 'Loaner mats',
          icon: 'layers',
          displayField: 'size',
          fields: { size: { type: 'text' } },
        },
      },
      {
        actor: owner.id,
        tenantId,
        requestId: randomUUID(),
        expectedRevision: 0,
      },
    );
    const offered = (await mcp()).body.result.tools;
    expect(
      offered.find(
        (entry: { name: string }) => entry.name === 'app_remove_list',
      ).annotations.destructiveHint,
    ).toBe(true);
    expect(
      offered.find((entry: { name: string }) => entry.name === 'app_history')
        .annotations.readOnlyHint,
    ).toBe(true);
    // Structural tools run only in workflow runs, never in a chat turn
    // (#5005): the app's MCP surface asks for the hold directly.
    const fieldCall = await mcp('tools/call', {
      name: 'app_remove_field',
      arguments: {
        list: 'Loaner mats',
        field: 'Size',
        expectedRevision: editor!.snapshot().revision,
      },
    });
    expect(JSON.parse(fieldCall.body.result.content[0].text).status).toBe(
      'approval_required',
    );
    const ownerRows = (await (await chat('approvals', undefined, 'GET')).json())
      .approvals;
    const fieldRows = ownerRows.filter(
      (row: { tool: string; status: string }) =>
        row.tool === 'change' && row.status === 'pending',
    );
    expect(fieldRows).toHaveLength(1);
    const fieldAuthority = new OwnerApprovalAuthority(
      await createSqliteOwnerApprovalStore(db),
      async () => true,
    );
    expect(await fieldAuthority.get(tenantId, fieldRows[0].id)).toMatchObject({
      tool: 'app.removeField',
      status: 'pending',
      args: { list: 'Loaner mats', field: 'Size' },
    });
    const fieldHold = { approvalId: fieldRows[0].id };
    expect(fieldRows[0].status).toBe('pending');
    expect(editor!.snapshot().revision).toBe(1);
    const fieldDecision = await chat(
      `approvals/${fieldHold.approvalId}/decide`,
      { approve: true },
    );
    expect(fieldDecision.status).toBe(200);
    expect((await fieldDecision.json()).approval.status).toBe('succeeded');
    expect(editor!.snapshot().cookbook.policies).toContainEqual(
      expect.objectContaining({ fieldName: 'size', visibility: 'hidden' }),
    );
    const listCall = await mcp('tools/call', {
      name: 'app_remove_list',
      arguments: {
        list: 'Loaner mats',
        expectedRevision: editor!.snapshot().revision,
      },
    });
    const listHold = JSON.parse(listCall.body.result.content[0].text);
    expect(listHold.status).toBe('approval_required');
    host.dispose();
    await host.shutdown();
    host.dispose();
    host = createCookbookHost({
      runtime,
      packageName: '@fixture/host-remove',
      app,
    });
    await host.init();
    const listDecision = await chat(`approvals/${listHold.approvalId}/decide`, {
      approve: true,
    });
    expect(listDecision.status).toBe(200);
    expect((await listDecision.json()).approval.status).toBe('succeeded');
    expect((await host.cookbookApp(tenantId)).cookbook.features).not.toContain(
      '@fixture/host-remove:ApprovalMat',
    );
    expect(
      (await chat(`approvals/${listHold.approvalId}/decide`, { approve: true }))
        .status,
    ).toBe(409);
    const outcome = await mcp('tools/call', {
      name: 'owner_approval_outcome',
      arguments: { id: listHold.approvalId },
    });
    expect(JSON.parse(outcome.body.result.content[0].text).status).toBe(
      'succeeded',
    );
  });

  it('continues an approved template apply after recreating the host and its preview cache', async () => {
    const runtime = host.runtime;
    host.dispose();
    const app = {
      cookbook,
      catalog: {
        ...structuredClone(catalog),
        cookbooks: [
          {
            id: 'host-template',
            name: 'Memos only',
            document: { ...cookbook, recipes: ['host.memos'] },
          },
        ],
      },
    };
    await host.shutdown();
    host.dispose();
    host = createCookbookHost({
      runtime,
      packageName: '@fixture/host-app',
      app,
    });
    await host.init();
    const previewCall = await mcp('tools/call', {
      name: 'cookbook_apply',
      arguments: { id: 'host-template' },
    });
    const preview = JSON.parse(previewCall.body.result.content[0].text);
    const held = await mcp('tools/call', {
      name: 'cookbook_apply',
      arguments: {
        id: 'host-template',
        apply: true,
        expectedRevision: preview.revision,
        previewToken: preview.previewToken,
      },
    });
    const pending = JSON.parse(held.body.result.content[0].text);
    expect(pending.status).toBe('approval_required');
    host.dispose();
    await host.shutdown();
    host.dispose();
    host = createCookbookHost({
      runtime,
      packageName: '@fixture/host-app',
      app,
    });
    await host.init();
    // Nobody was at the computer for a month. It still waits, and still applies.
    const later = Date.now() + 30 * 24 * 60 * 60_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => later);
    expect(
      (await (await chat('approvals', undefined, 'GET')).json()).approvals,
    ).toMatchObject([{ id: pending.approvalId, status: 'pending' }]);
    const decision = await chat(`approvals/${pending.approvalId}/decide`, {
      approve: true,
    });
    expect(decision.status).toBe(200);
    expect((await decision.json()).approval.status).toBe('succeeded');
    expect((await host.cookbookApp(tenantId)).cookbook.recipes).toEqual([
      'host.memos',
    ]);
    clock.mockRestore();
  });

  it('publishes a live custom list and reference through gated dynamic REST and keeps later recipe changes', async () => {
    const runtime = host.runtime;
    host.dispose();
    await host.shutdown();
    host.dispose();
    host = createCookbookHost({
      runtime,
      packageName: '@fixture/host-app',
      app: { cookbook, catalog: structuredClone(catalog) },
      activation: () => ({
        boot: async () => {},
        gate: (gate) => gate,
        isReady: () => true,
        activate: async (ids) => {
          expect([...ids]).not.toContain('@fixture/host-app:LoanerMat');
        },
      }),
    });
    await host.init();
    let editor: Awaited<ReturnType<typeof host.modelEditor>>;
    await request(event('/'), async () => {
      editor = await host.modelEditor(tenantId);
      return new Response();
    });
    const permission = await (
      await PermissionCollection.create({ db })
    ).findBySlug('customers.create');
    const role = await (
      await RoleCollection.create({ db })
    ).findSystemRoleBySlug('owner');
    const grants = await (await RolePermissionCollection.create({ db })).list({
      where: { roleId: role!.id, permissionId: permission!.id },
    });
    expect(grants).toHaveLength(1);
    await grants[0].delete(); // An existing operator revocation must stay removed.
    const added = await editor!.apply(
      {
        type: 'create_list',
        name: 'LoanerMat',
        list: {
          label: 'Loaner mats',
          icon: 'layers',
          displayField: 'size',
          fields: {
            size: { type: 'text' },
            customerId: { type: 'reference', target: CUSTOMER },
          },
        },
      },
      {
        actor: owner.id,
        tenantId,
        requestId: randomUUID(),
        expectedRevision: editor!.snapshot().revision,
      },
    );
    const definition = added.webDefinitions.find(
      (d) => d.objectRef === '@fixture/host-app:LoanerMat',
    )!;
    permissions = [
      ...(
        await (
          await PermissionResolver.create({ db })
        ).resolvePermissions(owner.id, tenantId)
      ).permissions,
    ];
    expect(permissions).toContain(`${definition.name}.create`);
    expect(permissions).toContain(`${definition.name}.read`);
    expect(permissions).not.toContain('customers.create');
    const created = await request(
      event(`/api/${definition.name}`, 'POST', { size: 'large' }),
      () => new Response(null, { status: 404 }),
    );
    expect(created.status, await created.clone().text()).toBe(201);
    // An owner-made list is read by its own permission, like a packaged one.
    const { id: matId } = await created.json();
    const missing = () => new Response(null, { status: 404 });
    const reads = [
      `/api/${definition.name}`,
      `/api/${definition.name}/${matId}`,
      `/api/${definition.name}/${randomUUID()}`,
    ];
    expect(
      await Promise.all(
        reads.map(async (path) => (await request(event(path), missing)).status),
      ),
    ).toEqual([200, 200, 404]);
    const granted = permissions;
    permissions = granted.filter((slug) => slug !== `${definition.name}.read`);
    for (const path of reads) {
      const refused = await request(event(path), missing);
      expect(refused.status, path).toBe(403);
      expect(await refused.json()).toMatchObject({
        error: { code: 'PERMISSION_DENIED' },
      });
    }
    permissions = granted;
    const load = await request(event('/'), async (e) =>
      json(await host.load(e)),
    ).then((r) => r.json());
    expect(load.enabledModels).toContain('@fixture/host-app:LoanerMat');
    expect(
      load.dynamicDefinitions.find(
        (d: { objectRef: string }) => d.objectRef === definition.objectRef,
      ).relationships,
    ).toContainEqual(
      expect.objectContaining({
        field: 'customerId',
        relatedCollection: 'customers',
      }),
    );
    const revision = (await editor!.snapshot()).revision;
    const enableName = (await mcp()).body.result.tools.find(
      (t: { name: string }) => t.name.endsWith('recipes_enable'),
    )?.name;
    const enable = await mcp('tools/call', {
      name: enableName,
      arguments: { id: 'host.memos', expectedRevision: revision },
    });
    expect(JSON.parse(enable.body.result.content[0].text).status).toBe('ok');
    await editor!.apply(
      { type: 'relabel_list', name: 'LoanerMat', label: 'Studio mats' },
      {
        actor: owner.id,
        tenantId,
        requestId: randomUUID(),
        expectedRevision: editor!.snapshot().revision,
      },
    );
    expect((await host.cookbookApp(tenantId)).cookbook.recipes).toContain(
      'host.memos',
    );
    const pref = await (
      await request(event('/api/cookbook/prebuilt'), host.prebuilt)
    ).json();
    await request(
      event('/api/cookbook/prebuilt', 'POST', {
        enabled: false,
        revision: pref.revision,
      }),
      host.prebuilt,
    );
    const listing = (await mcp()).body.result.tools.map(
      (tool: { name: string }) => tool.name,
    );
    expect(listing).toContain('app_describe');
    const projected = await request(event('/'), async (e) =>
      json(await host.load(e)),
    ).then((r) => r.json());
    expect(projected.enabledModels).toContain('@fixture/host-app:LoanerMat');
    expect(projected.enabledModels).not.toContain(CUSTOMER);
  });

  it('decides every method of an owner-made list and an edited packaged list by permission', async () => {
    const runtime = host.runtime;
    host.dispose();
    await host.shutdown();
    host.dispose();
    host = createCookbookHost({
      runtime,
      packageName: '@fixture/host-app',
      app: { cookbook, catalog: structuredClone(catalog) },
      activation: () => ({
        boot: async () => {},
        gate: (gate) => gate,
        isReady: () => true,
        activate: async () => {},
      }),
    });
    await host.init();
    let editor: Awaited<ReturnType<typeof host.modelEditor>>;
    await request(event('/'), async () => {
      editor = await host.modelEditor(tenantId);
      return new Response();
    });
    const change = () => ({
      actor: owner.id,
      tenantId,
      requestId: randomUUID(),
      expectedRevision: editor!.snapshot().revision,
    });
    const added = await editor!.apply(
      {
        type: 'create_list',
        name: 'StudioKey',
        list: {
          label: 'Studio keys',
          icon: 'key',
          displayField: 'label',
          fields: { label: { type: 'text' }, note: { type: 'text' } },
        },
      },
      change(),
    );
    const list = added.webDefinitions.find(
      (d) => d.objectRef === '@fixture/host-app:StudioKey',
    )!.name;

    // What publishing the list grants each default role.
    const roles = await RoleCollection.create({ db });
    const rolePermissions = await RolePermissionCollection.create({ db });
    const permissionRows = await PermissionCollection.create({ db });
    const grantsOf = async (roleSlug: string) => {
      const role = await roles.findSystemRoleBySlug(roleSlug);
      const held: string[] = [];
      for (const action of ['create', 'delete', 'read', 'update']) {
        const permission = await permissionRows.findBySlug(`${list}.${action}`);
        const rows = await rolePermissions.list({
          where: { roleId: role!.id, permissionId: permission!.id },
        });
        if (rows.length > 0) held.push(action);
      }
      return held;
    };
    expect({
      owner: await grantsOf('owner'),
      admin: await grantsOf('admin'),
      member: await grantsOf('member'),
      viewer: await grantsOf('viewer'),
    }).toEqual({
      owner: ['create', 'delete', 'read', 'update'],
      admin: ['create', 'delete', 'read', 'update'],
      member: ['create', 'read'],
      viewer: ['read'],
    });

    const passed = () => new Response(null, { status: 418 });
    const call = async (path: string, method: string, body?: unknown) => {
      const answer = await request(event(path, method, body), passed);
      return { status: answer.status, text: await answer.text() };
    };
    const slug = (action: string) => `${list}.${action}`;

    // Each write needs its own permission; the answer follows `.read`.
    permissions = [slug('create')];
    const created = await call(`/api/${list}`, 'POST', { label: 'front' });
    expect(created.status, created.text).toBe(201);
    const { id } = JSON.parse(created.text);
    expect(JSON.parse(created.text)).toEqual({ id, label: 'front' });
    permissions = [slug('update')];
    const updated = await call(`/api/${list}/${id}`, 'PUT', { note: 'spare' });
    expect(updated.status, updated.text).toBe(200);
    expect(JSON.parse(updated.text)).toEqual({ id, note: 'spare' });
    permissions = [slug('update'), slug('read')];
    expect(
      JSON.parse((await call(`/api/${list}/${id}`, 'PUT', {})).text),
    ).toMatchObject({ id, label: 'front', note: 'spare' });

    for (const held of [
      [],
      [slug('read')],
      [slug('read'), 'customers.create', 'customers.update'],
    ]) {
      permissions = held;
      const absent = randomUUID();
      const refusals = [
        await call(`/api/${list}`, 'POST', { label: 'other' }),
        await call(`/api/${list}/${id}`, 'PUT', { label: 'other' }),
        await call(`/api/${list}/${absent}`, 'PUT', { label: 'other' }),
        await call(`/api/${list}/${id}`, 'DELETE'),
        await call(`/api/${list}/${absent}`, 'DELETE'),
      ];
      expect(refusals.map(({ status }) => status)).toEqual([
        403, 403, 403, 403, 403,
      ]);
      // An id that exists is refused as one that does not.
      expect(new Set(refusals.map(({ text: body }) => body)).size).toBe(1);
      expect(refusals[0].text).toContain('PERMISSION_DENIED');
      expect(refusals[0].text).not.toContain('front');
    }

    permissions = [slug('read')];
    expect(
      JSON.parse((await call(`/api/${list}/${id}`, 'GET')).text),
    ).toMatchObject({ label: 'front', note: 'spare' });
    permissions = [slug('delete')];
    expect((await call(`/api/${list}/${id}`, 'DELETE')).status).toBe(204);

    // A packaged list goes to its generated route until the owner adds a
    // field; from then on this handler decides it by the same permissions.
    permissions = [];
    const customer = { name: 'Ada' };
    expect((await call('/api/customers', 'POST', customer)).status).toBe(418);
    await editor!.apply(
      {
        type: 'add_field',
        model: CUSTOMER,
        name: 'extraNote',
        field: { type: 'text' },
        label: 'Extra note',
        summary: 'Adds a note.',
      },
      change(),
    );
    for (const held of [[], ['customers.read'], [slug('create')]]) {
      permissions = held;
      const refused = await call('/api/customers', 'POST', customer);
      expect(refused.status, refused.text).toBe(403);
      expect(refused.text).toContain('PERMISSION_DENIED');
    }
    // The customer's name is written to a linked profile.
    permissions = ['customers.create'];
    const unlinked = await call('/api/customers', 'POST', customer);
    expect(unlinked.status, unlinked.text).toBe(403);
    permissions = ['customers.create', 'profiles.create'];
    const holder = await call('/api/customers', 'POST', customer);
    expect(holder.status, holder.text).toBe(201);
    expect(JSON.parse(holder.text)).toEqual({
      id: expect.any(String),
      name: 'Ada',
    });
  });

  it('gives an owner-made list the default role matrix and keeps what an operator removed', async () => {
    const runtime = host.runtime;
    let editor!: NonNullable<Awaited<ReturnType<typeof host.modelEditor>>>;
    // Opening the editor publishes, so a restart is a republish.
    const start = async () => {
      host.dispose();
      await host.shutdown();
      host.dispose();
      host = createCookbookHost({
        runtime,
        packageName: '@fixture/host-app',
        app: { cookbook, catalog: structuredClone(catalog) },
        activation: () => ({
          boot: async () => {},
          gate: (gate) => gate,
          isReady: () => true,
          activate: async () => {},
        }),
      });
      await host.init();
      await request(event('/'), async () => {
        editor = (await host.modelEditor(tenantId))!;
        return new Response();
      });
    };
    await start();
    const change = () => ({
      actor: owner.id,
      tenantId,
      requestId: randomUUID(),
      expectedRevision: editor.snapshot().revision,
    });

    // Compiled models the catalog has not seen yet, one in the app's package.
    for (const [packageName, collection] of [
      ['@fixture/late', 'late_notes'],
      ['@fixture/host-app', 'late_entries'],
    ])
      ObjectRegistry.register(
        collection === 'late_notes'
          ? class LateNote extends SmrtObject {}
          : class LateEntry extends SmrtObject {},
        { packageName, collection, tableName: collection, api: true },
      );

    // The built-in roles, and custom ones, one named like a built-in role.
    const roles = await RoleCollection.create({ db });
    const memberships = await MembershipCollection.create({ db });
    const users = await UserCollection.create({ db });
    const profiles = await ObjectRegistry.getCollection(PROFILE, { db });
    const auditor = await roles.create({
      slug: 'auditor',
      name: 'Auditor',
      tenantId: null,
    });
    const tenantAdmin = await roles.create({
      slug: 'admin',
      name: 'Shop admin',
      tenantId,
    });
    const roleIds: Record<string, string> = {
      auditor: auditor.id!,
      tenantAdmin: tenantAdmin.id!,
    };
    for (const slug of ['owner', 'admin', 'member', 'viewer'])
      roleIds[slug] = (await roles.findSystemRoleBySlug(slug))!.id!;
    const people: Record<string, string> = {};
    for (const [role, roleId] of Object.entries(roleIds)) {
      const profile = await profiles.create({
        name: role,
        typeId: profileTypeId,
      });
      await profile.save();
      const user = await users.create({
        profileId: profile.id!,
        email: `${randomUUID()}@test.invalid`,
        status: UserStatus.ACTIVE,
      });
      await user.save();
      people[role] = user.id!;
      const membership = await memberships.create({
        userId: user.id!,
        tenantId,
        roleId,
        status: MembershipStatus.ACTIVE,
      });
      await membership.save();
    }
    const held = async (role: string, collection: string) =>
      [
        ...(
          await (
            await PermissionResolver.create({ db })
          ).resolvePermissions(people[role], tenantId)
        ).permissions,
      ]
        .filter((slug) => slug.startsWith(`${collection}.`))
        .map((slug) => slug.slice(collection.length + 1))
        .sort();
    const everyone = async (collection: string) =>
      Object.fromEntries(
        await Promise.all(
          Object.keys(people).map(async (role) => [
            role,
            await held(role, collection),
          ]),
        ),
      );
    const all = ['create', 'delete', 'read', 'update'];

    const create = async (name: string, label: string) =>
      (
        await editor.apply(
          {
            type: 'create_list',
            name,
            list: {
              label,
              icon: 'key',
              displayField: 'label',
              fields: { label: { type: 'text' } },
            },
          },
          change(),
        )
      ).webDefinitions.find((d) => d.objectRef === `@fixture/host-app:${name}`)!
        .name;
    const packaged = await everyone('customers');
    const list = await create('StudioKey', 'Studio keys');

    const matrix = {
      owner: all,
      admin: all,
      member: ['create', 'read'],
      viewer: ['read'],
      auditor: [],
      tenantAdmin: [],
    };
    expect(await everyone(list)).toEqual(matrix);
    for (const unrelated of ['late_notes', 'late_entries'])
      expect(await everyone(unrelated), unrelated).toEqual({
        owner: all,
        admin: ['read'],
        member: ['read'],
        viewer: ['read'],
        auditor: [],
        tenantAdmin: [],
      });
    expect(await everyone('customers')).toEqual(packaged);

    /** What each operation answers a role over the host's own route. */
    const served = async (role: string) => {
      const ownerGrants = permissions;
      const as = async (
        who: string,
        path: string,
        method: string,
        body?: unknown,
      ) => {
        permissions = (await held(who, list)).map((a) => `${list}.${a}`);
        const answer = await request(
          event(path, method, body),
          () => new Response(null, { status: 418 }),
        );
        return { status: answer.status, body: await answer.text() };
      };
      const row = await as('owner', `/api/${list}`, 'POST', { label: 'a' });
      const path = `/api/${list}/${JSON.parse(row.body).id}`;
      const statuses = {
        create: (await as(role, `/api/${list}`, 'POST', { label: 'b' })).status,
        read: (await as(role, path, 'GET')).status,
        list: (await as(role, `/api/${list}`, 'GET')).status,
        update: (await as(role, path, 'PUT', { label: 'c' })).status,
        delete: (await as(role, path, 'DELETE')).status,
      };
      permissions = ownerGrants;
      return statuses;
    };
    const full = {
      create: 201,
      read: 200,
      list: 200,
      update: 200,
      delete: 204,
    };
    const none = {
      create: 403,
      read: 403,
      list: 403,
      update: 403,
      delete: 403,
    };
    expect(await served('owner')).toEqual(full);
    expect(await served('admin')).toEqual(full);
    expect(await served('member')).toEqual({
      ...full,
      update: 403,
      delete: 403,
    });
    expect(await served('viewer')).toEqual({ ...none, read: 200, list: 200 });
    expect(await served('auditor')).toEqual(none);
    expect(await served('tenantAdmin')).toEqual(none);

    // What an operator removes stays removed: through later changes, a field
    // added to the packaged list, and a restart.
    const grants = await RolePermissionCollection.create({ db });
    const permissionRows = await PermissionCollection.create({ db });
    const remove = async (role: string, slug: string) =>
      grants.removePermission(
        roleIds[role],
        (await permissionRows.findBySlug(slug))!.id!,
      );
    await remove('admin', `${list}.delete`);
    await remove('member', `${list}.create`);
    await remove('admin', 'customers.update');
    await remove('member', 'customers.create');
    const before = [await everyone(list), await everyone('customers')];
    expect(before).toEqual([
      { ...matrix, admin: ['create', 'read', 'update'], member: ['read'] },
      {
        ...packaged,
        admin: packaged.admin.filter((a: string) => a !== 'update'),
        member: packaged.member.filter((a: string) => a !== 'create'),
      },
    ]);
    await editor.apply(
      { type: 'relabel_list', name: 'StudioKey', label: 'Keys' },
      change(),
    );
    await editor.apply(
      {
        type: 'add_field',
        model: CUSTOMER,
        name: 'extraNote',
        field: { type: 'text' },
        label: 'Extra note',
        summary: 'Adds a note.',
      },
      change(),
    );
    const other = await create('StudioLamp', 'Studio lamps');
    await start();
    expect([await everyone(list), await everyone('customers')]).toEqual(before);
    expect(await everyone(other)).toEqual(matrix);

    // A list published when only the owner could write: the documented upgrade.
    for (const slug of ['create', 'update'])
      await remove('admin', `${list}.${slug}`);
    await remove('admin', `${other}.delete`);
    expect(await served('admin')).toEqual({ ...none, read: 200, list: 200 });
    const upgrade = async () => {
      const definitions = (await permissionRows.list({}))
        .filter(({ slug }) => slug?.startsWith(`${list}.`))
        .map(({ slug }) => ({ slug: slug! }));
      const { added } = await grants.seedRolePermissions(
        DEFAULT_ROLE_PERMISSION_PATTERNS,
        {
          catalog: {
            permissions: definitions,
            manifestPermissions: [],
            customPermissions: [],
            runtimePermissions: [],
          },
          syncCatalog: false,
        },
      );
      return added;
    };
    // It cannot tell a removed grant from one never made, so both come back.
    expect(await upgrade()).toEqual({
      owner: [],
      admin: ['create', 'delete', 'update'].map((a) => `${list}.${a}`),
      member: [`${list}.create`],
      viewer: [],
    });
    expect(await everyone(list)).toEqual(matrix);
    expect(await served('admin')).toEqual(full);
    expect((await everyone(other)).admin).toEqual(['create', 'read', 'update']);
    expect(await everyone('customers')).toEqual(before[1]);
    expect(Object.values(await upgrade()).flat()).toEqual([]);
  });

  it('awaits activation before publishing a recipe and leaves failed activation disabled', async () => {
    const runtime = host.runtime;
    host.dispose();
    let fail = true;
    const activate = vi.fn(async (ids: Iterable<string>) => {
      expect([...ids]).toContain(MEMO);
      expect((await host.cookbookApp(tenantId)).cookbook.recipes).not.toContain(
        'host.memos',
      );
      if (fail) throw new Error('Fixture migration failed');
    });
    await host.shutdown();
    host.dispose();
    host = createCookbookHost({
      runtime,
      app: { cookbook, catalog },
      activation: () => ({
        activate,
        boot: async () => {},
        isReady: () => true,
        gate: (gate) => gate,
      }),
    });
    await host.init();
    const name = (await mcp()).body.result.tools.find((t: { name: string }) =>
      t.name.endsWith('recipes_enable'),
    ).name;
    const refused = await mcp('tools/call', {
      name,
      arguments: { id: 'host.memos', expectedRevision: 0 },
    });
    expect(JSON.stringify(refused.body)).toContain('activation_failed');
    expect((await host.cookbookApp(tenantId)).cookbook.recipes).not.toContain(
      'host.memos',
    );
    fail = false;
    const enabled = await mcp('tools/call', {
      name,
      arguments: { id: 'host.memos', expectedRevision: 0 },
    });
    expect(JSON.parse(enabled.body.result.content[0].text).status).toBe('ok');
    expect(activate).toHaveBeenCalledTimes(2);
    expect((await host.cookbookApp(tenantId)).cookbook.recipes).toContain(
      'host.memos',
    );
  });

  it.each([
    undefined,
    '@fixture/host:Profile',
  ])('an explicitly placed Profile list lets a stub assistant create a Customer linked to its effective Profile using createType %s, never a Bot', async (createType) => {
    const state = await createCookbookHostState(db, catalog, cookbook);
    await state.refresh(tenantId);
    const before = state.engineFor({ tenantId })!.state();
    const after = structuredClone(before);
    after.cookbook.features.push(PROFILE);
    after.cookbook.layout = {
      version: 1,
      items: { 'item:profiles:Profile': { label: 'People' } },
    };
    after.revision++;
    await state.commit({
      context: { tenantId, userId: owner.id, surface: 'assistant' },
      before,
      after,
      audit: {
        context: { tenantId, userId: owner.id, surface: 'assistant' },
        tool: 'app.describe',
        outcome: 'changed',
        summary: 'Explicitly place Profiles for the STI dispatcher control',
      },
    });
    let round = 0;
    let profileId = '';
    response = (messages, options) => {
      expect(
        options.tools?.some((t) => t.function.name === 'customers_read'),
      ).toBe(true);
      round += 1;
      if (round === 1) return tool('customers_read', {});
      if (round === 2)
        return tool('people_create', {
          name: 'Ada Customer',
          typeId: profileTypeId,
          ...(createType ? { createType } : {}),
        });
      if (round === 3) {
        profileId = JSON.parse(
          messages.filter((m) => m.role === 'tool').at(-1)!.content,
        ).id;
        return tool('customers_create', { profileId });
      }
      return text();
    };
    const events = await turn(await thread(), 'List my customers and add Ada');
    expect(
      events.some((e) => e.type === 'error'),
      JSON.stringify(errors),
    ).toBe(false);
    const profiles = await ObjectRegistry.getCollection(PROFILE, { db });
    const profile = await profiles.get(profileId);
    expect(profile?.toJSON()).toMatchObject({ name: 'Ada Customer' });
    expect(profile?.constructor.name).toBe('Profile');
    const customers = await ObjectRegistry.getCollection(CUSTOMER, { db });
    const createdCustomers = await customers.list({
      where: { profileId },
      displayLabel: true,
    });
    expect(createdCustomers).toHaveLength(1);
    expect(createdCustomers[0].toJSON()).toMatchObject({
      displayLabel: 'Ada Customer',
    });
    const row = (
      await db.query('SELECT _meta_type FROM profiles WHERE id = ?', profileId)
    ).rows[0];
    expect(String(row._meta_type)).not.toContain('Bot');
    expect(row._meta_type).toBe('@fixture/host:Profile');
    expect(ObjectRegistry.getClassByQualifiedName(PROFILE)).toBeUndefined();
    expect(ObjectRegistry.getClass(PROFILE)?.constructor).toBe(Profile);
  });

  it('serves the MCP writes a narrowed token holds and refuses the others', async () => {
    const issue = (...scopes: string[]) => {
      const token = randomUUID() + randomUUID();
      tokens.set(token, { scopes });
      return token;
    };
    const call = async (
      token: string,
      name: string,
      args: Record<string, unknown>,
    ) =>
      (await mcp('tools/call', { name, arguments: args }, token)).body.result;
    const offered = async (token: string) =>
      (await mcp('tools/list', undefined, token)).body.result.tools
        .map((tool: { name: string }) => tool.name)
        .filter((name: string) => name.startsWith('customer_'))
        .sort();

    const writer = issue(
      'customers.read',
      'customers.create',
      'customers.update',
      'profiles.create',
    );
    // The customer's name is written to a linked profile.
    const refused = await call(
      issue('customers.read', 'customers.create'),
      'customer_create',
      { name: 'Ada' },
    );
    expect(JSON.stringify(refused)).toContain('PERMISSION_DENIED');
    const created = await call(writer, 'customer_create', { name: 'Ada' });
    expect(created.isError, JSON.stringify(created)).not.toBe(true);
    const { id } = JSON.parse(created.content[0].text);

    const reader = issue('customers.read');
    expect(await offered(reader)).toEqual(['customer_get', 'customer_list']);
    for (const target of [id, randomUUID()]) {
      const refused = await mcp(
        'tools/call',
        { name: 'customer_update', arguments: { id: target, notes: 'other' } },
        reader,
      );
      expect(JSON.stringify(refused.body)).toContain('Unknown MCP tool');
      expect(JSON.stringify(refused.body)).not.toContain('ada');
    }

    const updated = await call(writer, 'customer_update', {
      id,
      notes: 'spare',
    });
    expect(updated.isError, JSON.stringify(updated)).not.toBe(true);
    const read = await call(reader, 'customer_get', { id });
    expect(JSON.parse(read.content[0].text)).toMatchObject({ notes: 'spare' });
  });

  it('serves MCP to the owner and answers 403 to other signed-in people', async () => {
    const roles = await RoleCollection.create({ db });
    const profile = await (
      await ObjectRegistry.getCollection(PROFILE, { db })
    ).create({ name: 'Member', typeId: profileTypeId });
    await profile.save();
    const user = await (await UserCollection.create({ db })).create({
      profileId: profile.id!,
      email: `${randomUUID()}@test.invalid`,
      status: UserStatus.ACTIVE,
    });
    await user.save();
    const memberships = await MembershipCollection.create({ db });
    const membership = await memberships.create({
      userId: user.id!,
      tenantId,
      roleId: (await roles.findSystemRoleBySlug('member'))!.id!,
      status: MembershipStatus.ACTIVE,
    });
    await membership.save();
    const list = async (who: { id: string; profileId: string }) => {
      const e = event('/mcp', 'POST', {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: {
          _meta: {
            [PROTOCOL_VERSION_META_KEY]: '2026-07-28',
            [CLIENT_INFO_META_KEY]: { name: 'host-test', version: '1' },
            [CLIENT_CAPABILITIES_META_KEY]: {},
          },
        },
      });
      e.request.headers.set('mcp-protocol-version', '2026-07-28');
      e.request.headers.set('mcp-method', 'tools/list');
      (e.locals as unknown as { user: unknown }).user = who;
      return request(e, host.mcp);
    };

    expect((await list(owner)).status, JSON.stringify(errors)).toBe(200);
    const refused = await list({ id: user.id!, profileId: profile.id! });
    expect(refused.status, JSON.stringify(errors)).toBe(403);
    expect(await refused.json()).toEqual({ code: 'not_allowed' });
  });

  it('opens a custom action over MCP with the permission its route asks for', async () => {
    const runtime = host.runtime;
    host.dispose();
    await host.shutdown();
    host.dispose();
    host = createCookbookHost({
      runtime,
      app: {
        cookbook,
        catalog: {
          ...catalog,
          models: [
            ...catalog.models,
            {
              id: DESK_TICKET,
              name: 'DeskTicket',
              packageId: 'host',
              exposed: true,
            },
          ],
          recipes: catalog.recipes.map((recipe) =>
            recipe.id === 'host.customers'
              ? { ...recipe, models: [...recipe.models, DESK_TICKET] }
              : recipe,
          ),
        },
      },
    });
    await host.init();
    const ticket = await (await DeskTickets.create({ db })).create({
      label: 'open',
    });
    await ticket.save();
    const label = async () =>
      (await (await DeskTickets.create({ db })).get(ticket.id!))?.label;
    const issue = (...scopes: string[]) => {
      const token = randomUUID() + randomUUID();
      tokens.set(token, { scopes });
      return token;
    };
    const offered = async (token: string) =>
      (await mcp('tools/list', undefined, token)).body.result.tools
        .map((tool: { name: string }) => tool.name)
        .filter((name: string) => name.startsWith('desk'))
        .sort();
    const call = async (token: string, name: string) =>
      JSON.stringify(
        (await mcp('tools/call', { name, arguments: { id: ticket.id } }, token))
          .body,
      );
    const holder = issue('desk_tickets.update');
    expect(await offered(holder)).toEqual(['deskticket_closeout']);
    // The alias alone opens the action, and the method's own name does not.
    expect(await call(holder, 'deskticket_closeout')).toContain('closed');
    expect(await label()).toBe('closed');
    for (const scopes of [
      [],
      ['desk_tickets.read'],
      ['desk_tickets.closeOut', 'desk_tickets.create'],
    ])
      expect(await call(issue(...scopes), 'deskticket_closeout')).toContain(
        'Unknown MCP tool',
      );
    // An action without an alias uses its declared name, and a read `.read`.
    const named = issue('desk_tickets.markDone');
    expect(await offered(named)).toEqual(['deskticket_markdone']);
    expect(await call(named, 'deskticket_markdone')).toContain('done');
    expect(await label()).toBe('done');
    const reader = issue('desk_tickets.read');
    expect(await offered(reader)).toEqual([
      'deskticket_get',
      'deskticket_peek',
    ]);
    expect(await call(reader, 'deskticket_peek')).toContain('done');
    // An approval is saved under the permission it needs, here an ordinary
    // update's, so an action that waits for one is not offered at all.
    const every = issue(...permissions);
    for (const name of ['deskticket_purgenotes', 'deskticket_reopen']) {
      expect(await offered(every)).not.toContain(name);
      expect(await call(every, name)).toContain('Unknown MCP tool');
    }
    expect(await label()).toBe('done');
  });

  it('offers cookbook list vocabulary and excludes unpublished identity helpers from a real assistant turn', async () => {
    const state = await createCookbookHostState(db, catalog, cookbook);
    await state.refresh(tenantId);
    const before = state.engineFor({ tenantId })!.state();
    const after = structuredClone(before);
    after.revision++;
    after.cookbook.layout = {
      version: 1,
      items: { 'item:commerce:Customer': { label: 'Members' } },
    };
    await state.commit({
      context: { tenantId, userId: owner.id, surface: 'assistant' },
      before,
      after,
      audit: {
        context: { tenantId, userId: owner.id, surface: 'assistant' },
        tool: 'recipes.configure',
        outcome: 'changed',
        summary: 'Name the customer list Members',
      },
    });
    response = (_messages, options) => {
      const names = options.tools?.map((tool) => tool.function.name) ?? [];
      expect(names).toEqual(
        expect.arrayContaining(['members_read', 'members_create']),
      );
      expect(names).not.toContain('members_get_profile_id');
      expect(names.some((name) => /customer|profile/.test(name))).toBe(false);
      return text();
    };
    const seen = await turn(await thread(), 'Inspect the member tools');
    expect(
      seen.some((event) => event.type === 'error'),
      JSON.stringify(errors),
    ).toBe(false);
  });

  it('assistant creates a named member in one ordinary Customer create call', async () => {
    let round = 0;
    response = (messages, options) => {
      const create = options.tools?.find(
        (t) => t.function.name === 'customers_create',
      );
      expect(
        (
          create?.function as
            | { parameters?: { properties?: unknown } }
            | undefined
        )?.parameters?.properties,
      ).toHaveProperty('name');
      round++;
      if (round === 1)
        return tool('customers_create', {
          name: 'Typed Member',
          email: 'typed@example.test',
          phone: '555-0100',
        });
      const observed = JSON.parse(
        messages.filter((message) => message.role === 'tool').at(-1)!.content,
      );
      if (round === 2) return tool('customers_read', { id: observed.id });
      if (round === 3) {
        expect(observed).toMatchObject({
          name: 'Typed Member',
          email: 'typed@example.test',
          phone: '555-0100',
        });
        return tool('customers_read', {});
      }
      expect(observed).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'Typed Member',
            email: 'typed@example.test',
            phone: '555-0100',
          }),
        ]),
      );
      return text();
    };
    const events = await turn(await thread(), 'Add Typed Member');
    expect(
      events.some((e) => e.type === 'error'),
      JSON.stringify(errors),
    ).toBe(false);
    const customers = await ObjectRegistry.getCollection(CUSTOMER, { db });
    const members = await customers.list({ displayLabel: true });
    const member = members.find(
      (m) => m.toJSON().displayLabel === 'Typed Member',
    );
    expect(member).toBeDefined();
    const contact = await (
      await ObjectRegistry.getCollection(PROFILE, { db })
    ).get(String(member?.toJSON().profileId));
    expect(contact?.toJSON()).toMatchObject({
      name: 'Typed Member',
      email: 'typed@example.test',
    });
    expect(contact?.constructor.name).toBe('Profile');
  });

  it("assistant changes the name of a stored Customer's linked contact", async () => {
    const customers = await ObjectRegistry.getCollection(CUSTOMER, { db });
    const customer = await customers.create({
      name: 'Before Edit',
      tenantId,
    });
    await customer.save();
    let observed = '';
    let round = 0;
    response = (messages) => {
      round++;
      if (round === 1)
        return tool('customers_update', {
          id: customer.id,
          name: 'After Edit',
        });
      observed = messages.filter((m) => m.role === 'tool').at(-1)!.content;
      return text();
    };
    await turn(await thread(), 'Rename Before Edit');
    expect(observed).toContain('After Edit');
    const contact = await (
      await ObjectRegistry.getCollection(PROFILE, { db })
    ).get(String(customer.toJSON().profileId));
    expect(contact?.toJSON()).toMatchObject({ name: 'After Edit' });
  });

  it('a held MCP change to a linked contact runs once the owner approves', async () => {
    const { runtime } = host;
    await host.shutdown();
    host.dispose();
    host = createCookbookHost({
      runtime,
      app: {
        cookbook,
        catalog: {
          recipes: [
            ...catalog.recipes,
            {
              id: 'host.drops',
              label: 'Drop-offs',
              models: [DROP_OFF, PROFILE],
              nav: [{ model: DROP_OFF, label: 'Drop-offs' }],
              requires: [],
            },
          ],
          models: [
            ...catalog.models,
            { id: DROP_OFF, name: 'HostDropOff', packageId: 'host' },
          ],
        },
      },
    });
    await host.init();
    await mcp('tools/call', {
      name: 'recipes_enable',
      arguments: { id: 'host.drops', expectedRevision: 0 },
    });
    const profiles = await ObjectRegistry.getCollection(PROFILE, { db });
    const contact = await profiles.create({
      name: 'Before Approval',
      typeId: profileTypeId,
      tenantId,
    });
    await contact.save();
    const drops = await ObjectRegistry.getCollection(DROP_OFF, { db });
    const drop = (await drops.create({
      profileId: contact.id,
      note: 'Gate 4',
      tenantId,
    })) as HostDropOff;
    await drop.save();
    const name = async () =>
      (await profiles.get(contact.id!))?.toJSON().name as string;

    const offered = (await mcp()).body.result.tools.find(
      (t: { name: string }) => /drop_?off_?update$/i.test(t.name),
    );
    expect(offered).toBeTruthy();
    const held = await mcp('tools/call', {
      name: offered.name,
      arguments: { id: drop.id, name: 'After Approval' },
    });
    const pending = JSON.parse(held.body.result.content[0].text);
    expect(pending.status, JSON.stringify(held.body)).toBe('approval_required');
    expect(await name()).toBe('Before Approval');

    // The record allows the called tool and what its linked contact needs only.
    const authority = new OwnerApprovalAuthority(
      await createSqliteOwnerApprovalStore(db),
      async () => true,
    );
    const saved = await authority.get(tenantId, pending.approvalId);
    const { allowedTools } = saved!.continuation!.principal;
    expect(allowedTools).toContain('profiles.update');
    expect([...allowedTools!].sort()).toEqual(
      [
        'host_drop_offs.update',
        ...(await linkedWritePermissions(DROP_OFF, 'update')),
      ].sort(),
    );

    const decision = await chat(`approvals/${pending.approvalId}/decide`, {
      approve: true,
    });
    expect((await decision.json()).approval.status).toBe('succeeded');
    expect(await name()).toBe('After Approval');
  });

  it('MCP advertises and accepts Customer inline fields without changing createType dispatch', async () => {
    const offered = (await mcp()).body.result.tools;
    expect(
      offered.find((t: { name: string }) => t.name === 'customer_create')
        ?.inputSchema.properties,
    ).toHaveProperty('name');
    const result = await mcp('tools/call', {
      name: 'customer_create',
      arguments: { name: 'MCP Member', email: 'mcp@example.test' },
    });
    expect(result.body.result?.isError, JSON.stringify(result.body)).not.toBe(
      true,
    );
    const customers = await ObjectRegistry.getCollection(CUSTOMER, { db });
    expect(
      (await customers.list({ displayLabel: true })).map(
        (m) => m.toJSON().displayLabel,
      ),
    ).toContain('MCP Member');
  });

  it('MCP createType follows the effective app base and rejects gated or unrelated create targets before writes', async () => {
    const offered = (await mcp()).body.result.tools;
    expect(offered.map((entry: { name: string }) => entry.name)).toContain(
      'profile_create',
    );
    const profiles = await ObjectRegistry.getCollection(PROFILE, { db });
    const before = await profiles.count();
    const created = await mcp('tools/call', {
      name: 'profile_create',
      arguments: {
        createType: '@fixture/host:Profile',
        name: 'MCP Profile',
        typeId: profileTypeId,
      },
    });
    expect(created.body.result?.isError, JSON.stringify(created.body)).not.toBe(
      true,
    );
    const rows = await profiles.list({ where: { name: 'MCP Profile' } });
    expect(rows).toHaveLength(1);
    expect(rows[0].constructor).toBe(Profile);
    const row = (
      await db.query('SELECT _meta_type FROM profiles WHERE id = ?', rows[0].id)
    ).rows[0];
    expect(row._meta_type).toBe('@fixture/host:Profile');
    expect(await profiles.count()).toBe(before + 1);
    for (const createType of ['@happyvertical/smrt-profiles:Bot', MEMO]) {
      const refused = await mcp('tools/call', {
        name: 'profile_create',
        arguments: {
          createType,
          name: 'Must not be saved',
          typeId: profileTypeId,
        },
      });
      expect(
        refused.body.result?.isError ?? !!refused.body.error,
        JSON.stringify(refused.body),
      ).toBe(true);
      expect(await profiles.count()).toBe(before + 1);
    }
  });

  it.each([
    'uncompiled',
    'hosted without list',
  ])('refuses keyed production navigation for a %s hidden feature', async (mode) => {
    const hidden: Cookbook = {
      ...cookbook,
      features: [MEMO],
      exposure: { [MEMO]: ['api'] },
      layout: { version: 1, hidden: ['item:host:HostMemo'] },
    };
    const keyedCatalog = {
      ...catalog,
      models: catalog.models.map((model) =>
        model.id === MEMO ? { ...model, exposed: true } : model,
      ),
      recipes: catalog.recipes.map((recipe) =>
        recipe.id === 'host.memos'
          ? {
              ...recipe,
              nav: [
                { model: MEMO, label: 'Inbox', key: 'inbox' },
                { model: MEMO, label: 'Failures', key: 'failures' },
              ],
            }
          : recipe,
      ),
    };
    const state = await createCookbookHostState(db, keyedCatalog, cookbook);
    await state.refresh(tenantId);
    const original = state.engineFor({ tenantId })!.state();
    await state.commit({
      context: { surface: 'mcp', tenantId, userId: owner.id },
      before: original,
      after: { ...original, cookbook: hidden },
      audit: {
        context: { surface: 'mcp', tenantId, userId: owner.id },
        tool: 'cookbook.apply',
        outcome: 'changed',
        summary: 'Seed the existing hidden feature',
      },
    });
    const runtime = host.runtime;
    await host.shutdown();
    host.dispose();
    host = createCookbookHost({
      runtime,
      packageName: '@fixture/host-app',
      compiledCollections: keyedCatalog.models
        .filter((model) => model.id !== MEMO)
        .map((model) => ({ objectRef: model.id })),
      app: {
        cookbook: hidden,
        catalog: keyedCatalog,
        hostedModels: keyedCatalog.models
          .filter(
            (model) => mode === 'hosted without list' || model.id !== MEMO,
          )
          .map((model) => model.id),
      },
    });
    await host.init();
    await mcp();
    const project = async () => {
      const app = await host.cookbookApp(tenantId);
      const shell = buildCookbookShell(app);
      const visible = applyShellLayout(
        [],
        shell.navGroups,
        undefined,
        shell.layout,
      );
      return {
        recipes: app.cookbook.recipes,
        items: [...shell.entries.keys()],
        hrefs: [
          ...visible.nav,
          ...visible.groups.flatMap((section) => section.items),
        ].map((item) => item.href),
      };
    };
    const before = await project();
    expect(before.items).not.toContain('item:host:HostMemo');
    expect(before.items).toContain('item:commerce:Customer');
    expect(before.hrefs.some((href) => href.includes('/m/host/HostMemo'))).toBe(
      false,
    );
    const refused = await mcp('tools/call', {
      name: 'recipes_enable',
      arguments: { id: 'host.memos', expectedRevision: original.revision },
    });
    const after = await project();
    expect(refused.body.result?.isError, JSON.stringify(after)).toBe(true);
    expect(refused.body.result.content[0].text).toMatch(
      /HostMemo.*hostedModels/,
    );
    expect(after).toEqual(before);
    const recipe = await mcp('tools/call', {
      name: 'recipes_describe',
      arguments: { id: 'host.memos' },
    });
    expect(JSON.parse(recipe.body.result.content[0].text).recipe).toMatchObject(
      {
        enabled: false,
        revision: original.revision,
      },
    );
  });

  it('preserves existing explicit host navigation when web definitions were not supplied', async () => {
    const runtime = host.runtime;
    await host.shutdown();
    host.dispose();
    host = createCookbookHost({
      runtime,
      app: { cookbook, catalog, hostedModels: [CUSTOMER, PROFILE] },
    });
    await host.init();
    await mcp();
    const app = await host.cookbookApp(tenantId);
    expect(buildCookbookShell(app).entries.has('item:commerce:Customer')).toBe(
      true,
    );
  });

  it('enables a recipe through the app tool and exposes its section, REST and MCP without rebuilding', async () => {
    // Structural tools run only in workflow runs, never in a chat turn
    // (#5005): the app's MCP surface calls it directly.
    const enabled = await mcp('tools/call', {
      name: 'recipes_enable',
      arguments: { id: 'host.memos', expectedRevision: 0 },
    });
    expect(enabled.body.result.isError, JSON.stringify(enabled.body)).not.toBe(
      true,
    );
    expect((await host.cookbookApp(tenantId)).cookbook.recipes).toContain(
      'host.memos',
    );
    const rest = new APIGenerator(
      { basePath: '/api', authMiddleware: () => async (req) => req },
      { db, tenantId },
    ).generateHandler();
    expect(
      (await request(event('/api/host_memos'), (e) => rest(e.request))).status,
    ).toBe(200);
    expect(
      (await mcp()).body.result.tools.some((t: { name: string }) =>
        t.name.includes('hostmemo'),
      ),
    ).toBe(true);
  });

  it('holds a delete then executes once after the owner decides; repeat cannot execute', async () => {
    const state = await createCookbookHostState(db, catalog, {
      ...cookbook,
      recipes: ['host.customers', 'host.memos'],
    });
    await state.refresh(tenantId);
    const before = state.engineFor({ tenantId })!.state();
    const next = structuredClone(before);
    next.cookbook.recipes.push('host.memos');
    next.revision++;
    await state.commit({
      context: { tenantId, userId: owner.id, surface: 'assistant' },
      before,
      after: next,
      audit: {
        context: { tenantId, userId: owner.id, surface: 'assistant' },
        tool: 'recipes.enable',
        outcome: 'changed',
        summary: 'Enabled memos',
      },
    });
    const memos = await ObjectRegistry.getCollection(MEMO, { db });
    const memo = await memos.create({ title: 'Disposable' });
    await memo.save();
    let round = 0;
    response = () =>
      ++round === 1
        ? tool('memos_delete', { id: memo.id, approved: true })
        : text();
    const seen = await turn(await thread(), 'Delete this memo');
    const hold = seen.find((e) => e.type === 'approval_needed');
    expect(hold, JSON.stringify({ seen, errors })).toBeTruthy();
    expect(await memos.get(memo.id!)).not.toBeNull();
    const approvalId = (hold!.approval as { id: string }).id;
    const first = await chat(`approvals/${approvalId}/decide`, {
      approve: true,
    });
    expect(first.status, JSON.stringify(await first.clone().json())).toBe(200);
    expect(await memos.get(memo.id!)).toBeNull();
    expect(
      (await chat(`approvals/${approvalId}/decide`, { approve: true })).status,
    ).toBe(409);
  });

  it('holds what a model on this computer’s own server adds or changes', async () => {
    const save = (choices: object) =>
      request(event('/settings/inference'), async (e) => {
        const { actions } = createInferenceSettingsPage(host.inferenceSettings);
        const form = new FormData();
        form.set('payload', JSON.stringify(choices));
        const post = new Request(e.url, { method: 'POST', body: form });
        expect(
          await actions.saveDefaults({ ...e, request: post }),
        ).toMatchObject({ ok: true });
        return new Response();
      });
    const status = async () =>
      (await request(event('/api/connect-ai'), host.connectAi.GET)).json();
    const customers = async () =>
      (await db.query('SELECT id, payment_terms FROM customers ORDER BY id'))
        .rows;
    const say = async (name: string, args: object) => {
      let round = 0;
      response = () => (++round === 1 ? tool(name, args) : text());
      return (await turn(await thread(), name)).find(
        (e) => e.type === 'approval_needed',
      );
    };
    // The real local-server engine answers from here; nothing leaves the test.
    let running = true;
    let asked = 0;
    let offered: string[] = [];
    const network = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : input);
        if (url.origin !== 'http://127.0.0.1:11434')
          return network(input, init);
        if (!running) throw new TypeError('fetch failed');
        if (url.pathname === '/api/version')
          return json({ version: '0.40.22' });
        if (url.pathname === '/api/show')
          return json({
            capabilities: ['completion', 'tools'],
            // biome-ignore lint/style/useNamingConvention: Ollama protocol field.
            model_info: {
              'general.architecture': 'fixture',
              'fixture.context_length': 32768,
            },
          });
        asked++;
        const body = JSON.parse(String(init?.body ?? '{}'));
        offered = (body.tools ?? []).map(
          (t: { function: { name: string } }) => t.function.name,
        );
        const answer = response([], {}) as ReturnType<typeof tool>;
        return json({
          model: 'qwen3:4b',
          done: true,
          // biome-ignore lint/style/useNamingConvention: Ollama protocol field.
          done_reason: 'stop',
          message: {
            role: 'assistant',
            content: answer.content,
            // biome-ignore lint/style/useNamingConvention: Ollama protocol field.
            tool_calls: answer.toolCalls?.map(({ function: call }) => ({
              function: {
                name: call.name,
                arguments: JSON.parse(call.arguments),
              },
            })),
          },
        });
      },
    );
    const add = { profileId: owner.profileId, paymentTerms: 'Net 30' };
    // Another service adds at once, as before.
    expect(await say('customers_create', add)).toBeUndefined();
    const before = await customers();
    expect(before.length).toBeGreaterThan(0);

    // The app itself: its AI is the owner's choice, and lists can change.
    const { runtime } = host;
    await host.shutdown();
    host.dispose();
    host = createCookbookHost({
      runtime,
      cli,
      packageName: '@fixture/host-app',
      app: { cookbook, catalog },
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

    await save({
      mode: 'local',
      provider: 'ollama',
      baseUrl: 'http://127.0.0.1:11434',
      model: 'qwen3:4b',
    });
    const chosen = await request(
      event('/api/connect-ai', 'POST', {
        action: 'select',
        engine: 'api',
        localRevision: (await status()).apiLocalRevision,
      }),
      host.connectAi.POST,
    );
    expect(chosen.status, await chosen.clone().text()).toBe(200);
    // Removals wait even where the owner lets a larger AI remove in chat.
    await request(event('/', 'POST', {}), async (e) => {
      const saved = await host.assistantSettings.read(e);
      await host.assistantSettings.write(e, {
        settings: { ...saved.settings, requireRemovalApproval: false },
        revision: saved.revision,
      });
      return new Response();
    });
    const hold = await say('customers_create', add);
    expect(hold, JSON.stringify(errors)).toBeTruthy();
    expect(asked).toBeGreaterThan(0);
    for (const [name, args] of [
      ['customers_update', { id: before[0].id, paymentTerms: 'Net 7' }],
      ['customers_delete', { id: before[0].id }],
    ] as const)
      expect(await say(name, args), name).toBeTruthy();
    // Lists and fields directly, not through a planned run. Recipes, templates
    // and questions for the owner stay available.
    expect(offered).toContain('customers_create');
    expect(offered).toContain('lists_change');
    expect(offered.filter((name) => /^app_(add|rename)/.test(name))).toEqual(
      [],
    );
    expect(offered).toEqual(
      expect.arrayContaining(['recipes_enable', 'cookbook_apply']),
    );
    expect(await customers()).toEqual(before);
    const { id } = hold!.approval as { id: string };
    const decided = await chat(`approvals/${id}/decide`, { approve: true });
    expect(decided.status, await decided.clone().text()).toBe(200);
    expect(await customers()).toHaveLength(before.length + 1);

    // The owner may let it act more freely. What it can do stays the same.
    const allow = async (localAutonomy: string) => {
      const next = { localGrade: '' };
      await request(event('/', 'POST', {}), async (e) => {
        const saved = await host.assistantSettings.read(e);
        next.localGrade = String(saved.localGrade);
        expect(
          await host.assistantSettings.write(e, {
            settings: { ...saved.settings, localAutonomy } as never,
            revision: saved.revision,
          }),
        ).toMatchObject({ ok: true });
        return new Response();
      });
      return next;
    };
    const tools = [...offered].sort();
    const update = (paymentTerms: string, id = before[0].id) =>
      say('customers_update', { id, paymentTerms });
    const terms = async () =>
      (await customers()).find(({ id }) => id === before[0].id)?.payment_terms;
    expect((await allow('records')).localGrade).toBe('ungraded');
    expect(await update('Net 14')).toBeUndefined();
    expect(await terms()).toBe('Net 14');
    expect([...offered].sort()).toEqual(tools);
    expect(await say('customers_delete', { id: before[0].id })).toBeTruthy();
    // The owner is never asked about a record that does not exist.
    for (const id of [randomUUID(), 'Hilltop Cafe', ''])
      expect(await say('customers_delete', { id })).toBeUndefined();
    const field = { list: 'Customers', field: 'Region', kind: 'text' };
    expect(
      await say('lists_change', { action: 'add_field', ...field }),
    ).toBeTruthy();
    // Unasked is not unchecked: it changes nothing here, so it is sent back.
    const unchanged = await customers();
    expect(await say('customers_update', { id: before[0].id })).toBeUndefined();
    expect(await customers()).toEqual(unchanged);

    await allow('full');
    expect(await update('Net 21')).toBeUndefined();
    expect(await terms()).toBe('Net 21');
    // As with an online AI, removals go by the owner's own setting for them.
    const added = (await customers()).find(
      ({ id }) => !before.some((row) => row.id === id),
    )!;
    expect(await say('customers_delete', { id: added.id })).toBeUndefined();
    expect(await customers()).toHaveLength(before.length);

    await allow('ask');
    const waiting = await update('Net 28');
    expect(await terms()).toBe('Net 21');
    const other = await say('customers_update', {
      id: before[0].id,
      creditLimit: 500,
    });
    // Attention says what the chat card says, amounts included.
    const listed = await request(event('/approvals'), async (e) =>
      json((await host.attention.described(e)).items),
    );
    const { id: otherId } = other!.approval as { id: string };
    const row = (await listed.json()).find(
      ({ data }: { data: { approvalId?: string } }) =>
        data.approvalId === otherId,
    );
    expect(row.title).not.toContain('customers.update');
    expect(row.data.details).toEqual(
      expect.arrayContaining([
        { label: 'Credit limit', value: expect.stringMatching(/^500\.00/) },
      ]),
    );
    expect(row.data.args).toMatchObject({ creditLimit: 50_000 });
    const approve = async (held: typeof waiting) => {
      const { id } = held!.approval as { id: string };
      const answer = await chat(`approvals/${id}/decide`, { approve: true });
      expect(answer.status, await answer.clone().text()).toBe(200);
      return (await answer.json()).approval.status;
    };
    // Held in the conversation for years, both still wait and still apply.
    const later = Date.now() + 5 * 365 * 24 * 60 * 60_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => later);
    expect(await approve(waiting)).toBe('succeeded');
    expect(await approve(other)).toBe('succeeded');
    clock.mockRestore();
    expect(await terms()).toBe('Net 28');
    // One that would now overwrite a newer value does not run.
    const old = await update('Net 30');
    await allow('records');
    expect(await update('Net 45')).toBeUndefined();
    expect(await approve(old)).toBe('failed');
    expect(await terms()).toBe('Net 45');

    // A planned run by a model that must ask shows its changes first, even
    // where the owner turned that off for the others.
    await request(event('/', 'POST', {}), async (e) => {
      const saved = await host.assistantSettings.read(e);
      await host.assistantSettings.write(e, {
        settings: { ...saved.settings, previewBeforeApply: false },
        revision: saved.revision,
      });
      return new Response();
    });
    const previews = async () => {
      response = () => text();
      const started = await chat('runs', {
        threadId: await thread(),
        content: 'Add a list',
      });
      expect(started.status, await started.clone().text()).toBe(202);
      const { run } = await started.json();
      const checkpoint = await readAiRunCheckpoint(db, run.runId);
      await chat(`runs/${run.runId}/stop`);
      return (
        checkpoint!.state as {
          input: { execution: { previewBeforeApply: boolean } };
        }
      ).input.execution.previewBeforeApply;
    };
    await allow('full');
    expect(await previews()).toBe(false);
    await allow('ask');
    expect(await previews()).toBe(true);

    // A finished delete has no name left to show, and never an id.
    await allow('ask');
    const removal = (await say('customers_delete', { id: before[0].id }))!
      .approval as { id: string };
    const removed = await chat(`approvals/${removal.id}/decide`, {
      approve: true,
    });
    const shown = await removed.text();
    expect(shown).toContain('"succeeded"');
    expect(shown).toContain('Deleted record');
    expect(shown).not.toContain('Unknown record');

    // Closed, it is still the owner's AI: the chat stays and says what to open.
    running = false;
    const page = await request(event('/'), async (e) =>
      json(await host.load(e)),
    );
    const { assistantIntroduction } = await page.json();
    expect(assistantIntroduction).toMatchObject({ configured: true });
    expect(assistantIntroduction).not.toHaveProperty('textOnly');
    const refused = await chat(`threads/${await thread()}/messages`, {
      content: 'Hello',
      clientRequestId: randomUUID(),
    });
    expect(refused.status).toBe(503);
    expect(await refused.text()).toContain('such as Ollama');
    vi.unstubAllGlobals();
  });

  it('keeps an earlier answer from an online AI when it used a document the owner did not share', async () => {
    let sent = '';
    const say = async (id: string, content: string, reply: string) => {
      response = (messages) => {
        sent = JSON.stringify(messages);
        return { ...text(), content: reply };
      };
      await turn(id, content);
      return sent;
    };
    const id = await thread();
    await say(id, 'What is the rent?', 'The rent is 1,200.');
    expect(await say(id, 'Hi', 'Hello.')).toContain('The rent is 1,200.');
    // As a model on this computer leaves it after reading that document.
    await db.query(
      `UPDATE chat_messages SET metadata = ? WHERE content = ?`,
      JSON.stringify({ usedDocuments: [randomUUID()] }),
      'The rent is 1,200.',
    );
    const later = await say(id, 'And now?', 'Fine.');
    expect(later).not.toContain('1,200');
    expect(later).toContain('What is the rent?');
    expect(later).toContain('Hello.');
  });

  it('answers how to use the app from its own Help, when it has one', async () => {
    let offered: string[] = [];
    let sent = '';
    const ask = async () => {
      let round = 0;
      response = (messages, options) => {
        offered = (options.tools ?? []).map((t) => t.function.name);
        sent = JSON.stringify(messages);
        return ++round === 1 && offered.includes('manual_search')
          ? tool('manual_search', { query: 'approve a change' })
          : text();
      };
      await turn(await thread(), 'How do I approve a change?');
    };
    await ask();
    expect(host.help).toBeNull();
    expect(offered).not.toContain('manual_search');

    const directory = join(stateDirectory, 'help');
    await mkdir(directory);
    await writeFile(
      join(directory, '01-approving.md'),
      '# Approving changes\n\nOpen Attention to approve a change.\n',
    );
    vi.stubEnv('SMRT_APP_SHELL_MANUAL_DIR', directory);
    const { runtime } = host;
    await host.shutdown();
    host.dispose();
    host = createCookbookHost({
      runtime,
      cli,
      app: { cookbook, catalog },
      assistant: {
        ai: {
          chat: async (messages: never, options: never) =>
            response(messages, options),
        } as never,
      },
    });
    await host.init();
    // As every start of the app does.
    const roles = await RoleCollection.create({ db });
    await roles.seedSystemRoles({ seedPermissions: true });
    permissions = [
      ...(
        await (
          await PermissionResolver.create({ db })
        ).resolvePermissions(owner.id, tenantId)
      ).permissions,
    ];
    await ask();
    expect(offered).toContain('manual_search');
    expect(sent).toContain('Open Attention to approve a change.');
    expect(sent).toContain('/help/approving');
    vi.unstubAllEnvs();
  });

  it('stops using exactly the shown AI, whichever it is, and keeps everything else', async () => {
    const state = await createCookbookHostState(db, catalog, cookbook);
    const read = () => readCookbookEngineBinding(db, tenantId, owner.id);
    expect(await state.selection(tenantId, owner.id)).toBeNull();
    await state.setEmbed(tenantId, owner.id, true);
    const seen = new Set<string>();
    for (const [engine, local] of [
      ['api'],
      ['api', 'a'.repeat(64)],
      ['api', { id: 'apple-foundation-models', revision: 'macos-system-1' }],
      ['api', { id: 'fixture', revision: 'r1' }],
      ...LLAMA_MODEL_CATALOG.packs.map(
        ({ target, revision }) => ['api', { id: target.id, revision }] as const,
      ),
      ['chatgpt'],
      ['claude-code'],
      ['codex'],
    ] as const) {
      const before = await state.selection(tenantId, owner.id);
      await state.select(tenantId, owner.id, engine, local);
      const shown = (await state.selection(tenantId, owner.id))!;
      expect(shown).toMatch(/^[a-f0-9]{64}$/);
      seen.add(shown);
      // The one it replaced can no longer be stopped by an old page.
      if (before)
        expect(await state.stop(tenantId, owner.id, before)).toBe(false);
      expect((await read()).engine).toBe(engine);
      expect(await state.stop(tenantId, 'other-user', shown)).toBe(false);
      expect(await state.stop(tenantId, owner.id, shown)).toBe(true);
      expect(await read()).toEqual({ engine: null, stopped: true });
      expect(await state.selection(tenantId, owner.id)).toBeNull();
      expect(await state.stop(tenantId, owner.id, shown)).toBe(false);
      expect(await state.embed(tenantId, owner.id)).toBe(true);
      await state.select(tenantId, owner.id, engine, local);
      expect(await read()).not.toHaveProperty('stopped');
    }
    expect(seen.size).toBe(7 + LLAMA_MODEL_CATALOG.packs.length);
  });

  it('lets no AI answer after the owner stops using one, not even the default', async () => {
    const id = await thread();
    const send = () =>
      request(
        event(`/api/assistant/threads/${id}/messages`, 'POST', {
          content: 'Hello',
          clientRequestId: randomUUID(),
        }),
        host.assistant.handle,
      );
    const answer = vi.fn(response);
    response = answer;
    const post = (body: unknown, cookie = true) =>
      request(
        event('/api/connect-ai', 'POST', body, cookie),
        host.connectAi.POST,
      );
    const status = async () =>
      (await request(event('/api/connect-ai'), host.connectAi.GET)).json();
    const state = await createCookbookHostState(db, catalog, cookbook);
    await state.select(tenantId, owner.id, 'api');
    await (await send()).text();
    expect(answer).toHaveBeenCalled();
    const { selection, ...using } = await status();
    expect(using).not.toHaveProperty('stopped');
    expect((await post({ action: 'stop', selection }, false)).status).toBe(403);
    expect((await status()).selection).toBe(selection);
    expect((await post({ action: 'stop', selection })).status).toBe(200);
    const after = await status();
    expect(after).not.toHaveProperty('selection');
    expect(after).toMatchObject({ stopped: true });
    answer.mockClear();
    expect((await send()).status).toBe(503);
    const run = await request(
      event('/api/assistant/runs', 'POST', { threadId: id, content: 'Add' }),
      host.assistant.handle,
    );
    expect(run.status).toBe(409);
    expect(answer).not.toHaveBeenCalled();
  });

  describe('an API key and the choice to use it', () => {
    const Openai = { provider: 'openai', key: 'older-fixture-key' };
    const Local = {
      mode: 'local' as const,
      provider: 'ollama',
      baseUrl: 'http://127.0.0.1:11434',
      model: 'qwen3:4b',
    };
    beforeEach(async () => {
      vi.stubEnv('SMRT_SECRET_MASTER_KEY', 'ab'.repeat(32));
      // The real API engine, not the fixture's fake one.
      const { runtime } = host;
      await host.shutdown();
      host.dispose();
      host = createCookbookHost({ runtime, cli, app: { cookbook, catalog } });
      await host.init();
    });
    afterEach(() => vi.unstubAllEnvs());

    const act = async (name: string, payload: unknown) => {
      const { actions } = createInferenceSettingsPage(host.inferenceSettings);
      let result: unknown;
      await request(event('/settings/inference'), async (e) => {
        const form = new FormData();
        form.set('payload', JSON.stringify(payload));
        const post = new Request(e.url, { method: 'POST', body: form });
        result = await actions[name]({ ...e, request: post });
        return new Response();
      });
      return result as {
        ok?: boolean;
        status?: number;
        data?: { errorPresentation?: { key: string } };
      };
    };
    const status = async () =>
      (await request(event('/api/connect-ai'), host.connectAi.GET)).json();
    const defaults = async () => {
      const { load } = createInferenceSettingsPage(host.inferenceSettings);
      let page: Awaited<ReturnType<typeof load>> | undefined;
      await request(event('/settings/inference'), async (e) => {
        page = await load({ ...e, depends: () => {} } as never);
        return new Response();
      });
      return page!.defaults;
    };
    const everything = async () => ({
      binding: await readCookbookEngineBinding(db, tenantId, owner.id),
      defaults: await defaults(),
      secrets: (await db.query('SELECT name, encrypted_value FROM secrets'))
        .rows,
      ready: (await status()).apiReady,
    });
    const refused: Array<[string, Record<string, string>, string]> = [
      [
        'OpenRouter without a model',
        { provider: 'openrouter', preset: 'openrouter', key: 'new-key' },
        'ui.connect_ai.key_model_needed',
      ],
      [
        'an address without https',
        {
          provider: 'openai',
          baseUrl: 'http://192.168.1.20:8000/v1',
          key: 'new-key',
        },
        'ui.connect_ai.key_address_insecure',
      ],
      [
        'another service without its key',
        { provider: 'anthropic' },
        'ui.connect_ai.key_needed',
      ],
    ];

    it('keeps the working AI, whichever it is, when a new key is refused', async () => {
      const state = await createCookbookHostState(db, catalog, cookbook);
      const refuse = async () => {
        const before = await everything();
        expect(before.ready).toBe(true);
        for (const [name, change, key] of refused) {
          expect(await act('connectKey', change), name).toMatchObject({
            status: 400,
            data: { errorPresentation: { key } },
          });
          expect(await everything(), name).toEqual(before);
        }
      };
      expect(await act('saveDefaults', Local)).toMatchObject({ ok: true });
      const { apiLocalRevision } = await status();
      await state.select(tenantId, owner.id, 'api', apiLocalRevision);
      await refuse();
      expect(await act('connectKey', Openai)).toEqual({ ok: true });
      await state.select(tenantId, owner.id, 'codex');
      await refuse();
    });

    it.each([
      ['the key', 'secrets'],
      ['the choice of AI', '_smrt_cookbook_host'],
    ])('undoes every write when saving %s fails after the service was saved', async (_name, table) => {
      const state = await createCookbookHostState(db, catalog, cookbook);
      await act('saveDefaults', Local);
      await state.select(
        tenantId,
        owner.id,
        'api',
        (await status()).apiLocalRevision,
      );
      const before = await everything();
      for (const verb of ['INSERT', 'UPDATE'])
        await db.query(
          `CREATE TRIGGER fail_${verb} BEFORE ${verb} ON ${table} ${table === 'secrets' ? '' : `WHEN NEW.user_id = '${owner.id}'`} BEGIN SELECT RAISE(ABORT, 'disk full'); END`,
        );
      expect(await act('connectKey', Openai)).toMatchObject({
        status: 500,
        data: { errorPresentation: { key: 'ui.connect_ai.key_not_saved' } },
      });
      expect(await everything()).toEqual(before);
      for (const verb of ['INSERT', 'UPDATE'])
        await db.query(`DROP TRIGGER fail_${verb}`);
      expect(await act('connectKey', Openai)).toEqual({ ok: true });
      expect(await everything()).toMatchObject({
        binding: { engine: 'api' },
        defaults: { mode: 'byo', provider: 'openai', keySet: true },
        ready: true,
      });
    });

    it('refuses a key without a model where the host needs one, and keeps the AI in use', async () => {
      const { runtime } = host;
      await host.shutdown();
      host.dispose();
      host = createCookbookHost({
        runtime,
        cli,
        app: { cookbook, catalog },
        nativeRecipes: { providers: [], installed: [] },
      });
      await host.init();
      const chosen = { ...Openai, model: 'gpt-fixture' };
      expect(await act('connectKey', chosen)).toEqual({ ok: true });
      const before = await everything();
      expect(before.ready).toBe(true);
      const anthropic = { provider: 'anthropic', key: 'new-key' };
      expect(await act('connectKey', anthropic)).toMatchObject({
        status: 400,
        data: { errorPresentation: { key: 'ui.connect_ai.key_model_needed' } },
      });
      expect(await everything()).toEqual(before);
      // Its models are asked of that service alone, and asking saves nothing.
      const request = vi.fn(async (_url: unknown, _init?: RequestInit) =>
        Response.json({ data: [{ id: 'model-a' }] }),
      );
      vi.stubGlobal('fetch', request);
      try {
        expect(await act('listModels', anthropic)).toEqual({
          ok: true,
          models: [{ id: 'model-a', label: 'model-a' }],
        });
        request.mockResolvedValueOnce(new Response('', { status: 401 }));
        expect(await act('listModels', anthropic)).toMatchObject({
          status: 400,
          data: { errorPresentation: { key: 'ui.connect_ai.key_refused' } },
        });
      } finally {
        vi.unstubAllGlobals();
      }
      for (const [url] of request.mock.calls)
        expect(new URL(String(url)).origin).toBe('https://api.anthropic.com');
      expect(await everything()).toEqual(before);
      expect(
        await act('connectKey', { ...anthropic, model: 'model-a' }),
      ).toEqual({ ok: true });
      expect((await status()).apiReady).toBe(true);
    });

    it('uses a stored key only for the service named on screen', async () => {
      expect(await act('connectKey', Openai)).toEqual({ ok: true });
      expect((await status()).apiReady).toBe(true);
      // Same service, other model: its own key may be used again.
      expect(
        await act('connectKey', { provider: 'openai', model: 'gpt-fixture' }),
      ).toEqual({ ok: true });
      expect(await defaults()).toMatchObject({ model: 'gpt-fixture' });
      // AI settings saves its two forms apart. Naming a service without its
      // key leaves nothing to answer, never the older key's service.
      await act('saveDefaults', { mode: 'byo', provider: 'anthropic' });
      expect((await status()).apiReady).toBe(false);
      expect(await defaults()).toMatchObject({
        provider: 'anthropic',
        keySet: false,
      });
      // A key saved on its own names its service.
      expect(
        await act('saveKey', { provider: 'gemini', key: 'gemini-key' }),
      ).toMatchObject({ ok: true });
      expect(await defaults()).toMatchObject({
        provider: 'gemini',
        keySet: true,
      });
      expect((await status()).apiReady).toBe(true);
    });

    it('keeps a working local AI until its replacement has a key', async () => {
      const state = await createCookbookHostState(db, catalog, cookbook);
      await act('saveDefaults', Local);
      const { apiLocalRevision } = await status();
      await state.select(tenantId, owner.id, 'api', apiLocalRevision);
      const before = await everything();
      expect(before.ready).toBe(true);
      const Service = { mode: 'byo', provider: 'openai', model: 'gpt-fixture' };
      const refused = (key: string) => ({
        status: 400,
        data: { errorPresentation: { key } },
      });
      expect(await act('saveDefaults', Service)).toMatchObject(
        refused('ui.connect_ai.key_needed'),
      );
      expect(
        await act('saveKey', {
          ...Service,
          ...Openai,
          baseUrl: 'http://192.168.1.20:8000/v1',
        }),
      ).toMatchObject(refused('ui.connect_ai.key_address_insecure'));
      expect(await everything()).toEqual(before);
      // Saved together, it answers where the local AI did.
      expect(await act('saveKey', { ...Service, ...Openai })).toEqual({
        ok: true,
      });
      expect(await everything()).toMatchObject({
        binding: { engine: 'api' },
        defaults: { ...Service, keySet: true },
        ready: true,
      });
      expect((await status()).configured).toBe(true);
      // Another AI in use stays the one in use.
      await act('saveDefaults', Local);
      await state.select(tenantId, owner.id, 'codex');
      await act('saveKey', { ...Service, ...Openai });
      expect((await everything()).binding).toEqual({ engine: 'codex' });
    });

    it('answers a named service without a key only with its own connection', async () => {
      const target = () =>
        withTenant({ tenantId, userId: owner.id }, () =>
          resolveInferenceTarget({
            className: 'Record',
            tenantId,
            tier: 'great',
            base: { provider: 'openai', apiKey: 'fixture-env-key' },
          }),
        );
      vi.stubEnv('SMRT_AI_PROVIDER', 'openai');
      await act('saveDefaults', { mode: 'byo', provider: 'anthropic' });
      await expect(target()).rejects.toMatchObject({ reason: 'unconfigured' });
      await act('saveDefaults', { mode: 'byo', provider: 'openai' });
      expect((await target()).options).toMatchObject({ provider: 'openai' });
    });

    it('answers a named service with its own environment key beside another one', async () => {
      const state = await createCookbookHostState(db, catalog, cookbook);
      const answers = async (...env: (readonly [string, string])[]) => {
        for (const [name, value] of env) vi.stubEnv(name, value);
        const { configured } = await status();
        for (const [name] of env) vi.stubEnv(name, undefined);
        return configured;
      };
      const openai = ['OPENAI_API_KEY', 'fixture-env-openai'] as const;
      const anthropic = ['ANTHROPIC_API_KEY', 'fixture-env-other'] as const;
      await act('saveDefaults', { mode: 'byo', provider: 'anthropic' });
      await state.select(tenantId, owner.id, 'api');
      expect(await answers(openai)).toBe(false);
      expect(await answers(anthropic)).toBe(true);
      expect(await answers(openai, anthropic)).toBe(true);
      expect(
        await answers(openai, anthropic, ['SMRT_AI_PROVIDER', 'openai']),
      ).toBe(true);
      // Leaving a local AI for it needs no key typed either.
      await act('saveDefaults', Local);
      vi.stubEnv(...openai);
      const Service = { mode: 'byo', provider: 'anthropic' };
      expect(await act('saveDefaults', Service)).toMatchObject({ status: 400 });
      vi.stubEnv(...anthropic);
      expect(await act('saveDefaults', Service)).toMatchObject({ ok: true });
    });

    it('answers no caller with the saved key after "Stop using this"', async () => {
      // What a record's own AI action, an import or a job asks, as the owner.
      const target = () =>
        withTenant({ tenantId, userId: owner.id }, () =>
          resolveInferenceTarget({ className: 'Fixture', tenantId }),
        );
      const state = await createCookbookHostState(db, catalog, cookbook);
      expect(await act('connectKey', Openai)).toEqual({ ok: true });
      expect((await target()).options).toMatchObject({
        apiKey: Openai.key,
      });
      const { selection } = await status();
      expect(await state.stop(tenantId, owner.id, selection)).toBe(true);
      await expect(target()).rejects.toMatchObject({ reason: 'off' });
      // The key stays, and is offered.
      expect(await defaults()).toMatchObject({ keySet: true });
      expect((await status()).apiReady).toBe(true);
      await state.select(tenantId, owner.id, 'api');
      expect((await target()).options).toMatchObject({
        apiKey: Openai.key,
      });
    });
  });

  it('persists engine selection per user and rejects stale cookbook CAS after restart', async () => {
    const first = await createCookbookHostState(db, catalog, cookbook);
    await first.refresh(tenantId);
    await first.select(tenantId, owner.id, 'codex');
    const second = await createCookbookHostState(db, catalog, cookbook);
    expect(await second.engine(tenantId, owner.id)).toBe('codex');
    expect(await second.engine(tenantId, 'other-user')).toBeNull();
    const before = first.engineFor({ tenantId })!.state();
    const after = structuredClone(before);
    after.revision++;
    const change = {
      context: { tenantId, userId: owner.id, surface: 'assistant' as const },
      before,
      after,
      audit: {
        context: { tenantId, userId: owner.id, surface: 'assistant' as const },
        tool: 'recipes.configure' as const,
        outcome: 'changed' as const,
        summary: 'Saved',
      },
    };
    await first.commit(change);
    await expect(second.commit(change)).rejects.toThrow(/changed/);
    await second.refresh(tenantId);
    expect(second.engineFor({ tenantId })!.state().revision).toBe(
      after.revision,
    );
    const custom = '@fixture/history:PendingList';
    const bootIds = await second.enabledModelUnion(async (tenant) => {
      expect(tenant).toBe(tenantId);
      return {
        ...cookbook,
        recipes: ['host.memos'],
        features: [custom, '@fixture/missing:Unknown'],
        models: {
          version: 1,
          packageName: '@fixture/history',
          fields: {},
          lists: {
            ['PendingList']: {
              label: 'Pending list',
              icon: 'layers',
              displayField: 'name',
              fields: { name: { type: 'text' } },
            },
          },
        },
      };
    });
    expect(bootIds).toContain(MEMO);
    expect(bootIds).not.toContain(CUSTOMER); // Journal supersedes the older checkpoint.
    expect(bootIds).not.toContain(custom); // Only declared custom lists leave the fixed graph.
    expect(bootIds).toContain('@fixture/missing:Unknown');
  });
});

describe('onboarding over real cookbook tools and owner ledger', () => {
  it('counts only this tenant list rows, allowing Fresh with owner identity and another tenant records', async () => {
    const foreign = await (await TenantCollection.create({ db })).create({
      name: 'Another business',
    });
    await foreign.save();
    await withTenant({ tenantId: foreign.id! }, async () => {
      const profile = await (
        await ObjectRegistry.getCollection(PROFILE, { db })
      ).create({ name: 'Other member', typeId: profileTypeId });
      await profile.save();
      const customer = await (
        await ObjectRegistry.getCollection(CUSTOMER, { db })
      ).create({ profileId: profile.id });
      await customer.save();
    });
    let progress = await (
      await request(event('/api/onboarding'), host.onboarding)
    ).json();
    for (const change of [
      { action: 'welcome' },
      { action: 'skip' },
      { action: 'preview', id: 'fresh' },
      { action: 'apply' },
    ]) {
      const result = await request(
        event('/api/onboarding', 'POST', {
          ...change,
          revision: progress.revision,
        }),
        host.onboarding,
      );
      expect(result.status).toBe(200);
      progress = await result.json();
    }
    expect(progress).toMatchObject({
      completed: true,
      step: 'done',
      approvalId: null,
    });
    expect((await host.cookbookApp(tenantId)).cookbook.recipes).toEqual([]);
  });
  it('previews Fresh, creates a durable hold, applies only after an owner decision, then resumes done', async () => {
    await withTenant({ tenantId, userId: owner.id }, async () => {
      const customer = await (
        await ObjectRegistry.getCollection(CUSTOMER, { db })
      ).create({ profileId: owner.profileId });
      await customer.save();
    });
    const read = async () => {
      const r = await request(event('/api/onboarding'), host.onboarding);
      expect(r.status).toBe(200);
      return r.json();
    };
    let progress = await read();
    const change = async (action: string, extra = {}) => {
      const r = await request(
        event('/api/onboarding', 'POST', {
          action,
          revision: progress.revision,
          ...extra,
        }),
        host.onboarding,
      );
      expect(r.status).toBe(200);
      progress = await r.json();
    };
    await change('welcome');
    await change('skip');
    expect(progress.templates.map((t: { id: string }) => t.id)).toContain(
      'fresh',
    );
    await change('preview', { id: 'fresh' });
    expect(progress.preview.after).toEqual([]);
    await change('apply');
    expect(progress.approval.status).toBe('pending');
    expect((await host.cookbookApp(tenantId)).cookbook.recipes).toEqual([
      'host.customers',
    ]);
    const runtime = host.runtime;
    host.dispose();
    await host.shutdown();
    host.dispose();
    host = createCookbookHost({
      runtime,
      onboarding: true,
      app: { cookbook, catalog },
    });
    await host.init();
    expect((await read()).approvalId).toBe(progress.approvalId);
    const decision = await chat(`approvals/${progress.approvalId}/decide`, {
      approve: true,
    });
    expect(decision.status).toBe(200);
    progress = await read();
    expect(progress.completed).toBe(true);
    expect(progress.step).toBe('done');
    expect((await host.cookbookApp(tenantId)).cookbook.recipes).toEqual([]);
    const rest = new APIGenerator(
      { basePath: '/api', authMiddleware: () => async (req) => req },
      { db, tenantId },
    ).generateHandler();
    expect(
      (await request(event('/api/customers'), (e) => rest(e.request))).status,
    ).toBe(404);
    expect(
      (await mcp()).body.result.tools.some((t: { name: string }) =>
        /customer/.test(t.name),
      ),
    ).toBe(false);
    const loaded = await host.load(event('/'));
    expect(loaded.assistantIntroduction).toMatchObject({
      configured: false,
      lists: [],
    });
    expect(loaded.enabledModels).not.toContain(CUSTOMER);
    await withTenant({ tenantId, userId: owner.id }, async () => {
      expect(
        await (await ObjectRegistry.getCollection(CUSTOMER, { db })).count(),
      ).toBe(1);
    });
  });
  it('empty first-run setup needs one confirmation and enables the effective app subclass, STI create and linked reference labels', async () => {
    const runtime = host.runtime;
    host.dispose();
    await host.shutdown();
    host.dispose();
    host = createCookbookHost({
      runtime,
      onboarding: true,
      app: {
        cookbook: { ...cookbook, recipes: [] },
        catalog: {
          ...catalog,
          cookbooks: [
            {
              id: 'customers-template',
              name: 'Customer business',
              document: cookbook,
            },
          ],
        },
      },
    });
    await host.init();
    let progress = await (
      await request(event('/api/onboarding'), host.onboarding)
    ).json();
    const advance = async (action: string, extra = {}) => {
      const r = await request(
        event('/api/onboarding', 'POST', {
          action,
          revision: progress.revision,
          ...extra,
        }),
        host.onboarding,
      );
      expect(r.status).toBe(200);
      progress = await r.json();
    };
    await advance('welcome');
    await advance('skip');
    await advance('preview', { id: 'customers-template' });
    expect(progress.preview.after).toContain('Customers');
    await advance('apply');
    expect(progress).toMatchObject({
      step: 'done',
      completed: true,
      approvalId: null,
      approval: null,
    });
    expect(
      (await (await chat('approvals', undefined, 'GET')).json()).approvals,
    ).toEqual([]);
    const profiles = await ObjectRegistry.getCollection(PROFILE, { db });
    const before = await profiles.count();
    const made = await mcp('tools/call', {
      name: 'profile_create',
      arguments: {
        createType: '@fixture/host:Profile',
        name: 'Onboarded Ada',
        typeId: profileTypeId,
      },
    });
    expect(made.body.result?.isError).not.toBe(true);
    const rows = await profiles.list({ where: { name: 'Onboarded Ada' } });
    expect(rows).toHaveLength(1);
    expect(rows[0].constructor).toBe(Profile);
    expect(
      (
        await mcp('tools/call', {
          name: 'profile_create',
          arguments: {
            createType: '@happyvertical/smrt-profiles:Bot',
            name: 'Gated Bot',
            typeId: profileTypeId,
          },
        })
      ).body.result?.isError,
    ).toBe(true);
    expect(await profiles.count()).toBe(before + 1);
    const rest = new APIGenerator(
      { basePath: '/api', authMiddleware: () => async (req) => req },
      { db, tenantId },
    ).generateHandler();
    // Customer deliberately publishes read-only MCP; screens author through REST.
    const customer = await request(
      event('/api/customers', 'POST', { profileId: rows[0].id }),
      (e) => rest(e.request),
    );
    expect(customer.status).toBe(201);
    const referencePage = await request(event('/api/customers'), (e) =>
      rest(e.request),
    );
    expect(referencePage.status).toBe(200);
    expect(JSON.stringify(await referencePage.json())).toContain(
      'Onboarded Ada',
    );
    const linked = await (
      await ObjectRegistry.getCollection(CUSTOMER, { db })
    ).list({ displayLabel: true });
    expect(linked.map((row) => row.toJSON())).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ displayLabel: 'Onboarded Ada' }),
      ]),
    );
    const loaded = await host.load(event('/'));
    expect(loaded.enabledModels).toContain('@fixture/host:Profile');
    expect(loaded.enabledModels).not.toContain(PROFILE);
  });
  it('refuses a template write outside the session ceiling even when the live owner role grants it', async () => {
    permissions = permissions.filter((p) => p !== 'cookbook.apply');
    let progress = await (
      await request(event('/api/onboarding'), host.onboarding)
    ).json();
    for (const action of ['welcome', 'skip']) {
      const r = await request(
        event('/api/onboarding', 'POST', {
          action,
          revision: progress.revision,
        }),
        host.onboarding,
      );
      expect(r.status).toBe(200);
      progress = await r.json();
    }
    const r = await request(
      event('/api/onboarding', 'POST', {
        action: 'preview',
        id: 'fresh',
        revision: progress.revision,
      }),
      host.onboarding,
    );
    expect(r.status).toBe(403);
    expect((await host.cookbookApp(tenantId)).cookbook.recipes).toEqual([
      'host.customers',
    ]);
  });
});

const DESK_TICKET = '@fixture/host:DeskTicket';
@smrt({
  packageName: '@fixture/host',
  tableName: 'desk_tickets',
  collection: 'desk_tickets',
  api: true,
  mcp: {
    include: ['get', 'closeOut', 'markDone', 'peek', 'purgeNotes', 'reopen'],
  },
  operationPermissions: {
    closeOut: { action: 'update' },
    purgeNotes: { action: 'update' },
    reopen: { action: 'update' },
  },
})
class DeskTicket extends SmrtObject {
  @field() label = '';

  private async relabel(label: string) {
    this.label = label;
    await this.save();
    return { label };
  }
  async closeOut(): Promise<{ label: string }> {
    return this.relabel('closed');
  }
  async markDone(): Promise<{ label: string }> {
    return this.relabel('done');
  }
  async peek(): Promise<{ label: string }> {
    return { label: this.label };
  }
  // No declared effect, so an owner approves each call.
  async reopen(): Promise<{ label: string }> {
    return this.relabel('reopened');
  }
  async purgeNotes(): Promise<{ label: string }> {
    return this.relabel('purged');
  }
}
class DeskTickets extends SmrtCollection<DeskTicket> {
  static readonly _itemClass = DeskTicket;
}
ObjectRegistry.registerCollection(DESK_TICKET, DeskTickets);
// A built app reads these from its manifest; this suite is not scanned.
for (const [name, effect] of [
  ['closeOut', 'write'],
  ['markDone', 'write'],
  ['peek', 'read'],
  ['purgeNotes', 'write'],
  ['reopen', undefined],
] as const)
  ObjectRegistry.getClass(DESK_TICKET)?.methods.set(name, {
    name,
    async: true,
    isPublic: true,
    isStatic: false,
    parameters: [],
    returnType: 'Promise<{ label: string }>',
    ...(effect ? { decoratorConfig: { effect } } : {}),
  });

const NATIVE_TIMELINE = '@fixture/host:NativeTimeline';
@TenantScoped({ mode: 'required' })
@smrt({
  packageName: '@fixture/host',
  tableName: 'native_timeline_read_fixture',
})
class NativeTimeline extends SmrtObject {
  @tenantField() tenantId = '';
  @field() label = 'Recorded';
  @field({ type: 'datetime' }) occurredAt = new Date(
    '2026-12-10T01:02:03.456Z',
  );
  @field({ type: 'datetime', nullable: true }) absentAt: Date | null = null;
  @field({ type: 'datetime' }) invalidAt = new Date('2026-12-10T01:02:03.456Z');
  @field({ type: 'datetime' }) hiddenAt = new Date('2026-12-10T01:02:03.456Z');
  @field({ type: 'datetime', readPermission: 'fixture.timeline.private' })
  protectedAt = new Date('2026-12-10T01:02:03.456Z');
  @field({ type: 'datetime', sensitive: true })
  sensitiveAt = new Date('2026-12-10T01:02:03.456Z');
}

class NativeTimelines extends SmrtCollection<NativeTimeline> {
  static readonly _itemClass = NativeTimeline;
}
ObjectRegistry.registerCollection(NATIVE_TIMELINE, NativeTimelines);

it('persists owner-confirmed native recipes and excludes protected generic model transports', async () => {
  const runtime = host.runtime;
  const raw = new APIGenerator(
    { basePath: '/api', authMiddleware: () => async (req) => req },
    { db, tenantId },
  ).generateHandler();
  expect(
    (await request(event('/api/customers'), (e) => raw(e.request))).status,
  ).toBe(200);
  const local = runtime.localRuntime.bind(runtime);
  let held = false;
  runtime.localRuntime = async () =>
    ({
      ...(await local()),
      restoreSession: async (key) =>
        key === 'verified-owner-session'
          ? {
              sessionId: 'verified-owner-session-id',
              user: owner,
              tenantId,
              parent: null,
              permissionCeiling: held ? ['languages.read'] : null,
              authMethod: 'local-bootstrap',
            }
          : null,
    }) as Awaited<ReturnType<typeof runtime.localRuntime>>;
  await host.shutdown();

  const definition = languageSettingsRecipeSurface({
    catalogs: [
      {
        packageName: '@fixture/host',
        messages: ['en', 'es'].map((locale) => ({
          key: 'fixture.title',
          locale,
          template: 'Title',
        })),
      },
    ],
  });
  const registration = await definition.create(
    {
      database: async () => db,
      secretMasterKey: async () => null,
    },
    { permit: () => false },
  );
  const declared = LanguagesSettingsRecipe.relationships.offers[0];
  const recipe = {
    id: definition.recipeId,
    label: 'Language settings',
    models: [
      '@happyvertical/smrt-languages:LanguagePreferences',
      '@happyvertical/smrt-languages:LanguageOverride',
    ],
    nav: [],
    requires: [],
    relationshipPackage: '@happyvertical/smrt-languages',
    relationships: LanguagesSettingsRecipe.relationships,
  };
  const nativeCatalog = {
    ...catalog,
    recipes: [
      ...catalog.recipes.map((item) =>
        item.id === 'host.customers'
          ? {
              ...item,
              models: [...item.models, NATIVE_TIMELINE],
              options: {
                [NATIVE_TIMELINE]: {
                  fields: { hiddenAt: { visibility: 'hidden' as const } },
                },
                [CUSTOMER]: {
                  fields: { notes: { visibility: 'hidden' as const } },
                },
              },
            }
          : item,
      ),
      recipe,
    ],
    models: [
      ...catalog.models,
      { id: NATIVE_TIMELINE, name: 'NativeTimeline', packageId: 'host' },
      ...recipe.models.map((id) => ({
        id,
        name: id.split(':')[1],
        packageId: 'languages',
        exposed: !id.endsWith(':LanguageOverride'),
      })),
    ],
  };
  const nativeCookbook = {
    ...cookbook,
    recipes: [...cookbook.recipes, recipe.id],
  };
  const configure = (version: string, setupOperation = 'setMine') =>
    createCookbookHost({
      runtime,
      cli,
      app: { catalog: nativeCatalog, cookbook: nativeCookbook },
      nativeRecipes: {
        providers: [
          {
            packageName: recipe.relationshipPackage,
            packageVersion: version,
            offerId: declared.id,
            contractId: declared.interface,
            contractVersion: declared.version,
            operations: ['get', 'setMine'],
            surface: definition,
            registration,
          },
        ],
        installed: [
          {
            packageName: recipe.relationshipPackage,
            packageVersion: version,
            recipes: [recipe],
            offers: [
              {
                recipeId: recipe.id,
                offerId: declared.id,
                interface: declared.interface,
                version: declared.version,
                surface: registration,
              },
            ],
          },
        ],
        readOnlyModels: [CUSTOMER, PROFILE, NATIVE_TIMELINE],
        setupOperations: [{ recipeId: recipe.id, operation: setupOperation }],
        references: {
          [NATIVE_TIMELINE]: {
            labelField: 'label',
            permission: 'customers.read',
            readFields: [
              'occurredAt',
              'absentAt',
              'invalidAt',
              'hiddenAt',
              'protectedAt',
              'sensitiveAt',
            ],
          },
          [CUSTOMER]: {
            labelField: 'paymentTerms',
            permission: 'customers.read',
            readFields: ['status', 'notes'],
          },
        },
      },
    });
  host = configure('1.0.0');
  await (
    await RolePermissionCollection.create({ db })
  ).seedNewCatalogPermissions();
  permissions = [
    ...(
      await (
        await PermissionResolver.create({ db })
      ).resolvePermissions(owner.id, tenantId)
    ).permissions,
  ];
  await host.init();
  const state = await createCookbookHostState(
    db,
    nativeCatalog,
    nativeCookbook,
  );
  await state.refresh(tenantId);
  await state.publishModels(tenantId, nativeCookbook, 1);

  async function sessionRequest(
    path: string,
    method: string,
    body: unknown,
    handler: (event: RequestEvent) => unknown,
  ) {
    const e = event(path, method, body);
    const values = new Map([
      [host.runtime.sessionCookie.name, 'verified-owner-session'],
    ]);
    return request(
      {
        ...e,
        locals: { ...e.locals, principalKind: 'human' },
        params: {
          ...e.params,
          path: e.url.pathname.replace('/api/recipes/', ''),
        },
        cookies: {
          get: (name) => values.get(name),
          getAll: () =>
            Array.from(values, ([name, value]) => ({ name, value })),
          set: (name, value) => {
            values.set(name, value);
          },
          delete: (name) => {
            values.delete(name);
          },
          parse: () => {
            throw new Error('This fixture does not parse Set-Cookie headers');
          },
          serialize: () => {
            throw new Error('This fixture does not serialize cookies');
          },
        },
      },
      handler,
    );
  }

  const approve = (body: unknown) =>
    sessionRequest('/api/recipes/approval', 'POST', body, (e) =>
      host.recipeSurfaces?.approval(e),
    );
  const setup = (body: unknown) =>
    sessionRequest('/api/recipes/setup', 'POST', body, (e) =>
      host.recipeSurfaces?.setup(e),
    );
  const setupInput = {
    recipeId: recipe.id,
    operation: 'setMine',
    input: { locale: 'en' },
  };
  const rest = () =>
    sessionRequest('/api/recipes/language-settings', 'GET', undefined, (e) =>
      host.recipeSurfaces?.rest(e),
    );
  expect((await rest()).status).toBe(404);
  expect(
    (await setup({ ...setupInput, action: 'preview', operation: 'setTenant' }))
      .status,
  ).toBe(404);
  held = true;
  expect((await setup({ ...setupInput, action: 'preview' })).status).toBe(403);
  held = false;
  const previousPermissions = permissions;
  permissions = permissions.filter((slug) => slug !== 'languages.personalize');
  expect((await setup({ ...setupInput, action: 'preview' })).status).toBe(403);
  permissions = previousPermissions;

  const firstSetupReview = await setup({ ...setupInput, action: 'preview' });
  const staleReview = await firstSetupReview.json();
  expect(firstSetupReview.status, JSON.stringify(staleReview)).toBe(200);
  expect(staleReview.operation).toMatchObject({
    recipeId: recipe.id,
    operation: 'setMine',
  });
  await state.publishModels(
    tenantId,
    { ...nativeCookbook, features: [CUSTOMER] },
    staleReview.revision + 1,
  );
  expect(
    (
      await setup({
        ...setupInput,
        action: 'approve',
        revision: staleReview.revision,
        digest: staleReview.digest,
      })
    ).status,
  ).toBe(409);
  const setupReview = await setup({ ...setupInput, action: 'preview' });
  const reviewed = await setupReview.json();
  expect(setupReview.status).toBe(200);
  expect(
    (
      await setup({
        ...setupInput,
        input: { locale: 'es' },
        action: 'approve',
        revision: reviewed.revision,
        digest: reviewed.digest,
      })
    ).status,
  ).toBe(409);
  const confirmSetup = ({
    revision,
    digest,
  }: {
    revision: number;
    digest: string;
  }) => setup({ ...setupInput, action: 'approve', revision, digest });
  const languageRow = async () =>
    (
      await db.query(
        'SELECT value FROM _smrt_language_preferences WHERE context = ?',
        `${tenantId}/user/${owner.id}`,
      )
    ).rows;
  const setupAudit = async () =>
    (
      await db.query(
        "SELECT event FROM _smrt_cookbook_host_audit WHERE tenant_id = ? AND json_extract(event, '$.tool') = 'cookbook.native-setup'",
        tenantId,
      )
    ).rows;

  const membership = await (
    await MembershipCollection.create({ db })
  ).findByUserAndTenant(owner.id, tenantId);
  const member = await (
    await RoleCollection.create({ db })
  ).findSystemRoleBySlug('member');
  const ownerRoleId = membership?.roleId;
  if (!membership || !member?.id || !ownerRoleId)
    throw new Error('Setup test needs active owner and member roles');
  membership.roleId = member.id;
  await membership.save();
  try {
    // The original verified session still carries the former owner scopes.
    expect((await confirmSetup(reviewed)).status).toBe(403);
  } finally {
    membership.roleId = ownerRoleId;
    await membership.save();
  }
  expect(await languageRow()).toEqual([]);

  await state.publishModels(
    tenantId,
    { ...nativeCookbook, recipes: cookbook.recipes },
    reviewed.revision + 1,
  );
  expect((await confirmSetup(reviewed)).status).toBe(404);
  await state.publishModels(tenantId, nativeCookbook, reviewed.revision + 2);
  expect((await confirmSetup(reviewed)).status).toBe(409);
  expect(await languageRow()).toEqual([]);

  const auditReview = await setup({ ...setupInput, action: 'preview' });
  expect(auditReview.status).toBe(200);
  const auditProposal = await auditReview.json();
  expect(await setupAudit()).toEqual([]);
  // Abort audit only when the same SQLite transaction can see the package write.
  await db.query(`
    CREATE TRIGGER fail_native_setup_audit
    BEFORE INSERT ON _smrt_cookbook_host_audit
    WHEN json_extract(NEW.event, '$.tool') = 'cookbook.native-setup'
      AND EXISTS (
        SELECT 1 FROM _smrt_language_preferences
        WHERE context = NEW.tenant_id || '/user/' || json_extract(NEW.event, '$.actor')
      )
    BEGIN SELECT RAISE(ABORT, 'setup fixture rejects audit'); END
  `);
  try {
    const rejected = await confirmSetup(auditProposal);
    expect(rejected.status).toBe(503);
    expect(await rejected.json()).toEqual({ code: 'setup_unavailable' });
  } finally {
    await db.query('DROP TRIGGER fail_native_setup_audit');
  }
  expect(await languageRow()).toEqual([]);
  expect(await setupAudit()).toEqual([]);

  await host.shutdown();
  host = configure('1.0.0');
  await host.init();
  expect(await languageRow()).toEqual([]);
  expect(await setupAudit()).toEqual([]);
  expect((await rest()).status).toBe(404);
  expect((await confirmSetup(auditProposal)).status).toBe(409);

  const retryReview = await setup({ ...setupInput, action: 'preview' });
  expect(retryReview.status).toBe(200);
  const setupDecision = await confirmSetup(await retryReview.json());
  expect(setupDecision.status, await setupDecision.text()).toBe(200);
  expect(await languageRow()).toEqual([
    { value: JSON.stringify({ defaultLocale: 'en', enabledLocales: ['en'] }) },
  ]);
  expect(await setupAudit()).toHaveLength(1);
  expect((await rest()).status).toBe(404);
  const preapprovalTools = (await mcp()).body.result.tools as {
    name: string;
  }[];
  expect(
    preapprovalTools.some(({ name }) => name === 'language_settings_set_mine'),
  ).toBe(false);

  expect(
    isRuntimeModelEnabled('@happyvertical/smrt-languages:LanguageOverride', {
      surface: 'screen',
      tenantId,
    }),
  ).toBe(false);
  await db.query(
    'ALTER TABLE _smrt_language_overrides RENAME TO _smrt_language_overrides_test_hold',
  );
  const missing = await approve({ action: 'preview' });
  expect(missing.status).toBe(422);
  expect((await missing.json()).diagnostics).toMatchObject([
    { code: 'recipe_storage_unavailable' },
  ]);
  await db.query(
    'ALTER TABLE _smrt_language_overrides_test_hold RENAME TO _smrt_language_overrides',
  );
  const review = await approve({ action: 'preview' });
  const preview = await review.json();
  expect(review.status, JSON.stringify(preview)).toBe(200);
  expect(preview.approval.operations).toMatchObject([
    { recipeId: recipe.id, operations: ['get'] },
  ]);
  expect(
    (
      await approve({
        action: 'approve',
        revision: preview.revision,
        digest: 'different',
      })
    ).status,
  ).toBe(409);
  const decision = await approve({
    action: 'approve',
    revision: preview.revision,
    digest: preview.digest,
  });
  expect(decision.status).toBe(200);
  const active = (await decision.json()).active;
  expect((await rest()).status).toBe(200);
  const layout = await sessionRequest('/', 'GET', undefined, async (e) =>
    json(await host.load(e)),
  );
  expect(layout.status).toBe(200);
  const assistantTools = (await layout.json()).assistantToolCatalog.map(
    (tool: { definition: { name: string } }) => tool.definition.name,
  );
  expect(assistantTools).toContain('language_settings_get');
  expect(assistantTools).not.toContain('language_settings_set_mine');
  const directSetup = await sessionRequest(
    '/api/recipes/language-settings/mine',
    'POST',
    { locale: null },
    (e) => host.recipeSurfaces?.rest(e),
  );
  expect([403, 404]).toContain(directSetup.status);
  const mcpSetup = await mcp('tools/call', {
    name: 'language_settings_set_mine',
    arguments: { locale: null },
  });
  expect(mcpSetup.body.error || mcpSetup.body.result?.isError).toBeTruthy();
  expect(await languageRow()).toEqual([
    { value: JSON.stringify({ defaultLocale: 'en', enabledLocales: ['en'] }) },
  ]);
  const newSetup = { ...setupInput, input: { locale: null } };
  const afterApprovalSetupReview = await setup({
    ...newSetup,
    action: 'preview',
  });
  expect(afterApprovalSetupReview.status).toBe(200);
  const reviewedAfterApproval = await afterApprovalSetupReview.json();
  const confirmedAfterApproval = await setup({
    ...newSetup,
    action: 'approve',
    revision: reviewedAfterApproval.revision,
    digest: reviewedAfterApproval.digest,
  });
  expect(
    confirmedAfterApproval.status,
    await confirmedAfterApproval.text(),
  ).toBe(200);
  expect(await languageRow()).toEqual([]);
  const native = host.recipeSurfaces;
  if (!native) throw new Error('Expected native recipe surface');
  const denied = await native.allowed({
    user: owner,
    principalKind: 'human',
    tenantId,
    permissions: [],
  });
  expect(denied[recipe.id] ?? []).toEqual([]);
  expect(
    await native.allowed({
      user: owner,
      principalKind: 'human',
      tenantId: randomUUID(),
      permissions,
    }),
  ).toEqual({});

  for (const [method, path, body] of [
    ['GET', '/api/customers', undefined],
    ['GET', '/api/profiles', undefined],
    ['GET', '/api/customers/fixture-row/custom', undefined],
    ['POST', '/api/customers', { profileId: owner.profileId }],
    ['PUT', '/api/customers/fixture-row', { profileId: owner.profileId }],
    ['DELETE', '/api/customers/fixture-row', undefined],
  ] as const)
    expect(
      (await request(event(path, method, body), (e) => raw(e.request))).status,
    ).toBe(404);
  for (const surface of ['cli', 'assistant', 'mcp'] as const)
    expect(isRuntimeModelEnabled(CUSTOMER, { surface, tenantId })).toBe(false);
  expect(
    isRuntimeModelEnabled('@fixture/host:Profile', {
      surface: 'rest',
      tenantId,
    }),
  ).toBe(false);
  const registered = await withTenant({ tenantId }, async () =>
    (await ObjectRegistry.getCollection(CUSTOMER, { db })).create({
      profileId: owner.profileId,
      paymentTerms: 'Net 30',
      notes: 'Private details',
    }),
  );
  runtime.getCollection = (name) => ObjectRegistry.getCollection(name, { db });
  const referenceLocals = {
    user: owner,
    principalKind: 'human',
    tenantId,
    permissions: ['customers.read'],
  };
  const refs = await native.modelRows(CUSTOMER, referenceLocals);
  expect(refs).toEqual([
    { id: registered.id, paymentTerms: 'Net 30', status: 'active' },
  ]);
  const timeline = await withTenant({ tenantId }, async () =>
    (await NativeTimelines.create({ db })).create({}),
  );
  await db.query(
    'UPDATE native_timeline_read_fixture SET invalid_at = ? WHERE id = ?',
    'not-a-date',
    timeline.id,
  );
  // One value too long to be a record must not cost the others their names.
  expect(
    await native.recordNames(
      ['x'.repeat(201), String(registered.id)],
      referenceLocals,
    ),
  ).toEqual(new Map([[registered.id, 'Net 30']]));
  expect(await native.modelRows(NATIVE_TIMELINE, referenceLocals)).toEqual([
    {
      id: timeline.id,
      label: 'Recorded',
      occurredAt: '2026-12-10T01:02:03.456Z',
      absentAt: null,
    },
  ]);
  const listed = (await mcp()).body.result.tools as { name: string }[];
  expect(listed.some(({ name }) => name === 'language_settings_get')).toBe(
    true,
  );
  expect(listed.some(({ name }) => name === 'language_settings_set_mine')).toBe(
    false,
  );
  expect(listed.some(({ name }) => name.startsWith('customer_'))).toBe(false);

  await state.refresh(tenantId);
  await state.publishModels(
    tenantId,
    {
      ...nativeCookbook,
      features: [CUSTOMER],
      policies: [
        {
          scopeType: 'app',
          objectRef: CUSTOMER,
          fieldName: 'paymentTerms',
          visibility: 'hidden',
        },
      ],
    },
    preview.revision + 1,
  );
  expect((await rest()).status).toBe(200);
  expect(await native.modelRows(CUSTOMER, referenceLocals)).toEqual([
    { id: registered.id, status: 'active' },
  ]);
  await host.shutdown();
  host = configure('1.0.1');
  await host.init();
  expect((await rest()).status).toBe(200);
  expect((await approve({ action: 'revoke', id: active.id })).status).toBe(200);
  const revokedLayout = await sessionRequest('/', 'GET', undefined, async (e) =>
    json(await host.load(e)),
  );
  expect(revokedLayout.status).toBe(200);
  expect(
    (await revokedLayout.json()).assistantToolCatalog.map(
      (tool: { definition: { name: string } }) => tool.definition.name,
    ),
  ).not.toContain('language_settings_get');
  expect((await rest()).status).toBe(404);

  const reviewedAgain = await (await approve({ action: 'preview' })).json();
  expect(
    (
      await approve({
        action: 'approve',
        revision: reviewedAgain.revision,
        digest: reviewedAgain.digest,
      })
    ).status,
  ).toBe(200);
  await state.refresh(tenantId);
  await state.publishModels(
    tenantId,
    { ...nativeCookbook, recipes: cookbook.recipes },
    reviewedAgain.revision + 1,
  );
  expect((await rest()).status).toBe(404);
  await state.refresh(tenantId);
  await state.publishModels(
    tenantId,
    nativeCookbook,
    reviewedAgain.revision + 2,
  );
  expect((await rest()).status).toBe(404);
  expect((await state.nativeState(tenantId))?.approval).toBeUndefined();
  expect(() => configure('1.0.1', 'not-installed')).toThrow(/setup operation/i);
});
