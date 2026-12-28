import {
  field,
  type InferenceTarget,
  type InferenceTier,
  SmrtCollection,
  SmrtObject,
  type SmrtObjectOptions,
  smrt,
  ValidationError,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import {
  assertOptionalTenantScope,
  runInOptionalTenant,
} from '../utils/optional-tenant.js';

/** Canonical `ScopedReference.sourceType` for {@link LearningTrack}. */
export const SMRTER_LEARNING_TRACK_SOURCE_TYPE =
  '@happyvertical/smrter:LearningTrack';

/** Supported tuning recipes for {@link LearningTrack} (#6565). */
export const LEARNING_TRACK_RECIPES = [
  'prompt-only',
  'sft-lora',
  'dpo-lora',
  'decision-probe',
] as const;

/** One of {@link LEARNING_TRACK_RECIPES}. */
export type LearningTrackRecipe = (typeof LEARNING_TRACK_RECIPES)[number];

/** Execution routes served by {@link LearningTrack} (#6565). */
export const LEARNING_TRACK_ROUTES = ['generation', 'decision'] as const;

/** One of {@link LEARNING_TRACK_ROUTES}. */
export type LearningTrackRoute = (typeof LEARNING_TRACK_ROUTES)[number];

/** Lifecycle statuses for {@link LearningTrack} (#6565). */
export const LEARNING_TRACK_STATUSES = [
  'draft',
  'active',
  'canary',
  'rolled-back',
  'needs-clean-rebuild',
] as const;

/** One of {@link LEARNING_TRACK_STATUSES}. */
export type LearningTrackStatus = (typeof LEARNING_TRACK_STATUSES)[number];

/**
 * Explicit call-matching selector stored in {@link LearningTrack.selectorJson}.
 */
export interface LearningTrackSelector {
  /** Optional tenant override (normally inherited from `LearningTrack.tenantId`). */
  tenantId?: string | null;
  /** Optional project override (normally inherited from `LearningTrack.projectId`). */
  projectId?: string | null;
  /** Optional persona ID filter. */
  personaId?: string | null;
  /** Optional operation identifier filter. */
  operation?: string;
  /** Optional SMRT class name filter. */
  className?: string;
  /** Optional registered prompt key filter. */
  promptKey?: string;
  /** Optional resolved inference tier filter (`'generation'` route only). */
  tier?: InferenceTier;
}

/**
 * Target binding payload stored in {@link LearningTrack.targetJson} and
 * {@link LearningTrack.previousTargetJson}.
 *
 * On `route: 'generation'` tracks, carries an {@link InferenceTarget}. On
 * `route: 'decision'` (`'decision-probe'`) tracks, carries a provider-neutral
 * typed-decision binding (`type: 'typesafe'`, `baseUrl`, `apiKey`, `apiKeyEnv`,
 * `defaultModel`, `model`, `threshold`, `uncertaintyFallback`).
 */
export interface LearningTrackTarget extends InferenceTarget {
  /** Decision provider discriminator (`'typesafe'` on `'decision-probe'` tracks). */
  type?: 'typesafe';
  /** Environment variable holding a credential for endpoint-bound decision probes. */
  apiKeyEnv?: string;
  /** Default decision model ID on `'decision-probe'` tracks. */
  defaultModel?: string;
  /** Inclusive predicate threshold (`0..1`) on `'decision-probe'` tracks. */
  threshold?: number;
  /** Optional uncertainty fallback policy on `'decision-probe'` tracks. */
  uncertaintyFallback?: { band: number } | false;
  /** Verified adapter SHA-256 digest when backed by a Studio LoRA artifact. */
  adapterDigest?: string;
}

/**
 * Canary watch-window thresholds stored in {@link LearningTrack.watchConfigJson}.
 */
export interface CanaryWatchConfig {
  /** Minimum canary calls required before breach evaluation fires (default `10`). */
  minCalls?: number;
  /** Maximum tolerated step repair rate (`0..1`). */
  maxRepairRate?: number;
  /** Maximum tolerated fallback substitution rate (`0..1`). */
  maxFallbackRate?: number;
  /** Maximum tolerated nearest-rank p95 latency in milliseconds. */
  maxP95Ms?: number;
  /** Maximum tolerated mean USD cost per costed call. */
  maxMeanCost?: number;
  /** Optional lookback window in milliseconds when `canaryStartedAt` is absent. */
  windowMs?: number;
}

/** Exact Training Studio v1 `ModelCandidate` report shape (#6565). */
export interface StudioModelCandidate {
  /** Contract schema version (`1`). */
  version: 1;
  /** Qualification completion status (`'qualified-local-smoke'`). */
  status: 'qualified-local-smoke';
  /** Unique qualification run identifier. */
  runId: string;
  /** UTC ISO-8601 qualification start instant. */
  startedAt: string;
  /** UTC ISO-8601 qualification finish instant. */
  finishedAt: string;
  /** Qualification hardware metadata. */
  host: { hardware: string };
  /** MLX training backend metadata. */
  backend: { name: 'mlx-lm'; version: string; mlxVersion: string };
  /** Pinned base model identity and immutable commit revision. */
  model: {
    id: string;
    revision: string;
    digest: string;
    tokenizerDigest: string;
  };
  /** Training dataset digest (`sha256:...`). */
  dataset: { digest: string };
  /** LoRA training hyperparameters and seed. */
  recipe: {
    digest: string;
    rank: number;
    numLayers: number;
    scale: number;
    dropout: number;
    steps: number;
    seed: number;
  };
  /** Qualification timing and memory telemetry. */
  qualification: { durationMs: number; peakMemoryBytes: number };
  /** Checkpoint resume verification evidence (`completedStep > resumedFromStep`). */
  checkpoint: {
    digest: string;
    resumedFromStep: number;
    completedStep: number;
  };
  /** Adapter reload verification telemetry. */
  reload: {
    durationMs: number;
    outputDigest: string;
    generatedTokens: number;
  };
  /** Verified safetensors adapter metadata (`byteLength <= 4 MiB`). */
  adapter: { format: 'safetensors'; digest: string; byteLength: number };
}

/**
 * Normalized held-out evaluation evidence persisted in
 * {@link LearningTrack.evaluationEvidenceJson} (#6565).
 */
export interface HeldOutEvaluationEvidence {
  /** Contract version (`1`). */
  version: 1;
  /** Whether the held-out evaluation run finished all cases cleanly. */
  completed: boolean;
  /** UTC ISO-8601 evaluation completion timestamp. */
  finishedAt: string;
  /** Linked Studio qualification `runId` when evaluating an adapter candidate. */
  candidateRunId?: string;
  /** Linked safetensors adapter digest (`sha256:...`). */
  candidateAdapterDigest?: string;
  /** Base model repository/provider identifier. */
  baseModelId: string;
  /** Pinned base model digest (`sha256:...`). */
  baseDigest: string;
  /** Evaluated dataset digest (`sha256:...`). */
  datasetDigest: string;
  /** Optional target schema fingerprint verified during evaluation. */
  schemaFingerprint?: string;
  /** Optional rubric digest verified during evaluation. */
  rubricDigest?: string;
  /** Number of held-out evaluation cases executed. */
  cases: number;
  /** Net paired wins over baseline (`wins - losses`). */
  netWins: number;
  /** Count of paired regressions (`losses`; must be `0` to promote). */
  pairedRegressions: number;
  /** Count of safety/permission violations (`0` required to promote). */
  permissionViolations: number;
  /** Minimum net wins threshold applied during verification. */
  minNetWins: number;
  /** Whether bare-base evaluation evidence was established on this base/schema. */
  bareBaseEvaluated: boolean;
  /** Canonical SHA-256 digest of the verified evaluation report. */
  reportDigest: string;
}

/** Construction options for {@link LearningTrack}. */
export interface LearningTrackOptions extends SmrtObjectOptions {
  /** Tenant owning this track, or `null` for global structural scope. */
  tenantId?: string | null;
  /** Project ID owning this track (`1 project : N tracks`). */
  projectId?: string;
  /** Unique track key within `(tenantId, projectId)`. */
  trackKey?: string;
  /** Tuning recipe (`'prompt-only' | 'sft-lora' | 'dpo-lora' | 'decision-probe'`). */
  recipe?: LearningTrackRecipe | string;
  /** Execution route (`'generation' | 'decision'`). */
  route?: LearningTrackRoute | string;
  /** Structured call-matching selector. */
  selector?: LearningTrackSelector;
  /** Raw JSON call-matching selector. */
  selectorJson?: string;
  /** Pinned base model identifier. */
  baseModelId?: string;
  /** Pinned base model SHA-256 digest. */
  baseDigest?: string;
  /** Target output/contract schema fingerprint. */
  schemaFingerprint?: string;
  /** Linked `SmrterDatasetRevision.id`. */
  datasetRevisionId?: string;
  /** Evaluation rubric SHA-256 digest. */
  rubricDigest?: string;
  /** Minimum reviewed dataset samples required for qualification/promotion. */
  minSamples?: number;
  /** Rehearsal sample mix ratio (`0.0..1.0`). */
  rehearsalMixRatio?: number;
  /** Monotonic binding revision incremented on promote/canary/rollback. */
  bindingRevision?: number;
  /** Track lifecycle status. */
  status?: LearningTrackStatus | string;
  /** Active target configuration. */
  target?: LearningTrackTarget;
  /** Raw JSON active target configuration. */
  targetJson?: string;
  /** Prior target configuration retained for atomic rollback. */
  previousTarget?: LearningTrackTarget | null;
  /** Raw JSON prior target configuration. */
  previousTargetJson?: string;
  /** Verified Studio v1 `ModelCandidate` report. */
  qualifiedCandidate?: StudioModelCandidate | null;
  /** Raw JSON verified Studio v1 `ModelCandidate` report. */
  qualifiedCandidateJson?: string;
  /** Verified held-out evaluation evidence. */
  evaluationEvidence?: HeldOutEvaluationEvidence | null;
  /** Raw JSON verified held-out evaluation evidence. */
  evaluationEvidenceJson?: string;
  /** Principal ID that approved the latest promotion or canary. */
  approvedBy?: string;
  /** UTC ISO-8601 timestamp of the latest approval. */
  approvedAt?: string | Date;
  /** Whether canary breaches automatically revert `targetJson` to `previousTargetJson`. */
  autoRollback?: boolean;
  /** Whether source tombstoning or base/schema invalidation requires a clean rebuild. */
  needsCleanRebuild?: boolean;
  /** Canary watch-window thresholds. */
  watchConfig?: CanaryWatchConfig;
  /** Raw JSON canary watch-window thresholds. */
  watchConfigJson?: string;
  /** UTC ISO-8601 timestamp when the active canary started. */
  canaryStartedAt?: string | Date;
  /** Open urgent rollback `ProjectQuestion` ID when `autoRollback` is `false`. */
  rollbackQuestionId?: string;
  /** Optimistic concurrency revision (`>= 1`). */
  revision?: number;
}

function normalizeTimestampText(raw: unknown): string {
  if (raw === undefined || raw === null || raw === '') return '';
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? '' : raw.toISOString();
  }
  return String(raw).trim();
}

