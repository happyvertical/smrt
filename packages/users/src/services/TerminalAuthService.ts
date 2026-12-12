/**
 * TerminalAuthService — device-code grant for terminal/CLI logins.
 *
 * Flow:
 * 1. CLI calls `createRequest(origin)` → user code (short, displayed) + device
 *    code (long, kept secret) + verification URL.
 * 2. User opens the verification URL in a browser, signs in normally, and
 *    POSTs the user code via `approveRequest({ user, tenantId, userCode })`.
 * 3. CLI polls `exchangeDeviceCode(deviceCode)`; once approved, gets back the
 *    bearer session id (an opaque token usable as `Authorization: Bearer …`).
 * 4. Server-side request handlers resolve incoming bearer tokens via
 *    `loadBearerSession(token)`, and revoke them via `destroyBearerSession`.
 *
 * The service is framework-agnostic: it does not set cookies, parse Request
 * objects, or render pages. SvelteKit glue lives in the package's
 * `./sveltekit` subpath.
 *
 * @packageDocumentation
 */

import { createHash, randomBytes } from 'node:crypto';
import {
  isUniqueViolationError,
  type SmrtClassOptions,
} from '@happyvertical/smrt-core';
import {
  type CliAuthEnrollmentApproval,
  CliAuthEnrollmentAuthorityError,
  canApproveDeviceEnrollment,
  encodeEnrollmentIntent,
  UsersCliAuthRequestCollection,
} from '../collections/CliAuthRequestCollection.js';
import { SessionCollection } from '../collections/SessionCollection.js';
import type {
  CliAuthRequestStatus,
  UsersCliAuthRequest,
} from '../models/CliAuthRequest.js';
import {
  assertSessionTtlConfig,
  SESSION_NEVER_EXPIRES,
  type SessionTtl,
} from '../models/Session.js';
import type { User } from '../models/User.js';
import {
  type DeviceEnrollmentScope,
  isDeviceEnrollmentIdentifier,
  isSessionCredential,
} from './device-enrollment.js';
import {
  LoginAttemptLimiter,
  type LoginAuditSink,
} from './LoginAttemptLimiter.js';
import { type SessionContext, SessionService } from './SessionService.js';

/** Default polling interval the CLI should honour while waiting for approval. */
export const DEFAULT_CLI_AUTH_POLL_INTERVAL_SECONDS = 2;
/** Default lifetime of a pending request (10 minutes). */
export const DEFAULT_CLI_AUTH_REQUEST_TTL_SECONDS = 10 * 60;
/** Default lifetime of the session minted on approval (30 days). */
export const DEFAULT_CLI_SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
/** Default cap on consecutive failed approve attempts per user before lockout. */
export const DEFAULT_CLI_AUTH_MAX_APPROVE_ATTEMPTS = 5;
/** Default sliding window for counting failed approve attempts (5 minutes). */
export const DEFAULT_CLI_AUTH_APPROVE_ATTEMPT_WINDOW_SECONDS = 5 * 60;

/**
 * Options for {@link TerminalAuthService}.
 */
