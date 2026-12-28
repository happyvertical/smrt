/** Limits of the relay. Every one has a default; none is a price or a plan. */

/** What one account may use. The host may set these per account. */
export interface AccountLimits {
  /** Desktops connected at once. */
  maxDesktops: number;
  /** Phone streams at once, over all desktops of the account. */
  maxStreams: number;
  /** New phone streams per minute, per desktop. */
  maxOpensPerMinute: number;
  /** Bytes per second over all streams and both directions. */
  bytesPerSecond: number;
  /** A stream with no bytes in either direction for this long is closed. */
  streamIdleMs: number;
}

export const DEFAULT_ACCOUNT_LIMITS: Readonly<AccountLimits> = Object.freeze({
  maxDesktops: 10,
  maxStreams: 32,
  maxOpensPerMinute: 240,
  bytesPerSecond: 8 * 1024 * 1024,
  streamIdleMs: 10 * 60_000,
});

/** What the relay process spends on everyone together. */
export interface RelayLimits {
  /** Open sockets, whoever they belong to. */
  maxSockets: number;
  /**
   * Desktops that have connected but not finished authenticating, or were
   * refused and have not closed yet.
   */
  maxPendingDesktops: number;
  /** Time a desktop has to authenticate, the host's answer included. */
  handshakeTimeoutMs: number;
  /** Time a desktop has to pick up a phone stream. */
  dialTimeoutMs: number;
  /** A control connection that misses a ping for this long is dropped. */
  heartbeatMs: number;
  /** How often the host is asked again whether a desktop is entitled. */
  entitlementRecheckMs: number;
  /**
   * How long a connected desktop is kept while the host cannot answer. After
   * that it is disconnected (`unavailable`) and may reconnect.
   */
  entitlementGraceMs: number;
}

export const DEFAULT_RELAY_LIMITS: Readonly<RelayLimits> = Object.freeze({
  maxSockets: 10_000,
  maxPendingDesktops: 500,
  handshakeTimeoutMs: 10_000,
  dialTimeoutMs: 10_000,
  heartbeatMs: 30_000,
  entitlementRecheckMs: 60_000,
  entitlementGraceMs: 10 * 60_000,
});

export function resolveLimits<T extends object>(
  defaults: Readonly<T>,
  overrides: Partial<T> | undefined,
): T {
  const limits = { ...defaults } as T;
  for (const name of Object.keys(defaults) as Array<keyof T>) {
    const value = overrides?.[name];
    if (value === undefined) continue;
    if (!Number.isSafeInteger(value) || (value as number) < 1)
      throw new TypeError(
        `access relay: ${String(name)} must be a positive integer`,
      );
    limits[name] = value;
  }
  return limits;
}

/**
 * A byte budget shared by the streams of one account. Bytes are always
 * forwarded; the answer is how long to wait before reading more.
 */
export class ByteBudget {
  #available: number;
  #last: number;

  constructor(
    private bytesPerSecond: number,
    private readonly now: () => number,
  ) {
    this.#available = bytesPerSecond;
    this.#last = now();
  }

  setRate(bytesPerSecond: number): void {
    this.bytesPerSecond = bytesPerSecond;
  }

  take(bytes: number): number {
    const now = this.now();
    this.#available = Math.min(
      this.bytesPerSecond,
      this.#available + ((now - this.#last) / 1000) * this.bytesPerSecond,
    );
    this.#last = now;
    this.#available -= bytes;
    return this.#available >= 0
      ? 0
      : Math.ceil((-this.#available / this.bytesPerSecond) * 1000);
  }
}
