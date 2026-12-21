import { execFileSync } from 'node:child_process';
import { release, totalmem } from 'node:os';
import type { LocalInferenceReason } from '../local-inference/index.js';
import type { ModelPackManifest } from '../model-bank/index.js';
import {
  type AvailableMemoryReading,
  readAvailableMemory,
} from './available-memory.js';
import { LLAMA_DARWIN_ARM64_RELEASE, QWEN4_MODEL_PACK } from './pins.js';

export interface QualifiedLlamaSettings {
  device: string;
  contextTokens: number;
  minimumMemoryBytes: number;
  minimumAvailableMemoryBytes: number;
}

// Add profiles only after genuine offline qualification of these exact pins.
// The key scopes evidence to the hardware identifier and Darwin kernel release:
// `<llama revision>:<pack revision>:<hw.model>:<Darwin release>`. No wildcards.
// `qualification.test.ts` pins this table entry by entry.
export const QUALIFIED_HOSTS: ReadonlyMap<string, QualifiedLlamaSettings> =
  new Map<string, QualifiedLlamaSettings>([
    // Owner-authorized admission of ONE machine on the Tricia MVP release
    // branch only (Refs #6404); not a general Qwen3.5 qualification.
    // Measured 2026-12-21 on real hardware from smrt f23339058b (llama.cpp
    // b13016 fac2b156 + Qwen3.5-4B Q4_K_M pack e87f1764, the pins on this
    // branch). Evidence: ~/.local/state/tricia-dev/d5b1be9ef88740f9/evidence/
    // managed-model-qualification/mac16-9-darwin-25.6.0/ (summary.md,
    // measurements.json, proposed-host-profile.json).
    // Host: Mac16,9 (M4 Max) with 64 GiB, macOS 26.6.2, Darwin 25.6.0, Metal.
    // Passed: pinned runtime and pack verification, licence gate, cancel,
    // interrupted and resumed download, tamper and truncation rejection,
    // offline text through LlamaRuntime with egress denied, generation
    // cancel, 5-minute sustained run (~110 tok/s, peak RSS 4.23 GB), restart
    // and recovery after the server was killed, all 33 layers on MTL0.
    // NOT run: system sleep/resume, and a truly cold (uncached) load.
    // Unsigned development build only; signed installer not qualified.
    // Context is 8192 as measured: token-dense input over ~8 KiB exceeds it
    // and is refused cleanly. The 2 GiB available-memory floor is below the
    // lowest free reading before a measured start (2.37 GiB); it is taken
    // as proposed, and only 64 GiB was measured.
    [
      'fac2b1567e5ad734819fb2d30287d7e64721255d:e87f176479d0855a907a41277aca2f8ee7a09523:Mac16,9:25.6.0',
      Object.freeze({
        device: 'MTL0',
        contextTokens: 8192,
        minimumMemoryBytes: 68_719_476_736,
        minimumAvailableMemoryBytes: 2_147_483_648,
      }),
    ],
  ]);

/**
 * Where a qualification is asked. `host` is the static check (platform, total
 * memory, the exact qualified host key) that status, offers and the model
 * bank use. `start` adds the profile's available-memory floor and is used
 * when deciding to offer a download and when starting the model.
 */
export type QualificationScope = 'host' | 'start';

/** Static host qualification: everything except the available-memory floor. */
export function checkHostProfile(
  platform: NodeJS.Platform,
  arch: string,
  memoryBytes: number,
  getHostKey: () => string,
  profiles: ReadonlyMap<string, QualifiedLlamaSettings>,
  pack: ModelPackManifest = QWEN4_MODEL_PACK,
): QualifiedLlamaSettings | LocalInferenceReason {
  if (platform !== 'darwin' || arch !== 'arm64') return 'unsupported-platform';
  if (memoryBytes < pack.requirements.minimumMemoryBytes) {
    return 'insufficient-memory';
  }
  if (!profiles.size) return 'runtime-unavailable';
  const profile = profiles.get(getHostKey());
  if (!profile) return 'runtime-unavailable';
  if (memoryBytes < profile.minimumMemoryBytes) return 'insufficient-memory';
  return profile;
}

export type AvailableMemoryShortfall =
  | 'insufficient-memory'
  | 'memory-unreadable';

/**
 * The profile's available-memory floor: `undefined` when it is met. A reading
 * that failed is `memory-unreadable`, which callers refuse like a shortage.
 */
export function availableMemoryShortfall(
  profile: QualifiedLlamaSettings,
  availableMemoryBytes: AvailableMemoryReading,
): AvailableMemoryShortfall | undefined {
  if (availableMemoryBytes === 'unreadable') return 'memory-unreadable';
  return availableMemoryBytes >= profile.minimumAvailableMemoryBytes
    ? undefined
    : 'insufficient-memory';
}

/** The full check used to start a model: host qualification and the floor. */
export function checkHost(
  platform: NodeJS.Platform,
  arch: string,
  memoryBytes: number,
  /** `'unreadable'` fails closed as `memory-unreadable`. */
  availableMemoryBytes: AvailableMemoryReading,
  getHostKey: () => string,
  profiles: ReadonlyMap<string, QualifiedLlamaSettings>,
  pack: ModelPackManifest = QWEN4_MODEL_PACK,
): QualifiedLlamaSettings | LocalInferenceReason {
  const profile = checkHostProfile(
    platform,
    arch,
    memoryBytes,
    getHostKey,
    profiles,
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
 * Qualification on this machine. The default `start` scope is the strict one
 * and includes the available-memory floor; pass `host` only where a reading
 * must not flip an installed or running model (status polls).
 */
export function qualifiedLlamaSettings(
  pack: ModelPackManifest = QWEN4_MODEL_PACK,
  scope: QualificationScope = 'start',
): QualifiedLlamaSettings | LocalInferenceReason {
  const profile = checkHostProfile(
    process.platform,
    process.arch,
    totalmem(),
    () => hostKey(pack),
    QUALIFIED_HOSTS,
    pack,
  );
  if (typeof profile === 'string' || scope === 'host') return profile;
  return availableMemoryShortfall(profile, readAvailableMemory()) ?? profile;
}

/**
 * Why this host, qualified for the pack, cannot take it on right now:
 * `insufficient-memory`, `memory-unreadable`, or `undefined` when the floor
 * is met or the host is not qualified at all. Used to withhold a download
 * offer. A failure while checking fails closed as `memory-unreadable`.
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
