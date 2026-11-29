// The plan's request cap per billing period (#5198) and the owner notice.
// Unit cases on the gate with fake stores; end to end on SQLite with the real
// plan and usage stores; the desktop is inert. NOT exercised: PostgreSQL.
import {
  getWindowForThreshold,
  type PlanThreshold,
  SubscriptionPlanCollection,
  TenantSubscriptionCollection,
} from '@happyvertical/smrt-subscriptions';
import { withTenant } from '@happyvertical/smrt-tenancy';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { enginePrincipal } from '../../engine/index.ts';
import { slugFor } from '../../engine/permissions.ts';
import { hostOwner } from '../../test/engine-principal.ts';
import { type CloudHarness, openCloudShell } from './cloud-test-support.ts';
import { getHost } from './host.ts';
import {
  dismissLimitNotices,
  readLimitNotices,
  recordLimitNotice,
  resetLimitNotices,
} from './limit-notices.ts';
import { runAs } from './owner.ts';
import {
  createRequestCapGate,
  installRequestCapGate,
  RequestCapGate,
  requestCapGate,
  resetRequestCapGate,
} from './request-cap.ts';
import { RequestMeter, resetRequestMeter } from './request-metering.ts';
import {
  monthWindow,
  REQUEST_COUNT_METRIC,
  StorageMeter,
} from './storage-metering.ts';
import { openShell, type ShellHarness } from './test-support.ts';

const cap = (limit: number, over: Partial<PlanThreshold> = {}) =>
  ({
    metricKey: REQUEST_COUNT_METRIC,
    limit,
    window: 'month',
    enforcement: 'block',
    ...over,
  }) as PlanThreshold;

/** Reserve and commit as served, like a request core served. */
async function serve(g: RequestCapGate, t: string) {
  const r = await g.check(t);
  if (!r.refusal) r.commit();
  return r.refusal;
}

