/**
 * Multi-track learning track registry, promotion/canary lifecycle, structural
 * generation track lookup, and typed-decision track resolver (#6565).
 *
 * Bridges `@happyvertical/smrter` into:
 * - `@happyvertical/smrt-inference`'s `createTrackInferenceResolver({ lookup })`
 *   via {@link LearningTrackService.createTrackBindingLookup} (structural, zero
 *   reverse dependency);
 * - `@happyvertical/smrt-core`'s `setDecisionTrackResolver(...)` via
 *   {@link LearningTrackService.createDecisionTrackResolver} for
 *   `'decision-probe'` (`route: 'decision'`) predicate/choice/score tracks;
 * - `EvidenceEngine.tombstoneSource()` via `registerDirtyDatasetRevisionSink`
 *   so source erasure automatically marks descendant tracks
 *   `needsCleanRebuild = true` (`status = 'needs-clean-rebuild'`).
 */

import {
  type DecisionClient,
  type DecisionConfig,
  type DecisionTrackBinding,
  type DecisionTrackRequest,
  type DecisionTrackResolver,
  type InferenceModeRequest,
  type InferenceModeState,
  type InferenceResolver,
  type InferenceTarget,
  type InferenceTier,
  type SmrtClassOptions,
  SmrtError,
} from '@happyvertical/smrt-core';
import {
  getCurrentTenant,
  withSystemContext,
} from '@happyvertical/smrt-tenancy';
import { getCurrentSessionPermissionContext } from '@happyvertical/smrt-users';
import {
  type CanaryWatchConfig,
  LEARNING_TRACK_RECIPES,
  type LearningTrack,
  LearningTrackCollection,
  type LearningTrackRecipe,
  type LearningTrackRoute,
  type LearningTrackSelector,
  type LearningTrackTarget,
  type ListLearningTracksOptions,
  type StudioModelCandidate,
} from '../models/LearningTrack.js';
import { SmrterDatasetRevisionCollection } from '../models/SmrterDatasetRevision.js';
import {
  assertSmrterPermission,
  SMRTER_TRACKS_MANAGE_PERMISSION,
  type SmrterActorInput,
} from '../permissions.js';
import {
  assertOptionalTenantScope,
  runInOptionalTenant,
} from '../utils/optional-tenant.js';
import {
  ArtifactVerificationError,
  ArtifactVerifier,
  type BareBaseEvaluationReport,
  type HeldOutEvaluationReport,
} from './artifact-verifier.js';
import {
  type DirtyDatasetRevisionsEvent,
  registerDirtyDatasetRevisionSink,
} from './evidence-engine.js';

/** Error code raised on equal-specificity track selector collisions. */
export const LEARNING_TRACK_AMBIGUOUS_CODE = 'INFERENCE_TRACK_AMBIGUOUS';

/**
 * Thrown when a track mutation encounters a stale `expectedRevision` CAS value.
 */
export class LearningTrackConflictError extends SmrtError {
  /** Create an optimistic-concurrency conflict error for a `LearningTrack`. */
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, 'LEARNING_TRACK_REVISION_CONFLICT', 'validation', details);
    this.name = 'LearningTrackConflictError';
  }
}

/**
 * Thrown when a requested `(tenantId, projectId, trackKey)` does not exist.
 */
export class LearningTrackNotFoundError extends SmrtError {
  /** Create a not-found error for a `LearningTrack`. */
  constructor(projectId: string, trackKey: string) {
    super(
      `LearningTrack "${trackKey}" was not found in project "${projectId}".`,
      'LEARNING_TRACK_NOT_FOUND',
      'validation',
      { projectId, trackKey },
    );
    this.name = 'LearningTrackNotFoundError';
  }
}

/**
 * Thrown when two active tracks collide with equal selector specificity and
 * dimension precedence (#6565).
 */
export class LearningTrackAmbiguityError extends SmrtError {
  /** Sorted `trackKey`s involved in the equal-specificity collision. */
  readonly collidingTrackKeys: readonly string[];

  /** Create an equal-specificity collision error. */
  constructor(collidingTrackKeys: readonly string[], message?: string) {
    const sorted = [...new Set(collidingTrackKeys)].sort();
    super(
      message ??
        `Ambiguous learning track selectors with equal specificity: ${sorted.join(', ')}.`,
      LEARNING_TRACK_AMBIGUOUS_CODE,
      'configuration',
      { collidingTrackKeys: sorted },
    );
    this.name = 'LearningTrackAmbiguityError';
    this.collidingTrackKeys = sorted;
  }
}

/** Structural candidate shape returned by {@link LearningTrackService.createTrackBindingLookup}. */
export interface StructuralTrackBindingCandidate {
  /** Unique track key within `(tenantId, projectId)`. */
  trackKey: string;
  /** Active binding revision (`>= 1`). */
  bindingRevision: number;
  /** Owning project ID. */
  projectId: string;
  /** Owning tenant ID (`null` for global scope). */
  tenantId: string | null;
  /** Execution route (`'generation'`). */
  route: 'generation';
  /** Normalized call-matching selector. */
  selector: LearningTrackSelector;
  /** Bound generation `InferenceTarget`. */
  target: InferenceTarget;
}

/** Structural lookup request accepted by {@link LearningTrackService.createTrackBindingLookup}. */
export interface StructuralTrackLookupRequest {
  /** Tenant scope (`null` for global). */
  tenantId?: string | null;
  /** User scope (`null` for shared agent calls). */
  userId?: string | null;
  /** Project selector. */
  projectId?: string | null;
  /** Persona selector. */
  personaId?: string | null;
  /** Operation selector. */
  operation?: string;
  /** Class name selector. */
  className?: string;
  /** Registered prompt key selector. */
  promptKey?: string;
  /** Concrete resolved inference tier. */
  tier: InferenceTier;
}

/** Options for {@link LearningTrackService.create}. */
export interface LearningTrackServiceOptions {
  /** Optional custom `ArtifactVerifier` instance. */
  verifier?: ArtifactVerifier;
}

