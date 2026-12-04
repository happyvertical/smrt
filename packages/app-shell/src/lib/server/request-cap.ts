// The plan's request cap per billing period (#5198), cloud only.
//
// The cap is a plan threshold: `metricKey: 'api.requests'`, `enforcement:
// 'block'`, `limit` = requests, `window` = `day | week | month | year`
// (calendar, UTC) or `rolling` (the last 30 days), the same threshold shape and
// `getWindowForThreshold` the hosted AI spend caps use (#5194, hosted-inference
// docs). A plan with no such threshold, or one that only observes or warns,
// has no cap. The shell has no billing anchor of its own, so a "billing
// period" is the threshold's own window; a calendar month is the
// conservative reading of "per month". The strictest matching threshold wins.
//
// What counts: SERVED requests, the `api.requests` rows that carry no
// `refused` reason (`request-metering.ts`). A refused request (401, 403, 429,
// a 404, a parked DELETE, a cap refusal, a thrown call) never burns the cap:
// `check` reserves a slot synchronously before `onApp`, `commit()` keeps it
// once the request is served, and `release()` returns it on any downstream
// refusal or failure. A row is assigned to the window its `windowStart` falls
// in, so a batch that straddles a boundary is counted once, in the period it
// began.
//
// Cheap: one plan read and one usage sum per tenant per `ttlMs` (30 s), with
// concurrent cold or expired callers coalesced onto one in-flight load per
// tenant, plus an in-memory count of served and in-flight requests since. The
// persisted count lags the meter's flush (60 s, per process), drops on a
// failed write and is per process, so the cap is approximate: a tenant can
// pass it by about the requests one replica serves between reads, never by a
// lot more, and never stays over it past the next read. A failed lookup admits.
//
// smrt-subscriptions is imported lazily and only on the cloud path (as in
// `method-code.ts`): the desktop never loads, builds or asks anything of this.
import type {
  PlanThreshold,
  UsageWindow,
} from '@happyvertical/smrt-subscriptions';
import type { DatabaseInterface } from '@happyvertical/sql';
import type {
  RequestCapRefusal,
  RequestCapReservation,
} from '../../engine/index.ts';
import { shellProfile } from './host.ts';
import { inTenant } from './hosted-inference.ts';
import { requestMeter } from './request-metering.ts';
import { REQUEST_COUNT_METRIC } from './storage-metering.ts';

/** How long a plan read and a usage sum are trusted. */
export const DEFAULT_CAP_TTL_MS = 30_000;
const USAGE_TABLE = '_smrt_tenant_usage_metrics';
const MAX_TENANTS = 10_000;

/** The cap thresholds of a tenant's plan (valid, blocking, on `api.requests`). */
export type RequestCapPlan = (tenantId: string) => Promise<PlanThreshold[]>;
/** Served requests whose batch began inside `window`, as persisted. */
export type RequestUsage = (
  tenantId: string,
  window: UsageWindow,
) => Promise<number>;

export interface RequestCapOptions {
  plan: RequestCapPlan;
  usage: RequestUsage;
  /** Served requests this process holds for `window` that are not yet persisted. */
  pending?: (
    tenantId: string,
    window: UsageWindow,
    kind: PlanThreshold['window'],
  ) => number;
  /** Optional per-tenant barrier aligning `usage` + `pending` against an in-flight meter flush. */
  aroundSnapshot?: <T>(tenantId: string, read: () => Promise<T>) => Promise<T>;
  /** `getWindowForThreshold`. */
  windowOf: (window: PlanThreshold['window'], now: Date) => UsageWindow;
  now?: () => number;
  ttlMs?: number;
}

/** What one request holds while it runs. */
export type CapReservation = RequestCapReservation;

interface ActiveReservation {
  /** Timestamp (`ms`) when this reservation was admitted. */
  readonly at: number;
}

interface CapWindow {
  readonly threshold: PlanThreshold;
  readonly window: UsageWindow;
  readonly base: number;
  /** Requests served since `at` whose reservation timestamp fell in `window`. */
  served: number;
}

interface Cached {
  readonly at: number;
  readonly caps: CapWindow[];
}

const fmt = (n: number) => n.toLocaleString('en-US');
const noop = () => {};

function inCapWindow(at: number, cap: CapWindow): boolean {
  if (at < cap.window.start.getTime()) return false;
  return cap.threshold.window === 'rolling' || at < cap.window.end.getTime();
}

function countActiveInWindow(
  active: ReadonlySet<ActiveReservation> | undefined,
  cap: CapWindow,
): number {
  if (!active || active.size === 0) return 0;
  let n = 0;
  for (const r of active) if (inCapWindow(r.at, cap)) n += 1;
  return n;
}

