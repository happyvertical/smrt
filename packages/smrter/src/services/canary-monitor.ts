/**
 * Multi-track canary watch-window monitor and governed rollback loop (#6565).
 *
 * Compares an active canary `LearningTrack` cohort (`bindingRevision`) against
 * its prior baseline cohort (`bindingRevision - 1` or caller-specified baseline
 * selector) via `compareAiPromptRuns` tag cohort matching within the watch
 * window (`minCalls`, `maxRepairRate`, `maxFallbackRate`, `maxP95Ms`,
 * `maxMeanCost`).
 *
 * On breach:
 * - **Default (`autoRollback: false`):** Opens **one** idempotent urgent
 *   rollback `ProjectQuestion` + records a Daily Log alert (`status: 'attention'`),
 *   leaving binding mutation to an authorized `smrter.tracks.manage` owner.
 * - **Opt-in (`autoRollback: true`):** Executes a revision-guarded
 *   (`expectedRevision`), idempotent atomic revert of ONLY the breaching track
 *   to `previousTargetJson`, sets `status = 'rolled-back'`, records a Daily Log
 *   incident (`status: 'degraded'`), and **never** alters sibling tracks in the
 *   same project.
 */

import {
  type AiPromptCompareSelector,
  type AiPromptComparison,
  compareAiPromptRuns,
  deduplicateScopedReferences,
  type ScopedReference,
  type SmrtClassOptions,
} from '@happyvertical/smrt-core';
import { PROJECT_SOURCE_TYPES } from '@happyvertical/smrt-projects';
import {
  type ProjectContextReference,
  type ProjectGovernanceOwner,
  ProjectQuestionCollection,
  type ProjectQuestionContext,
  type ProjectQuestionOptionInput,
  type ProjectQuestionRecord,
  ProjectQuestionsService,
} from '@happyvertical/smrt-projects/questions';
import type { DatabaseInterface } from '@happyvertical/sql';
import {
  type CanaryWatchConfig,
  type LearningTrack,
  SMRTER_LEARNING_TRACK_SOURCE_TYPE,
} from '../models/LearningTrack.js';
import {
  type SmrterDailyLog,
  type SmrterDailyLogCanaryAlert,
  SmrterDailyLogCollection,
} from '../models/SmrterDailyLog.js';
import {
  assertOptionalTenantScope,
  runInOptionalTenant,
} from '../utils/optional-tenant.js';
import { resolveDailyWindowBounds } from './daily-log-service.js';
import {
  LearningTrackNotFoundError,
  LearningTrackService,
} from './learning-track-service.js';

/** Context reference marker attached to canary rollback `ProjectQuestion`s. */
export const CANARY_ROLLBACK_CONTEXT_MARKER = 'smrter:canary-rollback';

/** Default minimum canary calls before breach thresholds are evaluated. */
export const DEFAULT_CANARY_MIN_CALLS = 10;

/** Authored options attached to urgent canary rollback `ProjectQuestion`s. */
export const CANARY_ROLLBACK_QUESTION_OPTIONS: readonly ProjectQuestionOptionInput[] =
  [
    {
      id: 'rollback',
      label: 'Roll back track',
      description:
        'Revert this track to its prior target binding immediately while keeping sibling tracks active.',
      recommended: true,
    },
    {
      id: 'keep-canary',
      label: 'Keep canary running',
      description:
        'Acknowledge the watch-window alert and continue collecting canary telemetry.',
    },
  ];

/** Classification of a canary watch-window metric breach. */
export type CanaryBreachKind =
  | 'repair-rate'
  | 'fallback-rate'
  | 'p95-latency'
  | 'mean-cost';

/** Structured description of one breached canary watch-window metric. */
export interface CanaryBreachDetail {
  /** Metric that exceeded its watch threshold. */
  kind: CanaryBreachKind;
  /** Configured maximum tolerated value. */
  threshold: number;
  /** Observed canary cohort value. */
  observed: number;
  /** Observed baseline cohort value, when available. */
  baseline: number | null;
  /** Human-readable breach summary. */
  summary: string;
}

/** High-level outcome status of {@link CanaryMonitor.evaluateCanary}. */
export type EvaluateCanaryStatus =
  | 'healthy'
  | 'insufficient-samples'
  | 'breached-awaiting-approval'
  | 'breached-auto-rolled-back'
  | 'already-rolled-back'
  | 'not-in-canary';

/** Action taken by {@link CanaryMonitor.evaluateCanary}. */
export type EvaluateCanaryAction =
  | 'none'
  | 'question-opened'
  | 'auto-rolled-back';