/** Input to {@link LearningTrackService.configureTrack}. */
export interface ConfigureLearningTrackInput {
  /** Actor holding `smrter.tracks.manage`. */
  principal: SmrterActorInput;
  /** Owning tenant ID (`null` for global structural scope). */
  tenantId: string | null;
  /** Owning project ID (`1 project : N tracks`). */
  projectId: string;
  /** Stable track identifier within `(tenantId, projectId)`. */
  trackKey: string;
  /** Tuning recipe (`'prompt-only' | 'sft-lora' | 'dpo-lora' | 'decision-probe'`). */
  recipe: LearningTrackRecipe;
  /** Optional explicit route (defaults from `recipe`). */
  route?: LearningTrackRoute;
  /** Explicit call-matching selector predicates. */
  selector?: LearningTrackSelector;
  /** Initial pinned base model ID. */
  baseModelId?: string;
  /** Initial pinned base model SHA-256 digest. */
  baseDigest?: string;
  /** Target output/contract schema fingerprint. */
  schemaFingerprint?: string;
  /** Linked `SmrterDatasetRevision.id`. */
  datasetRevisionId?: string;
  /** Evaluation rubric SHA-256 digest. */
  rubricDigest?: string;
  /** Minimum reviewed dataset samples required for promotion. */
  minSamples?: number;
  /** Rehearsal mix ratio (`0.0..1.0`). */
  rehearsalMixRatio?: number;
  /** Opt-in automatic rollback on canary threshold breach (default `false`). */
  autoRollback?: boolean;
  /** Canary watch-window thresholds. */
  watchConfig?: CanaryWatchConfig;
  /** Optional prior/baseline target before first promotion. */
  previousTarget?: LearningTrackTarget | null;
  /** Optional CAS guard when updating an existing track. */
  expectedRevision?: number;
}

/** Shared input fields for promoting or launching a canary on a `LearningTrack`. */
export interface PromoteLearningTrackInput {
  /** Actor holding `smrter.tracks.manage`. */
  principal: SmrterActorInput;
  /** Owning tenant ID (`null` for global structural scope). */
  tenantId: string | null;
  /** Owning project ID. */
  projectId: string;
  /** Target track key. */
  trackKey: string;
  /** Target binding activated by this promotion or canary. */
  target: LearningTrackTarget;
  /** Optional explicit baseline target stored in `previousTargetJson` when promoting from draft. */
  baselineTarget?: LearningTrackTarget | null;
  /** Optional selector update applied atomically with promotion. */
  selector?: LearningTrackSelector;
  /** Linked `SmrterDatasetRevision.id` (overrides `track.datasetRevisionId` when supplied). */
  datasetRevisionId?: string;
  /** Studio v1 `ModelCandidate` report (required for `'sft-lora' | 'dpo-lora'`). */
  candidate?: string | Uint8Array | StudioModelCandidate | unknown;
  /** Optional raw `adapters.safetensors` bytes verified against `candidate.adapter`. */
  adapterBytes?: Uint8Array;
  /** Separate held-out evaluation report (always required!). */
  evaluation: string | Uint8Array | HeldOutEvaluationReport | unknown;
  /** Bare-base held-out evaluation report required when `baseDigest` or `schemaFingerprint` drifted. */
  bareBaseEvaluation?: BareBaseEvaluationReport | null;
  /** Incoming base model ID (defaults from `candidate` or `track`). */
  baseModelId?: string;
  /** Incoming base model SHA-256 digest (defaults from `candidate` or `track`). */
  baseDigest?: string;
  /** Incoming schema fingerprint (defaults from `track`). */
  schemaFingerprint?: string;
  /** Incoming rubric digest (defaults from `track`). */
  rubricDigest?: string;
  /** Minimum net wins required on held-out evaluation (default `1`). */
  minNetWins?: number;
  /** Optional `autoRollback` update. */
  autoRollback?: boolean;
  /** Optional canary `watchConfig` update. */
  watchConfig?: CanaryWatchConfig;
  /** Optional CAS revision guard. */
  expectedRevision?: number;
  /** Timestamp override for deterministic tests. */
  now?: Date;
}

/** Input to {@link LearningTrackService.startCanary}. */
export type StartCanaryTrackInput = PromoteLearningTrackInput;

/** Input to {@link LearningTrackService.rollbackTrack}. */
export interface RollbackLearningTrackInput {
  /** Actor holding `smrter.tracks.manage` (required unless `systemAutoRollback` is set internally). */
  principal?: SmrterActorInput;
  /** Owning tenant ID (`null` for global structural scope). */
  tenantId: string | null;
  /** Owning project ID. */
  projectId: string;
  /** Track key to roll back. */
  trackKey: string;
  /** Optional CAS revision guard (`LearningTrackConflictError` on mismatch). */
  expectedRevision?: number;
  /** Internal flag used exclusively by `CanaryMonitor` when `track.autoRollback === true`. */
  systemAutoRollback?: boolean;
}

/** Result returned by {@link LearningTrackService.rollbackTrack}. */
export interface RollbackLearningTrackResult {
  /** Updated (or already rolled-back) `LearningTrack`. */
  track: LearningTrack;
  /** True when this call transitioned the track to `'rolled-back'`. */
  rolledBack: boolean;
  /** True when the track was already `'rolled-back'` (idempotent replay). */
  replay: boolean;
}

/** Input to {@link LearningTrackService.resetCleanRebuild}. */
export interface ResetCleanRebuildInput {
  /** Actor holding `smrter.tracks.manage`. */
  principal: SmrterActorInput;
  /** Owning tenant ID (`null` for global). */
  tenantId: string | null;
  /** Owning project ID. */
  projectId: string;
  /** Track key to reset for clean retraining. */
  trackKey: string;
  /** Clean `SmrterDatasetRevision.id` (`needsCleanRebuild === false`). */
  datasetRevisionId: string;
  /** Optional CAS revision guard. */
  expectedRevision?: number;
}

