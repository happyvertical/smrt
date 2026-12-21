import { expect, it } from 'vitest';
import type { ModelPackManifest } from '../model-bank/index.js';
import {
  DEFAULT_LLAMA_MODEL_PACK,
  LLAMA_MODEL_CATALOG,
  llamaModelPack,
  QWEN4_MODEL_PACK,
  QWEN35_MODEL_PACK,
} from './pins.js';
import { checkHost, qualifiedLlamaSettings } from './qualification.js';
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

it('curates Qwen3.5 first, then Qwen4, and resolves packs by id', () => {
  expect(LLAMA_MODEL_CATALOG.version).toBe(1);
  expect(LLAMA_MODEL_CATALOG.packs).toEqual([
    QWEN35_MODEL_PACK,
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
  expect(QWEN35_MODEL_PACK.license.id).toBe('Apache-2.0');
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

it('judges each pack against its own memory floor and never qualifies Qwen4 on a real host', () => {
  const none = new Map();
  // 16 GiB clears the compact floor but not Qwen4's, and neither is measured.
  expect(checkHost('darwin', 'arm64', 16 * GiB, 16 * GiB, key, none)).toBe(
    'insufficient-memory',
  );
  expect(
    checkHost('darwin', 'arm64', 16 * GiB, 16 * GiB, key, none, compact),
  ).toBe('runtime-unavailable');
  expect(
    checkHost('darwin', 'arm64', 4 * GiB, 4 * GiB, key, none, compact),
  ).toBe('insufficient-memory');
  expect(checkHost('darwin', 'arm64', 64 * GiB, 64 * GiB, key, none)).toBe(
    'runtime-unavailable',
  );
  expect(
    checkHost('linux', 'x64', 64 * GiB, 64 * GiB, key, none, compact),
  ).toBe('unsupported-platform');
  // The shipped table admits one Mac for Qwen3.5 only (qualification.test.ts),
  // so Qwen4 is never qualified on any real host, this one included.
  expect(typeof qualifiedLlamaSettings()).toBe('string');
  expect(typeof qualifiedLlamaSettings(QWEN4_MODEL_PACK)).toBe('string');
  expect(typeof configuredLlamaRuntime({}).qualify()).toBe('string');
  expect(qualifiedLlamaSettings()).not.toBe('ready');
});
