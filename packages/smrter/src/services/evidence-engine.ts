/**
 * Curated `(prompt, chosenOutput, rejectedOutput?)` & held-out regression
 * Evidence Engine (#6564).
 *
 * Invariants:
 * - Reads `_smrt_ai_transcripts` **exclusively** through audited
 *   `listAiTranscripts(db, { actor, tenantId, ... })` — never raw SQL.
 * - Rejects `selfDecision: true`, unverified outputs, missing provenance,
 *   recapture of tombstoned `(sourceType, sourceId)` records, raw sensitive/PII
 *   patterns (`STUDIO_SENSITIVE_PATTERNS`), and undeclared `[REDACTED:<kind>]`
 *   markers before persisting.
 * - Permanently locks `sourceGroup -> split` (`train | development | test`) on
 *   first capture within `(tenantId, projectId)` across all tracks, revisions,
 *   and tombstoned rows; held-out regressions (`isRegressionHoldout: true`) lock
 *   new `sourceGroup`s to `'test'`.
 * - Enforces Training Studio's exact cross-split near-duplicate isolation
 *   (NFKC lowercase word tokenization, exact match, `8..40`-char `<= 1` edit
 *   distance, and `>= 4`-word multiset Dice `>= 0.8`) plus same-split happy-path
 *   cluster caps (`maxClusterCases`, default `3`).
 * - Gates case review behind `smrter.evidence.review`, live source access, and
 *   `expectedRevision` compare-and-swap.
 * - `tombstoneSource()` scrubs sensitive payloads, blocks recapture, preserves
 *   the `sourceGroup -> split` lock, marks affected `SmrterDatasetRevision`s
 *   `needsCleanRebuild = true`, and notifies dirty-revision listeners (#6565).
 */

import {
  type AiEvaluationRecord,
  type AiTranscriptRecord,
  type AiTranscriptWithUsage,
  type AuditWriter,
  deduplicateScopedReferences,
  listAiTranscripts,
  type ReferenceViewer,
  resolveScopedReferencesForViewer,
  runOnce,
  type ScopedReference,
  type ScopedReferenceResolver,
  type ScopedReferenceResolverInput,
  type SmrtClassOptions,
  SmrtError,
} from '@happyvertical/smrt-core';
import {
  FACT_SCOPED_SOURCE_TYPE,
  type FactSupersessionEvent,
  registerFactNominationSink,
} from '@happyvertical/smrt-facts';
import {
  type Feedback,
  FeedbackCollection,
  HUMAN_SIGNAL_TYPES,
} from '@happyvertical/smrt-personas';
import type { DatabaseInterface } from '@happyvertical/sql';
import {
  type LearningTrack,
  LearningTrackCollection,
} from '../models/LearningTrack.js';
import {
  type ListCuratedCasesOptions,
  SMRTER_CURATED_CASE_SOURCE_TYPE,
  SMRTER_VERIFICATION_KINDS,
  type SmrterCuratedCase,
  SmrterCuratedCaseCollection,
  type SmrterVerificationKind,
} from '../models/SmrterCuratedCase.js';
import {
  type SmrterDatasetRevision,
  SmrterDatasetRevisionCollection,
} from '../models/SmrterDatasetRevision.js';
import { SmrterWatermarkCollection } from '../models/SmrterWatermark.js';
import {
  assertSmrterPermission,
  hasExplicitSmrterSourceReadGrant,
  SMRTER_EVIDENCE_REVIEW_PERMISSION,
  type SmrterActorInput,
  SmrterSourceAccessDeniedError,
  toReferenceViewer,
} from '../permissions.js';
import {
  assertOptionalTenantScope,
  runInOptionalTenant,
} from '../utils/optional-tenant.js';
import { sha256Hex } from '../utils/sha256.js';
import {
  buildStudioPromptSignature,
  detectCrossSplitPromptConflict,
  MAX_STUDIO_FULL_TEXT_LENGTH,
  normalizeStudioRedactions,
  STUDIO_DATASET_SPLITS,
  type StudioDatasetSplit,
  type StudioRedactionKind,
  StudioValidationError,
  validateStudioBoundedText,
  validateStudioIdentifier,
  validateStudioIsoInstant,
  validateStudioSha256Digest,
} from '../utils/studio-contract.js';
import { QUICK_CHECK_EVALUATION_METRIC } from './quick-check-service.js';
import {
  type ModelGapNomination,
  PERSONA_FEEDBACK_SOURCE_TYPE,
  registerModelGapNominationSink,
} from './triage-service.js';

/** Scope key in `SmrterWatermark` storing permanent source tombstones. */
export const EVIDENCE_TOMBSTONE_SCOPE = 'evidence-tombstone';

/** Scope key in `SmrterWatermark` storing permanent `(projectId, sourceGroup) -> split` locks. */
export const EVIDENCE_SPLIT_LOCK_SCOPE = 'evidence-split-lock';

/** Canonical `ScopedReference.sourceType` for audited AI call transcripts. */
export const AI_TRANSCRIPT_SOURCE_TYPE =
  '@happyvertical/smrt-core:AiTranscript';

/** Canonical `ScopedReference.sourceType` for `_smrt_ai_evaluations` rows. */
export const AI_EVALUATION_SOURCE_TYPE =
  '@happyvertical/smrt-core:AiEvaluation';

/** Default maximum happy-path repeats per `(split, clusterHash)` bucket. */
export const DEFAULT_MAX_CLUSTER_CASES = 3;

/** Structured error codes emitted by {@link EvidenceValidationError}. */
export type EvidenceRejectionCode =
  | 'SELF_DECISION_FORBIDDEN'
  | 'UNVERIFIED_OUTPUT'
  | 'MISSING_PROVENANCE'
  | 'SOURCE_TOMBSTONED'
  | 'TRUNCATED_TRANSCRIPT'
  | 'SENSITIVE_DISCLOSURE'
  | 'SPLIT_LOCK_CONFLICT'
  | 'CROSS_SPLIT_EXACT_DUPLICATE'
  | 'CROSS_SPLIT_SHORT_EDIT_DUPLICATE'
  | 'CROSS_SPLIT_NEAR_DUPLICATE'
  | 'CLUSTER_CAP_EXCEEDED'
  | 'INVALID_EVIDENCE_PAYLOAD';

/**
 * Thrown when a nominated or reviewed case violates provenance, verification,
 * redaction, split-locking, cross-split isolation, or cluster-cap invariants.
 */
export class EvidenceValidationError extends SmrtError {
  /** Machine-readable rejection classification. */
  readonly rejectionCode: EvidenceRejectionCode;

  /** Create an evidence validation rejection error. */
  constructor(
    rejectionCode: EvidenceRejectionCode,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message, rejectionCode, 'validation', details);
    this.name = 'EvidenceValidationError';
    this.rejectionCode = rejectionCode;
  }
}

/**
 * Thrown when `reviewCase()` encounters a stale `expectedRevision` CAS value.
 */
export class EvidenceRevisionConflictError extends SmrtError {
  /** Create a CAS revision conflict error. */
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, 'EVIDENCE_REVISION_CONFLICT', 'validation', details);
    this.name = 'EvidenceRevisionConflictError';
  }
}

/** Event payload emitted whenever `tombstoneSource()` dirties published dataset revisions. */
export interface DirtyDatasetRevisionsEvent {
  tenantId: string | null;
  sourceType: string;
  sourceId: string;
  tombstonedCaseIds: string[];
  dirtyRevisionIds: string[];
  dirtyRevisions: SmrterDatasetRevision[];
  reason: string;
  pageSize?: number;
}

/** Callback invoked when published dataset revisions become invalidated by source erasure. */
export type DirtyDatasetRevisionSink = (
  event: DirtyDatasetRevisionsEvent,
) => void | Promise<void>;

const globalDirtyRevisionSinks = new Set<DirtyDatasetRevisionSink>();

/**
 * Register a global listener notified whenever `tombstoneSource()` marks
 * `SmrterDatasetRevision`s `needsCleanRebuild = true` (used by Slice 4's
 * `LearningTrack` invalidation).
 */
export function registerDirtyDatasetRevisionSink(
  sink: DirtyDatasetRevisionSink,
): () => void {
  if (typeof sink !== 'function') {
    throw new TypeError(
      'registerDirtyDatasetRevisionSink requires a function.',
    );
  }
  globalDirtyRevisionSinks.add(sink);
  return () => {
    globalDirtyRevisionSinks.delete(sink);
  };
}

/** Clear all global dirty-revision listeners (primarily for test isolation). */
export function clearDirtyDatasetRevisionSinks(): void {
  globalDirtyRevisionSinks.clear();
}

/** Configuration options for {@link EvidenceEngine}. */
export interface EvidenceEngineOptions {
  /** Default actor string recorded in `listAiTranscripts` audit entries. */
  defaultAuditActor?: string;
  /** Optional audit writer passed through to `listAiTranscripts`. */
  audit?: AuditWriter;
  /** Maximum happy-path repeats per `(split, clusterHash)` (default `3`). */
  maxClusterCases?: number;
  /**
   * Whether human-corrected contrast pairs (`rejectedOutput` non-empty) and
   * held-out regressions (`isRegressionHoldout: true`) bypass `maxClusterCases`
   * (default `true`).
   */
  allowCorrectedClusterOverride?: boolean;
  /**
   * Deterministic split bucket thresholds (`[trainPct, trainPlusDevPct]`,
   * default `[70, 85]` -> 70% train / 15% development / 15% test).
   */
  splitThresholds?: readonly [number, number];
  /** Live source access resolver consulted during `reviewCase()`. */
  referenceResolver?: ScopedReferenceResolverInput;
  /** Instance-level callback notified when `tombstoneSource()` invalidates revisions. */
  onDirtyDatasetRevisions?: DirtyDatasetRevisionSink;
  /** Page size used when exhaustively sweeping cases, revisions, and tracks on `tombstoneSource()`. */
  tombstonePageSize?: number;
  /** Injectable clock for deterministic review, split-lock, and tombstone timestamps. */
  now?: () => Date;
}

