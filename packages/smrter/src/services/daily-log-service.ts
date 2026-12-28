/**
 * Watermarked incremental Daily Log introspection and viewer-scoped renderer (#6562).
 *
 * Key invariants:
 * - **0 LLM and 0 embedding calls on green windows** (and on green replays).
 * - Never persists raw cross-principal prose: stores `ScopedReference[]`,
 *   `questionIds`, aggregate counts, and `retrievalGaps`.
 * - Optional anomaly narrative summaries (when opted in on non-green windows)
 *   use `createTrackedAiClient` + `resolvePrompt('smrter.dailyLog.narrative')`.
 * - `renderDailyLogForViewer()` resolves every `ScopedReference` via
 *   `resolveScopedReferencesForViewer()` and embeds `ProjectQuestionRecord`
 *   only when the viewer may answer inline, projecting a read-only
 *   `DurableAttentionItem` link-out otherwise.
 */

import {
  DEFAULT_DURABLE_ATTENTION_ACTION_PREFIX,
  type DurableAttentionItem,
  durableAttentionActionHref,
} from '@happyvertical/smrt-attention';
import {
  type AiRunRecord,
  type AiUsageReport,
  createTrackedAiClient,
  deduplicateScopedReferences,
  type ReferenceViewer,
  reportAiUsage,
  resolveScopedReferencesForViewer,
  type ScopedReference,
  type ScopedReferenceResolution,
  type ScopedReferenceResolver,
  type ScopedReferenceResolverInput,
  type SmrtClassOptions,
  type TrackedAiClientOptions,
} from '@happyvertical/smrt-core';
import {
  DevelopmentRequestCollection,
  IssueCollection,
  PROJECT_SOURCE_TYPES,
  ProjectCollection,
  ProjectDecisionCollection,
  ProjectQuestionCollection,
  type ProjectQuestionRecord,
  type ProjectQuestionsService,
  ProjectTaskOutcomeCollection,
  ProjectWorkingContextService,
  PullRequestCollection,
  type RetrievalGap,
} from '@happyvertical/smrt-projects';
import {
  promptMessageOptions,
  resolvePrompt,
  trackedPromptCall,
} from '@happyvertical/smrt-prompts';
import {
  LearningTrackCollection,
  SMRTER_LEARNING_TRACK_SOURCE_TYPE,
} from '../models/LearningTrack.js';
import { SmrterCuratedCaseCollection } from '../models/SmrterCuratedCase.js';
import {
  type SmrterDailyLog,
  SmrterDailyLogCollection,
  type SmrterDailyLogEvidenceMetrics,
  type SmrterDailyLogStatus,
  type SmrterDailyLogTriageMetrics,
} from '../models/SmrterDailyLog.js';
import { SmrterDatasetRevisionCollection } from '../models/SmrterDatasetRevision.js';
import { SmrterTriageItemCollection } from '../models/SmrterTriageItem.js';
import {
  SmrterWatermarkCollection,
  type SmrterWatermarkSource,
} from '../models/SmrterWatermark.js';
import { hasExplicitSmrterSourceReadGrant } from '../permissions.js';
import { smrterDailyLogNarrativePrompt } from '../prompts.js';
import type {
  RenderedDailyLogEvidenceItem,
  RenderedDailyLogQuestionEntry,
  RenderedDailyLogTriageItem,
  RenderedDailyLogTriageSummary,
  RenderedDailyLogView,
} from '../svelte/types.js';
import {
  assertOptionalTenantScope,
  runInOptionalTenant,
} from '../utils/optional-tenant.js';
import {
  drainAiRunsWindow,
  drainAiUsageWindow,
  isUsageRowAttributedToProject,
  loadRunAttributionMetaChunked,
  loadRunTagsChunked,
  type ProjectScopedUsageSummary,
  resolveProjectAttributedRunIds,
  summarizeProjectUsageSignals,
} from '../utils/paged-signals.js';
import type {
  QuickCheckService,
  SelectAndAskQuickChecksResult,
} from './quick-check-service.js';
import {
  type RunTriagePassResult,
  SMRTER_TRIAGE_SOURCE_TYPE,
  type TriageService,
} from './triage-service.js';

export interface DailyWindowBounds {
  windowKey: string;
  since: Date;
  until: Date;
}

/** Parse a `YYYY-MM-DD` UTC day key (defaults to the UTC date of `now`). */
export function resolveDailyWindowBounds(
  windowKey?: string,
  now: Date = new Date(),
): DailyWindowBounds {
  const key = (windowKey ?? now.toISOString().slice(0, 10)).trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) {
    throw new TypeError(
      `Invalid Daily Log windowKey "${key}": expected YYYY-MM-DD.`,
    );
  }
  const since = new Date(`${key}T00:00:00.000Z`);
  const until = new Date(`${key}T23:59:59.999Z`);
  if (Number.isNaN(since.getTime()) || Number.isNaN(until.getTime())) {
    throw new TypeError(`Invalid calendar date for windowKey "${key}".`);
  }
  return { windowKey: key, since, until };
}

export interface RunDailyIntrospectionPassInput {
  tenantId: string | null;
  projectId: string;
  windowKey?: string;
  since?: Date;
  until?: Date;
  /** Optional clock override for deterministic tests and mid-day cursor clamping. */
  now?: Date;
  /**
   * Optional opt-in to generate a concise tracked status line ONLY when the
   * window is non-green (`attention` or `degraded`). Green windows ALWAYS make
   * 0 LLM calls regardless of this flag.
   */
  enableAnomalyNarrative?: boolean;
  /** Optional RetrievalGaps observed upstream during this window. */
  retrievalGaps?: readonly RetrievalGap[];
  /** Optional extra `ScopedReference`s to record on the log. */
  additionalEvidenceRefs?: readonly ScopedReference[];
  /** Execute an incremental 4-rung triage pass during this daily window pass. */
  runTriage?: boolean;
  /** Select and open up to 2–3 diverse Quick Check questions during this window pass. */
  runQuickChecks?: boolean;
}

export interface RunDailyIntrospectionPassResult {
  log: SmrterDailyLog;
  created: boolean;
  llmCallsMade: number;
  watermarksUpdated: SmrterWatermarkSource[];
  triageResult?: RunTriagePassResult;
  quickCheckResult?: SelectAndAskQuickChecksResult;
}

