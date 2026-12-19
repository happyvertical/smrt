import { randomUUID } from 'node:crypto';
import {
  ProfileCollection,
  ProfileTypeCollection,
} from '@happyvertical/smrt-profiles';
import { withSystemContext, withTenant } from '@happyvertical/smrt-tenancy';
import {
  GroupCollection,
  GroupMemberCollection,
  MembershipCollection,
  RoleCollection,
  ServicePrincipalService,
  TenantCollection,
  UserCollection,
} from '@happyvertical/smrt-users';
import type { DatabaseInterface } from '@happyvertical/sql';
import { WorkItemCollection } from '../collections/WorkItems.js';
import {
  Lane,
  saveWorkflowRecord,
  Workflow,
  WorkItemType,
  WorkItemWorkflowPlacement,
} from '../workflows/models.js';

export const workItemClaimFixtureClasses = [
  '@happyvertical/smrt-users:Tenant',
  '@happyvertical/smrt-users:Role',
  '@happyvertical/smrt-users:User',
  '@happyvertical/smrt-users:Membership',
  '@happyvertical/smrt-users:Group',
  '@happyvertical/smrt-users:GroupMember',
  '@happyvertical/smrt-profiles:Profile',
  '@happyvertical/smrt-profiles:ProfileType',
  '@happyvertical/smrt-projects:WorkItem',
  '@happyvertical/smrt-projects:WorkItemEvent',
  '@happyvertical/smrt-projects:WorkItemRequest',
  '@happyvertical/smrt-projects:Comment',
  '@happyvertical/smrt-projects:WorkItemClaim',
  '@happyvertical/smrt-projects:WorkItemAssignment',
  '@happyvertical/smrt-projects:Workflow',
  '@happyvertical/smrt-projects:Lane',
  '@happyvertical/smrt-projects:WorkItemType',
  '@happyvertical/smrt-projects:WorkItemWorkflowPlacement',
];

export async function seedWorkItemClaimFixture(db: DatabaseInterface) {
  const tenants = await TenantCollection.create({ db });
  const roles = await RoleCollection.create({ db });
  await roles.seedSystemRoles({ seedPermissions: false });
  const role = await roles.findSystemRoleBySlug('member');
  if (!role?.id) throw new Error('Expected a tenant member role.');
  const roleId = role.id;
  const tenancy = async () => {
    const slug = randomUUID();
    return String((await tenants.create({ slug, name: slug })).id);
  };
  const tenantId = await tenancy();
  const foreignTenantId = await tenancy();
  const profileTypes = await ProfileTypeCollection.create({ db });
  const profileType = await withSystemContext(() =>
    profileTypes.getOrCreateGlobalBySlug('person', { name: 'Person' }),
  );
  if (!profileType.id) throw new Error('Expected a person profile type.');
  const typeId = profileType.id;
  const users = await UserCollection.create({ db });
  const memberships = await MembershipCollection.create({ db });
  const person = (tenantId: string) =>
    withTenant({ tenantId }, async () => {
      const slug = randomUUID();
      const profile = await (await ProfileCollection.create({ db })).create({
        tenantId,
        typeId,
        slug,
        name: slug,
      });
      const user = await users.create({
        profileId: String(profile.id),
        email: `${slug}@example.test`,
      });
      await memberships.create({ tenantId, userId: String(user.id), roleId });
      return {
        tenantId,
        userId: String(user.id),
        profileId: String(profile.id),
      };
    });
  const alice = await person(tenantId);
  const bob = await person(tenantId);
  const outsider = await person(tenantId);
  const foreign = await person(foreignTenantId);
  if (!db.transaction) throw new Error('Claim fixtures require transactions.');
  const agent = await db.transaction(async (tx) => {
    const service = await ServicePrincipalService.create({
      db: tx,
      transaction: 'caller',
    });
    const result = await service.createServicePrincipal({
      tenantId,
      key: randomUUID(),
      roleId,
      displayName: 'Claim worker',
    });
    return { tenantId, userId: result.userId, profileId: result.profileId };
  });
  const groups = await GroupCollection.create({ db });
  const groupId = String(
    (await groups.create({ tenantId, name: 'Claim group' })).id,
  );
  const foreignGroupId = String(
    (await groups.create({ tenantId: foreignTenantId, name: 'Other group' }))
      .id,
  );
  const groupMembers = await GroupMemberCollection.create({ db });
  for (const { userId } of [alice, bob, agent])
    await groupMembers.create({ groupId, userId });

  return withTenant({ tenantId }, async () => {
    const workItem = await (await WorkItemCollection.create({ db })).create({
      tenantId,
      title: 'Claims proof',
    });
    const workItemId = String(workItem.id);
    const workflow = new Workflow({ db });
    const lane = new Lane({ db });
    const type = new WorkItemType({ db });
    const placement = new WorkItemWorkflowPlacement({ db });
    Object.assign(workflow, { tenantId, name: 'Issue workflow' });
    Object.assign(type, { tenantId, name: 'Issue' });
    await Promise.all([
      workflow.initialize(),
      type.initialize(),
      lane.initialize(),
      placement.initialize(),
    ]);

    await saveWorkflowRecord(workflow);
    await saveWorkflowRecord(type);
    Object.assign(lane, {
      tenantId,
      workflowId: workflow.id,
      name: 'Ready',
      claimable: true,
    });
    await saveWorkflowRecord(lane);
    Object.assign(placement, {
      tenantId,
      workItemId,
      workflowId: workflow.id,
      workItemTypeId: type.id,
      laneId: lane.id,
    });
    await saveWorkflowRecord(placement);
    return {
      workItemId,
      tenantId,
      groupId,
      foreignGroupId,
      alice,
      bob,
      outsider,
      foreign,
      agent,
      laneId: String(lane.id),
      workflowId: String(workflow.id),
      workItemTypeId: String(type.id),
    };
  });
}