/** Input to {@link EvidenceEngine.nominateCase}. */
export interface NominateCuratedCaseInput {
  tenantId: string | null;
  projectId: string;
  trackKey?: string;
  sourceGroup: string;
  /** Optional explicit split for a *new* `sourceGroup`; conflicts on locked groups throw. */
  split?: StudioDatasetSplit;
  prompt: string;
  chosenOutput: string;
  rejectedOutput?: string;
  fixtureId?: string;
  fixtureVersion?: string;
  schemaFingerprint?: string;
  templateHash?: string;
  promptKey?: string;
  clusterHash?: string;
  sourceType: string;
  sourceId: string;
  lineageRefs?: readonly ScopedReference[];
  redactions?: readonly StudioRedactionKind[];
  verificationKind: SmrterVerificationKind;
  /** Evaluator or actor proving verification (`'self'` / `'autonomous'` / `'model'` rejected). */
  verifier?: string;
  /** Explicit flag from upstream signal; `true` is strictly rejected! */
  selfDecision?: boolean;
  /** Mark as append-only held-out regression (locks new `sourceGroup`s to `'test'`). */
  isRegressionHoldout?: boolean;
  /** Override `maxClusterCases` for this nomination when permitted. */
  allowClusterOverride?: boolean;
  /** Optional idempotency key preventing duplicate rows on retries. */
  requestKey?: string;
  sourceLabel?: string;
  license?: string;
  sourceDigest?: string;
}

/** Result of {@link EvidenceEngine.nominateCase}. */
export interface NominateCuratedCaseResult {
  curatedCase: SmrterCuratedCase;
  created: boolean;
}

/** Input to {@link EvidenceEngine.reviewCase}. */
export interface ReviewCuratedCaseInput {
  principal: SmrterActorInput;
  viewer?: ReferenceViewer;
  tenantId: string | null;
  caseId: string;
  expectedRevision: number;
  decision?: 'approve' | 'reject';
  license?: string;
  sourceLabel?: string;
  sourceDigest?: string;
  redactions?: readonly StudioRedactionKind[];
  reviewedAt?: string;
  prompt?: string;
  chosenOutput?: string;
  rejectedOutput?: string;
  referenceResolver?: ScopedReferenceResolverInput;
}

/** Input to {@link EvidenceEngine.tombstoneSource}. */
export interface TombstoneSourceInput {
  tenantId: string | null;
  sourceType: string;
  sourceId: string;
  requestKey?: string;
  reason?: string;
  /** Optional batch page size override for exhaustive multi-page tombstone sweeps. */
  pageSize?: number;
}

/** Result returned by {@link EvidenceEngine.tombstoneSource}. */
export interface TombstoneSourceResult {
  tombstonedCases: SmrterCuratedCase[];
  tombstonedCaseIds: string[];
  dirtyRevisions: SmrterDatasetRevision[];
  dirtyRevisionIds: string[];
  dirtyTracks?: LearningTrack[];
  dirtyTrackIds?: string[];
}

/** Options when nominating from a confirmed {@link FactSupersessionEvent}. */
export interface NominateFromFactOptions {
  projectId?: string;
  trackKey?: string;
  sourceGroup?: string;
  prompt?: string;
  redactions?: readonly StudioRedactionKind[];
  isRegressionHoldout?: boolean;
  actor?: string;
  audit?: AuditWriter;
  requestKey?: string;
}

/** Input when nominating from an answered Quick Check evaluation. */
export interface NominateFromQuickCheckInput {
  tenantId: string | null;
  projectId: string;
  trackKey?: string;
  sourceGroup?: string;
  callId?: string;
  runId?: string;
  evaluationId?: string;
  /** Human-supplied replacement output when Quick Check verdict was `'wrong'` or `'needs-improvement'`. */
  correctedOutput?: string;
  redactions?: readonly StudioRedactionKind[];
  isRegressionHoldout?: boolean;
  actor?: string;
  audit?: AuditWriter;
  requestKey?: string;
}

/** Domain feedback input (either a `smrt-personas` `Feedback` row or generic verified human judgment). */
export interface DomainFeedbackNominationInput {
  tenantId: string | null;
  projectId: string;
  trackKey?: string;
  sourceGroup?: string;
  feedback?: Feedback;
  sourceType?: string;
  sourceId?: string;
  source?: 'human' | 'autonomous' | string;
  signalType?: string;
  actorId?: string | null;
  correlationId?: string;
  prompt?: string;
  chosenOutput?: string;
  rejectedOutput?: string;
  ratingNeutral?: number;
  redactions?: readonly StudioRedactionKind[];
  isRegressionHoldout?: boolean;
  actor?: string;
  audit?: AuditWriter;
  requestKey?: string;
}

/** Input when nominating a check-verified higher-tier teacher-rescued fallback. */
export interface TeacherFallbackNominationInput {
  tenantId: string | null;
  projectId: string;
  trackKey?: string;
  sourceGroup?: string;
  callId: string;
  /** Optional prior failed lower-tier student call ID to pair as `rejectedOutput`. */
  rejectedCallId?: string;
  rejectedOutput?: string;
  /** Explicit substitution metadata when not already present on usage rows. */
  substitutions?: readonly string[] | Record<string, unknown> | number;
  /** Independent deterministic check proof (e.g. schema/test/verifier pass). */
  independentCheck?: {
    passed: boolean;
    verifier: string;
    evidence?: string;
  };
  selfDecision?: boolean;
  redactions?: readonly StudioRedactionKind[];
  isRegressionHoldout?: boolean;
  actor?: string;
  audit?: AuditWriter;
  requestKey?: string;
}

/** Input to {@link EvidenceEngine.harvestVerifiedEvidence}. */
export interface HarvestVerifiedEvidenceInput {
  tenantId: string | null;
  projectId: string;
  trackKey?: string;
  since?: Date;
  until?: Date;
  limit?: number;
  actor?: string;
  audit?: AuditWriter;
}

/** Summary returned by {@link EvidenceEngine.harvestVerifiedEvidence}. */
export interface HarvestVerifiedEvidenceResult {
  transcriptsInspected: number;
  nominated: SmrterCuratedCase[];
  replayedCount: number;
  rejected: Array<{
    code: string;
    reason: string;
    sourceType?: string;
    sourceId?: string;
  }>;
}

/** Aggregate curated evidence counts for a project (`DailyLogService` / CLI). */
export interface ProjectEvidenceSummary {
  nominated: number;
  reviewed: number;
  rejected: number;
  tombstoned: number;
  heldOut: number;
  revisionsTotal: number;
  revisionsNeedingRebuild: number;
}

interface EvidenceCollections {
  cases: SmrterCuratedCaseCollection;
  revisions: SmrterDatasetRevisionCollection;
  tracks: LearningTrackCollection;
  watermarks: SmrterWatermarkCollection;
  feedback: FeedbackCollection;
}

const SELF_VERIFIER_NAMES = new Set([
  'self',
  'autonomous',
  'auto',
  'model',
  'llm',
  'unverified',
]);

function inOptionalTenant<T>(
  tenantId: string | null,
  work: () => Promise<T>,
): Promise<T> {
  return runInOptionalTenant(tenantId, 'EvidenceEngine', work);
}

const projectNominationQueues = new WeakMap<
  DatabaseInterface,
  Map<string, Promise<void>>
>();

async function withSerializedProjectNomination<T>(
  db: DatabaseInterface,
  tenantId: string | null,
  projectId: string,
  work: () => Promise<T>,
): Promise<T> {
  let byScope = projectNominationQueues.get(db);
  if (!byScope) {
    byScope = new Map();
    projectNominationQueues.set(db, byScope);
  }
  const key = `${tenantId ?? '__global__'}\u0000${projectId}`;
  const prior = byScope.get(key) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prior.then(() => gate);
  byScope.set(key, chained);
  await prior;
  try {
    return await work();
  } finally {
    release();
    if (byScope.get(key) === chained) {
      byScope.delete(key);
    }
  }
}

function splitLockSourceKey(projectId: string, sourceGroup: string): string {
  return sha256Hex(
    JSON.stringify([projectId.trim(), sourceGroup.trim().toLowerCase()]),
  );
}

function tombstoneSourceKey(sourceType: string, sourceId: string): string {
  return sha256Hex(JSON.stringify([sourceType.trim(), sourceId.trim()]));
}

function extractMessageContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object') {
          const rec = part as Record<string, unknown>;
          if (typeof rec.text === 'string') return rec.text;
          if (typeof rec.content === 'string') return rec.content;
        }
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

function extractFromMessagesArray(
  messages: readonly unknown[],
  preferredRoles: readonly string[],
): string {
  const preferred: string[] = [];
  const nonSystem: string[] = [];
  const all: string[] = [];
  for (const entry of messages) {
    if (typeof entry === 'string') {
      if (entry.trim()) {
        preferred.push(entry);
        nonSystem.push(entry);
        all.push(entry);
      }
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const role = typeof rec.role === 'string' ? rec.role.toLowerCase() : '';
    const text = extractMessageContent(rec.content ?? rec.text).trim();
    if (!text) continue;
    all.push(text);
    if (role !== 'system') nonSystem.push(text);
    if (preferredRoles.includes(role)) preferred.push(text);
  }
  if (preferred.length > 0) return preferred.join('\n\n');
  if (nonSystem.length > 0) return nonSystem.join('\n\n');
  return all.join('\n\n');
}

/**
 * Extract normalized `(prompt, response)` strings from an audited
 * {@link AiTranscriptRecord}.
 */
export function extractTranscriptPromptAndResponse(
  transcript: Pick<AiTranscriptRecord, 'request' | 'response' | 'truncated'>,
): { prompt: string; response: string } {
  if (transcript.truncated) {
    throw new EvidenceValidationError(
      'TRUNCATED_TRANSCRIPT',
      'Truncated AI transcripts cannot be harvested into verbatim curated cases.',
    );
  }

  let prompt = '';
  const req = transcript.request;
  if (typeof req === 'string') {
    prompt = req;
  } else if (Array.isArray(req)) {
    prompt = extractFromMessagesArray(req, ['user']);
  } else if (req && typeof req === 'object') {
    const rec = req as Record<string, unknown>;
    if (typeof rec.prompt === 'string') prompt = rec.prompt;
    else if (typeof rec.text === 'string') prompt = rec.text;
    else if (typeof rec.input === 'string') prompt = rec.input;
    else if (Array.isArray(rec.messages)) {
      prompt = extractFromMessagesArray(rec.messages, ['user']);
    }
  }

  let response = '';
  const res = transcript.response;
  if (typeof res === 'string') {
    response = res;
  } else if (Array.isArray(res)) {
    response = extractFromMessagesArray(res, ['assistant']);
  } else if (res && typeof res === 'object') {
    const rec = res as Record<string, unknown>;
    if (typeof rec.text === 'string') response = rec.text;
    else if (typeof rec.content === 'string') response = rec.content;
    else if (typeof rec.output === 'string') response = rec.output;
    else if (
      rec.message &&
      typeof rec.message === 'object' &&
      typeof (rec.message as Record<string, unknown>).content === 'string'
    ) {
      response = (rec.message as Record<string, unknown>).content as string;
    } else if (Array.isArray(rec.messages)) {
      response = extractFromMessagesArray(rec.messages, ['assistant']);
    }
  }

  return { prompt: prompt.trim(), response: response.trim() };
}

function parseEvidenceJson(raw: string | null): Record<string, unknown> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function sanitizeSourceGroupSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._:/-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .slice(0, 120);
  return cleaned || 'default-group';
}