function parsePlainObject<T extends object>(raw: unknown): T | null {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return { ...(raw as T) };
  }
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as T)
      : null;
  } catch {
    return null;
  }
}

function cleanSelector(raw: unknown): LearningTrackSelector {
  const rec = parsePlainObject<Record<string, unknown>>(raw);
  if (!rec) return {};
  const out: LearningTrackSelector = {};
  if (rec.tenantId === null) out.tenantId = null;
  else if (typeof rec.tenantId === 'string' && rec.tenantId.trim()) {
    out.tenantId = rec.tenantId.trim();
  }
  if (rec.projectId === null) out.projectId = null;
  else if (typeof rec.projectId === 'string' && rec.projectId.trim()) {
    out.projectId = rec.projectId.trim();
  }
  if (rec.personaId === null) out.personaId = null;
  else if (typeof rec.personaId === 'string' && rec.personaId.trim()) {
    out.personaId = rec.personaId.trim();
  }
  if (typeof rec.operation === 'string' && rec.operation.trim()) {
    out.operation = rec.operation.trim();
  }
  if (typeof rec.className === 'string' && rec.className.trim()) {
    out.className = rec.className.trim();
  }
  if (typeof rec.promptKey === 'string' && rec.promptKey.trim()) {
    out.promptKey = rec.promptKey.trim();
  }
  if (
    typeof rec.tier === 'string' &&
    (['cheap', 'good', 'great', 'best'] as const).includes(
      rec.tier as InferenceTier,
    )
  ) {
    out.tier = rec.tier as InferenceTier;
  }
  return out;
}

