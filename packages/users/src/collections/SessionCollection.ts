/**
 * SessionCollection - Collection manager for Session objects
 * @packageDocumentation
 */

import {
  broadcastCacheInvalidation,
  hasCrossProcessCacheInterest,
  invalidateCollectionCache,
  isDatabaseTransactionActive,
  isEmbeddedDatabase,
  resolveDbCacheKey,
  SmrtCollection,
  usesPostgresDialect,
  withEmbeddedWriteQueue,
} from '@happyvertical/smrt-core';
import {
  assertSessionTtl,
  DEFAULT_SESSION_TTL,
  generateSessionId,
  resolveSessionExpiry,
  SESSION_DATA_KEYS,
  SESSION_NEVER_EXPIRES,
  Session,
  type SessionAuthMethod,
  type SessionTtl,
} from '../models/Session.js';
import { ServicePrincipalError } from '../models/User.js';
import {
  DEVICE_ENROLLMENT_MINT,
  type DeviceEnrollmentBinding,
  type DeviceEnrollmentScope,
  deviceEnrollmentId,
  isDeviceEnrollmentBinding,
  matchesDeviceEnrollment,
  readDeviceEnrollmentBinding,
} from '../services/device-enrollment.js';
import {
  generateSessionToken,
  hashSessionToken,
  isSessionRowId,
  isSessionToken,
} from '../services/session-token.js';
import { MembershipStatus, SessionStatus } from '../types/index.js';

/** Whether `db` is DuckDB, or the JSON adapter that runs on it. */
function usesDuckDbClient(db: { client?: unknown }): boolean {
  const client = db.client as { constructor?: { name?: string } } | undefined;
  return /duckdb/iu.test(client?.constructor?.name ?? '');
}

/**
 * Options for creating a new session
 */
export interface CreateSessionOptions {
  /** User ID for the session */
  userId: string;
  /** Optional tenant ID for multi-tenant context */
  tenantId?: string;
  /** Session TTL in seconds, or `'never'` (default: 7 days) */
  ttl?: SessionTtl;
  /** User agent string */
  userAgent?: string;
  /** Client IP address */
  ipAddress?: string;
  /** Custom session data */
  data?: Record<string, unknown>;
  /** How the session was established (server-set; see {@link SessionAuthMethod}). */
  authMethod?: SessionAuthMethod | null;
  /** Parent session this one is layered on; the child is valid only while the parent is. */
  parentSessionId?: string | null;
}

/** A session that was just created, with the only copy of its bearer. */
export interface CreatedSession {
  session: Session;
  /** The cookie/bearer value. Hand it to the client; never store or log it. */
  token: string;
}

/**
 * Whether `userId` names a principal that may never hold a session (#5245):
 * any user row whose `principal_kind` is set, known kind or not. Read fresh
 * with raw SQL on the given executor, so a caller transaction sees its own
 * writes and no cache serves a stale answer. A missing user row is not
 * refused here; callers that need the user already fail closed on it.
 */
export async function isSessionlessPrincipalUser(
  db: { query: SessionCollection['db']['query'] },
  userId: string,
): Promise<boolean> {
  if (typeof userId !== 'string' || userId === '') return false;
  const result = await db.query(
    'SELECT principal_kind FROM users WHERE id = ?',
    userId,
  );
  const kind = result.rows?.[0]?.principal_kind;
  return kind !== null && kind !== undefined;
}

/** The requested tenant authority disappeared before a session could be written. */
export class SessionMembershipError extends Error {
  constructor() {
    super('An active membership is required to establish a tenant session.');
  }
}

function isEnrolledAs(
  session: Session,
  expected: DeviceEnrollmentScope,
): boolean {
  return (
    !session.isLayered() &&
    session.userId === expected.userId &&
    session.tenantId === expected.tenantId &&
    matchesDeviceEnrollment(
      readDeviceEnrollmentBinding(session.deviceEnrollmentBinding),
      expected,
    )
  );
}

/**
 * Collection for managing Session objects
 */
export class SessionCollection extends SmrtCollection<Session> {
  static readonly _itemClass = Session;

