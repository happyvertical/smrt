import { LLAMA_DARWIN_ARM64_RELEASE } from './pins.js';
import { verifyRuntimeFiles } from './process.js';
import { qualifiedLlamaSettings } from './qualification.js';
import {
  LlamaRuntime,
  type ManagedLlamaOptions,
  type ManagedLlamaProvider,
} from './runtime.js';

export { LLAMA_DARWIN_ARM64_RELEASE, QWEN4_MODEL_PACK } from './pins.js';
export type { ManagedLlamaOptions, ManagedLlamaProvider } from './runtime.js';

/** Create an opt-in provider in the trusted desktop sidecar. */
export function createManagedLlamaProvider(
  options: ManagedLlamaOptions,
): ManagedLlamaProvider {
  return new LlamaRuntime(options);
}

/** Pre-download check for a ModelBank host's checkRuntime callback. */
export async function checkManagedLlamaRuntime(
  binaryDirectory: string,
): Promise<'ready' | 'unsupported-backend' | 'runtime-unavailable'> {
  try {
    const qualification = qualifiedLlamaSettings();
    if (qualification === 'unsupported-platform') return 'unsupported-backend';
    if (typeof qualification === 'string') return 'runtime-unavailable';
    await verifyRuntimeFiles(
      binaryDirectory,
      LLAMA_DARWIN_ARM64_RELEASE,
      AbortSignal.timeout(3000),
    );
    return 'ready';
  } catch {
    return 'runtime-unavailable';
  }
}