function cleanWatchConfig(raw: unknown): CanaryWatchConfig {
  const rec = parsePlainObject<Record<string, unknown>>(raw);
  if (!rec) return {};
  const out: CanaryWatchConfig = {};
  if (typeof rec.minCalls === 'number' && Number.isSafeInteger(rec.minCalls)) {
    out.minCalls = Math.max(1, rec.minCalls);
  }
  if (
    typeof rec.maxRepairRate === 'number' &&
    Number.isFinite(rec.maxRepairRate)
  ) {
    out.maxRepairRate = rec.maxRepairRate;
  }
  if (
    typeof rec.maxFallbackRate === 'number' &&
    Number.isFinite(rec.maxFallbackRate)
  ) {
    out.maxFallbackRate = rec.maxFallbackRate;
  }
  if (typeof rec.maxP95Ms === 'number' && Number.isFinite(rec.maxP95Ms)) {
    out.maxP95Ms = rec.maxP95Ms;
  }
  if (typeof rec.maxMeanCost === 'number' && Number.isFinite(rec.maxMeanCost)) {
    out.maxMeanCost = rec.maxMeanCost;
  }
  if (typeof rec.windowMs === 'number' && Number.isSafeInteger(rec.windowMs)) {
    out.windowMs = Math.max(1, rec.windowMs);
  }
  return out;
}

