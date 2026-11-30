import type { DatabaseInterface } from '@happyvertical/sql';
import { DEFAULT_AI_COST_RATES } from '../adapters/cost-rates.js';

export const AI_EVALUATION_VALUE_TYPES = ['number', 'boolean', 'text'] as const;

export type AiEvaluationValueType = (typeof AI_EVALUATION_VALUE_TYPES)[number];

/** A recorded evaluation's value, read back through its `value_type`. */
export type AiEvaluationValue = number | boolean | string;

/** The metric an evaluation has when none is named. */
export const AI_EVALUATION_DEFAULT_METRIC = 'outcome';

/**
 * Who made an evaluation: `human`, `app`, or an automated grader written
 * `grader:<name>@<version>`, for example `grader:faithfulness@2`.
 */

export interface AiEvaluationInput {
  /** The call (`_smrt_ai_usage.id`, its call id) this evaluation judges. */
  callId?: string | null;
  /** The run (`_smrt_ai_usage.run_id`) this evaluation judges as a whole. */
  runId?: string | null;
  /** What was measured. Defaults to `outcome`. */
  metric?: string;
  /**
   * The measure. A number, boolean or string; `valueType` defaults to the
   * type of the value (`number` when there is none).
   */
  value?: AiEvaluationValue | null;
  valueType?: AiEvaluationValueType;
  /** The scale a number is read on, for example `0..1`. */
  scale?: string | null;
  /** The verdict, e.g. `accepted`, `rejected`, `edited`. Free text. */
  label?: string | null;
  /** Optional evidence; objects and arrays are stored as JSON text. */
  evidence?: string | Record<string, unknown> | unknown[] | null;
  /** `human`, `app` or `grader:<name>@<version>`. */
  evaluator: string;
  /**
   * Tenant of the judged usage. Omit it to take the tenant of the usage row
   * or run; when given it must match, or the evaluation is refused.
   */
  tenantId?: string | null;
  /** Defaults to now. */
  createdAt?: Date;
}

/** One persisted `_smrt_ai_evaluations` row. */
export interface AiEvaluationRecord {
  id: string;
  callId: string | null;
  runId: string | null;
  metric: string;
  value: AiEvaluationValue | null;
  valueType: AiEvaluationValueType;
  scale: string | null;
  label: string | null;
  evidence: string | null;
  evaluator: string;
  tenantId: string | null;
  createdAt: Date;
}

/** Thrown when an evaluation names usage that does not exist or belongs elsewhere. */
export class AiEvaluationTargetError extends Error {
  readonly code:
    | 'AI_EVALUATION_UNKNOWN_TARGET'
    | 'AI_EVALUATION_TENANT_MISMATCH';

  constructor(code: AiEvaluationTargetError['code'], message: string) {
    super(message);
    this.name = 'AiEvaluationTargetError';
    this.code = code;
  }
}

/**
 * Tenants owning the usage an evaluation targets. Throws when nothing is
 * found.
 */

export async function recordAiEvaluation(
  db: DatabaseInterface,
  input: AiEvaluationInput,
): Promise<AiEvaluationRecord> {
  const { recordAiEvaluation: run } = await import(
    './ai-usage-observability-impl.js'
  );
  return run(db, input);
}

export interface AiEvaluationListOptions {
  callId?: string;
  runId?: string;
  metric?: string;
  label?: string;
  /** `null` selects global (tenant-less) evaluations; omit for every tenant. */
  tenantId?: string | null;
  since?: Date;
  until?: Date;
  /** Default 100. */
  limit?: number;
}

/** The usage columns an evaluation read returns beside each evaluation. */
export interface AiEvaluationUsageRow {
  id: string;
  provider: string;
  model: string;
  operation: string;
  className: string | null;
  tenantId: string | null;
  promptKey: string | null;
  tierRequested: string | null;
  tierResolved: string | null;
  runId: string | null;
  /** The call's id; equal to `id`. */
  callId: string | null;
  /** The entry call the call belongs to (a transcript's `callId`). */
  entryCallId: string | null;
  totalTokens: number | null;
  estimatedCost: number | null;
  duration: number;
  createdAt: Date;
}

/** The run an evaluation judges, as an evaluation read shows it. */
export interface AiEvaluationRunTarget {
  kind: 'run';
  id: string;
  type: string;
  definitionKey: string | null;
  status: string;
  promptKey: string | null;
  templateHash: string | null;
}

/** The call an evaluation judges: its usage row. */
export interface AiEvaluationCallTarget {
  kind: 'call';
  usage: AiEvaluationUsageRow;
}

