/**
 * Bespoke 5-tier project compaction and working-context assembly (#6562).
 *
 * Keeps online assistant and worker context assembly strictly bounded in bytes
 * and tokens, correlates `_smrt_ai_runs` with `(projectId, taskId, attemptId)`,
 * unresolved `ProjectQuestion`s, approval gates, and delivery artifacts, and
 * enforces live viewer permissions on every {@link ScopedReference}.
 *
 * Zero dependency on `@happyvertical/smrter`.
 */

import {
  type AiRunRecord,
  deduplicateScopedReferences,
  listAiRuns,
  type ReferenceViewer,
  resolveScopedReferencesForViewer,
  type ScopedReference,
  type ScopedReferenceResolution,
  type ScopedReferenceResolver,
  type ScopedReferenceResolverInput,
  type SmrtClassOptions,
} from '@happyvertical/smrt-core';
import {
  assertTenantReadAllowed,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import { DevelopmentRequestCollection } from '../collections/DevelopmentRequests.js';
import { IssueCollection } from '../collections/Issues.js';
import { ProjectDecisionCollection } from '../collections/ProjectDecisions.js';
import { ProjectQuestionCollection } from '../collections/ProjectQuestions.js';
import { ProjectSpecificationCollection } from '../collections/ProjectSpecifications.js';
import { ProjectCollection } from '../collections/Projects.js';
import { ProjectTaskOutcomeCollection } from '../collections/ProjectTaskOutcomes.js';
import { PullRequestCollection } from '../collections/PullRequests.js';
import type { DevelopmentRequest } from '../models/DevelopmentRequest.js';
import type { ProjectDecision } from '../models/ProjectDecision.js';
import type { ProjectQuestion } from '../models/ProjectQuestion.js';
import type {
  ProjectAttemptLifecycleState,
  ProjectExecutionEffectiveState,
  ProjectExecutionLink,
  ProjectTaskOutcome,
  ProjectTaskOutcomeState,
} from '../models/ProjectTaskOutcome.js';
import type { PullRequest } from '../models/PullRequest.js';
import type { WorkItem } from '../models/WorkItem.js';

export const PROJECT_SOURCE_TYPES = {
  project: '@happyvertical/smrt-projects:Project',
  specification: '@happyvertical/smrt-projects:ProjectSpecification',
  decision: '@happyvertical/smrt-projects:ProjectDecision',
  question: '@happyvertical/smrt-projects:ProjectQuestion',
  workItem: '@happyvertical/smrt-projects:WorkItem',
  pullRequest: '@happyvertical/smrt-projects:PullRequest',
  developmentRequest: '@happyvertical/smrt-projects:DevelopmentRequest',
  taskOutcome: '@happyvertical/smrt-projects:ProjectTaskOutcome',
  aiRun: '@happyvertical/smrt-core:AiRun',
  taskExcerpt: '@happyvertical/smrt-projects:TaskExcerpt',
} as const;

/** Build the canonical explicit project-scoped read permission slug (`project:<projectId>:read`). */
export function projectContextReadPermission(projectId: string): string {
  return `project:${projectId.trim()}:read`;
}

/** Build an explicit source-scoped read permission slug (`source:<sourceType>[:<sourceId>]:read`). */
export function projectSourceReadPermission(
  sourceType: string,
  sourceId?: string,
): string {
  const cleanType = sourceType.trim();
  const cleanId = sourceId?.trim();
  return cleanId
    ? `source:${cleanType}:${cleanId}:read`
    : `source:${cleanType}:read`;
}

function hasExplicitWorkingContextReadGrant(
  viewer: ReferenceViewer,
  projectId: string,
  reference: ScopedReference,
): boolean {
  const perms = viewer.permissions;
  if (!Array.isArray(perms) || perms.length === 0) return false;
  const granted = new Set(perms.map((p) => String(p).trim()).filter(Boolean));
  const cleanProject = projectId.trim();
  const cleanType = reference.sourceType.trim();
  const cleanId = reference.sourceId.trim();

  if (
    cleanType &&
    cleanId &&
    granted.has(`source:${cleanType}:${cleanId}:read`)
  ) {
    return true;
  }
  if (
    cleanType &&
    granted.has(`source:${cleanType}:read`) &&
    (!cleanProject || !viewer.projectId || viewer.projectId === cleanProject)
  ) {
    return true;
  }
  if (
    cleanProject &&
    (granted.has(`project:${cleanProject}:read`) ||
      granted.has(`projects:${cleanProject}:read`))
  ) {
    return true;
  }
  return false;
}

const EXTERNAL_CLI_PROVIDERS = new Set(['claude-code', 'codex']);
const encoder = new TextEncoder();

export function utf8ByteLength(text: string): number {
  return encoder.encode(text).byteLength;
}

/** Default conservative token estimator (~3.5 UTF-8 bytes per token). */
export function defaultConservativeTokenEstimator(text: string): number {
  if (!text) return 0;
  return Math.ceil(utf8ByteLength(text) / 3.5);
}

export interface WorkingContextBudget {
  maxBytes: number;
  maxTokens: number;
}

export type WorkingContextStatus = 'complete' | 'degraded' | 'budget-blocked';

export interface RetrievalGap {
  source: 'facts' | 'memory' | 'runs' | 'delivery' | 'governance';
  code: string;
  message: string;
  recoverable: boolean;
  occurredAt: string;
}

export interface ProjectFactCandidate {
  id: string;
  text: string;
  revision: string | number;
  confidence?: number;
  domain?: string;
  reference?: ScopedReference;
}

export type ProjectFactRetriever = (input: {
  tenantId: string;
  projectId: string;
  request: string;
  viewer: ReferenceViewer;
  limit: number;
}) => Promise<readonly ProjectFactCandidate[]>;

export type TaskExcerptReader = (input: {
  tenantId: string;
  projectId?: string;
  ref: ScopedReference;
  viewer: ReferenceViewer;
}) => Promise<string | null> | string | null;

export interface ApprovalGateSummary {
  id: string;
  runId?: string;
  taskId?: string;
  label: string;
  status: 'pending';
}

export interface Tier1ProjectContext {
  projectId: string;
  title: string;
  goals: string[];
  governingConstraints: Array<{
    id: string;
    statement: string;
    rationale?: string;
    reference: ScopedReference;
  }>;
}

export interface Tier2ActiveContext {
  activeTasks: Array<{
    taskId: string;
    taskType: string;
    taskState: string;
    title: string;
    summary: string;
    dependsOnTaskIds: string[];
    deliveryRefs: ScopedReference[];
    reference: ScopedReference;
  }>;
  openDeliveries: Array<{
    kind: 'work-item' | 'pull-request' | 'development-request';
    id: string;
    title: string;
    state: string;
    reference: ScopedReference;
  }>;
  unresolvedQuestions: Array<{
    questionId: string;
    prompt: string;
    status: string;
    revision: number;
    reference: ScopedReference;
  }>;
  approvalGates: ApprovalGateSummary[];
  executionLinks: ProjectExecutionLink[];
}

export interface Tier3KnowledgeContext {
  facts: Array<{
    id: string;
    text: string;
    revision: string | number;
    confidence?: number;
    domain?: string;
    reference: ScopedReference;
  }>;
  decisions: Array<{
    decisionId: string;
    question: string;
    outcome: string;
    rationale: string;
    revision: number;
    reference: ScopedReference;
  }>;
}

export interface Tier4ClosedOutcomesContext {
  outcomes: Array<{
    taskId: string;
    title: string;
    summary: string;
    governingOutcome: string;
    inclusionReason: 'active-dependency' | 'reopened' | 'request-match';
    revision: number;
    governingDecisions: Array<{
      decisionId: string;
      question: string;
      outcome: string;
      rationale: string;
      revision: number;
      reference: ScopedReference;
    }>;
    deliveryRefs: ScopedReference[];
    sourceRefs: ScopedReference[];
    reference: ScopedReference;
  }>;
}

export interface Tier5ExcerptPointersContext {
  availableExcerpts: ScopedReference[];
}

export interface AssembledWorkingContext {
  status: WorkingContextStatus;
  projectId: string;
  renderedPrompt: string;
  tiers: {
    tier1: Tier1ProjectContext;
    tier2: Tier2ActiveContext;
    tier3: Tier3KnowledgeContext;
    tier4: Tier4ClosedOutcomesContext;
    tier5: Tier5ExcerptPointersContext;
  };
  usage: {
    utf8Bytes: number;
    estimatedTokens: number;
    maxBytes: number;
    maxTokens: number;
    essentialBytes: number;
    essentialTokens: number;
  };
  retrievalGaps: RetrievalGap[];
  omittedReferences: ScopedReference[];
  blockedReason?: string;
}

export interface AssembleWorkingContextOptions {
  tenantId?: string;
  projectId: string;
  projectType?: string;
  request: string;
  budget: WorkingContextBudget;
  activeTaskIds?: readonly string[];
  explicitGoals?: readonly string[];
  explicitConstraints?: ReadonlyArray<{
    id: string;
    statement: string;
    rationale?: string;
    reference?: ScopedReference;
  }>;
  pendingApprovals?: readonly ApprovalGateSummary[];
  factLimit?: number;
  retrievalTimeoutMs?: number;
  estimateTokens?: (text: string) => number;
  factRetriever?: ProjectFactRetriever;
  referenceResolver?: ScopedReferenceResolverInput;
}

export interface CompactTaskTransitionInput {
  tenantId: string;
  projectId: string;
  taskId: string;
  taskType?: string;
  taskState: ProjectTaskOutcomeState;
  title: string;
  summary: string;
  governingOutcome?: string;
  dependsOnTaskIds?: readonly string[];
  decisionIds?: readonly string[];
  factIds?: readonly string[];
  questionIds?: readonly string[];
  deliveryRefs?: readonly ScopedReference[];
  sourceRefs?: readonly ScopedReference[];
  executionLinks?: readonly ProjectExecutionLink[];
  lastRunId?: string;
  lastAttemptId?: string;
  rawTranscriptOrLog?: string;
  rawExcerptRef?: ScopedReference;
  rawByteCount?: number;
}

export interface ReadTaskExcerptInput {
  tenantId?: string;
  projectId?: string;
  ref: ScopedReference;
  cursor?: number;
  budget: WorkingContextBudget;
  estimateTokens?: (text: string) => number;
  referenceResolver?: ScopedReferenceResolverInput;
}

export interface ReadTaskExcerptResult {
  permitted: boolean;
  ref: ScopedReference;
  excerpt: string;
  nextCursor: number | null;
  hasMore: boolean;
  utf8Bytes: number;
  estimatedTokens: number;
  reason?: string;
}

export interface ReconcileQuestionReplyTargetInput {
  tenantId: string;
  projectId: string;
  questionId: string;
  expectedQuestionRevision?: number;
  taskId?: string;
  attemptId?: string;
  runId?: string;
  expiredAttemptIds?: readonly string[];
}

export interface ReconcileQuestionReplyTargetResult {
  action: 'resume-live-attempt' | 'attach-to-task-revision';
  deadAttemptRejected: boolean;
  questionId: string;
  questionRevision: number;
  questionStatus: string;
  targetTaskId: string | null;
  taskOutcomeRevision: number | null;
  attemptId: string | null;
  previousAttemptId: string | null;
  previousAttemptState: ProjectAttemptLifecycleState | 'unknown';
  runId: string | null;
  runStatus: string | null;
}

export interface ProjectWorkingContextServiceOptions {
  factRetriever?: ProjectFactRetriever;
  excerptReader?: TaskExcerptReader;
  referenceResolver?: ScopedReferenceResolverInput;
  estimateTokens?: (text: string) => number;
  authorizeViewer?: (input: {
    viewer: ReferenceViewer;
    tenantId: string;
    projectId: string;
    reference?: ScopedReference;
  }) => boolean | Promise<boolean>;
}

interface WorkingContextCollections {
  projects: ProjectCollection;
  specifications: ProjectSpecificationCollection;
  decisions: ProjectDecisionCollection;
  questions: ProjectQuestionCollection;
  outcomes: ProjectTaskOutcomeCollection;
  issues: IssueCollection;
  pullRequests: PullRequestCollection;
  developmentRequests: DevelopmentRequestCollection;
}

function getRows(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) return result as Record<string, unknown>[];
  if (result && typeof result === 'object' && 'rows' in result) {
    const rows = (result as { rows?: unknown }).rows;
    if (Array.isArray(rows)) return rows as Record<string, unknown>[];
  }
  return [];
}

