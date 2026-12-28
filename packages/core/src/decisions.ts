/**
 * Provider-neutral decision contracts consumed by {@link SmrtObject.evaluate}.
 *
 * The SDK owns the wire protocol and provider translation. These small
 * structural contracts keep the optional SDK capability out of the ordinary
 * object cold path while still making the SMRT result and configuration public.
 */

import type {
  DecisionAnswer,
  DecisionOptions,
  DecisionQuestion,
  DecisionRequest,
  DecisionResult,
  DecisionValue,
} from '@happyvertical/ai';
import type { AiTokenUsage } from '@happyvertical/smrt-types';
import type {
  InferenceLatency,
  InferenceTier,
  InferenceTierRequest,
} from './inference.js';
import type {
  InferenceMode,
  InferenceUnavailableReason,
} from './inference-availability.js';

export type {
  DecisionAnswer,
  DecisionOptions,
  DecisionQuestion,
  DecisionRequest,
  DecisionResult,
  DecisionValue,
};

export interface DecisionConfig {
  type: 'typesafe';
  apiKey?: string;
  baseUrl?: string;
  defaultModel?: string;
  threshold?: number;
  uncertaintyFallback?: {
    band: number;
  };
}

/**
 * Deliberately minimal runtime seam for the optional SDK capability. SMRT does
 * not mirror the SDK's decision protocol or validation; it only detects the
 * capability and projects the predicate result it consumes.
 */
export interface DecisionClient {
  getCapabilities?: () => Promise<{
    decisions?: boolean;
  }>;
  /**
   * Keep injected clients source-compatible with the pre-routing seam.
   * `executeDecision()` narrows and validates the result before consumers use
   * it as an SDK `DecisionResult`.
   */
  decide: (request: unknown, options?: unknown) => Promise<unknown>;
}

function asDecisionRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function assertDecisionProbability(value: unknown, name: string): void {
  assertFiniteUnitInterval(value, name);
}

function assertDecisionDistribution(
  value: unknown,
  expectedKeys: readonly string[],
  name: string,
): void {
  const distribution = asDecisionRecord(value);
  if (
    !distribution ||
    Object.keys(distribution).length !== expectedKeys.length
  ) {
    throw new Error(`${name} must cover exactly the requested values.`);
  }
  let total = 0;
  for (const key of expectedKeys) {
    if (!Object.hasOwn(distribution, key)) {
      throw new Error(`${name} must cover exactly the requested values.`);
    }
    assertDecisionProbability(distribution[key], `${name}.${key}`);
    total += distribution[key] as number;
  }
  if (Math.abs(total - 1) > 1e-6) {
    throw new Error(`${name} must sum to 1.`);
  }
}

function sameDecisionValue(left: DecisionValue, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left)) {
    return (
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => sameDecisionValue(value, right[index]))
    );
  }
  if (left && typeof left === 'object') {
    const rightRecord = asDecisionRecord(right);
    if (!rightRecord) return false;
    const leftEntries = Object.entries(left);
    return (
      leftEntries.length === Object.keys(rightRecord).length &&
      leftEntries.every(
        ([key, value]) =>
          Object.hasOwn(rightRecord, key) &&
          sameDecisionValue(value, rightRecord[key]),
      )
    );
  }
  return false;
}

/**
 * Calls the SDK decision capability and validates the provider-neutral result.
 *
 * This is deliberately a small runtime boundary: question and response shapes
 * are the SDK contracts, imported as types, rather than copied wire protocol.
 * It is also used for injected clients, which do not receive SDK validation.
 */
