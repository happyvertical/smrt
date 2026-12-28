/**
 * Prompt-version and model comparison over recorded AI usage (#4782):
 * `compareAiPromptRuns()` behind `smrt ai:compare`, and
 * `listAiPromptTemplateHistory()` behind `smrt prompts:history`.
 *
 * Both read `_smrt_ai_usage` rows of one prompt key, tenant-scoped like the
 * transcript read (#4780): a tenant (or global rows) is a query predicate,
 * and a read across tenants needs the reviewed `allowCrossTenant` path. Other
 * tenants' rows are neither read nor counted. Joins to labels, runs and
 * transcripts stay within each usage row's tenant.
 *
 * Within that scope the report's accounting rule holds: a selector chooses
 * what is totalled on a side, never what is accounted for. Rows of the prompt
 * matching neither side are counted in `unmatched`, rows matching both are
 * totalled on both and counted in `inBoth`, hosted-gate blocks count beside
 * calls, and external-agent measurements are counted as excluded.
 *
 * Labels come from `recordAiEvaluation()` only; nothing here asks a model
 * to judge anything. Transcript content is not read: a side lists the ids of
 * its stored transcripts, and `listAiTranscripts()` (audited) reads them.
 */

import type { DatabaseInterface } from '@happyvertical/sql';
import { EXTERNAL_AGENT_USAGE_OPERATION } from '../external-agent-usage.js';
import { INFERENCE_BLOCKED_OPERATION } from '../inference-gate.js';
import { AI_USAGE_COST_BASIS } from './ai-usage-observability.js';

// ============================================================================
// Shared helpers
// ============================================================================

function getRows(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) return result as Record<string, unknown>[];
  if (result && typeof result === 'object' && 'rows' in result) {
    const rows = (result as { rows?: unknown }).rows;
    if (Array.isArray(rows)) return rows as Record<string, unknown>[];
  }
  return [];
}

function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function nullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function toDate(value: unknown): Date {
  if (value instanceof Date) return value;
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? new Date(0) : date;
}

function parseTags(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'string' || value.length === 0) return undefined;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function tagString(
  tags: Record<string, unknown> | undefined,
  name: string,
): string | null {
  const value = tags?.[name];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function hasSubstitution(tags: Record<string, unknown> | undefined): boolean {
  const value = tags?.substitutions;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value !== 'string' || value.length === 0) return false;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.length > 0 : false;
  } catch {
    return false;
  }
}

/** A `(tenant, id)` join key: ids are free text another tenant can reuse. */
function tenantKey(tenant: string | null, id: string): string {
  return JSON.stringify([tenant, id]);
}

/** The read was refused before any query ran: no tenant scope was given. */
import {
  type AiPromptCompareLatency,
  type AiPromptCompareOptions,
  type AiPromptCompareSelector,
  type AiPromptCompareSide,
  type AiPromptCompareTranscriptRef,
  type AiPromptComparison,
  type AiPromptTemplateHistory,
  type AiPromptTemplateHistoryEntry,
  type AiPromptTemplateHistoryOptions,
  AiUsageScopeError,
  type AiUsageTenantScope,
} from './ai-prompt-compare.js';

function requireScope(fn: string, scope: AiUsageTenantScope): void {
  if (scope.tenantId === undefined && scope.allowCrossTenant !== true) {
    throw new AiUsageScopeError(
      `${fn}: pass tenantId (null for global rows), or allowCrossTenant: true for a reviewed cross-tenant read`,
    );
  }
  if (scope.tenantId !== undefined && scope.tenantId !== null) {
    if (typeof scope.tenantId !== 'string') {
      throw new TypeError(`${fn}: tenantId must be a string or null`);
    }
  }
}

function requireText(value: unknown, name: string, fn: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError(`${fn}: ${name} must be a non-empty string`);
  }
  return value;
}

/**
 * Append the tenant predicate for `column` to `conditions`/`params`. Every
 * supplied string filters, `''` included; with neither a tenant nor `null`
 * the caller has passed `allowCrossTenant` and no predicate is added.
 */
