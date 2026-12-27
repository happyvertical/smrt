/**
 * Exhaustive descending-page signal drainers and project-attribution helpers
 * shared across `TriageService`, `DailyLogService`, and `QuickCheckService`
 * (#6562, #6563).
 */

import { type AiRunRecord, listAiRuns } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';

/** Default page size used when draining incremental signal windows. */
export const DEFAULT_SIGNAL_PAGE_SIZE = 1000;

const SQL_IN_CHUNK_SIZE = 200;

/** Persisted AI usage signal hydrated from `_smrt_ai_usage`. */
export interface PagedAiUsageSignal {
  /** Primary key of the `_smrt_ai_usage` row. */
  id: string;
  /** Owning tenant ID (`null` for global scope). */
  tenantId: string | null;
  /** Provider slug (e.g. `openai`, `anthropic`). */
  provider: string;
  /** Model identifier reported on the usage row. */
  model: string;
  /** Operation name (`message`, `chat`, `blocked`, `external_agent`, etc.). */
  operation: string;
  /** Owning SMRT class name when recorded. */
  className: string | null;
  /** Prompt key when recorded. */
  promptKey: string | null;
  /** Prompt template hash when recorded. */
  templateHash: string | null;
  /** Requested inference tier when recorded. */
  tierRequested: string | null;
  /** Resolved inference tier when recorded. */
  tierResolved: string | null;
  /** Owning `_smrt_ai_runs.id` when the call ran inside a tracked run. */
  runId: string | null;
  /** Call ID within the run when recorded. */
  callId: string | null;
  /** Entry call ID for transcripts/chains when recorded. */
  entryCallId: string | null;
  /** Workflow step instance ID when recorded. */
  stepInstanceId: string | null;
  /** 1-based attempt index. */
  attempt: number;
  /** Call duration in milliseconds. */
  duration: number;
  /** Prompt token count. */
  promptTokens: number;
  /** Completion token count. */
  completionTokens: number;
  /** Total token count. */
  totalTokens: number;
  /** Estimated USD cost (`null` when uncosted). */
  estimatedCost: number | null;
  /** Parsed JSON usage tags object. */
  tags: Record<string, unknown>;
  /** Parsed row creation timestamp. */
  createdAt: Date;
}

/** Persisted job signal hydrated from `_smrt_jobs`. */
export interface PagedJobSignal {
  /** Primary key of the `_smrt_jobs` row. */
  id: string;
  /** Owning tenant ID (`null` for global scope). */
  tenantId: string | null;
  /** Queue name. */
  queue: string;
  /** Target SMRT object type. */
  objectType: string;
  /** Target SMRT object ID when bound to an instance. */
  objectId: string | null;
  /** Invoked method name. */
  method: string;
  /** Explicit project ID extracted from `args.projectId` when present. */
  projectId?: string;
  /** Job status (`completed`, `failed`, etc.). */
  status: string;
  /** Attempts executed. */
  attempts: number;
  /** Maximum configured attempts. */
  maxAttempts: number;
  /** Configured timeout in milliseconds. */
  timeout: number;
  /** Last error string when failed. */
  lastError: string | null;
  /** Optional structured error code from `args.errorCode`. */
  errorCode?: string | null;
  /** Effective completion/update/creation timestamp. */
  timestamp: Date;
}

/** Minimal run metadata used to resolve project attribution across parent/child runs. */
export interface RunAttributionMeta {
  /** Run primary key. */
  id: string;
  /** Optional parent run primary key. */
  parentRunId: string | null;
  /** Merged `tags` and `details` metadata record. */
  meta: Record<string, unknown>;
}

/** Project-scoped usage rollups matching `reportAiUsage` semantics. */
export interface ProjectScopedUsageSummary {
  /** Non-blocked, non-external-agent call count attributed to the project. */
  calls: number;
  /** Total tokens across attributed calls. */
  totalTokens: number;
  /** Total estimated USD cost across costed attributed calls. */
  estimatedCost: number;
  /** Count of attributed calls that recorded model/tier substitutions. */
  substitutions: number;
  /** Count of attributed `operation === 'blocked'` rows. */
  blocked: number;
  /** Call counts grouped by `promptKey ?? '(unattributed)'`. */
  promptBuckets: Record<string, number>;
  /** Call counts grouped by `${provider}:${model}`. */
  modelBuckets: Record<string, number>;
}

