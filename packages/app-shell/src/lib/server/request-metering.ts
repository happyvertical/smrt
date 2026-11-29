// Per-tenant request counts with the kind of caller (#5199, request half).
//
// Core reports every generated REST request to a sink with the DECIDED
// principal's tenant and caller kind (`APIConfig.requestMeter`, #5199); the
// engine host hands each one here (`HostOptions.onRequest`). Cloud only: the
// desktop host is built without the option and never loads this file.
//
// Cost: a request is one map increment. Counts are batched per
// (tenant, callerKind, refused, utcDay) and written as `api.requests` COUNTER
// rows (`TenantUsageMetric`; summing is right for a counter) by an unref'd
// timer or once a batch holds enough distinct keys. Bucketing by the admission
// UTC day (`request.at ?? now`) and clamping `windowEnd` to that UTC day's
// midnight keeps requests admitted before UTC midnight in the period that
// admitted them even when they complete or flush afterward. A write that fails
// drops that batch (best effort: metering never retries into a storm and never
// fails a request). Nothing here is awaited by the request, and nothing throws
// into it.
//
// Tenant and caller kind come from the principal core decided (the host's
// verified caller), never from the request the client sent. `callerKind` is an
// opaque string (owner, staff, guest, job, service ...): a kind is a dimension
// value, not a branch, and a caller with none is `unknown`.
import { randomUUID } from 'node:crypto';
import { TenantUsageMetricCollection } from '@happyvertical/smrt-subscriptions';
import { withTenant } from '@happyvertical/smrt-tenancy';
import { getShellDb, shellProfile } from './host.ts';
import { REQUEST_COUNT_METRIC } from './storage-metering.ts';

/** `source` of every request-count row. */
export const REQUEST_SOURCE = 'app-shell.requests';
/** Dimension value for a caller with no kind. */
export const UNKNOWN_CALLER_KIND = 'unknown';
const USAGE_TABLE = '_smrt_tenant_usage_metrics';
/** How often a batch is written. */
export const DEFAULT_FLUSH_MS = 60_000;
/** Max time a cap snapshot waits on an in-flight flush of the SAME tenant before failing open. */
export const DEFAULT_SNAPSHOT_WAIT_MS = 250;
/** A batch holding this many distinct keys is written at once. */
const MAX_KEYS = 1_000;
const DAY_MS = 86_400_000;

const utcDayKey = (ms: number): number => Math.floor(ms / DAY_MS);
const utcDayEndMs = (ms: number): number =>
  (Math.floor(ms / DAY_MS) + 1) * DAY_MS;

/** What the engine host reports for one request. */
export interface RequestCount {
  tenantId: string | null;
  callerKind: string | null;
  limited: boolean;
  /** Why core refused it, or null when it was served. */
  refused: string | null;
  /** Accounting timestamp (`ms`) when the request was admitted, when known. */
  at?: number;
}

interface Batch {
  tenantId: string;
  callerKind: string;
  limited: boolean;
  refused: string | null;
  count: number;
  /** Earliest request timestamp in this UTC-day batch (`ms`). */
  since: number;
  /** Latest request timestamp in this UTC-day batch (`ms`). */
  until: number;
}

export interface RequestMeterOptions {
  flushMs?: number;
  /** Max wait (`ms`) for an in-flight flush of the same tenant during `withConsistentSnapshot`. */
  snapshotWaitMs?: number;
  now?: () => number;
  /** Test seam: the shell db (default: the request-scoped shell db). */
  db?: () => Promise<import('@happyvertical/sql').DatabaseInterface>;
  /** Test seam: skip the cloud-profile check. */
  profile?: () => Promise<string>;
}

export class RequestMeter {
  private readonly flushMs: number;
  private readonly snapshotWaitMs: number;
  private readonly now: () => number;
  private readonly dbOf: NonNullable<RequestMeterOptions['db']>;
  private readonly profileOf: NonNullable<RequestMeterOptions['profile']>;
  private batches = new Map<string, Batch>();
  /** Detached batches currently being persisted to `_smrt_tenant_usage_metrics`. */
  private writing = new Set<Batch>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private flushing: Promise<void> | null = null;
  private activeReadersByTenant = new Map<string, number>();
  private writingWaiters = new Map<string, Set<() => void>>();
  private readerWaiters = new Map<string, Set<() => void>>();

  constructor(options: RequestMeterOptions = {}) {
    this.flushMs = options.flushMs ?? DEFAULT_FLUSH_MS;
    this.snapshotWaitMs = options.snapshotWaitMs ?? DEFAULT_SNAPSHOT_WAIT_MS;
    this.now = options.now ?? Date.now;
    this.dbOf = options.db ?? getShellDb;
    this.profileOf = options.profile ?? shellProfile;
  }