describe('RequestCapGate', () => {
  const T = 't1';
  const at = Date.UTC(2026, 10, 15, 12);
  function gate(
    thresholds: PlanThreshold[],
    persisted = 0,
    clock = { now: at },
    pending = 0,
  ) {
    const usage = vi.fn(async () => persisted);
    const plan = vi.fn(async () => thresholds);
    return {
      usage,
      plan,
      clock,
      g: new RequestCapGate({
        plan,
        usage,
        pending: () => pending,
        windowOf: getWindowForThreshold,
        now: () => clock.now,
        ttlMs: 30_000,
      }),
    };
  }

  it('admits up to the limit then refuses, naming the cap and the renewal date', async () => {
    const { g } = gate([cap(3)]);
    for (let i = 0; i < 3; i++) expect(await serve(g, T)).toBeNull();
    const refused = await serve(g, T);
    expect(refused).toMatchObject({
      limit: 3,
      used: 3,
      resetsAt: '2026-12-01T00:00:00.000Z',
    });
    expect(refused?.message).toMatch(
      /used 3 of the 3 requests its plan allows this month; the count renews on 2026-12-01/,
    );
  });

  it('counts what is persisted and what this process has not written yet; refusals do not burn the cap', async () => {
    const { g } = gate([cap(10)], 7, { now: at }, 2);
    expect(await serve(g, T)).toBeNull(); // 9 of 10
    expect(await serve(g, T)).not.toBeNull();
    expect((await serve(g, T))?.used).toBe(10);
  });

  it('a request core refuses (or that throws) releases its slot and never burns the cap', async () => {
    const { g } = gate([cap(2)]);
    for (let i = 0; i < 50; i++) {
      const r = await g.check(T);
      expect(r.refusal).toBeNull();
      r.release(); // 401, 403, a route limit, an app cap, a 404, a throw
      r.release(); // idempotent
    }
    expect(await serve(g, T)).toBeNull();
    expect(await serve(g, T)).toBeNull();
    expect(await serve(g, T)).not.toBeNull();
  });

  it('coalesces 100 concurrent cold and expired checks onto 1 plan read and enforces the exact cap', async () => {
    const clock = { now: at };
    const { g, plan, usage } = gate([cap(1)], 0, clock);
    const cold = await Promise.all(
      Array.from({ length: 100 }, () => g.check(T)),
    );
    expect(cold.filter((r) => !r.refusal)).toHaveLength(1);
    expect(plan).toHaveBeenCalledTimes(1);
    expect(usage).toHaveBeenCalledTimes(1);

    // Downstream refusal releases the one slot; the next caller gets it.
    cold.find((r) => !r.refusal)?.release();
    const next = await g.check(T);
    expect(next.refusal).toBeNull();
    // Idempotent lease: release after commit never gives back a committed slot,
    // and commit after commit never counts twice.
    next.commit();
    next.commit();
    next.release();
    expect((await g.check(T)).refusal).not.toBeNull();

    // Expired cache: 100 concurrent callers share 1 refresh load too.
    clock.now = at + 30_001;
    const expired = await Promise.all(
      Array.from({ length: 100 }, () => g.check(T)),
    );
    expect(expired.filter((r) => !r.refusal)).toHaveLength(1);
    expect(plan).toHaveBeenCalledTimes(2);
    expect(usage).toHaveBeenCalledTimes(2);
  });

  it('reset() invalidates an in-flight load and detaches pre-reset reservations', async () => {
    let currentLimit = 1;
    let resolveLoad!: (value: PlanThreshold[]) => void;
    let calls = 0;
    const g = new RequestCapGate({
      plan: () => {
        calls += 1;
        if (calls === 1)
          return new Promise<PlanThreshold[]>((resolve) => {
            resolveLoad = resolve;
          });
        return Promise.resolve([cap(currentLimit)]);
      },
      usage: async () => 0,
      windowOf: getWindowForThreshold,
    });

    const staleCall = g.check(T);
    currentLimit = 2;
    g.reset(T);

    // A caller after reset starts a fresh load instead of sharing the invalidated one.
    const fresh = await g.check(T);
    expect(fresh.refusal).toBeNull();
    expect(calls).toBe(2);

    // Completing the stale load neither overwrites the post-reset cache nor drops `fresh`.
    resolveLoad([cap(1)]);
    const old = await staleCall;
    old.commit();

    const second = await g.check(T);
    expect(second.refusal).toBeNull();
    fresh.commit();
    second.commit();
    expect((await g.check(T)).refusal).not.toBeNull();
  });

  it('preserves an active reservation across a TTL refresh without underflow on release or lost count on commit', async () => {
    const clock = { now: at };
    const { g, plan } = gate([cap(1)], 0, clock);

    // R1 reserves at t=0 and stays in-flight past the 30 s TTL.
    const r1 = await g.check(T);
    expect(r1.refusal).toBeNull();

    clock.now = at + 31_000;
    // R2 triggers a TTL refresh while R1 is still in-flight: R1's active slot is NOT dropped.
    const r2 = await g.check(T);
    expect(plan).toHaveBeenCalledTimes(2);
    expect(r2.refusal).toMatchObject({ limit: 1, used: 1 });

    // Releasing R1 after the TTL refresh frees the slot cleanly (no underflow below 0).
    r1.release();
    const r3 = await g.check(T);
    expect(r3.refusal).toBeNull();

    // Now test committing across another TTL refresh while persisted/pending are still 0.
    clock.now = at + 62_000;
    const blocked = await g.check(T);
    expect(blocked.refusal).toMatchObject({ limit: 1, used: 1 });
    r3.commit();
    // R3 committed into the refreshed window, so the cap remains full.
    expect((await g.check(T)).refusal).toMatchObject({ limit: 1, used: 1 });
  });

  it('handles calendar-month rollover while a request is in-flight without underflow or charging the new month', async () => {
    const novEnd = Date.UTC(2026, 10, 30, 23, 59, 59);
    const decStart = Date.UTC(2026, 11, 1, 0, 0, 1);
    const clock = { now: novEnd };
    const { g, usage } = gate([cap(1)], 0, clock);

    // R1 reserves in November and is still running when December begins.
    const novReq = await g.check(T);
    expect(novReq.refusal).toBeNull();

    clock.now = decStart;
    // December starts clean: R1's November reservation does not block December.
    const decReq = await g.check(T);
    expect(decReq.refusal).toBeNull();
    expect(usage).toHaveBeenCalledTimes(2);

    // Releasing November's request does not underflow or erase December's reservation.
    novReq.release();
    expect((await g.check(T)).refusal).toMatchObject({ limit: 1, used: 1 });
    decReq.commit();
    expect((await g.check(T)).refusal).toMatchObject({ limit: 1, used: 1 });

    // Also verify committing a late November request does not charge January's month cap,
    // while a rolling 30-day threshold still counts it.
    const clock2 = { now: Date.UTC(2026, 11, 31, 23, 59, 59) };
    const both = gate([cap(2), cap(1, { window: 'rolling' })], 0, clock2);
    const decLate = await both.g.check(T);
    expect(decLate.refusal).toBeNull();
    clock2.now = Date.UTC(2027, 0, 1, 0, 0, 1);
    // Rolling 30d window still holds decLate while in-flight, even across midnight.
    expect((await both.g.check(T)).refusal).toMatchObject({
      limit: 1,
      used: 1,
      resetsAt: null,
    });
    decLate.release();
    // Once decLate releases, January + rolling both admit cleanly with no underflow.
    const janOk = await both.g.check(T);
    expect(janOk.refusal).toBeNull();
    janOk.commit();
  });

  it('a failed load is not cached: the next request reads again', async () => {
    let fail = true;
    const g = new RequestCapGate({
      plan: async () => {
        if (fail) throw new Error('db down');
        return [cap(1)];
      },
      usage: async () => 0,
      windowOf: getWindowForThreshold,
    });
    await expect(g.check(T)).rejects.toThrow('db down');
    fail = false;
    expect((await g.check(T)).refusal).toBeNull();
  });

  it('has no cap without a threshold, and reads the plan once per ttl', async () => {
    const none = gate([]);
    for (let i = 0; i < 5; i++) expect(await serve(none.g, T)).toBeNull();
    expect(none.plan).toHaveBeenCalledTimes(1);
    expect(none.usage).not.toHaveBeenCalled();
  });

  it('starts a new period when the calendar window ends', async () => {
    const clock = { now: at };
    const { g, usage } = gate([cap(1)], 0, clock);
    expect(await serve(g, T)).toBeNull();
    expect(await serve(g, T)).not.toBeNull();
    clock.now = Date.UTC(2026, 11, 1, 0, 0, 1);
    expect(await serve(g, T)).toBeNull();
    expect(usage).toHaveBeenCalledTimes(2);
  });

  it('the strictest of several caps wins; a lookup error propagates (the host admits)', async () => {
    const { g } = gate([cap(100), cap(1, { window: 'day' })]);
    expect(await serve(g, T)).toBeNull();
    expect((await serve(g, T))?.limit).toBe(1);
    const broken = new RequestCapGate({
      plan: async () => {
        throw new Error('db down');
      },
      usage: async () => 0,
      windowOf: getWindowForThreshold,
    });
    await expect(broken.check(T)).rejects.toThrow('db down');
  });
});

