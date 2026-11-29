import type { DatabaseInterface } from '@happyvertical/sql';
import {
  AI_RUN_RETENTION_DEFAULTS,
  type AiRunsRetention,
  type AiRunTrajectoryRetention,
  isAiRunTrajectorySampled,
  pruneAiRuns,
  pruneAiRunTrajectories,
} from './ai-run-retention.js';

export {
  AI_RUN_RETENTION_DEFAULTS,
  type AiRunsRetention,
  type AiRunTrajectoryRetention,
  isAiRunTrajectorySampled,
  pruneAiRuns,
  pruneAiRunTrajectories,
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface ChangeFeedRetentionPolicy {
  /** Run this task (default `true`). */
  enabled?: boolean;
  /** Drop entries older than this many days (default 30). */
  maxAgeDays?: number;
  /** Additionally keep at most this many newest entries (default: unbounded). */
  maxRows?: number;
}

/** Retention for AI usage telemetry (`_smrt_ai_usage`). */
export interface AiUsageRetentionPolicy {
  /** Run this task (default `true`). */
  enabled?: boolean;
  /** Drop records older than this many days (default 90). */
  maxAgeDays?: number;
  /** Additionally keep at most this many newest records (default: unbounded). */
  maxRows?: number;
}

/**
 * Retention for AI call transcripts (`_smrt_ai_transcripts`, #4780). Separate
 * from {@link AiUsageRetentionPolicy} so labels and metrics outlive content.
 */
export interface AiTranscriptsRetentionPolicy {
  /** Run this task (default `true`). */
  enabled?: boolean;
  /** Drop transcripts older than this many days (default 30). */
  maxAgeDays?: number;
}

/** Retention for remembered context entries (`_smrt_contexts`). */
export interface ContextsRetentionPolicy {
  /** Run this task (default `true`). */
  enabled?: boolean;
}

/** Retention for the dispatch queue (`_smrt_dispatch`). */
export interface DispatchRetentionPolicy {
  /** Run this task (default `true`). */
  enabled?: boolean;
  /** Drop completed dispatches processed more than this many days ago (default 30). */
  completedOlderThanDays?: number;
  /** Drop failed dispatches last touched more than this many days ago (default 90). */
  failedOlderThanDays?: number;
}

/**
 * Retention for `runOnce()` idempotency claims (`_smrt_run_once_claims`, #3080).
 *
 * Only `status: 'completed'` rows with a `completed_at` older than the window
 * are ever deleted — an `'in_progress'` claim has no `completed_at` and is
 * never touched by this task regardless of age. See
 * {@link pruneRunOnceClaims} and `agents/run-once.md` for the consequence of
 * this window: a caller that replays a `runOnce()` token after its claim has
 * been swept runs `work()` again instead of replaying the stored result, so
 * `maxAgeDays` must stay comfortably longer than any realistic client retry
 * window.
 */
/**
 * The `ai-runs` task (#5005; docs/content/ai-runs.md sections 6.7 and 8).
 * It reconciles `call` reservations older than their threshold, closes runs
 * that are not durable once they have been quiet for `staleRunHours`,
 * cancels descendants left under a final or missing ancestor, and then
 * prunes the trajectories of finished, unprotected runs past
 * `trajectoryMaxAgeDays` (saving their check and approval counts first).
 * Under `dryRun` it only counts the trajectories it would prune. Run rows
 * are pruned with their usage rows by the `aiUsage` age limit (the
 * `ai-usage` task), counting from `finished_at`.
 */
export interface AiRunsSweepPolicy {
  /** Run this task (default `true`). */
  enabled?: boolean;
  /** A non-durable run quiet this long is closed as abandoned (default 24). */
  staleRunHours?: number;
  /** Reservation threshold when no `callTimeoutMs` is set (default 1 hour). */
  staleReservationMinutes?: number;
  /** Keep a finished run's trajectory this many days (default 30). */
  trajectoryMaxAgeDays?: number;
  /**
   * Sampling (0 to 1): the share of runs whose trajectory is kept for the
   * period; the others lose it once finished. Default 1. Decided once per
   * run.
   */
  trajectorySampleRate?: number;
}

/** @deprecated The `ai-runs` task does more than sweep; same type. */
export type AiRunsRetentionPolicy = AiRunsSweepPolicy;

export interface RunOnceClaimsRetentionPolicy {
  /** Run this task (default `true`). */
  enabled?: boolean;
  /** Drop completed claims older than this many days (default 30). */
  maxAgeDays?: number;
}

/**
 * Retention policy for a sweep.
 *
 * Every table is pruned by default; set a table's entry to `false` (or
 * `{ enabled: false }`) to opt that table out, or `enabled: false` at the top
 * level to opt the whole sweep out.
 */
export interface RetentionPolicy {
  /** Run the sweep at all (default `true`). */
  enabled?: boolean;
  /** Report what would be pruned without deleting anything (default `false`). */
  dryRun?: boolean;
  /** `_smrt_changes` retention, or `false` to skip. */
  changes?: ChangeFeedRetentionPolicy | false;
  /** `_smrt_ai_usage` retention, or `false` to skip. */
  aiUsage?: AiUsageRetentionPolicy | false;
  /** `_smrt_ai_transcripts` retention (#4780), or `false` to skip. */
  aiTranscripts?: AiTranscriptsRetentionPolicy | false;
  /** `_smrt_contexts` expiry enforcement, or `false` to skip. */
  contexts?: ContextsRetentionPolicy | false;
  /** `_smrt_dispatch` retention, or `false` to skip. */
  dispatch?: DispatchRetentionPolicy | false;
  /** `_smrt_run_once_claims` retention, or `false` to skip. */
  runOnceClaims?: RunOnceClaimsRetentionPolicy | false;
  /**
   * The `ai-runs` sweep (#5005): stale reservations reconciled, quiet runs
   * that are not durable closed as abandoned; or `false` to skip.
   */
  aiRuns?: AiRunsSweepPolicy | false;
  /**
   * Enable/disable individual tasks contributed through
   * {@link registerRetentionTask}, keyed by task name. Unlisted tasks run.
   */
  tasks?: Record<string, boolean>;
}

/**
 * Documented retention defaults.
 *
 * Chosen to be generous relative to every in-tree consumer: change-feed
 * cursors resync automatically past the window, AI usage outlives a monthly
 * billing cycle by two months, and dispatch keeps a full quarter of failures
 * for forensics. Applications that need longer history raise these; those that
 * need none set the table to `false`.
 */
export const DEFAULT_RETENTION_POLICY: {
  changes: ChangeFeedRetentionPolicy;
  aiUsage: AiUsageRetentionPolicy;
  aiTranscripts: AiTranscriptsRetentionPolicy;
  contexts: ContextsRetentionPolicy;
  dispatch: DispatchRetentionPolicy;
  runOnceClaims: RunOnceClaimsRetentionPolicy;
  aiRuns: AiRunsSweepPolicy;
} = {
  changes: { maxAgeDays: 30 },
  aiUsage: { maxAgeDays: 90 },
  // Readable content (#4780) goes after 30 days; its usage rows and labels
  // stay for the aiUsage window.
  aiTranscripts: { maxAgeDays: 30 },
  contexts: {},
  dispatch: { completedOlderThanDays: 30, failedOlderThanDays: 90 },
  // 30 days is generous relative to any realistic runOnce() client retry —
  // see RunOnceClaimsRetentionPolicy for the replay consequence of a shorter
  // window.
  runOnceClaims: { maxAgeDays: 30 },
  // A finished run keeps its trajectory 30 days; its row goes with its
  // usage rows at the aiUsage age limit (docs/content/ai-runs.md section 8).
  aiRuns: {
    trajectoryMaxAgeDays: AI_RUN_RETENTION_DEFAULTS.trajectoryMaxAgeDays,
  },
};

// ============================================================================
// Tasks
// ============================================================================

/** Per-run inputs handed to every retention task. */
export interface RetentionTaskContext {
  /** Count what would be deleted instead of deleting it. */
  dryRun: boolean;
  /** Sweep start time — every task derives its cutoffs from this one clock. */
  now: Date;
}

/** What one task did (or why it did nothing). */
export interface RetentionTaskResult {
  /** Task name, unique within a sweep. */
  task: string;
  /** Rows deleted, or — under `dryRun` — rows that would be deleted. */
  pruned: number;
  /**
   * Why the task did no work: `disabled` (policy opted it out) or
   * `unavailable` (the table does not exist in this database).
   */
  skipped?: 'disabled' | 'unavailable';
  /** Message of the error this task failed with, if any. */
  error?: string;
  /** Optional per-bucket breakdown (e.g. completed vs failed dispatches). */
  details?: Record<string, number>;
}

/** What a task returns; a bare number is shorthand for `{ pruned }`. */
export type RetentionTaskOutcome =
  | number
  | { pruned: number; details?: Record<string, number> };

/**
 * A retention task contributed by a package that owns its own tables.
 *
 * Tasks must honour `context.dryRun` — a task that deletes during a dry run
 * makes the whole preview a lie.
 */
export interface RetentionTask {
  /** Unique name; also the {@link RetentionPolicy.tasks} opt-out key. */
  name: string;
  /** One-line description surfaced by `smrt db:prune --json`. */
  description?: string;
  /** Perform (or, under `dryRun`, count) the deletion. */
  run(
    db: DatabaseInterface,
    context: RetentionTaskContext,
  ): Promise<RetentionTaskOutcome>;
}

const RETENTION_TASKS_KEY = Symbol.for('smrt.retention-tasks');

/**
 * Names {@link builtInTasks} always uses for the framework-owned tables.
 *
 * Reserved against contributed tasks: `RetentionTaskResult.task` is
 * documented unique within a sweep, and a contributed task sharing one of
 * these names would collide with a built-in result — silently, since nothing
 * else in the sweep loop checks for it — and would also be unreachable
 * through {@link RetentionPolicy.tasks}, which only ever sees the *last*
 * task run under that name, never the built-in one (opting a built-in table
 * out goes through its own dedicated policy field instead).
 */
const RESERVED_TASK_NAMES = new Set([
  'changes',
  'ai-usage',
  'ai-transcripts',
  'contexts',
  'dispatch',
  'run-once-claims',
  'ai-runs',
]);

/**
 * The task registry, held on `globalThis` rather than in module scope.
 *
 * Contributing packages resolve their own copy of `@happyvertical/smrt-core`
 * whenever a consumer's install is not fully deduped, and the CLI resolves a
 * third. A module-local `Map` would give each of them a private, empty
 * registry — the task would register in one and the sweep would run in
 * another. `ObjectRegistry` is on `globalThis` for the same reason.
 */
function registeredTasks(): Map<string, RetentionTask> {
  const root = globalThis as typeof globalThis & {
    [RETENTION_TASKS_KEY]?: Map<string, RetentionTask>;
  };
  root[RETENTION_TASKS_KEY] ??= new Map<string, RetentionTask>();
  return root[RETENTION_TASKS_KEY];
}

/**
 * Register a retention task so {@link runRetentionSweep} includes it.
 *
 * Registering a task does not schedule anything — a task only runs when
 * something calls {@link runRetentionSweep}, and the policy can still turn it
 * off by name. Re-registering the same name replaces the previous task, which
 * keeps module re-evaluation (HMR, repeated test imports) idempotent.
 *
 * @throws If `task.name` is empty, or is one of the five built-in table
 *   names (`changes`, `ai-usage`, `contexts`, `dispatch`, `run-once-claims`)
 *   — see {@link RESERVED_TASK_NAMES}.
 */
export function registerRetentionTask(task: RetentionTask): void {
  if (!task.name) {
    throw new Error('registerRetentionTask requires a non-empty task name');
  }
  if (RESERVED_TASK_NAMES.has(task.name)) {
    throw new Error(
      `registerRetentionTask: "${task.name}" is a built-in task name (reserved: ${[...RESERVED_TASK_NAMES].join(', ')})`,
    );
  }
  registeredTasks().set(task.name, task);
}

/** Remove a registered retention task. Returns `true` if one was removed. */
export function unregisterRetentionTask(name: string): boolean {
  return registeredTasks().delete(name);
}

/** Registered retention tasks, ordered by name for deterministic sweeps. */
export function getRetentionTasks(): RetentionTask[] {
  return [...registeredTasks().values()].sort((left, right) =>
    left.name.localeCompare(right.name),
  );
}

/** Drop every registered retention task (test helper). */
export function clearRetentionTasks(): void {
  registeredTasks().clear();
}

// ============================================================================
// AI usage retention
// ============================================================================

/** Bounds for {@link pruneAiUsage}. At least one bound is required. */
export interface AiUsageRetention {
  /** Delete records older than this many milliseconds. */
  maxAgeMs?: number;
  /**
   * Keep at most this many newest records (by `created_at`).
   *
   * A ceiling, not a floor: combined with `maxAgeMs`, the two bounds union
   * — a row past the age cutoff is deleted regardless of `maxRows`, so
   * `maxRows` never resurrects rows the age bound already excludes. If every
   * row is already older than `maxAgeMs`, a finite `maxRows` keeps none of
   * them; it does not guarantee `maxRows` survivors independent of age. (A
   * `maxRows` that overrode age this way would defeat the reason `maxAgeMs`
   * usually exists in the first place — a compliance/privacy deletion
   * deadline that a row-count floor should not be able to postpone.)
   *
   * Rows sharing the cutoff timestamp all survive, so the retained count can
   * exceed `maxRows` by the size of one timestamp tie.
   */
  maxRows?: number;
  /**
   * Restrict the prune to one tenant: a string matches that tenant, `null`
   * matches the global (tenant-less) records. Omit to prune every tenant.
   */
  tenantId?: string | null;
  /** Count matching records without deleting them. */
  dryRun?: boolean;
  /** Clock for the age cutoff (default: now). */
  now?: Date;
}

export interface AiTranscriptsRetention {
  /** Delete transcripts older than this many milliseconds. */
  maxAgeMs: number;
  /** One tenant (`null`: global rows); omit for every tenant. */
  tenantId?: string | null;
  dryRun?: boolean;
  now?: Date;
}

/**
 * Prune AI call transcripts (`_smrt_ai_transcripts`, #4780) older than
 * `maxAgeMs`. Usage rows, runs and labels are untouched: they are pruned by
 * their own tasks. Served by `idx_smrt_ai_transcripts_created` /
 * `idx_smrt_ai_transcripts_tenant_created`.
 */
export async function pruneAiTranscripts(
  db: DatabaseInterface,
  retention: AiTranscriptsRetention,
): Promise<{ pruned: number }> {
  return (await import('./retention-impl.js')).pruneAiTranscripts(
    db,
    retention,
  );
}

export async function pruneAiUsage(
  db: DatabaseInterface,
  retention: AiUsageRetention,
): Promise<{ pruned: number }> {
  return (await import('./retention-impl.js')).pruneAiUsage(db, retention);
}

export async function pruneExpiredContexts(
  db: DatabaseInterface,
  options: { now?: Date; dryRun?: boolean } = {},
): Promise<{ pruned: number }> {
  return (await import('./retention-impl.js')).pruneExpiredContexts(
    db,
    options,
  );
}

export interface RunOnceClaimsRetention {
  /** Delete completed claims older than this many milliseconds. */
  maxAgeMs: number;
  /** Count matching records without deleting them. */
  dryRun?: boolean;
  /** Clock for the age cutoff (default: now). */
  now?: Date;
}

/**
 * Prune completed `runOnce()` idempotency claims to bound
 * `_smrt_run_once_claims` growth (#3080).
 *
 * Only rows with `status = 'completed'` AND a `completed_at` older than the
 * cutoff are deleted. An `'in_progress'` claim has no `completed_at`, so this
 * predicate can never match one — a claim held open by an in-flight (or
 * abandoned) transaction is never pruned by age alone.
 *
 * Predicate is covered by `idx_smrt_run_once_claims_status_completed`
 * (`status, completed_at`).
 *
 * @param db - Database holding the system tables.
 * @param retention - `maxAgeMs` is required; there is no row-count bound.
 * @returns Number of claims deleted (or, under `dryRun`, matched).
 */
export async function pruneRunOnceClaims(
  db: DatabaseInterface,
  retention: RunOnceClaimsRetention,
): Promise<{ pruned: number }> {
  return (await import('./retention-impl.js')).pruneRunOnceClaims(
    db,
    retention,
  );
}

export interface RetentionSweepResult {
  /** Whether this run only counted rows. */
  dryRun: boolean;
  /** Sweep start time, ISO-8601. */
  startedAt: string;
  /** Wall-clock duration of the sweep. */
  durationMs: number;
  /** Total rows pruned (or matched) across all tasks. */
  pruned: number;
  /** Per-task outcomes, in execution order. */
  tasks: RetentionTaskResult[];
  /** Whether any task failed — the sweep never throws for a task failure. */
  failed: boolean;
}

/**
 * Apply a {@link RetentionPolicy} across every framework-owned table.
 *
 * Built-in tasks run first, in a fixed order (`changes`, `ai-usage`,
 * `contexts`, `dispatch`, `run-once-claims`), followed by tasks registered via
 * {@link registerRetentionTask} in name order. Tables that do not exist in
 * this database are reported as `skipped: 'unavailable'` rather than failing —
 * a sweep must be safe to run against a partially bootstrapped database.
 *
 * @param db - Database holding the system tables.
 * @param policy - Overrides on {@link DEFAULT_RETENTION_POLICY}.
 * @returns Per-task and aggregate counts; never throws for a task failure.
 */
export async function runRetentionSweep(
  db: DatabaseInterface,
  policy: RetentionPolicy = {},
): Promise<RetentionSweepResult> {
  return (await import('./retention-impl.js')).runRetentionSweep(db, policy);
}
