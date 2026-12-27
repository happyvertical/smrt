/**
 * Watermarked 4-rung periodic introspection triage service (#6563).
 *
 * Scans `_smrt_ai_runs`, `_smrt_ai_usage`, `_smrt_jobs`, and `smrt-personas`
 * `Feedback` using monotonic `SmrterWatermark` cursors (`runs`, `usage`,
 * `jobs`, `feedback`).
 *
 * Supports two isolation modes:
 * - `'project'` (`tenantId: string`): tenant-scoped operational triage with
 *   deduped project-native `Issue` / `WorkItem` or `IssueFilingAdapter` filing,
 *   unprivileged `DirectiveProposal` creation (lacking
 *   `personas.activate-directive`), tier-drift recommendations, and model-gap
 *   nominations.
 * - `'smrt-internals'` (`tenantId: null`): builds an allow-listed zero-PII
 *   `StructuralEnvelope` BEFORE any model or filing boundary, stripping all
 *   tenant/user/persona/source IDs, custom prompt keys, raw prompts/transcripts,
 *   and free-text exception messages.
 */

import {
  type AiRunRecord,
  type AiUsageReport,
  deduplicateScopedReferences,
  listAiRuns,
  ObjectRegistry,
  reportAiUsage,
  type ScopedReference,
  type SmrtClassOptions,
} from '@happyvertical/smrt-core';
import {
  ACTIVATE_DIRECTIVE_PERMISSION,
  AgentPersonaCollection,
  computeDirectiveFingerprint,
  type DirectivePrincipal,
  type DirectiveProposal,
  DirectiveProposalCollection,
  type Feedback,
  FeedbackCollection,
  principalFromPermissions,
  type ReflectionRunner,
} from '@happyvertical/smrt-personas';
import {
  IssueCollection,
  type ManagedProjectClient,
  PROJECT_SOURCE_TYPES,
  ProjectCollection,
} from '@happyvertical/smrt-projects';
import { PromptRegistry } from '@happyvertical/smrt-prompts';
import type { DatabaseInterface } from '@happyvertical/sql';
import {
  computeTriageFingerprint,
  defaultRungForTriageCategory,
  type SmrterTriageCategory,
  type SmrterTriageItem,
  SmrterTriageItemCollection,
  type SmrterTriageStatus,
} from '../models/SmrterTriageItem.js';
import {
  SmrterWatermarkCollection,
  type SmrterWatermarkSource,
} from '../models/SmrterWatermark.js';
import {
  assertOptionalTenantScope,
  runInOptionalTenant,
} from '../utils/optional-tenant.js';
import { sha256Hex } from '../utils/sha256.js';
import { resolveDailyWindowBounds } from './daily-log-service.js';

export type TriageMode = 'project' | 'smrt-internals';

export const SMRTER_TRIAGE_SOURCE_TYPE =
  '@happyvertical/smrter:SmrterTriageItem';
export const DIRECTIVE_PROPOSAL_SOURCE_TYPE =
  '@happyvertical/smrt-personas:DirectiveProposal';
export const SMRT_JOB_SOURCE_TYPE = '@happyvertical/smrt-jobs:SmrtJob';
export const AI_USAGE_SOURCE_TYPE = '@happyvertical/smrt-core:AiUsage';
export const PERSONA_FEEDBACK_SOURCE_TYPE =
  '@happyvertical/smrt-personas:Feedback';

/**
 * Permissions strictly forbidden on the autonomous Rung-2 triage reflection
 * principal. Rung 2 may only record inert pending proposals.
 */
export const FORBIDDEN_RUNG2_PERMISSIONS = [
  ACTIVATE_DIRECTIVE_PERMISSION,
  'smrter.evidence.export',
  'smrter.tracks.manage',
  'smrter.tracks.train',
  'smrter.tracks.promote',
] as const;

const ALLOWED_CAPABILITY_FLAGS = new Set([
  'audio',
  'decision',
  'embeddings',
  'external-cli',
  'hosted-gate',
  'json-schema',
  'reasoning',
  'streaming',
  'structured-output',
  'tool-calling',
  'vision',
]);

const FRAMEWORK_PROMPT_PREFIXES = [
  'smrt.',
  'smrter.',
  'projects.',
  'facts.',
  'agents.',
  'chat.',
  'personas.',
  'inference.',
  'jobs.',
  'workflows.',
  'playbooks.',
  'reports.',
  'content.',
  'support.',
  'manual.',
  'planner.',
  'core.',
  '@happyvertical/smrt',
] as const;

const KNOWN_FRAMEWORK_SERVICES = new Set([
  'DailyLogService',
  'TriageService',
  'QuickCheckService',
  'ProjectWorkingContextService',
  'ProjectQuestionsService',
  'ProjectGovernanceService',
  'ReflectionRunner',
]);

const CANONICAL_FAILURE_CODE_RE = /^[A-Z][A-Z0-9_]{1,63}$/;
const STRUCTURAL_SLUG_FAILURE_CODES = new Set([
  'missing-capability',
  'tier-fallback-drift',
  'tier-overprovisioned',
  'repair-loop',
  'teacher-rescue',
  'run-failed',
  'run-degraded',
  'instruction-feedback',
]);
const TEMPLATE_HASH_RE = /^(?:sha256:[a-f0-9]{64}|[a-f0-9]{8,64})$/;
const UUID_SUBSTRING_RE =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/**
 * Zero-PII allow-listed structural payload constructed before any model or
 * filing boundary in `'smrt-internals'` (`tenantId: null`) mode (#6563).
 */
export interface StructuralEnvelope {
  readonly mode: 'smrt-internals';
  readonly windowKey: string;
  readonly packageOrClass: string;
  readonly promptKey: string;
  readonly templateHash: string | null;
  readonly failureCode: string;
  readonly category: SmrterTriageCategory;
  readonly capabilityFlags: readonly string[];
  readonly counts: {
    readonly totalCalls: number;
    readonly matchingSignals: number;
    readonly failedRuns: number;
    readonly repairedCalls: number;
    readonly fallbackCalls: number;
  };
}

export interface StructuralEnvelopeInput {
  windowKey: string;
  packageOrClass?: string | null;
  promptKey?: string | null;
  templateHash?: string | null;
  failureCode?: string | null;
  category: SmrterTriageCategory;
  capabilityFlags?: readonly string[];
  counts?: Partial<StructuralEnvelope['counts']>;
  allowedFrameworkClasses?: ReadonlySet<string>;
  allowedFrameworkPrompts?: ReadonlySet<string>;
}

function isFrameworkOwnedClass(
  raw: string,
  extraAllowlist?: ReadonlySet<string>,
): boolean {
  const clean = raw.trim();
  if (!clean || UUID_SUBSTRING_RE.test(clean)) return false;
  if (extraAllowlist?.has(clean)) return true;
  if (KNOWN_FRAMEWORK_SERVICES.has(clean)) return true;
  if (
    clean.startsWith('@happyvertical/smrt-') ||
    clean === '@happyvertical/smrter' ||
    clean.startsWith('@happyvertical/smrter:') ||
    clean.startsWith('handler:@happyvertical/smrt-') ||
    clean.startsWith('handler:@happyvertical/smrter:')
  ) {
    return true;
  }
  try {
    const registered = ObjectRegistry.getClass(clean);
    const pkg = registered?.packageName ?? '';
    if (
      pkg.startsWith('@happyvertical/smrt-') ||
      pkg === '@happyvertical/smrter'
    ) {
      return true;
    }
  } catch {
    // Ignore registry lookup errors.
  }
  return false;
}

function isFrameworkOwnedPromptKey(
  raw: string,
  extraAllowlist?: ReadonlySet<string>,
): boolean {
  const clean = raw.trim();
  if (!clean || UUID_SUBSTRING_RE.test(clean)) return false;
  // Persona instruction prompt keys embed tenant persona IDs (`persona.<id>.instructions`).
  if (clean.startsWith('persona.')) return false;
  if (extraAllowlist?.has(clean)) return true;
  if (!PromptRegistry.has(clean)) return false;
  return FRAMEWORK_PROMPT_PREFIXES.some((prefix) => clean.startsWith(prefix));
}

function sanitizeStructuralFailureCode(
  raw: string | null | undefined,
  category: SmrterTriageCategory,
): string {
  const clean = (raw ?? '').trim();
  if (clean && !UUID_SUBSTRING_RE.test(clean)) {
    if (STRUCTURAL_SLUG_FAILURE_CODES.has(clean)) return clean;
    if (CANONICAL_FAILURE_CODE_RE.test(clean)) return clean;
  }
  switch (category) {
    case 'bug':
      return 'SMRT_ERROR';
    case 'instruction':
      return 'instruction-feedback';
    case 'tier-drift':
      return 'tier-fallback-drift';
    case 'model-gap':
      return 'repair-loop';
  }
}

function nonNegativeSafeInt(value: unknown): number {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(Math.floor(num), Number.MAX_SAFE_INTEGER);
}

/**
 * Construct a frozen, zero-PII `StructuralEnvelope` using strict allow-lists.
 *
 * Strips all non-framework class names, custom or persona-scoped prompt keys,
 * free-text exception messages, non-hash template strings, unknown capability
 * flags, and any source/tenant/user/persona identifiers.
 */
export function buildStructuralEnvelope(
  input: StructuralEnvelopeInput,
): StructuralEnvelope {
  const rawClass = (input.packageOrClass ?? '').trim();
  const packageOrClass = isFrameworkOwnedClass(
    rawClass,
    input.allowedFrameworkClasses,
  )
    ? rawClass
    : 'external';

  const rawPrompt = (input.promptKey ?? '').trim();
  const promptKey = isFrameworkOwnedPromptKey(
    rawPrompt,
    input.allowedFrameworkPrompts,
  )
    ? rawPrompt
    : '';

  const rawHash = (input.templateHash ?? '').trim();
  const templateHash = TEMPLATE_HASH_RE.test(rawHash) ? rawHash : null;

  const failureCode = sanitizeStructuralFailureCode(
    input.failureCode,
    input.category,
  );

  const flags = [
    ...new Set(
      (input.capabilityFlags ?? [])
        .map((flag) => String(flag).trim())
        .filter((flag) => ALLOWED_CAPABILITY_FLAGS.has(flag)),
    ),
  ].sort();

  const counts = Object.freeze({
    totalCalls: nonNegativeSafeInt(input.counts?.totalCalls),
    matchingSignals: nonNegativeSafeInt(input.counts?.matchingSignals),
    failedRuns: nonNegativeSafeInt(input.counts?.failedRuns),
    repairedCalls: nonNegativeSafeInt(input.counts?.repairedCalls),
    fallbackCalls: nonNegativeSafeInt(input.counts?.fallbackCalls),
  });

  return Object.freeze({
    mode: 'smrt-internals',
    windowKey: input.windowKey.trim() || '1970-01-01',
    packageOrClass,
    promptKey,
    templateHash,
    failureCode,
    category: input.category,
    capabilityFlags: Object.freeze(flags),
    counts,
  });
}