export interface TerminalAuthServiceOptions extends SmrtClassOptions {
  /**
   * Cookie name passed through to {@link SessionService}. Should match the
   * site's normal session cookie name so the same SessionService can
   * resolve both browser cookies and CLI bearer tokens.
   */
  sessionCookieName?: string;
  /** Server-selected audience. Omit to disable the opt-in enrollment flow. */
  deviceEnrollmentAudience?: string;
  /** Host-owned browser approval path. Defaults to `/device-enrollment`. */
  deviceEnrollmentVerificationPath?: string;
  /**
   * Prefix prepended to randomly generated user codes — purely for human
   * recognition ("WG-1A2B3C4D"). Defaults to no prefix.
   */
  userCodePrefix?: string;
  /** TTL of a pending request, in seconds. */
  requestTtlSeconds?: number;
  /**
   * Lifetime of an ordinary terminal session (seconds or explicit 'never').
   * Default: 30 days. Device enrollments always have a finite lifetime.
   */
  sessionTtlSeconds?: SessionTtl;
  /** Polling interval hint returned to clients. */
  pollIntervalSeconds?: number;
  /**
   * Path on the site's origin where the approval page is mounted. Used to
   * build the verification URL returned to the CLI. Defaults to
   * `/terminal-login`.
   */
  verificationPath?: string;
  /** Whether the underlying SessionService should auto-extend on access. */
  sessionAutoExtend?: boolean;
  /**
   * Maximum consecutive failed approve attempts allowed per user inside the
   * sliding window before the user is locked out from approving any further
   * codes. Defaults to {@link DEFAULT_CLI_AUTH_MAX_APPROVE_ATTEMPTS}.
   *
   * User codes are only 32 bits of entropy; without this throttle, an
   * authenticated attacker could brute-force pending codes and hijack
   * another user's CLI session by approving it themselves.
   */
  maxApproveAttempts?: number;
  /**
   * Sliding window (seconds) over which {@link maxApproveAttempts} counts.
   * Defaults to {@link DEFAULT_CLI_AUTH_APPROVE_ATTEMPT_WINDOW_SECONDS}.
   */
  approveAttemptWindowSeconds?: number;
  /**
   * Shared {@link LoginAttemptLimiter} (#3273). When supplied, its budget,
   * backoff and audit configuration win and the two options above are
   * ignored; otherwise a private limiter is created from them with the
   * fixed window only (no exponential lockout), which is the behaviour
   * terminal approval always had.
   */
  loginLimiter?: LoginAttemptLimiter;
  /** Audit sink for the private limiter. Ignored when `loginLimiter` is set. */
  loginAudit?: LoginAuditSink | false;
}

/** Credential kind the terminal approve flow reports to the login limiter. */
export const TERMINAL_APPROVE_LOGIN_KIND = 'terminal-approve';

/**
 * What `createRequest` returns to the CLI.
 */
export interface CliAuthStartResult {
  deviceCode: string;
  expiresAt: string;
  interval: number;
  /** Stable issuer used by clients to bind the resulting bearer credential. */
  issuer: string;
  userCode: string;
  verificationUrl: string;
}

/**
 * What `exchangeDeviceCode` returns to the polling CLI.
 */
export type CliAuthTokenResult =
  | { status: 'pending'; expiresAt: string; interval: number }
  | { status: 'expired' }
  | {
      status: 'approved';
      accessToken: string;
      expiresIn: number;
      tokenType: 'Bearer';
      neverExpires?: true;
    };

/**
 * Inputs for `approveRequest`. The caller is responsible for authenticating
 * the user via its existing browser session before calling this.
 */
export interface ApproveCliAuthRequestInput {
  userCode: string;
  user: Pick<User, 'id' | 'email'>;
  tenantId: string | null | undefined;
  ipAddress?: string;
  userAgent?: string;
}

function readEnrollmentInput(
  input: unknown,
  action: 'start' | 'approve',
): { deviceId: string; userCode: string } {
  if (input && typeof input === 'object') {
    const body = input as Record<string, unknown>;
    if (
      Object.hasOwn(body, 'deviceId') &&
      Object.keys(body).length === (action === 'start' ? 1 : 2) &&
      isDeviceEnrollmentIdentifier(body.deviceId)
    ) {
      if (action === 'start') return { deviceId: body.deviceId, userCode: '' };
      if (
        Object.hasOwn(body, 'userCode') &&
        typeof body.userCode === 'string' &&
        body.userCode.trim() &&
        body.userCode.length <= 192
      ) {
        return { deviceId: body.deviceId, userCode: body.userCode };
      }
    }
  }
  throw new TerminalAuthError('Invalid device enrollment input.');
}

function base64url(bytes: Buffer): string {
  return bytes.toString('base64url');
}

function hashDeviceCode(deviceCode: string): string {
  return createHash('sha256').update(deviceCode).digest('hex');
}

function isExpired(request: UsersCliAuthRequest): boolean {
  return new Date(request.expiresAt).getTime() <= Date.now();
}