  /** Count one request. A map write; never throws, never waits. */
  note(request: RequestCount): void {
    try {
      // A request with no tenant has nowhere to be counted.
      if (!request.tenantId) return;
      const at =
        typeof request.at === 'number' && Number.isFinite(request.at)
          ? request.at
          : this.now();
      const callerKind = request.callerKind || UNKNOWN_CALLER_KIND;
      const key = `${request.tenantId}\u0000${callerKind}\u0000${request.refused ?? ''}\u0000${utcDayKey(at)}`;
      const held = this.batches.get(key);
      if (held) {
        held.count += 1;
        if (at < held.since) held.since = at;
        if (at > held.until) held.until = at;
      } else {
        this.batches.set(key, {
          tenantId: request.tenantId,
          callerKind,
          limited: request.limited,
          refused: request.refused,
          count: 1,
          since: at,
          until: at,
        });
      }
      this.startTimer();
      if (this.batches.size >= MAX_KEYS) void this.flush().catch(() => {});
    } catch {
      // Metering never fails a request.
    }
  }

  /**
   * Served requests held for the tenant (including detached batches currently
   * flushing to the database) that are not yet persisted. When `bounds` is
   * supplied, only batches whose `since` falls inside the window are counted
   * (`[start, end)` for calendar windows, `[start, end]` when `inclusiveEnd` is
   * set for rolling windows), matching the persisted `windowStart` query.
   */
  pendingServed(
    tenantId: string,
    bounds?: { start: Date; end: Date; inclusiveEnd?: boolean },
  ): number {
    let n = 0;
    const visit = (iter: Iterable<Batch>) => {
      for (const b of iter) {
        if (b.tenantId !== tenantId || b.refused || b.limited) continue;
        if (bounds) {
          if (b.since < bounds.start.getTime()) continue;
          const endMs = bounds.end.getTime();
          if (bounds.inclusiveEnd ? b.since > endMs : b.since >= endMs)
            continue;
        }
        n += b.count;
      }
    };
    visit(this.writing);
    visit(this.batches.values());
    return n;
  }

  private hasWritingFor(tenantId: string): boolean {
    for (const b of this.writing) if (b.tenantId === tenantId) return true;
    return false;
  }

  private notifyWritingDone(tenantId: string): void {
    if (this.hasWritingFor(tenantId)) return;
    const waiters = this.writingWaiters.get(tenantId);
    if (!waiters) return;
    this.writingWaiters.delete(tenantId);
    for (const wake of waiters) wake();
  }

