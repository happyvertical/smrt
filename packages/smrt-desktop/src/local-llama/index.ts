import { createModelBank } from '../model-bank/index.js';
import { type OnDemandLlamaProvider, withOnDemandStart } from './on-demand.js';
import { verifiedFirstShard, verifyRuntimeFiles } from './process.js';
import {
  configuredLlamaRuntime,
  LlamaRuntime,
  type ManagedLlamaOptions,
  type ManagedLlamaProvider,
  type ManagedLlamaSelection,
} from './runtime.js';

export {
  type AcquireIdleSleepInhibition,
  withIdleSleepInhibition,
} from './idle-sleep.js';
export type { OnDemandLlamaProvider } from './on-demand.js';
export {
  DEFAULT_LLAMA_MODEL_PACK,
  LLAMA_DARWIN_ARM64_RELEASE,
  LLAMA_LINUX_X64_CUDA_RELEASE,
  LLAMA_LINUX_X64_VULKAN_RELEASE,
  LLAMA_MODEL_CATALOG,
  type LlamaModelId,
  QWEN4_MODEL_PACK,
  QWEN35_9B_MODEL_PACK,
  QWEN35_27B_MODEL_PACK,
  QWEN35_MODEL_PACK,
} from './pins.js';
export type {
  ManagedLlamaOptions,
  ManagedLlamaProvider,
  ManagedLlamaSelection,
} from './runtime.js';
export {
  createLlamaRuntimeArchiveBank,
  LLAMA_RUNTIME_ARCHIVE_CATALOG,
  type LlamaAccelerator,
  selectLlamaRuntimeArchive,
} from './runtime-archives.js';
export { prepareWindowsLlamaRuntime } from './windows-archive-cache.js';

/** Create an opt-in provider in the trusted desktop sidecar. */
export function createManagedLlamaProvider(
  options: ManagedLlamaOptions,
): ManagedLlamaProvider {
  return new LlamaRuntime(options);
}

/**
 * Pre-download check for a ModelBank host's checkRuntime callback. With
 * `acquirable`, a supported host whose pack fits but whose runtime files are
 * missing or fail verification reports `runtime-missing`, which a bank with
 * a runtime `prerequisite` fetches during install; without it the same host
 * reports `runtime-unavailable`.
 */
export async function checkManagedLlamaRuntime(
  binaryDirectory: string,
  selection: ManagedLlamaSelection = {},
  options: { acquirable?: boolean } = {},
): Promise<
  | 'ready'
  | 'unsupported-backend'
  | 'insufficient-memory'
  | 'runtime-unavailable'
  | 'runtime-missing'
> {
  let release: ReturnType<typeof configuredLlamaRuntime>['release'];
  try {
    const config = configuredLlamaRuntime(selection);
    // Static host check only: status and the bank's offer path must not flip
    // an installed model on a momentary memory reading. The available-memory
    // floor is applied when offering a download and when starting the model.
    const qualification = config.qualify('host');
    if (qualification === 'unsupported-platform') return 'unsupported-backend';
    // Too large for this machine's memory is a hardware fact.
    if (qualification === 'insufficient-memory') return 'insufficient-memory';
    if (typeof qualification === 'string') return 'runtime-unavailable';
    release = config.release;
  } catch {
    return 'runtime-unavailable';
  }
  if (!release) return 'runtime-unavailable';
  try {
    await verifyRuntimeFiles(
      binaryDirectory,
      release,
      AbortSignal.timeout(release.verificationTimeoutMs ?? 3000),
    );
    return 'ready';
  } catch {
    return options.acquirable ? 'runtime-missing' : 'runtime-unavailable';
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
  const config = configuredLlamaRuntime(options);
  return withOnDemandStart(new LlamaRuntime(options, config), async () => {
    const runtime = await checkManagedLlamaRuntime(
      options.binaryDirectory,
      options,
    );
    if (runtime === 'insufficient-memory' || runtime === 'unsupported-backend')
      return { state: 'incompatible', reason: runtime };
    if (runtime !== 'ready') {
      // Includes `runtime-missing`: nothing runs until it is installed.
      return { state: 'unavailable', reason: 'runtime-unavailable' };
    }
    try {
      const pack = config.pack;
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

/** Shared sidecar operations. Only a target package chooses the OS. */
export interface DesktopManagedInference {
  createModelBank: typeof createModelBank;
  checkManagedLlamaRuntime: typeof checkManagedLlamaRuntime;
  createManagedLlamaProvider: typeof createManagedLlamaProvider;
  createOnDemandLlamaProvider: typeof createOnDemandLlamaProvider;
}

export function bindManagedInference(
  platform: 'darwin' | 'linux' | 'win32',
): DesktopManagedInference {
  function requireHost() {
    if (process.platform !== platform) {
      throw new Error(`Managed inference requires a ${platform} host.`);
    }
  }
  return {
    async createModelBank(options) {
      requireHost();
      const hardware = options.hardware;
      if (hardware && hardware.platform !== platform) {
        throw new Error(
          'Model bank hardware does not match the host platform.',
        );
      }
      return createModelBank({
        ...options,
        hardware: hardware && { ...hardware, platform },
      });
    },
    async checkManagedLlamaRuntime(...args) {
      if (process.platform !== platform) return 'unsupported-backend';
      return checkManagedLlamaRuntime(...args);
    },
    createManagedLlamaProvider(options) {
      requireHost();
      return createManagedLlamaProvider(options);
    },
    createOnDemandLlamaProvider(options) {
      requireHost();
      return createOnDemandLlamaProvider(options);
    },
  };
}
