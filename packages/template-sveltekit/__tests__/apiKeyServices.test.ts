import { InferenceSettingsService } from '@happyvertical/smrt-inference/server';
import { expect, it } from 'vitest';
import { apiKeyServices } from '../host/settings.js';

const providers =
  InferenceSettingsService.prototype.listProviderOptions.call({});

it('lists only the services that take an API key and power chat, by name', () => {
  // The unfiltered list has local servers, voices, video and sign-ins.
  expect(providers.length).toBeGreaterThan(15);
  const page = apiKeyServices({ defaults: {}, providers });
  expect(page.providers.map(({ label }) => label)).toEqual([
    'OpenAI',
    'Anthropic',
    'Google Gemini',
    'OpenRouter',
    'Other (OpenAI-compatible)',
  ]);
  expect(page.providers.every(({ requiresApiKey }) => requiresApiKey)).toBe(
    true,
  );
  expect(page.providers.find(({ id }) => id === 'openrouter')?.kind).toBe(
    'preset',
  );
});

it('keeps a listed choice, and opens with nothing chosen for any other', () => {
  const open = (defaults: Parameters<typeof apiKeyServices>[0]['defaults']) =>
    apiKeyServices({ defaults, providers }).defaults;
  const anthropic = { provider: 'anthropic', model: 'a', keySet: true };
  expect(open(anthropic)).toEqual(anthropic);
  expect(
    open({ provider: 'openai', baseUrl: 'https://api.openai.com/v1' }).provider,
  ).toBe('openai');
  expect(
    open({ provider: 'openai', baseUrl: 'https://ai.example.test/v1' }),
  ).toMatchObject({
    provider: 'other',
    baseUrl: 'https://ai.example.test/v1',
  });
  expect(
    open({ provider: 'huggingface', baseUrl: 'https://x.test', keySet: true }),
  ).toEqual({ mode: 'byo', defaultTier: undefined, keySet: false });
});