/**
 * Governed model-tuning track bound to explicit call selectors within a project
 * (`1 project : N tracks`, #6565).
 *
 * Separates `'generation'` tracks (`'prompt-only' | 'sft-lora' | 'dpo-lora'`)
 * from `'decision'` tracks (`'decision-probe'`), retains `previousTargetJson`
 * for revision-guarded atomic canary rollback, and enters `'needs-clean-rebuild'`
 * automatically when contributing `SmrterDatasetRevision`s are invalidated by
 * `EvidenceEngine.tombstoneSource()`.
 */
@TenantScoped({ mode: 'optional', autoPopulate: false })
@smrt({
  tableName: 'smrter_learning_tracks',
  api: false,
  mcp: false,
  cli: false,
  conflictColumns: ['tenant_id', 'project_id', 'track_key'],
  indexes: [
    {
      name: 'smrter_learning_tracks_project_track_idx',
      columns: ['tenantId', 'projectId', 'trackKey'],
    },
    {
      name: 'smrter_learning_tracks_project_status_idx',
      columns: ['tenantId', 'projectId', 'status'],
    },
  ],
})
export class LearningTrack extends SmrtObject {
  /** Tenant owning this learning track, or `null` for global structural scope. */
  @tenantId({ nullable: true, required: false, autoPopulate: false })
  tenantId: string | null = null;

  /** Project identifier (`1 project : N tracks`). */
  @field({ required: true, requiredFor: 'identity' })
  projectId: string = '';

  /** Unique track identifier within `(tenantId, projectId)`. */
  @field({ required: true, requiredFor: 'identity' })
  trackKey: string = '';

  /** Tuning recipe (`'prompt-only' | 'sft-lora' | 'dpo-lora' | 'decision-probe'`). */
  @field()
  recipe: LearningTrackRecipe = 'prompt-only';

  /** Execution route (`'generation' | 'decision'`). */
  @field()
  route: LearningTrackRoute = 'generation';

  /** Serialized {@link LearningTrackSelector} predicates. */
  @field({ default: '{}' })
  selectorJson: string = '{}';

  /** Pinned base model identifier (`org/repo` or provider model ID). */
  @field()
  baseModelId: string = '';

  /** Pinned base model SHA-256 digest (`sha256:...`). */
  @field()
  baseDigest: string = '';

  /** Output/contract schema fingerprint bound to this track. */
  @field()
  schemaFingerprint: string = '';

  /** Linked `SmrterDatasetRevision.id` used to train/qualify this track. */
  @field()
  datasetRevisionId: string = '';

  /** Evaluation rubric SHA-256 digest. */
  @field()
  rubricDigest: string = '';

  /** Minimum reviewed sample count required before promotion. */
  @field({ type: 'integer' })
  minSamples: number = 0;

  /** Rehearsal mix ratio (`0.0..1.0`). */
  @field({ type: 'decimal' })
  rehearsalMixRatio: number = 0.0;

  /** Monotonic binding revision stamped onto `_smrt_ai_usage.tags`. */
  @field({ type: 'integer' })
  bindingRevision: number = 0;

  /** Track lifecycle status. */
  @field()
  status: LearningTrackStatus = 'draft';

  /** Serialized active {@link LearningTrackTarget}. */
  @field({ default: '{}' })
  targetJson: string = '{}';

  /** Serialized prior {@link LearningTrackTarget} preserved for atomic rollback. */
  @field({ default: '{}' })
  previousTargetJson: string = '{}';

  /** Serialized verified Training Studio v1 {@link StudioModelCandidate}. */
  @field({ default: '{}' })
  qualifiedCandidateJson: string = '{}';

