/**
 * Budget: planned money for one subject, one revision at a time.
 *
 * The row holds the CURRENT revision's terms. Authorization lives in the
 * approvals ledger, not here: `status` is a projection that the spend check
 * never trusts on its own. A write around the service (a raw save that
 * changes the amount, say) changes the revision hash, so the ledger no longer
 * backs the row and every spend check denies.
 *
 * @packageDocumentation
 */

import {
  field,
  method,
  SmrtPolymorphicAssociation,
  type SmrtPolymorphicAssociationOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import { normalizeTerms } from '../terms.js';
import {
  BUDGET_STATUSES,
  BudgetError,
  type BudgetInterval,
  type BudgetPeriodKind,
  type BudgetStatus,
} from '../types.js';

/** Constructor options for {@link Budget}. */
export interface BudgetOptions extends SmrtPolymorphicAssociationOptions {
  tenantId?: string;
  name?: string;
  currency?: string;
  plannedMinor?: number;
  capMinor?: number;
  periodKind?: BudgetPeriodKind;
  interval?: BudgetInterval | '';
  startsOn?: string;
  endsOn?: string;
  revision?: number;
  status?: BudgetStatus;
  approvalRequestId?: string;
  approvedAt?: Date | null;
  notes?: string;
}

/**
 * Planned money for a subject (`metaType` + `metaId`: a project, a roadmap
 * item, a campaign...). One budget per subject per tenant.
 */
@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'budgets',
  api: { include: ['list', 'get'] },
  mcp: { include: ['list', 'get'] },
  cli: { include: ['list', 'get'] },
  indexes: [
    {
      name: 'budgets_tenant_subject_uniq',
      columns: ['tenantId', 'metaType', 'metaId'],
      unique: true,
    },
    {
      name: 'budgets_tenant_status_idx',
      columns: ['tenantId', 'status'],
    },
  ],
})
export class Budget extends SmrtPolymorphicAssociation {
  /** Owning tenant. Every read and write is pinned to it. */
  @tenantId()
  tenantId: string = '';

  /** Short label shown in lists. */
  @field({
    type: 'text',
    description: 'A short name for what this budget pays for.',
  })
  name: string = '';

  /** ISO 4217 currency code, upper case. */
  @field({
    type: 'text',
    required: true,
    requiredFor: 'integrity',
    description: 'The currency every amount on this budget is in.',
  })
  currency: string = '';

  /** Planned amount per period, integer minor units (cents). */
  @field({
    type: 'integer',
    description: 'The planned amount for one period, in cents.',
  })
  plannedMinor: number = 0;

  /** Lifetime ceiling across all periods, minor units; 0 means none. */
  @field({
    type: 'integer',
    description:
      'The most that may ever be committed or spent across all periods, in cents; 0 means no extra limit.',
  })
  capMinor: number = 0;

  /** `one_off` or `recurring`. */
  @field({
    type: 'text',
    required: true,
    description: 'Whether the budget is for one window or repeats.',
  })
  periodKind: BudgetPeriodKind = 'one_off';

  /** Repeat interval of a recurring budget; empty otherwise. */
  @field({
    type: 'text',
    description:
      'How often a recurring budget resets: day, week, month, quarter or year.',
  })
  interval: BudgetInterval | '' = '';

  /** First day of the period, `YYYY-MM-DD`; empty when open. */
  @field({
    type: 'text',
    description: 'The first day the budget applies, as YYYY-MM-DD.',
  })
  startsOn: string = '';

  /** Last day of a one-off period, `YYYY-MM-DD`; empty when open. */
  @field({
    type: 'text',
    description: 'The last day a one-off budget applies, as YYYY-MM-DD.',
  })
  endsOn: string = '';

  /** Revision number; every change to the terms increments it. */
  @field({
    type: 'integer',
    description: 'Which revision of the terms this is; starts at 1.',
  })
  revision: number = 1;

  /** Projection of the approval state of the current revision. */
  @field({
    type: 'text',
    required: true,
    description: 'Where the current revision is in approval.',
  })
  status: BudgetStatus = 'draft';

  /** Approval request that backs the current revision, or empty. */
  @field({
    type: 'text',
    description: 'The approval request for the current revision, if any.',
  })
  approvalRequestId: string = '';

  /** When the current revision was approved and finalized. */
  @field({
    type: 'datetime',
    nullable: true,
    description: 'When a person approved the current revision.',
  })
  approvedAt: Date | null = null;

  /** Free-form notes. */
  @field({ type: 'text', description: 'Notes about this budget.' })
  notes: string = '';

  /** Build a budget from options. */
  constructor(options: BudgetOptions = {}) {
    super({ ...options, role: 'budget' });
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.name !== undefined) this.name = options.name;
    if (options.currency !== undefined) this.currency = options.currency;
    if (options.plannedMinor !== undefined)
      this.plannedMinor = options.plannedMinor;
    if (options.capMinor !== undefined) this.capMinor = options.capMinor;
    if (options.periodKind !== undefined) this.periodKind = options.periodKind;
    if (options.interval !== undefined) this.interval = options.interval;
    if (options.startsOn !== undefined) this.startsOn = options.startsOn;
    if (options.endsOn !== undefined) this.endsOn = options.endsOn;
    if (options.revision !== undefined) this.revision = options.revision;
    if (options.status !== undefined) this.status = options.status;
    if (options.approvalRequestId !== undefined)
      this.approvalRequestId = options.approvalRequestId;
    if (options.approvedAt !== undefined) this.approvedAt = options.approvedAt;
    if (options.notes !== undefined) this.notes = options.notes;
  }

  /**
   * Normalize and check the terms, throwing `BUDGET_INVALID` on any problem.
   * Runs before every save; the service calls it first so callers see a
   * `BudgetError` rather than a wrapped save failure.
   */
  @method({
    expose: false,
    reason: 'internal validation, not a wire operation',
  })
  assertTerms(): void {
    const terms = normalizeTerms(this);
    this.currency = terms.currency;
    this.interval = terms.interval;
    this.startsOn = terms.startsOn;
    this.endsOn = terms.endsOn;
    this.name = String(this.name ?? '').trim();
    if (!Number.isSafeInteger(this.revision) || this.revision < 1) {
      throw new BudgetError(
        'BUDGET_INVALID',
        'revision must be a positive integer.',
      );
    }
    if (!(BUDGET_STATUSES as readonly string[]).includes(this.status)) {
      throw new BudgetError(
        'BUDGET_INVALID',
        `Unknown status '${this.status}'.`,
      );
    }
    if (!this.metaType || !this.metaId) {
      throw new BudgetError(
        'BUDGET_INVALID',
        'A budget needs a subject (metaType and metaId).',
      );
    }
  }

  /** Check the terms, then the polymorphic base's own save preparation. */
  protected override async validateBeforeSave(): Promise<void> {
    this.assertTerms();
    await super.validateBeforeSave();
  }
}