/** Options for {@link LearningTrackService.createDecisionTrackResolver}. */
export interface CreateDecisionTrackResolverOptions {
  /**
   * Optional mode check (or registered `InferenceResolver` exposing `mode()`),
   * ensuring principal `mode: 'off'` blocks `'decision-probe'` calls with
   * `InferenceUnavailableError('off')` instead of falling back to generation.
   */
  mode?: (
    request: InferenceModeRequest,
  ) => InferenceModeState | undefined | Promise<InferenceModeState | undefined>;
  /** Optional `InferenceResolver` whose `mode()` hook is consulted before probe routing. */
  inferenceResolver?: InferenceResolver;
  /** Optional pre-built `DecisionClient` map keyed by `trackKey` or `model`. */
  clients?: Readonly<Record<string, DecisionClient>>;
  /** Optional factory resolving a custom `DecisionClient` for a matched `LearningTrack`. */
  clientForTrack?: (
    track: LearningTrack,
  ) => DecisionClient | undefined | Promise<DecisionClient | undefined>;
  /** Optional ambient principal override for cross-tenant isolation tests. */
  principal?: () => { tenantId: string; userId?: string } | undefined;
  /** Allow resolving another tenant's decision probe when an ambient principal is active (default `false`). */
  allowCrossTenant?: boolean;
}

interface TrackCollections {
  tracks: LearningTrackCollection;
  revisions: SmrterDatasetRevisionCollection;
}

const DECISION_PRECEDENCE_BITS = {
  tenantId: 1,
  projectId: 2,
  personaId: 8,
  className: 16,
  operation: 32,
  promptKey: 64,
} as const;

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== ''
    ? value.trim()
    : undefined;
}

function getAmbientPrincipal():
  | { tenantId: string; userId?: string }
  | undefined {
  const tenant = getCurrentTenant();
  const tenantId = text(tenant?.tenantId);
  if (tenantId) {
    const userId = text(tenant?.userId);
    return userId ? { tenantId, userId } : { tenantId };
  }
  const session = getCurrentSessionPermissionContext();
  const sessionTenant = text(session?.tenantId);
  if (!sessionTenant) return undefined;
  const userId = text(session?.userId);
  return userId
    ? { tenantId: sessionTenant, userId }
    : { tenantId: sessionTenant };
}

function inOptionalTenant<T>(
  tenantId: string | null,
  work: () => Promise<T>,
): Promise<T> {
  return runInOptionalTenant(tenantId, 'LearningTrackService', work);
}

function effectiveNormalizedSelector(
  trackProjectId: string,
  selector: LearningTrackSelector,
  route: LearningTrackRoute,
): LearningTrackSelector {
  return {
    projectId:
      selector.projectId !== undefined ? selector.projectId : trackProjectId,
    ...(selector.tenantId !== undefined ? { tenantId: selector.tenantId } : {}),
    ...(selector.personaId !== undefined
      ? { personaId: selector.personaId }
      : {}),
    ...(selector.operation ? { operation: selector.operation } : {}),
    ...(selector.className ? { className: selector.className } : {}),
    ...(selector.promptKey ? { promptKey: selector.promptKey } : {}),
    ...(route === 'generation' && selector.tier ? { tier: selector.tier } : {}),
  };
}

function selectorsCollideWithEqualSpecificity(
  projectId: string,
  route: LearningTrackRoute,
  leftRaw: LearningTrackSelector,
  rightRaw: LearningTrackSelector,
): boolean {
  const left = effectiveNormalizedSelector(projectId, leftRaw, route);
  const right = effectiveNormalizedSelector(projectId, rightRaw, route);
  const dims =
    route === 'generation'
      ? ([
          'projectId',
          'personaId',
          'operation',
          'className',
          'promptKey',
          'tier',
        ] as const)
      : ([
          'projectId',
          'personaId',
          'operation',
          'className',
          'promptKey',
        ] as const);

  // Two tracks collide at equal specificity when they constrain the exact same
  // dimensions AND have identical values on every constrained dimension.
  for (const dim of dims) {
    const lVal = left[dim];
    const rVal = right[dim];
    const lSet = lVal !== undefined && lVal !== '';
    const rSet = rVal !== undefined && rVal !== '';
    if (lSet !== rSet) return false;
    if (lSet && lVal !== rVal) return false;
  }
  return true;
}

function rankDecisionTrackMatch(
  track: LearningTrack,
  request: DecisionTrackRequest,
  effectiveTenantId: string | null | undefined,
): {
  track: LearningTrack;
  constrainedCount: number;
  precedenceMask: number;
} | null {
  if (track.route !== 'decision' || track.needsCleanRebuild) return null;
  const target = track.getTarget();
  if (Object.keys(target).length === 0) return null;

  const selector = effectiveNormalizedSelector(
    track.projectId,
    track.getSelector(),
    'decision',
  );
  let constrainedCount = 0;
  let precedenceMask = 0;

  // 1. tenantId
  if (track.tenantId === null) {
    if (effectiveTenantId !== null) return null;
    constrainedCount += 1;
    precedenceMask |= DECISION_PRECEDENCE_BITS.tenantId;
  } else {
    if (effectiveTenantId !== track.tenantId) return null;
    constrainedCount += 1;
    precedenceMask |= DECISION_PRECEDENCE_BITS.tenantId;
  }

  // 2. projectId
  if (selector.projectId === null) {
    if (request.projectId !== null) return null;
    constrainedCount += 1;
    precedenceMask |= DECISION_PRECEDENCE_BITS.projectId;
  } else if (text(selector.projectId)) {
    if (text(request.projectId) !== text(selector.projectId)) return null;
    constrainedCount += 1;
    precedenceMask |= DECISION_PRECEDENCE_BITS.projectId;
  }

  // 3. personaId
  if (selector.personaId === null) {
    if (request.personaId !== null) return null;
    constrainedCount += 1;
    precedenceMask |= DECISION_PRECEDENCE_BITS.personaId;
  } else if (text(selector.personaId)) {
    if (text(request.personaId) !== text(selector.personaId)) return null;
    constrainedCount += 1;
    precedenceMask |= DECISION_PRECEDENCE_BITS.personaId;
  }

  // 4. operation
  if (text(selector.operation)) {
    if (text(request.operation) !== text(selector.operation)) return null;
    constrainedCount += 1;
    precedenceMask |= DECISION_PRECEDENCE_BITS.operation;
  }

  // 5. className
  if (text(selector.className)) {
    if (text(request.className) !== text(selector.className)) return null;
    constrainedCount += 1;
    precedenceMask |= DECISION_PRECEDENCE_BITS.className;
  }

  // 6. promptKey
  if (text(selector.promptKey)) {
    if (text(request.promptKey) !== text(selector.promptKey)) return null;
    constrainedCount += 1;
    precedenceMask |= DECISION_PRECEDENCE_BITS.promptKey;
  }

  return { track, constrainedCount, precedenceMask };
}

