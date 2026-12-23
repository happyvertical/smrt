import { expect, it } from 'vitest';
import type { ModelPackManifest } from '../model-bank/index.js';
import {
  DEFAULT_LLAMA_MODEL_PACK,
  LLAMA_MODEL_CATALOG,
  llamaModelPack,
  QWEN4_MODEL_PACK,
  QWEN35_9B_MODEL_PACK,
  QWEN35_27B_MODEL_PACK,
  QWEN35_MODEL_PACK,
} from './pins.js';
import { checkHost } from './qualification.js';
import { configuredLlamaRuntime } from './runtime.js';

const GiB = 1024 ** 3;
const compact: ModelPackManifest = {
  ...QWEN4_MODEL_PACK,
  target: { id: 'compact-fixture', kind: 'managed', label: 'Compact' },
  requirements: {
    ...QWEN4_MODEL_PACK.requirements,
    minimumMemoryBytes: 8 * GiB,
  },
};
const key = () => 'fixture-host';

it('curates Qwen3.5 by size, then Qwen4, and resolves packs by id', () => {
  expect(LLAMA_MODEL_CATALOG.version).toBe(1);
  expect(LLAMA_MODEL_CATALOG.packs).toEqual([
    QWEN35_MODEL_PACK,
    QWEN35_9B_MODEL_PACK,
    QWEN35_27B_MODEL_PACK,
    QWEN4_MODEL_PACK,
  ]);
  expect(DEFAULT_LLAMA_MODEL_PACK).toBe(QWEN35_MODEL_PACK);
  expect(llamaModelPack(QWEN35_MODEL_PACK.target.id)).toBe(QWEN35_MODEL_PACK);
  expect(llamaModelPack(QWEN4_MODEL_PACK.target.id)).toBe(QWEN4_MODEL_PACK);
  // Callers without a model keep their Qwen4 binding.
  expect(() => llamaModelPack('compact-fixture')).toThrow('Unknown managed');
  expect(configuredLlamaRuntime({}).pack).toBe(QWEN4_MODEL_PACK);
  expect(
    configuredLlamaRuntime({ modelId: QWEN35_MODEL_PACK.target.id }).pack,
  ).toBe(QWEN35_MODEL_PACK);
  expect(() =>
    configuredLlamaRuntime({ modelId: 'compact-fixture' }),
  ).toThrow();
});

it('pins the Qwen3.5 pack to one upstream revision and exact file digests', () => {
  const revision = 'e87f176479d0855a907a41277aca2f8ee7a09523';
  expect(QWEN35_MODEL_PACK.revision).toBe(revision);
  expect(QWEN35_MODEL_PACK.license).toEqual({
    id: 'Apache-2.0',
    notice: `https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/blob/${revision}/README.md`,
    // The pinned repository has no LICENSE; its README names this one.
    textUrl: 'https://huggingface.co/Qwen/Qwen3.5-4B/blob/main/LICENSE',
  });
  expect(
    QWEN35_MODEL_PACK.files.map(({ name, bytes, sha256, url }) => ({
      name,
      bytes,
      sha256,
      url,
    })),
  ).toEqual([
    {
      name: 'Qwen3.5-4B-Q4_K_M.gguf',
      bytes: 2_740_937_888,
      sha256:
        '00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4',
      url: `https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/${revision}/Qwen3.5-4B-Q4_K_M.gguf`,
    },
    {
      name: 'mmproj-F16.gguf',
      bytes: 672_423_616,
      sha256:
        'cd88edcf8d031894960bb0c9c5b9b7e1fea6ebee02b9f7ce925a00d12891f864',
      url: `https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/${revision}/mmproj-F16.gguf`,
    },
  ]);
  expect(
    QWEN35_MODEL_PACK.files.reduce((total, file) => total + file.bytes, 0),
  ).toBe(3_413_361_504);
});

it('pins the larger Qwen3.5 packs and says which computers they suit', () => {
  for (const [pack, size, revision] of [
    [QWEN35_9B_MODEL_PACK, '9B', '3885219b6810b007914f3a7950a8d1b469d598a5'],
    [QWEN35_27B_MODEL_PACK, '27B', '3221f178a6b842d04f1fb42f1c413534adcc0a6a'],
  ] as const) {
    expect(pack.revision).toBe(revision);
    expect(pack.license.id).toBe('Apache-2.0');
    expect(pack.files.map(({ name }) => name)).toEqual([
      `Qwen3.5-${size}-Q4_K_M.gguf`,
      'mmproj-F16.gguf',
    ]);
    for (const { name, url, sha256 } of pack.files) {
      expect(url).toBe(
        `https://huggingface.co/unsloth/Qwen3.5-${size}-GGUF/resolve/${revision}/${name}`,
      );
      expect(sha256).toMatch(/^[a-f0-9]{64}$/);
    }
    expect(llamaModelPack(pack.target.id)).toBe(pack);
  }
  const fits = (total: number, pack: ModelPackManifest) =>
    checkHost(
      'darwin',
      'arm64',
      total * GiB,
      total * GiB,
      key,
      new Map(),
      pack,
    );
  expect(fits(8, QWEN35_9B_MODEL_PACK)).toBe('insufficient-memory');
  expect(fits(16, QWEN35_9B_MODEL_PACK)).toHaveProperty('verdict');
  expect(fits(16, QWEN35_27B_MODEL_PACK)).toBe('insufficient-memory');
  expect(fits(32, QWEN35_27B_MODEL_PACK)).toHaveProperty('verdict');
});

// Replaces "judges each pack against its own memory floor and never
// qualifies Qwen4 on a real host": no host allowlist remains, so the real
// machine is no longer asserted; each pack is judged by its own estimate.
it('judges each pack by its own estimate, with no host allowlist', () => {
  const none = new Map();
  const fits = (total: number, pack?: ModelPackManifest) =>
    checkHost('darwin', 'arm64', total, total, key, none, pack);
  // 32 GiB is too small for Qwen4-35B but comfortable for Qwen3.5.
  expect(fits(32 * GiB)).toBe('insufficient-memory');
  expect(fits(32 * GiB, QWEN35_MODEL_PACK)).toMatchObject({
    verdict: 'comfortable',
    verified: false,
  });
  expect(fits(64 * GiB)).toMatchObject({ verdict: 'tight' });
  // A pack's own declared floor still applies above the estimate.
  const floor = {
    ...QWEN35_MODEL_PACK,
    requirements: {
      ...QWEN35_MODEL_PACK.requirements,
      minimumMemoryBytes: 48 * GiB,
    },
  };
  expect(fits(32 * GiB, floor)).toBe('insufficient-memory');
  // The compact fixture carries Qwen4's 35 GB of weights: its low declared
  // floor does not make it fit.
  expect(fits(16 * GiB, compact)).toBe('insufficient-memory');
  expect(
    checkHost('linux', 'x64', 64 * GiB, 64 * GiB, key, none, compact),
  ).toBe('unsupported-platform');
});