/**
 * Construct the default unprivileged autonomous principal for Rung-2 directive
 * and routing proposals. Explicitly lacks `personas.activate-directive`,
 * evidence export, training, and track promotion permissions.
 */
export function createSmrterTriageReflectionPrincipal(
  tenantId?: string,
): DirectivePrincipal {
  return principalFromPermissions(['smrter.triage.propose'], {
    id: 'smrter-triage-runner',
    ...(tenantId ? { tenantId } : {}),
  });
}

/**
 * Assert that a Rung-2 principal holds NONE of the privileged activation,
 * export, training, or promotion permissions.
 */
export function assertUnprivilegedRung2Principal(
  principal: DirectivePrincipal,
): void {
  for (const slug of FORBIDDEN_RUNG2_PERMISSIONS) {
    if (principal.can(slug)) {
      throw new TypeError(
        `Rung-2 triage reflection principal must not hold privileged permission "${slug}".`,
      );
    }
  }
}

export interface IssueFilingRequest {
  mode: TriageMode;
  tenantId: string | null;
  projectId: string;
  scope: string;
  fingerprint: string;
  packageOrClass: string;
  promptKey: string;
  failureCode: string;
  occurrences: number;
  windowRate: number;
  summary: string;
  evidenceRefs: readonly ScopedReference[];
  structuralEnvelope?: StructuralEnvelope;
}

export interface IssueFilingResult {
  destinationRef: ScopedReference;
}

export interface IssueFilingAdapter {
  fileIssue(request: IssueFilingRequest): Promise<IssueFilingResult>;
  reopenIssue?(
    request: IssueFilingRequest & { previousDestinationRef: ScopedReference },
  ): Promise<IssueFilingResult | undefined>;
}

/**
 * Create an `IssueFilingAdapter` backed by `@happyvertical/smrt-projects`
 * `ManagedProjectClient` (`DevelopmentRequest` intake).
 */
export function createManagedProjectIssueAdapter(
  client: Pick<ManagedProjectClient, 'createRequest'>,
): IssueFilingAdapter {
  return {
    async fileIssue(request: IssueFilingRequest): Promise<IssueFilingResult> {
      const created = await client.createRequest({
        type: 'bug',
        title: `[smrter triage] ${request.failureCode} in ${request.packageOrClass || request.scope}`,
        description: request.summary,
      });
      return {
        destinationRef: {
          sourceType: PROJECT_SOURCE_TYPES.developmentRequest,
          sourceId: String(created.id),
          revision: 1,
        },
      };
    },
  };
}

export interface InstructionProposalRequest {
  tenantId: string;
  projectId: string;
  scope: string;
  fingerprint: string;
  personaId: string;
  packageOrClass: string;
  promptKey: string;
  feedback: readonly Feedback[];
  principal: DirectivePrincipal;
}

export interface InstructionProposalResult {
  destinationRef: ScopedReference;
  proposal?: DirectiveProposal;
}

export interface InstructionProposalAdapter {
  proposeDirective(
    request: InstructionProposalRequest,
  ): Promise<InstructionProposalResult | null>;
}

export interface TierBindingRecommendation {
  fingerprint: string;
  scope: string;
  packageOrClass: string;
  promptKey: string;
  failureCode: 'tier-fallback-drift' | 'tier-overprovisioned';
  currentTierOrModel: string;
  recommendedAction: 'promote-tier-or-provider' | 'downshift-tier';
  calls: number;
  fallbackRate: number;
  passRate: number;
  triageItemRef: ScopedReference;
}

export interface ModelGapNomination {
  tenantId: string | null;
  projectId: string;
  scope: string;
  fingerprint: string;
  packageOrClass: string;
  promptKey: string;
  templateHash: string | null;
  failureCode: 'repair-loop' | 'teacher-rescue';
  occurrences: number;
  windowRate: number;
  callIds: readonly string[];
  runIds: readonly string[];
  triageItemRef: ScopedReference;
  structuralEnvelope?: StructuralEnvelope;
}

export type ModelGapNominationSink = (
  nomination: ModelGapNomination,
) => void | Promise<void>;

const globalModelGapSinks = new Set<ModelGapNominationSink>();

/**
 * Register a post-triage hook receiving Rung-4 (`model-gap`) nominations for
 * downstream evidence harvesting (Slice 3 `EvidenceEngine`).
 */
export function registerModelGapNominationSink(
  sink: ModelGapNominationSink,
): () => void {
  globalModelGapSinks.add(sink);
  return () => {
    globalModelGapSinks.delete(sink);
  };
}

/** Clear all process-global Rung-4 model-gap nomination sinks (primarily for tests). */
export function clearModelGapNominationSinks(): void {
  globalModelGapSinks.clear();
}

export interface TriageJobSignal {
  id: string;
  tenantId: string | null;
  queue: string;
  objectType: string;
  objectId: string | null;
  method: string;
  projectId?: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  timeout: number;
  lastError: string | null;
  errorCode?: string | null;
  timestamp: Date;
}

export interface TriageUsageSignal {
  id: string;
  tenantId: string | null;
  provider: string;
  model: string;
  operation: string;
  className: string | null;
  promptKey: string | null;
  templateHash: string | null;
  tierRequested: string | null;
  tierResolved: string | null;
  runId: string | null;
  callId: string | null;
  entryCallId: string | null;
  stepInstanceId: string | null;
  attempt: number;
  duration: number;
  tags: Record<string, unknown>;
  createdAt: Date;
}

export interface TriageServiceOptions {
  /** Custom issue filing adapter for Rung 1 (`bug`). Defaults to project-native `WorkItem` (`Issue`). */
  issueFilingAdapter?: IssueFilingAdapter;
  /** Custom Rung-2 instruction/routing proposal adapter. */
  instructionProposalAdapter?: InstructionProposalAdapter;
  /** Optional `ReflectionRunner` instance for Rung-2 persona reflection. */
  reflectionRunner?: ReflectionRunner;
  /** Unprivileged Rung-2 principal (validated against `FORBIDDEN_RUNG2_PERMISSIONS`). */
  reflectionPrincipal?: DirectivePrincipal;
  /** Optional instance-level Rung-4 model-gap nomination callback. */
  onModelGapNomination?: ModelGapNominationSink;
  /** Rate-spike multiplier required to reopen a `dismissed` or `snoozed` item (default `5.0`). */
  reopenSpikeMultiplier?: number;
  /** Minimum window sample count required to reopen a `dismissed` or `snoozed` item on rate spike (default `5`). */
  minSpikeSamples?: number;
  /** Minimum Rung-1 bug signals required to open an initial triage item (default `1`). */
  minBugOccurrences?: number;
  /** Minimum Rung-2 negative human feedback signals required to open a proposal (default `2`). */
  minInstructionFeedback?: number;
  /** Minimum calls in a bucket to evaluate Rung-3 fallback drift (default `5`). */
  minTierDriftCalls?: number;
  /** Fallback substitution rate threshold triggering Rung-3 `'tier-fallback-drift'` (default `0.2`). */
  maxFallbackRate?: number;
  /** Minimum calls on a high tier with >=99.5% clean pass rate to flag Rung-3 `'tier-overprovisioned'` (default `10`). */
  minOverprovisionedCalls?: number;
  /** Minimum Rung-4 repair/rescue signals required to nominate a model gap (default `1`). */
  minModelGapOccurrences?: number;
  /** Extra framework class names allow-listed for `'smrt-internals'` `StructuralEnvelope`s. */
  allowedFrameworkClasses?: ReadonlySet<string>;
  /** Extra framework prompt keys allow-listed for `'smrt-internals'` `StructuralEnvelope`s. */
  allowedFrameworkPrompts?: ReadonlySet<string>;
  /** Source read overrides for deterministic testing / fault injection. */
  readRuns?: (input: {
    tenantId: string | null;
    since?: Date;
    until: Date;
  }) => Promise<AiRunRecord[]>;
  readUsageRows?: (input: {
    tenantId: string | null;
    since?: Date;
    until: Date;
  }) => Promise<TriageUsageSignal[]>;
  readJobs?: (input: {
    tenantId: string | null;
    since?: Date;
    until: Date;
  }) => Promise<TriageJobSignal[]>;
  readFeedback?: (input: {
    tenantId: string;
    since?: Date;
    until: Date;
  }) => Promise<Feedback[]>;
}

export interface RunTriagePassInput {
  mode?: TriageMode;
  tenantId: string | null;
  projectId?: string;
  windowKey?: string;
  since?: Date;
  until?: Date;
  now?: Date;
  /** Optional explicit baseline failure rates keyed by triage fingerprint. */
  baselineRateByFingerprint?: Readonly<Record<string, number>>;
}

export interface RunTriagePassResult {
  mode: TriageMode;
  scope: string;
  windowKey: string;
  items: SmrterTriageItem[];
  createdCount: number;
  updatedCount: number;
  reopenedCount: number;
  suppressedCount: number;
  issuesFiledCount: number;
  proposalsCreatedCount: number;
  recommendations: TierBindingRecommendation[];
  modelGapNominations: ModelGapNomination[];
  structuralEnvelopes: StructuralEnvelope[];
  watermarksUpdated: SmrterWatermarkSource[];
}

interface TriageCollections {
  triageItems: SmrterTriageItemCollection;
  watermarks: SmrterWatermarkCollection;
  projects: ProjectCollection;
  issues: IssueCollection;
  personas: AgentPersonaCollection;
  proposals: DirectiveProposalCollection;
  feedback: FeedbackCollection;
}

interface CandidateBucket {
  category: SmrterTriageCategory;
  packageOrClass: string;
  promptKey: string;
  templateHash: string | null;
  failureCode: string;
  signalIds: string[];
  denominator: number;
  evidenceRefs: ScopedReference[];
  capabilityFlags: string[];
  counts: {
    totalCalls: number;
    matchingSignals: number;
    failedRuns: number;
    repairedCalls: number;
    fallbackCalls: number;
  };
  // Rung-specific auxiliary metadata (never persisted raw in smrt-internals).
  personaId?: string;
  feedbackRows?: Feedback[];
  currentTierOrModel?: string;
  recommendedAction?: 'promote-tier-or-provider' | 'downshift-tier';
  fallbackRate?: number;
  passRate?: number;
  callIds?: string[];
  runIds?: string[];
}

