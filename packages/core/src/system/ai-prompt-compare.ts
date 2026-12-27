import type { DatabaseInterface } from '@happyvertical/sql';

export class AiUsageScopeError extends Error {
  readonly code = 'AI_USAGE_TENANT_REQUIRED';

  constructor(message: string) {
    super(message);
    this.name = 'AiUsageScopeError';
  }
}

/** The tenant scope every read here takes. */
export interface AiUsageTenantScope {
  /**
   * Tenant whose usage to read; `null` reads global (tenant-less) rows.
   * Required unless `allowCrossTenant` is set.
   */
  tenantId?: string | null;
  /**
   * Reviewed cross-tenant read (operators, the CLI's `--all-tenants`):
   * without `tenantId`, rows of every tenant are read. Joins stay within each
   * row's tenant.
   */
  allowCrossTenant?: boolean;
}

export type AiPromptCompareSelector =
  | {
      templateHash: string;
      model?: never;
      tier?: never;
      tag?: never;
      tags?: never;
    }
  | {
      model: string;
      templateHash?: never;
      tier?: never;
      tag?: never;
      tags?: never;
    }
  | {
      tier: string;
      templateHash?: never;
      model?: never;
      tag?: never;
      tags?: never;
    }
  | {
      tag: { key: string; value: string };
      templateHash?: never;
      model?: never;
      tier?: never;
      tags?: never;
    }
  | {
      tags: Record<string, string>;
      templateHash?: never;
      model?: never;
      tier?: never;
      tag?: never;
    };

/** Options for {@link compareAiPromptRuns}. */
export interface AiPromptCompareOptions extends AiUsageTenantScope {
  /** The prompt key both sides ran (`_smrt_ai_usage.prompt_key`). */
  promptKey: string;
  a: AiPromptCompareSelector;
  b: AiPromptCompareSelector;
  since?: Date;
  until?: Date;
  /**
   * Most transcript references listed per side, worst-labelled first.
   * Default 50, at most 500.
   */
  transcriptLimit?: number;
}

/** Duration percentiles in ms (nearest rank), `null` with no calls. */
export interface AiPromptCompareLatency {
  p50: number | null;
  p90: number | null;
  p95: number | null;
  p99: number | null;
}

/** A stored transcript of one of a side's calls (ids only, no content). */
export interface AiPromptCompareTranscriptRef {
  /** `_smrt_ai_transcripts.id`. */
  id: string;
  callId: string;
  tenantId: string | null;
  createdAt: Date;
  /** Evaluation labels on the call's usage rows or run (same tenant). */
  labels: string[];
  /** Lowest score among those labels; `null` when none is scored. */
  worstScore: number | null;
}

/** Totals for one side. Rates are per usage row, the unit `ai:usage` counts. */
export interface AiPromptCompareSide {
  selector: AiPromptCompareSelector;
  /** Usage rows totalled (hosted-gate blocks excluded, see `blocked`). */
  calls: number;
  /** Hosted-gate refusals matching the side, beside `calls`, never in it. */
  blocked: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** Sum of recorded `estimated_cost` over `costedCalls`, in USD. */
  estimatedCost: number;
  costedCalls: number;
  /** Calls with no rate: counted here, never priced as zero. */
  uncostedCalls: number;
  /** `estimatedCost / costedCalls`; `null` without a costed call. */
  meanCost: number | null;
  latencyMs: AiPromptCompareLatency;
  /** Calls whose `substitutions` tag records a fallback (#4752). */
  fallbackCalls: number;
  fallbackRate: number | null;
  /** Calls whose fusion run (#4753) ended `degraded` or `failed`. */
  degradedCalls: number;
  degradedRate: number | null;
  /**
   * Label distribution. A label on a call counts on that call's row; a run
   * label counts once per side holding the run (the `reportAiUsage()` rule).
   */
  evaluations: Record<string, number>;
  /** Labels counted in `evaluations`. */
  labels: number;
  /** Counted labels that carry a score. */
  scoredLabels: number;
  /** Mean score of `scoredLabels`; `null` when none. */
  meanScore: number | null;
  /** Distinct entry call ids (`entry_call_id`, #4780) among the side's calls. */
  callIds: number;
  /**
   * Workflow step instances (`run_id`, `step_instance_id`) among the side's
   * calls, and those with a call of `attempt > 1` (#5005).
   */
  steps: number;
  repairedSteps: number;
  /** `repairedSteps / steps`; `null` without a step. */
  repairRate: number | null;
  /**
   * `check` events judging the side's calls, or a fusion run that answered
   * the prompt (attributed through the fusion run's prompt and template;
   * only for a `templateHash` side). A pruned trajectory's saved counts are
   * per run, not per prompt, and are not counted here (page section 5).
   */
  checksPassed: number;
  checksFailed: number;
  /** `checksPassed / (checksPassed + checksFailed)`; `null` without a check. */
  checkPassRate: number | null;
  /**
   * Approval decisions attributed through their request to a judged event
   * of the side, the way checks are; requests are not counted, and a
   * decision whose request no longer resolves is left out.
   */
  approvalsGiven: number;
  approvalsRefused: number;
  /** `approvalsGiven / (approvalsGiven + approvalsRefused)`, or `null`. */
  approvalRate: number | null;
  /** Stored transcripts of the side's calls (total, before the limit). */
  transcriptCount: number;
  /**
   * Up to `transcriptLimit` transcripts, worst-labelled first: lowest
   * score, then labelled without a score, then unlabelled; newest first
   * within each, ties by id descending (the `listAiTranscripts()` order).
   */
  transcripts: AiPromptCompareTranscriptRef[];
}

