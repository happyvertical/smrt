import type { TenantSubscription } from '@happyvertical/smrt-subscriptions';
import {
  isSystemContext,
  TenantIsolationError,
} from '@happyvertical/smrt-tenancy';
import type {
  BillingPeriodClose,
  BillingPeriodCloseStatus,
} from '../models/billing.js';
import {
  billingPeriodContaining,
  type ScheduledBillingPeriod,
} from './cycles.js';
import {
  type BillingPeriod,
  firstBillableFlatGap,
  flatPlanCandidate,
  listFlatSubscriptions,
  loadFlatClaims,
  loadFlatPlans,
  resolveFlatPlan,
} from './period-close.js';
import type { BillingRuntime } from './runtime.js';
import { canonicalTenantId, isUuid, normalizeCurrency } from './units.js';

/** Position within the scan. Pass back unchanged with the same scan inputs. */
export interface UnbilledFlatPlanCursor extends BillingPeriod {
  /** When set, resume after this subscription in the cursor's period. */
  afterSubscriptionId?: string;
}

export interface FindUnbilledFlatPlanPeriodsInput {
  payerTenantId: string;
  /** Defaults to the runtime ledger's book currency. */
  currency?: string;
  /** Start with the payer's period containing this UTC instant. */
  from: Date;
  /** Include periods ending by this instant. Defaults to the current time. */
  now?: Date;
  /** Number of schedule periods to examine per call. Defaults to 12, max 60. */
  periodLimit?: number;
  /** Number of subscription candidates to examine per call. Defaults to 200, max 500. */
  candidateLimit?: number;
  cursor?: UnbilledFlatPlanCursor;
}

/** An ended period with at least one positive unclaimed flat-plan charge. */
export interface UnbilledFlatPlanPeriod extends BillingPeriod {
  /** State of the close for this exact seller, kind, payer, currency and period. */
  state: 'recoverable' | 'busy' | 'retryable' | 'terminal';
  /** The existing close's identifier and recorded status, when present. */
  closeId?: string;
  closeStatus?: BillingPeriodCloseStatus;
}

export interface UnbilledFlatPlanPeriodsResult {
  sellerTenantId: string;
  payerTenantId: string;
  currency: string;
  /** An account is required by close even when billable time is found. */
  hasBillingAccount: boolean;
  /** At most one finding per period, ordered oldest first. */
  periods: UnbilledFlatPlanPeriod[];
  /** Resume even when the current page had no findings. */
  nextCursor: UnbilledFlatPlanCursor | null;
}

function scanLimit(
  value: number | undefined,
  fallback: number,
  max: number,
  name: string,
): number {
  const limit = value ?? fallback;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > max) {
    throw new Error(`${name} must be an integer from 1 to ${max}.`);
  }
  return limit;
}

function position(
  { periodStart, periodEnd }: BillingPeriod,
  afterSubscriptionId?: string,
): UnbilledFlatPlanCursor {
  return {
    periodStart,
    periodEnd,
    ...(afterSubscriptionId ? { afterSubscriptionId } : {}),
  };
}

function finding(
  period: BillingPeriod,
  close: BillingPeriodClose | undefined,
  now: Date,
): UnbilledFlatPlanPeriod {
  const { periodStart, periodEnd } = period;
  if (!close) return { periodStart, periodEnd, state: 'recoverable' };
  const terminal =
    close.status === 'completed' || close.status === 'carried_forward';
  const busy =
    close.leaseToken &&
    close.leaseExpiresAt &&
    close.leaseExpiresAt.getTime() >= now.getTime();
  return {
    periodStart,
    periodEnd,
    state: terminal ? 'terminal' : busy ? 'busy' : 'retryable',
    closeId: String(close.id),
    closeStatus: close.status,
  };
}

