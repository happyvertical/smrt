/**
 * Browser-safe structural contracts for explicit multi-track inference
 * selectors (#6565).
 *
 * Kept free of `node:*`, provider SDK values, `smrt-config`, and Node-only
 * `smrt-secrets` / `smrt-tenancy` / `smrt-users` imports so the root
 * `@happyvertical/smrt-inference` entry stays 100% browser-safe.
 */

import type {
  InferenceLatency,
  InferenceResolver,
  InferenceTarget,
  InferenceTier,
  InferenceTierRequest,
} from '@happyvertical/smrt-core';

/** Ordered selector dimensions supported by {@link TrackBindingSelector}. */
export const TRACK_SELECTOR_DIMENSIONS = [
  'tenantId',
  'projectId',
  'personaId',
  'operation',
  'className',
  'promptKey',
  'tier',
] as const;

/** One of {@link TRACK_SELECTOR_DIMENSIONS}. */
export type TrackSelectorDimension = (typeof TRACK_SELECTOR_DIMENSIONS)[number];

/** Execution route served by a learning track binding. */
export type TrackBindingRoute = 'generation' | 'decision';

/**
 * Explicit match predicates for a learning track binding (#6565).
 *
 * Any omitted (`undefined` or empty string) field acts as a wildcard; `null`
 * on `tenantId`, `projectId`, or `personaId` matches an explicit `null` scope.
 */
export interface TrackBindingSelector {
  tenantId?: string | null;
  projectId?: string | null;
  personaId?: string | null;
  operation?: string;
  className?: string;
  promptKey?: string;
  tier?: InferenceTier;
}

/**
 * One active or canary track binding returned by {@link TrackBindingLookup}.
 */
export interface TrackBindingCandidate {
  /** Stable track identifier within `(tenantId, projectId)`. */
  trackKey: string;
  /** Monotonic binding revision stamped as `learningBindingRevision` in usage tags. */
  bindingRevision: number;
  /** Project owning this track, if project-scoped. */
  projectId?: string | null;
  /** Tenant owning this track (`null` for global structural scope). */
  tenantId?: string | null;
  /** Route served by this track (`'generation'` is matched by `createTrackInferenceResolver`). */
  route?: TrackBindingRoute;
  /** Explicit call-matching selector. */
  selector: TrackBindingSelector;
  /** Bound inference target (`single`, `alias`, `candidates`, or `fusion`). */
  target: InferenceTarget;
}

/**Normalized lookup query handed to {@link TrackBindingLookup}. */
export interface TrackBindingLookupRequest {
  tenantId?: string | null;
  userId?: string | null;
  projectId?: string | null;
  personaId?: string | null;
  operation?: string;
  className?: string;
  promptKey?: string;
  /** Concrete resolved tier (`auto` already mapped via `resolveAutoTier`). */
  tier: InferenceTier;
  /** Raw tier requested by the caller (`auto` preserved). */
  tierRequested: InferenceTierRequest;
  latency?: InferenceLatency;
}

/**
 * Structural track lookup injected into `createTrackInferenceResolver()` so
 * `@happyvertical/smrt-inference` has zero dependency on `@happyvertical/smrter`.
 */
export type TrackBindingLookup =
  | ((
      request: TrackBindingLookupRequest,
    ) =>
      | readonly TrackBindingCandidate[]
      | Promise<readonly TrackBindingCandidate[]>)
  | {
      findCandidates(
        request: TrackBindingLookupRequest,
      ):
        | readonly TrackBindingCandidate[]
        | Promise<readonly TrackBindingCandidate[]>;
    };

/** Principal identity seam used for cross-tenant isolation checks. */
export interface TrackResolverPrincipal {
  tenantId: string;
  userId?: string;
}

/** Options for `createTrackInferenceResolver()` (#6565). */
export interface TrackInferenceResolverOptions {
  /** Injected structural track binding lookup. */
  lookup: TrackBindingLookup;
  /**
   * Fallback resolver consulted for `mode()`, user/tenant stored bindings,
   * fusion definitions, and calls that match no track.
   */
  fallback?: InferenceResolver;
  /**
   * Ambient principal reader; defaults to `getAmbientInferencePrincipal` from
   * `./resolver`.
   */
  principal?: () => TrackResolverPrincipal | undefined;
  /**
   * Permit resolving tracks owned by another tenant than the ambient
   * principal's (default `false`).
   */
  allowCrossTenant?: boolean;
}
