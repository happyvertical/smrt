/**
 * Collection for {@link Budget}. Reads are the generated `list`/`get`; every
 * write and the spend check are the service-backed actions below, published on
 * REST, MCP and the CLI alike (UI/API/MCP parity).
 *
 * Core applies a collection's `@smrt()` config to its item class as well, so
 * the CRUD verbs repeat the model's read-only surface exactly and only the
 * action names are added.
 *
 * @packageDocumentation
 */

import { method, SmrtCollection, smrt } from '@happyvertical/smrt-core';
import { Budget } from '../models/Budget.js';
import type { BudgetCommitment } from '../models/BudgetCommitment.js';
import type {
  BudgetCommitmentInput,
  BudgetIdInput,
  BudgetPosition,
  BudgetPositionInput,
  CreateBudgetInput,
  DecideBudgetInput,
  MaySpendInput,
  MaySpendResult,
  ReviseBudgetInput,
} from '../types.js';

/** Loaded lazily: the actions import the service, which imports this file. */
async function actions() {
  return await import('../actions.js');
}

/** Tenant-scoped reads of {@link Budget} plus the budget actions. */
@smrt({
  api: {
    include: [
      'list',
      'get',
      'createBudget',
      'reviseBudget',
      'closeBudget',
      'requestBudgetApproval',
      'decideBudget',
      'linkCommitment',
      'unlinkCommitment',
      'budgetPosition',
      'maySpend',
    ],
  },
  mcp: {
    include: [
      'list',
      'get',
      'createBudget',
      'reviseBudget',
      'closeBudget',
      'requestBudgetApproval',
      'decideBudget',
      'linkCommitment',
      'unlinkCommitment',
      'budgetPosition',
      'maySpend',
    ],
  },
  cli: {
    include: [
      'list',
      'get',
      'createBudget',
      'reviseBudget',
      'closeBudget',
      'requestBudgetApproval',
      'decideBudget',
      'linkCommitment',
      'unlinkCommitment',
      'budgetPosition',
      'maySpend',
    ],
  },
})
export class BudgetCollection extends SmrtCollection<Budget> {
  static readonly _itemClass = Budget;

  /** Create a draft budget (revision 1) for a subject. Needs `budgets.manage`. */
  @method({
    httpMethod: 'POST',
    path: 'createBudget',
    effect: 'write',
    idempotent: false,
    openWorld: false,
    description:
      'Create a draft budget for a subject: { subject: { type, id }, currency, plannedMinor, capMinor?, periodKind?, interval?, startsOn?, endsOn?, name?, notes? }. Amounts are integer minor units.',
  })
  async createBudget(options: CreateBudgetInput): Promise<Budget> {
    return (await actions()).createBudgetAction(this.options, options);
  }

  /**
   * Change a budget's terms. Any change to a term opens a new revision that
   * needs a new approval. Needs `budgets.manage`.
   */
  @method({
    httpMethod: 'POST',
    path: 'reviseBudget',
    effect: 'write',
    idempotent: false,
    openWorld: false,
    description:
      'Revise a budget: { budgetId, plannedMinor?, capMinor?, currency?, periodKind?, interval?, startsOn?, endsOn?, name?, notes? }. A term change makes a new revision that must be approved again.',
  })
  async reviseBudget(options: ReviseBudgetInput): Promise<Budget> {
    return (await actions()).reviseBudgetAction(this.options, options);
  }

  /** Close a budget for good. Needs `budgets.manage`. */
  @method({
    httpMethod: 'POST',
    path: 'closeBudget',
    effect: 'write',
    idempotent: true,
    openWorld: false,
    description: 'Close a budget permanently: { budgetId }.',
  })
  async closeBudget(options: BudgetIdInput): Promise<Budget> {
    return (await actions()).closeBudgetAction(this.options, options);
  }

  /**
   * Ask a person to approve the current revision. Agents may call this; they
   * can never decide. Needs `budgets.request`.
   */
  @method({
    httpMethod: 'POST',
    path: 'requestBudgetApproval',
    effect: 'write',
    idempotent: true,
    openWorld: false,
    description:
      'Request approval of the current budget revision: { budgetId }. A person must then approve it.',
  })
  async requestBudgetApproval(
    options: BudgetIdInput,
  ): Promise<{ budgetId: string; approvalRequestId: string; status: string }> {
    return (await actions()).requestBudgetApprovalAction(this.options, options);
  }

  /**
   * Approve or reject the current revision. People only. Needs
   * `budgets.approve`.
   */
  @method({
    httpMethod: 'POST',
    path: 'decideBudget',
    effect: 'write',
    idempotent: true,
    openWorld: false,
    description:
      "Approve or reject the current budget revision (people only, never agents): { budgetId, decision: 'approve' | 'reject', reason? }.",
  })
  async decideBudget(options: DecideBudgetInput): Promise<Budget> {
    return (await actions()).decideBudgetAction(this.options, options);
  }

  /** Count a purchase commitment against a budget. Needs `budgets.manage`. */
  @method({
    httpMethod: 'POST',
    path: 'linkCommitment',
    effect: 'write',
    idempotent: true,
    openWorld: false,
    description:
      'Count a purchase commitment against a budget: { budgetId, commitmentId, note? }. Same currency required.',
  })
  async linkCommitment(
    options: BudgetCommitmentInput,
  ): Promise<BudgetCommitment> {
    return (await actions()).linkCommitmentAction(this.options, options);
  }

  /** Stop counting a commitment against a budget. Needs `budgets.manage`. */
  @method({
    httpMethod: 'POST',
    path: 'unlinkCommitment',
    effect: 'write',
    idempotent: true,
    openWorld: false,
    description:
      'Stop counting a commitment against a budget: { budgetId, commitmentId }.',
  })
  async unlinkCommitment(
    options: BudgetCommitmentInput,
  ): Promise<{ removed: boolean }> {
    return (await actions()).unlinkCommitmentAction(this.options, options);
  }

  /** Planned, approved, committed, spent and remaining. Needs `budgets.check`. */
  @method({
    httpMethod: 'POST',
    path: 'budgetPosition',
    effect: 'read',
    idempotent: true,
    openWorld: false,
    description:
      'Report planned, approved, committed, spent and remaining minor units for a subject: { subject: { type, id } }.',
  })
  async budgetPosition(options: BudgetPositionInput): Promise<BudgetPosition> {
    return (await actions()).budgetPositionAction(this.options, options);
  }

  /**
   * The spend check: call before any paid action. Deny by default. Needs
   * `budgets.check`.
   */
  @method({
    httpMethod: 'POST',
    path: 'maySpend',
    effect: 'read',
    idempotent: true,
    openWorld: false,
    description:
      'Check whether a subject may spend: { subject: { type, id }, amountMinor, currency }. Returns { allowed, reason, ...numbers }. Denied unless an approved, current budget revision covers the amount. A check, not a reservation.',
  })
  async maySpend(options: MaySpendInput): Promise<MaySpendResult> {
    return (await actions()).maySpendAction(this.options, options);
  }
}
