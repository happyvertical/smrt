/**
 * How well a local llama.cpp model fits this computer, from facts the app
 * already has: the model's file bytes, the requested context, total and
 * available memory, and free disk. Pure: no I/O, so it is table-tested and a
 * future "bring your own GGUF" can call it with just bytes and a context.
 *
 * Every constant below is an ESTIMATE, not a measurement. The one measured
 * data point they are calibrated against (Mac16,9, 64 GiB, llama.cpp b13016,
 * Metal, Qwen3.5-4B Q4_K_M, context 8192, text-only): peak RSS 3,429,220,352
 * bytes (4,234,739,712 with the vision projector loaded). The estimate for
 * that configuration is 4,899,738,202 bytes, 1.43x the text-only peak.
 * A second observation bounds the top end: Qwen4-35B-A3B on the same 64 GiB
 * machine sat at warning memory pressure while resident, so it must not
 * come out `comfortable` there (it is `tight`).
 */

/** Weights are mapped whole; compute buffers grow with them. ESTIMATE. */
export const FIT_WEIGHT_FACTOR = 1.2;
/** KV cache and per-token buffers, per context token. ESTIMATE (f16, generous). */
export const FIT_BYTES_PER_CONTEXT_TOKEN = 128 * 1024;
/** Fixed runtime overhead: server, Metal pipelines, scratch. ESTIMATE. */
export const FIT_RUNTIME_OVERHEAD_BYTES = 512 * 1024 ** 2;
/** Memory left for macOS and the owner's other apps. ESTIMATE. */
export const FIT_SYSTEM_RESERVE_BYTES = 3 * 1024 ** 3;
/** At or below this share of total memory the fit is comfortable. ESTIMATE. */
export const FIT_COMFORTABLE_SHARE = 2 / 3;
/** Context used when nothing more specific is known. */
export const DEFAULT_CONTEXT_TOKENS = 8192;
/**
 * Room for all the app's tools, their results and a conversation or a workflow
 * step, largest first.
 */
export const TOOL_CONTEXT_TOKENS = [32_768, 16_384] as const;

/** The largest context that does not make the model too large here. */
export function preferredContextTokens(
  weightBytes: number,
  totalMemoryBytes: number,
  bytesPerToken?: number,
): number {
  return (
    TOOL_CONTEXT_TOKENS.find(
      (tokens) =>
        estimateLocalModelMemory(weightBytes, tokens, bytesPerToken)
          .requiredBytes <= totalMemoryBytes,
    ) ?? DEFAULT_CONTEXT_TOKENS
  );
}

export type LocalModelFitVerdict = 'comfortable' | 'tight' | 'too-large';

export interface LocalModelFitInput {
  platform: string;
  arch: string;
  /** Bytes of the weights the runtime loads (a vision projector excluded when not loaded). */
  weightBytes: number;
  contextTokens: number;
  /** The model's own measured figure, where there is one. */
  bytesPerToken?: number;
  totalMemoryBytes: number;
  /** `'unreadable'` fails the momentary check closed. */
  availableMemoryBytes: number | 'unreadable';
  freeDiskBytes: number;
  /** Bytes still to download and store (pack and, when missing, runtime). */
  requiredDiskBytes: number;
}

export interface LocalModelFitEstimate {
  /** Estimated resident memory of the loaded model. */
  modelBytes: number;
  /** `modelBytes` plus the system reserve; above total memory is `too-large`. */
  requiredBytes: number;
  /** Free memory needed at the moment a download is offered or a model starts. */
  availableFloorBytes: number;
}

export type LocalModelFitBlock =
  | 'unsupported-platform'
  | 'insufficient-memory'
  | 'insufficient-disk';

export interface LocalModelFit {
  verdict: LocalModelFitVerdict;
  estimate: LocalModelFitEstimate;
  /** A static reason the model cannot be offered here; `tight` never blocks. */
  blocked?: LocalModelFitBlock;
  /** The momentary check: available memory below the floor, or unreadable. */
  shortfall?: 'insufficient-memory' | 'memory-unreadable';
}

