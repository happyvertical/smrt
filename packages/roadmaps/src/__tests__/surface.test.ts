/**
 * Every roadmap operation reaches REST, MCP and the CLI (UI/API/MCP parity);
 * generic writes stay closed so no service rule can be skipped; the acting
 * kind comes from the ambient context and fails closed to `agent`.
 */

import {
  getTestDatabase,
  MCPGenerator,
  ObjectRegistry,
} from '@happyvertical/smrt-core';
import { APIGenerator } from '@happyvertical/smrt-core/generators';
import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { ProfileCollection } from '@happyvertical/smrt-profiles';
import {
  type TenantContextData,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import { UserCollection } from '@happyvertical/smrt-users';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { resolveAmbientActor } from '../actor.js';
import { RoadmapItemCollection } from '../collections/RoadmapItemCollection.js';
import { RoadmapError } from '../types.js';
import { ROADMAP_CLASSES } from './helpers/fixture.js';

const PACKAGE = '@happyvertical/smrt-roadmaps';
const READ_ONLY = [
  'RoadmapGroup',
  'RoadmapBlocker',
  'RoadmapWorkLink',
  'RoadmapChange',
];
const OPERATIONS = [
  'roadmapItems',
  'neededFor',
  'itemsByGroup',
  'readyToStart',
  'blockedItems',
  'waitingOnOwner',
  'itemHistory',
  'availableTemplates',
  'seedGroups',
  'addGroup',
  'removeGroup',
  'renameGroup',
  'addItem',
  'proposeItem',
  'acceptItem',
  'updateItem',
  'setStatus',
  'removeItem',
  'addBlocker',
  'removeBlocker',
  'setWaiting',
  'clearWaiting',
  'attachEvidence',
  'requestSignOff',
  'confirmSignOff',
  'linkWork',
  'unlinkWork',
  'reportLinkCompleted',
  'applyTemplate',
];

type SurfaceConfig = {
  api?: { include?: string[] };
  mcp?: { include?: string[] };
  cli?: { include?: string[] };
};

function config(name: string): SurfaceConfig {
  const registered = ObjectRegistry.getClassInPackage(PACKAGE, name);
  expect(registered, `${name} must be registered`).toBeTruthy();
  return (registered as { config: SurfaceConfig }).config;
}

const TENANT = crypto.randomUUID();

function context(userId: string): TenantContextData {
  return { tenantId: TENANT, userId, permissions: new Set() };
}

/** Users by id: a person (human profile), a bot profile, a service principal. */
const USERS = new Map<
  string,
  { principalKind: string | null; profileId: string | null }
>();
const PROFILE_TYPES = new Map<string, string>();

function addUser(
  id: string,
  slug: string,
  principalKind: string | null = null,
) {
  USERS.set(id, { principalKind, profileId: `profile-${id}` });
  PROFILE_TYPES.set(`profile-${id}`, slug);
}

function mockUsers() {
  vi.spyOn(UserCollection, 'create').mockResolvedValue({
    get: async ({ id }: { id: string }) =>
      USERS.has(id) ? { id, ...USERS.get(id) } : null,
  } as never);
  vi.spyOn(ProfileCollection, 'create').mockResolvedValue({
    get: async ({ id }: { id: string }) =>
      PROFILE_TYPES.has(id)
        ? { id, getTypeSlug: async () => PROFILE_TYPES.get(id) }
        : null,
  } as never);
}

describe('generated surface', () => {
  it.each(READ_ONLY)('%s exposes list/get only on every transport', (name) => {
    for (const className of [name, `${name}Collection`]) {
      const surface = config(className);
      expect(surface.api?.include).toEqual(['list', 'get']);
      expect(surface.mcp?.include).toEqual(['list', 'get']);
      expect(surface.cli?.include).toEqual(['list', 'get']);
    }
  });

  it('exposes every operation on REST, MCP and CLI, with no generic write', () => {
    for (const className of ['RoadmapItem', 'RoadmapItemCollection']) {
      const surface = config(className);
      for (const transport of ['api', 'mcp', 'cli'] as const) {
        const include = surface[transport]?.include ?? [];
        expect(include.slice().sort(), `${className} ${transport}`).toEqual(
          ['list', 'get', ...OPERATIONS].sort(),
        );
        for (const verb of ['create', 'update', 'delete'])
          expect(include).not.toContain(verb);
      }
    }
  });

  it('declares every operation as a method of the collection', () => {
    const proto = RoadmapItemCollection.prototype as unknown as Record<
      string,
      unknown
    >;
    for (const operation of OPERATIONS)
      expect(typeof proto[operation], operation).toBe('function');
  });

  it('generates an MCP tool for every operation and no write tool for a model', async () => {
    const tools = (await new MCPGenerator().generateTools()).map(
      (tool) => tool.name,
    );
    const ours = tools.filter((name) => /roadmap/i.test(name));
    for (const operation of OPERATIONS) {
      expect(
        ours.some((name) =>
          name.toLowerCase().includes(operation.toLowerCase()),
        ),
        `MCP tool for ${operation}`,
      ).toBe(true);
    }
    for (const name of ours)
      expect(name).not.toMatch(/_(create|update|delete)$/);
  });
});

describe('REST and ambient actor', () => {
  beforeEach(() => {
    USERS.clear();
    PROFILE_TYPES.clear();
    addUser('u1', 'person');
    addUser('person-7', 'person');
    addUser('bot-7', 'bot');
    addUser('svc-7', 'person', 'service');
    mockUsers();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  let db: DatabaseInterface;
  let handler: (req: Request) => Promise<Response>;

  beforeAll(async () => {
    db = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: ROADMAP_CLASSES,
    });
    const api = new APIGenerator(
      {
        basePath: '/api',
        authMiddleware: () => async (req: Request) => req,
      },
      { db },
    );
    api.registerCollection(
      'roadmap-items',
      await RoadmapItemCollection.create({ db }),
    );
    handler = api.generateHandler();
  });

  afterAll(async () => {
    await (db as { close?: () => Promise<void> }).close?.();
  });

  const call = (ctx: TenantContextData, path: string, body: unknown) =>
    withTenant(ctx, async () => {
      const response = await handler(
        new Request(`http://localhost/api/roadmap-items${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
      );
      return {
        status: response.status,
        body: (await response.json()) as Record<string, any>,
      };
    });

  const kindOf = (ctx: TenantContextData) =>
    withTenant(ctx, async () => (await resolveAmbientActor({ db })).kind);

  it('classifies a human user as person and fails closed to agent otherwise', async () => {
    const person = await withTenant(context('u1'), async () =>
      resolveAmbientActor({ db }),
    );
    expect(person).toEqual({ tenantId: TENANT, id: 'u1', kind: 'person' });
    // A bot profile, a service principal, an unknown user: all agents.
    expect(await kindOf(context('bot-7'))).toBe('agent');
    expect(await kindOf(context('svc-7'))).toBe('agent');
    expect(await kindOf(context('nobody'))).toBe('agent');
    // The old unproven markers no longer make anyone a person.
    expect(
      await kindOf({
        ...context('bot-7'),
        metadata: { actorKind: 'person' },
      }),
    ).toBe('agent');
    await expect(
      withTenant({ tenantId: TENANT, permissions: new Set() }, async () =>
        resolveAmbientActor({ db }),
      ),
    ).rejects.toBeInstanceOf(RoadmapError);
  });

  it('refuses a bot-profile principal sign-off and an unauthenticated MCP call, and allows a human', async () => {
    const subject = { metaType: '@test/app:Product', metaId: 'product-bot' };
    const added = await call(context('bot-7'), '/addItem', {
      ...subject,
      title: 'Privacy policy',
      groupKey: 'legal',
      needsOwnerSignOff: true,
    });
    const itemId = added.body.result.id as string;
    await call(context('bot-7'), '/requestSignOff', { itemId });
    expect(
      (await call(context('bot-7'), '/confirmSignOff', { itemId })).status,
    ).toBe(403);
    // An MCP-style call with no human principal (no user) cannot act at all.
    expect(
      (
        await call(
          { tenantId: TENANT, permissions: new Set() },
          '/confirmSignOff',
          { itemId },
        )
      ).status,
    ).toBe(403);
    expect(
      (await call(context('person-7'), '/confirmSignOff', { itemId })).status,
    ).toBe(200);
  });

  it('runs the whole flow over REST; an agent cannot confirm sign-off, a person can', async () => {
    const agent = context('bot-7');
    const person = context('person-7');
    const subject = { metaType: '@test/app:Product', metaId: 'product-rest' };

    const added = await call(agent, '/addItem', {
      ...subject,
      title: 'Terms',
      groupKey: 'legal',
      needsOwnerSignOff: true,
    });
    expect(added.status).toBe(200);
    const itemId = added.body.result.id as string;
    expect(itemId).toBeTruthy();

    const early = await call(agent, '/setStatus', { itemId, status: 'done' });
    expect(early.status).toBe(403);
    expect(JSON.stringify(early.body)).toContain('person');

    expect(
      (await call(agent, '/requestSignOff', { itemId, evidence: 'v3' })).status,
    ).toBe(200);
    const refused = await call(agent, '/confirmSignOff', { itemId });
    expect(refused.status).toBe(403);

    const confirmed = await call(person, '/confirmSignOff', { itemId });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.result.status).toBe('done');

    const listed = await call(agent, '/roadmapItems', subject);
    expect(listed.status).toBe(200);
    expect(JSON.stringify(listed.body)).toContain('Terms');
  });

  it('refuses generic create, update and delete', async () => {
    const created = await withTenant(context('agent-8'), async () => {
      const response = await handler(
        new Request('http://localhost/api/roadmap-items', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            metaType: 't',
            metaId: 'x',
            title: 'sneak',
            groupKey: 'legal',
            status: 'done',
          }),
        }),
      );
      return response.status;
    });
    expect(created).toBeGreaterThanOrEqual(400);
  });
});
