/**
 * Shared test world: one database, fresh tenants, principals, and builders for
 * expenses and purchase commitments.
 */

import { randomUUID } from 'node:crypto';
import {
  type ApprovalPrincipal,
  type ApprovalPrincipalType,
  approvalPrincipalFromPermissions,
} from '@happyvertical/smrt-approvals';
import {
  ContractCollection,
  ContractLineItemCollection,
  VendorCollection,
} from '@happyvertical/smrt-commerce';
import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { ExpenseCollection } from '@happyvertical/smrt-expenses';
import { withTenant } from '@happyvertical/smrt-tenancy';
import {
  APPROVE_BUDGET_PERMISSION,
  CHECK_BUDGETS_PERMISSION,
  MANAGE_BUDGETS_PERMISSION,
  REQUEST_BUDGET_APPROVAL_PERMISSION,
} from '../../permissions.js';
import { BudgetService } from '../../service.js';

export const PROJECT = '@happyvertical/smrt-projects:Project';

/** A mutable clock the service reads on every call. */
export class TestClock {
  private ms = Date.parse('2026-10-01T12:00:00.000Z');
  now = (): Date => new Date(this.ms);
  advanceDays(days: number): void {
    this.ms += days * 24 * 60 * 60 * 1000;
  }
}

/** Everything a test needs, bound to one tenant. */
export interface World {
  db: DatabaseInterface;
  tenantId: string;
  clock: TestClock;
  service: BudgetService;
  expenses: ExpenseCollection;
  subject: { type: string; id: string };
  principal(
    type?: ApprovalPrincipalType,
    permissions?: string[],
    tenantId?: string,
  ): ApprovalPrincipal;
  /** Human who manages and checks, and may also ask for approval. */
  manager: ApprovalPrincipal;
  /** Agent that may ask for approval and check, never approve. */
  agent: ApprovalPrincipal;
  /** Human approver, distinct from the requester. */
  approver: ApprovalPrincipal;
  /** Run `fn` inside this world's tenant. */
  inTenant<T>(fn: () => Promise<T>): Promise<T>;
  expense(overrides?: Record<string, unknown>): Promise<{ id: string }>;
  commitment(totalAmount: number, currency?: string): Promise<{ id: string }>;
}

/** Build a world over `db` with its own tenant. */
export async function createWorld(db: DatabaseInterface): Promise<World> {
  const tenantId = randomUUID();
  const clock = new TestClock();
  const expenses = await ExpenseCollection.create({ db });
  const contracts = await ContractCollection.create({ db });
  const lines = await ContractLineItemCollection.create({ db });
  const subject = { type: PROJECT, id: randomUUID() };
  const principal = (
    type: ApprovalPrincipalType = 'human',
    permissions: string[] = [],
    tenant = tenantId,
  ) =>
    approvalPrincipalFromPermissions(permissions, {
      id: randomUUID(),
      tenantId: tenant,
      type,
    });
  const world: World = {
    db,
    tenantId,
    clock,
    service: new BudgetService({ db, now: clock.now }),
    expenses,
    subject,
    principal,
    manager: principal('human', [
      MANAGE_BUDGETS_PERMISSION,
      REQUEST_BUDGET_APPROVAL_PERMISSION,
      CHECK_BUDGETS_PERMISSION,
    ]),
    agent: principal('agent', [
      MANAGE_BUDGETS_PERMISSION,
      REQUEST_BUDGET_APPROVAL_PERMISSION,
      CHECK_BUDGETS_PERMISSION,
      // An agent holding the approve slug must STILL be refused.
      APPROVE_BUDGET_PERMISSION,
    ]),
    approver: principal('human', [
      APPROVE_BUDGET_PERMISSION,
      CHECK_BUDGETS_PERMISSION,
    ]),
    inTenant: (fn) => withTenant({ tenantId }, fn),
    expense: (overrides = {}) =>
      withTenant({ tenantId }, async () => {
        const expense = await expenses.create({
          costObjectType: subject.type,
          costObjectId: subject.id,
          category: 'material',
          description: 'Materials',
          amount: 1000,
          currency: 'USD',
          incurredOn: '2026-10-01',
          recordedByProfileId: randomUUID(),
          ...overrides,
        });
        await expense.save();
        return expense as { id: string };
      }),
    commitment: (totalAmount, currency = 'USD') =>
      withTenant({ tenantId }, async () => {
        const vendors = await VendorCollection.create({ db });
        const vendor = await vendors.create({ profileId: randomUUID() });
        const po = await contracts.create({
          _meta_type: 'PurchaseOrder',
          vendorId: vendor.id,
          currency,
          reference: `PO-${randomUUID().slice(0, 8)}`,
        } as never);
        await po.save();
        const line = await lines.create({
          contractId: String(po.id),
          description: 'Line 1',
          quantity: 1,
          unitPrice: totalAmount,
        });
        await line.save();
        return po as { id: string };
      }),
  };
  return world;
}

/** Create a draft budget, ask for approval, and approve it as `approver`. */
export async function approvedBudget(
  world: World,
  terms: Record<string, unknown> = {},
): Promise<{ id: string }> {
  const budget = await world.service.createBudget(world.manager, {
    subject: world.subject,
    currency: 'USD',
    plannedMinor: 100_000,
    ...terms,
  });
  await world.service.requestApproval(world.agent, String(budget.id));
  const approved = await world.service.decide(
    world.approver,
    String(budget.id),
    { decision: 'approve' },
  );
  if (approved.status !== 'approved') {
    throw new Error(`expected approved, got ${approved.status}`);
  }
  return { id: String(budget.id) };
}
