import { describe, expect, it } from 'vitest';
import { inferencePresetFor } from './inference-capabilities.js';

describe('inferencePresetFor with a hostile baseUrl', () => {
  it('trims a long run of slashes in linear time', () => {
    const baseUrl = `https://x.example${'/'.repeat(200_000)}x`;
    const started = performance.now();
    expect(inferencePresetFor({ baseUrl })).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
