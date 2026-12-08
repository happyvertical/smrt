/**
 * BudgetService: the write path and the spend check.
 *
 * Authority lives in the approvals ledger. A budget is spendable only while
 * its CURRENT revision hash equals the hash of a request that was approved by
 * a person and consumed. The hash is recomputed from the live row on every
 * check, so any edit that changes the amount, cap, currency, period, subject
 * or revision makes the old approval worthless, whether the edit came through
 * this service or around it.
 *
 * `maySpend` is a check, not a reservation: two callers can both be told yes
 * for the same remaining amount. Record a commitment (a purchase order linked
 * with `linkCommitment`) or an expense to make spend count.
 *
 * @packageDocumentation
 */

import {
  type ApprovalPrincipal,
  ApprovalRequestCollection,
  ApprovalService,
} from '@happyvertical/smrt-approvals';
import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { ExpenseCollection } from '@happyvertical/smrt-expenses';
import { getCurrentTenant, withTenant } from '@happyvertical/smrt-tenancy';
import { BudgetCollection } from './collections/BudgetCollection.js';
import { BudgetCommitmentCollection } from './collections/BudgetCommitmentCollection.js';
import { computeRevisionHash } from './hash.js';
import { BUDGET_SUBJECT_TYPE, budgetRevisionKind } from './kinds.js';
import type { Budget } from './models/Budget.js';
import type { BudgetCommitment } from './models/BudgetCommitment.js';
import { windowFor } from './period.js';
import {
  APPROVE_BUDGET_PERMISSION,
  CHECK_BUDGETS_PERMISSION,
  MANAGE_BUDGETS_PERMISSION,
  REQUEST_BUDGET_APPROVAL_PERMISSION,
} from './permissions.js';
import { normalizeTerms } from './terms.js';
import {
  type ApprovalState,
  BudgetError,
  type BudgetNumbers,
  type BudgetPosition,
  type BudgetSubject,
  type BudgetTerms,
  type CreateBudgetInput,
  type DecideBudgetInput,
  type MaySpendInput,
  type MaySpendResult,
  type ReviseBudgetInput,
  type SpendReason,
} from './types.js';

/** Options for {@link BudgetService}. */
export interface BudgetServiceOptions {
  /** Database every operation runs against; must support transactions. */
  db: DatabaseInterface;
  /** Clock override for deterministic tests. */
  now?: () => Date;
}

/** Decision input of {@link BudgetService.decide}. */
export type DecideBudgetOptions = Pick<
  DecideBudgetInput,
  'decision' | 'reason'
>;

const TERM_KEYS = [
  'currency',
  'plannedMinor',
  'capMinor',
  'periodKind',
  'interval',
  'startsOn',
  'endsOn',
] as const satisfies readonly (keyof BudgetTerms)[];

function isNonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function assertSubject(subject: BudgetSubject | undefined): BudgetSubject {
  if (
    !subject ||
    typeof subject !== 'object' ||
    !isNonEmpty(subject.type) ||
    !isNonEmpty(subject.id)
  ) {
    throw new BudgetError(
      'BUDGET_INVALID',
      'subject needs a qualified class name (type) and an id.',
    );
  }
  return { type: subject.type.trim(), id: subject.id.trim() };
}

/** The service behind every budget operation, in one tenant at a time. */
export class BudgetService {
  private readonly db: DatabaseInterface;
  private readonly clock: () => Date;
  private readonly approvals: ApprovalService;

  /** Bind the service to a database. */
  constructor(options: BudgetServiceOptions) {
    this.db = options.db;
    this.clock = options.now ?? (() => new Date());
    this.approvals = new ApprovalService({ db: options.db, now: this.clock });
  }

  // -------------------------------------------------------------------------
  // Plumbing
  // -------------------------------------------------------------------------

  private async inTenant<T>(
    principal: ApprovalPrincipal,
    fn: () => Promise<T>,
  ): Promise<T> {
    if (!principal?.tenantId || !principal.id) {
      throw new BudgetError(
        'BUDGET_PERMISSION',
        'A budget operation needs a principal with an id and a tenant.',
      );
    }
    const current = getCurrentTenant();
    if (current?.tenantId && current.tenantId !== principal.tenantId) {
      throw new BudgetError(
        'BUDGET_PERMISSION',
        'The principal belongs to a different tenant than the active context.',
      );
    }
    if (current?.tenantId === principal.tenantId) return await fn();
    return await withTenant(
      { tenantId: principal.tenantId, userId: principal.id },
      fn,
    );
  }