/** An evaluation with the usage rows it judges. */
export interface AiEvaluationWithUsage extends AiEvaluationRecord {
  /**
   * The judged rows: the `call_id` row and/or every row of `run_id`, oldest
   * first. Empty once retention has pruned them; the evaluation itself
   * survives.
   */
  usage: AiEvaluationUsageRow[];
  /**
   * What it judges: the call's usage row or the run's row. NULL (never an
   * error) once that row was pruned: evaluations are never swept and keep
   * an id that no longer resolves (page section 8).
   */
  target: AiEvaluationCallTarget | AiEvaluationRunTarget | null;
}

export async function listAiEvaluations(
  db: DatabaseInterface,
  options: AiEvaluationListOptions = {},
): Promise<AiEvaluationWithUsage[]> {
  const { listAiEvaluations: run } = await import(
    './ai-usage-observability-impl.js'
  );
  return run(db, options);
}

/** Dimensions `reportAiUsage()` can group by. */
export const AI_USAGE_REPORT_DIMENSIONS = [
  'prompt',
  'model',
  'tier',
  'class',
  'tenant',
  'fusion',
  'source',
  'template',
] as const;

export type AiUsageReportDimension =
  (typeof AI_USAGE_REPORT_DIMENSIONS)[number];

/** Options for {@link reportAiUsage}. */
export interface AiUsageReportOptions {
  /** Grouping dimensions, in order. Default `['prompt']`. */
  by?: AiUsageReportDimension[];
  since?: Date;
  until?: Date;
  /**
   * Total only this tenant's rows; `null` only global rows. Applied as a
   * SQL predicate of the page queries; other tenants' rows are only counted
   * (`excluded.otherTenants`), never read.
   */
  tenantId?: string | null;
  /**
   * Also count, per bucket and in the totals, the calls that have a stored
   * transcript (#4781): distinct `call_id`s with a `_smrt_ai_transcripts`
   * row of the same tenant. A count only; no transcript content is read.
   */
  transcripts?: boolean;
}

/** Totals for one bucket (or the whole report). */
export interface AiUsageReportStats {
  calls: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** Sum of `estimated_cost` over `costedCalls` only, in USD. */
  estimatedCost: number;
  /** Calls with a recorded cost estimate. */
  costedCalls: number;
  /** Calls with no rate for their model: counted here, never priced as zero. */
  uncostedCalls: number;
  /** Median duration in ms (lower median), or null with no calls. */
  p50DurationMs: number | null;
  /** Calls whose `substitutions` tag records at least one fallback (#4752). */
  substitutions: number;
  /** Evaluation labels per label name. */
  evaluations: Record<string, number>;
  /**
   * Calls the hosted gate refused (#4760): zero-usage rows with
   * `operation: 'blocked'`. Counted here, beside `calls`, never in it: a
   * blocked call ran nothing, so it adds no tokens, cost or duration.
   */
  blocked: number;
  /**
   * Calls with a stored transcript (#4781), counted once per call. Present
   * only when the report was asked for `transcripts: true`.
   */
  transcripts?: number;
}

/** One group of the report. */
export interface AiUsageReportBucket extends AiUsageReportStats {
  /** Value per requested dimension; `null` means the row carried none. */
  key: Partial<Record<AiUsageReportDimension, string | null>>;
}

/** The result of {@link reportAiUsage}. */
export interface AiUsageReport {
  by: AiUsageReportDimension[];
  since: Date | null;
  until: Date | null;
  /** The tenant filter, when one was given. */
  tenantId?: string | null;
  /** How `estimatedCost` was derived, stated so a reader can judge it. */
  costBasis: string;
  totals: AiUsageReportStats;
  buckets: AiUsageReportBucket[];
  /** Totalled calls recorded without a prompt key. */
  unattributedCalls: number;
  /** Rows in the window that were not totalled, and why. */
  excluded: {
    /** Rows of another tenant (or of a tenant, under `tenantId: null`). */
    otherTenants: number;
    /** External-agent measurements, which have their own summary contract. */
    externalAgent: number;
  };
}

/** Value written for a NULL dimension in rendered output. */
export const AI_USAGE_UNATTRIBUTED = '(unattributed)';

export const AI_USAGE_COST_BASIS =
  'estimated_cost as recorded at call time: provider:model rates in USD per 1K tokens ' +
  `from DEFAULT_AI_COST_RATES (snapshot 2026-03-12, ${Object.keys(DEFAULT_AI_COST_RATES).length} models) ` +
  'merged with any configured ai usage costRates; calls with no matching rate are counted as uncosted, not priced at zero';

export async function reportAiUsage(
  db: DatabaseInterface,
  options: AiUsageReportOptions = {},
): Promise<AiUsageReport> {
  const { reportAiUsage: run } = await import(
    './ai-usage-observability-impl.js'
  );
  return run(db, options);
}
