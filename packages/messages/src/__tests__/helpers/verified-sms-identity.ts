import {
  backfillProfileEmailKeys,
  Person,
  ProfileTypeCollection,
} from '@happyvertical/smrt-profiles';
import { withSystemContext } from '@happyvertical/smrt-tenancy';
import {
  backfillUserEmailKeys,
  MembershipCollection,
  MembershipStatus,
  RoleCollection,
  TenantCollection,
  UserCollection,
} from '@happyvertical/smrt-users';
import type { DatabaseInterface } from '@happyvertical/sql';

export async function seedVerifiedSmsIdentity(
  db: DatabaseInterface,
  slug: string,
  existingTenantId?: string,
) {
  await backfillProfileEmailKeys(db);
  await backfillUserEmailKeys(db);
  return withSystemContext(async () => {
    const type = await (
      await ProfileTypeCollection.create({ db })
    ).getOrCreateGlobalBySlug('person', { name: 'Person' });
    const email = `${slug}@example.test`;
    const profile = new Person({
      db,
      tenantId: null,
      typeId: type.id as string,
      name: slug,
      email,
      slug,
    });
    await profile.initialize();
    await profile.save();
    const user = await (await UserCollection.create({ db })).create({
      email,
      profileId: profile.id as string,
    });
    const tenants = await TenantCollection.create({ db });
    const tenantId =
      existingTenantId ??
      ((await tenants.create({ name: slug, slug })).id as string);
    const buyer = await tenants.create({
      name: `${slug}-buyer`,
      slug: `${slug}-buyer`,
    });
    const subject = {
      tenantId,
      userId: user.id as string,
      profileId: profile.id as string,
    };
    const roles = await RoleCollection.create({ db });
    const role = await roles.create({ name: slug, slug, tenantId });
    await (await MembershipCollection.create({ db })).create({
      tenantId: subject.tenantId,
      userId: subject.userId,
      roleId: role.id as string,
      status: MembershipStatus.ACTIVE,
    });
    return { ...subject, subject, buyerTenantId: buyer.id as string };
  });
}
