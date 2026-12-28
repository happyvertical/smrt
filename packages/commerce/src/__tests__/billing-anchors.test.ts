/**
 * Billing-cycle anchors and flat-plan proration (#3116).
 *
 * Scenarios run at fixed dates in 2030 with no usage charges, so every line
 * is a flat plan: SITE's plan billed to NETWORK, SOLO's to itself (2500
 * each), and, where added, STRANGER's site billed to NETWORK.
 */

import { TenantUsageMetricCollection } from '@happyvertical/smrt-subscriptions';
import {
  TenantIsolationError,
  withSystemContext,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addBillingMonths,
  billingPeriodContaining,
  lastEndedBillingPeriod,
  prorateMinorUnits,
} from '../billing/cycles.js';
import {
  BillingPeriodCloseError,
  previousCalendarMonth,
} from '../billing/period-close.js';
import type { BillingProviderInvoiceInput } from '../billing/provider.js';
import { BillingRuntime } from '../billing/runtime.js';
import { InvoiceLineItemCollection } from '../collections/InvoiceLineItemCollection.js';
import * as commerceRoot from '../index.js';
import {
  addNetworkSite,
  at,
  claimedWindows,
  DAY,
  flatClaims,
  holdFlatClaim,
  invoicesOf,
  overlappingClaims,
  parkNetwork,
  subscriptionOf,
  updateSubscription,
} from './helpers/anchor-fixture.js';
import {
  type BillingWorld,
  createBillingWorld,
  NETWORK,
  PROVIDER,
  SITE,
  SITE2,
  SOLO,
  STRANGER,
} from './helpers/billing-fixture.js';

const iso = (date: Date) => date.toISOString();

describe('smrt#3116 billing-cycle schedule math', () => {
  it('adds months from the anchor itself, clamping short months without drift', () => {
    const anchor = at('2031-01-31T09:30:00.000Z');
    expect(
      [0, 1, 2, 3, 13].map((k) => iso(addBillingMonths(anchor, k))),
    ).toEqual([
      '2031-01-31T09:30:00.000Z',
      '2031-02-28T09:30:00.000Z',
      '2031-03-31T09:30:00.000Z',
      '2031-04-30T09:30:00.000Z',
      '2032-02-29T09:30:00.000Z',
    ]);
    expect(iso(addBillingMonths(at('2031-12-15T00:00:00Z'), 1))).toBe(
      '2032-01-15T00:00:00.000Z',
    );
  });

  it('finds the anchored period, the stub before the anchor, and calendar months', () => {
    const anchor = at('2031-01-31T09:30:00.000Z');
    const period = (date: string) => {
      const found = billingPeriodContaining(anchor, at(date));
      return [
        iso(found.periodStart),
        iso(found.periodEnd),
        iso(found.cycleStart),
        iso(found.cycleEnd),
      ];
    };
    // Inside the Feb 28 → Mar 31 period, including its first instant.
    expect(period('2031-03-01T00:00:00Z')).toEqual([
      '2031-02-28T09:30:00.000Z',
      '2031-03-31T09:30:00.000Z',
      '2031-02-28T09:30:00.000Z',
      '2031-03-31T09:30:00.000Z',
    ]);
    expect(period('2031-02-28T09:30:00Z')[0]).toBe('2031-02-28T09:30:00.000Z');
    expect(period('2031-02-28T09:29:59.999Z')[0]).toBe(
      '2031-01-31T09:30:00.000Z',
    );
    // Before the anchor: the stub from the month start, prorated against
    // January, and plain calendar months before that.
    expect(period('2031-01-20T00:00:00Z')).toEqual([
      '2031-01-01T00:00:00.000Z',
      '2031-01-31T09:30:00.000Z',
      '2031-01-01T00:00:00.000Z',
      '2031-02-01T00:00:00.000Z',
    ]);
    expect(period('2030-12-20T00:00:00Z').slice(0, 2)).toEqual([
      '2030-12-01T00:00:00.000Z',
      '2031-01-01T00:00:00.000Z',
    ]);
  });

  it('closes the previous calendar month without an anchor', () => {
    const now = at('2031-03-10T12:00:00Z');
    const last = lastEndedBillingPeriod(null, now);
    expect(last).toMatchObject(previousCalendarMonth(now));
    const anchored = lastEndedBillingPeriod(at('2031-01-23T00:00:00Z'), now);
    expect([iso(anchored.periodStart), iso(anchored.periodEnd)]).toEqual([
      '2031-01-23T00:00:00.000Z',
      '2031-02-23T00:00:00.000Z',
    ]);
  });

  it('prorates in integer minor units, rounding half up', () => {
    expect(prorateMinorUnits(2500, 15 * DAY, 30 * DAY)).toBe(1250);
    expect(prorateMinorUnits(1, 1, 2)).toBe(1); // exactly half rounds up
    expect(prorateMinorUnits(1, 1, 3)).toBe(0);
    expect(prorateMinorUnits(2, 1, 3)).toBe(1); // 0.667
    expect(prorateMinorUnits(2500, 31 * DAY, 31 * DAY)).toBe(2500);
    expect(prorateMinorUnits(2500, 40 * DAY, 31 * DAY)).toBe(2500);
    expect(prorateMinorUnits(2500, 0, 31 * DAY)).toBe(0);
    // Exact beyond 2^53 intermediate products.
    const big = Number.MAX_SAFE_INTEGER;
    expect(prorateMinorUnits(big, 31 * DAY - 1, 31 * DAY)).toBe(
      Number(
        (BigInt(big) * BigInt(31 * DAY - 1) * 2n + BigInt(31 * DAY)) /
          (BigInt(31 * DAY) * 2n),
      ),
    );
    expect(() => prorateMinorUnits(-1, 1, 2)).toThrow('non-negative');
    expect(() => prorateMinorUnits(1.5, 1, 2)).toThrow('non-negative');
  });

  it('exports the schedule helpers from the package root', () => {
    for (const name of [
      'addBillingMonths',
      'billingPeriodContaining',
      'lastEndedBillingPeriod',
      'prorateMinorUnits',
    ]) {
      expect(commerceRoot, name).toHaveProperty(name);
    }
  });
});

