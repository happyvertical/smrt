import {
  deduplicateScopedReferences,
  field,
  isScopedReference,
  type ScopedReference,
  SmrtCollection,
  SmrtObject,
  type SmrtObjectOptions,
  smrt,
} from '@happyvertical/smrt-core';
import type { RetrievalGap } from '@happyvertical/smrt-projects';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import {
  assertOptionalTenantScope,
  runInOptionalTenant,
} from '../utils/optional-tenant.js';

export const SMRTER_DAILY_LOG_STATUSES = [
  'green',
  'attention',
  'degraded',
] as const;

export type SmrterDailyLogStatus = 'green' | 'attention' | 'degraded';

export interface SmrterDailyLogTriageMetrics {
  open: number;
  bug: number;
  instruction: number;
  tierDrift: number;
  modelGap: number;
}

/** Aggregate curated evidence and dataset revision health counts (#6564). */
export interface SmrterDailyLogEvidenceMetrics {
  nominated: number;
  reviewed: number;
  heldOut: number;
  revisionsNeedingRebuild: number;
}

/** Structured canary watch-window alert or auto-rollback incident entry (#6565). */
export interface SmrterDailyLogCanaryAlert {
  /** Breaching track key. */
  trackKey: string;
  /** Breaching canary binding revision. */
  bindingRevision: number;
  /** Alert handling mode (`'alert-only'` when `autoRollback: false`, `'auto-rollback'` when `true`). */
  mode: 'alert-only' | 'auto-rollback';
  /** UTC ISO-8601 timestamp when the breach was detected. */
  occurredAt: string;
  /** Human-readable breach summaries. */
  breaches: string[];
  /** Linked urgent rollback `ProjectQuestion` ID when `mode === 'alert-only'`. */
  questionId?: string;
}

export interface SmrterDailyLogMetrics {
  promptBuckets?: Record<string, number>;
  modelBuckets?: Record<string, number>;
  substitutions?: number;
  blockedCalls?: number;
  singleCallExternalCliRuns?: number;
  compactedBytesSaved?: number;
  triageCounts?: SmrterDailyLogTriageMetrics;
  evidenceCounts?: SmrterDailyLogEvidenceMetrics;
  canaryAlerts?: SmrterDailyLogCanaryAlert[];
}

export interface SmrterDailyLogOptions extends SmrtObjectOptions {
  tenantId?: string | null;
  projectId?: string;
  windowKey?: string;
  windowStartIso?: string;
  windowEndIso?: string;
  status?: SmrterDailyLogStatus | string;
  runCount?: number;
  completedRunCount?: number;
  failedRunCount?: number;
  degradedRunCount?: number;
  waitingApprovalCount?: number;
  callCount?: number;
  totalTokens?: number;
  estimatedCostUsd?: number;
  outcomeCount?: number;
  openQuestionCount?: number;
  introspectionLlmCalls?: number;
  revision?: number;
  evidenceRefs?: readonly ScopedReference[];
  evidenceRefsJson?: string;
  questionIds?: readonly string[];
  questionIdsJson?: string;
  retrievalGaps?: readonly RetrievalGap[];
  retrievalGapsJson?: string;
  windowMetrics?: SmrterDailyLogMetrics;
  metricsJson?: string;
  narrativeCode?: string;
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

function parseRetrievalGaps(raw: unknown): RetrievalGap[] {
  const list: unknown[] = Array.isArray(raw)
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

  const gaps: RetrievalGap[] = [];
  const seen = new Set<string>();
  for (const entry of list) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const rec = entry as Record<string, unknown>;
    const source =
      typeof rec.source === 'string'
        ? (rec.source as RetrievalGap['source'])
        : 'facts';
    const code = typeof rec.code === 'string' ? rec.code : 'RETRIEVAL_FAILED';
    const message = typeof rec.message === 'string' ? rec.message : '';
    const dedupeKey = JSON.stringify([source, code, message]);
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    gaps.push({
      source,
      code,
      message,
      recoverable: rec.recoverable !== false,
      occurredAt:
        typeof rec.occurredAt === 'string' && rec.occurredAt
          ? rec.occurredAt
          : new Date(0).toISOString(),
    });
  }
  return gaps;
}

function parseMetrics(raw: unknown): SmrterDailyLogMetrics {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return { ...(raw as SmrterDailyLogMetrics) };
  }
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as SmrterDailyLogMetrics)
      : {};
  } catch {
    return {};
  }
}

/**
 * Persisted daily introspection record for one `(tenantId, projectId, windowKey)` (#6562).
 *
 * Stores `ScopedReference[]` pointers, `questionIds`, aggregate counts, and
 * `retrievalGaps` — never raw cross-principal prose, so viewer permissions are
 * always evaluated live at render time.
 */
