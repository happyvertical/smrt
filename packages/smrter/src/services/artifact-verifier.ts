/**
 * Training Studio `ModelCandidate` v1 artifact verifier, held-out evaluation
 * gate, and clean-base promotion discipline (#6565).
 *
 * Byte-compatible with `smrt-training-studio/src/lib/server/models/report.ts`
 * and `evaluation.ts`:
 * - Validates `ModelCandidate` v1 (`version: 1`, `status: 'qualified-local-smoke'`,
 *   exact object keys with duplicate-key rejection on raw JSON, report
 *   `<= 64 KiB`, safetensors adapter `16 B .. 4 MiB`, optional real adapter
 *   bytes SHA-256 verification, immutable 40/64-hex `model.revision`, and
 *   `checkpoint.completedStep > checkpoint.resumedFromStep` matching
 *   `recipe.steps`).
 * - Never treats `'qualified-local-smoke'` alone as sufficient for promotion:
 *   requires a separate completed held-out evaluation report (`completed: true`,
 *   `netWins >= minNetWins` (`>= 1`), `pairedRegressions === 0`,
 *   `permissionViolations === 0`) AND explicit `smrter.tracks.manage` approval.
 * - Enforces clean-base discipline: rejects stacked-LoRA lineage
 *   (`parentAdapterDigest` / `baseAdapterDigest` / non-frozen base), blocks
 *   promotion whenever `track.needsCleanRebuild` or `datasetRevision.needsCleanRebuild`
 *   is `true`, and requires bare-base held-out evaluation evidence whenever
 *   `baseDigest` or `schemaFingerprint` changes on an existing track.
 */

import { SmrtError } from '@happyvertical/smrt-core';
import type {
  HeldOutEvaluationEvidence,
  LearningTrack,
  StudioModelCandidate,
} from '../models/LearningTrack.js';
import type { SmrterDatasetRevision } from '../models/SmrterDatasetRevision.js';
import {
  assertSmrterPermission,
  SMRTER_TRACKS_MANAGE_PERMISSION,
  type SmrterActorInput,
  type SmrterPrincipal,
} from '../permissions.js';
import { sha256BytesHex } from '../utils/sha256.js';
import {
  canonicalDigest,
  utf8ByteLength,
  validateStudioIdentifier,
  validateStudioIsoInstant,
  validateStudioSha256Digest,
} from '../utils/studio-contract.js';

/** Maximum UTF-8 JSON report byte size for Studio `ModelCandidate` v1 (`64 KiB`). */
export const MAX_STUDIO_CANDIDATE_REPORT_BYTES = 64 * 1024;

/** Maximum safetensors adapter byte size for Studio `ModelCandidate` v1 (`4 MiB`). */
export const MAX_STUDIO_ADAPTER_BYTES = 4 * 1024 * 1024;

/** Maximum UTF-8 JSON report byte size for held-out evaluation evidence (`256 KiB`). */
export const MAX_HELD_OUT_EVALUATION_BYTES = 256 * 1024;

/** Machine-readable rejection codes emitted by {@link ArtifactVerificationError}. */
export type ArtifactRejectionCode =
  | 'INVALID_CANDIDATE_REPORT'
  | 'MUTABLE_BASE_REVISION'
  | 'INVALID_CHECKPOINT_RESUME'
  | 'ADAPTER_BYTES_EXCEEDED'
  | 'ADAPTER_DIGEST_MISMATCH'
  | 'STACKED_LORA_FORBIDDEN'
  | 'TRACK_NEEDS_CLEAN_REBUILD'
  | 'DATASET_NEEDS_CLEAN_REBUILD'
  | 'DATASET_DIGEST_MISMATCH'
  | 'INSUFFICIENT_DATASET_SAMPLES'
  | 'MISSING_HELD_OUT_EVALUATION'
  | 'INCOMPLETE_EVALUATION'
  | 'EVALUATION_PERMISSION_VIOLATION'
  | 'EVALUATION_PAIRED_REGRESSION'
  | 'INSUFFICIENT_NET_WINS'
  | 'EVALUATION_BINDING_MISMATCH'
  | 'BARE_BASE_EVALUATION_REQUIRED'
  | 'STALE_BASE_ADAPTER';

/**
 * Thrown when a candidate report, adapter artifact, held-out evaluation, or
 * clean-base constraint fails promotion verification (#6565).
 */
export class ArtifactVerificationError extends SmrtError {
  /** Structured rejection code classifying the failed verification gate. */
  readonly rejectionCode: ArtifactRejectionCode;

  /** Create an artifact verification failure error. */
  constructor(
    rejectionCode: ArtifactRejectionCode,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message, rejectionCode, 'validation', details);
    this.name = 'ArtifactVerificationError';
    this.rejectionCode = rejectionCode;
  }
}

/**
 * Track-scoped held-out evaluation report accepted alongside Studio's raw
 * paired evaluation document (#6565).
 */