function addTenantPredicate(
  column: string,
  scope: AiUsageTenantScope,
  conditions: string[],
  params: unknown[],
): void {
  if (scope.tenantId === null) {
    conditions.push(`${column} IS NULL`);
  } else if (scope.tenantId !== undefined) {
    params.push(scope.tenantId);
    conditions.push(`${column} = $${params.length}`);
  }
}

const PAGE_SIZE = 1000;
const IN_CHUNK = 500;

/**
 * Read `_smrt_ai_usage` rows of one prompt in a window and scope, in bounded
 * keyset pages on `id` (never one unbounded result set).
 */
async function* promptUsagePages(
  db: DatabaseInterface,
  columns: string,
  promptKey: string,
  scope: AiUsageTenantScope,
  since: Date | undefined,
  until: Date | undefined,
): AsyncGenerator<Record<string, unknown>[]> {
  let lastId: string | null = null;
  for (;;) {
    const params: unknown[] = [promptKey];
    const conditions = ['prompt_key = $1'];
    addTenantPredicate('tenant_id', scope, conditions, params);
    if (since) {
      params.push(since.toISOString());
      conditions.push(`created_at >= $${params.length}`);
    }
    if (until) {
      params.push(until.toISOString());
      conditions.push(`created_at <= $${params.length}`);
    }
    if (lastId !== null) {
      params.push(lastId);
      conditions.push(`id > $${params.length}`);
    }
    params.push(PAGE_SIZE);
    const page = getRows(
      await db.query(
        `SELECT ${columns}
           FROM _smrt_ai_usage
          WHERE ${conditions.join(' AND ')}
          ORDER BY id ASC
          LIMIT $${params.length}`,
        ...params,
      ),
    );
    if (page.length === 0) return;
    yield page;
    if (page.length < PAGE_SIZE) return;
    lastId = String(page[page.length - 1]?.id);
  }
}

function isExternalAgentRow(row: Record<string, unknown>): boolean {
  return (
    row.operation === EXTERNAL_AGENT_USAGE_OPERATION &&
    String(row.id).startsWith(`${EXTERNAL_AGENT_USAGE_OPERATION}:`)
  );
}

/**
 * Run `query` for `ids` in chunks of at most {@link IN_CHUNK} values, each
 * with the tenant predicate, and concatenate the rows.
 */
async function inChunks(
  db: DatabaseInterface,
  ids: string[],
  scope: AiUsageTenantScope,
  build: (inList: string, tenantWhere: string) => string,
  tenantColumn: string,
): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (let start = 0; start < ids.length; start += IN_CHUNK) {
    const chunk = ids.slice(start, start + IN_CHUNK);
    const params: unknown[] = [];
    const inList = chunk
      .map((id) => {
        params.push(id);
        return `$${params.length}`;
      })
      .join(', ');
    const conditions: string[] = [];
    addTenantPredicate(tenantColumn, scope, conditions, params);
    const tenantWhere =
      conditions.length > 0 ? ` AND ${conditions.join(' AND ')}` : '';
    out.push(...getRows(await db.query(build(inList, tenantWhere), ...params)));
  }
  return out;
}

// ============================================================================
// Compare
// ============================================================================

/**
 * One side of a comparison: exactly one of a template hash (the prompt
 * version, the `templateHash` usage tag), a model, or a tier.
 *
 * - `templateHash` matches the tag exactly.
 * - `model` matches `provider:model` or the bare model id (so `gpt-4o`,
 *   `openai:gpt-4o` and `ollama:llama3:8b` all work).
 * - `tier` matches the tier the call resolved to (`tier_resolved`), or the
 *   requested tier when no resolved tier was recorded.
 */
type NormalizedSelector =
  | {
      kind: 'templateHash';
      value: string;
      selector: AiPromptCompareSelector;
    }
  | { kind: 'model'; value: string; selector: AiPromptCompareSelector }
  | { kind: 'tier'; value: string; selector: AiPromptCompareSelector }
  | {
      kind: 'tag';
      key: string;
      value: string;
      selector: AiPromptCompareSelector;
    }
  | {
      kind: 'tags';
      entries: ReadonlyArray<readonly [string, string]>;
      selector: AiPromptCompareSelector;
    };

