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
import {
  type TenantContextData,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

function context(
  userId: string,
  actorKind?: 'person' | 'agent',
): TenantContextData {
  return {
    tenantId: TENANT,
    userId,
    permissions: new Set(),
    ...(actorKind ? { metadata: { actorKind } } : {}),
  };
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

  it('resolves the kind from context and fails closed to agent', async () => {
    const person = await withTenant(context('u1', 'person'), async () =>
      resolveAmbientActor(),
    );
    expect(person).toEqual({ tenantId: TENANT, id: 'u1', kind: 'person' });
    const unmarked = await withTenant(context('u2'), async () =>
      resolveAmbientActor(),
    );
    expect(unmarked.kind).toBe('agent');
    const claimed = await withTenant(context('u3', 'agent'), async () =>
      resolveAmbientActor(),
    );
    expect(claimed.kind).toBe('agent');
    await expect(
      withTenant({ tenantId: TENANT, permissions: new Set() }, async () =>
        resolveAmbientActor(),
      ),
    ).rejects.toBeInstanceOf(RoadmapError);
  });

  it('runs the whole flow over REST; an agent cannot confirm sign-off, a person can', async () => {
    const agent = context('agent-7');
    const person = context('person-7', 'person');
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
