import { expect, it } from 'vitest';
import type { ModelPackManifest } from '../model-bank/index.js';
import {
  DEFAULT_LLAMA_MODEL_PACK,
  LLAMA_MODEL_CATALOG,
  llamaModelPack,
  QWEN4_MODEL_PACK,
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

it('keeps the curated catalog to Qwen4 and resolves packs by id', () => {
  expect(LLAMA_MODEL_CATALOG.version).toBe(1);
  expect(LLAMA_MODEL_CATALOG.packs).toEqual([QWEN4_MODEL_PACK]);
  expect(DEFAULT_LLAMA_MODEL_PACK).toBe(QWEN4_MODEL_PACK);
  expect(llamaModelPack(QWEN4_MODEL_PACK.target.id)).toBe(QWEN4_MODEL_PACK);
  expect(() => llamaModelPack('compact-fixture')).toThrow('Unknown managed');
  expect(configuredLlamaRuntime({}).pack).toBe(QWEN4_MODEL_PACK);
  expect(() =>
    configuredLlamaRuntime({ modelId: 'compact-fixture' }),
  ).toThrow();
});

it('judges each pack against its own memory floor and never qualifies an unmeasured host', () => {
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
  // The shipped host table stays empty: no real host is ever qualified.
  expect(typeof qualifiedLlamaSettings()).toBe('string');
  expect(typeof qualifiedLlamaSettings(QWEN4_MODEL_PACK)).toBe('string');
  expect(typeof configuredLlamaRuntime({}).qualify()).toBe('string');
  expect(qualifiedLlamaSettings()).not.toBe('ready');
});