function normalizeSelector(
  value: unknown,
  side: 'a' | 'b',
): NormalizedSelector {
  const fn = 'compareAiPromptRuns';
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(
      `${fn}: ${side} must be { templateHash } | { model } | { tier } | { tag } | { tags }`,
    );
  }
  const record = value as Record<string, unknown>;
  const kinds = (
    ['templateHash', 'model', 'tier', 'tag', 'tags'] as const
  ).filter((kind) => record[kind] !== undefined);
  if (kinds.length !== 1) {
    throw new TypeError(
      `${fn}: ${side} must name exactly one of templateHash, model, tier, tag, tags`,
    );
  }
  const kind = kinds[0]!;
  if (kind === 'tag') {
    const rawTag = record.tag;
    if (!rawTag || typeof rawTag !== 'object' || Array.isArray(rawTag)) {
      throw new TypeError(`${fn}: ${side}.tag must be { key, value }`);
    }
    const tagRec = rawTag as Record<string, unknown>;
    const key = requireText(tagRec.key, `${side}.tag.key`, fn).trim();
    const tagValue = requireText(tagRec.value, `${side}.tag.value`, fn).trim();
    return {
      kind: 'tag',
      key,
      value: tagValue,
      selector: { tag: { key, value: tagValue } },
    };
  }
  if (kind === 'tags') {
    const rawTags = record.tags;
    if (!rawTags || typeof rawTags !== 'object' || Array.isArray(rawTags)) {
      throw new TypeError(
        `${fn}: ${side}.tags must be a non-empty key/value object`,
      );
    }
    const entries = Object.entries(rawTags as Record<string, unknown>)
      .map(([rawKey, rawVal]): [string, string] => [
        requireText(rawKey, `${side}.tags key`, fn).trim(),
        requireText(rawVal, `${side}.tags.${rawKey}`, fn).trim(),
      ])
      .sort(([left], [right]) => left.localeCompare(right));
    if (entries.length === 0) {
      throw new TypeError(
        `${fn}: ${side}.tags must name at least one tag key and value`,
      );
    }
    return {
      kind: 'tags',
      entries,
      selector: { tags: Object.fromEntries(entries) },
    };
  }
  const text = requireText(record[kind], `${side}.${kind}`, fn).trim();
  return kind === 'templateHash'
    ? { kind: 'templateHash', value: text, selector: { templateHash: text } }
    : kind === 'model'
      ? { kind: 'model', value: text, selector: { model: text } }
      : { kind: 'tier', value: text, selector: { tier: text } };
}

function matchesSelector(
  normalized: NormalizedSelector,
  row: Record<string, unknown>,
  tags: Record<string, unknown> | undefined,
): boolean {
  switch (normalized.kind) {
    case 'templateHash':
      return (
        (nullableString(row.template_hash) ??
          tagString(tags, 'templateHash')) === normalized.value
      );
    case 'model': {
      const model = String(row.model);
      return (
        model === normalized.value ||
        `${String(row.provider)}:${model}` === normalized.value
      );
    }
    case 'tier':
      return (
        (nullableString(row.tier_resolved) ??
          nullableString(row.tier_requested)) === normalized.value
      );
    case 'tag':
      return tagString(tags, normalized.key) === normalized.value;
    case 'tags':
      return normalized.entries.every(
        ([key, expected]) => tagString(tags, key) === expected,
      );
  }
}

/** Nearest-rank percentile of an ascending array. */
function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const rank = Math.max(1, Math.ceil(p * sorted.length));
  return sorted[rank - 1] ?? null;
}

interface SideAccumulator {
  normalized: NormalizedSelector;
  side: AiPromptCompareSide;
  durations: number[];
  scoreSum: number;
  /** `(tenant, run)` keys whose labels were counted. */
  countedTargets: Set<string>;
  /** `(tenant, entry call id)` of the side's calls. */
  calls: Set<string>;
  /** `run:step instance` keys of the side's calls, and the repaired ones. */
  steps: Set<string>;
  repaired: Set<string>;
}