function mapStudioErrorToEvidenceError(error: unknown): never {
  if (error instanceof EvidenceValidationError) throw error;
  if (error instanceof StudioValidationError) {
    const msg = error.message;
    const isDisclosure =
      msg.includes('sensitive material') || msg.includes('redaction');
    throw new EvidenceValidationError(
      isDisclosure ? 'SENSITIVE_DISCLOSURE' : 'INVALID_EVIDENCE_PAYLOAD',
      msg,
    );
  }
  throw error;
}

function hasTierSubstitution(
  transcript: AiTranscriptWithUsage,
  explicit?: TeacherFallbackNominationInput['substitutions'],
): boolean {
  if (Array.isArray(explicit) && explicit.length > 0) return true;
  if (typeof explicit === 'number' && explicit > 0) return true;
  if (
    explicit &&
    typeof explicit === 'object' &&
    !Array.isArray(explicit) &&
    Object.keys(explicit).length > 0
  ) {
    return true;
  }
  return transcript.usage.some(
    (u) =>
      Boolean(
        u.tierRequested && u.tierResolved && u.tierRequested !== u.tierResolved,
      ) || transcript.usage.length > 1,
  );
}

function isSelfOrUnverifiedEvaluator(
  evaluatorRaw: string | null | undefined,
  modelNameRaw?: string | null,
): boolean {
  const evaluator = (evaluatorRaw ?? '').trim().toLowerCase();
  if (!evaluator) return true;
  if (SELF_VERIFIER_NAMES.has(evaluator)) return true;
  const modelName = (modelNameRaw ?? '').trim().toLowerCase();
  if (modelName && evaluator === modelName) return true;
  if (evaluator.startsWith('grader:')) {
    const graderName = evaluator.slice('grader:'.length).split('@')[0] ?? '';
    if (
      !graderName ||
      SELF_VERIFIER_NAMES.has(graderName) ||
      (modelName && graderName === modelName)
    ) {
      return true;
    }
  }
  return false;
}

function findIndependentPassingEvaluation(
  transcript: AiTranscriptWithUsage,
): AiEvaluationRecord | null {
  for (const evaluation of transcript.evaluations) {
    if (isSelfOrUnverifiedEvaluator(evaluation.evaluator, transcript.model)) {
      continue;
    }
    const label = (evaluation.label ?? '').trim().toLowerCase();
    const positiveLabel =
      label === 'passed' ||
      label === 'pass' ||
      label === 'good' ||
      label === 'verified';
    const positiveValue =
      (typeof evaluation.value === 'number' && evaluation.value >= 1) ||
      evaluation.value === true;
    if (positiveLabel || positiveValue) {
      return evaluation;
    }
  }
  return null;
}

/**
 * Curated evidence harvester, near-duplicate isolator, permissioned review gate,
 * and source-erasure tombstone coordinator (#6564).
 */
export class EvidenceEngine {
  private readonly now: () => Date;

  private constructor(
    private readonly db: SmrterCuratedCaseCollection['db'],
    private readonly collections: EvidenceCollections,
    private readonly options: EvidenceEngineOptions,
  ) {
    this.now = options.now ?? (() => new Date());
  }

  /** Create an {@link EvidenceEngine} bound to `classOptions.db`. */
  static async create(
    classOptions: SmrtClassOptions,
    options: EvidenceEngineOptions = {},
  ): Promise<EvidenceEngine> {
    const cases = await SmrterCuratedCaseCollection.create(classOptions);
    const db = cases.db;
    const shared = { ...classOptions, db };
    return new EvidenceEngine(
      db,
      {
        cases,
        revisions: await SmrterDatasetRevisionCollection.create(shared),
        tracks: await LearningTrackCollection.create(shared),
        watermarks: await SmrterWatermarkCollection.create(shared),
        feedback: await FeedbackCollection.create(shared),
      },
      options,
    );
  }

  /**
   * Deterministically compute a split (`train | development | test`) for a
   * brand-new `sourceGroup` using `sha256Hex`.
   */
  computeDeterministicSplit(
    tenantId: string | null,
    projectId: string,
    sourceGroup: string,
  ): StudioDatasetSplit {
    const [trainCut, devCut] = this.options.splitThresholds ?? [70, 85];
    const hash = sha256Hex(
      JSON.stringify([
        tenantId ?? 'global',
        projectId.trim(),
        sourceGroup.trim().toLowerCase(),
      ]),
    );
    const bucket = Number.parseInt(hash.slice(0, 8), 16) % 100;
    if (bucket < trainCut) return 'train';
    if (bucket < devCut) return 'development';
    return 'test';
  }

  /**
   * Nominate a verified `(prompt, chosenOutput, rejectedOutput?)` candidate or
   * held-out regression case, enforcing provenance, redaction, permanent
   * `sourceGroup -> split` locking, cross-split near-duplicate isolation, and
   * same-split happy-path cluster caps.
   */
  async nominateCase(
    input: NominateCuratedCaseInput,
  ): Promise<NominateCuratedCaseResult> {
    const tenantId = input.tenantId === null ? null : input.tenantId.trim();
    if (input.tenantId !== null && !tenantId) {
      throw new TypeError(
        'nominateCase requires a non-empty tenantId or explicit null.',
      );
    }
    assertOptionalTenantScope(tenantId, 'EvidenceEngine.nominateCase');
    const projectId = input.projectId.trim();
    if (!projectId) {
      throw new EvidenceValidationError(
        'INVALID_EVIDENCE_PAYLOAD',
        'nominateCase requires a non-empty projectId.',
      );
    }

    return withSerializedProjectNomination(this.db, tenantId, projectId, () =>
      this.nominateCaseSerialized(input, tenantId, projectId),
    );
  }

  private async resolveAndLockCanonicalSplit(input: {
    tenantId: string | null;
    projectId: string;
    sourceGroup: string;
    requestedSplit?: StudioDatasetSplit;
    isRegressionHoldout: boolean;
  }): Promise<StudioDatasetSplit> {
    const {
      tenantId,
      projectId,
      sourceGroup,
      requestedSplit,
      isRegressionHoldout,
    } = input;

    if (
      requestedSplit !== undefined &&
      !(STUDIO_DATASET_SPLITS as readonly string[]).includes(requestedSplit)
    ) {
      throw new EvidenceValidationError(
        'INVALID_EVIDENCE_PAYLOAD',
        `Invalid split "${String(requestedSplit)}".`,
      );
    }

    const lockKey = splitLockSourceKey(projectId, sourceGroup);
    const lockCursor = await this.collections.watermarks.findCursor(
      tenantId,
      EVIDENCE_SPLIT_LOCK_SCOPE,
      lockKey,
    );
    let lockedSplit: StudioDatasetSplit | undefined;
    if (
      lockCursor?.cursorId &&
      (STUDIO_DATASET_SPLITS as readonly string[]).includes(lockCursor.cursorId)
    ) {
      lockedSplit = lockCursor.cursorId as StudioDatasetSplit;
    }

    if (!lockedSplit) {
      const priorGroupRows = await this.collections.cases.listBySourceGroup(
        tenantId,
        projectId,
        sourceGroup,
      );
      if (priorGroupRows.length > 0) {
        lockedSplit = priorGroupRows[0]!.split;
      }
    }

    if (!lockedSplit) {
      const desiredSplit: StudioDatasetSplit = isRegressionHoldout
        ? 'test'
        : (requestedSplit ??
          this.computeDeterministicSplit(tenantId, projectId, sourceGroup));

      if (typeof this.db.transaction === 'function') {
        const claimed = await runOnce<{ split: StudioDatasetSplit }>(
          {
            db: this.db,
            tenantId: tenantId === null ? '__global__' : `tenant:${tenantId}`,
            actor: 'smrter.evidence.split-lock',
            token: `${projectId}\u0000${sourceGroup}`,
            content: { projectId, sourceGroup },
          },
          async () => ({ split: desiredSplit }),
        );
        lockedSplit = claimed.split;
      } else {
        lockedSplit = desiredSplit;
      }

      await this.collections.watermarks.advanceCursor({
        tenantId,
        scopeKey: EVIDENCE_SPLIT_LOCK_SCOPE,
        sourceName: lockKey,
        projectId,
        cursorTimestamp: this.now().toISOString(),
        cursorId: lockedSplit,
        processedDelta: 1,
        metadata: {
          projectId,
          sourceGroup,
          split: lockedSplit,
        },
      });
    }

    if (requestedSplit !== undefined && requestedSplit !== lockedSplit) {
      throw new EvidenceValidationError(
        'SPLIT_LOCK_CONFLICT',
        `sourceGroup "${sourceGroup}" is permanently locked to split "${lockedSplit}" and cannot be assigned to "${requestedSplit}".`,
        {
          sourceGroup,
          lockedSplit,
          requestedSplit,
        },
      );
    }
    if (isRegressionHoldout && lockedSplit !== 'test') {
      throw new EvidenceValidationError(
        'SPLIT_LOCK_CONFLICT',
        `sourceGroup "${sourceGroup}" is permanently locked to "${lockedSplit}" and cannot hold a "test" regression holdout.`,
        { sourceGroup, lockedSplit },
      );
    }

    return lockedSplit;
  }

