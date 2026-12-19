// @vitest-environment jsdom
import {
  createMcpAppServer,
  type McpAppPrincipal,
  toMcpWorkflowTool,
} from '@happyvertical/smrt-app-mcp';
import { getTestDatabase } from '@happyvertical/smrt-core';
import { APIGenerator } from '@happyvertical/smrt-core/generators';
import { disableTenancy, enableTenancy } from '@happyvertical/smrt-tenancy';
import { render } from '@happyvertical/smrt-vitest/svelte';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  type WorkItemClaimActor,
  WorkItemClaimsService,
} from '../claims/service.js';
import { WorkItemCollection } from '../collections/WorkItems.js';
import { createWorkItemRestClient } from '../svelte/work-items/client.js';
import WorkItemTools from '../svelte/work-items/WorkItemTools.svelte';
import { runWorkItemCommand } from '../work-item-surface/cli.js';
import { WORK_ITEM_OPERATIONS } from '../work-item-surface/operations.js';
import { createWorkItemSurface } from '../work-item-surface/surface.js';
import { WorkItemClaimableService } from '../work-items/queue.js';
import {
  seedWorkItemClaimFixture,
  workItemClaimFixtureClasses,
} from './work-item-claim-fixture.js';

let db: DatabaseInterface;
let fixture: Awaited<ReturnType<typeof seedWorkItemClaimFixture>>;
let surface: ReturnType<typeof createWorkItemSurface>;
const itemHref = (id: string) => `/work/items/${id}?from=queue#details`;
type RegisteredTool = {
  name: string;
  execute: (input: Record<string, unknown>) => Promise<string>;
};
const tools = new Map<string, RegisteredTool>();

beforeEach(async () => {
  enableTenancy();
  db = await getTestDatabase({
    type: 'sqlite',
    url: ':memory:',
    classes: workItemClaimFixtureClasses,
  });
  fixture = await seedWorkItemClaimFixture(db);
  const claims = new WorkItemClaimsService({ db, authorize: () => true });
  const claimable = new WorkItemClaimableService({
    db,
    claims,
    authorizeRead: () => true,
  });
  surface = createWorkItemSurface({
    claims,
    claimable,
    permit: () => true,
    itemHref,
  });
  tools.clear();
  Object.defineProperty(document, 'modelContext', {
    configurable: true,
    value: {
      async registerTool(
        tool: RegisteredTool,
        options?: { signal?: AbortSignal },
      ) {
        tools.set(tool.name, tool);
        options?.signal?.addEventListener('abort', () =>
          tools.delete(tool.name),
        );
      },
    },
  });
});
afterEach(async () => {
  Reflect.deleteProperty(document, 'modelContext');
  disableTenancy();
  await db?.close?.();
});

function client(actor: WorkItemClaimActor | null) {
  return createWorkItemRestClient({
    basePath: 'https://host.test/api',
    fetch: (input, init) => {
      const request = new Request(input, init);
      return surface.rest(request, {
        path: new URL(request.url).pathname.slice('/api'.length),
        actor,
      });
    },
  });
}

function mcp() {
  return createMcpAppServer({
    serverInfo: { name: 'work-items', version: '1.0.0' },
    smrtOptions: () => ({ db }),
    auditSink: { record: async () => {} },
    allowedClassNames: [
      '@happyvertical/smrt-projects:WorkItem',
      '@happyvertical/smrt-projects:WorkItemClaim',
    ],
    confirmTools: Object.values(WORK_ITEM_OPERATIONS)
      .filter(({ effect }) => effect === 'write')
      .map(({ tool }) => tool),
    workflowTools: surface
      .mcpTools<McpAppPrincipal>((p) =>
        p.id && p.tenantId ? { userId: p.id, tenantId: p.tenantId } : null,
      )
      .map(toMcpWorkflowTool),
    toolScopes: surface.toolScopes(),
    toolPolicy: () => true,
  });
}

