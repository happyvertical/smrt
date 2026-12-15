import { randomUUID } from 'node:crypto';
import { getProject } from '@happyvertical/projects';
import { getTestDatabase, ObjectRegistry } from '@happyvertical/smrt-core';
import {
  disableTenancy,
  enableTenancy,
  getCurrentTenant,
  isSystemContext,
  withSystemContext,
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
const externalProjectRef = {
  product: 'work',
  tenantId: tenantB,
  projectId: 'remote-project',
  projectTypeKey: 'future-remote-type',
};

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

  it('round-trips optional correlation through authorized Project creates and updates', async () => {
    const created = await withTenant({ tenantId: tenantA }, () =>
      projects.create({ title: 'Cross-deployment', externalProjectRef }),
    );
    const id = created.id as string;
    expect(created.externalProjectRef).toEqual(externalProjectRef);
    expect(created.tenantId).toBe(tenantA);
    expect(created.projectTypeKey).toBeNull();
    expect(await created.getBoard()).toBeNull();
    expect(created.toJSON()).toMatchObject({ externalProjectRef });

    const reload = () =>
      withTenant({ tenantId: tenantA }, () =>
        projects.get(id, { cache: false }),
      );
    expect((await reload())?.externalProjectRef).toEqual(externalProjectRef);
    expect(
      await withTenant({ tenantId: tenantB }, () => projects.get(id)),
    ).toBeNull();
    expect(
      await withTenant({ tenantId: tenantB }, () =>
        projects.update(id, { externalProjectRef: null }),
      ),
    ).toBeNull();

    const updated = {
      product: 'work',
      tenantId: tenantB,
      projectId: 'replacement',
    };
    await expect(
      withTenant({ tenantId: tenantA }, () =>
        projects.update(id, {
          externalProjectRef: updated,
          projectTypeKey: 'job',
        }),
      ),
    ).rejects.toMatchObject({
      code: 'VALIDATION_PROJECT_TYPE_AUTHORITY_REQUIRED',
    });
    expect((await reload())?.externalProjectRef).toEqual(externalProjectRef);
    await withTenant({ tenantId: tenantA }, () =>
      projects.update(id, { externalProjectRef: updated }),
    );
    expect((await reload())?.externalProjectRef).toEqual(updated);
    await withTenant({ tenantId: tenantA }, () =>
      projects.update(id, { externalProjectRef: null }),
    );
    expect((await reload())?.externalProjectRef).toBeNull();
    const legacy = await withTenant({ tenantId: tenantA }, () =>
      projects.create({ title: 'Unlinked' }),
    );
    expect(legacy.externalProjectRef).toBeNull();
  });

  it('rejects malformed correlation on create, update and hydration without persisting partial changes', async () => {
    const create = (input: Parameters<typeof projects.create>[0]) =>
      withTenant({ tenantId: tenantA }, () => projects.create(input));
    for (const malformed of [
      { ...externalProjectRef, tenantId: '/invalid' },
      { ...externalProjectRef, projectId: undefined },
      { ...externalProjectRef, unknown: true },
      [externalProjectRef],
      JSON.stringify(externalProjectRef),
    ]) {
      await expect(
        create({
          title: 'Invalid',
          projectId: 'must-not-create-a-board',
          externalProjectRef: malformed as typeof externalProjectRef,
        }),
      ).rejects.toThrow(/external project reference/i);
    }
    expect(await projects.findByTitle('Invalid')).toBeNull();
    expect(
      await boards.findByProviderProjectId('must-not-create-a-board', tenantA),
    ).toBeNull();

    const created = await create({ title: 'Keep', externalProjectRef });
    const id = created.id as string;
    const malformed = { ...externalProjectRef, projectId: 'unsafe/path' };
    await expect(
      withTenant({ tenantId: tenantA }, () =>
        projects.update(id, {
          title: 'Changed',
          externalProjectRef: malformed,
        }),
      ),
    ).rejects.toThrow(/external project reference/i);
    expect(await projects.get(id, { cache: false })).toMatchObject({
      title: 'Keep',
      externalProjectRef,
    });
    await db.query(
      'UPDATE projects SET external_project_ref = ? WHERE id = ?',
      JSON.stringify(malformed),
      id,
    );
    await expect(
      withTenant({ tenantId: tenantA }, () =>
        projects.get(id, { cache: false }),
      ),
    ).rejects.toThrow(/external project reference/i);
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

  function stubTrackerProviders() {
    const calls: Array<{ id: string; tenant: string | null; system: boolean }> =
      [];
    vi.stubEnv('PROJECT_SCOPE_TEST_TOKEN', 'fixture-token');
    vi.mocked(getProject).mockImplementation(async ({ projectId }) => {
      calls.push({
        id: projectId,
        tenant: getCurrentTenant()?.tenantId ?? null,
        system: isSystemContext(),
      });
      return {
        getProject: async () => ({
          title: 'Provider title',
          description: '',
          owner: '',
          url: '',
          statuses: [{ name: 'Todo' }],
          fields: [],
        }),
        listItems: async () => [{ id: 'item', status: 'Todo', type: 'Issue' }],
        listStatuses: async () => [{ name: 'Todo' }],
      } as never;
    });
    return calls;
  }

  async function seedTracker(
    projectId: string,
    label: string,
    tenantId: string | null,
  ) {
    return projects.create({
      projectId,
      title: label,
      tenantId,
      tokenConfigKey: 'PROJECT_SCOPE_TEST_TOKEN',
    });
  }

  it('runs trusted system batches in each board scope and limits tenant and bare views', async () => {
    const alpha = await seedTracker('shared-provider-id', 'Alpha', tenantA);
    const beta = await seedTracker('shared-provider-id', 'Beta', tenantB);
    const global = await seedTracker('global-provider-id', 'Global', null);
    await projects.create({ tenantId: tenantB, title: 'Boardless' });
    const calls = stubTrackerProviders();
    const expectedSystem = [
      { id: 'global-provider-id', tenant: null, system: true },
      { id: 'shared-provider-id', tenant: tenantA, system: false },
      { id: 'shared-provider-id', tenant: tenantB, system: false },
    ];
    const ids = (rows: Project[]) => rows.map((project) => project.id).sort();
    const allIds = [alpha.id, beta.id, global.id].sort();

    expect(
      ids(await withSystemContext(() => projects.findByProvider('github'))),
    ).toEqual(allIds);
    expect(
      ids(
        await withSystemContext(() => projects.findWithItemsInStatus('Todo')),
      ),
    ).toEqual(allIds);
    expect(calls).toHaveLength(3);
    expect(calls).toEqual(expect.arrayContaining(expectedSystem));

    calls.length = 0;
    expect(
      ids(await withSystemContext(() => projects.syncAll({ force: true }))),
    ).toEqual(allIds);
    expect(calls).toHaveLength(3);
    expect(calls).toEqual(expect.arrayContaining(expectedSystem));

    calls.length = 0;
    await withTenant({ tenantId: tenantA }, async () => {
      expect(ids(await projects.findByProvider('github'))).toEqual([alpha.id]);
      expect(ids(await projects.findWithItemsInStatus('Todo'))).toEqual([
        alpha.id,
      ]);
      expect(ids(await projects.syncAll({ force: true }))).toEqual([alpha.id]);
    });
    expect(calls).toEqual([
      { id: 'shared-provider-id', tenant: tenantA, system: false },
      { id: 'shared-provider-id', tenant: tenantA, system: false },
    ]);

    calls.length = 0;
    expect(ids(await projects.findByProvider('github'))).toEqual([global.id]);
    expect(ids(await projects.findWithItemsInStatus('Todo'))).toEqual([
      global.id,
    ]);
    expect(ids(await projects.syncAll({ force: true }))).toEqual([global.id]);
    expect(calls).toEqual([
      { id: 'global-provider-id', tenant: null, system: false },
      { id: 'global-provider-id', tenant: null, system: false },
    ]);
  });

  it('resolves unique system selectors, refuses collisions and requires explicit scope for creation', async () => {
    const unique = await seedTracker('tenant-only', 'Tenant only', tenantA);
    await seedTracker('colliding', 'Scoped collision', tenantA);
    const global = await seedTracker('colliding', 'Global collision', null);
    const calls = stubTrackerProviders();

    await expect(projects.getStatistics('tenant-only')).rejects.toThrow(
      /not found/,
    );
    await expect(projects.getOrCreate('tenant-only')).rejects.toThrow(
      /explicit tenant or system context/,
    );
    expect((await projects.getOrCreate('colliding')).id).toBe(global.id);
    await expect(
      boards.findByProviderProjectIdInSystem('tenant-only'),
    ).rejects.toThrow(/requires system context/);
    await expect(
      withSystemContext(() => projects.getStatistics('colliding')),
    ).rejects.toThrow(/matches multiple boards/);
    await expect(
      withSystemContext(() => projects.getOrCreate('colliding')),
    ).rejects.toThrow(/matches multiple boards/);
    expect(calls).toEqual([]);
    expect(
      (await boards.list({ where: { tenantId: null } })).map(
        (board) => board.providerProjectId,
      ),
    ).toEqual(['colliding']);
    expect(
      await withSystemContext(() =>
        boards.list({ where: { providerProjectId: 'colliding' } }),
      ),
    ).toHaveLength(2);

    const reused = await withSystemContext(() =>
      projects.getOrCreate('tenant-only'),
    );
    expect(reused.id).toBe(unique.id);
    expect(reused.projectId).toBe('tenant-only');
    expect(
      await withSystemContext(() => projects.getStatistics('tenant-only')),
    ).toMatchObject({ totalItems: 1 });
    expect(
      await withTenant({ tenantId: tenantA }, () =>
        projects.getStatistics('colliding'),
      ),
    ).toMatchObject({ totalItems: 1 });
    expect(await projects.getStatistics('colliding')).toMatchObject({
      totalItems: 1,
    });
    expect(calls).toEqual([
      { id: 'tenant-only', tenant: tenantA, system: false },
      { id: 'colliding', tenant: tenantA, system: false },
      { id: 'colliding', tenant: null, system: false },
    ]);

    calls.length = 0;
    const [created, concurrent] = await Promise.all([
      withSystemContext(() =>
        projects.getOrCreate('new-global', {
          tokenConfigKey: 'PROJECT_SCOPE_TEST_TOKEN',
        }),
      ),
      withSystemContext(() =>
        projects.getOrCreate('new-global', {
          tokenConfigKey: 'PROJECT_SCOPE_TEST_TOKEN',
        }),
      ),
    ]);
    expect(created.id).toBe(concurrent.id);
    expect(created.tenantId).toBeNull();
    expect(created.projectId).toBe('new-global');
    expect((await projects.getOrCreate('new-global')).id).toBe(created.id);
    expect(calls).toEqual([{ id: 'new-global', tenant: null, system: true }]);

    const scoped = await withTenant({ tenantId: tenantB }, () =>
      projects.getOrCreate('tenant-only', {
        tokenConfigKey: 'PROJECT_SCOPE_TEST_TOKEN',
      }),
    );
    expect(scoped.id).not.toBe(unique.id);
    expect(scoped.tenantId).toBe(tenantB);
    expect(calls).toContainEqual({
      id: 'tenant-only',
      tenant: tenantB,
      system: false,
    });
  });

  it('rejects same-tenant duplicate explicit board keys without changing the original binding or metadata', async () => {
    await withTenant({ tenantId: tenantA }, async () => {
      const root = await projects.create({ title: 'Shared parent' });
      if (!root.id) throw new Error('Expected a saved parent');
      const parentId = root.id;
      const owner = await projects.create({ title: 'Board owner', parentId });
      const alternate = await projects.create({
        title: 'Other owner',
        parentId,
      });
      if (!owner.id || !alternate.id)
        throw new Error('Expected saved children');
      const ownerId = owner.id;
      const alternateId = alternate.id;
      const key = { slug: 'board-identity', context: 'planning' };
      const originalFields = {
        projectId: ownerId,
        providerProjectId: 'original-board',
        title: 'Original board',
        tokenConfigKey: 'ORIGINAL_TRACKER_CONFIG',
        statuses: [{ name: 'Ready' }],
        statusOptions: { Ready: 'ready-option' },
        isDefault: true,
      };
      const created = await boards.create({ ...key, ...originalFields });
      if (!created.id) throw new Error('Expected a saved board');
      const boardId = created.id;
      const load = () => boards.get(boardId, { cache: false });
      const timestamps = (await load())?.updated_at;
      const expected = {
        id: boardId,
        tenantId: tenantA,
        updated_at: timestamps,
        ...originalFields,
      };
      const rejection = await boards
        .create({
          ...key,
          projectId: alternateId,
          providerProjectId: 'replacement',
          title: 'Replacement board',
          tokenConfigKey: 'REPLACEMENT_TRACKER_CONFIG',
          statuses: [{ name: 'Changed' }],
        })
        .then(
          () => null,
          (error: unknown) => error,
        );

      // Check durable data first so the regression identifies the takeover.
      expect(await load()).toMatchObject(expected);
      expect(rejection).toMatchObject({ code: 'VALIDATION_UNIQUE_CONSTRAINT' });
      await expect(
        boards.create({ ...key, ...originalFields }),
      ).rejects.toMatchObject({
        code: 'VALIDATION_UNIQUE_CONSTRAINT',
      });
      expect(await load()).toMatchObject(expected);
      expect(await boards.list()).toHaveLength(1);
      expect((await owner.getBoard())?.id).toBe(boardId);
      expect(await alternate.getBoard()).toBeNull();
      expect(
        (await root.getChildren()).map((child) => [child.id, child.parentId]),
      ).toEqual(
        expect.arrayContaining([
          [ownerId, parentId],
          [alternateId, parentId],
        ]),
      );

      const updated = await boards.getOrUpsert({
        ...key,
        title: 'Intentional edit',
      });
      expect(updated).toMatchObject({
        id: boardId,
        projectId: ownerId,
        tenantId: tenantA,
        title: 'Intentional edit',
      });
      const first = await boards.create({
        projectId: ownerId,
        title: 'Duplicate board title',
      });
      const second = await boards.create({
        projectId: alternateId,
        title: 'Duplicate board title',
      });
      expect(second.id).not.toBe(first.id);
      expect(second.slug).toMatch(/^duplicate-board-title-/);
      expect(second.projectId).toBe(alternateId);
      expect(getProject).not.toHaveBeenCalled();
    });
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