function getRows(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) return result as Record<string, unknown>[];
  if (result && typeof result === 'object' && 'rows' in result) {
    const rows = (result as { rows?: unknown }).rows;
    if (Array.isArray(rows)) return rows as Record<string, unknown>[];
  }
  return [];
}

function parseJsonObject(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return { ...(raw as Record<string, unknown>) };
  }
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function toDate(raw: unknown): Date {
  if (raw instanceof Date) return raw;
  const parsed = new Date(String(raw ?? ''));
  return Number.isNaN(parsed.getTime()) ? new Date(0) : parsed;
}

function normalizePageSize(pageSize?: number, maxCap = 1000): number {
  const raw = pageSize ?? DEFAULT_SIGNAL_PAGE_SIZE;
  if (!Number.isFinite(raw) || raw < 1) return DEFAULT_SIGNAL_PAGE_SIZE;
  return Math.min(Math.max(1, Math.floor(raw)), maxCap);
}

/**
 * Return true when a usage `tags` object records one or more fallback substitutions.
 */
export function hasUsageSubstitutions(tags: Record<string, unknown>): boolean {
  const subs = tags.substitutions;
  if (Array.isArray(subs)) return subs.length > 0;
  if (typeof subs === 'number') return subs > 0;
  if (typeof subs === 'string') {
    const trimmed = subs.trim();
    if (!trimmed) return false;
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed.length > 0;
      if (typeof parsed === 'number') return parsed > 0;
      if (parsed && typeof parsed === 'object') {
        return Object.keys(parsed).length > 0;
      }
      return Boolean(parsed);
    } catch {
      return true;
    }
  }
  if (subs && typeof subs === 'object') return Object.keys(subs).length > 0;
  return Boolean(subs);
}

/**
 * Exhaustively drain all `AiRunRecord`s in `[since, until]` ordered newest-first
 * (`created_at DESC, id DESC`) without losing older backlog beyond page 1.
 */
export async function drainAiRunsWindow(
  db: DatabaseInterface,
  options: {
    tenantId: string | null;
    since?: Date;
    until: Date;
    pageSize?: number;
  },
): Promise<AiRunRecord[]> {
  const limit = normalizePageSize(options.pageSize, 1000);
  const seenIds = new Set<string>();
  const drained: AiRunRecord[] = [];
  let pageUntil = new Date(options.until.getTime());

  for (;;) {
    if (options.since && pageUntil.getTime() < options.since.getTime()) {
      break;
    }
    const batch = await listAiRuns(db, {
      tenantId: options.tenantId,
      ...(options.since ? { since: options.since } : {}),
      until: pageUntil,
      limit,
    });
    let addedInBatch = 0;
    for (const run of batch) {
      if (!seenIds.has(run.id)) {
        seenIds.add(run.id);
        drained.push(run);
        addedInBatch += 1;
      }
    }
    if (batch.length < limit) {
      break;
    }

    const oldest = batch[batch.length - 1]!;
    if (oldest.createdAt.getTime() < pageUntil.getTime() && addedInBatch > 0) {
      pageUntil = oldest.createdAt;
      continue;
    }

    // Tie-breaker: >= `limit` runs share the exact timestamp `oldest.createdAt`.
    // Drain all remaining IDs at that timestamp in `id DESC` keyset order via SQL,
    // hydrating each via `listAiRuns(db, { id, tenantId })`, then step back 1 ms.
    const tiedIso = oldest.createdAt.toISOString();
    let cursorId = oldest.id;
    for (;;) {
      const params: unknown[] = [];
      const conds: string[] = [];
      if (options.tenantId === null) {
        conds.push('tenant_id IS NULL');
      } else {
        params.push(options.tenantId);
        conds.push(`tenant_id = $${params.length}`);
      }
      params.push(tiedIso);
      conds.push(`created_at = $${params.length}`);
      params.push(cursorId);
      conds.push(`id < $${params.length}`);
      params.push(limit);

      const idRows = getRows(
        await db.query(
          `SELECT id FROM _smrt_ai_runs
            WHERE ${conds.join(' AND ')}
            ORDER BY id DESC
            LIMIT $${params.length}`,
          ...params,
        ),
      );
      if (idRows.length === 0) break;
      for (const row of idRows) {
        const tiedId = String(row.id ?? '');
        if (!tiedId || seenIds.has(tiedId)) continue;
        const hydrated = await listAiRuns(db, {
          id: tiedId,
          tenantId: options.tenantId,
          limit: 1,
        });
        for (const run of hydrated) {
          if (!seenIds.has(run.id)) {
            seenIds.add(run.id);
            drained.push(run);
          }
        }
      }
      cursorId = String(idRows[idRows.length - 1]?.id ?? '');
      if (idRows.length < limit || !cursorId) break;
    }

    pageUntil = new Date(oldest.createdAt.getTime() - 1);
  }

  return drained;
}