@TenantScoped({ mode: 'optional', autoPopulate: false })
@smrt({
  tableName: 'smrter_daily_logs',
  api: false,
  mcp: false,
  cli: false,
  conflictColumns: ['tenant_id', 'project_id', 'window_key'],
  indexes: [
    {
      name: 'smrter_daily_logs_project_window_idx',
      columns: ['tenantId', 'projectId', 'windowKey'],
    },
  ],
})
export class SmrterDailyLog extends SmrtObject {
  @tenantId({ nullable: true, required: false, autoPopulate: false })
  tenantId: string | null = null;

  @field({ required: true, requiredFor: 'identity' })
  projectId: string = '';

  @field({ required: true, requiredFor: 'identity' })
  windowKey: string = '';

  @field()
  windowStartIso: string = '';

  @field()
  windowEndIso: string = '';

  @field()
  status: SmrterDailyLogStatus = 'green';

  @field({ type: 'integer' })
  runCount: number = 0;

  @field({ type: 'integer' })
  completedRunCount: number = 0;

  @field({ type: 'integer' })
  failedRunCount: number = 0;

  @field({ type: 'integer' })
  degradedRunCount: number = 0;

  @field({ type: 'integer' })
  waitingApprovalCount: number = 0;

  @field({ type: 'integer' })
  callCount: number = 0;

  @field({ type: 'integer' })
  totalTokens: number = 0;

  @field({ type: 'decimal' })
  estimatedCostUsd: number = 0.0;

  @field({ type: 'integer' })
  outcomeCount: number = 0;

  @field({ type: 'integer' })
  openQuestionCount: number = 0;

  @field({ type: 'integer' })
  introspectionLlmCalls: number = 0;

  @field({ type: 'integer' })
  revision: number = 1;

  @field({ default: '[]' })
  evidenceRefsJson: string = '[]';

  @field({ default: '[]' })
  questionIdsJson: string = '[]';

  @field({ default: '[]' })
  retrievalGapsJson: string = '[]';

  @field({ default: '{}' })
  metricsJson: string = '{}';

  @field()
  narrativeCode: string = '';

  constructor(options: SmrterDailyLogOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.projectId !== undefined) this.projectId = options.projectId;
    if (options.windowKey !== undefined) this.windowKey = options.windowKey;
    if (options.windowStartIso !== undefined)
      this.windowStartIso = options.windowStartIso;
    if (options.windowEndIso !== undefined)
      this.windowEndIso = options.windowEndIso;
    if (options.status !== undefined)
      this.status = options.status as SmrterDailyLogStatus;
    if (options.runCount !== undefined) this.runCount = options.runCount;
    if (options.completedRunCount !== undefined)
      this.completedRunCount = options.completedRunCount;
    if (options.failedRunCount !== undefined)
      this.failedRunCount = options.failedRunCount;
    if (options.degradedRunCount !== undefined)
      this.degradedRunCount = options.degradedRunCount;
    if (options.waitingApprovalCount !== undefined)
      this.waitingApprovalCount = options.waitingApprovalCount;
    if (options.callCount !== undefined) this.callCount = options.callCount;
    if (options.totalTokens !== undefined)
      this.totalTokens = options.totalTokens;
    if (options.estimatedCostUsd !== undefined)
      this.estimatedCostUsd = options.estimatedCostUsd;
    if (options.outcomeCount !== undefined)
      this.outcomeCount = options.outcomeCount;
    if (options.openQuestionCount !== undefined)
      this.openQuestionCount = options.openQuestionCount;
    if (options.introspectionLlmCalls !== undefined)
      this.introspectionLlmCalls = options.introspectionLlmCalls;
    if (options.revision !== undefined) this.revision = options.revision;