function detectExternalCliProvider(run: AiRunRecord): string | undefined {
  const details = run.details ?? {};
  for (const candidate of [
    details.cliProvider,
    details.harness,
    details.externalCliProvider,
    details.provider,
    run.mode,
    run.definitionKey,
  ]) {
    if (typeof candidate !== 'string') continue;
    const normalized = candidate.trim().toLowerCase();
    for (const known of EXTERNAL_CLI_PROVIDERS) {
      if (normalized === known || normalized.includes(known)) {
        return known;
      }
    }
  }
  return undefined;
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'into',
  'onto',
  'continue',
  'working',
  'active',
  'tasks',
  'task',
  'project',
  'implement',
  'update',
  'check',
  'status',
  'please',
  'what',
  'when',
  'where',
  'which',
  'about',
  'next',
  'step',
  'work',
]);

function extractRequestSearchTerms(
  request: string,
  activeTaskIds: ReadonlySet<string>,
): string[] {
  if (!request || !request.trim()) return [];
  const tokens = request
    .split(/[^A-Za-z0-9_-]+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 3);
  const selected: string[] = [];
  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (STOP_WORDS.has(lower)) continue;
    if (activeTaskIds.has(token) || activeTaskIds.has(lower)) continue;
    selected.push(lower);
    if (selected.length >= 6) break;
  }
  return [...new Set(selected)];
}

function renderTier1AndTier2(
  tier1: Tier1ProjectContext,
  tier2: Tier2ActiveContext,
): string {
  const lines: string[] = [];
  lines.push(`# Project: ${tier1.title || tier1.projectId}`);
  if (tier1.goals.length > 0) {
    lines.push('## Goals');
    for (const goal of tier1.goals) lines.push(`- ${goal}`);
  }
  if (tier1.governingConstraints.length > 0) {
    lines.push('## Governing Constraints');
    for (const c of tier1.governingConstraints) {
      lines.push(
        `- [${c.reference.sourceId}@r${String(c.reference.revision)}] ${c.statement}${
          c.rationale ? ` (${c.rationale})` : ''
        }`,
      );
    }
  }
  if (tier2.activeTasks.length > 0) {
    lines.push('## Active Tasks');
    for (const t of tier2.activeTasks) {
      const deps =
        t.dependsOnTaskIds.length > 0
          ? ` [dependsOn: ${t.dependsOnTaskIds.join(', ')}]`
          : '';
      lines.push(
        `- ${t.taskId} (${t.taskState}): ${t.title}${
          t.summary ? ` — ${t.summary}` : ''
        }${deps}`,
      );
    }
  }
  if (tier2.openDeliveries.length > 0) {
    lines.push('## Active Delivery');
    for (const d of tier2.openDeliveries) {
      lines.push(`- [${d.kind}:${d.id}] (${d.state}) ${d.title}`);
    }
  }
  if (tier2.executionLinks.length > 0) {
    lines.push('## Execution State');
    for (const link of tier2.executionLinks) {
      const cli = link.singleCallExternalCli
        ? ` [external-cli:${link.externalCliProvider ?? 'cli'}]`
        : '';
      const attempt = link.attemptId ? ` attempt=${link.attemptId}` : '';
      lines.push(
        `- run=${link.runId} state=${link.effectiveState}${attempt}${cli}`,
      );
    }
  }
  if (tier2.unresolvedQuestions.length > 0) {
    lines.push('## Unresolved Questions');
    for (const q of tier2.unresolvedQuestions) {
      lines.push(
        `- [question:${q.questionId}@r${q.revision}] (${q.status}) ${q.prompt}`,
      );
    }
  }
  if (tier2.approvalGates.length > 0) {
    lines.push('## Pending Approval Gates');
    for (const gate of tier2.approvalGates) {
      lines.push(`- [approval:${gate.id}] ${gate.label}`);
    }
  }
  return lines.join('\n');
}

export class ProjectWorkingContextService {
  private readonly excerptStore = new Map<string, string>();

  private constructor(
    private readonly db: ProjectCollection['db'],
    private readonly collections: WorkingContextCollections,
    private readonly options: ProjectWorkingContextServiceOptions,
  ) {}

  static async create(
    classOptions: SmrtClassOptions,
    options: ProjectWorkingContextServiceOptions = {},
  ): Promise<ProjectWorkingContextService> {
    const projects = await ProjectCollection.create(classOptions);
    const db = projects.db;
    const shared = { ...classOptions, db };
    return new ProjectWorkingContextService(
      db,
      {
        projects,
        specifications: await ProjectSpecificationCollection.create(shared),
        decisions: await ProjectDecisionCollection.create(shared),
        questions: await ProjectQuestionCollection.create(shared),
        outcomes: await ProjectTaskOutcomeCollection.create(shared),
        issues: await IssueCollection.create(shared),
        pullRequests: await PullRequestCollection.create(shared),
        developmentRequests: await DevelopmentRequestCollection.create(shared),
      },
      options,
    );
  }

  /** Register an off-prompt Tier 5 raw log/transcript excerpt for `readTaskExcerpt`. */
  registerExcerptContent(
    tenantId: string,
    ref: ScopedReference,
    content: string,
  ): void {
    const key = JSON.stringify([
      tenantId.trim(),
      ref.sourceType.trim(),
      ref.sourceId.trim(),
    ]);
    this.excerptStore.set(key, content);
  }

