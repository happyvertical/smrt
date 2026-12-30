/**
 * LoginAttemptLimiter — shared rate limiting and lockout for every
 * credential-based sign-in (#3273).
 *
 * ## Contract
 *
 * ```ts
 * const lease = await limiter.reserve({ kind: 'password', subject: emailKey, source: ip });
 * if (!lease.allowed) throw new LoginRateLimitError(lease.retryAfterSeconds);
 * try {
 *   const ok = await verifyCredential(...);   // ALWAYS runs — see below
 *   if (!ok) { await lease.fail(); throw new InvalidCredentialsError(); }
 *   await lease.succeed();
 * } catch (error) {
 *   if (!(error instanceof InvalidCredentialsError)) await lease.release();
 *   throw error;
 * }
 * ```
 *
 * Two budgets are drawn from independently: the **subject** (the identifier
 * the client submitted — an email key or user id, never a resolved account)
 * and the **source** (client IP, or the device/station the attempt came
 * from). Either one being exhausted refuses the attempt. Both are stored as
 * hashes. Each budget can be sized on its own (`subject`, `source`), and the
 * source budget can be turned off (`source: false`) where no trustworthy
 * client address exists (#3531).
 *
 * ## Non-enumeration
 *
 * The limiter itself cannot tell a known subject from an unknown one: the
 * key is whatever the client typed. Consumers keep that property by running
 * the same credential work for a missing account as for a wrong credential
 * (compare against a precomputed dummy hash) and by surfacing one error for
 * "unknown", "wrong", and "nothing enrolled". A 429 does reveal that *some*
 * client has been hammering that identifier, which is standard and accepted;
 * it must never reveal whether the identifier maps to an account.
 *
 * ## Backoff
 *
 * Inside a window a key gets `maxAttempts` reservations. The failure that
 * exhausts the budget — or that completes another `maxAttempts` consecutive
 * failures, however they were paced across windows — locks the key for
 * `base × factor^n` seconds (capped), where `n` counts consecutive exhausted
 * budgets with no success in between. A success resets the streak; so does
 * going `streakResetSeconds` without a failure. A success resets only the
 * subject's streak. A shared source keeps its history, shedding one failure
 * per `sourceStreakDecaySeconds` since its last failure, so spaced-out
 * mistakes never add up while a burst of guesses still escalates.
 *
 * ## Audit
 *
 * Every decision is reported to a {@link LoginAuditSink}. The default sink
 * persists {@link UsersLoginAuditEvent} rows; pass `audit: false` to disable
 * or supply a sink that forwards to the host's own log. When a failure starts
 * a SOURCE lockout the limiter also reports one `source-locked` entry that
 * carries the source hash but no subject (so it never names the accounts that
 * were tried), at most once per source per `sourceLockoutAuditSeconds`.
 *
 * @packageDocumentation
 */

import type { SmrtClassOptions } from '@happyvertical/smrt-core';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { UsersLoginAttemptCollection } from '../collections/LoginAttemptCollection.js';
import { UsersLoginAuditEventCollection } from '../collections/LoginAuditEventCollection.js';
import type { LoginAttemptScope } from '../models/LoginAttempt.js';
import type { LoginAuditOutcome } from '../models/LoginAuditEvent.js';

/** Default reservations per key per window. */
export const DEFAULT_LOGIN_MAX_ATTEMPTS = 5;
/** Default sliding window (5 minutes). */
export const DEFAULT_LOGIN_ATTEMPT_WINDOW_SECONDS = 5 * 60;
/** Default first lockout (1 minute). */
export const DEFAULT_LOGIN_LOCKOUT_BASE_SECONDS = 60;
/** Default lockout multiplier per consecutive exhausted budget. */
export const DEFAULT_LOGIN_LOCKOUT_FACTOR = 2;
/** Default lockout ceiling (1 hour). */
export const DEFAULT_LOGIN_LOCKOUT_MAX_SECONDS = 60 * 60;
/** Default minimum spacing of `source-locked` audit entries per source (5 minutes). */
export const DEFAULT_SOURCE_LOCKOUT_AUDIT_SECONDS = 5 * 60;
/** Sources remembered for `source-locked` rate limiting, per limiter instance. */
const SOURCE_LOCKOUT_AUDIT_MEMORY = 1024;