  private require(principal: ApprovalPrincipal, slug: string): void {
    if (!principal.can(slug)) {
      throw new BudgetError(
        'BUDGET_PERMISSION',
        `This operation needs the ${slug} permission.`,
      );
    }
  }

  private async budgets(): Promise<BudgetCollection> {
    return await BudgetCollection.create({ db: this.db });
  }

  private async load(
    principal: ApprovalPrincipal,
    budgetId: string,
  ): Promise<Budget> {
    const budgets = await this.budgets();
    const budget = isNonEmpty(budgetId)
      ? await budgets.get({ id: budgetId }, { cache: false })
      : null;
    if (!budget || budget.tenantId !== principal.tenantId) {
      throw new BudgetError(
        'BUDGET_NOT_FOUND',
        `Budget ${budgetId} not found.`,
      );
    }
    return budget;
  }

  private async findBySubject(
    principal: ApprovalPrincipal,
    subject: BudgetSubject,
  ): Promise<Budget | null> {
    const budgets = await this.budgets();
    const found = await budgets.get(
      { metaType: subject.type, metaId: subject.id },
      { cache: false },
    );
    return found && found.tenantId === principal.tenantId ? found : null;
  }

  private hashOf(budget: Budget): Promise<string> {
    return computeRevisionHash({
      tenantId: budget.tenantId,
      budgetId: String(budget.id),
      revision: budget.revision,
      metaType: budget.metaType,
      metaId: budget.metaId,
      currency: budget.currency,
      plannedMinor: budget.plannedMinor,
      capMinor: budget.capMinor,
      periodKind: budget.periodKind,
      interval: budget.interval,
      startsOn: budget.startsOn,
      endsOn: budget.endsOn,
    });
  }

  /** What the approvals ledger says about the budget's current revision. */
  private async approvalStateOf(
    budget: Budget,
    hash: string,
  ): Promise<ApprovalState> {
    if (!budget.approvalRequestId) return 'none';
    const requests = await ApprovalRequestCollection.create({ db: this.db });
    const request = await requests.get(
      { id: budget.approvalRequestId },
      { cache: false },
    );
    if (
      !request ||
      request.tenantId !== budget.tenantId ||
      request.kind !== budgetRevisionKind.key ||
      request.subjectType !== BUDGET_SUBJECT_TYPE ||
      request.subjectId !== budget.id
    ) {
      return 'invalid';
    }
    if (request.subjectRevisionHash !== hash) return 'stale';
    if (request.status === 'approved') {
      return request.isConsumed() ? 'approved' : 'pending';
    }
    if (request.status === 'pending') return 'pending';
    if (request.status === 'rejected' || request.status === 'changes_requested')
      return 'rejected';
    return 'none';
  }

  private today(): string {
    return this.clock().toISOString().slice(0, 10);
  }

  // -------------------------------------------------------------------------
  // Writes
  // -------------------------------------------------------------------------

  /** Create a draft budget (revision 1) for a subject. One per subject. */
  async createBudget(
    principal: ApprovalPrincipal,
    input: CreateBudgetInput,
  ): Promise<Budget> {
    this.require(principal, MANAGE_BUDGETS_PERMISSION);
    const subject = assertSubject(input?.subject);
    return await this.inTenant(principal, async () => {
      if (await this.findBySubject(principal, subject)) {
        throw new BudgetError(
          'BUDGET_EXISTS',
          'This subject already has a budget; revise it instead.',
        );
      }
      const terms = normalizeTerms({
        currency: input.currency,
        plannedMinor: input.plannedMinor,
        capMinor: input.capMinor ?? 0,
        periodKind: input.periodKind ?? 'one_off',
        interval: input.interval ?? '',
        startsOn: input.startsOn ?? '',
        endsOn: input.endsOn ?? '',
      });
      const budgets = await this.budgets();
      const budget = await budgets.create({
        ...terms,
        tenantId: principal.tenantId,
        metaType: subject.type,
        metaId: subject.id,
        name: input.name ?? '',
        notes: input.notes ?? '',
        revision: 1,
        status: 'draft',
      });
      return budget;
    });
  }

