import { setInferenceResolver } from '@happyvertical/smrt-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getAI = vi.fn(async (_options: unknown) => ({ chat: vi.fn() }));
vi.mock('@happyvertical/ai', async (original) => ({
  ...(await original<object>()),
  getAI: (options: unknown) => getAI(options),
}));

import { configuredAssistantAI } from './sveltekit.js';

const OPENAI = 'env-openai-key';
const ANTHROPIC = 'env-anthropic-key';

describe('the environment key of the service a person chose', () => {
  beforeEach(() => {
    getAI.mockClear();
    for (const name of [
      'SMRT_AI_PROVIDER',
      'SMRT_AI_API_KEY',
      'SMRT_AI_BASE_URL',
      'HAVE_AI_PROVIDER',
      'HAVE_AI_API_KEY',
      'HAVE_AI_BASE_URL',
      'OPENAI_API_KEY',
      'ANTHROPIC_API_KEY',
      'GEMINI_API_KEY',
    ])
      vi.stubEnv(name, undefined);
  });
  afterEach(() => {
    setInferenceResolver(undefined);
    vi.unstubAllEnvs();
  });

  const answer = async (
    env: Record<string, string>,
    provider = 'anthropic',
  ) => {
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    await configuredAssistantAI(
      {
        principal: { userId: 'owner', profileId: 'p', tenantId: 'tenant' },
        event: { request: new Request('http://app.test') } as never,
      },
      async () => ({
        provider,
        accepts: (connection) => connection.provider === provider,
      }),
    );
    return getAI.mock.calls.at(-1)?.[0];
  };

  it.each([
    [{ OPENAI_API_KEY: OPENAI, ANTHROPIC_API_KEY: ANTHROPIC }],
    [
      {
        SMRT_AI_PROVIDER: 'openai',
        SMRT_AI_API_KEY: OPENAI,
        ANTHROPIC_API_KEY: ANTHROPIC,
      },
    ],
    [{ ANTHROPIC_API_KEY: ANTHROPIC }],
  ])('answers with it beside another service’s (%#)', async (env) => {
    expect(await answer(env as never)).toMatchObject({
      provider: 'anthropic',
      apiKey: ANTHROPIC,
    });
  });

  it.each([
    [{ OPENAI_API_KEY: OPENAI }],
    // A key that names no service is not known to be Anthropic's.
    [{ OPENAI_API_KEY: OPENAI, SMRT_AI_API_KEY: 'unnamed-key' }],
    // The SDK would send Anthropic's key to this address.
    [
      {
        OPENAI_API_KEY: OPENAI,
        ANTHROPIC_API_KEY: ANTHROPIC,
        HAVE_AI_BASE_URL: 'https://elsewhere.example/v1',
      },
    ],
  ])('never answers with a key that is not its own (%#)', async (env) => {
    await expect(answer(env as never)).rejects.toThrow();
    expect(getAI).not.toHaveBeenCalled();
  });

  it('never answers through a tier that names another service', async () => {
    setInferenceResolver({
      resolve: async (request) => ({
        tierResolved: request.tier === 'auto' ? 'good' : request.tier,
        target: { provider: 'openai', model: 'm', source: 'app' },
        via: 'resolver',
      }),
    });
    for (const env of [
      { OPENAI_API_KEY: OPENAI },
      { OPENAI_API_KEY: OPENAI, ANTHROPIC_API_KEY: ANTHROPIC },
    ])
      await expect(answer(env as never)).rejects.toThrow();
    expect(getAI).not.toHaveBeenCalled();
  });
});