  /**
   * Compact a task transition into `ProjectTaskOutcome`, keeping raw logs and
   * transcripts off-prompt in Tier 5 while recording revision-stamped
   * `ScopedReference`s.
   */
  async compactTaskTransition(
    input: CompactTaskTransitionInput,
  ): Promise<ProjectTaskOutcome> {
    const tenantId = input.tenantId.trim();
    const projectId = input.projectId.trim();
    const taskId = input.taskId.trim();
    if (!tenantId || !projectId || !taskId) {
      throw new TypeError(
        'compactTaskTransition requires tenantId, projectId, and taskId.',
      );
    }
    assertTenantReadAllowed(tenantId, 'ProjectWorkingContextService');

    return withTenant({ tenantId }, async () => {
      const existing = await this.collections.outcomes.findByProjectAndTask(
        tenantId,
        projectId,
        taskId,
      );
      const nextRevision = existing ? existing.revision + 1 : 1;

      const sourceRefs: ScopedReference[] = [...(input.sourceRefs ?? [])];
      if (input.rawTranscriptOrLog !== undefined) {
        const excerptRef =
          input.rawExcerptRef ??
          ({
            sourceType: PROJECT_SOURCE_TYPES.taskExcerpt,
            sourceId: `${projectId}:${taskId}:r${nextRevision}`,
            revision: nextRevision,
            label: `Raw transcript/log for ${taskId}`,
          } satisfies ScopedReference);
        this.registerExcerptContent(
          tenantId,
          excerptRef,
          input.rawTranscriptOrLog,
        );
        sourceRefs.push(excerptRef);
      } else if (input.rawExcerptRef) {
        sourceRefs.push(input.rawExcerptRef);
      }

      if (input.decisionIds?.length) {
        const decisions = await this.collections.decisions.list({
          where: {
            tenantId,
            'id in': [...input.decisionIds],
          },
          limit: input.decisionIds.length,
        });
        for (const decision of decisions) {
          sourceRefs.push({
            sourceType: PROJECT_SOURCE_TYPES.decision,
            sourceId: String(decision.id),
            revision: decision.revision,
            label: decision.question.slice(0, 120),
          });
        }
      }

      const rawByteCount =
        input.rawByteCount ??
        (input.rawTranscriptOrLog !== undefined
          ? utf8ByteLength(input.rawTranscriptOrLog)
          : (existing?.rawByteCount ?? 0));
      const summary = input.summary.trim();
      const governingOutcome = (input.governingOutcome ?? '').trim();
      const compactedByteCount = utf8ByteLength(
        `${input.title.trim()}\n${summary}\n${governingOutcome}`,
      );
      const now = new Date();

      if (existing) {
        existing.taskType = input.taskType ?? existing.taskType;
        existing.taskState = input.taskState;
        existing.title = input.title.trim();
        existing.summary = summary;
        existing.governingOutcome = governingOutcome;
        if (input.dependsOnTaskIds !== undefined) {
          existing.setDependsOnTaskIds(input.dependsOnTaskIds);
        }
        if (input.decisionIds !== undefined) {
          existing.setDecisionIds(input.decisionIds);
        }
        if (input.factIds !== undefined) {
          existing.setFactIds(input.factIds);
        }
        if (input.questionIds !== undefined) {
          existing.setQuestionIds(input.questionIds);
        }
        if (input.deliveryRefs !== undefined) {
          existing.setDeliveryRefs([
            ...existing.getDeliveryRefs(),
            ...input.deliveryRefs,
          ]);
        }
        existing.setSourceRefs([...existing.getSourceRefs(), ...sourceRefs]);
        if (input.executionLinks !== undefined) {
          existing.setExecutionLinks(input.executionLinks);
        }
        if (input.lastRunId !== undefined) existing.lastRunId = input.lastRunId;
        if (input.lastAttemptId !== undefined)
          existing.lastAttemptId = input.lastAttemptId;
        existing.rawByteCount = rawByteCount;
        existing.compactedByteCount = compactedByteCount;
        existing.revision = nextRevision;
        if (input.taskState === 'closed') {
          existing.closedAt = existing.closedAt ?? now;
        } else if (input.taskState === 'reopened') {
          existing.reopenedAt = now;
        }
        await existing.save();
        return existing;
      }

      const created = await this.collections.outcomes.create({
        tenantId,
        projectId,
        taskId,
        taskType: input.taskType ?? 'work-item',
        taskState: input.taskState,
        title: input.title.trim(),
        summary,
        governingOutcome,
        dependsOnTaskIds: JSON.stringify(input.dependsOnTaskIds ?? []),
        decisionIds: JSON.stringify(input.decisionIds ?? []),
        factIds: JSON.stringify(input.factIds ?? []),
        questionIds: JSON.stringify(input.questionIds ?? []),
        deliveryRefsJson: JSON.stringify(
          deduplicateScopedReferences(input.deliveryRefs ?? []),
        ),
        sourceRefsJson: JSON.stringify(deduplicateScopedReferences(sourceRefs)),
        executionLinksJson: JSON.stringify(input.executionLinks ?? []),
        lastRunId: input.lastRunId ?? '',
        lastAttemptId: input.lastAttemptId ?? '',
        rawByteCount,
        compactedByteCount,
        revision: 1,
        closedAt: input.taskState === 'closed' ? now : null,
        reopenedAt: input.taskState === 'reopened' ? now : null,
      });
      await created.save();
      return created;
    });
  }

  /** Convenience helper compacting a closed task into a Tier 4 `ProjectTaskOutcome`. */
  async compactClosedTask(
    input: Omit<CompactTaskTransitionInput, 'taskState'>,
  ): Promise<ProjectTaskOutcome> {
    return this.compactTaskTransition({
      ...input,
      taskState: 'closed',
    });
  }

