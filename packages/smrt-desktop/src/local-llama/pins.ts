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
function requiredMemory(
  files: readonly { name: string; bytes: number }[],
  bytesPerToken?: number,
) {
  return estimateLocalModelMemory(
    loadedWeightBytes(files),
    DEFAULT_CONTEXT_TOKENS,
    bytesPerToken,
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

/**
 * MEASURED 2026-12-23, b13016 Metal: 32 KB a token when reserved (contexts of
 * 8K to 64K), 41 KB with a 31,302-token prompt in a 32K context.
 */
const QWEN35_CONTEXT_BYTES = 48 * 1024;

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
    minimumMemoryBytes: requiredMemory(qwen35Files, QWEN35_CONTEXT_BYTES),
    contextBytesPerToken: QWEN35_CONTEXT_BYTES,
    platforms: ['darwin', 'linux', 'win32'],
    architectures: ['arm64', 'x64'],
  },
  files: qwen35Files,
} satisfies ModelPackManifest);

/**
 * Larger models of the same family and architecture, for computers with room.
 * Sizes, checksums and licence are the publisher's own; memory uses the general
 * estimate (fit.ts), because neither has been measured.
 */
function largerQwen35<const Id extends string>(options: {
  id: Id;
  size: '9B' | '27B';
  revision: string;
  weights: { bytes: number; sha256: string };
  projector: { bytes: number; sha256: string };
}) {
  const { id, size, revision, weights, projector } = options;
  const source = `${modelOrigin}/unsloth/Qwen3.5-${size}-GGUF`;
  const file = (name: string, pin: { bytes: number; sha256: string }) => ({
    name,
    url: `${source}/resolve/${revision}/${name}`,
    ...pin,
  });
  const files = [
    file(`Qwen3.5-${size}-Q4_K_M.gguf`, weights),
    file('mmproj-F16.gguf', projector),
  ];
  return deepFreeze({
    target: { id, label: `Qwen3.5-${size} (Q4_K_M)`, kind: 'managed' },
    origin: modelOrigin,
    revision,
    license: {
      id: 'Apache-2.0',
      notice: `${source}/blob/${revision}/README.md`,
      textUrl: `${modelOrigin}/Qwen/Qwen3.5-${size}/blob/main/LICENSE`,
    },
    requirements: {
      backend: 'llama.cpp',
      minimumMemoryBytes: requiredMemory(files),
      platforms: ['darwin', 'linux', 'win32'],
      architectures: ['arm64', 'x64'],
    },
    files,
  } satisfies ModelPackManifest);
}

export const QWEN35_9B_MODEL_PACK = largerQwen35({
  id: 'qwen3.5-9b-q4-k-m',
  size: '9B',
  revision: '3885219b6810b007914f3a7950a8d1b469d598a5',
  weights: {
    bytes: 5_680_522_464,
    sha256: '03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8',
  },
  projector: {
    bytes: 918_166_080,
    sha256: 'f70dc3509053962b0d0d3ee8a7eacebf5d60aa560cad78254ae8698516ae029f',
  },
});

export const QWEN35_27B_MODEL_PACK = largerQwen35({
  id: 'qwen3.5-27b-q4-k-m',
  size: '27B',
  revision: '3221f178a6b842d04f1fb42f1c413534adcc0a6a',
  weights: {
    bytes: 16_740_812_704,
    sha256: '84b5f7f112156d63836a01a69dc3f11a6ba63b10a23b8ca7a7efaf52d5a2d806',
  },
  projector: {
    bytes: 927_607_040,
    sha256: '458bc46d8f275866fde5d88c9c554d9d462a6e8e3a028090d9850e17ab6a1217',
  },
});