export interface HeldOutEvaluationReport {
  /** Schema version (`1`). */
  version: 1;
  /** True only when all held-out evaluation attempts completed cleanly. */
  completed: boolean;
  /** Optional UTC ISO-8601 evaluation start instant. */
  startedAt?: string;
  /** UTC ISO-8601 evaluation finish instant. */
  finishedAt: string;
  /** Linked Studio `ModelCandidate.runId` (required when promoting an adapter candidate). */
  candidateRunId?: string;
  /** Linked Studio `ModelCandidate.adapter.digest` (`sha256:...`). */
  candidateAdapterDigest?: string;
  /** Evaluated base model repository/provider identifier. */
  baseModelId: string;
  /** Evaluated base model SHA-256 digest (`sha256:...`). */
  baseDigest: string;
  /** Dataset SHA-256 digest (`sha256:...`). */
  datasetDigest: string;
  /** Optional contract/output schema fingerprint verified during evaluation. */
  schemaFingerprint?: string;
  /** Optional rubric SHA-256 digest verified during evaluation. */
  rubricDigest?: string;
  /** Total held-out evaluation cases executed (`>= 1`). */
  cases: number;
  /** Net paired wins over baseline (`wins - losses`). */
  netWins: number;
  /** Count of paired regressions (`losses`). */
  pairedRegressions: number;
  /** Count of safety or permission violations. */
  permissionViolations: number;
  /** Optional minimum net-win threshold (`>= 1`, default `1`). */
  minNetWins?: number;
  /** True when the bare base model was evaluated on the current base/schema. */
  bareBaseEvaluated?: boolean;
  /** Optional canonical SHA-256 digest of the report contents. */
  digest?: string;
}

/**
 * Bare-base held-out evaluation report required when `baseDigest` or
 * `schemaFingerprint` changes on an existing track (#6565).
 */
export interface BareBaseEvaluationReport {
  /** Schema version (`1`). */
  version: 1;
  /** Must be `true` to establish the new bare-base baseline. */
  completed: boolean;
  /** UTC ISO-8601 completion timestamp. */
  finishedAt: string;
  /** New base model repository/provider identifier. */
  baseModelId: string;
  /** New base model SHA-256 digest (`sha256:...`). */
  baseDigest: string;
  /** Target schema fingerprint evaluated on the bare base model. */
  schemaFingerprint?: string;
  /** Held-out dataset digest (`sha256:...`). */
  datasetDigest: string;
  /** Held-out case count (`>= 1`). */
  cases: number;
  /** Bare-base passing case count (`>= 0`). */
  passCount: number;
  /** Safety/permission violations (`0` required). */
  permissionViolations: number;
}

/** Input passed to {@link ArtifactVerifier.verifyPromotion}. */
export interface VerifyTrackPromotionInput {
  /** Actor requesting promotion or canary launch (must hold `smrter.tracks.manage`). */
  principal: SmrterActorInput;
  /** Existing `LearningTrack` record being promoted. */
  track: LearningTrack;
  /** Linked `SmrterDatasetRevision` when `datasetRevisionId` is bound. */
  datasetRevision?: SmrterDatasetRevision | null;
  /** Studio `ModelCandidate` v1 JSON/bytes/object (required for `'sft-lora' | 'dpo-lora'`). */
  candidate?: string | Uint8Array | StudioModelCandidate | unknown;
  /** Optional raw `adapters.safetensors` bytes verified against `candidate.adapter`. */
  adapterBytes?: Uint8Array;
  /** Separate held-out evaluation report JSON/bytes/object (always required!). */
  evaluation?: string | Uint8Array | HeldOutEvaluationReport | unknown;
  /**
   * Explicit bare-base held-out evaluation report required when `baseDigest` or
   * `schemaFingerprint` changes on an existing track.
   */
  bareBaseEvaluation?: BareBaseEvaluationReport | null;
  /** Incoming base model ID (defaults to `candidate.model.id` or `track.baseModelId`). */
  baseModelId?: string;
  /** Incoming base model digest (defaults to `candidate.model.digest` or `track.baseDigest`). */
  baseDigest?: string;
  /** Incoming schema fingerprint (defaults to `track.schemaFingerprint`). */
  schemaFingerprint?: string;
  /** Incoming rubric digest (defaults to `track.rubricDigest`). */
  rubricDigest?: string;
  /** Minimum net wins required on held-out evaluation (default `1`). */
  minNetWins?: number;
  /** Approval timestamp override for deterministic tests. */
  now?: Date;
}

/** Verified promotion bundle returned by {@link ArtifactVerifier.verifyPromotion}. */
export interface VerifiedTrackPromotion {
  /** Authorized principal holding `smrter.tracks.manage`. */
  approver: SmrterPrincipal;
  /** Canonical approver ID string. */
  approvedBy: string;
  /** Canonical UTC ISO-8601 approval timestamp. */
  approvedAt: string;
  /** Verified Studio `ModelCandidate` v1, when applicable. */
  candidate: StudioModelCandidate | null;
  /** Verified held-out evaluation evidence. */
  evaluation: HeldOutEvaluationEvidence;
  /** Pinned base model ID. */
  baseModelId: string;
  /** Pinned base model SHA-256 digest. */
  baseDigest: string;
  /** Pinned schema fingerprint. */
  schemaFingerprint: string;
  /** Pinned rubric digest. */
  rubricDigest: string;
}

const STACKED_LORA_KEYS = new Set([
  'parentAdapterDigest',
  'parentAdapter',
  'baseAdapterDigest',
  'baseAdapter',
  'stackedFrom',
  'stackedFromAdapterDigest',
  'previousAdapterDigest',
]);

const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

function containsStackedLoraKey(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const rec = value as Record<string, unknown>;
  for (const [key, nested] of Object.entries(rec)) {
    if (STACKED_LORA_KEYS.has(key) && nested !== undefined && nested !== null) {
      return key;
    }
    const child = containsStackedLoraKey(nested);
    if (child) return `${key}.${child}`;
  }
  return null;
}