export interface LoginLockoutOptions {
  baseSeconds?: number;
  factor?: number;
  maxSeconds?: number;
}

/** One auditable decision. Keys are already hashed; nothing here is raw. */
export interface LoginAuditEntry {
  kind: string;
  outcome: LoginAuditOutcome;
  subjectKeyHash: string | null;
  sourceKeyHash: string | null;
  retryAfterSeconds?: number;
  occurredAt: Date;
  metadata?: Record<string, unknown>;
}

/**
 * One budget's sizing (#3531). Every field falls back to the limiter's
 * top-level option of the same meaning.
 */
export interface LoginBudgetOptions {
  /** Failed attempts allowed per window (top-level `maxAttempts`). */
  maxFailures?: number;
  /** Sliding window in seconds (top-level `windowSeconds`). */
  windowSeconds?: number;
  /** Lockout once the budget is exhausted; `false` keeps only the window. */
  lockout?: LoginLockoutOptions | false;
}

/** Where sign-in decisions are reported. Must not throw into the sign-in path. */
export interface LoginAuditSink {
  record(entry: LoginAuditEntry): Promise<void>;
}

export interface LoginAttemptLimiterOptions extends SmrtClassOptions {
  /** Reservations per key per window. Defaults to {@link DEFAULT_LOGIN_MAX_ATTEMPTS}. */
  maxAttempts?: number;
  /** Sliding window in seconds. Defaults to {@link DEFAULT_LOGIN_ATTEMPT_WINDOW_SECONDS}. */
  windowSeconds?: number;
  /**
   * Exponential lockout once a window's budget is exhausted. `false`
   * disables lockout and keeps only the fixed window (the pre-#3273
   * terminal-approve behaviour).
   */
  lockout?: LoginLockoutOptions | false;
  /**
   * Per-account budget (#3531). Omitted fields use the top-level options.
   */
  subject?: LoginBudgetOptions;
  /**
   * Per-address (or per-device) budget (#3531). Omitted fields use the
   * top-level options. `false` ignores the source key entirely — for a
   * deployment that cannot see a trustworthy client address, where every
   * browser would otherwise share one budget and a handful of failures from
   * anyone would lock everyone out. A reservation then needs a subject.
   * This applies to every credential kind using this instance, so a host
   * whose PIN sign-ins share it should prefer a larger source budget (or a
   * separate limiter for passwords) over disabling it.
   */
  source?: LoginBudgetOptions | false;
  /**
   * Minimum spacing, per source, of the `source-locked` audit entry reported
   * when a failure starts a source lockout. Defaults to
   * {@link DEFAULT_SOURCE_LOCKOUT_AUDIT_SECONDS}. Tracked per instance.
   */
  sourceLockoutAuditSeconds?: number;
  /**
   * Time since a key's last failure after which its streak is forgiven. Defaults to
   * twice the larger of the budget's window and lockout ceiling.
   */
  streakResetSeconds?: number;
  /**
   * Gradual forgiveness for SOURCE keys, which are shared (a tablet, an
   * office address) and are not reset by anyone's successful sign-in: one
   * earlier failure is forgiven for each full interval of this length since
   * the source's last failure. Ordinary mistakes spaced further apart than
   * this never accumulate into a lockout of everyone behind the source,
   * while a burst of guesses still escalates because it leaves no time to
   * decay. Defaults to twice the window; `0` disables the decay, leaving only
   * `streakResetSeconds`. Subject keys do not decay: a success resets them.
   */
  sourceStreakDecaySeconds?: number;
  /**
   * Audit destination. Omit for the durable default; `false` records nothing.
   */
  audit?: LoginAuditSink | false;
  /**
   * Optional secret mixed into key hashes so a leaked limiter table cannot be
   * joined against a list of known emails or IPs by brute force.
   */
  keyPepper?: string;
}

export interface ReserveLoginAttemptOptions {
  /**
   * Credential kind, for audit only. Keys are shared across kinds on purpose
   * (password, passkey and PIN for one person are one budget); a flow that
   * must not pool with the others prefixes its own subject.
   */
  kind: string;
  /** Keep a successful request reservation until window expiry (e.g. auth mail sends). */
  retainOnSuccess?: boolean;
  /** Identifier the client submitted (email key, user id, tag hash). */
  subject?: string | null;
  /** Client IP, or device/station id. */
  source?: string | null;
  /** Extra audit metadata. Never credentials, session ids, or the subject itself. */
  metadata?: Record<string, unknown>;
}

