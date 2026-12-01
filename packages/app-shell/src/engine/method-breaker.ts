// A circuit breaker for the remote method executor (S3, refs #5597): after
// `threshold` failures in a row the circuit opens and every call fails at once
// for `openMs`, so a dead runner costs a caller nothing instead of its whole
// deadline. After that one probe call is let through; its outcome closes the
// circuit or opens it again. Plain state, no timers: time is read when asked.

export type BreakerState = 'closed' | 'open' | 'half-open';

export interface BreakerOptions {
  /** Failures in a row that open the circuit. Default 5. */
  threshold?: number;
  /** How long it stays open before one probe is allowed (ms). Default 5000. */
  openMs?: number;
  now?: () => number;
  /** Called when the state changes. */
  onChange?: (state: BreakerState) => void;
}

export class CircuitBreaker {
  private readonly threshold: number;
  private readonly openMs: number;
  private readonly now: () => number;
  private readonly onChange?: (state: BreakerState) => void;
  private failures = 0;
  private openedAt = 0;
  private current: BreakerState = 'closed';
  private probing = false;
  /** How many times it opened (metrics). */
  opened = 0;

  constructor(o: BreakerOptions = {}) {
    this.threshold = o.threshold ?? 5;
    this.openMs = o.openMs ?? 5000;
    this.now = o.now ?? Date.now;
    this.onChange = o.onChange;
    for (const [k, v] of Object.entries({
      threshold: this.threshold,
      openMs: this.openMs,
    }))
      if (!Number.isInteger(v) || v < 1)
        throw new RangeError(`breaker option ${k} must be a whole number`);
  }

  get state(): BreakerState {
    return this.current;
  }

  private set(s: BreakerState) {
    if (s === this.current) return;
    this.current = s;
    this.onChange?.(s);
  }

  /** Would a call be refused right now? Does not take the probe. */
  isOpen(): boolean {
    if (this.current === 'closed') return false;
    if (this.current === 'open')
      return this.now() - this.openedAt < this.openMs;
    return this.probing;
  }

  /**
   * Ask to make a call. Returns false when the circuit refuses it; true
   * otherwise, and every true is answered with exactly one of `success`,
   * `failure` or `neutral`.
   */
  admit(): boolean {
    if (this.current === 'closed') return true;
    if (this.current === 'open') {
      if (this.now() - this.openedAt < this.openMs) return false;
      this.set('half-open');
    }
    if (this.probing) return false;
    this.probing = true;
    return true;
  }

  success() {
    this.failures = 0;
    this.probing = false;
    this.set('closed');
  }

  failure() {
    this.probing = false;
    this.failures++;
    if (this.current === 'half-open' || this.failures >= this.threshold) {
      this.openedAt = this.now();
      this.failures = 0;
      this.opened++;
      this.set('open');
    }
  }

  /** The call proved nothing either way (a 429, or the caller gave up). */
  neutral() {
    this.probing = false;
    // A probe that proved nothing leaves the circuit half-open for the next.
  }
}