export async function executeDecision(
  client: DecisionClient,
  request: DecisionRequest,
  options?: DecisionOptions,
): Promise<DecisionResult> {
  const capabilities = await client.getCapabilities?.();
  if (capabilities?.decisions !== true || typeof client.decide !== 'function') {
    throw new Error(
      'The configured decision client does not support typed decisions.',
    );
  }

  const rawResult = await client.decide(request, options);
  const result = asDecisionRecord(rawResult);
  if (!result) {
    throw new Error('Decision provider returned an invalid result.');
  }
  const provenance = asDecisionRecord(result.provenance);
  if (
    !provenance ||
    typeof provenance.provider !== 'string' ||
    provenance.provider.length === 0 ||
    typeof provenance.model !== 'string' ||
    provenance.model.length === 0
  ) {
    throw new Error('Decision provider returned invalid provenance.');
  }

  const answers = asDecisionRecord(result.answers);
  const questionIds = Object.keys(request.questions);
  if (!answers || questionIds.some((id) => !Object.hasOwn(answers, id))) {
    throw new Error('Decision provider returned no answers.');
  }
  for (const [id, question] of Object.entries(request.questions)) {
    const answer = asDecisionRecord(answers[id]);
    if (!answer || answer.type !== question.type) {
      throw new Error(
        `Decision provider returned an invalid ${question.type} result for ${id}.`,
      );
    }
    if (question.type === 'predicate') {
      assertDecisionProbability(answer.probability, 'Decision probability');
      continue;
    }
    if (question.type === 'choice') {
      const keys = Object.keys(question.criteria);
      if (
        typeof answer.choice !== 'string' ||
        !Object.hasOwn(question.criteria, answer.choice)
      ) {
        throw new Error(
          `Decision answer ${id}.choice is not a requested option.`,
        );
      }
      assertDecisionDistribution(
        answer.probabilities,
        keys,
        `Decision answer ${id}.probabilities`,
      );
      assertDecisionProbability(
        answer.confidence,
        `Decision answer ${id}.confidence`,
      );
      continue;
    }
    if (
      typeof answer.score !== 'number' ||
      !Number.isFinite(answer.score) ||
      answer.score < 0 ||
      answer.score > question.criteria.length - 1
    ) {
      throw new Error(
        `Decision answer ${id}.score is outside the requested rubric.`,
      );
    }
    const levelKeys = question.criteria.map((_, index) => String(index));
    assertDecisionDistribution(
      answer.probabilities,
      levelKeys,
      `Decision answer ${id}.probabilities`,
    );
    assertDecisionProbability(
      answer.confidence,
      `Decision answer ${id}.confidence`,
    );
    const answerLevels = Array.isArray(answer.levels)
      ? answer.levels
      : undefined;
    if (
      !answerLevels ||
      answerLevels.length !== question.criteria.length ||
      !question.criteria.every((level, index) =>
        sameDecisionValue(level, answerLevels[index]),
      )
    ) {
      throw new Error(
        `Decision answer ${id}.levels does not match the requested rubric.`,
      );
    }
  }

  // `evaluate()` historically accepted injected predicate results whose model
  // lived only in provenance. Keep that source-compatible runtime shape while
  // presenting the SDK result contract to new typed callers. Provenance is the
  // validated provider identity, so it also normalizes redundant model metadata.
  return {
    ...result,
    model: provenance.model,
  } as DecisionResult;
}

export interface EvaluationResult {
  /** The final predicate answer after the configured threshold/fallback policy. */
  result: boolean;
  /** Available only from a typed decision response. */
  probability?: number;
  /** Provider/model identity, when the underlying route makes it available. */
  provenance?: {
    provider: string;
    model: string;
  };
  /** Provider-reported token usage, when available. */
  usage?: AiTokenUsage;
  /** The route selected for this evaluation. */
  route: 'decision' | 'generative';
  /** Present only for an explicitly configured uncertainty tie-break. */
  fallback?: 'generative';
  /**
   * The decision assessment that triggered an explicit generative tie-break.
   * It is separate from the final route's metadata so callers do not mistake
   * a decision-provider probability for a generative-provider probability.
   */
  initialDecision?: {
    probability: number;
    provenance: {
      provider: string;
      model: string;
    };
    usage?: AiTokenUsage;
  };
}

export interface EvaluateOptions {
  /** Omit object state from either provider route. */
  includeData?: boolean;
  /** Maximum characters of public object state included in either route. */
  maxDataLength?: number;
  /** Per-call inclusive predicate threshold. */
  threshold?: number;
  /** Per-call opt-in uncertainty policy; `false` disables a configured fallback. */
  uncertaintyFallback?:
    | {
        band: number;
      }
    | false;
  /** Per-call decision model override. */
  model?: string;
  /** Model for an explicit generative fallback or tool route. */
  generativeModel?: string;
  /**
   * Inference tier for the generative route only (fallback or tool route).
   * The typed-decision route ignores it (#3158: decisions stay separate).
   */
  tier?: InferenceTierRequest;
  /** Latency hint for the generative route's tier binding. */
  latency?: InferenceLatency;
  /** Prompt key passed to the generative route's tier resolver (and decision track resolver). */
  promptKey?: string;
  /** Project selector passed to inference and decision track resolvers (#6565). */
  projectId?: string | null;
  /** Persona selector passed to inference and decision track resolvers (#6565). */
  personaId?: string | null;
  /** Operation selector passed to inference and decision track resolvers (#6565). */
  operation?: string;
  /** Ladder floor for the generative route's chain tier (#4752). */
  minimumTier?: InferenceTier;
  /** Keep a chain candidate's streamed text on a mid-stream failure (#4752). */
  allowPartial?: boolean;
  /**
   * Tool route only: `'optional'` runs without the registered tools when the
   * bound model cannot call them; `'required'` (default) throws
   * `InferenceUnavailableError` (`reason: 'capability'`, #4758).
   */
  toolUse?: 'required' | 'optional';
  /** Abort an in-flight provider request. */
  signal?: AbortSignal;
  /** Provider request deadline in milliseconds. */
  timeout?: number;
  /**
   * Transcript directive for either route (#4780), only while the app
   * enables `inference.transcripts`: `true` always stores, `false` never.
   */
  transcript?: boolean;
}

