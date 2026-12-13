/** Fixture: give `userId` an active membership in `tenantId` (#6044). */

import { MembershipCollection } from '../collections/MembershipCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';

export async function joinTenant(
  db: { type: 'sqlite'; url: string },
  userId: string,
  tenantId: string,
): Promise<void> {
  const role = await (await RoleCollection.create({ db })).create({
    name: 'Fixture member',
    slug: `fixture-${userId}-${tenantId}`,
  });
  await role.save();
  const memberships = await MembershipCollection.create({ db });
  const membership = await memberships.create({
    userId,
    tenantId,
    roleId: role.id as string,
  });
  await membership.save();
}
