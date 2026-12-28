import {
  type AiRunReadStatus,
  deduplicateScopedReferences,
  field,
  isScopedReference,
  type ScopedReference,
  SmrtObject,
  type SmrtObjectOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';

export const PROJECT_TASK_OUTCOME_STATES = [
  'open',
  'in_progress',
  'blocked',
  'closed',
  'reopened',
] as const;

export type ProjectTaskOutcomeState =
  | 'open'
  | 'in_progress'
  | 'blocked'
  | 'closed'
  | 'reopened';

export type ProjectExecutionEffectiveState =
  | 'running'
  | 'waiting-approval'
  | 'awaiting-question'
  | 'external-cli-turn'
  | 'completed'
  | 'failed'
  | 'stopped';

export type ProjectAttemptLifecycleState =
  | 'active'
  | 'completed'
  | 'expired'
  | 'terminated';

/** Correlates an `_smrt_ai_runs` row with project task, attempt, gates, and delivery refs. */
export interface ProjectExecutionLink {
  runId: string;
  runType: string;
  runStatus: AiRunReadStatus;
  effectiveState: ProjectExecutionEffectiveState;
  projectId: string;
  taskId?: string;
  attemptId?: string;
  attemptState?: ProjectAttemptLifecycleState;
  externalCliProvider?: string;
  singleCallExternalCli: boolean;
  pendingQuestionIds: string[];
  pendingApprovalIds: string[];
  deliveryRefs: ScopedReference[];
  recordedAt: string;
}

export interface ProjectTaskOutcomeOptions extends SmrtObjectOptions {
  tenantId?: string;
  projectId?: string;
  taskId?: string;
  taskType?: string;
  taskState?: ProjectTaskOutcomeState | string;
  title?: string;
  summary?: string;
  governingOutcome?: string;
  dependsOnTaskIds?: readonly string[] | string;
  decisionIds?: readonly string[] | string;
  factIds?: readonly string[] | string;
  questionIds?: readonly string[] | string;
  deliveryRefs?: readonly ScopedReference[];
  deliveryRefsJson?: string;
  sourceRefs?: readonly ScopedReference[];
  sourceRefsJson?: string;
  executionLinks?: readonly ProjectExecutionLink[];
  executionLinksJson?: string;
  lastRunId?: string;
  lastAttemptId?: string;
  rawByteCount?: number;
  compactedByteCount?: number;
  revision?: number;
  closedAt?: Date | null;
  reopenedAt?: Date | null;
}

function parseStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return [
      ...new Set(
        raw
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.trim())
          .filter(Boolean),
      ),
    ];
  }
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parseStringArray(parsed) : [];
  } catch {
    return [];
  }
}

function parseScopedReferences(raw: unknown): ScopedReference[] {
  if (Array.isArray(raw)) {
    return deduplicateScopedReferences(raw.filter(isScopedReference));
  }
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? deduplicateScopedReferences(parsed.filter(isScopedReference))
      : [];
  } catch {
    return [];
  }
}

function parseExecutionLinks(raw: unknown): ProjectExecutionLink[] {
  const source: unknown[] = Array.isArray(raw)
    ? raw
    : typeof raw === 'string' && raw.trim()
      ? (() => {
          try {
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed : [];
          } catch {
            return [];
          }
        })()
      : [];

  const links: ProjectExecutionLink[] = [];
  for (const entry of source) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    const runId = typeof item.runId === 'string' ? item.runId.trim() : '';
    const projectId =
      typeof item.projectId === 'string' ? item.projectId.trim() : '';
    if (!runId || !projectId) continue;
    links.push({
      runId,
      runType: typeof item.runType === 'string' ? item.runType : 'turn',
      runStatus:
        typeof item.runStatus === 'string'
          ? (item.runStatus as AiRunReadStatus)
          : 'done',
      effectiveState:
        typeof item.effectiveState === 'string'
          ? (item.effectiveState as ProjectExecutionEffectiveState)
          : 'completed',
      projectId,
      ...(typeof item.taskId === 'string' &&
        item.taskId.trim() && { taskId: item.taskId.trim() }),
      ...(typeof item.attemptId === 'string' &&
        item.attemptId.trim() && { attemptId: item.attemptId.trim() }),
      ...(typeof item.attemptState === 'string' && {
        attemptState: item.attemptState as ProjectAttemptLifecycleState,
      }),
      ...(typeof item.externalCliProvider === 'string' &&
        item.externalCliProvider.trim() && {
          externalCliProvider: item.externalCliProvider.trim(),
        }),
      singleCallExternalCli: Boolean(item.singleCallExternalCli),
      pendingQuestionIds: parseStringArray(item.pendingQuestionIds),
      pendingApprovalIds: parseStringArray(item.pendingApprovalIds),
      deliveryRefs: parseScopedReferences(item.deliveryRefs),
      recordedAt:
        typeof item.recordedAt === 'string' && item.recordedAt
          ? item.recordedAt
          : new Date(0).toISOString(),
    });
  }
  return links;
}