function emptySide(normalized: NormalizedSelector): SideAccumulator {
  return {
    normalized,
    side: {
      selector: normalized.selector,
      calls: 0,
      blocked: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      estimatedCost: 0,
      costedCalls: 0,
      uncostedCalls: 0,
      meanCost: null,
      latencyMs: { p50: null, p90: null, p95: null, p99: null },
      fallbackCalls: 0,
      fallbackRate: null,
      degradedCalls: 0,
      degradedRate: null,
      // Null prototype: labels are free text, and `constructor` or
      // `__proto__` must count like any other label.
      evaluations: Object.create(null) as Record<string, number>,
      labels: 0,
      scoredLabels: 0,
      meanScore: null,
      callIds: 0,
      steps: 0,
      repairedSteps: 0,
      repairRate: null,
      checksPassed: 0,
      checksFailed: 0,
      checkPassRate: null,
      approvalsGiven: 0,
      approvalsRefused: 0,
      approvalRate: null,
      transcriptCount: 0,
      transcripts: [],
    },
    durations: [],
    scoreSum: 0,
    countedTargets: new Set(),
    calls: new Set(),
    steps: new Set(),
    repaired: new Set(),
  };
}

interface LabelRow {
  id: string;
  label: string;
  score: number | null;
}

function countLabels(acc: SideAccumulator, labels: LabelRow[]): void {
  const side = acc.side;
  for (const label of labels) {
    side.evaluations[label.label] =
      (Object.hasOwn(side.evaluations, label.label)
        ? (side.evaluations[label.label] ?? 0)
        : 0) + 1;
    side.labels++;
    if (label.score !== null) {
      side.scoredLabels++;
      acc.scoreSum += label.score;
    }
  }
}

const DEFAULT_TRANSCRIPT_LIMIT = 50;
const MAX_TRANSCRIPT_LIMIT = 500;

const USAGE_COLUMNS = `id, provider, model, operation, tenant_id, tier_requested,
       tier_resolved, run_id, entry_call_id, prompt_tokens, completion_tokens,
       total_tokens, estimated_cost, duration, tags, template_hash,
       step_instance_id, attempt`;

/**
 * Compare two versions of a prompt, or two models or tiers on it, over the
 * recorded usage of one prompt key: per side calls, tokens, cost, latency
 * percentiles, fallback and degraded rates, the evaluation label distribution
 * with its mean score, and the side's stored transcripts (ids only).
 *
 * Tenant-scoped: pass `tenantId` (`null` for global rows) or
 * `allowCrossTenant: true`. Reads usage, labels, runs and transcript ids;
 * never transcript content, so it writes no audit event.
 */
