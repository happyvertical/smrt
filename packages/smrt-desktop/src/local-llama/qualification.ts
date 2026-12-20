import { execFileSync } from 'node:child_process';
import { freemem, release, totalmem } from 'node:os';
import type { LocalInferenceReason } from '../local-inference/index.js';
import type { ModelPackManifest } from '../model-bank/index.js';
import { LLAMA_DARWIN_ARM64_RELEASE, QWEN4_MODEL_PACK } from './pins.js';

export interface QualifiedLlamaSettings {
  device: string;
  contextTokens: number;
  minimumMemoryBytes: number;
  minimumAvailableMemoryBytes: number;
}

// Add profiles only after genuine offline qualification of these exact pins.
// The key scopes evidence to the hardware identifier and Darwin kernel release.
const QUALIFIED_HOSTS = new Map<string, QualifiedLlamaSettings>();

export function checkHost(
  platform: NodeJS.Platform,
  arch: string,
  memoryBytes: number,
  availableMemoryBytes: number,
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
  if (
    memoryBytes < profile.minimumMemoryBytes ||
    availableMemoryBytes < profile.minimumAvailableMemoryBytes
  ) {
    return 'insufficient-memory';
  }
  return profile;
}

export function qualifiedLlamaSettings(
  pack: ModelPackManifest = QWEN4_MODEL_PACK,
): QualifiedLlamaSettings | LocalInferenceReason {
  return checkHost(
    process.platform,
    process.arch,
    totalmem(),
    freemem(),
    () => {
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
    },
    QUALIFIED_HOSTS,
    pack,
  );
}
