/**
 * `@happyvertical/smrt-inference` multi-track selector resolver (#6565).
 *
 * Consumes an injected structural {@link TrackBindingLookup} (zero import of
 * `@happyvertical/smrter`) and resolves generation calls deterministically by
 * specificity and dimension precedence over:
 *   `(tenantId, projectId, personaId, operation, className, promptKey, tier)`
 *
 * Invariants:
 * - Equal-specificity / equal-precedence collisions throw
 *   {@link TrackBindingAmbiguityError} (`INFERENCE_TRACK_AMBIGUOUS`)
 *   deterministically regardless of candidate order.
 * - Honors `mode: 'off'`, explicit principal modes (`byo | local | hosted`),
 *   and stored user/tenant bindings when composed with
 *   `createUserInferenceResolver` in either direction.
 * - Enforces tenant isolation against the ambient principal (`allowCrossTenant`
 *   default `false`).
 * - Validates resolved chain/fusion targets through `createInferenceResolver`,
 *   preserves capability checks, hosted spend gates, and core's
 *   `bindInferenceTarget()` endpoint/key pair rule, and stamps
 *   `target.usageTags` with `{ learningTrackKey, learningBindingRevision,
 *   ...(projectId ? { projectId } : {}) }`.
 */

import {
  type InferenceModeRequest,
  type InferenceModeState,
  type InferenceRequest,
  type InferenceResolution,
  type InferenceResolver,
  type InferenceResolverContext,
  type InferenceTarget,
  inferenceTargetKind,
  isInferenceTargetSource,
  resolveAutoTier,
  SmrtError,
  setInferenceResolver,
} from '@happyvertical/smrt-core';
import { createInferenceResolver } from './register.js';
import { getAmbientInferencePrincipal } from './resolver.js';
import { AUTO_TIER } from './tier-request.js';
import type {
  TrackBindingCandidate,
  TrackBindingLookup,
  TrackBindingLookupRequest,
  TrackInferenceResolverOptions,
} from './track-types.js';

export type {
  TrackBindingCandidate,
  TrackBindingLookup,
  TrackBindingLookupRequest,
  TrackBindingRoute,
  TrackBindingSelector,
  TrackInferenceResolverOptions,
  TrackResolverPrincipal,
  TrackSelectorDimension,
} from './track-types.js';
export { TRACK_SELECTOR_DIMENSIONS } from './track-types.js';

/** Error code raised when two matching tracks tie on specificity and precedence. */
export const INFERENCE_TRACK_AMBIGUOUS = 'INFERENCE_TRACK_AMBIGUOUS';

/**
 * Thrown when two or more active learning tracks match an inference request
 * with identical specificity and dimension precedence (#6565).
 */
export class TrackBindingAmbiguityError extends SmrtError {
  /** Sorted `trackKey`s of the colliding candidates. */
  readonly collidingTrackKeys: readonly string[];

  constructor(collidingTrackKeys: readonly string[], message?: string) {
    const sorted = [...new Set(collidingTrackKeys)].sort();
    super(
      message ??
        `Ambiguous learning track bindings matched with equal specificity: ${sorted.join(', ')}. Narrow selector dimensions (projectId, personaId, operation, className, promptKey, tier) so at most one track wins.`,
      INFERENCE_TRACK_AMBIGUOUS,
      'configuration',
      { collidingTrackKeys: sorted },
    );
    this.name = 'TrackBindingAmbiguityError';
    this.collidingTrackKeys = sorted;
  }
}

/**
 * Dimension precedence weights applied when two matching tracks constrain the
 * same number of selector dimensions. Narrower call-site predicates outrank
 * broader scope predicates:
 * `promptKey (64) > operation (32) > className (16) > personaId (8) > tier (4) > projectId (2) > tenantId (1)`.
 */
