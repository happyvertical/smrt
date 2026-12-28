/**
 * Authored-option Quick Check service and idempotent evaluation writer (#6563).
 *
 * Selects up to 2–3 diverse high-uncertainty calls per window (multi-attempt
 * repairs, fusion/seat degradations, fallback substitutions) authorized in the
 * target tenant/project, opens authored-option `ProjectQuestion` Quick Checks
 * via `ProjectQuestionsService`, links their `questionIds` onto `SmrterDailyLog`,
 * and records human answers into `_smrt_ai_evaluations` (`recordAiEvaluation`)
 * guarded by a durable unique receipt keyed on `(tenantId, questionId)`.
 *
 * Strict invariant: answering a Quick Check writes ONLY `_smrt_ai_evaluations`
 * (and its idempotency receipt) — leaving `Fact`, `ProjectDecision`,
 * `DirectiveProposal`, `PromptOverride`, and routing policies 100% untouched.
 */

import {
  type AiEvaluationRecord,
  recordAiEvaluation,
  runOnce,
  type SmrtClassOptions,
} from '@happyvertical/smrt-core';
import { PROJECT_SOURCE_TYPES } from '@happyvertical/smrt-projects';
import {
  type ProjectContextReference,
  type ProjectGovernanceOwner,
  type ProjectQuestionAnswerCommand,
  type ProjectQuestionAnswerEffect,
  ProjectQuestionCollection,
  type ProjectQuestionContext,
  type ProjectQuestionEffectRequest,
  type ProjectQuestionOptionInput,
  type ProjectQuestionRecord,
  type ProjectQuestionsService,
} from '@happyvertical/smrt-projects/questions';
import {
  assertTenantReadAllowed,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { SmrterDailyLogCollection } from '../models/SmrterDailyLog.js';
import { SmrterWatermarkCollection } from '../models/SmrterWatermark.js';
import {
  drainAiRunsWindow,
  drainAiUsageWindow,
  hasUsageSubstitutions,
  isUsageRowAttributedToProject,
  loadRunAttributionMetaChunked,
  loadRunTagsChunked,
  resolveProjectAttributedRunIds,
} from '../utils/paged-signals.js';
import { resolveDailyWindowBounds } from './daily-log-service.js';

export const QUICK_CHECK_CONTEXT_MARKER = 'smrter:quick-check';
export const QUICK_CHECK_RECEIPT_SCOPE = 'quick-check-receipt';
export const QUICK_CHECK_EVALUATION_METRIC = 'quick_check';

export const QUICK_CHECK_OPTION_IDS = [
  'good',
  'needs-improvement',
  'wrong',
] as const;

export type QuickCheckOptionId = (typeof QUICK_CHECK_OPTION_IDS)[number];

/** Authored options attached to every Quick Check `ProjectQuestion`. */
export const QUICK_CHECK_OPTIONS: readonly ProjectQuestionOptionInput[] = [
  {
    id: 'good',
    label: 'Looks good',
    description: 'Output met expectations without issues.',
    recommended: true,
  },
  {
    id: 'needs-improvement',
    label: 'Needs improvement',
    description: 'Acceptable after repair or fallback, but should be cleaner.',
  },
  {
    id: 'wrong',
    label: 'Incorrect output',
    description: 'Output was wrong or missed a governing constraint.',
  },
];

export type QuickCheckUncertaintyReason =
  | 'multi-attempt-repair'
  | 'fusion-degradation'
  | 'fallback-substitution'
  | 'low-confidence';

export interface QuickCheckCandidate {
  callId: string | null;
  runId: string | null;
  promptKey: string;
  model: string;
  className: string;
  attempt: number;
  reason: QuickCheckUncertaintyReason;
  severity: number;
  createdAt: Date;
}

export interface SelectAndAskQuickChecksInput {
  tenantId: string;
  projectId: string;
  windowKey?: string;
  since?: Date;
  until?: Date;
  /** Optional clock override for deterministic window bounds and cursor clamping. */
  now?: Date;
  /** Maximum diverse Quick Checks to open for the window (default `3`, range `1..5`). */
  maxQuickChecks?: number;
  /** Optional owner assigned to the opened `ProjectQuestion`s. */
  owner?: ProjectGovernanceOwner | null;
  /** Actor identity asking the Quick Check (defaults to `{ type: 'agent', id: 'smrter-quick-check' }`). */
  actor?: ProjectQuestionContext['actor'];
}

export interface SelectAndAskQuickChecksResult {
  candidates: QuickCheckCandidate[];
  questions: ProjectQuestionRecord[];
  questionIds: string[];
  linkedToDailyLog: boolean;
}

export interface RecordQuickCheckAnswerInput {
  tenantId: string;
  questionId: string;
  selectedOptionId: string;
  actorId?: string;
  contextReferences?: readonly ProjectContextReference[];
  /** Optional clock override for receipt timestamp determinism. */
  now?: Date;
}

export interface RecordQuickCheckAnswerResult {
  recorded: boolean;
  replay: boolean;
  evaluationId: string | null;
  target: { callId: string | null; runId: string | null } | null;
}

export interface QuickCheckServiceOptions {
  questionsService?: ProjectQuestionsService;
  /** Default cap of diverse Quick Checks opened per window (`2`–`3`, default `3`). */
  maxQuickChecks?: number;
  /** Page size used when draining descending AI run and usage windows (default `1000`). */
  signalPageSize?: number;
  /** Injectable clock for deterministic window bounds and receipt timestamps. */
  now?: () => Date;
}

interface QuickCheckCollections {
  dailyLogs: SmrterDailyLogCollection;
  watermarks: SmrterWatermarkCollection;
  questions: ProjectQuestionCollection;
}

function getRows(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) return result as Record<string, unknown>[];
  if (result && typeof result === 'object' && 'rows' in result) {
    const rows = (result as { rows?: unknown }).rows;
    if (Array.isArray(rows)) return rows as Record<string, unknown>[];
  }
  return [];
}