/**
 * Invalidate all `LearningTrack`s on `tracksCollection` affected by a
 * {@link DirtyDatasetRevisionsEvent} (`needsCleanRebuild = true`,
 * `status = 'needs-clean-rebuild'`).
 */
export async function invalidateTracksForDirtyRevisionsOnCollection(
  tracksCollection: LearningTrackCollection,
  event: DirtyDatasetRevisionsEvent,
): Promise<LearningTrack[]> {
  if (
    event.dirtyRevisions.length === 0 &&
    event.dirtyRevisionIds.length === 0
  ) {
    return [];
  }
  const dirtyIds = new Set(event.dirtyRevisionIds);
  const dirtyDigests = new Set<string>();
  const dirtyProjectTracks = new Set<string>();
  for (const rev of event.dirtyRevisions) {
    if (rev.id) dirtyIds.add(String(rev.id));
    if (rev.digest) dirtyDigests.add(rev.digest);
    if (rev.outerDigest) dirtyDigests.add(rev.outerDigest);
    if (rev.projectId && rev.trackKey) {
      dirtyProjectTracks.add(`${rev.projectId}\u0000${rev.trackKey}`);
    }
  }

  const allTracks = await tracksCollection.listAllInTenant(
    event.tenantId,
    event.pageSize !== undefined ? { pageSize: event.pageSize } : undefined,
  );
  const dirtied: LearningTrack[] = [];
  await inOptionalTenant(event.tenantId, async () => {
    for (const track of allTracks) {
      const candidateDigest = track.getQualifiedCandidate()?.dataset.digest;
      const evalDigest = track.getEvaluationEvidence()?.datasetDigest;
      const matchesRevisionId =
        Boolean(track.datasetRevisionId) &&
        dirtyIds.has(track.datasetRevisionId);
      const matchesDigest =
        (Boolean(candidateDigest) && dirtyDigests.has(candidateDigest!)) ||
        (Boolean(evalDigest) && dirtyDigests.has(evalDigest!));
      const matchesProjectTrack = dirtyProjectTracks.has(
        `${track.projectId}\u0000${track.trackKey}`,
      );

      if (!matchesRevisionId && !matchesDigest && !matchesProjectTrack) {
        continue;
      }
      if (track.needsCleanRebuild && track.status === 'needs-clean-rebuild') {
        dirtied.push(track);
        continue;
      }
      track.needsCleanRebuild = true;
      track.status = 'needs-clean-rebuild';
      track.revision += 1;
      await track.save();
      dirtied.push(track);
    }
  });
  return dirtied;
}

/**
 * Governed `1 project : N tracks` service managing configuration, artifact-gated
 * promotion/canary rollout, atomic per-track rollback, dirty-dataset rebuild
 * invalidation, and generation/decision track resolution (#6565).
 */
export class LearningTrackService {
  private unsubscribeDirtySink?: () => void;

  private constructor(
    private readonly collections: TrackCollections,
    private readonly verifier: ArtifactVerifier,
  ) {}

  /** Create a {@link LearningTrackService} bound to `classOptions.db`. */
  static async create(
    classOptions: SmrtClassOptions,
    options: LearningTrackServiceOptions = {},
  ): Promise<LearningTrackService> {
    const tracks = await LearningTrackCollection.create(classOptions);
    const db = tracks.db;
    const shared = { ...classOptions, db };
    const service = new LearningTrackService(
      {
        tracks,
        revisions: await SmrterDatasetRevisionCollection.create(shared),
      },
      options.verifier ?? new ArtifactVerifier(),
    );

    // Subscribe via WeakRef so `tombstoneSource()` marks affected LearningTracks
    // `needsCleanRebuild = true` (`status = 'needs-clean-rebuild'`) without
    // retaining transient service instances across GC cycles.
    const weakRef = new WeakRef(service);
    const unregister = registerDirtyDatasetRevisionSink(async (event) => {
      const target = weakRef.deref();
      if (!target) {
        unregister();
        return;
      }
      await target.invalidateTracksForDirtyRevisions(event);
    });
    service.unsubscribeDirtySink = unregister;
    return service;
  }

  /** Unregister this service's global dirty-dataset revision listener. */
  dispose(): void {
    this.unsubscribeDirtySink?.();
    this.unsubscribeDirtySink = undefined;
  }

  /** Mark descendant `LearningTrack`s `needsCleanRebuild = true` on source erasure. */
  async invalidateTracksForDirtyRevisions(
    event: DirtyDatasetRevisionsEvent,
  ): Promise<LearningTrack[]> {
    return invalidateTracksForDirtyRevisionsOnCollection(
      this.collections.tracks,
      event,
    );
  }

  /** Find a single track by `(tenantId, projectId, trackKey)`. */
  async getTrack(
    tenantId: string | null,
    projectId: string,
    trackKey: string,
  ): Promise<LearningTrack | null> {
    return this.collections.tracks.findByTrackKey(
      tenantId,
      projectId,
      trackKey,
    );
  }

  /** List tracks for `(tenantId, projectId)`. */
  async listTracks(
    tenantId: string | null,
    projectId: string,
    options: ListLearningTracksOptions = {},
  ): Promise<LearningTrack[]> {
    return this.collections.tracks.listForProject(tenantId, projectId, options);
  }

