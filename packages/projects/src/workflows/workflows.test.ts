import { randomUUID } from 'node:crypto';
import { getTestDatabase, ObjectRegistry } from '@happyvertical/smrt-core';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import {
  type DatabaseInterface,
  isTransactionHandle,
} from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectCollection } from '../collections/Projects.js';
import { WorkItemCollection } from '../collections/WorkItems.js';
import {
  assertWorkItemWorkflowCurrent,
  lockWorkItemWorkflow,
} from '../index.js';
import { WorkItemEventCollection } from '../models/WorkItemEvent.js';
import { withProjectTypeRegistry } from '../project-type-scope.js';
import { createProjectTypeRegistry } from '../project-types.js';
import {
  type AuthorizeWorkItemWorkflow,
  type WorkItemWorkflowMoveGuard,
  WorkItemWorkflowService,
} from './index.js';

import { LaneCollection } from './models.js';

let tenantId = randomUUID();
let otherTenantId = randomUUID();
const admin = { tenantId, actorId: 'owner' };
const operator = { tenantId, actorId: 'operator' };
const actorB = { tenantId: otherTenantId, actorId: 'owner' };
const registered = [
  'Workflow',
  'Lane',
  'WorkItemType',
  'WorkItemWorkflowDefault',
  'WorkItemWorkflowPlacement',
];
const inTenant = <T>(run: () => Promise<T>) => withTenant({ tenantId }, run);

function graph() {
  const backlog = randomUUID();
  const doing = randomUUID();
  const done = randomUUID();
  const unused = randomUUID();
  return {
    id: randomUUID(),
    name: 'Team workflow',
    defaultLaneId: backlog,
    ongoingLaneId: doing,
    lanes: [
      {
        id: backlog,
        name: 'Backlog',
        claimable: false,
        terminal: false,
        allowedTransitionLaneIds: [doing],
      },
      {
        id: doing,
        name: 'Doing',
        claimable: true,
        terminal: false,
        wipLimit: 1,
        allowedTransitionLaneIds: [done],
      },
      {
        id: done,
        name: 'Done',
        claimable: false,
        terminal: true,
        allowedTransitionLaneIds: [],
      },
      {
        id: unused,
        name: 'Unused',
        claimable: false,
        terminal: false,
        allowedTransitionLaneIds: [],
      },
    ],
  };
}

const postgresUrl = process.env.SMRT_TEST_POSTGRES_URL;
const databases = [
  'sqlite',
  'duckdb',
  'pglite',
  ...(postgresUrl ? (['postgres'] as const) : []),
] as const;