/**
 * Exhaustively drain all `_smrt_ai_usage` rows in `[since, until]` using keyset
 * pagination (`created_at DESC, id DESC`).
 */
export async function drainAiUsageWindow(
  db: DatabaseInterface,
  options: {
    tenantId: string | null;
    since?: Date;
    until: Date;
    pageSize?: number;
    throwOnError?: boolean;
  },
): Promise<PagedAiUsageSignal[]> {
  const limit = normalizePageSize(options.pageSize, 1000);
  const drained: PagedAiUsageSignal[] = [];
  let cursorCreatedAt: string | null = null;
  let cursorId: string | null = null;

  try {
    for (;;) {
      const conditions: string[] = [];
      const params: unknown[] = [];
      if (options.tenantId === null) {
        conditions.push('tenant_id IS NULL');
      } else {
        params.push(options.tenantId);
        conditions.push(`tenant_id = $${params.length}`);
      }
      if (options.since) {
        params.push(options.since.toISOString());
        conditions.push(`created_at >= $${params.length}`);
      }
      params.push(options.until.toISOString());
      conditions.push(`created_at <= $${params.length}`);

      if (cursorCreatedAt !== null && cursorId !== null) {
        params.push(cursorCreatedAt);
        const tsIdx = params.length;
        params.push(cursorId);
        const idIdx = params.length;
        conditions.push(
          `(created_at < $${tsIdx} OR (created_at = $${tsIdx} AND id < $${idIdx}))`,
        );
      }

      params.push(limit);
      const rows = getRows(
        await db.query(
          `SELECT id, provider, model, operation, class_name, tenant_id, tags,
                  created_at, prompt_key, tier_requested, tier_resolved,
                  run_id, call_id, entry_call_id, template_hash,
                  step_instance_id, attempt, duration,
                  prompt_tokens, completion_tokens, total_tokens, estimated_cost
             FROM _smrt_ai_usage
            WHERE ${conditions.join(' AND ')}
            ORDER BY created_at DESC, id DESC
            LIMIT $${params.length}`,
          ...params,
        ),
      );
      if (rows.length === 0) break;

      for (const row of rows) {
        const rawCost = row.estimated_cost;
        const parsedCost =
          rawCost === null || rawCost === undefined ? null : Number(rawCost);
        drained.push({
          id: String(row.id),
          tenantId:
            row.tenant_id === null || row.tenant_id === undefined
              ? null
              : String(row.tenant_id),
          provider: String(row.provider ?? ''),
          model: String(row.model ?? ''),
          operation: String(row.operation ?? ''),
          className:
            row.class_name === null || row.class_name === undefined
              ? null
              : String(row.class_name),
          promptKey:
            row.prompt_key === null || row.prompt_key === undefined
              ? null
              : String(row.prompt_key),
          templateHash:
            row.template_hash === null || row.template_hash === undefined
              ? null
              : String(row.template_hash),
          tierRequested:
            row.tier_requested === null || row.tier_requested === undefined
              ? null
              : String(row.tier_requested),
          tierResolved:
            row.tier_resolved === null || row.tier_resolved === undefined
              ? null
              : String(row.tier_resolved),
          runId:
            row.run_id === null || row.run_id === undefined
              ? null
              : String(row.run_id),
          callId:
            row.call_id === null || row.call_id === undefined
              ? null
              : String(row.call_id),
          entryCallId:
            row.entry_call_id === null || row.entry_call_id === undefined
              ? null
              : String(row.entry_call_id),
          stepInstanceId:
            row.step_instance_id === null || row.step_instance_id === undefined
              ? null
              : String(row.step_instance_id),
          attempt: Math.max(1, Number(row.attempt ?? 1) || 1),
          duration: Math.max(0, Number(row.duration ?? 0) || 0),
          promptTokens: Math.max(0, Number(row.prompt_tokens ?? 0) || 0),
          completionTokens: Math.max(
            0,
            Number(row.completion_tokens ?? 0) || 0,
          ),
          totalTokens: Math.max(0, Number(row.total_tokens ?? 0) || 0),
          estimatedCost:
            parsedCost !== null && Number.isFinite(parsedCost)
              ? parsedCost
              : null,
          tags: parseJsonObject(row.tags),
          createdAt: toDate(row.created_at),
        });
      }

      const lastRow = rows[rows.length - 1]!;
      cursorCreatedAt =
        lastRow.created_at instanceof Date
          ? lastRow.created_at.toISOString()
          : String(lastRow.created_at ?? '');
      cursorId = String(lastRow.id ?? '');

      if (rows.length < limit || !cursorCreatedAt || !cursorId) {
        break;
      }
    }
    return drained;
  } catch (error) {
    if (options.throwOnError) throw error;
    return [];
  }
}