/**
 * Compacted outcome of a project task (#6562).
 *
 * Keeps closed-task raw logs and transcripts off-prompt while preserving
 * governing decisions, delivery references, and `ScopedReference` provenance
 * for active dependent tasks.
 */
@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'project_task_outcomes',
  api: false,
  mcp: false,
  cli: false,
  conflictColumns: ['tenant_id', 'project_id', 'task_id'],
  indexes: [
    {
      name: 'project_task_outcomes_project_state_idx',
      columns: ['tenantId', 'projectId', 'taskState', 'updatedAt'],
    },
  ],
})
export class ProjectTaskOutcome extends SmrtObject {
  @tenantId()
  tenantId: string = '';

  @field({ required: true, requiredFor: 'identity' })
  projectId: string = '';

  @field({ required: true, requiredFor: 'identity' })
  taskId: string = '';

  @field()
  taskType: string = 'work-item';

  @field({ required: true, requiredFor: 'workflow-state' })
  taskState: ProjectTaskOutcomeState = 'closed';

  @field()
  title: string = '';

  @field()
  summary: string = '';

  @field()
  governingOutcome: string = '';

  @field({ default: '[]' })
  dependsOnTaskIds: string = '[]';

  @field({ default: '[]' })
  decisionIds: string = '[]';

  @field({ default: '[]' })
  factIds: string = '[]';

  @field({ default: '[]' })
  questionIds: string = '[]';

  @field({ default: '[]' })
  deliveryRefsJson: string = '[]';

  @field({ default: '[]' })
  sourceRefsJson: string = '[]';

  @field({ default: '[]' })
  executionLinksJson: string = '[]';

  @field()
  lastRunId: string = '';

  @field()
  lastAttemptId: string = '';

  @field({ type: 'integer' })
  rawByteCount: number = 0;

  @field({ type: 'integer' })
  compactedByteCount: number = 0;

  @field({ type: 'integer' })
  revision: number = 1;

  @field({ type: 'datetime', nullable: true })
  closedAt: Date | null = null;

  @field({ type: 'datetime', nullable: true })
  reopenedAt: Date | null = null;

  constructor(options: ProjectTaskOutcomeOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.projectId !== undefined) this.projectId = options.projectId;
    if (options.taskId !== undefined) this.taskId = options.taskId;
    if (options.taskType !== undefined) this.taskType = options.taskType;
    if (options.taskState !== undefined)
      this.taskState = options.taskState as ProjectTaskOutcomeState;
    if (options.title !== undefined) this.title = options.title;
    if (options.summary !== undefined) this.summary = options.summary;
    if (options.governingOutcome !== undefined)
      this.governingOutcome = options.governingOutcome;