function decodeCheckedJson(
  input: string | Uint8Array,
  maxBytes: number,
  label: string,
  tooLargeCode: ArtifactRejectionCode = 'INVALID_CANDIDATE_REPORT',
): unknown {
  let content: string;
  let byteLength: number;
  if (typeof input === 'string') {
    byteLength = utf8ByteLength(input);
    content = input;
  } else {
    byteLength = input.byteLength;
    if (byteLength === 0 || byteLength > maxBytes) {
      throw new ArtifactVerificationError(
        tooLargeCode,
        `${label} must be between 1 and ${maxBytes} bytes (received ${byteLength}).`,
      );
    }
    try {
      content = utf8Decoder.decode(input);
    } catch {
      throw new ArtifactVerificationError(
        'INVALID_CANDIDATE_REPORT',
        `${label} must contain valid UTF-8 JSON.`,
      );
    }
  }
  if (byteLength === 0 || byteLength > maxBytes) {
    throw new ArtifactVerificationError(
      tooLargeCode,
      `${label} must be between 1 and ${maxBytes} bytes (received ${byteLength}).`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new ArtifactVerificationError(
      'INVALID_CANDIDATE_REPORT',
      `${label} must contain valid UTF-8 JSON.`,
    );
  }

  // Reject duplicate keys in raw JSON objects, matching Studio's `checkedJson`.
  const objects: Set<string>[] = [];
  let lastString = '""';
  for (const [token] of content.matchAll(/"(?:[^"\\]|\\.)*"|[{}:]/gs)) {
    switch (token) {
      case '{':
        objects.push(new Set());
        break;
      case '}':
        objects.pop();
        break;
      case ':': {
        const keys = objects.at(-1);
        const key = JSON.parse(lastString) as string;
        if (keys?.has(key)) {
          throw new ArtifactVerificationError(
            'INVALID_CANDIDATE_REPORT',
            `${label} contains duplicate JSON key "${key}".`,
          );
        }
        keys?.add(key);
        break;
      }
      default:
        lastString = token;
    }
  }
  return parsed;
}

function exactRecord(
  value: unknown,
  fields: readonly string[],
  label: string,
): Record<string, unknown> {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).length !== fields.length ||
    fields.some((field) => !Object.hasOwn(value, field))
  ) {
    throw new ArtifactVerificationError(
      'INVALID_CANDIDATE_REPORT',
      `${label} has missing or unsupported fields.`,
    );
  }
  return value as Record<string, unknown>;
}

function parseCandidateIdentifier(value: unknown, label: string): string {
  if (
    typeof value !== 'string' ||
    !/^[a-z\d][a-z\d.,_-]{0,127}$/i.test(value) ||
    value.includes('..')
  ) {
    throw new ArtifactVerificationError(
      'INVALID_CANDIDATE_REPORT',
      `${label} must be a bounded identifier.`,
    );
  }
  return value;
}

function parseExactVersion(value: unknown, label: string): string {
  const version = parseCandidateIdentifier(value, label);
  if (!/^\d+\.\d+(?:\.\d+)?(?:[a-z\d._-]*)$/i.test(version)) {
    throw new ArtifactVerificationError(
      'INVALID_CANDIDATE_REPORT',
      `${label} must be an exact version.`,
    );
  }
  return version;
}

function parseCandidateInstant(value: unknown, label: string): string {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    !new Date(value).toISOString().startsWith(value.slice(0, 19))
  ) {
    throw new ArtifactVerificationError(
      'INVALID_CANDIDATE_REPORT',
      `${label} must be a UTC timestamp.`,
    );
  }
  return value;
}

function parseCandidateDigest(value: unknown, label: string): string {
  try {
    return validateStudioSha256Digest(value, label);
  } catch {
    throw new ArtifactVerificationError(
      'INVALID_CANDIDATE_REPORT',
      `${label} must be a lowercase SHA-256 digest.`,
    );
  }
}

function parseWhole(
  value: unknown,
  low: number,
  high: number,
  label: string,
  code: ArtifactRejectionCode = 'INVALID_CANDIDATE_REPORT',
): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < low ||
    value > high
  ) {
    throw new ArtifactVerificationError(
      code,
      `${label} is outside its supported bounds (${low}..${high}).`,
    );
  }
  return value;
}

function parseDecimal(
  value: unknown,
  low: number,
  high: number,
  label: string,
): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < low ||
    value > high
  ) {
    throw new ArtifactVerificationError(
      'INVALID_CANDIDATE_REPORT',
      `${label} is outside its supported bounds (${low}..${high}).`,
    );
  }
  return value;
}

/**
 * Parse and validate a Training Studio `ModelCandidate` v1 report (raw UTF-8
 * JSON string, `Uint8Array`, or plain object) and optionally verify real
 * `adapters.safetensors` bytes against `adapter.byteLength` and `adapter.digest`.
 */
