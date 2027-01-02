/**
 * SessionService - Higher-level session management combining sessions with user/permission loading
 * @packageDocumentation
 */

import {
  isDatabaseTransactionActive,
  isEmbeddedDatabase,
  type SmrtClassOptions,
  withEmbeddedWriteTransaction,
  withoutPageReadScope,
} from '@happyvertical/smrt-core';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import {
  type CreateSessionOptions,
  SessionCollection,
  SessionMembershipError,
} from '../collections/SessionCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import type { Membership } from '../models/Membership.js';
import {
  assertSessionTtlConfig,
  DEFAULT_BEARER_ONLY_AUTH_METHODS,
  DEFAULT_SESSION_TTL,
  SESSION_DATA_KEYS,
  SESSION_NEVER_EXPIRES,
  type Session,
  type SessionAuthMethod,
  type SessionTtl,
} from '../models/Session.js';
import type { User } from '../models/User.js';
import {
  type DeviceEnrollmentScope,
  isDeviceEnrollmentScope,
} from './device-enrollment.js';
import { PermissionResolver } from './PermissionResolver.js';

/**
 * Session context with user and permissions
 */
export interface SessionContext {
  /** The User record */
  user: User;
  /** Active membership for the current tenant, if one was resolved */
  membership?: Membership | null;
  /** Resolved permission slugs */
  permissions: string[];
  /**
   * Membership provenance used to authorize the tenant context. An inherited
   * source is present only when the resolver selected an ACTIVE ancestor
   * membership whose role explicitly inherits to descendants.
   */
  tenantAuthorization?: {
    membershipId: string | null;
    inheritedFromTenantId: string | null;
  } | null;
  /**
   * Tenant ID from session (if any). `loadSessionContextById` sets it only while
   * the user holds an active membership there, direct or inherited.
   */
  tenantId: string | null;
  /** Session row id: a reference, not the cookie or bearer. */
  sessionId: string;
  /**
   * How the session was established (#2944). Null for sessions minted
   * before the column existed or by hosts that do not set it. Hosts gate on
   * this — "enrolled tablets cannot enumerate other tablets" — instead of
   * smuggling channel markers through permission lists.
   *
   * Optional so contexts built by older hosts and test doubles still type
   * check; `loadSessionContextById` always sets it.
   */
  authMethod?: SessionAuthMethod | null;
  /**
   * The session this one is layered on (#3276): for a per-person PIN
   * session, the enrolled device's bearer session and the device account it
   * belongs to. Null for first-class sessions; always set by
   * `loadSessionContextById`.
   */
  parent?: SessionParentContext | null;
  /**
   * The ceiling `permissions` was intersected with (#3276), snapshotted into
   * the session at mint — e.g. the device policy a PIN session was signed in
   * under. Null or absent when the session has no ceiling. A session with a
   * ceiling never receives super-admin bypass or system context.
   */
  permissionCeiling?: string[] | null;
  /**
   * When the person last proved a credential on this session (#4841): a
   * step-up or an interactive sign-in. Server-derived from the stored row
   * (`Session.getReauthenticatedAt`); null when never, malformed, or the
   * session was minted by a method that proves nothing about the person.
   * Decide with `requireRecentAuthentication`, never by reading this alone.
   */
  reauthenticatedAt?: Date | null;
  /** When the session ends unless renewed; `loadSessionContextById` sets it. */
  expiresAt?: Date;
  /** The stored sliding idle limit in seconds, or null when none is set. */
  idleSeconds?: number | null;
  /** True for a session that does not expire (it can still be revoked). */
  neverExpires?: boolean;
}

/**
 * Identity of the session a layered session rides on. Server-side only:
 * `sessionId` is the parent's row id (not a bearer) and `userId` the device
 * identity.
 */
export interface SessionParentContext {
  sessionId: string;
  userId: string;
  tenantId: string | null;
  authMethod: SessionAuthMethod | null;
}

/**
 * Stored parent-row attributes surfaced to cookie-session refusal predicates
 * (#6488). Excludes credential material (`tokenHash`, `deviceEnrollmentBinding`).
 */
export interface SessionCookieParentInspection {
  sessionId: string;
  authMethod: SessionAuthMethod | null;
  data: Record<string, unknown>;
}

/**
 * Stored session-row attributes surfaced to cookie-session refusal predicates
 * (#6488). Excludes credential material (`tokenHash`, `deviceEnrollmentBinding`).
 */
