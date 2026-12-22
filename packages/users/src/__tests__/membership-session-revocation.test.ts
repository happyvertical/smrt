/**
 * Removing or suspending a member revokes their sessions of that tenant for
 * good (#6044).
 */

import { getTestDatabase } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../models/index.js';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import { SessionCollection } from '../collections/SessionCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import type { Membership } from '../models/Membership.js';
import { SessionService } from '../services/SessionService.js';
import { TenantMembershipService } from '../services/TenantMembershipService.js';
import { MembershipStatus, SessionStatus } from '../types/index.js';

describe('losing a membership revokes that tenant’s sessions', () => {
  let options: { db: DatabaseInterface };
  let memberships: MembershipCollection;
  let sessions: SessionCollection;
  let service: SessionService;
  let userId: string;
  let deviceUserId: string;
  let tenantId: string;
  let otherTenantId: string;
  let roleId: string;
  let membershipId: string;

  beforeEach(async () => {
    options = {
      db: await getTestDatabase(
        process.env.SMRT_TEST_PGLITE ? { type: 'pglite' } : {},
      ),
    };
    const users = await UserCollection.create(options);
    const tenants = await TenantCollection.create(options);
    const roles = await RoleCollection.create(options);
    memberships = await MembershipCollection.create(options);
    sessions = await SessionCollection.create(options);
    service = await SessionService.create(options);
    const user = async (email: string) => {
      const row = await users.create({ email });
      await row.save();
      return row.id as string;
    };
    const tenant = async (name: string) => {
      const row = await tenants.create({ name });
      await row.save();
      return row.id as string;
    };
    userId = await user('member@example.com');
    deviceUserId = await user('device@example.com');
    tenantId = await tenant('Left');
    otherTenantId = await tenant('Kept');
    const role = await roles.create({
      name: 'Member',
      slug: 'member',
      isSystem: true,
    });
    await role.save();
    roleId = role.id as string;
    membershipId = (await joinTenant(userId, tenantId)).id as string;
    await joinTenant(userId, otherTenantId);
    await joinTenant(deviceUserId, tenantId);
  });

  afterEach(async () => {
    await options.db.close?.();
  });

  async function joinTenant(user: string, tenant: string): Promise<Membership> {
    const row = await memberships.create({
      userId: user,
      tenantId: tenant,
      roleId,
    });
    await row.save();
    return row;
  }

  const status = async (id: string) => (await sessions.get(id))?.status;
  const load = async () => {
    const row = await memberships.get(membershipId, { cache: false });
    if (!row) throw new Error('no membership');
    return row;
  };

  /** One session of every shape the sweep must and must not reach. */
  async function open() {
    const tokens = new Map<string, string>();
    const mint = async (
      user: string,
      tenant: string | undefined,
      extra: Parameters<SessionService['createSession']>[2] = {},
    ) => {
      const { sessionId, token } = await service.createSession(
        user,
        tenant,
        extra,
      );
      tokens.set(sessionId, token);
      return sessionId;
    };
    const timed = await mint(userId, tenantId);
    const never = await mint(userId, tenantId, { ttl: 'never' });
    const child = await mint(deviceUserId, tenantId, {
      parentSessionId: never,
    });
    const device = await mint(deviceUserId, tenantId);
    const layered = await mint(userId, tenantId, { parentSessionId: device });
    const cleared = await mint(userId, undefined, { parentSessionId: device });
    const other = await mint(userId, otherTenantId, { ttl: 'never' });
    const tenantless = await mint(userId, undefined);
    return {
      tokens,
      lost: [timed, never, child, layered, cleared],
      kept: [device, other, tenantless],
    };
  }

  async function expectRevoked(open_: { lost: string[]; kept: string[] }) {
    for (const id of open_.lost) {
      expect(await status(id)).toBe(SessionStatus.REVOKED);
      expect(await service.loadSessionContextById(id)).toBeNull();
    }
    for (const id of open_.kept) {
      expect(await service.loadSessionContextById(id)).not.toBeNull();
    }
  }

  const inTransaction = <T>(
    operation: (members: TenantMembershipService) => Promise<T>,
    audit: () => Promise<void> = async () => {},
  ) =>
    memberships.db.transaction?.(async (db) =>
      operation(
        await TenantMembershipService.create({
          db,
          transaction: 'caller',
          audit,
        }),
      ),
    );

  const set = async (value: string) => {
    const row = await load();
    row.status = value as MembershipStatus;
    await row.save();
  };

  const losses: [string, () => Promise<unknown>][] = [
    ['model save suspended', () => set('suspended')],
    ['model save inactive', () => set(MembershipStatus.INACTIVE)],
    ['model save pending', () => set(MembershipStatus.PENDING)],
    ['model delete', async () => (await load()).delete()],
    ['collection delete', () => memberships.delete(membershipId)],
    [
      'TenantMembershipService.setStatus',
      () =>
        inTransaction((m) =>
          m.setStatus({ tenantId, membershipId, status: 'inactive' }),
        ),
    ],
    [
      'TenantMembershipService.remove',
      () => inTransaction((m) => m.remove({ tenantId, membershipId })),
    ],
  ];

  it.each(losses)('%s', async (_label, lose) => {
    const opened = await open();
    await lose();
    await expectRevoked(opened);
    // Every shape, the cleared-tenant layer included, reads as refused.
    for (const id of opened.lost) {
      expect(
        await service.isSessionTenantRefusedByToken(
          opened.tokens.get(id) as string,
        ),
      ).toBe(true);
    }

    // Access returning never revives them.
    const row = await memberships.get(membershipId, { cache: false });
    if (row) {
      row.status = MembershipStatus.ACTIVE;
      await row.save();
    } else {
      await joinTenant(userId, tenantId);
    }
    await expectRevoked(opened);
    for (const id of opened.lost) {
      expect(
        await service.isSessionTenantRefusedByToken(
          opened.tokens.get(id) as string,
        ),
      ).toBe(false);
    }
  });

  it('revokes the old pair when a membership moves', async () => {
    const { sessionId: id } = await service.createSession(userId, tenantId);
    const row = await load();
    row.userId = deviceUserId;
    row.tenantId = otherTenantId;
    await row.save();
    expect(await status(id)).toBe(SessionStatus.REVOKED);
  });

  it.each([
    'suspended',
    'removed',
  ])('refuses new credentials when the membership is %s', async (loss) => {
    const { sessionId: original } = await service.createSession(
      userId,
      otherTenantId,
    );
    if (loss === 'removed') await (await load()).delete();
    else await set('suspended');
    await expect(service.createSession(userId, tenantId)).rejects.toThrow(
      'active membership',
    );
    expect(await service.switchTenant(original, tenantId)).toMatchObject({
      switched: false,
    });
    expect(await service.loadSessionContextById(original)).not.toBeNull();
    const row = await memberships.get(membershipId, { cache: false });
    if (row) {
      row.status = MembershipStatus.ACTIVE;
      await row.save();
    } else await joinTenant(userId, tenantId);
    expect(await sessions.findByUser(userId)).toHaveLength(1);
    expect(
      await service.loadSessionContextById(
        (await service.createSession(userId, tenantId)).sessionId,
      ),
    ).not.toBeNull();
  });

  it('keeps sessions on a write that keeps access', async () => {
    const { sessionId: id } = await service.createSession(userId, tenantId);
    const row = await load();
    row.lastSelectedAt = new Date();
    await row.save();
    expect(await status(id)).toBe(SessionStatus.ACTIVE);
  });

  it('rolls the revocation back with the caller transaction', async () => {
    const opened = await open();
    await expect(
      inTransaction(
        (m) => m.remove({ tenantId, membershipId }),
        async () => {
          throw new Error('audit down');
        },
      ),
    ).rejects.toThrow('audit down');
    expect(
      await memberships.get(membershipId, { cache: false }),
    ).not.toBeNull();
    for (const id of [...opened.lost, ...opened.kept]) {
      expect(await status(id)).toBe(SessionStatus.ACTIVE);
    }
  });

  it('rolls back a tenant switch with the caller transaction', async () => {
    const { sessionId: original } = await service.createSession(
      userId,
      otherTenantId,
    );
    const transaction = options.db.transaction;
    if (!transaction) throw new Error('Expected transaction support');
    await expect(
      options.db.transaction?.(async (db) => {
        const bound = await SessionService.create({ db });
        const result = await bound.switchTenant(original, tenantId);
        expect(result.switched).toBe(true);
        throw new Error('abort switch');
      }),
    ).rejects.toThrow('abort switch');
    expect(await service.loadSessionContextById(original)).toMatchObject({
      tenantId: otherTenantId,
    });
    expect(await sessions.findByUser(userId)).toHaveLength(1);
  });

  // The refusal is injected with a SQLite trigger.
  it.skipIf(process.env.SMRT_TEST_PGLITE)(
    'keeps the membership when revocation fails',
    async () => {
      const { sessionId: id } = await service.createSession(userId, tenantId);
      await memberships.db.query(
        `CREATE TRIGGER refuse_revoke BEFORE UPDATE ON sessions
       BEGIN SELECT RAISE(ABORT, 'refused'); END`,
      );
      await memberships.db.query(
        `CREATE TRIGGER refuse_revoke_insert BEFORE INSERT ON sessions
         BEGIN SELECT RAISE(ABORT, 'refused'); END`,
      );
      await expect((await load()).delete()).rejects.toThrow();
      await expect(set('suspended')).rejects.toThrow();
      expect((await load()).status).toBe(MembershipStatus.ACTIVE);
      expect(await status(id)).toBe(SessionStatus.ACTIVE);
    },
  );

  it('revokes inherited descendant-tenant sessions when an ancestor membership ends, while preserving direct memberships', async () => {
    const tenants = await TenantCollection.create(options);
    const roles = await RoleCollection.create(options);
    const child = await tenants.create({
      name: 'Child',
      parentTenantId: tenantId,
    });
    await child.save();
    const childId = child.id as string;
    const directChild = await tenants.create({
      name: 'Direct Child',
      parentTenantId: tenantId,
    });
    await directChild.save();
    const directChildId = directChild.id as string;

    const inheritingRole = await roles.create({
      name: 'Ancestor Admin',
      slug: 'ancestor-admin',
      inheritsToDescendants: true,
    });
    await inheritingRole.save();
    const row = await load();
    row.roleId = inheritingRole.id as string;
    await row.save();

    await joinTenant(userId, directChildId);
    await joinTenant(deviceUserId, childId);

    const { sessionId: inheritedSession } = await service.createSession(
      userId,
      childId,
    );
    const { sessionId: layeredInherited } = await service.createSession(
      deviceUserId,
      childId,
      { parentSessionId: inheritedSession },
    );
    const { sessionId: directChildSession } = await service.createSession(
      userId,
      directChildId,
    );

    await set('suspended');
    expect(await status(inheritedSession)).toBe(SessionStatus.REVOKED);
    expect(await status(layeredInherited)).toBe(SessionStatus.REVOKED);
    expect(await status(directChildSession)).toBe(SessionStatus.ACTIVE);

    // Restoring the ancestor membership (or inviting directly) never revives the revoked session.
    await set('active');
    expect(await status(inheritedSession)).toBe(SessionStatus.REVOKED);
    expect(await service.loadSessionContextById(inheritedSession)).toBeNull();
    expect(
      await service.loadSessionContextById(directChildSession),
    ).not.toBeNull();

    // Deleting the ancestor membership also revokes any new inherited descendant session.
    const { sessionId: secondInherited } = await service.createSession(
      userId,
      childId,
    );
    await (await load()).delete();
    expect(await status(secondInherited)).toBe(SessionStatus.REVOKED);
    expect(await status(directChildSession)).toBe(SessionStatus.ACTIVE);
  });
});