const HIGH_COST_TIERS = new Set([
  'advanced',
  'smartest',
  'reasoning',
  'high',
  'pro',
  'opus',
]);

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

function inOptionalTenant<T>(
  tenantId: string | null,
  work: () => Promise<T>,
): Promise<T> {
  return runInOptionalTenant(tenantId, 'TriageService', work);
}

function clampCursorDate(candidate: Date, now: Date): Date {
  return candidate.getTime() <= now.getTime() ? candidate : now;
}

function extractCanonicalErrorCode(
  meta: Record<string, unknown>,
  fallback: string,
): string {
  for (const key of ['smrtErrorCode', 'errorCode', 'failureCode', 'code']) {
    const val = meta[key];
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (
        !UUID_SUBSTRING_RE.test(trimmed) &&
        (STRUCTURAL_SLUG_FAILURE_CODES.has(trimmed) ||
          CANONICAL_FAILURE_CODE_RE.test(trimmed))
      ) {
        return trimmed;
      }
    }
  }
  return fallback;
}

function classifyJobFailureCode(job: TriageJobSignal): string {
  if (
    job.errorCode &&
    !UUID_SUBSTRING_RE.test(job.errorCode) &&
    CANONICAL_FAILURE_CODE_RE.test(job.errorCode.trim())
  ) {
    return job.errorCode.trim();
  }
  const err = job.lastError ?? '';
  if (/\btimed?\s*out\b|\btimeout\b|\bETIMEDOUT\b/i.test(err)) {
    return 'JOB_TIMEOUT';
  }
  return 'JOB_FAILED';
}

function extractCapabilityFlags(meta: Record<string, unknown>): string[] {
  const flags = new Set<string>();
  const rawList = meta.capabilities ?? meta.capabilityFlags;
  if (Array.isArray(rawList)) {
    for (const item of rawList) {
      const clean = String(item).trim();
      if (ALLOWED_CAPABILITY_FLAGS.has(clean)) flags.add(clean);
    }
  }
  if (typeof meta.missingCapability === 'string') {
    const clean = meta.missingCapability.trim();
    if (ALLOWED_CAPABILITY_FLAGS.has(clean)) flags.add(clean);
  }
  if (meta.externalCli === true) flags.add('external-cli');
  return [...flags].sort();
}

function hasSubstitutions(tags: Record<string, unknown>): boolean {
  const subs = tags.substitutions;
  if (Array.isArray(subs)) return subs.length > 0;
  if (typeof subs === 'number') return subs > 0;
  if (subs && typeof subs === 'object') return Object.keys(subs).length > 0;
  return Boolean(subs);
}

/**
 * Watermarked 4-rung introspection triage runner (#6563).
 */
export class TriageService {
  private readonly baseReflectionPrincipal: DirectivePrincipal;

  private constructor(
    private readonly db: DatabaseInterface,
    private readonly classOptions: SmrtClassOptions,
    private readonly collections: TriageCollections,
    private readonly options: TriageServiceOptions,
  ) {
    const principal =
      options.reflectionPrincipal ??
      options.reflectionRunner?.principal ??
      createSmrterTriageReflectionPrincipal();
    assertUnprivilegedRung2Principal(principal);
    this.baseReflectionPrincipal = principal;
  }

  static async create(
    classOptions: SmrtClassOptions,
    options: TriageServiceOptions = {},
  ): Promise<TriageService> {
    const triageItems = await SmrterTriageItemCollection.create(classOptions);
    const db = triageItems.db;
    const shared = { ...classOptions, db };
    return new TriageService(
      db,
      shared,
      {
        triageItems,
        watermarks: await SmrterWatermarkCollection.create(shared),
        projects: await ProjectCollection.create(shared),
        issues: await IssueCollection.create(shared),
        personas: await AgentPersonaCollection.create(shared),
        proposals: await DirectiveProposalCollection.create(shared),
        feedback: await FeedbackCollection.create(shared),
      },
      options,
    );
  }

  /**
   * Return the unprivileged principal used by Rung 2 (`instruction`) so callers
   * and security audits can verify it cannot activate `DirectiveProposal`s.
   */
  getReflectionPrincipal(tenantId?: string): DirectivePrincipal {
    if (this.options.reflectionPrincipal) {
      assertUnprivilegedRung2Principal(this.options.reflectionPrincipal);
      return this.options.reflectionPrincipal;
    }
    if (this.options.reflectionRunner) {
      assertUnprivilegedRung2Principal(this.options.reflectionRunner.principal);
      return this.options.reflectionRunner.principal;
    }
    const scoped = createSmrterTriageReflectionPrincipal(tenantId);
    assertUnprivilegedRung2Principal(scoped);
    return scoped;
  }

  /** Resolve canonical triage scope key for `(mode, tenantId, projectId)`. */
  resolveScope(input: {
    mode?: TriageMode;
    tenantId: string | null;
    projectId?: string;
  }): {
    mode: TriageMode;
    tenantId: string | null;
    projectId: string;
    scope: string;
  } {
    const tenantId = input.tenantId === null ? null : input.tenantId.trim();
    if (input.tenantId !== null && !tenantId) {
      throw new TypeError(
        'TriageService requires a non-empty tenantId for project mode or explicit null for smrt-internals.',
      );
    }
    const mode: TriageMode =
      input.mode ?? (tenantId === null ? 'smrt-internals' : 'project');
    if (mode === 'smrt-internals' && tenantId !== null) {
      throw new TypeError(
        'TriageService smrt-internals mode requires tenantId: null.',
      );
    }
    if (mode === 'project' && tenantId === null) {
      throw new TypeError(
        'TriageService project mode requires a non-null tenantId.',
      );
    }
    const projectId = (input.projectId ?? '').trim();
    const scope =
      mode === 'smrt-internals'
        ? 'smrt-internals'
        : projectId
          ? `project:${projectId}`
          : `tenant:${tenantId}`;
    return {
      mode,
      tenantId,
      projectId: mode === 'smrt-internals' ? 'smrt-internals' : projectId,
      scope,
    };
  }

