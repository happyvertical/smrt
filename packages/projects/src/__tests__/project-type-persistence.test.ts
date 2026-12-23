import {
  APIGenerator,
  generateDDLForEngine,
  getTestDatabase,
  ObjectRegistry,
} from '@happyvertical/smrt-core';
import {
  getPendingSchemaStatements,
  migrateSmrtSchemas,
} from '@happyvertical/smrt-core/migrations';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectCollection } from '../collections/Projects.js';
import { Project } from '../models/Project.js';
import { withProjectTypeRegistry } from '../project-type-scope.js';
import {
  createDefaultProjectTypeRegistry,
  createProjectTypeRegistry,
} from '../project-types.js';

const tenantA = '11111111-1111-4111-8111-111111111111';
const tenantB = '22222222-2222-4222-8222-222222222222';

const defaultRegistry = createDefaultProjectTypeRegistry();
const authorityRequired = {
  code: 'VALIDATION_PROJECT_TYPE_AUTHORITY_REQUIRED',
};
const typeKey = 'customer-job';
const reports = { key: 'reports', permission: 'jobreports.read' };
const time = { key: 'time', permission: 'jobtime.read' };
const registryA = createProjectTypeRegistry({
  capabilities: [reports],
  types: [{ key: typeKey, label: 'Customer job', capabilities: [reports.key] }],
});
const registryB = createProjectTypeRegistry({
  capabilities: [time],
  types: [{ key: typeKey, label: 'Customer job', capabilities: [time.key] }],
});