  /**
   * Correlate `_smrt_ai_runs` with `(projectId, taskId, attemptId)`, open
   * `ProjectQuestion`s, pending approval events, and delivery artifacts.
   *
   * Explicitly handles:
   * - assistant turns whose `_smrt_ai_runs` row ended `'done'` while an
   *   approval or `ProjectQuestion` remains pending; and
   * - single-call external CLI turns (`claude-code` / `codex`).
   */
  async correlateProjectRuns(options: {
    tenantId: string;
    projectId: string;
    taskId?: string;
    since?: Date;
    until?: Date;
    limit?: number;
  }): Promise<ProjectExecutionLink[]> {
    const tenantId = options.tenantId.trim();
    const projectId = options.projectId.trim();
    assertTenantReadAllowed(tenantId, 'ProjectWorkingContextService');

    let runs: AiRunRecord[] = [];
    try {
      runs = await listAiRuns(this.db, {
        tenantId,
        since: options.since,
        until: options.until,
        limit: options.limit ?? 200,
      });
    } catch {
      // `_smrt_ai_runs` may not be bootstrapped yet on a fresh database.
      runs = [];
    }

    const [outcomes, openQuestions, pullRequests, issues, devRequests] =
      await withTenant({ tenantId }, () =>
        Promise.all([
          this.collections.outcomes.list({
            where: {
              tenantId,
              projectId,
              ...(options.taskId ? { taskId: options.taskId } : {}),
            },
            limit: 200,
          }),
          this.collections.questions.list({
            where: {
              tenantId,
              metaId: projectId,
              'status in': ['open', 'deferred'],
            },
            limit: 200,
          }),
          this.collections.pullRequests.list({
            where: { tenantId, projectId },
            limit: 100,
          }),
          this.collections.issues.list({
            where: { tenantId, projectId },
            limit: 100,
          }),
          this.collections.developmentRequests.list({
            where: { tenantId, projectId },
            limit: 100,
          }),
        ]),
      );

    const outcomeByRunId = new Map<string, ProjectTaskOutcome>();
    for (const outcome of outcomes) {
      if (outcome.lastRunId) outcomeByRunId.set(outcome.lastRunId, outcome);
      for (const link of outcome.getExecutionLinks()) {
        outcomeByRunId.set(link.runId, outcome);
      }
    }

    const runTagsById = await this.loadRunTags(runs.map((run) => run.id));
    const mergedMeta = (run: AiRunRecord): Record<string, unknown> => ({
      ...(runTagsById.get(run.id) ?? {}),
      ...(run.details ?? {}),
    });

    const projectRuns = runs.filter((run) => {
      const meta = mergedMeta(run);
      const detailsProjectId =
        typeof meta.projectId === 'string' ? meta.projectId : undefined;
      if (detailsProjectId === projectId) {
        if (!options.taskId) return true;
        const detailsTaskId =
          typeof meta.taskId === 'string'
            ? meta.taskId
            : outcomeByRunId.get(run.id)?.taskId;
        return detailsTaskId === options.taskId;
      }
      return outcomeByRunId.has(run.id);
    });

    const pendingApprovalsByRun = await this.loadPendingApprovalEvents(
      projectRuns.map((run) => run.id),
    );

    const prMap = new Map(pullRequests.map((pr) => [String(pr.id), pr]));
    const issueMap = new Map(issues.map((issue) => [String(issue.id), issue]));
    const devReqMap = new Map(devRequests.map((req) => [String(req.id), req]));

    const links: ProjectExecutionLink[] = [];
    for (const run of projectRuns) {
      const details = mergedMeta(run);
      const matchedOutcome = outcomeByRunId.get(run.id);
      const taskId =
        (typeof details.taskId === 'string' && details.taskId.trim()) ||
        matchedOutcome?.taskId ||
        undefined;
      const attemptId =
        (typeof details.attemptId === 'string' && details.attemptId.trim()) ||
        matchedOutcome?.lastAttemptId ||
        undefined;
      const rawAttemptState = details.attemptState;
      const attemptState: ProjectAttemptLifecycleState | undefined =
        rawAttemptState === 'active' ||
        rawAttemptState === 'completed' ||
        rawAttemptState === 'expired' ||
        rawAttemptState === 'terminated'
          ? rawAttemptState
          : undefined;

      const externalCliProvider = detectExternalCliProvider({
        ...run,
        details,
      });
      const singleCallExternalCli =
        Boolean(externalCliProvider || details.externalCli === true) &&
        run.calls <= 1;

      const runPendingQuestions = new Set<string>();
      if (Array.isArray(details.questionIds)) {
        for (const qId of details.questionIds) {
          if (
            typeof qId === 'string' &&
            openQuestions.some((q) => String(q.id) === qId)
          ) {
            runPendingQuestions.add(qId);
          }
        }
      }
      for (const question of openQuestions) {
        const qId = String(question.id);
        const refs = question.getContextReferences();
        const matchesRunOrTask = refs.some(
          (ref) =>
            ref.ref === run.id ||
            (taskId !== undefined &&
              (ref.ref === taskId || ref.ref === `task:${taskId}`)) ||
            (attemptId !== undefined &&
              (ref.ref === attemptId || ref.ref === `attempt:${attemptId}`)),
        );
        if (
          matchesRunOrTask ||
          (matchedOutcome && matchedOutcome.getQuestionIds().includes(qId))
        ) {
          runPendingQuestions.add(qId);
        }
      }

      const pendingApprovals = new Set<string>(
        pendingApprovalsByRun.get(run.id) ?? [],
      );
      if (Array.isArray(details.pendingApprovalIds)) {
        for (const approvalId of details.pendingApprovalIds) {
          if (typeof approvalId === 'string' && approvalId.trim()) {
            pendingApprovals.add(approvalId.trim());
          }
        }
      }

      const deliveryRefs: ScopedReference[] = [
        ...(matchedOutcome?.getDeliveryRefs() ?? []),
      ];
      if (
        typeof details.pullRequestId === 'string' &&
        prMap.has(details.pullRequestId)
      ) {
        const pr = prMap.get(details.pullRequestId) as PullRequest;
        deliveryRefs.push(toPullRequestRef(pr));
      }
      if (
        typeof details.issueId === 'string' &&
        issueMap.has(details.issueId)
      ) {
        const issue = issueMap.get(details.issueId) as WorkItem;
        deliveryRefs.push(toWorkItemRef(issue));
      }
      if (
        typeof details.workItemId === 'string' &&
        issueMap.has(details.workItemId)
      ) {
        const issue = issueMap.get(details.workItemId) as WorkItem;
        deliveryRefs.push(toWorkItemRef(issue));
      }
      if (
        typeof details.developmentRequestId === 'string' &&
        devReqMap.has(details.developmentRequestId)
      ) {
        const req = devReqMap.get(
          details.developmentRequestId,
        ) as DevelopmentRequest;
        deliveryRefs.push(toDevelopmentRequestRef(req));
      }

      let effectiveState: ProjectExecutionEffectiveState;
      if (
        run.status === 'waiting-approval' ||
        (run.status === 'done' && pendingApprovals.size > 0)
      ) {
        effectiveState = 'waiting-approval';
      } else if (
        (run.status === 'done' || run.status === 'running') &&
        runPendingQuestions.size > 0
      ) {
        effectiveState = 'awaiting-question';
      } else if (run.status === 'running') {
        effectiveState = 'running';
      } else if (run.status === 'failed') {
        effectiveState = 'failed';
      } else if (run.status === 'stopped' || run.status === 'cancelled') {
        effectiveState = 'stopped';
      } else if (singleCallExternalCli) {
        effectiveState = 'external-cli-turn';
      } else {
        effectiveState = 'completed';
      }

      links.push({
        runId: run.id,
        runType: run.type,
        runStatus: run.status,
        effectiveState,
        projectId,
        ...(taskId && { taskId }),
        ...(attemptId && { attemptId }),
        ...(attemptState && { attemptState }),
        ...(externalCliProvider && { externalCliProvider }),
        singleCallExternalCli,
        pendingQuestionIds: [...runPendingQuestions],
        pendingApprovalIds: [...pendingApprovals],
        deliveryRefs: deduplicateScopedReferences(deliveryRefs),
        recordedAt: (run.finishedAt ?? run.createdAt).toISOString(),
      });
    }

    return links;
  }