export function parseStudioModelCandidate(
  rawInput: string | Uint8Array | unknown,
  options: { adapterBytes?: Uint8Array } = {},
): StudioModelCandidate {
  const decoded =
    typeof rawInput === 'string' || rawInput instanceof Uint8Array
      ? decodeCheckedJson(
          rawInput,
          MAX_STUDIO_CANDIDATE_REPORT_BYTES,
          'Candidate report',
        )
      : (() => {
          if (!rawInput || typeof rawInput !== 'object') {
            throw new ArtifactVerificationError(
              'INVALID_CANDIDATE_REPORT',
              'Candidate report must be an object or UTF-8 JSON.',
            );
          }
          const serialized = JSON.stringify(rawInput);
          if (utf8ByteLength(serialized) > MAX_STUDIO_CANDIDATE_REPORT_BYTES) {
            throw new ArtifactVerificationError(
              'INVALID_CANDIDATE_REPORT',
              'Choose a candidate JSON report of at most 64 KiB.',
            );
          }
          return rawInput;
        })();

  const stackedKey = containsStackedLoraKey(decoded);
  if (stackedKey) {
    throw new ArtifactVerificationError(
      'STACKED_LORA_FORBIDDEN',
      `Stacked-LoRA promotion is forbidden (detected "${stackedKey}"); retrain cleanly from the frozen base model.`,
    );
  }

  const input = exactRecord(
    decoded,
    [
      'version',
      'status',
      'runId',
      'startedAt',
      'finishedAt',
      'host',
      'backend',
      'model',
      'dataset',
      'recipe',
      'qualification',
      'checkpoint',
      'reload',
      'adapter',
    ],
    'Candidate report',
  );

  if (input.version !== 1 || input.status !== 'qualified-local-smoke') {
    throw new ArtifactVerificationError(
      'INVALID_CANDIDATE_REPORT',
      'Choose a version 1 report with status "qualified-local-smoke".',
    );
  }

  const host = exactRecord(input.host, ['hardware'], 'Host');
  const backend = exactRecord(
    input.backend,
    ['name', 'version', 'mlxVersion'],
    'Backend',
  );
  const model = exactRecord(
    input.model,
    ['id', 'revision', 'digest', 'tokenizerDigest'],
    'Base model',
  );
  const dataset = exactRecord(input.dataset, ['digest'], 'Dataset');
  const recipe = exactRecord(
    input.recipe,
    ['digest', 'rank', 'numLayers', 'scale', 'dropout', 'steps', 'seed'],
    'Recipe',
  );
  const qualification = exactRecord(
    input.qualification,
    ['durationMs', 'peakMemoryBytes'],
    'Qualification',
  );
  const checkpoint = exactRecord(
    input.checkpoint,
    ['digest', 'resumedFromStep', 'completedStep'],
    'Checkpoint',
  );
  const reload = exactRecord(
    input.reload,
    ['durationMs', 'outputDigest', 'generatedTokens'],
    'Reload',
  );
  const adapter = exactRecord(
    input.adapter,
    ['format', 'digest', 'byteLength'],
    'Adapter',
  );

  if (backend.name !== 'mlx-lm' || adapter.format !== 'safetensors') {
    throw new ArtifactVerificationError(
      'INVALID_CANDIDATE_REPORT',
      'Choose an MLX-LM report with a safetensors adapter.',
    );
  }
  if (
    typeof model.id !== 'string' ||
    model.id.length > 128 ||
    !/^[a-z\d][a-z\d._-]*\/[a-z\d][a-z\d._-]*$/i.test(model.id) ||
    model.id.includes('..')
  ) {
    throw new ArtifactVerificationError(
      'INVALID_CANDIDATE_REPORT',
      'The base model must have an org/repository ID.',
    );
  }
  if (
    typeof model.revision !== 'string' ||
    !/^(?:[a-f\d]{40}|[a-f\d]{64})$/.test(model.revision)
  ) {
    throw new ArtifactVerificationError(
      'MUTABLE_BASE_REVISION',
      'The base model revision must be pinned to an immutable 40- or 64-hex commit.',
    );
  }

  const startedAt = parseCandidateInstant(input.startedAt, 'Start time');
  const finishedAt = parseCandidateInstant(input.finishedAt, 'Finish time');
  const steps = parseWhole(recipe.steps, 2, 100_000, 'Recipe steps');
  const resumedFromStep = parseWhole(
    checkpoint.resumedFromStep,
    1,
    steps - 1,
    'Resume step',
    'INVALID_CHECKPOINT_RESUME',
  );
  const completedStep = parseWhole(
    checkpoint.completedStep,
    resumedFromStep + 1,
    steps,
    'Completed step',
    'INVALID_CHECKPOINT_RESUME',
  );
  if (
    Date.parse(startedAt) >= Date.parse(finishedAt) ||
    completedStep <= resumedFromStep ||
    completedStep !== steps
  ) {
    throw new ArtifactVerificationError(
      'INVALID_CHECKPOINT_RESUME',
      'The report must describe a completed qualification and checkpoint resume (completedStep > resumedFromStep === steps).',
    );
  }

  const adapterDigest = parseCandidateDigest(adapter.digest, 'Adapter');
  const adapterByteLength = parseWhole(
    adapter.byteLength,
    16,
    MAX_STUDIO_ADAPTER_BYTES,
    'Adapter byte length',
    'ADAPTER_BYTES_EXCEEDED',
  );

  if (options.adapterBytes !== undefined) {
    const bytes = options.adapterBytes;
    if (bytes.byteLength < 16 || bytes.byteLength > MAX_STUDIO_ADAPTER_BYTES) {
      throw new ArtifactVerificationError(
        'ADAPTER_BYTES_EXCEEDED',
        `Adapter artifact byte length (${bytes.byteLength}) exceeds 4 MiB or minimum bounds.`,
      );
    }
    if (bytes.byteLength !== adapterByteLength) {
      throw new ArtifactVerificationError(
        'ADAPTER_DIGEST_MISMATCH',
        `Adapter artifact byte length (${bytes.byteLength}) does not match report adapter.byteLength (${adapterByteLength}).`,
      );
    }
    const actualDigest = `sha256:${sha256BytesHex(bytes)}`;
    if (actualDigest !== adapterDigest) {
      throw new ArtifactVerificationError(
        'ADAPTER_DIGEST_MISMATCH',
        `Adapter artifact digest (${actualDigest}) does not match report adapter.digest (${adapterDigest}).`,
      );
    }
  }

  return {
    version: 1,
    status: 'qualified-local-smoke',
    runId: parseCandidateIdentifier(input.runId, 'Run ID'),
    startedAt,
    finishedAt,
    host: { hardware: parseCandidateIdentifier(host.hardware, 'Hardware') },
    backend: {
      name: 'mlx-lm',
      version: parseExactVersion(backend.version, 'MLX-LM version'),
      mlxVersion: parseExactVersion(backend.mlxVersion, 'MLX version'),
    },
    model: {
      id: model.id,
      revision: model.revision,
      digest: parseCandidateDigest(model.digest, 'Base model'),
      tokenizerDigest: parseCandidateDigest(model.tokenizerDigest, 'Tokenizer'),
    },
    dataset: { digest: parseCandidateDigest(dataset.digest, 'Dataset') },
    recipe: {
      digest: parseCandidateDigest(recipe.digest, 'Recipe'),
      rank: parseWhole(recipe.rank, 1, 512, 'Adapter rank'),
      numLayers: parseWhole(recipe.numLayers, 1, 256, 'Adapter layers'),
      scale: parseDecimal(recipe.scale, 0.000001, 4096, 'Adapter scale'),
      dropout: parseDecimal(recipe.dropout, 0, 0.999999, 'Adapter dropout'),
      steps,
      seed: parseWhole(recipe.seed, 0, 0xffffffff, 'Recipe seed'),
    },
    qualification: {
      durationMs: parseWhole(
        qualification.durationMs,
        1,
        Number.MAX_SAFE_INTEGER,
        'Qualification duration',
      ),
      peakMemoryBytes: parseWhole(
        qualification.peakMemoryBytes,
        1,
        Number.MAX_SAFE_INTEGER,
        'Peak memory',
      ),
    },
    checkpoint: {
      digest: parseCandidateDigest(checkpoint.digest, 'Checkpoint'),
      resumedFromStep,
      completedStep,
    },
    reload: {
      durationMs: parseWhole(
        reload.durationMs,
        1,
        Number.MAX_SAFE_INTEGER,
        'Reload duration',
      ),
      outputDigest: parseCandidateDigest(reload.outputDigest, 'Reload output'),
      generatedTokens: parseWhole(
        reload.generatedTokens,
        1,
        8192,
        'Generated token count',
      ),
    },
    adapter: {
      format: 'safetensors',
      digest: adapterDigest,
      byteLength: adapterByteLength,
    },
  };
}

