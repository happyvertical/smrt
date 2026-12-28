/**
 * Behaviour suite for budgets on in-memory SQLite: deny-by-default, approvals
 * bound to an exact revision and amount, people-only approval, positions,
 * currency, periods, cap, tenancy and every spend-check reason.
 */

import { randomUUID } from 'node:crypto';
import { getTestDatabase } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { ExpenseCollection } from '@happyvertical/smrt-expenses';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { BudgetCollection } from '../collections/BudgetCollection.js';
import { BudgetError, type SpendReason } from '../index.js';
import type { Budget } from '../models/Budget.js';
import { approvedBudget, createWorld, type World } from './helpers/world.js';

describe('budgets (SQLite)', () => {
  let db: DatabaseInterface;
  let w: World;

  beforeAll(async () => {
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    enableTenancy();
  });

  afterAll(async () => {
    disableTenancy();
    await (db as { close?: () => Promise<void> }).close?.();
  });

  beforeEach(async () => {
    w = await createWorld(db);
  });

  const spend = (amountMinor: number, currency = 'USD', who = w.agent) =>
    w.service.maySpend(who, { subject: w.subject, amountMinor, currency });

  async function expectReason(
    amountMinor: number,
    reason: SpendReason,
    currency = 'USD',
  ) {
    const result = await spend(amountMinor, currency);
    expect(result.reason).toBe(reason);
    expect(result.allowed).toBe(reason === 'ok');
    return result;
  }

  /** Write to the stored row directly, around the service. */
  async function tamper(id: string, change: (budget: Budget) => void) {
    await w.inTenant(async () => {
      const stored = await (await BudgetCollection.create({ db })).get(
        { id },
        { cache: false },
      );
      if (!stored) throw new Error('budget not found');
      change(stored);
      await stored.save();
    });
  }

  async function expectCode(promise: Promise<unknown>, code: string) {
    await expect(promise).rejects.toBeInstanceOf(BudgetError);
    await expect(promise).rejects.toMatchObject({ code });
  }

  describe('deny by default', () => {
    it('denies when no budget exists', async () => {
      const result = await expectReason(1, 'no_budget');
      expect(result.budgetId).toBeUndefined();
    });

    it('denies a draft budget and a budget pending approval', async () => {
      const budget = await w.service.createBudget(w.manager, {
        subject: w.subject,
        currency: 'USD',
        plannedMinor: 50_000,
      });
      const draft = await expectReason(100, 'budget_not_approved');
      expect(draft.approvedMinor).toBe(0);
      expect(draft.remainingMinor).toBe(0);
      await w.service.requestApproval(w.agent, String(budget.id));
      await expectReason(100, 'budget_not_approved');
    });

    it('is not fooled by a status written around the service', async () => {
      const budget = await w.service.createBudget(w.manager, {
        subject: w.subject,
        currency: 'USD',
        plannedMinor: 50_000,
      });
      await tamper(String(budget.id), (stored) => {
        stored.status = 'approved';
      });
      await expectReason(100, 'budget_not_approved');
    });

    it('denies a rejected budget', async () => {
      const budget = await w.service.createBudget(w.manager, {
        subject: w.subject,
        currency: 'USD',
        plannedMinor: 50_000,
      });
      await w.service.requestApproval(w.agent, String(budget.id));
      const rejected = await w.service.decide(w.approver, String(budget.id), {
        decision: 'reject',
        reason: 'too much',
      });
      expect(rejected.status).toBe('rejected');
      await expectReason(100, 'budget_not_approved');
    });

    it('rejects non-positive and fractional amounts', async () => {
      await approvedBudget(w);
      await expectReason(0, 'non_positive_amount');
      await expectReason(-5, 'non_positive_amount');
      expect((await spend(10.5)).reason).toBe('invalid_request');
      expect((await spend(100, 'usd$')).reason).toBe('invalid_request');
    });
  });

  describe('approval is bound to the exact revision and amount', () => {
    it('allows spend once a person approves, and consumes the approval once', async () => {
      const { id } = await approvedBudget(w);
      const ok = await expectReason(40_000, 'ok');
      expect(ok).toMatchObject({
        plannedMinor: 100_000,
        approvedMinor: 100_000,
        remainingMinor: 100_000,
        revision: 1,
        budgetId: id,
      });
      // The consumed approval cannot be finalized again as a fresh approval.
      await expectCode(
        w.service.decide(w.approver, id, { decision: 'reject', reason: 'x' }),
        'BUDGET_STATE',
      );
    });

    it('a new amount is a new revision that needs a new approval', async () => {
      const { id } = await approvedBudget(w);
      const revised = await w.service.reviseBudget(w.manager, {
        budgetId: id,
        plannedMinor: 900_000,
      });
      expect(revised.revision).toBe(2);
      expect(revised.status).toBe('draft');
      // The approval of revision 1 does not authorize revision 2.
      const denied = await expectReason(1, 'budget_not_approved');
      expect(denied.revision).toBe(2);
      await w.service.requestApproval(w.agent, id);
      await w.service.decide(w.approver, id, { decision: 'approve' });
      const ok = await expectReason(500_000, 'ok');
      expect(ok.revision).toBe(2);
      expect(ok.approvedMinor).toBe(900_000);
    });

    it('denies as stale when the amount is edited around the service', async () => {
      const { id } = await approvedBudget(w);
      await expectReason(1, 'ok');
      await tamper(id, (stored) => {
        stored.plannedMinor = 10_000_000;
      });
      await expectReason(1, 'stale_revision');
    });

    it('denies as stale when the cap or period is edited around the service', async () => {
      const { id } = await approvedBudget(w);
      await tamper(id, (stored) => {
        stored.capMinor = 200_000;
      });
      await expectReason(1, 'stale_revision');
    });

    it('refuses to decide a request made for an older amount', async () => {
      const budget = await w.service.createBudget(w.manager, {
        subject: w.subject,
        currency: 'USD',
        plannedMinor: 100_000,
      });
      const id = String(budget.id);
      await w.service.requestApproval(w.agent, id);
      await tamper(id, (stored) => {
        stored.plannedMinor = 999_999;
      });
      await expectCode(
        w.service.decide(w.approver, id, { decision: 'approve' }),
        'BUDGET_STATE',
      );
      await expectReason(1, 'stale_revision');
    });

    it('renaming a budget does not need a new approval', async () => {
      const { id } = await approvedBudget(w);
      const renamed = await w.service.reviseBudget(w.manager, {
        budgetId: id,
        name: 'Launch',
      });
      expect(renamed.revision).toBe(1);
      await expectReason(1, 'ok');
    });

    it('requesting twice for one revision is idempotent', async () => {
      const budget = await w.service.createBudget(w.manager, {
        subject: w.subject,
        currency: 'USD',
        plannedMinor: 100_000,
      });
      const first = await w.service.requestApproval(w.agent, String(budget.id));
      const second = await w.service.requestApproval(
        w.agent,
        String(budget.id),
      );
      expect(second.approvalRequestId).toBe(first.approvalRequestId);
    });

    it('repairs an approval whose projection write was lost', async () => {
      const { id } = await approvedBudget(w);
      await tamper(id, (stored) => {
        stored.status = 'pending_approval';
      });
      // The ledger already backs the revision, so spend is allowed ...
      await expectReason(1, 'ok');
      // ... and approving again only re-projects, it does not need a second approval.
      const repaired = await w.service.decide(w.approver, id, {
        decision: 'approve',
      });
      expect(repaired.status).toBe('approved');
    });
  });

  describe('only a person approves', () => {
    it('refuses an agent even when it holds the approve permission', async () => {
      const budget = await w.service.createBudget(w.manager, {
        subject: w.subject,
        currency: 'USD',
        plannedMinor: 100_000,
      });
      await w.service.requestApproval(w.agent, String(budget.id));
      await expectCode(
        w.service.decide(w.agent, String(budget.id), { decision: 'approve' }),
        'BUDGET_NOT_HUMAN',
      );
      const service = w.principal('service', ['budgets.approve']);
      await expectCode(
        w.service.decide(service, String(budget.id), { decision: 'approve' }),
        'BUDGET_NOT_HUMAN',
      );
      await expectReason(1, 'budget_not_approved');
    });

    it('refuses a person without the approve permission', async () => {
      const budget = await w.service.createBudget(w.manager, {
        subject: w.subject,
        currency: 'USD',
        plannedMinor: 100_000,
      });
      await w.service.requestApproval(w.agent, String(budget.id));
      await expectCode(
        w.service.decide(w.manager, String(budget.id), {
          decision: 'approve',
        }),
        'BUDGET_PERMISSION',
      );
    });

    it('does not let the requester approve their own request', async () => {
      const both = w.principal('human', [
        'budgets.manage',
        'budgets.request',
        'budgets.approve',
        'budgets.check',
      ]);
      const budget = await w.service.createBudget(both, {
        subject: w.subject,
        currency: 'USD',
        plannedMinor: 100_000,
      });
      await w.service.requestApproval(both, String(budget.id));
      await expectCode(
        w.service.decide(both, String(budget.id), { decision: 'approve' }),
        'BUDGET_APPROVAL_REFUSED',
      );
    });

    it('lets an agent ask for approval but not manage without the permission', async () => {
      const budget = await w.service.createBudget(w.manager, {
        subject: w.subject,
        currency: 'USD',
        plannedMinor: 100_000,
      });
      const asker = w.principal('agent', ['budgets.request']);
      await expect(
        w.service.requestApproval(asker, String(budget.id)),
      ).resolves.toBeTruthy();
      await expectCode(
        w.service.reviseBudget(asker, {
          budgetId: String(budget.id),
          plannedMinor: 1,
        }),
        'BUDGET_PERMISSION',
      );
      const nobody = w.principal('agent', []);
      await expectCode(
        w.service.requestApproval(nobody, String(budget.id)),
        'BUDGET_PERMISSION',
      );
    });
  });

  describe('remaining = approved - committed - spent', () => {
    it('subtracts open commitments and actual spend', async () => {
      await approvedBudget(w);
      const { id: poId } = await w.commitment(30_000);
      await w.inTenant(async () => {
        const budgetId = (await w.service.position(w.agent, w.subject))
          .budgetId;
        await w.service.linkCommitment(w.manager, {
          budgetId,
          commitmentId: poId,
        });
        // 20,000 reviewed, not tied to a commitment.
        const plain = await w.expense({ amount: 20_000 });
        await (plain as never as { review(i: unknown): Promise<void> }).review({
          reviewerProfileId: randomUUID(),
        });
        // 10,000 reviewed, drawing the 30,000 commitment down to 20,000 open.
        const drawn = await w.expense({ amount: 10_000, commitmentId: poId });
        await (drawn as never as { review(i: unknown): Promise<void> }).review({
          reviewerProfileId: randomUUID(),
        });
        // Rejected spend never counts.
        const rejected = await w.expense({ amount: 99_000 });
        await (
          rejected as never as { reject(i: unknown): Promise<void> }
        ).reject({ reviewerProfileId: randomUUID(), reason: 'no' });
        // Unreviewed spend counts (conservative).
        await w.expense({ amount: 5_000 });
      });
      const position = await w.service.position(w.agent, w.subject);
      expect(position).toMatchObject({
        approvedMinor: 100_000,
        committedMinor: 20_000,
        spentMinor: 35_000,
        remainingMinor: 45_000,
        approval: 'approved',
      });
      await expectReason(45_000, 'ok');
      const over = await expectReason(45_001, 'over_remaining');
      expect(over.remainingMinor).toBe(45_000);
    });

    it('reports an unapproved budget as zero approved', async () => {
      await w.service.createBudget(w.manager, {
        subject: w.subject,
        currency: 'USD',
        plannedMinor: 70_000,
      });
      const position = await w.service.position(w.agent, w.subject);
      expect(position).toMatchObject({
        plannedMinor: 70_000,
        approvedMinor: 0,
        remainingMinor: 0,
        approval: 'none',
      });
    });

    it('ignores spend in other currencies and other subjects', async () => {
      await approvedBudget(w);
      await w.inTenant(async () => {
        await w.expense({ amount: 7_000, currency: 'CAD' });
        await w.expense({ amount: 8_000, costObjectId: randomUUID() });
      });
      const position = await w.service.position(w.agent, w.subject);
      expect(position.spentMinor).toBe(0);
    });
  });

  describe('currency', () => {
    it('denies a spend in another currency', async () => {
      await approvedBudget(w);
      const result = await expectReason(100, 'currency_mismatch', 'CAD');
      expect(result.currency).toBe('USD');
    });

    it('refuses to link a commitment in another currency', async () => {
      const { id } = await approvedBudget(w);
      const po = await w.inTenant(() => w.commitment(1_000, 'CAD'));
      await expectCode(
        w.service.linkCommitment(w.manager, {
          budgetId: id,
          commitmentId: po.id,
        }),
        'BUDGET_COMMITMENT',
      );
    });
  });

  describe('period and cap', () => {
    it('denies outside a one-off window', async () => {
      await approvedBudget(w, { startsOn: '2026-11-01', endsOn: '2026-11-30' });
      await expectReason(100, 'outside_period');
      w.clock.advanceDays(35); // 2026-11-05
      await expectReason(100, 'ok');
      w.clock.advanceDays(30); // 2026-12-05
      await expectReason(100, 'outside_period');
    });

    it('resets a recurring budget each interval but keeps the lifetime cap', async () => {
      await approvedBudget(w, {
        plannedMinor: 10_000,
        capMinor: 15_000,
        periodKind: 'recurring',
        interval: 'month',
        startsOn: '2026-10-01',
      });
      await w.inTenant(() =>
        w.expense({ amount: 8_000, incurredOn: '2026-10-05' }),
      );
      let position = await w.service.position(w.agent, w.subject);
      expect(position).toMatchObject({
        periodFrom: '2026-10-01',
        periodTo: '2026-10-31',
        spentMinor: 8_000,
        remainingMinor: 2_000,
      });
      await expectReason(2_001, 'over_remaining');
      w.clock.advanceDays(35); // 2026-11-05: a fresh month
      position = await w.service.position(w.agent, w.subject);
      expect(position).toMatchObject({
        periodFrom: '2026-11-01',
        periodTo: '2026-11-30',
        spentMinor: 0,
        remainingMinor: 10_000,
        lifetimeUsedMinor: 8_000,
      });
      await expectReason(7_001, 'cap_exceeded');
      await expectReason(7_000, 'ok');
    });

    it('checks the cap before the remaining amount on a one-off budget', async () => {
      await approvedBudget(w, { plannedMinor: 100_000, capMinor: 120_000 });
      await expectReason(100_001, 'over_remaining');
      await expectReason(120_001, 'cap_exceeded');
      await expectReason(100_000, 'ok');
    });

    it('refuses a cap below the plan and a malformed period', async () => {
      await expectCode(
        w.service.createBudget(w.manager, {
          subject: w.subject,
          currency: 'USD',
          plannedMinor: 100,
          capMinor: 50,
        }),
        'BUDGET_INVALID',
      );
      await expectCode(
        w.service.createBudget(w.manager, {
          subject: w.subject,
          currency: 'USD',
          plannedMinor: 100,
          periodKind: 'recurring',
        }),
        'BUDGET_INVALID',
      );
      await expectCode(
        w.service.createBudget(w.manager, {
          subject: w.subject,
          currency: 'USD',
          plannedMinor: 10.5,
        }),
        'BUDGET_INVALID',
      );
    });
  });

  describe('lifecycle and tenancy', () => {
    it('allows one budget per subject', async () => {
      await w.service.createBudget(w.manager, {
        subject: w.subject,
        currency: 'USD',
        plannedMinor: 100,
      });
      await expectCode(
        w.service.createBudget(w.manager, {
          subject: w.subject,
          currency: 'USD',
          plannedMinor: 200,
        }),
        'BUDGET_EXISTS',
      );
    });

    it('denies and freezes a closed budget', async () => {
      const { id } = await approvedBudget(w);
      await w.service.closeBudget(w.manager, id);
      await expectReason(1, 'budget_closed');
      await expectCode(
        w.service.reviseBudget(w.manager, { budgetId: id, plannedMinor: 5 }),
        'BUDGET_CLOSED',
      );
    });

    it('never sees another tenant budget', async () => {
      const { id } = await approvedBudget(w);
      const other = await createWorld(db);
      const stranger = other.principal('agent', [
        'budgets.check',
        'budgets.manage',
      ]);
      const result = await w.service.maySpend(stranger, {
        subject: w.subject,
        amountMinor: 1,
        currency: 'USD',
      });
      expect(result.reason).toBe('no_budget');
      await expectCode(w.service.closeBudget(stranger, id), 'BUDGET_NOT_FOUND');
      await expect(
        w.service.position(stranger, w.subject),
      ).rejects.toMatchObject({ code: 'BUDGET_NOT_FOUND' });
    });

    it('does not let tenant B satisfy tenant A with its own budget', async () => {
      const other = await createWorld(db);
      other.subject.id = w.subject.id; // same subject id in a different tenant
      await approvedBudget(other);
      await expectReason(1, 'no_budget');
    });

    it('refuses a principal whose tenant differs from the active context', async () => {
      const stranger = w.principal('agent', ['budgets.check'], randomUUID());
      await withTenant({ tenantId: w.tenantId }, async () => {
        await expectCode(
          w.service.maySpend(stranger, {
            subject: w.subject,
            amountMinor: 1,
            currency: 'USD',
          }),
          'BUDGET_PERMISSION',
        );
      });
    });

    it('needs the check permission to ask', async () => {
      await expectCode(
        w.service.maySpend(w.principal('agent', []), {
          subject: w.subject,
          amountMinor: 1,
          currency: 'USD',
        }),
        'BUDGET_PERMISSION',
      );
    });

    it('denies when a linked commitment cannot be counted', async () => {
      const { id } = await approvedBudget(w);
      const po = await w.commitment(30_000);
      await w.service.linkCommitment(w.manager, {
        budgetId: id,
        commitmentId: po.id,
      });
      await expectReason(100, 'ok');
      const spy = vi
        .spyOn(ExpenseCollection.prototype, 'commitmentPosition')
        .mockRejectedValue(new Error('unreadable'));
      try {
        const result = await expectReason(100, 'commitment_uncounted');
        expect(result.budgetId).toBe(id);
        expect(
          (await w.service.position(w.agent, w.subject)).skippedCommitmentIds,
        ).toEqual([po.id]);
      } finally {
        spy.mockRestore();
      }
    });

    it('skips a commitment whose open balance exceeds the safe integer range', async () => {
      const { id: budgetId } = await approvedBudget(w, {
        startsOn: '2026-10-01',
        endsOn: '2026-10-31',
      });
      const { id: commitmentId } = await w.commitment(Number.MAX_SAFE_INTEGER);
      await w.service.linkCommitment(w.manager, { budgetId, commitmentId });
      expect(await w.service.position(w.agent, w.subject)).toMatchObject({
        committedMinor: Number.MAX_SAFE_INTEGER,
        skippedCommitmentIds: [],
      });

      await w.inTenant(async () => {
        const source = await w.expense({ amount: 2, commitmentId });
        const { id: refundId } = await w.expense({
          amount: -2,
          commitmentId,
          refundOfId: source.id,
        });
        const refund = await w.expenses.get({ id: refundId }, { cache: false });
        if (!refund) throw new Error('Refund was not found');
        await refund.review({ reviewerProfileId: randomUUID() });
      });

      expect(await w.service.position(w.agent, w.subject)).toMatchObject({
        committedMinor: 0,
        skippedCommitmentIds: [commitmentId],
      });
      const result = await expectReason(1, 'commitment_uncounted');
      expect(result.budgetId).toBe(budgetId);
    });

    it('unlinks a commitment', async () => {
      const { id } = await approvedBudget(w);
      const po = await w.inTenant(() => w.commitment(30_000));
      await w.service.linkCommitment(w.manager, {
        budgetId: id,
        commitmentId: po.id,
      });
      expect(
        (await w.service.position(w.agent, w.subject)).committedMinor,
      ).toBe(30_000);
      await w.service.linkCommitment(w.manager, {
        budgetId: id,
        commitmentId: po.id,
      });
      expect(
        await w.service.unlinkCommitment(w.manager, {
          budgetId: id,
          commitmentId: po.id,
        }),
      ).toEqual({ removed: true });
      expect(
        (await w.service.position(w.agent, w.subject)).committedMinor,
      ).toBe(0);
    });
  });
});