  /** Serialized verified {@link HeldOutEvaluationEvidence}. */
  @field({ default: '{}' })
  evaluationEvidenceJson: string = '{}';

  /** Principal ID of the authorized `smrter.tracks.manage` approver. */
  @field()
  approvedBy: string = '';

  /** UTC ISO-8601 timestamp when promotion/canary was approved. */
  @field()
  approvedAt: string = '';

  /** Opt-in flag enabling automatic atomic rollback on canary breach. */
  @field()
  autoRollback: boolean = false;

  /** Dirty flag blocking promotion/routing until rebuilt from clean datasets. */
  @field()
  needsCleanRebuild: boolean = false;

  /** Serialized {@link CanaryWatchConfig} thresholds. */
  @field({ default: '{}' })
  watchConfigJson: string = '{}';

  /** UTC ISO-8601 timestamp when the current canary window started. */
  @field()
  canaryStartedAt: string = '';

  /** Urgent rollback `ProjectQuestion` ID opened on default (`autoRollback: false`) breach. */
  @field()
  rollbackQuestionId: string = '';

  /** Optimistic concurrency revision (`>= 1`). */
  @field({ type: 'integer' })
  revision: number = 1;

  /** Create a {@link LearningTrack} instance. */
  constructor(options: LearningTrackOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.projectId !== undefined) this.projectId = options.projectId;
    if (options.trackKey !== undefined) this.trackKey = options.trackKey;
    if (options.recipe !== undefined) {
      this.recipe = options.recipe as LearningTrackRecipe;
      if (options.route === undefined) {
        this.route =
          this.recipe === 'decision-probe' ? 'decision' : 'generation';
      }
    }
    if (options.route !== undefined) {
      this.route = options.route as LearningTrackRoute;
    }
    if (options.selector !== undefined) {
      this.setSelector(options.selector);
    } else if (options.selectorJson !== undefined) {
      this.selectorJson = JSON.stringify(cleanSelector(options.selectorJson));
    }
    if (options.baseModelId !== undefined) {
      this.baseModelId = options.baseModelId;
    }
    if (options.baseDigest !== undefined) this.baseDigest = options.baseDigest;
    if (options.schemaFingerprint !== undefined) {
      this.schemaFingerprint = options.schemaFingerprint;
    }
    if (options.datasetRevisionId !== undefined) {
      this.datasetRevisionId = options.datasetRevisionId;
    }
    if (options.rubricDigest !== undefined) {
      this.rubricDigest = options.rubricDigest;
    }
    if (options.minSamples !== undefined) this.minSamples = options.minSamples;
    if (options.rehearsalMixRatio !== undefined) {
      this.rehearsalMixRatio = options.rehearsalMixRatio;
    }
    if (options.bindingRevision !== undefined) {
      this.bindingRevision = options.bindingRevision;
    }
    if (options.status !== undefined) {
      this.status = options.status as LearningTrackStatus;
    }
    if (options.target !== undefined) {
      this.setTarget(options.target);
    } else if (options.targetJson !== undefined) {
      this.targetJson = JSON.stringify(
        parsePlainObject<LearningTrackTarget>(options.targetJson) ?? {},
      );
    }
    if (options.previousTarget !== undefined) {
      this.setPreviousTarget(options.previousTarget);
    } else if (options.previousTargetJson !== undefined) {
      this.previousTargetJson = JSON.stringify(
        parsePlainObject<LearningTrackTarget>(options.previousTargetJson) ?? {},
      );
    }
    if (options.qualifiedCandidate !== undefined) {
      this.setQualifiedCandidate(options.qualifiedCandidate);
    } else if (options.qualifiedCandidateJson !== undefined) {
      this.qualifiedCandidateJson = JSON.stringify(
        parsePlainObject<StudioModelCandidate>(
          options.qualifiedCandidateJson,
        ) ?? {},
      );
    }
    if (options.evaluationEvidence !== undefined) {
      this.setEvaluationEvidence(options.evaluationEvidence);
    } else if (options.evaluationEvidenceJson !== undefined) {
      this.evaluationEvidenceJson = JSON.stringify(
        parsePlainObject<HeldOutEvaluationEvidence>(
          options.evaluationEvidenceJson,
        ) ?? {},
      );
    }
    if (options.approvedBy !== undefined) this.approvedBy = options.approvedBy;
    if (options.approvedAt !== undefined) {
      this.approvedAt = normalizeTimestampText(options.approvedAt);
    } else if ((this.approvedAt as unknown) instanceof Date) {
      this.approvedAt = normalizeTimestampText(this.approvedAt);
    }
    if (options.autoRollback !== undefined) {
      this.autoRollback = options.autoRollback;
    }
    if (options.needsCleanRebuild !== undefined) {
      this.needsCleanRebuild = options.needsCleanRebuild;
    }
    if (options.watchConfig !== undefined) {
      this.setWatchConfig(options.watchConfig);
    } else if (options.watchConfigJson !== undefined) {
      this.watchConfigJson = JSON.stringify(
        cleanWatchConfig(options.watchConfigJson),
      );
    }
    if (options.canaryStartedAt !== undefined) {
      this.canaryStartedAt = normalizeTimestampText(options.canaryStartedAt);
    } else if ((this.canaryStartedAt as unknown) instanceof Date) {
      this.canaryStartedAt = normalizeTimestampText(this.canaryStartedAt);
    }
    if (options.rollbackQuestionId !== undefined) {
      this.rollbackQuestionId = options.rollbackQuestionId;
    }
    if (options.revision !== undefined) this.revision = options.revision;
  }

  /** Parse the explicit call-matching selector for this track. */
  getSelector(): LearningTrackSelector {
    return cleanSelector(this.selectorJson);
  }

  /** Replace the call-matching selector for this track. */
  setSelector(value: LearningTrackSelector): void {
    this.selectorJson = JSON.stringify(cleanSelector(value));
  }

  /** Parse the active target binding configuration (`{}` when unbound). */
  getTarget(): LearningTrackTarget {
    return parsePlainObject<LearningTrackTarget>(this.targetJson) ?? {};
  }

  /** Replace the active target binding configuration. */
  setTarget(value: LearningTrackTarget | null): void {
    this.targetJson = JSON.stringify(
      value ? (parsePlainObject<LearningTrackTarget>(value) ?? {}) : {},
    );
  }

  /** Parse the retained prior target binding, or `null` when empty. */
  getPreviousTarget(): LearningTrackTarget | null {
    const parsed = parsePlainObject<LearningTrackTarget>(
      this.previousTargetJson,
    );
    return parsed && Object.keys(parsed).length > 0 ? parsed : null;
  }

  /** Replace the retained prior target binding. */
  setPreviousTarget(value: LearningTrackTarget | null): void {
    this.previousTargetJson = JSON.stringify(
      value ? (parsePlainObject<LearningTrackTarget>(value) ?? {}) : {},
    );
  }

  /** Parse the verified Studio `ModelCandidate` report, or `null` when unset. */
  getQualifiedCandidate(): StudioModelCandidate | null {
    const parsed = parsePlainObject<StudioModelCandidate>(
      this.qualifiedCandidateJson,
    );
    return parsed && parsed.version === 1 ? parsed : null;
  }

  /** Store or clear the verified Studio `ModelCandidate` report. */
  setQualifiedCandidate(value: StudioModelCandidate | null): void {
    this.qualifiedCandidateJson = JSON.stringify(value ?? {});
  }

  /** Parse the verified held-out evaluation evidence, or `null` when unset. */
  getEvaluationEvidence(): HeldOutEvaluationEvidence | null {
    const parsed = parsePlainObject<HeldOutEvaluationEvidence>(
      this.evaluationEvidenceJson,
    );
    return parsed && parsed.version === 1 ? parsed : null;
  }

  /** Store or clear the verified held-out evaluation evidence. */
  setEvaluationEvidence(value: HeldOutEvaluationEvidence | null): void {
    this.evaluationEvidenceJson = JSON.stringify(value ?? {});
  }

  /** Parse canary watch-window thresholds. */
  getWatchConfig(): CanaryWatchConfig {
    return cleanWatchConfig(this.watchConfigJson);
  }

  /** Replace canary watch-window thresholds. */
  setWatchConfig(value: CanaryWatchConfig): void {
    this.watchConfigJson = JSON.stringify(cleanWatchConfig(value));
  }

  protected override async validateBeforeSave(): Promise<void> {
    assertOptionalTenantScope(this.tenantId, 'LearningTrack');
    this.projectId = this.projectId.trim();
    this.trackKey = this.trackKey.trim();
    this.baseModelId = this.baseModelId.trim();
    this.baseDigest = this.baseDigest.trim();
    this.schemaFingerprint = this.schemaFingerprint.trim();
    this.datasetRevisionId = this.datasetRevisionId.trim();
    this.rubricDigest = this.rubricDigest.trim();
    this.approvedBy = String(this.approvedBy ?? '').trim();
    this.approvedAt = normalizeTimestampText(this.approvedAt);
    this.canaryStartedAt = normalizeTimestampText(this.canaryStartedAt);
    this.rollbackQuestionId = String(this.rollbackQuestionId ?? '').trim();

    if (!this.projectId) {
      throw ValidationError.requiredField('projectId', 'LearningTrack');
    }
    if (!this.trackKey) {
      throw ValidationError.requiredField('trackKey', 'LearningTrack');
    }
    if (!(LEARNING_TRACK_RECIPES as readonly string[]).includes(this.recipe)) {
      throw ValidationError.invalidValue(
        'recipe',
        this.recipe,
        LEARNING_TRACK_RECIPES.join(' | '),
      );
    }
    if (!(LEARNING_TRACK_ROUTES as readonly string[]).includes(this.route)) {
      throw ValidationError.invalidValue(
        'route',
        this.route,
        LEARNING_TRACK_ROUTES.join(' | '),
      );
    }
    if (this.recipe === 'decision-probe' && this.route !== 'decision') {
      throw ValidationError.invalidValue(
        'route',
        this.route,
        "decision (required for recipe 'decision-probe')",
      );
    }
    if (this.recipe !== 'decision-probe' && this.route !== 'generation') {
      throw ValidationError.invalidValue(
        'route',
        this.route,
        `generation (required for recipe '${this.recipe}')`,
      );
    }
    if (!(LEARNING_TRACK_STATUSES as readonly string[]).includes(this.status)) {
      throw ValidationError.invalidValue(
        'status',
        this.status,
        LEARNING_TRACK_STATUSES.join(' | '),
      );
    }
    if (!Number.isSafeInteger(this.minSamples) || this.minSamples < 0) {
      throw new TypeError(
        'LearningTrack minSamples must be a non-negative safe integer.',
      );
    }
    if (
      !Number.isFinite(this.rehearsalMixRatio) ||
      this.rehearsalMixRatio < 0 ||
      this.rehearsalMixRatio > 1
    ) {
      throw new TypeError(
        'LearningTrack rehearsalMixRatio must be a finite number in [0, 1].',
      );
    }
    if (
      !Number.isSafeInteger(this.bindingRevision) ||
      this.bindingRevision < 0
    ) {
      throw new TypeError(
        'LearningTrack bindingRevision must be a non-negative safe integer.',
      );
    }
    if (!Number.isSafeInteger(this.revision) || this.revision < 1) {
      throw new TypeError(
        'LearningTrack revision must be a positive safe integer.',
      );
    }

    this.selectorJson = JSON.stringify(this.getSelector());
    this.targetJson = JSON.stringify(this.getTarget());
    this.previousTargetJson = JSON.stringify(this.getPreviousTarget() ?? {});
    this.qualifiedCandidateJson = JSON.stringify(
      this.getQualifiedCandidate() ?? {},
    );
    this.evaluationEvidenceJson = JSON.stringify(
      this.getEvaluationEvidence() ?? {},
    );
    this.watchConfigJson = JSON.stringify(this.getWatchConfig());
    await super.validateBeforeSave();
  }
}