function hasSubstitutions(tags: Record<string, unknown>): boolean {
  return hasUsageSubstitutions(tags);
}

function mapOptionToVerdict(optionId: string): {
  label: QuickCheckOptionId;
  value: number;
} | null {
  switch (optionId) {
    case 'good':
      return { label: 'good', value: 1 };
    case 'needs-improvement':
      return { label: 'needs-improvement', value: 0.5 };
    case 'wrong':
      return { label: 'wrong', value: 0 };
    default:
      return null;
  }
}

function extractQuickCheckTargetFromRefs(
  refs: readonly ProjectContextReference[],
): { isQuickCheck: boolean; callId: string | null; runId: string | null } {
  let isQuickCheck = false;
  let callId: string | null = null;
  let runId: string | null = null;
  for (const entry of refs) {
    const ref = typeof entry?.ref === 'string' ? entry.ref.trim() : '';
    if (ref === QUICK_CHECK_CONTEXT_MARKER) {
      isQuickCheck = true;
    } else if (ref.startsWith('ai-call:')) {
      const id = ref.slice('ai-call:'.length).trim();
      if (id) callId = id;
    } else if (ref.startsWith('ai-run:')) {
      const id = ref.slice('ai-run:'.length).trim();
      if (id) runId = id;
    }
  }
  return { isQuickCheck, callId, runId };
}

function describeUncertaintyReason(
  reason: QuickCheckUncertaintyReason,
  attempt: number,
): string {
  switch (reason) {
    case 'multi-attempt-repair':
      return `repaired on attempt ${attempt}`;
    case 'fusion-degradation':
      return 'completed with degraded seat or run fallback';
    case 'fallback-substitution':
      return 'answered via fallback model substitution';
    case 'low-confidence':
      return 'flagged with elevated uncertainty';
  }
}