export interface SessionCookieInspection {
  sessionId: string;
  authMethod: SessionAuthMethod | null;
  data: Record<string, unknown>;
  parentSessionId: string | null;
  parent: SessionCookieParentInspection | null;
}

function isBearerOnlyRow(row: {
  authMethod: SessionAuthMethod | null;
  data: Record<string, unknown>;
}): boolean {
  return (
    (typeof row.authMethod === 'string' &&
      DEFAULT_BEARER_ONLY_AUTH_METHODS.includes(row.authMethod)) ||
    row.data?.[SESSION_DATA_KEYS.bearerOnly] === true
  );
}

/**
 * Default cookie-session refusal check (#6488): refuses sessions whose stored
 * `authMethod` is in {@link DEFAULT_BEARER_ONLY_AUTH_METHODS}, whose
 * `data.bearerOnly` is `true`, or (for layered sessions) whose parent row
 * matches either condition.
 */
export function isBearerOnlySession(session: SessionCookieInspection): boolean {
  return (
    isBearerOnlyRow(session) ||
    (session.parent !== null && isBearerOnlyRow(session.parent))
  );
}

/**
 * Result of {@link SessionService.switchTenant}.
 *
 * A successful switch into a non-null tenant ROTATES the session (#1354
 * follow-up): a brand-new {@link Session} is minted and the old one is revoked,
 * so a captured pre-switch bearer stops validating. Callers MUST persist
 * `token` (e.g. re-set the session cookie) after a rotation.
 */
export interface SwitchTenantResult {
  /** Whether the switch succeeded (true also for a `null` clear). */
  switched: boolean;
  /**
   * The session row id to use going forward: the NEW id after a rotation, the
   * unchanged id after a `null` clear, or `null` when the switch failed
   * (unknown session or non-member — fail-closed).
   */
  sessionId: string | null;
  /** The new cookie/bearer value after a rotation, else null. */
  token: string | null;
  /** The resulting session (new on rotation; existing on clear; null on failure). */
  session: Session | null;
  /** True only when a fresh session was minted (non-null tenant switch). */
  rotated: boolean;
}

/** A session just created: its reference, and the only copy of its bearer. */
export interface IssuedSession {
  sessionId: string;
  /** The cookie/bearer value. Hand it to the client; never store or log it. */
  token: string;
}

/** Session data without a pending OIDC step-up intent (it is per session id). */
function withoutStepUpIntent(
  data: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const { [SESSION_DATA_KEYS.oidcStepUpIntent]: _intent, ...rest } = data ?? {};
  return rest;
}

/**
 * Options for SessionService
 */
export interface SessionServiceOptions extends SmrtClassOptions {
  /** Trusted local dataset scope, never a browser-supplied tenant selector. */
  localTenantId?: string;
  /**
   * Lifetime of sessions this service mints and renews, in seconds, or the
   * explicit `'never'` (default: 7 days).
   */
  defaultTTL?: SessionTtl;
  /** Cookie name (default: 'sid') */
  cookieName?: string;
  /** Whether to auto-extend sessions on access (default: false) */
  autoExtend?: boolean;
}

/**
 * SessionService provides high-level session management that combines
 * session storage with user and permission loading.
 *
 * This is the main service to use for session-based authentication.
 *
 * @example
 * ```typescript
 * const sessionService = await SessionService.create({
 *   db: { type: 'sqlite', url: 'app.db' },
 *   defaultTTL: 7 * 24 * 60 * 60, // 7 days
 * });
 *
 * // Create session after login
 * const { token } = await sessionService.createSession(userId, tenantId);
 * // Set the cookie to `token`; it is never available again.
 *
 * // Load session context on each request
 * const context = await sessionService.loadSessionContextByToken(cookieValue);
 * if (context) {
 *   console.log('User:', context.user.email);
 *   console.log('Permissions:', context.permissions);
 * }
 *
 * // Destroy session on logout
 * await sessionService.destroySessionByToken(cookieValue);
 * ```
 */
export class SessionService {
  private options: SessionServiceOptions;
  private sessionCollection!: SessionCollection;
  private userCollection!: UserCollection;
  private membershipCollection!: MembershipCollection;
  private tenantCollection!: TenantCollection;
  private permissionResolver!: PermissionResolver;
  private defaultTTL: SessionTtl;
  private autoExtend: boolean;

  constructor(options: SessionServiceOptions) {
    this.options = options;
    this.defaultTTL =
      options.defaultTTL === undefined
        ? DEFAULT_SESSION_TTL
        : options.defaultTTL;
    assertSessionTtlConfig(this.defaultTTL, 'defaultTTL');
    this.autoExtend = options.autoExtend ?? false;
  }

