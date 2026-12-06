/**
 * Shared types for `@happyvertical/smrt-budgets`.
 *
 * Money is always an integer count of minor units (cents) in the budget's
 * ISO 4217 currency; there are no decimal amounts anywhere in this package.
 *
 * @packageDocumentation
 */

/** Lifecycle of a budget's current revision. */
export const BUDGET_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'rejected',
  'closed',
] as const;

/** One of {@link BUDGET_STATUSES}. */
export type BudgetStatus = (typeof BUDGET_STATUSES)[number];

/** `one_off` spans one window; `recurring` repeats every interval. */
export const BUDGET_PERIOD_KINDS = ['one_off', 'recurring'] as const;

/** One of {@link BUDGET_PERIOD_KINDS}. */
export type BudgetPeriodKind = (typeof BUDGET_PERIOD_KINDS)[number];

/** Repeat interval of a recurring budget. */
export const BUDGET_INTERVALS = [
  'day',
  'week',
  'month',
  'quarter',
  'year',
] as const;

/** One of {@link BUDGET_INTERVALS}. */
export type BudgetInterval = (typeof BUDGET_INTERVALS)[number];

/** Why {@link BudgetService.maySpend} answered the way it did. */
export const SPEND_REASONS = [
  'ok',
  'invalid_request',
  'non_positive_amount',
  'no_budget',
  'budget_closed',
  'budget_not_approved',
  'stale_revision',
  'approval_invalid',
  'currency_mismatch',
  'outside_period',
  'commitment_uncounted',
  'cap_exceeded',
  'over_remaining',
] as const;

/** One of {@link SPEND_REASONS}. */
export type SpendReason = (typeof SPEND_REASONS)[number];

/** The thing a budget is for, as a qualified class name and an id. */
export interface BudgetSubject {
  /** Qualified class name, e.g. `@happyvertical/smrt-projects:Project`. */
  type: string;
  /** Id of the subject row (a bare string; the subject table varies). */
  id: string;
}

/** Fields that define a revision; changing any of them is a new revision. */
export interface BudgetTerms {
  /** ISO 4217 code, upper case. */
  currency: string;
  /** Planned amount per period, integer minor units, at least 1. */
  plannedMinor: number;
  /** Lifetime ceiling across all periods, minor units; 0 means no extra cap. */
  capMinor: number;
  /** One-off or recurring. */
  periodKind: BudgetPeriodKind;
  /** Repeat interval; required for `recurring`, empty for `one_off`. */
  interval: BudgetInterval | '';
  /** First day of the period, `YYYY-MM-DD`; required for `recurring`. */
  startsOn: string;
  /** Last day of a one-off budget, `YYYY-MM-DD`, or empty for open ended. */
  endsOn: string;
}

/** Input of `createBudget`. */
export interface CreateBudgetInput extends Partial<BudgetTerms> {
  /** The budget's subject. */
  subject: BudgetSubject;
  /** Required. */
  currency: string;
  /** Required. */
  plannedMinor: number;
  /** Short label. */
  name?: string;
  /** Free-form notes. */
  notes?: string;
}

/** Input of `reviseBudget`: any term may change; each change is a new revision. */
export interface ReviseBudgetInput extends Partial<BudgetTerms> {
  /** The budget to revise. */
  budgetId: string;
  /** New label. */
  name?: string;
  /** New notes. */
  notes?: string;
}

/** Input of {@link BudgetService.maySpend}. */
export interface MaySpendInput {
  /** The subject about to incur spend. */
  subject: BudgetSubject;
  /** Amount to spend, integer minor units. */
  amountMinor: number;
  /** ISO 4217 code of the spend; must equal the budget's. */
  currency: string;
  /** Optional free-text purpose, echoed nowhere; for caller logs only. */
  purpose?: string;
}

/** Numbers behind a budget position, all integer minor units. */
export interface BudgetNumbers {
  /** Budget currency. */
  currency: string;
  /** Planned amount per period of the current revision. */
  plannedMinor: number;
  /** Lifetime cap, 0 when none. */
  capMinor: number;
  /**
   * Approved amount per period: `plannedMinor` when the current revision is
   * backed by a consumed approval, otherwise 0.
   */
  approvedMinor: number;
  /** Open commitments (`committed - drawn`) linked to the budget. */
  committedMinor: number;
  /** Actual expenses (reviewed and unreviewed, never rejected or duplicate). */
  spentMinor: number;
  /** `approvedMinor - committedMinor - spentMinor`, may be negative. */
  remainingMinor: number;
  /** Committed plus spent over every period (what the cap is checked on). */
  lifetimeUsedMinor: number;
  /** Start of the active window, `YYYY-MM-DD`, or empty when unbounded. */
  periodFrom: string;
  /** End of the active window, `YYYY-MM-DD`, or empty when unbounded. */
  periodTo: string;
}

/** Whether the current revision's approval is backed by the ledger. */
export type ApprovalState =
  | 'none'
  | 'pending'
  | 'approved'
  | 'stale'
  | 'invalid'
  | 'rejected';

/** Body of the actions that name one budget. */
export interface BudgetIdInput {
  /** The budget's id. */
  budgetId: string;
}

/** Body of `decideBudget`. */
export interface DecideBudgetInput extends BudgetIdInput {
  /** `approve` finalizes when the quorum is met; `reject` needs a reason. */
  decision: 'approve' | 'reject';
  /** Why; required for `reject`. */
  reason?: string;
}

/** Body of `linkCommitment` and `unlinkCommitment`. */
export interface BudgetCommitmentInput extends BudgetIdInput {
  /** The commerce purchase commitment's id. */
  commitmentId: string;
  /** Why it is linked (link only). */
  note?: string;
}

/** Body of `budgetPosition`. */
export interface BudgetPositionInput {
  /** The subject whose budget to report on. */
  subject: BudgetSubject;
}

/** Result of the spend check. */
export interface MaySpendResult extends Partial<BudgetNumbers> {
  /** True only when every rule passed. */
  allowed: boolean;
  /** Stable reason code. */
  reason: SpendReason;
  /** One sentence for a person or an agent log. */
  detail: string;
  /** The amount that was asked about. */
  amountMinor: number;
  /** Matching budget id, when one exists. */
  budgetId?: string;
  /** Current revision number, when a budget exists. */
  revision?: number;
}

/** Report returned by `position`. */
export interface BudgetPosition extends BudgetNumbers {
  /** Budget id. */
  budgetId: string;
  /** Current revision number. */
  revision: number;
  /** Stored status of the current revision. */
  status: BudgetStatus;
  /** What the approvals ledger says about the current revision. */
  approval: ApprovalState;
  /** Linked commitments that could not be counted (other currency or unreadable). */
  skippedCommitmentIds: string[];
}

/** Stable error codes raised by this package. */
export type BudgetErrorCode =
  | 'BUDGET_INVALID'
  | 'BUDGET_NOT_FOUND'
  | 'BUDGET_EXISTS'
  | 'BUDGET_CLOSED'
  | 'BUDGET_STATE'
  | 'BUDGET_PERMISSION'
  | 'BUDGET_NOT_HUMAN'
  | 'BUDGET_APPROVAL_REFUSED'
  | 'BUDGET_COMMITMENT';

/** A refused budget operation. */
export class BudgetError extends Error {
  /** Stable machine-readable code. */
  readonly code: BudgetErrorCode;

  /** Build an error with a stable code. */
  constructor(code: BudgetErrorCode, message: string) {
    super(message);
    this.name = 'BudgetError';
    this.code = code;
  }
}
