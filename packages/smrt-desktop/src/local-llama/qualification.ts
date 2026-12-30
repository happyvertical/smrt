import { execFileSync } from 'node:child_process';
import { release, totalmem } from 'node:os';
import type { LocalInferenceReason } from '../local-inference/index.js';
import type { ModelPackManifest } from '../model-bank/index.js';
import {
  type AvailableMemoryReading,
  readAvailableMemory,
} from './available-memory.js';
import {
  assessLocalModelFit,
  DEFAULT_CONTEXT_TOKENS,
  estimateLocalModelMemory,
  fitVerdict,
  type LocalModelFitVerdict,
  type LocalModelFitView,
  llamaRuntimeSupported,
  preferredContextTokens,
} from './fit.js';
import {
  LLAMA_DARWIN_ARM64_RELEASE,
  loadedWeightBytes,
  QWEN4_MODEL_PACK,
} from './pins.js';

/** How the runtime is launched for one pack on this machine. */
export interface LlamaHostSettings {
  /** Explicit llama.cpp device; absent lets llama.cpp pick (Metal on Apple silicon). */
  device?: string;
  contextTokens: number;
  /** Estimated total memory the pack needs (fit.ts); above it, too large. */
  minimumMemoryBytes: number;
  /** Free memory needed at offer and start, derived from the estimate. */
  minimumAvailableMemoryBytes: number;
  verdict: LocalModelFitVerdict;
  /** This machine matches a configuration measured end to end. A badge only. */
  verified: boolean;
}

/** @deprecated Use `LlamaHostSettings`; nothing is gated on qualification any more. */
export type QualifiedLlamaSettings = LlamaHostSettings;

/** A configuration measured end to end. Data for a badge, never a gate. */
export interface VerifiedLlamaConfiguration {
  device: string;
  contextTokens: number;
  /** The exact total memory of the measured machine. */
  memoryBytes: number;
}

// Key: `<llama revision>:<pack revision>:<hw.model>:<Darwin release>`. A
// matching machine (same total memory too) gets `verified: true` and the
// measured launch settings; every other machine still gets the offer, with
// the general defaults and the fit estimate. `qualification.test.ts` pins it.
export const VERIFIED_CONFIGURATIONS: ReadonlyMap<
  string,
  VerifiedLlamaConfiguration
> = new Map<string, VerifiedLlamaConfiguration>([
  // MEASURED 2026-12-21 from smrt f23339058b (llama.cpp b13016 fac2b156 +
  // Qwen3.5-4B Q4_K_M pack e87f1764). Evidence: ~/.local/state/tricia-dev/
  // d5b1be9ef88740f9/evidence/managed-model-qualification/mac16-9-darwin-25.6.0/
  // Host: Mac16,9 (M4 Max) with 64 GiB, macOS 26.6.2, Darwin 25.6.0, Metal.
  // Passed: runtime and pack verification, licence gate, cancel, resumed
  // download, tamper rejection, offline text with egress denied, 5-minute
  // run (~110 tok/s, peak RSS 3.43 GB text-only, 4.23 GB with projector),
  // restart after a killed server, all 33 layers on MTL0. Not run: sleep
  // and resume, a cold uncached load, the signed installer.
  // Context 16384 MEASURED 2026-12-22 on the same host and files: 5 minutes,
  // 112 requests with 16 tools, prompts to 13,538 tokens, no failures,
  // peak RSS 3.7 GB, 95 tok/s.
  // Context 32768 MEASURED 2026-12-23 on the same host and files: prompts of
  // 27,535 and 31,302 tokens answered in 24 and 28 s, footprint 1.6 GB beside
  // the weights.
  [
    'fac2b1567e5ad734819fb2d30287d7e64721255d:e87f176479d0855a907a41277aca2f8ee7a09523:Mac16,9:25.6.0',
    Object.freeze({
      device: 'MTL0',
      contextTokens: 32_768,
      memoryBytes: 68_719_476_736,
    }),
  ],
]);

/**
 * Where a check is asked. `host` is the static check (platform and the
 * estimated total-memory requirement) that status, offers and the model bank
 * use. `start` adds the momentary available-memory floor and is used when
 * deciding to offer a download and when starting the model.
 */
export type QualificationScope = 'host' | 'start';

/** Static host check: everything except the available-memory floor. */
export function checkHostProfile(
  platform: NodeJS.Platform,
  arch: string,
  memoryBytes: number,
  getHostKey: () => string,
  verified: ReadonlyMap<string, VerifiedLlamaConfiguration>,
  pack: ModelPackManifest = QWEN4_MODEL_PACK,
  vision = false,
): LlamaHostSettings | LocalInferenceReason {
  if (!llamaRuntimeSupported(platform, arch)) return 'unsupported-platform';
  let measured: VerifiedLlamaConfiguration | undefined;
  try {
    // The measured configurations cover text-only runs.
    measured =
      !vision && verified.size ? verified.get(getHostKey()) : undefined;
  } catch {
    // An unreadable hardware model only loses the badge.
  }
  if (measured && measured.memoryBytes !== memoryBytes) measured = undefined;
  // ESTIMATE unless `measured` matched.
  const weightBytes = loadedWeightBytes(pack.files, vision);
  const bytesPerToken = pack.requirements.contextBytesPerToken;
  const contextTokens =
    measured?.contextTokens ??
    preferredContextTokens(weightBytes, memoryBytes, bytesPerToken);
  const estimate = estimateLocalModelMemory(
    weightBytes,
    contextTokens,
    bytesPerToken,
  );
  const verdict = fitVerdict(estimate.requiredBytes, memoryBytes);
  if (
    verdict === 'too-large' ||
    memoryBytes < pack.requirements.minimumMemoryBytes
  )
    return 'insufficient-memory';
  return {
    ...(measured ? { device: measured.device } : {}),
    contextTokens,
    minimumMemoryBytes: estimate.requiredBytes,
    minimumAvailableMemoryBytes: estimate.availableFloorBytes,
    verdict,
    verified: !!measured,
  };
}

