/**
 * Session lifetimes (#6027): unchanged defaults, the explicit non-expiring
 * lifetime, renew on use, and revocation taking effect on the next load.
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
  type ApproveCliAuthRequestInput,
  DEFAULT_CLI_SESSION_TTL_SECONDS,
  TerminalAuthError,
  TerminalAuthService,
  type TerminalAuthServiceOptions,
} from '../services/TerminalAuthService.js';
import {
  createSessionCookie,
  createSessionHandler,
  switchSessionTenant,
} from '../sveltekit/index.js';
import { SessionStatus } from '../types/index.js';

const DAY = 24 * 60 * 60;
const NEVER_MS = Date.parse(SESSION_NEVER_EXPIRES_AT);

describe('session lifetimes (#6027)', () => {
  let dbPath: string;
  let options: { db: { type: 'sqlite'; url: string } };
  let sessions: SessionCollection;
  let userId: string;
  let tenantId: string;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    dbPath = join(tmpdir(), `smrt-session-lifetime-${randomUUID()}.db`);
    options = { db: { type: 'sqlite', url: dbPath } };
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

  afterEach(() => {
    vi.useRealTimers();
    if (existsSync(dbPath)) rmSync(dbPath, { force: true });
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
    return {
      set,
      cookies: {
        get: () => cookie,
        set: (_n: string, value: string, o: Record<string, unknown>) =>
          void set.push({ value, options: o }),
        delete: () => {},
      },
      locals: {},
      url: new URL('https://example.com/'),
      request: new Request('https://example.com/'),
    };
  }

  /** Issue a session cookie; its row id is not its value. */
  async function openCookie(
    ...rest: Parameters<typeof createSessionCookie> extends [
      unknown,
      ...infer Rest,
    ]
      ? Rest
      : never
  ): Promise<{ id: string; token: string }> {
    const e = event();
    const id = await createSessionCookie(e, ...rest);
    const token = e.set[0].value;
    return { id, token: e.set[0].value };
  }

  async function cliLogin(
    extra: Partial<TerminalAuthServiceOptions> = {},
    approval: Partial<ApproveCliAuthRequestInput> = {},
  ) {
    const service = await TerminalAuthService.create({ ...options, ...extra });
    const start = await service.createRequest('https://example.com');
    await service.approveRequest({
      userCode: start.userCode,
      user: { id: userId, email: 'lifetime@example.com' },
      tenantId,
      ...(approval.approverSessionId ? {} : { withoutApproverSession: true }),
      ...approval,
    } as ApproveCliAuthRequestInput);
    const token = await service.exchangeDeviceCode(start.deviceCode);
    if (token.status !== 'approved') throw new Error(token.status);
    return { service, token };
  }

  describe('defaults are unchanged', () => {
    it('keeps 7 day browser sessions that do not renew', async () => {
      const e = event();
      const id = await createSessionCookie(e, userId, tenantId, options);
      const token = e.set[0].value;
      expect(e.set[0].options.maxAge).toBe(7 * DAY);
      expect(await left(id)).toBe(7 * DAY);
      expect((await sessions.get(id))?.data).toEqual({});

      pass(DAY);
      const request = event(token);
      await createSessionHandler(options)({
        event: request,
        resolve: async () => new Response(),
      });
      expect(await left(id)).toBe(6 * DAY);
      expect(request.set).toEqual([]);
    });

    it('keeps 30 day terminal sessions that cannot choose no expiry', async () => {
      const { token } = await cliLogin();
      expect(token.expiresIn).toBe(DEFAULT_CLI_SESSION_TTL_SECONDS);
      expect(token.neverExpires).toBeUndefined();
      await expect(
        cliLogin({}, { sessionTtlSeconds: 'never' }),
      ).rejects.toThrow(TerminalAuthError);
      await expect(
        cliLogin(
          { maxSessionTtlSeconds: 90 * DAY },
          { sessionTtlSeconds: 'never' },
        ),
      ).rejects.toThrow(TerminalAuthError);
    });
  });

  it.each([
    ['missing', undefined],
    ['null', null],
    ['zero', 0],
    ['negative', -1],
  ])('never mints a non-expiring session from a %s lifetime', async (_l, ttl) => {
    const { session } = await sessions.createSession({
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
  ])('refuses the lifetime %s outright', async (ttl) => {
    await expect(
      sessions.createSession({ userId, ttl: ttl as unknown as number }),
    ).rejects.toThrow(/Session lifetime/);
    expect(await sessions.findByUser(userId)).toEqual([]);
  });

  it('takes the non-expiry marker from the lifetime, never from data', async () => {
    const { session: forged } = await sessions.createSession({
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
    const { sessionId: id } = await service.createSession(userId, tenantId);
    const shortResolver = await SessionService.create({
      ...options,
      defaultTTL: 60,
      autoExtend: true,
    });
    pass(1000 * DAY);
    expect(await shortResolver.loadSessionContextById(id)).toMatchObject({
      neverExpires: true,
    });
    expect(await expiryMs(id)).toBe(NEVER_MS);
    expect(await sessions.deleteExpired({ dryRun: true })).toBe(0);

    await service.destroySession(id);
    expect(await shortResolver.loadSessionContextById(id)).toBeNull();
    expect(await service.loadSessionContextById(id)).toBeNull();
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

  it('does not make an existing expiring session non-expiring', async () => {
    const { session } = await sessions.createSession({
      userId,
      tenantId,
      ttl: DAY,
    });
    const id = session.id as string;
    const never = await SessionService.create({
      ...options,
      defaultTTL: 'never',
      autoExtend: true,
    });
    await never.loadSessionContextById(id);
    await never.refreshSession(id);
    expect(await left(id)).toBe(DAY);
    const rotated = await never.switchTenant(id, tenantId);
    expect(rotated.session?.isNeverExpiring()).toBe(false);
    expect(await left(rotated.sessionId as string)).toBe(DAY);
  });

  it('still renews and rotates with the resolver’s own lifetime', async () => {
    const { session } = await sessions.createSession({
      userId,
      tenantId,
      ttl: 90 * DAY,
    });
    const id = session.id as string;
    const week = await SessionService.create({
      ...options,
      autoExtend: true,
    });
    pass(DAY);
    await week.loadSessionContextById(id);
    expect(await left(id)).toBe(7 * DAY);
    const rotated = await week.switchTenant(id, tenantId);
    expect(await left(rotated.sessionId as string)).toBe(7 * DAY);
  });

  it('revalidates without moving idle expiry or writing an expired status', async () => {
    const service = await SessionService.create({
      ...options,
      autoExtend: true,
    });
    const { sessionId, token } = await service.createSession(userId, tenantId, {
      ttl: 60,
      data: { idleSeconds: 60 },
    });

    pass(10);
    const authenticated = await service.loadSessionContextByToken(token);
    expect(authenticated?.expiresAt?.getTime()).toBe(Date.now() + 60_000);
    const afterAuthentication = await sessions.get(sessionId);

    pass(30);
    expect(await service.revalidateSessionContextById(sessionId)).toMatchObject(
      {
        sessionId,
        user: { id: userId },
        tenantId,
        idleSeconds: 60,
        expiresAt: authenticated?.expiresAt,
      },
    );
    expect(await service.revalidateSessionContextById(token)).toBeNull();
    expect((await sessions.get(sessionId))?.lastAccessedAt).toEqual(
      afterAuthentication?.lastAccessedAt,
    );
    expect(await left(sessionId)).toBe(30);

    pass(31);
    expect(await service.revalidateSessionContextById(sessionId)).toBeNull();
    expect((await sessions.get(sessionId))?.status).toBe(SessionStatus.ACTIVE);
    expect(await service.loadSessionContextByToken(token)).toBeNull();
    expect((await sessions.get(sessionId))?.status).toBe(SessionStatus.EXPIRED);
  });

  it('lets a later absolute cap end a non-expiring session’s non-expiry', async () => {
    const { session } = await sessions.createSession({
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
    const token = e.set[0].value;
    const handle = createSessionHandler({
      ...options,
      ttl: 90 * DAY,
      renewOnUse: true,
    });
    for (let use = 0; use < 3; use += 1) {
      pass(80 * DAY);
      const request = event(token);
      await handle({ event: request, resolve: async () => new Response() });
      expect(await left(id)).toBe(90 * DAY);
      expect(request.set).toEqual([
        {
          value: token,
          options: expect.objectContaining({
            maxAge: 90 * DAY,
            httpOnly: true,
            secure: true,
            sameSite: 'lax',
          }),
        },
      ]);
    }
    // A second request straight away does not re-send the cookie.
    const first = event(token);
    const again = event(token);
    pass(2 * 60 * 60);
    await handle({ event: first, resolve: async () => new Response() });
    await handle({ event: again, resolve: async () => new Response() });
    expect([first.set.length, again.set.length]).toEqual([1, 0]);
    pass(91 * DAY);
    const stale = event(token);
    await handle({ event: stale, resolve: async () => new Response() });
    expect(stale.set).toEqual([]);
    expect(stale.locals).toMatchObject({ user: null });
  });

  it('re-sends the cookie of a short lifetime before it runs out', async () => {
    const ttl = 600;
    const { id, token } = await openCookie(userId, tenantId, {
      ...options,
      ttl,
    });
    const handle = createSessionHandler({ ...options, ttl, renewOnUse: true });
    const use = async () => {
      const request = event(token);
      await handle({ event: request, resolve: async () => new Response() });
      return request.set.length;
    };
    expect(await use()).toBe(1);
    pass(30);
    expect(await use()).toBe(0);
    pass(60);
    expect(await use()).toBe(1);
  });

  it.each([
    [7 * DAY, 600, 60],
    ['never', 600, 60],
    [60, 600, 6],
  ] as const)('paces cookie renewal by the shorter lifetime (handler %s, row idle %s)', async (ttl, idleSeconds, interval) => {
    const { id, token } = await openCookie(userId, tenantId, {
      ...options,
      ttl: idleSeconds,
      data: { idleSeconds },
      authMethod: 'password',
    });
    const handle = createSessionHandler({ ...options, ttl, renewOnUse: true });
    const use = async () => {
      const request = event(token);
      await handle({ event: request, resolve: async () => new Response() });
      expect(request.locals).toMatchObject({
        user: { id: userId },
        tenantId,
        sessionId: id,
        authMethod: 'password',
      });
      expect(await left(id)).toBe(idleSeconds);
      return request.set;
    };
    const renewed = [
      {
        value: token,
        options: expect.objectContaining({ maxAge: idleSeconds }),
      },
    ];
    expect(await use()).toEqual(renewed);
    pass(interval - 1);
    expect(await use()).toEqual([]);
    pass(1);
    expect(await use()).toEqual(renewed);
    pass(idleSeconds - 1);
    expect(await use()).toEqual(renewed);
    pass(idleSeconds + 1);
    const expired = event(token);
    await handle({ event: expired, resolve: async () => new Response() });
    expect(expired.locals).toMatchObject({ user: null, sessionId: null });
    expect(expired.set).toEqual([]);
  });

  it('renews an idle-limited cookie only up to its absolute expiry', async () => {
    const absoluteExpiresAt = new Date(Date.now() + 75_000).toISOString();
    const { id, token } = await openCookie(userId, tenantId, {
      ...options,
      ttl: 60,
      data: { idleSeconds: 60, absoluteExpiresAt },
    });
    const handle = createSessionHandler({ ...options, renewOnUse: true });
    const use = async () => {
      const request = event(token);
      await handle({ event: request, resolve: async () => new Response() });
      return request;
    };
    expect((await use()).set[0].options.maxAge).toBe(60);
    pass(20);
    expect((await use()).set[0]?.options.maxAge).toBe(55);
    expect(await expiryMs(id)).toBe(Date.parse(absoluteExpiresAt));
    pass(55);
    const expired = await use();
    expect(expired.locals).toMatchObject({ user: null, sessionId: null });
    expect(expired.set).toEqual([]);
  });

  it('never renews a layered idle-limited session cookie', async () => {
    const service = await SessionService.create(options);
    const { sessionId: parent } = await service.createSession(userId, tenantId);
    const { token } = await service.createSession(userId, tenantId, {
      ttl: 60,
      parentSessionId: parent,
      authMethod: 'pin',
      data: { idleSeconds: 60 },
    });
    const handle = createSessionHandler({ ...options, renewOnUse: true });
    const use = async () => {
      const request = event(token);
      await handle({ event: request, resolve: async () => new Response() });
      expect(request.set).toEqual([]);
      return request.locals;
    };
    expect(await use()).toMatchObject({
      user: { id: userId },
      authMethod: 'pin',
    });
    pass(10);
    expect(await use()).toMatchObject({
      user: { id: userId },
      authMethod: 'pin',
    });
    await sessions.revokeSession(parent);
    pass(10);
    expect(await use()).toMatchObject({ user: null, sessionId: null });
  });

  it('caps the cookie of a non-expiring session at the browser limit', async () => {
    const e = event();
    const ttl: SessionTtl = 'never';
    const id = await createSessionCookie(e, userId, tenantId, {
      ...options,
      ttl,
    });
    const token = e.set[0].value;
    expect(e.set[0].options.maxAge).toBe(MAX_SESSION_COOKIE_MAX_AGE);

    const request = event(token);
    await createSessionHandler({ ...options, ttl, renewOnUse: true })({
      event: request,
      resolve: async () => new Response(),
    });
    expect(request.set[0].options.maxAge).toBe(MAX_SESSION_COOKIE_MAX_AGE);

    const switching = event(token);
    expect(await switchSessionTenant(switching, tenantId, options)).toBe(true);
    expect(switching.set[0].options.maxAge).toBe(MAX_SESSION_COOKIE_MAX_AGE);
    expect(
      (
        await sessions.get(
          (await sessions.findIdByToken(switching.set[0].value)) as string,
        )
      )?.isNeverExpiring(),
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
      expect(
        () =>
          new TerminalAuthService({ ...options, maxSessionTtlSeconds: value }),
      ).toThrow('maxSessionTtlSeconds');
      expect(() => createSessionHandler({ ...options, ttl: value })).toThrow(
        'ttl',
      );
      expect(
        () =>
          new PasswordCredentialService({
            ...options,
            password: { pepper: 'test-pepper' },
            sessionTtl: value,
          }),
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

    it('refuses a maximum shorter than the default', () => {
      for (const extra of [
        { sessionTtlSeconds: 120, maxSessionTtlSeconds: 60 },
        { sessionTtlSeconds: 'never' as const, maxSessionTtlSeconds: 60 },
        { maxSessionTtlSeconds: 60 },
      ]) {
        expect(() => new TerminalAuthService({ ...options, ...extra })).toThrow(
          'shorter',
        );
      }
    });

    it('bounds a numeric choice even when never is allowed', async () => {
      await expect(
        cliLogin(
          { maxSessionTtlSeconds: 'never' },
          { sessionTtlSeconds: MAX_SESSION_TTL_SECONDS + 1 },
        ),
      ).rejects.toThrow(TerminalAuthError);
    });
  });

  describe('renewal never re-sends a dead id', () => {
    const resolveWith =
      (during: () => Promise<unknown>, token: string) => async () => {
        await during();
        const headers = new Headers();
        headers.append('set-cookie', `sid=${token}; Path=/; HttpOnly`);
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
      const { id, token } = await openCookie(userId, tenantId, options);
      const response = await createSessionHandler({
        ...options,
        renewOnUse: true,
      })({ event: event(token), resolve: resolveWith(() => end(id), token) });
      expect(response.headers.getSetCookie()).toEqual(['other=1; Path=/']);
      expect(response.status).toBe(201);
      expect(await response.text()).toBe('body');
    });

    it('keeps the renewal of a live session', async () => {
      const { id, token } = await openCookie(userId, tenantId, options);
      const response = await createSessionHandler({
        ...options,
        renewOnUse: true,
      })({ event: event(token), resolve: resolveWith(async () => {}, token) });
      expect(response.headers.getSetCookie()).toHaveLength(2);
    });
  });

  describe('terminal approval choice', () => {
    const picker = { maxSessionTtlSeconds: 'never' } as const;

    it('allows a longer hard lifetime up to the maximum', async () => {
      const { service, token } = await cliLogin(
        { sessionTtlSeconds: DAY, maxSessionTtlSeconds: 90 * DAY },
        { sessionTtlSeconds: 60 * DAY },
      );
      expect(token.expiresIn).toBe(60 * DAY);
      // The shorter default does not slide a longer choice down.
      await service.loadBearerSession(token.accessToken);
      pass(59 * DAY);
      expect(await service.loadBearerSession(token.accessToken)).not.toBeNull();
      pass(2 * DAY);
      expect(await service.loadBearerSession(token.accessToken)).toBeNull();
      await expect(
        cliLogin(
          { sessionTtlSeconds: DAY, maxSessionTtlSeconds: 90 * DAY },
          { sessionTtlSeconds: 91 * DAY },
        ),
      ).rejects.toThrow(TerminalAuthError);
    });

    it('allows no expiry when the host permits it', async () => {
      const { token } = await cliLogin(picker, {
        sessionTtlSeconds: 'never',
      });
      expect(token.neverExpires).toBe(true);
    });

    it('does not let a time-limited session approve past itself', async () => {
      const limited = await cliLogin({}, { sessionTtlSeconds: 600 });
      const approverSessionId = (await sessions.findIdByToken(
        limited.token.accessToken,
      )) as string;
      await expect(
        cliLogin(picker, {
          approverSessionId,
          sessionTtlSeconds: 'never',
        }),
      ).rejects.toThrow(TerminalAuthError);
      const child = await cliLogin({}, { approverSessionId });
      expect(child.token.expiresIn).toBeLessThanOrEqual(600);
    });
  });
});