  private async nominateCaseSerialized(
    input: NominateCuratedCaseInput,
    tenantId: string | null,
    projectId: string,
  ): Promise<NominateCuratedCaseResult> {
    // 1. Hard rejection of autonomous self-decisions & unverified outputs.
    if (input.selfDecision === true) {
      throw new EvidenceValidationError(
        'SELF_DECISION_FORBIDDEN',
        'Autonomous model self-decisions (selfDecision: true) cannot be captured as curated ground truth.',
      );
    }
    if (
      !(SMRTER_VERIFICATION_KINDS as readonly string[]).includes(
        input.verificationKind,
      )
    ) {
      throw new EvidenceValidationError(
        'UNVERIFIED_OUTPUT',
        `Curated cases require human or independent-check verification (received "${String(input.verificationKind)}").`,
      );
    }
    if (input.verifier !== undefined) {
      const cleanVerifier = input.verifier.trim().toLowerCase();
      if (!cleanVerifier || SELF_VERIFIER_NAMES.has(cleanVerifier)) {
        throw new EvidenceValidationError(
          'UNVERIFIED_OUTPUT',
          `Verifier "${input.verifier}" is not an independent or human verification source.`,
        );
      }
    }

    // 2. Provenance requirement.
    const sourceType = (input.sourceType ?? '').trim();
    const sourceId = (input.sourceId ?? '').trim();
    if (!sourceType || !sourceId) {
      throw new EvidenceValidationError(
        'MISSING_PROVENANCE',
        'Curated cases require non-empty sourceType and sourceId provenance.',
      );
    }

    const lineageRefs = deduplicateScopedReferences([
      { sourceType, sourceId, revision: 1 },
      ...(input.lineageRefs ?? []),
    ]);

    // 3. Tombstone recapture check (both primary source and any lineage source).
    for (const ref of lineageRefs) {
      if (
        await this.isSourceTombstoned(tenantId, ref.sourceType, ref.sourceId)
      ) {
        throw new EvidenceValidationError(
          'SOURCE_TOMBSTONED',
          `Source ${ref.sourceType}:${ref.sourceId} was erased/tombstoned and cannot be recaptured.`,
          { sourceType: ref.sourceType, sourceId: ref.sourceId },
        );
      }
    }

    // 4. Request-key replay idempotency (checked after tombstone guard).
    const requestKey = (input.requestKey ?? '').trim();
    if (requestKey) {
      const existingByKey = await this.collections.cases.findByRequestKey(
        tenantId,
        projectId,
        requestKey,
      );
      if (existingByKey) {
        if (existingByKey.status === 'tombstoned') {
          throw new EvidenceValidationError(
            'SOURCE_TOMBSTONED',
            `Case for requestKey "${requestKey}" was tombstoned and cannot be recaptured.`,
          );
        }
        return { curatedCase: existingByKey, created: false };
      }
    }

    // 5. Studio identifier, text normalization, sensitive disclosure & redaction marker checks.
    let sourceGroup = '';
    let fixtureId = 'smrter-curated';
    let fixtureVersion = '1';
    let redactions: StudioRedactionKind[] = [];
    let prompt = '';
    let chosenOutput = '';
    let rejectedOutput = '';
    let sourceLabel = '';
    let license = '';
    let sourceDigest = '';

    try {
      sourceGroup = validateStudioIdentifier(
        input.sourceGroup,
        'Case source group',
      ).toLowerCase();
      fixtureId = validateStudioIdentifier(
        input.fixtureId ?? 'smrter-curated',
        'Case fixture ID',
      );
      fixtureVersion = validateStudioIdentifier(
        input.fixtureVersion ?? '1',
        'Case fixture version',
      );
      redactions = normalizeStudioRedactions(
        input.redactions ?? [],
        'Case redactions',
      );
      const declaredRedactions = new Set<StudioRedactionKind>(redactions);
      prompt = validateStudioBoundedText(
        input.prompt,
        'Case prompt',
        MAX_STUDIO_FULL_TEXT_LENGTH,
        { declaredRedactions },
      ).text;
      chosenOutput = validateStudioBoundedText(
        input.chosenOutput,
        'Case chosenOutput',
        MAX_STUDIO_FULL_TEXT_LENGTH,
        { declaredRedactions },
      ).text;
      if (input.rejectedOutput !== undefined && input.rejectedOutput.trim()) {
        rejectedOutput = validateStudioBoundedText(
          input.rejectedOutput,
          'Case rejectedOutput',
          MAX_STUDIO_FULL_TEXT_LENGTH,
          { allowEmpty: true, declaredRedactions },
        ).text;
      }
      if (input.sourceLabel !== undefined && input.sourceLabel.trim()) {
        sourceLabel = validateStudioBoundedText(
          input.sourceLabel,
          'Case source',
          240,
          { declaredRedactions },
        ).text;
      }
      if (input.license !== undefined && input.license.trim()) {
        license = validateStudioBoundedText(
          input.license,
          'Case license',
          160,
          {
            declaredRedactions,
          },
        ).text;
      }
      if (input.sourceDigest !== undefined && input.sourceDigest.trim()) {
        sourceDigest = validateStudioSha256Digest(
          input.sourceDigest.trim(),
          'Case source digest',
        );
      }
    } catch (error) {
      mapStudioErrorToEvidenceError(error);
    }

    if (rejectedOutput && rejectedOutput === chosenOutput) {
      throw new EvidenceValidationError(
        'INVALID_EVIDENCE_PAYLOAD',
        'chosenOutput and rejectedOutput must differ when rejectedOutput is provided.',
      );
    }

    let candidateSignature: ReturnType<typeof buildStudioPromptSignature>;
    try {
      candidateSignature = buildStudioPromptSignature(prompt, 'Case prompt');
    } catch (error) {
      mapStudioErrorToEvidenceError(error);
    }

    const isRegressionHoldout = input.isRegressionHoldout === true;
    if (
      isRegressionHoldout &&
      input.split !== undefined &&
      input.split !== 'test'
    ) {
      throw new EvidenceValidationError(
        'SPLIT_LOCK_CONFLICT',
        `Held-out regression cases must reside in the "test" split (received "${input.split}").`,
      );
    }

    // 6. Permanent atomic `sourceGroup -> split` locking across ALL tracks, revisions, and tombstoned rows.
    const assignedSplit = await this.resolveAndLockCanonicalSplit({
      tenantId,
      projectId,
      sourceGroup,
      requestedSplit: input.split,
      isRegressionHoldout,
    });

    // 7. Cross-split near-duplicate isolation & same-split cluster cap against active corpus.
    const trackKey = (input.trackKey ?? '').trim();
    const promptKey = (input.promptKey ?? '').trim();
    const templateHash = (input.templateHash ?? '').trim();
    const schemaFingerprint = (input.schemaFingerprint ?? '').trim();
    const clusterHash =
      (input.clusterHash ?? '').trim() ||
      this.computeClusterHash({
        promptKey,
        templateHash,
        schemaFingerprint,
        exactPrompt: candidateSignature.exact,
      });

    const projectCorpus = await this.collections.cases.listAllForProject(
      tenantId,
      projectId,
      { status: 'all' },
    );
    const activeCorpus = projectCorpus.filter(
      (row) => row.status !== 'tombstoned' && row.status !== 'rejected',
    );

    let sameSplitClusterCount = 0;
    for (const existing of activeCorpus) {
      if (existing.split !== assignedSplit) {
        if (!existing.prompt.trim()) continue;
        const otherSig = buildStudioPromptSignature(existing.prompt);
        const conflict = detectCrossSplitPromptConflict(
          candidateSignature,
          otherSig,
        );
        if (conflict === 'exact-duplicate') {
          throw new EvidenceValidationError(
            'CROSS_SPLIT_EXACT_DUPLICATE',
            `Prompt duplicates existing ${existing.split}-split case "${String(existing.id)}" across splits.`,
            {
              conflictingCaseId: existing.id,
              conflictingSplit: existing.split,
            },
          );
        }
        if (conflict === 'short-edit-near-duplicate') {
          throw new EvidenceValidationError(
            'CROSS_SPLIT_SHORT_EDIT_DUPLICATE',
            `Short prompt is within 1 edit of existing ${existing.split}-split case "${String(existing.id)}".`,
            {
              conflictingCaseId: existing.id,
              conflictingSplit: existing.split,
            },
          );
        }
        if (conflict === 'dice-near-duplicate') {
          throw new EvidenceValidationError(
            'CROSS_SPLIT_NEAR_DUPLICATE',
            `Prompt exceeds 0.8 token-multiset Dice similarity with existing ${existing.split}-split case "${String(existing.id)}".`,
            {
              conflictingCaseId: existing.id,
              conflictingSplit: existing.split,
            },
          );
        }
      } else if (
        existing.clusterHash === clusterHash &&
        (!trackKey || !existing.trackKey || existing.trackKey === trackKey)
      ) {
        sameSplitClusterCount += 1;
      }
    }

    const maxClusterCases = Math.max(
      1,
      Math.floor(this.options.maxClusterCases ?? DEFAULT_MAX_CLUSTER_CASES),
    );
    const allowCorrectedOverride =
      this.options.allowCorrectedClusterOverride !== false;
    const isCorrectedOrRegression =
      isRegressionHoldout ||
      (rejectedOutput.length > 0 && input.verificationKind === 'human');
    const bypassClusterCap =
      input.allowClusterOverride === true ||
      (allowCorrectedOverride && isCorrectedOrRegression);

    if (!bypassClusterCap && sameSplitClusterCount >= maxClusterCases) {
      throw new EvidenceValidationError(
        'CLUSTER_CAP_EXCEEDED',
        `Cluster "${clusterHash.slice(0, 12)}" in split "${assignedSplit}" already reached maxClusterCases (${maxClusterCases}).`,
        {
          clusterHash,
          split: assignedSplit,
          maxClusterCases,
          existingCount: sameSplitClusterCount,
        },
      );
    }

    return inOptionalTenant(tenantId, async () => {
      const created = await this.collections.cases.create({
        tenantId,
        projectId,
        trackKey,
        sourceGroup,
        split: assignedSplit,
        splitLocked: true,
        prompt,
        chosenOutput,
        rejectedOutput,
        fixtureId,
        fixtureVersion,
        schemaFingerprint,
        templateHash,
        promptKey,
        clusterHash,
        sourceType,
        sourceId,
        lineageRefsJson: JSON.stringify(lineageRefs),
        redactionsJson: JSON.stringify(redactions),
        verificationKind: input.verificationKind,
        selfDecision: false,
        isRegressionHoldout,
        status: 'nominated',
        license,
        sourceLabel,
        sourceDigest,
        revision: 1,
        requestKey,
      });
      await created.save();
      return { curatedCase: created, created: true };
    });
  }