  /**
   * Assemble a 5-tier byte- and token-bounded working context for `viewer`.
   *
   * - Never silently drops essential Tier 1/2 constraints, unresolved questions,
   *   or approval gates (`status: 'budget-blocked'`).
   * - Isolates Tier 3 fact/memory retrieval failures into `retrievalGaps`
   *   (`status: 'degraded'`) while returning verified task/PR/question state.
   * - Loads Tier 4 closed-task outcomes ONLY when depended on by active work,
   *   reopened, or matched by `request` (strictly `O(1)` wrt unrelated closed tasks).
   * - Enforces live viewer permissions on every `ScopedReference`.
   */
  async assembleWorkingContext(
    viewer: ReferenceViewer,
    options: AssembleWorkingContextOptions,
  ): Promise<AssembledWorkingContext> {
    const projectId = options.projectId.trim();
    const tenantId = (options.tenantId ?? viewer.tenantId ?? '').trim();
    if (!projectId) {
      throw new TypeError('assembleWorkingContext requires projectId.');
    }
    if (!tenantId || viewer.tenantId !== tenantId) {
      throw new Error(
        'Viewer tenant mismatch: working context requires matching tenant scope.',
      );
    }
    if (!viewer.principalId?.trim()) {
      throw new Error('Viewer principalId is required.');
    }
    if (
      this.options.authorizeViewer &&
      (await this.options.authorizeViewer({
        viewer,
        tenantId,
        projectId,
      })) !== true
    ) {
      throw new Error('Viewer is not authorized to read this project context.');
    }
    assertTenantReadAllowed(tenantId, 'ProjectWorkingContextService');

    const estimateTokens =
      options.estimateTokens ??
      this.options.estimateTokens ??
      defaultConservativeTokenEstimator;
    const maxBytes = Math.max(1, Math.floor(options.budget.maxBytes));
    const maxTokens = Math.max(1, Math.floor(options.budget.maxTokens));
    const resolver = this.buildCompositeResolver(
      tenantId,
      projectId,
      options.referenceResolver,
    );

    const retrievalGaps: RetrievalGap[] = [];
    const omittedReferences: ScopedReference[] = [];

    const [
      project,
      specification,
      allDecisions,
      openQuestions,
      activeOutcomes,
      reopenedOutcomes,
      openIssues,
      pullRequests,
      devRequests,
      executionLinks,
    ] = await withTenant({ tenantId }, () =>
      Promise.all([
        this.collections.projects.findOne({
          where: { id: projectId, tenantId },
        }),
        this.collections.specifications.findOne({
          where: {
            tenantId,
            metaType: options.projectType ?? PROJECT_SOURCE_TYPES.project,
            metaId: projectId,
          },
        }),
        this.collections.decisions.list({
          where: {
            tenantId,
            metaId: projectId,
            status: 'decided',
          },
          orderBy: 'createdAt ASC',
          limit: 100,
        }),
        this.collections.questions.list({
          where: {
            tenantId,
            metaId: projectId,
            'status in': ['open', 'deferred'],
          },
          orderBy: 'createdAt ASC',
          limit: 100,
        }),
        this.collections.outcomes.listActiveForProject(tenantId, projectId),
        this.collections.outcomes.listReopenedForProject(tenantId, projectId),
        this.collections.issues.list({
          where: { tenantId, projectId, state: 'open' },
          limit: 100,
        }),
        this.collections.pullRequests.list({
          where: { tenantId, projectId, state: 'open' },
          limit: 100,
        }),
        this.collections.developmentRequests.list({
          where: {
            tenantId,
            projectId,
            'status in': ['submitted', 'triaged', 'accepted', 'in_progress'],
          },
          limit: 100,
        }),
        this.correlateProjectRuns({ tenantId, projectId, limit: 100 }),
      ]),
    );

    // Identify decisions bound solely to specific closed tasks so Tier 1 stays
    // concise and task-specific closed decisions surface via Tier 4 dependencies.
    const activeOutcomeFilter = options.activeTaskIds?.length
      ? new Set(options.activeTaskIds.map((id) => id.trim()))
      : null;
    const filteredActiveOutcomes = activeOutcomeFilter
      ? activeOutcomes.filter((o) => activeOutcomeFilter.has(o.taskId))
      : activeOutcomes;

    // Tier 1: Project goals & project-wide governing constraints (gated on live viewer access).
    const projectRef: ScopedReference = {
      sourceType: PROJECT_SOURCE_TYPES.project,
      sourceId: projectId,
      revision: 1,
    };
    const [projectRes] = await resolveScopedReferencesForViewer(
      viewer,
      [projectRef],
      resolver,
    );
    const canReadProjectMeta = projectRes?.permitted === true;

    let canReadSpecification = false;
    if (specification) {
      const [specRes] = await resolveScopedReferencesForViewer(
        viewer,
        [
          {
            sourceType: PROJECT_SOURCE_TYPES.specification,
            sourceId: String(specification.id),
            revision: 1,
          },
        ],
        resolver,
      );
      canReadSpecification = specRes?.permitted === true;
    }

    const goals: string[] = [];
    if (canReadProjectMeta && project?.description?.trim()) {
      goals.push(project.description.trim());
    }
    if (canReadSpecification && specification?.summary?.trim()) {
      goals.push(specification.summary.trim());
    }
    if (canReadProjectMeta) {
      for (const explicitGoal of options.explicitGoals ?? []) {
        if (explicitGoal.trim()) goals.push(explicitGoal.trim());
      }
    }

    const projectWideDecisions = allDecisions.filter((decision) => {
      const refs = decision.getContextReferences();
      return !refs.some(
        (ref) => ref.kind === 'other' && ref.ref.startsWith('task:'),
      );
    });
    const tier1ConstraintCandidates = [
      ...projectWideDecisions.map((decision) => ({
        id: String(decision.id),
        statement: `${decision.question} => ${decision.outcome}`,
        ...(decision.rationale ? { rationale: decision.rationale } : {}),
        reference: toDecisionRef(decision),
      })),
      ...(options.explicitConstraints ?? []).map((constraint) => ({
        id: constraint.id,
        statement: constraint.statement,
        ...(constraint.rationale ? { rationale: constraint.rationale } : {}),
        reference:
          constraint.reference ??
          ({
            sourceType: PROJECT_SOURCE_TYPES.decision,
            sourceId: constraint.id,
            revision: 1,
            label: constraint.statement.slice(0, 120),
          } satisfies ScopedReference),
      })),
    ];

    const tier1Resolutions = await resolveScopedReferencesForViewer(
      viewer,
      tier1ConstraintCandidates.map((item) => item.reference),
      resolver,
    );
    const permittedTier1Constraints = tier1ConstraintCandidates.filter(
      (_, idx) => tier1Resolutions[idx]?.permitted === true,
    );

    const tier1: Tier1ProjectContext = {
      projectId,
      title:
        (canReadProjectMeta ? project?.title : undefined) ||
        (canReadSpecification ? specification?.title : undefined) ||
        projectId,
      goals: [...new Set(goals)],
      governingConstraints: permittedTier1Constraints,
    };

    // Tier 2: Active tasks, open deliveries, unresolved questions, approval gates, and execution links.
    const activeTaskRefs = filteredActiveOutcomes.map(toTaskOutcomeRef);
    const activeTaskResolutions = await resolveScopedReferencesForViewer(
      viewer,
      activeTaskRefs,
      resolver,
    );
    const permittedActiveOutcomes = filteredActiveOutcomes.filter(
      (_, idx) => activeTaskResolutions[idx]?.permitted === true,
    );

    const deliveryCandidates: Array<{
      kind: 'work-item' | 'pull-request' | 'development-request';
      id: string;
      title: string;
      state: string;
      reference: ScopedReference;
    }> = [
      ...openIssues.map((issue) => ({
        kind: 'work-item' as const,
        id: String(issue.id),
        title: issue.title,
        state: issue.state,
        reference: toWorkItemRef(issue),
      })),
      ...pullRequests.map((pr) => ({
        kind: 'pull-request' as const,
        id: String(pr.id),
        title: pr.title,
        state: pr.merged ? 'merged' : pr.state,
        reference: toPullRequestRef(pr),
      })),
      ...devRequests.map((req) => ({
        kind: 'development-request' as const,
        id: String(req.id),
        title: req.title ?? req.description.slice(0, 80),
        state: req.status,
        reference: toDevelopmentRequestRef(req),
      })),
    ];
    const deliveryResolutions = await resolveScopedReferencesForViewer(
      viewer,
      deliveryCandidates.map((item) => item.reference),
      resolver,
    );
    const permittedDeliveries = deliveryCandidates.filter(
      (_, idx) => deliveryResolutions[idx]?.permitted === true,
    );

    const questionRefs = openQuestions.map(toQuestionRef);
    const questionResolutions = await resolveScopedReferencesForViewer(
      viewer,
      questionRefs,
      resolver,
    );
    const permittedQuestions = openQuestions
      .filter((_, idx) => questionResolutions[idx]?.permitted === true)
      .map((q) => ({
        questionId: String(q.id),
        prompt: q.prompt,
        status: q.status,
        revision: q.revision,
        reference: toQuestionRef(q),
      }));

    const runLinkResolutions = await resolveScopedReferencesForViewer(
      viewer,
      executionLinks.map((link) => ({
        sourceType: PROJECT_SOURCE_TYPES.aiRun,
        sourceId: link.runId,
        revision: link.runStatus,
      })),
      resolver,
    );
    const permittedExecutionLinks = executionLinks.filter(
      (_, idx) => runLinkResolutions[idx]?.permitted === true,
    );

    const approvalGatesMap = new Map<string, ApprovalGateSummary>();
    if (canReadProjectMeta) {
      for (const gate of options.pendingApprovals ?? []) {
        approvalGatesMap.set(gate.id, gate);
      }
    }
    for (const link of permittedExecutionLinks) {
      for (const approvalId of link.pendingApprovalIds) {
        if (!approvalGatesMap.has(approvalId)) {
          approvalGatesMap.set(approvalId, {
            id: approvalId,
            runId: link.runId,
            ...(link.taskId && { taskId: link.taskId }),
            label: `Pending approval ${approvalId} on run ${link.runId}`,
            status: 'pending',
          });
        }
      }
    }

    const activeExecutionLinks = permittedExecutionLinks.filter(
      (link) =>
        link.effectiveState === 'running' ||
        link.effectiveState === 'waiting-approval' ||
        link.effectiveState === 'awaiting-question' ||
        link.effectiveState === 'external-cli-turn',
    );

    const tier2: Tier2ActiveContext = {
      activeTasks: permittedActiveOutcomes.map((outcome) => ({
        taskId: outcome.taskId,
        taskType: outcome.taskType,
        taskState: outcome.taskState,
        title: outcome.title,
        summary: outcome.summary,
        dependsOnTaskIds: outcome.getDependsOnTaskIds(),
        deliveryRefs: outcome.getDeliveryRefs(),
        reference: toTaskOutcomeRef(outcome),
      })),
      openDeliveries: permittedDeliveries,
      unresolvedQuestions: permittedQuestions,
      approvalGates: [...approvalGatesMap.values()],
      executionLinks: activeExecutionLinks,
    };

    // Essential budget gate: Tier 1 + Tier 2 MUST fit; never silently drop them!
    const essentialPrompt = renderTier1AndTier2(tier1, tier2);
    const essentialBytes = utf8ByteLength(essentialPrompt);
    const essentialTokens = estimateTokens(essentialPrompt);

    if (essentialBytes > maxBytes || essentialTokens > maxTokens) {
      return {
        status: 'budget-blocked',
        projectId,
        renderedPrompt: '',
        tiers: {
          tier1,
          tier2,
          tier3: { facts: [], decisions: [] },
          tier4: { outcomes: [] },
          tier5: { availableExcerpts: [] },
        },
        usage: {
          utf8Bytes: 0,
          estimatedTokens: 0,
          maxBytes,
          maxTokens,
          essentialBytes,
          essentialTokens,
        },
        retrievalGaps,
        omittedReferences,
        blockedReason: `Essential Tier 1/2 constraints and gates require ${essentialBytes} bytes / ${essentialTokens} tokens, exceeding budget ${maxBytes} bytes / ${maxTokens} tokens.`,
      };
    }

    // Tier 4: Closed-task outcomes loaded ONLY for active dependencies, reopened tasks, or specific request matches.
    const activeTaskIdSet = new Set(
      permittedActiveOutcomes.map((o) => o.taskId),
    );
    const dependencyTaskIds = [
      ...new Set(
        permittedActiveOutcomes.flatMap((o) => o.getDependsOnTaskIds()),
      ),
    ].filter((id) => !activeTaskIdSet.has(id));

    const searchTerms = extractRequestSearchTerms(
      options.request,
      activeTaskIdSet,
    );

    const [dependencyOutcomes, requestMatchedOutcomes] = await Promise.all([
      this.collections.outcomes.listByTaskIds(
        tenantId,
        projectId,
        dependencyTaskIds,
      ),
      this.collections.outcomes.searchClosedMatchingRequest(
        tenantId,
        projectId,
        searchTerms,
        5,
      ),
    ]);

    const selectedTier4Map = new Map<
      string,
      {
        outcome: ProjectTaskOutcome;
        reason: 'active-dependency' | 'reopened' | 'request-match';
      }
    >();
    for (const outcome of dependencyOutcomes) {
      if (outcome.taskState === 'closed' || outcome.taskState === 'reopened') {
        selectedTier4Map.set(outcome.taskId, {
          outcome,
          reason: 'active-dependency',
        });
      }
    }
    for (const outcome of reopenedOutcomes) {
      if (
        !activeTaskIdSet.has(outcome.taskId) &&
        !selectedTier4Map.has(outcome.taskId)
      ) {
        selectedTier4Map.set(outcome.taskId, {
          outcome,
          reason: 'reopened',
        });
      }
    }
    for (const outcome of requestMatchedOutcomes) {
      if (
        !activeTaskIdSet.has(outcome.taskId) &&
        !selectedTier4Map.has(outcome.taskId)
      ) {
        selectedTier4Map.set(outcome.taskId, {
          outcome,
          reason: 'request-match',
        });
      }
    }

    const decisionById = new Map(allDecisions.map((d) => [String(d.id), d]));
    const neededDecisionIds = [
      ...new Set(
        [...selectedTier4Map.values()].flatMap(({ outcome }) =>
          outcome.getDecisionIds(),
        ),
      ),
    ].filter((id) => !decisionById.has(id));
    if (neededDecisionIds.length > 0) {
      const loadedDecisions = await withTenant({ tenantId }, () =>
        this.collections.decisions.list({
          where: { tenantId, 'id in': neededDecisionIds },
          limit: neededDecisionIds.length,
        }),
      );
      for (const d of loadedDecisions) {
        decisionById.set(String(d.id), d);
      }
    }

    const tier4Candidates: Tier4ClosedOutcomesContext['outcomes'] = [];
    const tier5ExcerptCandidates: ScopedReference[] = [];

    for (const outcome of permittedActiveOutcomes) {
      for (const ref of outcome.getSourceRefs()) {
        if (ref.sourceType === PROJECT_SOURCE_TYPES.taskExcerpt) {
          tier5ExcerptCandidates.push(ref);
        }
      }
    }

    for (const { outcome, reason } of selectedTier4Map.values()) {
      const outcomeRef = toTaskOutcomeRef(outcome);
      const [outcomeRes] = await resolveScopedReferencesForViewer(
        viewer,
        [outcomeRef],
        resolver,
      );
      if (!outcomeRes?.permitted) continue;

      const sourceRefs = outcome.getSourceRefs();
      const sourceResolutions = await resolveScopedReferencesForViewer(
        viewer,
        sourceRefs,
        resolver,
      );
      const permittedSourceRefs = sourceRefs.filter(
        (_, idx) => sourceResolutions[idx]?.permitted === true,
      );
      const hasRevokedNonExcerptSource = sourceRefs.some(
        (ref, idx) =>
          ref.sourceType !== PROJECT_SOURCE_TYPES.taskExcerpt &&
          sourceResolutions[idx]?.permitted !== true,
      );

      for (const ref of permittedSourceRefs) {
        if (ref.sourceType === PROJECT_SOURCE_TYPES.taskExcerpt) {
          tier5ExcerptCandidates.push(ref);
        }
      }

      const governingDecisions: Tier4ClosedOutcomesContext['outcomes'][number]['governingDecisions'] =
        [];
      let decisionRevoked = false;
      for (const decisionId of outcome.getDecisionIds()) {
        const decision = decisionById.get(decisionId);
        const decisionRef = decision
          ? toDecisionRef(decision)
          : ({
              sourceType: PROJECT_SOURCE_TYPES.decision,
              sourceId: decisionId,
              revision: 1,
            } satisfies ScopedReference);
        const [decRes] = await resolveScopedReferencesForViewer(
          viewer,
          [decisionRef],
          resolver,
        );
        if (!decRes?.permitted) {
          decisionRevoked = true;
          continue;
        }
        if (decision) {
          governingDecisions.push({
            decisionId,
            question: decision.question,
            outcome: decision.outcome,
            rationale: decision.rationale,
            revision: decision.revision,
            reference: decisionRef,
          });
        }
      }

      const deliveryRefs = outcome.getDeliveryRefs();
      const deliveryRes = await resolveScopedReferencesForViewer(
        viewer,
        deliveryRefs,
        resolver,
      );
      const permittedOutcomeDeliveries = deliveryRefs.filter(
        (_, idx) => deliveryRes[idx]?.permitted === true,
      );

      tier4Candidates.push({
        taskId: outcome.taskId,
        title: outcome.title,
        // Never leak distilled governing prose derived from a revoked decision/source!
        summary:
          hasRevokedNonExcerptSource || decisionRevoked ? '' : outcome.summary,
        governingOutcome:
          hasRevokedNonExcerptSource || decisionRevoked
            ? ''
            : outcome.governingOutcome,
        inclusionReason: reason,
        revision: outcome.revision,
        governingDecisions,
        deliveryRefs: permittedOutcomeDeliveries,
        sourceRefs: permittedSourceRefs,
        reference: outcomeRef,
      });
    }

    // Tier 3: Request-relevant recent facts and task-scoped decisions (with failure isolation!).
    const factRetriever = options.factRetriever ?? this.options.factRetriever;
    let retrievedFacts: readonly ProjectFactCandidate[] = [];
    if (factRetriever) {
      try {
        const call = factRetriever({
          tenantId,
          projectId,
          request: options.request,
          viewer,
          limit: options.factLimit ?? 10,
        });
        retrievedFacts = options.retrievalTimeoutMs
          ? await withTimeout(call, options.retrievalTimeoutMs)
          : await call;
      } catch (error) {
        retrievalGaps.push({
          source: 'facts',
          code:
            error instanceof RetrievalTimeoutError
              ? 'FACT_RETRIEVAL_TIMEOUT'
              : 'FACT_RETRIEVAL_FAILED',
          message: error instanceof Error ? error.message : String(error),
          recoverable: true,
          occurredAt: new Date().toISOString(),
        });
      }
    }

    const normalizedFactEntries = retrievedFacts.map((fact) => ({
      ...fact,
      reference:
        fact.reference ??
        ({
          sourceType: '@happyvertical/smrt-facts:Fact',
          sourceId: fact.id,
          revision: fact.revision,
          label: fact.text.slice(0, 120),
        } satisfies ScopedReference),
    }));
    const factResolutions = await resolveScopedReferencesForViewer(
      viewer,
      normalizedFactEntries.map((entry) => entry.reference),
      resolver,
    );
    const permittedFacts = normalizedFactEntries.filter(
      (_, idx) => factResolutions[idx]?.permitted === true,
    );

    // Task-scoped decisions relevant to active tasks (not already in Tier 1).
    const tier1DecisionIds = new Set(
      tier1.governingConstraints.map((c) => c.id),
    );
    const tier4DecisionIds = new Set(
      tier4Candidates.flatMap((o) =>
        o.governingDecisions.map((d) => d.decisionId),
      ),
    );
    const tier3DecisionModels = allDecisions.filter((decision) => {
      const id = String(decision.id);
      if (tier1DecisionIds.has(id) || tier4DecisionIds.has(id)) return false;
      const refs = decision.getContextReferences();
      return refs.some(
        (ref) =>
          ref.kind === 'other' &&
          ref.ref.startsWith('task:') &&
          activeTaskIdSet.has(ref.ref.slice('task:'.length)),
      );
    });
    const tier3DecisionRes = await resolveScopedReferencesForViewer(
      viewer,
      tier3DecisionModels.map(toDecisionRef),
      resolver,
    );
    const permittedTier3Decisions = tier3DecisionModels
      .filter((_, idx) => tier3DecisionRes[idx]?.permitted === true)
      .map((d) => ({
        decisionId: String(d.id),
        question: d.question,
        outcome: d.outcome,
        rationale: d.rationale,
        revision: d.revision,
        reference: toDecisionRef(d),
      }));

    // Greedy budget packing: pack Tier 4 active dependencies first, then Tier 3 facts/decisions, then remaining Tier 4.
    let assembledText = essentialPrompt;
    let currentBytes = essentialBytes;
    let currentTokens = essentialTokens;

    const tryAppendSectionLine = (
      header: string,
      sectionAdded: { value: boolean },
      line: string,
      ref: ScopedReference,
    ): boolean => {
      const addition = sectionAdded.value
        ? `\n${line}`
        : `\n${header}\n${line}`;
      const nextText = assembledText + addition;
      const nextBytes = utf8ByteLength(nextText);
      const nextTokens = estimateTokens(nextText);
      if (nextBytes > maxBytes || nextTokens > maxTokens) {
        omittedReferences.push(ref);
        return false;
      }
      assembledText = nextText;
      currentBytes = nextBytes;
      currentTokens = nextTokens;
      sectionAdded.value = true;
      return true;
    };

    const fittedTier4: Tier4ClosedOutcomesContext['outcomes'] = [];
    const tier4Added = { value: false };
    const orderedTier4 = [...tier4Candidates].sort((a, b) => {
      const rank = (r: typeof a.inclusionReason) =>
        r === 'active-dependency' ? 0 : r === 'reopened' ? 1 : 2;
      return rank(a.inclusionReason) - rank(b.inclusionReason);
    });

    for (const item of orderedTier4) {
      const decisionNotes = item.governingDecisions
        .map(
          (d) =>
            `decision ${d.decisionId}@r${d.revision}: ${d.question} => ${d.outcome}${
              d.rationale ? ` (${d.rationale})` : ''
            }`,
        )
        .join('; ');
      const bodyParts = [
        item.title,
        item.governingOutcome || item.summary,
        decisionNotes,
      ].filter(Boolean);
      const line = `- [${item.taskId}@r${item.revision}] (${item.inclusionReason}) ${bodyParts.join(' — ')}`;
      if (
        tryAppendSectionLine(
          '## Relevant Closed Task Outcomes',
          tier4Added,
          line,
          item.reference,
        )
      ) {
        fittedTier4.push(item);
      }
    }

    const fittedTier3Decisions: Tier3KnowledgeContext['decisions'] = [];
    const fittedTier3Facts: Tier3KnowledgeContext['facts'] = [];
    const tier3Added = { value: false };

    for (const decision of permittedTier3Decisions) {
      const line = `- [decision:${decision.decisionId}@r${decision.revision}] ${decision.question} => ${decision.outcome}`;
      if (
        tryAppendSectionLine(
          '## Relevant Facts & Decisions',
          tier3Added,
          line,
          decision.reference,
        )
      ) {
        fittedTier3Decisions.push(decision);
      }
    }

    for (const fact of permittedFacts) {
      const line = `- [fact:${fact.id}@r${String(fact.revision)}] ${fact.text}`;
      if (
        tryAppendSectionLine(
          '## Relevant Facts & Decisions',
          tier3Added,
          line,
          fact.reference,
        )
      ) {
        fittedTier3Facts.push(fact);
      }
    }

    const dedupedExcerpts = deduplicateScopedReferences(tier5ExcerptCandidates);
    const excerptResolutions = await resolveScopedReferencesForViewer(
      viewer,
      dedupedExcerpts,
      resolver,
    );
    const permittedExcerpts = dedupedExcerpts.filter(
      (_, idx) => excerptResolutions[idx]?.permitted === true,
    );

    return {
      status: retrievalGaps.length > 0 ? 'degraded' : 'complete',
      projectId,
      renderedPrompt: assembledText,
      tiers: {
        tier1,
        tier2,
        tier3: {
          facts: fittedTier3Facts,
          decisions: fittedTier3Decisions,
        },
        tier4: {
          outcomes: fittedTier4,
        },
        tier5: {
          availableExcerpts: permittedExcerpts,
        },
      },
      usage: {
        utf8Bytes: currentBytes,
        estimatedTokens: currentTokens,
        maxBytes,
        maxTokens,
        essentialBytes,
        essentialTokens,
      },
      retrievalGaps,
      omittedReferences: deduplicateScopedReferences(omittedReferences),
    };
  }