function resolvePageSize(
  input: number | { pageSize?: number } | undefined,
  defaultSize = 250,
): number {
  const raw =
    typeof input === 'number'
      ? input
      : input && typeof input === 'object' && input.pageSize !== undefined
        ? input.pageSize
        : defaultSize;
  return Math.min(Math.max(1, Math.floor(raw)), 500);
}

/** Query filter options for {@link LearningTrackCollection.listForProject}. */
export interface ListLearningTracksOptions {
  /** Optional status filter (`'all'` returns every status). */
  status?: LearningTrackStatus | 'all';
  /** Optional execution route filter. */
  route?: LearningTrackRoute;
  /** Optional tuning recipe filter. */
  recipe?: LearningTrackRecipe;
  /** Maximum rows returned (default `100`, capped at `500`). */
  limit?: number;
}

/** Collection for {@link LearningTrack} records. */
export class LearningTrackCollection extends SmrtCollection<LearningTrack> {
  static readonly _itemClass = LearningTrack;

  /** Find a track by `(tenantId, projectId, trackKey)`. */
  async findByTrackKey(
    tenantId: string | null,
    projectId: string,
    trackKey: string,
  ): Promise<LearningTrack | null> {
    const cleanProject = projectId.trim();
    const cleanKey = trackKey.trim();
    if (!cleanProject || !cleanKey) return null;
    return runInOptionalTenant(
      tenantId,
      'LearningTrackCollection.findByTrackKey',
      async () => {
        const rows = await this.list({
          where: {
            tenantId,
            projectId: cleanProject,
            trackKey: cleanKey,
          },
          limit: 10,
        });
        return (
          rows.find((item) => (item.tenantId ?? null) === tenantId) ?? null
        );
      },
    );
  }

