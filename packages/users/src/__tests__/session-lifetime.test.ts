/**
 * Session lifetimes (#6027): unchanged defaults, the explicit non-expiring
 * lifetime, renew on use, and revocation taking effect on the next load.
 */

import { randomUUID } from 'node:crypto';
import { getTestDatabase } from '@happyvertical/smrt-core';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../models/index.js';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import { SessionCollection } from '../collections/SessionCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import {
  DEFAULT_SESSION_TTL,
  MAX_SESSION_COOKIE_MAX_AGE,
  MAX_SESSION_TTL_SECONDS,
  SESSION_NEVER_EXPIRES_AT,
  type SessionTtl,
} from '../models/Session.js';
import {
  PasskeyCredentialService,
  type PasskeyCredentialServiceOptions,
} from '../services/PasskeyCredentialService.js';
import { PasswordCredentialService } from '../services/PasswordCredentialService.js';
import { SessionService } from '../services/SessionService.js';
import {
  DEFAULT_CLI_SESSION_TTL_SECONDS,
  TerminalAuthService,
  type TerminalAuthServiceOptions,
} from '../services/TerminalAuthService.js';
import {
  createSessionCookie,
  createSessionHandler,
  switchSessionTenant,
} from '../sveltekit/index.js';

const DAY = 24 * 60 * 60;
const NEVER_MS = Date.parse(SESSION_NEVER_EXPIRES_AT);