export function assertFiniteUnitInterval(
  value: unknown,
  name: string,
): asserts value is number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 1
  ) {
    throw new Error(`${name} must be a finite number in [0, 1].`);
  }
}

/** Input passed to a registered {@link DecisionTrackResolver} (#6565). */
export interface DecisionTrackRequest {
  tenantId?: string | null;
  userId?: string | null;
  projectId?: string | null;
  personaId?: string | null;
  operation?: string;
  className?: string;
  promptKey?: string;
}

/**
 * Resolved binding for a typed-decision (`'decision-probe'`) learning track
 * (#6565).
 *
 * When a binding resolves, `SmrtObject.evaluate()` and `SmrtObject.is()` route
 * through the bound decision client (or build and cache one from `config`) and
 * never silently fall back to generative inference on a decision error.
 */
export interface DecisionTrackBinding {
  /** Stable track identifier recorded as `learningTrackKey` in usage tags. */
  trackKey?: string;
  /** Monotonic binding revision recorded as `learningBindingRevision` in usage tags. */
  bindingRevision?: number;
  /** Pre-built `DecisionClient` answering this track directly. */
  client?: DecisionClient;
  /** Provider configuration used to build and cache a `DecisionClient` by identity. */
  config?: DecisionConfig;
  /** Per-call decision model override under caller `options.model`. */
  model?: string;
  /** Track-level default inclusive predicate threshold (`0..1`) under caller `options.threshold`. */
  threshold?: number;
  /** Track-level default uncertainty tie-break band under caller `options.uncertaintyFallback`. */
  uncertaintyFallback?:
    | {
        band: number;
      }
    | false;
  /** Non-secret attribution tags merged onto recorded decision usage rows. */
  usageTags?: Record<string, string>;
  /** Set when no call may run (e.g. principal `mode: 'off'`); raises `InferenceUnavailableError`. */
  unavailable?: InferenceUnavailableReason;
  /** Principal inference mode reported alongside `unavailable`. */
  mode?: InferenceMode;
}

/**
 * Optional process-wide decision track resolver seam (#6565).
 *
 * Browser-safe and stored on `globalThis` like {@link setInferenceResolver} so
 * duplicate core copies and HMR share one registration while keeping `smrt-core`
 * independent of `@happyvertical/smrter`.
 */
export interface DecisionTrackResolver {
  resolve(
    request: DecisionTrackRequest,
  ):
    | DecisionTrackBinding
    | undefined
    | Promise<DecisionTrackBinding | undefined>;
}

const DECISION_TRACK_RESOLVER_KEY = Symbol.for('smrt.decisions.trackResolver');

type DecisionTrackResolverHolder = {
  [DECISION_TRACK_RESOLVER_KEY]?: DecisionTrackResolver;
};

/**
 * Register the process-wide {@link DecisionTrackResolver}, or pass `undefined`
 * to clear it and restore default unbound decision behavior.
 */
export function setDecisionTrackResolver(
  resolver: DecisionTrackResolver | undefined,
): void {
  if (
    resolver !== undefined &&
    (resolver === null ||
      typeof (resolver as Partial<DecisionTrackResolver>).resolve !==
        'function')
  ) {
    throw new Error('A decision track resolver must implement resolve().');
  }
  const holder = globalThis as DecisionTrackResolverHolder;
  if (resolver === undefined) {
    delete holder[DECISION_TRACK_RESOLVER_KEY];
  } else {
    holder[DECISION_TRACK_RESOLVER_KEY] = resolver;
  }
}

/** Return the registered process-wide {@link DecisionTrackResolver}, if any. */
export function getDecisionTrackResolver(): DecisionTrackResolver | undefined {
  return (globalThis as DecisionTrackResolverHolder)[
    DECISION_TRACK_RESOLVER_KEY
  ];
}
