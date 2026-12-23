import { describe, expect, it } from 'vitest';
import {
  assessLocalModelFit,
  estimateLocalModelMemory,
  type LocalModelFitInput,
  preferredContextTokens,
} from './fit.js';
import {
  loadedWeightBytes,
  QWEN4_MODEL_PACK,
  QWEN35_MODEL_PACK,
} from './pins.js';

const GIB = 1024 ** 3;
const qwen35 = loadedWeightBytes(QWEN35_MODEL_PACK.files);
const qwen4 = loadedWeightBytes(QWEN4_MODEL_PACK.files);
const base = {
  platform: 'darwin',
  arch: 'arm64',
  contextTokens: 8192,
  availableMemoryBytes: 64 * GIB,
  freeDiskBytes: 500e9,
  requiredDiskBytes: 40e9,
} satisfies Partial<LocalModelFitInput>;

describe('estimateLocalModelMemory', () => {
  it('covers the one measured configuration with margin', () => {
    // Mac16,9, b13016 Metal, Qwen3.5-4B Q4_K_M, context 8192.
    const measuredTextOnlyPeakRss = 3_429_220_352;
    const measuredWithProjectorPeakRss = 4_234_739_712;
    expect(qwen35).toBe(2_740_937_888);
    const estimate = estimateLocalModelMemory(qwen35, 8192);
    expect(estimate).toEqual({
      modelBytes: 4_899_738_202,
      requiredBytes: 8_120_963_674,
      availableFloorBytes: 2_449_869_101,
    });
    expect(estimate.modelBytes / measuredTextOnlyPeakRss).toBeGreaterThan(1.4);
    expect(estimate.modelBytes).toBeGreaterThan(measuredWithProjectorPeakRss);
  });

  it('takes the larger context unless that alone makes the model too large', () => {
    // Without a measured figure, the generous estimate.
    expect(preferredContextTokens(qwen35, 16 * GIB)).toBe(32_768);
    expect(preferredContextTokens(qwen35, 8 * GIB)).toBe(8192);
    const measured = QWEN35_MODEL_PACK.requirements.contextBytesPerToken;
    expect(preferredContextTokens(qwen35, 16 * GIB, measured)).toBe(32_768);
    expect(preferredContextTokens(qwen35, 8 * GIB, measured)).toBe(16_384);
    // Nothing is known of this one beyond the estimate; it fits at 48 GiB.
    expect(preferredContextTokens(qwen4, 48 * GIB)).toBe(32_768);
  });

  it('takes only bytes and a context, for a file with no pin', () => {
    const small = estimateLocalModelMemory(1e9, 2048);
    const long = estimateLocalModelMemory(1e9, 32_768);
    expect(long.modelBytes - small.modelBytes).toBe(30_720 * 128 * 1024);
    expect(estimateLocalModelMemory(1e9).modelBytes).toBe(
      estimateLocalModelMemory(1e9, 8192).modelBytes,
    );
    expect(() => estimateLocalModelMemory(-1, 8192)).toThrow();
    expect(() => estimateLocalModelMemory(1e9, 0)).toThrow();
    expect(() => estimateLocalModelMemory(Number.NaN, 8192)).toThrow();
  });

  it('derives the pinned packs memory requirement from the estimate', () => {
    expect(QWEN35_MODEL_PACK.requirements.minimumMemoryBytes).toBe(
      estimateLocalModelMemory(qwen35, 8192, 48 * 1024).requiredBytes,
    );
    expect(QWEN4_MODEL_PACK.requirements.minimumMemoryBytes).toBe(
      47_053_342_656,
    );
  });
});

describe('assessLocalModelFit', () => {
  it.each([
    // weights, total GiB, verdict, static block
    ['Qwen3.5', qwen35, 8, 'tight', undefined],
    ['Qwen3.5', qwen35, 16, 'comfortable', undefined],
    ['Qwen3.5', qwen35, 32, 'comfortable', undefined],
    ['Qwen3.5', qwen35, 64, 'comfortable', undefined],
    ['Qwen4-35B', qwen4, 32, 'too-large', 'insufficient-memory'],
    ['Qwen4-35B', qwen4, 48, 'tight', undefined],
    // Observed at warning memory pressure while resident on 64 GiB.
    ['Qwen4-35B', qwen4, 64, 'tight', undefined],
    ['Qwen4-35B', qwen4, 128, 'comfortable', undefined],
  ] as const)('%s on %i GiB is %s', (_name, weightBytes, total, verdict, blocked) => {
    const fit = assessLocalModelFit({
      ...base,
      weightBytes,
      totalMemoryBytes: total * GIB,
    });
    expect(fit.verdict).toBe(verdict);
    expect(fit.blocked).toBe(blocked);
    expect(fit.shortfall).toBeUndefined();
  });

  it('blocks on too little free disk, never on a tight fit', () => {
    const fit = assessLocalModelFit({
      ...base,
      weightBytes: qwen35,
      totalMemoryBytes: 8 * GIB,
      freeDiskBytes: 3e9,
      requiredDiskBytes: 3.5e9,
    });
    expect(fit).toMatchObject({
      verdict: 'tight',
      blocked: 'insufficient-disk',
    });
    expect(
      assessLocalModelFit({
        ...base,
        weightBytes: qwen35,
        totalMemoryBytes: 8 * GIB,
        freeDiskBytes: 3.5e9,
        requiredDiskBytes: 3.5e9,
      }).blocked,
    ).toBeUndefined();
  });

  it('fails the momentary check closed on an unreadable or low reading', () => {
    const input = { ...base, weightBytes: qwen35, totalMemoryBytes: 16 * GIB };
    expect(
      assessLocalModelFit({ ...input, availableMemoryBytes: 'unreadable' }),
    ).toMatchObject({ verdict: 'comfortable', shortfall: 'memory-unreadable' });
    expect(
      assessLocalModelFit({ ...input, availableMemoryBytes: 2_449_869_100 })
        .shortfall,
    ).toBe('insufficient-memory');
    expect(
      assessLocalModelFit({ ...input, availableMemoryBytes: 2_449_869_101 })
        .shortfall,
    ).toBeUndefined();
  });

  it.each([
    ['linux', 'x64'],
    ['linux', 'arm64'],
    ['win32', 'x64'],
    ['darwin', 'x64'],
  ])('has no runtime for %s %s', (platform, arch) => {
    expect(
      assessLocalModelFit({
        ...base,
        platform,
        arch,
        weightBytes: qwen35,
        totalMemoryBytes: 64 * GIB,
      }).blocked,
    ).toBe('unsupported-platform');
  });
});