/**
 * High-level orchestration of the terminal device-code flow.
 */
export class TerminalAuthService {
  private readonly options: TerminalAuthServiceOptions;
  private readonly deviceEnrollmentAudience: string | undefined;
  private readonly userCodePrefix: string;
  private readonly requestTtlSeconds: number;
  private readonly sessionTtlSeconds: SessionTtl;
  private readonly pollIntervalSeconds: number;
  private readonly verificationPath: string;
  private readonly deviceEnrollmentVerificationPath: string;
  private readonly maxApproveAttempts: number;
  private readonly approveAttemptWindowMs: number;
  private readonly approveQueuesByUser = new Map<string, Promise<void>>();
  private loginLimiter!: LoginAttemptLimiter;
  private requestCollection!: UsersCliAuthRequestCollection;
  private sessionService!: SessionService;
  private sessionCollection!: SessionCollection;

  constructor(options: TerminalAuthServiceOptions) {
    this.options = options;
    this.deviceEnrollmentAudience = options.deviceEnrollmentAudience;
    if (
      this.deviceEnrollmentAudience !== undefined &&
      !isDeviceEnrollmentIdentifier(this.deviceEnrollmentAudience)
    ) {
      throw new TerminalAuthError('Invalid device enrollment audience.');
    }
    // Lookups uppercase the submitted code before querying, so the stored
    // form must also be uppercase — normalize once here so consumers can
    // pass any case.
    this.userCodePrefix = (options.userCodePrefix ?? '').trim().toUpperCase();
    this.requestTtlSeconds =
      options.requestTtlSeconds ?? DEFAULT_CLI_AUTH_REQUEST_TTL_SECONDS;
    this.sessionTtlSeconds =
      options.sessionTtlSeconds === undefined
        ? DEFAULT_CLI_SESSION_TTL_SECONDS
        : options.sessionTtlSeconds;
    assertSessionTtlConfig(this.sessionTtlSeconds, 'sessionTtlSeconds');
    this.pollIntervalSeconds =
      options.pollIntervalSeconds ?? DEFAULT_CLI_AUTH_POLL_INTERVAL_SECONDS;
    this.maxApproveAttempts =
      options.maxApproveAttempts ?? DEFAULT_CLI_AUTH_MAX_APPROVE_ATTEMPTS;
    this.approveAttemptWindowMs =
      (options.approveAttemptWindowSeconds ??
        DEFAULT_CLI_AUTH_APPROVE_ATTEMPT_WINDOW_SECONDS) * 1000;
    const enrollmentPath =
      options.deviceEnrollmentVerificationPath ?? '/device-enrollment';
    this.deviceEnrollmentVerificationPath = enrollmentPath.startsWith('/')
      ? enrollmentPath
      : `/${enrollmentPath}`;
    const verificationPath = options.verificationPath ?? '/terminal-login';
    this.verificationPath = verificationPath.startsWith('/')
      ? verificationPath
      : `/${verificationPath}`;
  }

  async initialize(): Promise<void> {
    this.loginLimiter =
      this.options.loginLimiter ??
      (await LoginAttemptLimiter.create({
        ...this.options,
        audit: this.options.loginAudit,
        lockout: false,
        maxAttempts: this.maxApproveAttempts,
        windowSeconds: this.approveAttemptWindowMs / 1000,
      }));
    this.requestCollection = await UsersCliAuthRequestCollection.create(
      this.options,
    );
    this.sessionCollection = await SessionCollection.create(this.options);
    this.sessionService = await SessionService.create({
      ...this.options,
      autoExtend: this.options.sessionAutoExtend ?? true,
      cookieName: this.options.sessionCookieName,
      defaultTTL: this.sessionTtlSeconds,
    });
  }

  static async create(
    options: TerminalAuthServiceOptions,
  ): Promise<TerminalAuthService> {
    const service = new TerminalAuthService(options);
    await service.initialize();
    return service;
  }

