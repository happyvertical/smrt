/**
 * Own sessions over service, REST and MCP (#6027): a person sees and revokes
 * only their own, no credential is ever returned, and revocation applies to
 * the next request.
 */

import { randomUUID } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../models/index.js';
import { SessionCollection } from '../collections/SessionCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import {
  ACCOUNT_SESSION_PERMISSIONS,
  AccountSessionService,
  accountSessionHandle,
  createAccountSessionMcpTools,
} from '../services/AccountSessionService.js';
import { SessionService } from '../services/SessionService.js';
import { createAccountSessionHandlers } from '../sveltekit/index.js';
import { joinTenant } from './join-tenant.js';

const READ = ACCOUNT_SESSION_PERMISSIONS.list;
const REVOKE = ACCOUNT_SESSION_PERMISSIONS.revoke;

describe('own sign-in sessions (#6027)', () => {
  let dbPath: string;
  let options: { db: { type: 'sqlite'; url: string } };
  let sessions: SessionCollection;
  let sessionService: SessionService;
  let service: AccountSessionService;
  let me: string;
  let them: string;
  let tenantId: string;

  beforeEach(async () => {
    dbPath = join(tmpdir(), `smrt-account-sessions-${randomUUID()}.db`);
    options = { db: { type: 'sqlite', url: dbPath } };
    const users = await UserCollection.create(options);
    const mine = await users.create({ email: 'me@example.com' });
    await mine.save();
    const other = await users.create({ email: 'them@example.com' });
    await other.save();
    const tenants = await TenantCollection.create(options);
    const tenant = await tenants.create({ name: 'Sessions Tenant' });
    await tenant.save();
    me = mine.id as string;
    them = other.id as string;
    tenantId = tenant.id as string;
    await joinTenant(options.db, me, tenantId);
    await joinTenant(options.db, them, tenantId);
    sessions = await SessionCollection.create(options);
    sessionService = await SessionService.create(options);
    service = await AccountSessionService.create(options);
  });

  afterEach(() => {
    if (existsSync(dbPath)) rmSync(dbPath, { force: true });
  });

  async function mint(
    userId: string,
    extra: Partial<Parameters<SessionCollection['createSession']>[0]> = {},
  ): Promise<string> {
    return (await open(userId, extra)).id;
  }

  /** As {@link mint}, with the bearer the session was issued. */
  async function open(
    userId: string,
    extra: Partial<Parameters<SessionCollection['createSession']>[0]> = {},
  ): Promise<{ id: string; token: string }> {
    const { session, token } = await sessions.createSession({
      userId,
      tenantId,
      authMethod: 'password',
      ...extra,
    });
    return { id: session.id as string, token };
  }

  const code = (promise: Promise<unknown>) =>
    promise.then(
      () => 'ok',
      (error: { code?: string }) => error.code,
    );
  const alive = async (id: string) =>
    (await sessionService.loadSessionContextById(id)) !== null;
  const handles = async (caller: string) =>
    (await service.list(caller)).sessions.map((row) => row.handle).sort();

  it('lists only the caller’s sessions with no credential in them', async () => {
    const browser = await mint(me, { userAgent: 'Firefox\u0007\n' });
    const cli = await mint(me, {
      authMethod: 'terminal',
      ttl: 'never',
      data: { permissionCeiling: [] },
    });
    const foreign = await mint(them);
    const { sessions: listed } = await service.list(browser);

    expect(listed.map((row) => row.handle).sort()).toEqual(
      [browser, cli].map(accountSessionHandle).sort(),
    );
    expect(listed.find((row) => row.current)).toMatchObject({
      handle: accountSessionHandle(browser),
      kind: 'browser',
      label: 'Firefox',
      device: 'Firefox',
      scoped: false,
      neverExpires: false,
      expiresAt: expect.any(String),
      createdAt: expect.any(String),
      lastUsedAt: expect.any(String),
    });
    expect(listed.find((row) => !row.current)).toMatchObject({
      kind: 'terminal',
      label: 'Command line',
      device: null,
      scoped: true,
      neverExpires: true,
      expiresAt: null,
    });
    const serialized = JSON.stringify(listed);
    for (const id of [browser, cli, foreign]) {
      expect(serialized).not.toContain(id);
    }
    // A handle is not a credential.
    expect(await alive(accountSessionHandle(browser))).toBe(false);
  });

  it('omits revoked, expired and orphaned sessions, and records no use of others', async () => {
    const caller = await mint(me);
    const revoked = await mint(me);
    await sessions.revokeSession(revoked);
    await mint(me, { ttl: -1 });
    const parent = await mint(them);
    await mint(me, { authMethod: 'pin', parentSessionId: parent });
    await sessions.revokeSession(parent);
    const idle = await mint(me);
    const before = (await sessions.get(idle))?.lastAccessedAt;
    expect(await handles(caller)).toEqual(
      [caller, idle].map(accountSessionHandle).sort(),
    );
    expect((await sessions.get(idle))?.lastAccessedAt).toEqual(before);
  });

  it('revokes a never-expiring session and its layers on the next request', async () => {
    const caller = await mint(me);
    const device = await mint(me, { authMethod: 'terminal', ttl: 'never' });
    const layered = await mint(them, {
      authMethod: 'pin',
      parentSessionId: device,
    });
    expect(await alive(device)).toBe(true);
    expect(await service.revoke(caller, accountSessionHandle(device))).toEqual({
      revoked: true,
      handle: accountSessionHandle(device),
      current: false,
    });
    expect(await alive(device)).toBe(false);
    expect(await alive(layered)).toBe(false);
    expect(await alive(caller)).toBe(true);
    expect(
      await code(service.revoke(caller, accountSessionHandle(device))),
    ).toBe('not_found');
  });

  it('says when the caller revoked itself', async () => {
    const caller = await mint(me);
    expect(
      await service.revoke(caller, accountSessionHandle(caller)),
    ).toMatchObject({ current: true });
    expect(await code(service.list(caller))).toBe('unauthenticated');
  });

  it('never reaches another person’s session', async () => {
    const caller = await mint(me);
    const foreign = await mint(them);
    for (const handle of [
      accountSessionHandle(foreign),
      accountSessionHandle(randomUUID()),
      foreign,
      caller,
      '',
      undefined,
    ]) {
      expect(await code(service.revoke(caller, handle))).toBe('not_found');
    }
    expect(await alive(foreign)).toBe(true);
    expect(await alive(caller)).toBe(true);
    expect(await code(service.list(caller, { expectedUserId: them }))).toBe(
      'unauthenticated',
    );
  });

  it.each([
    undefined,
    null,
    '',
    randomUUID(),
  ])('refuses a caller session of %s', async (caller) => {
    expect(await code(service.list(caller))).toBe('unauthenticated');
  });

  it('keeps a ceilinged session inside its ceiling', async () => {
    const victim = await mint(me);
    const target = accountSessionHandle(victim);
    const scoped = (permissionCeiling: unknown) =>
      mint(me, { authMethod: 'terminal', data: { permissionCeiling } });

    for (const ceiling of [[], ['users.read'], 'malformed']) {
      const caller = await scoped(ceiling);
      expect(await code(service.list(caller))).toBe('forbidden');
      expect(await code(service.revoke(caller, target))).toBe('forbidden');
    }
    const reader = await scoped([READ]);
    expect(await code(service.list(reader))).toBe('ok');
    expect(await code(service.revoke(reader, target))).toBe('forbidden');
    expect(await alive(victim)).toBe(true);
    const revoker = await scoped([REVOKE]);
    expect(await code(service.list(revoker))).toBe('forbidden');
    expect(await code(service.revoke(revoker, target))).toBe('ok');
  });

  it('refuses layered and PIN sessions', async () => {
    const parent = await mint(them);
    const layered = await mint(me, {
      authMethod: 'pin',
      parentSessionId: parent,
    });
    expect(await code(service.list(layered))).toBe('forbidden');
    expect(
      await code(service.revoke(layered, accountSessionHandle(layered))),
    ).toBe('forbidden');
  });

  describe('REST', () => {
    const request = (
      method: string,
      extra: { sessionId?: string; bearer?: string; handle?: string } = {},
    ) => ({
      locals: { sessionId: extra.sessionId ?? null },
      params: { handle: extra.handle },
      request: new Request('https://example.com/api/cli/auth/sessions', {
        method,
        headers: extra.bearer
          ? { authorization: `Bearer ${extra.bearer}` }
          : {},
      }),
    });

    it('lists and revokes for a cookie or bearer caller', async () => {
      const rest = createAccountSessionHandlers(options);
      const browser = await mint(me);
      const cli = await open(me, { authMethod: 'terminal' });
      const listed = await rest.list(request('GET', { bearer: cli.token }));
      expect(listed.status).toBe(200);
      expect(listed.headers.get('cache-control')).toBe('private, no-store');
      expect((await listed.json()).sessions).toHaveLength(2);

      const revoked = await rest.revoke(
        request('DELETE', {
          sessionId: browser,
          handle: accountSessionHandle(cli.id),
        }),
      );
      expect(revoked.status).toBe(200);
      expect(
        (await rest.list(request('GET', { bearer: cli.token }))).status,
      ).toBe(401);
    });

    it('denies anonymous, bad bearer, foreign handles and other verbs', async () => {
      const rest = createAccountSessionHandlers(options);
      const browser = await mint(me);
      const foreign = await mint(them);
      const handle = accountSessionHandle(foreign);
      expect((await rest.list(request('GET'))).status).toBe(401);
      // A dead bearer, or a row id sent as one, never falls back to the cookie
      // session.
      for (const bearer of [randomUUID(), browser])
        expect(
          (await rest.list(request('GET', { bearer, sessionId: browser })))
            .status,
        ).toBe(401);
      const missing = await rest.revoke(
        request('DELETE', { sessionId: browser, handle }),
      );
      expect(missing.status).toBe(404);
      expect(await missing.json()).toEqual({
        error: 'Session not found.',
        code: 'not_found',
      });
      const post = await rest.revoke(
        request('POST', {
          sessionId: browser,
          handle: accountSessionHandle(browser),
        }),
      );
      expect(post.status).toBe(404);
      expect(await alive(browser)).toBe(true);
      expect(await alive(foreign)).toBe(true);
    });
  });

  describe('MCP tools', () => {
    const tools = (sessionId: string | null) => {
      const [list, revoke] = createAccountSessionMcpTools({
        service: () => service,
        sessionId: () => sessionId,
      });
      return { list, revoke };
    };

    it('lists and revokes the principal’s own sessions', async () => {
      const caller = await mint(me, { authMethod: 'terminal' });
      const other = await mint(me);
      const { list, revoke } = tools(caller);
      expect([list.name, revoke.name]).toEqual([
        'account_sessions_list',
        'account_sessions_revoke',
      ]);
      expect([list.effect, revoke.effect]).toEqual(['read', 'destructive']);
      const result = await list.handler({
        arguments: {},
        principal: { id: me },
      });
      expect(JSON.stringify(result)).not.toContain(other);
      await revoke.handler({
        arguments: { handle: accountSessionHandle(other), confirm: true },
        principal: { id: me },
      });
      expect(await alive(other)).toBe(false);
    });

    it('denies a missing, mismatched or session-less principal and extra arguments', async () => {
      const caller = await mint(me);
      const call = (
        sessionId: string | null,
        principal: { id?: string } | null,
        args: Record<string, unknown> = {},
      ) => code(tools(sessionId).list.handler({ arguments: args, principal }));
      expect(await call(caller, null)).toBe('unauthenticated');
      expect(await call(null, { id: me })).toBe('unauthenticated');
      expect(await call(caller, { id: them })).toBe('unauthenticated');
      expect(await call(caller, { id: me }, { userId: them })).toBe('invalid');
    });
  });
});