  /** Find a track by primary-key ID within `tenantId`. */
  async findByIdInTenant(
    tenantId: string | null,
    id: string,
  ): Promise<LearningTrack | null> {
    const clean = id.trim();
    if (!clean) return null;
    return runInOptionalTenant(
      tenantId,
      'LearningTrackCollection.findByIdInTenant',
      async () => {
        const rows = await this.list({
          where: {
            tenantId,
            id: clean,
          },
          limit: 5,
        });
        return (
          rows.find((item) => (item.tenantId ?? null) === tenantId) ?? null
        );
      },
    );
  }

  /** List tracks for `(tenantId, projectId)` ordered by `trackKey ASC`. */
  async listForProject(
    tenantId: string | null,
    projectId: string,
    options: ListLearningTracksOptions = {},
  ): Promise<LearningTrack[]> {
    const cleanProject = projectId.trim();
    if (!cleanProject) return [];
    return runInOptionalTenant(
      tenantId,
      'LearningTrackCollection.listForProject',
      async () => {
        const where: Record<string, unknown> = {
          tenantId,
          projectId: cleanProject,
        };
        if (options.status && options.status !== 'all') {
          where.status = options.status;
        }
        if (options.route) {
          where.route = options.route;
        }
        if (options.recipe) {
          where.recipe = options.recipe;
        }
        const limit = Math.min(
          Math.max(1, Math.floor(options.limit ?? 100)),
          500,
        );
        const rows = await this.list({
          where,
          orderBy: ['trackKey ASC', 'created_at ASC'],
          limit,
        });
        return rows.filter((item) => (item.tenantId ?? null) === tenantId);
      },
    );
  }