  /**
   * Nominate a curated contrast/regression case from a confirmed
   * `supersedeFactWithProvenance()` {@link FactSupersessionEvent}.
   */
  async nominateFromFactSupersession(
    event: FactSupersessionEvent,
    options: NominateFromFactOptions = {},
  ): Promise<NominateCuratedCaseResult> {
    const projectId = (options.projectId ?? event.projectId ?? '').trim();
    if (!projectId) {
      throw new EvidenceValidationError(
        'INVALID_EVIDENCE_PAYLOAD',
        'nominateFromFactSupersession requires projectId on the event or options.',
      );
    }

    let prompt = (options.prompt ?? '').trim();
    let promptKey = '';
    let templateHash = '';
    const extraRefs: ScopedReference[] = [...event.references];

    if (!prompt && (event.callId || event.runId)) {
      const transcript = await this.readSingleAuditedTranscript({
        tenantId: event.tenantId,
        callId: event.callId,
        runId: event.runId,
        actor: options.actor,
        audit: options.audit,
        reason: `smrter:fact-supersession:${event.successorFactId}`,
      });
      if (transcript) {
        const extracted = extractTranscriptPromptAndResponse(transcript);
        prompt = extracted.prompt;
        promptKey = transcript.promptKey ?? '';
        templateHash = transcript.templateHash ?? '';
        extraRefs.push({
          sourceType: AI_TRANSCRIPT_SOURCE_TYPE,
          sourceId: transcript.id,
          revision: 1,
        });
      }
    }

    if (!prompt && event.reason?.trim()) {
      prompt = event.reason.trim();
    }
    if (!prompt) {
      throw new EvidenceValidationError(
        'INVALID_EVIDENCE_PAYLOAD',
        'Fact supersession nomination requires a prompt (from options.prompt, an audited callId/runId transcript, or event.reason).',
      );
    }

    const sourceGroup = sanitizeSourceGroupSlug(
      options.sourceGroup ?? `fact-${event.predecessorFactId}`,
    );

    return this.nominateCase({
      tenantId: event.tenantId,
      projectId,
      trackKey: options.trackKey,
      sourceGroup,
      prompt,
      chosenOutput: event.successorText,
      rejectedOutput:
        event.predecessorText.trim() !== event.successorText.trim()
          ? event.predecessorText
          : '',
      promptKey,
      templateHash,
      sourceType: FACT_SCOPED_SOURCE_TYPE,
      sourceId: event.successorFactId,
      lineageRefs: extraRefs,
      redactions: options.redactions,
      verificationKind: 'human',
      verifier: event.actorId ?? 'fact-reviewer',
      selfDecision: false,
      isRegressionHoldout: options.isRegressionHoldout ?? false,
      requestKey:
        options.requestKey ??
        `fact:${event.predecessorFactId}->${event.successorFactId}`,
    });
  }

  /**
   * Nominate a curated case from an answered Quick Check (`metric: 'quick_check'`)
   * by reading the target call/run transcript through audited `listAiTranscripts`.
   */
  async nominateFromQuickCheck(
    input: NominateFromQuickCheckInput,
  ): Promise<NominateCuratedCaseResult> {
    if (!input.callId && !input.runId) {
      throw new EvidenceValidationError(
        'MISSING_PROVENANCE',
        'nominateFromQuickCheck requires callId or runId.',
      );
    }

    const transcript = await this.readSingleAuditedTranscript({
      tenantId: input.tenantId,
      callId: input.callId,
      runId: input.runId,
      actor: input.actor,
      audit: input.audit,
      reason: `smrter:quick-check:${input.callId ?? input.runId}`,
    });
    if (!transcript) {
      throw new EvidenceValidationError(
        'MISSING_PROVENANCE',
        `No audited transcript found for Quick Check target (${input.callId ?? input.runId}).`,
      );
    }

    const evaluation = transcript.evaluations.find((ev) => {
      if (input.evaluationId && ev.id !== input.evaluationId) return false;
      return ev.metric === QUICK_CHECK_EVALUATION_METRIC;
    });
    if (!evaluation) {
      throw new EvidenceValidationError(
        'UNVERIFIED_OUTPUT',
        `No "${QUICK_CHECK_EVALUATION_METRIC}" human evaluation found on transcript "${transcript.id}".`,
      );
    }
    const evaluator = (evaluation.evaluator ?? '').trim().toLowerCase();
    if (!evaluator || SELF_VERIFIER_NAMES.has(evaluator)) {
      throw new EvidenceValidationError(
        'UNVERIFIED_OUTPUT',
        'Quick Check evaluation must carry a human evaluator.',
      );
    }

    const { prompt, response } = extractTranscriptPromptAndResponse(transcript);
    const evidenceObj = parseEvidenceJson(evaluation.evidence);
    const corrected =
      input.correctedOutput?.trim() ||
      (typeof evidenceObj.correctedOutput === 'string'
        ? evidenceObj.correctedOutput.trim()
        : '');

    let chosenOutput = '';
    let rejectedOutput = '';
    const isGoodScore =
      (typeof evaluation.value === 'number' && evaluation.value >= 1) ||
      evaluation.value === true;
    if (evaluation.label === 'good' && isGoodScore) {
      chosenOutput = response;
    } else if (corrected) {
      chosenOutput = corrected;
      rejectedOutput = response;
    } else {
      throw new EvidenceValidationError(
        'UNVERIFIED_OUTPUT',
        `Quick Check verdict "${String(evaluation.label)}" requires correctedOutput to form a verified chosenOutput.`,
      );
    }

    const sourceGroup = sanitizeSourceGroupSlug(
      input.sourceGroup ?? `call-${transcript.runId ?? transcript.callId}`,
    );

    return this.nominateCase({
      tenantId: input.tenantId,
      projectId: input.projectId,
      trackKey: input.trackKey,
      sourceGroup,
      prompt,
      chosenOutput,
      rejectedOutput,
      promptKey: transcript.promptKey ?? '',
      templateHash: transcript.templateHash ?? '',
      sourceType: AI_EVALUATION_SOURCE_TYPE,
      sourceId: evaluation.id,
      lineageRefs: [
        {
          sourceType: AI_EVALUATION_SOURCE_TYPE,
          sourceId: evaluation.id,
          revision: 1,
        },
        {
          sourceType: AI_TRANSCRIPT_SOURCE_TYPE,
          sourceId: transcript.id,
          revision: 1,
        },
      ],
      redactions: input.redactions,
      verificationKind: 'human',
      verifier: evaluation.evaluator ?? 'human',
      selfDecision: false,
      isRegressionHoldout: input.isRegressionHoldout ?? false,
      requestKey: input.requestKey ?? `quick-check:${evaluation.id}`,
    });
  }

  /**
   * Nominate a curated case from `smrt-personas` `Feedback` or domain human
   * review judgments, correlating transcripts via audited `listAiTranscripts`
   * when `correlationId` names an AI call/run.
   */
  async nominateFromFeedback(
    input: DomainFeedbackNominationInput,
  ): Promise<NominateCuratedCaseResult> {
    const fb = input.feedback;
    const source = fb ? fb.source : (input.source ?? 'human');
    const signalType = fb ? fb.signalType : (input.signalType ?? 'accept');

    if (source !== 'human') {
      throw new EvidenceValidationError(
        'SELF_DECISION_FORBIDDEN',
        `Autonomous feedback signals (source: "${String(source)}") cannot be captured as curated cases.`,
      );
    }
    if (fb && !HUMAN_SIGNAL_TYPES.includes(fb.signalType)) {
      throw new EvidenceValidationError(
        'UNVERIFIED_OUTPUT',
        `Feedback signalType "${fb.signalType}" is not a human judgment type.`,
      );
    }

    const sourceType = input.sourceType?.trim() || PERSONA_FEEDBACK_SOURCE_TYPE;
    const sourceId = (input.sourceId ?? (fb?.id ? String(fb.id) : '')).trim();
    if (!sourceId) {
      throw new EvidenceValidationError(
        'MISSING_PROVENANCE',
        'Feedback nomination requires a persisted feedback/judgment sourceId.',
      );
    }

    const correlationId = (
      input.correlationId ??
      fb?.correlationId ??
      ''
    ).trim();

    let prompt = (input.prompt ?? '').trim();
    let transcriptResponse = '';
    let promptKey = '';
    let templateHash = '';
    const lineageRefs: ScopedReference[] = [
      { sourceType, sourceId, revision: 1 },
    ];

    if (correlationId && (!prompt || !input.chosenOutput)) {
      const transcript = await this.findTranscriptByCallOrRun({
        tenantId: input.tenantId,
        correlationId,
        actor: input.actor,
        audit: input.audit,
        reason: `smrter:feedback:${sourceId}`,
      });
      if (transcript) {
        const extracted = extractTranscriptPromptAndResponse(transcript);
        if (!prompt) prompt = extracted.prompt;
        transcriptResponse = extracted.response;
        promptKey = transcript.promptKey ?? '';
        templateHash = transcript.templateHash ?? '';
        lineageRefs.push({
          sourceType: AI_TRANSCRIPT_SOURCE_TYPE,
          sourceId: transcript.id,
          revision: 1,
        });
      }
    }

    let chosenOutput = (input.chosenOutput ?? '').trim();
    let rejectedOutput = (input.rejectedOutput ?? '').trim();

    if (!chosenOutput) {
      if (signalType === 'correction') {
        const correctionText = fb?.getCorrectionValue()?.trim() ?? '';
        if (!correctionText) {
          throw new EvidenceValidationError(
            'UNVERIFIED_OUTPUT',
            'Correction feedback requires non-empty correction text.',
          );
        }
        chosenOutput = correctionText;
        if (!rejectedOutput && transcriptResponse) {
          rejectedOutput = transcriptResponse;
        }
      } else if (signalType === 'accept') {
        chosenOutput = transcriptResponse;
      } else if (signalType === 'rating' && fb) {
        const outcome = fb.toLearningOutcome({
          ratingNeutral: input.ratingNeutral,
        });
        if (outcome && 'metric' in outcome && outcome.metric > 0) {
          chosenOutput = transcriptResponse;
        }
      }
    }

    if (!prompt || !chosenOutput) {
      throw new EvidenceValidationError(
        'UNVERIFIED_OUTPUT',
        'Feedback nomination could not resolve both verified prompt and chosenOutput.',
      );
    }

    const sourceGroup = sanitizeSourceGroupSlug(
      input.sourceGroup ?? `feedback-${correlationId || sourceId}`,
    );

    return this.nominateCase({
      tenantId: input.tenantId,
      projectId: input.projectId,
      trackKey: input.trackKey,
      sourceGroup,
      prompt,
      chosenOutput,
      rejectedOutput,
      promptKey,
      templateHash,
      sourceType,
      sourceId,
      lineageRefs,
      redactions: input.redactions,
      verificationKind: 'human',
      verifier:
        (input.actorId ?? fb?.actorId ?? 'human-reviewer') || 'human-reviewer',
      selfDecision: false,
      isRegressionHoldout: input.isRegressionHoldout ?? false,
      requestKey: input.requestKey ?? `feedback:${sourceType}:${sourceId}`,
    });
  }

