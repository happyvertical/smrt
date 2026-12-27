/**
 * Training Studio v1 dataset contract, canonical UTF-8 JSON serializer,
 * SHA-256 digest helpers, sensitive-material disclosure scanner, and
 * cross-split near-duplicate isolation validator (#6564).
 *
 * Byte-for-byte compatible with:
 * - `smrt-training-studio/src/lib/domain/canonical.ts`
 * - `smrt-training-studio/src/lib/domain/studio.ts`
 * - `smrt-training-studio/src/lib/server/studio-store.ts`
 * - `smrt-training-studio/training/dataset.py`
 *
 * Pure TypeScript with zero `node:*` imports so `@happyvertical/smrter` remains
 * browser-safe (`pnpm check:node-roots`).
 */

import { sha256Hex } from './sha256.js';

/** Allowed dataset splits in full Training Studio v1 dataset bundles. */
export const STUDIO_DATASET_SPLITS = ['train', 'development', 'test'] as const;

/** Dataset split identifier (`'train' | 'development' | 'test'`). */
export type StudioDatasetSplit = (typeof STUDIO_DATASET_SPLITS)[number];

/** Allowed dataset splits in sealed `training-only` qualification bundles (`training/dataset.py`). */
export const STUDIO_TRAINING_ONLY_SPLITS = ['train', 'development'] as const;

/** Allowed `[REDACTED:<kind>]` redaction marker kinds in Training Studio v1. */
export const STUDIO_REDACTION_KINDS = [
  'email',
  'credential',
  'private-key',
  'local-path',
  'custom',
] as const;

/** Redaction marker category recognized by Training Studio v1. */
export type StudioRedactionKind = (typeof STUDIO_REDACTION_KINDS)[number];

/** Supported dataset export modes (`'full'` for Studio workspace, `'training-only'` for MLX qualification). */
export const SMRTER_EXPORT_MODES = ['full', 'training-only'] as const;

/** Dataset export mode selector. */
export type SmrterExportMode = (typeof SMRTER_EXPORT_MODES)[number];

/** Maximum UTF-8 payload bytes for `'full'` Studio dataset import (`4 MiB`). */
export const MAX_STUDIO_FULL_EXPORT_BYTES = 4 * 1024 * 1024;

/** Maximum UTF-8 payload bytes for `'training-only'` qualification export (`256 KiB`). */
export const MAX_STUDIO_TRAINING_ONLY_EXPORT_BYTES = 256 * 1024;

/** Maximum case count in `'full'` Studio dataset manifests (`1..100`). */
export const MAX_STUDIO_FULL_CASES = 100;

/** Minimum case count in `'training-only'` qualification manifests (`2..32`). */
export const MIN_STUDIO_TRAINING_ONLY_CASES = 2;

/** Maximum case count in `'training-only'` qualification manifests (`2..32`). */
export const MAX_STUDIO_TRAINING_ONLY_CASES = 32;

/** Maximum character length for `prompt` and `expected` in `'full'` mode (`4000`). */
export const MAX_STUDIO_FULL_TEXT_LENGTH = 4000;

/** Maximum character/code-point length for `prompt` and `expected` in `'training-only'` mode (`2000`). */
export const MAX_STUDIO_TRAINING_ONLY_TEXT_LENGTH = 2000;

/** Provenance & redaction review block on a Studio v1 `DatasetCase`. */
export interface StudioDatasetCaseReview {
  source: string;
  sourceDigest: string;
  license: string;
  reviewer: string;
  reviewedAt: string;
  redactions: StudioRedactionKind[];
}

/** Exact Training Studio v1 `DatasetCase` wire record (zero extra keys permitted). */
export interface StudioDatasetCase {
  id: string;
  sourceGroup: string;
  split: StudioDatasetSplit;
  prompt: string;
  expected: string;
  fixtureId: string;
  fixtureVersion: string;
  review: StudioDatasetCaseReview;
}

/** Exact Training Studio v1 `DatasetManifest` wire record (`{ title, cases }`). */
export interface StudioDatasetManifest {
  title: string;
  cases: StudioDatasetCase[];
}