  /**
   * Change a budget's terms. A change to any term opens a NEW revision (the
   * revision number goes up, the status returns to `draft`, and the old
   * approval no longer matches). Name and notes alone change nothing else.
   */
  async reviseBudget(
    principal: ApprovalPrincipal,
    input: ReviseBudgetInput,
  ): Promise<Budget> {
    this.require(principal, MANAGE_BUDGETS_PERMISSION);
    return await this.inTenant(principal, async () => {
      const budget = await this.load(principal, input?.budgetId);
      if (budget.status === 'closed') {
        throw new BudgetError('BUDGET_CLOSED', 'A closed budget is final.');
      }
      let changed = false;
      for (const key of TERM_KEYS) {
        const next = input[key];
        if (next !== undefined && next !== budget[key]) {
          (budget as unknown as Record<string, unknown>)[key] = next;
          changed = true;
        }
      }
      if (changed) {
        budget.assertTerms();
        budget.revision += 1;
        budget.status = 'draft';
        budget.approvalRequestId = null;
        budget.approvedAt = null;
      }
      if (input.name !== undefined) budget.name = input.name;
      if (input.notes !== undefined) budget.notes = input.notes;
      await budget.save();
      return budget;
    });
  }

  /** Close a budget for good; every later spend check is denied. */
  async closeBudget(
    principal: ApprovalPrincipal,
    budgetId: string,
  ): Promise<Budget> {
    this.require(principal, MANAGE_BUDGETS_PERMISSION);
    return await this.inTenant(principal, async () => {
      const budget = await this.load(principal, budgetId);
      if (budget.status !== 'closed') {
        budget.status = 'closed';
        await budget.save();
      }
      return budget;
    });
  }

  /** Count a purchase commitment against a budget (same tenant and currency). */
  async linkCommitment(
    principal: ApprovalPrincipal,
    input: { budgetId: string; commitmentId: string; note?: string },
  ): Promise<BudgetCommitment> {
    this.require(principal, MANAGE_BUDGETS_PERMISSION);
    return await this.inTenant(principal, async () => {
      const budget = await this.load(principal, input?.budgetId);
      if (budget.status === 'closed') {
        throw new BudgetError('BUDGET_CLOSED', 'A closed budget is final.');
      }
      if (!isNonEmpty(input.commitmentId)) {
        throw new BudgetError('BUDGET_INVALID', 'commitmentId is required.');
      }
      const expenses = await ExpenseCollection.create({ db: this.db });
      let currency: string;
      try {
        currency = (await expenses.commitmentPosition(input.commitmentId))
          .currency;
      } catch (error) {
        throw new BudgetError(
          'BUDGET_COMMITMENT',
          error instanceof Error ? error.message : 'Commitment not found.',
        );
      }
      if (currency !== budget.currency) {
        throw new BudgetError(
          'BUDGET_COMMITMENT',
          `The commitment is in ${currency}, the budget in ${budget.currency}.`,
        );
      }
      const links = await BudgetCommitmentCollection.create({ db: this.db });
      const existing = await links.get(
        { budgetId: String(budget.id), commitmentId: input.commitmentId },
        { cache: false },
      );
      if (existing) return existing;
      const link = await links.create({
        tenantId: principal.tenantId,
        budgetId: String(budget.id),
        commitmentId: input.commitmentId,
        note: input.note ?? '',
      });
      await link.save();
      return link;
    });
  }

  /** Stop counting a commitment against a budget. Returns whether a link existed. */
  async unlinkCommitment(
    principal: ApprovalPrincipal,
    input: { budgetId: string; commitmentId: string },
  ): Promise<{ removed: boolean }> {
    this.require(principal, MANAGE_BUDGETS_PERMISSION);
    return await this.inTenant(principal, async () => {
      const budget = await this.load(principal, input?.budgetId);
      const links = await BudgetCommitmentCollection.create({ db: this.db });
      const existing = await links.get(
        { budgetId: String(budget.id), commitmentId: input.commitmentId },
        { cache: false },
      );
      if (!existing || existing.tenantId !== principal.tenantId) {
        return { removed: false };
      }
      await existing.delete();
      return { removed: true };
    });
  }

  // -------------------------------------------------------------------------
  // Approval
  // -------------------------------------------------------------------------