  /**
   * Create or update a `LearningTrack` definition (gated on
   * `smrter.tracks.manage` and checked against equal-specificity sibling
   * collisions).
   */
  async configureTrack(
    input: ConfigureLearningTrackInput,
  ): Promise<LearningTrack> {
    const tenantId = input.tenantId === null ? null : input.tenantId.trim();
    if (input.tenantId !== null && !tenantId) {
      throw new TypeError(
        'configureTrack requires a non-empty tenantId or explicit null.',
      );
    }
    assertOptionalTenantScope(tenantId, 'LearningTrackService.configureTrack');
    assertSmrterPermission(
      input.principal,
      SMRTER_TRACKS_MANAGE_PERMISSION,
      tenantId,
    );

    const projectId = input.projectId.trim();
    const trackKey = input.trackKey.trim();
    if (!projectId || !trackKey) {
      throw new TypeError(
        'configureTrack requires non-empty projectId and trackKey.',
      );
    }
    if (!(LEARNING_TRACK_RECIPES as readonly string[]).includes(input.recipe)) {
      throw new TypeError(
        `Unsupported LearningTrack recipe "${input.recipe}".`,
      );
    }
    const route: LearningTrackRoute =
      input.route ??
      (input.recipe === 'decision-probe' ? 'decision' : 'generation');

    const selector = input.selector ?? {};
    await this.assertNoSiblingSelectorCollision(
      tenantId,
      projectId,
      trackKey,
      route,
      selector,
    );

    return inOptionalTenant(tenantId, async () => {
      const existing = await this.collections.tracks.findByTrackKey(
        tenantId,
        projectId,
        trackKey,
      );
      if (existing) {
        if (
          input.expectedRevision !== undefined &&
          existing.revision !== input.expectedRevision
        ) {
          throw new LearningTrackConflictError(
            `LearningTrack "${trackKey}" revision conflict (expected ${input.expectedRevision}, stored ${existing.revision}).`,
            {
              trackKey,
              expectedRevision: input.expectedRevision,
              actualRevision: existing.revision,
            },
          );
        }
        existing.recipe = input.recipe;
        existing.route = route;
        if (input.selector !== undefined) existing.setSelector(input.selector);
        if (input.baseModelId !== undefined) {
          existing.baseModelId = input.baseModelId;
        }
        if (input.baseDigest !== undefined) {
          existing.baseDigest = input.baseDigest;
        }
        if (input.schemaFingerprint !== undefined) {
          existing.schemaFingerprint = input.schemaFingerprint;
        }
        if (input.datasetRevisionId !== undefined) {
          existing.datasetRevisionId = input.datasetRevisionId;
        }
        if (input.rubricDigest !== undefined) {
          existing.rubricDigest = input.rubricDigest;
        }
        if (input.minSamples !== undefined) {
          existing.minSamples = input.minSamples;
        }
        if (input.rehearsalMixRatio !== undefined) {
          existing.rehearsalMixRatio = input.rehearsalMixRatio;
        }
        if (input.autoRollback !== undefined) {
          existing.autoRollback = input.autoRollback;
        }
        if (input.watchConfig !== undefined) {
          existing.setWatchConfig(input.watchConfig);
        }
        if (input.previousTarget !== undefined) {
          existing.setPreviousTarget(input.previousTarget);
        }
        existing.revision += 1;
        await existing.save();
        return existing;
      }

      const created = await this.collections.tracks.create({
        tenantId,
        projectId,
        trackKey,
        recipe: input.recipe,
        route,
        selector,
        ...(input.baseModelId !== undefined
          ? { baseModelId: input.baseModelId }
          : {}),
        ...(input.baseDigest !== undefined
          ? { baseDigest: input.baseDigest }
          : {}),
        ...(input.schemaFingerprint !== undefined
          ? { schemaFingerprint: input.schemaFingerprint }
          : {}),
        ...(input.datasetRevisionId !== undefined
          ? { datasetRevisionId: input.datasetRevisionId }
          : {}),
        ...(input.rubricDigest !== undefined
          ? { rubricDigest: input.rubricDigest }
          : {}),
        ...(input.minSamples !== undefined
          ? { minSamples: input.minSamples }
          : {}),
        ...(input.rehearsalMixRatio !== undefined
          ? { rehearsalMixRatio: input.rehearsalMixRatio }
          : {}),
        ...(input.autoRollback !== undefined
          ? { autoRollback: input.autoRollback }
          : {}),
        ...(input.watchConfig !== undefined
          ? { watchConfig: input.watchConfig }
          : {}),
        ...(input.previousTarget !== undefined
          ? { previousTarget: input.previousTarget }
          : {}),
        status: 'draft',
        bindingRevision: 0,
        revision: 1,
      });
      await created.save();
      return created;
    });
  }

  /**
   * Promote a verified candidate and held-out evaluation to `status: 'active'`
   * (`smrter.tracks.manage` required).
   */
  async promoteTrack(input: PromoteLearningTrackInput): Promise<LearningTrack> {
    return this.applyVerifiedPromotion(input, 'active');
  }

  /**
   * Launch a verified candidate and held-out evaluation into `status: 'canary'`
   * under `watchConfig` (`smrter.tracks.manage` required).
   */
  async startCanary(input: StartCanaryTrackInput): Promise<LearningTrack> {
    return this.applyVerifiedPromotion(input, 'canary');
  }

