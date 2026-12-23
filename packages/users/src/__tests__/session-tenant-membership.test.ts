/**
 * A loaded session carries a tenant only with an active or inherited
 * membership (#6044).
 */

import { randomUUID } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../models/index.js';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import { SessionCollection } from '../collections/SessionCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import type { SessionTtl } from '../models/Session.js';
import { withSessionPermissionContext } from '../services/SessionPermissionContext.js';
import { SessionService } from '../services/SessionService.js';
import {
  createSessionCookie,
  createSessionHandler,
} from '../sveltekit/index.js';

const DAY = 24 * 60 * 60;

describe('session tenant requires membership (#6044)', () => {
  let dbPath: string;
  let options: { db: { type: 'sqlite'; url: string } };
  let sessions: SessionCollection;
  let memberships: MembershipCollection;
  let userId: string;
  let tenantId: string;
  let childId: string;
  let membershipId: string;
  let roleId: string;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    dbPath = join(tmpdir(), `smrt-session-tenant-${randomUUID()}.db`);
    options = { db: { type: 'sqlite', url: dbPath } };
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

  afterEach(() => {
    vi.useRealTimers();
    if (existsSync(dbPath)) rmSync(dbPath, { force: true });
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
      const issued = event();
      const id = await createSessionCookie(issued, userId, tenantId, {
        ...options,
        ttl,
      });
      const token = issued.set[0];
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

      expect(await service.loadSessionContextById(id)).toBeNull();
      expect(await service.isSessionTenantRefusedByToken(token)).toBe(true);
      const request = event(token);
      await handle({ event: request, resolve: async () => new Response() });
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

  it('never renews an idle-limited cookie without membership in its tenant', async () => {
    await inherit(true);
    const service = await SessionService.create(options);
    const { sessionId: id, token } = await service.createSession(
      userId,
      childId,
      {
        ttl: 60,
        data: { idleSeconds: 60 },
      },
    );
    await inherit(false);
    const handle = createSessionHandler({
      ...options,
      renewOnUse: true,
      enterTenantContext: true,
    });
    const before = await stamps(id);
    pass(10);
    const denied = event(token);
    await handle({ event: denied, resolve: async () => new Response() });
    expect(denied.locals).toMatchObject({ user: null, tenantId: null });
    expect(denied.set).toEqual([]);
    expect(await stamps(id)).toEqual(before);

    await inherit(true);
    const allowed = event(token);
    await handle({ event: allowed, resolve: async () => new Response() });
    expect(allowed.locals).toMatchObject({
      user: { id: userId },
      tenantId: childId,
    });
    expect(allowed.set).toEqual([token]);
    expect((await stamps(id))[0]).toBe(Date.now() + 60_000);
  });

  // A write that bypasses the model revokes nothing: the load check is what
  // refuses it, and only while access is gone.
  it('refuses, then loads again, after a loss written around the model', async () => {
    const service = await SessionService.create(options);
    const { sessionId: id, token } = await service.createSession(
      userId,
      tenantId,
    );
    const write = (status: string) =>
      memberships.db.query(
        'UPDATE memberships SET status = ? WHERE id = ?',
        status,
        membershipId,
      );
    await write('suspended');
    expect(await service.loadSessionContextById(id)).toBeNull();
    expect(await service.isSessionTenantRefusedByToken(token)).toBe(true);
    await write('active');
    expect((await service.loadSessionContextById(id))?.tenantId).toBe(tenantId);
    expect(await service.isSessionTenantRefusedByToken(token)).toBe(false);
  });

  it('carries a child tenant only through an inheriting role', async () => {
    const service = await SessionService.create(options);
    await expect(service.createSession(userId, childId)).rejects.toThrow(
      'active membership',
    );
    await inherit(true);
    const { sessionId: id } = await service.createSession(userId, childId);
    expect(await service.loadSessionContextById(id)).toMatchObject({
      tenantId: childId,
      membership: null,
      tenantAuthorization: { membershipId, inheritedFromTenantId: tenantId },
    });

    await setStatus('suspended');
    expect(await service.loadSessionContextById(id)).toBeNull();
  });

  it('keeps a session without a tenant signed in', async () => {
    const service = await SessionService.create(options);
    const { sessionId: id, token } = await service.createSession(userId);
    await remove();
    expect(await service.loadSessionContextById(id)).toMatchObject({
      tenantId: null,
      permissions: [],
    });
    expect(await service.isSessionTenantRefusedByToken(token)).toBe(false);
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
    const { sessionId: parent } = await service.createSession(userId, tenantId);
    const { sessionId: layered, token: layeredToken } =
      await service.createSession(person.id as string, tenantId, {
        parentSessionId: parent,
      });
    expect(await service.loadSessionContextById(layered)).not.toBeNull();
    await remove();
    expect(await service.loadSessionContextById(layered)).toBeNull();
    expect(await service.isSessionTenantRefusedByToken(layeredToken)).toBe(
      true,
    );
  });

  it('grants a refused session no bypass or system context', async () => {
    const service = await SessionService.create(options);
    const { sessionId: id, token } = await service.createSession(
      userId,
      tenantId,
    );
    await remove();
    await withSessionPermissionContext(
      {
        ...options,
        sessionToken: token,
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