  /**
   * Ask for the current revision to be approved. Any principal with
   * `budgets.request` may ask, agents included; only a person can decide.
   * Idempotent per revision hash.
   */
  async requestApproval(
    principal: ApprovalPrincipal,
    budgetId: string,
  ): Promise<{ budget: Budget; approvalRequestId: string }> {
    if (
      !principal.can(REQUEST_BUDGET_APPROVAL_PERMISSION) &&
      !principal.can(MANAGE_BUDGETS_PERMISSION)
    ) {
      this.require(principal, REQUEST_BUDGET_APPROVAL_PERMISSION);
    }
    return await this.inTenant(principal, async () => {
      const budget = await this.load(principal, budgetId);
      if (budget.status === 'closed') {
        throw new BudgetError('BUDGET_CLOSED', 'A closed budget is final.');
      }
      const hash = await this.hashOf(budget);
      if ((await this.approvalStateOf(budget, hash)) === 'approved') {
        throw new BudgetError(
          'BUDGET_STATE',
          'This revision is already approved; revise the budget to change it.',
        );
      }
      const result = await this.approvals.requestApproval(principal, {
        kind: budgetRevisionKind,
        subjectId: String(budget.id),
        subjectRevisionHash: hash,
        requestKey: `budget:${budget.id}:${hash}`,
        summary: `Budget revision ${budget.revision}: ${budget.plannedMinor} ${budget.currency} minor units`,
      });
      if (!result.request) {
        throw new BudgetError(
          'BUDGET_APPROVAL_REFUSED',
          result.refusal?.detail ?? 'The approval request was refused.',
        );
      }
      budget.approvalRequestId = String(result.request.id);
      budget.status =
        result.request.status === 'rejected' ||
        result.request.status === 'changes_requested'
          ? 'rejected'
          : 'pending_approval';
      await budget.save();
      return { budget, approvalRequestId: String(budget.approvalRequestId) };
    });
  }

  /**
   * Approve or reject the current revision. People only: a principal that is
   * not `human` is refused here and again by the approvals service. When the
   * decision completes the quorum the approval is consumed (single use) and
   * the budget becomes `approved`. Safe to repeat after a partial failure.
   */
  async decide(
    principal: ApprovalPrincipal,
    budgetId: string,
    input: DecideBudgetOptions,
  ): Promise<Budget> {
    if (principal.type !== 'human') {
      throw new BudgetError(
        'BUDGET_NOT_HUMAN',
        'Only a person can approve or reject a budget.',
      );
    }
    this.require(principal, APPROVE_BUDGET_PERMISSION);
    return await this.inTenant(principal, async () => {
      const budget = await this.load(principal, budgetId);
      if (budget.status === 'closed') {
        throw new BudgetError('BUDGET_CLOSED', 'A closed budget is final.');
      }
      const hash = await this.hashOf(budget);
      const request = budget.approvalRequestId
        ? await this.approvals.getRequest(principal, budget.approvalRequestId)
        : null;
      if (!request) {
        throw new BudgetError(
          'BUDGET_STATE',
          'No approval has been requested for this revision.',
        );
      }
      if (request.subjectRevisionHash !== hash) {
        throw new BudgetError(
          'BUDGET_STATE',
          'The approval request is for an older revision; request approval again.',
        );
      }
      if (request.status === 'pending') {
        const result = await this.approvals.decide(
          principal,
          String(request.id),
          {
            decision: input.decision === 'approve' ? 'approve' : 'reject',
            reason: input.reason,
            expectedSubjectRevisionHash: hash,
          },
        );
        if (result.outcome === 'refused' || !result.request) {
          throw new BudgetError(
            'BUDGET_APPROVAL_REFUSED',
            result.refusal?.detail ?? 'The decision was refused.',
          );
        }
        if (result.request.status === 'rejected') {
          budget.status = 'rejected';
          await budget.save();
          return budget;
        }
        if (result.request.status !== 'approved') return budget;
      } else if (request.status !== 'approved') {
        throw new BudgetError(
          'BUDGET_STATE',
          `The approval request is ${request.status}; request approval again.`,
        );
      } else if (input.decision !== 'approve') {
        throw new BudgetError(
          'BUDGET_STATE',
          'The request is already approved.',
        );
      }
      return await this.finalize(principal, budget, String(request.id), hash);
    });
  }