  /**
   * Execute an incremental watermarked 4-rung triage pass.
   */
  async runTriagePass(input: RunTriagePassInput): Promise<RunTriagePassResult> {
    const now = input.now ?? new Date();
    const { mode, tenantId, projectId, scope } = this.resolveScope(input);
    assertOptionalTenantScope(tenantId, 'TriageService.runTriagePass');
    const bounds = resolveDailyWindowBounds(input.windowKey, now);
    const windowKey = bounds.windowKey;
    const rawUntil = input.until ?? bounds.until;
    const until = clampCursorDate(rawUntil, now);
    const explicitSince =
      input.since ?? (input.windowKey ? bounds.since : undefined);
    const watermarkScopeKey = `triage:${scope}`;
    const watermarksUpdated: SmrterWatermarkSource[] = [];

    // 1. Read monotonic cursors when running unbounded incremental mode.
    const resolveSourceSince = async (
      sourceName: SmrterWatermarkSource,
    ): Promise<Date | undefined> => {
      if (explicitSince) return explicitSince;
      const cursor = await this.collections.watermarks.findCursor(
        tenantId,
        watermarkScopeKey,
        sourceName,
      );
      if (!cursor?.cursorTimestamp) return undefined;
      const parsed = new Date(cursor.cursorTimestamp);
      return Number.isNaN(parsed.getTime()) ? undefined : parsed;
    };

    const [runsSince, usageSince, jobsSince, feedbackSince] = await Promise.all(
      [
        resolveSourceSince('runs'),
        resolveSourceSince('usage'),
        resolveSourceSince('jobs'),
        resolveSourceSince('feedback'),
      ],
    );

    // 2. Load incremental signals from all 4 sources.
    const rawRuns = this.options.readRuns
      ? await this.options.readRuns({ tenantId, since: runsSince, until })
      : await listAiRuns(this.db, {
          tenantId,
          ...(runsSince ? { since: runsSince } : {}),
          until,
          limit: 1000,
        });
    const runTagsById = await this.loadRunTags(rawRuns.map((r) => r.id));
    const windowRuns = rawRuns.filter((run) => {
      if ((run.tenantId ?? null) !== tenantId) return false;
      if (mode === 'smrt-internals') return true;
      if (!projectId) return true;
      const meta = {
        ...(runTagsById.get(run.id) ?? {}),
        ...(run.details ?? {}),
      };
      const runProjectId =
        typeof meta.projectId === 'string' ? meta.projectId.trim() : '';
      return !runProjectId || runProjectId === projectId;
    });
    const newestRun = windowRuns[0];
    await this.collections.watermarks.advanceCursor({
      tenantId,
      scopeKey: watermarkScopeKey,
      sourceName: 'runs',
      projectId,
      cursorTimestamp: clampCursorDate(
        newestRun?.createdAt ?? until,
        now,
      ).toISOString(),
      cursorId: newestRun?.id ?? '',
      windowKey,
      processedDelta: windowRuns.length,
    });
    watermarksUpdated.push('runs');

    const rawUsageRows = this.options.readUsageRows
      ? await this.options.readUsageRows({ tenantId, since: usageSince, until })
      : await this.loadUsageSignals(tenantId, usageSince, until);
    const windowUsage = rawUsageRows.filter((row) => {
      if ((row.tenantId ?? null) !== tenantId) return false;
      if (row.promptKey === 'smrter.dailyLog.narrative') return false;
      if (mode === 'smrt-internals') return true;
      if (!projectId) return true;
      const rowProjectId =
        typeof row.tags.projectId === 'string' ? row.tags.projectId.trim() : '';
      return !rowProjectId || rowProjectId === projectId;
    });
    // Also read grouped usage report so aggregate substitution/blocked accounting stays aligned.
    let usageReport: AiUsageReport | null = null;
    try {
      usageReport = await reportAiUsage(this.db, {
        by: ['prompt', 'model', 'tier', 'class'],
        tenantId,
        ...(usageSince ? { since: usageSince } : {}),
        until,
      });
    } catch {
      usageReport = null;
    }
    const newestUsage = windowUsage[0];
    await this.collections.watermarks.advanceCursor({
      tenantId,
      scopeKey: watermarkScopeKey,
      sourceName: 'usage',
      projectId,
      cursorTimestamp: clampCursorDate(
        newestUsage?.createdAt ?? until,
        now,
      ).toISOString(),
      cursorId: newestUsage?.id ?? '',
      windowKey,
      processedDelta: Math.max(
        windowUsage.length,
        usageReport?.totals.calls ?? 0,
      ),
    });
    watermarksUpdated.push('usage');

    const rawJobs = this.options.readJobs
      ? await this.options.readJobs({ tenantId, since: jobsSince, until })
      : await this.loadJobSignals(tenantId, jobsSince, until);
    const windowJobs = rawJobs.filter((job) => {
      if ((job.tenantId ?? null) !== tenantId) return false;
      if (mode === 'smrt-internals') return true;
      if (!projectId) return true;
      return !job.projectId || job.projectId === projectId;
    });
    const newestJob = windowJobs[0];
    await this.collections.watermarks.advanceCursor({
      tenantId,
      scopeKey: watermarkScopeKey,
      sourceName: 'jobs',
      projectId,
      cursorTimestamp: clampCursorDate(
        newestJob?.timestamp ?? until,
        now,
      ).toISOString(),
      cursorId: newestJob?.id ?? '',
      windowKey,
      processedDelta: windowJobs.length,
    });
    watermarksUpdated.push('jobs');

    let windowFeedback: Feedback[] = [];
    if (mode === 'project' && tenantId !== null) {
      const rawFeedback = this.options.readFeedback
        ? await this.options.readFeedback({
            tenantId,
            since: feedbackSince,
            until,
          })
        : await this.loadFeedbackSignals(tenantId, feedbackSince, until);
      windowFeedback = rawFeedback.filter((fb) => {
        if ((fb.tenantId ?? null) !== tenantId) return false;
        if (!projectId) return true;
        const meta = fb.getMetadata();
        const fbProject =
          typeof meta.projectId === 'string' ? meta.projectId.trim() : '';
        return !fbProject || fbProject === projectId;
      });
    }
    const newestFeedback = windowFeedback[0];
    await this.collections.watermarks.advanceCursor({
      tenantId,
      scopeKey: watermarkScopeKey,
      sourceName: 'feedback',
      projectId,
      cursorTimestamp: clampCursorDate(
        (newestFeedback?.created_at
          ? toDate(newestFeedback.created_at)
          : undefined) ?? until,
        now,
      ).toISOString(),
      cursorId: newestFeedback?.id ? String(newestFeedback.id) : '',
      windowKey,
      processedDelta: windowFeedback.length,
    });
    watermarksUpdated.push('feedback');

    // Load check events & human evaluations for Rung 3 / Rung 4 ground-truth verification.
    const passedCheckRunIds = await this.loadPassedCheckRunIds(
      windowRuns.map((r) => r.id),
    );
    const evaluatedTargets = await this.loadEvaluatedTargets(
      tenantId,
      windowUsage.map((u) => u.id),
      windowRuns.map((r) => r.id),
    );

    // 3. Classify signals across the 4-rung triage ladder.
    const buckets = this.buildLadderBuckets({
      mode,
      projectId,
      windowRuns,
      runTagsById,
      windowUsage,
      windowJobs,
      windowFeedback,
      passedCheckRunIds,
      evaluatedTargets,
    });

    // 4. Persist/dedup triage items, apply tombstones & rate-spike reopen, and trigger rung actions.
    const touchedItems: SmrterTriageItem[] = [];
    const recommendations: TierBindingRecommendation[] = [];
    const modelGapNominations: ModelGapNomination[] = [];
    const structuralEnvelopes: StructuralEnvelope[] = [];

    let createdCount = 0;
    let updatedCount = 0;
    let reopenedCount = 0;
    let suppressedCount = 0;
    let issuesFiledCount = 0;
    let proposalsCreatedCount = 0;

    const reopenSpikeMultiplier = this.options.reopenSpikeMultiplier ?? 5.0;
    const minSpikeSamples = this.options.minSpikeSamples ?? 5;

    for (const rawBucket of buckets) {
      let packageOrClass = rawBucket.packageOrClass.trim();
      let promptKey = rawBucket.promptKey.trim();
      let failureCode = rawBucket.failureCode.trim();
      let envelope: StructuralEnvelope | undefined;

      // CRITICAL BOUNDARY: In `smrt-internals` mode, construct the zero-PII
      // `StructuralEnvelope` BEFORE computing fingerprints, persisting models,
      // or invoking any filing/nomination callback.
      if (mode === 'smrt-internals') {
        envelope = buildStructuralEnvelope({
          windowKey,
          packageOrClass,
          promptKey,
          templateHash: rawBucket.templateHash,
          failureCode,
          category: rawBucket.category,
          capabilityFlags: rawBucket.capabilityFlags,
          counts: rawBucket.counts,
          allowedFrameworkClasses: this.options.allowedFrameworkClasses,
          allowedFrameworkPrompts: this.options.allowedFrameworkPrompts,
        });
        structuralEnvelopes.push(envelope);
        packageOrClass = envelope.packageOrClass;
        promptKey = envelope.promptKey;
        failureCode = envelope.failureCode;
      }

      const fingerprint = computeTriageFingerprint({
        scope,
        category: rawBucket.category,
        packageOrClass,
        promptKey,
        failureCode,
      });

      const normalizedSignalIds =
        mode === 'smrt-internals'
          ? rawBucket.signalIds.map((id) => `sha256:${sha256Hex(id)}`)
          : rawBucket.signalIds;
      const safeEvidenceRefs =
        mode === 'smrt-internals' ? [] : rawBucket.evidenceRefs;

      const existing = await this.collections.triageItems.findByFingerprint(
        tenantId,
        fingerprint,
      );

      const alreadyProcessed = new Set(
        existing ? existing.getProcessedSignalIds() : [],
      );
      const unseenSignals = normalizedSignalIds.filter(
        (id) => !alreadyProcessed.has(id),
      );

      if (unseenSignals.length === 0) {
        if (existing) touchedItems.push(existing);
        continue;
      }

      const sampleDenominator = Math.max(
        rawBucket.denominator,
        unseenSignals.length,
      );
      const computedWindowRate =
        sampleDenominator > 0 ? unseenSignals.length / sampleDenominator : 0.0;

      if (existing) {
        // Expire elapsed snoozes naturally.
        if (existing.status === 'snoozed' && !existing.isSuppressed(now)) {
          existing.status = 'open';
          existing.snoozedUntil = null;
        }

        if (existing.isSuppressed(now)) {
          const explicitBaseline =
            input.baselineRateByFingerprint?.[fingerprint];
          const baseline =
            explicitBaseline !== undefined
              ? explicitBaseline
              : existing.baselineRate > 0
                ? existing.baselineRate
                : existing.windowRate;

          const isRateSpike =
            baseline > 0 &&
            sampleDenominator >= minSpikeSamples &&
            computedWindowRate >= baseline * reopenSpikeMultiplier;

          if (!isRateSpike) {
            existing.recordProcessedSignals(unseenSignals);
            existing.lastWindowKey = windowKey;
            existing.revision += 1;
            await inOptionalTenant(tenantId, () => existing.save());
            suppressedCount += 1;
            touchedItems.push(existing);
            continue;
          }

          // Rate spike breached multiplier + minSpikeSamples -> reopen tombstone!
          existing.status = 'open';
          existing.snoozedUntil = null;
          if (existing.baselineRate <= 0 && baseline > 0) {
            existing.baselineRate = baseline;
          }
          existing.windowRate = computedWindowRate;
          existing.occurrences += unseenSignals.length;
          existing.recordProcessedSignals(unseenSignals);
          if (safeEvidenceRefs.length > 0) {
            existing.appendEvidenceRefs(safeEvidenceRefs);
          }
          existing.lastWindowKey = windowKey;
          existing.revision += 1;
          existing.summary = this.formatSafeSummary({
            mode,
            category: rawBucket.category,
            packageOrClass,
            promptKey,
            failureCode,
            occurrences: existing.occurrences,
            windowRate: existing.windowRate,
            envelope,
          });

          if (rawBucket.category === 'bug') {
            const reopenedRef = await this.reopenOrFileRung1Issue({
              mode,
              tenantId,
              projectId,
              scope,
              fingerprint,
              packageOrClass,
              promptKey,
              failureCode,
              item: existing,
              envelope,
            });
            if (reopenedRef.filedNew) issuesFiledCount += 1;
          }

          await inOptionalTenant(tenantId, () => existing.save());
          reopenedCount += 1;
          touchedItems.push(existing);
          await this.emitDownstreamRungOutputs({
            mode,
            tenantId,
            projectId,
            scope,
            bucket: rawBucket,
            item: existing,
            packageOrClass,
            promptKey,
            failureCode,
            envelope,
            recommendations,
            modelGapNominations,
          });
          continue;
        }

        // Open existing item (Window 2+ rollup): increment occurrences + append bounded evidence without creating duplicates!
        if (existing.baselineRate <= 0 && existing.windowRate > 0) {
          existing.baselineRate = existing.windowRate;
        }
        if (input.baselineRateByFingerprint?.[fingerprint] !== undefined) {
          existing.baselineRate = input.baselineRateByFingerprint[fingerprint]!;
        }
        existing.windowRate = computedWindowRate;
        existing.occurrences += unseenSignals.length;
        existing.recordProcessedSignals(unseenSignals);
        if (safeEvidenceRefs.length > 0) {
          existing.appendEvidenceRefs(safeEvidenceRefs);
        }
        existing.lastWindowKey = windowKey;
        existing.revision += 1;
        existing.summary = this.formatSafeSummary({
          mode,
          category: rawBucket.category,
          packageOrClass,
          promptKey,
          failureCode,
          occurrences: existing.occurrences,
          windowRate: existing.windowRate,
          envelope,
        });

        await inOptionalTenant(tenantId, () => existing.save());
        updatedCount += 1;
        touchedItems.push(existing);
        await this.emitDownstreamRungOutputs({
          mode,
          tenantId,
          projectId,
          scope,
          bucket: rawBucket,
          item: existing,
          packageOrClass,
          promptKey,
          failureCode,
          envelope,
          recommendations,
          modelGapNominations,
        });
        continue;
      }

      // First occurrence -> check rung threshold before creating a new SmrterTriageItem.
      if (
        !this.meetsInitialThreshold(rawBucket.category, unseenSignals.length)
      ) {
        continue;
      }

      const initialBaseline =
        input.baselineRateByFingerprint?.[fingerprint] ?? computedWindowRate;
      const summary = this.formatSafeSummary({
        mode,
        category: rawBucket.category,
        packageOrClass,
        promptKey,
        failureCode,
        occurrences: unseenSignals.length,
        windowRate: computedWindowRate,
        envelope,
      });

      const created = await inOptionalTenant(tenantId, async () => {
        const row = await this.collections.triageItems.create({
          tenantId,
          fingerprint,
          scope,
          projectId,
          category: rawBucket.category,
          rung: defaultRungForTriageCategory(rawBucket.category),
          packageOrClass,
          promptKey,
          failureCode,
          status: 'open',
          occurrences: unseenSignals.length,
          windowRate: computedWindowRate,
          baselineRate: initialBaseline,
          evidenceRefs: safeEvidenceRefs,
          processedSignalIds: unseenSignals,
          summary,
          lastWindowKey: windowKey,
          revision: 1,
        });
        await row.save();
        return row;
      });

      // Execute Rung-1 / Rung-2 filing actions once on initial creation.
      if (rawBucket.category === 'bug') {
        const filed = await this.fileRung1Issue({
          mode,
          tenantId,
          projectId,
          scope,
          fingerprint,
          packageOrClass,
          promptKey,
          failureCode,
          item: created,
          envelope,
        });
        if (filed) {
          created.setDestinationRef(filed.destinationRef);
          await inOptionalTenant(tenantId, () => created.save());
          issuesFiledCount += 1;
        }
      } else if (
        rawBucket.category === 'instruction' &&
        mode === 'project' &&
        tenantId !== null
      ) {
        const proposed = await this.proposeRung2Instruction({
          tenantId,
          projectId,
          scope,
          fingerprint,
          packageOrClass,
          promptKey,
          bucket: rawBucket,
        });
        if (proposed) {
          created.setDestinationRef(proposed.destinationRef);
          await inOptionalTenant(tenantId, () => created.save());
          proposalsCreatedCount += 1;
        }
      }

      createdCount += 1;
      touchedItems.push(created);
      await this.emitDownstreamRungOutputs({
        mode,
        tenantId,
        projectId,
        scope,
        bucket: rawBucket,
        item: created,
        packageOrClass,
        promptKey,
        failureCode,
        envelope,
        recommendations,
        modelGapNominations,
      });
    }

    return {
      mode,
      scope,
      windowKey,
      items: touchedItems,
      createdCount,
      updatedCount,
      reopenedCount,
      suppressedCount,
      issuesFiledCount,
      proposalsCreatedCount,
      recommendations,
      modelGapNominations,
      structuralEnvelopes,
      watermarksUpdated,
    };
  }