  /**
   * End one session with a single guarded UPDATE (#3480). A revision-guarded
   * `save()` could lose every retry to the session's own activity and leave it
   * active behind a failed sign-out. Returns whether the session exists.
   *
   * The revision always moves past the stored one, never just to "now": a
   * request that loaded the row earlier, even in the same millisecond, then
   * fails its own guarded save instead of writing the session back as active.
   * The embedded write queue keeps this out of the gap between such a save's
   * check and its write.
   */
  private async endSession(sessionId: string): Promise<boolean> {
    return withEmbeddedWriteQueue(
      this.db,
      isEmbeddedDatabase(this.db),
      async () => {
        const ended = usesDuckDbClient(this.db)
          ? await this.writeEndedThroughAdapter(sessionId)
          : await this.writeEnded(sessionId);
        this.dropCachedReads();
        if (ended) return true;
        const { rows } = await this.db.query(
          `SELECT status FROM ${this.tableName} WHERE id = ?`,
          sessionId,
        );
        if (!rows?.length) return false;
        // Already revoked or expired counts as ended. Still active means the
        // database filtered the write out (row-level security): never report
        // that as a sign-out.
        if (rows[0].status === SessionStatus.ACTIVE) {
          throw new Error(
            'Session is still active: the database did not apply the revocation',
          );
        }
        return true;
      },
    );
  }

  /**
   * A raw write skips the read-cache invalidation `save()` does, for this
   * process and for peers that share cached reads.
   */
  private dropCachedReads(): void {
    const dbKey = resolveDbCacheKey(this.db);
    invalidateCollectionCache(dbKey, this.tableName);
    if (hasCrossProcessCacheInterest(dbKey, this.tableName)) {
      void broadcastCacheInvalidation(this.db, this.tableName);
    }
  }

  private async writeEnded(sessionId: string): Promise<boolean> {
    const nextRevision = usesPostgresDialect(this.db)
      ? "GREATEST(CAST(? AS TIMESTAMPTZ), updated_at + INTERVAL '1 millisecond')"
      : "MAX(?, COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at, '+0.001 seconds'), ''))";
    const { rows } = await this.db.query(
      `UPDATE ${this.tableName}
          SET status = ?, updated_at = ${nextRevision}
        WHERE id = ? AND status = ?
        RETURNING id`,
      SessionStatus.REVOKED,
      new Date().toISOString(),
      sessionId,
      SessionStatus.ACTIVE,
    );
    return Boolean(rows?.length);
  }

  /**
   * DuckDB and the JSON adapter (DuckDB underneath) write through the
   * adapter, which types the timestamp and persists JSON tables. Both are
   * in-process only, so the held write queue makes the read and write one step.
   */
  private async writeEndedThroughAdapter(sessionId: string): Promise<boolean> {
    const session = await this.get(sessionId, { cache: false });
    if (session?.status !== SessionStatus.ACTIVE) return false;
    const stored = new Date(session.updated_at ?? 0).getTime();
    const { affected } = await this.db.update(
      this.tableName,
      { id: sessionId, status: SessionStatus.ACTIVE },
      {
        status: SessionStatus.REVOKED,
        updated_at: new Date(Math.max(Date.now(), stored + 1)).toISOString(),
      },
    );
    return affected > 0;
  }

