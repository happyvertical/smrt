import { randomUUID } from 'node:crypto';
import { withTenant } from '@happyvertical/smrt-tenancy';
import type { MinimalRowFixture } from '@happyvertical/smrt-vitest/minimal-row';
import { WorkItemCollection } from '../collections/WorkItems.js';

const withClaimTenant: MinimalRowFixture = ({ db, probe }) => {
  const tenantId = randomUUID();
  return withTenant({ tenantId }, async () => {
    const items = await WorkItemCollection.create({ db });
    const item = await items.create({ tenantId });
    await probe({ tenantId, inputs: { workItemId: item.id } });
  });
};

export const claimMinimalRowFixtures = {
  '@happyvertical/smrt-projects:WorkItemAssignment': withClaimTenant,
  '@happyvertical/smrt-projects:WorkItemClaim': withClaimTenant,
};
