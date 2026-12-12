import {
  field,
  foreignKey,
  SmrtObject,
  type SmrtObjectOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import type { ProjectGovernanceActorType } from '../project-governance-types.js';
import {
  PROJECT_WAITING_URGENCIES,
  type ProjectWaitingUrgency,
} from '../questions/waiting-details.js';
import { ProjectQuestion } from './ProjectQuestion.js';

export interface ProjectWaitingItemOptions extends SmrtObjectOptions {
  tenantId?: string;
  questionId?: string;
  urgency?: ProjectWaitingUrgency;
  raisedByType?: ProjectGovernanceActorType;
  raisedById?: string;
  brief?: string;
  link?: string;
  recommendation?: string;
  spendAmountMinor?: number | null;
  spendCurrency?: string;
  spendCadence?: string;
  spendUnblocks?: string;
}

/**
 * Why one question is waiting on a person: urgency, brief, recommendation and,
 * for a spend, its amount. A side record of {@link ProjectQuestion}; a question
 * without one is an ordinary question.
 */
@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'project_waiting_items',
  api: false,
  mcp: false,
  cli: false,
  conflictColumns: ['tenant_id', 'question_id'],
})
export class ProjectWaitingItem extends SmrtObject {
  @tenantId()
  tenantId = '';

  @foreignKey(ProjectQuestion, { required: true, requiredFor: 'idempotency' })
  questionId = '';

  @field({ required: true, default: 'normal' })
  urgency: ProjectWaitingUrgency = 'normal';

  /** Taken from the acting identity, never from input. */
  @field({ required: true, default: 'agent' })
  raisedByType: ProjectGovernanceActorType = 'agent';

  @field({ required: true, requiredFor: 'integrity' })
  raisedById = '';

  /** At most two lines of context. */
  @field({ default: '' })
  brief = '';

  /** An in-app path or https URL; empty when none. */
  @field({ default: '' })
  link = '';

  @field({ default: '' })
  recommendation = '';

  /** Spend in integer minor units (cents); null when not a spend. */
  @field({ type: 'integer', nullable: true })
  spendAmountMinor: number | null = null;

  @field({ default: '' })
  spendCurrency = '';

  /** `one_time` or `recurring`; empty when not a spend. */
  @field({ default: '' })
  spendCadence = '';

  @field({ default: '' })
  spendUnblocks = '';

  constructor(options: ProjectWaitingItemOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.questionId !== undefined) this.questionId = options.questionId;
    if (options.urgency !== undefined) this.urgency = options.urgency;
    if (options.raisedByType !== undefined)
      this.raisedByType = options.raisedByType;
    if (options.raisedById !== undefined) this.raisedById = options.raisedById;
    if (options.brief !== undefined) this.brief = options.brief;
    if (options.link !== undefined) this.link = options.link;
    if (options.recommendation !== undefined)
      this.recommendation = options.recommendation;
    if (options.spendAmountMinor !== undefined)
      this.spendAmountMinor = options.spendAmountMinor;
    if (options.spendCurrency !== undefined)
      this.spendCurrency = options.spendCurrency;
    if (options.spendCadence !== undefined)
      this.spendCadence = options.spendCadence;
    if (options.spendUnblocks !== undefined)
      this.spendUnblocks = options.spendUnblocks;
  }

  protected override async validateBeforeSave(): Promise<void> {
    if (!PROJECT_WAITING_URGENCIES.includes(this.urgency))
      throw new TypeError('Invalid waiting urgency.');
    if (
      this.spendAmountMinor !== null &&
      (!Number.isSafeInteger(this.spendAmountMinor) ||
        this.spendAmountMinor < 0)
    )
      throw new TypeError('Spend must be whole minor units.');
    await super.validateBeforeSave();
  }
}