describe.each(databases)('work item workflows (%s)', (type) => {
  let db: DatabaseInterface;
  let service: WorkItemWorkflowService;
  const authorize = vi.fn<AuthorizeWorkItemWorkflow>(
    (actor, action) =>
      actor.actorId === 'owner' || ['read', 'place', 'move'].includes(action),
  );
  const guard = vi.fn<WorkItemWorkflowMoveGuard>(async (tx) => {
    expect(isTransactionHandle(tx)).toBe(true);
  });

  beforeEach(async () => {
    db = await getTestDatabase({
      type,
      url: type === 'postgres' ? postgresUrl : ':memory:',
      classes: ['Project', 'WorkItem', 'WorkItemEvent', ...registered].map(
        (name) => `@happyvertical/smrt-projects:${name}`,
      ),
    });
    tenantId = randomUUID();
    otherTenantId = randomUUID();
    admin.tenantId = tenantId;
    operator.tenantId = tenantId;
    actorB.tenantId = otherTenantId;
    enableTenancy();
    service = new WorkItemWorkflowService(db, authorize, guard);
    vi.clearAllMocks();
  });

  afterEach(async () => {
    disableTenancy();
    await db?.close?.();
  });

  async function newItem(projectId?: string) {
    const items = await WorkItemCollection.create({ db });
    const item = await items.create({
      title: randomUUID(),
      tenantId,
      projectId,
    });
    await item.save();
    return String(item.id);
  }

  async function setup() {
    const definition = graph();
    const workItemTypeId = randomUUID();
    await service.saveWorkflow(admin, definition);
    await service.saveWorkItemType(admin, { id: workItemTypeId, name: 'Task' });
    await service.setDefaults(admin, {
      projectTypeKey: null,
      workflowId: definition.id,
      workItemTypeId,
    });
    return { definition, workItemTypeId };
  }

  it('scopes configuration and placement and closes generated CRUD', async () => {
    for (const name of registered) {
      expect(
        ObjectRegistry.getConfig(`@happyvertical/smrt-projects:${name}`),
      ).toMatchObject({ api: false, cli: false, mcp: false });
    }
    await expect(service.listWorkflows(admin)).rejects.toMatchObject({
      code: 'denied',
    });
    await inTenant(async () => {
      const { definition, workItemTypeId } = await setup();
      expect(await service.listWorkflows(admin)).toMatchObject([
        { id: definition.id },
      ]);
      expect(await service.listWorkItemTypes(admin)).toEqual([
        { id: workItemTypeId, name: 'Task' },
      ]);
      await expect(
        service.saveWorkflow(operator, graph()),
      ).rejects.toMatchObject({ code: 'denied' });
      await expect(service.listWorkflows(actorB)).rejects.toMatchObject({
        code: 'denied',
      });
      await expect(
        service.listWorkflows({ ...admin, actorId: ' ' }),
      ).rejects.toMatchObject({ code: 'denied' });
      const lanes = await LaneCollection.create({ db });
      const lane = await lanes.findOne({
        where: { id: definition.defaultLaneId, tenantId },
      });
      expect(lane).toBeTruthy();
      await expect(lane?.delete()).rejects.toThrow('WorkItemWorkflowService');
      await expect(lane?.save()).rejects.toThrow('WorkItemWorkflowService');

      const item = await newItem();
      await withTenant({ tenantId: otherTenantId }, async () => {
        expect(await service.listWorkflows(actorB)).toEqual([]);
        expect(await service.getPlacement(actorB, item)).toBeNull();
        await expect(
          service.place(actorB, {
            workItemId: item,
            expectedVersion: 0,
            workflowId: definition.id,
            workItemTypeId,
          }),
        ).rejects.toMatchObject({ code: 'missing' });
        const foreign = await service.saveWorkflow(actorB, graph());
        await expect(
          service.setDefaults(actorB, {
            projectTypeKey: null,
            workflowId: foreign.id,
            workItemTypeId,
          }),
        ).rejects.toMatchObject({ code: 'missing' });
      });
    });
  });

  it('chooses persisted project-type defaults independently of standalone defaults', async () =>
    inTenant(async () => {
      const { definition } = await setup();
      const scoped = graph();
      const projectTypeKey = 'engineering';
      const projectTypeId = randomUUID();
      await service.saveWorkflow(admin, scoped);
      await service.saveWorkItemType(admin, {
        id: projectTypeId,
        name: 'Engineering task',
      });
      await service.setDefaults(admin, {
        projectTypeKey,
        workflowId: scoped.id,
        workItemTypeId: projectTypeId,
      });
      const projects = await ProjectCollection.create({ db });
      const registry = createProjectTypeRegistry({
        capabilities: [],
        types: [projectTypeKey, 'unconfigured'].map((key) => ({
          key,
          label: key,
          capabilities: [],
        })),
      });
      const createProject = (key: string) =>
        withProjectTypeRegistry(tenantId, registry, async () => {
          const project = await projects.create({
            title: key,
            tenantId,
            projectTypeKey: key,
          });
          await project.save();
          return String(project.id);
        });
      const projectId = await createProject(projectTypeKey);
      const projectItem = await newItem(projectId);
      const standalone = await newItem();
      expect(
        (
          await service.place(operator, {
            workItemId: projectItem,
            expectedVersion: 0,
          })
        ).placement,
      ).toMatchObject({
        workflowId: scoped.id,
        laneId: scoped.defaultLaneId,
        workItemTypeId: projectTypeId,
      });
      expect(
        (
          await service.place(operator, {
            workItemId: standalone,
            expectedVersion: 0,
          })
        ).placement,
      ).toMatchObject({ workflowId: definition.id });
      const unconfigured = await newItem(await createProject('unconfigured'));
      await expect(
        service.place(operator, {
          workItemId: unconfigured,
          expectedVersion: 0,
        }),
      ).rejects.toMatchObject({ code: 'missing' });
    }));

  it('atomically validates lane topology and preserves referenced and historically used lanes', async () =>
    inTenant(async () => {
      const { definition } = await setup();
      const { defaultLaneId, ongoingLaneId, lanes } = definition;
      await expect(
        service.saveWorkflow(admin, {
          ...definition,
          ongoingLaneId: lanes[2].id,
        }),
      ).rejects.toMatchObject({ code: 'invalid' });
      await expect(
        service.saveWorkflow(admin, {
          ...definition,
          defaultLaneId: randomUUID(),
        }),
      ).rejects.toMatchObject({ code: 'invalid' });
      await expect(
        service.saveWorkflow(admin, {
          ...definition,
          lanes: lanes.filter(({ id }) => id !== lanes[2].id),
        }),
      ).rejects.toMatchObject({ code: 'invalid' });
      await expect(
        service.saveWorkflow(admin, {
          ...definition,
          defaultLaneId: ongoingLaneId,
          lanes: lanes.filter(({ id }) => id !== defaultLaneId),
        }),
      ).rejects.toMatchObject({ code: 'in-use' });
      const workItemId = await newItem();
      await service.place(operator, { workItemId, expectedVersion: 0 });
      await service.move(operator, {
        workItemId,
        expectedVersion: 1,
        laneId: ongoingLaneId,
      });
      await expect(
        service.saveWorkflow(admin, {
          ...definition,
          lanes: lanes.map((lane) =>
            lane.id === defaultLaneId ? { ...lane, claimable: true } : lane,
          ),
        }),
      ).rejects.toMatchObject({ code: 'in-use' });
      const changed = await service.saveWorkflow(admin, {
        ...definition,
        lanes: lanes
          .slice(0, 3)
          .map((lane) =>
            lane.id === defaultLaneId
              ? { ...lane, name: 'Renamed backlog' }
              : lane,
          ),
      });
      expect(changed.lanes).toHaveLength(3);
      expect(changed.lanes).toContainEqual(
        expect.objectContaining({ name: 'Renamed backlog' }),
      );
    }));

  it('fences moves, checks capacity, and commits version, placement and history together', async () =>
    inTenant(async () => {
      const { definition } = await setup();
      const { defaultLaneId, ongoingLaneId, lanes } = definition;
      const item = await newItem();
      const second = await newItem();
      await service.place(operator, { workItemId: item, expectedVersion: 0 });
      await service.place(operator, { workItemId: second, expectedVersion: 0 });
      await expect(
        service.place(operator, { workItemId: item, expectedVersion: 1 }),
      ).rejects.toMatchObject({ code: 'stale' });
      await expect(
        service.move(operator, {
          workItemId: item,
          expectedVersion: 1,
          laneId: lanes[2].id,
        }),
      ).rejects.toMatchObject({ code: 'invalid' });
      await expect(
        service.move(operator, {
          workItemId: item,
          expectedVersion: 0,
          laneId: ongoingLaneId,
        }),
      ).rejects.toMatchObject({ code: 'stale' });
      const unbound = new WorkItemWorkflowService(db, authorize);
      await expect(
        unbound.move(operator, {
          workItemId: item,
          expectedVersion: 1,
          laneId: ongoingLaneId,
        }),
      ).rejects.toMatchObject({ code: 'denied' });
      guard.mockRejectedValueOnce(new Error('lease generation is stale'));
      await expect(
        service.move(operator, {
          workItemId: item,
          expectedVersion: 1,
          laneId: ongoingLaneId,
          claimGeneration: 2,
          claimVersion: 3,
        }),
      ).rejects.toThrow('lease generation is stale');
      expect(guard.mock.calls.at(-1)?.[0]).not.toBe(db);
      expect(guard.mock.calls.at(-1)?.[1]).toMatchObject({
        tenantId,
        workItemId: item,
        actorId: operator.actorId,
        claimGeneration: 2,
        claimVersion: 3,
      });
      expect((await service.getPlacement(operator, item))?.lane?.id).toBe(
        defaultLaneId,
      );
      await service.move(operator, {
        workItemId: item,
        expectedVersion: 1,
        laneId: ongoingLaneId,
      });
      await expect(
        service.move(operator, {
          workItemId: second,
          expectedVersion: 1,
          laneId: ongoingLaneId,
        }),
      ).rejects.toMatchObject({ code: 'capacity' });
      await service.move(operator, {
        workItemId: item,
        expectedVersion: 2,
        laneId: lanes[2].id,
      });
      await expect(
        service.recover(operator, {
          workItemId: item,
          expectedVersion: 3,
          reason: 'Wrong closure',
        }),
      ).rejects.toMatchObject({ code: 'denied' });
      await service.recover(admin, {
        workItemId: item,
        expectedVersion: 3,
        reason: 'Wrong closure',
      });
      const events = await WorkItemEventCollection.create({ db });
      const rows = await events.list({
        where: { workItemId: item, tenantId },
        orderBy: 'version ASC',
      });
      expect(rows.map((event) => [event.type, event.version])).toEqual([
        ['workflow.placed', 1],
        ['workflow.moved', 2],
        ['workflow.moved', 3],
        ['workflow.recovered', 4],
      ]);
      expect(JSON.parse(rows[3].data)).toMatchObject({
        reason: 'Wrong closure',
        laneId: ongoingLaneId,
      });
    }));

  it('recovers a stranded placement into the ongoing lane with explicit permission', async () =>
    inTenant(async () => {
      const { definition } = await setup();
      const foreignWorkflow = await service.saveWorkflow(admin, graph());
      const workItemId = await newItem();
      await service.place(operator, { workItemId, expectedVersion: 0 });
      // Model a broken legacy placement with a valid lane in the wrong workflow.
      await db.query(
        'UPDATE work_item_workflow_placements SET lane_id = ? WHERE tenant_id = ? AND work_item_id = ?',
        foreignWorkflow.defaultLaneId,
        tenantId,
        workItemId,
      );
      expect(
        (await service.getPlacement(operator, workItemId))?.lane,
      ).toBeNull();
      await expect(
        service.move(operator, {
          workItemId,
          expectedVersion: 1,
          laneId: definition.ongoingLaneId,
        }),
      ).rejects.toMatchObject({ code: 'invalid' });
      expect(
        (
          await service.recover(admin, {
            workItemId,
            expectedVersion: 1,
            reason: 'Repair legacy placement',
          })
        ).lane?.id,
      ).toBe(definition.ongoingLaneId);
    }));

  it('refuses to reduce a lane limit below current occupancy', async () =>
    inTenant(async () => {
      const { definition, workItemTypeId } = await setup();
      const withoutLimit = {
        ...definition,
        lanes: definition.lanes.map((lane) =>
          lane.id === definition.ongoingLaneId
            ? { ...lane, wipLimit: null }
            : lane,
        ),
      };
      await service.saveWorkflow(admin, withoutLimit);
      for (let count = 0; count < 2; count++) {
        await service.place(operator, {
          workItemId: await newItem(),
          expectedVersion: 0,
          workItemTypeId,
          workflowId: definition.id,
          laneId: definition.ongoingLaneId,
        });
      }
      await expect(
        service.saveWorkflow(admin, definition),
      ).rejects.toMatchObject({ code: 'capacity' });
    }));

  it('reuses the caller transaction and rolls back placement and event with it', async () =>
    inTenant(async () => {
      await setup();
      const workItemId = await newItem();
      if (!db.transaction)
        throw new Error('Missing database transaction support');
      await expect(
        db.transaction(async (tx) => {
          const scoped = new WorkItemWorkflowService(tx, authorize, guard);
          await scoped.place(operator, { workItemId, expectedVersion: 0 });
          const locked = await lockWorkItemWorkflow(tx, tenantId, workItemId);
          expect(locked).not.toBeNull();
          await assertWorkItemWorkflowCurrent(tx, tenantId, workItemId, locked);
          throw new Error('abort enclosing write');
        }),
      ).rejects.toThrow('abort enclosing write');
      expect(await service.getPlacement(operator, workItemId)).toBeNull();
      expect(
        (await service.place(operator, { workItemId, expectedVersion: 0 }))
          .placement.workItemId,
      ).toBe(workItemId);
    }));
});
