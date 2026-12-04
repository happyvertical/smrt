import { describe, expect, it } from 'vitest';
import { buildListQuery, createDefinitionFetchers } from './index.js';

describe('explicit display-label presentation transport', () => {
  it('keeps legacy list queries and ordinary presentation field filters unchanged', () => {
    expect(buildListQuery()).toBe('');
    expect(buildListQuery({ limit: 10, offset: 5 })).toBe('?limit=10&offset=5');
    expect(buildListQuery({ where: { presentation: 'draft' } })).toBe(
      '?presentation=draft',
    );
  });
  it('encodes only the exact explicit option and refuses filter-based mode smuggling', () => {
    expect(buildListQuery({ presentation: 'displayLabel' })).toBe(
      '?smrt%5Bpresentation%5D=displayLabel',
    );
    for (const presentation of [
      'unknown',
      '',
      null,
      {},
      ['displayLabel'],
      true,
    ])
      expect(buildListQuery({ presentation })).toBe('');
    expect(
      buildListQuery({ where: { 'smrt[presentation]': 'displayLabel' } }),
    ).toBe('');
    expect(
      buildListQuery(Object.create({ presentation: 'displayLabel' })),
    ).toBe('');
  });
  it('keeps legacy detail URLs and payloads, while preserving opt-in envelope metadata', async () => {
    const requests: string[] = [];
    const payload = {
      data: { id: 'row', displayLabel: 'Unknown item' },
      presentation: { displayLabel: { isFallback: true } },
    };
    const fetchFn: typeof fetch = async (input) => {
      requests.push(String(input));
      return new Response(JSON.stringify(payload));
    };
    const fetchers = createDefinitionFetchers(
      { name: 'items', endpoint: '/items' },
      '/api/v1',
      fetchFn,
    );
    if (!fetchers.get) throw new Error('Definition fetchers must support get');
    expect(await fetchers.get('row')).toEqual(payload);
    expect(await fetchers.get('row', { presentation: 'displayLabel' })).toEqual(
      payload,
    );
    await fetchers.get(
      'row',
      JSON.parse('{"presentation":{"kind":"displayLabel"}}'),
    );
    expect(requests).toEqual([
      '/api/v1/items/row',
      '/api/v1/items/row?smrt%5Bpresentation%5D=displayLabel',
      '/api/v1/items/row',
    ]);
  });
  it('keeps a caller-encoded query-like id literal rather than a presentation option', async () => {
    const requests: string[] = [];
    const fetchFn: typeof fetch = async (input) => {
      requests.push(String(input));
      return new Response('{}');
    };
    const fetchers = createDefinitionFetchers(
      { name: 'items', endpoint: '/items' },
      '/api/v1',
      fetchFn,
    );
    await fetchers.get?.(
      encodeURIComponent('row?smrt[presentation]=displayLabel'),
    );
    expect(requests).toEqual([
      '/api/v1/items/row%3Fsmrt%5Bpresentation%5D%3DdisplayLabel',
    ]);
  });
});

it.each([
  'a:b',
  'a/b',
  'a b',
  'a%3Ab',
  'café 雪',
])('preserves caller-encoded path segment %j consistently across CRUD', async (id) => {
  const encoded = encodeURIComponent(id);
  const calls: { url: string; method: string; body: unknown }[] = [];
  const fetchFn: typeof fetch = async (input, init) => {
    calls.push({
      url: String(input),
      method: init?.method ?? 'GET',
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    return new Response(JSON.stringify({ data: { id } }));
  };
  const fetchers = createDefinitionFetchers(
    { name: 'items', endpoint: '/items' },
    '/api/v1',
    fetchFn,
  );
  await fetchers.get?.(encoded);
  await fetchers.update?.(encoded, { machine_key: id });
  await fetchers.delete?.(encoded);
  expect(calls.map((c) => c.url)).toEqual(
    Array(3).fill(`/api/v1/items/${encoded}`),
  );
  expect(calls.map((c) => c.method)).toEqual(['GET', 'PUT', 'DELETE']);
  expect(calls[1].body).toEqual({ machine_key: id });
});

it('attests exact read payloads only when requested and the transport marks the supported version', async () => {
  const body = {
    data: { id: 'one', displayLabel: 'Unknown item' },
    presentation: { displayLabel: { isFallback: true } },
    'SMRT-Presentation': 'display-label-v1',
  };
  let marker = 'display-label-v1';
  const fetchFn: typeof fetch = async () =>
    new Response(JSON.stringify(body), {
      headers: marker ? { 'SMRT-Presentation': marker } : {},
    });
  const fetchers = createDefinitionFetchers(
    { name: 'items', endpoint: '/items' },
    '/api',
    fetchFn,
  );
  const other = createDefinitionFetchers(
    { name: 'items', endpoint: '/items' },
    '/api',
    fetchFn,
  );
  const options = { presentation: 'displayLabel' } as const;
  const isProjected = fetchers.hasDisplayLabelPresentation;
  if (!isProjected || !fetchers.get)
    throw new Error('Missing projection fetcher');

  for (const result of [
    await fetchers.list(options),
    await fetchers.get('one', options),
  ]) {
    expect(result).toEqual(body);
    expect(isProjected(result)).toBe(true);
    expect(isProjected(structuredClone(result))).toBe(false);
    expect(other.hasDisplayLabelPresentation?.(result)).toBe(false);
  }
  expect(isProjected(await fetchers.list())).toBe(false);
  expect(isProjected(await fetchers.get('one'))).toBe(false);
  expect(isProjected(await fetchers.create({}))).toBe(false);
  for (marker of [
    '',
    'display-label-v2',
    'display-label-v1, display-label-v2',
  ]) {
    expect(isProjected(await fetchers.list(options))).toBe(false);
    expect(isProjected(await fetchers.get('one', options))).toBe(false);
  }
});