/** Input passed to {@link CanaryMonitor.evaluateCanary}. */
export interface EvaluateCanaryInput {
  /** Tenant scope (`null` for global structural tracks). */
  tenantId: string | null;
  /** Project ID owning the canary track. */
  projectId: string;
  /** Track key to evaluate. */
  trackKey: string;
  /** Prompt key compared via `compareAiPromptRuns` (defaults to `track.getSelector().promptKey`). */
  promptKey?: string;
  /**
   * Optional explicit baseline cohort selector (defaults to
   * `{ tags: { learningTrackKey, learningBindingRevision: String(bindingRevision - 1), projectId } }`).
   */
  baselineSelector?: AiPromptCompareSelector;
  /** Optional explicit canary cohort selector override. */
  canarySelector?: AiPromptCompareSelector;
  /** Optional watch config overrides layered over `track.getWatchConfig()`. */
  watchConfig?: CanaryWatchConfig;
  /** Optional UTC `YYYY-MM-DD` Daily Log window key receiving breach alerts/incidents. */
  windowKey?: string;
  /** Optional watch window start timestamp (defaults to `track.canaryStartedAt` when set). */
  since?: Date;
  /** Optional watch window end timestamp. */
  until?: Date;
  /** Optional owner assigned to an opened urgent rollback `ProjectQuestion`. */
  owner?: ProjectGovernanceOwner | null;
  /** Optional actor identity asking an urgent rollback `ProjectQuestion`. */
  actor?: ProjectQuestionContext['actor'];
  /** Clock override for deterministic tests. */
  now?: Date;
}

/** Result returned by {@link CanaryMonitor.evaluateCanary}. */
export interface EvaluateCanaryResult {
  /** Outcome status of the canary evaluation. */
  status: EvaluateCanaryStatus;
  /** True when at least one watch threshold was breached. */
  breached: boolean;
  /** Breached metric details (empty when healthy or insufficient samples). */
  breaches: CanaryBreachDetail[];
  /** Action taken on breach (`'none' | 'question-opened' | 'auto-rolled-back'`). */
  action: EvaluateCanaryAction;
  /** Updated or current `LearningTrack` state. */
  track: LearningTrack;
  /** Cohort comparison computed by `compareAiPromptRuns`, when evaluated. */
  comparison?: AiPromptComparison;
  /** Urgent rollback `ProjectQuestion` opened/reused when `autoRollback === false`. */
  rollbackQuestion?: ProjectQuestionRecord;
  /** True when an existing rollback question or auto-rollback state was replayed idempotently. */
  replay: boolean;
  /** Updated `SmrterDailyLog` carrying the breach alert or rollback incident. */
  dailyLog?: SmrterDailyLog;
}

/** Configuration options for {@link CanaryMonitor}. */
export interface CanaryMonitorOptions {
  /** Optional pre-created `LearningTrackService`. */
  trackService?: LearningTrackService;
  /** Optional pre-created `ProjectQuestionsService` for urgent rollback questions. */
  questionsService?: ProjectQuestionsService;
  /** Injectable clock for deterministic watch-window and alert timestamps. */
  now?: () => Date;
}

interface CanaryCollections {
  dailyLogs: SmrterDailyLogCollection;
  questions: ProjectQuestionCollection;
}

function inOptionalTenant<T>(
  tenantId: string | null,
  work: () => Promise<T>,
): Promise<T> {
  return runInOptionalTenant(tenantId, 'CanaryMonitor', work);
}

function buildTrackCohortSelector(
  projectId: string,
  trackKey: string,
  bindingRevision: number,
): AiPromptCompareSelector {
  return {
    tags: {
      learningTrackKey: trackKey,
      learningBindingRevision: String(bindingRevision),
      ...(projectId ? { projectId } : {}),
    },
  };
}