  /**
   * End every session in `sessionIds`. One that fails never spares the ones
   * after it: all are tried, then the first failure is thrown.
   */
  private async endSessions(
    sessionIds: string[],
    exceptSessionId?: string,
  ): Promise<number> {
    let count = 0;
    const failures: unknown[] = [];
    for (const sessionId of sessionIds) {
      if (sessionId === exceptSessionId) continue;
      try {
        if (await this.endSession(sessionId)) count++;
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length > 0) throw failures[0];
    return count;
  }

  /**
   * Whether `userId` names a principal that may never hold a session
   * (#5245); see {@link isSessionlessPrincipalUser}.
   */
  async isSessionlessPrincipal(userId: string): Promise<boolean> {
    return isSessionlessPrincipalUser(this.db, userId);
  }

  /**
   * Create a session and its bearer token. The row stores only the token's
   * hash; the returned `token` is the one copy, for the cookie or the client.
   */
  async createSession(options: CreateSessionOptions): Promise<CreatedSession> {
    const token = generateSessionToken();
    const session = await this.writeSession(options, hashSessionToken(token));
    return { session, token };
  }

  /**
   * Create a session that has no bearer yet, for a flow that hands the bearer
   * to another party later (terminal approval, then exchange). It validates
   * nowhere until {@link issueToken}.
   */
  async createPendingSession(
    options: CreateSessionOptions & {
      [DEVICE_ENROLLMENT_MINT]?: DeviceEnrollmentBinding;
    },
  ): Promise<Session> {
    return this.writeSession(options, null);
  }

  /**
   * Issue the bearer of a pending session, once. Returns null when the session
   * is not active and unexpired, or already has a bearer.
   */
  async issueToken(sessionId: string): Promise<string | null> {
    if (!isSessionRowId(sessionId)) return null;
    const token = generateSessionToken();
    const now = new Date().toISOString();
    const issued = await this.db.query(
      `UPDATE ${this.tableName}
          SET token_hash = ?, updated_at = ?
        WHERE id = ? AND token_hash IS NULL AND status = ? AND expires_at > ?
        RETURNING id`,
      hashSessionToken(token),
      now,
      sessionId,
      SessionStatus.ACTIVE,
      now,
    );
    return issued.rows?.length === 1 ? token : null;
  }

  /**
   * The row id a bearer belongs to, whatever the session's state, or null when
   * the value is not a bearer this server issued. A row id is never accepted:
   * a cookie from before tokens were hashed is simply unknown.
   */
  async findIdByToken(token: unknown): Promise<string | null> {
    if (!isSessionToken(token)) return null;
    const result = await this.db.query(
      `SELECT id FROM ${this.tableName} WHERE token_hash = ?`,
      hashSessionToken(token),
    );
    const id = result.rows?.[0]?.id;
    return id === undefined || id === null ? null : String(id);
  }

  /**
   * Every session mint in this package funnels through here, so this is where
   * a service principal (#5245) is refused: no sign-in method, layered PIN
   * session, terminal approval, tenant switch or host call can mint one.
   */
  private async writeSession(
    options: CreateSessionOptions & {
      [DEVICE_ENROLLMENT_MINT]?: DeviceEnrollmentBinding;
    },
    tokenHash: string | null,
  ): Promise<Session> {
    if (await this.isSessionlessPrincipal(options.userId))
      throw new ServicePrincipalError(
        'A service principal can never hold a session',
      );
    const binding = options[DEVICE_ENROLLMENT_MINT];
    if (binding !== undefined && !isDeviceEnrollmentBinding(binding))
      throw new Error('Invalid device enrollment scope.');
    const ttl = options.ttl ?? DEFAULT_SESSION_TTL;
    assertSessionTtl(ttl);
    const never = ttl === SESSION_NEVER_EXPIRES;
    // The marker follows `ttl` alone, never caller data.
    const {
      [SESSION_DATA_KEYS.neverExpires]: _marker,
      ...data
    }: Record<string, unknown> = options.data ?? {};
    if (never) {
      if (
        options.parentSessionId ||
        data[SESSION_DATA_KEYS.idleSeconds] !== undefined ||
        data[SESSION_DATA_KEYS.absoluteExpiresAt] !== undefined
      ) {
        throw new Error(
          'A layered, idle-limited or capped session cannot be non-expiring',
        );
      }
      data[SESSION_DATA_KEYS.neverExpires] = true;
    }
    const session = await this.createUnsaved({
      id: generateSessionId(),
      userId: options.userId,
      tenantId: options.tenantId ?? null,
      status: SessionStatus.ACTIVE,
      // One write, already bounded by any absolute cap in `data`.
      expiresAt: resolveSessionExpiry(ttl, data),
      userAgent: options.userAgent ?? '',
      ipAddress: options.ipAddress ?? '',
      lastAccessedAt: new Date(),
      data,
      authMethod: options.authMethod ?? null,
      deviceEnrollmentBinding: binding ? JSON.stringify(binding) : null,
      parentSessionId: options.parentSessionId ?? null,
      tokenHash,
    });
    if (!options.tenantId && !options.parentSessionId) {
      await session.save();
      return session;
    }

    const save = async () => {
      const sessions = await SessionCollection.create({
        db: session.db,
        _reuseInitializedDb: true,
        _deferRuntimeInitialization: true,
      });
      await sessions.assertMintMembership(options, binding);
      await session.save();
    };
    if (isDatabaseTransactionActive(this.db)) await save();
    else await session.withTransaction(save);
    return session;
  }

  /**
   * Lock the membership rows that can authorize a user across direct and
   * inherited tenant contexts. Membership.save/delete must write these same
   * rows before sweeping sessions. A concurrent embedded writer either waits
   * or aborts its transaction; neither may commit a stale mint.
   * The caller MUST hold a transaction through its final session write.
   */
  async lockMemberships(userIds: string[]): Promise<Set<string>> {
    if (!isDatabaseTransactionActive(this.db)) {
      throw new Error('Session membership locking requires a transaction.');
    }
    const ids = [...new Set(userIds)];
    const predicate = `user_id IN (${ids.map(() => '?').join(', ')})`;
    const result = await this.db.query(
      usesPostgresDialect(this.db)
        ? `SELECT id FROM memberships WHERE ${predicate} ORDER BY id FOR UPDATE`
        : `UPDATE memberships SET status = status WHERE ${predicate} RETURNING id`,
      ...ids,
    );
    return new Set((result.rows ?? []).map((row) => String(row.id)));
  }

  private async assertMintMembership(
    options: CreateSessionOptions,
    binding?: DeviceEnrollmentBinding,
  ): Promise<void> {
    const { userId, tenantId, parentSessionId } = options;
    const parent = parentSessionId
      ? await this.findValidSession(parentSessionId)
      : null;
    if (parentSessionId && (!parent || parent.isLayered()))
      throw new SessionMembershipError();
    if (parent && tenantId && parent.tenantId !== tenantId)
      throw new SessionMembershipError();
    // A tenantless parent and child have no tenant membership to lock.
    if (!tenantId && !parent?.tenantId) return;
    const locked = await this.lockMemberships(
      parent ? [userId, parent.userId] : [userId],
    );
    const currentParent = parentSessionId
      ? await this.findValidSession(parentSessionId)
      : null;
    if (
      parent &&
      (!currentParent ||
        currentParent.userId !== parent.userId ||
        currentParent.tenantId !== parent.tenantId)
    ) {
      throw new SessionMembershipError();
    }
    const { MembershipCollection } = await import('./MembershipCollection.js');
    const collectionOptions = {
      db: this.db,
      _reuseInitializedDb: true,
      _deferRuntimeInitialization: true,
    };
    const memberships = await MembershipCollection.create(collectionOptions);
    const requireMembership = async (user: string, tenant: string) => {
      const direct = await memberships.findByUserAndTenant(user, tenant);
      if (direct) {
        if (
          !direct.id ||
          !locked.has(direct.id) ||
          direct.status !== MembershipStatus.ACTIVE
        )
          throw new SessionMembershipError();
        return direct.id;
      }
      const { PermissionResolver } = await import(
        '../services/PermissionResolver.js'
      );
      const resolver = await PermissionResolver.create(collectionOptions, {
        ancestorReadPolicy: null,
      });
      const { membershipId } = await resolver.resolvePermissions(user, tenant, {
        membership: null,
      });
      if (!membershipId || !locked.has(membershipId))
        throw new SessionMembershipError();
      return membershipId;
    };
    const effectiveTenant = tenantId ?? parent?.tenantId;
    if (effectiveTenant) {
      const id = await requireMembership(userId, effectiveTenant);
      if (binding && binding.membershipId !== id)
        throw new SessionMembershipError();
    }
    if (parent?.tenantId)
      await requireMembership(parent.userId, parent.tenantId);
  }

  /**
   * Active sessions layered on `parentSessionId` (e.g. every person signed in
   * on one enrolled device). Expired rows are filtered out.
   */
  /**
   * Ids of ACTIVE sessions matching `column = value`, read with raw SQL so a
   * caller's `defaultListLimit`/`maxListLimit` can never truncate a
   * revocation sweep: a dropped row is a session left authorized.
   */
  private async activeSessionIds(
    column: 'parent_session_id' | 'user_id',
    value: string,
    extra?: { column: 'auth_method'; value: string },
  ): Promise<string[]> {
    const result = await this.db.query(
      `SELECT id FROM ${this.tableName}
        WHERE ${column} = ? AND status = ?${extra ? ` AND ${extra.column} = ?` : ''}`,
      value,
      SessionStatus.ACTIVE,
      ...(extra ? [extra.value] : []),
    );
    return (result.rows ?? []).map((row) => String(row.id));
  }

  /**
   * Ids of every ACTIVE session row of `userId`, unbounded by list limits.
   */
  async findActiveIdsByUser(userId: string): Promise<string[]> {
    return this.activeSessionIds('user_id', userId);
  }

  async findChildren(parentSessionId: string): Promise<Session[]> {
    // `parentSessionId` is a sensitive field, so it cannot be a list() filter; ids come from the unbounded raw read.
    const children: Session[] = [];
    for (const id of await this.activeSessionIds(
      'parent_session_id',
      parentSessionId,
    )) {
      const child = await this.get(id);
      if (child?.isValid()) children.push(child);
    }
    return children.sort(
      (a, b) => b.lastAccessedAt.getTime() - a.lastAccessedAt.getTime(),
    );
  }

  /**
   * Revoke every active session layered on `parentSessionId`. Children are
   * already invalid once the parent is gone (liveness rule), so this is a
   * tidy-up that makes "manage sessions" views and audits truthful. With
   * `exceptSessionId` it ends every *other* child — how a single-occupant
   * device hands over from one person to the next.
   */
  async revokeChildren(
    parentSessionId: string,
    options: { exceptSessionId?: string } = {},
  ): Promise<number> {
    const childIds = await this.activeSessionIds(
      'parent_session_id',
      parentSessionId,
    );
    return this.endSessions(childIds, options.exceptSessionId);
  }

  /**
   * Revoke a user's active sessions established through one auth method
   * (e.g. every `pin` session after an admin PIN reset).
   */
  async revokeUserSessionsByAuthMethod(
    userId: string,
    authMethod: SessionAuthMethod,
    options: { exceptSessionId?: string } = {},
  ): Promise<number> {
    const sessionIds = await this.activeSessionIds('user_id', userId, {
      column: 'auth_method',
      value: authMethod,
    });
    return this.endSessions(sessionIds, options.exceptSessionId);
  }

  /**
   * Find a valid session by its row id (`locals.sessionId`, a parent reference,
   * a stored foreign key). Never pass a cookie or bearer here: it is refused.
   * Use {@link findIdByToken} first. Returns null if the session doesn't
   * exist, has no bearer yet, is expired, or is revoked. Set `markExpired`
   * to `false` when validation must also leave expired rows untouched.
   */
  async findValidSession(
    sessionId: string,
    { markExpired = true }: { markExpired?: boolean } = {},
  ): Promise<Session | null> {
    const session = await this.findLiveSession(sessionId, markExpired);
    if (!session || session.deviceEnrollmentBinding != null) return null;
    return session;
  }

  /** Look up a restricted row only against the caller's exact expected scope. */
  async findDeviceEnrollment(
    sessionId: string,
    expected: DeviceEnrollmentScope,
  ): Promise<Session | null> {
    if (deviceEnrollmentId(sessionId) !== expected.enrollmentId) return null;
    const session = await this.findLiveSession(sessionId);
    return session && isEnrolledAs(session, expected) ? session : null;
  }

  /** Revoke a restricted row by its public generation handle and exact scope. */
  async revokeDeviceEnrollment(
    expected: DeviceEnrollmentScope,
  ): Promise<boolean> {
    const result = await this.db.query(
      `SELECT id FROM ${this.tableName}
       WHERE user_id = ? AND status = ? AND device_enrollment_binding IS NOT NULL`,
      expected.userId,
      SessionStatus.ACTIVE,
    );
    const candidate = (result.rows ?? [])
      .map((row) => String(row.id))
      .find((id) => deviceEnrollmentId(id) === expected.enrollmentId);
    if (!candidate) return false;
    // Not findDeviceEnrollment(): an approved device that has not collected its
    // bearer yet must be revocable too.
    const session = await this.get(candidate);
    if (!session || session.isExpired() || !isEnrolledAs(session, expected))
      return false;
    return this.revokeSession(candidate);
  }

  private async findLiveSession(
    sessionId: string,
    markExpired = true,
  ): Promise<Session | null> {
    // Refused before the database: a cookie or bearer is not a row id, and a
    // native UUID column would raise on it.
    if (!isSessionRowId(sessionId)) return null;
    const session = await this.get(sessionId);
    if (!session) return null;
    // A session row for a service principal (#5245) can only exist if it was
    // written around createSession(); it never validates, on any path.
    if (await this.isSessionlessPrincipal(session.userId)) return null;

    // Check if session is still valid
    if (!session.isValid()) {
      // If expired but still marked active, flip the status with an atomic
      // guarded UPDATE rather than a read-then-save(). A non-atomic save()
      // rewrites the whole row and could clobber a concurrent revoke/extend on
      // a lock-less backend; the WHERE clause makes the EXPIRED transition a
      // no-op once another writer has already changed the status or expiry.
      if (
        markExpired &&
        session.isExpired() &&
        session.status === SessionStatus.ACTIVE
      ) {
        const now = new Date().toISOString();
        await this.db.query(
          `UPDATE ${this.tableName}
           SET status = ?, updated_at = ?
           WHERE id = ? AND status = ? AND expires_at < ?`,
          SessionStatus.EXPIRED,
          now,
          sessionId,
          SessionStatus.ACTIVE,
          now,
        );
      }
      return null;
    }

    return session;
  }

  /**
   * Update last accessed time and optionally extend session
   */
  async touch(
    sessionId: string,
    extendTtl: boolean = false,
    ttl: SessionTtl = DEFAULT_SESSION_TTL,
  ): Promise<boolean> {
    const session = await this.findValidSession(sessionId);
    if (!session) return false;

    return session.recordActivity(extendTtl, ttl);
  }

  /**
   * Find all active sessions for a user
   */
  async findByUser(userId: string): Promise<Session[]> {
    const results = await this.list({
      where: {
        userId,
        status: SessionStatus.ACTIVE,
      },
      orderBy: 'last_accessed_at DESC',
    });

    // Filter out expired sessions
    return results.filter((session) => session.isValid());
  }

  /**
   * Delete all sessions for a user (logout from all devices)
   */
  async deleteUserSessions(userId: string): Promise<number> {
    const sessions = await this.list({
      where: { userId },
    });

    let count = 0;
    for (const session of sessions) {
      await session.delete();
      count++;
    }

    return count;
  }

  /**
   * Revoke all sessions for a user (soft delete), optionally sparing one —
   * the session a person changes their password from (#3274). Ids come from
   * the unbounded raw read, so caller list bounds can never leave a session
   * of the user un-revoked.
   */
  async revokeUserSessions(
    userId: string,
    options: { exceptSessionId?: string } = {},
  ): Promise<number> {
    const sessionIds = await this.activeSessionIds('user_id', userId);
    return this.endSessions(sessionIds, options.exceptSessionId);
  }

  /**
   * Revoke everything `userId` holds in `tenantId`: sessions bound to it,
   * sessions layered on a session bound to it, and whatever is layered on any
   * of those. Non-expiring sessions included. Other tenants' sessions and
   * tenantless first-class sessions are untouched. `Membership` calls this on
   * every write that ends access (#6044).
   */
  async revokeUserTenantSessions(
    userId: string,
    tenantId: string,
  ): Promise<number> {
    // Unbounded raw read, as for every other revocation sweep.
    const result = await this.db.query(
      `SELECT s.id AS id FROM ${this.tableName} s
         LEFT JOIN ${this.tableName} p ON p.id = s.parent_session_id
        WHERE s.user_id = ? AND s.status = ?
          AND (s.tenant_id = ? OR p.tenant_id = ?)`,
      userId,
      SessionStatus.ACTIVE,
      tenantId,
      tenantId,
    );
    let count = 0;
    const failures: unknown[] = [];
    for (const row of result.rows ?? []) {
      const sessionId = String(row.id);
      for (const end of [
        () => this.endSessions([sessionId]),
        () => this.revokeChildren(sessionId),
      ]) {
        try {
          count += await end();
        } catch (error) {
          failures.push(error);
        }
      }
    }
    if (failures.length > 0) throw failures[0];
    return count;
  }

  /**
   * Revoke a specific session by row id. Throws on a bearer token: answering
   * `false` would leave the session alive behind a sign-out that looked done.
   */
  async revokeSession(sessionId: string): Promise<boolean> {
    if (isSessionToken(sessionId)) {
      throw new Error(
        'revokeSession() takes a session row id, not a bearer token.',
      );
    }
    if (!isSessionRowId(sessionId)) return false;
    return this.endSession(sessionId);
  }

  /**
   * Delete expired sessions (cleanup job)
   *
   * Scheduled by the framework retention sweep (#2375); `expires_at` carries
   * an index for this predicate.
   *
   * @param options.dryRun - Count the sessions the predicate selects without
   *   deleting them.
   * @returns Number of sessions deleted (or, under `dryRun`, matched)
   */
  async deleteExpired(options: { dryRun?: boolean } = {}): Promise<number> {
    // #1400: a single atomic DELETE. The previous two-pass version listed
    // expired-by-time and revoked sessions separately, so a session that was
    // both got delete()'d twice — the second delete could throw and abort the
    // cleanup job mid-run, leaving expired sessions un-reaped. One statement
    // also avoids hydrating every row just to delete it.
    const now = new Date().toISOString();
    const predicate = 'expires_at < ? OR status = ?';

    // Counting first also makes the reported figure exact: `rowCount` is not
    // reliably populated across every engine SMRT supports (#2375).
    const counted = await this.db.query(
      `SELECT COUNT(*) AS total FROM ${this.tableName} WHERE ${predicate}`,
      now,
      SessionStatus.REVOKED,
    );
    const total = Number(counted.rows?.[0]?.total ?? 0);
    if (!Number.isFinite(total) || total <= 0) return 0;

    if (!options.dryRun) {
      await this.db.query(
        `DELETE FROM ${this.tableName} WHERE ${predicate}`,
        now,
        SessionStatus.REVOKED,
      );
    }

    return total;
  }

  /**
   * Count active sessions for a user
   */
  async countUserSessions(userId: string): Promise<number> {
    const sessions = await this.findByUser(userId);
    return sessions.length;
  }

  /**
   * Update tenant context for a session (low-level primitive).
   *
   * SECURITY (#1400): this does NOT verify that the session's user is a member
   * of `tenantId` — it is the unguarded storage primitive. Application/route
   * code must go through {@link SessionService.switchTenant}, which fail-closes
   * on a missing/inactive membership before calling this. Calling it directly
   * with an untrusted `tenantId` reintroduces the cross-tenant access bug.
   */
  async setSessionTenant(
    sessionId: string,
    tenantId: string | null,
  ): Promise<boolean> {
    const session = await this.findValidSession(sessionId);
    if (!session) return false;

    session.setTenant(tenantId);
    await session.save();
    return true;
  }

  /**
   * Record a step-up (#4841): stamp `data.reauthenticatedAt` on a live session.
   * Call ONLY after the person's credential was verified on the server; this
   * method proves nothing itself. Returns the stamp, or null when the session
   * is unknown, not active, expired, or not `userId`'s (when given). Only the
   * stamp moves: expiry, activity and every other `data` key are untouched,
   * so ordinary use or refresh can never extend it.
   */
  async markReauthenticated(
    sessionId: string,
    options: { userId?: string; at?: Date } = {},
  ): Promise<Date | null> {
    const at = options.at ?? new Date();
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const session = await this.findValidSession(sessionId);
      if (!session) return null;
      if (options.userId !== undefined && session.userId !== options.userId) {
        return null;
      }
      session.setData(SESSION_DATA_KEYS.reauthenticatedAt, at.toISOString());
      try {
        await session.save();
        return at;
      } catch (error) {
        if (
          attempt === 3 ||
          !(
            error instanceof Error &&
            'code' in error &&
            error.code === 'RUNTIME_REVISION_CONFLICT'
          )
        ) {
          throw error;
        }
      }
    }
    return null;
  }