/** Exact Training Studio v1 `dataset` revision record inside `StudioDatasetExport`. */
export interface StudioDatasetRevisionEnvelope {
  id: string;
  digest: string;
  createdAt: string;
  manifest: StudioDatasetManifest;
}

/** Exact Training Studio v1 `StudioDatasetExport` top-level bundle. */
export interface StudioDatasetExport {
  version: 1;
  dataset: StudioDatasetRevisionEnvelope;
  digest: string;
}

/**
 * Validation error matching `StudioValidationError` in `smrt-training-studio`.
 */
export class StudioValidationError extends Error {
  /** Create a Studio contract validation error. */
  constructor(message: string) {
    super(message);
    this.name = 'StudioValidationError';
  }
}

const DIGEST_RE = /^sha256:[a-f0-9]{64}$/;
const IDENTIFIER_RE = /^[a-z0-9][a-z0-9._:/-]{0,119}$/i;
const ISO_INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const LONE_SURROGATE_RE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/**
 * Union of `studio.ts` `SENSITIVE_PATTERNS` and `training/dataset.py`
 * `SECRET_PATTERNS` so any text passing `smrter` passes both validators.
 */
export const STUDIO_SENSITIVE_PATTERNS: readonly RegExp[] = [
  /(?<![\p{L}\d._%+-])[\p{L}\d._%+-]+@[\p{L}\d.-]+\.[\p{L}]{2,}/iu,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/i,
  /\b(?:sk-(?:[a-z0-9]+-)?[a-z0-9_-]{16,}|sk_[a-z0-9_-]{16,}|sk_live_[a-z0-9]{16,}|gh[pousr]_[a-z0-9]{16,}|github_pat_[a-z0-9_]{16,}|AKIA[A-Z0-9]{16})\b/i,
  /\beyJ[a-z0-9_-]{6,}\.[a-z0-9_-]{8,}\.[a-z0-9_-]{8,}\b/i,
  /\bbearer[ \t]+[a-z0-9._~+/-]{8,}/i,
  /\b(?:api[_ -]?key|access[_ -]?token|password|secret|credential|token)\s*["']?\s*[=:]\s*["']?[^\s&"'<>[\]{}]{4,}/i,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/@]+:[^\s/@]+@/i,
  /(?:^|[\s"'(=:])(?:~\/|\/(?:Users|home|tmp|private|var\/folders|Volumes)\/|[a-z]:[\\/])/i,
];

const utf8Encoder = new TextEncoder();

/** Return UTF-8 byte length of `text` without `node:buffer`. */
export function utf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).byteLength;
}

/** Return Unicode code-point count of `text` (matching Python `len(str)`). */
export function unicodeCodePointLength(text: string): number {
  return [...text].length;
}

/**
 * Deterministic sorted-key compact UTF-8 JSON encoder matching both
 * `smrt-training-studio/src/lib/domain/canonical.ts` and Python
 * `json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)`.
 */
