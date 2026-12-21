import { deepFreeze } from '../internal/freeze.js';
import type { ModelPackManifest } from '../model-bank/index.js';

const modelOrigin = 'https://huggingface.co';
const repository = `${modelOrigin}/unsloth/Qwen4-35B-A3B-GGUF`;
const modelRevision = '3260a77d6f04ad2a5b227b1915b6a1d148140fad';
const variant = 'UD-Q4_K_M';
const modelName = 'Qwen4-35B-A3B-UD-Q4_K_M';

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
  },
  requirements: {
    backend: 'llama.cpp-metal',
    // A disk-size floor used for an early negative check. A separately
    // measured host profile must exist before even a larger host can start.
    minimumMemoryBytes: 35_184_587_040,
    platforms: ['darwin'],
    architectures: ['arm64'],
  },
  files: [
    {
      name: `${modelName}-00001-of-00002.gguf`,
      url: `${repository}/resolve/${modelRevision}/${variant}/${modelName}-00001-of-00002.gguf`,
      bytes: 23_664_328_800,
      sha256:
        'd37d19099ff3c2eebc58c0bea9e0919fb4a1a4697d61e6081660762489b5f433',
    },
    {
      name: `${modelName}-00002-of-00002.gguf`,
      url: `${repository}/resolve/${modelRevision}/${variant}/${modelName}-00002-of-00002.gguf`,
      bytes: 11_520_258_240,
      sha256:
        '419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4',
    },
  ],
} satisfies ModelPackManifest);

/** Managed-model catalog order. Hosts show the first pack by default. */
export const DEFAULT_LLAMA_MODEL_PACK = QWEN4_MODEL_PACK;
export const LLAMA_MODEL_CATALOG = deepFreeze({
  version: 1 as const,
  packs: [DEFAULT_LLAMA_MODEL_PACK],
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

export const LLAMA_DARWIN_ARM64_RELEASE = deepFreeze({
  revision: 'fac2b1567e5ad734819fb2d30287d7e64721255d',
  tag: 'b13016',
  url: 'https://github.com/ggml-org/llama.cpp/releases/download/b13016/llama-b13016-bin-macos-arm64.tar.gz',
  bytes: 17_088_263,
  sha256: '72cba52eea8609a22963531291d621fe136d505eeef8309a544bad8703255a2d',
  executable: 'llama-server',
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