describe.each([
  'sqlite',
  'duckdb',
  'pglite',
] as const)('project type persistence (%s)', (type) => {
  let db: DatabaseInterface;
  let projects: ProjectCollection;

  beforeEach(async () => {
    db = await getTestDatabase({
      type,
      url: ':memory:',
      classes: ['@happyvertical/smrt-projects:Project'],
    });
    enableTenancy();
    projects = await ProjectCollection.create({ db });
  });

  afterEach(async () => {
    disableTenancy();
    await db?.close?.();
  });

  it('validates model and collection writes without changing independent kind values', async () => {
    const { id } = await withTenant({ tenantId: tenantA }, () =>
      withProjectTypeRegistry(tenantA, registryA, async () => {
        const direct = new Project({
          db,
          id: crypto.randomUUID(),
          title: 'Project header',
          kind: 'client',
          projectTypeKey: typeKey,
        });
        await direct.initialize();
        direct.setCapabilityOverrides({ disable: [reports.key] });
        await direct.save();
        return direct;
      }),
    );
    if (!id) throw new Error('Expected a saved project');

    await withTenant({ tenantId: tenantA }, async () => {
      expect(await projects.get(id)).toMatchObject({
        kind: 'client',
        projectTypeKey: typeKey,
        capabilityOverrides: '{"disable":["reports"]}',
      });
      for (const fields of [
        { projectTypeKey: ' ' },
        { projectTypeKey: 'new-preset' },
        { capabilityOverrides: '{"enable":["missing"]}' },
        { capabilityOverrides: '{"enable":["reports"],"disable":["reports"]}' },
        { capabilityOverrides: '{"permission":"jobreports.read"}' },
        { capabilityOverrides: ' ' },
      ]) {
        await expect(
          withProjectTypeRegistry(tenantA, registryA, () =>
            projects.update(id, { ...fields, title: 'Rejected title' }),
          ),
        ).rejects.toMatchObject({ code: 'VALIDATION_PROJECT_TYPE' });
      }
      expect(await projects.get(id, { cache: false })).toMatchObject({
        title: 'Project header',
        projectTypeKey: typeKey,
        capabilityOverrides: '{"disable":["reports"]}',
      });
      const defaultProject = await withProjectTypeRegistry(
        tenantA,
        defaultRegistry,
        () =>
          projects.create({
            title: 'Default job',
            kind: 'internal',
            projectTypeKey: 'job',
          }),
      );
      expect(defaultProject.projectTypeKey).toBe('job');
      expect(defaultProject.kind).toBe('internal');
    });

    const global = await projects.create({ title: 'Global project' });
    expect(global.projectTypeKey).toBeNull();
    expect(global.capabilityOverrides).toBeNull();
  });

  it('requires independently authorized configuration through generated REST CRUD', async () => {
    const handle = new APIGenerator(
      {
        basePath: '/api',
        resolvePrincipal: () => ({
          authenticated: true,
          userId: 'editor',
          tenantId: tenantA,
          permissions: ['projects.read', 'projects.create', 'projects.update'],
        }),
      },
      { db },
    ).generateHandler();
    const send = (
      method: 'POST' | 'PATCH',
      path: string,
      body: Record<string, unknown>,
      canConfigure = false,
    ) => {
      const request = new Request(`http://localhost/api/projects${path}`, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return canConfigure
        ? withProjectTypeRegistry(tenantA, defaultRegistry, () =>
            handle(request),
          )
        : handle(request);
    };

    await withTenant({ tenantId: tenantA }, async () => {
      const externalProjectRef = {
        product: 'work',
        tenantId: tenantB,
        projectId: 'remote-project',
        projectTypeKey: 'unknown-remote-type',
      };
      const header = await send('POST', '', {
        title: 'A regular project',
        externalProjectRef,
      });
      expect(header.status).toBe(201);
      const { id, slug } = (await header.json()) as {
        id: string;
        slug: string;
      };
      const path = `/${id}`;
      const invalidRef = { ...externalProjectRef, tenantId: '/invalid' };
      for (const request of [
        () =>
          send('POST', '', {
            title: 'Invalid ref',
            externalProjectRef: invalidRef,
          }),
        () => send('PATCH', path, { externalProjectRef: invalidRef }),
      ]) {
        const response = await request();
        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({
          error: { code: 'VALIDATION_EXTERNAL_PROJECT_REF' },
        });
      }
      const selection = {
        projectTypeKey: 'job',
        capabilityOverrides: '{"disable":["questions"]}',
      };
      const denied = await send('PATCH', path, {
        title: 'Denied edit',
        externalProjectRef: { ...externalProjectRef, projectId: 'relabelled' },
        ...selection,
      });
      expect(denied.status).toBe(403);
      expect(await denied.json()).toMatchObject({
        error: authorityRequired,
      });
      expect(await projects.get(id, { cache: false })).toMatchObject({
        title: 'A regular project',
        projectTypeKey: null,
        capabilityOverrides: null,
        externalProjectRef,
      });
      expect(
        (await send('POST', '', { title: 'Rejected creation', ...selection }))
          .status,
      ).toBe(403);
      expect(await projects.findByTitle('Rejected creation')).toBeNull();
      expect((await send('PATCH', path, selection, true)).status).toBe(200);
      const invalid = await send('PATCH', path, { projectTypeKey: ' ' }, true);
      expect(invalid.status).toBe(400);
      expect(await invalid.json()).toMatchObject({
        error: { code: 'VALIDATION_PROJECT_TYPE' },
      });
      expect(
        (await send('PATCH', path, { title: 'Header edit', ...selection }))
          .status,
      ).toBe(200);
      expect(
        (
          await send('PATCH', path, {
            projectTypeKey: null,
            capabilityOverrides: null,
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await send('PATCH', path, {
            capabilityOverrides: '{"enable":["questions"]}',
          })
        ).status,
      ).toBe(403);
      // A derived duplicate remains creatable. An explicit key can still
      // address the configured row through the owning lookup-and-update path.
      const duplicate = await send('POST', '', { title: 'A regular project' });
      expect(duplicate.status).toBe(201);
      expect(await duplicate.json()).toMatchObject({
        id: expect.not.stringMatching(id),
        slug: expect.stringContaining(`${slug}-`),
        projectTypeKey: null,
      });
      await expect(
        projects.create({ title: 'Explicit collision', slug }),
      ).rejects.toMatchObject({ code: 'VALIDATION_UNIQUE_CONSTRAINT' });
      expect(
        await projects.getOrUpsert({ slug, title: 'Header upsert' }),
      ).toMatchObject({ id, title: 'Header upsert', ...selection });
      expect(await projects.get(id, { cache: false })).toMatchObject({
        title: 'Header upsert',
        ...selection,
      });
    });
  });

  it('rejects duplicate explicit creates before they can reparent the existing project to itself', async () => {
    const key = { slug: 'owned-root', context: 'planning' };
    const rootId = await withTenant({ tenantId: tenantA }, async () => {
      const saved = await withProjectTypeRegistry(tenantA, registryA, () =>
        projects.create({
          ...key,
          title: 'Canonical root',
          projectTypeKey: typeKey,
          capabilityOverrides: '{"enable":["reports"]}',
        }),
      );
      if (!saved.id) throw new Error('Expected a saved root');
      const id = saved.id;
      const collision = {
        ...key,
        title: 'Attempted replacement',
        parentId: id,
      };
      const rejection = await withProjectTypeRegistry(tenantA, registryA, () =>
        projects.create({ ...collision, projectTypeKey: typeKey }),
      ).then(
        () => null,
        (error: unknown) => error,
      );

      // Check persisted state first so the regression shows the corruption.
      expect(await projects.get(id, { cache: false })).toMatchObject({
        title: 'Canonical root',
        parentId: null,
        projectTypeKey: typeKey,
        capabilityOverrides: '{"enable":["reports"]}',
      });
      expect(rejection).toMatchObject({ code: 'VALIDATION_UNIQUE_CONSTRAINT' });
      await expect(projects.create(collision)).rejects.toMatchObject({
        code: 'VALIDATION_UNIQUE_CONSTRAINT',
      });
      expect(await projects.list()).toHaveLength(1);

      await withProjectTypeRegistry(tenantA, registryA, async () => {
        const child = await projects.create({
          slug: 'owned-child',
          context: key.context,
          parentId: id,
          title: 'Canonical child',
          projectTypeKey: typeKey,
        });
        expect(child).toMatchObject({ tenantId: tenantA, parentId: id });
        const first = await projects.create({
          title: 'Duplicate title',
          parentId: id,
        });
        const second = await projects.create({
          title: 'Duplicate title',
          parentId: id,
        });
        expect(second.id).not.toBe(first.id);
        expect(second.slug).toMatch(/^duplicate-title-/);
        expect(second.parentId).toBe(id);
        expect(
          await projects.getOrUpsert({
            ...key,
            title: 'Updated root',
          }),
        ).toMatchObject({ id, title: 'Updated root', parentId: null });
      });
      return id;
    });

    await withTenant({ tenantId: tenantB }, () =>
      withProjectTypeRegistry(tenantB, registryB, async () => {
        await expect(
          projects.create({
            ...key,
            title: 'Foreign parent',
            parentId: rootId,
            projectTypeKey: typeKey,
          }),
        ).rejects.toThrow(/same tenant/);
        expect(await projects.get(rootId, { cache: false })).toBeNull();
        expect(
          await projects.create({
            ...key,
            title: 'Independent root',
            projectTypeKey: typeKey,
          }),
        ).toMatchObject({ ...key, tenantId: tenantB, parentId: null });
      }),
    );
  });

  it('isolates active tenant catalogs and restores scope after nested and parallel calls', async () => {
    const project = await withTenant({ tenantId: tenantA }, () =>
      withProjectTypeRegistry(tenantA, registryA, async () => {
        await Promise.all([
          expect(
            withTenant({ tenantId: tenantB }, () =>
              projects.create({
                title: 'Wrong catalog',
                projectTypeKey: typeKey,
                capabilityOverrides: '{"enable":["reports"]}',
              }),
            ),
          ).rejects.toThrow(/active tenant/),
          withTenant({ tenantId: tenantB }, () =>
            withProjectTypeRegistry(tenantB, registryB, async () => {
              const own = await projects.create({
                title: 'Tenant B job',
                projectTypeKey: typeKey,
                capabilityOverrides: '{"enable":["time"]}',
              });
              expect(own.tenantId).toBe(tenantB);
            }),
          ),
        ]);
        await expect(
          projects.create({
            title: 'Forged tenant',
            tenantId: tenantB,
            projectTypeKey: typeKey,
          }),
        ).rejects.toThrow(/active tenant/);
        return projects.create({
          title: 'Tenant A job',
          projectTypeKey: typeKey,
          capabilityOverrides: '{"enable":["reports"]}',
        });
      }),
    );
    if (!project.id) throw new Error('Expected a saved project');
    const id = project.id;
    expect(project.tenantId).toBe(tenantA);
    await withTenant({ tenantId: tenantB }, async () => {
      expect(() =>
        withProjectTypeRegistry(tenantA, registryA, () => null),
      ).toThrow(/active tenant/);
      expect(await projects.get(id, { cache: false })).toBeNull();
      expect(await projects.update(id, { projectTypeKey: 'job' })).toBeNull();
    });
    await withTenant({ tenantId: tenantA }, async () => {
      await expect(
        projects.create({
          title: 'Request ended',
          projectTypeKey: typeKey,
        }),
      ).rejects.toMatchObject(authorityRequired);
    });
  });

  it('preserves unknown stored settings across unrelated edits and keeps revision checks', async () => {
    await withTenant({ tenantId: tenantA }, async () => {
      const created = await withProjectTypeRegistry(tenantA, registryA, () =>
        projects.create({
          title: 'New host project',
          projectTypeKey: typeKey,
          capabilityOverrides: '{"enable":["reports"]}',
        }),
      );
      if (!created.id) throw new Error('Expected a saved project');
      const id = created.id;
      const stale = await projects.get(id, { cache: false });
      if (!stale) throw new Error('Expected a hydrated project');
      expect(
        await createDefaultProjectTypeRegistry().resolve(
          stale.getProjectTypeSelection(),
          () => true,
        ),
      ).toEqual({ projectType: null, capabilities: [] });

      const edited = await withProjectTypeRegistry(
        tenantA,
        defaultRegistry,
        () => projects.update(id, { title: 'Older host edit' }),
      );
      expect(edited).toMatchObject({
        title: 'Older host edit',
        projectTypeKey: typeKey,
        capabilityOverrides: '{"enable":["reports"]}',
      });
      expect(
        (
          await registryA.resolve(
            edited?.getProjectTypeSelection() ?? {},
            () => true,
          )
        ).capabilities[0]?.key,
      ).toBe(reports.key);

      stale.title = 'Stale edit';
      await expect(stale.save()).rejects.toMatchObject({
        code: 'RUNTIME_REVISION_CONFLICT',
      });
      await expect(
        projects.update(id, { projectTypeKey: 'job' }),
      ).rejects.toMatchObject(authorityRequired);
      await expect(
        projects.create({
          title: 'Attempted copy',
          projectTypeKey: typeKey,
          capabilityOverrides: '{"enable":["reports"]}',
        }),
      ).rejects.toMatchObject(authorityRequired);

      // Simulate malformed historical text. An unrelated header update
      // preserves the bytes, while assigning another invalid override fails.
      await db.update(
        'projects',
        { id },
        { capability_overrides: '[malformed' },
      );
      expect(
        await projects.update(id, { title: 'Preserved malformed selection' }),
      ).toMatchObject({ capabilityOverrides: '[malformed' });
      await expect(
        projects.update(id, { capabilityOverrides: '[changed' }),
      ).rejects.toMatchObject(authorityRequired);
      expect(
        await withProjectTypeRegistry(tenantA, defaultRegistry, () =>
          projects.update(id, {
            projectTypeKey: 'job',
            capabilityOverrides: null,
          }),
        ),
      ).toMatchObject({ projectTypeKey: 'job', capabilityOverrides: null });
    });
  });

  it('adds the correlation column to a populated Project table without rewriting existing records', async () => {
    const legacy = await getTestDatabase({
      type,
      url: ':memory:',
      classes: [],
    });
    const { projects: schema } = ObjectRegistry.getAllSchemasAsDefinitions();
    const columns = { ...schema.columns };
    delete columns.external_project_ref;
    const engine = type === 'pglite' ? 'postgres' : type;
    const ddl = generateDDLForEngine({ ...schema, columns }, engine);
    const id = crypto.randomUUID();
    const original = {
      id,
      slug: 'already-deployed',
      title: 'Already deployed',
      kind: 'client',
      project_type_key: 'job',
    };
    const registry = vi
      .spyOn(ObjectRegistry, 'getAllSchemasAsDefinitions')
      .mockReturnValue({ projects: schema });
    try {
      for (const statement of [
        ddl.createTable,
        ...ddl.indexes,
        ...ddl.triggers,
      ])
        await legacy.query(statement);
      await legacy.insert('projects', original);
      const plan = await getPendingSchemaStatements(legacy);
      expect(plan.statements.join(' ')).toContain('external_project_ref');
      expect(plan.statements.join(' ')).not.toMatch(/DROP TABLE|DELETE FROM/i);
      expect(
        await migrateSmrtSchemas({ db: legacy, postgresSafe: false }),
      ).toMatchObject({ applied: true });
      expect((await getPendingSchemaStatements(legacy)).hasChanges).toBe(false);
      expect(
        (
          await legacy.query(
            'SELECT CAST(id AS VARCHAR) AS id, slug, title, kind, project_type_key, external_project_ref FROM projects WHERE id = ?',
            id,
          )
        ).rows,
      ).toMatchObject([{ ...original, external_project_ref: null }]);
    } finally {
      registry.mockRestore();
      await legacy.close?.();
    }
  });

  it('validates bulk writes and rolls the batch back on an unknown key', async () => {
    await withTenant({ tenantId: tenantA }, async () => {
      await expect(
        withProjectTypeRegistry(tenantA, defaultRegistry, () =>
          projects.createMany([
            { title: 'Valid peer', projectTypeKey: 'job' },
            { title: 'Invalid peer', projectTypeKey: typeKey },
          ]),
        ),
      ).rejects.toMatchObject({ code: 'VALIDATION_PROJECT_TYPE' });
      expect(await projects.list()).toEqual([]);
      await expect(
        projects.createMany([
          { title: 'Valid header peer' },
          { title: 'Unbound peer', projectTypeKey: 'job' },
        ]),
      ).rejects.toMatchObject(authorityRequired);
      expect(await projects.list()).toEqual([]);
    });
  });
});