  /** Consume an approved request once and project the result onto the budget. */
  private async finalize(
    principal: ApprovalPrincipal,
    budget: Budget,
    requestId: string,
    hash: string,
  ): Promise<Budget> {
    const consumed = await this.approvals.consume(principal, requestId, hash);
    if (
      consumed.outcome === 'refused' &&
      consumed.refusal?.reason !== 'already_consumed'
    ) {
      throw new BudgetError(
        'BUDGET_APPROVAL_REFUSED',
        consumed.refusal?.detail ?? 'The approval could not be used.',
      );
    }
    const fresh = await this.load(principal, String(budget.id));
    if ((await this.hashOf(fresh)) !== hash) {
      throw new BudgetError(
        'BUDGET_STATE',
        'The budget changed while it was being approved.',
      );
    }
    fresh.status = 'approved';
    fresh.approvedAt = this.clock();
    await fresh.save();
    return fresh;
  }

  // -------------------------------------------------------------------------
  // Reads
  // -------------------------------------------------------------------------

  /** The budget of a subject, or `null`. */
  async getBudget(
    principal: ApprovalPrincipal,
    subject: BudgetSubject,
  ): Promise<Budget | null> {
    this.require(principal, CHECK_BUDGETS_PERMISSION);
    const checked = assertSubject(subject);
    return await this.inTenant(principal, () =>
      this.findBySubject(principal, checked),
    );
  }

  private async numbersFor(
    budget: Budget,
    approval: ApprovalState,
  ): Promise<{ numbers: BudgetNumbers; skipped: string[]; inPeriod: boolean }> {
    const window = windowFor(budget, this.today());
    const expenses = await ExpenseCollection.create({ db: this.db });
    const costObject = {
      costObjectType: budget.metaType,
      costObjectId: budget.metaId,
      currency: budget.currency,
    };
    const reviewStatuses = ['reviewed', 'unreviewed'] as const;
    const sum = async (extra: Record<string, unknown>) =>
      (
        await expenses.totalsByCurrency({
          where: { ...costObject, ...extra },
          reviewStatuses,
        })
      )[budget.currency]?.amount ?? 0;
    const lifetimeSpent = await sum({});
    const spent =
      window.from || window.to
        ? await sum({
            ...(window.from ? { 'incurredOn >=': window.from } : {}),
            ...(window.to ? { 'incurredOn <=': window.to } : {}),
          })
        : lifetimeSpent;

    // Open commitments: explicit links plus any commitment an expense of this
    // cost object already draws on. `open` (committed - drawn) is used so the
    // drawn part is not counted again as spent.
    const links = await BudgetCommitmentCollection.create({ db: this.db });
    const ids = new Set<string>(
      (
        await links.list({
          where: { budgetId: String(budget.id) },
          limit: 1000,
        })
      )
        .filter((link) => link.tenantId === budget.tenantId)
        .map((link) => link.commitmentId),
    );
    for (const expense of await expenses.forCostObject(
      budget.metaType,
      budget.metaId,
    )) {
      if (
        expense.commitmentId &&
        expense.reviewStatus !== 'rejected' &&
        !expense.duplicateOfId
      ) {
        ids.add(expense.commitmentId);
      }
    }
    let committed = 0;
    const skipped: string[] = [];
    for (const id of [...ids].sort()) {
      try {
        const position = await expenses.commitmentPosition(id);
        if (position.currency === budget.currency) committed += position.open;
        else skipped.push(id);
      } catch {
        skipped.push(id);
      }
    }
    const approvedMinor = approval === 'approved' ? budget.plannedMinor : 0;
    return {
      inPeriod: window.inPeriod,
      skipped,
      numbers: {
        currency: budget.currency,
        plannedMinor: budget.plannedMinor,
        capMinor: budget.capMinor,
        approvedMinor,
        committedMinor: committed,
        spentMinor: spent,
        remainingMinor: approvedMinor - committed - spent,
        lifetimeUsedMinor: committed + lifetimeSpent,
        periodFrom: window.from,
        periodTo: window.to,
      },
    };
  }

