/**
 * @happyvertical/smrt-budgets
 *
 * Planned money for a subject (a project, a roadmap item, a campaign), made
 * spendable only by a person's approval of an exact revision, with a single
 * deny-by-default `maySpend` check for agents to call before any paid action.
 *
 * @example
 * ```typescript
 * import { BudgetService } from '@happyvertical/smrt-budgets';
 *
 * const budgets = new BudgetService({ db });
 * const budget = await budgets.createBudget(manager, {
 *   subject: { type: '@happyvertical/smrt-projects:Project', id: project.id },
 *   currency: 'USD',
 *   plannedMinor: 500_000, // 5,000.00
 * });
 * await budgets.requestApproval(agent, budget.id); // agents may ask
 * await budgets.decide(person, budget.id, { decision: 'approve' }); // people decide
 * const answer = await budgets.maySpend(agent, {
 *   subject: { type: '@happyvertical/smrt-projects:Project', id: project.id },
 *   amountMinor: 12_000,
 *   currency: 'USD',
 * });
 * if (!answer.allowed) throw new Error(answer.detail);
 * ```
 *
 * @packageDocumentation
 */

// Self-register this package's manifest before any @smrt() decorator fires.
import './__smrt-register__.js';
import { ensureBudgetPermissionsRegistered } from './permissions.js';

export { BudgetCollection } from './collections/BudgetCollection.js';
export { BudgetCommitmentCollection } from './collections/BudgetCommitmentCollection.js';
export {
  canonicalRevision,
  computeRevisionHash,
  REVISION_HASH_VERSION,
  type RevisionHashInput,
} from './hash.js';
export { BUDGET_SUBJECT_TYPE, budgetRevisionKind } from './kinds.js';
export { Budget, type BudgetOptions } from './models/Budget.js';
export {
  BudgetCommitment,
  type BudgetCommitmentOptions,
} from './models/BudgetCommitment.js';
export { type BudgetWindow, isCalendarDate, windowFor } from './period.js';
export {
  APPROVE_BUDGET_PERMISSION,
  BUDGET_PERMISSION_DEFINITIONS,
  CHECK_BUDGETS_PERMISSION,
  ensureBudgetPermissionsRegistered,
  MANAGE_BUDGETS_PERMISSION,
  REQUEST_BUDGET_APPROVAL_PERMISSION,
} from './permissions.js';
export { BudgetActionError, resolveActionPrincipal } from './principal.js';
export {
  BudgetService,
  type BudgetServiceOptions,
  type DecideBudgetOptions,
} from './service.js';
export {
  type ApprovalState,
  BUDGET_INTERVALS,
  BUDGET_PERIOD_KINDS,
  BUDGET_STATUSES,
  type BudgetCommitmentInput,
  BudgetError,
  type BudgetErrorCode,
  type BudgetIdInput,
  type BudgetInterval,
  type BudgetNumbers,
  type BudgetPeriodKind,
  type BudgetPosition,
  type BudgetPositionInput,
  type BudgetStatus,
  type BudgetSubject,
  type BudgetTerms,
  type CreateBudgetInput,
  type DecideBudgetInput,
  type MaySpendInput,
  type MaySpendResult,
  type ReviseBudgetInput,
  SPEND_REASONS,
  type SpendReason,
} from './types.js';

ensureBudgetPermissionsRegistered();