/**
 * Selects diverse high-uncertainty AI calls, opens authored-option Quick Check
 * `ProjectQuestion`s, and writes idempotent `_smrt_ai_evaluations` receipts (#6563).
 */
export class QuickCheckService {
  private questionsService?: ProjectQuestionsService;
  private readonly now: () => Date;

  private constructor(
    private readonly db: DatabaseInterface,
    private readonly collections: QuickCheckCollections,
    private readonly options: QuickCheckServiceOptions,
  ) {
    this.questionsService = options.questionsService;
    this.now = options.now ?? (() => new Date());
  }

  static async create(
    classOptions: SmrtClassOptions,
    options: QuickCheckServiceOptions = {},
  ): Promise<QuickCheckService> {
    const dailyLogs = await SmrterDailyLogCollection.create(classOptions);
    const db = dailyLogs.db;
    const shared = { ...classOptions, db };
    return new QuickCheckService(
      db,
      {
        dailyLogs,
        watermarks: await SmrterWatermarkCollection.create(shared),
        questions: await ProjectQuestionCollection.create(shared),
      },
      options,
    );
  }

  /** Attach or update the host `ProjectQuestionsService` (useful when wiring `onAnswer` reciprocally). */
  setQuestionsService(service: ProjectQuestionsService): void {
    this.questionsService = service;
  }

  /**
   * Build a `ProjectQuestionAnswerEffect` suitable for `ProjectQuestionsService.create({ db }, { onAnswer })`.
   *
   * Processes Quick Check answers idempotently and forwards non-Quick-Check
   * questions to `chainedEffect` if supplied.
   */
  createQuestionAnswerEffect(
    chainedEffect?: ProjectQuestionAnswerEffect,
  ): ProjectQuestionAnswerEffect {
    return async (request: ProjectQuestionEffectRequest): Promise<void> => {
      const result = await this.recordQuickCheckAnswer({
        tenantId: request.tenantId,
        questionId: request.question.id,
        selectedOptionId: request.selectedOptionId,
        actorId: request.answeredBy.id,
      });
      if (!result.recorded && !result.replay && chainedEffect) {
        await chainedEffect(request);
      }
    };
  }

  /**
   * Answer a Quick Check `ProjectQuestion` via `ProjectQuestionsService` and
   * ensure its human evaluation is recorded idempotently even if `onAnswer` was
   * not pre-wired on the host `ProjectQuestionsService`.
   */
  async answerQuickCheck(
    context: ProjectQuestionContext,
    command: ProjectQuestionAnswerCommand,
  ): Promise<{
    question: ProjectQuestionRecord;
    questionReplay: boolean;
    evaluation: RecordQuickCheckAnswerResult;
  }> {
    if (!this.questionsService) {
      throw new Error(
        'QuickCheckService requires a configured ProjectQuestionsService to answer questions.',
      );
    }
    const { question, replay } = await this.questionsService.answer(
      context,
      command,
    );
    const evaluation = await this.recordQuickCheckAnswer({
      tenantId: context.tenantId,
      questionId: question.id,
      selectedOptionId: question.selectedOptionId,
      actorId: context.actor.id,
      contextReferences: question.contextReferences,
    });
    return {
      question,
      questionReplay: replay,
      evaluation,
    };
  }