  /**
   * Initialize collections
   */
  async initialize(): Promise<void> {
    this.sessionCollection = await SessionCollection.create(this.options);
    this.userCollection = await UserCollection.create(this.options);
    this.membershipCollection = await MembershipCollection.create(this.options);
    this.tenantCollection = await TenantCollection.create(this.options);
    this.permissionResolver = await PermissionResolver.create(this.options, {
      localTenantId: this.options.localTenantId,
    });
  }

  /**
   * Create a new session for a user
   *
   * @param userId - The user ID
   * @param tenantId - Optional tenant context
   * @param options - Additional session options
   * @returns The row id, and the cookie/bearer token, which is not stored
   */
  async createSession(
    userId: string,
    tenantId?: string,
    options?: Partial<CreateSessionOptions>,
  ): Promise<IssuedSession> {
    if (this.options.localTenantId !== undefined) {
      if (!tenantId || tenantId !== this.options.localTenantId)
        throw new SessionMembershipError();
      const tenant = await this.tenantCollection.get({ id: tenantId });
      if (
        tenant?.status !== 'active' ||
        tenant.parentTenantId ||
        tenant.hierarchyPath
      )
        throw new SessionMembershipError();
    }
    const { session, token } = await this.sessionCollection.createSession({
      userId,
      tenantId,
      ttl: options?.ttl ?? this.defaultTTL,
      userAgent: options?.userAgent,
      ipAddress: options?.ipAddress,
      data: options?.data,
      authMethod: options?.authMethod,
      parentSessionId: options?.parentSessionId,
    });

    return { sessionId: session.id as string, token };
  }

  /**
   * Load the session a cookie or bearer value belongs to. Anything that is not
   * a token this server issued, a session row id included, is signed out.
   */
  async loadSessionContextByToken(
    token: string,
  ): Promise<SessionContext | null> {
    const id = await this.resolveSessionIdByToken(token);
    return id === null ? null : this.loadSessionContextById(id);
  }

  /** Resolve the stored row id; callers must still validate the session. */
  protected resolveSessionIdByToken(token: string): Promise<string | null> {
    return this.sessionCollection.findIdByToken(token);
  }

  /**
   * Load full session context (user + permissions) by row id, for a caller
   * that already authenticated the request (`locals.sessionId`). Never pass a
   * cookie or bearer. {@link loadSessionContextByToken} resolves through this
   * method, so an override here governs both.
   *
   * Returns null if session is invalid or user doesn't exist.
   *
   * A session bound to a tenant also loads as null while its user (or, for a
   * layered session, its parent's user) holds no active membership there,
   * direct or inherited from an ancestor (#6044). Nothing is recorded or
   * renewed for it. Removing or suspending a `Membership` also revokes the
   * sessions of that tenant for good; this check is the backstop for any other
   * loss, whose sessions validate again if access returns. It deliberately
   * does not load without a tenant:
   * optional tenant scoping does not filter when there is no tenant context.
   * Use {@link isSessionTenantRefusedByToken} to tell this from an invalid session.
   */
  async loadSessionContextById(
    sessionId: string,
  ): Promise<SessionContext | null> {
    return withoutPageReadScope(() =>
      this.resolveSessionContext(sessionId, true),
    );
  }

  /**
   * Revalidate an already authenticated, trusted session row id (such as
   * `locals.sessionId`) on this service's database executor. Checks the live
   * session, user, parent, membership and permissions without writing activity,
   * renewing the session, or marking it expired. Treat null as a refusal.
   * Use {@link loadSessionContextByToken} for request authentication and renewal.
   */
  async revalidateSessionContextById(
    sessionId: string,
  ): Promise<SessionContext | null> {
    return withoutPageReadScope(() =>
      this.resolveSessionContext(sessionId, false),
    );
  }