  private waitForTenantWrite(tenantId: string, waitMs: number): Promise<void> {
    if (!this.hasWritingFor(tenantId)) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      let waiters = this.writingWaiters.get(tenantId);
      if (!waiters) {
        waiters = new Set();
        this.writingWaiters.set(tenantId, waiters);
      }
      const onDone = () => {
        clearTimeout(timer);
        waiters?.delete(onDone);
        if (waiters && waiters.size === 0) this.writingWaiters.delete(tenantId);
        resolve();
      };
      const timer = setTimeout(() => {
        waiters?.delete(onDone);
        if (waiters && waiters.size === 0) this.writingWaiters.delete(tenantId);
        reject(new Error('request meter flush wait timed out'));
      }, waitMs);
      timer.unref?.();
      waiters.add(onDone);
    });
  }

  private waitForTenantReaders(
    tenantId: string,
    waitMs: number,
  ): Promise<boolean> {
    if (!this.activeReadersByTenant.get(tenantId)) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      let waiters = this.readerWaiters.get(tenantId);
      if (!waiters) {
        waiters = new Set();
        this.readerWaiters.set(tenantId, waiters);
      }
      const onDone = () => {
        clearTimeout(timer);
        waiters?.delete(onDone);
        if (waiters && waiters.size === 0) this.readerWaiters.delete(tenantId);
        resolve(true);
      };
      const timer = setTimeout(() => {
        waiters?.delete(onDone);
        if (waiters && waiters.size === 0) this.readerWaiters.delete(tenantId);
        resolve(false);
      }, waitMs);
      timer.unref?.();
      waiters.add(onDone);
    });
  }

  /**
   * Run a persisted + pending usage snapshot for `tenantId` without overlapping
   * an in-flight database flush of `tenantId`. Unrelated tenants never wait on
   * each other; if `tenantId`'s own flush is stalled past `waitMs`, rejects
   * before calling `read()` so no inconsistent snapshot is cached and the host
   * fails open.
   */
  async withConsistentSnapshot<T>(
    tenantId: string,
    read: () => Promise<T>,
    waitMs = this.snapshotWaitMs,
  ): Promise<T> {
    while (this.hasWritingFor(tenantId)) {
      await this.waitForTenantWrite(tenantId, waitMs);
    }
    this.activeReadersByTenant.set(
      tenantId,
      (this.activeReadersByTenant.get(tenantId) ?? 0) + 1,
    );
    try {
      return await read();
    } finally {
      const left = (this.activeReadersByTenant.get(tenantId) ?? 1) - 1;
      if (left <= 0) {
        this.activeReadersByTenant.delete(tenantId);
        const waiters = this.readerWaiters.get(tenantId);
        if (waiters) {
          this.readerWaiters.delete(tenantId);
          for (const wake of waiters) wake();
        }
      } else {
        this.activeReadersByTenant.set(tenantId, left);
      }
    }
  }

  /** Write the held counts now. Resolves when written; never rejects. */
  flush(): Promise<void> {
    // One flush at a time; counts noted meanwhile ride the next.
    this.flushing ??= this.runFlush().finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  private detachReadyBatches(): {
    ready: Batch[];
    blockedTenants: Set<string>;
  } {
    const ready: Batch[] = [];
    const blockedTenants = new Set<string>();
    for (const [key, batch] of this.batches) {
      if ((this.activeReadersByTenant.get(batch.tenantId) ?? 0) > 0) {
        blockedTenants.add(batch.tenantId);
        continue;
      }
      this.batches.delete(key);
      this.writing.add(batch);
      ready.push(batch);
    }
    return { ready, blockedTenants };
  }

  private async runFlush(): Promise<void> {
    const first = this.detachReadyBatches();
    if (first.ready.length > 0) await this.writeBatches(first.ready);
    for (const tenantId of first.blockedTenants) {
      const freed = await this.waitForTenantReaders(
        tenantId,
        this.snapshotWaitMs,
      );
      if (!freed) continue;
      const next = this.detachReadyBatches();
      if (next.ready.length > 0) await this.writeBatches(next.ready);
    }
  }

  private async writeBatches(batches: Batch[]): Promise<void> {
    const releaseBatch = (batch: Batch) => {
      if (this.writing.delete(batch)) this.notifyWritingDone(batch.tenantId);
    };
    try {
      if ((await this.profileOf()) !== 'cloud') return;
      const db = await this.dbOf();
      if (!(await db.tableExists(USAGE_TABLE))) return;
      const flushNow = this.now();
      for (const batch of batches) {
        const endMs = Math.min(
          utcDayEndMs(batch.since),
          Math.max(flushNow, batch.until, batch.since + 1),
        );
        try {
          await withTenant(
            { tenantId: batch.tenantId, permissions: new Set<string>() },
            async () => {
              const metrics = await TenantUsageMetricCollection.create({ db });
              await metrics.recordUsage({
                tenantId: batch.tenantId,
                metricKey: REQUEST_COUNT_METRIC,
                quantity: batch.count,
                windowStart: new Date(batch.since),
                windowEnd: new Date(endMs),
                source: REQUEST_SOURCE,
                sourceId: randomUUID(),
                dimensions: {
                  callerKind: batch.callerKind,
                  limited: batch.limited,
                  refused: batch.refused,
                },
              });
            },
          );
        } catch {
          // Best effort per batch.
        } finally {
          releaseBatch(batch);
        }
      }
    } catch {
      // The batch is dropped: best effort, never a retry storm.
    } finally {
      for (const batch of batches) releaseBatch(batch);
    }
  }

  private startTimer(): void {
    if (this.timer) return;
    this.timer = setInterval(
      () => void this.flush().catch(() => {}),
      this.flushMs,
    );
    this.timer.unref?.();
  }

  /** Stop the timer and drop held counts (tests, shutdown). */
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.batches = new Map();
    const tenants = new Set<string>();
    for (const b of this.writing) tenants.add(b.tenantId);
    this.writing.clear();
    for (const tenantId of tenants) this.notifyWritingDone(tenantId);
  }
}

let shared: RequestMeter | null = null;

/** The process's request meter (created on first use). */
export function requestMeter(): RequestMeter {
  shared ??= new RequestMeter();
  return shared;
}

/** Stop and drop the process's request meter (tests). */
export function resetRequestMeter(next: RequestMeter | null = null): void {
  shared?.stop();
  shared = next;
}