  /**
   * Select up to 2–3 diverse high-uncertainty calls in `(tenantId, projectId, windowKey)`,
   * open authored-option `ProjectQuestion` Quick Checks, and link their
   * `questionIds` onto `SmrterDailyLog` when present.
   */
  async selectAndAskQuickChecks(
    input: SelectAndAskQuickChecksInput,
  ): Promise<SelectAndAskQuickChecksResult> {
    const tenantId = input.tenantId?.trim();
    const projectId = input.projectId?.trim();
    if (!tenantId) {
      throw new TypeError(
        'selectAndAskQuickChecks requires a non-empty tenantId.',
      );
    }
    if (!projectId) {
      throw new TypeError(
        'selectAndAskQuickChecks requires a non-empty projectId.',
      );
    }
    if (!this.questionsService) {
      throw new Error(
        'QuickCheckService requires a configured ProjectQuestionsService to ask Quick Checks.',
      );
    }
    assertTenantReadAllowed(tenantId, 'QuickCheckService');

    const now = input.now ?? this.now();
    const bounds = resolveDailyWindowBounds(input.windowKey, now);
    const since = input.since ?? bounds.since;
    const rawUntil = input.until ?? bounds.until;
    const until =
      rawUntil.getTime() <= now.getTime() ? rawUntil : new Date(now.getTime());
    const maxQuickChecks = Math.min(
      Math.max(
        1,
        Math.floor(input.maxQuickChecks ?? this.options.maxQuickChecks ?? 3),
      ),
      5,
    );

    const candidates = await this.selectDiverseCandidates({
      tenantId,
      projectId,
      since,
      until,
      maxQuickChecks,
    });

    const actor = input.actor ?? {
      type: 'agent' as const,
      id: 'smrter-quick-check',
    };
    const questions: ProjectQuestionRecord[] = [];

    for (const candidate of candidates) {
      const targetRef = candidate.callId
        ? `ai-call:${candidate.callId}`
        : `ai-run:${candidate.runId}`;
      const labelTarget =
        candidate.promptKey || candidate.className || 'AI call';
      const reasonDesc = describeUncertaintyReason(
        candidate.reason,
        candidate.attempt,
      );
      const prompt = `Quick Check: How was the output for ${labelTarget} (${reasonDesc})?`;

      const contextReferences: ProjectContextReference[] = [
        { kind: 'other', ref: QUICK_CHECK_CONTEXT_MARKER },
        { kind: 'other', ref: targetRef },
        { kind: 'other', ref: `reason:${candidate.reason}` },
        ...(candidate.promptKey
          ? [
              {
                kind: 'other' as const,
                ref: `prompt:${candidate.promptKey}`,
              },
            ]
          : []),
      ];

      const { question } = await this.questionsService.ask(
        { tenantId, actor },
        {
          target: { type: PROJECT_SOURCE_TYPES.project, id: projectId },
          prompt,
          options: [...QUICK_CHECK_OPTIONS],
          ...(input.owner !== undefined ? { owner: input.owner } : {}),
          contextReferences,
          waiting: {
            urgency: 'low',
            brief: `Quick Check on ${labelTarget} (${candidate.reason})`,
            recommendation: 'Looks good',
          },
          requestKey: `smrter:quick-check:${projectId}:${targetRef}`,
        },
      );
      questions.push(question);
    }

    const questionIds = questions.map((q) => q.id);
    let linkedToDailyLog = false;
    if (questionIds.length > 0) {
      linkedToDailyLog = await this.linkQuestionsToDailyLog(
        tenantId,
        projectId,
        bounds.windowKey,
        questionIds,
      );
    }

    return {
      candidates,
      questions,
      questionIds,
      linkedToDailyLog,
    };
  }