describe('session lifetimes (#6027)', () => {
  let options: { db: DatabaseInterface };
  let admin: DatabaseInterface | undefined;
  let schema: string | undefined;
  let sessions: SessionCollection;
  let userId: string;
  let tenantId: string;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    if (process.env.TEST_DB_ADAPTER === 'postgres') {
      if (!process.env.DATABASE_URL)
        throw new Error('Explicit isolated DATABASE_URL is required');
      admin = await getDatabase({
        type: 'postgres',
        url: process.env.DATABASE_URL,
        dbid: randomUUID(),
      });
      schema = `session_lifetime_${randomUUID().replaceAll('-', '')}`;
      await admin.query(`CREATE SCHEMA "${schema}"`);
      const url = new URL(process.env.DATABASE_URL);
      url.searchParams.set('options', `-c search_path=${schema},public`);
      options = {
        db: await getDatabase({
          type: 'postgres',
          url: url.toString(),
          dbid: randomUUID(),
        }),
      };
      await getTestDatabase(options);
    } else {
      options = { db: await getTestDatabase() };
    }
    const users = await UserCollection.create(options);
    const user = await users.create({ email: 'lifetime@example.com' });
    await user.save();
    const tenants = await TenantCollection.create(options);
    const tenant = await tenants.create({ name: 'Lifetime Tenant' });
    await tenant.save();
    const roles = await RoleCollection.create(options);
    const role = await roles.create({ name: 'Member', slug: 'lifetime' });
    await role.save();
    const memberships = await MembershipCollection.create(options);
    const membership = await memberships.create({
      userId: user.id as string,
      tenantId: tenant.id as string,
      roleId: role.id as string,
    });
    await membership.save();
    userId = user.id as string;
    tenantId = tenant.id as string;
    sessions = await SessionCollection.create(options);
  });

  afterEach(async () => {
    vi.useRealTimers();
    await options?.db.close?.();
    if (admin && schema)
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin?.close?.();
    admin = undefined;
    schema = undefined;
  });

  const pass = (seconds: number) => vi.advanceTimersByTime(seconds * 1000);
  const left = async (id: string) => {
    const row = await sessions.get(id);
    return Math.round(
      (new Date(row?.expiresAt as Date).getTime() - Date.now()) / 1000,
    );
  };
  const expiryMs = async (id: string) =>
    new Date((await sessions.get(id))?.expiresAt as Date).getTime();

  function event(cookie?: string) {
    const set: Array<{ value: string; options: Record<string, unknown> }> = [];
    const serialize = vi.fn(
      (name: string, value: string, _options: Record<string, unknown>) =>
        `${name}=${value}`,
    );
    return {
      set,
      cookies: {
        get: () => cookie,
        set: (_n: string, value: string, o: Record<string, unknown>) => {
          cookie = value;
          set.push({ value, options: o });
        },
        delete: () => {
          cookie = undefined;
        },
        serialize,
      },
      locals: {},
      url: new URL('https://example.com/'),
      request: new Request('https://example.com/'),
    };
  }

  async function cliLogin(extra: Partial<TerminalAuthServiceOptions> = {}) {
    const service = await TerminalAuthService.create({ ...options, ...extra });
    const start = await service.createRequest('https://example.com');
    await service.approveRequest({
      userCode: start.userCode,
      user: { id: userId, email: 'lifetime@example.com' },
      tenantId,
    });
    const token = await service.exchangeDeviceCode(start.deviceCode);
    if (token.status !== 'approved') throw new Error(token.status);
    return { service, token };
  }

  describe('defaults are unchanged', () => {
    it('keeps 7 day browser sessions that do not renew', async () => {
      const e = event();
      const id = await createSessionCookie(e, userId, tenantId, options);
      expect(e.set[0].options.maxAge).toBe(7 * DAY);
      expect(await left(id)).toBe(7 * DAY);
      expect((await sessions.get(id))?.data).toEqual({});

      pass(DAY);
      const request = event(id);
      await createSessionHandler(options)({
        event: request,
        resolve: async () => new Response(),
      });
      expect(await left(id)).toBe(6 * DAY);
      expect(request.set).toEqual([]);
    });

    it('keeps 30 day terminal sessions by default', async () => {
      const { token } = await cliLogin();
      expect(token.expiresIn).toBe(DEFAULT_CLI_SESSION_TTL_SECONDS);
      expect(token.neverExpires).toBeUndefined();
    });
  });

  it.each([
    ['missing', undefined],
    ['zero', 0],
    ['negative', -1],
  ])('never mints a non-expiring session from a %s lifetime', async (_l, ttl) => {
    const session = await sessions.createSession({
      userId,
      ttl: ttl as unknown as number,
    });
    expect(session.isNeverExpiring()).toBe(false);
    expect(new Date(session.expiresAt).getTime()).toBeLessThanOrEqual(
      Date.now() + DEFAULT_SESSION_TTL * 1000,
    );
  });

  it.each([
    Number.NaN,
    Number.POSITIVE_INFINITY,
    'Never',
    'forever',
    'none',
    '3600',
    null,
  ])('refuses the lifetime %s outright', async (ttl) => {
    await expect(
      sessions.createSession({ userId, ttl: ttl as unknown as number }),
    ).rejects.toThrow(/Session lifetime/);
    expect(await sessions.findByUser(userId)).toEqual([]);
  });

  it('takes the non-expiry marker from the lifetime, never from data', async () => {
    const forged = await sessions.createSession({
      userId,
      data: { neverExpires: true },
    });
    expect(forged.isNeverExpiring()).toBe(false);
    const service = await SessionService.create(options);
    expect(
      await service.setSessionData(forged.id as string, 'neverExpires', true),
    ).toBe(false);
  });

  it.each([
    { parentSessionId: randomUUID() },
    { data: { idleSeconds: 60 } },
    { data: { absoluteExpiresAt: SESSION_NEVER_EXPIRES_AT } },
  ])('refuses a non-expiring session with %o', async (extra) => {
    await expect(
      sessions.createSession({ userId, ttl: 'never', ...extra }),
    ).rejects.toThrow(/cannot be non-expiring/);
  });

  it('keeps a non-expiring session so under any resolver, until revoked', async () => {
    const service = await SessionService.create({
      ...options,
      defaultTTL: 'never',
    });
    const id = await service.createSession(userId, tenantId);
    const shortResolver = await SessionService.create({
      ...options,
      defaultTTL: 60,
      autoExtend: true,
    });
    pass(1000 * DAY);
    expect(await shortResolver.loadSessionContext(id)).toMatchObject({
      neverExpires: true,
    });
    expect(await expiryMs(id)).toBe(NEVER_MS);
    expect(await sessions.deleteExpired({ dryRun: true })).toBe(0);

    await service.destroySession(id);
    expect(await shortResolver.loadSessionContext(id)).toBeNull();
    expect(await service.loadSessionContext(id)).toBeNull();
  });

  it('ends every non-expiring session of a user on the next load', async () => {
    const { service, token } = await cliLogin({ sessionTtlSeconds: 'never' });
    expect(token.neverExpires).toBe(true);
    expect(token.expiresIn).toBeGreaterThan(1000 * 365 * DAY);
    pass(5000 * DAY);
    expect(await service.loadBearerSession(token.accessToken)).not.toBeNull();
    const browser = await SessionService.create(options);
    await browser.destroyAllUserSessions(userId);
    expect(await service.loadBearerSession(token.accessToken)).toBeNull();
  });

  it('keeps a device enrollment finite under the ordinary terminal never policy', async () => {
    const auth = await TerminalAuthService.create({
      ...options,
      deviceEnrollmentAudience: 'example:devices',
      sessionTtlSeconds: 'never',
    });
    const service = await SessionService.create(options);
    const browser = await service.createSession(userId, tenantId, {
      authMethod: 'oidc',
    });
    const deviceId = 'desktop-alpha';
    const grant = await auth.createDeviceEnrollmentRequest(
      'https://example.com',
      { deviceId },
    );
    await auth.approveDeviceEnrollment(browser, {
      deviceId,
      userCode: grant.userCode,
    });
    const token = await auth.exchangeDeviceEnrollmentCode(grant.deviceCode);
    if (token.status !== 'approved') throw new Error(token.status);
    expect(token.neverExpires).toBeUndefined();
    expect(token.expiresIn).toBe(DEFAULT_CLI_SESSION_TTL_SECONDS);
    expect((await sessions.get(token.accessToken))?.isNeverExpiring()).toBe(
      false,
    );
  });

  it('does not make an existing expiring session non-expiring', async () => {
    const id = (await sessions.createSession({ userId, tenantId, ttl: DAY }))
      .id as string;
    const never = await SessionService.create({
      ...options,
      defaultTTL: 'never',
      autoExtend: true,
    });
    await never.loadSessionContext(id);
    await never.refreshSession(id);
    expect(await left(id)).toBe(DAY);
    const rotated = await never.switchTenant(id, tenantId);
    expect(rotated.session?.isNeverExpiring()).toBe(false);
    expect(await left(rotated.sessionId as string)).toBe(DAY);
  });

  it('still renews and rotates with the resolver’s own lifetime', async () => {
    const id = (
      await sessions.createSession({ userId, tenantId, ttl: 90 * DAY })
    ).id as string;
    const week = await SessionService.create({
      ...options,
      autoExtend: true,
    });
    pass(DAY);
    await week.loadSessionContext(id);
    expect(await left(id)).toBe(7 * DAY);
    const rotated = await week.switchTenant(id, tenantId);
    expect(await left(rotated.sessionId as string)).toBe(7 * DAY);
  });

  it('lets a later absolute cap end a non-expiring session’s non-expiry', async () => {
    const session = await sessions.createSession({
      userId,
      tenantId,
      ttl: 'never',
    });
    session.setData(
      'absoluteExpiresAt',
      new Date(Date.now() + DAY * 1000).toISOString(),
    );
    await session.save();
    const service = await SessionService.create(options);
    const rotated = await service.switchTenant(session.id as string, tenantId);
    expect(rotated.session?.isNeverExpiring()).toBe(false);
    expect(await left(rotated.sessionId as string)).toBe(DAY);
  });

  it('renews on use, row and cookie, and expires when left unused', async () => {
    const e = event();
    const id = await createSessionCookie(e, userId, tenantId, {
      ...options,
      ttl: 90 * DAY,
    });
    const handle = createSessionHandler({
      ...options,
      ttl: 90 * DAY,
      renewOnUse: true,
      cookieDomain: 'example.com',
      cookiePath: '/app',
      cookieSameSite: 'strict',
    });
    for (let use = 0; use < 3; use += 1) {
      pass(80 * DAY);
      const request = event(id);
      const response = await handle({
        event: request,
        resolve: async () => new Response(),
      });
      expect(await left(id)).toBe(90 * DAY);
      expect(response.headers.getSetCookie()).toEqual([`sid=${id}`]);
      expect(request.cookies.serialize).toHaveBeenCalledWith(
        'sid',
        id,
        expect.objectContaining({
          maxAge: 90 * DAY,
          httpOnly: true,
          secure: true,
          sameSite: 'strict',
          domain: 'example.com',
          path: '/app',
        }),
      );
    }
    // A second request straight away does not re-send the cookie.
    const first = event(id);
    const again = event(id);
    pass(2 * 60 * 60);
    await handle({ event: first, resolve: async () => new Response() });
    await handle({ event: again, resolve: async () => new Response() });
    expect([
      first.cookies.serialize.mock.calls.length,
      again.cookies.serialize.mock.calls.length,
    ]).toEqual([1, 0]);
    pass(91 * DAY);
    const stale = event(id);
    await handle({ event: stale, resolve: async () => new Response() });
    expect(stale.cookies.serialize).not.toHaveBeenCalled();
    expect(stale.locals).toMatchObject({ user: null });
  });

  it('re-sends the cookie of a short lifetime before it runs out', async () => {
    const ttl = 600;
    const id = await createSessionCookie(event(), userId, tenantId, {
      ...options,
      ttl,
    });
    const handle = createSessionHandler({ ...options, ttl, renewOnUse: true });
    const use = async () => {
      const request = event(id);
      await handle({ event: request, resolve: async () => new Response() });
      return request.cookies.serialize.mock.calls.length;
    };
    expect(await use()).toBe(1);
    pass(30);
    expect(await use()).toBe(0);
    pass(60);
    expect(await use()).toBe(1);
  });

  it('caps the cookie of a non-expiring session at the browser limit', async () => {
    const e = event();
    const ttl: SessionTtl = 'never';
    const id = await createSessionCookie(e, userId, tenantId, {
      ...options,
      ttl,
    });
    expect(e.set[0].options.maxAge).toBe(MAX_SESSION_COOKIE_MAX_AGE);

    const request = event(id);
    await createSessionHandler({ ...options, ttl, renewOnUse: true })({
      event: request,
      resolve: async () => new Response(),
    });
    expect(request.cookies.serialize).toHaveBeenCalledWith(
      'sid',
      id,
      expect.objectContaining({ maxAge: MAX_SESSION_COOKIE_MAX_AGE }),
    );

    const switching = event(id);
    expect(await switchSessionTenant(switching, tenantId, options)).toBe(true);
    expect(switching.set[0].options.maxAge).toBe(MAX_SESSION_COOKIE_MAX_AGE);
    expect(
      (await sessions.get(switching.set[0].value))?.isNeverExpiring(),
    ).toBe(true);
    expect(await sessions.findValidSession(id)).toBeNull();
  });

  describe('configured lifetimes are validated at construction', () => {
    const bad = [
      0,
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      MAX_SESSION_TTL_SECONDS + 1,
      '3600',
      'forever',
      null,
    ] as unknown as SessionTtl[];

    it.each(bad)('refuses %s', (value) => {
      expect(
        () => new SessionService({ ...options, defaultTTL: value }),
      ).toThrow('defaultTTL');
      expect(
        () => new TerminalAuthService({ ...options, sessionTtlSeconds: value }),
      ).toThrow('sessionTtlSeconds');
      expect(() => createSessionHandler({ ...options, ttl: value })).toThrow(
        'ttl',
      );
      expect(
        () => new PasswordCredentialService({ ...options, sessionTtl: value }),
      ).toThrow('sessionTtl');
      expect(
        () =>
          new PasskeyCredentialService({
            ...options,
            rpId: 'example.com',
            origin: 'https://example.com',
            sessionTtl: value,
          } as unknown as PasskeyCredentialServiceOptions),
      ).toThrow('sessionTtl');
    });

    it('accepts both ends of the range and never', () => {
      for (const value of [1, MAX_SESSION_TTL_SECONDS, 'never'] as const) {
        expect(
          () => new SessionService({ ...options, defaultTTL: value }),
        ).not.toThrow();
      }
    });
  });

  describe('renewal never re-sends a dead id', () => {
    const resolveWith = (during: () => Promise<unknown>) => async () => {
      await during();
      const headers = new Headers();
      headers.append('set-cookie', 'other=1; Path=/');
      return new Response('body', { status: 201, headers });
    };

    it.each([
      ['revoked', (id: string) => sessions.revokeSession(id)],
      [
        'rotated by a tenant switch',
        async (id: string) =>
          (await SessionService.create(options)).switchTenant(id, tenantId),
      ],
    ])('drops the renewal of a session %s mid-request', async (_l, end) => {
      const id = await createSessionCookie(event(), userId, tenantId, options);
      const response = await createSessionHandler({
        ...options,
        renewOnUse: true,
      })({ event: event(id), resolve: resolveWith(() => end(id)) });
      expect(response.headers.getSetCookie()).toEqual(['other=1; Path=/']);
      expect(response.status).toBe(201);
      expect(await response.text()).toBe('body');
    });

    it('keeps serving requests from adapters without a cookie serializer', async () => {
      const id = await createSessionCookie(event(), userId, tenantId, options);
      const request = event(id);
      const { get, set, delete: deleteCookie } = request.cookies;
      const response = await createSessionHandler({
        ...options,
        renewOnUse: true,
      })({
        event: { ...request, cookies: { get, set, delete: deleteCookie } },
        resolve: resolveWith(async () => {}),
      });
      expect(response.headers.getSetCookie()).toEqual(['other=1; Path=/']);
      expect(await response.text()).toBe('body');
    });

    it('keeps the renewal of a live session', async () => {
      const id = await createSessionCookie(event(), userId, tenantId, options);
      const response = await createSessionHandler({
        ...options,
        renewOnUse: true,
      })({ event: event(id), resolve: resolveWith(async () => {}) });
      expect(response.headers.getSetCookie()).toHaveLength(2);
    });
  });
});
