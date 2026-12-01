// Method slots: how many method runs may be in flight at once on an executor
// that runs method code OUTSIDE this process (a remote one). A run holds its
// slot for its whole life; a caller waiting for one holds nothing else, so the
// host takes a slot BEFORE it takes a database connection or a worker call
// (`AppHost.onApp`). Without that, a slow executor would turn into a database
// outage for every other tenant: ten tenants parked in slow runs would hold
// every pooled connection while they wait on it.
//
// Fairness: one slot per tenant at a time (live and draft hosts of a tenant
// share it), a short queue per tenant, and waiting tenants served round-robin.
import { DatabaseBusyError } from './errors.ts';

export interface MethodSlotOptions {
  /** Runs in flight across all tenants. Default 2. */
  total?: number;
  /** Runs in flight per tenant. Default 1. */
  perTenant?: number;
  /** Callers that may wait per tenant. Default 4. */
  queuePerTenant?: number;
  /** Longest a caller waits for a slot (ms). Default 2000. */
  waitMs?: number;
}

/** A reserved slot. `release` is idempotent. */
export interface MethodLease {
  readonly tenantId: string;
  /** When it was reserved (ms since the epoch). */
  readonly at: number;
  release(): void;
}

interface Waiter {
  tenantId: string;
  grant: () => void;
  fail: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  onAbort?: () => void;
  signal?: AbortSignal;
}

export class MethodSlots {
  private readonly total: number;
  private readonly perTenant: number;
  private readonly queuePerTenant: number;
  private readonly waitMs: number;
  private inFlight = 0;
  private readonly held = new Map<string, number>();
  /** Waiters by tenant, in arrival order; the Map's order is the round-robin ring. */
  private readonly waiting = new Map<string, Waiter[]>();

  constructor(opts: MethodSlotOptions = {}) {
    this.total = opts.total ?? 2;
    this.perTenant = opts.perTenant ?? 1;
    this.queuePerTenant = opts.queuePerTenant ?? 4;
    this.waitMs = opts.waitMs ?? 2000;
    for (const [k, v] of Object.entries({
      total: this.total,
      perTenant: this.perTenant,
      queuePerTenant: this.queuePerTenant,
      waitMs: this.waitMs,
    }))
      if (!Number.isInteger(v) || v < 1)
        throw new RangeError(
          `method slot option ${k} must be a whole number, 1 or more`,
        );
  }

  /** The configured bounds (tests and metrics). */
  get limits() {
    return {
      total: this.total,
      perTenant: this.perTenant,
      queuePerTenant: this.queuePerTenant,
      waitMs: this.waitMs,
    };
  }

  /** Runs in flight, and callers waiting (tests and metrics). */
  get stats() {
    let waiting = 0;
    for (const w of this.waiting.values()) waiting += w.length;
    return { inFlight: this.inFlight, waiting };
  }

  private busy(why: string) {
    return new DatabaseBusyError(
      `method code is busy (${why}); nothing ran, try again shortly`,
    );
  }

  private canTake(tenantId: string) {
    return (
      this.inFlight < this.total &&
      (this.held.get(tenantId) ?? 0) < this.perTenant
    );
  }

  private take(tenantId: string): MethodLease {
    this.inFlight++;
    this.held.set(tenantId, (this.held.get(tenantId) ?? 0) + 1);
    let done = false;
    return {
      tenantId,
      at: Date.now(),
      release: () => {
        if (done) return;
        done = true;
        this.inFlight--;
        const n = (this.held.get(tenantId) ?? 1) - 1;
        if (n) this.held.set(tenantId, n);
        else this.held.delete(tenantId);
        this.pump();
      },
    };
  }

  /**
   * Reserve a slot for `tenantId`: at once when one is free, else after a wait
   * of at most `waitMs`. Refuses (`DatabaseBusyError`, a 503) when the tenant's
   * queue is full or the wait runs out; a refused or aborted caller holds
   * nothing.
   */
  reserve(tenantId: string, signal?: AbortSignal): Promise<MethodLease> {
    if (signal?.aborted) return Promise.reject(this.busy('cancelled'));
    if (this.canTake(tenantId) && !this.waiting.get(tenantId)?.length)
      return Promise.resolve(this.take(tenantId));
    const queue = this.waiting.get(tenantId) ?? [];
    if (queue.length >= this.queuePerTenant)
      return Promise.reject(this.busy('too many waiting'));
    return new Promise<MethodLease>((resolve, reject) => {
      const waiter: Waiter = {
        tenantId,
        signal,
        grant: () => {
          this.forget(waiter);
          resolve(this.take(tenantId));
        },
        fail: (e) => {
          this.forget(waiter);
          reject(e);
        },
        timer: setTimeout(
          () => waiter.fail(this.busy('waited too long')),
          this.waitMs,
        ),
      };
      if (signal) {
        waiter.onAbort = () => waiter.fail(this.busy('cancelled'));
        signal.addEventListener('abort', waiter.onAbort, { once: true });
      }
      queue.push(waiter);
      this.waiting.set(tenantId, queue);
    });
  }

  private forget(w: Waiter) {
    clearTimeout(w.timer);
    if (w.signal && w.onAbort) w.signal.removeEventListener('abort', w.onAbort);
    const q = this.waiting.get(w.tenantId);
    if (!q) return;
    const i = q.indexOf(w);
    if (i >= 0) q.splice(i, 1);
    if (!q.length) this.waiting.delete(w.tenantId);
  }

  /** Hand free slots to waiting tenants, round-robin: a served tenant goes to the back. */
  private pump() {
    let progressed = true;
    while (progressed && this.inFlight < this.total) {
      progressed = false;
      for (const [tenantId, q] of [...this.waiting]) {
        if (this.inFlight >= this.total) break;
        if (!q.length || !this.canTake(tenantId)) continue;
        const next = q[0];
        // Re-insert the tenant at the back of the ring before granting.
        this.waiting.delete(tenantId);
        this.waiting.set(tenantId, q);
        next.grant();
        progressed = true;
      }
    }
  }
}
