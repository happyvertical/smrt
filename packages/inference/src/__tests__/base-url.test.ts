import { describe, expect, it } from 'vitest';
import { findInferenceConfigIssues } from '../config.js';
import { inferenceProbeUrl } from '../node.js';
import { parseInferenceProviderConfig } from '../provider-config.js';
import { normalizeInferenceBaseUrl } from '../provider-settings/endpoints.js';
import { validateInferencePreferences } from '../settings/preferences.js';

const slashes = `https://x.example/v1${'/'.repeat(200_000)}x`;
const overLong = `https://x.example/${'a'.repeat(2048)}`;

function elapsed(run: () => unknown): number {
  const started = performance.now();
  run();
  return performance.now() - started;
}

describe('endpoint addresses', () => {
  it('builds a probe URL from a long run of slashes in linear time', () => {
    expect(
      elapsed(() =>
        inferenceProbeUrl({ provider: 'openai', baseUrl: slashes }),
      ),
    ).toBeLessThan(1_000);
    expect(
      inferenceProbeUrl({
        provider: 'openai',
        baseUrl: 'https://x.example///',
      }),
    ).toBe('https://x.example/models');
  });

  it('normalizes a long run of slashes in linear time', () => {
    expect(elapsed(() => normalizeInferenceBaseUrl(slashes))).toBeLessThan(
      1_000,
    );
    expect(normalizeInferenceBaseUrl('https://x.example/v1//')).toBe(
      'https://x.example/v1',
    );
  });

  it('refuses an over-long address in preferences', () => {
    expect(validateInferencePreferences({ baseUrl: overLong }).ok).toBe(false);
  });

  it('refuses an over-long address in a stored binding', () => {
    expect(() =>
      parseInferenceProviderConfig({
        provider: 'openai',
        baseUrl: overLong,
        apiKey: 'sk-test-0123456789',
      }),
    ).toThrow(/baseUrl/);
  });

  it.each([
    [
      'alias',
      {
        aliases: {
          long: {
            candidates: [{ provider: 'openai', model: 'm', baseUrl: overLong }],
          },
        },
      },
    ],
    [
      'tier',
      {
        tiers: {
          cheap: { provider: 'openai', model: 'm', baseUrl: overLong },
        },
      },
    ],
  ])('reports an over-long address on an %s candidate', (_, config) => {
    expect(
      findInferenceConfigIssues(config).map((issue) => issue.message),
    ).toContainEqual(expect.stringContaining('baseUrl is longer than'));
  });
});
