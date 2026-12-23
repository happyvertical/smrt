/**
 * TerminalAuthService — device-code grant for terminal/CLI logins.
 *
 * Flow:
 * 1. CLI calls `createRequest(origin)` → user code (short, displayed) + device
 *    code (long, kept secret) + verification URL.
 * 2. User opens the verification URL in a browser, signs in normally, and
 *    POSTs the user code via `approveRequest({ user, tenantId, userCode })`.
 * 3. CLI polls `exchangeDeviceCode(deviceCode)`; once approved, gets back the
 *    bearer session token (an opaque value usable as `Authorization: Bearer …`).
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
import {
  SessionCollection,
  SessionMembershipError,
} from '../collections/SessionCollection.js';
import type {
  CliAuthRequestStatus,
  UsersCliAuthRequest,
} from '../models/CliAuthRequest.js';
import {
  assertSessionTtlConfig,
  MAX_SESSION_TTL_SECONDS,
  SESSION_NEVER_EXPIRES,
  type Session,
  type SessionTtl,
} from '../models/Session.js';
import type { User } from '../models/User.js';
import {
  type DeviceEnrollmentScope,
  isDeviceEnrollmentIdentifier,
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
   * TTL of the session minted on approval: whole seconds from 1 to
   * `MAX_SESSION_TTL_SECONDS`, or the explicit `'never'` (default: 30 days).
   */
  sessionTtlSeconds?: SessionTtl;
  /**
   * Longest lifetime one approval may choose (default: `sessionTtlSeconds`, so
   * an approval can only shorten). `'never'` also lets an approval choose no
   * expiry. Same values as `sessionTtlSeconds`, and never below it.
   */
  maxSessionTtlSeconds?: SessionTtl;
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
      /** Present for a non-expiring session; `expiresIn` is then very large. */
      neverExpires?: true;
    };

/**
 * Inputs for `approveRequest`. The caller is responsible for authenticating
 * the user via its existing browser session before calling this.
 */
export type ApproveCliAuthRequestInput = ApproveCliAuthRequestFields &
  (
    | {
        /**
         * Id of the session the approver is signed in with, from the server's
         * own session state. It bounds the new session's permissions and
         * lifetime. A dead, foreign or layered session refuses the approval.
         * `mountTerminalLoginPage` passes it.
         */
        approverSessionId: string;
        withoutApproverSession?: never;
      }
    | {
        /**
         * Explicit opt-out for trusted server code with no approving session
         * (provisioning, tests). NOTHING then bounds the new session but this
         * input and the service options. Never set it on a request path.
         */
        withoutApproverSession: true;
        approverSessionId?: never;
      }
  );

export interface ApproveCliAuthRequestFields {
  userCode: string;
  user: Pick<User, 'id' | 'email'>;
  tenantId: string | null | undefined;
  ipAddress?: string;
  userAgent?: string;
  /**
   * Permission slugs the minted session is limited to (#5927). The session's
   * resolved permissions are intersected with it on every load, so it only
   * ever narrows the approver; `[]` grants nothing. Omit for no ceiling.
   * Server-chosen: never copy client input. `null` or any other shape is
   * refused. Stored in the transaction that mints the session.
   */
  permissionCeiling?: string[];
  /**
   * Lifetime of this one session: whole seconds as a hard end however much it
   * is used, or `'never'`. Bounded by the service's `maxSessionTtlSeconds`.
   * Omit for the service lifetime.
   */
  sessionTtlSeconds?: SessionTtl;
}

/** Sign-in methods whose session may not approve one outliving itself. */
const CAPPED_APPROVER_METHODS: readonly string[] = ['terminal', 'mobile'];

/**
 * The hard end an approving session imposes, or null for none: its absolute
 * cap, and for a `terminal` or `mobile` session also its current expiry, so a
 * bearer credential cannot renew itself by approving its successor.
 */
