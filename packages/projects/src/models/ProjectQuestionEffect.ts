import {
  field,
  foreignKey,
  SmrtObject,
  type SmrtObjectOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import type { ProjectGovernanceActorType } from '../project-governance-types.js';
import { ProjectQuestion } from './ProjectQuestion.js';

export type ProjectQuestionEffectStatus =
  | 'pending'
  | 'done'
  | 'failed'
  | 'cancelled';

export interface ProjectQuestionEffectOptions extends SmrtObjectOptions {
  tenantId?: string;
  questionId?: string;
  answerRevision?: number;
  selectedOptionId?: string;
  answer?: string;
  answeredByType?: ProjectGovernanceActorType;
  answeredById?: string;
  status?: ProjectQuestionEffectStatus;
  attempts?: number;
  lastError?: string;
  claimToken?: string;
  claimedAt?: Date | null;
  completedAt?: Date | null;
}

/**
 * Durable state of the host effect one answer asks for. Written in the
 * answering transaction, so a crash cannot lose it; one row per answer.
 */
@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'project_question_effects',
  api: false,
  mcp: false,
  cli: false,
  conflictColumns: ['tenant_id', 'question_id', 'answer_revision'],
})
export class ProjectQuestionEffect extends SmrtObject {
  @tenantId()
  tenantId = '';

  @foreignKey(ProjectQuestion, { required: true, requiredFor: 'idempotency' })
  questionId = '';

  /** The question revision the answer produced. */
  answerRevision = 1;

  @field({ required: true, requiredFor: 'integrity' })
  selectedOptionId = '';

  @field({ default: '' })
  answer = '';

  @field({ required: true })
  answeredByType: ProjectGovernanceActorType = 'user';

  @field({ required: true, requiredFor: 'integrity' })
  answeredById = '';

  @field({ required: true, default: 'pending' })
  status: ProjectQuestionEffectStatus = 'pending';

  attempts = 0;

  @field({ default: '' })
  lastError = '';

  /** Set while one runner holds the effect. */
  @field({ default: '' })
  claimToken = '';

  @field({ type: 'datetime', nullable: true })
  claimedAt: Date | null = null;

  @field({ type: 'datetime', nullable: true })
  completedAt: Date | null = null;

  constructor(options: ProjectQuestionEffectOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.questionId !== undefined) this.questionId = options.questionId;
    if (options.answerRevision !== undefined)
      this.answerRevision = options.answerRevision;
    if (options.selectedOptionId !== undefined)
      this.selectedOptionId = options.selectedOptionId;
    if (options.answer !== undefined) this.answer = options.answer;
    if (options.answeredByType !== undefined)
      this.answeredByType = options.answeredByType;
    if (options.answeredById !== undefined)
      this.answeredById = options.answeredById;
    if (options.status !== undefined) this.status = options.status;
    if (options.attempts !== undefined) this.attempts = options.attempts;
    if (options.lastError !== undefined) this.lastError = options.lastError;
    if (options.claimToken !== undefined) this.claimToken = options.claimToken;
    if (options.claimedAt !== undefined) this.claimedAt = options.claimedAt;
    if (options.completedAt !== undefined)
      this.completedAt = options.completedAt;
  }
}