/**
 * Exhaustively drain all `_smrt_jobs` rows in `[since, until]` using keyset
 * pagination (`COALESCE(completed_at, updated_at, created_at) DESC, id DESC`).
 */
export async function drainJobSignalsWindow(
  db: DatabaseInterface,
  options: {
    tenantId: string | null;
    since?: Date;
    until: Date;
    pageSize?: number;
  },
): Promise<PagedJobSignal[]> {
  const limit = normalizePageSize(options.pageSize, 1000);
  const drained: PagedJobSignal[] = [];
  let cursorTs: string | null = null;
  let cursorId: string | null = null;
  const tsExpr = 'COALESCE(completed_at, updated_at, created_at)';

  try {
    for (;;) {
      const conditions: string[] = [];
      const params: unknown[] = [];
      if (options.tenantId === null) {
        conditions.push('tenant_id IS NULL');
      } else {
        params.push(options.tenantId);
        conditions.push(`CAST(tenant_id AS VARCHAR) = $${params.length}`);
      }
      if (options.since) {
        params.push(options.since.toISOString());
        conditions.push(`${tsExpr} >= $${params.length}`);
      }
      params.push(options.until.toISOString());
      conditions.push(`${tsExpr} <= $${params.length}`);

      if (cursorTs !== null && cursorId !== null) {
        params.push(cursorTs);
        const tsIdx = params.length;
        params.push(cursorId);
        const idIdx = params.length;
        conditions.push(
          `(${tsExpr} < $${tsIdx} OR (${tsExpr} = $${tsIdx} AND CAST(id AS VARCHAR) < $${idIdx}))`,
        );
      }

      params.push(limit);
      const rows = getRows(
        await db.query(
          `SELECT CAST(id AS VARCHAR) AS id,
                  CAST(tenant_id AS VARCHAR) AS tenant_id,
                  queue, object_type, object_id, method, args, status,
                  attempts, max_attempts, timeout, last_error,
                  created_at, updated_at, completed_at,
                  ${tsExpr} AS effective_ts
             FROM _smrt_jobs
            WHERE ${conditions.join(' AND ')}
            ORDER BY ${tsExpr} DESC, CAST(id AS VARCHAR) DESC
            LIMIT $${params.length}`,
          ...params,
        ),
      );
      if (rows.length === 0) break;

      for (const row of rows) {
        const args = parseJsonObject(row.args);
        drained.push({
          id: String(row.id),
          tenantId:
            row.tenant_id === null || row.tenant_id === undefined
              ? null
              : String(row.tenant_id),
          queue: String(row.queue ?? 'default'),
          objectType: String(row.object_type ?? ''),
          objectId:
            row.object_id === null || row.object_id === undefined
              ? null
              : String(row.object_id),
          method: String(row.method ?? ''),
          ...(typeof args.projectId === 'string' && args.projectId.trim()
            ? { projectId: args.projectId.trim() }
            : {}),
          status: String(row.status ?? ''),
          attempts: Number(row.attempts ?? 0) || 0,
          maxAttempts: Number(row.max_attempts ?? 3) || 3,
          timeout: Number(row.timeout ?? 300000) || 300000,
          lastError:
            row.last_error === null || row.last_error === undefined
              ? null
              : String(row.last_error),
          ...(typeof args.errorCode === 'string'
            ? { errorCode: args.errorCode }
            : {}),
          timestamp: toDate(
            row.completed_at ?? row.updated_at ?? row.created_at,
          ),
        });
      }

      const lastRow = rows[rows.length - 1]!;
      cursorTs =
        lastRow.effective_ts instanceof Date
          ? lastRow.effective_ts.toISOString()
          : String(lastRow.effective_ts ?? '');
      cursorId = String(lastRow.id ?? '');

      if (rows.length < limit || !cursorTs || !cursorId) {
        break;
      }
    }
    return drained;
  } catch {
    return [];
  }
}