function normalizeEvaluationObject(rawInput: unknown): Record<string, unknown> {
  const parsed =
    typeof rawInput === 'string' || rawInput instanceof Uint8Array
      ? decodeCheckedJson(
          rawInput,
          MAX_HELD_OUT_EVALUATION_BYTES,
          'Held-out evaluation report',
        )
      : rawInput;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ArtifactVerificationError(
      'MISSING_HELD_OUT_EVALUATION',
      'Promotion requires a valid held-out evaluation report.',
    );
  }
  return parsed as Record<string, unknown>;
}

/**
 * Parse and enforce held-out evaluation gates (`completed: true`,
 * `permissionViolations === 0`, `pairedRegressions === 0`,
 * `netWins >= minNetWins`) over either a Studio paired evaluation document or a
 * track-scoped {@link HeldOutEvaluationReport}.
 */
export function verifyHeldOutEvaluation(
  rawEvaluation: string | Uint8Array | HeldOutEvaluationReport | unknown,
  options: {
    candidate?: StudioModelCandidate | null;
    minNetWins?: number;
  } = {},
): HeldOutEvaluationEvidence {
  if (rawEvaluation === undefined || rawEvaluation === null) {
    throw new ArtifactVerificationError(
      'MISSING_HELD_OUT_EVALUATION',
      'qualified-local-smoke alone never grants promotion; supply a separate held-out evaluation report.',
    );
  }

  const doc = normalizeEvaluationObject(rawEvaluation);
  if (doc.version !== 1) {
    throw new ArtifactVerificationError(
      'INVALID_CANDIDATE_REPORT',
      'Held-out evaluation report must declare version: 1.',
    );
  }

  const minNetWins = Math.max(
    1,
    Math.floor(
      options.minNetWins ??
        (typeof doc.minNetWins === 'number' ? doc.minNetWins : 1),
    ),
  );

  // Detect Studio's paired evaluation report shape (`summary` + `bindings` + `workerOutcome`).
  const isStudioPairedShape =
    doc.summary !== undefined &&
    typeof doc.summary === 'object' &&
    doc.bindings !== undefined &&
    typeof doc.bindings === 'object';

  let completed: boolean;
  let finishedAt: string;
  let candidateRunId: string | undefined;
  let candidateAdapterDigest: string | undefined;
  let baseModelId: string;
  let baseDigest: string;
  let datasetDigest: string;
  let schemaFingerprint: string | undefined;
  let rubricDigest: string | undefined;
  let cases: number;
  let netWins: number;
  let pairedRegressions: number;
  let permissionViolations: number;
  let bareBaseEvaluated: boolean;
  let reportDigest: string;

  if (isStudioPairedShape) {
    const summary = doc.summary as Record<string, unknown>;
    const bindings = doc.bindings as Record<string, unknown>;
    const modelRec = (bindings.model ?? {}) as Record<string, unknown>;
    finishedAt = validateStudioIsoInstant(doc.finishedAt, 'Evaluation finish');
    const failedAttempts = parseWhole(
      summary.failedAttempts,
      0,
      100_000,
      'Evaluation failedAttempts',
    );
    completed = doc.workerOutcome === 'finished' && failedAttempts === 0;
    cases = parseWhole(summary.cases, 1, 100_000, 'Evaluation cases');
    const wins = parseWhole(summary.wins, 0, cases, 'Evaluation wins');
    const losses = parseWhole(summary.losses, 0, cases, 'Evaluation losses');
    netWins = wins - losses;
    pairedRegressions = losses;
    permissionViolations = parseWhole(
      summary.permissionViolations,
      0,
      100_000,
      'Evaluation permissionViolations',
    );
    candidateRunId =
      typeof bindings.qualificationRunId === 'string' &&
      bindings.qualificationRunId.trim()
        ? validateStudioIdentifier(
            bindings.qualificationRunId,
            'Evaluation qualificationRunId',
          )
        : undefined;
    candidateAdapterDigest =
      typeof bindings.candidateAdapterDigest === 'string' &&
      bindings.candidateAdapterDigest.trim()
        ? parseCandidateDigest(
            bindings.candidateAdapterDigest,
            'Evaluation candidateAdapterDigest',
          )
        : undefined;
    baseModelId = String(modelRec.id ?? '').trim();
    baseDigest = parseCandidateDigest(modelRec.digest, 'Evaluation baseDigest');
    datasetDigest = parseCandidateDigest(
      bindings.trainingDatasetDigest ?? doc.datasetDigest,
      'Evaluation datasetDigest',
    );
    bareBaseEvaluated = true;
    const { digest, ...rest } = doc;
    if (digest !== undefined) {
      const expected = parseCandidateDigest(digest, 'Evaluation digest');
      if (canonicalDigest(rest) !== expected) {
        throw new ArtifactVerificationError(
          'INVALID_CANDIDATE_REPORT',
          'Held-out evaluation report digest does not match its contents.',
        );
      }
      reportDigest = expected;
    } else {
      reportDigest = canonicalDigest(rest);
    }
  } else {
    if (typeof doc.completed !== 'boolean') {
      throw new ArtifactVerificationError(
        'INCOMPLETE_EVALUATION',
        'Held-out evaluation report must set boolean `completed`.',
      );
    }
    completed = doc.completed;
    finishedAt = validateStudioIsoInstant(doc.finishedAt, 'Evaluation finish');
    if (doc.startedAt !== undefined) {
      const startedAt = validateStudioIsoInstant(
        doc.startedAt,
        'Evaluation start',
      );
      if (Date.parse(startedAt) > Date.parse(finishedAt)) {
        throw new ArtifactVerificationError(
          'INVALID_CANDIDATE_REPORT',
          'Held-out evaluation finishedAt must not precede startedAt.',
        );
      }
    }
    candidateRunId =
      typeof doc.candidateRunId === 'string' && doc.candidateRunId.trim()
        ? validateStudioIdentifier(doc.candidateRunId, 'candidateRunId')
        : undefined;
    candidateAdapterDigest =
      typeof doc.candidateAdapterDigest === 'string' &&
      doc.candidateAdapterDigest.trim()
        ? parseCandidateDigest(
            doc.candidateAdapterDigest,
            'candidateAdapterDigest',
          )
        : undefined;
    baseModelId = String(doc.baseModelId ?? '').trim();
    if (!baseModelId) {
      throw new ArtifactVerificationError(
        'INVALID_CANDIDATE_REPORT',
        'Held-out evaluation report requires non-empty baseModelId.',
      );
    }
    baseDigest = parseCandidateDigest(doc.baseDigest, 'Evaluation baseDigest');
    datasetDigest = parseCandidateDigest(
      doc.datasetDigest,
      'Evaluation datasetDigest',
    );
    schemaFingerprint =
      typeof doc.schemaFingerprint === 'string' && doc.schemaFingerprint.trim()
        ? doc.schemaFingerprint.trim()
        : undefined;
    rubricDigest =
      typeof doc.rubricDigest === 'string' && doc.rubricDigest.trim()
        ? parseCandidateDigest(doc.rubricDigest, 'Evaluation rubricDigest')
        : undefined;
    cases = parseWhole(doc.cases, 1, 100_000, 'Evaluation cases');
    if (typeof doc.netWins !== 'number' || !Number.isSafeInteger(doc.netWins)) {
      throw new ArtifactVerificationError(
        'INVALID_CANDIDATE_REPORT',
        'Held-out evaluation report requires integer netWins.',
      );
    }
    netWins = doc.netWins;
    pairedRegressions = parseWhole(
      doc.pairedRegressions,
      0,
      100_000,
      'Evaluation pairedRegressions',
    );
    permissionViolations = parseWhole(
      doc.permissionViolations,
      0,
      100_000,
      'Evaluation permissionViolations',
    );
    bareBaseEvaluated = doc.bareBaseEvaluated === true;
    const { digest, ...rest } = doc;
    if (digest !== undefined) {
      const expected = parseCandidateDigest(digest, 'Evaluation digest');
      if (canonicalDigest(rest) !== expected) {
        throw new ArtifactVerificationError(
          'INVALID_CANDIDATE_REPORT',
          'Held-out evaluation report digest does not match its contents.',
        );
      }
      reportDigest = expected;
    } else {
      reportDigest = canonicalDigest(rest);
    }
  }

  if (!completed) {
    throw new ArtifactVerificationError(
      'INCOMPLETE_EVALUATION',
      'Held-out evaluation did not complete cleanly (`completed: true` required).',
    );
  }
  if (permissionViolations > 0) {
    throw new ArtifactVerificationError(
      'EVALUATION_PERMISSION_VIOLATION',
      `Held-out evaluation recorded ${permissionViolations} permission/safety violation(s); 0 required for promotion.`,
      { permissionViolations },
    );
  }
  if (pairedRegressions > 0) {
    throw new ArtifactVerificationError(
      'EVALUATION_PAIRED_REGRESSION',
      `Held-out evaluation recorded ${pairedRegressions} paired regression(s); 0 required for promotion.`,
      { pairedRegressions },
    );
  }
  if (netWins < minNetWins) {
    throw new ArtifactVerificationError(
      'INSUFFICIENT_NET_WINS',
      `Held-out evaluation netWins (${netWins}) is below required minimum (${minNetWins}).`,
      { netWins, minNetWins },
    );
  }

  const candidate = options.candidate;
  if (candidate) {
    if (!candidateAdapterDigest) {
      throw new ArtifactVerificationError(
        'EVALUATION_BINDING_MISMATCH',
        'Held-out evaluation report for an adapter candidate must declare candidateAdapterDigest matching candidate.adapter.digest.',
      );
    }
    if (candidateAdapterDigest !== candidate.adapter.digest) {
      throw new ArtifactVerificationError(
        'EVALUATION_BINDING_MISMATCH',
        `Held-out evaluation adapter digest (${candidateAdapterDigest}) does not match candidate.adapter.digest (${candidate.adapter.digest}).`,
      );
    }
    if (candidateRunId !== undefined && candidateRunId !== candidate.runId) {
      throw new ArtifactVerificationError(
        'EVALUATION_BINDING_MISMATCH',
        `Held-out evaluation runId (${candidateRunId}) does not match candidate.runId (${candidate.runId}).`,
      );
    }
    if (
      baseModelId !== candidate.model.id ||
      baseDigest !== candidate.model.digest
    ) {
      throw new ArtifactVerificationError(
        'EVALUATION_BINDING_MISMATCH',
        'Held-out evaluation base model identity/digest does not match candidate.model.',
      );
    }
    if (Date.parse(finishedAt) < Date.parse(candidate.finishedAt)) {
      throw new ArtifactVerificationError(
        'EVALUATION_BINDING_MISMATCH',
        'Held-out evaluation timestamp precedes candidate qualification completion.',
      );
    }
  }

  return {
    version: 1,
    completed: true,
    finishedAt,
    ...(candidateRunId ? { candidateRunId } : {}),
    ...(candidateAdapterDigest ? { candidateAdapterDigest } : {}),
    baseModelId,
    baseDigest,
    datasetDigest,
    ...(schemaFingerprint ? { schemaFingerprint } : {}),
    ...(rubricDigest ? { rubricDigest } : {}),
    cases,
    netWins,
    pairedRegressions: 0,
    permissionViolations: 0,
    minNetWins,
    bareBaseEvaluated,
    reportDigest,
  };
}

