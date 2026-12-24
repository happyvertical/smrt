import type { InferencePreferences } from '@happyvertical/smrt-inference/server';
import { withTenant } from '@happyvertical/smrt-tenancy';
import { describe, expect, it, vi } from 'vitest';
import {
  cookbookOllamaModels,
  createCookbookLocalSelection,
} from '../host/local-inference.js';

const owner = { tenantId: 'tenant', userId: 'owner' };

function fixture(defaults: InferencePreferences, local = true) {
  const readDefaults = vi.fn(async () => defaults);
  const isOwner = vi.fn(
    async (tenantId: string, userId: string) =>
      tenantId === owner.tenantId && userId === owner.userId,
  );
  const read = createCookbookLocalSelection({
    isLocal: async () => local,
    isOwner,
    readDefaults,
  });
  return { read, readDefaults, isOwner };
}

describe('cookbook keyless local inference selection', () => {
  it.each([
    undefined,
    'http://localhost:11434',
    'http://127.0.0.1:11434',
  ])('resolves explicit Ollama settings at %s', async (baseUrl) => {
    const { read } = fixture({
      mode: 'local',
      provider: 'ollama',
      baseUrl,
      model: 'qwen3:4b',
    });
    await expect(withTenant(owner, () => read(owner))).resolves.toEqual({
      mode: 'local',
      target: {
        provider: 'ollama',
        baseUrl: baseUrl ?? 'http://127.0.0.1:11434',
        model: 'qwen3:4b',
        apiKey: 'smrt-local',
        source: 'local',
      },
    });
  });

  it.each([
    { baseUrl: 'https://example.test' },
    { baseUrl: 'http://localhost.evil.test:11434' },
    { baseUrl: 'http://localhost:11434/v1' },
    { model: '' },
    { provider: 'openai' },
  ])('blocks fallback for unsupported explicit local settings %j', async (patch) => {
    const { read } = fixture({
      mode: 'local',
      provider: 'ollama',
      model: 'qwen3:4b',
      ...patch,
    });
    await expect(withTenant(owner, () => read(owner))).resolves.toEqual({
      mode: 'local',
    });
  });

  it('reads preferences only for the matching verified local owner', async () => {
    const { read, readDefaults } = fixture({ mode: 'off' });
    const { read: hosted, readDefaults: readHosted } = fixture(
      { mode: 'off' },
      false,
    );
    await expect(read(owner)).resolves.toBeUndefined();
    await expect(
      withTenant(owner, () => read({ ...owner, tenantId: 'other' })),
    ).resolves.toBeUndefined();
    const member = { ...owner, userId: 'staff' };
    await expect(
      withTenant(member, () => read(member)),
    ).resolves.toBeUndefined();
    await expect(
      withTenant(owner, () => hosted(owner)),
    ).resolves.toBeUndefined();
    expect(readDefaults).not.toHaveBeenCalled();
    expect(readHosted).not.toHaveBeenCalled();
    await expect(withTenant(owner, () => read(owner))).resolves.toEqual({
      mode: 'off',
    });
  });

  it.each([
    {},
    { mode: 'byo' as const, provider: 'openai' },
  ])('preserves ordinary resolver behavior for %j', async (defaults) => {
    await expect(
      withTenant(owner, () => fixture(defaults).read(owner)),
    ).resolves.toBeUndefined();
  });
});

it('exposes only valid model ids from the fixed trusted discovery inventory', () => {
  expect(
    cookbookOllamaModels([
      {
        service: 'ollama',
        baseUrl: 'https://example.test',
        models: ['remote'],
      },
      {
        service: 'lemonade',
        baseUrl: 'http://127.0.0.1:13305',
        models: ['lemonade'],
      },
      {
        service: 'ollama',
        baseUrl: 'http://127.0.0.1:11434',
        models: ['fixture', 'fixture', 'with spaces', '', null, 'two:4b'],
      },
    ]),
  ).toEqual(['fixture', 'two:4b']);
});
