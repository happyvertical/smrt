import { randomUUID } from 'node:crypto';
import { getTestDatabase } from '@happyvertical/smrt-core';
import { Person, ProfileTypeCollection } from '@happyvertical/smrt-profiles';
import { withSystemContext, withTenant } from '@happyvertical/smrt-tenancy';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import { MembershipStatus, TenantStatus, UserStatus } from '../types/index.js';

describe('exact tenant Person ownership', () => {
  let db: Awaited<ReturnType<typeof getTestDatabase>>;
  afterEach(async () => {
    vi.restoreAllMocks();
    await db.close?.();
  });

  // Deliberately no mailbox migration or verified identity.
  async function fixture(email = '') {
    db = await getTestDatabase();
    const tenants = await TenantCollection.create({ db });
    const tenant = await tenants.create({ name: 'Family', slug: randomUUID() });
    const tenantId = tenant.id as string;
    const role = await (await RoleCollection.create({ db })).create({
      tenantId,
      name: 'Parent',
      slug: 'parent',
    });
    const types = await ProfileTypeCollection.create({ db });
    const type = await withSystemContext(() =>
      types.getOrCreateGlobalBySlug('person', { name: 'Person' }),
    );
    const person = new Person({
      db,
      tenantId,
      name: 'Family member',
      typeId: type.id as string,
      email: email || undefined,
    });
    await person.initialize();
    await person.save();
    const users = await UserCollection.create({ db });
    const user = await users.create({
      username: 'local-parent',
      email,
      profileId: person.id,
      status: UserStatus.ACTIVE,
    });
    const userId = user.id as string;
    const membership = await (await MembershipCollection.create({ db })).create(
      {
        userId,
        tenantId,
        roleId: role.id as string,
        status: MembershipStatus.ACTIVE,
      },
    );
    const actor = { userId, tenantId, permissions: new Set<string>() };
    const read = () => users.requireTenantOwnedPerson(userId, tenantId);
    const own = () => withTenant(actor, read);
    return {
      actor,
      tenant,
      tenants,
      person,
      user,
      membership,
      users,
      read,
      own,
    };
  }

  it.each([
    '',
    'parent@example.test',
  ])('uses the owned Person without mailbox readiness (%s)', async (email) => {
    const { actor, person, users, own } = await fixture(email);
    const canonical = vi.spyOn(users, 'findCanonicalByEmail');
    await expect(own()).resolves.toMatchObject({
      id: person.id,
      tenantId: actor.tenantId,
    });
    expect(canonical).not.toHaveBeenCalled();
    if (!email)
      await expect(
        withTenant(actor, () =>
          users.requireOwnedPersonForTenant(actor.userId, actor.tenantId),
        ),
      ).rejects.toThrow();
  });

  it('rejects missing, bypass and mismatched actor contexts', async () => {
    const { actor, read } = await fixture();
    await expect(read()).rejects.toThrow();
    await expect(withSystemContext(read)).rejects.toThrow();
    await expect(
      withTenant({ ...actor, userId: randomUUID() }, read),
    ).rejects.toThrow();
    await expect(
      withTenant({ ...actor, tenantId: randomUUID() }, read),
    ).rejects.toThrow();
  });

  it('rechecks the live user, membership and tenant on the caller executor', async () => {
    const { own, user, membership, tenant } = await fixture();
    await expect(own()).resolves.toBeTruthy();
    user.status = UserStatus.SUSPENDED;
    await user.save();
    await expect(own()).rejects.toThrow();
    user.status = UserStatus.ACTIVE;
    await user.save();
    membership.status = MembershipStatus.INACTIVE;
    await membership.save();
    await expect(own()).rejects.toThrow();
    membership.status = MembershipStatus.ACTIVE;
    await membership.save();
    tenant.status = TenantStatus.SUSPENDED;
    await tenant.save();
    await expect(own()).rejects.toThrow();
  });

  it('rejects a global or foreign Person, a changed email, and a non-Person discriminator', async () => {
    const { actor, person, tenants, own } = await fixture(
      'parent@example.test',
    );
    const other = await tenants.create({ name: 'Other', slug: randomUUID() });
    for (const tenantId of [null, other.id]) {
      await db.query(
        'UPDATE profiles SET tenant_id = ? WHERE id = ?',
        tenantId,
        person.id,
      );
      await expect(own()).rejects.toThrow();
    }
    await db.query(
      "UPDATE profiles SET tenant_id = ?, email = 'other@example.test' WHERE id = ?",
      actor.tenantId,
      person.id,
    );
    await expect(own()).rejects.toThrow();
    await db.query(
      "UPDATE profiles SET email = 'parent@example.test', _meta_type = '@happyvertical/smrt-profiles:Profile' WHERE id = ?",
      person.id,
    );
    await expect(own()).rejects.toThrow();
  });

  it('fails closed on ambiguous owner rows even on an older database', async () => {
    const { users, user, own } = await fixture();
    vi.spyOn(users, 'list').mockResolvedValueOnce([user, user]);
    await expect(own()).rejects.toThrow();
  });
});