  /**
   * Record the OIDC step-up intent of a live session (#4841): the transaction
   * a re-authentication the session itself started must come back with. Only
   * one intent is pending per session; a new one replaces the old. Returns
   * false when the session is unknown, not live, or not `userId`'s.
   */
  async recordStepUpIntent(
    sessionId: string,
    intent: Record<string, unknown>,
    options: { userId?: string } = {},
  ): Promise<boolean> {
    return this.recordIntent(
      SESSION_DATA_KEYS.oidcStepUpIntent,
      sessionId,
      intent,
      options,
    );
  }

  /**
   * Record the OIDC account-link intent of a live session (#5760), the
   * transaction a "connect this provider" request the signed-in person started
   * must come back with. One pending intent per session; a new one replaces
   * the old. False when the session is unknown, not live, or not `userId`'s.
   */
  async recordLinkIntent(
    sessionId: string,
    intent: Record<string, unknown>,
    options: { userId?: string } = {},
  ): Promise<boolean> {
    return this.recordIntent(
      SESSION_DATA_KEYS.oidcLinkIntent,
      sessionId,
      intent,
      options,
    );
  }

  /** Take (read and remove) the pending link intent: single use, never retried. */
  async takeLinkIntent(
    sessionId: string,
    options: { userId?: string; expectState?: string } = {},
  ): Promise<Record<string, unknown> | null> {
    return this.takeIntent(
      SESSION_DATA_KEYS.oidcLinkIntent,
      sessionId,
      options,
    );
  }