async function hasBillableGap(
  runtime: BillingRuntime,
  subscriptions: TenantSubscription[],
  period: ScheduledBillingPeriod,
  payerTenantId: string,
  currency: string,
  prorate: boolean,
): Promise<boolean> {
  const plans = await loadFlatPlans(runtime, subscriptions);
  const windows = [];
  for (const subscription of subscriptions) {
    const eligible = await resolveFlatPlan(
      runtime,
      subscription,
      plans.get(String(subscription.planId)),
    );
    if (eligible?.payerTenantId !== payerTenantId) continue;
    const candidate = flatPlanCandidate(eligible, period, prorate);
    if (
      candidate &&
      !candidate.validationError &&
      candidate.currency === currency
    ) {
      windows.push(candidate.flat);
    }
  }
  const coverage = await loadFlatClaims(runtime, windows);
  return windows.some((flat) =>
    firstBillableFlatGap(flat, coverage.get(flat.subscriptionId) ?? []),
  );
}

export async function findUnbilledFlatPlanPeriods(
  runtime: BillingRuntime,
  input: FindUnbilledFlatPlanPeriodsInput,
): Promise<UnbilledFlatPlanPeriodsResult> {
  if (!isSystemContext()) {
    throw new TenantIsolationError(
      'Flat-plan discovery requires a system context.',
    );
  }
  const payerTenantId = canonicalTenantId(input.payerTenantId, 'payerTenantId');
  const currency = normalizeCurrency(
    input.currency ?? runtime.ledger.bookCurrency,
  );
  const now = input.now ?? new Date();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error('now must be a valid date.');
  }
  const periodLimit = scanLimit(input.periodLimit, 12, 60, 'periodLimit');
  const candidateLimit = scanLimit(
    input.candidateLimit,
    200,
    500,
    'candidateLimit',
  );
  const account = await runtime.getAccount(payerTenantId);
  const anchor = account?.billingAnchorAt ?? null;
  const first = billingPeriodContaining(anchor, input.from);
  const periods: UnbilledFlatPlanPeriod[] = [];
  const result = {
    sellerTenantId: runtime.sellerTenantId,
    payerTenantId,
    currency,
    hasBillingAccount: Boolean(account),
    periods,
  };
  if (payerTenantId === runtime.sellerTenantId)
    return { ...result, nextCursor: null };

  const cursor = input.cursor;
  let period = cursor
    ? billingPeriodContaining(anchor, cursor.periodStart)
    : first;
  let afterId = cursor?.afterSubscriptionId;
  if (
    cursor &&
    (period.periodStart.getTime() < first.periodStart.getTime() ||
      period.periodStart.getTime() !== cursor.periodStart.getTime() ||
      !(cursor.periodEnd instanceof Date) ||
      period.periodEnd.getTime() !== cursor.periodEnd.getTime() ||
      (afterId !== undefined && !isUuid(afterId)))
  ) {
    throw new Error('Invalid flat-plan discovery cursor. Restart the scan.');
  }

  let remaining = candidateLimit;
  for (
    let periodsScanned = 0;
    period.periodEnd.getTime() <= now.getTime();
    periodsScanned++
  ) {
    if (periodsScanned === periodLimit || remaining === 0) {
      return { ...result, nextCursor: position(period, afterId) };
    }
    // One extra row distinguishes a partial candidate scan from an empty tail.
    const rows = await listFlatSubscriptions(
      runtime,
      period.periodEnd,
      remaining + 1,
      {
        afterId,
        payerTenantId,
      },
    );
    const batch = rows.slice(0, remaining);
    remaining -= batch.length;
    if (
      await hasBillableGap(
        runtime,
        batch,
        period,
        payerTenantId,
        currency,
        Boolean(account?.prorateFlatPlans),
      )
    ) {
      const [close] = await runtime.closes.list({
        where: {
          sellerTenantId: runtime.sellerTenantId,
          kind: runtime.kind,
          payerTenantId,
          currency,
          periodStart: period.periodStart.toISOString(),
          periodEnd: period.periodEnd.toISOString(),
        },
        limit: 1,
      });
      periods.push(finding(period, close, now));
    } else if (rows.length > batch.length) {
      return {
        ...result,
        nextCursor: position(period, String(batch[batch.length - 1].id)),
      };
    }
    period = billingPeriodContaining(anchor, period.periodEnd);
    afterId = undefined;
  }
  return { ...result, nextCursor: null };
}