/** Preferred managed-model catalog order for new desktop configurations. */
export const DEFAULT_LLAMA_MODEL_PACK = QWEN35_MODEL_PACK;
export const LLAMA_MODEL_CATALOG = deepFreeze({
  version: 1 as const,
  packs: [
    DEFAULT_LLAMA_MODEL_PACK,
    QWEN35_9B_MODEL_PACK,
    QWEN35_27B_MODEL_PACK,
    QWEN4_MODEL_PACK,
  ],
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

/** Linux Vulkan ELF dependencies from the verified b13016 vendor archive. */
export const LLAMA_LINUX_X64_VULKAN_RELEASE = deepFreeze({
  revision: LLAMA_DARWIN_ARM64_RELEASE.revision,
  executable: 'llama-server',
  maxFileBytes: 64 * 1024 ** 2,
  files: {
    'llama-server':
      '79719d321c2b79cf68b2c38f7ce4f2bb9513feb414bfdb046cd890e4ec3d9da1',
    'libllama-server-impl.so':
      'e3c04d9e3bf95439c970be01843a883e9f92af4b37b508b08a6db3d2c652c771',
    'libllama-common.so.1':
      'd348ba8549effde97b1b42576d99f2ea192f9efbb755529dad3b6cf2e41fe8a1',
    'libllama.so.1':
      'ddbedff565dec457581147c47c793d0d35197eb053850a6e0546a1518238e54b',
    'libmtmd.so.1':
      'f01b9aab8501902f027cebb6cc910c9f081910f831095f3d16c128d58f358034',
    'libggml.so.1':
      'cfe565e41d23150d9ca766e40f915d1d6e0d8c45bce154ca53a2028dd39c8583',
    'libggml-base.so.1':
      '3919c7e68dc9edc02ffdb8604ac348b1e7bbfe971809de1d0a76603a18c396f7',
    'libggml-vulkan.so':
      '5923a9f8e6f10871b4322d67b5942f575674f2d08e55ad04bc09d014880718b2',
    'libggml-rpc.so':
      '8fbbff37e000c565c0c238f2c390013fbbcd6f1c299532ae91e55e5b7780cdd5',
    'libggml-cpu-alderlake.so':
      'cb82f48dfd03a9fcf434ed798a20aeb98e1429a34e28762db9d45f114e1680d3',
    'libggml-cpu-cannonlake.so':
      '1b94070f092e4655ff905dd3417ec4623e9af4277a25021d697d50ab401c1400',
    'libggml-cpu-cascadelake.so':
      'ea10b5e2c757b4565ae070423488a627259c29ecb45f288293942f8d804097bf',
    'libggml-cpu-cooperlake.so':
      '33f058a496f34135b578a1664561e6ab980874f14b3882e29369ae2c67615904',
    'libggml-cpu-haswell.so':
      '19b3d7ebf31cfb525792c4f7716d41300fb5c30587aaecf321716867907f7051',
    'libggml-cpu-icelake.so':
      'b4e536ca2cf75e192a5dd6ff1114bd01422b458a35d06ea2a580ad03a356f7c1',
    'libggml-cpu-ivybridge.so':
      'f8c5c3aea3ec8ce3bf0526caa83c17f93f7245d496cd5753a0e86ef53e2f3645',
    'libggml-cpu-piledriver.so':
      '41aa766d0e90f91fa996a41ec57160090c4340b0ad9427a12252058773b3afe8',
    'libggml-cpu-sandybridge.so':
      'f56a87a7e364c1c212717170f692ebbe67bf496e4480397b06d4a664ed6fe24e',
    'libggml-cpu-sapphirerapids.so':
      'ffd6ab5657d05ebc7ea6bd45bf67b5b191f18745e18ef9bb179326cefe8598a8',
    'libggml-cpu-skylakex.so':
      '9630213a99658ab7b0d220075cbb374ef291bef0a475ead3dfb376940db9caee',
    'libggml-cpu-sse42.so':
      '69ab68c2d2bb4402e585315ed76eaf901bd8427c99f3dbad303a5171981911ef',
    'libggml-cpu-x64.so':
      '7a2ead467710ed227b6120df270aa5928e487dfd53545c38e15cf1e6a135f201',
    'libggml-cpu-zen4.so':
      '0cd1a73f92eb164763fcaf4269bc8c89d1200e3c22a0502a3fc7e72b9107f14a',
  },
});

/** Linux CUDA 12.8 ELF dependencies from both verified b13016 vendor archives. */
export const LLAMA_LINUX_X64_CUDA_RELEASE = deepFreeze({
  revision: LLAMA_DARWIN_ARM64_RELEASE.revision,
  executable: 'llama-server',
  // libcublasLt.so.12 is by far the largest companion library. Stream staging
  // rather than allocating its entire contents in the desktop sidecar.
  maxFileBytes: 751_775_824,
  verificationTimeoutMs: 60_000,
  files: {
    'llama-server':
      '3703b91b66a1e5923371db3965767269c8827df6208ab9dc34bc1dc88e853c7d',
    'libllama-server-impl.so':
      '33623f1b19687964621cd95bbdd552049b743e09c617d251ed775dc5fb0ee717',
    'libllama-common.so.1':
      'cee65aea9cf4da0e718e4fae40e803dfb58e5eda0e720fdafcb27fe8490baf7e',
    'libllama.so.1':
      'eea323d16c8acec2d8fde957b41ffdca7ac89212ab39caa09de7a2ec68f823ce',
    'libmtmd.so.1':
      '55dff74be112bdeb1f045729307f2e898c5bd68ad426a5ad9d3ce66d1b8c6225',
    'libggml.so.1':
      '9793733fafb658222f073e551128f2f5b5862070f063fcb401f4c2e5421cf108',
    'libggml-base.so.1':
      '4c6836ca7b18c6ef1008a4ab689b3d8673f28e8f9e3b28ea7d07008dd25aa919',
    'libggml-cuda.so':
      '6e66224a03e3a3cd89904f40eaef244bc5d479b5c337dc200348e5f2eadc74e2',
    'libggml-rpc.so':
      'ce0a60ec36bb9e82e033554eedc66f3f477aa4e34890271a1690a1bb0a6d9f75',
    'libcublasLt.so.12':
      '974927b9af78cadc0412ea3ab296da791af02c2dd0de5a35b5f0fbb8dc5d0a4d',
    'libcublas.so.12':
      '18a5df540d156e9aff0363776fefab7884b614f122847b51c3eb1da772048e5c',
    'libcudart.so.12':
      'c3a75b33af334a3486d197dbd1584a2985183ba4688d237a2be5f2f679329920',
    'libggml-cpu-alderlake.so':
      'c8e842d7e10a75a9a51916b078223ba9f80f2a2fec193f2edee6a06e83b971f9',
    'libggml-cpu-cannonlake.so':
      '1f0957276072c9ae0d437a26ba4eaed54a75133c5bfaf252f4e48122711819fb',
    'libggml-cpu-cascadelake.so':
      '3b3e99e8c36252e461465d928615a21730ba81a699619a99d9d8209fd1558d8f',
    'libggml-cpu-cooperlake.so':
      '4480b61e522f502470c14be51d0276d2eba290ce1626f8f72090a51697cbca0c',
    'libggml-cpu-haswell.so':
      '458fd2fac2b2006e1c5c74ea2960427b803d7fa62ece7fb376a46db6d9b763ad',
    'libggml-cpu-icelake.so':
      'bd1d33ac11a549eaf3c9499757df944d64949cf07eb5246a36dfc41b6fb8be10',
    'libggml-cpu-ivybridge.so':
      'c65cf101e3b4ce29179ab7bda975d304fddec6ef14bf6357f36055a915cd9121',
    'libggml-cpu-piledriver.so':
      '9f018beb556ff2fd758890285269efcf4a4fe6b1591f9abec2cc5e33bef02af1',
    'libggml-cpu-sandybridge.so':
      'c99f0cf5026e5985a8c6ead9af8ce7e580ca768403210b39d084800acb0364f1',
    'libggml-cpu-sapphirerapids.so':
      'e3b0a605119e2875786de0c2252d3342eedcb9a3000f6708f9d0300e9377a17d',
    'libggml-cpu-skylakex.so':
      '717c70fae38e3d7340d704559d9d19f27d4499f64ecd4f21efb55b2788e45b7b',
    'libggml-cpu-sse42.so':
      '8c240dae96aee4d8ff8b94f5debd8d381411b73bea548eec8c469d8320010582',
    'libggml-cpu-x64.so':
      '8d8fbfd91815e6a2c26ce535ae534e611fd8b4cf02bd888686ac7159d278f754',
    'libggml-cpu-zen4.so':
      '356fb900c233ddab132261f16d77ad6bb866aa581fef56fdb39f2ab89f1b0200',
  },
});