function detectBreaches(
  comparison: AiPromptComparison,
  watch: CanaryWatchConfig,
): CanaryBreachDetail[] {
  const canary = comparison.b;
  const baseline = comparison.a;
  const breaches: CanaryBreachDetail[] = [];

  if (
    watch.maxRepairRate !== undefined &&
    canary.repairRate !== null &&
    canary.repairRate > watch.maxRepairRate
  ) {
    breaches.push({
      kind: 'repair-rate',
      threshold: watch.maxRepairRate,
      observed: canary.repairRate,
      baseline: baseline.repairRate,
      summary: `Step repair rate ${(canary.repairRate * 100).toFixed(1)}% exceeded maxRepairRate ${(watch.maxRepairRate * 100).toFixed(1)}%`,
    });
  }

  if (
    watch.maxFallbackRate !== undefined &&
    canary.fallbackRate !== null &&
    canary.fallbackRate > watch.maxFallbackRate
  ) {
    breaches.push({
      kind: 'fallback-rate',
      threshold: watch.maxFallbackRate,
      observed: canary.fallbackRate,
      baseline: baseline.fallbackRate,
      summary: `Fallback rate ${(canary.fallbackRate * 100).toFixed(1)}% exceeded maxFallbackRate ${(watch.maxFallbackRate * 100).toFixed(1)}%`,
    });
  }

  if (
    watch.maxP95Ms !== undefined &&
    canary.latencyMs.p95 !== null &&
    canary.latencyMs.p95 > watch.maxP95Ms
  ) {
    breaches.push({
      kind: 'p95-latency',
      threshold: watch.maxP95Ms,
      observed: canary.latencyMs.p95,
      baseline: baseline.latencyMs.p95,
      summary: `p95 latency ${canary.latencyMs.p95}ms exceeded maxP95Ms ${watch.maxP95Ms}ms`,
    });
  }

  if (
    watch.maxMeanCost !== undefined &&
    canary.meanCost !== null &&
    canary.meanCost > watch.maxMeanCost
  ) {
    breaches.push({
      kind: 'mean-cost',
      threshold: watch.maxMeanCost,
      observed: canary.meanCost,
      baseline: baseline.meanCost,
      summary: `Mean cost $${canary.meanCost.toFixed(4)} exceeded maxMeanCost $${watch.maxMeanCost.toFixed(4)}`,
    });
  }

  return breaches;
}

/**
 * Evaluates active canary `LearningTrack` cohorts against baseline usage via
 * `compareAiPromptRuns` tag cohorts and enforces default urgent-question review
 * (`autoRollback: false`) or opt-in atomic single-track rollback
 * (`autoRollback: true`) (#6565).
 */
export class CanaryMonitor {
  private questionsService?: ProjectQuestionsService;
  private readonly now: () => Date;

  private constructor(
    private readonly db: DatabaseInterface,
    private readonly classOptions: SmrtClassOptions,
    private readonly trackService: LearningTrackService,
    private readonly collections: CanaryCollections,
    options: CanaryMonitorOptions,
  ) {
    this.questionsService = options.questionsService;
    this.now = options.now ?? (() => new Date());
  }

  /** Create a {@link CanaryMonitor} bound to `classOptions.db`. */
  static async create(
    classOptions: SmrtClassOptions,
    options: CanaryMonitorOptions = {},
  ): Promise<CanaryMonitor> {
    const dailyLogs = await SmrterDailyLogCollection.create(classOptions);
    const db = dailyLogs.db;
    const shared = { ...classOptions, db };
    const trackService =
      options.trackService ?? (await LearningTrackService.create(shared));
    return new CanaryMonitor(
      db,
      shared,
      trackService,
      {
        dailyLogs,
        questions: await ProjectQuestionCollection.create(shared),
      },
      options,
    );
  }

  /** Attach or update the host `ProjectQuestionsService`. */
  setQuestionsService(service: ProjectQuestionsService): void {
    this.questionsService = service;
  }