export class RequestCapGate {
  private readonly now: () => number;
  private readonly ttlMs: number;
  private readonly state = new Map<string, Cached>();
  private readonly inflight = new Map<string, Promise<Cached>>();
  private readonly active = new Map<string, Set<ActiveReservation>>();

  constructor(private readonly options: RequestCapOptions) {
    this.now = options.now ?? Date.now;
    this.ttlMs = options.ttlMs ?? DEFAULT_CAP_TTL_MS;
  }

  /**
   * Reserve a slot for one request of the tenant, or return the refusal. The
   * slot counts against the cap until `release()` or `commit()`, so concurrent
   * requests share one counter and cannot pass a cap with one slot left; a
   * downstream refusal or error calls `release()` and never burns the cap.
   * The tenant is the HOST's, never the request's.
   */
  async check(tenantId: string): Promise<CapReservation> {
    let held = await this.fresh(tenantId, this.now());
    let at = this.now();
    if (this.expired(held, at)) {
      held = await this.fresh(tenantId, at);
      at = this.now();
    }
    const active = this.active.get(tenantId);
    let worst: RequestCapRefusal | null = null;
    for (const cap of held.caps) {
      const used = cap.base + cap.served + countActiveInWindow(active, cap);
      if (used < cap.threshold.limit) continue;
      const resetsAt =
        cap.threshold.window === 'rolling' ? null : cap.window.end;
      if (
        !worst ||
        (resetsAt && worst.resetsAt && resetsAt.toISOString() > worst.resetsAt)
      )
        worst = {
          limit: cap.threshold.limit,
          used,
          resetsAt: resetsAt ? resetsAt.toISOString() : null,
          window: cap.threshold.window,
          message: `This app has used ${fmt(used)} of the ${fmt(cap.threshold.limit)} requests its plan allows ${periodWord(cap.threshold.window)}${resetsAt ? `; the count renews on ${resetsAt.toISOString().slice(0, 10)}` : ''}.`,
        };
    }
    if (worst) return { refusal: worst, at, commit: noop, release: noop };

    const reservation: ActiveReservation = { at };
    let tenantActive = this.active.get(tenantId);
    if (!tenantActive) {
      tenantActive = new Set();
      this.active.set(tenantId, tenantActive);
    }
    tenantActive.add(reservation);

    let settled = false;
    const takeSlot = (): boolean => {
      if (settled) return false;
      settled = true;
      const current = this.active.get(tenantId);
      if (!current?.delete(reservation)) return false;
      if (current.size === 0) this.active.delete(tenantId);
      return true;
    };

    return {
      refusal: null,
      at: reservation.at,
      commit: () => {
        if (!takeSlot()) return;
        const current = this.state.get(tenantId);
        if (!current) return;
        for (const cap of current.caps) {
          if (inCapWindow(reservation.at, cap)) cap.served += 1;
        }
      },
      release: () => {
        takeSlot();
      },
    };
  }

  /**
   * The tenant's current cached read; concurrent cold or expired callers share
   * one in-flight load per tenant.
   */
  private fresh(tenantId: string, at: number): Promise<Cached> {
    const held = this.state.get(tenantId);
    if (held && !this.expired(held, at)) return Promise.resolve(held);
    const existing = this.inflight.get(tenantId);
    if (existing) return existing;
    const wrap =
      this.options.aroundSnapshot ??
      (<T>(_tenantId: string, fn: () => Promise<T>) => fn());
    const loading = wrap(tenantId, async () => {
      const rows = await this.loadPersisted(tenantId, at);
      return {
        at,
        caps: rows.map(({ threshold, window, persisted }) => ({
          threshold,
          window,
          base:
            persisted +
            (this.options.pending?.(tenantId, window, threshold.window) ?? 0),
          served: 0,
        })),
      } satisfies Cached;
    }).then(
      (loaded) => {
        if (this.inflight.get(tenantId) === loading) {
          this.inflight.delete(tenantId);
          this.storeCached(tenantId, loaded);
        }
        return loaded;
      },
      (error) => {
        if (this.inflight.get(tenantId) === loading) {
          this.inflight.delete(tenantId);
        }
        throw error;
      },
    );
    this.inflight.set(tenantId, loading);
    return loading;
  }

  private storeCached(tenantId: string, loaded: Cached): void {
    this.state.delete(tenantId);
    this.state.set(tenantId, loaded);
    while (this.state.size > MAX_TENANTS) {
      const oldest = this.state.keys().next().value;
      if (oldest === undefined) break;
      this.state.delete(oldest);
    }
  }

