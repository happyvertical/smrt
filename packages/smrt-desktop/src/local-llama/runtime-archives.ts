import { deepFreeze } from '../internal/freeze.js';
import {
  createModelBank,
  type ModelBankOptions,
  type ModelPackFile,
  type ModelPackManifest,
} from '../model-bank/index.js';
import { LLAMA_DARWIN_ARM64_RELEASE } from './pins.js';

export type LlamaAccelerator = 'cuda' | 'vulkan';
export type LlamaArchivePlatform = 'linux' | 'win32';

const origin = 'https://github.com';
const repository = `${origin}/ggml-org/llama.cpp`;
const { tag, revision } = LLAMA_DARWIN_ARM64_RELEASE;

function archive(name: string, bytes: number, sha256: string): ModelPackFile {
  return {
    name,
    bytes,
    sha256,
    url: `${repository}/releases/download/${tag}/${name}`,
  };
}

function pack(
  platform: LlamaArchivePlatform,
  accelerator: LlamaAccelerator,
  files: ModelPackFile[],
): ModelPackManifest {
  const backend = `llama.cpp-${accelerator}`;
  const windows = platform === 'win32';
  const notice = `${repository}/blob/${revision}/LICENSE`;
  const cudaVersion = windows ? '12.4.0' : '12.8.0';
  return {
    target: {
      id: `llama-${tag}-${platform}-x64-${accelerator}`,
      label: `llama.cpp ${tag} ${windows ? 'Windows' : 'Linux'} ${accelerator.toUpperCase()} x64 archives`,
      kind: 'managed',
    },
    origin,
    revision,
    license:
      accelerator === 'cuda'
        ? {
            id: 'MIT + NVIDIA CUDA Toolkit EULA',
            notice: `${notice}\nhttps://docs.nvidia.com/cuda/archive/${cudaVersion}/eula/index.html`,
          }
        : { id: 'MIT', notice },
    requirements: {
      backend,
      // Archive verification is not a model residency or accelerator probe.
      minimumMemoryBytes: 1,
      platforms: [platform],
      architectures: ['x64'],
    },
    files,
  };
}

/** GitHub b13016 asset byte sizes and SHA-256 digests, including CUDA redistribution archives. */
export const LLAMA_RUNTIME_ARCHIVE_CATALOG = deepFreeze({
  version: 1 as const,
  packs: [
    pack('linux', 'cuda', [
      archive(
        'llama-b13016-bin-ubuntu-cuda-12.8-x64.tar.gz',
        229_945_344,
        'fa58a90860c24b5644ac0b628d3f6ff98a5b79ceeeab7aed091f0a6d7e8a6620',
      ),
      archive(
        'cudart-llama-b13016-bin-ubuntu-cuda-12.8-x64.tar.gz',
        594_379_722,
        '072bdc011e8ee235af65b6c5e7fe174fd97d4e46a9bb15d394b5a2b080f08d6e',
      ),
    ]),
    pack('linux', 'vulkan', [
      archive(
        'llama-b13016-bin-ubuntu-vulkan-x64.tar.gz',
        36_548_037,
        'c42d75cbb67985d83ce3e1d93b32894618d782154e6e940acc0dff0f9f079901',
      ),
    ]),
    pack('win32', 'cuda', [
      archive(
        'llama-b13016-bin-win-cuda-12.4-x64.zip',
        375_832_757,
        '3fb8b03b561a9d03d70d824d34d0931977c910a1dceeebd336b707d93f1d44de',
      ),
      archive(
        'cudart-llama-bin-win-cuda-12.4-x64.zip',
        391_443_627,
        '8c79a9b226de4b3cacfd1f83d24f962d0773be79f1e7b75c6af4ded7e32ae1d6',
      ),
    ]),
    pack('win32', 'vulkan', [
      archive(
        'llama-b13016-bin-win-vulkan-x64.zip',
        38_631_857,
        '7d4874f7936fea638fa044c75ca19b9d70090c5ec58fce507069c9837922cf26',
      ),
    ]),
  ],
});

/** Exact archive selection. An unsupported combination has no candidate. */
export function selectLlamaRuntimeArchive(
  platform: NodeJS.Platform,
  arch: string,
  accelerator: LlamaAccelerator,
): ModelPackManifest | undefined {
  return LLAMA_RUNTIME_ARCHIVE_CATALOG.packs.find(
    (candidate) =>
      candidate.requirements.platforms?.includes(platform) &&
      candidate.requirements.architectures?.includes(arch) &&
      candidate.requirements.backend === `llama.cpp-${accelerator}`,
  );
}

/**
 * Runtime archive acquisition uses the same resumable, atomic verified bank.
 * Archive readiness describes integrity of downloaded files only. No executable
 * is unpacked, launched or admitted for inference by this API.
 */
export function createLlamaRuntimeArchiveBank(
  options: Omit<ModelBankOptions, 'catalog' | 'checkRuntime'>,
) {
  return createModelBank({
    ...options,
    catalog: LLAMA_RUNTIME_ARCHIVE_CATALOG,
    checkRuntime: async () => 'ready',
  });
}