function approverEndOf(approver: Session | null): Date | null {
  if (!approver) return null;
  const cap = approver.getAbsoluteExpiry();
  if (
    !CAPPED_APPROVER_METHODS.includes(approver.authMethod ?? '') ||
    approver.isNeverExpiring()
  ) {
    return cap;
  }
  const expiry = new Date(approver.expiresAt);
  return cap && cap < expiry ? cap : expiry;
}

/** A copy of a well-formed ceiling; anything else but `undefined` throws. */
function parseCeiling(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (
    !Array.isArray(value) ||
    !value.every((slug) => typeof slug === 'string' && slug.trim() !== '')
  ) {
    throw new TerminalAuthError(
      'The terminal permission ceiling must be a list of permission slugs.',
    );
  }
  return [...new Set(value as string[])];
}

/** The requested ceiling intersected with the approving session's own. */
function boundCeiling(
  requested: string[] | undefined,
  approver: Session | null,
): string[] | undefined {
  const own = approver?.getPermissionCeiling() ?? null;
  if (own === null) return requested;
  return requested === undefined
    ? own
    : requested.filter((slug) => own.includes(slug));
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
  private readonly maxSessionTtlSeconds: SessionTtl;
  private readonly pollIntervalSeconds: number;
  private readonly verificationPath: string;
  private readonly deviceEnrollmentVerificationPath: string;
  private readonly maxApproveAttempts: number;
  private readonly approveAttemptWindowMs: number;
  private readonly approveQueuesByUser = new Map<string, Promise<void>>();
  private loginLimiter!: LoginAttemptLimiter;
  private requestCollection!: UsersCliAuthRequestCollection;
  private sessionCollection!: SessionCollection;
  private sessionService!: SessionService;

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
    this.maxSessionTtlSeconds =
      options.maxSessionTtlSeconds === undefined
        ? this.sessionTtlSeconds
        : options.maxSessionTtlSeconds;
    assertSessionTtlConfig(this.maxSessionTtlSeconds, 'maxSessionTtlSeconds');
    if (
      this.maxSessionTtlSeconds !== SESSION_NEVER_EXPIRES &&
      (this.sessionTtlSeconds === SESSION_NEVER_EXPIRES ||
        this.sessionTtlSeconds > this.maxSessionTtlSeconds)
    ) {
      throw new Error(
        'maxSessionTtlSeconds must not be shorter than sessionTtlSeconds.',
      );
    }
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
   * Mark a pending request as approved and create the session bound to the
   * approving user; its bearer is issued when the device exchanges its code. Idempotent: re-approving an already-approved request is a
   * no-op. Throws if the user/tenant are missing, the request is unknown, or
   * the request has expired.
   */
  async approveRequest(
    input: ApproveCliAuthRequestInput,
  ): Promise<UsersCliAuthRequest> {
    try {
      return (await this.approve(input)).request;
    } catch (error) {
      if (error instanceof SessionMembershipError)
        throw new TerminalAuthError(
          'An active membership in the current tenant is required.',
        );
      throw error;
    }
  }

  /**
   * Approve the displayed device using the current first-class browser session.
   * Takes the session's row id (`locals.sessionId`, never the cookie value)
   * separately from the untrusted form body.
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
    const browser = await sessions.findValidSession(browserSessionId);
    if (!canApproveDeviceEnrollment(browser))
      throw new TerminalAuthError(
        'An authenticated tenant browser session is required.',
      );

    try {
      const result = await this.approve(
        {
          approverSessionId: browserSessionId,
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
      if (
        error instanceof CliAuthEnrollmentAuthorityError ||
        error instanceof SessionMembershipError
      )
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
    // Refuse a malformed scope before anything is reserved or written.
    const requestedCeiling = parseCeiling(input.permissionCeiling);
    const chosenTtl = this.parseApprovalTtl(input.sessionTtlSeconds);
    const sessionTtl = chosenTtl ?? this.sessionTtlSeconds;
    const approver = await this.loadApprover(input, userId);
    const permissionCeiling = boundCeiling(requestedCeiling, approver);
    // A session never outlives a time-limited one that approved it.
    const approverEnd = approverEndOf(approver);
    if (sessionTtl === SESSION_NEVER_EXPIRES && approverEnd !== null) {
      throw new TerminalAuthError(
        'This session cannot approve a non-expiring terminal session.',
      );
    }
    const chosenEnd =
      typeof chosenTtl === 'number'
        ? new Date(Date.now() + chosenTtl * 1000)
        : null;
    const absoluteExpiresAt =
      chosenEnd && approverEnd
        ? new Date(Math.min(chosenEnd.getTime(), approverEnd.getTime()))
        : (chosenEnd ?? approverEnd ?? undefined);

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
        const request = enrollment
          ? await this.findRequestForUserCode(input.userCode)
          : await this.getRequestForUserCode(input.userCode);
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
            absoluteExpiresAt,
            // Keeps a chosen lifetime from being slid down to a resolver's
            // shorter one; the absolute end above still bounds it.
            idleSeconds: typeof chosenTtl === 'number' ? chosenTtl : undefined,
            ipAddress: input.ipAddress,
            permissionCeiling,
            sessionTtlSeconds: sessionTtl,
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

  private parseApprovalTtl(value: unknown): SessionTtl | undefined {
    if (value === undefined) return undefined;
    const max = this.maxSessionTtlSeconds;
    if (value === SESSION_NEVER_EXPIRES && max === SESSION_NEVER_EXPIRES) {
      return value;
    }
    if (
      typeof value !== 'number' ||
      !Number.isInteger(value) ||
      value <= 0 ||
      value > (max === SESSION_NEVER_EXPIRES ? MAX_SESSION_TTL_SECONDS : max)
    ) {
      throw new TerminalAuthError(
        'The terminal session lifetime is not one this server allows.',
      );
    }
    return value;
  }

  /**
   * The approving session's row, or null only on the explicit opt-out. Read
   * only: no activity is recorded on it. A layered (or PIN) session may not
   * approve at all: the new session would be first-class and escape its
   * parent's expiry and revocation.
   */
  private async loadApprover(
    input: ApproveCliAuthRequestInput,
    userId: string,
  ): Promise<Session | null> {
    const approverSessionId: unknown = input.approverSessionId;
    if (
      input.withoutApproverSession === true &&
      approverSessionId === undefined
    ) {
      return null;
    }
    const approver =
      input.withoutApproverSession === undefined &&
      typeof approverSessionId === 'string' &&
      approverSessionId
        ? await this.sessionCollection.findValidSession(approverSessionId)
        : null;
    if (
      !approver ||
      approver.userId !== userId ||
      approver.isLayered() ||
      approver.authMethod === 'pin'
    ) {
      throw new TerminalAuthError(
        'An authenticated tenant session is required.',
      );
    }
    return approver;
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
          accessToken: consumed.token,
          expiresIn: Math.max(
            0,
            Math.floor((consumed.expiresAt.getTime() - Date.now()) / 1000),
          ),
          status: 'approved',
          tokenType: 'Bearer',
        };
      }

      const consumed =
        await this.requestCollection.consumeApprovedSession(deviceCodeHash);
      if (!consumed) return { status: 'expired' };
      const session = await this.sessionCollection.get(consumed.sessionId);
      const configured = this.sessionTtlSeconds;
      // The configured number unless this approval ended up different.
      const expiresIn =
        typeof configured === 'number' &&
        session &&
        !session.getAbsoluteExpiry() &&
        !session.isNeverExpiring()
          ? configured
          : session
            ? Math.max(
                0,
                Math.round(
                  (new Date(session.expiresAt).getTime() - Date.now()) / 1000,
                ),
              )
            : 0;
      return {
        accessToken: consumed.token,
        expiresIn,
        ...(session?.isNeverExpiring() ? { neverExpires: true as const } : {}),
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
    return this.sessionService.loadSessionContextByToken(token);
  }

  /**
   * Revoke a bearer token (CLI logout). Returns true if a session was
   * actually revoked.
   */
  async destroyBearerSession(token: string): Promise<boolean> {
    return this.sessionService.destroySessionByToken(token);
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