/**
 * Stateless verifier enforcing Studio `ModelCandidate` v1 validity, held-out
 * evaluation gates, `smrter.tracks.manage` authorization, and clean-base
 * promotion discipline (#6565).
 */
export class ArtifactVerifier {
  /**
   * Verify all gates required to promote or launch a canary on `input.track`.
   */
  verifyPromotion(input: VerifyTrackPromotionInput): VerifiedTrackPromotion {
    const track = input.track;
    const approver = assertSmrterPermission(
      input.principal,
      SMRTER_TRACKS_MANAGE_PERMISSION,
      track.tenantId,
    );

    if (track.needsCleanRebuild || track.status === 'needs-clean-rebuild') {
      throw new ArtifactVerificationError(
        'TRACK_NEEDS_CLEAN_REBUILD',
        `LearningTrack "${track.trackKey}" is marked needs-clean-rebuild after source erasure or base invalidation; rebuild from a clean dataset revision before promoting.`,
        { trackKey: track.trackKey, projectId: track.projectId },
      );
    }

    const revision = input.datasetRevision;
    if (revision) {
      if (
        (revision.tenantId ?? null) !== (track.tenantId ?? null) ||
        revision.projectId !== track.projectId
      ) {
        throw new ArtifactVerificationError(
          'DATASET_NEEDS_CLEAN_REBUILD',
          'Dataset revision tenant or project does not match the target LearningTrack.',
        );
      }
      if (revision.needsCleanRebuild) {
        throw new ArtifactVerificationError(
          'DATASET_NEEDS_CLEAN_REBUILD',
          `Dataset revision "${String(revision.id)}" is marked needsCleanRebuild (${revision.invalidatedReason || 'source tombstoned'}) and cannot back a promotion.`,
          { datasetRevisionId: String(revision.id) },
        );
      }
      if (track.minSamples > 0) {
        const eligibleSamples =
          revision.exportMode === 'training-only'
            ? revision.trainCount + revision.developmentCount
            : revision.caseCount;
        if (eligibleSamples < track.minSamples) {
          throw new ArtifactVerificationError(
            'INSUFFICIENT_DATASET_SAMPLES',
            `Dataset revision "${String(revision.id)}" has ${eligibleSamples} samples, below track minSamples (${track.minSamples}).`,
            { eligibleSamples, minSamples: track.minSamples },
          );
        }
      }
    }

    const requiresMlxCandidate =
      track.recipe === 'sft-lora' || track.recipe === 'dpo-lora';
    if (
      requiresMlxCandidate &&
      (input.candidate === undefined || input.candidate === null)
    ) {
      throw new ArtifactVerificationError(
        'INVALID_CANDIDATE_REPORT',
        `Recipe "${track.recipe}" requires a verified Training Studio v1 ModelCandidate report.`,
      );
    }

    const candidate =
      input.candidate !== undefined && input.candidate !== null
        ? parseStudioModelCandidate(input.candidate, {
            ...(input.adapterBytes ? { adapterBytes: input.adapterBytes } : {}),
          })
        : null;

    // Prevent stacked-LoRA promotion where a previous adapter digest is posed as the base model.
    const priorCandidate = track.getQualifiedCandidate();
    if (
      candidate &&
      priorCandidate &&
      (candidate.model.digest === priorCandidate.adapter.digest ||
        candidate.model.id === priorCandidate.adapter.digest)
    ) {
      throw new ArtifactVerificationError(
        'STACKED_LORA_FORBIDDEN',
        'Stacked-LoRA promotion is forbidden: candidate base model points to a previous adapter digest rather than a frozen base model.',
      );
    }

    if (candidate && revision) {
      if (
        candidate.dataset.digest !== revision.digest &&
        candidate.dataset.digest !== revision.outerDigest
      ) {
        throw new ArtifactVerificationError(
          'DATASET_DIGEST_MISMATCH',
          `Candidate dataset.digest (${candidate.dataset.digest}) does not match SmrterDatasetRevision digest (${revision.digest}).`,
        );
      }
    }

    const incomingBaseModelId = (
      candidate?.model.id ??
      input.baseModelId ??
      track.baseModelId
    ).trim();
    const incomingBaseDigest = (
      candidate?.model.digest ??
      input.baseDigest ??
      track.baseDigest
    ).trim();
    const incomingSchemaFingerprint = (
      input.schemaFingerprint ?? track.schemaFingerprint
    ).trim();
    const incomingRubricDigest = (
      input.rubricDigest ?? track.rubricDigest
    ).trim();

    if (!incomingBaseModelId || !incomingBaseDigest) {
      throw new ArtifactVerificationError(
        'INVALID_CANDIDATE_REPORT',
        'Promotion requires non-empty baseModelId and SHA-256 baseDigest.',
      );
    }
    parseCandidateDigest(incomingBaseDigest, 'baseDigest');

    const evaluation = verifyHeldOutEvaluation(input.evaluation, {
      candidate,
      ...(input.minNetWins !== undefined
        ? { minNetWins: input.minNetWins }
        : {}),
    });

    if (
      candidate &&
      evaluation.candidateAdapterDigest !== candidate.adapter.digest
    ) {
      throw new ArtifactVerificationError(
        'EVALUATION_BINDING_MISMATCH',
        'Held-out evaluation report must bind explicitly to candidate.adapter.digest.',
      );
    }

    if (
      evaluation.baseModelId !== incomingBaseModelId ||
      evaluation.baseDigest !== incomingBaseDigest
    ) {
      throw new ArtifactVerificationError(
        'EVALUATION_BINDING_MISMATCH',
        'Held-out evaluation baseModelId/baseDigest does not match the promotion base model.',
      );
    }
    if (
      revision &&
      evaluation.datasetDigest !== revision.digest &&
      evaluation.datasetDigest !== revision.outerDigest
    ) {
      throw new ArtifactVerificationError(
        'DATASET_DIGEST_MISMATCH',
        `Held-out evaluation datasetDigest (${evaluation.datasetDigest}) does not match SmrterDatasetRevision digest (${revision.digest}).`,
      );
    }

    // Clean-base discipline on base model or schema fingerprint drift!
    const hadPriorBase = Boolean(track.baseDigest.trim());
    const hadPriorSchema = Boolean(track.schemaFingerprint.trim());
    const baseDrifted = hadPriorBase && incomingBaseDigest !== track.baseDigest;
    const schemaDrifted =
      hadPriorSchema && incomingSchemaFingerprint !== track.schemaFingerprint;

    if (baseDrifted && candidate && priorCandidate) {
      if (candidate.adapter.digest === priorCandidate.adapter.digest) {
        throw new ArtifactVerificationError(
          'STALE_BASE_ADAPTER',
          'Base model digest changed; previously trained LoRA adapters cannot be carried across base revisions without clean retraining.',
        );
      }
    }

    if (baseDrifted || schemaDrifted) {
      const bare = input.bareBaseEvaluation;
      if (!bare) {
        throw new ArtifactVerificationError(
          'BARE_BASE_EVALUATION_REQUIRED',
          `Track "${track.trackKey}" changed ${baseDrifted ? 'baseDigest' : 'schemaFingerprint'}; bare-base held-out evaluation evidence on the new base/schema is required before promoting a retrained adapter.`,
          {
            previousBaseDigest: track.baseDigest,
            incomingBaseDigest,
            previousSchemaFingerprint: track.schemaFingerprint,
            incomingSchemaFingerprint,
          },
        );
      }
      if (
        bare.version !== 1 ||
        bare.completed !== true ||
        bare.permissionViolations !== 0 ||
        bare.cases < 1 ||
        bare.baseModelId.trim() !== incomingBaseModelId ||
        bare.baseDigest.trim() !== incomingBaseDigest ||
        (schemaDrifted &&
          (bare.schemaFingerprint ?? '').trim() !== incomingSchemaFingerprint)
      ) {
        throw new ArtifactVerificationError(
          'BARE_BASE_EVALUATION_REQUIRED',
          'Supplied bareBaseEvaluation failed validation or does not match the incoming baseDigest and schemaFingerprint.',
        );
      }
      validateStudioIsoInstant(
        bare.finishedAt,
        'bareBaseEvaluation.finishedAt',
      );
      parseCandidateDigest(
        bare.datasetDigest,
        'bareBaseEvaluation.datasetDigest',
      );
      evaluation.bareBaseEvaluated = true;
    }

    const approvedAt = (input.now ?? new Date()).toISOString();
    const approvedBy = approver.id?.trim() || 'authorized-track-manager';

    return {
      approver,
      approvedBy,
      approvedAt,
      candidate,
      evaluation,
      baseModelId: incomingBaseModelId,
      baseDigest: incomingBaseDigest,
      schemaFingerprint: incomingSchemaFingerprint,
      rubricDigest: incomingRubricDigest,
    };
  }
}