  /**
   * Evaluate the active canary cohort of `(tenantId, projectId, trackKey)`
   * within its watch window and trigger either an idempotent urgent rollback
   * `ProjectQuestion` (`autoRollback: false`) or an atomic single-track revert
   * (`autoRollback: true`) on breach.
   */
  async evaluateCanary(
    input: EvaluateCanaryInput,
  ): Promise<EvaluateCanaryResult> {
    const tenantId = input.tenantId === null ? null : input.tenantId.trim();
    if (input.tenantId !== null && !tenantId) {
      throw new TypeError(
        'evaluateCanary requires a non-empty tenantId or explicit null.',
      );
    }
    assertOptionalTenantScope(tenantId, 'CanaryMonitor.evaluateCanary');
    const projectId = input.projectId.trim();
    const trackKey = input.trackKey.trim();
    const now = input.now ?? this.now();

    const track = await this.trackService.getTrack(
      tenantId,
      projectId,
      trackKey,
    );
    if (!track) {
      throw new LearningTrackNotFoundError(projectId, trackKey);
    }

    if (track.status === 'rolled-back') {
      return {
        status: 'already-rolled-back',
        breached: false,
        breaches: [],
        action: 'none',
        track,
        replay: true,
      };
    }

    if (track.status !== 'canary') {
      return {
        status: 'not-in-canary',
        breached: false,
        breaches: [],
        action: 'none',
        track,
        replay: false,
      };
    }

    const promptKey = (
      input.promptKey ??
      track.getSelector().promptKey ??
      ''
    ).trim();
    if (!promptKey) {
      throw new TypeError(
        `evaluateCanary requires a promptKey (either in EvaluateCanaryInput or LearningTrack "${trackKey}" selector.promptKey).`,
      );
    }

    const watch: CanaryWatchConfig = {
      ...track.getWatchConfig(),
      ...(input.watchConfig ?? {}),
    };
    const minCalls = Math.max(1, watch.minCalls ?? DEFAULT_CANARY_MIN_CALLS);

    const canaryBindingRevision = track.bindingRevision;
    const canarySelector =
      input.canarySelector ??
      buildTrackCohortSelector(projectId, trackKey, canaryBindingRevision);
    const baselineSelector =
      input.baselineSelector ??
      buildTrackCohortSelector(
        projectId,
        trackKey,
        Math.max(0, canaryBindingRevision - 1),
      );

    // Note: baseline calls commonly precede `canaryStartedAt`, so only restrict
    // `since` when explicitly passed by the caller or via `watch.windowMs`.
    const since =
      input.since ??
      (watch.windowMs !== undefined
        ? new Date(now.getTime() - watch.windowMs)
        : undefined);

    const comparison = await compareAiPromptRuns(this.db, {
      tenantId,
      promptKey,
      a: baselineSelector,
      b: canarySelector,
      ...(since ? { since } : {}),
      ...(input.until ? { until: input.until } : {}),
    });

    if (comparison.b.calls < minCalls) {
      return {
        status: 'insufficient-samples',
        breached: false,
        breaches: [],
        action: 'none',
        track,
        comparison,
        replay: false,
      };
    }

    const breaches = detectBreaches(comparison, watch);
    if (breaches.length === 0) {
      return {
        status: 'healthy',
        breached: false,
        breaches: [],
        action: 'none',
        track,
        comparison,
        replay: false,
      };
    }

    const bounds = resolveDailyWindowBounds(input.windowKey, now);

    // Opt-in automatic atomic single-track rollback (`autoRollback: true`).
    if (track.autoRollback) {
      const rollback = await this.trackService.rollbackTrack({
        tenantId,
        projectId,
        trackKey,
        expectedRevision: track.revision,
        systemAutoRollback: true,
      });

      const alert: SmrterDailyLogCanaryAlert = {
        trackKey,
        bindingRevision: canaryBindingRevision,
        mode: 'auto-rollback',
        occurredAt: now.toISOString(),
        breaches: breaches.map((b) => b.summary),
      };
      const dailyLog = await this.recordDailyLogCanaryEntry({
        tenantId,
        projectId,
        bounds,
        track: rollback.track,
        alert,
        elevateTo: 'degraded',
      });

      return {
        status: 'breached-auto-rolled-back',
        breached: true,
        breaches,
        action: 'auto-rolled-back',
        track: rollback.track,
        comparison,
        replay: rollback.replay,
        dailyLog,
      };
    }

    // Default (`autoRollback: false`): open ONE idempotent urgent ProjectQuestion
    // + Daily Log alert, without mutating `track.targetJson`!
    let rollbackQuestion: ProjectQuestionRecord | undefined;
    let questionReplay = Boolean(track.rollbackQuestionId);

    if (tenantId !== null) {
      const questionsService = await this.resolveQuestionsService();
      const actor = input.actor ?? {
        type: 'agent' as const,
        id: 'smrter-canary-monitor',
      };
      const breachSummary = breaches.map((b) => b.summary).join('; ');
      const contextReferences: ProjectContextReference[] = [
        { kind: 'other', ref: CANARY_ROLLBACK_CONTEXT_MARKER },
        { kind: 'other', ref: `track:${trackKey}` },
        { kind: 'other', ref: `bindingRevision:${canaryBindingRevision}` },
        { kind: 'other', ref: `prompt:${promptKey}` },
      ];

      const asked = await questionsService.ask(
        { tenantId, actor },
        {
          target: { type: PROJECT_SOURCE_TYPES.project, id: projectId },
          prompt: `Urgent canary alert on track "${trackKey}" (r${canaryBindingRevision}): ${breachSummary}. Roll back to the prior binding?`,
          options: [...CANARY_ROLLBACK_QUESTION_OPTIONS],
          ...(input.owner !== undefined ? { owner: input.owner } : {}),
          contextReferences,
          waiting: {
            urgency: 'urgent',
            brief: `Canary breach on track "${trackKey}" (r${canaryBindingRevision})`,
            recommendation: 'Roll back track',
          },
          requestKey: `smrter:canary-rollback:${projectId}:${trackKey}:r${canaryBindingRevision}`,
        },
      );
      rollbackQuestion = asked.question;
      questionReplay = questionReplay || asked.replay;

      if (track.rollbackQuestionId !== asked.question.id) {
        await inOptionalTenant(tenantId, async () => {
          track.rollbackQuestionId = asked.question.id;
          track.revision += 1;
          await track.save();
        });
      }
    }

    const alert: SmrterDailyLogCanaryAlert = {
      trackKey,
      bindingRevision: canaryBindingRevision,
      mode: 'alert-only',
      occurredAt: now.toISOString(),
      breaches: breaches.map((b) => b.summary),
      ...(rollbackQuestion ? { questionId: rollbackQuestion.id } : {}),
    };
    const dailyLog = await this.recordDailyLogCanaryEntry({
      tenantId,
      projectId,
      bounds,
      track,
      alert,
      elevateTo: 'attention',
      ...(rollbackQuestion
        ? {
            questionId: rollbackQuestion.id,
            questionRevision: rollbackQuestion.revision,
          }
        : {}),
    });

    return {
      status: 'breached-awaiting-approval',
      breached: true,
      breaches,
      action: 'question-opened',
      track,
      comparison,
      ...(rollbackQuestion ? { rollbackQuestion } : {}),
      replay: questionReplay,
      dailyLog,
    };
  }