  /** List persisted triage items for a scope. */
  async listItems(
    tenantId: string | null,
    options: {
      projectId?: string;
      scope?: string;
      status?: SmrterTriageStatus | 'all';
      category?: SmrterTriageCategory;
      limit?: number;
    } = {},
  ): Promise<SmrterTriageItem[]> {
    const scope =
      options.scope ??
      (tenantId === null
        ? 'smrt-internals'
        : options.projectId?.trim()
          ? `project:${options.projectId.trim()}`
          : undefined);
    return this.collections.triageItems.listForScope(tenantId, {
      ...(scope ? { scope } : {}),
      ...(options.projectId ? { projectId: options.projectId } : {}),
      status: options.status,
      category: options.category,
      limit: options.limit,
    });
  }

  /** Mark a triage item `'dismissed'` so subsequent passes suppress duplicates unless a 5x rate spike occurs. */
  async dismissItem(
    tenantId: string | null,
    idOrFingerprint: string,
  ): Promise<SmrterTriageItem | null> {
    return this.collections.triageItems.dismissItem(tenantId, idOrFingerprint);
  }

  /** Mark a triage item `'snoozed'` until `snoozedUntil` unless a 5x rate spike occurs. */
  async snoozeItem(
    tenantId: string | null,
    idOrFingerprint: string,
    snoozedUntil: Date | string,
  ): Promise<SmrterTriageItem | null> {
    return this.collections.triageItems.snoozeItem(
      tenantId,
      idOrFingerprint,
      snoozedUntil,
    );
  }

  private meetsInitialThreshold(
    category: SmrterTriageCategory,
    count: number,
  ): boolean {
    switch (category) {
      case 'bug':
        return count >= (this.options.minBugOccurrences ?? 1);
      case 'instruction':
        return count >= (this.options.minInstructionFeedback ?? 2);
      case 'tier-drift':
        return count >= 1;
      case 'model-gap':
        return count >= (this.options.minModelGapOccurrences ?? 1);
    }
  }

