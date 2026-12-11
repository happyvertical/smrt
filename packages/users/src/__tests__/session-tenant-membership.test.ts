/**
 * A loaded session carries a tenant only with an active or inherited
 * membership (#6044).
 */

import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../models/index.js';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import { SessionCollection } from '../collections/SessionCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import { Session, type SessionTtl } from '../models/Session.js';
import { withSessionPermissionContext } from '../services/SessionPermissionContext.js';
import { SessionService } from '../services/SessionService.js';
import {
  createSessionCookie,
  createSessionHandler,
} from '../sveltekit/index.js';
import { MembershipStatus } from '../types/index.js';
import { createSessionTestDatabase } from './helpers/session-database.js';

const DAY = 24 * 60 * 60;

describe('session tenant requires membership (#6044)', () => {
  let options: { db: DatabaseInterface };
  let cleanup: (() => Promise<void>) | undefined;
  let sessions: SessionCollection;
  let memberships: MembershipCollection;
  let userId: string;
  let tenantId: string;
  let childId: string;
  let membershipId: string;
  let roleId: string;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const fixture = await createSessionTestDatabase();
    options = { db: fixture.db };
    cleanup = fixture.cleanup;
    const users = await UserCollection.create(options);
    const user = await users.create({ email: 'tenant@example.com' });
    await user.save();
    const tenants = await TenantCollection.create(options);
    const tenant = await tenants.create({ name: 'Parent' });
    await tenant.save();
    const child = await tenants.create({
      name: 'Child',
      parentTenantId: tenant.id as string,
    });
    await child.save();
    const roles = await RoleCollection.create(options);
    const role = await roles.create({ name: 'Member', slug: 'member-6044' });
    await role.save();
    memberships = await MembershipCollection.create(options);
    const membership = await memberships.create({
      userId: user.id as string,
      tenantId: tenant.id as string,
      roleId: role.id as string,
    });
    await membership.save();
    userId = user.id as string;
    tenantId = tenant.id as string;
    childId = child.id as string;
    roleId = role.id as string;
    membershipId = membership.id as string;
    sessions = await SessionCollection.create(options);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    await cleanup?.();
    cleanup = undefined;
  });

  const pass = (seconds: number) => vi.advanceTimersByTime(seconds * 1000);
  const stamps = async (id: string) => {
    const row = await sessions.get(id);
    return [
      new Date(row?.expiresAt as Date).getTime(),
      new Date(row?.lastAccessedAt as Date).getTime(),
    ];
  };

  function event(cookie?: string) {
    const set: string[] = [];
    return {
      set,
      cookies: {
        get: () => cookie,
        set: (_n: string, value: string) => void set.push(value),
        delete: () => {},
      },
      locals: {} as Record<string, unknown>,
      url: new URL('https://example.com/'),
      request: new Request('https://example.com/'),
    };
  }

  const setStatus = async (status: 'active' | 'suspended' | 'inactive') => {
    const row = await memberships.get(membershipId);
    if (!row) throw new Error('no membership');
    row.status = status as typeof row.status;
    await row.save();
  };
  const remove = async () => (await memberships.get(membershipId))?.delete();
  const inherit = async (value: boolean) => {
    const roles = await RoleCollection.create(options);
    const role = await roles.get(roleId);
    if (!role) throw new Error('no role');
    role.inheritsToDescendants = value;
    await role.save();
  };

  const lifetimes: SessionTtl[] = [90 * DAY, 'never'];
  const losses = [
    ['removed', remove],
    ['suspended', () => setStatus('suspended')],
    ['inactive', () => setStatus('inactive')],
  ] as const;

  describe.each(lifetimes)('ttl %s', (ttl) => {
    it.each(
      losses,
    )('does not load or renew when the membership is %s', async (_label, lose) => {
      const id = await createSessionCookie(event(), userId, tenantId, {
        ...options,
        ttl,
      });
      const service = await SessionService.create({
        ...options,
        defaultTTL: ttl,
        autoExtend: true,
      });
      const handle = createSessionHandler({
        ...options,
        ttl,
        renewOnUse: true,
        enterTenantContext: true,
      });
      await lose();
      const before = await stamps(id);
      pass(DAY);

      expect(await service.loadSessionContext(id)).toBeNull();
      expect(await service.isSessionTenantRefused(id)).toBe(true);
      const request = event(id);
      const response = await handle({
        event: request,
        resolve: async () => new Response(),
      });
      expect(response.headers.getSetCookie()).toEqual([]);
      expect(await service.refreshSession(id)).toBe(false);
      expect((await service.switchTenant(id, null)).switched).toBe(false);
      expect(request.locals).toMatchObject({
        user: null,
        tenantId: null,
        sessionId: null,
        permissions: [],
      });
      expect(request.set).toEqual([]);
      expect(await stamps(id)).toEqual(before);
    });
  });

  // A write that bypasses the model revokes nothing: the load check is what
  // refuses it, and only while access is gone.
  it('refuses, then loads again, after a loss written around the model', async () => {
    const service = await SessionService.create(options);
    const id = await service.createSession(userId, tenantId);
    const write = (status: string) =>
      memberships.db.query(
        'UPDATE memberships SET status = ? WHERE id = ?',
        status,
        membershipId,
      );
    await write('suspended');
    expect(await service.loadSessionContext(id)).toBeNull();
    expect(await service.isSessionTenantRefused(id)).toBe(true);
    await write('active');
    expect((await service.loadSessionContext(id))?.tenantId).toBe(tenantId);
    expect(await service.isSessionTenantRefused(id)).toBe(false);
  });

  it('carries a child tenant only through an inheriting role', async () => {
    const service = await SessionService.create(options);
    const id = await service.createSession(userId, childId);
    expect(await service.loadSessionContext(id)).toBeNull();

    await inherit(true);
    expect(await service.loadSessionContext(id)).toMatchObject({
      tenantId: childId,
      membership: null,
      tenantAuthorization: { membershipId, inheritedFromTenantId: tenantId },
    });

    const direct = await memberships.create({
      userId,
      tenantId: childId,
      roleId,
      status: MembershipStatus.INACTIVE,
    });
    const pinned = await service.createSession(userId, childId);
    expect(await service.loadSessionContext(pinned)).toBeNull();
    await direct.delete();
    const inherited = await service.createSession(userId, childId);
    expect(await service.loadSessionContext(inherited)).not.toBeNull();

    await setStatus('suspended');
    expect(await service.loadSessionContext(inherited)).toBeNull();
  });

  it('keeps a session without a tenant signed in', async () => {
    const service = await SessionService.create(options);
    const id = await service.createSession(userId);
    await remove();
    expect(await service.loadSessionContext(id)).toMatchObject({
      tenantId: null,
      permissions: [],
    });
    expect(await service.isSessionTenantRefused(id)).toBe(false);
  });

  it('refuses a layered session once its parent holds no tenant', async () => {
    const users = await UserCollection.create(options);
    const person = await users.create({ email: 'person@example.com' });
    await person.save();
    await (
      await memberships.create({
        userId: person.id as string,
        tenantId,
        roleId,
      })
    ).save();
    const service = await SessionService.create(options);
    const parent = await service.createSession(userId, tenantId);
    const layered = await service.createSession(person.id as string, tenantId, {
      parentSessionId: parent,
    });
    expect(await service.loadSessionContext(layered)).not.toBeNull();
    await remove();
    expect(await service.loadSessionContext(layered)).toBeNull();
    expect(await service.isSessionTenantRefused(layered)).toBe(true);
  });

  it('refuses a cleared layer when its person loses the original grant', async () => {
    const device = await (await UserCollection.create(options)).create({
      email: 'device@example.com',
    });
    await memberships.create({ userId: device.id as string, tenantId, roleId });
    const service = await SessionService.create(options);
    const parent = await service.createSession(device.id as string, tenantId);
    const layer = await service.createSession(userId, undefined, {
      parentSessionId: parent,
    });
    expect(await service.loadSessionContext(layer)).not.toBeNull();

    // The backstop also covers authority updates outside the model sweep.
    await memberships.db.query(
      'UPDATE memberships SET status = ? WHERE id = ?',
      'inactive',
      membershipId,
    );
    expect(await service.loadSessionContext(layer)).toBeNull();
    expect(await service.isSessionTenantRefused(layer)).toBe(true);
    expect(await service.refreshSession(layer)).toBe(false);
    expect(await service.loadSessionContext(parent)).not.toBeNull();
  });

  it('refuses a request when revocation commits during activity', async () => {
    const service = await SessionService.create({
      ...options,
      autoExtend: true,
    });
    const id = await service.createSession(userId, tenantId);
    const recordActivity = Session.prototype.recordActivity;
    pass(60);
    vi.spyOn(Session.prototype, 'recordActivity').mockImplementationOnce(
      async function (this: Session, ...args) {
        const recorded = await recordActivity.apply(this, args);
        await remove();
        return recorded;
      },
    );
    expect(await service.loadSessionContext(id)).toBeNull();
    const after = await stamps(id);
    pass(60);
    expect(await service.refreshSession(id)).toBe(false);
    expect(await stamps(id)).toEqual(after);
  });

  it('classifies the exact expiry boundary separately from a tenant refusal', async () => {
    const service = await SessionService.create({ ...options, defaultTTL: 10 });
    const id = await service.createSession(userId, tenantId);
    pass(9);
    expect(await service.isSessionLive(id)).toBe(true);
    pass(1);
    await remove();
    expect(await service.loadSessionContext(id)).toBeNull();
    expect(await service.isSessionTenantRefused(id)).toBe(false);
  });

  it('grants a refused session no bypass or system context', async () => {
    const service = await SessionService.create(options);
    const id = await service.createSession(userId, tenantId);
    await remove();
    await withSessionPermissionContext(
      {
        ...options,
        sessionId: id,
        sessionService: service,
        superAdminBypass: true,
        systemContext: true,
        enterTenantContext: true,
      },
      async (context) => {
        expect(context).toMatchObject({
          session: null,
          tenantId: null,
          userId: null,
          superAdminBypass: false,
          systemContext: false,
        });
      },
    );
  });
});