describe('smrt#3116 anchored period close', () => {
  let world: BillingWorld;

  beforeEach(async () => {
    const usage = await TenantUsageMetricCollection.create({
      db: { type: 'sqlite', url: ':memory:' },
    });
    world = await createBillingWorld(usage.db);
  });

  const anchor = (
    payer: string,
    billingAnchorAt: Date | null,
    prorate = false,
  ) =>
    withSystemContext(() =>
      world.provider.upsertAccount({
        payerTenantId: payer,
        name: payer === SOLO ? 'Solo LLC' : 'Network Co',
        billingAnchorAt,
        prorateFlatPlans: prorate,
      }),
    );

  const findUnbilled = (
    input: commerceRoot.FindUnbilledFlatPlanPeriodsInput,
    runtime = world.provider,
  ) => runtime.system(() => runtime.findUnbilledFlatPlanPeriods(input));

  it('discovers missed periods oldest first and recovers them by explicit close (#3123)', async () => {
    const networkStart = at('2030-03-23T09:30:00Z');
    const soloStart = at('2030-03-05T00:00:00Z');
    await anchor(NETWORK, networkStart);
    await anchor(SOLO, soloStart);
    const site = await updateSubscription(world, SITE, {
      startedAt: networkStart,
    });
    const solo = await updateSubscription(world, SOLO, {
      startedAt: soloStart,
    });
    await updateSubscription(world, SITE2, { startedAt: soloStart });
    const now = at('2030-05-25T00:00:00Z');
    const networkInput = {
      payerTenantId: NETWORK,
      from: networkStart,
      now,
      periodLimit: 1,
    };
    const first = await findUnbilled(networkInput);
    expect(first).toMatchObject({
      sellerTenantId: PROVIDER,
      payerTenantId: NETWORK,
      currency: 'USD',
      hasBillingAccount: true,
      periods: [
        {
          periodStart: networkStart,
          periodEnd: at('2030-04-23T09:30:00Z'),
          state: 'recoverable',
        },
      ],
      nextCursor: { periodStart: at('2030-04-23T09:30:00Z') },
    });
    const second = await findUnbilled({
      ...networkInput,
      cursor: first.nextCursor ?? undefined,
    });
    expect(second.periods).toEqual([
      {
        periodStart: at('2030-04-23T09:30:00Z'),
        periodEnd: at('2030-05-23T09:30:00Z'),
        state: 'recoverable',
      },
    ]);
    expect(second.nextCursor).toBeNull();
    const soloPeriods = await findUnbilled({
      payerTenantId: SOLO,
      from: soloStart,
      now,
    });
    expect(
      soloPeriods.periods.map((period) => [
        iso(period.periodStart),
        iso(period.periodEnd),
      ]),
    ).toEqual([
      ['2030-03-05T00:00:00.000Z', '2030-04-05T00:00:00.000Z'],
      ['2030-04-05T00:00:00.000Z', '2030-05-05T00:00:00.000Z'],
    ]);
    expect(
      await findUnbilled({
        payerTenantId: SOLO,
        from: soloStart,
        now,
        currency: 'cad',
      }),
    ).toMatchObject({
      currency: 'CAD',
      periods: [],
      nextCursor: null,
    });
    expect(
      await findUnbilled(
        { payerTenantId: NETWORK, from: networkStart, now },
        world.reseller,
      ),
    ).toMatchObject({
      periods: [],
    });
    expect(
      await findUnbilled({ payerTenantId: SITE2, from: soloStart, now }),
    ).toMatchObject({
      periods: [],
    });
    expect(
      await findUnbilled(
        { payerTenantId: SITE2, from: soloStart, now },
        world.reseller,
      ),
    ).toMatchObject({
      periods: [{ state: 'recoverable' }, { state: 'recoverable' }],
    });
    await expect(
      world.provider.findUnbilledFlatPlanPeriods(networkInput),
    ).rejects.toBeInstanceOf(TenantIsolationError);
    await expect(
      withTenant({ tenantId: STRANGER }, () =>
        world.provider.findUnbilledFlatPlanPeriods(networkInput),
      ),
    ).rejects.toBeInstanceOf(TenantIsolationError);
    expect(await world.provider.closes.list()).toEqual([]);
    expect(await flatClaims(world)).toEqual([]);
    expect(await invoicesOf(world, NETWORK)).toEqual([]);
    expect(await invoicesOf(world, SOLO)).toEqual([]);
    expect(world.stripe.requests).toEqual([]);

    const recovery = [
      ...first.periods,
      ...second.periods,
      ...soloPeriods.periods,
    ].sort((a, b) => a.periodStart.getTime() - b.periodStart.getTime());
    for (const { periodStart, periodEnd } of recovery) {
      const input = { periodStart, periodEnd, now };
      const close = await world.provider.closePeriod(input);
      expect(close.groups.map((group) => group.outcome)).toEqual(['completed']);
      await world.provider.closePeriod(input);
    }
    for (const [payerTenantId, subscription] of [
      [NETWORK, site],
      [SOLO, solo],
    ] as const) {
      const claims = await claimedWindows(world, String(subscription.id));
      expect(claims.map((claim) => claim[2])).toEqual([2500, 2500]);
      expect(
        (await invoicesOf(world, payerTenantId)).map(
          (invoice) => invoice.subtotal,
        ),
      ).toEqual([2500, 2500]);
      expect(
        (await findUnbilled({ payerTenantId, from: soloStart, now })).periods,
      ).toEqual([]);
    }
    expect(await overlappingClaims(world)).toEqual([]);
    expect(world.stripe.invoices.size).toBe(4);
  });

  it('continues an empty candidate page within the same period (#3123)', async () => {
    const from = at('2030-03-01');
    const now = at('2030-04-01');
    const site = await updateSubscription(world, SITE, { startedAt: from });
    const solo = await updateSubscription(world, SOLO, { startedAt: from });
    // Choose the payer whose matching subscription comes later in the scan.
    const payerTenantId = String(site.id) > String(solo.id) ? NETWORK : SOLO;
    const input = { payerTenantId, from, now, candidateLimit: 1 };
    const first = await findUnbilled(input);
    expect(first.periods).toEqual([]);
    expect(first.nextCursor).toMatchObject({
      periodStart: from,
      periodEnd: now,
      afterSubscriptionId: expect.any(String),
    });
    const periods = [...first.periods];
    let cursor = first.nextCursor;
    for (let n = 0; cursor && n < 3; n++) {
      const page = await findUnbilled({ ...input, cursor });
      periods.push(...page.periods);
      cursor = page.nextCursor;
    }
    expect(cursor).toBeNull();
    expect(periods).toEqual([
      { periodStart: from, periodEnd: now, state: 'recoverable' },
    ]);

    await expect(
      findUnbilled({ ...input, candidateLimit: 501 }),
    ).rejects.toThrow('candidateLimit');
    await expect(findUnbilled({ ...input, periodLimit: 0 })).rejects.toThrow(
      'periodLimit',
    );
    await anchor(payerTenantId, at('2030-03-20'));
    await expect(
      findUnbilled({ ...input, cursor: first.nextCursor ?? undefined }),
    ).rejects.toThrow('Restart the scan');
  });

  it('reports a terminal close with uncovered time and ignores nearby close identities (#3123)', async () => {
    const from = at('2030-01-01');
    const february = at('2030-02-01');
    const now = at('2030-03-02');
    await updateSubscription(world, SITE, { startedAt: from });
    const firstPeriod = { periodStart: from, periodEnd: february, now };
    const closed = await world.provider.closePeriod(firstPeriod);
    const closeId = closed.groups.find(
      (group) => group.payerTenantId === NETWORK,
    )?.closeId;
    expect(closeId).toBeTruthy();
    const late = await addNetworkSite(world, STRANGER, at('2030-01-20'));
    const secondPeriod = { periodStart: february, periodEnd: at('2030-03-01') };
    const otherSellerAccount = await world.reseller.getAccount(SITE);
    const billingAccountId = String(
      (await world.provider.getAccount(NETWORK))?.id,
    );
    for (const override of [
      { kind: 'reseller' },
      { currency: 'CAD' },
      { periodEnd: at('2030-02-20') },
      { periodStart: at('2030-02-02') },
      {
        payerTenantId: SOLO,
        billingAccountId: String((await world.provider.getAccount(SOLO))?.id),
      },
      {
        sellerTenantId: SITE,
        billingAccountId: String(otherSellerAccount?.id),
      },
    ]) {
      await world.provider.closes.create({
        ...secondPeriod,
        sellerTenantId: PROVIDER,
        kind: 'provider',
        payerTenantId: NETWORK,
        currency: 'USD',
        status: 'completed',
        billingAccountId,
        ...override,
      });
    }
    expect(
      (await findUnbilled({ payerTenantId: NETWORK, from, now })).periods,
    ).toEqual([
      {
        periodStart: from,
        periodEnd: february,
        state: 'terminal',
        closeStatus: 'completed',
        closeId,
      },
      { ...secondPeriod, state: 'recoverable' },
    ]);
    await world.provider.closePeriod(firstPeriod);
    expect(await claimedWindows(world, String(late.id))).toEqual([]);
  });

  it('reports an unfinished close with unclaimed time as retryable (#3123)', async () => {
    await parkNetwork(world);
    const from = at('2030-03-01');
    const now = at('2030-04-02');
    const period = { periodStart: from, periodEnd: at('2030-04-01') };
    await updateSubscription(world, SOLO, { startedAt: from });
    const failure = vi
      .spyOn(world.provider.sources, 'create')
      .mockRejectedValueOnce(new Error('claim write failed'));
    try {
      await expect(
        world.provider.closePeriod({ ...period, now }),
      ).rejects.toThrow('claim write failed');
    } finally {
      failure.mockRestore();
    }
    const input = { payerTenantId: SOLO, from, now };
    expect((await findUnbilled(input)).periods).toEqual([
      {
        ...period,
        state: 'retryable',
        closeStatus: 'collecting',
        closeId: expect.any(String),
      },
    ]);
    await world.provider.closePeriod({ ...period, now });
    expect((await findUnbilled(input)).periods).toEqual([]);
    expect(world.stripe.invoices.size).toBe(1);
  });

  it('skips ineligible subscriptions and flat windows that round to zero (#3123)', async () => {
    await parkNetwork(world);
    const from = at('2030-03-01');
    const now = at('2030-03-02');
    await anchor(SOLO, now, true);
    const solo = await updateSubscription(world, SOLO, { startedAt: from });
    const input = { payerTenantId: SOLO, from, now };
    expect((await findUnbilled(input)).periods).toEqual([
      { periodStart: from, periodEnd: now, state: 'recoverable' },
    ]);
    await updateSubscription(world, SOLO, { trialEndsAt: now });
    expect((await findUnbilled(input)).periods).toEqual([]);
    await updateSubscription(world, SOLO, {
      trialEndsAt: null,
      status: 'incomplete',
    });
    expect((await findUnbilled(input)).periods).toEqual([]);
    await updateSubscription(world, SOLO, {
      status: 'canceled',
      canceledAt: from,
    });
    expect((await findUnbilled(input)).periods).toEqual([]);
    await updateSubscription(world, SOLO, {
      status: 'active',
      canceledAt: null,
    });
    await withSystemContext(async () => {
      const current = await subscriptionOf(world, SOLO);
      current.stripeSubscriptionId = 'sub_managed';
      await current.save();
    });
    expect((await findUnbilled(input)).periods).toEqual([]);
    await withSystemContext(async () => {
      const current = await subscriptionOf(world, SOLO);
      current.stripeSubscriptionId = '';
      await current.save();
      await world.plans.update(solo.planId, { billingInterval: 'year' });
    });
    expect((await findUnbilled(input)).periods).toEqual([]);
    await withSystemContext(() =>
      world.plans.update(solo.planId, {
        billingInterval: 'month',
        priceAmount: 1,
      }),
    );
    // A one-day stub uses the full March cycle as its denominator.
    expect((await findUnbilled(input)).periods).toEqual([]);
  });

  it('closes two payers with different anchors on the same tick, once each', async () => {
    const networkAnchor = at('2030-03-23T09:30:00Z');
    const soloAnchor = at('2030-03-05T00:00:00Z');
    await anchor(NETWORK, networkAnchor);
    await anchor(SOLO, soloAnchor);
    await updateSubscription(world, SITE, { startedAt: networkAnchor });
    await updateSubscription(world, SOLO, { startedAt: soloAnchor });
    const pushed: BillingProviderInvoiceInput[] = [];
    const push = world.provider.provider.pushInvoice.bind(
      world.provider.provider,
    );
    world.provider.provider.pushInvoice = async (input) => {
      pushed.push(input);
      return push(input);
    };

    const result = await world.provider.closePeriod({
      now: at('2030-04-24T00:00:00Z'),
    });
    expect(
      result.groups.map((group) => [
        group.payerTenantId,
        iso(group.periodStart),
        iso(group.periodEnd),
        group.outcome,
      ]),
    ).toEqual([
      [
        NETWORK,
        '2030-03-23T09:30:00.000Z',
        '2030-04-23T09:30:00.000Z',
        'completed',
      ],
      [
        SOLO,
        '2030-03-05T00:00:00.000Z',
        '2030-04-05T00:00:00.000Z',
        'completed',
      ],
    ]);
    // Anchor at signup: a full first period, nothing for the time before it.
    expect((await invoicesOf(world, NETWORK)).map((i) => i.subtotal)).toEqual([
      2500,
    ]);
    expect((await invoicesOf(world, SOLO)).map((i) => i.subtotal)).toEqual([
      2500,
    ]);
    // The provider invoice lines carry the anchored service period.
    const networkLine = pushed
      .flatMap((input) => input.lines)
      .find((line) => line.description.includes(SITE));
    expect(networkLine).toMatchObject({
      amount: 2500,
      periodStart: networkAnchor,
      periodEnd: at('2030-04-23T09:30:00Z'),
    });
    expect(networkLine?.description).toContain('2030-03-23 to 2030-04-23');

    // A daily schedule re-runs the close: nothing is billed twice.
    for (const day of ['2030-04-24T06:00:00Z', '2030-04-25T00:00:00Z']) {
      await world.provider.closePeriod({ now: at(day) });
    }
    expect(world.stripe.invoices.size).toBe(2);

    const next = await world.provider.closePeriod({
      now: at('2030-05-24T00:00:00Z'),
    });
    expect(
      next.groups.map((group) => [group.payerTenantId, iso(group.periodStart)]),
    ).toEqual([
      [NETWORK, '2030-04-23T09:30:00.000Z'],
      [SOLO, '2030-04-05T00:00:00.000Z'],
    ]);
    expect(world.stripe.invoices.size).toBe(4);
    expect(await overlappingClaims(world)).toEqual([]);
  });

  it('keeps calendar months as the default schedule', async () => {
    await updateSubscription(world, SITE, { startedAt: at('2030-01-10') });
    await updateSubscription(world, SOLO, { startedAt: at('2030-01-10') });
    const now = at('2030-03-02T00:00:00Z');
    const result = await world.provider.closePeriod({ now });
    expect([iso(result.periodStart), iso(result.periodEnd)]).toEqual([
      '2030-02-01T00:00:00.000Z',
      '2030-03-01T00:00:00.000Z',
    ]);
    expect(
      result.groups.map((group) => [
        group.payerTenantId,
        iso(group.periodStart),
        group.outcome,
      ]),
    ).toEqual([
      [NETWORK, '2030-02-01T00:00:00.000Z', 'completed'],
      [SOLO, '2030-02-01T00:00:00.000Z', 'completed'],
    ]);
    expect((await invoicesOf(world, SOLO)).map((i) => i.subtotal)).toEqual([
      2500,
    ]);
    expect(
      await world.provider.billingPeriodFor(SOLO, at('2030-03-02')),
    ).toMatchObject({
      periodStart: at('2030-03-01T00:00:00Z'),
      periodEnd: at('2030-04-01T00:00:00Z'),
    });
  });

  it('prorates a site added mid-period to the payer anchor', async () => {
    const networkAnchor = at('2030-03-23T09:30:00Z');
    await anchor(NETWORK, networkAnchor, true);
    await updateSubscription(world, SITE, { startedAt: networkAnchor });
    await updateSubscription(world, SOLO, { startedAt: at('2040-01-01') });
    const added = await addNetworkSite(
      world,
      STRANGER,
      at('2030-04-08T00:00:00Z'),
    );

    await world.provider.closePeriod({ now: at('2030-04-24T00:00:00Z') });
    // 15.5 days less 6h of a 31-day cycle: 2500 × 369.5h / 744h = 1241.6.
    expect(await claimedWindows(world, String(added.id))).toEqual([
      ['2030-04-08T00:00:00.000Z', '2030-04-23T09:30:00.000Z', 1242],
    ]);
    const [first] = await invoicesOf(world, NETWORK);
    expect(first?.subtotal).toBe(2500 + 1242);

    await world.provider.closePeriod({ now: at('2030-05-24T00:00:00Z') });
    expect((await invoicesOf(world, NETWORK)).map((i) => i.subtotal)).toEqual([
      3742, 5000,
    ]);
  });

  it('bills a mid-period addition in full when proration is off', async () => {
    const networkAnchor = at('2030-03-23T09:30:00Z');
    await anchor(NETWORK, networkAnchor);
    await updateSubscription(world, SITE, { startedAt: networkAnchor });
    await updateSubscription(world, SOLO, { startedAt: at('2040-01-01') });
    await addNetworkSite(world, STRANGER, at('2030-04-08T00:00:00Z'));
    await world.provider.closePeriod({ now: at('2030-04-24T00:00:00Z') });
    expect((await invoicesOf(world, NETWORK)).map((i) => i.subtotal)).toEqual([
      5000,
    ]);
  });

  it('prorates a cancellation mid-period and bills nothing after it', async () => {
    const soloAnchor = at('2030-03-05T00:00:00Z');
    await anchor(SOLO, soloAnchor, true);
    await parkNetwork(world);
    const solo = await updateSubscription(world, SOLO, {
      startedAt: soloAnchor,
      status: 'canceled',
      canceledAt: at('2030-04-20T00:00:00Z'),
    });
    await world.provider.closePeriod({ now: at('2030-04-06T00:00:00Z') });
    await world.provider.closePeriod({ now: at('2030-05-06T00:00:00Z') });
    await world.provider.closePeriod({ now: at('2030-06-06T00:00:00Z') });
    // Mar 5 → Apr 5 in full; Apr 5 → Apr 20 is 15 of 30 days.
    expect(await claimedWindows(world, String(solo.id))).toEqual([
      ['2030-03-05T00:00:00.000Z', '2030-04-05T00:00:00.000Z', 2500],
      ['2030-04-05T00:00:00.000Z', '2030-04-20T00:00:00.000Z', 1250],
    ]);
  });

  it('bills from signup to the next anchor when the first period is prorated', async () => {
    // A fixed schedule (calendar months) with proration: signup mid-month
    // bills the partial month, then full months. A trial is not billed.
    await anchor(SOLO, null, true);
    await parkNetwork(world);
    const solo = await updateSubscription(world, SOLO, {
      startedAt: at('2030-03-20T00:00:00Z'),
      trialEndsAt: at('2030-03-23T00:00:00Z'),
    });
    await world.provider.closePeriod({ now: at('2030-04-02T00:00:00Z') });
    await world.provider.closePeriod({ now: at('2030-05-02T00:00:00Z') });
    // Mar 23 → Apr 1: 9 of 31 days = 725.8.
    expect(await claimedWindows(world, String(solo.id))).toEqual([
      ['2030-03-23T00:00:00.000Z', '2030-04-01T00:00:00.000Z', 726],
      ['2030-04-01T00:00:00.000Z', '2030-05-01T00:00:00.000Z', 2500],
    ]);
    const [partial] = await invoicesOf(world, SOLO);
    expect(partial?.subtotal).toBe(726);
  });

  it('moves a calendar payer to an anchor with no gap and no double billing', async () => {
    await parkNetwork(world);
    const solo = await updateSubscription(world, SOLO, {
      startedAt: at('2030-01-01T00:00:00Z'),
    });
    await world.provider.closePeriod({ now: at('2030-03-02T00:00:00Z') });
    await anchor(SOLO, at('2030-03-20T00:00:00Z'));
    for (const day of [
      '2030-03-10T00:00:00Z',
      '2030-03-21T00:00:00Z',
      '2030-04-21T00:00:00Z',
    ]) {
      await world.provider.closePeriod({ now: at(day) });
    }
    // February (calendar), the Mar 1 → Mar 20 stub (19 of 31 days, billed
    // pro rata even without proration), then the first anchored period.
    expect(await claimedWindows(world, String(solo.id))).toEqual([
      ['2030-02-01T00:00:00.000Z', '2030-03-01T00:00:00.000Z', 2500],
      ['2030-03-01T00:00:00.000Z', '2030-03-20T00:00:00.000Z', 1532],
      ['2030-03-20T00:00:00.000Z', '2030-04-20T00:00:00.000Z', 2500],
    ]);
    expect(await overlappingClaims(world)).toEqual([]);
  });

  it('never re-bills time already billed when an anchor moves into it', async () => {
    await parkNetwork(world);
    const solo = await updateSubscription(world, SOLO, {
      startedAt: at('2030-01-01T00:00:00Z'),
    });
    await world.provider.closePeriod({ now: at('2030-03-02T00:00:00Z') });
    // An anchor inside already-billed February.
    await anchor(SOLO, at('2030-02-15T00:00:00Z'));
    const missed = await findUnbilled({
      payerTenantId: SOLO,
      from: at('2030-02-01'),
      now: at('2030-03-16'),
    });
    expect(missed.periods).toEqual([
      {
        periodStart: at('2030-02-15'),
        periodEnd: at('2030-03-15'),
        state: 'recoverable',
      },
    ]);
    await world.provider.closePeriod({ now: at('2030-03-16T00:00:00Z') });
    // Feb 15 → Mar 15 overlaps the billed Feb 15 → Mar 1: only Mar 1 → Mar
    // 15 is billed, 14 of the cycle's 28 days.
    expect(await claimedWindows(world, String(solo.id))).toEqual([
      ['2030-02-01T00:00:00.000Z', '2030-03-01T00:00:00.000Z', 2500],
      ['2030-03-01T00:00:00.000Z', '2030-03-15T00:00:00.000Z', 1250],
    ]);
    const [, second] = await invoicesOf(world, SOLO);
    expect(second?.subtotal).toBe(1250);
  });

  it('bills time on both sides of an already billed window as separate claims and lines', async () => {
    await parkNetwork(world);
    await anchor(SOLO, null, true);
    const solo = await updateSubscription(world, SOLO, {
      startedAt: at('2030-03-12T00:00:00Z'),
      status: 'canceled',
      canceledAt: at('2030-03-20T00:00:00Z'),
    });
    await world.provider.closePeriod({ now: at('2030-04-02T00:00:00Z') });
    // Reactivated, then moved to an anchor on Mar 5 without proration: the
    // Mar 5 → Apr 5 period surrounds the billed Mar 12 → Mar 20.
    await updateSubscription(world, SOLO, {
      status: 'active',
      canceledAt: null,
    });
    await anchor(SOLO, at('2030-03-05T00:00:00Z'), false);
    await world.provider.closePeriod({ now: at('2030-04-06T00:00:00Z') });
    // 8/31, 7/31 and 16/31 of 2500, each rounded half up.
    expect(await claimedWindows(world, String(solo.id))).toEqual([
      ['2030-03-05T00:00:00.000Z', '2030-03-12T00:00:00.000Z', 565],
      ['2030-03-12T00:00:00.000Z', '2030-03-20T00:00:00.000Z', 645],
      ['2030-03-20T00:00:00.000Z', '2030-04-05T00:00:00.000Z', 1290],
    ]);
    expect(await overlappingClaims(world)).toEqual([]);
    const [, second] = await invoicesOf(world, SOLO);
    expect(second?.subtotal).toBe(565 + 1290);
    const lines = await withTenant({ tenantId: PROVIDER }, async () =>
      (await InvoiceLineItemCollection.create({ db: world.db })).findByInvoice(
        String(second?.id),
      ),
    );
    expect(
      lines
        .map((line) => [
          line.periodStart?.toISOString(),
          line.periodEnd?.toISOString(),
          line.amount,
        ])
        .sort(),
    ).toEqual([
      ['2030-03-05T00:00:00.000Z', '2030-03-12T00:00:00.000Z', 565],
      ['2030-03-20T00:00:00.000Z', '2030-04-05T00:00:00.000Z', 1290],
    ]);
  });

  it('resumes a close whose window widened without leaving a stale line', async () => {
    const networkAnchor = at('2030-03-23T09:30:00Z');
    await anchor(NETWORK, networkAnchor, true);
    await updateSubscription(world, SITE, { startedAt: networkAnchor });
    await updateSubscription(world, SOLO, { startedAt: at('2040-01-01') });
    const added = await addNetworkSite(
      world,
      STRANGER,
      at('2030-04-08T00:00:00Z'),
    );
    const now = at('2030-04-24T00:00:00Z');
    // The first attempt claims and writes every invoice line, then dies
    // before recording the close as invoiced.
    const closes = world.provider.closes;
    const get = closes.get.bind(closes);
    let armed = true;
    const spy = vi
      .spyOn(closes, 'get')
      .mockImplementation(async (...args: Parameters<typeof get>) => {
        const close = await get(...args);
        if (close && armed) {
          const save = close.save.bind(close);
          Object.assign(close, {
            save: async () => {
              if (armed && close.status === 'invoiced') {
                armed = false;
                throw new Error('worker died');
              }
              return save();
            },
          });
        }
        return close;
      });
    try {
      await expect(world.provider.closePeriod({ now })).rejects.toThrow(
        'worker died',
      );
    } finally {
      spy.mockRestore();
    }
    // Proration is switched off before the retry: the added site's window
    // widens to the whole period and the retry claims the rest of it.
    await anchor(NETWORK, networkAnchor, false);
    await world.provider.closePeriod({ now });
    expect(await claimedWindows(world, String(added.id))).toEqual([
      ['2030-03-23T09:30:00.000Z', '2030-04-08T00:00:00.000Z', 1258],
      ['2030-04-08T00:00:00.000Z', '2030-04-23T09:30:00.000Z', 1242],
    ]);
    const [invoice] = await invoicesOf(world, NETWORK);
    const lines = await withTenant({ tenantId: PROVIDER }, async () =>
      (await InvoiceLineItemCollection.create({ db: world.db })).findByInvoice(
        String(invoice?.id),
      ),
    );
    expect(lines).toHaveLength(3);
    expect(lines.reduce((sum, line) => sum + line.amount, 0)).toBe(5000);
    expect(invoice?.subtotal).toBe(5000);
    expect(world.stripe.invoices.size).toBe(1);
  });

  it('resumes an unfinished close after the payer is re-anchored', async () => {
    await parkNetwork(world);
    const soloAnchor = at('2030-03-05T00:00:00Z');
    await anchor(SOLO, soloAnchor);
    await updateSubscription(world, SOLO, { startedAt: soloAnchor });
    const now = at('2030-04-06T00:00:00Z');
    // The first attempt claims the plan and writes the invoice, then dies
    // before recording the close as invoiced.
    const closes = world.provider.closes;
    const get = closes.get.bind(closes);
    let armed = true;
    const spy = vi
      .spyOn(closes, 'get')
      .mockImplementation(async (...args: Parameters<typeof get>) => {
        const close = await get(...args);
        if (close && armed) {
          const save = close.save.bind(close);
          Object.assign(close, {
            save: async () => {
              if (armed && close.status === 'invoiced') {
                armed = false;
                throw new Error('worker died');
              }
              return save();
            },
          });
        }
        return close;
      });
    let stranded = '';
    try {
      const failed = await world.provider
        .closePeriod({ now })
        .catch((error: unknown) => error);
      expect(failed).toBeInstanceOf(BillingPeriodCloseError);
      stranded = String(
        (failed as BillingPeriodCloseError).result.groups[0]?.closeId,
      );
    } finally {
      spy.mockRestore();
    }
    // The payer moves to another anchor before the retry: its due period is
    // no longer the stranded close's period, which is resumed anyway.
    await anchor(SOLO, at('2030-03-20T00:00:00Z'));
    await world.provider.closePeriod({ now });
    const close = await world.provider.closes.get(stranded);
    expect(close?.status).toBe('completed');
    const invoices = await invoicesOf(world, SOLO);
    expect(invoices.map((invoice) => invoice.subtotal)).toContain(2500);
    expect(invoices.every((invoice) => invoice.status === 'sent')).toBe(true);
    expect(await overlappingClaims(world)).toEqual([]);
  });

  it('closes an explicit period only for payers whose schedule has it', async () => {
    const networkAnchor = at('2030-03-23T09:30:00Z');
    await anchor(NETWORK, networkAnchor);
    await updateSubscription(world, SITE, { startedAt: networkAnchor });
    await updateSubscription(world, SOLO, { startedAt: at('2030-03-01') });
    const march = await world.provider.closePeriod({
      periodStart: at('2030-03-01T00:00:00Z'),
      periodEnd: at('2030-04-01T00:00:00Z'),
      now: at('2030-04-02T00:00:00Z'),
    });
    expect(march.groups.map((group) => group.payerTenantId)).toEqual([SOLO]);
    const anchored = await world.provider.closePeriod({
      periodStart: networkAnchor,
      periodEnd: at('2030-04-23T09:30:00Z'),
      now: at('2030-04-24T00:00:00Z'),
    });
    expect(
      anchored.groups.map((group) => [group.payerTenantId, group.outcome]),
    ).toEqual([[NETWORK, 'completed']]);
    // The due close of the same period finds it done.
    await world.provider.closePeriod({ now: at('2030-04-24T00:00:00Z') });
    expect((await invoicesOf(world, NETWORK)).map((i) => i.subtotal)).toEqual([
      2500,
    ]);
  });

  it('lets only one of two racing claims bill a window when the schedule changes mid-close', async () => {
    await parkNetwork(world);
    await anchor(SOLO, at('2030-02-15T00:00:00Z'));
    const solo = await updateSubscription(world, SOLO, {
      startedAt: at('2030-01-01T00:00:00Z'),
    });
    const peer = await BillingRuntime.create({
      db: world.db,
      sellerTenantId: PROVIDER,
      kind: 'provider',
      provider: world.provider.provider,
      billingRelationships: world.relationships,
      ledger: world.ledger,
    });
    // The provider customer exists already, so neither worker writes the
    // account while racing.
    const account = await world.provider.getAccount(SOLO);
    if (!account) throw new Error('missing account');
    await world.provider.ensureProviderCustomer(account);
    const now = at('2030-03-16T00:00:00Z');
    const hold = holdFlatClaim(world.provider, `subscription|${solo.id}`);
    try {
      // Worker A read the anchored schedule (Feb 15 → Mar 15) and the empty
      // coverage, and is about to insert.
      const stale = world.provider.closePeriod({ now });
      await hold.reached;
      // Meanwhile the payer returns to calendar months and worker B bills
      // February.
      await withSystemContext(() =>
        peer.upsertAccount({
          payerTenantId: SOLO,
          name: 'Solo LLC',
          billingAnchorAt: null,
        }),
      );
      await peer.closePeriod({ now });
      hold.release();
      await stale;
    } finally {
      hold.restore();
    }
    // A lost the race for the chain position, re-read, and billed only the
    // time B had not: Mar 1 → Mar 15 of its 28-day cycle.
    expect(await claimedWindows(world, String(solo.id))).toEqual([
      ['2030-02-01T00:00:00.000Z', '2030-03-01T00:00:00.000Z', 2500],
      ['2030-03-01T00:00:00.000Z', '2030-03-15T00:00:00.000Z', 1250],
    ]);
    expect(await overlappingClaims(world)).toEqual([]);
  });

  it('validates the anchor on the account', async () => {
    await expect(anchor(SOLO, new Date(Number.NaN))).rejects.toThrow(
      'billingAnchorAt must be a valid date or null.',
    );
    const saved = await anchor(SOLO, at('2030-03-05T00:00:00Z'), true);
    const reloaded = await world.provider.getAccount(SOLO);
    expect(reloaded?.billingAnchorAt?.toISOString()).toBe(
      saved.billingAnchorAt?.toISOString(),
    );
    expect(reloaded?.prorateFlatPlans).toBe(true);
    expect(await subscriptionOf(world, SOLO)).toBeTruthy();
  });
});