  /**
   * List routable tracks in `tenantId` (optionally scoped to `projectId` and
   * `route`) whose status is `'active'`, `'canary'`, or `'rolled-back'` (serving
   * a reverted prior target) and whose `needsCleanRebuild` flag is `false`.
   */
  async listRoutableInTenant(
    tenantId: string | null,
    options: {
      projectId?: string | null;
      route?: LearningTrackRoute;
      limit?: number;
    } = {},
  ): Promise<LearningTrack[]> {
    return runInOptionalTenant(
      tenantId,
      'LearningTrackCollection.listRoutableInTenant',
      async () => {
        const where: Record<string, unknown> = {
          tenantId,
          needsCleanRebuild: false,
          'status in': ['active', 'canary', 'rolled-back'],
        };
        if (typeof options.projectId === 'string' && options.projectId.trim()) {
          where.projectId = options.projectId.trim();
        }
        if (options.route) {
          where.route = options.route;
        }
        const limit = Math.min(
          Math.max(1, Math.floor(options.limit ?? 200)),
          500,
        );
        const rows = await this.list({
          where,
          orderBy: 'trackKey ASC',
          limit,
        });
        return rows.filter(
          (item) =>
            (item.tenantId ?? null) === tenantId &&
            !item.needsCleanRebuild &&
            (item.status === 'active' ||
              item.status === 'canary' ||
              item.status === 'rolled-back'),
        );
      },
    );
  }

  /** Exhaustively paginate all tracks in `tenantId` (used for dirty-dataset invalidation). */
  async listAllInTenant(
    tenantId: string | null,
    options?: number | { pageSize?: number },
  ): Promise<LearningTrack[]> {
    const pageSize = resolvePageSize(options, 250);
    return runInOptionalTenant(
      tenantId,
      'LearningTrackCollection.listAllInTenant',
      async () => {
        const out: LearningTrack[] = [];
        let offset = 0;
        for (;;) {
          const batch = await this.list({
            where: { tenantId },
            orderBy: 'id ASC',
            limit: pageSize,
            offset,
          });
          for (const item of batch) {
            if ((item.tenantId ?? null) === tenantId) out.push(item);
          }
          if (batch.length < pageSize) break;
          offset += batch.length;
        }
        return out;
      },
    );
  }
}
