import { getTestDatabase } from '@happyvertical/smrt-core';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ProjectCollection } from '../collections/Projects.js';
import { Project } from '../models/Project.js';
import { withProjectTypeRegistry } from '../project-type-scope.js';
import {
  createDefaultProjectTypeRegistry,
  createProjectTypeRegistry,
} from '../project-types.js';

const tenantA = '11111111-1111-4111-8111-111111111111';
const tenantB = '22222222-2222-4222-8222-222222222222';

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
      const defaultProject = await projects.create({
        title: 'Default job',
        kind: 'internal',
        projectTypeKey: 'job',
      });
      expect(defaultProject.projectTypeKey).toBe('job');
      expect(defaultProject.kind).toBe('internal');
    });

    const global = await projects.create({ title: 'Global project' });
    expect(global.projectTypeKey).toBeNull();
    expect(global.capabilityOverrides).toBeNull();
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
      ).rejects.toMatchObject({ code: 'VALIDATION_PROJECT_TYPE' });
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

      const edited = await projects.update(id, { title: 'Older host edit' });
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
      ).rejects.toMatchObject({ code: 'VALIDATION_PROJECT_TYPE' });
      await expect(
        projects.create({
          title: 'Attempted copy',
          projectTypeKey: typeKey,
          capabilityOverrides: '{"enable":["reports"]}',
        }),
      ).rejects.toMatchObject({ code: 'VALIDATION_PROJECT_TYPE' });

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
      ).rejects.toMatchObject({ code: 'VALIDATION_PROJECT_TYPE' });
      expect(
        await projects.update(id, {
          projectTypeKey: 'job',
          capabilityOverrides: null,
        }),
      ).toMatchObject({ projectTypeKey: 'job', capabilityOverrides: null });
    });
  });

  it('validates bulk writes and rolls the batch back on an unknown key', async () => {
    await withTenant({ tenantId: tenantA }, async () => {
      await expect(
        projects.createMany([
          { title: 'Valid peer', projectTypeKey: 'job' },
          { title: 'Invalid peer', projectTypeKey: typeKey },
        ]),
      ).rejects.toMatchObject({ code: 'VALIDATION_PROJECT_TYPE' });
      expect(await projects.list()).toEqual([]);
    });
  });
});