it('mounts REST, MCP, CLI and browser registrations on one real claim lifecycle', async () => {
  const { alice, workItemId } = fixture;
  const browser = client(alice);
  const listed = await browser.list({});
  expect(listed.items).toEqual([
    expect.objectContaining({ id: workItemId, href: itemHref(workItemId) }),
  ]);
  const input = { workItemId, expectedVersion: listed.items[0].version };
  const principal = {
    id: alice.userId,
    tenantId: alice.tenantId,
    scopes: Object.values(WORK_ITEM_OPERATIONS).map(
      ({ permission }) => permission,
    ),
  };
  const server = mcp();
  const discovery = await server.listTools({ principal });
  const names = discovery.map(({ name }) => name);
  expect(names).toEqual(
    expect.arrayContaining(
      Object.values(WORK_ITEM_OPERATIONS).map(({ tool }) => tool),
    ),
  );
  expect(
    names.filter((name) => /^workitem(assignment|claim)_/i.test(name)),
  ).toEqual([]);
  expect(
    names.filter((name) =>
      /^workitem_(create|update|delete|save)$/i.test(name),
    ),
  ).toEqual([]);
  const unconfirmed = await server.callTool({
    name: WORK_ITEM_OPERATIONS.claim.tool,
    arguments: input,
    principal,
  });
  expect(unconfirmed.isError).toBe(true);
  expect((await browser.list({})).items).toHaveLength(1);
  const acquired = (await runWorkItemCommand(
    [
      'claim',
      '--work-item-id',
      workItemId,
      '--expected-version',
      String(input.expectedVersion),
    ],
    (name, args) =>
      server.callTool({
        name,
        arguments: { ...args, confirm: true },
        principal,
      }),
  )) as Awaited<ReturnType<typeof server.callTool>>;
  expect(acquired.isError).not.toBe(true);
  expect(acquired.structuredContent).toMatchObject({
    claim: { workItemId, state: 'active' },
  });
  const { claim } = acquired.structuredContent as {
    claim: { generation: number; version: number };
  };
  expect((await browser.list({})).items).toEqual([]);

  const confirmWrite = vi
    .fn()
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true);
  const view = render(WorkItemTools, { client: browser, confirmWrite });
  await vi.waitFor(() =>
    expect(tools.size).toBe(Object.keys(WORK_ITEM_OPERATIONS).length),
  );
  await expect(browser.current({ workItemId })).resolves.toEqual({
    claim: expect.objectContaining({
      generation: claim.generation,
      version: claim.version,
      state: 'active',
    }),
  });
  await expect(client(fixture.bob).current({ workItemId })).resolves.toEqual({
    claim: null,
  });
  const tool = tools.get(WORK_ITEM_OPERATIONS.release.tool);
  if (!tool) throw new Error('Expected registered release tool.');
  const fence = {
    workItemId,
    generation: claim.generation,
    version: claim.version,
  };
  await expect(tool.execute(fence)).rejects.toThrow('did not allow');
  expect((await browser.list({})).items).toEqual([]);
  expect(JSON.parse(await tool.execute(fence))).toMatchObject({
    claim: { state: 'released' },
  });
  expect((await browser.list({})).items).toHaveLength(1);

  view.unmount();
  await vi.waitFor(() => expect(tools.size).toBe(0));
});

it('rejects untrusted identity inputs, anonymous access and a different tenant', async () => {
  const { alice, workItemId } = fixture;
  const version = (await client(alice).list({})).items[0].version;
  const input = { workItemId, expectedVersion: version };
  const forged = new Request('https://host.test/api/work-items/claim', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      ...input,
      userId: alice.userId,
      tenantId: alice.tenantId,
    }),
  });
  expect(
    (await surface.rest(forged, { actor: alice, path: '/work-items/claim' }))
      .status,
  ).toBe(400);
  await expect(client(null).claim(input)).rejects.toMatchObject({
    status: 401,
  });
  await expect(client(fixture.foreign).claim(input)).rejects.toMatchObject({
    status: 409,
  });
  await expect(client(alice).claim(input)).resolves.toMatchObject({
    claim: { workItemId },
  });
});