export async function compareAiPromptRuns(
  db: DatabaseInterface,
  options: AiPromptCompareOptions,
): Promise<AiPromptComparison> {
  const fn = 'compareAiPromptRuns';
  requireScope(fn, options ?? {});
  const promptKey = requireText(options.promptKey, 'promptKey', fn);
  const a = normalizeSelector(options.a, 'a');
  const b = normalizeSelector(options.b, 'b');
  const requested = options.transcriptLimit ?? DEFAULT_TRANSCRIPT_LIMIT;
  if (!Number.isSafeInteger(requested) || requested < 0) {
    throw new TypeError(
      `${fn}: transcriptLimit must be a non-negative integer`,
    );
  }
  const transcriptLimit = Math.min(requested, MAX_TRANSCRIPT_LIMIT);
  const scope: AiUsageTenantScope =
    options.tenantId !== undefined
      ? { tenantId: options.tenantId }
      : { allowCrossTenant: true };

  const sides = [emptySide(a), emptySide(b)] as const;
  let rows = 0;
  let unmatched = 0;
  let inBoth = 0;
  const excluded = { externalAgent: 0 };

  // Per matched row, what later joins need: its tenant, id (its call id), run,
  // entry call and which sides it landed on.
  interface Matched {
    tenant: string | null;
    id: string;
    runId: string | null;
    callId: string | null;
    on: SideAccumulator[];
    blocked: boolean;
  }
  const matched: Matched[] = [];

  for await (const page of promptUsagePages(
    db,
    USAGE_COLUMNS,
    promptKey,
    scope,
    options.since,
    options.until,
  )) {
    for (const row of page) {
      if (isExternalAgentRow(row)) {
        excluded.externalAgent++;
        continue;
      }
      rows++;
      const tags = parseTags(row.tags);
      const on = sides.filter((acc) =>
        matchesSelector(acc.normalized, row, tags),
      );
      if (on.length === 0) {
        unmatched++;
        continue;
      }
      if (on.length === 2) inBoth++;
      const blocked = row.operation === INFERENCE_BLOCKED_OPERATION;
      const entry: Matched = {
        tenant: nullableString(row.tenant_id),
        id: String(row.id),
        runId: nullableString(row.run_id),
        callId: nullableString(row.entry_call_id),
        on,
        blocked,
      };
      matched.push(entry);
      for (const acc of on) {
        const side = acc.side;
        if (blocked) {
          side.blocked++;
          continue;
        }
        side.calls++;
        side.promptTokens += Number(row.prompt_tokens ?? 0);
        side.completionTokens += Number(row.completion_tokens ?? 0);
        side.totalTokens += Number(row.total_tokens ?? 0);
        const cost = nullableNumber(row.estimated_cost);
        if (cost === null) side.uncostedCalls++;
        else {
          side.costedCalls++;
          side.estimatedCost += cost;
        }
        acc.durations.push(Number(row.duration ?? 0));
        if (hasSubstitution(tags)) side.fallbackCalls++;
        if (entry.callId) acc.calls.add(tenantKey(entry.tenant, entry.callId));
        const instance = nullableString(row.step_instance_id);
        if (instance !== null) {
          const step = `${String(row.run_id ?? '')}:${instance}`;
          acc.steps.add(step);
          if (Number(row.attempt ?? 1) > 1) acc.repaired.add(step);
        }
      }
    }
  }

  const totalled = matched.filter((entry) => !entry.blocked);
  const unique = (values: Array<string | null>) => [
    ...new Set(values.filter((value): value is string => value !== null)),
  ];
  const usageIds = unique(totalled.map((entry) => entry.id));
  const runIds = unique(totalled.map((entry) => entry.runId));
  const callIds = unique(totalled.map((entry) => entry.callId));

  // Degraded runs (#4753), joined by (tenant, run id).
  const degradedRuns = new Set<string>();
  for (const row of await inChunks(
    db,
    runIds,
    scope,
    (inList, tenantWhere) =>
      `SELECT id, tenant_id FROM _smrt_ai_runs
        WHERE id IN (${inList}) AND (status = 'failed' OR degraded <> 0)${tenantWhere}`,
    'tenant_id',
  )) {
    degradedRuns.add(tenantKey(nullableString(row.tenant_id), String(row.id)));
  }

  // Evaluation labels naming the totalled calls or their runs, joined by
  // (tenant, target). An evaluation judges one call or one run.
  const labelsByUsage = new Map<string, LabelRow[]>();
  const labelsByRun = new Map<string, LabelRow[]>();
  {
    const seen = new Set<string>();
    const evaluationQuery =
      (column: string) => (inList: string, where: string) =>
        `SELECT id, call_id, run_id, label, value, value_type, tenant_id
           FROM _smrt_ai_evaluations
          WHERE label IS NOT NULL AND ${column} IN (${inList})${where}`;
    const labelRows = [
      ...(await inChunks(
        db,
        usageIds,
        scope,
        evaluationQuery('call_id'),
        'tenant_id',
      )),
      ...(await inChunks(
        db,
        runIds,
        scope,
        evaluationQuery('run_id'),
        'tenant_id',
      )),
    ];
    for (const row of labelRows) {
      const id = String(row.id);
      if (seen.has(id)) continue;
      seen.add(id);
      const tenant = nullableString(row.tenant_id);
      const callId = nullableString(row.call_id);
      const runId = nullableString(row.run_id);
      const [map, target] = callId
        ? [labelsByUsage, callId]
        : runId
          ? [labelsByRun, runId]
          : [null, ''];
      if (!map) continue;
      const key = tenantKey(tenant, target);
      const list = map.get(key) ?? [];
      list.push({
        id,
        label: String(row.label),
        score:
          String(row.value_type) === 'number'
            ? nullableNumber(row.value)
            : null,
      });
      map.set(key, list);
    }
  }

  for (const entry of totalled) {
    const usageLabels =
      labelsByUsage.get(tenantKey(entry.tenant, entry.id)) ?? [];
    const runKey = entry.runId ? tenantKey(entry.tenant, entry.runId) : null;
    const degraded = runKey !== null && degradedRuns.has(runKey);
    for (const acc of entry.on) {
      if (degraded) acc.side.degradedCalls++;
      countLabels(acc, usageLabels);
      if (runKey && !acc.countedTargets.has(`r${runKey}`)) {
        acc.countedTargets.add(`r${runKey}`);
        countLabels(acc, labelsByRun.get(runKey) ?? []);
      }
    }
  }

  // Checks and approvals (#5005): judged call events of the side's calls,
  // and handoffs to fusion runs that answered the prompt.
  {
    const sidesByCall = new Map<string, SideAccumulator[]>();
    for (const entry of totalled) sidesByCall.set(entry.id, entry.on);
    const judged = new Map<string, SideAccumulator[]>();
    const judgedEvents = async (
      ids: string[],
      column: 'call_id' | 'child_run_id',
      type: 'call' | 'handoff',
      sidesOf: (id: string) => SideAccumulator[] | undefined,
    ) => {
      for (let start = 0; start < ids.length; start += IN_CHUNK) {
        const chunk = ids.slice(start, start + IN_CHUNK);
        const marks = chunk.map((_, i) => `$${i + 1}`).join(', ');
        for (const row of getRows(
          await db.query(
            `SELECT id, ${column} AS target FROM _smrt_ai_run_events
              WHERE type = '${type}' AND ${column} IN (${marks})`,
            ...chunk,
          ),
        )) {
          const on = sidesOf(String(row.target));
          if (on && on.length > 0) judged.set(String(row.id), on);
        }
      }
    };
    await judgedEvents(usageIds, 'call_id', 'call', (id) =>
      sidesByCall.get(id),
    );
    const fusionSides = new Map<string, SideAccumulator[]>();
    const templateSides = sides.filter(
      (
        acc,
      ): acc is SideAccumulator & {
        normalized: Extract<NormalizedSelector, { kind: 'templateHash' }>;
      } => acc.normalized.kind === 'templateHash',
    );
    if (templateSides.length > 0) {
      let lastId: string | null = null;
      for (;;) {
        const params: unknown[] = [promptKey];
        const conditions = ["type = 'fusion'", 'prompt_key = $1'];
        addTenantPredicate('tenant_id', scope, conditions, params);
        if (options.since) {
          params.push(options.since.toISOString());
          conditions.push(`created_at >= $${params.length}`);
        }
        if (options.until) {
          params.push(options.until.toISOString());
          conditions.push(`created_at <= $${params.length}`);
        }
        if (lastId !== null) {
          params.push(lastId);
          conditions.push(`id > $${params.length}`);
        }
        params.push(PAGE_SIZE);
        const page = getRows(
          await db.query(
            `SELECT id, template_hash FROM _smrt_ai_runs
              WHERE ${conditions.join(' AND ')}
              ORDER BY id ASC LIMIT $${params.length}`,
            ...params,
          ),
        );
        for (const row of page) {
          const hash = nullableString(row.template_hash);
          const on = templateSides.filter(
            (acc) => acc.normalized.value === hash,
          );
          if (on.length > 0) fusionSides.set(String(row.id), on);
        }
        if (page.length < PAGE_SIZE) break;
        lastId = String(page[page.length - 1]?.id);
      }
    }
    await judgedEvents(
      [...fusionSides.keys()],
      'child_run_id',
      'handoff',
      (id) => fusionSides.get(id),
    );

    const judgedIds = [...judged.keys()];
    const requests = new Map<string, SideAccumulator[]>();
    for (let start = 0; start < judgedIds.length; start += IN_CHUNK) {
      const chunk = judgedIds.slice(start, start + IN_CHUNK);
      const marks = chunk.map((_, i) => `$${i + 1}`).join(', ');
      for (const row of getRows(
        await db.query(
          `SELECT id, parent_event_id, type, status FROM _smrt_ai_run_events
            WHERE parent_event_id IN (${marks})
              AND (type = 'check'
                   OR (type = 'approval' AND status = 'requested'))`,
          ...chunk,
        ),
      )) {
        const on = judged.get(String(row.parent_event_id)) ?? [];
        if (String(row.type) === 'approval') {
          requests.set(String(row.id), on);
          continue;
        }
        for (const acc of on) {
          if (String(row.status) === 'passed') acc.side.checksPassed++;
          else if (String(row.status) === 'failed') acc.side.checksFailed++;
        }
      }
    }
    // A decision may sit in another run (the next chat turn); it is found
    // through its request, wherever it was recorded.
    const requestIds = [...requests.keys()];
    for (let start = 0; start < requestIds.length; start += IN_CHUNK) {
      const chunk = requestIds.slice(start, start + IN_CHUNK);
      const marks = chunk.map((_, i) => `$${i + 1}`).join(', ');
      for (const row of getRows(
        await db.query(
          `SELECT parent_event_id, status FROM _smrt_ai_run_events
            WHERE type = 'approval' AND status IN ('approved', 'refused')
              AND parent_event_id IN (${marks})`,
          ...chunk,
        ),
      )) {
        for (const acc of requests.get(String(row.parent_event_id)) ?? []) {
          if (String(row.status) === 'approved') acc.side.approvalsGiven++;
          else acc.side.approvalsRefused++;
        }
      }
    }
  }

  // Stored transcripts of the totalled calls (ids, never content), joined
  // by (tenant, call id).
  const transcriptsByCall = new Map<string, AiPromptCompareTranscriptRef[]>();
  if (callIds.length > 0) {
    // Labels for an entry call: its calls' own and its runs'.
    const callLabels = new Map<string, LabelRow[]>();
    for (const entry of totalled) {
      if (!entry.callId) continue;
      const key = tenantKey(entry.tenant, entry.callId);
      const list = callLabels.get(key) ?? [];
      const add = (rows: LabelRow[] | undefined) => {
        for (const row of rows ?? []) {
          if (!list.some((existing) => existing.id === row.id)) list.push(row);
        }
      };
      add(labelsByUsage.get(tenantKey(entry.tenant, entry.id)));
      if (entry.runId)
        add(labelsByRun.get(tenantKey(entry.tenant, entry.runId)));
      callLabels.set(key, list);
    }
    for (const row of await inChunks(
      db,
      callIds,
      scope,
      (inList, tenantWhere) =>
        `SELECT id, call_id, tenant_id, created_at FROM _smrt_ai_transcripts
          WHERE call_id IN (${inList})${tenantWhere}`,
      'tenant_id',
    )) {
      const tenant = nullableString(row.tenant_id);
      const callId = String(row.call_id);
      const key = tenantKey(tenant, callId);
      const labels = callLabels.get(key) ?? [];
      const scores = labels
        .map((label) => label.score)
        .filter((score): score is number => score !== null);
      const ref: AiPromptCompareTranscriptRef = {
        id: String(row.id),
        callId,
        tenantId: tenant,
        createdAt: toDate(row.created_at),
        labels: [...new Set(labels.map((label) => label.label))],
        worstScore: scores.length > 0 ? Math.min(...scores) : null,
      };
      transcriptsByCall.set(key, [...(transcriptsByCall.get(key) ?? []), ref]);
    }
  }

  const rank = (ref: AiPromptCompareTranscriptRef) =>
    ref.worstScore !== null ? 0 : ref.labels.length > 0 ? 1 : 2;
  const finish = (acc: SideAccumulator): AiPromptCompareSide => {
    const side = acc.side;
    const sorted = [...acc.durations].sort((x, y) => x - y);
    const rate = (count: number) =>
      side.calls > 0 ? count / side.calls : null;
    const transcripts = [...acc.calls].flatMap(
      (key) => transcriptsByCall.get(key) ?? [],
    );
    transcripts.sort(
      (x, y) =>
        rank(x) - rank(y) ||
        (x.worstScore ?? 0) - (y.worstScore ?? 0) ||
        y.createdAt.getTime() - x.createdAt.getTime() ||
        // Ties break by id descending, the order listAiTranscripts() pages
        // in: a call's transcripts share their labels, so the ones chosen
        // here are always a prefix of that call's read page.
        (x.id < y.id ? 1 : x.id > y.id ? -1 : 0),
    );
    return {
      ...side,
      meanCost:
        side.costedCalls > 0 ? side.estimatedCost / side.costedCalls : null,
      latencyMs: {
        p50: percentile(sorted, 0.5),
        p90: percentile(sorted, 0.9),
        p95: percentile(sorted, 0.95),
        p99: percentile(sorted, 0.99),
      },
      fallbackRate: rate(side.fallbackCalls),
      degradedRate: rate(side.degradedCalls),
      meanScore:
        side.scoredLabels > 0 ? acc.scoreSum / side.scoredLabels : null,
      callIds: acc.calls.size,
      steps: acc.steps.size,
      repairedSteps: acc.repaired.size,
      repairRate:
        acc.steps.size > 0 ? acc.repaired.size / acc.steps.size : null,
      checkPassRate:
        side.checksPassed + side.checksFailed > 0
          ? side.checksPassed / (side.checksPassed + side.checksFailed)
          : null,
      approvalRate:
        side.approvalsGiven + side.approvalsRefused > 0
          ? side.approvalsGiven / (side.approvalsGiven + side.approvalsRefused)
          : null,
      transcriptCount: transcripts.length,
      transcripts: transcripts.slice(0, transcriptLimit),
    };
  };

  const comparison: AiPromptComparison = {
    promptKey,
    since: options.since ?? null,
    until: options.until ?? null,
    crossTenant: options.tenantId === undefined,
    costBasis: AI_USAGE_COST_BASIS,
    a: finish(sides[0]),
    b: finish(sides[1]),
    rows,
    unmatched,
    inBoth,
    excluded,
  };
  if (options.tenantId !== undefined) comparison.tenantId = options.tenantId;
  return comparison;
}