  /**
   * Execute a revision-guarded, idempotent atomic revert of a single
   * `LearningTrack` to `previousTargetJson`, setting `status = 'rolled-back'`
   * without touching any sibling track in the project.
   */
  async rollbackTrack(
    input: RollbackLearningTrackInput,
  ): Promise<RollbackLearningTrackResult> {
    const tenantId = input.tenantId === null ? null : input.tenantId.trim();
    if (input.tenantId !== null && !tenantId) {
      throw new TypeError(
        'rollbackTrack requires a non-empty tenantId or explicit null.',
      );
    }
    assertOptionalTenantScope(tenantId, 'LearningTrackService.rollbackTrack');
    if (input.systemAutoRollback !== true) {
      if (!input.principal) {
        assertSmrterPermission(
          undefined as unknown as SmrterActorInput,
          SMRTER_TRACKS_MANAGE_PERMISSION,
          tenantId,
        );
      } else {
        assertSmrterPermission(
          input.principal,
          SMRTER_TRACKS_MANAGE_PERMISSION,
          tenantId,
        );
      }
    }

    const projectId = input.projectId.trim();
    const trackKey = input.trackKey.trim();
    const track = await this.collections.tracks.findByTrackKey(
      tenantId,
      projectId,
      trackKey,
    );
    if (!track) {
      throw new LearningTrackNotFoundError(projectId, trackKey);
    }

    if (
      track.status === 'rolled-back' &&
      (input.expectedRevision === undefined ||
        track.revision === input.expectedRevision)
    ) {
      return { track, rolledBack: false, replay: true };
    }

    if (
      input.expectedRevision !== undefined &&
      track.revision !== input.expectedRevision
    ) {
      throw new LearningTrackConflictError(
        `LearningTrack "${trackKey}" revision conflict during rollback (expected ${input.expectedRevision}, stored ${track.revision}).`,
        {
          trackKey,
          expectedRevision: input.expectedRevision,
          actualRevision: track.revision,
        },
      );
    }

    return inOptionalTenant(tenantId, async () => {
      const restored = track.getPreviousTarget();
      track.setTarget(restored);
      track.status = 'rolled-back';
      track.canaryStartedAt = '';
      if (restored && Object.keys(restored).length > 0) {
        track.bindingRevision += 1;
      }
      track.revision += 1;
      await track.save();
      return { track, rolledBack: true, replay: false };
    });
  }

  /**
   * Bind a newly rebuilt clean `SmrterDatasetRevision` (`needsCleanRebuild === false`)
   * to a dirtied track so it can be re-qualified and re-evaluated cleanly.
   */
  async resetCleanRebuild(
    input: ResetCleanRebuildInput,
  ): Promise<LearningTrack> {
    const tenantId = input.tenantId === null ? null : input.tenantId.trim();
    assertOptionalTenantScope(
      tenantId,
      'LearningTrackService.resetCleanRebuild',
    );
    assertSmrterPermission(
      input.principal,
      SMRTER_TRACKS_MANAGE_PERMISSION,
      tenantId,
    );
    const projectId = input.projectId.trim();
    const trackKey = input.trackKey.trim();
    const track = await this.collections.tracks.findByTrackKey(
      tenantId,
      projectId,
      trackKey,
    );
    if (!track) {
      throw new LearningTrackNotFoundError(projectId, trackKey);
    }
    if (
      input.expectedRevision !== undefined &&
      track.revision !== input.expectedRevision
    ) {
      throw new LearningTrackConflictError(
        `LearningTrack "${trackKey}" revision conflict (expected ${input.expectedRevision}, stored ${track.revision}).`,
      );
    }
    const revision = await this.collections.revisions.findByIdInTenant(
      tenantId,
      input.datasetRevisionId,
    );
    if (!revision || revision.projectId !== projectId) {
      throw new ArtifactVerificationError(
        'DATASET_NEEDS_CLEAN_REBUILD',
        `Dataset revision "${input.datasetRevisionId}" was not found for project "${projectId}".`,
      );
    }
    if (revision.needsCleanRebuild) {
      throw new ArtifactVerificationError(
        'DATASET_NEEDS_CLEAN_REBUILD',
        `Dataset revision "${input.datasetRevisionId}" is still marked needsCleanRebuild.`,
      );
    }

    return inOptionalTenant(tenantId, async () => {
      track.datasetRevisionId = String(revision.id);
      track.needsCleanRebuild = false;
      track.status = 'draft';
      track.setTarget(track.getPreviousTarget());
      track.setQualifiedCandidate(null);
      track.setEvaluationEvidence(null);
      track.canaryStartedAt = '';
      track.rollbackQuestionId = '';
      track.revision += 1;
      await track.save();
      return track;
    });
  }

  /**
   * Build a structural `TrackBindingLookup` function compatible with
   * `@happyvertical/smrt-inference`'s `createTrackInferenceResolver({ lookup })`.
   */
  createTrackBindingLookup(
    options: {
      principal?: () => { tenantId: string; userId?: string } | undefined;
      allowCrossTenant?: boolean;
    } = {},
  ): (
    request: StructuralTrackLookupRequest,
  ) => Promise<StructuralTrackBindingCandidate[]> {
    const principalOf = options.principal ?? getAmbientPrincipal;
    return async (
      request: StructuralTrackLookupRequest,
    ): Promise<StructuralTrackBindingCandidate[]> => {
      const principal = principalOf();
      const ambientTenant = text(principal?.tenantId);
      const requestedTenant =
        request.tenantId === null ? null : text(request.tenantId);
      if (
        ambientTenant &&
        requestedTenant !== undefined &&
        requestedTenant !== ambientTenant &&
        !options.allowCrossTenant
      ) {
        return [];
      }

      const tenantId: string | null | undefined =
        request.tenantId === null ? null : (requestedTenant ?? ambientTenant);
      if (tenantId === undefined) return [];

      const loadTracks = () =>
        this.collections.tracks.listRoutableInTenant(tenantId, {
          ...(typeof request.projectId === 'string' && request.projectId.trim()
            ? { projectId: request.projectId.trim() }
            : {}),
          route: 'generation',
        });

      const tracks =
        options.allowCrossTenant && ambientTenant && tenantId !== ambientTenant
          ? await withSystemContext(loadTracks)
          : await loadTracks();

      const candidates: StructuralTrackBindingCandidate[] = [];
      for (const track of tracks) {
        const target = track.getTarget();
        if (Object.keys(target).length === 0) continue;
        const selector = effectiveNormalizedSelector(
          track.projectId,
          track.getSelector(),
          'generation',
        );
        candidates.push({
          trackKey: track.trackKey,
          bindingRevision: track.bindingRevision,
          projectId: track.projectId,
          tenantId: track.tenantId,
          route: 'generation',
          selector,
          target,
        });
      }
      return candidates;
    };
  }