  /**
   * Read an off-prompt Tier 5 raw log, tool output, or transcript excerpt under
   * live viewer permissions and byte/token bounds.
   */
  async readTaskExcerpt(
    viewer: ReferenceViewer,
    input: ReadTaskExcerptInput,
  ): Promise<ReadTaskExcerptResult> {
    const tenantId = (input.tenantId ?? viewer.tenantId ?? '').trim();
    if (!tenantId || viewer.tenantId !== tenantId) {
      return {
        permitted: false,
        ref: input.ref,
        excerpt: '',
        nextCursor: null,
        hasMore: false,
        utf8Bytes: 0,
        estimatedTokens: 0,
        reason: 'tenant-mismatch',
      };
    }

    const resolver = this.buildCompositeResolver(
      tenantId,
      input.projectId ?? viewer.projectId ?? '',
      input.referenceResolver,
    );
    const [resolution] = await resolveScopedReferencesForViewer(
      viewer,
      [input.ref],
      resolver,
    );
    if (!resolution?.permitted) {
      return {
        permitted: false,
        ref: input.ref,
        excerpt: '',
        nextCursor: null,
        hasMore: false,
        utf8Bytes: 0,
        estimatedTokens: 0,
        reason: resolution?.reason ?? 'unauthorized',
      };
    }

    const storeKey = JSON.stringify([
      tenantId,
      input.ref.sourceType.trim(),
      input.ref.sourceId.trim(),
    ]);
    let content: string | null = this.excerptStore.get(storeKey) ?? null;
    if (content === null && this.options.excerptReader) {
      content = await this.options.excerptReader({
        tenantId,
        projectId: input.projectId,
        ref: input.ref,
        viewer,
      });
    }
    if (content === null) {
      return {
        permitted: false,
        ref: input.ref,
        excerpt: '',
        nextCursor: null,
        hasMore: false,
        utf8Bytes: 0,
        estimatedTokens: 0,
        reason: 'not-found',
      };
    }

    const estimateTokens =
      input.estimateTokens ??
      this.options.estimateTokens ??
      defaultConservativeTokenEstimator;
    const maxBytes = Math.max(1, Math.floor(input.budget.maxBytes));
    const maxTokens = Math.max(1, Math.floor(input.budget.maxTokens));
    const codePoints = Array.from(content);
    const start = Math.max(
      0,
      Math.min(codePoints.length, Math.floor(input.cursor ?? 0)),
    );

    let end = start;
    let slice = '';
    while (end < codePoints.length) {
      const candidate = slice + codePoints[end];
      if (
        utf8ByteLength(candidate) > maxBytes ||
        estimateTokens(candidate) > maxTokens
      ) {
        break;
      }
      slice = candidate;
      end += 1;
    }

    const hasMore = end < codePoints.length;
    return {
      permitted: true,
      ref: input.ref,
      excerpt: slice,
      nextCursor: hasMore ? end : null,
      hasMore,
      utf8Bytes: utf8ByteLength(slice),
      estimatedTokens: estimateTokens(slice),
    };
  }