  /**
   * Planned, approved, committed, spent and remaining for a subject's budget.
   *
   * `remaining = approved - committed - spent`, where `approved` is the
   * planned amount of the current revision once the ledger backs it (else 0),
   * `committed` is the open part of linked commitments, and `spent` is the
   * actual expense total inside the current period window.
   */
  async position(
    principal: ApprovalPrincipal,
    subject: BudgetSubject,
  ): Promise<BudgetPosition> {
    this.require(principal, CHECK_BUDGETS_PERMISSION);
    const checked = assertSubject(subject);
    return await this.inTenant(principal, async () => {
      const budget = await this.findBySubject(principal, checked);
      if (!budget) {
        throw new BudgetError(
          'BUDGET_NOT_FOUND',
          'No budget for this subject.',
        );
      }
      const approval = await this.approvalStateOf(
        budget,
        await this.hashOf(budget),
      );
      const { numbers, skipped } = await this.numbersFor(budget, approval);
      return {
        ...numbers,
        budgetId: String(budget.id),
        revision: budget.revision,
        status: budget.status,
        approval,
        skippedCommitmentIds: skipped,
      };
    });
  }

  /**
   * May this subject spend `amountMinor` now? Deny by default: allowed only
   * when an APPROVED, current revision exists in the same currency, today is
   * inside its period, and the amount fits both the lifetime cap and the
   * remaining amount. Denials carry a stable `reason`; checks run in this
   * order: invalid input, no budget, closed, not approved / stale / invalid
   * approval, currency, period, cap, remaining.
   */
  async maySpend(
    principal: ApprovalPrincipal,
    input: MaySpendInput,
  ): Promise<MaySpendResult> {
    this.require(principal, CHECK_BUDGETS_PERMISSION);
    const amount = input?.amountMinor;
    const deny = (
      reason: SpendReason,
      detail: string,
      extra: Partial<MaySpendResult> = {},
    ): MaySpendResult => ({
      allowed: false,
      reason,
      detail,
      amountMinor: typeof amount === 'number' ? amount : 0,
      ...extra,
    });
    let subject: BudgetSubject;
    try {
      subject = assertSubject(input?.subject);
    } catch {
      return deny('invalid_request', 'subject needs a type and an id.');
    }
    if (typeof amount !== 'number' || !Number.isSafeInteger(amount)) {
      return deny(
        'invalid_request',
        'amountMinor must be an integer number of minor units.',
      );
    }
    if (amount <= 0) {
      return deny('non_positive_amount', 'amountMinor must be at least 1.');
    }
    const currency = String(input.currency ?? '')
      .trim()
      .toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) {
      return deny('invalid_request', 'currency must be an ISO 4217 code.');
    }
    return await this.inTenant(principal, async () => {
      const budget = await this.findBySubject(principal, subject);
      if (!budget) {
        return deny('no_budget', 'This subject has no budget.');
      }
      const known = {
        budgetId: String(budget.id),
        revision: budget.revision,
      };
      const hash = await this.hashOf(budget);
      const approval = await this.approvalStateOf(budget, hash);
      const { numbers, inPeriod, skipped } = await this.numbersFor(
        budget,
        approval,
      );
      const denied = (reason: SpendReason, detail: string) =>
        deny(reason, detail, { ...known, ...numbers });
      if (budget.status === 'closed') {
        return denied('budget_closed', 'The budget is closed.');
      }
      if (approval === 'stale') {
        return denied(
          'stale_revision',
          'The budget changed after it was approved; it needs a new approval.',
        );
      }
      if (approval === 'invalid') {
        return denied(
          'approval_invalid',
          'The approval record for this budget is missing or does not match.',
        );
      }
      if (approval !== 'approved') {
        return denied(
          'budget_not_approved',
          'The current budget revision has not been approved by a person.',
        );
      }
      if (currency !== budget.currency) {
        return denied(
          'currency_mismatch',
          `The budget is in ${budget.currency}, the spend in ${currency}.`,
        );
      }
      if (!inPeriod) {
        return denied('outside_period', 'Today is outside the budget period.');
      }
      if (skipped.length > 0) {
        return denied(
          'commitment_uncounted',
          'A linked commitment could not be counted (other currency or unreadable), so the remaining amount is unknown.',
        );
      }
      if (
        numbers.capMinor > 0 &&
        numbers.lifetimeUsedMinor + amount > numbers.capMinor
      ) {
        return denied(
          'cap_exceeded',
          'The spend would take total committed and spent past the budget cap.',
        );
      }
      if (amount > numbers.remainingMinor) {
        return denied(
          'over_remaining',
          'The spend is larger than the remaining approved amount.',
        );
      }
      return {
        allowed: true,
        reason: 'ok',
        detail: 'The spend fits the approved budget.',
        amountMinor: amount,
        ...known,
        ...numbers,
      };
    });
  }
}