  /**
   * Build a {@link DecisionTrackResolver} for `@happyvertical/smrt-core`'s
   * `setDecisionTrackResolver(...)` seam, routing `'decision-probe'` tracks on
   * `route: 'decision'` with tenant isolation, `mode: 'off'` enforcement,
   * specificity ranking, and equal-specificity ambiguity refusal.
   */
  createDecisionTrackResolver(
    options: CreateDecisionTrackResolverOptions = {},
  ): DecisionTrackResolver {
    const principalOf = options.principal ?? getAmbientPrincipal;
    return {
      resolve: async (
        request: DecisionTrackRequest,
      ): Promise<DecisionTrackBinding | undefined> => {
        const modeReq: InferenceModeRequest = {
          ...(request.tenantId !== undefined
            ? { tenantId: request.tenantId }
            : {}),
          ...(request.userId !== undefined ? { userId: request.userId } : {}),
          ...(request.projectId !== undefined
            ? { projectId: request.projectId }
            : {}),
          ...(request.personaId !== undefined
            ? { personaId: request.personaId }
            : {}),
          ...(request.operation ? { operation: request.operation } : {}),
          ...(request.className ? { className: request.className } : {}),
          ...(request.promptKey ? { promptKey: request.promptKey } : {}),
        };
        const modeState =
          (await options.mode?.(modeReq)) ??
          (await options.inferenceResolver?.mode?.(modeReq));
        if (modeState?.unavailable) {
          return {
            unavailable: modeState.unavailable,
            mode: modeState.mode,
          };
        }

        const principal = principalOf();
        const ambientTenant = text(principal?.tenantId);
        const requestedTenant =
          request.tenantId === null ? null : text(request.tenantId);
        if (
          ambientTenant &&
          requestedTenant !== undefined &&
          requestedTenant !== ambientTenant &&
          !options.allowCrossTenant
        ) {
          return undefined;
        }

        const effectiveTenantId: string | null | undefined =
          request.tenantId === null ? null : (requestedTenant ?? ambientTenant);
        if (effectiveTenantId === undefined) return undefined;

        const loadTracks = () =>
          this.collections.tracks.listRoutableInTenant(effectiveTenantId, {
            ...(typeof request.projectId === 'string' &&
            request.projectId.trim()
              ? { projectId: request.projectId.trim() }
              : {}),
            route: 'decision',
          });
        const tracks =
          options.allowCrossTenant &&
          ambientTenant &&
          effectiveTenantId !== ambientTenant
            ? await withSystemContext(loadTracks)
            : await loadTracks();

        const matches = tracks
          .map((track) =>
            rankDecisionTrackMatch(track, request, effectiveTenantId),
          )
          .filter(
            (
              entry,
            ): entry is NonNullable<
              ReturnType<typeof rankDecisionTrackMatch>
            > => entry !== null,
          );
        if (matches.length === 0) return undefined;

        matches.sort(
          (left, right) =>
            right.constrainedCount - left.constrainedCount ||
            right.precedenceMask - left.precedenceMask ||
            left.track.trackKey.localeCompare(right.track.trackKey),
        );

        const top = matches[0]!;
        const tied = matches.filter(
          (entry) =>
            entry.constrainedCount === top.constrainedCount &&
            entry.precedenceMask === top.precedenceMask,
        );
        if (tied.length > 1) {
          throw new LearningTrackAmbiguityError(
            tied.map((entry) => entry.track.trackKey),
          );
        }

        const winner = top.track;
        const target = winner.getTarget();
        const resolvedModel = text(target.model) ?? text(target.defaultModel);
        const injectedClient =
          (await options.clientForTrack?.(winner)) ??
          options.clients?.[winner.trackKey] ??
          (resolvedModel ? options.clients?.[resolvedModel] : undefined);

        let decisionConfig: DecisionConfig | undefined;
        if (!injectedClient && (target.type === 'typesafe' || target.baseUrl)) {
          const envKey =
            target.apiKeyEnv && typeof process !== 'undefined'
              ? text(process.env?.[target.apiKeyEnv])
              : undefined;
          const apiKey = text(target.apiKey) ?? envKey;
          decisionConfig = {
            type: 'typesafe',
            ...(text(target.baseUrl) ? { baseUrl: text(target.baseUrl) } : {}),
            ...(apiKey ? { apiKey } : {}),
            ...(resolvedModel ? { defaultModel: resolvedModel } : {}),
            ...(typeof target.threshold === 'number'
              ? { threshold: target.threshold }
              : {}),
            ...(target.uncertaintyFallback &&
            typeof target.uncertaintyFallback === 'object'
              ? { uncertaintyFallback: target.uncertaintyFallback }
              : {}),
          };
        }

        return {
          trackKey: winner.trackKey,
          bindingRevision: winner.bindingRevision,
          ...(injectedClient ? { client: injectedClient } : {}),
          ...(decisionConfig ? { config: decisionConfig } : {}),
          ...(resolvedModel ? { model: resolvedModel } : {}),
          ...(typeof target.threshold === 'number'
            ? { threshold: target.threshold }
            : {}),
          ...(target.uncertaintyFallback !== undefined
            ? { uncertaintyFallback: target.uncertaintyFallback }
            : {}),
          usageTags: {
            learningTrackKey: winner.trackKey,
            learningBindingRevision: String(winner.bindingRevision),
            ...(winner.projectId ? { projectId: winner.projectId } : {}),
          },
        };
      },
    };
  }