describe('owner notices', () => {
  afterEach(resetLimitNotices);
  it('keeps one notice per kind with a count, newest first, and clears on dismiss', () => {
    let t = 1_000;
    recordLimitNotice(
      'a',
      { kind: 'cap', cap: 'maxRows', message: 'rows' },
      () => t++,
    );
    recordLimitNotice('a', { kind: 'route', message: 'slow down' }, () => t++);
    recordLimitNotice(
      'a',
      { kind: 'cap', cap: 'maxRows', message: 'rows' },
      () => t++,
    );
    const seen = readLimitNotices('a', () => t);
    expect(seen.map((n) => [n.kind, n.count])).toEqual([
      ['cap', 2],
      ['route', 1],
    ]);
    expect(readLimitNotices('b')).toEqual([]);
    dismissLimitNotices('a');
    expect(readLimitNotices('a')).toEqual([]);
  });
  it('drops a notice nobody read for a day', () => {
    recordLimitNotice('a', { kind: 'route', message: 'x' }, () => 0);
    expect(readLimitNotices('a', () => 25 * 3600 * 1000)).toEqual([]);
  });
});

describe('a cloud shell with a plan cap', () => {
  let cloud: CloudHarness | null = null;
  let local: ShellHarness | null = null;
  afterEach(async () => {
    resetRequestCapGate();
    resetRequestMeter();
    resetLimitNotices();
    await cloud?.close();
    await local?.close();
    cloud = local = null;
  });

  async function plan(h: CloudHarness, tenantId: string, t: PlanThreshold[]) {
    const plans = await SubscriptionPlanCollection.create({ db: h.db });
    const p = await plans.create({
      planKey: `p-${Math.random()}`,
      name: 'Plan',
      tenantId: null,
    });
    p.setThresholds(t);
    await p.save();
    await withTenant({ tenantId }, async () => {
      const subs = await TenantSubscriptionCollection.create({ db: h.db });
      await (
        await subs.create({ tenantId, planId: String(p.id), status: 'active' })
      ).save();
    });
  }

  it('reads the cap from the plan, releases refused requests, refuses over-cap with 429, tells the owner, and counts the refusal apart', async () => {
    cloud = await openCloudShell();
    const h = cloud;
    await plan(h, h.a.tenantId, [cap(2)]);
    const meter = new RequestMeter({
      db: async () => h.db,
      profile: async () => 'cloud',
      flushMs: 3_600_000,
    });
    resetRequestMeter(meter);
    await installRequestCapGate({ db: async () => h.db });
    expect(requestCapGate()).toBeInstanceOf(RequestCapGate);

    const host = await runAs(h.a, () => getHost());
    await host.execute(
      hostOwner(host),
      { type: 'defineModel', name: 'Chore', fields: { t: { type: 'text' } } },
      { author: 't', approved: true },
    );
    const owner = hostOwner(host);
    const get = () => host.rest(owner, { method: 'GET', url: '/api/chores' });
    expect((await get()).status).toBe(200); // 1 of 2 served

    // A downstream 403 (reader lacking create), a 404, and a thrown foreign principal
    // each release their slot and never burn the remaining allowance of 1.
    const reader = enginePrincipal({
      kind: 'user',
      tenantId: host.tenantId,
      userId: 'staff-reader',
      permissions: [slugFor(host.def, 'Chore', 'list')],
    });
    expect(
      (
        await host.rest(reader, {
          method: 'POST',
          url: '/api/chores',
          body: JSON.stringify({ t: 'nope' }),
        })
      ).status,
    ).toBe(403);
    expect(
      (await host.rest(owner, { method: 'GET', url: '/api/nowhere' })).status,
    ).toBe(404);
    // Core missing-record 404 also releases its slot and persists as `not_found`, never served.
    expect(
      (
        await host.rest(owner, {
          method: 'GET',
          url: '/api/chores/00000000-0000-4000-8000-0000000000ff',
        })
      ).status,
    ).toBe(404);
    await meter.flush();
    requestCapGate()?.reset(h.a.tenantId);
    await expect(
      host.rest(
        enginePrincipal({
          kind: 'user',
          tenantId: h.b.tenantId,
          userId: 'foreign',
          permissions: ['chores.list'],
        }),
        { method: 'GET', url: '/api/chores' },
      ),
    ).rejects.toThrow();

    // The 2nd served request still succeeds, and the 3rd hits the period cap.
    expect((await get()).status).toBe(200);
    const over = await get();
    expect(over.status).toBe(429);
    expect(JSON.parse(over.body)).toMatchObject({
      code: 'app_limit',
      cap: 'maxRequests',
      limit: 2,
    });
    // The owner is told, and the refusal is counted as refused, not served.
    expect(readLimitNotices(h.a.tenantId).map((n) => [n.kind, n.cap])).toEqual([
      ['period', 'maxRequests'],
    ]);
    await meter.flush();
    expect(meter.pendingServed(h.a.tenantId)).toBe(0);
    // Tenant B has no plan and is never limited.
    const other = await runAs(h.b, () => getHost());
    await other.execute(
      hostOwner(other),
      { type: 'defineModel', name: 'Chore', fields: { t: { type: 'text' } } },
      { author: 't', approved: true },
    );
    for (let i = 0; i < 4; i++)
      expect(
        (
          await other.rest(hostOwner(other), {
            method: 'GET',
            url: '/api/chores',
          })
        ).status,
      ).toBe(200);
  });

  it('only a blocking threshold on api.requests is a cap', async () => {
    cloud = await openCloudShell();
    const h = cloud;
    await plan(h, h.a.tenantId, [
      cap(1, { enforcement: 'warn' }),
      cap(1, { metricKey: 'other.metric' }),
    ]);
    const g = await createRequestCapGate(h.db);
    for (let i = 0; i < 3; i++) expect(await serve(g, h.a.tenantId)).toBeNull();
  });

  it('refused rows persisted earlier do not count; served rows do', async () => {
    cloud = await openCloudShell();
    const h = cloud;
    await plan(h, h.a.tenantId, [cap(5)]);
    const meter = new RequestMeter({
      db: async () => h.db,
      profile: async () => 'cloud',
      flushMs: 3_600_000,
    });
    for (let i = 0; i < 4; i++)
      meter.note({
        tenantId: h.a.tenantId,
        callerKind: 'guest',
        limited: false,
        refused: null,
      });
    for (let i = 0; i < 50; i++)
      meter.note({
        tenantId: h.a.tenantId,
        callerKind: 'guest',
        limited: false,
        refused: 'not_found',
      });
    await meter.flush();
    meter.stop();
    const g = await createRequestCapGate(h.db);
    expect(await serve(g, h.a.tenantId)).toBeNull(); // 4 served, 1 left
    expect(await serve(g, h.a.tenantId)).not.toBeNull();
  });

  it('reconciles a TTL refresh interleaved with an in-flight meter flush without omission or double counting', async () => {
    cloud = await openCloudShell();
    const h = cloud;
    await plan(h, h.a.tenantId, [cap(2)]);

    let clock = Date.UTC(2026, 10, 15, 12, 0, 0);
    let releaseDb!: () => void;
    let enteredFlush = false;
    const notifyFlush = { resolve: () => {} };
    const flushEntered = new Promise<void>((resolve) => {
      notifyFlush.resolve = resolve;
    });
    const gatedDb = new Proxy(h.db, {
      get(target, prop, receiver) {
        if (prop === 'tableExists' && !enteredFlush) {
          enteredFlush = true;
          notifyFlush.resolve();
          return async (...args: unknown[]) => {
            await new Promise<void>((resolve) => {
              releaseDb = resolve;
            });
            return (
              Reflect.get(target, prop, receiver) as (
                ...a: unknown[]
              ) => Promise<boolean>
            ).apply(target, args);
          };
        }
        const v = Reflect.get(target, prop, receiver);
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });

    const meter = new RequestMeter({
      db: async () => gatedDb,
      profile: async () => 'cloud',
      flushMs: 3_600_000,
      snapshotWaitMs: 50,
      now: () => clock,
    });
    resetRequestMeter(meter);
    const gate = await createRequestCapGate(h.db, {
      now: () => clock,
      ttlMs: 30_000,
      pending: (tenantId, window, kind) =>
        meter.pendingServed(tenantId, {
          start: window.start,
          end: window.end,
          inclusiveEnd: kind === 'rolling',
        }),
      aroundSnapshot: (tenantId, read) =>
        meter.withConsistentSnapshot(tenantId, read),
    });
    await installRequestCapGate({ db: async () => h.db, gate });

    // Record 2 served requests (at the cap of 2) and start flushing while DB is paused.
    meter.note({
      tenantId: h.a.tenantId,
      callerKind: 'owner',
      limited: false,
      refused: null,
      at: clock,
    });
    meter.note({
      tenantId: h.a.tenantId,
      callerKind: 'owner',
      limited: false,
      refused: null,
      at: clock,
    });
    const flushing = meter.flush();
    await flushEntered;

    // Detached batches remain visible to `pendingServed` while the flush is mid-flight.
    expect(meter.pendingServed(h.a.tenantId)).toBe(2);

    // While tenant A's flush is paused indefinitely:
    // (1) Unrelated tenant B never waits on tenant A's flush — its cold cap lookup succeeds immediately.
    await plan(h, h.b.tenantId, [cap(1)]);
    const hostB = await runAs(h.b, () => getHost());
    await hostB.execute(
      hostOwner(hostB),
      { type: 'defineModel', name: 'Chore', fields: { t: { type: 'text' } } },
      { author: 't', approved: true },
    );
    expect(
      (
        await hostB.rest(hostOwner(hostB), {
          method: 'GET',
          url: '/api/chores',
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await hostB.rest(hostOwner(hostB), {
          method: 'GET',
          url: '/api/chores',
        })
      ).status,
    ).toBe(429);

    // (2) Tenant A itself has a bounded wait (`snapshotWaitMs: 50`): when the flush stays
    // stalled past the bound, `gate.check` rejects without caching an inconsistent snapshot
    // and `AppHost.rest` fails open (admits without stalling application traffic).
    const hostA = await runAs(h.a, () => getHost());
    await hostA.execute(
      hostOwner(hostA),
      { type: 'defineModel', name: 'Chore', fields: { t: { type: 'text' } } },
      { author: 't', approved: true },
    );
    await expect(gate.check(h.a.tenantId)).rejects.toThrow(/timed out/);
    expect(
      (
        await hostA.rest(hostOwner(hostA), {
          method: 'GET',
          url: '/api/chores',
        })
      ).status,
    ).toBe(200);

    // (3) When the flush completes within the bound, an interleaved TTL refresh waits
    // briefly and reads the consistent post-flush snapshot with no omission.
    clock += 31_000;
    const refreshingCheck = gate.check(h.a.tenantId);
    releaseDb();
    await flushing;

    const result = await refreshingCheck;
    expect(result.refusal).toMatchObject({ limit: 2 });
    expect(result.refusal?.used).toBeGreaterThanOrEqual(2);

    // Reverse interleaving: a cap snapshot starts reading `usage` first while 1 new
    // batch sits in `pending`; `meter.flush()` called mid-read waits until the
    // snapshot completes so the batch is never counted in both `persisted` and `pending`.
    const T_REV = h.b.tenantId;
    gate.reset(T_REV);
    meter.note({
      tenantId: T_REV,
      callerKind: 'owner',
      limited: false,
      refused: null,
      at: clock,
    });
    let releaseUsage!: () => void;
    const usageStarted = new Promise<void>((resolve) => {
      releaseUsage = resolve;
    });
    let unblockUsage!: () => void;
    const gateRev = new RequestCapGate({
      plan: async () => [cap(3)],
      usage: async (tenantId, window) => {
        releaseUsage();
        await new Promise<void>((resolve) => {
          unblockUsage = resolve;
        });
        return withTenant({ tenantId }, async () => {
          const { TenantUsageMetricCollection } = await import(
            '@happyvertical/smrt-subscriptions'
          );
          const rows = await (
            await TenantUsageMetricCollection.create({ db: h.db })
          ).list({
            where: {
              tenantId,
              subscriberKind: 'tenant',
              metricKey: REQUEST_COUNT_METRIC,
              'windowStart >=': window.start.toISOString(),
              'windowStart <': window.end.toISOString(),
            },
            limit: 100,
          });
          let served = 0;
          for (const r of rows) {
            const dims = r.getDimensions();
            if (dims.refused || dims.limited) continue;
            served += r.quantity;
          }
          return served;
        });
      },
      pending: (tenantId, window, kind) =>
        meter.pendingServed(tenantId, {
          start: window.start,
          end: window.end,
          inclusiveEnd: kind === 'rolling',
        }),
      aroundSnapshot: (tenantId, read) =>
        meter.withConsistentSnapshot(tenantId, read),
      windowOf: getWindowForThreshold,
      now: () => clock,
    });

    // Tenant B has 1 persisted served row (from hostB above) + 1 pending served row = 2 of 3.
    // If double-counted (1 persisted + 1 newly-flushed persisted + 1 pending = 3), cap(3) would refuse!
    const snapshotCheck = gateRev.check(T_REV);
    await usageStarted;
    const queuedFlush = meter.flush();
    unblockUsage();
    const resB = await snapshotCheck;
    expect(resB.refusal).toBeNull();
    resB.commit();
    await queuedFlush;
  });

  it('attributes a request admitted before UTC midnight but completed afterward to the prior period end to end', async () => {
    cloud = await openCloudShell();
    const h = cloud;
    await plan(h, h.a.tenantId, [cap(1)]);

    let clock = Date.UTC(2026, 10, 30, 23, 59, 59, 500);
    const meter = new RequestMeter({
      db: async () => h.db,
      profile: async () => 'cloud',
      flushMs: 3_600_000,
      now: () => clock,
    });
    resetRequestMeter(meter);
    const gate = await createRequestCapGate(h.db, {
      now: () => clock,
      ttlMs: 30_000,
      pending: (tenantId, window, kind) =>
        meter.pendingServed(tenantId, {
          start: window.start,
          end: window.end,
          inclusiveEnd: kind === 'rolling',
        }),
      aroundSnapshot: (tenantId, read) =>
        meter.withConsistentSnapshot(tenantId, read),
    });
    await installRequestCapGate({ db: async () => h.db, gate });

    const host = await runAs(h.a, () => getHost());
    await host.execute(
      hostOwner(host),
      { type: 'defineModel', name: 'Chore', fields: { t: { type: 'text' } } },
      { author: 't', approved: true },
    );
    const owner = hostOwner(host);

    // Pause `onApp` right after `#reserve()` admitted the request in November, then cross midnight.
    const origOnApp = (
      host as unknown as { onApp: (...a: unknown[]) => Promise<unknown> }
    ).onApp.bind(host);
    let jumped = false;
    (
      host as unknown as { onApp: (...a: unknown[]) => Promise<unknown> }
    ).onApp = async (...args: unknown[]) => {
      if (!jumped) {
        jumped = true;
        clock = Date.UTC(2026, 11, 1, 0, 0, 2);
      }
      return origOnApp(...args);
    };

    const straddling = await host.rest(owner, {
      method: 'GET',
      url: '/api/chores',
    });
    expect(straddling.status).toBe(200);

    // Flush in December and force a fresh December read: December still has 0 used of 1!
    await meter.flush();
    gate.reset(h.a.tenantId);
    const decFirst = await host.rest(owner, {
      method: 'GET',
      url: '/api/chores',
    });
    expect(decFirst.status).toBe(200);
    const decSecond = await host.rest(owner, {
      method: 'GET',
      url: '/api/chores',
    });
    expect(decSecond.status).toBe(429);

    await meter.flush();
    const readUsage = (d: Date) =>
      runAs(h.a, () =>
        new StorageMeter({ db: async () => h.db }).read(monthWindow(d)),
      );
    expect(
      (await readUsage(new Date(Date.UTC(2026, 10, 15)))).requests.count,
    ).toBe(1);
    expect(
      (await readUsage(new Date(Date.UTC(2026, 11, 15)))).requests.count,
    ).toBe(1);
  });

  it('the desktop builds no gate, loads no plan and is never capped', async () => {
    local = await openShell();
    await installRequestCapGate({ db: async () => local as never });
    expect(requestCapGate()).toBeUndefined();
    const host = await runAs(local.owner, () => getHost());
    await host.execute(
      hostOwner(host),
      { type: 'defineModel', name: 'Chore', fields: { t: { type: 'text' } } },
      { author: 't', approved: true },
    );
    for (let i = 0; i < 4; i++)
      expect(
        (
          await host.rest(hostOwner(host), {
            method: 'GET',
            url: '/api/chores',
          })
        ).status,
      ).toBe(200);
  });
});