    if (options.dependsOnTaskIds !== undefined) {
      this.dependsOnTaskIds =
        typeof options.dependsOnTaskIds === 'string'
          ? JSON.stringify(parseStringArray(options.dependsOnTaskIds))
          : JSON.stringify(parseStringArray(options.dependsOnTaskIds));
    }
    if (options.decisionIds !== undefined) {
      this.decisionIds = JSON.stringify(parseStringArray(options.decisionIds));
    }
    if (options.factIds !== undefined) {
      this.factIds = JSON.stringify(parseStringArray(options.factIds));
    }
    if (options.questionIds !== undefined) {
      this.questionIds = JSON.stringify(parseStringArray(options.questionIds));
    }
    if (options.deliveryRefs !== undefined) {
      this.setDeliveryRefs(options.deliveryRefs);
    } else if (options.deliveryRefsJson !== undefined) {
      this.deliveryRefsJson = JSON.stringify(
        parseScopedReferences(options.deliveryRefsJson),
      );
    }
    if (options.sourceRefs !== undefined) {
      this.setSourceRefs(options.sourceRefs);
    } else if (options.sourceRefsJson !== undefined) {
      this.sourceRefsJson = JSON.stringify(
        parseScopedReferences(options.sourceRefsJson),
      );
    }
    if (options.executionLinks !== undefined) {
      this.setExecutionLinks(options.executionLinks);
    } else if (options.executionLinksJson !== undefined) {
      this.executionLinksJson = JSON.stringify(
        parseExecutionLinks(options.executionLinksJson),
      );
    }
    if (options.lastRunId !== undefined) this.lastRunId = options.lastRunId;
    if (options.lastAttemptId !== undefined)
      this.lastAttemptId = options.lastAttemptId;
    if (options.rawByteCount !== undefined)
      this.rawByteCount = options.rawByteCount;
    if (options.compactedByteCount !== undefined)
      this.compactedByteCount = options.compactedByteCount;
    if (options.revision !== undefined) this.revision = options.revision;
    if (options.closedAt !== undefined) this.closedAt = options.closedAt;
    if (options.reopenedAt !== undefined) this.reopenedAt = options.reopenedAt;
  }

  getDependsOnTaskIds(): string[] {
    return parseStringArray(this.dependsOnTaskIds);
  }

  setDependsOnTaskIds(value: readonly string[]): void {
    this.dependsOnTaskIds = JSON.stringify(parseStringArray(value));
  }

  getDecisionIds(): string[] {
    return parseStringArray(this.decisionIds);
  }

  setDecisionIds(value: readonly string[]): void {
    this.decisionIds = JSON.stringify(parseStringArray(value));
  }

  getFactIds(): string[] {
    return parseStringArray(this.factIds);
  }

  setFactIds(value: readonly string[]): void {
    this.factIds = JSON.stringify(parseStringArray(value));
  }

  getQuestionIds(): string[] {
    return parseStringArray(this.questionIds);
  }

  setQuestionIds(value: readonly string[]): void {
    this.questionIds = JSON.stringify(parseStringArray(value));
  }

  getDeliveryRefs(): ScopedReference[] {
    return parseScopedReferences(this.deliveryRefsJson);
  }

  setDeliveryRefs(value: readonly ScopedReference[]): void {
    this.deliveryRefsJson = JSON.stringify(deduplicateScopedReferences(value));
  }

  getSourceRefs(): ScopedReference[] {
    return parseScopedReferences(this.sourceRefsJson);
  }

  setSourceRefs(value: readonly ScopedReference[]): void {
    this.sourceRefsJson = JSON.stringify(deduplicateScopedReferences(value));
  }

  getExecutionLinks(): ProjectExecutionLink[] {
    return parseExecutionLinks(this.executionLinksJson);
  }

  setExecutionLinks(value: readonly ProjectExecutionLink[]): void {
    this.executionLinksJson = JSON.stringify(parseExecutionLinks(value));
  }

  protected override async validateBeforeSave(): Promise<void> {
    this.projectId = this.projectId.trim();
    this.taskId = this.taskId.trim();
    this.taskType = this.taskType.trim() || 'work-item';
    this.title = this.title.trim();
    if (!this.projectId) {
      throw new TypeError('ProjectTaskOutcome requires projectId.');
    }
    if (!this.taskId) {
      throw new TypeError('ProjectTaskOutcome requires taskId.');
    }
    if (
      !(PROJECT_TASK_OUTCOME_STATES as readonly string[]).includes(
        this.taskState,
      )
    ) {
      throw new TypeError(
        `Invalid ProjectTaskOutcome taskState: ${this.taskState}.`,
      );
    }
    if (!Number.isSafeInteger(this.rawByteCount) || this.rawByteCount < 0) {
      throw new TypeError(
        'ProjectTaskOutcome rawByteCount must be a non-negative safe integer.',
      );
    }
    if (
      !Number.isSafeInteger(this.compactedByteCount) ||
      this.compactedByteCount < 0
    ) {
      throw new TypeError(
        'ProjectTaskOutcome compactedByteCount must be a non-negative safe integer.',
      );
    }
    if (!Number.isSafeInteger(this.revision) || this.revision < 1) {
      throw new TypeError(
        'ProjectTaskOutcome revision must be a positive safe integer.',
      );
    }
    this.dependsOnTaskIds = JSON.stringify(this.getDependsOnTaskIds());
    this.decisionIds = JSON.stringify(this.getDecisionIds());
    this.factIds = JSON.stringify(this.getFactIds());
    this.questionIds = JSON.stringify(this.getQuestionIds());
    this.deliveryRefsJson = JSON.stringify(this.getDeliveryRefs());
    this.sourceRefsJson = JSON.stringify(this.getSourceRefs());
    this.executionLinksJson = JSON.stringify(this.getExecutionLinks());
    await super.validateBeforeSave();
  }
}