export type AvailableMemoryShortfall =
  | 'insufficient-memory'
  | 'memory-unreadable';

/**
 * The estimate's available-memory floor: `undefined` when it is met. A reading
 * that failed is `memory-unreadable`, which callers refuse like a shortage.
 */
export function availableMemoryShortfall(
  profile: Pick<LlamaHostSettings, 'minimumAvailableMemoryBytes'>,
  availableMemoryBytes: AvailableMemoryReading,
): AvailableMemoryShortfall | undefined {
  if (availableMemoryBytes === 'unreadable') return 'memory-unreadable';
  return availableMemoryBytes >= profile.minimumAvailableMemoryBytes
    ? undefined
    : 'insufficient-memory';
}

/** The full check used to start a model: the static check and the floor. */
export function checkHost(
  platform: NodeJS.Platform,
  arch: string,
  memoryBytes: number,
  /** `'unreadable'` fails closed as `memory-unreadable`. */
  availableMemoryBytes: AvailableMemoryReading,
  getHostKey: () => string,
  verified: ReadonlyMap<string, VerifiedLlamaConfiguration>,
  pack: ModelPackManifest = QWEN4_MODEL_PACK,
): LlamaHostSettings | LocalInferenceReason {
  const profile = checkHostProfile(
    platform,
    arch,
    memoryBytes,
    getHostKey,
    verified,
    pack,
  );
  if (typeof profile === 'string') return profile;
  return availableMemoryShortfall(profile, availableMemoryBytes) ?? profile;
}

function hostKey(pack: ModelPackManifest): string {
  const model = execFileSync('/usr/sbin/sysctl', ['-n', 'hw.model'], {
    encoding: 'utf8',
    timeout: 1000,
    env: {},
  }).trim();
  return [
    LLAMA_DARWIN_ARM64_RELEASE.revision,
    pack.revision,
    model,
    release(),
  ].join(':');
}

/**
 * Settings on this machine. The default `start` scope is the strict one and
 * includes the available-memory floor; pass `host` only where a reading must
 * not flip an installed or running model (status polls).
 */
export function qualifiedLlamaSettings(
  pack: ModelPackManifest = QWEN4_MODEL_PACK,
  scope: QualificationScope = 'start',
  vision = false,
): LlamaHostSettings | LocalInferenceReason {
  const profile = checkHostProfile(
    process.platform,
    process.arch,
    totalmem(),
    () => hostKey(pack),
    VERIFIED_CONFIGURATIONS,
    pack,
    vision,
  );
  if (typeof profile === 'string' || scope === 'host') return profile;
  return availableMemoryShortfall(profile, readAvailableMemory()) ?? profile;
}

/**
 * Why this machine cannot take the pack on right now: `insufficient-memory`,
 * `memory-unreadable`, or `undefined` when the floor is met or the pack is
 * statically blocked anyway. Used to withhold a download offer. A failure
 * while checking fails closed as `memory-unreadable`.
 */
export function llamaAvailableMemoryShortfall(
  pack: ModelPackManifest,
): AvailableMemoryShortfall | undefined {
  try {
    const profile = qualifiedLlamaSettings(pack, 'host');
    if (typeof profile === 'string') return undefined;
    return availableMemoryShortfall(profile, readAvailableMemory());
  } catch {
    return 'memory-unreadable';
  }
}

/**
 * The fit disclosed beside a pack on this machine, or `undefined` where no
 * runtime is pinned. Read-only; the bank and the control enforce the gates.
 */
export function llamaPackFit(
  pack: ModelPackManifest,
  disk: { freeBytes: number; requiredBytes: number },
): LocalModelFitView | undefined {
  if (!llamaRuntimeSupported(process.platform, process.arch)) return undefined;
  const memoryBytes = totalmem();
  const settings = qualifiedLlamaSettings(pack, 'host');
  const contextTokens =
    typeof settings === 'string'
      ? DEFAULT_CONTEXT_TOKENS
      : settings.contextTokens;
  let available: AvailableMemoryReading;
  try {
    available = readAvailableMemory();
  } catch {
    available = 'unreadable';
  }
  const fit = assessLocalModelFit({
    platform: process.platform,
    arch: process.arch,
    weightBytes: loadedWeightBytes(pack.files),
    contextTokens,
    bytesPerToken: pack.requirements.contextBytesPerToken,
    totalMemoryBytes: memoryBytes,
    availableMemoryBytes: available,
    freeDiskBytes: disk.freeBytes,
    requiredDiskBytes: disk.requiredBytes,
  });
  return {
    verdict: fit.verdict,
    estimatedBytes: fit.estimate.modelBytes,
    requiredBytes: fit.estimate.requiredBytes,
    availableFloorBytes: fit.estimate.availableFloorBytes,
    contextTokens,
    totalMemoryBytes: memoryBytes,
    availableMemoryBytes: available === 'unreadable' ? null : available,
    freeDiskBytes: disk.freeBytes,
    requiredDiskBytes: disk.requiredBytes,
    ...(typeof settings !== 'string' && settings.verified
      ? { verified: true as const }
      : {}),
  };
}