/** A granted reservation. Exactly one of the three methods must be awaited. */
export interface LoginAttemptLease {
  readonly allowed: true;
  /** Earliest reserved key window end, as Unix milliseconds (not a fresh TTL). */
  readonly budgetExpiresAt: number;
  readonly subjectKeyHash: string | null;
  readonly sourceKeyHash: string | null;
  /** The credential was wrong. Keeps the reservation; may lock the key. */
  fail(metadata?: Record<string, unknown>): Promise<LoginFailureOutcome>;
  /** The credential was right. Releases the reservation, resets the streak. */
  succeed(metadata?: Record<string, unknown>): Promise<void>;
  /** Credential work did not run or did not finish. Releases the reservation. */
  release(): Promise<void>;
}

export interface LoginFailureOutcome {
  /** True when this failure locked one of the keys out. */
  lockedOut: boolean;
  /** Seconds the client should wait when `lockedOut`. */
  retryAfterSeconds: number | null;
}

export interface LoginAttemptDenied {
  readonly allowed: false;
  readonly retryAfterSeconds: number;
  /** True when a lockout (not just a full window) refused the attempt. */
  readonly lockedOut: boolean;
  /** Which budget refused the attempt. */
  readonly scope: LoginAttemptScope;
}

export type LoginAttemptDecision = LoginAttemptLease | LoginAttemptDenied;

/**
 * Thrown by consumers when a reservation is refused. Surface as HTTP 429
 * with `Retry-After: retryAfterSeconds`.
 */
export class LoginRateLimitError extends Error {
  readonly retryAfterSeconds: number;
  readonly lockedOut: boolean;

  constructor(
    decision: Pick<LoginAttemptDenied, 'retryAfterSeconds' | 'lockedOut'>,
  ) {
    super('Too many sign-in attempts. Try again later.');
    this.name = 'LoginRateLimitError';
    this.retryAfterSeconds = decision.retryAfterSeconds;
    this.lockedOut = decision.lockedOut;
  }
}

/**
 * Thrown by consumers for every credential failure — unknown subject, wrong
 * credential, nothing enrolled — so responses cannot enumerate accounts.
 */
export class InvalidCredentialsError extends Error {
  constructor(message = 'Invalid credentials.') {
    super(message);
    this.name = 'InvalidCredentialsError';
  }
}

/** Default sink: persist every decision as a {@link UsersLoginAuditEvent}. */
export class DurableLoginAuditSink implements LoginAuditSink {
  private constructor(
    private readonly events: UsersLoginAuditEventCollection,
  ) {}

  static async create(
    options: SmrtClassOptions,
  ): Promise<DurableLoginAuditSink> {
    return new DurableLoginAuditSink(
      await UsersLoginAuditEventCollection.create(options),
    );
  }

  async record(entry: LoginAuditEntry): Promise<void> {
    const event = await this.events.create({
      kind: entry.kind,
      outcome: entry.outcome,
      subjectKeyHash: entry.subjectKeyHash,
      sourceKeyHash: entry.sourceKeyHash,
      retryAfterSeconds: entry.retryAfterSeconds ?? null,
      occurredAt: entry.occurredAt,
    });
    event.setMetadata(entry.metadata ?? {});
    await event.save();
  }
}

interface ReservedKey {
  hash: string;
  scope: LoginAttemptScope;
  windowStartedAt: string;
}

/** Resolved sizing of one budget. */
interface Budget {
  maxAttempts: number;
  windowMs: number;
  lockout: Required<LoginLockoutOptions> | null;
  streakResetMs: number;
  /** How long a row this budget writes must outlive the retention sweep. */
  retainMs: number;
}