  private makeUserCode(): string {
    const raw = randomBytes(6).toString('hex').toUpperCase().slice(0, 8);
    return this.userCodePrefix ? `${this.userCodePrefix}-${raw}` : raw;
  }

  /**
   * Generate a user code that is not present in durable request history.
   * Collisions are vanishingly rare (1 in 2^32 per attempt) but happen at
   * scale; retrying keeps the affected CLI from being locked out.
   */
  private async makeUniqueUserCode(maxAttempts = 5): Promise<string> {
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const candidate = this.makeUserCode();
      const existing = await this.requestCollection.findByUserCode(candidate);
      if (!existing) return candidate;
    }
    throw new TerminalAuthError(
      'Unable to generate a unique terminal user code; try again.',
    );
  }

  /**
   * Start a new request. Returns the device code the CLI keeps secret, the
   * user code the human types into the browser, and the verification URL to
   * open. The device code is stored only as a hash.
   */
  async createRequest(origin: string): Promise<CliAuthStartResult> {
    return this.startRequest(origin, null);
  }

  /** Start an opt-in grant. Accepts only a device id from the caller. */
  async createDeviceEnrollmentRequest(
    origin: string,
    input: unknown,
  ): Promise<CliAuthStartResult> {
    const audience = this.requireDeviceEnrollmentAudience();
    const { deviceId } = readEnrollmentInput(input, 'start');
    return this.startRequest(
      origin,
      encodeEnrollmentIntent(audience, deviceId),
    );
  }

  private requireDeviceEnrollmentAudience(): string {
    if (!this.deviceEnrollmentAudience)
      throw new TerminalAuthError('Device enrollment is not enabled.');
    return this.deviceEnrollmentAudience;
  }

  private enrollmentDeviceId(intent: string | null): string | null {
    if (!intent || !this.deviceEnrollmentAudience) return null;
    try {
      const stored: unknown = JSON.parse(intent);
      if (
        Array.isArray(stored) &&
        stored.length === 2 &&
        stored[0] === this.deviceEnrollmentAudience &&
        isDeviceEnrollmentIdentifier(stored[1])
      )
        return stored[1];
    } catch {
      // Refuse a malformed durable intent without reinterpreting it as CLI login.
    }
    return null;
  }

  /** Describe a pending device for the host's explicit browser approval UI. */
  async getDeviceEnrollmentRequest(
    userCode: string,
  ): Promise<{ deviceId: string } | null> {
    const request = await this.findRequestForUserCode(userCode);
    if (request?.status !== 'pending') return null;
    const deviceId = this.enrollmentDeviceId(request.enrollmentIntent);
    return deviceId ? { deviceId } : null;
  }

  private async startRequest(
    origin: string,
    enrollmentIntent: string | null,
  ): Promise<CliAuthStartResult> {
    const trimmedOrigin = origin.replace(/\/+$/u, '');
    const verificationPath =
      enrollmentIntent === null
        ? this.verificationPath
        : this.deviceEnrollmentVerificationPath;
    for (let attempt = 0; attempt < 5; attempt++) {
      const deviceCode = base64url(randomBytes(32));
      const userCode = await this.makeUniqueUserCode();
      const expiresAt = new Date(Date.now() + this.requestTtlSeconds * 1000);

      try {
        await this.requestCollection.create({
          deviceCodeHash: hashDeviceCode(deviceCode),
          enrollmentIntent,
          expiresAt,
          status: 'pending',
          userCode,
        });
      } catch (error) {
        if (isUniqueViolationError(error) && attempt < 4) continue;
        throw error;
      }

      return {
        deviceCode,
        expiresAt: expiresAt.toISOString(),
        interval: this.pollIntervalSeconds,
        issuer: trimmedOrigin,
        userCode,
        verificationUrl: `${trimmedOrigin}${verificationPath}?code=${encodeURIComponent(userCode)}`,
      };
    }

    throw new TerminalAuthError(
      'Unable to create a unique terminal login request; try again.',
    );
  }

  /**
   * Look up an ordinary terminal login request by its displayed user code.
   */
  async getRequestForUserCode(
    userCode: string,
  ): Promise<UsersCliAuthRequest | null> {
    const request = await this.findRequestForUserCode(userCode);
    return request?.enrollmentIntent === null ? request : null;
  }

  /** Shared internal lookup, including atomic lazy expiry of a pending grant. */
  private async findRequestForUserCode(
    userCode: string,
  ): Promise<UsersCliAuthRequest | null> {
    const request = await this.requestCollection.findByUserCode(userCode);
    if (!request) return null;

    if (request.status === 'pending' && isExpired(request)) {
      if (await this.requestCollection.expirePending(userCode)) {
        request.status = 'expired';
      } else {
        return this.requestCollection.findByUserCode(userCode);
      }
    }
    return request;
  }

  /**
   * Mark a pending request as approved and mint a bearer session bound to the
   * approving user. Idempotent: re-approving an already-approved request is a
   * no-op. Throws if the user/tenant are missing, the request is unknown, or
   * the request has expired.
   */
  async approveRequest(
    input: ApproveCliAuthRequestInput,
  ): Promise<UsersCliAuthRequest> {
    return (await this.approve(input)).request;
  }

  /**
   * Approve the displayed device using the current first-class browser cookie.
   * Takes the authenticated cookie separately from the untrusted form body.
   */
  async approveDeviceEnrollment(
    browserSessionId: string,
    input: unknown,
  ): Promise<DeviceEnrollmentScope> {
    const audience = this.requireDeviceEnrollmentAudience();
    const { deviceId, userCode } = readEnrollmentInput(input, 'approve');
    const sessions = await SessionCollection.create({
      db: this.sessionService.getDatabase(),
    });
    const browser = isSessionCredential(browserSessionId)
      ? await sessions.findValidSession(browserSessionId)
      : null;
    if (!canApproveDeviceEnrollment(browser))
      throw new TerminalAuthError(
        'An authenticated tenant browser session is required.',
      );

    try {
      const result = await this.approve(
        {
          userCode,
          tenantId: browser.tenantId,
          user: { id: browser.userId, email: '' },
        },
        { audience, browserSessionId, deviceId },
      );
      if (!result.deviceEnrollment)
        throw new Error('Missing approved device binding.');
      return result.deviceEnrollment;
    } catch (error) {
      if (error instanceof CliAuthEnrollmentAuthorityError)
        throw new TerminalAuthError(
          'An active membership in the current tenant is required.',
        );
      throw error;
    }
  }

  private async approve(
    input: ApproveCliAuthRequestInput,
    enrollment?: CliAuthEnrollmentApproval,
  ): Promise<{
    request: UsersCliAuthRequest;
    deviceEnrollment: DeviceEnrollmentScope | null;
  }> {
    if (!input.user.id || !input.tenantId) {
      throw new TerminalAuthError(
        'An authenticated tenant session is required.',
      );
    }
    const userId = input.user.id;
    const tenantId = input.tenantId;

    return await this.withSerializedApprove(userId, async () => {
      // The limiter is the cross-replica arbiter (#3273), keyed on the
      // approving user alone, as this throttle always was: the approver is
      // already authenticated, and a per-address budget would let one user
      // behind a shared address refuse approvals for everyone else there.
      // The reservation is only kept for attempts that fail the code check.
      const lease = await this.loginLimiter.reserve({
        kind: TERMINAL_APPROVE_LOGIN_KIND,
        // Prefixed so this budget never pools with the same person's PIN
        // or password budget, whichever limiter instance is in use: wrong
        // PINs typed at a tablet must not refuse their terminal approvals,
        // and an approval must not clear a PIN backoff.
        subject: `${TERMINAL_APPROVE_LOGIN_KIND}:${userId}`,
      });
      if (!lease.allowed) {
        throw new TerminalAuthRateLimitError(
          'Too many failed terminal-login attempts. Try again later.',
          lease.retryAfterSeconds,
        );
      }

      // How to settle the reservation: a wrong/expired code keeps it (fail),
      // the approval of a pending request hands it back and clears the
      // streak (succeed), and an idempotent re-approval or an unexpected
      // error hands it back untouched (release).
      let settle: 'fail' | 'succeed' | 'release' = 'release';
      try {
        const request = await this.findRequestForUserCode(input.userCode);
        const intent = enrollment
          ? encodeEnrollmentIntent(enrollment.audience, enrollment.deviceId)
          : null;
        if (!request || request.enrollmentIntent !== intent) {
          settle = 'fail';
          throw new TerminalAuthError('Terminal login request not found.');
        }
        if (request.status === 'approved' || request.status === 'consumed') {
          if (enrollment)
            throw new TerminalAuthError(
              'Device enrollment was already approved.',
            );
          // Idempotent success — don't penalize a re-approval or a
          // double-click after the CLI already exchanged the approved token.
          // Released, not `succeed`: re-submitting an old approved code must
          // not clear the streak from guessing at other codes.
          settle = 'release';
          return { request, deviceEnrollment: null };
        }
        if (request.status !== 'pending' || isExpired(request)) {
          settle = 'fail';
          throw new TerminalAuthError('Terminal login request has expired.');
        }

        const approved = await this.requestCollection.approvePendingRequest(
          {
            approvedBy: input.user.email ?? userId,
            ipAddress: input.ipAddress,
            sessionTtlSeconds:
              enrollment && this.sessionTtlSeconds === SESSION_NEVER_EXPIRES
                ? DEFAULT_CLI_SESSION_TTL_SECONDS
                : this.sessionTtlSeconds,
            tenantId,
            userAgent: input.userAgent,
            userCode: input.userCode,
            userId,
          },
          enrollment,
        );
        if (!approved) {
          const concurrent = await this.getRequestForUserCode(input.userCode);
          if (
            !enrollment &&
            concurrent?.enrollmentIntent === null &&
            (concurrent.status === 'approved' ||
              concurrent.status === 'consumed')
          ) {
            settle = 'release';
            return { request: concurrent, deviceEnrollment: null };
          }
          settle = 'fail';
          throw new TerminalAuthError('Terminal login request has expired.');
        }
        request.approvedAt = approved.approvedAt;
        request.sessionId = approved.sessionId;
        request.status = 'approved';
        request.tenantId = approved.tenantId;
        request.userId = approved.userId;
        settle = 'succeed';
        return { request, deviceEnrollment: approved.deviceEnrollment };
      } finally {
        // A reservation that cannot be settled stays reserved: it is
        // fail-closed and expires with its window, which is the safe side
        // when the CLI may already be able to exchange a minted credential.
        await lease[settle]().catch(() => undefined);
      }
    });
  }

  /**
   * Serialize approval attempts per user within this process so a burst of
   * parallel approvals of one valid code settles one reservation at a time
   * instead of each holding its own; the shared limiter row remains the
   * cross-replica arbiter.
   */
  private async withSerializedApprove<T>(
    userId: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    const previous = this.approveQueuesByUser.get(userId) ?? Promise.resolve();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    this.approveQueuesByUser.set(userId, tail);

    await previous;
    try {
      return await operation();
    } finally {
      release();
      if (this.approveQueuesByUser.get(userId) === tail) {
        this.approveQueuesByUser.delete(userId);
      }
    }
  }

  /**
   * Exchange a device code (the secret the CLI keeps) for an access token
   * once the request has been approved. Returns `{ status: 'pending' }` while
   * the CLI should keep polling, and `{ status: 'expired' }` if the request
   * was never approved within its TTL.
   */
  async exchangeDeviceCode(deviceCode: string): Promise<CliAuthTokenResult> {
    return this.exchange(deviceCode, false);
  }

  /** Exchange a device enrollment code only on its own audience's endpoint. */
  async exchangeDeviceEnrollmentCode(
    deviceCode: string,
  ): Promise<CliAuthTokenResult> {
    this.requireDeviceEnrollmentAudience();
    return this.exchange(deviceCode, true);
  }

  private async exchange(
    deviceCode: string,
    enrollment: boolean,
  ): Promise<CliAuthTokenResult> {
    if (typeof deviceCode !== 'string') return { status: 'expired' };
    const deviceCodeHash = hashDeviceCode(deviceCode);
    const request =
      await this.requestCollection.findByDeviceCodeHash(deviceCodeHash);
    if (
      !request ||
      (enrollment
        ? !this.enrollmentDeviceId(request.enrollmentIntent) ||
          isExpired(request)
        : request.enrollmentIntent !== null)
    ) {
      return { status: 'expired' };
    }

    // Approved ordinary CLI requests stay claimable after the request TTL —
    // the session has its own (longer) lifetime, and the CLI may poll just
    // after approval but after `expiresAt`. Check this before TTL expiry so
    // freshly minted sessions don't get orphaned.
    if (request.status === 'approved' && request.sessionId) {
      if (request.enrollmentIntent !== null) {
        const consumed = await this.requestCollection.consumeApprovedSession(
          deviceCodeHash,
          request.enrollmentIntent,
        );
        if (!consumed) return { status: 'expired' };
        return {
          accessToken: consumed.sessionId,
          expiresIn: Math.max(
            0,
            Math.floor((consumed.expiresAt.getTime() - Date.now()) / 1000),
          ),
          status: 'approved',
          tokenType: 'Bearer',
        };
      }

      const accessToken =
        await this.requestCollection.consumeApprovedSession(deviceCodeHash);
      if (!accessToken) return { status: 'expired' };
      const session =
        await this.sessionCollection.findValidSession(accessToken);
      if (!session) return { status: 'expired' };
      const neverExpires = session.isNeverExpiring();
      const expiresIn =
        !neverExpires && typeof this.sessionTtlSeconds === 'number'
          ? this.sessionTtlSeconds
          : Math.max(
              0,
              Math.round((session.expiresAt.getTime() - Date.now()) / 1000),
            );
      return {
        accessToken,
        expiresIn,
        ...(neverExpires ? { neverExpires: true as const } : {}),
        status: 'approved',
        tokenType: 'Bearer',
      };
    }

    if (isExpired(request)) {
      if (request.status === 'pending') {
        await this.requestCollection.expirePending(request.userCode);
      }
      return { status: 'expired' };
    }

    if (request.status === 'pending') {
      return {
        expiresAt: new Date(request.expiresAt).toISOString(),
        interval: this.pollIntervalSeconds,
        status: 'pending',
      };
    }

    return { status: 'expired' };
  }

  /**
   * Resolve a bearer token issued by this service into a full session
   * context — load the user, permissions, and tenant just like the cookie
   * path does. Returns `null` if the token is unknown, expired, or revoked.
   */
  async loadBearerSession(token: string): Promise<SessionContext | null> {
    return this.sessionService.loadSessionContext(token);
  }

  /**
   * Revoke a bearer token (CLI logout). Returns true if a session was
   * actually revoked.
   */
  async destroyBearerSession(token: string): Promise<boolean> {
    return this.sessionService.destroySession(token);
  }

  /**
   * Delete expired pending or already-consumed requests (cleanup job).
   */
  async cleanupExpiredRequests(): Promise<number> {
    return this.requestCollection.deleteExpired();
  }

  /** The default polling interval clients should use. Exposed for tests. */
  get pollInterval(): number {
    return this.pollIntervalSeconds;
  }
}

/**
 * Error class for terminal auth failures the caller is expected to surface to
 * the user (vs. unexpected internal errors).
 */
export class TerminalAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TerminalAuthError';
  }
}

/**
 * Thrown when a user has exceeded the configured failed-approve budget. The
 * caller (SvelteKit handler, REST adapter, etc.) is expected to surface this
 * as HTTP 429 with `Retry-After: retryAfterSeconds`.
 */
export class TerminalAuthRateLimitError extends TerminalAuthError {
  readonly retryAfterSeconds: number;

  constructor(message: string, retryAfterSeconds: number) {
    super(message);
    this.name = 'TerminalAuthRateLimitError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export type { CliAuthRequestStatus };
