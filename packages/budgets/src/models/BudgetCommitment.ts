/**
 * BudgetCommitment: a flat link from a budget to a purchase commitment
 * (a commerce purchase order) whose open amount counts against it.
 *
 * Commerce commitments carry no cost-object link of their own, and a purchase
 * order with no expenses yet is invisible from the expense side, so the
 * budget names its commitments explicitly.
 *
 * @packageDocumentation
 */

import {
  crossPackageRef,
  field,
  foreignKey,
  SmrtObject,
  type SmrtObjectOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';

/** Constructor options for {@link BudgetCommitment}. */
export interface BudgetCommitmentOptions extends SmrtObjectOptions {
  tenantId?: string;
  budgetId?: string;
  commitmentId?: string;
  note?: string;
}

/** One commitment counted against one budget. */
@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'budget_commitments',
  api: { include: ['list', 'get'] },
  mcp: { include: ['list', 'get'] },
  cli: { include: ['list', 'get'] },
  indexes: [
    {
      name: 'budget_commitments_tenant_link_uniq',
      columns: ['tenantId', 'budgetId', 'commitmentId'],
      unique: true,
    },
  ],
})
export class BudgetCommitment extends SmrtObject {
  /** Owning tenant. */
  @tenantId()
  tenantId: string = '';

  /** The budget the commitment counts against. */
  @foreignKey('Budget', {
    required: true,
    requiredFor: 'integrity',
    onDelete: 'RESTRICT',
  })
  budgetId: string = '';

  /** The commerce purchase commitment. */
  @crossPackageRef('@happyvertical/smrt-commerce:PurchaseContract', {
    validateSubtype: true,
  })
  commitmentId: string = '';

  /** Why the commitment is linked. */
  @field({ type: 'text', description: 'Why this commitment is linked.' })
  note: string = '';

  /** Build a link from options. */
  constructor(options: BudgetCommitmentOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.budgetId !== undefined) this.budgetId = options.budgetId;
    if (options.commitmentId !== undefined)
      this.commitmentId = options.commitmentId;
    if (options.note !== undefined) this.note = options.note;
  }
}