export interface QuestionViewerAccessDecision {
  canRead: boolean;
  canAnswerInline: boolean;
}

export interface DailyLogServiceOptions {
  questionsService?: ProjectQuestionsService;
  triageService?: TriageService;
  quickCheckService?: QuickCheckService;
  referenceResolver?: ScopedReferenceResolverInput;
  /** Origin for canonical HTTPS `DurableAttentionItem` link-outs; defaults to local app path when omitted. */
  attentionOrigin?: string;
  attentionActionPathPrefix?: string;
  /** Configured AI options forwarded exclusively to `createTrackedAiClient` for opted-in anomaly narratives. */
  trackedAi?: Omit<TrackedAiClientOptions, 'db' | 'tenantId'>;
  /** Page size used when draining descending AI run and usage signal windows (default `1000`). */
  signalPageSize?: number;
  /** Injectable clock for deterministic window bounds, cursor clamping, and downstream triage/Quick Check passes. */
  now?: () => Date;
  /** Hook allowing tests/hosts to simulate or override source reads (e.g., fault injection). */
  readRuns?: (input: {
    tenantId: string | null;
    since: Date;
    until: Date;
  }) => Promise<AiRunRecord[]>;
  readUsage?: (input: {
    tenantId: string | null;
    since: Date;
    until: Date;
  }) => Promise<AiUsageReport>;
  /**
   * Evaluates live viewer access to a `ProjectQuestion` at render time:
   * - `canRead: false` omits the question completely;
   * - `canRead: true, canAnswerInline: true` embeds `ProjectQuestionCard`;
   * - `canRead: true, canAnswerInline: false` renders a read-only `DurableAttentionItem` link-out.
   */
  authorizeQuestionForViewer?: (input: {
    viewer: ReferenceViewer;
    tenantId: string | null;
    projectId: string;
    questionId: string;
    question?: ProjectQuestionRecord;
  }) => QuestionViewerAccessDecision | Promise<QuestionViewerAccessDecision>;
}

export interface RenderDailyLogOptions {
  tenantId?: string | null;
  projectId: string;
  windowKey: string;
  referenceResolver?: ScopedReferenceResolverInput;
  authorizeQuestionForViewer?: DailyLogServiceOptions['authorizeQuestionForViewer'];
}

interface DailyLogCollections {
  logs: SmrterDailyLogCollection;
  watermarks: SmrterWatermarkCollection;
  triageItems: SmrterTriageItemCollection;
  curatedCases: SmrterCuratedCaseCollection;
  datasetRevisions: SmrterDatasetRevisionCollection;
  learningTracks: LearningTrackCollection;
  projects: ProjectCollection;
  outcomes: ProjectTaskOutcomeCollection;
  questions: ProjectQuestionCollection;
  decisions: ProjectDecisionCollection;
  issues: IssueCollection;
  pullRequests: PullRequestCollection;
  developmentRequests: DevelopmentRequestCollection;
}

function inOptionalTenant<T>(
  tenantId: string | null,
  work: () => Promise<T>,
): Promise<T> {
  return runInOptionalTenant(tenantId, 'DailyLogService', work);
}

function clampCursorDate(candidate: Date, now: Date): Date {
  return candidate.getTime() <= now.getTime() ? candidate : now;
}

function hasExplicitQuestionAnswerPermission(
  viewer: ReferenceViewer,
  projectId: string,
): boolean {
  const perms = viewer.permissions;
  if (!Array.isArray(perms) || perms.length === 0) return false;
  const cleanProject = projectId.trim();
  return perms.some((raw) => {
    const perm = String(raw).trim();
    if (cleanProject && perm === `project:${cleanProject}:questions.answer`) {
      return true;
    }
    return (
      perm === 'projects.questions.answer' || perm === 'projectquestions.answer'
    );
  });
}

export class DailyLogService {
  private readonly anomalyNarratives = new Map<string, string>();
  private readonly now: () => Date;

  private constructor(
    private readonly db: SmrterDailyLogCollection['db'],
    private readonly classOptions: SmrtClassOptions,
    private readonly collections: DailyLogCollections,
    private readonly workingContext: ProjectWorkingContextService,
    private readonly options: DailyLogServiceOptions,
  ) {
    this.now = options.now ?? (() => new Date());
  }

  static async create(
    classOptions: SmrtClassOptions,
    options: DailyLogServiceOptions = {},
  ): Promise<DailyLogService> {
    const logs = await SmrterDailyLogCollection.create(classOptions);
    const db = logs.db;
    const shared = { ...classOptions, db };
    return new DailyLogService(
      db,
      shared,
      {
        logs,
        watermarks: await SmrterWatermarkCollection.create(shared),
        triageItems: await SmrterTriageItemCollection.create(shared),
        curatedCases: await SmrterCuratedCaseCollection.create(shared),
        datasetRevisions: await SmrterDatasetRevisionCollection.create(shared),
        learningTracks: await LearningTrackCollection.create(shared),
        projects: await ProjectCollection.create(shared),
        outcomes: await ProjectTaskOutcomeCollection.create(shared),
        questions: await ProjectQuestionCollection.create(shared),
        decisions: await ProjectDecisionCollection.create(shared),
        issues: await IssueCollection.create(shared),
        pullRequests: await PullRequestCollection.create(shared),
        developmentRequests: await DevelopmentRequestCollection.create(shared),
      },
      await ProjectWorkingContextService.create(shared),
      options,
    );
  }