  private buildLadderBuckets(input: {
    mode: TriageMode;
    projectId: string;
    windowRuns: readonly AiRunRecord[];
    runTagsById: ReadonlyMap<string, Record<string, unknown>>;
    windowUsage: readonly TriageUsageSignal[];
    windowJobs: readonly TriageJobSignal[];
    windowFeedback: readonly Feedback[];
    passedCheckRunIds: ReadonlySet<string>;
    evaluatedTargets: {
      positiveCalls: ReadonlySet<string>;
      negativeCalls: ReadonlySet<string>;
      positiveRuns: ReadonlySet<string>;
      negativeRuns: ReadonlySet<string>;
    };
  }): CandidateBucket[] {
    const bucketMap = new Map<string, CandidateBucket>();
    const upsertBucket = (
      seed: Omit<
        CandidateBucket,
        'signalIds' | 'evidenceRefs' | 'capabilityFlags'
      > & {
        signalId: string;
        evidenceRef?: ScopedReference;
        capabilityFlags?: readonly string[];
      },
    ): CandidateBucket => {
      const key = JSON.stringify([
        seed.category,
        seed.packageOrClass,
        seed.promptKey,
        seed.failureCode,
      ]);
      let existing = bucketMap.get(key);
      if (!existing) {
        existing = {
          category: seed.category,
          packageOrClass: seed.packageOrClass,
          promptKey: seed.promptKey,
          templateHash: seed.templateHash,
          failureCode: seed.failureCode,
          signalIds: [],
          denominator: seed.denominator,
          evidenceRefs: [],
          capabilityFlags: [],
          counts: { ...seed.counts },
          personaId: seed.personaId,
          feedbackRows: seed.feedbackRows ? [...seed.feedbackRows] : undefined,
          currentTierOrModel: seed.currentTierOrModel,
          recommendedAction: seed.recommendedAction,
          fallbackRate: seed.fallbackRate,
          passRate: seed.passRate,
          callIds: seed.callIds ? [...seed.callIds] : undefined,
          runIds: seed.runIds ? [...seed.runIds] : undefined,
        };
        bucketMap.set(key, existing);
      } else {
        existing.denominator = Math.max(existing.denominator, seed.denominator);
        if (!existing.templateHash && seed.templateHash) {
          existing.templateHash = seed.templateHash;
        }
      }
      if (!existing.signalIds.includes(seed.signalId)) {
        existing.signalIds.push(seed.signalId);
        existing.counts.matchingSignals = existing.signalIds.length;
      }
      if (seed.evidenceRef) {
        existing.evidenceRefs = deduplicateScopedReferences([
          ...existing.evidenceRefs,
          seed.evidenceRef,
        ]);
      }
      if (seed.capabilityFlags?.length) {
        existing.capabilityFlags = [
          ...new Set([...existing.capabilityFlags, ...seed.capabilityFlags]),
        ].sort();
      }
      return existing;
    };

    // --- Rung 1A: Job timeouts & terminal failures (`_smrt_jobs`) ---
    const jobTotalsByTarget = new Map<string, number>();
    for (const job of input.windowJobs) {
      const target = `${job.objectType}.${job.method}`;
      jobTotalsByTarget.set(target, (jobTotalsByTarget.get(target) ?? 0) + 1);
    }
    for (const job of input.windowJobs) {
      if (job.status !== 'failed') continue;
      const targetKey = `${job.objectType}.${job.method}`;
      const failureCode = classifyJobFailureCode(job);
      upsertBucket({
        category: 'bug',
        packageOrClass: job.objectType,
        promptKey: '',
        templateHash: null,
        failureCode,
        signalId: `job:${job.id}:${job.attempts}`,
        denominator: jobTotalsByTarget.get(targetKey) ?? 1,
        evidenceRef: {
          sourceType: SMRT_JOB_SOURCE_TYPE,
          sourceId: job.id,
          revision: job.attempts || 1,
        },
        counts: {
          totalCalls: jobTotalsByTarget.get(targetKey) ?? 1,
          matchingSignals: 1,
          failedRuns: 1,
          repairedCalls: 0,
          fallbackCalls: 0,
        },
      });
    }

    // --- Rung 1B: Failed AI runs & SmrtError / missing-capability spikes ---
    const runTotalsByGroup = new Map<string, number>();
    const failedRunIds = new Set<string>();
    for (const run of input.windowRuns) {
      const pkg = run.className ?? run.definitionKey ?? 'AiRun';
      const pKey = run.promptKey ?? '';
      const groupKey = JSON.stringify([pkg, pKey]);
      runTotalsByGroup.set(groupKey, (runTotalsByGroup.get(groupKey) ?? 0) + 1);
      if (run.status === 'failed') failedRunIds.add(run.id);
    }
    for (const run of input.windowRuns) {
      const meta = {
        ...(input.runTagsById.get(run.id) ?? {}),
        ...(run.details ?? {}),
      };
      const isMissingCap =
        meta.missingCapability !== undefined ||
        meta.gateReason === 'missing-capability' ||
        meta.failureCode === 'missing-capability';
      if (run.status !== 'failed' && !isMissingCap) continue;

      const pkg = run.className ?? run.definitionKey ?? 'AiRun';
      const pKey = run.promptKey ?? '';
      const groupKey = JSON.stringify([pkg, pKey]);
      const denom = runTotalsByGroup.get(groupKey) ?? 1;
      const failureCode = isMissingCap
        ? 'missing-capability'
        : extractCanonicalErrorCode(meta, 'RUN_FAILED');

      upsertBucket({
        category: 'bug',
        packageOrClass: pkg,
        promptKey: pKey,
        templateHash: run.templateHash,
        failureCode,
        signalId: `run:${run.id}`,
        denominator: denom,
        evidenceRef: {
          sourceType: PROJECT_SOURCE_TYPES.aiRun,
          sourceId: run.id,
          revision: run.finishedAt?.toISOString() ?? run.status,
        },
        capabilityFlags: extractCapabilityFlags(meta),
        counts: {
          totalCalls: denom,
          matchingSignals: 1,
          failedRuns: 1,
          repairedCalls: 0,
          fallbackCalls: 0,
        },
      });
    }

    // Usage grouping for Rung 1C (`blocked` / `missing-capability` / `SmrtError`), Rung 3 (`tier-drift`), and Rung 4 (`model-gap`).
    interface UsageGroupStats {
      packageOrClass: string;
      promptKey: string;
      tierOrModel: string;
      templateHashes: Set<string>;
      rows: TriageUsageSignal[];
      activeCalls: TriageUsageSignal[];
      blockedRows: TriageUsageSignal[];
      fallbackRows: TriageUsageSignal[];
      repairRows: TriageUsageSignal[];
      rescueRows: TriageUsageSignal[];
      errorRows: Array<{ row: TriageUsageSignal; code: string }>;
    }
    const usageGroups = new Map<string, UsageGroupStats>();
    for (const row of input.windowUsage) {
      const pkg = row.className ?? '@happyvertical/smrt-core:AiUsage';
      const pKey = row.promptKey ?? '';
      const groupKey = JSON.stringify([pkg, pKey]);
      let group = usageGroups.get(groupKey);
      if (!group) {
        group = {
          packageOrClass: pkg,
          promptKey: pKey,
          tierOrModel: row.tierRequested ?? row.model,
          templateHashes: new Set<string>(),
          rows: [],
          activeCalls: [],
          blockedRows: [],
          fallbackRows: [],
          repairRows: [],
          rescueRows: [],
          errorRows: [],
        };
        usageGroups.set(groupKey, group);
      }
      group.rows.push(row);
      if (row.templateHash) group.templateHashes.add(row.templateHash);
      if (row.tierRequested) group.tierOrModel = row.tierRequested;

      const isMissingCap =
        row.operation === 'blocked' ||
        row.tags.missingCapability !== undefined ||
        row.tags.gateReason === 'missing-capability' ||
        row.tags.failureCode === 'missing-capability';
      if (isMissingCap) {
        group.blockedRows.push(row);
        continue;
      }

      group.activeCalls.push(row);

      const explicitError = extractCanonicalErrorCode(row.tags, '');
      if (explicitError) {
        group.errorRows.push({ row, code: explicitError });
      }
      if (hasSubstitutions(row.tags)) {
        group.fallbackRows.push(row);
      }
      if (row.attempt > 1) {
        group.repairRows.push(row);
      }
      if (
        row.tags.teacherRescue === true ||
        typeof row.tags.rescuedByModel === 'string'
      ) {
        group.rescueRows.push(row);
      }
    }

    const minTierDriftCalls = this.options.minTierDriftCalls ?? 5;
    const maxFallbackRate = this.options.maxFallbackRate ?? 0.2;
    const minOverprovisionedCalls = this.options.minOverprovisionedCalls ?? 10;

    for (const group of usageGroups.values()) {
      const denom = Math.max(1, group.rows.length);
      const stableTemplateHash =
        group.templateHashes.size === 1 ? [...group.templateHashes][0]! : null;

      // Rung 1C: blocked / missing-capability usage rows.
      for (const blocked of group.blockedRows) {
        upsertBucket({
          category: 'bug',
          packageOrClass: group.packageOrClass,
          promptKey: group.promptKey,
          templateHash: blocked.templateHash ?? stableTemplateHash,
          failureCode: 'missing-capability',
          signalId: `usage:${blocked.id}`,
          denominator: denom,
          evidenceRef: {
            sourceType: AI_USAGE_SOURCE_TYPE,
            sourceId: blocked.id,
            revision: 1,
          },
          capabilityFlags: [
            ...new Set([
              'hosted-gate',
              ...extractCapabilityFlags(blocked.tags),
            ]),
          ],
          counts: {
            totalCalls: group.activeCalls.length,
            matchingSignals: group.blockedRows.length,
            failedRuns: 0,
            repairedCalls: group.repairRows.length,
            fallbackCalls: group.fallbackRows.length,
          },
        });
      }

      // Rung 1D: explicit SmrtError code tagged on usage calls.
      for (const { row, code } of group.errorRows) {
        upsertBucket({
          category: 'bug',
          packageOrClass: group.packageOrClass,
          promptKey: group.promptKey,
          templateHash: row.templateHash ?? stableTemplateHash,
          failureCode: code,
          signalId: `usage:${row.id}`,
          denominator: denom,
          evidenceRef: {
            sourceType: AI_USAGE_SOURCE_TYPE,
            sourceId: row.id,
            revision: 1,
          },
          capabilityFlags: extractCapabilityFlags(row.tags),
          counts: {
            totalCalls: group.activeCalls.length,
            matchingSignals: 1,
            failedRuns: row.runId && failedRunIds.has(row.runId) ? 1 : 0,
            repairedCalls: group.repairRows.length,
            fallbackCalls: group.fallbackRows.length,
          },
        });
      }

      // Rung 3: Tier/fallback drift (`tier-fallback-drift` or `tier-overprovisioned`).
      const activeCount = group.activeCalls.length;
      if (activeCount >= minTierDriftCalls) {
        const fallbackRate = group.fallbackRows.length / activeCount;
        if (fallbackRate >= maxFallbackRate) {
          for (const fbRow of group.fallbackRows) {
            upsertBucket({
              category: 'tier-drift',
              packageOrClass: group.packageOrClass,
              promptKey: group.promptKey,
              templateHash: stableTemplateHash,
              failureCode: 'tier-fallback-drift',
              signalId: `tier-fallback:${fbRow.id}`,
              denominator: activeCount,
              evidenceRef: {
                sourceType: AI_USAGE_SOURCE_TYPE,
                sourceId: fbRow.id,
                revision: 1,
              },
              counts: {
                totalCalls: activeCount,
                matchingSignals: group.fallbackRows.length,
                failedRuns: 0,
                repairedCalls: group.repairRows.length,
                fallbackCalls: group.fallbackRows.length,
              },
              currentTierOrModel: group.tierOrModel,
              recommendedAction: 'promote-tier-or-provider',
              fallbackRate,
              passRate: 1 - group.errorRows.length / activeCount,
            });
          }
        }
      }

      if (
        activeCount >= minOverprovisionedCalls &&
        HIGH_COST_TIERS.has(group.tierOrModel.toLowerCase()) &&
        group.fallbackRows.length === 0 &&
        group.repairRows.length === 0
      ) {
        const negativeCount = group.activeCalls.filter(
          (row) =>
            group.errorRows.some((e) => e.row.id === row.id) ||
            (row.runId ? failedRunIds.has(row.runId) : false) ||
            input.evaluatedTargets.negativeCalls.has(row.id) ||
            (row.runId
              ? input.evaluatedTargets.negativeRuns.has(row.runId)
              : false),
        ).length;
        const passRate = (activeCount - negativeCount) / activeCount;
        if (passRate >= 0.995) {
          const anchor = group.activeCalls[0]!;
          upsertBucket({
            category: 'tier-drift',
            packageOrClass: group.packageOrClass,
            promptKey: group.promptKey,
            templateHash: stableTemplateHash,
            failureCode: 'tier-overprovisioned',
            signalId: `tier-overprov:${group.promptKey || group.packageOrClass}:${anchor.id}`,
            denominator: activeCount,
            evidenceRef: {
              sourceType: AI_USAGE_SOURCE_TYPE,
              sourceId: anchor.id,
              revision: 1,
            },
            counts: {
              totalCalls: activeCount,
              matchingSignals: activeCount,
              failedRuns: 0,
              repairedCalls: 0,
              fallbackCalls: 0,
            },
            currentTierOrModel: group.tierOrModel,
            recommendedAction: 'downshift-tier',
            fallbackRate: 0,
            passRate,
          });
        }
      }

      // Rung 4: Stable prompt/schema (`templateHashes.size <= 1`) with multi-attempt repairs
      // or teacher rescues backed by non-failed / verified ground truth.
      const isTemplateStable = group.templateHashes.size <= 1;
      if (isTemplateStable) {
        for (const rep of group.repairRows) {
          const runFailed = rep.runId ? failedRunIds.has(rep.runId) : false;
          const hasExplicitError = group.errorRows.some(
            (e) => e.row.id === rep.id,
          );
          const hasNegativeEval =
            input.evaluatedTargets.negativeCalls.has(rep.id) ||
            (rep.runId
              ? input.evaluatedTargets.negativeRuns.has(rep.runId)
              : false);
          if (runFailed || hasExplicitError || hasNegativeEval) {
            continue;
          }
          const bucket = upsertBucket({
            category: 'model-gap',
            packageOrClass: group.packageOrClass,
            promptKey: group.promptKey,
            templateHash: rep.templateHash ?? stableTemplateHash,
            failureCode: 'repair-loop',
            signalId: `repair:${rep.id}`,
            denominator: activeCount,
            evidenceRef: {
              sourceType: AI_USAGE_SOURCE_TYPE,
              sourceId: rep.id,
              revision: rep.attempt,
            },
            capabilityFlags: extractCapabilityFlags(rep.tags),
            counts: {
              totalCalls: activeCount,
              matchingSignals: group.repairRows.length,
              failedRuns: 0,
              repairedCalls: group.repairRows.length,
              fallbackCalls: group.fallbackRows.length,
            },
            callIds: [rep.id],
            runIds: rep.runId ? [rep.runId] : [],
          });
          if (!bucket.callIds) bucket.callIds = [];
          if (!bucket.callIds.includes(rep.id)) bucket.callIds.push(rep.id);
          if (rep.runId) {
            if (!bucket.runIds) bucket.runIds = [];
            if (!bucket.runIds.includes(rep.runId)) {
              bucket.runIds.push(rep.runId);
            }
          }
        }

        for (const rescue of group.rescueRows) {
          const verified =
            rescue.tags.verifiedGroundTruth === true ||
            input.evaluatedTargets.positiveCalls.has(rescue.id) ||
            (rescue.runId
              ? input.passedCheckRunIds.has(rescue.runId) ||
                input.evaluatedTargets.positiveRuns.has(rescue.runId)
              : false);
          if (!verified) continue;

          const bucket = upsertBucket({
            category: 'model-gap',
            packageOrClass: group.packageOrClass,
            promptKey: group.promptKey,
            templateHash: rescue.templateHash ?? stableTemplateHash,
            failureCode: 'teacher-rescue',
            signalId: `rescue:${rescue.id}`,
            denominator: activeCount,
            evidenceRef: {
              sourceType: AI_USAGE_SOURCE_TYPE,
              sourceId: rescue.id,
              revision: 1,
            },
            capabilityFlags: extractCapabilityFlags(rescue.tags),
            counts: {
              totalCalls: activeCount,
              matchingSignals: group.rescueRows.length,
              failedRuns: 0,
              repairedCalls: group.repairRows.length,
              fallbackCalls: group.fallbackRows.length,
            },
            callIds: [rescue.id],
            runIds: rescue.runId ? [rescue.runId] : [],
          });
          if (!bucket.callIds) bucket.callIds = [];
          if (!bucket.callIds.includes(rescue.id))
            bucket.callIds.push(rescue.id);
          if (rescue.runId) {
            if (!bucket.runIds) bucket.runIds = [];
            if (!bucket.runIds.includes(rescue.runId)) {
              bucket.runIds.push(rescue.runId);
            }
          }
        }
      }
    }

    // --- Rung 2: Human negative feedback / corrections (`smrt-personas` Feedback, project mode only) ---
    if (input.mode === 'project') {
      const feedbackTotalsByPersona = new Map<string, number>();
      const negativeByPersona = new Map<
        string,
        {
          personaId: string;
          packageOrClass: string;
          promptKey: string;
          rows: Feedback[];
        }
      >();

      for (const fb of input.windowFeedback) {
        if (!fb.isHuman()) continue;
        const meta = fb.getMetadata();
        const promptKey =
          typeof meta.promptKey === 'string' && meta.promptKey.trim()
            ? meta.promptKey.trim()
            : fb.personaId
              ? `persona.${fb.personaId}.instructions`
              : '';
        const pkg =
          fb.agentClass?.trim() || '@happyvertical/smrt-personas:AgentPersona';
        const groupKey = JSON.stringify([fb.personaId, pkg, promptKey]);
        feedbackTotalsByPersona.set(
          groupKey,
          (feedbackTotalsByPersona.get(groupKey) ?? 0) + 1,
        );

        const isNegative =
          fb.signalType === 'reject' ||
          fb.signalType === 'correction' ||
          (fb.signalType === 'rating' && fb.rating !== null && fb.rating <= 0);
        if (!isNegative) continue;

        let entry = negativeByPersona.get(groupKey);
        if (!entry) {
          entry = {
            personaId: fb.personaId,
            packageOrClass: pkg,
            promptKey,
            rows: [],
          };
          negativeByPersona.set(groupKey, entry);
        }
        entry.rows.push(fb);
      }

      for (const [groupKey, entry] of negativeByPersona.entries()) {
        const denom =
          feedbackTotalsByPersona.get(groupKey) ?? entry.rows.length;
        for (const fb of entry.rows) {
          const fbId = String(fb.id);
          const bucket = upsertBucket({
            category: 'instruction',
            packageOrClass: entry.packageOrClass,
            promptKey: entry.promptKey,
            templateHash: null,
            failureCode: 'instruction-feedback',
            signalId: `feedback:${fbId}`,
            denominator: denom,
            evidenceRef: {
              sourceType: PERSONA_FEEDBACK_SOURCE_TYPE,
              sourceId: fbId,
              revision: 1,
            },
            counts: {
              totalCalls: denom,
              matchingSignals: entry.rows.length,
              failedRuns: 0,
              repairedCalls: 0,
              fallbackCalls: 0,
            },
            personaId: entry.personaId,
            feedbackRows: entry.rows,
          });
          bucket.feedbackRows = entry.rows;
        }
      }
    }

    return [...bucketMap.values()];
  }