it('preserves generated Issue reads without exposing a generated mutation route', async () => {
  const { alice, foreign, workItemId } = fixture;
  let caller = alice;
  const api = new APIGenerator(
    {
      basePath: '/api',
      resolvePrincipal: () => ({
        authenticated: true,
        userId: caller.userId,
        tenantId: caller.tenantId,
        permissions: new Set(['issues.update']),
      }),
    },
    { db },
  );
  api.registerCollection('issues', await WorkItemCollection.create({ db }));
  const handler = api.generateHandler();
  const item = `https://host.test/api/issues/${workItemId}`;
  expect((await handler(new Request(item))).status).toBe(200);
  const bad = await handler(
    new Request(item, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ version: 77, title: 'Unexpected write' }),
    }),
  );
  expect(bad.ok).toBe(false);
  expect((await client(alice).list({})).items[0]).toMatchObject({
    title: 'Claims proof',
    version: 0,
  });
  caller = foreign;
  expect((await handler(new Request(item))).status).toBe(404);
});

it('finds an item by key over REST, MCP and the CLI, and rejects unknown or malformed keys', async () => {
  const { alice, workItemId } = fixture;
  await db.query('UPDATE work_items SET key = ?, key_number = 7', 'WORK-7');
  const found = await client(alice).get({ key: 'WORK-7' });
  expect(found.item).toMatchObject({
    id: workItemId,
    key: 'WORK-7',
    href: itemHref(workItemId),
  });
  expect((await client(alice).list({})).items[0]).toMatchObject({
    key: 'WORK-7',
  });
  const principal = {
    id: alice.userId,
    tenantId: alice.tenantId,
    scopes: [WORK_ITEM_OPERATIONS.get.permission],
  };
  const server = mcp();
  const viaCli = (await runWorkItemCommand(
    ['get', '--key', 'WORK-7'],
    (name, args) => server.callTool({ name, arguments: args, principal }),
  )) as Awaited<ReturnType<typeof server.callTool>>;
  expect(viaCli.structuredContent).toMatchObject({
    item: { id: workItemId, key: 'WORK-7' },
  });
  await expect(client(alice).get({ key: 'WORK-8' })).rejects.toThrow();
  await expect(client(alice).get({ key: 'work 7' })).rejects.toThrow();
});

it('carries claim attribution through the surface and rejects oversized values', async () => {
  const { alice, workItemId } = fixture;
  const browser = client(alice);
  const { items } = await browser.list({});
  const base = { workItemId, expectedVersion: items[0].version };
  await expect(
    browser.claim({ ...base, runtime: 'x'.repeat(129) }),
  ).rejects.toThrow();
  await expect(
    browser.claim({ ...base, session: 7 as unknown as string }),
  ).rejects.toThrow();
  const { claim } = await browser.claim({
    ...base,
    runtime: 'Claude Code',
    branch: 'feat/work-phase-b-gaps',
    handoff: '{"next":"review"}',
  });
  expect(claim.attribution).toEqual({
    runtime: 'Claude Code',
    branch: 'feat/work-phase-b-gaps',
    handoff: '{"next":"review"}',
  });
  const released = await browser.release({
    workItemId,
    generation: claim.generation,
    version: claim.version,
    reason: 'Done',
  });
  expect(released.claim.attribution).toMatchObject({
    runtime: 'Claude Code',
    reason: 'Done',
  });
});

it('replays a claim sent again with the same request key', async () => {
  const { agent, workItemId } = fixture;
  const browser = client(agent);
  const [{ version }] = (await browser.list({})).items;
  const input = {
    workItemId,
    expectedVersion: version,
    leaseMs: 60_000,
    requestKey: 'lost-response',
  };
  const first = await browser.claim(input);
  const again = await browser.claim(input);
  expect(again.claim).toMatchObject({
    generation: first.claim.generation,
    version: first.claim.version,
    state: 'active',
  });
  await browser.release({
    workItemId,
    generation: first.claim.generation,
    version: first.claim.version,
  });
  await expect(browser.claim(input)).rejects.toMatchObject({
    code: 'conflict',
  });
});

it('denies get without its own permission', async () => {
  const { alice } = fixture;
  const claims = new WorkItemClaimsService({ db, authorize: () => true });
  const guarded = createWorkItemSurface({
    claims,
    claimable: new WorkItemClaimableService({
      db,
      claims,
      authorizeRead: () => true,
    }),
    permit: (_actor, operation) =>
      operation.permission !== WORK_ITEM_OPERATIONS.get.permission,
    itemHref,
  });
  const response = await guarded.rest(
    new Request('https://host.test/api/work-items/get', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: 'WORK-7' }),
    }),
    { path: '/work-items/get', actor: alice },
  );
  expect(response.status).toBe(403);
});