  private async applyVerifiedPromotion(
    input: PromoteLearningTrackInput,
    nextStatus: 'active' | 'canary',
  ): Promise<LearningTrack> {
    const tenantId = input.tenantId === null ? null : input.tenantId.trim();
    if (input.tenantId !== null && !tenantId) {
      throw new TypeError(
        `${nextStatus === 'canary' ? 'startCanary' : 'promoteTrack'} requires a non-empty tenantId or explicit null.`,
      );
    }
    assertOptionalTenantScope(
      tenantId,
      `LearningTrackService.${nextStatus === 'canary' ? 'startCanary' : 'promoteTrack'}`,
    );
    const projectId = input.projectId.trim();
    const trackKey = input.trackKey.trim();

    const track = await this.collections.tracks.findByTrackKey(
      tenantId,
      projectId,
      trackKey,
    );
    if (!track) {
      // Check permission before disclosing whether a track exists in another tenant.
      assertSmrterPermission(
        input.principal,
        SMRTER_TRACKS_MANAGE_PERMISSION,
        tenantId,
      );
      throw new LearningTrackNotFoundError(projectId, trackKey);
    }

    // Always verify permission first so unauthorized actors get SmrterPermissionDeniedError.
    assertSmrterPermission(
      input.principal,
      SMRTER_TRACKS_MANAGE_PERMISSION,
      track.tenantId,
    );

    if (
      input.expectedRevision !== undefined &&
      track.revision !== input.expectedRevision
    ) {
      throw new LearningTrackConflictError(
        `LearningTrack "${trackKey}" revision conflict (expected ${input.expectedRevision}, stored ${track.revision}).`,
        {
          trackKey,
          expectedRevision: input.expectedRevision,
          actualRevision: track.revision,
        },
      );
    }

    if (
      !input.target ||
      typeof input.target !== 'object' ||
      Object.keys(input.target).length === 0
    ) {
      throw new ArtifactVerificationError(
        'INVALID_CANDIDATE_REPORT',
        'Promotion requires a non-empty target binding configuration.',
      );
    }

    const effectiveDatasetRevisionId = (
      input.datasetRevisionId ?? track.datasetRevisionId
    ).trim();
    const datasetRevision = effectiveDatasetRevisionId
      ? await this.collections.revisions.findByIdInTenant(
          tenantId,
          effectiveDatasetRevisionId,
        )
      : null;
    if (effectiveDatasetRevisionId && !datasetRevision) {
      throw new ArtifactVerificationError(
        'DATASET_NEEDS_CLEAN_REBUILD',
        `Dataset revision "${effectiveDatasetRevisionId}" was not found in scope.`,
        { datasetRevisionId: effectiveDatasetRevisionId },
      );
    }

    const verified = this.verifier.verifyPromotion({
      principal: input.principal,
      track,
      datasetRevision,
      ...(input.candidate !== undefined ? { candidate: input.candidate } : {}),
      ...(input.adapterBytes ? { adapterBytes: input.adapterBytes } : {}),
      evaluation: input.evaluation,
      ...(input.bareBaseEvaluation !== undefined
        ? { bareBaseEvaluation: input.bareBaseEvaluation }
        : {}),
      ...(input.baseModelId !== undefined
        ? { baseModelId: input.baseModelId }
        : {}),
      ...(input.baseDigest !== undefined
        ? { baseDigest: input.baseDigest }
        : {}),
      ...(input.schemaFingerprint !== undefined
        ? { schemaFingerprint: input.schemaFingerprint }
        : {}),
      ...(input.rubricDigest !== undefined
        ? { rubricDigest: input.rubricDigest }
        : {}),
      ...(input.minNetWins !== undefined
        ? { minNetWins: input.minNetWins }
        : {}),
      ...(input.now ? { now: input.now } : {}),
    });

    const nextSelector = input.selector ?? track.getSelector();
    await this.assertNoSiblingSelectorCollision(
      tenantId,
      projectId,
      trackKey,
      track.route,
      nextSelector,
    );

    return inOptionalTenant(tenantId, async () => {
      const currentTarget = track.getTarget();
      if (input.baselineTarget !== undefined) {
        track.setPreviousTarget(input.baselineTarget);
      } else if (Object.keys(currentTarget).length > 0) {
        track.setPreviousTarget(currentTarget);
      }

      if (input.selector !== undefined) {
        track.setSelector(input.selector);
      }
      if (effectiveDatasetRevisionId) {
        track.datasetRevisionId = effectiveDatasetRevisionId;
      }
      if (input.autoRollback !== undefined) {
        track.autoRollback = input.autoRollback;
      }
      if (input.watchConfig !== undefined) {
        track.setWatchConfig(input.watchConfig);
      }

      track.setTarget(input.target);
      track.setQualifiedCandidate(verified.candidate);
      track.setEvaluationEvidence(verified.evaluation);
      track.baseModelId = verified.baseModelId;
      track.baseDigest = verified.baseDigest;
      track.schemaFingerprint = verified.schemaFingerprint;
      track.rubricDigest = verified.rubricDigest;
      track.approvedBy = verified.approvedBy;
      track.approvedAt = verified.approvedAt;
      track.bindingRevision += 1;
      track.status = nextStatus;
      track.canaryStartedAt =
        nextStatus === 'canary' ? verified.approvedAt : '';
      track.rollbackQuestionId = '';
      track.revision += 1;
      await track.save();
      return track;
    });
  }

  private async assertNoSiblingSelectorCollision(
    tenantId: string | null,
    projectId: string,
    trackKey: string,
    route: LearningTrackRoute,
    selector: LearningTrackSelector,
  ): Promise<void> {
    const siblings = await this.collections.tracks.listForProject(
      tenantId,
      projectId,
      { route, limit: 200 },
    );
    const colliding: string[] = [];
    for (const sibling of siblings) {
      if (sibling.trackKey === trackKey) continue;
      if (
        sibling.status !== 'active' &&
        sibling.status !== 'canary' &&
        sibling.status !== 'draft'
      ) {
        continue;
      }
      if (
        selectorsCollideWithEqualSpecificity(
          projectId,
          route,
          selector,
          sibling.getSelector(),
        )
      ) {
        colliding.push(sibling.trackKey);
      }
    }
    if (colliding.length > 0) {
      throw new LearningTrackAmbiguityError([trackKey, ...colliding]);
    }
  }
}