    if (options.evidenceRefs !== undefined) {
      this.setEvidenceRefs(options.evidenceRefs);
    } else if (options.evidenceRefsJson !== undefined) {
      this.evidenceRefsJson = JSON.stringify(
        parseScopedReferences(options.evidenceRefsJson),
      );
    }
    if (options.questionIds !== undefined) {
      this.setQuestionIds(options.questionIds);
    } else if (options.questionIdsJson !== undefined) {
      this.questionIdsJson = JSON.stringify(
        parseStringArray(options.questionIdsJson),
      );
    }
    if (options.retrievalGaps !== undefined) {
      this.setRetrievalGaps(options.retrievalGaps);
    } else if (options.retrievalGapsJson !== undefined) {
      this.retrievalGapsJson = JSON.stringify(
        parseRetrievalGaps(options.retrievalGapsJson),
      );
    }
    if (options.windowMetrics !== undefined) {
      this.setMetrics(options.windowMetrics);
    } else if (options.metricsJson !== undefined) {
      this.metricsJson = JSON.stringify(parseMetrics(options.metricsJson));
    }
    if (options.narrativeCode !== undefined) {
      this.narrativeCode = options.narrativeCode;
    }
  }

  getEvidenceRefs(): ScopedReference[] {
    return parseScopedReferences(this.evidenceRefsJson);
  }

  setEvidenceRefs(value: readonly ScopedReference[]): void {
    this.evidenceRefsJson = JSON.stringify(deduplicateScopedReferences(value));
  }

  getQuestionIds(): string[] {
    return parseStringArray(this.questionIdsJson);
  }

  setQuestionIds(value: readonly string[]): void {
    this.questionIdsJson = JSON.stringify(parseStringArray(value));
  }

  getRetrievalGaps(): RetrievalGap[] {
    return parseRetrievalGaps(this.retrievalGapsJson);
  }

  setRetrievalGaps(value: readonly RetrievalGap[]): void {
    this.retrievalGapsJson = JSON.stringify(parseRetrievalGaps(value));
  }

  getMetrics(): SmrterDailyLogMetrics {
    return parseMetrics(this.metricsJson);
  }

  setMetrics(value: SmrterDailyLogMetrics): void {
    this.metricsJson = JSON.stringify(parseMetrics(value));
  }

  protected override async validateBeforeSave(): Promise<void> {
    assertOptionalTenantScope(this.tenantId, 'SmrterDailyLog');
    this.projectId = this.projectId.trim();
    this.windowKey = this.windowKey.trim();
    if (!this.projectId) {
      throw new TypeError('SmrterDailyLog requires projectId.');
    }
    if (!this.windowKey) {
      throw new TypeError('SmrterDailyLog requires windowKey.');
    }
    if (
      !(SMRTER_DAILY_LOG_STATUSES as readonly string[]).includes(this.status)
    ) {
      throw new TypeError(`Invalid SmrterDailyLog status: ${this.status}.`);
    }
    for (const [label, value] of [
      ['runCount', this.runCount],
      ['completedRunCount', this.completedRunCount],
      ['failedRunCount', this.failedRunCount],
      ['degradedRunCount', this.degradedRunCount],
      ['waitingApprovalCount', this.waitingApprovalCount],
      ['callCount', this.callCount],
      ['totalTokens', this.totalTokens],
      ['outcomeCount', this.outcomeCount],
      ['openQuestionCount', this.openQuestionCount],
      ['introspectionLlmCalls', this.introspectionLlmCalls],
    ] as const) {
      if (!Number.isSafeInteger(value) || value < 0) {
        throw new TypeError(
          `SmrterDailyLog ${label} must be a non-negative safe integer.`,
        );
      }
    }
    if (!Number.isFinite(this.estimatedCostUsd) || this.estimatedCostUsd < 0) {
      throw new TypeError(
        'SmrterDailyLog estimatedCostUsd must be a non-negative number.',
      );
    }
    if (!Number.isSafeInteger(this.revision) || this.revision < 1) {
      throw new TypeError(
        'SmrterDailyLog revision must be a positive safe integer.',
      );
    }
    this.evidenceRefsJson = JSON.stringify(this.getEvidenceRefs());
    this.questionIdsJson = JSON.stringify(this.getQuestionIds());
    this.retrievalGapsJson = JSON.stringify(this.getRetrievalGaps());
    this.metricsJson = JSON.stringify(this.getMetrics());
    await super.validateBeforeSave();
  }
}

export class SmrterDailyLogCollection extends SmrtCollection<SmrterDailyLog> {
  static readonly _itemClass = SmrterDailyLog;

  async findByWindow(
    tenantId: string | null,
    projectId: string,
    windowKey: string,
  ): Promise<SmrterDailyLog | null> {
    return runInOptionalTenant(
      tenantId,
      'SmrterDailyLogCollection.findByWindow',
      async () => {
        const candidates = await this.list({
          where: {
            tenantId,
            projectId: projectId.trim(),
            windowKey: windowKey.trim(),
          },
          limit: 20,
        });
        return (
          candidates.find((item) => (item.tenantId ?? null) === tenantId) ??
          null
        );
      },
    );
  }

  async listForProject(
    tenantId: string | null,
    projectId: string,
    limit = 30,
  ): Promise<SmrterDailyLog[]> {
    const cleanProject = projectId.trim();
    return runInOptionalTenant(
      tenantId,
      'SmrterDailyLogCollection.listForProject',
      async () => {
        const items = await this.list({
          where: {
            tenantId,
            ...(cleanProject ? { projectId: cleanProject } : {}),
          },
          orderBy: 'windowKey DESC',
          limit: Math.min(Math.max(1, Math.floor(limit)), 100),
        });
        return items.filter((item) => (item.tenantId ?? null) === tenantId);
      },
    );
  }
}