/** Platforms with a pinned runtime; everything else is `unsupported-platform`. */
export function llamaRuntimeSupported(platform: string, arch: string): boolean {
  return platform === 'darwin' && arch === 'arm64';
}

function bytes(value: number): number {
  if (!Number.isFinite(value) || value < 0) throw new Error('Invalid bytes.');
  return Math.ceil(value);
}

/** Memory a model needs, from its weight bytes and context alone. */
export function estimateLocalModelMemory(
  weightBytes: number,
  contextTokens: number = DEFAULT_CONTEXT_TOKENS,
  bytesPerToken: number = FIT_BYTES_PER_CONTEXT_TOKEN,
): LocalModelFitEstimate {
  if (!Number.isSafeInteger(contextTokens) || contextTokens < 1)
    throw new Error('Invalid context.');
  const modelBytes = bytes(
    bytes(weightBytes) * FIT_WEIGHT_FACTOR +
      contextTokens * bytes(bytesPerToken) +
      FIT_RUNTIME_OVERHEAD_BYTES,
  );
  return {
    modelBytes,
    requiredBytes: modelBytes + FIT_SYSTEM_RESERVE_BYTES,
    // macOS reclaims compressed and file-backed pages as the model maps in,
    // so half the model's footprint must be free right now. ESTIMATE.
    availableFloorBytes: Math.ceil(modelBytes / 2),
  };
}

/** The verdict for total memory only: what the owner sees before download. */
export function fitVerdict(
  requiredBytes: number,
  totalMemoryBytes: number,
): LocalModelFitVerdict {
  if (requiredBytes > totalMemoryBytes) return 'too-large';
  return requiredBytes <= totalMemoryBytes * FIT_COMFORTABLE_SHARE
    ? 'comfortable'
    : 'tight';
}

/** The full assessment: verdict, static block and momentary shortfall. */
export function assessLocalModelFit(input: LocalModelFitInput): LocalModelFit {
  const estimate = estimateLocalModelMemory(
    input.weightBytes,
    input.contextTokens,
    input.bytesPerToken,
  );
  const verdict = fitVerdict(estimate.requiredBytes, input.totalMemoryBytes);
  const blocked: LocalModelFitBlock | undefined = !llamaRuntimeSupported(
    input.platform,
    input.arch,
  )
    ? 'unsupported-platform'
    : verdict === 'too-large'
      ? 'insufficient-memory'
      : input.freeDiskBytes < input.requiredDiskBytes
        ? 'insufficient-disk'
        : undefined;
  const shortfall =
    input.availableMemoryBytes === 'unreadable'
      ? 'memory-unreadable'
      : input.availableMemoryBytes < estimate.availableFloorBytes
        ? 'insufficient-memory'
        : undefined;
  return {
    verdict,
    estimate,
    ...(blocked ? { blocked } : {}),
    ...(shortfall ? { shortfall } : {}),
  };
}

/**
 * The read-only figures disclosed beside one pack, before download. Never
 * part of an offer: they move with the machine.
 */
export interface LocalModelFitView {
  verdict: LocalModelFitVerdict;
  /** Estimated resident memory of the loaded model (ESTIMATE). */
  estimatedBytes: number;
  /** Estimate plus the system reserve; above total memory is `too-large`. */
  requiredBytes: number;
  /** Free memory needed when a download is offered or the model starts. */
  availableFloorBytes: number;
  contextTokens: number;
  totalMemoryBytes: number;
  /** `null` when the reading failed (refused as `memory-unreadable`). */
  availableMemoryBytes: number | null;
  freeDiskBytes: number;
  requiredDiskBytes: number;
  /** Present only when this machine matches a measured configuration. */
  verified?: true;
}
