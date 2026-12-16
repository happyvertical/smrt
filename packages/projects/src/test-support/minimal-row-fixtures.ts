import { randomUUID } from 'node:crypto';
import { withTenant } from '@happyvertical/smrt-tenancy';
import type { MinimalRowFixture } from '@happyvertical/smrt-vitest/minimal-row';
import { WorkItemCollection } from '../collections/WorkItems';
import { claimMinimalRowFixtures } from './claim-minimal-row-fixtures.js';
import { workflowMinimalRowFixtures } from './workflow-minimal-row-fixtures.js';

const withActiveTenant: MinimalRowFixture = ({ probe }) => {
  const tenantId = randomUUID();
  return withTenant({ tenantId }, () => probe({ tenantId }));
};

function withParent(inputs: Record<string, unknown> = {}): MinimalRowFixture {
  return ({ db, probe }) => {
    const tenantId = randomUUID();
    return withTenant({ tenantId }, async () => {
      const items = await WorkItemCollection.create({ db });
      const item = await items.create({ tenantId });
      await probe({ tenantId, inputs: { workItemId: item.id, ...inputs } });
    });
  };
}

export const minimalRowFixtures: Record<string, MinimalRowFixture> = {
  ...workflowMinimalRowFixtures,
  ...claimMinimalRowFixtures,
  '@happyvertical/smrt-projects:WorkItem': withActiveTenant,
  '@happyvertical/smrt-projects:PullRequest': withActiveTenant,
  '@happyvertical/smrt-projects:Comment': withParent(),
  '@happyvertical/smrt-projects:WorkItemEvent': withParent({
    type: 'work.created',
  }),
  '@happyvertical/smrt-projects:WorkItemOrigin': withParent({
    connectionId: 'fixture',
    sourceType: 'manual',
    externalId: '1',
  }),
  '@happyvertical/smrt-projects:WorkItemWatch': withParent({
    watcherId: 'fixture',
  }),
};
