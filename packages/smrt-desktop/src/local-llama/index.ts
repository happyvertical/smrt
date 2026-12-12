import { type OnDemandLlamaProvider, withOnDemandStart } from './on-demand.js';
import { LLAMA_DARWIN_ARM64_RELEASE, QWEN4_MODEL_PACK } from './pins.js';
import { verifiedFirstShard, verifyRuntimeFiles } from './process.js';
import { qualifiedLlamaSettings } from './qualification.js';
import {
  LlamaRuntime,
  type ManagedLlamaOptions,
  type ManagedLlamaProvider,
} from './runtime.js';

export type { OnDemandLlamaProvider } from './on-demand.js';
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

/**
 * For a selected local-text target. Status checks whether an explicit request
 * can start the pinned runtime. Only complete() launches the child and probes
 * actual readiness before sending the user's prompt.
 */
export function createOnDemandLlamaProvider(
  options: ManagedLlamaOptions,
): OnDemandLlamaProvider {
  return withOnDemandStart(createManagedLlamaProvider(options), async () => {
    if ((await checkManagedLlamaRuntime(options.binaryDirectory)) !== 'ready') {
      return { state: 'unavailable', reason: 'runtime-unavailable' };
    }
    try {
      const pack = QWEN4_MODEL_PACK;
      const paths = await options.bank.resolveInstalled(pack.target.id, {
        expected: pack,
        signal: AbortSignal.timeout(180_000),
      });
      if (
        !paths ||
        !(await verifiedFirstShard(
          paths,
          pack.files.map((file) => file.name),
        ))
      ) {
        return { state: 'not-installed' };
      }
      return { state: 'ready' };
    } catch {
      return { state: 'unavailable', reason: 'runtime-unavailable' };
    }
  });
}