  private formatSafeSummary(input: {
    mode: TriageMode;
    category: SmrterTriageCategory;
    packageOrClass: string;
    promptKey: string;
    failureCode: string;
    occurrences: number;
    windowRate: number;
    envelope?: StructuralEnvelope;
  }): string {
    const ratePct = (input.windowRate * 100).toFixed(1);
    if (input.mode === 'smrt-internals' && input.envelope) {
      const target = input.envelope.promptKey
        ? `${input.envelope.packageOrClass} (${input.envelope.promptKey})`
        : input.envelope.packageOrClass;
      return `[smrt-internals:${input.envelope.category}] ${input.envelope.failureCode} on ${target} — ${input.occurrences} occurrences (${ratePct}% window rate)`;
    }
    const target = input.promptKey
      ? `${input.packageOrClass} (${input.promptKey})`
      : input.packageOrClass;
    return `[${input.category}] ${input.failureCode} on ${target} — ${input.occurrences} occurrences (${ratePct}% window rate)`;
  }

  private async fileRung1Issue(input: {
    mode: TriageMode;
    tenantId: string | null;
    projectId: string;
    scope: string;
    fingerprint: string;
    packageOrClass: string;
    promptKey: string;
    failureCode: string;
    item: SmrterTriageItem;
    envelope?: StructuralEnvelope;
  }): Promise<IssueFilingResult | null> {
    const request: IssueFilingRequest = {
      mode: input.mode,
      tenantId: input.tenantId,
      projectId: input.projectId,
      scope: input.scope,
      fingerprint: input.fingerprint,
      packageOrClass: input.packageOrClass,
      promptKey: input.promptKey,
      failureCode: input.failureCode,
      occurrences: input.item.occurrences,
      windowRate: input.item.windowRate,
      summary: input.item.summary,
      evidenceRefs:
        input.mode === 'smrt-internals' ? [] : input.item.getEvidenceRefs(),
      ...(input.envelope ? { structuralEnvelope: input.envelope } : {}),
    };

    if (this.options.issueFilingAdapter) {
      return this.options.issueFilingAdapter.fileIssue(request);
    }

    if (input.tenantId === null) {
      return null;
    }

    const tenantId = input.tenantId;
    return inOptionalTenant(tenantId, async () => {
      let validProjectId: string | undefined;
      if (input.projectId) {
        const project = await this.collections.projects.findOne({
          where: { id: input.projectId, tenantId },
        });
        if (project) validProjectId = String(project.id);
      }

      const created = await this.collections.issues.create({
        tenantId,
        ...(validProjectId ? { projectId: validProjectId } : {}),
        title: `[smrter triage] ${input.failureCode} in ${input.packageOrClass || input.scope}`,
        body: `${input.item.summary}\n\nFingerprint: \`${input.fingerprint}\``,
        state: 'open',
        labels: ['smrter:triage', 'rung:1'],
      });
      await created.save();
      return {
        destinationRef: {
          sourceType: PROJECT_SOURCE_TYPES.workItem,
          sourceId: String(created.id),
          revision: created.version,
        },
      };
    });
  }

  private async reopenOrFileRung1Issue(input: {
    mode: TriageMode;
    tenantId: string | null;
    projectId: string;
    scope: string;
    fingerprint: string;
    packageOrClass: string;
    promptKey: string;
    failureCode: string;
    item: SmrterTriageItem;
    envelope?: StructuralEnvelope;
  }): Promise<{ filedNew: boolean }> {
    const existingRef = input.item.getDestinationRef();
    if (!existingRef) {
      const filed = await this.fileRung1Issue(input);
      if (filed) {
        input.item.setDestinationRef(filed.destinationRef);
        return { filedNew: true };
      }
      return { filedNew: false };
    }

    if (this.options.issueFilingAdapter?.reopenIssue) {
      const updated = await this.options.issueFilingAdapter.reopenIssue({
        mode: input.mode,
        tenantId: input.tenantId,
        projectId: input.projectId,
        scope: input.scope,
        fingerprint: input.fingerprint,
        packageOrClass: input.packageOrClass,
        promptKey: input.promptKey,
        failureCode: input.failureCode,
        occurrences: input.item.occurrences,
        windowRate: input.item.windowRate,
        summary: input.item.summary,
        evidenceRefs:
          input.mode === 'smrt-internals' ? [] : input.item.getEvidenceRefs(),
        ...(input.envelope ? { structuralEnvelope: input.envelope } : {}),
        previousDestinationRef: existingRef,
      });
      if (updated?.destinationRef) {
        input.item.setDestinationRef(updated.destinationRef);
      }
      return { filedNew: false };
    }

    if (
      input.tenantId !== null &&
      existingRef.sourceType === PROJECT_SOURCE_TYPES.workItem
    ) {
      const tenantId = input.tenantId;
      await inOptionalTenant(tenantId, async () => {
        const issue = await this.collections.issues.findOne({
          where: { id: existingRef.sourceId, tenantId },
        });
        if (issue && issue.state === 'closed') {
          issue.state = 'open';
          await issue.save();
          input.item.setDestinationRef({
            sourceType: PROJECT_SOURCE_TYPES.workItem,
            sourceId: String(issue.id),
            revision: issue.version,
          });
        }
      });
    }

    return { filedNew: false };
  }

  private async proposeRung2Instruction(input: {
    tenantId: string;
    projectId: string;
    scope: string;
    fingerprint: string;
    packageOrClass: string;
    promptKey: string;
    bucket: CandidateBucket;
  }): Promise<InstructionProposalResult | null> {
    const principal = this.getReflectionPrincipal(input.tenantId);
    assertUnprivilegedRung2Principal(principal);

    const feedbackRows = input.bucket.feedbackRows ?? [];
    const personaId = input.bucket.personaId ?? '';

    if (this.options.instructionProposalAdapter) {
      return this.options.instructionProposalAdapter.proposeDirective({
        tenantId: input.tenantId,
        projectId: input.projectId,
        scope: input.scope,
        fingerprint: input.fingerprint,
        personaId,
        packageOrClass: input.packageOrClass,
        promptKey: input.promptKey,
        feedback: feedbackRows,
        principal,
      });
    }

    if (!personaId) return null;

    return inOptionalTenant(input.tenantId, async () => {
      const persona = await this.collections.personas.findOne({
        where: { id: personaId, tenantId: input.tenantId },
      });
      if (!persona) return null;

      const corrections = feedbackRows
        .map((row) => row.getCorrectionValue()?.trim())
        .filter((val): val is string => Boolean(val));
      const proposedInstructions =
        corrections.length > 0
          ? [persona.instructions?.trim(), ...corrections]
              .filter(Boolean)
              .join('\n\n')
          : `${(persona.instructions ?? '').trim()}\n\n[Pending human review: address ${feedbackRows.length} negative feedback signals on ${input.promptKey || persona.name || personaId}]`.trim();

      const proposalFp = computeDirectiveFingerprint(
        personaId,
        input.promptKey,
        proposedInstructions,
      );
      const existing = await this.collections.proposals.findByFingerprint(
        personaId,
        proposalFp,
      );
      if (existing.length > 0) {
        const first = existing[0]!;
        return {
          destinationRef: {
            sourceType: DIRECTIVE_PROPOSAL_SOURCE_TYPE,
            sourceId: String(first.id),
            revision: 1,
          },
          proposal: first,
        };
      }

      // Create an inert `status: 'pending'` DirectiveProposal under the
      // unprivileged reflection principal (activatedOverrideId remains null!).
      const proposal = await this.collections.proposals.create({
        tenantId: input.tenantId,
        personaId,
        agentClass: persona.agentClass ?? input.packageOrClass,
        promptKey: input.promptKey,
        proposedInstructions,
        currentInstructions: persona.instructions ?? '',
        rationale: `Consolidated ${feedbackRows.length} human negative/correction feedback signals during periodic triage (${input.scope}).`,
        status: 'pending',
        fingerprint: proposalFp,
        confidence: 0.5,
        proposedBy: principal.id ?? 'smrter-triage-runner',
        evidence: JSON.stringify({
          feedbackIds: feedbackRows
            .map((f) => (f.id ? String(f.id) : ''))
            .filter(Boolean),
          notes: [`triageFingerprint:${input.fingerprint}`],
        }),
      });
      await proposal.save();

      return {
        destinationRef: {
          sourceType: DIRECTIVE_PROPOSAL_SOURCE_TYPE,
          sourceId: String(proposal.id),
          revision: 1,
        },
        proposal,
      };
    });
  }