  private async recordIntent(
    key: string,
    sessionId: string,
    intent: Record<string, unknown>,
    options: { userId?: string },
  ): Promise<boolean> {
    const session = await this.findValidSession(sessionId);
    if (!session) return false;
    if (options.userId !== undefined && session.userId !== options.userId) {
      return false;
    }
    session.setData(key, intent);
    await session.save();
    return true;
  }

  /**
   * Take (read and remove) the pending OIDC step-up intent, so it can be used
   * once. Returns null when there is none, the session is not live or not
   * `userId`'s, or the removal lost a write race (the other writer holds the
   * intent). Never retries: a contested intent is a refused one.
   */
  async takeStepUpIntent(
    sessionId: string,
    options: { userId?: string } = {},
  ): Promise<Record<string, unknown> | null> {
    return this.takeIntent(
      SESSION_DATA_KEYS.oidcStepUpIntent,
      sessionId,
      options,
    );
  }

  private async takeIntent(
    key: string,
    sessionId: string,
    options: { userId?: string; expectState?: string },
  ): Promise<Record<string, unknown> | null> {
    const session = await this.findValidSession(sessionId);
    if (!session) return null;
    if (options.userId !== undefined && session.userId !== options.userId) {
      return null;
    }
    const raw = session.data?.[key];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    // A callback that cannot be this intent's own (another state) must not
    // spend it: leave the intent for the real callback.
    if (options.expectState !== undefined) {
      const state = (raw as { transaction?: { state?: unknown } }).transaction
        ?.state;
      if (state !== options.expectState) return null;
    }
    session.removeData(key);
    try {
      await session.save();
    } catch (error) {
      if (
        error instanceof Error &&
        'code' in error &&
        error.code === 'RUNTIME_REVISION_CONFLICT'
      ) {
        return null;
      }
      throw error;
    }
    return raw as Record<string, unknown>;
  }

  /**
   * Set custom session data
   */
  async setSessionData(
    sessionId: string,
    key: string,
    value: unknown,
  ): Promise<boolean> {
    // Server-set: tenant-switch rotation writes the authentication time and
    // passkey sign-in writes the passkey row id; neither is caller data.
    if (
      key === SESSION_DATA_KEYS.authenticatedAt ||
      key === SESSION_DATA_KEYS.reauthenticatedAt ||
      key === SESSION_DATA_KEYS.oidcStepUpIntent ||
      key === SESSION_DATA_KEYS.oidcLinkIntent ||
      key === SESSION_DATA_KEYS.passkeyCredentialId ||
      key === SESSION_DATA_KEYS.neverExpires
    ) {
      return false;
    }
    const session = await this.findValidSession(sessionId);
    if (!session) return false;

    session.setData(key, value);
    await session.save();
    return true;
  }

  /**
   * Get custom session data
   */
  async getSessionData<T>(
    sessionId: string,
    key: string,
  ): Promise<T | undefined> {
    const session = await this.findValidSession(sessionId);
    if (!session) return undefined;

    return session.getData<T>(key);
  }
}
