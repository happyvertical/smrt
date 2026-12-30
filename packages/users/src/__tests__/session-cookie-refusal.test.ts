import { randomUUID } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import { SessionCollection } from '../collections/SessionCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import {
  DEFAULT_BEARER_ONLY_AUTH_METHODS,
  SESSION_DATA_KEYS,
} from '../models/Session.js';
import {
  isBearerOnlySession,
  type SessionCookieInspection,
  SessionService,
} from '../services/SessionService.js';
import { createSessionHandler } from '../sveltekit/index.js';

function createCookieJar(initialValues: Record<string, string> = {}) {
  const values = new Map(Object.entries(initialValues));
  const set = vi.fn((name: string, value: string) => {
    values.set(name, value);
  });
  const del = vi.fn((name: string) => {
    values.delete(name);
  });
  return {
    cookies: {
      get: (name: string) => values.get(name),
      set,
      delete: del,
    },
    set,
    del,
  };
}

describe('createSessionHandler refuseCookieSessions (#6488)', () => {
  let dbPath = '';
  let db: { type: 'sqlite'; url: string };
  let userId = '';
  let tenantId = '';
  let sessions: SessionCollection;
  let service: SessionService;

  beforeEach(async () => {
    dbPath = join(tmpdir(), `smrt-cookie-refusal-${randomUUID()}.db`);
    db = { type: 'sqlite', url: dbPath };
    const users = await UserCollection.create({ db });
    const tenants = await TenantCollection.create({ db });
    const roles = await RoleCollection.create({ db });
    const memberships = await MembershipCollection.create({ db });
    sessions = await SessionCollection.create({ db });
    service = await SessionService.create({ db });

    const user = await users.create({ email: 'person@example.test' });
    await user.save();
    userId = user.id as string;

    const tenant = await tenants.create({ name: 'Example Org' });
    await tenant.save();
    tenantId = tenant.id as string;

    const role = await roles.create({ name: 'Member', slug: 'member' });
    await role.save();
    const membership = await memberships.create({
      userId,
      tenantId,
      roleId: role.id,
    });
    await membership.save();
  });

  afterEach(() => {
    if (dbPath && existsSync(dbPath)) {
      rmSync(dbPath, { force: true });
    }
    dbPath = '';
  });

  async function invoke(
    token: string,
    handlerOptions: Partial<Parameters<typeof createSessionHandler>[0]> = {},
  ) {
    const jar = createCookieJar({ sid: token });
    const event = {
      cookies: jar.cookies,
      locals: {} as Record<string, unknown>,
      request: { headers: new Headers() },
      url: { pathname: '/app', protocol: 'https:' },
    };
    const handler = createSessionHandler({ db, ...handlerOptions });
    const response = await handler({
      event,
      resolve: async () => new Response('ok', { status: 200 }),
    });
    return { event, jar, response };
  }

  it('refuses default non-browser auth methods as cookies without touching the cookie or row, while bearer loading still works', async () => {
    expect(DEFAULT_BEARER_ONLY_AUTH_METHODS).toEqual([
      'terminal',
      'mobile',
      'device-enrollment',
    ]);

    for (const authMethod of DEFAULT_BEARER_ONLY_AUTH_METHODS) {
      const { sessionId, token } = await service.createSession(
        userId,
        tenantId,
        { authMethod },
      );
      const before = await sessions.get(sessionId);
      const beforeLastAccessed = before?.lastAccessedAt.getTime();
      const beforeExpires = before?.expiresAt.getTime();

      const { event, jar, response } = await invoke(token, {
        refuseCookieSessions: true,
        autoExtend: true,
        renewOnUse: true,
      });

      expect(response.status).toBe(200);
      expect(event.locals.user).toBeNull();
      expect(event.locals.sessionId).toBeNull();
      expect(event.locals.permissions).toEqual([]);
      expect(jar.set).not.toHaveBeenCalled();
      expect(jar.del).not.toHaveBeenCalled();

      const after = await sessions.get(sessionId);
      expect(after?.isValid()).toBe(true);
      expect(after?.lastAccessedAt.getTime()).toBe(beforeLastAccessed);
      expect(after?.expiresAt.getTime()).toBe(beforeExpires);

      const bearerContext = await service.loadSessionContextByToken(token);
      expect(bearerContext?.sessionId).toBe(sessionId);
      expect(bearerContext?.user.id).toBe(userId);
    }
  });

  it('keeps unmarked and browser sign-in sessions working as cookies', async () => {
    for (const authMethod of [
      undefined,
      'oidc',
      'password',
      'passkey',
      'magic-link',
    ] as const) {
      const { sessionId, token } = await service.createSession(
        userId,
        tenantId,
        { authMethod },
      );
      const { event } = await invoke(token, { refuseCookieSessions: true });
      expect(event.locals.sessionId).toBe(sessionId);
      expect(event.locals.user).toMatchObject({ id: userId });
    }
  });

  it('preserves existing behavior when refuseCookieSessions is omitted or false', async () => {
    const { sessionId, token } = await service.createSession(userId, tenantId, {
      authMethod: 'mobile',
    });
    const omitted = await invoke(token);
    expect(omitted.event.locals.sessionId).toBe(sessionId);
    const disabled = await invoke(token, { refuseCookieSessions: false });
    expect(disabled.event.locals.sessionId).toBe(sessionId);
  });

  it('refuses sessions marked with data.bearerOnly when refuseCookieSessions is true', async () => {
    const { sessionId, token } = await service.createSession(userId, tenantId, {
      authMethod: 'custom-app',
      data: { [SESSION_DATA_KEYS.bearerOnly]: true },
    });
    const { event, jar } = await invoke(token, { refuseCookieSessions: true });
    expect(event.locals.user).toBeNull();
    expect(event.locals.sessionId).toBeNull();
    expect(jar.del).not.toHaveBeenCalled();
    expect((await service.loadSessionContextByToken(token))?.sessionId).toBe(
      sessionId,
    );
  });

  it('refuses layered sessions when the parent row is bearer-only and leaves browser-parented layered sessions intact', async () => {
    const bearerParent = await service.createSession(userId, tenantId, {
      authMethod: 'terminal',
    });
    const bearerChild = await service.createSession(userId, tenantId, {
      authMethod: 'pin',
      parentSessionId: bearerParent.sessionId,
    });
    const refused = await invoke(bearerChild.token, {
      refuseCookieSessions: true,
    });
    expect(refused.event.locals.user).toBeNull();
    expect(refused.jar.del).not.toHaveBeenCalled();
    expect(
      (await service.loadSessionContextByToken(bearerChild.token))?.sessionId,
    ).toBe(bearerChild.sessionId);

    const markedParent = await service.createSession(userId, tenantId, {
      authMethod: 'custom',
      data: { [SESSION_DATA_KEYS.bearerOnly]: true },
    });
    const markedChild = await service.createSession(userId, tenantId, {
      authMethod: 'pin',
      parentSessionId: markedParent.sessionId,
    });
    expect(
      (await invoke(markedChild.token, { refuseCookieSessions: true })).event
        .locals.user,
    ).toBeNull();

    const browserParent = await service.createSession(userId, tenantId, {
      authMethod: 'oidc',
    });
    const browserChild = await service.createSession(userId, tenantId, {
      authMethod: 'pin',
      parentSessionId: browserParent.sessionId,
    });
    expect(
      (await invoke(browserChild.token, { refuseCookieSessions: true })).event
        .locals.sessionId,
    ).toBe(browserChild.sessionId);
  });

  it('passes stored session and parent attributes (without credential material) to custom predicates', async () => {
    const seen: SessionCookieInspection[] = [];
    const parent = await service.createSession(userId, tenantId, {
      authMethod: 'kiosk',
      data: { channel: 'native-shell' },
    });
    const child = await service.createSession(userId, tenantId, {
      authMethod: 'pin',
      parentSessionId: parent.sessionId,
      data: { seat: 'front-desk' },
    });

    const { event, jar } = await invoke(child.token, {
      refuseCookieSessions: (session) => {
        seen.push(session);
        return (
          session.data.channel === 'native-shell' ||
          session.parent?.data.channel === 'native-shell'
        );
      },
    });

    expect(event.locals.user).toBeNull();
    expect(jar.set).not.toHaveBeenCalled();
    expect(jar.del).not.toHaveBeenCalled();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toEqual({
      sessionId: child.sessionId,
      authMethod: 'pin',
      data: { seat: 'front-desk' },
      parentSessionId: parent.sessionId,
      parent: {
        sessionId: parent.sessionId,
        authMethod: 'kiosk',
        data: { channel: 'native-shell' },
      },
    });
    expect('tokenHash' in seen[0]).toBe(false);
    expect('deviceEnrollmentBinding' in seen[0]).toBe(false);
  });

  it('fails closed when a custom refuseCookieSessions predicate throws', async () => {
    const { token } = await service.createSession(userId, tenantId, {
      authMethod: 'oidc',
    });
    const { event, jar } = await invoke(token, {
      refuseCookieSessions: () => {
        throw new Error('boom');
      },
    });
    expect(event.locals.user).toBeNull();
    expect(jar.del).not.toHaveBeenCalled();
  });

  it('isBearerOnlySession handles null authMethod and empty parent cleanly', () => {
    expect(
      isBearerOnlySession({
        sessionId: 's1',
        authMethod: null,
        data: {},
        parentSessionId: null,
        parent: null,
      }),
    ).toBe(false);
    expect(
      isBearerOnlySession({
        sessionId: 's2',
        authMethod: 'pin',
        data: {},
        parentSessionId: 'p1',
        parent: {
          sessionId: 'p1',
          authMethod: 'device-enrollment',
          data: {},
        },
      }),
    ).toBe(true);
  });
});
