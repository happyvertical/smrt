import { randomUUID } from 'node:crypto';
import { getTestDatabase } from '@happyvertical/smrt-core';
import { withTenant } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import { ServicePrincipalService } from '../services/ServicePrincipalService.js';
import {
  type TenantMembershipAuditEvent,
  TenantMembershipService,
  type TenantMembershipServiceOptions,
} from '../services/TenantMembershipService.js';
import { MembershipStatus, UserStatus } from '../types/index.js';

describe('TenantMembershipService (#5765)', () => {
  let db: DatabaseInterface;
  let tenantId: string;
  let otherTenantId: string;
  let ownerId: string;
  let userId: string;
  let membershipId: string;
  let audit: TenantMembershipServiceOptions['audit'];
  beforeEach(async () => {
    db = await getTestDatabase(
      process.env.SMRT_TEST_PGLITE ? { type: 'pglite' } : {},
    );
    const tenants = await TenantCollection.create({ db });
    tenantId = (await tenants.create({ name: 'Home', slug: randomUUID() }))
      .id as string;
    otherTenantId = (
      await tenants.create({ name: 'Elsewhere', slug: randomUUID() })
    ).id as string;
    await (await RoleCollection.create({ db })).seedSystemRoles({
      seedPermissions: false,
    });
    const users = await UserCollection.create({ db });
    ownerId = (
      await users.create({
        email: `${randomUUID()}@example.com`,
        status: UserStatus.ACTIVE,
      })
    ).id as string;
    userId = (
      await users.create({
        email: `${randomUUID()}@example.com`,
        status: UserStatus.ACTIVE,
      })
    ).id as string;
    audit = vi.fn(async () => {});
    await run((service) =>
      service.add({
        tenantId,
        userId: ownerId,
        roleSlug: 'owner',
        allowOwnerChanges: true,
      }),
    );
    membershipId = (
      await run((service) =>
        service.add({ tenantId, userId, roleSlug: 'member' }),
      )
    ).membershipId;
    vi.mocked(audit).mockClear();
  });
  afterEach(async () => {
    await db.close?.();
  });
  function run<T>(
    fn: (service: TenantMembershipService, tx: DatabaseInterface) => Promise<T>,
    sink = audit,
  ): Promise<T> {
    return db.transaction(async (tx) =>
      fn(
        await TenantMembershipService.create({
          db: tx,
          transaction: 'caller',
          audit: sink,
        }),
        tx,
      ),
    );
  }
  const target = () => ({ tenantId, membershipId });
  const owners = () =>
    run(async (service) =>
      (await service.list({ tenantId })).filter(
        (row) => row.roleSlug === 'owner' && row.status === 'active',
      ),
    );

  it('lists exact tenant under a different ambient context, and rejects foreign membership and role', async () => {
    const foreign = await run((service) =>
      service.add({ tenantId: otherTenantId, userId, roleSlug: 'member' }),
    );
    await (await RoleCollection.create({ db })).create({
      tenantId: otherTenantId,
      slug: 'foreign',
      name: 'Foreign',
    });
    const rows = await withTenant({ tenantId: otherTenantId }, () =>
      run((service) => service.list({ tenantId })),
    );
    expect(rows).toHaveLength(2);
    expect(rows.some((row) => row.membershipId === foreign.membershipId)).toBe(
      false,
    );
    await expect(
      run((service) =>
        service.setRole({
          tenantId,
          membershipId: foreign.membershipId,
          roleSlug: 'admin',
        }),
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      run((service) => service.setRole({ ...target(), roleSlug: 'foreign' })),
    ).rejects.toThrow(/role/);
    await expect(
      run((service) =>
        service.remove({ tenantId: otherTenantId, membershipId }),
      ),
    ).rejects.toMatchObject({ status: 403 });
  });
  it('reserves the tenant before any membership read using the exact executor', async () => {
    await run(async (service, tx) => {
      const query = vi.spyOn(tx, 'query');
      await service.setRole({ ...target(), roleSlug: 'admin' });
      expect(query.mock.calls[0]).toEqual([
        'UPDATE tenants SET id = id WHERE id = ?',
        tenantId,
      ]);
    });
  });
  it('adds idempotently, refuses conflicting retries, and requires owner opt-in', async () => {
    expect(
      (
        await run((service) =>
          service.add({ tenantId, userId, roleSlug: 'member' }),
        )
      ).membershipId,
    ).toBe(membershipId);
    expect(audit).not.toHaveBeenCalled();
    await expect(
      run((service) => service.add({ tenantId, userId, roleSlug: 'admin' })),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      run((service) => service.setRole({ ...target(), roleSlug: 'owner' })),
    ).rejects.toMatchObject({ status: 403 });
    const owner = (await owners())[0];
    await expect(
      run((service) =>
        service.setStatus({
          tenantId,
          membershipId: owner.membershipId,
          status: 'inactive',
        }),
      ),
    ).rejects.toMatchObject({ status: 403 });
  });
  it('changes tenant custom roles and status; preserves user and other tenant on removal', async () => {
    await (await RoleCollection.create({ db })).create({
      tenantId,
      slug: 'editor',
      name: 'Editor',
    });
    await run((service) =>
      service.add({ tenantId: otherTenantId, userId, roleSlug: 'member' }),
    );
    expect(
      (
        await run((service) =>
          service.setRole({ ...target(), roleSlug: 'editor' }),
        )
      ).roleSlug,
    ).toBe('editor');
    expect(
      (
        await run((service) =>
          service.setStatus({ ...target(), status: 'inactive' }),
        )
      ).status,
    ).toBe('inactive');
    expect(
      (
        await run((service) =>
          service.setStatus({ ...target(), status: 'active' }),
        )
      ).status,
    ).toBe('active');
    expect((await run((service) => service.remove(target()))).userId).toBe(
      userId,
    );
    expect(
      await (await UserCollection.create({ db })).get({ id: userId }),
    ).toBeTruthy();
    expect(
      await run((service) => service.list({ tenantId: otherTenantId })),
    ).toHaveLength(1);
    await expect(
      run((service) => service.remove(target())),
    ).rejects.toMatchObject({ status: 403 });
  });
  it.each([
    'role',
    'status',
    'remove',
  ])('protects final human owner on %s change', async (action) => {
    const owner = (await owners())[0];
    const input = {
      tenantId,
      membershipId: owner.membershipId,
      allowOwnerChanges: true,
    };
    await expect(
      run((service) =>
        action === 'role'
          ? service.setRole({ ...input, roleSlug: 'admin' })
          : action === 'status'
            ? service.setStatus({ ...input, status: 'inactive' })
            : service.remove(input),
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(await owners()).toHaveLength(1);
    expect(audit).not.toHaveBeenCalled();
  });
  it('excludes a service principal and inactive human user from owner count, refuses service-user add', async () => {
    const bot = await db.transaction(async (tx) =>
      (
        await ServicePrincipalService.create({ db: tx, transaction: 'caller' })
      ).createServicePrincipal({
        tenantId,
        key: 'owner-bot',
        roleSlug: 'owner',
      }),
    );
    await expect(
      run((service) =>
        service.add({
          tenantId: otherTenantId,
          userId: bot.userId,
          roleSlug: 'member',
        }),
      ),
    ).rejects.toMatchObject({ status: 403 });
    await run((service) =>
      service.setRole({
        ...target(),
        roleSlug: 'owner',
        allowOwnerChanges: true,
      }),
    );
    await db.query(
      'UPDATE users SET status = ? WHERE id = ?',
      UserStatus.SUSPENDED,
      userId,
    );
    const owner = (await owners()).find((row) => row.userId === ownerId);
    if (!owner) throw new Error('Expected human owner');
    await expect(
      run((service) =>
        service.remove({
          tenantId,
          membershipId: owner.membershipId,
          allowOwnerChanges: true,
        }),
      ),
    ).rejects.toMatchObject({ status: 409 });
  });
  it.each([
    'service',
    'unknown',
  ])('refuses role, status and removal mutations of %s principal memberships', async (kind) => {
    const bot = await db.transaction(async (tx) =>
      (
        await ServicePrincipalService.create({ db: tx, transaction: 'caller' })
      ).createServicePrincipal({
        tenantId,
        key: 'managed-bot',
        roleSlug: 'member',
      }),
    );
    if (kind === 'unknown')
      await db.query(
        'UPDATE users SET principal_kind = ? WHERE id = ?',
        kind,
        bot.userId,
      );
    const input = {
      tenantId,
      membershipId: bot.membershipId,
      allowOwnerChanges: true,
    };
    for (const action of ['role', 'status', 'remove'])
      await expect(
        run((service) =>
          action === 'role'
            ? service.setRole({ ...input, roleSlug: 'owner' })
            : action === 'status'
              ? service.setStatus({ ...input, status: 'inactive' })
              : service.remove(input),
        ),
      ).rejects.toMatchObject({ status: 403 });
    expect(audit).not.toHaveBeenCalled();
    expect(
      (await run((service) => service.list({ tenantId }))).find(
        (row) => row.membershipId === bot.membershipId,
      ),
    ).toMatchObject({ roleSlug: 'member', status: 'active' });
  });
  it('serializes competing owner losses before reads and allows only one success', async () => {
    await run((service) =>
      service.setRole({
        ...target(),
        roleSlug: 'owner',
        allowOwnerChanges: true,
      }),
    );
    const current = await owners();
    const attempts = await Promise.allSettled(
      current.map((row) =>
        run((service) =>
          service.remove({
            tenantId,
            membershipId: row.membershipId,
            allowOwnerChanges: true,
          }),
        ),
      ),
    );
    // Embedded adapters may refuse a competing transaction (busy/nested). Retry
    // AFTER rollback is supported and must then see the sole remaining owner.
    expect(
      attempts.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(await owners()).toHaveLength(1);
    const remaining = (await owners())[0];
    await expect(
      run((service) =>
        service.remove({
          tenantId,
          membershipId: remaining.membershipId,
          allowOwnerChanges: true,
        }),
      ),
    ).rejects.toMatchObject({ status: 409 });
  });
  it('awaits the same transaction audit, rolls back both on sink failure, then retries cleanly', async () => {
    await db.query('CREATE TABLE membership_test_audit (id TEXT PRIMARY KEY)');
    const sink = vi.fn(
      async (
        event: Readonly<TenantMembershipAuditEvent>,
        tx: DatabaseInterface,
      ) => {
        expect(event).toMatchObject({
          action: 'setRole',
          tenantId,
          membershipId,
          before: { roleSlug: 'member' },
          after: { roleSlug: 'admin' },
        });
        expect(Object.isFrozen(event.before)).toBe(true);
        await tx.query(
          'INSERT INTO membership_test_audit (id) VALUES (?)',
          event.membershipId,
        );
        throw new Error('audit unavailable');
      },
    );
    await expect(
      run(async (service, tx) => {
        vi.spyOn(tx, 'transaction').mockImplementation(async () => {
          throw new Error('nested transaction');
        });
        return service.setRole({ ...target(), roleSlug: 'admin' });
      }, sink),
    ).rejects.toThrow('audit unavailable');
    expect(
      (await db.query('SELECT id FROM membership_test_audit')).rows,
    ).toHaveLength(0);
    expect(
      (await run((service) => service.list({ tenantId }))).find(
        (row) => row.membershipId === membershipId,
      )?.roleSlug,
    ).toBe('member');
    await run(async (service, tx) => {
      const value = await service.setRole({ ...target(), roleSlug: 'admin' });
      expect(vi.mocked(audit).mock.calls.at(-1)?.[1]).toBe(tx);
      return value;
    });
    expect(audit).toHaveBeenCalledTimes(1);
  });
  it('rolls back a failed add and audits a successful retry with null before', async () => {
    const user = await (await UserCollection.create({ db })).create({
      email: `${randomUUID()}@example.com`,
      status: UserStatus.ACTIVE,
    });
    const input = { tenantId, userId: user.id as string, roleSlug: 'viewer' };
    await expect(
      run(
        (service) => service.add(input),
        async () => {
          throw new Error('audit failed');
        },
      ),
    ).rejects.toThrow('audit failed');
    expect(
      (await run((service) => service.list({ tenantId }))).some(
        (row) => row.userId === user.id,
      ),
    ).toBe(false);
    const result = await run((service) => service.add(input));
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'add', before: null, after: result }),
      expect.anything(),
    );
  });
  it('rolls back audit and removal when the caller fails after the service returns', async () => {
    await db.query('CREATE TABLE membership_test_audit (id TEXT PRIMARY KEY)');
    await expect(
      run(
        async (service) => {
          await service.remove(target());
          throw new Error('caller aborted');
        },
        async (event, tx) => {
          await tx.query(
            'INSERT INTO membership_test_audit (id) VALUES (?)',
            event.membershipId,
          );
        },
      ),
    ).rejects.toThrow('caller aborted');
    expect(
      (await db.query('SELECT id FROM membership_test_audit')).rows,
    ).toHaveLength(0);
    expect(
      (await run((service) => service.list({ tenantId }))).some(
        (row) => row.membershipId === membershipId,
      ),
    ).toBe(true);
  });
  it('rejects malformed/missing identifiers, missing audit, unknown status/role and pending activation', async () => {
    await expect(
      TenantMembershipService.create({
        db,
        transaction: 'caller',
      } as TenantMembershipServiceOptions),
    ).rejects.toThrow(/audit/);
    await expect(
      TenantMembershipService.create({
        db: { type: 'sqlite' },
        transaction: 'caller',
        audit,
      }),
    ).rejects.toThrow(/caller-owned/);
    await expect(
      run((service) => service.list({ tenantId: 'bad' })),
    ).rejects.toThrow(/identifier/);
    await expect(
      run((service) => service.list({ tenantId: randomUUID() })),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      run((service) => service.remove({ ...target(), membershipId: '' })),
    ).rejects.toThrow(/identifier/);
    await expect(
      run((service) =>
        service.setRole({ ...target(), roleSlug: 'missing-role' }),
      ),
    ).rejects.toThrow(/role/);
    await expect(
      run((service) =>
        service.setStatus({ ...target(), status: 'suspended' as 'active' }),
      ),
    ).rejects.toThrow(/status/);
    await db.query(
      'UPDATE memberships SET status = ? WHERE id = ?',
      MembershipStatus.PENDING,
      membershipId,
    );
    await expect(
      run((service) => service.setStatus({ ...target(), status: 'active' })),
    ).rejects.toMatchObject({ status: 409 });
  });
});
