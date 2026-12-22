import { deepFreeze } from '../internal/freeze.js';
import type { ModelPackManifest } from '../model-bank/index.js';
import { DEFAULT_CONTEXT_TOKENS, estimateLocalModelMemory } from './fit.js';

/**
 * Weight bytes the runtime loads: the runtime passes `--no-mmproj`, so a
 * vision projector file (`mmproj-*`) is stored but never resident.
 */
export function loadedWeightBytes(
  files: readonly { name: string; bytes: number }[],
): number {
  return files
    .filter((file) => !file.name.startsWith('mmproj-'))
    .reduce((sum, file) => sum + file.bytes, 0);
}

/** The pack's estimated total-memory requirement at the default context. */
function requiredMemory(files: readonly { name: string; bytes: number }[]) {
  return estimateLocalModelMemory(
    loadedWeightBytes(files),
    DEFAULT_CONTEXT_TOKENS,
  ).requiredBytes;
}

const modelOrigin = 'https://huggingface.co';
const repository = `${modelOrigin}/unsloth/Qwen4-35B-A3B-GGUF`;
const modelRevision = '3260a77d6f04ad2a5b227b1915b6a1d148140fad';
const variant = 'UD-Q4_K_M';
const modelName = 'Qwen4-35B-A3B-UD-Q4_K_M';
const qwen4Files = [
  {
    name: `${modelName}-00001-of-00002.gguf`,
    url: `${repository}/resolve/${modelRevision}/${variant}/${modelName}-00001-of-00002.gguf`,
    bytes: 23_664_328_800,
    sha256: 'd37d19099ff3c2eebc58c0bea9e0919fb4a1a4697d61e6081660762489b5f433',
  },
  {
    name: `${modelName}-00002-of-00002.gguf`,
    url: `${repository}/resolve/${modelRevision}/${variant}/${modelName}-00002-of-00002.gguf`,
    bytes: 11_520_258_240,
    sha256: '419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4',
  },
];

export const QWEN4_MODEL_PACK = deepFreeze({
  target: {
    id: 'qwen4-35b-a3b-ud-q4-k-m' as const,
    label: 'Qwen4-35B-A3B (UD-Q4_K_M)',
    kind: 'managed',
  },
  origin: modelOrigin,
  revision: modelRevision,
  license: {
    id: 'Apache-2.0',
    notice: `${repository}/blob/${modelRevision}/README.md`,
    textUrl: `${repository}/blob/${modelRevision}/LICENSE`,
  },
  requirements: {
    backend: 'llama.cpp-metal',
    // Estimated total-memory requirement (fit.ts): above it the pack is
    // too large for the machine. Not a measured value.
    minimumMemoryBytes: requiredMemory(qwen4Files),
    platforms: ['darwin'],
    architectures: ['arm64'],
  },
  files: qwen4Files,
} satisfies ModelPackManifest);