function resolveBudget(
  options: LoginAttemptLimiterOptions,
  budget: LoginBudgetOptions = {},
): Budget {
  const maxAttempts = Math.max(
    1,
    Math.floor(
      budget.maxFailures ?? options.maxAttempts ?? DEFAULT_LOGIN_MAX_ATTEMPTS,
    ),
  );
  const windowSeconds =
    budget.windowSeconds ??
    options.windowSeconds ??
    DEFAULT_LOGIN_ATTEMPT_WINDOW_SECONDS;
  if (!(Number.isFinite(maxAttempts) && windowSeconds > 0)) {
    throw new Error(
      'LoginAttemptLimiter budgets need a finite maxFailures and a positive windowSeconds.',
    );
  }
  const windowMs = windowSeconds * 1000;
  const configured =
    budget.lockout !== undefined ? budget.lockout : options.lockout;
  const lockout =
    configured === false
      ? null
      : {
          baseSeconds:
            configured?.baseSeconds ?? DEFAULT_LOGIN_LOCKOUT_BASE_SECONDS,
          factor: configured?.factor ?? DEFAULT_LOGIN_LOCKOUT_FACTOR,
          maxSeconds:
            configured?.maxSeconds ?? DEFAULT_LOGIN_LOCKOUT_MAX_SECONDS,
        };
  const lockoutCeilingMs = (lockout?.maxSeconds ?? 0) * 1000;
  const streakResetMs =
    options.streakResetSeconds !== undefined
      ? options.streakResetSeconds * 1000
      : Math.max(windowMs, lockoutCeilingMs) * 2;
  return {
    maxAttempts,
    windowMs,
    lockout,
    streakResetMs,
    retainMs: Math.max(windowMs, streakResetMs),
  };
}

function normalizeKey(scope: LoginAttemptScope, raw: string): string {
  const trimmed = raw.trim();
  return scope === 'subject' ? trimmed.toLowerCase() : trimmed;
}

export class LoginAttemptLimiter {
  private readonly options: LoginAttemptLimiterOptions;
  private readonly budgets: {
    subject: Budget;
    source: Budget | null;
  };
  private readonly sourceStreakDecayMs: number;
  private readonly sourceLockoutAuditMs: number;
  /** Source hash → earliest time its next `source-locked` entry may be reported. */
  private readonly sourceLockoutAudited = new Map<string, number>();
  private attempts!: UsersLoginAttemptCollection;
  private audit: LoginAuditSink | null = null;

  constructor(options: LoginAttemptLimiterOptions) {
    this.options = options;
    const subject = resolveBudget(options, options.subject);
    const source =
      options.source === false ? null : resolveBudget(options, options.source);
    this.budgets = { subject, source };
    this.sourceStreakDecayMs = Math.max(
      0,
      options.sourceStreakDecaySeconds !== undefined
        ? options.sourceStreakDecaySeconds * 1000
        : (source ?? subject).windowMs * 2,
    );
    this.sourceLockoutAuditMs = Math.max(
      0,
      (options.sourceLockoutAuditSeconds ??
        DEFAULT_SOURCE_LOCKOUT_AUDIT_SECONDS) * 1000,
    );
  }

  /** False when this limiter was configured with `source: false`. */
  get limitsSource(): boolean {
    return this.budgets.source !== null;
  }

  static async create(
    options: LoginAttemptLimiterOptions,
  ): Promise<LoginAttemptLimiter> {
    const limiter = new LoginAttemptLimiter(options);
    await limiter.initialize();
    return limiter;
  }

  async initialize(): Promise<void> {
    this.attempts = await UsersLoginAttemptCollection.create(this.options);
    if (this.options.audit === false) {
      this.audit = null;
    } else if (this.options.audit) {
      this.audit = this.options.audit;
    } else {
      this.audit = await DurableLoginAuditSink.create(this.options);
    }
  }

  /** Stable, peppered hash for a key. Exposed so hosts can correlate audit rows. */
  hashKey(scope: LoginAttemptScope, raw: string): string {
    return bytesToHex(
      sha256(
        new TextEncoder().encode(
          `${this.options.keyPepper ?? ''}\u0000${scope}:${normalizeKey(scope, raw)}`,
        ),
      ),
    );
  }

  /**
   * Lockout length for the n-th consecutive exhausted budget (0-based) of the
   * given scope's budget (the subject's by default).
   */
  lockoutMsFor(
    exhaustedBudgets: number,
    scope: LoginAttemptScope = 'subject',
  ): number {
    const lockout = this.budgetFor(scope)?.lockout;
    if (!lockout) return 0;
    const seconds = Math.min(
      lockout.maxSeconds,
      lockout.baseSeconds * lockout.factor ** exhaustedBudgets,
    );
    return Math.max(0, Math.floor(seconds * 1000));
  }