  /**
   * Reconcile a `ProjectQuestion` reply target so answers arriving after an
   * `attemptId` or `runId` has expired/terminated attach safely to the durable
   * question & task revision rather than injecting into a dead attempt.
   */
  async reconcileQuestionReplyTarget(
    input: ReconcileQuestionReplyTargetInput,
  ): Promise<ReconcileQuestionReplyTargetResult> {
    const tenantId = input.tenantId.trim();
    const projectId = input.projectId.trim();
    const questionId = input.questionId.trim();
    assertTenantReadAllowed(tenantId, 'ProjectWorkingContextService');

    const question = await withTenant({ tenantId }, () =>
      this.collections.questions.findOne({
        where: { id: questionId, tenantId },
      }),
    );
    if (!question) {
      throw new Error(`ProjectQuestion not found: ${questionId}`);
    }
    if (
      input.expectedQuestionRevision !== undefined &&
      question.revision !== input.expectedQuestionRevision
    ) {
      throw new Error(
        `ProjectQuestion ${questionId} revision mismatch: expected ${input.expectedQuestionRevision}, found ${question.revision}.`,
      );
    }

    const expiredSet = new Set(
      (input.expiredAttemptIds ?? []).map((id) => id.trim()).filter(Boolean),
    );

    let outcome: ProjectTaskOutcome | null = null;
    if (input.taskId) {
      outcome = await this.collections.outcomes.findByProjectAndTask(
        tenantId,
        projectId,
        input.taskId,
      );
    } else {
      const candidates = await withTenant({ tenantId }, () =>
        this.collections.outcomes.list({
          where: { tenantId, projectId },
          limit: 100,
        }),
      );
      outcome =
        candidates.find(
          (candidate) =>
            candidate.getQuestionIds().includes(questionId) ||
            (input.attemptId !== undefined &&
              candidate.lastAttemptId === input.attemptId),
        ) ?? null;
    }

    let run: AiRunRecord | null = null;
    const runId = input.runId?.trim() || outcome?.lastRunId || null;
    if (runId) {
      try {
        const found = await listAiRuns(this.db, {
          id: runId,
          tenantId,
          limit: 1,
        });
        run = found[0] ?? null;
      } catch {
        run = null;
      }
    }

    const attemptId = input.attemptId?.trim() || outcome?.lastAttemptId || null;
    const linkForAttempt = outcome
      ?.getExecutionLinks()
      .find(
        (link) =>
          (attemptId !== null && link.attemptId === attemptId) ||
          (runId !== null && link.runId === runId),
      );

    let attemptState: ProjectAttemptLifecycleState | 'unknown' =
      linkForAttempt?.attemptState ?? 'unknown';
    if (attemptId && expiredSet.has(attemptId)) {
      attemptState = 'expired';
    } else if (
      run &&
      (run.status === 'failed' ||
        run.status === 'stopped' ||
        run.status === 'cancelled')
    ) {
      attemptState =
        attemptState === 'expired' ? 'expired' : ('terminated' as const);
    } else if (run && run.status === 'done') {
      attemptState =
        attemptState === 'expired' || attemptState === 'terminated'
          ? attemptState
          : 'completed';
    } else if (
      attemptId &&
      attemptState === 'unknown' &&
      run &&
      (run.status === 'running' || run.status === 'waiting-approval')
    ) {
      attemptState = 'active';
    }

    const isLiveAttempt =
      Boolean(attemptId) &&
      attemptState === 'active' &&
      run !== null &&
      (run.status === 'running' || run.status === 'waiting-approval');

    if (isLiveAttempt) {
      return {
        action: 'resume-live-attempt',
        deadAttemptRejected: false,
        questionId,
        questionRevision: question.revision,
        questionStatus: question.status,
        targetTaskId: outcome?.taskId ?? input.taskId ?? null,
        taskOutcomeRevision: outcome?.revision ?? null,
        attemptId,
        previousAttemptId: attemptId,
        previousAttemptState: 'active',
        runId: run?.id ?? runId,
        runStatus: run?.status ?? null,
      };
    }

    let updatedOutcomeRevision: number | null = outcome?.revision ?? null;
    const targetTaskId = outcome?.taskId ?? input.taskId ?? null;
    if (outcome) {
      await withTenant({ tenantId }, async () => {
        const questionIds = new Set(outcome.getQuestionIds());
        questionIds.add(questionId);
        outcome.setQuestionIds([...questionIds]);
        outcome.setSourceRefs([
          ...outcome.getSourceRefs(),
          toQuestionRef(question),
        ]);
        if (attemptId) {
          const updatedLinks = outcome.getExecutionLinks().map((link) =>
            link.attemptId === attemptId
              ? {
                  ...link,
                  attemptState:
                    attemptState === 'unknown' ? 'expired' : attemptState,
                  pendingQuestionIds: link.pendingQuestionIds.filter(
                    (id) => id !== questionId,
                  ),
                }
              : link,
          );
          outcome.setExecutionLinks(updatedLinks);
        }
        outcome.revision += 1;
        updatedOutcomeRevision = outcome.revision;
        await outcome.save();
      });
    }

    return {
      action: 'attach-to-task-revision',
      deadAttemptRejected: Boolean(attemptId || runId),
      questionId,
      questionRevision: question.revision,
      questionStatus: question.status,
      targetTaskId,
      taskOutcomeRevision: updatedOutcomeRevision,
      attemptId: null,
      previousAttemptId: attemptId,
      previousAttemptState: attemptState,
      runId: run?.id ?? runId,
      runStatus: run?.status ?? null,
    };
  }