export const LLAMA_DARWIN_ARM64_RELEASE = deepFreeze({
  revision: 'fac2b1567e5ad734819fb2d30287d7e64721255d',
  tag: 'b13016',
  url: 'https://github.com/ggml-org/llama.cpp/releases/download/b13016/llama-b13016-bin-macos-arm64.tar.gz',
  bytes: 17_088_263,
  sha256: '72cba52eea8609a22963531291d621fe136d505eeef8309a544bad8703255a2d',
  executable: 'llama-server',
  // MIT, confirmed from the LICENSE file at tag b13016.
  label: 'llama.cpp b13016',
  license: {
    id: 'MIT',
    notice:
      'https://github.com/ggml-org/llama.cpp/blob/fac2b1567e5ad734819fb2d30287d7e64721255d/LICENSE',
  },
  // Extraction caps for the archive (ESTIMATES with generous headroom).
  maxExtractedBytes: 256 * 1024 ** 2,
  maxEntries: 4096,
  // Use the loader names from the Mach-O dependency table. Official aliases
  // resolve inside the release directory and are copied as regular files.
  files: {
    'llama-server':
      '4f93ed7028b726f0df2db407d81621d939c7afff92625abd48ae1bba8f74bed6',
    'libllama-server-impl.dylib':
      'afce76c9b0b61822350b417c6f85edc35bae3afaefe27852995e1ef22a268af8',
    'libllama-common.1.dylib':
      'c01cc18872926a64f0ac4714900e28792be3b9ff31c7091394a9f73198070a19',
    'libllama.1.dylib':
      'efce230839110ecc82be3d9be751b68ef7687027edb2997a653acb5e068ad0ba',
    'libmtmd.1.dylib':
      '99df10f0fffa87847733b8e594421ee77a53ffabb6590ea57e3f3e20918c9152',
    'libggml.1.dylib':
      '584c41dd68ce78b360f4e979217b1510b4b95624de2374fbec8e8db97d46980d',
    'libggml-base.1.dylib':
      '964dd6907584291ad86238fdf7dc024e4070d82de927a9b02c135927c042eb68',
    'libggml-cpu.1.dylib':
      '547cabafb36b9f1b006cf7d706c9f41504243ae9394e55f97827e20b0c5bc70f',
    'libggml-blas.1.dylib':
      '4b9151acb5060111cb53a78b0e05ae12f713fb2aeb8f7932072ba4818d1e26bc',
    'libggml-metal.1.dylib':
      '5f019fde751a1fd27559b6055eaccce5c1b38985971b57c97ad896595b4e31e7',
    'libggml-rpc.1.dylib':
      'c44f37da121750c6a0a241b462a4f2ebaa3d0a54fabdcd245925e437049fb110',
  },
});

const lightRepository = `${modelOrigin}/unsloth/Qwen3.5-4B-GGUF`;
const lightRevision = 'e87f176479d0855a907a41277aca2f8ee7a09523';
const qwen35Files = [
  {
    name: 'Qwen3.5-4B-Q4_K_M.gguf',
    url: `${lightRepository}/resolve/${lightRevision}/Qwen3.5-4B-Q4_K_M.gguf`,
    bytes: 2_740_937_888,
    sha256: '00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4',
  },
  {
    name: 'mmproj-F16.gguf',
    url: `${lightRepository}/resolve/${lightRevision}/mmproj-F16.gguf`,
    bytes: 672_423_616,
    sha256: 'cd88edcf8d031894960bb0c9c5b9b7e1fea6ebee02b9f7ce925a00d12891f864',
  },
];

/** Lightweight default; the fit estimate decides which machines are offered it. */
export const QWEN35_MODEL_PACK = deepFreeze({
  target: {
    id: 'qwen3.5-4b-q4-k-m' as const,
    label: 'Qwen3.5-4B (Q4_K_M)',
    kind: 'managed',
  },
  origin: modelOrigin,
  revision: lightRevision,
  license: {
    id: 'Apache-2.0',
    notice: `${lightRepository}/blob/${lightRevision}/README.md`,
    // The pinned repository has no LICENSE file; its README names this one.
    textUrl: `${modelOrigin}/Qwen/Qwen3.5-4B/blob/main/LICENSE`,
  },
  requirements: {
    backend: 'llama.cpp',
    // Estimated total-memory requirement (fit.ts), not a measured value.
    minimumMemoryBytes: requiredMemory(qwen35Files),
    platforms: ['darwin', 'linux', 'win32'],
    architectures: ['arm64', 'x64'],
  },
  files: qwen35Files,
} satisfies ModelPackManifest);

/** Preferred managed-model catalog order for new desktop configurations. */
export const DEFAULT_LLAMA_MODEL_PACK = QWEN35_MODEL_PACK;
export const LLAMA_MODEL_CATALOG = deepFreeze({
  version: 1 as const,
  packs: [DEFAULT_LLAMA_MODEL_PACK, QWEN4_MODEL_PACK],
});

export type LlamaModelId =
  (typeof LLAMA_MODEL_CATALOG.packs)[number]['target']['id'];

export function llamaModelPack(modelId: string): ModelPackManifest {
  const pack = LLAMA_MODEL_CATALOG.packs.find(
    (entry) => entry.target.id === modelId,
  );
  if (!pack) throw new Error('Unknown managed llama model.');
  return pack;
}