export function canonicalJson(value: unknown): string {
  if (
    value === null ||
    typeof value === 'boolean' ||
    typeof value === 'string'
  ) {
    if (typeof value === 'string' && LONE_SURROGATE_RE.test(value)) {
      throw new TypeError('Cannot encode unpaired UTF-16 surrogate in JSON');
    }
    return JSON.stringify(value);
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${Array.from(value, canonicalJson).join(',')}]`;
  }
  if (
    typeof value === 'object' &&
    value !== null &&
    Object.getPrototypeOf(value) === Object.prototype
  ) {
    const record = value as Record<string, unknown>;
    const properties = Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
    return `{${properties.join(',')}}`;
  }
  throw new TypeError('Cannot encode a non-JSON value');
}

/**
 * Compute `sha256:<64-lowercase-hex>` over {@link canonicalJson} of `value`.
 */
export function canonicalDigest(value: unknown): string {
  return `sha256:${sha256Hex(canonicalJson(value))}`;
}

function plainRecord(
  value: unknown,
  field: string,
  keys: readonly string[],
  optionalKeys: readonly string[] = [],
): Record<string, unknown> {
  if (
    typeof value !== 'object' ||
    value === null ||
    Object.getPrototypeOf(value) !== Object.prototype
  ) {
    throw new StudioValidationError(`${field} must be an object`);
  }
  const record = value as Record<string, unknown>;
  const allowed = new Set([...keys, ...optionalKeys]);
  const recordKeys = Object.keys(record);
  if (
    keys.some((key) => !Object.hasOwn(record, key)) ||
    recordKeys.some((key) => !allowed.has(key))
  ) {
    throw new StudioValidationError(
      `${field} must contain only its required fields`,
    );
  }
  return record;
}

function enumValue<T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string,
): T {
  const match = allowed.find((candidate) => candidate === value);
  if (!match) {
    throw new StudioValidationError(
      `${field} must be one of ${allowed.join(', ')}`,
    );
  }
  return match;
}

/**
 * Normalize line endings, trim outer whitespace, reject ASCII control
 * characters (except `\n` and `\t`), DEL (`127`), and unpaired UTF-16
 * surrogates, and enforce character/code-point length bounds.
 */
export function normalizeStudioText(
  value: unknown,
  field: string,
  limit: number,
  options: { allowEmpty?: boolean; checkCodePoints?: boolean } = {},
): string {
  const allowEmpty = options.allowEmpty === true;
  if (typeof value !== 'string' || value.length > limit) {
    throw new StudioValidationError(
      `${field} must be text of at most ${limit} characters`,
    );
  }
  if (
    options.checkCodePoints === true &&
    unicodeCodePointLength(value) > limit
  ) {
    throw new StudioValidationError(
      `${field} must be text of at most ${limit} characters`,
    );
  }
  if (LONE_SURROGATE_RE.test(value)) {
    throw new StudioValidationError(`${field} contains empty or invalid text`);
  }
  const normalized = value.replace(/\r\n?/g, '\n').trim();
  const hasControlCharacter = Array.from(normalized).some((char) => {
    const code = char.charCodeAt(0);
    return (code < 32 && char !== '\n' && char !== '\t') || code === 127;
  });
  if ((!allowEmpty && normalized.length === 0) || hasControlCharacter) {
    throw new StudioValidationError(`${field} contains empty or invalid text`);
  }
  return normalized;
}

/**
 * Scan `value` (after NFKC normalization and Unicode format-character stripping)
 * for raw sensitive material (emails, PEM private keys, API tokens, JWTs,
 * Bearer headers, `api_key=`/`password=` pairs, URL credentials, local home/tmp
 * paths) and return every validated `[REDACTED:<kind>]` marker found.
 *
 * Throws {@link StudioValidationError} on raw sensitive material or malformed /
 * unsupported `[REDACTED...]` markers.
 */
export function inspectStudioSensitiveText(
  value: string,
  field: string,
): StudioRedactionKind[] {
  const disclosureText = value.normalize('NFKC').replace(/\p{Cf}/gu, '');
  if (
    STUDIO_SENSITIVE_PATTERNS.some((pattern) => pattern.test(disclosureText))
  ) {
    throw new StudioValidationError(
      `${field} contains sensitive material. Replace it with a redaction marker.`,
    );
  }
  return Array.from(
    disclosureText.matchAll(/\[REDACTED(?::([^\]]+))?\]/gi),
    (match) =>
      enumValue(match[1], STUDIO_REDACTION_KINDS, `${field} redaction marker`),
  );
}

/**
 * Validate `value` as bounded text free of raw sensitive material and verify
 * that every `[REDACTED:<kind>]` marker appears in `declaredRedactions`.
 */
export function validateStudioBoundedText(
  value: unknown,
  field: string,
  limit: number,
  options: {
    allowEmpty?: boolean;
    checkCodePoints?: boolean;
    declaredRedactions?: ReadonlySet<StudioRedactionKind>;
  } = {},
): { text: string; markers: StudioRedactionKind[] } {
  const normalized = normalizeStudioText(value, field, limit, options);
  if (normalized.length === 0) {
    return { text: '', markers: [] };
  }
  const markers = inspectStudioSensitiveText(normalized, field);
  if (options.declaredRedactions !== undefined) {
    for (const marker of markers) {
      if (!options.declaredRedactions.has(marker)) {
        throw new StudioValidationError(
          `${field} has an undeclared redaction marker [REDACTED:${marker}]`,
        );
      }
    }
  }
  return { text: normalized, markers };
}

/** Validate a stable Studio identifier (`^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$`). */
export function validateStudioIdentifier(
  value: unknown,
  field: string,
): string {
  const { text } = validateStudioBoundedText(value, field, 120, {
    declaredRedactions: new Set(),
  });
  if (!IDENTIFIER_RE.test(text)) {
    throw new StudioValidationError(`${field} must be a stable identifier`);
  }
  return text;
}

/** Validate a lowercase `sha256:<64-hex>` digest. */
export function validateStudioSha256Digest(
  value: unknown,
  field: string,
): string {
  if (typeof value !== 'string' || !DIGEST_RE.test(value)) {
    throw new StudioValidationError(
      `${field} must be a lowercase SHA-256 digest`,
    );
  }
  return value;
}

/**
 * Validate an ISO-8601 UTC timestamp (`YYYY-MM-DDTHH:MM:SS(.sss)?Z`) and return
 * its canonical `.toISOString()` form.
 */
export function validateStudioIsoInstant(
  value: unknown,
  field: string,
): string {
  const instant = normalizeStudioText(value, field, 24);
  const timestamp = Date.parse(instant);
  if (!ISO_INSTANT_RE.test(instant) || !Number.isFinite(timestamp)) {
    throw new StudioValidationError(`${field} must be an ISO UTC timestamp`);
  }
  const canonical = new Date(timestamp).toISOString();
  if (instant !== canonical && instant !== canonical.replace('.000Z', 'Z')) {
    throw new StudioValidationError(`${field} must be an ISO UTC timestamp`);
  }
  return canonical;
}

/** Validate, deduplicate, and sort a list of {@link StudioRedactionKind}s. */
export function normalizeStudioRedactions(
  input: unknown,
  field: string,
): StudioRedactionKind[] {
  if (!Array.isArray(input) || input.length > STUDIO_REDACTION_KINDS.length) {
    throw new StudioValidationError(
      `${field} must be a list of redaction kinds`,
    );
  }
  return Array.from(
    new Set(
      Array.from(input, (item) =>
        enumValue(item, STUDIO_REDACTION_KINDS, field),
      ),
    ),
  ).sort() as StudioRedactionKind[];
}

/**
 * Tokenize a prompt using Training Studio's NFKC lowercase Unicode
 * letter/number word extraction (`[\p{L}\p{N}]+`).
 */
export function tokenizeStudioPrompt(value: string): string[] {
  return (
    value
      .normalize('NFKC')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  );
}

/** Build a word-frequency multiset from tokenized prompt words. */
export function tokenMultisetCounts(
  words: readonly string[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const word of words) {
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return counts;
}

/**
 * Compute token-multiset Sørensen–Dice similarity `(2 * shared) / (lenA + lenB)`.
 */
export function tokenMultisetDiceSimilarity(
  wordsA: readonly string[],
  countsA: ReadonlyMap<string, number>,
  wordsB: readonly string[],
  countsB: ReadonlyMap<string, number>,
): number {
  const denom = wordsA.length + wordsB.length;
  if (denom === 0) return 1;
  let shared = 0;
  for (const [word, countA] of countsA) {
    shared += Math.min(countA, countsB.get(word) ?? 0);
  }
  return (2 * shared) / denom;
}

/**
 * Return `true` when strings `a` and `b` have Levenshtein edit distance `<= 1`
 * (matching `studio.ts`'s `differsByAtMostOneEdit`).
 */
export function differsByAtMostOneEdit(a: string, b: string): boolean {
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  if (longer.length - shorter.length > 1) {
    return false;
  }
  let index = 0;
  while (index < shorter.length && shorter[index] === longer[index]) {
    index += 1;
  }
  if (index === shorter.length) {
    return true;
  }
  const skipShorter = a.length === b.length ? 1 : 0;
  return shorter.slice(index + skipShorter) === longer.slice(index + 1);
}

/** Precomputed prompt signature for cross-split duplicate/near-duplicate checks. */
export interface StudioPromptSignature {
  words: string[];
  exact: string;
  counts: Map<string, number>;
}

/** Build a {@link StudioPromptSignature} and ensure the prompt has letters or numbers. */
export function buildStudioPromptSignature(
  prompt: string,
  field = 'Case prompt',
): StudioPromptSignature {
  const words = tokenizeStudioPrompt(prompt);
  const exact = words.join(' ');
  if (!exact) {
    throw new StudioValidationError(`${field} must contain letters or numbers`);
  }
  return {
    words,
    exact,
    counts: tokenMultisetCounts(words),
  };
}

/** Kind of cross-split prompt isolation conflict detected. */
export type CrossSplitConflictKind =
  | 'exact-duplicate'
  | 'short-edit-near-duplicate'
  | 'dice-near-duplicate';

/**
 * Compare two prompt signatures from *different* splits and return the conflict
 * kind when Training Studio's cross-split isolation rules reject the pair:
 * 1. Exact normalized token string match;
 * 2. Short prompts (`8 <= minLen && maxLen <= 40`) within `<= 1` character edit;
 * 3. Token-multiset Dice similarity `>= 0.8` when `minWords >= 4`.
 */
export function detectCrossSplitPromptConflict(
  candidate: StudioPromptSignature,
  other: StudioPromptSignature,
): CrossSplitConflictKind | null {
  if (candidate.exact === other.exact) {
    return 'exact-duplicate';
  }
  if (
    Math.min(candidate.exact.length, other.exact.length) >= 8 &&
    Math.max(candidate.exact.length, other.exact.length) <= 40 &&
    differsByAtMostOneEdit(candidate.exact, other.exact)
  ) {
    return 'short-edit-near-duplicate';
  }
  if (
    Math.min(candidate.words.length, other.words.length) >= 4 &&
    tokenMultisetDiceSimilarity(
      candidate.words,
      candidate.counts,
      other.words,
      other.counts,
    ) >= 0.8
  ) {
    return 'dice-near-duplicate';
  }
  return null;
}

function validateExportCase(
  input: unknown,
  index: number,
  mode: SmrterExportMode,
): StudioDatasetCase {
  const field = `Case ${index + 1}`;
  const item = plainRecord(input, field, [
    'id',
    'sourceGroup',
    'split',
    'prompt',
    'expected',
    'fixtureId',
    'fixtureVersion',
    'review',
  ]);
  const review = plainRecord(item.review, `${field} review`, [
    'source',
    'sourceDigest',
    'license',
    'reviewer',
    'reviewedAt',
    'redactions',
  ]);

  const redactions = normalizeStudioRedactions(
    review.redactions,
    `${field} redactions`,
  );
  const declaredRedactions = new Set<StudioRedactionKind>(redactions);
  const textLimit =
    mode === 'training-only'
      ? MAX_STUDIO_TRAINING_ONLY_TEXT_LENGTH
      : MAX_STUDIO_FULL_TEXT_LENGTH;
  const checkCodePoints = mode === 'training-only';

  const prompt = validateStudioBoundedText(
    item.prompt,
    `${field} prompt`,
    textLimit,
    { checkCodePoints, declaredRedactions },
  ).text;
  const expected = validateStudioBoundedText(
    item.expected,
    `${field} expected behavior`,
    textLimit,
    { checkCodePoints, declaredRedactions },
  ).text;
  const source = validateStudioBoundedText(
    review.source,
    `${field} source`,
    240,
    { declaredRedactions },
  ).text;
  const license = validateStudioBoundedText(
    review.license,
    `${field} license or consent`,
    160,
    { declaredRedactions },
  ).text;
  const reviewer = validateStudioBoundedText(
    review.reviewer,
    `${field} reviewer`,
    120,
    { declaredRedactions },
  ).text;

  const allowedSplits: readonly StudioDatasetSplit[] =
    mode === 'training-only'
      ? STUDIO_TRAINING_ONLY_SPLITS
      : STUDIO_DATASET_SPLITS;

  return {
    id: validateStudioIdentifier(item.id, `${field} ID`),
    sourceGroup: validateStudioIdentifier(
      item.sourceGroup,
      `${field} source group`,
    ).toLowerCase(),
    split: enumValue(item.split, allowedSplits, `${field} split`),
    prompt,
    expected,
    fixtureId: validateStudioIdentifier(item.fixtureId, `${field} fixture ID`),
    fixtureVersion: validateStudioIdentifier(
      item.fixtureVersion,
      `${field} fixture version`,
    ),
    review: {
      source,
      sourceDigest: validateStudioSha256Digest(
        review.sourceDigest,
        `${field} source digest`,
      ),
      license,
      reviewer,
      reviewedAt: validateStudioIsoInstant(
        review.reviewedAt,
        `${field} review timestamp`,
      ),
      redactions,
    },
  };
}

/**
 * Validate a `DatasetManifest` (`{ title, cases }`) under `'full'` or
 * `'training-only'` constraints, including duplicate case ID checks,
 * `sourceGroup` single-split consistency, and cross-split prompt isolation.
 */
export function verifyStudioDatasetManifest(
  input: unknown,
  options: { mode?: SmrterExportMode } = {},
): StudioDatasetManifest {
  const mode = options.mode ?? 'full';
  const dataset = plainRecord(input, 'Dataset', ['title', 'cases']);
  if (!Array.isArray(dataset.cases)) {
    throw new StudioValidationError('Dataset cases must be an array');
  }

  if (mode === 'training-only') {
    if (
      dataset.cases.length < MIN_STUDIO_TRAINING_ONLY_CASES ||
      dataset.cases.length > MAX_STUDIO_TRAINING_ONLY_CASES
    ) {
      throw new StudioValidationError(
        'Qualification takes 2 to 32 reviewed cases',
      );
    }
  } else if (
    dataset.cases.length === 0 ||
    dataset.cases.length > MAX_STUDIO_FULL_CASES
  ) {
    throw new StudioValidationError(
      'Dataset must contain 1 to 100 reviewed cases when published',
    );
  }

  // `training/dataset.py` forbids any `[REDACTED:...]` markers in `title` (`redactions=frozenset()`).
  const title = validateStudioBoundedText(dataset.title, 'Dataset title', 120, {
    checkCodePoints: mode === 'training-only',
    declaredRedactions: new Set(),
  }).text;

  const cases = Array.from(dataset.cases, (item, index) =>
    validateExportCase(item, index, mode),
  );

  const ids = new Set<string>();
  const groups = new Map<string, StudioDatasetSplit>();
  const previousPrompts: Array<{
    signature: StudioPromptSignature;
    split: StudioDatasetSplit;
    index: number;
  }> = [];
  let trainCount = 0;
  let developmentCount = 0;

  for (const [index, item] of cases.entries()) {
    const lowerId = item.id.toLowerCase();
    if (ids.has(lowerId)) {
      throw new StudioValidationError(
        `Case ${index + 1} has a duplicate case ID`,
      );
    }
    ids.add(lowerId);

    const prevSplit = groups.get(item.sourceGroup);
    if (prevSplit !== undefined && prevSplit !== item.split) {
      throw new StudioValidationError(
        `Case ${index + 1} has a source group assigned to multiple splits`,
      );
    }
    groups.set(item.sourceGroup, item.split);

    if (item.split === 'train') trainCount += 1;
    if (item.split === 'development') developmentCount += 1;

    const signature = buildStudioPromptSignature(
      item.prompt,
      `Case ${index + 1} prompt`,
    );
    for (const other of previousPrompts) {
      if (other.split === item.split) continue;
      const conflict = detectCrossSplitPromptConflict(
        signature,
        other.signature,
      );
      if (conflict === 'exact-duplicate') {
        throw new StudioValidationError(
          `Cases ${other.index + 1} and ${index + 1} have duplicate prompts across splits`,
        );
      }
      if (conflict !== null) {
        throw new StudioValidationError(
          `Cases ${other.index + 1} and ${index + 1} have near-duplicate prompts across splits`,
        );
      }
    }
    previousPrompts.push({ signature, split: item.split, index });
  }

  if (
    mode === 'training-only' &&
    (trainCount === 0 || developmentCount === 0)
  ) {
    throw new StudioValidationError(
      'Qualification requires both train and development cases',
    );
  }

  return { title, cases };
}

/**
 * Verify a Training Studio v1 `StudioDatasetExport` object or raw UTF-8 JSON
 * string against all schema, byte-size, redaction, cross-split isolation, and
 * inner/outer SHA-256 canonical digest invariants.
 */
export function verifyStudioDatasetExport(
  input: unknown,
  options: { mode?: SmrterExportMode } = {},
): StudioDatasetExport {
  const mode = options.mode ?? 'full';
  const maxBytes =
    mode === 'training-only'
      ? MAX_STUDIO_TRAINING_ONLY_EXPORT_BYTES
      : MAX_STUDIO_FULL_EXPORT_BYTES;

  let parsed: unknown = input;
  if (typeof input === 'string') {
    if (utf8ByteLength(input) > maxBytes) {
      throw new StudioValidationError(
        `Dataset JSON exceeds the ${mode === 'training-only' ? '256 KiB qualification' : '4 MiB Studio'} import byte limit`,
      );
    }
    try {
      parsed = JSON.parse(input);
    } catch {
      throw new StudioValidationError('Dataset export must contain valid JSON');
    }
  }

  const envelope = plainRecord(parsed, 'Dataset export', [
    'version',
    'dataset',
    'digest',
  ]);
  if (envelope.version !== 1) {
    throw new StudioValidationError(
      'Unsupported Studio dataset export version',
    );
  }
  const outerDigest = validateStudioSha256Digest(
    envelope.digest,
    'Dataset export digest',
  );

  const datasetRecord = plainRecord(envelope.dataset, 'Dataset revision', [
    'id',
    'digest',
    'createdAt',
    'manifest',
  ]);
  const revisionId = validateStudioIdentifier(
    datasetRecord.id,
    'Dataset revision ID',
  );
  const innerDigest = validateStudioSha256Digest(
    datasetRecord.digest,
    'Dataset revision digest',
  );
  // Note: StudioStore.insertRevision writes `new Date().toISOString()`, so
  // `createdAt` must be a valid ISO UTC instant; preserve the exact input string
  // when computing the outer digest so non-`.000Z` UTC timestamps still verify,
  // while rejecting invalid instants.
  validateStudioIsoInstant(
    datasetRecord.createdAt,
    'Dataset revision createdAt',
  );
  const createdAt = datasetRecord.createdAt as string;

  const manifest = verifyStudioDatasetManifest(datasetRecord.manifest, {
    mode,
  });
  const expectedInnerDigest = canonicalDigest(manifest);
  if (
    innerDigest !== expectedInnerDigest ||
    canonicalJson(manifest) !== canonicalJson(datasetRecord.manifest)
  ) {
    throw new StudioValidationError(
      'Dataset export digest does not match its contents',
    );
  }

  const dataset: StudioDatasetRevisionEnvelope = {
    id: revisionId,
    digest: innerDigest,
    createdAt,
    manifest,
  };
  const expectedOuterDigest = canonicalDigest({
    version: 1 as const,
    dataset,
  });
  if (outerDigest !== expectedOuterDigest) {
    throw new StudioValidationError(
      'Dataset export digest does not match its contents',
    );
  }

  const verified: StudioDatasetExport = {
    version: 1,
    dataset,
    digest: outerDigest,
  };
  if (utf8ByteLength(canonicalJson(verified)) > maxBytes) {
    throw new StudioValidationError(
      `Dataset JSON exceeds the ${mode === 'training-only' ? '256 KiB qualification' : '4 MiB Studio'} import byte limit`,
    );
  }
  return verified;
}
