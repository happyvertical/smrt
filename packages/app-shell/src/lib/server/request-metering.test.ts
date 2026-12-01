// Request metering (#5199, request half): batched counter rows per tenant and
// caller kind, tenant from the decided principal, never a throw into a request.
// SQLite shell database, no server.
import { TenantUsageMetricCollection } from '@happyvertical/smrt-subscriptions';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { type CloudHarness, openCloudShell } from './cloud-test-support.ts';
import { runAs } from './owner.ts';
import { RequestMeter, UNKNOWN_CALLER_KIND } from './request-metering.ts';
import {
  monthWindow,
  REQUEST_COUNT_METRIC,
  StorageMeter,
} from './storage-metering.ts';

let h: CloudHarness;
beforeAll(async () => {
  h = await openCloudShell();
  await TenantUsageMetricCollection.create({ db: h.db });
});
afterAll(async () => {
  await h.close();
});

const meters: RequestMeter[] = [];
afterEach(() => {
  for (const m of meters.splice(0)) m.stop();
});

function meter(profile = 'cloud') {
  const m = new RequestMeter({
    db: async () => h.db,
    profile: async () => profile,
    flushMs: 3_600_000,
  });
  meters.push(m);
  return m;
}

const read = (p: typeof h.a) =>
  runAs(p, () =>
    new StorageMeter({ db: async () => h.db }).read(monthWindow(new Date())),
  );

describe('request metering', () => {
  it('batches counts per tenant and caller kind, and reads them apart', async () => {
    const m = meter();
    for (let i = 0; i < 5; i++)
      m.note({
        tenantId: h.a.tenantId,
        callerKind: 'guest',
        limited: false,
        refused: null,
      });
    for (let i = 0; i < 3; i++)
      m.note({
        tenantId: h.a.tenantId,
        callerKind: 'staff',
        limited: false,
        refused: null,
      });
    m.note({
      tenantId: h.a.tenantId,
      callerKind: 'guest',
      limited: true,
      refused: 'rate_limited',
    });
    m.note({
      tenantId: h.a.tenantId,
      callerKind: null,
      limited: false,
      refused: null,
    });
    m.note({
      tenantId: h.b.tenantId,
      callerKind: 'guest',
      limited: false,
      refused: null,
    });
    await m.flush();
    const a = (await read(h.a)).requests;
    // Refused requests are not served requests: kept apart from `count`.
    expect(a.count).toBe(9);
    expect(a.limited).toBe(1);
    expect(a.refused).toEqual({ rate_limited: 1 });
    expect(a.byCallerKind).toEqual({
      guest: 5,
      staff: 3,
      [UNKNOWN_CALLER_KIND]: 1,
    });
    // Tenant B sees only its own request.
    expect((await read(h.b)).requests.byCallerKind).toEqual({ guest: 1 });
    // One row per (tenant, kind, limited): five guest requests are one write.
    const rows = await runAs(h.a, async () =>
      (await TenantUsageMetricCollection.create({ db: h.db })).list({
        where: { tenantId: h.a.tenantId, metricKey: REQUEST_COUNT_METRIC },
        limit: 100,
      }),
    );
    expect(rows).toHaveLength(4);
  });

  it('writes nothing on the desktop profile and ignores a request with no tenant', async () => {
    const before = (await read(h.a)).requests.count;
    const m = meter('desktop');
    m.note({
      tenantId: h.a.tenantId,
      callerKind: 'user',
      limited: false,
      refused: null,
    });
    await m.flush();
    const n = meter();
    n.note({
      tenantId: null,
      callerKind: 'user',
      limited: false,
      refused: null,
    });
    await n.flush();
    expect((await read(h.a)).requests.count).toBe(before);
  });

  it('never throws into a request: a failing database drops the batch quietly', async () => {
    const m = new RequestMeter({
      db: async () => {
        throw new Error('db down');
      },
      profile: async () => 'cloud',
    });
    meters.push(m);
    expect(() =>
      m.note({
        tenantId: h.a.tenantId,
        callerKind: 'user',
        limited: false,
        refused: null,
      }),
    ).not.toThrow();
    await expect(m.flush()).resolves.toBeUndefined();
  });

  it('pendingServed filters unflushed batches by window bounds', () => {
    let clock = Date.UTC(2026, 10, 30, 23, 59, 55);
    const m = new RequestMeter({
      db: async () => h.db,
      profile: async () => 'cloud',
      flushMs: 3_600_000,
      now: () => clock,
    });
    meters.push(m);
    m.note({
      tenantId: h.a.tenantId,
      callerKind: 'user',
      limited: false,
      refused: null,
    });
    clock = Date.UTC(2026, 11, 1, 0, 0, 5);
    m.note({
      tenantId: h.a.tenantId,
      callerKind: 'staff',
      limited: false,
      refused: null,
    });
    const dec = monthWindow(new Date(clock));
    expect(m.pendingServed(h.a.tenantId)).toBe(2);
    expect(m.pendingServed(h.a.tenantId, dec)).toBe(1);
    expect(
      m.pendingServed(h.a.tenantId, {
        start: new Date(clock - 30 * 86_400_000),
        end: new Date(clock),
        inclusiveEnd: true,
      }),
    ).toBe(2);
  });

  it('keeps pre-midnight admission timestamps in their own UTC period when flushed after midnight', async () => {
    const novEnd = Date.UTC(2026, 10, 30, 23, 59, 59, 500);
    const decStart = Date.UTC(2026, 11, 1, 0, 0, 2);
    const m = new RequestMeter({
      db: async () => h.db,
      profile: async () => 'cloud',
      flushMs: 3_600_000,
      now: () => decStart,
    });
    meters.push(m);
    const readWindow = (d: Date) =>
      runAs(h.b, () =>
        new StorageMeter({ db: async () => h.db }).read(monthWindow(d)),
      );
    // December may already hold requests of its own (the suite runs on the
    // real clock), so compare against what it held before the flush.
    const decBefore = (await readWindow(new Date(Date.UTC(2026, 11, 15))))
      .requests.count;
    // Completed and flushed in December, but admitted in November (`at: novEnd`).
    m.note({
      tenantId: h.b.tenantId,
      callerKind: 'owner',
      limited: false,
      refused: null,
      at: novEnd,
    });
    await m.flush();

    const nov = await readWindow(new Date(Date.UTC(2026, 10, 15)));
    const dec = await readWindow(new Date(Date.UTC(2026, 11, 15)));
    expect(nov.requests.count).toBeGreaterThanOrEqual(1);
    expect(dec.requests.count).toBe(decBefore);
  });
});