  private async emitDownstreamRungOutputs(input: {
    mode: TriageMode;
    tenantId: string | null;
    projectId: string;
    scope: string;
    bucket: CandidateBucket;
    item: SmrterTriageItem;
    packageOrClass: string;
    promptKey: string;
    failureCode: string;
    envelope?: StructuralEnvelope;
    recommendations: TierBindingRecommendation[];
    modelGapNominations: ModelGapNomination[];
  }): Promise<void> {
    const itemRef: ScopedReference = {
      sourceType: SMRTER_TRIAGE_SOURCE_TYPE,
      sourceId: String(input.item.id),
      revision: input.item.revision,
    };

    if (input.bucket.category === 'tier-drift') {
      input.recommendations.push({
        fingerprint: input.item.fingerprint,
        scope: input.scope,
        packageOrClass: input.packageOrClass,
        promptKey: input.promptKey,
        failureCode:
          input.failureCode === 'tier-overprovisioned'
            ? 'tier-overprovisioned'
            : 'tier-fallback-drift',
        currentTierOrModel:
          input.mode === 'smrt-internals'
            ? 'structural'
            : (input.bucket.currentTierOrModel ?? 'unknown'),
        recommendedAction:
          input.bucket.recommendedAction ?? 'promote-tier-or-provider',
        calls: input.bucket.counts.totalCalls,
        fallbackRate: input.bucket.fallbackRate ?? input.item.windowRate,
        passRate: input.bucket.passRate ?? 1.0,
        triageItemRef: itemRef,
      });
      return;
    }

    if (input.bucket.category === 'model-gap') {
      const nomination: ModelGapNomination = {
        tenantId: input.tenantId,
        projectId: input.projectId,
        scope: input.scope,
        fingerprint: input.item.fingerprint,
        packageOrClass: input.packageOrClass,
        promptKey: input.promptKey,
        templateHash:
          input.mode === 'smrt-internals'
            ? (input.envelope?.templateHash ?? null)
            : input.bucket.templateHash,
        failureCode:
          input.failureCode === 'teacher-rescue'
            ? 'teacher-rescue'
            : 'repair-loop',
        occurrences: input.item.occurrences,
        windowRate: input.item.windowRate,
        // Strictly omit raw source call/run IDs in smrt-internals mode.
        callIds:
          input.mode === 'smrt-internals'
            ? []
            : [...(input.bucket.callIds ?? [])],
        runIds:
          input.mode === 'smrt-internals'
            ? []
            : [...(input.bucket.runIds ?? [])],
        triageItemRef: itemRef,
        ...(input.envelope ? { structuralEnvelope: input.envelope } : {}),
      };
      input.modelGapNominations.push(nomination);

      const sinks: ModelGapNominationSink[] = [
        ...(this.options.onModelGapNomination
          ? [this.options.onModelGapNomination]
          : []),
        ...globalModelGapSinks,
      ];
      for (const sink of sinks) {
        try {
          await sink(nomination);
        } catch {
          // Isolate nomination sink errors so triage persistence never rolls back.
        }
      }
    }
  }

  private async loadRunTags(
    runIds: readonly string[],
  ): Promise<Map<string, Record<string, unknown>>> {
    const out = new Map<string, Record<string, unknown>>();
    if (runIds.length === 0) return out;
    try {
      const marks = runIds.map((_, idx) => `$${idx + 1}`).join(', ');
      const rows = getRows(
        await this.db.query(
          `SELECT id, tags FROM _smrt_ai_runs WHERE id IN (${marks})`,
          ...runIds,
        ),
      );
      for (const row of rows) {
        const id = String(row.id ?? '');
        if (!id) continue;
        out.set(id, parseJsonObject(row.tags));
      }
    } catch {
      // `_smrt_ai_runs` may not exist yet.
    }
    return out;
  }

  private async loadUsageSignals(
    tenantId: string | null,
    since: Date | undefined,
    until: Date,
  ): Promise<TriageUsageSignal[]> {
    try {
      const conditions: string[] = [];
      const params: unknown[] = [];
      if (tenantId === null) {
        conditions.push('tenant_id IS NULL');
      } else {
        params.push(tenantId);
        conditions.push(`tenant_id = $${params.length}`);
      }
      if (since) {
        params.push(since.toISOString());
        conditions.push(`created_at >= $${params.length}`);
      }
      params.push(until.toISOString());
      conditions.push(`created_at <= $${params.length}`);
      params.push(1000);

      const rows = getRows(
        await this.db.query(
          `SELECT id, provider, model, operation, class_name, tenant_id, tags,
                  created_at, prompt_key, tier_requested, tier_resolved,
                  run_id, call_id, entry_call_id, template_hash,
                  step_instance_id, attempt, duration
             FROM _smrt_ai_usage
            WHERE ${conditions.join(' AND ')}
            ORDER BY created_at DESC, id DESC
            LIMIT $${params.length}`,
          ...params,
        ),
      );

      return rows.map((row) => ({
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
        tags: parseJsonObject(row.tags),
        createdAt: toDate(row.created_at),
      }));
    } catch {
      return [];
    }
  }

  private async loadJobSignals(
    tenantId: string | null,
    since: Date | undefined,
    until: Date,
  ): Promise<TriageJobSignal[]> {
    try {
      const conditions: string[] = [];
      const params: unknown[] = [];
      if (tenantId === null) {
        conditions.push('tenant_id IS NULL');
      } else {
        params.push(tenantId);
        conditions.push(`CAST(tenant_id AS VARCHAR) = $${params.length}`);
      }
      if (since) {
        params.push(since.toISOString());
        conditions.push(
          `COALESCE(completed_at, updated_at, created_at) >= $${params.length}`,
        );
      }
      params.push(until.toISOString());
      conditions.push(
        `COALESCE(completed_at, updated_at, created_at) <= $${params.length}`,
      );
      params.push(1000);

      const rows = getRows(
        await this.db.query(
          `SELECT CAST(id AS VARCHAR) AS id,
                  CAST(tenant_id AS VARCHAR) AS tenant_id,
                  queue, object_type, object_id, method, args, status,
                  attempts, max_attempts, timeout, last_error,
                  created_at, updated_at, completed_at
             FROM _smrt_jobs
            WHERE ${conditions.join(' AND ')}
            ORDER BY COALESCE(completed_at, updated_at, created_at) DESC, id DESC
            LIMIT $${params.length}`,
          ...params,
        ),
      );

      return rows.map((row) => {
        const args = parseJsonObject(row.args);
        return {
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
        };
      });
    } catch {
      return [];
    }
  }

  private async loadFeedbackSignals(
    tenantId: string,
    since: Date | undefined,
    until: Date,
  ): Promise<Feedback[]> {
    return inOptionalTenant(tenantId, async () => {
      try {
        const items = await this.collections.feedback.list({
          where: { tenantId },
          orderBy: 'created_at DESC',
          limit: 500,
        });
        return items.filter((item) => {
          if ((item.tenantId ?? null) !== tenantId) return false;
          const ts = item.created_at ? toDate(item.created_at).getTime() : 0;
          if (since && ts < since.getTime()) return false;
          if (ts > until.getTime()) return false;
          return true;
        });
      } catch {
        return [];
      }
    });
  }

  private async loadPassedCheckRunIds(
    runIds: readonly string[],
  ): Promise<Set<string>> {
    const out = new Set<string>();
    if (runIds.length === 0) return out;
    try {
      const marks = runIds.map((_, idx) => `$${idx + 1}`).join(', ');
      const rows = getRows(
        await this.db.query(
          `SELECT DISTINCT run_id FROM _smrt_ai_run_events
            WHERE run_id IN (${marks}) AND type = 'check' AND status = 'passed'`,
          ...runIds,
        ),
      );
      for (const row of rows) {
        if (row.run_id) out.add(String(row.run_id));
      }
    } catch {
      // Ignore if table not present.
    }
    return out;
  }

  private async loadEvaluatedTargets(
    tenantId: string | null,
    callIds: readonly string[],
    runIds: readonly string[],
  ): Promise<{
    positiveCalls: Set<string>;
    negativeCalls: Set<string>;
    positiveRuns: Set<string>;
    negativeRuns: Set<string>;
  }> {
    const positiveCalls = new Set<string>();
    const negativeCalls = new Set<string>();
    const positiveRuns = new Set<string>();
    const negativeRuns = new Set<string>();
    if (callIds.length === 0 && runIds.length === 0) {
      return { positiveCalls, negativeCalls, positiveRuns, negativeRuns };
    }
    try {
      const params: unknown[] = [];
      let tenantSql: string;
      if (tenantId === null) {
        tenantSql = 'tenant_id IS NULL';
      } else {
        params.push(tenantId);
        tenantSql = `tenant_id = $${params.length}`;
      }
      const rows = getRows(
        await this.db.query(
          `SELECT call_id, run_id, label, value, value_type
             FROM _smrt_ai_evaluations
            WHERE ${tenantSql}
            ORDER BY created_at DESC
            LIMIT 1000`,
          ...params,
        ),
      );
      const callSet = new Set(callIds);
      const runSet = new Set(runIds);
      for (const row of rows) {
        const label = String(row.label ?? '').toLowerCase();
        const numVal =
          row.value_type === 'number' && row.value !== null
            ? Number(row.value)
            : null;
        const isPositive =
          label === 'good' ||
          label === 'accepted' ||
          label === 'accept' ||
          (numVal !== null && Number.isFinite(numVal) && numVal >= 0.8);
        const isNegative =
          label === 'wrong' ||
          label === 'rejected' ||
          label === 'reject' ||
          (numVal !== null && Number.isFinite(numVal) && numVal <= 0.2);

        const cid = row.call_id ? String(row.call_id) : '';
        const rid = row.run_id ? String(row.run_id) : '';
        if (cid && callSet.has(cid)) {
          if (isPositive) positiveCalls.add(cid);
          if (isNegative) negativeCalls.add(cid);
        }
        if (rid && runSet.has(rid)) {
          if (isPositive) positiveRuns.add(rid);
          if (isNegative) negativeRuns.add(rid);
        }
      }
    } catch {
      // Ignore if evaluations table is absent.
    }
    return { positiveCalls, negativeCalls, positiveRuns, negativeRuns };
  }
}