  /**
   * Nominate a curated case from a higher-tier teacher-rescued fallback ONLY
   * when backed by substitution evidence AND an independent passing check or
   * evaluation (`verificationKind: 'independent-check'`).
   */
  async nominateFromTeacherFallback(
    input: TeacherFallbackNominationInput,
  ): Promise<NominateCuratedCaseResult> {
    if (input.selfDecision === true) {
      throw new EvidenceValidationError(
        'SELF_DECISION_FORBIDDEN',
        'Teacher fallback with selfDecision: true cannot be nominated.',
      );
    }
    const callId = input.callId.trim();
    if (!callId) {
      throw new EvidenceValidationError(
        'MISSING_PROVENANCE',
        'nominateFromTeacherFallback requires callId.',
      );
    }

    const transcript = await this.readSingleAuditedTranscript({
      tenantId: input.tenantId,
      callId,
      actor: input.actor,
      audit: input.audit,
      reason: `smrter:teacher-fallback:${callId}`,
    });
    if (!transcript) {
      throw new EvidenceValidationError(
        'MISSING_PROVENANCE',
        `No audited transcript found for teacher fallback callId "${callId}".`,
      );
    }

    if (!hasTierSubstitution(transcript, input.substitutions)) {
      throw new EvidenceValidationError(
        'UNVERIFIED_OUTPUT',
        `Call "${callId}" has no tier-fallback substitution evidence.`,
      );
    }

    let verifier = '';
    const lineageRefs: ScopedReference[] = [
      {
        sourceType: AI_TRANSCRIPT_SOURCE_TYPE,
        sourceId: transcript.id,
        revision: 1,
      },
    ];

    if (input.independentCheck) {
      if (!input.independentCheck.passed) {
        throw new EvidenceValidationError(
          'UNVERIFIED_OUTPUT',
          `Independent check failed for teacher fallback call "${callId}".`,
        );
      }
      const candidateVerifier = input.independentCheck.verifier.trim();
      if (
        !candidateVerifier ||
        SELF_VERIFIER_NAMES.has(candidateVerifier.toLowerCase()) ||
        (transcript.model &&
          candidateVerifier.toLowerCase() === transcript.model.toLowerCase())
      ) {
        throw new EvidenceValidationError(
          'UNVERIFIED_OUTPUT',
          `Teacher fallback verifier "${candidateVerifier}" must be an independent non-self check.`,
        );
      }
      verifier = candidateVerifier;
    } else {
      const evalPass = findIndependentPassingEvaluation(transcript);
      if (!evalPass) {
        throw new EvidenceValidationError(
          'UNVERIFIED_OUTPUT',
          `Teacher fallback call "${callId}" lacks an independent passing evaluation or check.`,
        );
      }
      verifier = evalPass.evaluator ?? 'independent-check';
      lineageRefs.push({
        sourceType: AI_EVALUATION_SOURCE_TYPE,
        sourceId: evalPass.id,
        revision: 1,
      });
    }

    const { prompt, response } = extractTranscriptPromptAndResponse(transcript);
    let rejectedOutput = (input.rejectedOutput ?? '').trim();
    if (!rejectedOutput && input.rejectedCallId?.trim()) {
      const failedStudent = await this.readSingleAuditedTranscript({
        tenantId: input.tenantId,
        callId: input.rejectedCallId.trim(),
        actor: input.actor,
        audit: input.audit,
        reason: `smrter:teacher-fallback-rejected:${input.rejectedCallId.trim()}`,
      });
      if (failedStudent && !failedStudent.truncated) {
        const studentExtracted =
          extractTranscriptPromptAndResponse(failedStudent);
        if (
          studentExtracted.response &&
          studentExtracted.response !== response
        ) {
          rejectedOutput = studentExtracted.response;
          lineageRefs.push({
            sourceType: AI_TRANSCRIPT_SOURCE_TYPE,
            sourceId: failedStudent.id,
            revision: 1,
          });
        }
      }
    }

    const sourceGroup = sanitizeSourceGroupSlug(
      input.sourceGroup ?? `fallback-${transcript.runId ?? transcript.callId}`,
    );

    return this.nominateCase({
      tenantId: input.tenantId,
      projectId: input.projectId,
      trackKey: input.trackKey,
      sourceGroup,
      prompt,
      chosenOutput: response,
      rejectedOutput,
      promptKey: transcript.promptKey ?? '',
      templateHash: transcript.templateHash ?? '',
      sourceType: AI_TRANSCRIPT_SOURCE_TYPE,
      sourceId: transcript.id,
      lineageRefs,
      redactions: input.redactions,
      verificationKind: 'independent-check',
      verifier,
      selfDecision: false,
      isRegressionHoldout: input.isRegressionHoldout ?? false,
      requestKey: input.requestKey ?? `teacher-fallback:${transcript.id}`,
    });
  }

  /**
   * Harvest verified Quick Checks, human `Feedback`, and check-verified teacher
   * fallbacks in `(tenantId, projectId)` prior to 30-day `_smrt_ai_transcripts`
   * pruning via audited `listAiTranscripts`.
   */
  async harvestVerifiedEvidence(
    input: HarvestVerifiedEvidenceInput,
  ): Promise<HarvestVerifiedEvidenceResult> {
    const tenantId = input.tenantId === null ? null : input.tenantId.trim();
    assertOptionalTenantScope(
      tenantId,
      'EvidenceEngine.harvestVerifiedEvidence',
    );
    const projectId = input.projectId.trim();
    const actor =
      input.actor?.trim() ||
      this.options.defaultAuditActor ||
      'smrter-evidence-engine';
    const audit = input.audit ?? this.options.audit;
    const limit = Math.min(Math.max(1, Math.floor(input.limit ?? 100)), 500);

    const transcripts = await listAiTranscripts(this.db, {
      actor,
      reason: `smrter:harvest:${projectId}`,
      tenantId,
      ...(input.since ? { since: input.since } : {}),
      ...(input.until ? { until: input.until } : {}),
      limit,
      ...(audit ? { audit } : {}),
    });

    const nominated: SmrterCuratedCase[] = [];
    let replayedCount = 0;
    const rejected: HarvestVerifiedEvidenceResult['rejected'] = [];

    for (const transcript of transcripts) {
      // (a) Quick Check evaluations on this transcript.
      const quickCheckEvals = transcript.evaluations.filter(
        (ev) => ev.metric === QUICK_CHECK_EVALUATION_METRIC,
      );
      for (const ev of quickCheckEvals) {
        try {
          const res = await this.nominateFromQuickCheck({
            tenantId,
            projectId,
            trackKey: input.trackKey,
            callId: transcript.callId,
            evaluationId: ev.id,
            actor,
            audit,
          });
          if (res.created) nominated.push(res.curatedCase);
          else replayedCount += 1;
        } catch (error) {
          rejected.push({
            code:
              error instanceof EvidenceValidationError
                ? error.rejectionCode
                : 'HARVEST_ERROR',
            reason: error instanceof Error ? error.message : String(error),
            sourceType: AI_EVALUATION_SOURCE_TYPE,
            sourceId: ev.id,
          });
        }
      }

      // (b) Check-verified teacher fallbacks on this transcript.
      if (
        hasTierSubstitution(transcript) &&
        findIndependentPassingEvaluation(transcript)
      ) {
        try {
          const res = await this.nominateFromTeacherFallback({
            tenantId,
            projectId,
            trackKey: input.trackKey,
            callId: transcript.callId,
            actor,
            audit,
          });
          if (res.created) nominated.push(res.curatedCase);
          else replayedCount += 1;
        } catch (error) {
          rejected.push({
            code:
              error instanceof EvidenceValidationError
                ? error.rejectionCode
                : 'HARVEST_ERROR',
            reason: error instanceof Error ? error.message : String(error),
            sourceType: AI_TRANSCRIPT_SOURCE_TYPE,
            sourceId: transcript.id,
          });
        }
      }
    }

    // (c) Human Feedback rows in tenant scope.
    if (tenantId !== null) {
      const feedbackRows = await inOptionalTenant(tenantId, () =>
        this.collections.feedback.list({
          where: { tenantId, source: 'human' },
          limit,
        }),
      );
      for (const fb of feedbackRows) {
        if ((fb.tenantId ?? null) !== tenantId) continue;
        try {
          const res = await this.nominateFromFeedback({
            tenantId,
            projectId,
            trackKey: input.trackKey,
            feedback: fb,
            actor,
            audit,
          });
          if (res.created) nominated.push(res.curatedCase);
          else replayedCount += 1;
        } catch (error) {
          rejected.push({
            code:
              error instanceof EvidenceValidationError
                ? error.rejectionCode
                : 'HARVEST_ERROR',
            reason: error instanceof Error ? error.message : String(error),
            sourceType: PERSONA_FEEDBACK_SOURCE_TYPE,
            sourceId: String(fb.id),
          });
        }
      }
    }

    return {
      transcriptsInspected: transcripts.length,
      nominated,
      replayedCount,
      rejected,
    };
  }