  private async resolveSessionContext(
    sessionId: string,
    recordActivity: boolean,
  ): Promise<SessionContext | null> {
    const findSession = (id: string) =>
      this.sessionCollection.findValidSession(id, {
        markExpired: recordActivity,
      });
    let activityRecorded = false;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const session = await findSession(sessionId);
      if (!session) return null;
      const { userId, tenantId, parentSessionId } = session;

      // Reject a principal that is already inactive before persisting activity.
      // Otherwise a suspended user's probe can keep extending an otherwise
      // valid session indefinitely even though no context is returned.
      const initialUser = await this.userCollection.get(userId);
      if (!initialUser?.isActive() || !initialUser.canHoldSession())
        return null;

      // A layered session is valid only while the session it rides on is
      // (#3276). Un-enrolling a device, or revoking its bearer, therefore
      // signs out every person on it without any cascade bookkeeping. Checked
      // before activity is persisted so an orphaned child cannot be kept
      // alive by probing it, mirroring the inactive-user rule above.
      let parent: SessionParentContext | null = null;
      if (session.isLayered()) {
        const parentSession = await findSession(parentSessionId as string);
        if (!parentSession) return null;
        // Layers do not nest: this check sees only the direct parent's row,
        // so a parent that is itself layered could be dead through ITS
        // parent while still looking live here. Fail closed.
        if (parentSession.isLayered()) return null;
        // A child never acts outside its parent's tenant, however it was
        // minted. A cleared (null) tenant context is narrower, so allowed.
        if (
          session.tenantId !== null &&
          session.tenantId !== parentSession.tenantId
        ) {
          return null;
        }
        const parentUser = await this.userCollection.get(parentSession.userId);
        if (!parentUser?.isActive() || !parentUser.canHoldSession())
          return null;
        if (!(await this.holdsTenant(parentSession))) return null;
        parent = {
          sessionId: parentSession.id as string,
          userId: parentSession.userId,
          tenantId: parentSession.tenantId,
          authMethod: parentSession.authMethod,
        };
      }

      let user = initialUser;
      if (recordActivity && !activityRecorded) {
        // Decide membership before persisting activity so use cannot keep a
        // session alive in a tenant it cannot access (#6044).
        if (!(await this.holdsTenant(session))) return null;

        if (!(await session.recordActivity(this.autoExtend, this.defaultTTL))) {
          return null;
        }
        activityRecorded = true;
        // A conflicting write can reload the session during activity. Start a
        // new snapshot if it changed identity or scope, without a second touch.
        if (
          session.userId !== userId ||
          session.tenantId !== tenantId ||
          session.parentSessionId !== parentSessionId
        )
          continue;

        const currentUser = await this.userCollection.get(userId);
        if (!currentUser?.isActive() || !currentUser.canHoldSession())
          return null;
        user = currentUser;
      }

      let permissions: string[] = [];
      let membership: Membership | null = null;
      let tenantAuthorization: SessionContext['tenantAuthorization'] = null;
      if (tenantId) {
        const resolvedMembership =
          await this.membershipCollection.findByUserAndTenant(userId, tenantId);
        membership = resolvedMembership?.isActive() ? resolvedMembership : null;

        // Pass the RAW row: an inactive direct membership pins resolution to
        // the empty set, while a missing row (null) lets the resolver apply
        // opt-in ancestor-membership inheritance (`Role.inheritsToDescendants`).
        const result = await this.permissionResolver.resolvePermissions(
          userId,
          tenantId,
          { membership: resolvedMembership },
        );
        // The membership can end, or the activity reload can move the row to
        // another tenant, after the check above. Ancestor-read permissions
        // select no membership and do not carry a session tenant.
        if (result.membershipId === null) return null;
        permissions = Array.from(result.permissions);
        tenantAuthorization = {
          membershipId: result.membershipId,
          inheritedFromTenantId: result.inheritedFromTenantId,
        };
      }

      // Bind identity, tenant and permissions to one authoritative session
      // state. Routine activity may advance the revision without invalidating
      // this snapshot; security-bearing field changes require reconstruction.
      const current = await findSession(sessionId);
      if (!current) return null;
      if (
        current.userId !== userId ||
        current.tenantId !== tenantId ||
        current.parentSessionId !== parentSessionId
      )
        continue;
      if (parent) {
        const currentParent = await findSession(parent.sessionId);
        if (!currentParent || currentParent.isLayered()) return null;
        if (
          currentParent.userId !== parent.userId ||
          currentParent.tenantId !== parent.tenantId ||
          currentParent.authMethod !== parent.authMethod
        )
          continue;
      }

      // The latest ceiling caps whatever the person's membership resolved to.
      const permissionCeiling = current.getPermissionCeiling();
      if (permissionCeiling) {
        const allowed = new Set(permissionCeiling);
        permissions = permissions.filter((slug) => allowed.has(slug));
      }

      return {
        user,
        membership,
        permissions,
        tenantAuthorization,
        tenantId,
        sessionId: current.id as string,
        authMethod: current.authMethod,
        parent,
        permissionCeiling,
        reauthenticatedAt: current.getReauthenticatedAt(),
        expiresAt: current.expiresAt,
        idleSeconds: current.getIdleSeconds(),
        neverExpires: current.isNeverExpiring(),
      };
    }
    return null;
  }

  /**
   * Whether the bearer of a stored, unexpired session (live, or revoked when the membership
   * ended) belongs to a tenant (or has a parent in one) that is no longer
   * covered by an active or inherited membership. For callers that must not
   * treat such a caller as anonymous. Records no activity.
   */
  async isSessionTenantRefusedByToken(token: string): Promise<boolean> {
    const sessionId = await this.sessionCollection.findIdByToken(token);
    if (sessionId === null) return false;
    const session = await this.unexpiredSession(sessionId);
    if (!session) return false;
    if (!(await this.holdsTenant(session))) return true;
    if (!session.isLayered()) return false;
    const parent = await this.unexpiredSession(
      session.parentSessionId as string,
    );
    if (!parent) return false;
    if (!(await this.holdsTenant(parent))) return true;
    // A revoked layer with a cleared tenant was revoked for its parent's.
    if (session.tenantId || !session.isRevoked()) return false;
    const { userId } = session;
    return !(await this.holdsTenant({ userId, tenantId: parent.tenantId }));
  }

  private async unexpiredSession(sessionId: string): Promise<Session | null> {
    const live = await this.sessionCollection.findValidSession(sessionId, {
      markExpired: false,
    });
    if (live) return live;
    const stored = await this.sessionCollection.get(sessionId);
    return stored?.isRevoked() && !stored.isExpired() ? stored : null;
  }

  /** Whether the session names no tenant, or one its user holds. */
  private async holdsTenant(
    session: Pick<Session, 'userId' | 'tenantId'>,
  ): Promise<boolean> {
    const { userId, tenantId } = session;
    if (!tenantId) return true;
    const direct = await this.membershipCollection.findByUserAndTenant(
      userId,
      tenantId,
    );
    // A direct row pins the answer: an inactive one blocks inheritance.
    if (direct) return direct.isActive();
    const inherited = await this.permissionResolver.resolvePermissions(
      userId,
      tenantId,
      { membership: null },
    );
    return inherited.membershipId !== null;
  }

  /**
   * Authenticate a device bearer for an exact server-selected target. The
   * resulting scope carries no general-purpose authentication or permissions.
   */
  async resolveDeviceEnrollment(
    token: string,
    expected: DeviceEnrollmentScope,
  ): Promise<DeviceEnrollmentScope | null> {
    if (!isDeviceEnrollmentScope(expected)) return null;
    const sessionId = await this.sessionCollection.findIdByToken(token);
    if (sessionId === null) return null;

    const scope = { ...expected };
    if (!(await this.sessionCollection.findDeviceEnrollment(sessionId, scope)))
      return null;

    const [membership, user, tenant] = await Promise.all([
      this.membershipCollection.findByUserAndTenant(
        scope.userId,
        scope.tenantId,
      ),
      this.userCollection.get(scope.userId),
      this.tenantCollection.get(scope.tenantId),
    ]);
    if (
      !membership?.isActive() ||
      membership.id !== scope.membershipId ||
      !user?.isActive() ||
      !user.canHoldSession() ||
      !tenant?.isActive()
    )
      return null;

    // Re-read the binding after authority checks so a completed concurrent
    // revocation cannot be hidden by the original snapshot.
    return (await this.sessionCollection.findDeviceEnrollment(sessionId, scope))
      ? scope
      : null;
  }

  /**
   * Revoke the exact device generation by its public handle. The host must
   * authorize revocation and supply the binding from trusted state.
   */
  async revokeDeviceEnrollment(
    expected: DeviceEnrollmentScope,
  ): Promise<boolean> {
    if (!isDeviceEnrollmentScope(expected)) return false;
    return this.sessionCollection.revokeDeviceEnrollment({ ...expected });
  }

  /**
   * Get the initialized database connection backing this session service.
   */
  getDatabase() {
    return this.sessionCollection.db;
  }

  /**
   * Refresh session (extend expiry, update lastAccessed)
   */
  async refreshSession(sessionId: string): Promise<boolean> {
    return this.sessionCollection.touch(sessionId, true, this.defaultTTL);
  }

  /** Whether the stored session still validates. Records no activity. */
  async isSessionLive(sessionId: string): Promise<boolean> {
    return (await this.sessionCollection.findValidSession(sessionId)) !== null;
  }

  /** The live session's row id for a bearer. Records no activity. */
  async findLiveSessionIdByToken(token: string): Promise<string | null> {
    const id = await this.sessionCollection.findIdByToken(token);
    return id !== null && (await this.isSessionLive(id)) ? id : null;
  }

  /**
   * Read the stored session row (and its parent row for a layered session) for
   * a cookie or bearer token without recording activity or mutating the row
   * (#6488). Returns `null` when no live session matches the token.
   */
  async inspectSessionByToken(
    token: string,
  ): Promise<SessionCookieInspection | null> {
    const id = await this.sessionCollection.findIdByToken(token);
    if (id === null) return null;
    const session = await this.sessionCollection.findValidSession(id);
    if (!session) return null;
    let parent: SessionCookieParentInspection | null = null;
    if (session.isLayered()) {
      const parentSession = await this.sessionCollection.findValidSession(
        session.parentSessionId as string,
      );
      if (parentSession) {
        parent = {
          sessionId: parentSession.id as string,
          authMethod: parentSession.authMethod,
          data: { ...(parentSession.data ?? {}) },
        };
      }
    }
    return {
      sessionId: session.id as string,
      authMethod: session.authMethod,
      data: { ...(session.data ?? {}) },
      parentSessionId: session.parentSessionId ?? null,
      parent,
    };
  }

  /** Sign out the session a cookie or bearer value belongs to. */
  async destroySessionByToken(token: string): Promise<boolean> {
    const id = await this.sessionCollection.findIdByToken(token);
    return id === null ? false : this.destroySession(id);
  }

  /**
   * Destroy a session (revoke it) by row id. Throws on a bearer token; use
   * {@link destroySessionByToken} for a cookie or bearer.
   */
  async destroySession(sessionId: string): Promise<boolean> {
    const revoked = await this.sessionCollection.revokeSession(sessionId);
    if (revoked) {
      // Children are already invalid (liveness rule); mark them so session
      // listings and audits agree with what the user experiences.
      await this.sessionCollection.revokeChildren(sessionId).catch(() => 0);
    }
    return revoked;
  }

  /**
   * The parent session id of a live layered session, or null. Records no
   * activity: for callers that must vet the parent before the child is
   * accepted and its idle expiry extended.
   */
  async getParentSessionId(sessionId: string): Promise<string | null> {
    const session = await this.sessionCollection.findValidSession(sessionId);
    return session?.isLayered() ? session.parentSessionId : null;
  }

  /**
   * Revoke the active sessions layered on `parentSessionId`, optionally
   * sparing one — the hand-over on a single-occupant device (#3276).
   */
  async destroyChildSessions(
    parentSessionId: string,
    options: { exceptSessionId?: string } = {},
  ): Promise<number> {
    return this.sessionCollection.revokeChildren(parentSessionId, options);
  }

  /**
   * Revoke a user's sessions established through one auth method — e.g.
   * every PIN session after an administrator resets that user's PIN.
   */
  async destroyUserSessionsByAuthMethod(
    userId: string,
    authMethod: SessionAuthMethod,
    options: { exceptSessionId?: string } = {},
  ): Promise<number> {
    return this.sessionCollection.revokeUserSessionsByAuthMethod(
      userId,
      authMethod,
      options,
    );
  }

  /**
   * Destroy all sessions for a user (logout from all devices)
   */
  async destroyAllUserSessions(
    userId: string,
    options: { exceptSessionId?: string } = {},
  ): Promise<number> {
    return this.sessionCollection.revokeUserSessions(userId, options);
  }

  /**
   * Switch tenant context for a session.
   *
   * A session's `tenantId` is the tenant-isolation key for every `@TenantScoped`
   * query, so it must never be set to a tenant the session's user is not an
   * active member of — otherwise a caller could read/write another tenant's data
   * by feeding an arbitrary id here (e.g. straight from untrusted form data).
   *
   * Fail-closed (#1400): the user's ACTIVE membership in the target tenant is
   * verified BEFORE any write. A non-member switch returns
   * `{ switched: false, ... }` and mutates nothing.
   *
   * ROTATION (#1354 follow-up): a successful switch into a non-null tenant
   * mints a BRAND-NEW session (fresh bearer, fresh TTL) for the same user with
   * the new tenant, then REVOKES the old session — so any captured pre-switch
   * bearer immediately stops validating, shrinking the blast radius of a leaked
   * credential across a privilege/tenant boundary. The device context
   * (user agent, IP, custom data) carries over to the new session. Callers MUST
   * persist the returned `token` (e.g. re-set the cookie).
   *
   * Passing `null` clears the tenant context, is always allowed, and stays
   * in-place (no rotation — there is no privilege boundary being crossed).
   *
   * @returns A {@link SwitchTenantResult}; check `switched` for success.
   */
  async switchTenant(
    sessionId: string,
    tenantId: string | null,
  ): Promise<SwitchTenantResult> {
    if (tenantId === null) return this.switchTenantLocked(sessionId, tenantId);
    const db = this.sessionCollection.db;
    const perform = async (tx: typeof db) => {
      const bound = await SessionService.create({
        ...this.options,
        db: tx,
        _reuseInitializedDb: true,
        _deferRuntimeInitialization: true,
      });
      return bound.switchTenantLocked(sessionId, tenantId);
    };
    const result = isDatabaseTransactionActive(db)
      ? await this.switchTenantLocked(sessionId, tenantId)
      : await withEmbeddedWriteTransaction(db, isEmbeddedDatabase(db), perform);
    if (result.switched && result.session) {
      const membership = await this.membershipCollection.findByUserAndTenant(
        result.session.userId,
        tenantId,
      );
      if (membership?.isActive()) await this.rememberTenant(membership);
      // Return a session bound to the original executor, not the completed tx.
      result.session = await this.sessionCollection.get(
        result.sessionId as string,
      );
    }
    return result;
  }

  private async switchTenantLocked(
    sessionId: string,
    tenantId: string | null,
  ): Promise<SwitchTenantResult> {
    const failClosed: SwitchTenantResult = {
      switched: false,
      sessionId: null,
      token: null,
      session: null,
      rotated: false,
    };

    let session = await this.sessionCollection.findValidSession(sessionId);
    if (!session) return failClosed;

    // Clearing the tenant context crosses no privilege boundary, so keep the
    // existing session in place (no rotation needed).
    if (tenantId === null) {
      const ok = await this.sessionCollection.setSessionTenant(sessionId, null);
      if (!ok) return failClosed;
      const updated = await this.sessionCollection.findValidSession(sessionId);
      return {
        switched: true,
        sessionId,
        token: null,
        session: updated,
        rotated: false,
      };
    }

    const locked = await this.sessionCollection.lockMemberships([
      session.userId,
    ]);
    // Removal may have committed while we waited for the membership row.
    session = await this.sessionCollection.findValidSession(sessionId);
    if (!session) return failClosed;

    // A layered session (#3276) inherits its tenant scope from the session
    // it rides on and may never widen it: a person signed in by PIN on a
    // tenant's tablet stays inside that tenant.
    if (session.isLayered()) {
      const parentSession = await this.sessionCollection.findValidSession(
        session.parentSessionId as string,
      );
      if (!parentSession || parentSession.tenantId !== tenantId) {
        return failClosed;
      }
    }

    // Fail-closed membership check BEFORE any write.
    const membership = await this.membershipCollection.findByUserAndTenant(
      session.userId,
      tenantId,
    );
    if (
      !membership?.id ||
      !locked.has(membership.id) ||
      !membership.isActive()
    ) {
      return failClosed;
    }

    // A layered session is never rotated. Its only permitted target is its
    // parent's tenant, so no privilege boundary is crossed; and a rotation
    // would mint a replacement that the revocation sweeps layered sessions
    // depend on (PIN reset or clear, hand-over, parent sign-out) read too
    // early to see — a leaked bearer could outrun its own revocation by
    // switching in a loop. Same tenant is a no-op; a cleared context is
    // restored in place.
    if (session.isLayered()) {
      if (session.tenantId !== tenantId) {
        const ok = await this.sessionCollection.setSessionTenant(
          sessionId,
          tenantId,
        );
        if (!ok) return failClosed;
      }
      const current = await this.sessionCollection.findValidSession(sessionId);
      if (!current) return failClosed;
      return {
        switched: true,
        sessionId,
        token: null,
        session: current,
        rotated: false,
      };
    }

    // Revoke the old session before minting the fresh one. The membership
    // lock and both writes remain in the same transaction. If a write fails,
    // the original context is retained and no new credential is issued.
    await this.sessionCollection.revokeSession(sessionId);
    // Anything layered on the old id is already invalid; mark it so listings
    // agree (a device switching tenant signs its people out).
    await this.sessionCollection.revokeChildren(sessionId).catch(() => 0);
    const created = await this.sessionCollection.createSession({
      userId: session.userId,
      tenantId,
      ttl: this.rotationTtl(session),
      userAgent: session.userAgent,
      ipAddress: session.ipAddress,
      // Rotation must not launder the session's age: carry the ORIGINAL
      // authentication time forward (a malformed stamp stays malformed, so
      // it stays stale), or consumers that require a recent sign-in would
      // see a brand new `created_at`.
      data: {
        ...withoutStepUpIntent(session.data),
        [SESSION_DATA_KEYS.authenticatedAt]:
          session.data?.[SESSION_DATA_KEYS.authenticatedAt] ??
          (session.created_at instanceof Date
            ? session.created_at.toISOString()
            : new Date(0).toISOString()),
      },
      authMethod: session.authMethod,
      parentSessionId: session.parentSessionId,
    });

    return {
      switched: true,
      sessionId: created.session.id as string,
      token: created.token,
      session: created.session,
      rotated: true,
    };
  }

  /**
   * Lifetime of the replacement row on rotation: the session's own non-expiry
   * or idle timeout, else this service's lifetime. Under a `'never'` policy an
   * expiring session keeps what it had left; rotation never makes it
   * non-expiring.
   */
  private rotationTtl(session: Session): SessionTtl {
    if (session.isNeverExpiring()) return SESSION_NEVER_EXPIRES;
    const idle = session.getIdleSeconds();
    if (idle !== null) return idle;
    if (this.defaultTTL !== SESSION_NEVER_EXPIRES) return this.defaultTTL;
    return Math.ceil(
      (new Date(session.expiresAt).getTime() - Date.now()) / 1000,
    );
  }

  /**
   * Record the tenant a user just switched into (#5358). Best effort: a failed
   * write must never fail or undo a switch that already succeeded.
   */
  private async rememberTenant(membership: Membership): Promise<void> {
    try {
      // A concurrent removal may have won after the switch committed. Never
      // save a stale active Membership just to update this convenience hint.
      await this.membershipCollection.db.query(
        'UPDATE memberships SET last_selected_at = ? WHERE id = ? AND status = ?',
        new Date().toISOString(),
        membership.id,
        'active',
      );
    } catch {
      // The remembered tenant is a convenience hint; ignore write failures.
    }
  }

  /**
   * The tenant `userId` last switched a session into, for an app's sign-in step
   * to resume (#5358). Usable while the session is still tenantless.
   *
   * Returns the tenant id only while the user still holds an ACTIVE membership
   * there AND the tenant is ACTIVE; a removed or suspended membership, an
   * inactive tenant, or no recorded switch returns `null` (the next most
   * recently selected valid tenant is NOT substituted). Grants nothing: the app
   * must still call `switchTenant()` / `switchSessionTenant()`, which runs the
   * normal membership checks. Clearing the tenant (`switchTenant(id, null)`)
   * does not forget it. The value is per user and never crosses users.
   */
  async lastActiveTenantFor(userId: string): Promise<string | null> {
    if (!userId) return null;
    const all = await this.membershipCollection.findByUser(userId);
    const latest = all
      .filter((m) => m.lastSelectedAt)
      .sort(
        (a, b) =>
          (b.lastSelectedAt as Date).getTime() -
          (a.lastSelectedAt as Date).getTime(),
      )[0];
    if (!latest?.isActive() || !latest.tenantId) return null;
    const tenant = await this.tenantCollection.get({ id: latest.tenantId });
    return tenant?.isActive() ? latest.tenantId : null;
  }

  /**
   * Get all active sessions for a user (for "manage sessions" UI)
   */
  async getUserSessions(userId: string) {
    return this.sessionCollection.findByUser(userId);
  }

  /**
   * Clean up expired sessions (run periodically)
   */
  async cleanupExpiredSessions(): Promise<number> {
    return this.sessionCollection.deleteExpired();
  }

  /**
   * Check if a permission is granted for the session
   */
  async hasPermission(sessionId: string, permission: string): Promise<boolean> {
    const context = await this.loadSessionContextById(sessionId);
    if (!context) return false;
    return context.permissions.includes(permission);
  }

  /**
   * Get session data
   */
  async getSessionData<T>(
    sessionId: string,
    key: string,
  ): Promise<T | undefined> {
    return this.sessionCollection.getSessionData<T>(sessionId, key);
  }

  /**
   * Set session data
   */
  async setSessionData(
    sessionId: string,
    key: string,
    value: unknown,
  ): Promise<boolean> {
    return this.sessionCollection.setSessionData(sessionId, key, value);
  }

  /**
   * Static factory method
   */
  static async create(options: SessionServiceOptions): Promise<SessionService> {
    const service = new SessionService(options);
    await service.initialize();
    return service;
  }
}