/**
 * Load `_smrt_ai_runs.tags` in bounded parameter chunks so multi-page windows
 * never exceed SQLite/Postgres `IN (...)` bind variable limits.
 */
export async function loadRunTagsChunked(
  db: DatabaseInterface,
  runIds: readonly string[],
): Promise<Map<string, Record<string, unknown>>> {
  const out = new Map<string, Record<string, unknown>>();
  const uniqueIds = [...new Set(runIds.filter(Boolean))];
  if (uniqueIds.length === 0) return out;
  try {
    for (let start = 0; start < uniqueIds.length; start += SQL_IN_CHUNK_SIZE) {
      const chunk = uniqueIds.slice(start, start + SQL_IN_CHUNK_SIZE);
      const marks = chunk.map((_, idx) => `$${idx + 1}`).join(', ');
      const rows = getRows(
        await db.query(
          `SELECT id, tags FROM _smrt_ai_runs WHERE id IN (${marks})`,
          ...chunk,
        ),
      );
      for (const row of rows) {
        const id = String(row.id ?? '');
        if (!id) continue;
        out.set(id, parseJsonObject(row.tags));
      }
    }
  } catch {
    // `_smrt_ai_runs` may not exist yet.
  }
  return out;
}

/**
 * Load attribution metadata (`id`, `parent_run_id`, `tags`, `details`) for run
 * IDs referenced by usage rows whose runs may have started prior to `since`.
 */
export async function loadRunAttributionMetaChunked(
  db: DatabaseInterface,
  tenantId: string | null,
  runIds: readonly string[],
): Promise<Map<string, RunAttributionMeta>> {
  const out = new Map<string, RunAttributionMeta>();
  const uniqueIds = [...new Set(runIds.filter(Boolean))];
  if (uniqueIds.length === 0) return out;
  try {
    for (let start = 0; start < uniqueIds.length; start += SQL_IN_CHUNK_SIZE) {
      const chunk = uniqueIds.slice(start, start + SQL_IN_CHUNK_SIZE);
      const params: unknown[] = [...chunk];
      const marks = chunk.map((_, idx) => `$${idx + 1}`).join(', ');
      let tenantPred: string;
      if (tenantId === null) {
        tenantPred = 'tenant_id IS NULL';
      } else {
        params.push(tenantId);
        tenantPred = `tenant_id = $${params.length}`;
      }
      const rows = getRows(
        await db.query(
          `SELECT id, parent_run_id, tags, details
             FROM _smrt_ai_runs
            WHERE id IN (${marks}) AND ${tenantPred}`,
          ...params,
        ),
      );
      for (const row of rows) {
        const id = String(row.id ?? '');
        if (!id) continue;
        out.set(id, {
          id,
          parentRunId:
            row.parent_run_id === null || row.parent_run_id === undefined
              ? null
              : String(row.parent_run_id),
          meta: {
            ...parseJsonObject(row.tags),
            ...parseJsonObject(row.details),
          },
        });
      }
    }
  } catch {
    // Ignore when `_smrt_ai_runs` is absent.
  }
  return out;
}

/**
 * Resolve the complete set of run IDs attributed to `projectId` from run tags,
 * run details, correlated execution links / task outcomes, and parent-child run
 * lineage.
 */