const DIMENSION_PRECEDENCE_BITS = {
  tenantId: 1,
  projectId: 2,
  tier: 4,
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

function hasNonEmptyTarget(target: InferenceTarget | undefined): boolean {
  if (!target || typeof target !== 'object') return false;
  const kind = inferenceTargetKind(target);
  if (kind !== 'single') return true;
  return Boolean(
    text(target.provider) ||
      text(target.model) ||
      text(target.baseUrl) ||
      text(target.apiKey) ||
      (target.params && Object.keys(target.params).length > 0),
  );
}

interface RankedTrackMatch {
  candidate: TrackBindingCandidate;
  constrainedCount: number;
  precedenceMask: number;
}

/**
 * Evaluate whether `candidate` matches `request` and compute its
 * `(constrainedCount, precedenceMask)` specificity rank, or return `null` when
 * any constrained predicate does not match.
 */
export function matchAndRankTrackCandidate(
  candidate: TrackBindingCandidate,
  request: TrackBindingLookupRequest,
): RankedTrackMatch | null {
  if (candidate.route !== undefined && candidate.route !== 'generation') {
    return null;
  }
  if (!text(candidate.trackKey) || !hasNonEmptyTarget(candidate.target)) {
    return null;
  }

  const selector = candidate.selector ?? {};
  let constrainedCount = 0;
  let precedenceMask = 0;

  // 1. tenantId (explicit candidate.tenantId or selector.tenantId).
  const hasCandidateTenant =
    candidate.tenantId !== undefined || selector.tenantId !== undefined;
  const candidateTenant =
    candidate.tenantId !== undefined ? candidate.tenantId : selector.tenantId;
  if (hasCandidateTenant) {
    if (candidateTenant === null) {
      if (request.tenantId !== null) return null;
      constrainedCount += 1;
      precedenceMask |= DIMENSION_PRECEDENCE_BITS.tenantId;
    } else {
      const expectedTenant = text(candidateTenant);
      if (expectedTenant) {
        if (text(request.tenantId) !== expectedTenant) return null;
        constrainedCount += 1;
        precedenceMask |= DIMENSION_PRECEDENCE_BITS.tenantId;
      }
    }
  }

  // 2. projectId (selector.projectId takes priority over candidate.projectId).
  const hasCandidateProject =
    selector.projectId !== undefined || candidate.projectId !== undefined;
  const candidateProject =
    selector.projectId !== undefined ? selector.projectId : candidate.projectId;
  if (hasCandidateProject) {
    if (candidateProject === null) {
      if (request.projectId !== null) return null;
      constrainedCount += 1;
      precedenceMask |= DIMENSION_PRECEDENCE_BITS.projectId;
    } else {
      const expectedProject = text(candidateProject);
      if (expectedProject) {
        if (text(request.projectId) !== expectedProject) return null;
        constrainedCount += 1;
        precedenceMask |= DIMENSION_PRECEDENCE_BITS.projectId;
      }
    }
  }

  // 3. personaId
  if (selector.personaId !== undefined) {
    if (selector.personaId === null) {
      if (request.personaId !== null) return null;
      constrainedCount += 1;
      precedenceMask |= DIMENSION_PRECEDENCE_BITS.personaId;
    } else {
      const expectedPersona = text(selector.personaId);
      if (expectedPersona) {
        if (text(request.personaId) !== expectedPersona) return null;
        constrainedCount += 1;
        precedenceMask |= DIMENSION_PRECEDENCE_BITS.personaId;
      }
    }
  }

  // 4. operation
  const expectedOperation = text(selector.operation);
  if (expectedOperation) {
    if (text(request.operation) !== expectedOperation) return null;
    constrainedCount += 1;
    precedenceMask |= DIMENSION_PRECEDENCE_BITS.operation;
  }

  // 5. className
  const expectedClass = text(selector.className);
  if (expectedClass) {
    if (text(request.className) !== expectedClass) return null;
    constrainedCount += 1;
    precedenceMask |= DIMENSION_PRECEDENCE_BITS.className;
  }

  // 6. promptKey
  const expectedPrompt = text(selector.promptKey);
  if (expectedPrompt) {
    if (text(request.promptKey) !== expectedPrompt) return null;
    constrainedCount += 1;
    precedenceMask |= DIMENSION_PRECEDENCE_BITS.promptKey;
  }

  // 7. tier
  const expectedTier = text(selector.tier);
  if (expectedTier) {
    if (request.tier !== expectedTier) return null;
    constrainedCount += 1;
    precedenceMask |= DIMENSION_PRECEDENCE_BITS.tier;
  }

  return {
    candidate,
    constrainedCount,
    precedenceMask,
  };
}

/**
 * Pick the single unambiguous winner among `candidates` for `request`, or throw
 * {@link TrackBindingAmbiguityError} when two or more tracks tie for top rank.
 */
export function selectWinningTrackCandidate(
  candidates: readonly TrackBindingCandidate[],
  request: TrackBindingLookupRequest,
): TrackBindingCandidate | undefined {
  const matches: RankedTrackMatch[] = [];
  for (const candidate of candidates) {
    const ranked = matchAndRankTrackCandidate(candidate, request);
    if (ranked) matches.push(ranked);
  }
  if (matches.length === 0) return undefined;

  matches.sort(
    (left, right) =>
      right.constrainedCount - left.constrainedCount ||
      right.precedenceMask - left.precedenceMask ||
      left.candidate.trackKey.localeCompare(right.candidate.trackKey),
  );

  const top = matches[0]!;
  const tied = matches.filter(
    (entry) =>
      entry.constrainedCount === top.constrainedCount &&
      entry.precedenceMask === top.precedenceMask,
  );
  if (tied.length > 1) {
    throw new TrackBindingAmbiguityError(
      tied.map((entry) => entry.candidate.trackKey.trim()),
    );
  }
  return top.candidate;
}

async function queryTrackLookup(
  lookup: TrackBindingLookup,
  request: TrackBindingLookupRequest,
): Promise<readonly TrackBindingCandidate[]> {
  if (typeof lookup === 'function') {
    return (await lookup(request)) ?? [];
  }
  if (lookup && typeof lookup.findCandidates === 'function') {
    return (await lookup.findCandidates(request)) ?? [];
  }
  throw new TypeError(
    'createTrackInferenceResolver requires a lookup function or { findCandidates() } object.',
  );
}

/**
 * Build a track-aware {@link InferenceResolver} over an injected structural
 * {@link TrackBindingLookup} (#6565).
 */
export function createTrackInferenceResolver(
  options: TrackInferenceResolverOptions,
): InferenceResolver {
  if (!options || !options.lookup) {
    throw new TypeError(
      'createTrackInferenceResolver requires an options object with `lookup`.',
    );
  }
  const principalOf = options.principal ?? getAmbientInferencePrincipal;

  const inner: InferenceResolver = {
    async resolve(
      request: InferenceRequest,
      context: InferenceResolverContext,
    ): Promise<InferenceResolution | undefined> {
      const tierResolved =
        request.tier === AUTO_TIER
          ? resolveAutoTier(context.config)
          : request.tier;

      const { tier: _tier, ...modeReq } = request;
      const fallbackMode = await options.fallback?.mode?.(modeReq);
      if (fallbackMode?.unavailable) {
        return {
          tierResolved,
          target: {},
          via: 'resolver',
          mode: fallbackMode.mode,
          unavailable: fallbackMode.unavailable,
        };
      }

      // Evaluate fallback resolution so stored user/tenant BYO/local/hosted
      // bindings and explicit principal mode blocks always take precedence over
      // app-level learning tracks regardless of resolver composition order.
      const fallbackResolution = await options.fallback?.resolve(
        request,
        context,
      );
      if (fallbackResolution?.unavailable) {
        return fallbackResolution;
      }
      if (
        fallbackResolution?.via === 'resolver' &&
        (fallbackResolution.target?.source === 'byo' ||
          fallbackResolution.target?.source === 'local' ||
          fallbackResolution.target?.source === 'hosted')
      ) {
        return fallbackResolution;
      }

      // Enforce cross-tenant (including global `tenantId: null`) isolation against the ambient principal.
      const principal = principalOf();
      const requestedTenant =
        request.tenantId === null ? null : text(request.tenantId);
      if (
        principal?.tenantId &&
        requestedTenant !== undefined &&
        requestedTenant !== principal.tenantId &&
        !options.allowCrossTenant
      ) {
        return fallbackResolution ?? context.resolveFromConfig(request);
      }

      const effectiveTenantId: string | null | undefined =
        request.tenantId === null
          ? null
          : (requestedTenant ?? text(principal?.tenantId));

      const lookupRequest: TrackBindingLookupRequest = {
        ...(effectiveTenantId !== undefined
          ? { tenantId: effectiveTenantId }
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
        tier: tierResolved,
        tierRequested: request.tier,
        ...(request.latency ? { latency: request.latency } : {}),
      };

      const candidates = await queryTrackLookup(options.lookup, lookupRequest);
      // Cross-check tenant ownership on every candidate returned by a custom
      // lookup so an untrusted lookup implementation cannot leak across tenants.
      const tenantSafeCandidates = candidates.filter((candidate) => {
        const candTenant =
          candidate.tenantId !== undefined
            ? candidate.tenantId
            : candidate.selector?.tenantId;
        if (candTenant === undefined) return true;
        if (candTenant === null) return effectiveTenantId === null;
        return text(candTenant) === effectiveTenantId;
      });

      const winner = selectWinningTrackCandidate(
        tenantSafeCandidates,
        lookupRequest,
      );
      if (!winner) {
        return fallbackResolution ?? context.resolveFromConfig(request);
      }

      // If the principal set an explicit mode (byo/local/hosted) with no stored
      // binding in `fallback`, only a track whose own source matches that mode
      // may run; otherwise report `unconfigured` to honor the principal's mode.
      const trackSource = isInferenceTargetSource(winner.target.source)
        ? winner.target.source
        : 'app';
      if (fallbackMode && fallbackMode.mode !== trackSource) {
        return {
          tierResolved,
          target: {},
          via: 'resolver',
          mode: 'off',
          unavailable: 'unconfigured',
        };
      }

      const resolvedProjectId =
        text(winner.projectId) ??
        text(winner.selector?.projectId) ??
        text(request.projectId);

      const stampedTarget: InferenceTarget = {
        ...winner.target,
        source: trackSource,
        usageTags: {
          ...(winner.target.usageTags ?? {}),
          learningTrackKey: winner.trackKey.trim(),
          learningBindingRevision: String(winner.bindingRevision),
          ...(resolvedProjectId ? { projectId: resolvedProjectId } : {}),
        },
      };

      return {
        tierResolved,
        target: stampedTarget,
        via: 'resolver',
        ...(trackSource === 'byo' ||
        trackSource === 'local' ||
        trackSource === 'hosted'
          ? { mode: trackSource }
          : {}),
      };
    },

    async mode(
      request: InferenceModeRequest,
    ): Promise<InferenceModeState | undefined> {
      return options.fallback?.mode?.(request);
    },

    async lookupFusion(key, request, context) {
      return options.fallback?.lookupFusion?.(key, request, context);
    },
  };

  // Wrap behind smrt-inference's chain/fusion config validator (#4752).
  return createInferenceResolver(inner);
}

/**
 * Register a track-aware {@link InferenceResolver} into core's process-wide
 * seam (`setInferenceResolver`).
 */
export function registerTrackInferenceResolver(
  resolver: InferenceResolver,
): InferenceResolver {
  setInferenceResolver(createInferenceResolver(resolver));
  return resolver;
}
