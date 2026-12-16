import { randomUUID } from 'node:crypto';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import { withTenant } from '@happyvertical/smrt-tenancy';
import type { MinimalRowFixture } from '@happyvertical/smrt-vitest/minimal-row';
import { WorkItemCollection } from '../collections/WorkItems.js';
import { WorkItemWorkflowService } from '../workflows/index.js';

const withActiveTenant: MinimalRowFixture = ({ probe }) => {
  const tenantId = randomUUID();
  return withTenant({ tenantId }, () => probe({ tenantId }));
};

function withWorkflow(
  target: 'lane' | 'defaults' | 'placement',
): MinimalRowFixture {
  return ({ db, probe }) => {
    const actor = { tenantId: randomUUID(), actorId: randomUUID() };
    return withTenant({ tenantId: actor.tenantId }, async () => {
      // Default rows reference a workflow but do not themselves reference the
      // lane table the service needs to create a valid workflow.
      if (target === 'defaults') {
        await getTestDatabase({
          db,
          classes: ['@happyvertical/smrt-projects:Lane'],
          includeSystemTables: false,
        });
      }
      const service = new WorkItemWorkflowService(
        db,
        (context, action) =>
          context.actorId === actor.actorId && action === 'configure',
      );
      const workflowId = randomUUID();
      const laneId = randomUUID();
      await service.saveWorkflow(actor, {
        id: workflowId,
        name: 'Workflow fixture',
        defaultLaneId: laneId,
        ongoingLaneId: laneId,
        lanes: [
          {
            id: laneId,
            name: 'Backlog',
            claimable: false,
            terminal: false,
            allowedTransitionLaneIds: [],
          },
        ],
      });

      const inputs: Record<string, unknown> = { workflowId };
      if (target !== 'lane') {
        const workItemTypeId = randomUUID();
        await service.saveWorkItemType(actor, {
          id: workItemTypeId,
          name: 'Task',
        });
        inputs.workItemTypeId = workItemTypeId;
      }
      if (target === 'placement') {
        const items = await WorkItemCollection.create({ db });
        const item = await items.create({ tenantId: actor.tenantId });
        inputs.workItemId = item.id;
        inputs.laneId = laneId;
      }
      await probe({ tenantId: actor.tenantId, inputs });
    });
  };
}

export const workflowMinimalRowFixtures: Record<string, MinimalRowFixture> = {
  '@happyvertical/smrt-projects:Workflow': withActiveTenant,
  '@happyvertical/smrt-projects:Lane': withWorkflow('lane'),
  '@happyvertical/smrt-projects:WorkItemType': withActiveTenant,
  '@happyvertical/smrt-projects:WorkItemWorkflowDefault':
    withWorkflow('defaults'),
  '@happyvertical/smrt-projects:WorkItemWorkflowPlacement':
    withWorkflow('placement'),
};