  /**
   * Run an incremental watermarked daily introspection pass for `(tenantId, projectId, windowKey)`.
   *
   * Spends **0 LLM tokens and 0 embedding calls** on green windows and green replays.
   */
  async runDailyIntrospectionPass(
    input: RunDailyIntrospectionPassInput,
  ): Promise<RunDailyIntrospectionPassResult> {
    const tenantId = input.tenantId === null ? null : input.tenantId.trim();
    if (input.tenantId !== null && !tenantId) {
      throw new TypeError(
        'runDailyIntrospectionPass requires non-empty tenantId or explicit null.',
      );
    }
    assertOptionalTenantScope(
      tenantId,
      'DailyLogService.runDailyIntrospectionPass',
    );
    const projectId = input.projectId.trim();
    if (!projectId) {
      throw new TypeError('runDailyIntrospectionPass requires projectId.');
    }

    const now = input.now ?? this.now();
    const bounds = resolveDailyWindowBounds(input.windowKey, now);
    const since = input.since ?? bounds.since;
    const rawUntil = input.until ?? bounds.until;
    const until = clampCursorDate(rawUntil, now);
    const windowKey = bounds.windowKey;
    const scopeKey =
      tenantId === null
        ? `smrt-internals:${projectId}`
        : `project:${projectId}`;

    const retrievalGaps: RetrievalGap[] = [...(input.retrievalGaps ?? [])];
    const evidenceRefs: ScopedReference[] = [
      ...(input.additionalEvidenceRefs ?? []),
    ];
    const questionIds = new Set<string>();
    const watermarksUpdated: SmrterWatermarkSource[] = [];

    // 1. Inspect tenant-scoped project outcomes, questions, execution links, and delivery artifacts first
    // so run/usage project attribution includes correlated execution links and task outcomes.
    let outcomeCount = 0;
    let compactedBytesSaved = 0;
    let singleCallExternalCliRuns = 0;
    let waitingApprovalFromLinks = 0;
    const linkedProjectRunIds = new Set<string>();

    if (tenantId !== null && projectId) {
      const [outcomes, questions, pullRequests, issues, executionLinks] =
        await inOptionalTenant(tenantId, () =>
          Promise.all([
            this.collections.outcomes.list({
              where: { tenantId, projectId },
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
            this.workingContext.correlateProjectRuns({
              tenantId,
              projectId,
              since,
              until,
              limit: 200,
            }),
          ]),
        );

      outcomeCount = outcomes.length;
      for (const outcome of outcomes) {
        if (outcome.lastRunId?.trim()) {
          linkedProjectRunIds.add(outcome.lastRunId.trim());
        }
        compactedBytesSaved += Math.max(
          0,
          outcome.rawByteCount - outcome.compactedByteCount,
        );
        evidenceRefs.push({
          sourceType: PROJECT_SOURCE_TYPES.taskOutcome,
          sourceId: outcome.taskId,
          revision: outcome.revision,
        });
        for (const ref of outcome.getDeliveryRefs()) evidenceRefs.push(ref);
        for (const ref of outcome.getSourceRefs()) {
          if (ref.sourceType !== PROJECT_SOURCE_TYPES.taskExcerpt) {
            evidenceRefs.push(ref);
          }
        }
        for (const qId of outcome.getQuestionIds()) {
          if (questions.some((q) => String(q.id) === qId)) {
            questionIds.add(qId);
          }
        }
      }

      for (const pr of pullRequests) {
        evidenceRefs.push({
          sourceType: PROJECT_SOURCE_TYPES.pullRequest,
          sourceId: String(pr.id),
          revision: pr.updated_at?.toISOString() ?? 1,
        });
      }
      for (const issue of issues) {
        evidenceRefs.push({
          sourceType: PROJECT_SOURCE_TYPES.workItem,
          sourceId: String(issue.id),
          revision: issue.version,
        });
      }
      for (const question of questions) {
        const qId = String(question.id);
        questionIds.add(qId);
        evidenceRefs.push({
          sourceType: PROJECT_SOURCE_TYPES.question,
          sourceId: qId,
          revision: question.revision,
        });
      }
      for (const link of executionLinks) {
        if (link.runId?.trim()) {
          linkedProjectRunIds.add(link.runId.trim());
        }
        if (link.singleCallExternalCli) singleCallExternalCliRuns += 1;
        if (
          link.effectiveState === 'waiting-approval' ||
          link.pendingApprovalIds.length > 0
        ) {
          waitingApprovalFromLinks += 1;
        }
        for (const qId of link.pendingQuestionIds) questionIds.add(qId);
        for (const ref of link.deliveryRefs) evidenceRefs.push(ref);
      }

      await this.collections.watermarks.advanceCursor({
        tenantId,
        scopeKey,
        sourceName: 'outcomes',
        projectId,
        cursorTimestamp: clampCursorDate(until, now).toISOString(),
        windowKey,
        processedDelta: outcomes.length,
      });
      watermarksUpdated.push('outcomes');

      await this.collections.watermarks.advanceCursor({
        tenantId,
        scopeKey,
        sourceName: 'questions',
        projectId,
        cursorTimestamp: clampCursorDate(until, now).toISOString(),
        windowKey,
        processedDelta: questions.length,
      });
      watermarksUpdated.push('questions');
    }

    // 2. Drain AI runs across all pages in window and scope strictly to `projectId` when non-empty.
    let allRuns: AiRunRecord[] = [];
    let tagsByRunId = new Map<string, Record<string, unknown>>();
    let windowRuns: AiRunRecord[] = [];
    let projectAttributedRunIds = new Set<string>(linkedProjectRunIds);
    try {
      allRuns = this.options.readRuns
        ? await this.options.readRuns({ tenantId, since, until })
        : await drainAiRunsWindow(this.db, {
            tenantId,
            since,
            until,
            pageSize: this.options.signalPageSize,
          });
      tagsByRunId = await loadRunTagsChunked(
        this.db,
        allRuns.map((r) => r.id),
      );
      if (tenantId !== null && projectId) {
        projectAttributedRunIds = resolveProjectAttributedRunIds({
          projectId,
          runs: allRuns,
          runTagsById: tagsByRunId,
          linkedProjectRunIds,
        });
        windowRuns = allRuns.filter((run) =>
          projectAttributedRunIds.has(run.id),
        );
      } else {
        windowRuns = allRuns;
      }
      const newestRun = windowRuns[0];
      await this.collections.watermarks.advanceCursor({
        tenantId,
        scopeKey,
        sourceName: 'runs',
        projectId,
        cursorTimestamp: clampCursorDate(
          newestRun?.createdAt ?? until,
          now,
        ).toISOString(),
        cursorId: newestRun?.id ?? '',
        windowKey,
        processedDelta: windowRuns.length,
      });
      watermarksUpdated.push('runs');
    } catch (error) {
      retrievalGaps.push({
        source: 'runs',
        code: 'AI_RUNS_READ_FAILED',
        message: error instanceof Error ? error.message : String(error),
        recoverable: true,
        occurredAt: now.toISOString(),
      });
    }

    // 3. Drain AI usage across all pages in window, scoping strictly to `projectId` when non-empty.
    let usageSummary: ProjectScopedUsageSummary = {
      calls: 0,
      totalTokens: 0,
      estimatedCost: 0,
      substitutions: 0,
      blocked: 0,
      promptBuckets: {},
      modelBuckets: {},
    };
    try {
      if (this.options.readUsage || tenantId === null || !projectId) {
        const usageReport = this.options.readUsage
          ? await this.options.readUsage({ tenantId, since, until })
          : await reportAiUsage(this.db, {
              by: ['prompt', 'model'],
              tenantId,
              since,
              until,
            });
        const promptBuckets: Record<string, number> = {};
        const modelBuckets: Record<string, number> = {};
        for (const bucket of usageReport.buckets) {
          const pKey = bucket.key.prompt ?? '(unattributed)';
          const mKey = bucket.key.model ?? '(unattributed)';
          promptBuckets[pKey] = (promptBuckets[pKey] ?? 0) + bucket.calls;
          modelBuckets[mKey] = (modelBuckets[mKey] ?? 0) + bucket.calls;
        }
        usageSummary = {
          calls: usageReport.totals.calls,
          totalTokens: usageReport.totals.totalTokens,
          estimatedCost: usageReport.totals.estimatedCost,
          substitutions: usageReport.totals.substitutions,
          blocked: usageReport.totals.blocked,
          promptBuckets,
          modelBuckets,
        };
        await this.collections.watermarks.advanceCursor({
          tenantId,
          scopeKey,
          sourceName: 'usage',
          projectId,
          cursorTimestamp: clampCursorDate(until, now).toISOString(),
          windowKey,
          processedDelta: usageSummary.calls,
        });
      } else {
        const drainedUsage = await drainAiUsageWindow(this.db, {
          tenantId,
          since,
          until,
          pageSize: this.options.signalPageSize,
          throwOnError: true,
        });
        const knownRunIds = new Set(allRuns.map((r) => r.id));
        const missingRunIds = drainedUsage
          .map((row) => row.runId)
          .filter((id): id is string => Boolean(id) && !knownRunIds.has(id!));
        const extraRunMetaById =
          missingRunIds.length > 0
            ? await loadRunAttributionMetaChunked(
                this.db,
                tenantId,
                missingRunIds,
              )
            : undefined;
        const effectiveProjectRuns = extraRunMetaById
          ? resolveProjectAttributedRunIds({
              projectId,
              runs: allRuns,
              runTagsById: tagsByRunId,
              extraRunMetaById,
              linkedProjectRunIds,
            })
          : projectAttributedRunIds;
        const projectUsageRows = drainedUsage.filter((row) =>
          isUsageRowAttributedToProject(row, projectId, effectiveProjectRuns),
        );
        usageSummary = summarizeProjectUsageSignals(projectUsageRows);
        const newestUsage = projectUsageRows[0];
        await this.collections.watermarks.advanceCursor({
          tenantId,
          scopeKey,
          sourceName: 'usage',
          projectId,
          cursorTimestamp: clampCursorDate(
            newestUsage?.createdAt ?? until,
            now,
          ).toISOString(),
          cursorId: newestUsage?.id ?? '',
          windowKey,
          processedDelta: usageSummary.calls,
        });
      }
      watermarksUpdated.push('usage');
    } catch (error) {
      retrievalGaps.push({
        source: 'runs',
        code: 'AI_USAGE_READ_FAILED',
        message: error instanceof Error ? error.message : String(error),
        recoverable: true,
        occurredAt: now.toISOString(),
      });
    }

    for (const run of windowRuns) {
      evidenceRefs.push({
        sourceType: PROJECT_SOURCE_TYPES.aiRun,
        sourceId: run.id,
        revision: run.finishedAt?.toISOString() ?? run.status,
      });
    }

    // 4. Optional integrated 4-rung Triage & Quick Check passes (#6563).
    let triageResult: RunTriagePassResult | undefined;
    if (this.options.triageService && input.runTriage !== false) {
      triageResult = await this.options.triageService.runTriagePass({
        tenantId,
        projectId,
        windowKey,
        since,
        until,
        now,
      });
    }

    let quickCheckResult: SelectAndAskQuickChecksResult | undefined;
    if (
      tenantId !== null &&
      this.options.quickCheckService &&
      input.runQuickChecks !== false
    ) {
      quickCheckResult =
        await this.options.quickCheckService.selectAndAskQuickChecks({
          tenantId,
          projectId,
          windowKey,
          since,
          until,
          now,
        });
      for (const qId of quickCheckResult.questionIds) {
        questionIds.add(qId);
        evidenceRefs.push({
          sourceType: PROJECT_SOURCE_TYPES.question,
          sourceId: qId,
          revision: 1,
        });
      }
    }

    const triageScope =
      tenantId === null ? 'smrt-internals' : `project:${projectId}`;
    const openTriageItems = await this.collections.triageItems.listForScope(
      tenantId,
      { scope: triageScope, status: 'open', limit: 100 },
    );
    const triageCounts: SmrterDailyLogTriageMetrics = {
      open: openTriageItems.length,
      bug: openTriageItems.filter((i) => i.category === 'bug').length,
      instruction: openTriageItems.filter((i) => i.category === 'instruction')
        .length,
      tierDrift: openTriageItems.filter((i) => i.category === 'tier-drift')
        .length,
      modelGap: openTriageItems.filter((i) => i.category === 'model-gap')
        .length,
    };
    for (const item of openTriageItems) {
      evidenceRefs.push({
        sourceType: SMRTER_TRIAGE_SOURCE_TYPE,
        sourceId: String(item.id),
        revision: item.revision,
      });
      const dest = item.getDestinationRef();
      if (dest) evidenceRefs.push(dest);
    }

    const [projectCases, projectRevisions, existingLog] = await Promise.all([
      this.collections.curatedCases.listAllForProject(tenantId, projectId, {
        status: 'all',
      }),
      this.collections.datasetRevisions.listAllForProject(tenantId, projectId),
      this.collections.logs.findByWindow(tenantId, projectId, windowKey),
    ]);
    const evidenceCounts: SmrterDailyLogEvidenceMetrics = {
      nominated: projectCases.filter((c) => c.status === 'nominated').length,
      reviewed: projectCases.filter((c) => c.status === 'reviewed').length,
      heldOut: projectCases.filter(
        (c) =>
          c.isRegressionHoldout &&
          c.status !== 'tombstoned' &&
          c.status !== 'rejected',
      ).length,
      revisionsNeedingRebuild: projectRevisions.filter(
        (r) => r.needsCleanRebuild,
      ).length,
    };

    // Preserve CanaryMonitor alerts, track refs, and open rollback questions recorded on this window (#6565).
    const priorCanaryAlerts = existingLog?.getMetrics().canaryAlerts ?? [];
    if (existingLog) {
      const priorRefs = existingLog.getEvidenceRefs();
      const preservedTrackRefs = priorRefs.filter(
        (ref) => ref.sourceType === SMRTER_LEARNING_TRACK_SOURCE_TYPE,
      );
      // Prepend prior track refs so explicit fresher refs in `evidenceRefs` win during deduplication.
      evidenceRefs.unshift(...preservedTrackRefs);

      const rollbackQuestionIds = new Set<string>();
      for (const alert of priorCanaryAlerts) {
        if (alert.questionId?.trim()) {
          rollbackQuestionIds.add(alert.questionId.trim());
        }
      }
      for (const rollbackQId of rollbackQuestionIds) {
        let terminal = false;
        let currentRevision: string | number =
          priorRefs.find(
            (ref) =>
              ref.sourceType === PROJECT_SOURCE_TYPES.question &&
              ref.sourceId === rollbackQId,
          )?.revision ?? 1;
        if (tenantId !== null) {
          const storedQ = await inOptionalTenant(tenantId, () =>
            this.collections.questions.findOne({
              where: { id: rollbackQId, tenantId },
            }),
          );
          if (storedQ) {
            currentRevision = storedQ.revision;
            terminal =
              storedQ.status === 'answered' ||
              storedQ.status === 'dismissed' ||
              storedQ.status === 'superseded';
          }
        }
        if (!terminal) {
          questionIds.add(rollbackQId);
          evidenceRefs.push({
            sourceType: PROJECT_SOURCE_TYPES.question,
            sourceId: rollbackQId,
            revision: currentRevision,
          });
        }
      }
    }

    const runCount = windowRuns.length;
    const completedRunCount = windowRuns.filter(
      (r) => r.status === 'done' && !r.degraded,
    ).length;
    const failedRunCount = windowRuns.filter(
      (r) => r.status === 'failed',
    ).length;
    const degradedRunCount = windowRuns.filter((r) => r.degraded).length;
    const waitingApprovalCount = Math.max(
      windowRuns.filter((r) => r.status === 'waiting-approval').length,
      waitingApprovalFromLinks,
    );
    const openQuestionCount = questionIds.size;
    const hasAutoRollbackCanary = priorCanaryAlerts.some(
      (alert) => alert.mode === 'auto-rollback',
    );
    const hasAnyCanaryAlert = priorCanaryAlerts.length > 0;

    const status: SmrterDailyLogStatus =
      retrievalGaps.length > 0 ||
      failedRunCount > 0 ||
      degradedRunCount > 0 ||
      triageCounts.bug > 0 ||
      hasAutoRollbackCanary
        ? 'degraded'
        : openQuestionCount > 0 ||
            waitingApprovalCount > 0 ||
            triageCounts.open > 0 ||
            evidenceCounts.revisionsNeedingRebuild > 0 ||
            hasAnyCanaryAlert
          ? 'attention'
          : 'green';

    // Strictly 0 LLM calls on green windows!
    let llmCallsMade = 0;
    let narrativeCode = hasAnyCanaryAlert
      ? `window.${status}.canary`
      : `window.${status}`;
    if (
      status !== 'green' &&
      input.enableAnomalyNarrative === true &&
      this.options.trackedAi
    ) {
      const resolved = await resolvePrompt(smrterDailyLogNarrativePrompt.key, {
        db: this.db,
        ...(tenantId !== null ? { tenantId } : {}),
        variables: {
          windowKey,
          status,
          runCount,
          failedRunCount,
          degradedRunCount,
          waitingApprovalCount,
          openQuestionCount,
          retrievalGapCount: retrievalGaps.length,
        },
      });
      const tracked = createTrackedAiClient({
        db: this.db,
        tenantId,
        className: 'DailyLogService',
        ...this.options.trackedAi,
      });
      const promptClient = await tracked.client({
        ...trackedPromptCall(resolved),
        ...(tenantId !== null && projectId ? { projectId } : {}),
      });
      const generated = await promptClient.message(
        resolved.text,
        promptMessageOptions(resolved.ai, { routeTier: false }),
      );
      llmCallsMade = 1;
      narrativeCode = `window.${status}.summarized`;
      this.anomalyNarratives.set(
        JSON.stringify([tenantId, projectId, windowKey]),
        generated.trim(),
      );
    }

    const { promptBuckets, modelBuckets } = usageSummary;

    const dedupedEvidence = deduplicateScopedReferences(evidenceRefs);
    const dedupedQuestions = [...questionIds];

    return inOptionalTenant(tenantId, async () => {
      const existing =
        existingLog ??
        (await this.collections.logs.findByWindow(
          tenantId,
          projectId,
          windowKey,
        ));

      if (existing) {
        existing.windowStartIso = since.toISOString();
        existing.windowEndIso = until.toISOString();
        existing.status = status;
        existing.runCount = runCount;
        existing.completedRunCount = completedRunCount;
        existing.failedRunCount = failedRunCount;
        existing.degradedRunCount = degradedRunCount;
        existing.waitingApprovalCount = waitingApprovalCount;
        existing.callCount = usageSummary.calls;
        existing.totalTokens = usageSummary.totalTokens;
        existing.estimatedCostUsd = usageSummary.estimatedCost;
        existing.outcomeCount = outcomeCount;
        existing.openQuestionCount = openQuestionCount;
        existing.introspectionLlmCalls += llmCallsMade;
        existing.revision += 1;
        existing.setEvidenceRefs(dedupedEvidence);
        existing.setQuestionIds(dedupedQuestions);
        existing.setRetrievalGaps(retrievalGaps);
        existing.setMetrics({
          promptBuckets,
          modelBuckets,
          substitutions: usageSummary.substitutions,
          blockedCalls: usageSummary.blocked,
          singleCallExternalCliRuns,
          compactedBytesSaved,
          triageCounts,
          evidenceCounts,
          ...(priorCanaryAlerts.length > 0
            ? { canaryAlerts: priorCanaryAlerts }
            : {}),
        });
        existing.narrativeCode = narrativeCode;
        await existing.save();
        return {
          log: existing,
          created: false,
          llmCallsMade,
          watermarksUpdated,
          ...(triageResult ? { triageResult } : {}),
          ...(quickCheckResult ? { quickCheckResult } : {}),
        };
      }

      const created = await this.collections.logs.create({
        tenantId,
        projectId,
        windowKey,
        windowStartIso: since.toISOString(),
        windowEndIso: until.toISOString(),
        status,
        runCount,
        completedRunCount,
        failedRunCount,
        degradedRunCount,
        waitingApprovalCount,
        callCount: usageSummary.calls,
        totalTokens: usageSummary.totalTokens,
        estimatedCostUsd: usageSummary.estimatedCost,
        outcomeCount,
        openQuestionCount,
        introspectionLlmCalls: llmCallsMade,
        revision: 1,
        evidenceRefsJson: JSON.stringify(dedupedEvidence),
        questionIdsJson: JSON.stringify(dedupedQuestions),
        retrievalGapsJson: JSON.stringify(retrievalGaps),
        metricsJson: JSON.stringify({
          promptBuckets,
          modelBuckets,
          substitutions: usageSummary.substitutions,
          blockedCalls: usageSummary.blocked,
          singleCallExternalCliRuns,
          compactedBytesSaved,
          triageCounts,
          evidenceCounts,
        }),
        narrativeCode,
      });
      await created.save();
      return {
        log: created,
        created: true,
        llmCallsMade,
        watermarksUpdated,
        ...(triageResult ? { triageResult } : {}),
        ...(quickCheckResult ? { quickCheckResult } : {}),
      };
    });
  }

  /**
   * Render a persisted `SmrterDailyLog` under the requesting viewer's live
   * permissions, omitting revoked sources and choosing between inline
   * `ProjectQuestionCard` vs read-only `DurableAttentionItem` link-out.
   */
  async renderDailyLogForViewer(
    viewer: ReferenceViewer,
    options: RenderDailyLogOptions,
  ): Promise<RenderedDailyLogView | null> {
    const tenantId =
      options.tenantId !== undefined ? options.tenantId : viewer.tenantId;
    if (viewer.tenantId !== tenantId) {
      throw new Error('Viewer tenant mismatch when rendering SmrterDailyLog.');
    }
    if (!viewer.principalId?.trim()) {
      throw new Error('Viewer principalId is required.');
    }
    assertOptionalTenantScope(
      tenantId,
      'DailyLogService.renderDailyLogForViewer',
    );

    const projectId = options.projectId.trim();
    const windowKey = options.windowKey.trim();
    const log = await this.collections.logs.findByWindow(
      tenantId,
      projectId,
      windowKey,
    );
    if (!log) return null;

    const resolver = this.buildViewerReferenceResolver(
      tenantId,
      projectId,
      options.referenceResolver,
    );
    const rawRefs = log.getEvidenceRefs();
    const resolutions = await resolveScopedReferencesForViewer(
      viewer,
      rawRefs,
      resolver,
    );

    const evidence: RenderedDailyLogEvidenceItem[] = [];
    let omittedEvidenceCount = 0;
    for (const res of resolutions) {
      if (!res.permitted) {
        omittedEvidenceCount += 1;
        continue;
      }
      evidence.push({
        reference: res.reference,
        summary:
          res.summary ??
          `${res.reference.sourceType.split(':').pop() ?? res.reference.sourceType} ${res.reference.sourceId} (r${String(res.reference.revision)})`,
        stale: Boolean(res.stale),
        ...(res.currentRevision !== undefined && {
          currentRevision: res.currentRevision,
        }),
      });
    }

    const rawQuestionRefById = new Map<string, ScopedReference>();
    const resolvedQuestionVerdictById = new Map<string, boolean>();
    for (let idx = 0; idx < rawRefs.length; idx += 1) {
      const ref = rawRefs[idx]!;
      if (ref.sourceType === PROJECT_SOURCE_TYPES.question) {
        rawQuestionRefById.set(ref.sourceId, ref);
        resolvedQuestionVerdictById.set(
          ref.sourceId,
          resolutions[idx]?.permitted === true,
        );
      }
    }

    const questions: RenderedDailyLogQuestionEntry[] = [];
    const seenQuestions = new Set<string>();
    const authorizeQuestion =
      options.authorizeQuestionForViewer ??
      this.options.authorizeQuestionForViewer;

    for (const questionId of log.getQuestionIds()) {
      if (seenQuestions.has(questionId)) continue;
      seenQuestions.add(questionId);

      // Gate question read access through `resolveScopedReferencesForViewer`
      // BEFORE loading or surfacing prompt, options, answer, or attention link.
      let questionPermitted = resolvedQuestionVerdictById.get(questionId);
      if (questionPermitted === undefined) {
        const questionRef: ScopedReference = rawQuestionRefById.get(
          questionId,
        ) ?? {
          sourceType: PROJECT_SOURCE_TYPES.question,
          sourceId: questionId,
          revision: 1,
        };
        const [qRes] = await resolveScopedReferencesForViewer(
          viewer,
          [questionRef],
          resolver,
        );
        questionPermitted = qRes?.permitted === true;
      }
      if (!questionPermitted) {
        continue;
      }

      const loadedRecord = await this.loadQuestionRecord(
        tenantId,
        viewer,
        questionId,
      );
      if (!loadedRecord) {
        continue;
      }

      let decision: QuestionViewerAccessDecision;
      if (authorizeQuestion) {
        decision = await authorizeQuestion({
          viewer,
          tenantId,
          projectId,
          questionId,
          question: loadedRecord,
        });
      } else {
        decision = {
          canRead: true,
          // Never default inline question answering to true when viewer permissions are omitted!
          canAnswerInline: hasExplicitQuestionAnswerPermission(
            viewer,
            projectId,
          ),
        };
      }

      if (!decision.canRead) {
        continue;
      }

      // Only open/deferred questions stay actionable as cards/attention links;
      // answered/dismissed/superseded questions remain visible when inline-authorized
      // or drop out of pending attention links.
      const isPending =
        loadedRecord.status === 'open' || loadedRecord.status === 'deferred';

      if (decision.canAnswerInline) {
        questions.push({
          mode: 'inline-card',
          questionId,
          question: loadedRecord,
        });
      } else if (isPending) {
        const attentionItem = this.toDurableAttentionLink(
          tenantId,
          projectId,
          loadedRecord,
        );
        questions.push({
          mode: 'attention-link',
          questionId,
          attentionItem,
        });
      }
    }

    const narrativeSummary = this.anomalyNarratives.get(
      JSON.stringify([tenantId, projectId, windowKey]),
    );

    const triageScope =
      tenantId === null ? 'smrt-internals' : `project:${projectId}`;
    const openTriageRows = await this.collections.triageItems.listForScope(
      tenantId,
      { scope: triageScope, status: 'open', limit: 100 },
    );
    const renderedTriageItems: RenderedDailyLogTriageItem[] = [];
    for (const item of openTriageRows) {
      const triageItemRef: ScopedReference = {
        sourceType: SMRTER_TRIAGE_SOURCE_TYPE,
        sourceId: String(item.id),
        revision: item.revision,
      };
      const backingRefs = item.getEvidenceRefs();
      const triageGateResolutions = await resolveScopedReferencesForViewer(
        viewer,
        [triageItemRef, ...backingRefs],
        resolver,
      );
      if (!triageGateResolutions.every((res) => res.permitted === true)) {
        continue;
      }

      let destinationSummary: string | undefined;
      const destRef = item.getDestinationRef();
      if (destRef) {
        const [destRes] = await resolveScopedReferencesForViewer(
          viewer,
          [destRef],
          resolver,
        );
        if (destRes?.permitted && destRes.summary) {
          destinationSummary = destRes.summary;
        }
      }
      renderedTriageItems.push({
        id: String(item.id),
        fingerprint: item.fingerprint,
        category: item.category,
        rung: item.rung,
        packageOrClass: item.packageOrClass,
        promptKey: item.promptKey,
        failureCode: item.failureCode,
        status: item.status,
        occurrences: item.occurrences,
        windowRate: item.windowRate,
        summary: item.summary,
        ...(destinationSummary ? { destinationSummary } : {}),
      });
    }
    const triage: RenderedDailyLogTriageSummary = {
      openCount: renderedTriageItems.length,
      bugCount: renderedTriageItems.filter((i) => i.category === 'bug').length,
      instructionCount: renderedTriageItems.filter(
        (i) => i.category === 'instruction',
      ).length,
      tierDriftCount: renderedTriageItems.filter(
        (i) => i.category === 'tier-drift',
      ).length,
      modelGapCount: renderedTriageItems.filter(
        (i) => i.category === 'model-gap',
      ).length,
      items: renderedTriageItems,
    };

    return {
      id: String(log.id),
      projectId: log.projectId,
      windowKey: log.windowKey,
      windowStartIso: log.windowStartIso,
      windowEndIso: log.windowEndIso,
      status: log.status as SmrterDailyLogStatus,
      runCount: log.runCount,
      completedRunCount: log.completedRunCount,
      failedRunCount: log.failedRunCount,
      degradedRunCount: log.degradedRunCount,
      waitingApprovalCount: log.waitingApprovalCount,
      callCount: log.callCount,
      totalTokens: log.totalTokens,
      estimatedCostUsd: log.estimatedCostUsd,
      outcomeCount: log.outcomeCount,
      openQuestionCount: questions.filter(
        (entry) =>
          entry.mode === 'attention-link' ||
          entry.question.status === 'open' ||
          entry.question.status === 'deferred',
      ).length,
      introspectionLlmCalls: log.introspectionLlmCalls,
      revision: log.revision,
      evidence,
      omittedEvidenceCount,
      questions,
      retrievalGaps: log.getRetrievalGaps(),
      triage,
      ...(narrativeSummary ? { narrativeSummary } : {}),
    };
  }

  async listLogs(
    tenantId: string | null,
    projectId: string,
    limit = 30,
  ): Promise<SmrterDailyLog[]> {
    return this.collections.logs.listForProject(tenantId, projectId, limit);
  }

  private async loadQuestionRecord(
    tenantId: string | null,
    viewer: ReferenceViewer,
    questionId: string,
  ): Promise<ProjectQuestionRecord | null> {
    if (tenantId === null) return null;
    if (this.options.questionsService) {
      try {
        return await this.options.questionsService.get(
          {
            tenantId,
            actor: { type: 'user', id: viewer.principalId },
          },
          questionId,
        );
      } catch {
        return null;
      }
    }

    const question = await inOptionalTenant(tenantId, () =>
      this.collections.questions.findOne({
        where: { id: questionId, tenantId },
      }),
    );
    if (!question) return null;
    return {
      id: String(question.id),
      target: {
        type: question.metaType,
        id: question.metaId,
      },
      prompt: question.prompt,
      options: question.getOptions(),
      selectedOptionId: question.selectedOptionId,
      answer: question.answer,
      answerMedia: question.getAnswerMedia(),
      status: question.status,
      visibility: question.visibility,
      owner:
        question.ownerType && question.ownerId
          ? { type: question.ownerType, id: question.ownerId }
          : null,
      askedBy: null,
      askedAt: question.created_at ? question.created_at.toISOString() : null,
      answeredAt: question.answeredAt
        ? question.answeredAt.toISOString()
        : null,
      revision: question.revision,
      waiting: null,
      effect: null,
      contextReferences: question.getContextReferences(),
      externalProjectRef: question.getExternalProjectRef(),
    };
  }

  private toDurableAttentionLink(
    tenantId: string | null,
    projectId: string,
    question: ProjectQuestionRecord,
  ): DurableAttentionItem {
    const companyId = tenantId ?? 'global';
    const itemId = `project-question-${question.id}`;
    const prefix =
      this.options.attentionActionPathPrefix ??
      DEFAULT_DURABLE_ATTENTION_ACTION_PREFIX;
    const canonicalHttps = this.options.attentionOrigin
      ? durableAttentionActionHref(
          {
            origin: this.options.attentionOrigin,
            actionPathPrefix: prefix,
          },
          {
            companyId,
            projectId,
            id: itemId,
          },
        )
      : null;
    const href =
      canonicalHttps ?? `${prefix}/${companyId}/${projectId}/${itemId}`;
    const rawUrgency = question.waiting?.urgency;
    const urgency =
      rawUrgency === 'urgent'
        ? 'critical'
        : rawUrgency === 'high' ||
            rawUrgency === 'normal' ||
            rawUrgency === 'low'
          ? rawUrgency
          : 'normal';

    return {
      sourceId: 'project-questions',
      id: itemId,
      projectId,
      projectName: projectId,
      title: question.waiting?.brief ?? question.prompt.slice(0, 240),
      href,
      kind: 'project-question',
      ...(question.askedAt ? { raisedAt: question.askedAt } : {}),
      urgency,
    };
  }

  private buildViewerReferenceResolver(
    tenantId: string | null,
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

      const custom = selectCustomResolver(
        override ?? this.options.referenceResolver,
        reference.sourceType,
      );
      if (custom) {
        return custom(viewer, reference);
      }

      return this.resolveOwnedRecordSummary(
        viewer,
        tenantId,
        projectId,
        reference,
      );
    };
  }

  private async resolveOwnedRecordSummary(
    viewer: ReferenceViewer,
    tenantId: string | null,
    projectId: string,
    reference: ScopedReference,
  ): Promise<ScopedReferenceResolution> {
    if (!hasExplicitSmrterSourceReadGrant(viewer, projectId, reference)) {
      return {
        reference,
        permitted: false,
        reason: 'unauthorized',
      };
    }

    if (tenantId === null) {
      if (reference.sourceType === SMRTER_TRIAGE_SOURCE_TYPE) {
        const triageItem =
          await this.collections.triageItems.findByIdOrFingerprint(
            null,
            reference.sourceId,
          );
        if (!triageItem) {
          return { reference, permitted: false, reason: 'not-found' };
        }
        return {
          reference,
          permitted: true,
          currentRevision: triageItem.revision,
          summary: triageItem.summary,
        };
      }
      if (reference.sourceType === SMRTER_LEARNING_TRACK_SOURCE_TYPE) {
        const track = await this.collections.learningTracks.findByIdInTenant(
          null,
          reference.sourceId,
        );
        if (!track || track.projectId !== projectId) {
          return { reference, permitted: false, reason: 'not-found' };
        }
        return {
          reference,
          permitted: true,
          currentRevision: track.revision,
          summary: `LearningTrack ${track.trackKey} (${track.recipe}, status=${track.status}, r${track.bindingRevision})`,
        };
      }
      return {
        reference,
        permitted: true,
        currentRevision: reference.revision,
        summary: `${reference.sourceType.split(':').pop() ?? reference.sourceType} ${reference.sourceId}`,
      };
    }

    if (reference.sourceType === PROJECT_SOURCE_TYPES.taskOutcome) {
      const outcome = await this.collections.outcomes.findByProjectAndTask(
        tenantId,
        projectId,
        reference.sourceId,
      );
      if (!outcome) {
        return { reference, permitted: false, reason: 'not-found' };
      }
      return {
        reference,
        permitted: true,
        currentRevision: outcome.revision,
        summary: `Task ${outcome.taskId} (${outcome.taskState}): ${outcome.title}`,
      };
    }

    if (reference.sourceType === PROJECT_SOURCE_TYPES.pullRequest) {
      const pr = await inOptionalTenant(tenantId, () =>
        this.collections.pullRequests.findOne({
          where: { id: reference.sourceId, tenantId },
        }),
      );
      if (!pr || (pr.projectId && pr.projectId !== projectId)) {
        return { reference, permitted: false, reason: 'not-found' };
      }
      return {
        reference,
        permitted: true,
        currentRevision: pr.updated_at?.toISOString() ?? reference.revision,
        summary: `PR #${pr.number || pr.id}: ${pr.title} (${pr.merged ? 'merged' : pr.state})`,
      };
    }

    if (reference.sourceType === PROJECT_SOURCE_TYPES.workItem) {
      const issue = await inOptionalTenant(tenantId, () =>
        this.collections.issues.findOne({
          where: { id: reference.sourceId, tenantId },
        }),
      );
      if (!issue || (issue.projectId && issue.projectId !== projectId)) {
        return { reference, permitted: false, reason: 'not-found' };
      }
      return {
        reference,
        permitted: true,
        currentRevision: issue.version,
        summary: `Issue ${issue.key ?? issue.number ?? issue.id}: ${issue.title} (${issue.state})`,
      };
    }

    if (reference.sourceType === PROJECT_SOURCE_TYPES.decision) {
      const decision = await inOptionalTenant(tenantId, () =>
        this.collections.decisions.findOne({
          where: { id: reference.sourceId, tenantId },
        }),
      );
      if (!decision || (decision.metaId && decision.metaId !== projectId)) {
        return { reference, permitted: false, reason: 'not-found' };
      }
      return {
        reference,
        permitted: true,
        currentRevision: decision.revision,
        summary: `Decision ${decision.id}: ${decision.question} => ${decision.outcome}`,
      };
    }

    if (reference.sourceType === PROJECT_SOURCE_TYPES.question) {
      const question = await inOptionalTenant(tenantId, () =>
        this.collections.questions.findOne({
          where: { id: reference.sourceId, tenantId },
        }),
      );
      if (!question || (question.metaId && question.metaId !== projectId)) {
        return { reference, permitted: false, reason: 'not-found' };
      }
      return {
        reference,
        permitted: true,
        currentRevision: question.revision,
        summary: `Question ${question.id} (${question.status}): ${question.prompt}`,
      };
    }

    if (reference.sourceType === SMRTER_TRIAGE_SOURCE_TYPE) {
      const triageItem =
        await this.collections.triageItems.findByIdOrFingerprint(
          tenantId,
          reference.sourceId,
        );
      if (
        !triageItem ||
        (triageItem.projectId && triageItem.projectId !== projectId)
      ) {
        return { reference, permitted: false, reason: 'not-found' };
      }
      return {
        reference,
        permitted: true,
        currentRevision: triageItem.revision,
        summary: triageItem.summary,
      };
    }

    if (reference.sourceType === SMRTER_LEARNING_TRACK_SOURCE_TYPE) {
      const track = await this.collections.learningTracks.findByIdInTenant(
        tenantId,
        reference.sourceId,
      );
      if (!track || track.projectId !== projectId) {
        return { reference, permitted: false, reason: 'not-found' };
      }
      return {
        reference,
        permitted: true,
        currentRevision: track.revision,
        summary: `LearningTrack ${track.trackKey} (${track.recipe}, status=${track.status}, r${track.bindingRevision})`,
      };
    }

    return {
      reference,
      permitted: true,
      currentRevision: reference.revision,
      summary: `${reference.sourceType.split(':').pop() ?? reference.sourceType} ${reference.sourceId}`,
    };
  }
}

function selectCustomResolver(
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
