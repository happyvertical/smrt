/**
 * A loaded session carries a tenant only with an active or inherited
 * membership (#6044).
 */

import { randomUUID } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  withoutPageReadScope,
  withPageReadScope,
} from '@happyvertical/smrt-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../models/index.js';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { PermissionCollection } from '../collections/PermissionCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import { RolePermissionCollection } from '../collections/RolePermissionCollection.js';
import { SessionCollection } from '../collections/SessionCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import type { SessionTtl } from '../models/Session.js';
import { PermissionResolver } from '../services/PermissionResolver.js';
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
    expect(await service.revalidateSessionContextById(id)).toBeNull();
    expect(await service.loadSessionContextById(id)).toBeNull();
    expect(await service.isSessionTenantRefusedByToken(token)).toBe(true);
    await write('active');
    expect((await service.revalidateSessionContextById(id))?.tenantId).toBe(
      tenantId,
    );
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
    expect(await service.revalidateSessionContextById(id)).toMatchObject({
      tenantId: childId,
      membership: null,
      tenantAuthorization: { membershipId, inheritedFromTenantId: tenantId },
    });

    await setStatus('suspended');
    expect(await service.revalidateSessionContextById(id)).toBeNull();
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
    expect(await service.revalidateSessionContextById(layered)).not.toBeNull();
    await remove();
    expect(await service.loadSessionContextById(layered)).toBeNull();
    expect(await service.revalidateSessionContextById(layered)).toBeNull();
    expect(await service.isSessionTenantRefusedByToken(layeredToken)).toBe(
      true,
    );
  });

  it('revalidates revoked grants and membership during a page read without touching activity', async () => {
    const service = await SessionService.create(options);
    const db = service.getDatabase();
    const resolver = await PermissionResolver.create({ db });
    const grants = await RolePermissionCollection.create(options);
    const catalog = await PermissionCollection.create(options);
    const read = await catalog.create({ name: 'Read', slug: 'courses.read' });
    await grants.addPermission(roleId, read.id as string);
    const { sessionId } = await service.createSession(userId, tenantId);
    const before = await stamps(sessionId);
    pass(10);

    await withPageReadScope(async () => {
      const page = await resolver.resolvePermissions(userId, tenantId);
      expect(page.permissions.has('courses.read')).toBe(true);

      // An administrator revokes access while the page is rendering.
      await withoutPageReadScope(() =>
        grants.removePermission(roleId, read.id as string),
      );
      expect(
        await service.revalidateSessionContextById(sessionId),
      ).toMatchObject({
        tenantId,
        permissions: [],
      });

      await withoutPageReadScope(() =>
        db.query(
          'UPDATE memberships SET status = ? WHERE id = ?',
          'suspended',
          membershipId,
        ),
      );
      expect(await service.revalidateSessionContextById(sessionId)).toBeNull();
    });

    expect(await stamps(sessionId)).toEqual(before);
  });

  it('checks live grants, parent expiry, and ceilings on every revalidation', async () => {
    const service = await SessionService.create(options);
    const grants = await RolePermissionCollection.create(options);
    const catalog = await PermissionCollection.create(options);
    const read = await catalog.create({ name: 'Read', slug: 'courses.read' });
    const write = await catalog.create({
      name: 'Write',
      slug: 'courses.update',
    });
    await grants.addPermission(roleId, read.id as string);
    await grants.addPermission(roleId, write.id as string);
    const { sessionId: parent } = await service.createSession(
      userId,
      tenantId,
      {
        ttl: 60,
      },
    );
    const { sessionId } = await service.createSession(userId, tenantId, {
      parentSessionId: parent,
      data: { permissionCeiling: ['courses.read'] },
    });

    expect(await service.revalidateSessionContextById(sessionId)).toMatchObject(
      {
        parent: { sessionId: parent },
        permissions: ['courses.read'],
        permissionCeiling: ['courses.read'],
      },
    );
    await grants.removePermission(roleId, read.id as string);
    expect(await service.revalidateSessionContextById(sessionId)).toMatchObject(
      {
        permissions: [],
      },
    );

    pass(61);
    expect(await service.revalidateSessionContextById(sessionId)).toBeNull();
    expect((await sessions.get(parent))?.status).toBe('active');
  });

  it('rejects a child if its parent changes tenant during revalidation', async () => {
    const service = await SessionService.create(options);
    const { sessionId: parent } = await service.createSession(userId, tenantId);
    const { sessionId: child } = await service.createSession(userId, tenantId, {
      parentSessionId: parent,
    });
    const resolve = PermissionResolver.prototype.resolvePermissions;
    const spy = vi
      .spyOn(PermissionResolver.prototype, 'resolvePermissions')
      .mockImplementationOnce(async function (
        this: PermissionResolver,
        ...args
      ) {
        const result = await resolve.apply(this, args);
        await service.switchTenant(parent, null);
        return result;
      });
    try {
      expect(await service.revalidateSessionContextById(child)).toBeNull();
      expect((await sessions.get(child))?.tenantId).toBe(tenantId);
    } finally {
      spy.mockRestore();
    }
  });

  it('reads membership changes in the supplied transaction without keeping rolled-back authority', async () => {
    const service = await SessionService.create(options);
    const { sessionId } = await service.createSession(userId, tenantId);
    const db = service.getDatabase();
    const discarded = new Error('Discard membership change');
    if (!db.transaction) throw new Error('Expected transaction support');

    await expect(
      db.transaction(async (tx) => {
        await tx.query(
          'UPDATE memberships SET status = ? WHERE id = ?',
          'suspended',
          membershipId,
        );
        const bound = await SessionService.create({ db: tx });
        expect(await bound.revalidateSessionContextById(sessionId)).toBeNull();
        throw discarded;
      }),
    ).rejects.toThrow(discarded);

    expect(await service.revalidateSessionContextById(sessionId)).toMatchObject(
      {
        sessionId,
        tenantId,
      },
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