  /** Forget what is held and invalidate any in-flight load (tests, a plan change). */
  reset(tenantId?: string): void {
    if (tenantId) {
      this.state.delete(tenantId);
      this.inflight.delete(tenantId);
      this.active.delete(tenantId);
    } else {
      this.state.clear();
      this.inflight.clear();
      this.active.clear();
    }
  }

  private expired(held: Cached, at: number): boolean {
    return at - held.at >= this.ttlMs || this.rolledOver(held, at);
  }

  /** A calendar window that ended since the last read must be read again. */
  private rolledOver(held: Cached, at: number): boolean {
    return held.caps.some(
      (c) => c.threshold.window !== 'rolling' && c.window.end.getTime() <= at,
    );
  }

  private async loadPersisted(
    tenantId: string,
    at: number,
  ): Promise<
    Array<{ threshold: PlanThreshold; window: UsageWindow; persisted: number }>
  > {
    const thresholds = await this.options.plan(tenantId);
    const now = new Date(at);
    return Promise.all(
      thresholds.map(async (threshold) => {
        const window = this.options.windowOf(threshold.window, now);
        const persisted = await this.options.usage(tenantId, window);
        return { threshold, window, persisted };
      }),
    );
  }
}

function periodWord(window: PlanThreshold['window']): string {
  return window === 'rolling' ? 'in any 30 days' : `this ${window}`;
}

let installed: RequestCapGate | undefined;

/** The real stores over one database: the plan's thresholds and the usage rows. */
export async function createRequestCapGate(
  db: DatabaseInterface,
  extra: Partial<RequestCapOptions> = {},
): Promise<RequestCapGate> {
  const subscriptions = await import('@happyvertical/smrt-subscriptions');
  const resolver = await subscriptions.SubscriptionResolver.create({ db });
  return new RequestCapGate({
    plan: (tenantId) =>
      inTenant(tenantId, async () => {
        const plan = await resolver.resolvePlanThresholds({
          kind: 'tenant',
          tenantId,
        });
        // Malformed or non-blocking thresholds are not a cap here.
        return plan.thresholds.filter(
          (t) =>
            t.metricKey === REQUEST_COUNT_METRIC &&
            t.enforcement === 'block' &&
            subscriptions.isValidThreshold(t) &&
            Number.isSafeInteger(t.limit),
        );
      }),
    usage: (tenantId, window) =>
      inTenant(tenantId, async () => {
        if (!(await db.tableExists(USAGE_TABLE))) return 0;
        const metrics = await subscriptions.TenantUsageMetricCollection.create({
          db,
        });
        const rows = await metrics.list({
          where: {
            tenantId,
            subscriberKind: 'tenant',
            metricKey: REQUEST_COUNT_METRIC,
            'windowStart >=': window.start.toISOString(),
            'windowStart <': window.end.toISOString(),
          },
          limit: 100_000,
        });
        let served = 0;
        for (const m of rows) {
          const dims = m.getDimensions();
          if (
            (typeof dims.refused === 'string' && dims.refused) ||
            dims.limited === true
          )
            continue;
          served += m.quantity;
        }
        return served;
      }),
    windowOf: subscriptions.getWindowForThreshold,
    ...extra,
  });
}

/**
 * Cloud only: build the gate once at startup. Throws (so the server does not
 * start) when the stores cannot be built. Local: does nothing.
 */
export async function installRequestCapGate(options: {
  db: () => Promise<DatabaseInterface>;
  /** Tests: a ready gate in place of the real stores. */
  gate?: RequestCapGate;
}): Promise<void> {
  if ((await shellProfile()) !== 'cloud') return;
  installed =
    options.gate ??
    (await createRequestCapGate(await options.db(), {
      // Served requests this process has not written yet count too; coordinate
      // with in-flight flushes so batches are neither omitted nor double-counted.
      pending: (tenantId, window, kind) =>
        requestMeter().pendingServed(tenantId, {
          start: window.start,
          end: window.end,
          inclusiveEnd: kind === 'rolling',
        }),
      aroundSnapshot: (tenantId, read) =>
        requestMeter().withConsistentSnapshot(tenantId, read),
    }));
}

/** Tests: forget the installed gate. */
export function resetRequestCapGate(): void {
  installed = undefined;
}

/** The installed gate, or `undefined` before `installRequestCapGate` (or on the desktop). */
export function requestCapGate(): RequestCapGate | undefined {
  return installed;
}