/** The result of {@link compareAiPromptRuns}. */
export interface AiPromptComparison {
  promptKey: string;
  since: Date | null;
  until: Date | null;
  /** The tenant scope, or `undefined` for a cross-tenant read. */
  tenantId?: string | null;
  crossTenant: boolean;
  costBasis: string;
  a: AiPromptCompareSide;
  b: AiPromptCompareSide;
  /** Every row of the prompt in scope, matched or not. */
  rows: number;
  /** Rows matching neither side: accounted for, not totalled. */
  unmatched: number;
  /** Rows matching both sides, totalled on each. */
  inBoth: number;
  excluded: {
    /** External-agent measurements, which have their own summary contract. */
    externalAgent: number;
  };
}

export async function compareAiPromptRuns(
  db: DatabaseInterface,
  options: AiPromptCompareOptions,
): Promise<AiPromptComparison> {
  const { compareAiPromptRuns: run } = await import(
    './ai-prompt-compare-impl.js'
  );
  return run(db, options);
}

export interface AiPromptTemplateHistoryOptions extends AiUsageTenantScope {
  promptKey: string;
  since?: Date;
  until?: Date;
}

/** One template hash seen for a prompt. */
export interface AiPromptTemplateHistoryEntry {
  /** The `templateHash` usage tag; `null` for calls recorded without one. */
  templateHash: string | null;
  /** `promptLayer` tags seen with it (`global`, `tenant`, …), sorted. */
  layers: string[];
  /** `provider:model` values seen with it, sorted. */
  models: string[];
  firstSeen: Date;
  lastSeen: Date;
  /** Usage rows (hosted-gate blocks excluded, see `blocked`). */
  calls: number;
  blocked: number;
}

/** The result of {@link listAiPromptTemplateHistory}. */
export interface AiPromptTemplateHistory {
  promptKey: string;
  since: Date | null;
  until: Date | null;
  tenantId?: string | null;
  crossTenant: boolean;
  /** Newest `lastSeen` first. */
  hashes: AiPromptTemplateHistoryEntry[];
  excluded: { externalAgent: number };
}

/**
 * The template hashes one prompt key ran with in a window, with first and
 * last seen and call counts, so `compareAiPromptRuns()` / `smrt ai:compare`
 * can pick a version without reading the table. Calls recorded without a
 * hash are their own entry (`templateHash: null`), never dropped.
 *
 * Tenant-scoped like {@link compareAiPromptRuns}.
 */

export async function listAiPromptTemplateHistory(
  db: DatabaseInterface,
  options: AiPromptTemplateHistoryOptions,
): Promise<AiPromptTemplateHistory> {
  const { listAiPromptTemplateHistory: run } = await import(
    './ai-prompt-compare-impl.js'
  );
  return run(db, options);
}