  private budgetFor(scope: LoginAttemptScope): Budget | null {
    return scope === 'source' ? this.budgets.source : this.budgets.subject;
  }

  /**
   * Reserve one attempt against every key supplied. Subject is reserved
   * first; if the source then refuses, the subject reservation is handed
   * back so one noisy source cannot burn every account's budget.
   */
  async reserve(
    input: ReserveLoginAttemptOptions,
  ): Promise<LoginAttemptDecision> {
    const subjectHash =
      input.subject != null && input.subject.trim() !== ''
        ? this.hashKey('subject', input.subject)
        : null;
    // A disabled source budget ignores the key, so it cannot stand in for a
    // missing subject below.
    const sourceHash =
      this.budgets.source && input.source != null && input.source.trim() !== ''
        ? this.hashKey('source', input.source)
        : null;
    if (!subjectHash && !sourceHash) {
      // Fail closed: a limiter call that limits nothing is a caller bug (a
      // verifier whose subjectKey() returned ''), not an unlimited lease.
      throw new Error(
        this.budgets.source
          ? 'LoginAttemptLimiter.reserve() needs a subject or a source key.'
          : 'LoginAttemptLimiter.reserve() needs a subject key: the source budget is disabled.',
      );
    }
    const reserved: ReservedKey[] = [];
    const audit = (
      outcome: LoginAuditOutcome,
      extra: Partial<LoginAuditEntry> = {},
    ) =>
      this.report({
        kind: input.kind,
        outcome,
        subjectKeyHash: subjectHash,
        sourceKeyHash: sourceHash,
        occurredAt: new Date(),
        metadata: input.metadata,
        ...extra,
      });

    for (const [scope, hash] of [
      ['subject', subjectHash],
      ['source', sourceHash],
    ] as const) {
      const budget = this.budgetFor(scope);
      if (!hash || !budget) continue;
      const reservation = await this.attempts.reserveAttempt({
        limiterKey: hash,
        scope,
        maxAttempts: budget.maxAttempts,
        windowMs: budget.windowMs,
        streakResetMs: budget.streakResetMs,
        retainMs: budget.retainMs,
      });
      if (reservation.allowed) {
        reserved.push({
          hash,
          scope,
          windowStartedAt: reservation.windowStartedAt,
        });
        continue;
      }
      await this.releaseAll(reserved, false);
      await audit('denied', {
        retryAfterSeconds: reservation.retryAfterSeconds,
        metadata: {
          ...input.metadata,
          scope,
          lockedOut: reservation.lockedOut,
        },
      });
      return {
        allowed: false,
        lockedOut: reservation.lockedOut,
        retryAfterSeconds: reservation.retryAfterSeconds,
        scope,
      };
    }

    let settled = false;
    const settle = () => {
      if (settled) throw new Error('Login attempt lease already settled.');
      settled = true;
    };

    return {
      allowed: true,
      budgetExpiresAt: Math.min(
        ...reserved.map(
          (key) =>
            Date.parse(key.windowStartedAt) +
            (this.budgetFor(key.scope) as Budget).windowMs,
        ),
      ),
      subjectKeyHash: subjectHash,
      sourceKeyHash: sourceHash,
      fail: async (metadata) => {
        settle();
        let lockedOut = false;
        let retryAfterSeconds: number | null = null;
        let sourceLocked: { hash: string; seconds: number } | null = null;
        for (const key of reserved) {
          const budget = this.budgetFor(key.scope) as Budget;
          const outcome = await this.attempts.recordFailure({
            limiterKey: key.hash,
            maxAttempts: budget.maxAttempts,
            retainMs: budget.retainMs,
            streakDecayMs:
              key.scope === 'source' ? this.sourceStreakDecayMs : 0,
            lockoutMsFor: (n) => this.lockoutMsFor(n, key.scope),
          });
          if (outcome.lockedUntil) {
            lockedOut = true;
            const seconds = Math.max(
              1,
              Math.ceil((Date.parse(outcome.lockedUntil) - Date.now()) / 1000),
            );
            retryAfterSeconds = Math.max(retryAfterSeconds ?? 0, seconds);
            if (key.scope === 'source') {
              sourceLocked = { hash: key.hash, seconds };
            }
          }
        }
        await audit(lockedOut ? 'locked' : 'failed', {
          retryAfterSeconds: retryAfterSeconds ?? undefined,
          metadata: { ...input.metadata, ...metadata },
        });
        if (sourceLocked) {
          await this.reportSourceLockout(
            input.kind,
            sourceLocked.hash,
            sourceLocked.seconds,
          );
        }
        return { lockedOut, retryAfterSeconds };
      },
      succeed: async (metadata) => {
        settle();
        if (!input.retainOnSuccess) await this.releaseAll(reserved, true);
        await audit('succeeded', {
          metadata: { ...input.metadata, ...metadata },
        });
      },
      release: async () => {
        settle();
        await this.releaseAll(reserved, false);
      },
    };
  }