  /**
   * Idempotently record a human Quick Check answer into `_smrt_ai_evaluations`.
   *
   * Guarded by BOTH `runOnce` (`_smrt_run_once_claims`) for transactional
   * race-safety AND a permanent `SmrterWatermark` receipt row keyed on
   * `(tenantId, 'quick-check-receipt', questionId)` so retries or replays
   * never duplicate `_smrt_ai_evaluations` rows and never mutate `Fact`,
   * `ProjectDecision`, `DirectiveProposal`, or routing tables.
   */
  async recordQuickCheckAnswer(
    input: RecordQuickCheckAnswerInput,
  ): Promise<RecordQuickCheckAnswerResult> {
    const tenantId = input.tenantId?.trim();
    const questionId = input.questionId?.trim();
    if (!tenantId || !questionId) {
      throw new TypeError(
        'recordQuickCheckAnswer requires non-empty tenantId and questionId.',
      );
    }
    assertTenantReadAllowed(tenantId, 'QuickCheckService');

    const verdict = mapOptionToVerdict(input.selectedOptionId);
    if (!verdict) {
      return {
        recorded: false,
        replay: false,
        evaluationId: null,
        target: null,
      };
    }

    // Resolve context references from caller or persisted ProjectQuestion in the same tenant.
    let refs = input.contextReferences;
    if (!refs) {
      const storedQuestion = await withTenant({ tenantId }, () =>
        this.collections.questions.findOne({
          where: { id: questionId, tenantId },
        }),
      );
      if (!storedQuestion) {
        return {
          recorded: false,
          replay: false,
          evaluationId: null,
          target: null,
        };
      }
      refs = storedQuestion.getContextReferences();
    }

    const parsed = extractQuickCheckTargetFromRefs(refs);
    if (!parsed.isQuickCheck || (!parsed.callId && !parsed.runId)) {
      return {
        recorded: false,
        replay: false,
        evaluationId: null,
        target: null,
      };
    }

    // Prefer callId when present (`recordAiEvaluation` requires strictly ONE of callId or runId).
    const target = parsed.callId
      ? { callId: parsed.callId, runId: null }
      : { callId: null, runId: parsed.runId };

    // Fast durable receipt check before opening a transaction.
    const existingReceipt = await this.collections.watermarks.findCursor(
      tenantId,
      QUICK_CHECK_RECEIPT_SCOPE,
      questionId,
    );
    if (existingReceipt?.cursorId) {
      return {
        recorded: false,
        replay: true,
        evaluationId: existingReceipt.cursorId,
        target,
      };
    }

    let wonExecution = false;
    const claimed = await runOnce<{ evaluationId: string }>(
      {
        db: this.db,
        tenantId,
        // Fixed actor + fixed content so the receipt key depends strictly on (tenantId, questionId).
        actor: 'smrter.quick-check',
        token: questionId,
        content: { questionId },
      },
      async (tx) => {
        wonExecution = true;
        const evaluation: AiEvaluationRecord = await recordAiEvaluation(tx, {
          ...(target.callId
            ? { callId: target.callId }
            : { runId: target.runId }),
          tenantId,
          metric: QUICK_CHECK_EVALUATION_METRIC,
          label: verdict.label,
          value: verdict.value,
          scale: '0..1',
          evaluator: 'human',
          evidence: {
            questionId,
            ...(input.actorId ? { answeredBy: input.actorId } : {}),
          },
        });
        return { evaluationId: evaluation.id };
      },
    );

    // Persist permanent receipt in SmrterWatermark (survives 30-day run_once_claims retention).
    if (wonExecution) {
      await this.collections.watermarks.advanceCursor({
        tenantId,
        scopeKey: QUICK_CHECK_RECEIPT_SCOPE,
        sourceName: questionId,
        cursorTimestamp: (input.now ?? this.now()).toISOString(),
        cursorId: claimed.evaluationId,
        processedDelta: 1,
        metadata: {
          evaluationId: claimed.evaluationId,
          label: verdict.label,
          ...(target.callId ? { callId: target.callId } : {}),
          ...(target.runId ? { runId: target.runId } : {}),
        },
      });
    }

    return {
      recorded: wonExecution,
      replay: !wonExecution,
      evaluationId: claimed.evaluationId,
      target,
    };
  }

