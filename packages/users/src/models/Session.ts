/**
 * Session model - Server-side session management for authenticated users
 * @packageDocumentation
 */

import {
  field,
  foreignKey,
  SmrtObject,
  type SmrtObjectOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { SessionStatus } from '../types/index.js';

/**
 * Constructor options for {@link Session}.
 */
export interface SessionOptions extends SmrtObjectOptions {
  userId?: string;
  tenantId?: string | null;
  status?: SessionStatus;
  /** Accepts a Date or any value the Date constructor can coerce. */
  expiresAt?: Date | string | number;
  userAgent?: string;
  ipAddress?: string;
  /** Accepts a Date or any value the Date constructor can coerce. */
  lastAccessedAt?: Date | string | number;
  data?: Record<string, unknown>;
  authMethod?: SessionAuthMethod | null;
  parentSessionId?: string | null;
}

/**
 * How a session was established. Server-set at mint time, never trusted from
 * the client. Hosts may use any string for their own flows; these are the
 * values this package mints.
 */
export type SessionAuthMethod =
  | 'oidc'
  | 'magic-link'
  | 'terminal'
  | 'mobile'
  | 'device-enrollment'
  | 'pin'
  | (string & {});

/**
 * Auth methods this package issues to non-browser clients (CLI, mobile app,
 * device enrollment). Hosts passing `refuseCookieSessions: true` to
 * `createSessionHandler` refuse these sessions (and any layered session whose
 * parent uses one) when presented as a cookie, while keeping them valid via
 * `Authorization: Bearer`.
 */
export const DEFAULT_BEARER_ONLY_AUTH_METHODS: readonly string[] =
  Object.freeze(['terminal', 'mobile', 'device-enrollment']);

/**
 * Sign-in methods whose mint counts as a fresh authentication for step-up
 * (#4841): the person proved a password or a passkey right now. `oidc` and
 * `magic-link` do not count: an identity provider's existing browser login or
 * the device's own mail app completes them without the person present, so an
 * unlocked stolen device could mint one. `terminal` approval (any holder of a
 * stale session can mint one), `pin`, `mobile` and host-defined methods never
 * count either.
 */
export const STEP_UP_SIGN_IN_AUTH_METHODS: readonly string[] = Object.freeze([
  'password',
  'passkey',
]);

/**
 * Default session TTL: 7 days in seconds
 */
export const DEFAULT_SESSION_TTL = 7 * 24 * 60 * 60;

/**
 * The explicit no-expiry lifetime. Never a default: only this exact string
 * mints a session without an expiry; a missing, zero, negative or unreadable
 * lifetime never does.
 */
export const SESSION_NEVER_EXPIRES = 'never';

/** A session lifetime: seconds, or the explicit {@link SESSION_NEVER_EXPIRES}. */
export type SessionTtl = number | typeof SESSION_NEVER_EXPIRES;

/** `expiresAt` of a non-expiring session: the column stays a real datetime. */
export const SESSION_NEVER_EXPIRES_AT = '9999-12-31T00:00:00.000Z';

/** Longest cookie lifetime browsers honour (400 days). */
export const MAX_SESSION_COOKIE_MAX_AGE = 400 * 24 * 60 * 60;

/** Longest numeric lifetime a configuration may name: 10 years. */
export const MAX_SESSION_TTL_SECONDS = 10 * 365 * 24 * 60 * 60;

/**
 * Refuse a configured lifetime that is not `'never'` or a whole number of
 * seconds from 1 to {@link MAX_SESSION_TTL_SECONDS}. For service and handler
 * options, so a bad value fails at construction instead of at sign-in.
 */
export function assertSessionTtlConfig(
  value: unknown,
  name: string,
): asserts value is SessionTtl {
  if (value === SESSION_NEVER_EXPIRES) return;
  if (
    !Number.isInteger(value) ||
    (value as number) < 1 ||
    (value as number) > MAX_SESSION_TTL_SECONDS
  ) {
    throw new Error(
      `${name} must be a whole number of seconds from 1 to ${MAX_SESSION_TTL_SECONDS}, or '${SESSION_NEVER_EXPIRES}'.`,
    );
  }
}

/** Refuse a lifetime that is neither `'never'` nor a finite number. */
export function assertSessionTtl(ttl: SessionTtl): void {
  if (ttl !== SESSION_NEVER_EXPIRES && !Number.isFinite(Number(ttl))) {
    throw new Error(
      `Session lifetime must be a number of seconds or '${SESSION_NEVER_EXPIRES}'.`,
    );
  }
}

/**
 * Reserved {@link Session.data} keys this package writes at mint time and
 * enforces on every load (#3276). Server-set only: never copy client input
 * into them, and do not overwrite them through `setSessionData`.
 */
export const SESSION_DATA_KEYS = {
  /** `string[]` of permission slugs the session's resolved set is intersected with. */
  permissionCeiling: 'permissionCeiling',
  /** ISO timestamp after which the session is invalid whatever its activity. */
  absoluteExpiresAt: 'absoluteExpiresAt',
  /** Sliding idle timeout in seconds, applied on every recorded activity. */
  idleSeconds: 'idleSeconds',
  /**
   * `true` on a session minted with the `'never'` lifetime. Written only by
   * `SessionCollection.createSession` from its `ttl` (a caller-supplied value
   * is dropped), carried by tenant-switch rotation, and refused by
   * `setSessionData`. Revocation and an absolute cap still end the session.
   */
  neverExpires: 'neverExpires',
  /**
   * ISO timestamp of the out-of-band proof (a recovery link, an operator-
   * issued code) a host verified before minting this session (#3905). Set
   * only by the host's recovery flow at mint; it is what
   * `PasswordCredentialService.replaceForgottenPassword` measures freshness
   * from, and it survives tenant-switch rotation (unlike the row's
   * `created_at`).
   */
  outOfBandProofAt: 'outOfBandProofAt',
  /**
   * ISO timestamp of the original authentication, carried forward when
   * tenant-switch rotation mints a replacement row (whose own `created_at`
   * is new). Written only by `SessionService.switchTenant`; never from client
   * input, and `setSessionData` refuses it. Absent on a session that has not
   * rotated, where `created_at` is the authentication time. See
   * {@link Session.getAuthenticatedAt}.
   */
  authenticatedAt: 'authenticatedAt',
  /**
   * ISO timestamp of the last step-up: a fresh password check made on this
   * already-signed-in session (#4841). Written only by
   * `SessionCollection.markReauthenticated` after the credential was verified;
   * never from client input (`setSessionData` refuses it), never moved by
   * `extend()`/activity, carried forward unchanged by tenant-switch rotation
   * and gone with the session. See {@link Session.getReauthenticatedAt}.
   */
  reauthenticatedAt: 'reauthenticatedAt',
  /**
   * The pending OIDC step-up intent of this session: the authorization
   * transaction (state, nonce, PKCE verifier) of a re-authentication the
   * session itself started, with its expiry. Written only by
   * `SessionCollection.recordStepUpIntent`, consumed (removed) by
   * `SessionCollection.takeStepUpIntent` on the callback, so it is single use
   * and dies with the session. Never from client input (`setSessionData`
   * refuses it).
   */
  oidcStepUpIntent: 'oidcStepUpIntent',
  /**
   * The pending OIDC account-link intent of this session (#5760): the
   * authorization transaction of a "connect this provider" request the
   * signed-in person started, with its expiry. Written only by
   * `SessionCollection.recordLinkIntent`, consumed (removed) by
   * `SessionCollection.takeLinkIntent` on the callback, so it is single use
   * and dies with the session. Never from client input (`setSessionData`
   * refuses it).
   */
  oidcLinkIntent: 'oidcLinkIntent',
  /**
   * Row id of the passkey (`users_passkey_credentials`) a session was signed
   * in with. Set only by `PasskeyCredentialService` at mint; it decides which
   * session a passkey removal ends. Never from client input, and
   * `setSessionData` refuses it.
   */
  passkeyCredentialId: 'passkeyCredentialId',
  /**
   * When `true`, marks a session as bearer-only so cookie session handlers
   * configured with `refuseCookieSessions: true` ignore it when presented in a
   * cookie while leaving `Authorization: Bearer` loading untouched (#6488).
   */
  bearerOnly: 'bearerOnly',
} as const;

/**
 * Expiry for a session minted or extended now: `ttlSeconds` ahead, bounded by
 * an absolute cap in `data` (an unreadable cap fails closed as already past).
 */
export function resolveSessionExpiry(
  ttlSeconds: SessionTtl,
  data: Record<string, unknown> | undefined,
): Date {
  const next =
    ttlSeconds === SESSION_NEVER_EXPIRES
      ? Date.parse(SESSION_NEVER_EXPIRES_AT)
      : Date.now() + ttlSeconds * 1000;
  const raw = data?.[SESSION_DATA_KEYS.absoluteExpiresAt];
  if (raw === undefined || raw === null) return new Date(next);
  const cap =
    typeof raw === 'string' || typeof raw === 'number'
      ? new Date(raw).getTime()
      : Number.NaN;
  return new Date(Number.isNaN(cap) ? 0 : Math.min(next, cap));
}

/**
 * Generate the row id of a session. It names the row and is not a credential:
 * the bearer is a separate random token whose hash is stored on the row.
 */
export function generateSessionId(): string {
  return crypto.randomUUID();
}

/**
 * Session represents an authenticated user session.
 *
 * Sessions are stored server-side and linked to users. The cookie (or bearer
 * header) carries a random token; the row stores only its SHA-256 in
 * `tokenHash` and is found by that. `id` is a reference, never a credential.
 *
 * @example
 * ```typescript
 * // Mint through SessionCollection.createSession: it refuses principals
 * // that may never hold a session (#5245).
 * const { session, token } = await sessions.createSession({
 *   userId: user.id,
 *   tenantId: tenant.id,
 *   ttl: 7 * 24 * 60 * 60,
 *   userAgent: request.headers.get('user-agent'),
 *   ipAddress: getClientAddress(event)
 * });
 * ```
 */
@smrt({
  // A credential table: the change feed must never record or serve its rows
  // or their write timing. See smrt-core's `change-feed-sensitivity` (#2937).
  sensitive: true,
  // Sessions should not be exposed via public API for security
  api: { include: ['get', 'delete'] },
  mcp: { include: [] },
  // #3742: no generated CLI either — a `cli` config without `include` is full
  // CRUD, and even `include: []` exposes public custom methods.
  cli: false,
})
export class Session extends SmrtObject {
  /**
   * User who owns this session
   */
  @foreignKey('User')
  @field({ description: 'The person signed in through this session.' })
  userId: string = '';

  /**
   * Tenant context for this session (for multi-tenant apps)
   * Null means no tenant context selected
   */
  @foreignKey('Tenant', { nullable: true })
  tenantId: string | null = null;

  /**
   * Session status
   */
  @field({
    description: 'Whether this sign-in session is active or has ended.',
    type: 'text',
  })
  status: SessionStatus = SessionStatus.ACTIVE;

  /**
   * Session expiration time
   *
   * Indexed: `deleteExpired()` — and the retention sweep that now schedules it
   * (#2375) — scans this column on every pass.
   */
  @field({
    description:
      'When this session expires unless renewed within its allowed limits.',
    type: 'datetime',
    indexed: true,
  })
  expiresAt: Date = new Date();

  /**
   * User agent string from the browser
   */
  @field({
    description:
      'The browser or device reported when this session was created.',
  })
  userAgent: string = '';

  /**
   * IP address of the client
   */
  @field({ description: 'The network address reported for this session.' })
  ipAddress: string = '';

  /**
   * Last activity timestamp (updated on each request)
   */
  @field({ description: 'When this session was last used.' })
  lastAccessedAt: Date = new Date();

  /**
   * Custom session data (JSON serializable)
   */
  @field({
    description: 'Additional session details maintained by your application.',
  })
  data: Record<string, unknown> = {};

  /**
   * Authentication channel that established this session (#3276, #2944).
   * Null for sessions minted before this column existed or by hosts that do
   * not set it.
   */
  @field({
    description: 'The sign-in method used to establish this session.',
    type: 'text',
    nullable: true,
  })
  authMethod: SessionAuthMethod | null = null;

  /**
   * Server-issued device enrollment binding. A non-null value identifies an
   * enrolled session independently of its application-defined auth method or
   * custom data. Existing ordinary rows have no binding.
   */
  @field({ type: 'text', nullable: true, readonly: true, sensitive: true })
  readonly deviceEnrollmentBinding: string | null = null;

  /**
   * SHA-256 (hex) of the session's bearer token. The token itself is returned
   * once, when the session is created, and is stored nowhere.
   *
   * Null means no bearer exists: a terminal approval whose device code has not
   * been exchanged yet, or a session created before tokens were hashed. Such a
   * row never validates, by token or by id.
   */
  @field({
    type: 'text',
    nullable: true,
    unique: true,
    readonly: true,
    sensitive: true,
  })
  readonly tokenHash: string | null = null;

  /**
   * Session this one is layered on — the enrolled device's bearer session
   * under a per-person PIN session, for instance. A child is valid only while
   * its parent is, so revoking the device signs out everyone on it.
   *
   * A native UUID column where the engine has one, like every other session
   * id reference, but deliberately not a foreign key: a self-referencing FK would cascade
   * the retention sweep's parent deletes, and the liveness rule in
   * `SessionService.loadSessionContextById` already makes an orphan invalid.
   *
   * A row id, not a bearer: it cannot be traded for the parent's session.
   * Kept out of public serialization as an internal reference.
   *
   * Indexed: `SessionCollection.findChildren()` and the sign-out cascade
   * query by this column.
   */
  @field({ sqlType: 'UUID', nullable: true, indexed: true, sensitive: true })
  parentSessionId: string | null = null;

  constructor(
    options: SessionOptions & {
      deviceEnrollmentBinding?: string | null;
      tokenHash?: string | null;
    } = {},
  ) {
    super(options);
    if (options.userId !== undefined) this.userId = options.userId;
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.status !== undefined) this.status = options.status;
    if (options.expiresAt !== undefined) {
      this.expiresAt =
        options.expiresAt instanceof Date
          ? options.expiresAt
          : new Date(options.expiresAt);
    }
    if (options.userAgent !== undefined) this.userAgent = options.userAgent;
    if (options.ipAddress !== undefined) this.ipAddress = options.ipAddress;
    if (options.lastAccessedAt !== undefined) {
      this.lastAccessedAt =
        options.lastAccessedAt instanceof Date
          ? options.lastAccessedAt
          : new Date(options.lastAccessedAt);
    }
    if (options.data !== undefined) this.data = options.data;
    if (options.authMethod !== undefined) this.authMethod = options.authMethod;
    this.deviceEnrollmentBinding = options.deviceEnrollmentBinding ?? null;
    this.tokenHash = options.tokenHash ?? null;
    if (options.parentSessionId !== undefined) {
      this.parentSessionId = options.parentSessionId;
    }
  }

  /** True when this session is layered on another one. */
  isLayered(): boolean {
    return this.parentSessionId !== null && this.parentSessionId !== '';
  }

  /**
   * Whether this session may step up (#4841) at all: a first-class session,
   * not a layered or PIN one, with no permission ceiling. Every step-up method
   * (password, OIDC, magic link) requires it.
   */
  isStepUpEligible(): boolean {
    return (
      !this.isLayered() &&
      this.authMethod !== 'pin' &&
      this.getPermissionCeiling() === null
    );
  }

  /**
   * Absolute expiry cap (`data.absoluteExpiresAt`), or null when the session
   * has none. An unreadable value fails closed as "already passed".
   */
  getAbsoluteExpiry(): Date | null {
    const raw = this.data?.[SESSION_DATA_KEYS.absoluteExpiresAt];
    if (raw === undefined || raw === null) return null;
    const parsed =
      typeof raw === 'string' || typeof raw === 'number'
        ? new Date(raw)
        : new Date(Number.NaN);
    return Number.isNaN(parsed.getTime()) ? new Date(0) : parsed;
  }

  /**
   * Sliding idle timeout (`data.idleSeconds`), or null when the session uses
   * the resolving service's TTL policy.
   */
  getIdleSeconds(): number | null {
    const raw = this.data?.[SESSION_DATA_KEYS.idleSeconds];
    return typeof raw === 'number' && Number.isFinite(raw) && raw > 0
      ? raw
      : null;
  }

  /** True for a session minted with the `'never'` lifetime. */
  isNeverExpiring(): boolean {
    return (
      this.data?.[SESSION_DATA_KEYS.neverExpires] === true &&
      this.getIdleSeconds() === null &&
      this.getAbsoluteExpiry() === null
    );
  }

  /**
   * When the person authenticated: `data.authenticatedAt` when present, else
   * the row's `created_at`. A present but malformed or future stamp returns
   * null, which callers must treat as "not fresh" (fail closed). Also null
   * when there is no usable `created_at`.
   */
  getAuthenticatedAt(): Date | null {
    const raw = this.data?.[SESSION_DATA_KEYS.authenticatedAt];
    if (raw !== undefined && raw !== null) {
      const at = typeof raw === 'string' ? new Date(raw) : null;
      if (!at || Number.isNaN(at.getTime())) return null;
      // A stamp from the future (beyond clock skew) was not written by us.
      if (at.getTime() > Date.now() + 30_000) return null;
      return at;
    }
    const created = this.created_at;
    return created instanceof Date && !Number.isNaN(created.getTime())
      ? created
      : null;
  }

  /**
   * When the person last proved a credential on this session (#4841): the
   * newer of the step-up stamp (`data.reauthenticatedAt`) and the sign-in time
   * ({@link Session.getAuthenticatedAt}), the latter counting only for an
   * interactive sign-in method in {@link STEP_UP_SIGN_IN_AUTH_METHODS}. A
   * `terminal`, `pin`, `mobile` or host-defined session proves nothing about
   * the person at mint. A present but malformed step-up stamp returns null
   * (fail closed, even if the sign-in time is fresh).
   */
  getReauthenticatedAt(): Date | null {
    const raw = this.data?.[SESSION_DATA_KEYS.reauthenticatedAt];
    let stepUp: Date | null = null;
    if (raw !== undefined && raw !== null) {
      const at = typeof raw === 'string' ? new Date(raw) : null;
      if (!at || Number.isNaN(at.getTime())) return null;
      stepUp = at;
    }
    const signIn =
      typeof this.authMethod === 'string' &&
      STEP_UP_SIGN_IN_AUTH_METHODS.includes(this.authMethod)
        ? this.getAuthenticatedAt()
        : null;
    if (stepUp && signIn) return stepUp > signIn ? stepUp : signIn;
    return stepUp ?? signIn;
  }

  /**
   * Permission ceiling (`data.permissionCeiling`), or null when the session
   * has none. A present but malformed value fails closed as an empty ceiling.
   */
  getPermissionCeiling(): string[] | null {
    const raw = this.data?.[SESSION_DATA_KEYS.permissionCeiling];
    if (raw === undefined || raw === null) return null;
    return Array.isArray(raw) && raw.every((slug) => typeof slug === 'string')
      ? (raw as string[])
      : [];
  }

  /**
   * Check if the session is currently valid (a bearer was issued, active, not
   * expired, and not past its absolute cap)
   */
  isValid(): boolean {
    const now = new Date();
    const cap = this.getAbsoluteExpiry();
    return (
      this.tokenHash !== null &&
      this.tokenHash !== '' &&
      this.status === SessionStatus.ACTIVE &&
      now < this.expiresAt &&
      (cap === null || now < cap)
    );
  }

  /**
   * Check if the session has expired
   */
  isExpired(): boolean {
    return new Date() >= this.expiresAt;
  }

  /**
   * Check if the session was revoked
   */
  isRevoked(): boolean {
    return this.status === SessionStatus.REVOKED;
  }

  /**
   * Update the last accessed timestamp
   */
  touch(): void {
    this.lastAccessedAt = new Date();
  }

  /**
   * Extend the session expiration by the given TTL (in seconds)
   */
  extend(ttlSeconds: SessionTtl = DEFAULT_SESSION_TTL): void {
    // A non-expiring session keeps that whatever the caller's policy, and
    // extending never turns an expiring session into one: only a mint does.
    if (this.isNeverExpiring()) {
      this.expiresAt = resolveSessionExpiry(SESSION_NEVER_EXPIRES, this.data);
    } else if (ttlSeconds !== SESSION_NEVER_EXPIRES) {
      // Activity never pushes expiry past the absolute cap, so every expiry
      // consumer (validity, the EXPIRED transition, retention) honours it.
      this.expiresAt = resolveSessionExpiry(ttlSeconds, this.data);
    }
    this.touch();
  }

  /** Persist routine session activity without failing concurrent requests. */
  async recordActivity(
    extendTtl = false,
    ttlSeconds: SessionTtl = DEFAULT_SESSION_TTL,
  ): Promise<boolean> {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (attempt > 0 && !(await this.reloadValidActivityState())) return false;
      // A session minted with its own idle timeout slides by that timeout
      // whichever service resolves it; the caller's TTL policy applies only
      // to sessions without one.
      const idleSeconds = this.getIdleSeconds();
      if (idleSeconds !== null) this.extend(idleSeconds);
      else if (extendTtl) this.extend(ttlSeconds);
      else this.touch();
      try {
        await this.save();
        return true;
      } catch (error) {
        const isRevisionConflict =
          error instanceof Error &&
          'code' in error &&
          error.code === 'RUNTIME_REVISION_CONFLICT';
        if (!isRevisionConflict) throw error;
        if (attempt === 3) return this.reloadValidActivityState();
      }
    }
    return false;
  }

  private async reloadValidActivityState(): Promise<boolean> {
    if (!this.id) return false;
    const current = await this.getCanonicalPersistedRow({ id: this.id });
    if (!current) return false;
    await this.loadDataFromDb(current);
    return this.isValid();
  }

  /**
   * Revoke the session
   */
  revoke(): void {
    this.status = SessionStatus.REVOKED;
  }

  /**
   * Set the tenant context for this session
   */
  setTenant(tenantId: string | null): void {
    this.tenantId = tenantId;
  }

  /**
   * Get or set custom session data
   */
  getData<T>(key: string): T | undefined {
    return this.data[key] as T | undefined;
  }

  /**
   * Set custom session data
   */
  setData(key: string, value: unknown): void {
    this.data[key] = value;
  }

  /**
   * Remove custom session data
   */
  removeData(key: string): void {
    delete this.data[key];
  }
}