  /** Report an administrative credential event through the same sink. */
  async recordManagement(input: {
    kind: string;
    subject?: string | null;
    source?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    await this.report({
      kind: input.kind,
      outcome: 'managed',
      subjectKeyHash: input.subject
        ? this.hashKey('subject', input.subject)
        : null,
      sourceKeyHash: input.source ? this.hashKey('source', input.source) : null,
      occurredAt: new Date(),
      metadata: input.metadata,
    });
  }

  /** Prune idle limiter rows (retention sweep). */
  async cleanupIdle(options: { dryRun?: boolean } = {}): Promise<number> {
    return this.attempts.deleteIdle(options);
  }

  private async releaseAll(
    keys: ReservedKey[],
    resetStreak: boolean,
  ): Promise<void> {
    for (const key of keys) {
      try {
        await this.attempts.releaseAttempt(key.hash, key.windowStartedAt, {
          // A success proves something about the subject only. The source
          // (a shared device or address) keeps its streak, or anyone with
          // one valid credential could zero the backoff that stops them
          // guessing at everyone else's; it decays gradually with time since
          // its last failure instead (`sourceStreakDecaySeconds`).
          resetStreak: resetStreak && key.scope === 'subject',
        });
      } catch {
        // Reservations are fail-closed and expire with their window. A
        // cleanup outage must never turn a committed sign-in into an
        // apparent failure; retaining the reservation is the safe fallback.
      }
    }
  }

  /**
   * Report that a source lockout started, without the subject or the caller's
   * metadata, so the entry attributes the outage to the address or device but
   * never names an attempted account. Rate limited per source, in memory, so
   * a sustained attack yields a bounded number of entries per instance.
   */
  private async reportSourceLockout(
    kind: string,
    sourceKeyHash: string,
    retryAfterSeconds: number,
  ): Promise<void> {
    if (!this.audit) return;
    const now = Date.now();
    const next = this.sourceLockoutAudited.get(sourceKeyHash);
    if (next !== undefined && next > now) return;
    this.sourceLockoutAudited.delete(sourceKeyHash);
    if (this.sourceLockoutAudited.size >= SOURCE_LOCKOUT_AUDIT_MEMORY) {
      for (const [hash, until] of this.sourceLockoutAudited) {
        if (until <= now) this.sourceLockoutAudited.delete(hash);
      }
      // Still full of live entries: forget the oldest rather than grow.
      while (this.sourceLockoutAudited.size >= SOURCE_LOCKOUT_AUDIT_MEMORY) {
        const oldest = this.sourceLockoutAudited.keys().next().value;
        if (oldest === undefined) break;
        this.sourceLockoutAudited.delete(oldest);
      }
    }
    this.sourceLockoutAudited.set(
      sourceKeyHash,
      now + this.sourceLockoutAuditMs,
    );
    await this.report({
      kind,
      outcome: 'source-locked',
      subjectKeyHash: null,
      sourceKeyHash,
      retryAfterSeconds,
      occurredAt: new Date(now),
      metadata: { scope: 'source' },
    });
  }

  private async report(entry: LoginAuditEntry): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.record(entry);
    } catch {
      // The audit sink is observability, not authorization. A failing sink
      // must not block or alter the sign-in decision already made.
    }
  }
}