  private async resolveQuestionsService(): Promise<ProjectQuestionsService> {
    if (!this.questionsService) {
      this.questionsService = await ProjectQuestionsService.create(
        this.classOptions,
        {
          authorize: () => true,
        },
      );
    }
    return this.questionsService;
  }

  private async recordDailyLogCanaryEntry(input: {
    tenantId: string | null;
    projectId: string;
    bounds: ReturnType<typeof resolveDailyWindowBounds>;
    track: LearningTrack;
    alert: SmrterDailyLogCanaryAlert;
    elevateTo: 'attention' | 'degraded';
    questionId?: string;
    questionRevision?: number;
  }): Promise<SmrterDailyLog> {
    return inOptionalTenant(input.tenantId, async () => {
      const existing = await this.collections.dailyLogs.findByWindow(
        input.tenantId,
        input.projectId,
        input.bounds.windowKey,
      );

      const newRefs: ScopedReference[] = [
        {
          sourceType: SMRTER_LEARNING_TRACK_SOURCE_TYPE,
          sourceId: String(input.track.id),
          revision: input.track.revision,
        },
        ...(input.questionId
          ? [
              {
                sourceType: PROJECT_SOURCE_TYPES.question,
                sourceId: input.questionId,
                revision: input.questionRevision ?? 1,
              },
            ]
          : []),
      ];

      if (existing) {
        const mergedRefs = deduplicateScopedReferences([
          ...existing.getEvidenceRefs(),
          ...newRefs,
        ]);
        const mergedQuestions = [
          ...new Set([
            ...existing.getQuestionIds(),
            ...(input.questionId ? [input.questionId] : []),
          ]),
        ];
        const currentMetrics = existing.getMetrics();
        const priorAlerts = currentMetrics.canaryAlerts ?? [];
        const dedupedAlerts = [
          ...priorAlerts.filter(
            (a) =>
              !(
                a.trackKey === input.alert.trackKey &&
                a.bindingRevision === input.alert.bindingRevision &&
                a.mode === input.alert.mode
              ),
          ),
          input.alert,
        ];
        existing.setEvidenceRefs(mergedRefs);
        existing.setQuestionIds(mergedQuestions);
        existing.openQuestionCount = mergedQuestions.length;
        existing.setMetrics({
          ...currentMetrics,
          canaryAlerts: dedupedAlerts,
        });
        if (input.elevateTo === 'degraded' || existing.status === 'green') {
          existing.status = input.elevateTo;
        }
        existing.narrativeCode = `window.${existing.status}.canary`;
        existing.revision += 1;
        await existing.save();
        return existing;
      }

      const created = await this.collections.dailyLogs.create({
        tenantId: input.tenantId,
        projectId: input.projectId,
        windowKey: input.bounds.windowKey,
        windowStartIso: input.bounds.since.toISOString(),
        windowEndIso: input.bounds.until.toISOString(),
        status: input.elevateTo,
        openQuestionCount: input.questionId ? 1 : 0,
        evidenceRefs: newRefs,
        questionIds: input.questionId ? [input.questionId] : [],
        windowMetrics: {
          canaryAlerts: [input.alert],
        },
        narrativeCode: `window.${input.elevateTo}.canary`,
        revision: 1,
      });
      await created.save();
      return created;
    });
  }
}
