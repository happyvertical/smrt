/**
 * Session bearers are stored only as a hash, and a session row id is never one.
 * Runs on SQLite, and on PostgreSQL through `pnpm test:pglite`.
 */

import { createHash, randomUUID } from 'node:crypto';
import { getTestDatabase } from '@happyvertical/smrt-core';
import { migrateSmrtSchemas } from '@happyvertical/smrt-core/migrations';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UsersCliAuthRequestCollection } from '../collections/CliAuthRequestCollection.js';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import { SessionCollection } from '../collections/SessionCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import { expireUnhashedSessions } from '../migrations/expireUnhashedSessions.js';
import { SESSION_NEVER_EXPIRES_AT } from '../models/Session.js';
import { MobileAuthService } from '../services/MobileAuthService.js';
import { SessionService } from '../services/SessionService.js';
import { TerminalAuthService } from '../services/TerminalAuthService.js';
import {
  createSessionCookie,
  createSessionHandler,
  destroySessionCookie,
} from '../sveltekit/index.js';
import { SessionStatus } from '../types/index.js';

const PGLITE = Boolean(process.env.SMRT_TEST_PGLITE);
const TOKEN = /^[A-Za-z0-9_-]{43}$/u;

describe('session bearer tokens', () => {
  let db: DatabaseInterface;
  let sessions: SessionCollection;
  let service: SessionService;
  let terminal: TerminalAuthService;
  let userId: string;
  let tenantId: string;

  beforeEach(async () => {
    db = await getTestDatabase(PGLITE ? { type: 'pglite' } : {});
    const options = { db };
    sessions = await SessionCollection.create(options);
    service = await SessionService.create(options);
    terminal = await TerminalAuthService.create({
      ...options,
      sessionTtlSeconds: 3600,
    });
    const user = await (await UserCollection.create(options)).create({
      email: 'bearer@example.com',
    });
    await user.save();
    const tenant = await (await TenantCollection.create(options)).create({
      name: 'Bearer Tenant',
    });
    await tenant.save();
    const role = await (await RoleCollection.create(options)).create({
      name: 'Member',
      slug: 'bearer-member',
    });
    await role.save();
    const membership = await (
      await MembershipCollection.create(options)
    ).create({
      userId: user.id as string,
      tenantId: tenant.id as string,
      roleId: role.id as string,
    });
    await membership.save();
    userId = user.id as string;
    tenantId = tenant.id as string;
  });

  afterEach(async () => {
    await db.close?.();
  });

  async function tableNames(): Promise<string[]> {
    const { rows } = await db.query(
      PGLITE
        ? "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public'"
        : "SELECT name FROM sqlite_master WHERE type = 'table'",
    );
    return rows.map((row) => String(row.name));
  }

  /** `table.column` of every stored value that contains `needle`. */
  async function columnsHolding(needle: string): Promise<string[]> {
    const found = new Set<string>();
    for (const table of await tableNames()) {
      const { rows } = await db.query(`SELECT * FROM "${table}"`);
      for (const row of rows)
        for (const [column, value] of Object.entries(row)) {
          const text =
            value instanceof Uint8Array
              ? Buffer.from(value).toString('latin1')
              : typeof value === 'string'
                ? value
                : JSON.stringify(value);
          if (text?.includes(needle)) found.add(`${table}.${column}`);
        }
    }
    return [...found].sort();
  }

  async function approve() {
    const started = await terminal.createRequest('https://example.com');
    const approved = await terminal.approveRequest({
      userCode: started.userCode,
      user: { id: userId, email: 'bearer@example.com' },
      tenantId,
      withoutApproverSession: true,
    });
    return { started, sessionId: approved.sessionId as string };
  }

  async function exchange(deviceCode: string): Promise<string> {
    const result = await terminal.exchangeDeviceCode(deviceCode);
    if (result.status !== 'approved') throw new Error(result.status);
    return result.accessToken;
  }

  function cookieEvent(cookie?: string) {
    const set: string[] = [];
    const deleted: string[] = [];
    return {
      set,
      deleted,
      cookies: {
        get: () => cookie,
        set: (_name: string, value: string) => void set.push(value),
        delete: (name: string) => void deleted.push(name),
      },
      locals: {} as Record<string, unknown>,
      url: new URL('https://example.com/'),
      request: new Request('https://example.com/'),
    };
  }

  async function localsFor(cookie: string) {
    const event = cookieEvent(cookie);
    await createSessionHandler({ db })({
      event,
      resolve: async () => new Response(),
    });
    return event.locals;
  }

  it('stores no copy of any bearer, in any column of any table', async () => {
    const browser = await service.createSession(userId, tenantId);
    const rotated = await service.switchTenant(browser.sessionId, tenantId);
    const { started } = await approve();
    const cli = await exchange(started.deviceCode);
    const child = await service.createSession(userId, tenantId, {
      parentSessionId: rotated.sessionId as string,
      authMethod: 'pin',
    });
    const event = cookieEvent();
    await createSessionCookie(event, userId, tenantId, { db });

    const tokens = [
      browser.token,
      rotated.token as string,
      cli,
      child.token,
      event.set[0],
    ];
    expect(new Set(tokens).size).toBe(tokens.length);
    for (const token of tokens) {
      expect(token).toMatch(TOKEN);
      // Use it, so anything recorded on use is covered too.
      await service.loadSessionContextByToken(token);
      expect(await columnsHolding(token)).toEqual([]);
      expect(
        await columnsHolding(Buffer.from(token, 'base64url').toString('hex')),
      ).toEqual([]);
      // The scan does see the sessions table.
      expect(
        await columnsHolding(createHash('sha256').update(token).digest('hex')),
      ).toEqual(['sessions.token_hash']);
    }
  });

  it('never serializes the stored hash', async () => {
    const { session, token } = await sessions.createSession({ userId });
    const hash = createHash('sha256').update(token).digest('hex');
    const loaded = await sessions.get(session.id as string);
    expect(loaded?.tokenHash).toBe(hash);
    for (const row of [session, loaded])
      expect(JSON.stringify(row?.toPublicJSON())).not.toContain(hash);
  });

  it('rejects a session row id as a cookie, a CLI bearer and a mobile bearer', async () => {
    const { sessionId, token } = await service.createSession(userId, tenantId);
    const mobile = await MobileAuthService.create({ db, providers: {} });

    expect(await localsFor(sessionId)).toMatchObject({
      user: null,
      sessionId: null,
      tenantId: null,
      permissions: [],
    });
    expect(await terminal.loadBearerSession(sessionId)).toBeNull();
    expect(await terminal.destroyBearerSession(sessionId)).toBe(false);
    expect(await service.loadSessionContextByToken(sessionId)).toBeNull();
    expect(await service.findLiveSessionIdByToken(sessionId)).toBeNull();
    await expect(
      mobile.resolveSessionContext(`Bearer ${sessionId}`),
    ).rejects.toThrow();
    // Neither is the stored hash.
    const hash = createHash('sha256').update(token).digest('hex');
    expect(await service.loadSessionContextByToken(hash)).toBeNull();

    // The same session with its own bearer is signed in on every one.
    expect(await localsFor(token)).toMatchObject({ sessionId });
    expect((await terminal.loadBearerSession(token))?.sessionId).toBe(
      sessionId,
    );
    expect(
      (await mobile.resolveSessionContext(`Bearer ${token}`)).sessionId,
    ).toBe(sessionId);
  });

  it('refuses a bearer where a row id belongs, and never reports a false sign-out', async () => {
    const { sessionId, token } = await service.createSession(userId, tenantId);
    expect(await service.loadSessionContextById(token)).toBeNull();
    expect(await sessions.findValidSession(token)).toBeNull();
    await expect(service.destroySession(token)).rejects.toThrow('row id');
    await expect(sessions.revokeSession(token)).rejects.toThrow('row id');
    expect(await service.isSessionLive(sessionId)).toBe(true);

    expect(await service.destroySessionByToken(token)).toBe(true);
    expect(await service.isSessionLive(sessionId)).toBe(false);
  });

  it('signs out the session the cookie holds', async () => {
    const { sessionId, token } = await service.createSession(userId, tenantId);
    const event = cookieEvent(token);
    await destroySessionCookie(event, { db });
    expect(event.deleted).toEqual(['sid']);
    expect(await service.isSessionLive(sessionId)).toBe(false);

    // An old cookie is cleared without an error.
    const old = cookieEvent(randomUUID());
    await destroySessionCookie(old, { db });
    expect(old.deleted).toEqual(['sid']);
  });

  it('keeps the bearer across later saves of the row', async () => {
    const { session, token } = await sessions.createSession({ userId });
    const loaded = await sessions.get(session.id as string);
    if (!loaded) throw new Error('missing session');
    loaded.setData('theme', 'dark');
    await loaded.save();
    await sessions.touch(session.id as string, true);
    expect(await service.getSessionData(session.id as string, 'theme')).toBe(
      'dark',
    );
    expect(await sessions.findIdByToken(token)).toBe(session.id);
  });

  describe('terminal approval', () => {
    it('has no bearer until the device collects it, then exactly one', async () => {
      const { started, sessionId } = await approve();
      const other = await approve();
      // Waiting sessions coexist without a hash, and neither signs in.
      expect(other.sessionId).not.toBe(sessionId);
      expect((await sessions.get(sessionId))?.tokenHash).toBeNull();
      expect(await service.loadSessionContextById(sessionId)).toBeNull();
      expect(await terminal.loadBearerSession(sessionId)).toBeNull();

      const token = await exchange(started.deviceCode);
      expect((await terminal.loadBearerSession(token))?.sessionId).toBe(
        sessionId,
      );
      expect(await sessions.issueToken(sessionId)).toBeNull();
      expect(await sessions.findIdByToken(token)).toBe(sessionId);
    });

    it('issues nothing for a session that ended while it waited', async () => {
      const { started } = await approve();
      expect(await service.destroyAllUserSessions(userId)).toBe(1);
      expect(await terminal.exchangeDeviceCode(started.deviceCode)).toEqual({
        status: 'expired',
      });
    });
  });

  describe('upgrading a database whose cookies carried the row id', () => {
    /** Take the schema back to before the column existed. */
    async function removeTokenColumn() {
      if (PGLITE) {
        await db.query('ALTER TABLE sessions DROP COLUMN token_hash CASCADE');
        return;
      }
      // SQLite cannot drop a UNIQUE column, so rebuild the (empty) table.
      const { rows } = await db.query(
        "SELECT sql FROM sqlite_master WHERE tbl_name = 'sessions' AND sql IS NOT NULL ORDER BY type DESC",
      );
      const ddl = rows.map((row) => String(row.sql));
      await db.query('DROP TABLE sessions');
      for (const statement of ddl) {
        const old = statement.replace(/,\s*"token_hash"[^,)]*/u, '');
        if (!old.includes('token_hash')) await db.query(old);
      }
      const { rows: columns } = await db.query('PRAGMA table_info(sessions)');
      expect(columns.map((row) => row.name)).not.toContain('token_hash');
      expect(columns.map((row) => row.name)).toContain('parent_session_id');
    }

    async function insertOldSession(expiresAt: string): Promise<string> {
      const id = randomUUID();
      const now = new Date().toISOString();
      await db.query(
        `INSERT INTO sessions (id, slug, user_id, tenant_id, status, expires_at,
           last_accessed_at, data, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        id,
        userId,
        tenantId,
        SessionStatus.ACTIVE,
        expiresAt,
        now,
        '{}',
        now,
        now,
      );
      return id;
    }

    it('adds the column, ends old sessions once and serves new ones', async () => {
      await removeTokenColumn();
      const later = new Date(Date.now() + 86_400_000).toISOString();
      const cookies = [
        await insertOldSession(later),
        await insertOldSession(SESSION_NEVER_EXPIRES_AT),
      ];
      const requests = await UsersCliAuthRequestCollection.create({ db });
      const waiting = await terminal.createRequest('https://example.com');
      await db.query(
        "UPDATE users_cli_auth_requests SET status = 'approved', user_id = ?, session_id = ? WHERE user_code = ?",
        userId,
        cookies[0],
        waiting.userCode,
      );

      const migrated = await migrateSmrtSchemas({
        db,
        engineHint: PGLITE ? 'postgres' : 'sqlite',
        packageName: '@happyvertical/smrt-users',
        postgresSafe: false,
        useConcurrentIndexes: false,
      });
      expect(migrated.applied).toBe(true);
      expect(migrated.hasManualDrift).toBe(false);

      // Refused before the data step too, so nothing depends on its timing.
      for (const cookie of cookies) {
        expect(await localsFor(cookie)).toMatchObject({ user: null });
        expect(await service.loadSessionContextById(cookie)).toBeNull();
      }

      expect(await expireUnhashedSessions(db)).toEqual({
        ran: true,
        sessions: 2,
        approvals: 1,
      });
      for (const cookie of cookies) {
        const row = await sessions.get(cookie);
        expect(row?.status).toBe(SessionStatus.EXPIRED);
        expect(new Date(row?.expiresAt as Date).getTime()).toBeLessThanOrEqual(
          Date.now(),
        );
        expect(await localsFor(cookie)).toMatchObject({ user: null });
      }
      expect(await terminal.exchangeDeviceCode(waiting.deviceCode)).toEqual({
        status: 'expired',
      });
      expect(
        (await requests.findByUserCode(waiting.userCode))?.sessionId,
      ).toBeNull();

      const signedIn = await service.createSession(userId, tenantId);
      expect(await localsFor(signedIn.token)).toMatchObject({
        sessionId: signedIn.sessionId,
      });
      // A later start leaves live sessions and waiting approvals alone.
      const { started } = await approve();
      expect(await expireUnhashedSessions(db)).toEqual({
        ran: false,
        sessions: 0,
        approvals: 0,
      });
      expect(await service.isSessionLive(signedIn.sessionId)).toBe(true);
      expect(await exchange(started.deviceCode)).toMatch(TOKEN);
      await expectUniqueHashes();
    });
  });

  it('stores each bearer hash at most once', () => expectUniqueHashes());

  async function expectUniqueHashes() {
    const { token } = await sessions.createSession({ userId });
    const { session: other } = await sessions.createSession({ userId });
    await expect(
      db.query(
        'UPDATE sessions SET token_hash = ? WHERE id = ?',
        createHash('sha256').update(token).digest('hex'),
        other.id,
      ),
    ).rejects.toThrow();
  }
});
