import { randomUUID } from 'node:crypto';
import { getProject } from '@happyvertical/projects';
import { getTestDatabase, ObjectRegistry } from '@happyvertical/smrt-core';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectBoardCollection } from '../collections/ProjectBoards.js';
import { ProjectCollection } from '../collections/Projects.js';
import { Project } from '../models/Project.js';

vi.mock('@happyvertical/projects', () => ({ getProject: vi.fn() }));

const tenantA = '11111111-1111-4111-8111-111111111111';
const tenantB = '22222222-2222-4222-8222-222222222222';

describe.each([
  'sqlite',
  'duckdb',
  'pglite',
] as const)('canonical projects (%s)', (type) => {
  let db: DatabaseInterface;
  let projects: ProjectCollection;
  let boards: ProjectBoardCollection;

  beforeEach(async () => {
    db = await getTestDatabase({
      type,
      url: ':memory:',
      classes: [
        '@happyvertical/smrt-projects:Project',
        '@happyvertical/smrt-projects:ProjectBoard',
      ],
    });
    enableTenancy();
    projects = await ProjectCollection.create({ db });
    boards = await ProjectBoardCollection.create({ db });
    vi.mocked(getProject).mockReset();
  });

  afterEach(async () => {
    disableTenancy();
    vi.unstubAllEnvs();
    await db?.close?.();
  });

  it('keeps canonical header reads and direct object hydration independent of tracker fields', async () => {
    const id = randomUUID();
    const created = await withTenant({ tenantId: tenantA }, () =>
      projects.create({ id, title: 'Canonical', lifecycleState: 'operating' }),
    );
    expect(created.id).toBe(id);
    expect(await created.getBoard()).toBeNull();
    await expect(created.listItems()).rejects.toThrow(/no tracker board/);

    const direct = await withTenant({ tenantId: tenantA }, async () => {
      const model = new Project({ db, id });
      await model.initialize();
      return model;
    });
    expect(direct.title).toBe('Canonical');
    expect(direct.lifecycleState).toBe('operating');
    expect(getProject).not.toHaveBeenCalled();

    const loaded = await projects.get(id);
    if (!loaded) throw new Error('Expected saved project');
    loaded.tenantId = tenantB;
    await expect(loaded.save()).rejects.toThrow(/cannot change tenant/);
    await expect(
      projects.update(id, { lifecycleState: 'unknown' as never }),
    ).rejects.toThrow(/lifecycle state/);
    expect((await projects.get(id))?.tenantId).toBe(tenantA);
  });

  it('enforces tenant-safe hierarchy through create, update and moveTo', async () => {
    const root = await projects.create({ tenantId: tenantA, title: 'Root' });
    const foreign = await projects.create({
      tenantId: tenantB,
      title: 'Foreign',
    });
    const global = await projects.create({ title: 'Global' });
    const child = await withTenant({ tenantId: tenantA }, () =>
      projects.create({ title: 'Child', parentId: root.id }),
    );
    expect((await child.getParent())?.id).toBe(root.id);
    expect((await root.getDescendants()).map((project) => project.id)).toEqual([
      child.id,
    ]);
    await expect(
      withTenant({ tenantId: tenantB }, () => root.getChildren()),
    ).rejects.toThrow(/active tenant/);
    await expect(root.moveTo(child.id ?? null)).rejects.toThrow(/cycle/);
    await expect(root.moveTo(root.id ?? null)).rejects.toThrow(/cycle/);
    await expect(
      projects.update(child.id as string, { parentId: foreign.id }),
    ).rejects.toThrow(/same tenant/);
    await expect(child.moveTo(global.id ?? null)).rejects.toThrow(
      /same tenant/,
    );
    await expect(root.moveTo(randomUUID())).rejects.toThrow(/same tenant/);
    expect((await child.getParent())?.id).toBe(root.id);
    await child.moveTo(null);
    expect(await child.getParent()).toBeNull();
  });

  it('does not commit a cycle when roots are reparented concurrently', async () => {
    const one = await projects.create({ tenantId: tenantA, title: 'One' });
    const two = await projects.create({ tenantId: tenantA, title: 'Two' });
    const results = await Promise.allSettled([
      one.moveTo(two.id ?? null),
      two.moveTo(one.id ?? null),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    const stored = await projects.list({ where: { tenantId: tenantA } });
    expect(stored.filter((project) => project.parentId === null)).toHaveLength(
      1,
    );
  });

  it('uses the sole or unique default board, with explicit tenant and provider qualification', async () => {
    const project = await projects.create({
      tenantId: tenantA,
      title: 'Board owner',
    });
    const projectId = project.id as string;
    const opaque = 'board/GH-00001';
    const github = await withTenant({ tenantId: tenantA }, () =>
      boards.create({ projectId, providerProjectId: opaque }),
    );
    expect((await project.getBoard())?.id).toBe(github.id);
    await expect(
      withTenant({ tenantId: tenantB }, () =>
        boards.create({ projectId, providerProjectId: opaque }),
      ),
    ).rejects.toThrow(/same tenant/);
    await expect(
      withTenant({ tenantId: tenantB }, () => project.listItems()),
    ).rejects.toThrow(/active tenant/);
    await expect(
      withTenant({ tenantId: tenantB }, () => github.getStatuses()),
    ).rejects.toThrow(/active tenant/);
    const linear = await boards.create({
      projectId,
      tenantId: tenantA,
      providerType: 'linear',
      providerProjectId: opaque,
    });
    await expect(project.getBoard()).rejects.toThrow(/unique default/);
    expect((await projects.findByTitle('Board owner'))?.id).toBe(projectId);
    await expect(
      boards.findByProviderProjectId(opaque, tenantA),
    ).rejects.toThrow(/multiple boards/);
    expect(
      (await boards.findByProviderProjectId(opaque, tenantA, 'linear'))?.id,
    ).toBe(linear.id);
    expect(await boards.findByProviderProjectId(opaque, tenantB)).toBeNull();
    linear.isDefault = true;
    await linear.save();
    expect((await project.getBoard())?.id).toBe(linear.id);
    github.isDefault = true;
    await github.save();
    await expect(project.getBoard()).rejects.toThrow(/unique default/);
    expect(getProject).not.toHaveBeenCalled();
  });
});

describe('canonical project permissions', () => {
  it('keeps the original project commands, with no generated board surface', () => {
    const project = ObjectRegistry.getConfig(
      '@happyvertical/smrt-projects:Project',
    );
    expect(project.api).toMatchObject({
      include: ['list', 'get', 'create', 'update'],
    });
    expect(project.mcp).toMatchObject({
      include: ['list', 'get', 'sync', 'addItem', 'updateItemStatus'],
    });
    expect(project.cli).toMatchObject({
      include: [
        'list',
        'get',
        'sync',
        'addItem',
        'updateItemStatus',
        'listItems',
      ],
    });
    expect(
      ObjectRegistry.getConfig('@happyvertical/smrt-projects:ProjectBoard'),
    ).toMatchObject({
      api: false,
      mcp: false,
      cli: false,
    });
  });
});