  /**
   * Wire process-level `registerFactNominationSink` and
   * `registerModelGapNominationSink` hooks into this {@link EvidenceEngine},
   * returning a single disposer that unregisters both.
   */
  attachNominationSinks(
    options: {
      defaultProjectId?: string;
      trackKey?: string;
      actor?: string;
      audit?: AuditWriter;
    } = {},
  ): () => void {
    const disposeFacts = registerFactNominationSink(async (event) => {
      const projectId = (
        event.projectId ??
        options.defaultProjectId ??
        ''
      ).trim();
      if (!projectId) return;
      await this.nominateFromFactSupersession(event, {
        projectId,
        trackKey: options.trackKey,
        actor: options.actor,
        audit: options.audit,
      });
    });

    const disposeModelGaps = registerModelGapNominationSink(
      async (nomination: ModelGapNomination) => {
        // Zero-PII smrt-internals nominations never carry tenant transcripts.
        if (nomination.tenantId === null) return;
        const projectId = (
          nomination.projectId ||
          options.defaultProjectId ||
          ''
        ).trim();
        if (!projectId) return;
        for (const callId of nomination.callIds) {
          try {
            await this.nominateFromTeacherFallback({
              tenantId: nomination.tenantId,
              projectId,
              trackKey: options.trackKey,
              callId,
              substitutions:
                nomination.failureCode === 'teacher-rescue' ? 1 : undefined,
              actor: options.actor,
              audit: options.audit,
            });
          } catch {
            // Unverified model-gap calls are skipped safely.
          }
        }
      },
    );

    return () => {
      disposeFacts();
      disposeModelGaps();
    };
  }

  /**
   * Review a nominated case, enforcing `smrter.evidence.review` permission,
   * live viewer read access to contributing sources, `expectedRevision` CAS,
   * and Training Studio v1 redaction/provenance stamping.
   */
  async reviewCase(input: ReviewCuratedCaseInput): Promise<SmrterCuratedCase> {
    const tenantId = input.tenantId === null ? null : input.tenantId.trim();
    assertOptionalTenantScope(tenantId, 'EvidenceEngine.reviewCase');
    const principal = assertSmrterPermission(
      input.principal,
      SMRTER_EVIDENCE_REVIEW_PERMISSION,
      tenantId,
    );

    const existing = await this.collections.cases.findByIdInTenant(
      tenantId,
      input.caseId,
    );
    if (!existing) {
      throw new EvidenceValidationError(
        'INVALID_EVIDENCE_PAYLOAD',
        `Curated case "${input.caseId}" not found in tenant scope.`,
      );
    }
    if (existing.status === 'tombstoned') {
      throw new EvidenceValidationError(
        'SOURCE_TOMBSTONED',
        `Curated case "${input.caseId}" was tombstoned and cannot be reviewed.`,
      );
    }
    if (existing.revision !== input.expectedRevision) {
      throw new EvidenceRevisionConflictError(
        `Curated case "${input.caseId}" revision mismatch: expected ${input.expectedRevision}, found ${existing.revision}.`,
        {
          caseId: input.caseId,
          expectedRevision: input.expectedRevision,
          actualRevision: existing.revision,
        },
      );
    }

    // Live viewer access check against contributing source(s).
    const viewer =
      input.viewer ??
      toReferenceViewer(input.principal, tenantId, existing.projectId);
    await this.assertLiveSourceAccess(
      viewer,
      existing,
      input.referenceResolver ?? this.options.referenceResolver,
    );

    const reviewerId =
      principal.id?.trim() || viewer.principalId.trim() || 'reviewer';
    const decision = input.decision ?? 'approve';
    const reviewedAtRaw = input.reviewedAt ?? this.now().toISOString();
    let reviewedAt = '';
    try {
      reviewedAt = validateStudioIsoInstant(
        reviewedAtRaw,
        'Case review timestamp',
      );
    } catch (error) {
      mapStudioErrorToEvidenceError(error);
    }

    if (decision === 'reject') {
      return inOptionalTenant(tenantId, async () => {
        existing.status = 'rejected';
        existing.reviewer = reviewerId;
        existing.reviewedAt = reviewedAt;
        existing.revision += 1;
        await existing.save();
        return existing;
      });
    }

    let redactions: StudioRedactionKind[] = [];
    let prompt = '';
    let chosenOutput = '';
    let rejectedOutput = '';
    let sourceLabel = '';
    let license = '';
    let reviewer = '';
    let sourceDigest = '';

    try {
      redactions = normalizeStudioRedactions(
        input.redactions ?? existing.getRedactions(),
        'Case redactions',
      );
      const declaredRedactions = new Set<StudioRedactionKind>(redactions);
      prompt = validateStudioBoundedText(
        input.prompt ?? existing.prompt,
        'Case prompt',
        MAX_STUDIO_FULL_TEXT_LENGTH,
        { declaredRedactions },
      ).text;
      chosenOutput = validateStudioBoundedText(
        input.chosenOutput ?? existing.chosenOutput,
        'Case chosenOutput',
        MAX_STUDIO_FULL_TEXT_LENGTH,
        { declaredRedactions },
      ).text;
      const rawRejected = input.rejectedOutput ?? existing.rejectedOutput;
      if (rawRejected.trim()) {
        rejectedOutput = validateStudioBoundedText(
          rawRejected,
          'Case rejectedOutput',
          MAX_STUDIO_FULL_TEXT_LENGTH,
          { allowEmpty: true, declaredRedactions },
        ).text;
      }
      sourceLabel = validateStudioBoundedText(
        input.sourceLabel ?? existing.sourceLabel,
        'Case source',
        240,
        { declaredRedactions },
      ).text;
      license = validateStudioBoundedText(
        input.license ?? existing.license,
        'Case license or consent',
        160,
        { declaredRedactions },
      ).text;
      reviewer = validateStudioBoundedText(reviewerId, 'Case reviewer', 120, {
        declaredRedactions,
      }).text;

      const rawDigest =
        input.sourceDigest?.trim() ||
        existing.sourceDigest.trim() ||
        `sha256:${sha256Hex(
          JSON.stringify([
            existing.sourceType,
            existing.sourceId,
            prompt,
            chosenOutput,
          ]),
        )}`;
      sourceDigest = validateStudioSha256Digest(
        rawDigest,
        'Case source digest',
      );
    } catch (error) {
      mapStudioErrorToEvidenceError(error);
    }

    // Re-check cross-split isolation if reviewer edited the prompt!
    if (prompt !== existing.prompt) {
      let editedSig: ReturnType<typeof buildStudioPromptSignature>;
      try {
        editedSig = buildStudioPromptSignature(prompt, 'Case prompt');
      } catch (error) {
        mapStudioErrorToEvidenceError(error);
      }
      const projectCorpus = await this.collections.cases.listAllForProject(
        tenantId,
        existing.projectId,
        { status: 'all' },
      );
      for (const other of projectCorpus) {
        if (
          String(other.id) === String(existing.id) ||
          other.status === 'tombstoned' ||
          other.status === 'rejected' ||
          other.split === existing.split ||
          !other.prompt.trim()
        ) {
          continue;
        }
        const conflict = detectCrossSplitPromptConflict(
          editedSig,
          buildStudioPromptSignature(other.prompt),
        );
        if (conflict !== null) {
          throw new EvidenceValidationError(
            conflict === 'exact-duplicate'
              ? 'CROSS_SPLIT_EXACT_DUPLICATE'
              : conflict === 'short-edit-near-duplicate'
                ? 'CROSS_SPLIT_SHORT_EDIT_DUPLICATE'
                : 'CROSS_SPLIT_NEAR_DUPLICATE',
            `Edited prompt conflicts across splits with ${other.split}-split case "${String(other.id)}".`,
          );
        }
      }
    }

    return inOptionalTenant(tenantId, async () => {
      existing.prompt = prompt;
      existing.chosenOutput = chosenOutput;
      existing.rejectedOutput = rejectedOutput;
      existing.setRedactions(redactions);
      existing.sourceLabel = sourceLabel;
      existing.license = license;
      existing.reviewer = reviewer;
      existing.reviewedAt = reviewedAt;
      existing.sourceDigest = sourceDigest;
      existing.status = 'reviewed';
      existing.revision += 1;
      await existing.save();
      return existing;
    });
  }