// ============================================================================
// Template history
// ============================================================================

/** Options for {@link listAiPromptTemplateHistory}. */
export async function listAiPromptTemplateHistory(
  db: DatabaseInterface,
  options: AiPromptTemplateHistoryOptions,
): Promise<AiPromptTemplateHistory> {
  const fn = 'listAiPromptTemplateHistory';
  requireScope(fn, options ?? {});
  const promptKey = requireText(options.promptKey, 'promptKey', fn);
  const scope: AiUsageTenantScope =
    options.tenantId !== undefined
      ? { tenantId: options.tenantId }
      : { allowCrossTenant: true };

  interface Bucket {
    entry: AiPromptTemplateHistoryEntry;
    layers: Set<string>;
    models: Set<string>;
  }
  const buckets = new Map<string, Bucket>();
  const excluded = { externalAgent: 0 };

  for await (const page of promptUsagePages(
    db,
    'id, provider, model, operation, tags, created_at',
    promptKey,
    scope,
    options.since,
    options.until,
  )) {
    for (const row of page) {
      if (isExternalAgentRow(row)) {
        excluded.externalAgent++;
        continue;
      }
      const tags = parseTags(row.tags);
      const hash = tagString(tags, 'templateHash');
      const createdAt = toDate(row.created_at);
      const key = JSON.stringify([hash]);
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          entry: {
            templateHash: hash,
            layers: [],
            models: [],
            firstSeen: createdAt,
            lastSeen: createdAt,
            calls: 0,
            blocked: 0,
          },
          layers: new Set(),
          models: new Set(),
        };
        buckets.set(key, bucket);
      }
      const entry = bucket.entry;
      if (createdAt < entry.firstSeen) entry.firstSeen = createdAt;
      if (createdAt > entry.lastSeen) entry.lastSeen = createdAt;
      if (row.operation === INFERENCE_BLOCKED_OPERATION) entry.blocked++;
      else entry.calls++;
      const layer = tagString(tags, 'promptLayer');
      if (layer) bucket.layers.add(layer);
      bucket.models.add(`${String(row.provider)}:${String(row.model)}`);
    }
  }

  const history: AiPromptTemplateHistory = {
    promptKey,
    since: options.since ?? null,
    until: options.until ?? null,
    crossTenant: options.tenantId === undefined,
    hashes: [...buckets.values()]
      .map(({ entry, layers, models }) => ({
        ...entry,
        layers: [...layers].sort(),
        models: [...models].sort(),
      }))
      .sort(
        (x, y) =>
          y.lastSeen.getTime() - x.lastSeen.getTime() ||
          y.calls - x.calls ||
          String(x.templateHash).localeCompare(String(y.templateHash)),
      ),
    excluded,
  };
  if (options.tenantId !== undefined) history.tenantId = options.tenantId;
  return history;
}
