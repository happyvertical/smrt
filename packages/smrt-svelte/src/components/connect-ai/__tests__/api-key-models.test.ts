import { expect, it, vi } from 'vitest';
import { apiKeyModelsFrom, requestApiKeyModels } from '../api-key-models.js';

it('lists chat models, newest first, from each service’s own answer', () => {
  expect(
    apiKeyModelsFrom({
      data: [
        { id: 'chat-old', created: 1 },
        { id: 'text-embedding-9', created: 9 },
        { id: 'chat-new', created: 5 },
      ],
    }),
  ).toEqual([
    { id: 'chat-new', label: 'chat-new' },
    { id: 'chat-old', label: 'chat-old' },
  ]);
  expect(
    apiKeyModelsFrom({
      data: [
        { id: 'a', display_name: 'A', created_at: '2026-01-01T00:00:00Z' },
        { id: 'b', display_name: 'B', created_at: '2026-06-01T00:00:00Z' },
      ],
    }),
  ).toEqual([
    { id: 'b', label: 'B' },
    { id: 'a', label: 'A' },
  ]);
  expect(
    apiKeyModelsFrom({
      models: [
        {
          name: 'models/g',
          displayName: 'G',
          supportedGenerationMethods: ['generateContent'],
        },
        { name: 'models/e', supportedGenerationMethods: ['embedContent'] },
      ],
    }),
  ).toEqual([{ id: 'g', label: 'G' }]);
  expect(apiKeyModelsFrom(null)).toEqual([]);
  expect(apiKeyModelsFrom({ data: [null, { id: 'has space' }, {}] })).toEqual(
    [],
  );
});

it.each([
  ['openai', undefined, 'https://api.openai.com/', 'authorization'],
  ['anthropic', undefined, 'https://api.anthropic.com/', 'x-api-key'],
  [
    'gemini',
    undefined,
    'https://generativelanguage.googleapis.com/',
    'x-goog-api-key',
  ],
  [
    'openai',
    'https://ai.example.test/v1',
    'https://ai.example.test/v1/models',
    'authorization',
  ],
])('sends the key only to its own service: %s %s', async (provider, baseUrl, start, header) => {
  const request = vi.fn(async (_url: unknown, _init?: RequestInit) =>
    Response.json({ data: [{ id: 'one' }] }),
  );
  expect(
    await requestApiKeyModels(
      { provider, ...(baseUrl ? { baseUrl } : {}) },
      'fixture-key',
      request as unknown as typeof fetch,
    ),
  ).toEqual([{ id: 'one', label: 'one' }]);
  expect(request).toHaveBeenCalledOnce();
  const [url, init] = request.mock.calls[0]!;
  expect(String(url).startsWith(start)).toBe(true);
  expect(String(url)).not.toContain('fixture-key');
  expect(new Headers(init?.headers).get(header)).toContain('fixture-key');
  expect(init?.redirect).toBe('manual');
});

it('tells a refused key from a service that lists nothing', async () => {
  const answer = (response: () => Response | Promise<Response>) =>
    requestApiKeyModels({ provider: 'openai' }, 'fixture-key', (async () =>
      response()) as typeof fetch);
  expect(await answer(() => new Response('', { status: 401 }))).toBe('refused');
  expect(await answer(() => new Response('', { status: 500 }))).toBe(
    'unavailable',
  );
  expect(await answer(() => new Response('<html>'))).toBe('unavailable');
  expect(await answer(() => Response.json({ data: [] }))).toBe('unavailable');
  expect(
    await answer(() => Promise.reject(new TypeError('fetch failed'))),
  ).toBe('unavailable');
});