  /**
   * Erase sensitive payloads across every case matching `(tenantId, sourceType, sourceId)`
   * (or citing it in `lineageRefs`), set `status = 'tombstoned'` while retaining
   * `sourceGroup` and `split` locks, record a permanent recapture block, and
   * mark every containing `SmrterDatasetRevision` `needsCleanRebuild = true`.
   */
  async tombstoneSource(
    input: TombstoneSourceInput,
  ): Promise<TombstoneSourceResult> {
    const tenantId = input.tenantId === null ? null : input.tenantId.trim();
    assertOptionalTenantScope(tenantId, 'EvidenceEngine.tombstoneSource');
    const sourceType = input.sourceType.trim();
    const sourceId = input.sourceId.trim();
    if (!sourceType || !sourceId) {
      throw new EvidenceValidationError(
        'MISSING_PROVENANCE',
        'tombstoneSource requires non-empty sourceType and sourceId.',
      );
    }

    const pageSize = input.pageSize ?? this.options.tombstonePageSize;
    const nowIso = this.now().toISOString();
    const reason =
      input.reason?.trim() || `Source tombstoned: ${sourceType}:${sourceId}`;

    // 1. Durable recapture tombstone marker (covers proactive tombstones too).
    await this.collections.watermarks.advanceCursor({
      tenantId,
      scopeKey: EVIDENCE_TOMBSTONE_SCOPE,
      sourceName: tombstoneSourceKey(sourceType, sourceId),
      cursorTimestamp: nowIso,
      cursorId: input.requestKey?.trim() || `${sourceType}:${sourceId}`,
      processedDelta: 1,
      metadata: {
        sourceType,
        sourceId,
        reason,
      },
    });

    // 2. Exhaustively scrub all matching cases across all pages, projects & tracks in this tenant.
    const allTenantCases = await this.collections.cases.listAllInTenant(
      tenantId,
      pageSize !== undefined ? { pageSize } : undefined,
    );
    const matchingCases = allTenantCases.filter((row) => {
      if (row.sourceType === sourceType && row.sourceId === sourceId) {
        return true;
      }
      return row
        .getLineageRefs()
        .some(
          (ref) => ref.sourceType === sourceType && ref.sourceId === sourceId,
        );
    });

    const tombstonedCases: SmrterCuratedCase[] = [];
    const tombstonedCaseIds = new Set<string>();

    await inOptionalTenant(tenantId, async () => {
      for (const row of matchingCases) {
        row.scrubSensitivePayloads();
        if (input.requestKey?.trim()) {
          row.requestKey = input.requestKey.trim();
        }
        row.revision += 1;
        await row.save();
        tombstonedCases.push(row);
        if (row.id) tombstonedCaseIds.add(String(row.id));
      }
    });

    // 3. Exhaustively invalidate all dataset revisions referencing any tombstoned case ID across all pages.
    const dirtyRevisions: SmrterDatasetRevision[] = [];
    const dirtyRevisionIds: string[] = [];

    if (tombstonedCaseIds.size > 0) {
      const allRevisions = await this.collections.revisions.listAllInTenant(
        tenantId,
        pageSize !== undefined ? { pageSize } : undefined,
      );
      await inOptionalTenant(tenantId, async () => {
        for (const rev of allRevisions) {
          const intersects = rev
            .getCaseIds()
            .some((id) => tombstonedCaseIds.has(id));
          if (!intersects) continue;
          rev.needsCleanRebuild = true;
          rev.invalidatedReason = reason;
          await rev.save();
          dirtyRevisions.push(rev);
          if (rev.id) dirtyRevisionIds.push(String(rev.id));
        }
      });
    }

    const dirtyTracks: LearningTrack[] = [];
    const dirtyTrackIds: string[] = [];

    if (dirtyRevisions.length > 0) {
      const event: DirtyDatasetRevisionsEvent = {
        tenantId,
        sourceType,
        sourceId,
        tombstonedCaseIds: [...tombstonedCaseIds],
        dirtyRevisionIds,
        dirtyRevisions,
        reason,
        ...(pageSize !== undefined ? { pageSize } : {}),
      };

      // Directly mark descendant LearningTracks across all pages on this database
      // needsCleanRebuild = true before firing external sinks so invalidation holds
      // even if no LearningTrackService instance is currently mounted in-process (#6565).
      const dirtyIdSet = new Set(dirtyRevisionIds);
      const dirtyDigestSet = new Set<string>();
      const dirtyProjectTrackSet = new Set<string>();
      for (const rev of dirtyRevisions) {
        if (rev.digest) dirtyDigestSet.add(rev.digest);
        if (rev.outerDigest) dirtyDigestSet.add(rev.outerDigest);
        if (rev.projectId && rev.trackKey) {
          dirtyProjectTrackSet.add(`${rev.projectId}\u0000${rev.trackKey}`);
        }
      }
      const allTracks = await this.collections.tracks.listAllInTenant(
        tenantId,
        pageSize !== undefined ? { pageSize } : undefined,
      );
      await inOptionalTenant(tenantId, async () => {
        for (const track of allTracks) {
          const candDigest = track.getQualifiedCandidate()?.dataset.digest;
          const evalDigest = track.getEvaluationEvidence()?.datasetDigest;
          const matchesRev =
            Boolean(track.datasetRevisionId) &&
            dirtyIdSet.has(track.datasetRevisionId);
          const matchesDigest =
            (Boolean(candDigest) && dirtyDigestSet.has(candDigest!)) ||
            (Boolean(evalDigest) && dirtyDigestSet.has(evalDigest!));
          const matchesTrack = dirtyProjectTrackSet.has(
            `${track.projectId}\u0000${track.trackKey}`,
          );
          if (!matchesRev && !matchesDigest && !matchesTrack) continue;
          if (
            !track.needsCleanRebuild ||
            track.status !== 'needs-clean-rebuild'
          ) {
            track.needsCleanRebuild = true;
            track.status = 'needs-clean-rebuild';
            track.revision += 1;
            await track.save();
          }
          dirtyTracks.push(track);
          if (track.id) dirtyTrackIds.push(String(track.id));
        }
      });

      const sinks: DirtyDatasetRevisionSink[] = [
        ...(this.options.onDirtyDatasetRevisions
          ? [this.options.onDirtyDatasetRevisions]
          : []),
        ...globalDirtyRevisionSinks,
      ];
      for (const sink of sinks) {
        try {
          await sink(event);
        } catch {
          // Isolate downstream listener errors so erasure commit never fails.
        }
      }
    }

    return {
      tombstonedCases,
      tombstonedCaseIds: [...tombstonedCaseIds],
      dirtyRevisions,
      dirtyRevisionIds,
      dirtyTracks,
      dirtyTrackIds,
    };
  }

  /** List curated cases for `(tenantId, projectId)`. */
  async listCases(
    tenantId: string | null,
    projectId: string,
    options: ListCuratedCasesOptions = {},
  ): Promise<SmrterCuratedCase[]> {
    return this.collections.cases.listForProject(tenantId, projectId, options);
  }

  /** Compute aggregate curated case & revision health counts for `(tenantId, projectId)`. */
  async summarizeProjectEvidence(
    tenantId: string | null,
    projectId: string,
  ): Promise<ProjectEvidenceSummary> {
    assertOptionalTenantScope(
      tenantId,
      'EvidenceEngine.summarizeProjectEvidence',
    );
    const [cases, revisions] = await Promise.all([
      this.collections.cases.listAllForProject(tenantId, projectId, {
        status: 'all',
      }),
      this.collections.revisions.listAllForProject(tenantId, projectId),
    ]);

    return {
      nominated: cases.filter((c) => c.status === 'nominated').length,
      reviewed: cases.filter((c) => c.status === 'reviewed').length,
      rejected: cases.filter((c) => c.status === 'rejected').length,
      tombstoned: cases.filter((c) => c.status === 'tombstoned').length,
      heldOut: cases.filter(
        (c) =>
          c.isRegressionHoldout &&
          c.status !== 'tombstoned' &&
          c.status !== 'rejected',
      ).length,
      revisionsTotal: revisions.length,
      revisionsNeedingRebuild: revisions.filter((r) => r.needsCleanRebuild)
        .length,
    };
  }

  /** Check whether `(tenantId, sourceType, sourceId)` has been tombstoned. */
  async isSourceTombstoned(
    tenantId: string | null,
    sourceType: string,
    sourceId: string,
  ): Promise<boolean> {
    const watermark = await this.collections.watermarks.findCursor(
      tenantId,
      EVIDENCE_TOMBSTONE_SCOPE,
      tombstoneSourceKey(sourceType, sourceId),
    );
    if (watermark && watermark.processedCount > 0) {
      return true;
    }
    const matching = await this.collections.cases.listBySource(
      tenantId,
      sourceType,
      sourceId,
    );
    return matching.some((row) => row.status === 'tombstoned');
  }

  private computeClusterHash(input: {
    promptKey: string;
    templateHash: string;
    schemaFingerprint: string;
    exactPrompt: string;
  }): string {
    if (input.promptKey || input.templateHash || input.schemaFingerprint) {
      return sha256Hex(
        JSON.stringify([
          input.promptKey,
          input.templateHash,
          input.schemaFingerprint,
        ]),
      );
    }
    return sha256Hex(input.exactPrompt);
  }

  private async readSingleAuditedTranscript(input: {
    tenantId: string | null;
    callId?: string;
    runId?: string;
    actor?: string;
    audit?: AuditWriter;
    reason: string;
  }): Promise<AiTranscriptWithUsage | null> {
    const actor =
      input.actor?.trim() ||
      this.options.defaultAuditActor ||
      'smrter-evidence-engine';
    const audit = input.audit ?? this.options.audit;
    const rows = await listAiTranscripts(this.db, {
      actor,
      reason: input.reason,
      tenantId: input.tenantId,
      ...(input.callId ? { callId: input.callId } : {}),
      ...(input.runId ? { runId: input.runId } : {}),
      limit: 10,
      ...(audit ? { audit } : {}),
    });
    return rows[0] ?? null;
  }

  private async findTranscriptByCallOrRun(input: {
    tenantId: string | null;
    correlationId: string;
    actor?: string;
    audit?: AuditWriter;
    reason: string;
  }): Promise<AiTranscriptWithUsage | null> {
    const byCall = await this.readSingleAuditedTranscript({
      tenantId: input.tenantId,
      callId: input.correlationId,
      actor: input.actor,
      audit: input.audit,
      reason: input.reason,
    });
    if (byCall) return byCall;
    return this.readSingleAuditedTranscript({
      tenantId: input.tenantId,
      runId: input.correlationId,
      actor: input.actor,
      audit: input.audit,
      reason: input.reason,
    });
  }

  private async assertLiveSourceAccess(
    viewer: ReferenceViewer,
    curatedCase: SmrterCuratedCase,
    resolverInput?: ScopedReferenceResolverInput,
  ): Promise<void> {
    if (viewer.tenantId !== (curatedCase.tenantId ?? null)) {
      throw new SmrterSourceAccessDeniedError(
        `Viewer tenant "${String(viewer.tenantId)}" cannot access curated case "${String(curatedCase.id)}" in tenant "${String(curatedCase.tenantId)}".`,
      );
    }

    const refs = deduplicateScopedReferences([
      ...(curatedCase.sourceType && curatedCase.sourceId
        ? [
            {
              sourceType: curatedCase.sourceType,
              sourceId: curatedCase.sourceId,
              revision: 1,
            },
          ]
        : []),
      ...curatedCase.getLineageRefs(),
    ]).filter((ref) => ref.sourceType !== SMRTER_CURATED_CASE_SOURCE_TYPE);

    if (refs.length === 0) return;

    for (const ref of refs) {
      if (
        await this.isSourceTombstoned(
          curatedCase.tenantId ?? null,
          ref.sourceType,
          ref.sourceId,
        )
      ) {
        throw new SmrterSourceAccessDeniedError(
          `Contributing source ${ref.sourceType}:${ref.sourceId} was tombstoned.`,
          {
            caseId: curatedCase.id,
            sourceType: ref.sourceType,
            sourceId: ref.sourceId,
          },
        );
      }
    }

    const defaultResolver: ScopedReferenceResolver = async (v, ref) => {
      if (v.tenantId !== (curatedCase.tenantId ?? null)) {
        return {
          reference: ref,
          permitted: false,
          reason: 'tenant-mismatch',
        };
      }
      if (hasExplicitSmrterSourceReadGrant(v, curatedCase.projectId, ref)) {
        return {
          reference: ref,
          permitted: true,
          currentRevision: ref.revision,
        };
      }
      return {
        reference: ref,
        permitted: false,
        reason: 'unauthorized',
      };
    };

    const resolutions = await resolveScopedReferencesForViewer(
      viewer,
      refs,
      resolverInput ?? defaultResolver,
    );
    const denied = resolutions.find((r) => !r.permitted);
    if (denied) {
      throw new SmrterSourceAccessDeniedError(
        `Live access denied for contributing source ${denied.reference.sourceType}:${denied.reference.sourceId}.`,
        {
          caseId: curatedCase.id,
          sourceType: denied.reference.sourceType,
          sourceId: denied.reference.sourceId,
        },
      );
    }
  }
}