  private async selectDiverseCandidates(input: {
    tenantId: string;
    projectId: string;
    since: Date;
    until: Date;
    maxQuickChecks: number;
  }): Promise<QuickCheckCandidate[]> {
    // 1. Drain window runs and usage rows across all pages so backlog > page 1 is never skipped.
    const [runs, usageRows] = await Promise.all([
      drainAiRunsWindow(this.db, {
        tenantId: input.tenantId,
        since: input.since,
        until: input.until,
        pageSize: this.options.signalPageSize,
      }),
      drainAiUsageWindow(this.db, {
        tenantId: input.tenantId,
        since: input.since,
        until: input.until,
        pageSize: this.options.signalPageSize,
      }),
    ]);

    const runTagsById = await loadRunTagsChunked(
      this.db,
      runs.map((r) => r.id),
    );
    const knownRunIds = new Set(runs.map((r) => r.id));
    const missingUsageRunIds = usageRows
      .map((row) => row.runId)
      .filter((id): id is string => Boolean(id) && !knownRunIds.has(id!));
    const extraRunMetaById =
      missingUsageRunIds.length > 0
        ? await loadRunAttributionMetaChunked(
            this.db,
            input.tenantId,
            missingUsageRunIds,
          )
        : undefined;
    const projectAttributedRunIds = resolveProjectAttributedRunIds({
      projectId: input.projectId,
      runs,
      runTagsById,
      extraRunMetaById,
    });
    const runsById = new Map(runs.map((r) => [r.id, r]));

    // 2. Load human-evaluated callIds and runIds in bounded chunks for the drained candidates.
    const alreadyEvaluatedCalls = new Set<string>();
    const alreadyEvaluatedRuns = new Set<string>();
    const candidateCallIds = [...new Set(usageRows.map((row) => row.id))];
    const candidateRunIds = [
      ...new Set(
        [
          ...runs.map((r) => r.id),
          ...usageRows
            .map((row) => row.runId)
            .filter((id): id is string => Boolean(id)),
        ].filter(Boolean),
      ),
    ];
    try {
      const chunkSize = 200;
      const lookups: Array<['call_id' | 'run_id', string[]]> = [
        ['call_id', candidateCallIds],
        ['run_id', candidateRunIds],
      ];
      for (const [col, ids] of lookups) {
        for (let start = 0; start < ids.length; start += chunkSize) {
          const chunk = ids.slice(start, start + chunkSize);
          const marks = chunk.map((_, idx) => `$${idx + 1}`).join(', ');
          const evalRows = getRows(
            await this.db.query(
              `SELECT call_id, run_id FROM _smrt_ai_evaluations
                WHERE tenant_id = $${chunk.length + 1}
                  AND evaluator = 'human'
                  AND ${col} IN (${marks})`,
              ...chunk,
              input.tenantId,
            ),
          );
          for (const row of evalRows) {
            if (row.call_id) alreadyEvaluatedCalls.add(String(row.call_id));
            if (row.run_id) alreadyEvaluatedRuns.add(String(row.run_id));
          }
        }
      }
    } catch {
      // Ignore missing evaluations table.
    }

    // 3. Score project-attributed `_smrt_ai_usage` rows in window.
    const pool: QuickCheckCandidate[] = [];
    const seenTargets = new Set<string>();

    for (const row of usageRows) {
      const callId = row.id;
      if (
        row.operation === 'blocked' ||
        (row.operation === 'external_agent' &&
          callId.startsWith('external_agent:')) ||
        alreadyEvaluatedCalls.has(callId)
      ) {
        continue;
      }
      const promptKey = row.promptKey ?? '';
      if (promptKey === 'smrter.dailyLog.narrative') continue;

      const runId = row.runId;
      if (runId && alreadyEvaluatedRuns.has(runId)) continue;

      if (
        !isUsageRowAttributedToProject(
          row,
          input.projectId,
          projectAttributedRunIds,
        )
      ) {
        continue;
      }

      const parentRun = runId ? runsById.get(runId) : undefined;
      const attempt = row.attempt;
      const isDegradedRun = Boolean(
        parentRun && (parentRun.degraded || parentRun.degradedSeats > 0),
      );
      const isFallback = hasSubstitutions(row.tags);
      const confidence =
        typeof row.tags.confidence === 'number' ? row.tags.confidence : null;
      const isLowConfidence =
        row.tags.highUncertainty === true ||
        (confidence !== null && confidence < 0.7);

      let reason: QuickCheckUncertaintyReason | null = null;
      let severity = 0;
      if (attempt > 1) {
        reason = 'multi-attempt-repair';
        severity = 30 + Math.min(attempt, 10);
      } else if (isDegradedRun) {
        reason = 'fusion-degradation';
        severity = 25 + (parentRun?.degradedSeats ?? 1);
      } else if (isFallback) {
        reason = 'fallback-substitution';
        severity = 20;
      } else if (isLowConfidence) {
        reason = 'low-confidence';
        severity = 15;
      }

      if (!reason) continue;
      seenTargets.add(`call:${callId}`);
      if (runId) seenTargets.add(`run:${runId}`);

      pool.push({
        callId,
        runId,
        promptKey,
        model: `${row.provider}:${row.model}`,
        className: row.className ?? '',
        attempt,
        reason,
        severity,
        createdAt: row.createdAt,
      });
    }

    // Also include degraded fusion/turn runs attributed to `projectId` that recorded no separate usage row yet.
    for (const run of runs) {
      if (
        (!run.degraded && run.degradedSeats <= 0) ||
        alreadyEvaluatedRuns.has(run.id) ||
        seenTargets.has(`run:${run.id}`) ||
        !projectAttributedRunIds.has(run.id)
      ) {
        continue;
      }

      pool.push({
        callId: null,
        runId: run.id,
        promptKey: run.promptKey ?? '',
        model: run.mode || run.type,
        className: run.className ?? run.definitionKey ?? '',
        attempt: 1,
        reason: 'fusion-degradation',
        severity: 24 + run.degradedSeats,
        createdAt: run.createdAt,
      });
    }

    pool.sort(
      (a, b) =>
        b.severity - a.severity ||
        b.createdAt.getTime() - a.createdAt.getTime(),
    );

    // Greedy diversity selection across (reason, promptKey, model) up to maxQuickChecks.
    const selected: QuickCheckCandidate[] = [];
    const usedReasons = new Set<string>();
    const usedPrompts = new Set<string>();
    const usedModels = new Set<string>();
    const remaining = [...pool];

    while (selected.length < input.maxQuickChecks && remaining.length > 0) {
      let bestIdx = 0;
      let bestScore = -1;
      for (let i = 0; i < remaining.length; i += 1) {
        const cand = remaining[i]!;
        let novelty = cand.severity;
        if (!usedReasons.has(cand.reason)) novelty += 100;
        if (cand.promptKey && !usedPrompts.has(cand.promptKey)) novelty += 50;
        if (cand.model && !usedModels.has(cand.model)) novelty += 25;
        if (novelty > bestScore) {
          bestScore = novelty;
          bestIdx = i;
        }
      }
      const picked = remaining.splice(bestIdx, 1)[0]!;
      selected.push(picked);
      usedReasons.add(picked.reason);
      if (picked.promptKey) usedPrompts.add(picked.promptKey);
      if (picked.model) usedModels.add(picked.model);
    }

    return selected;
  }

  private async linkQuestionsToDailyLog(
    tenantId: string,
    projectId: string,
    windowKey: string,
    questionIds: readonly string[],
  ): Promise<boolean> {
    const existing = await this.collections.dailyLogs.findByWindow(
      tenantId,
      projectId,
      windowKey,
    );
    if (!existing) return false;

    const mergedIds = [
      ...new Set([...existing.getQuestionIds(), ...questionIds]),
    ];
    const evidence = [...existing.getEvidenceRefs()];
    for (const qId of questionIds) {
      evidence.push({
        sourceType: PROJECT_SOURCE_TYPES.question,
        sourceId: qId,
        revision: 1,
      });
    }
    existing.setQuestionIds(mergedIds);
    existing.setEvidenceRefs(evidence);
    existing.openQuestionCount = Math.max(
      existing.openQuestionCount,
      mergedIds.length,
    );
    if (existing.status === 'green') {
      existing.status = 'attention';
    }
    existing.revision += 1;
    await withTenant({ tenantId }, () => existing.save());
    return true;
  }
}
