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
  now?: () => number;
  /** Test seam: the shell db (default: the request-scoped shell db). */
  db?: () => Promise<import('@happyvertical/sql').DatabaseInterface>;
  /** Test seam: skip the cloud-profile check. */
  profile?: () => Promise<string>;
}

export class RequestMeter {
  private readonly flushMs: number;
  private readonly now: () => number;
  private readonly dbOf: NonNullable<RequestMeterOptions['db']>;
  private readonly profileOf: NonNullable<RequestMeterOptions['profile']>;
  private batches = new Map<string, Batch>();
  /** Detached batches currently being persisted to `_smrt_tenant_usage_metrics`. */
  private writing = new Set<Batch>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private flushing: Promise<void> | null = null;
  private writingPromise: Promise<void> | null = null;
  private activeReaders = 0;
  private drainReaders: Array<() => void> = [];

  constructor(options: RequestMeterOptions = {}) {
    this.flushMs = options.flushMs ?? DEFAULT_FLUSH_MS;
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

  /**
   * Run a persisted + pending usage snapshot without overlapping an in-flight
   * database flush, so flushing batches are neither omitted nor double-counted.
   */
  async withConsistentSnapshot<T>(read: () => Promise<T>): Promise<T> {
    while (this.writingPromise) await this.writingPromise;
    this.activeReaders += 1;
    try {
      return await read();
    } finally {
      this.activeReaders -= 1;
      if (this.activeReaders === 0 && this.drainReaders.length > 0) {
        for (const wake of this.drainReaders.splice(0)) wake();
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

  private async runFlush(): Promise<void> {
    while (this.activeReaders > 0) {
      await new Promise<void>((resolve) => this.drainReaders.push(resolve));
    }
    const p = this.write().finally(() => {
      if (this.writingPromise === p) this.writingPromise = null;
    });
    this.writingPromise = p;
    await p;
  }

  private async write(): Promise<void> {
    const batches = [...this.batches.values()];
    this.batches = new Map();
    if (batches.length === 0) return;
    for (const batch of batches) this.writing.add(batch);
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
          this.writing.delete(batch);
        }
      }
    } catch {
      // The batch is dropped: best effort, never a retry storm.
    } finally {
      for (const batch of batches) this.writing.delete(batch);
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
    this.writing.clear();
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