  private async loadRunTags(
    runIds: readonly string[],
  ): Promise<Map<string, Record<string, unknown>>> {
    const out = new Map<string, Record<string, unknown>>();
    if (runIds.length === 0) return out;
    try {
      const marks = runIds.map((_, idx) => `$${idx + 1}`).join(', ');
      const rows = getRows(
        await this.db.query(
          `SELECT id, tags FROM _smrt_ai_runs WHERE id IN (${marks})`,
          ...runIds,
        ),
      );
      for (const row of rows) {
        const id = String(row.id ?? '');
        const raw = row.tags;
        if (!id || raw == null) continue;
        if (typeof raw === 'object' && !Array.isArray(raw)) {
          out.set(id, raw as Record<string, unknown>);
        } else if (typeof raw === 'string' && raw.trim()) {
          try {
            const parsed = JSON.parse(raw);
            if (
              parsed &&
              typeof parsed === 'object' &&
              !Array.isArray(parsed)
            ) {
              out.set(id, parsed as Record<string, unknown>);
            }
          } catch {
            // Ignore malformed tags JSON.
          }
        }
      }
    } catch {
      // `_smrt_ai_runs` may not be bootstrapped yet.
    }
    return out;
  }

  private async loadPendingApprovalEvents(
    runIds: readonly string[],
  ): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    if (runIds.length === 0) return out;
    try {
      const marks = runIds.map((_, idx) => `$${idx + 1}`).join(', ');
      const rows = getRows(
        await this.db.query(
          `SELECT id, run_id, parent_event_id, status
             FROM _smrt_ai_run_events
            WHERE run_id IN (${marks}) AND type = 'approval'`,
          ...runIds,
        ),
      );
      const settledRequestIds = new Set<string>();
      const requested: Array<{ id: string; runId: string }> = [];
      for (const row of rows) {
        const status = String(row.status ?? '');
        const id = String(row.id ?? '');
        const runId = String(row.run_id ?? '');
        const parentId =
          row.parent_event_id == null ? '' : String(row.parent_event_id);
        if (status === 'requested' && id && runId) {
          requested.push({ id, runId });
        } else if (
          (status === 'approved' || status === 'refused') &&
          parentId
        ) {
          settledRequestIds.add(parentId);
        }
      }
      for (const req of requested) {
        if (settledRequestIds.has(req.id)) continue;
        const list = out.get(req.runId) ?? [];
        list.push(req.id);
        out.set(req.runId, list);
      }
    } catch {
      // `_smrt_ai_run_events` may not exist before AI run tables bootstrap.
    }
    return out;
  }

  private buildCompositeResolver(
    tenantId: string,
    projectId: string,
    override?: ScopedReferenceResolverInput,
  ): ScopedReferenceResolver {
    return async (
      viewer: ReferenceViewer,
      reference: ScopedReference,
    ): Promise<ScopedReferenceResolution | null | undefined> => {
      if (viewer.tenantId !== tenantId) {
        return {
          reference,
          permitted: false,
          reason: 'tenant-mismatch',
        };
      }
      if (
        this.options.authorizeViewer &&
        (await this.options.authorizeViewer({
          viewer,
          tenantId,
          projectId,
          reference,
        })) !== true
      ) {
        return {
          reference,
          permitted: false,
          reason: 'unauthorized',
        };
      }

      const custom = pickCustomResolver(
        override ?? this.options.referenceResolver,
        reference.sourceType,
      );
      if (custom) {
        return custom(viewer, reference);
      }

      // Fail closed unless an explicit live host authorizer (`authorizeViewer`)
      // or explicit matching project/source permission grant authorized `viewer`.
      if (
        this.options.authorizeViewer ||
        hasExplicitWorkingContextReadGrant(viewer, projectId, reference)
      ) {
        return {
          reference,
          permitted: true,
          currentRevision: reference.revision,
        };
      }

      return {
        reference,
        permitted: false,
        reason: 'unauthorized',
      };
    };
  }
}

function pickCustomResolver(
  input: ScopedReferenceResolverInput | undefined,
  sourceType: string,
): ScopedReferenceResolver | undefined {
  if (!input) return undefined;
  if (typeof input === 'function') return input;
  if (input instanceof Map) {
    return input.get(sourceType) ?? input.get('*');
  }
  const record = input as Readonly<
    Record<string, ScopedReferenceResolver | undefined>
  >;
  return Object.hasOwn(record, sourceType)
    ? record[sourceType]
    : Object.hasOwn(record, '*')
      ? record['*']
      : undefined;
}

class RetrievalTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Fact retrieval timed out after ${timeoutMs}ms.`);
    this.name = 'RetrievalTimeoutError';
  }
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
): Promise<T> {
  let handle: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    handle = setTimeout(
      () => reject(new RetrievalTimeoutError(timeoutMs)),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (handle !== undefined) clearTimeout(handle);
  }
}

function toDecisionRef(decision: ProjectDecision): ScopedReference {
  return {
    sourceType: PROJECT_SOURCE_TYPES.decision,
    sourceId: String(decision.id),
    revision: decision.revision,
    label: decision.question.slice(0, 120),
  };
}

function toQuestionRef(question: ProjectQuestion): ScopedReference {
  return {
    sourceType: PROJECT_SOURCE_TYPES.question,
    sourceId: String(question.id),
    revision: question.revision,
    label: question.prompt.slice(0, 120),
  };
}

function toTaskOutcomeRef(outcome: ProjectTaskOutcome): ScopedReference {
  return {
    sourceType: PROJECT_SOURCE_TYPES.taskOutcome,
    sourceId: outcome.taskId,
    revision: outcome.revision,
    label: outcome.title.slice(0, 120),
  };
}

function toWorkItemRef(item: WorkItem): ScopedReference {
  return {
    sourceType: PROJECT_SOURCE_TYPES.workItem,
    sourceId: String(item.id),
    revision: item.version,
    label: item.title.slice(0, 120),
  };
}

function toPullRequestRef(pr: PullRequest): ScopedReference {
  return {
    sourceType: PROJECT_SOURCE_TYPES.pullRequest,
    sourceId: String(pr.id),
    revision: pr.updated_at?.toISOString() ?? 1,
    label: pr.title.slice(0, 120),
  };
}

function toDevelopmentRequestRef(req: DevelopmentRequest): ScopedReference {
  return {
    sourceType: PROJECT_SOURCE_TYPES.developmentRequest,
    sourceId: String(req.id),
    revision: req.updated_at?.toISOString() ?? 1,
    label: (req.title ?? req.description).slice(0, 120),
  };
}