export function resolveProjectAttributedRunIds(input: {
  projectId: string;
  runs: readonly AiRunRecord[];
  runTagsById: ReadonlyMap<string, Record<string, unknown>>;
  extraRunMetaById?: ReadonlyMap<string, RunAttributionMeta>;
  linkedProjectRunIds?: Iterable<string>;
}): Set<string> {
  const targetProject = input.projectId.trim();
  const attributed = new Set<string>();
  if (!targetProject) return attributed;

  for (const linkedId of input.linkedProjectRunIds ?? []) {
    const clean = linkedId.trim();
    if (clean) attributed.add(clean);
  }

  const allNodes: Array<{
    id: string;
    parentRunId: string | null;
    explicitProjectId: string;
  }> = [];

  for (const run of input.runs) {
    const meta = {
      ...(input.runTagsById.get(run.id) ?? {}),
      ...(run.details ?? {}),
    };
    const explicitProjectId =
      typeof meta.projectId === 'string' ? meta.projectId.trim() : '';
    if (explicitProjectId === targetProject) {
      attributed.add(run.id);
    }
    allNodes.push({
      id: run.id,
      parentRunId: run.parentRunId ?? null,
      explicitProjectId,
    });
  }

  for (const extra of input.extraRunMetaById?.values() ?? []) {
    const explicitProjectId =
      typeof extra.meta.projectId === 'string'
        ? extra.meta.projectId.trim()
        : '';
    if (explicitProjectId === targetProject) {
      attributed.add(extra.id);
    }
    allNodes.push({
      id: extra.id,
      parentRunId: extra.parentRunId,
      explicitProjectId,
    });
  }

  // Propagate project attribution down parentRunId -> child runs (e.g. fusion seats)
  // unless a child explicitly names a different projectId.
  let changed = true;
  while (changed) {
    changed = false;
    for (const node of allNodes) {
      if (attributed.has(node.id)) continue;
      if (node.explicitProjectId && node.explicitProjectId !== targetProject) {
        continue;
      }
      if (node.parentRunId && attributed.has(node.parentRunId)) {
        attributed.add(node.id);
        changed = true;
      }
    }
  }

  return attributed;
}

/**
 * Return true when an `_smrt_ai_usage` row is attributed to `projectId` either
 * directly via `tags.projectId === projectId` or indirectly via `runId` belonging
 * to `projectAttributedRunIds`.
 */
export function isUsageRowAttributedToProject(
  row: Pick<PagedAiUsageSignal, 'tags' | 'runId'>,
  projectId: string,
  projectAttributedRunIds: ReadonlySet<string>,
): boolean {
  const targetProject = projectId.trim();
  if (!targetProject) return true;
  const tagProject =
    typeof row.tags.projectId === 'string' ? row.tags.projectId.trim() : '';
  if (tagProject) {
    return tagProject === targetProject;
  }
  return Boolean(row.runId && projectAttributedRunIds.has(row.runId));
}

/**
 * Aggregate project-attributed `_smrt_ai_usage` rows using the same bucket key
 * and `blocked` / `external_agent` / `substitutions` accounting rules as
 * `@happyvertical/smrt-core`'s `reportAiUsage`.
 */
export function summarizeProjectUsageSignals(
  rows: readonly PagedAiUsageSignal[],
): ProjectScopedUsageSummary {
  let calls = 0;
  let totalTokens = 0;
  let estimatedCost = 0;
  let substitutions = 0;
  let blocked = 0;
  const promptBuckets: Record<string, number> = {};
  const modelBuckets: Record<string, number> = {};

  for (const row of rows) {
    if (
      row.operation === 'external_agent' &&
      row.id.startsWith('external_agent:')
    ) {
      continue;
    }
    if (row.operation === 'blocked') {
      blocked += 1;
      continue;
    }
    calls += 1;
    totalTokens += row.totalTokens;
    if (row.estimatedCost !== null) {
      estimatedCost += row.estimatedCost;
    }
    if (hasUsageSubstitutions(row.tags)) {
      substitutions += 1;
    }
    const pKey = row.promptKey ?? '(unattributed)';
    const mKey = `${row.provider}:${row.model}`;
    promptBuckets[pKey] = (promptBuckets[pKey] ?? 0) + 1;
    modelBuckets[mKey] = (modelBuckets[mKey] ?? 0) + 1;
  }

  return {
    calls,
    totalTokens,
    estimatedCost,
    substitutions,
    blocked,
    promptBuckets,
    modelBuckets,
  };
}
