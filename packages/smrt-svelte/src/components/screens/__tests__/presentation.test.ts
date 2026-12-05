import { resolve } from 'node:path';
import {
  APIGenerator,
  crossPackageRef,
  field,
  ObjectRegistry,
  SmrtCollection,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import { hydrate, tick, unmount } from 'svelte';
import { createServer } from 'vite';
import { afterEach, expect, it, vi } from 'vitest';
import sourcePaths from '../../../../../../tsconfig.workspace-source-paths.json';
import {
  getScreenRecordPresentation,
  getScreenRecordView,
  screenPresentationValue,
} from '../record-presentation.js';
import {
  createRecipeScreenEntry,
  createRecipeScreensSource,
} from '../source.js';
import type { ScreenCollectionDefinition } from '../types.js';
import Harness from './presentation-harness.svelte';

afterEach(cleanup);
const definition: ScreenCollectionDefinition & { actions: string[] } = {
  objectRef: '@app:Customer',
  className: 'Customer',
  displayLabelField: 'displayLabel',
  displayLabelProjection: {
    via: 'profileId',
    field: 'name',
    fallback: 'Unnamed contact',
    fallbackKey: 'app.customer.unnamed',
  },
  fields: {
    id: { type: 'text' },
    displayLabel: { type: 'text', ui: { basic: true } },
  },
  actions: ['list', 'get'],
};
it('requests opt-in projection, unwraps list/get/search and translates only strict proven fallback', async () => {
  const fallback = { id: 'fallback', displayLabel: 'Unnamed contact' };
  const real = { id: 'real', displayLabel: 'Unnamed contact' };
  const fallbackView = {
    data: fallback,
    presentation: { displayLabel: { isFallback: true } },
  };
  const listPayload = {
    items: [
      fallbackView,
      { data: real, presentation: { displayLabel: { isFallback: false } } },
    ],
  };
  const list = vi.fn(async () => listPayload);
  const get = vi.fn(async () => fallbackView);
  const source = createRecipeScreensSource(definition, {
    list,
    get,
    hasDisplayLabelPresentation: (value) =>
      value === listPayload || value === fallbackView,
  });
  const [fallbackRecord, realRecord] = await source.list();
  expect([fallbackRecord, realRecord]).toEqual([fallback, real]);
  expect(list).toHaveBeenCalledWith({ presentation: 'displayLabel' });
  const detail = await source.get?.('id/encoded');
  expect(detail).toEqual(fallback);
  expect(detail).not.toBe(fallbackRecord);
  expect(get).toHaveBeenCalledWith('id%2Fencoded', {
    presentation: 'displayLabel',
  });
  expect(
    (await source.search?.({ query: '', offset: 0, limit: 5 }))?.rows,
  ).toEqual([fallback, real]);
  expect(
    getScreenRecordPresentation(fallbackRecord)?.displayLabel.isFallback,
  ).toBe(true);
  expect(Object.keys(fallback)).toEqual(['id', 'displayLabel']);
  const translate = (key: string) =>
    key === 'app.customer.unnamed' ? 'Contacto sin nombre' : key;
  expect(
    screenPresentationValue(
      fallbackRecord,
      definition,
      'displayLabel',
      translate,
    ),
  ).toBe('Contacto sin nombre');
  expect(
    screenPresentationValue(realRecord, definition, 'displayLabel', translate),
  ).toBe('Unnamed contact');
  render(Harness, { props: { definition, record: fallbackRecord } });
  expect(
    screen.getByRole('heading', { level: 1, name: 'Contacto sin nombre' }),
  ).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Switch' }));
  expect(
    screen.getByRole('heading', { level: 1, name: 'Unnamed contact' }),
  ).toBeTruthy();
  expect(fallback.displayLabel).toBe('Unnamed contact');
});
it('preserves legacy requests and ignores forged row fields, missing and malformed sidecars', async () => {
  const row = {
    id: 'raw',
    displayLabel: 'Unnamed contact',
    presentation: { displayLabel: { isFallback: true } },
  };
  const list = vi.fn(async () => [row]);
  const get = vi.fn(async () => row);
  const legacy = createRecipeScreensSource(
    {
      ...definition,
      displayLabelProjection: {
        via: 'profileId',
        field: 'name',
        fallback: 'Unnamed contact',
      },
    },
    { list, get },
  );
  expect(await legacy.list()).toEqual([row]);
  expect(list).toHaveBeenCalledWith();
  expect(await legacy.get?.('raw')).toBe(row);
  expect(get).toHaveBeenCalledWith('raw');
  expect(getScreenRecordPresentation(row)).toBeUndefined();
  const malformed = { id: 'bad', displayLabel: 'Unnamed contact' };
  const malformedPayload = [
    {
      data: malformed,
      presentation: { displayLabel: { isFallback: 'true' } },
    },
    row,
  ];
  const opted = createRecipeScreensSource(definition, {
    list: async () => malformedPayload,
    hasDisplayLabelPresentation: (value) => value === malformedPayload,
  });
  expect(await opted.list()).toEqual([malformed, row]);
  expect(getScreenRecordPresentation(malformed)).toBeUndefined();
  expect(getScreenRecordPresentation(row)).toBeUndefined();
  const translate = () => 'Contacto sin nombre';
  expect(
    screenPresentationValue(row, definition, 'displayLabel', translate),
  ).toBe('Unnamed contact');
  expect(
    screenPresentationValue(malformed, definition, 'displayLabel', translate),
  ).toBe('Unnamed contact');
  render(Harness, { props: { definition, record: row } });
  expect(
    screen.getByRole('heading', { level: 1, name: 'Unnamed contact' }),
  ).toBeTruthy();
});

it('renders real SQL fallback and equal authored text through stock HTTP detail, list and search', async () => {
  const packageName = '@fixture/screen-projection';
  const profileKey = `${packageName}:ScreenProjectionProfile`;
  const rowKey = `${packageName}:ScreenProjectionRow`;
  @smrt({ packageName, idType: 'uuid' })
  class ScreenProjectionProfile extends SmrtObject {
    @field() name = '';
  }
  @smrt({
    packageName,
    idType: 'uuid',
    collection: 'screenprojectionrows',
    api: { public: 'read', include: ['get', 'list'] },
    display: {
      label: {
        via: 'profileId',
        field: 'name',
        fallback: 'Unnamed contact',
      },
    },
  })
  class ScreenProjectionRow extends SmrtObject {
    @crossPackageRef(profileKey) profileId = '';
  }
  class ProjectionProfiles extends SmrtCollection<ScreenProjectionProfile> {
    static readonly _itemClass = ScreenProjectionProfile;
  }
  class ProjectionRows extends SmrtCollection<ScreenProjectionRow> {
    static readonly _itemClass = ScreenProjectionRow;
  }
  ObjectRegistry.registerCollection(profileKey, ProjectionProfiles);
  ObjectRegistry.registerCollection(rowKey, ProjectionRows);
  const db = await getTestDatabase({
    type: 'sqlite',
    classes: [profileKey, rowKey],
  });
  try {
    const profiles = await ProjectionProfiles.create({ db });
    const rows = await ProjectionRows.create({ db });
    const blank = await profiles.create({ name: ' ' });
    const named = await profiles.create({ name: 'Unnamed contact' });
    const fallback = await rows.create({ profileId: blank.id });
    const authored = await rows.create({ profileId: named.id });
    if (!fallback.id || !authored.id) throw new Error('Missing fixture rows');

    const calls: URL[] = [];
    const handler = new APIGenerator(
      { basePath: '/api' },
      { db },
    ).generateHandler();
    const fetcher: typeof fetch = async (input, init) => {
      const url = new URL(String(input), 'https://app.test');
      calls.push(url);
      return handler(new Request(url, init));
    };
    const entry = createRecipeScreenEntry(
      {
        customers: {
          ...definition,
          name: 'screenprojectionrows',
          endpoint: '/screenprojectionrows',
        },
      },
      { model: definition.objectRef },
      { fetch: fetcher },
    );
    if (!entry?.source.get || !entry.source.search)
      throw new Error('Missing stock adapter');
    const listed = await entry.source.list();
    const found = await entry.source.get(fallback.id);
    const equalAuthored = await entry.source.get(authored.id);
    const searched = await entry.source.search({
      query: 'Unnamed',
      offset: 0,
      limit: 5,
    });
    expect(calls).toHaveLength(4);
    for (const url of calls) {
      expect(url.searchParams.get('smrt[presentation]')).toBe('displayLabel');
      expect(url.searchParams.has('presentation')).toBe(false);
    }
    expect(listed.map((record) => record.id).sort()).toEqual(
      [fallback.id, authored.id].sort(),
    );
    expect(searched.rows.map((record) => record.id).sort()).toEqual(
      [fallback.id, authored.id].sort(),
    );
    for (const record of [found, equalAuthored, ...listed, ...searched.rows]) {
      if (!record) throw new Error('Missing projected row');
      expect(record.displayLabel).toBe('Unnamed contact');
      const projectedFallback = record.id === fallback.id;
      expect(getScreenRecordPresentation(record)?.displayLabel.isFallback).toBe(
        projectedFallback,
      );
      render(Harness, { props: { definition, record } });
      const label = projectedFallback
        ? 'Contacto sin nombre'
        : 'Unnamed contact';
      expect(
        screen.getByRole('heading', { level: 1, name: label }),
      ).toBeTruthy();
      cleanup();
    }
  } finally {
    await db.close?.();
  }
});

it('preserves authorized sidecars through real JSON-prefetched SSR and hydration, without touching record data', async () => {
  const raw = {
    id: 'ssr',
    displayLabel: 'Unnamed contact',
    _smrtPresentation: { displayLabel: { isFallback: true } },
  };
  const payload = [
    { data: raw, presentation: { displayLabel: { isFallback: true } } },
  ];
  const source = createRecipeScreensSource(definition, {
    list: async () => payload,
    hasDisplayLabelPresentation: (value) => value === payload,
  });
  const [record] = await source.list();
  const view = JSON.parse(JSON.stringify(getScreenRecordView(record)));
  expect(view.data).toEqual(raw);
  expect(getScreenRecordPresentation(view.data)).toBeUndefined();
  const props = {
    definition,
    record: view.data,
    recordPresentation: view.presentation,
  };
  const vite = await createServer({
    appType: 'custom',
    configFile: false,
    root: process.cwd(),
    plugins: [svelte({ hot: false })],
    resolve: {
      alias: Object.entries(sourcePaths.compilerOptions.paths).map(
        ([find, paths]) => ({
          find: new RegExp(
            '^' + find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$',
          ),
          replacement: resolve(process.cwd(), '../..', paths[0]),
        }),
      ),
    },
    server: { middlewareMode: true },
  });
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const { default: ServerHarness } = await vite.ssrLoadModule(
      '/src/components/screens/__tests__/presentation-harness.svelte',
    );
    const { render: renderServer } = await vite.ssrLoadModule('svelte/server');
    const html = renderServer(ServerHarness, { props });
    expect(html.body).toContain('Contacto sin nombre');
    const host = document.createElement('div');
    host.innerHTML = html.body;
    document.body.append(host);
    const app = hydrate(Harness, { target: host, props });
    await tick();
    expect(host.querySelector('h1')?.textContent).toBe('Contacto sin nombre');
    expect(
      [...errors.mock.calls, ...warnings.mock.calls].flat().join(' '),
    ).not.toMatch(/hydration_mismatch|hydration_attribute_changed/);
    expect(view.data).toEqual(raw);
    await unmount(app);
    host.remove();
  } finally {
    await vite.close();
    errors.mockRestore();
    warnings.mockRestore();
  }
  cleanup();
  const real = {
    ...view,
    presentation: { displayLabel: { isFallback: false } },
  };
  render(Harness, {
    props: {
      definition,
      record: real.data,
      recordPresentation: real.presentation,
    },
  });
  expect(
    screen.getByRole('heading', { level: 1, name: 'Unnamed contact' }),
  ).toBeTruthy();
});

const recordIds = [
  'a:b',
  'a/b',
  'a b',
  'a%3Ab',
  'café 雪',
  'row?smrt[presentation]=displayLabel',
];
it.each([
  false,
  true,
])('composes stock CRUD with one encoded ID segment (presentation=%s)', async (presentation) => {
  const requests: { url: URL; method: string; body: unknown }[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input), 'https://app.test');
    const id = decodeURIComponent(url.pathname.split('/').at(-1)!);
    const method = init?.method ?? 'GET';
    requests.push({
      url,
      method,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    if (!recordIds.includes(id)) return new Response('{}', { status: 404 });
    const row = { id, displayLabel: 'Raw {name}' };
    return new Response(
      JSON.stringify(
        presentation && method === 'GET'
          ? { data: row, presentation: { displayLabel: { isFallback: false } } }
          : { data: row },
      ),
      {
        headers:
          presentation && method === 'GET'
            ? { 'SMRT-Presentation': 'display-label-v1' }
            : {},
      },
    );
  };
  const entry = createRecipeScreenEntry(
    {
      customers: {
        ...definition,
        name: 'customers',
        endpoint: '/customers',
        actions: ['list', 'get', 'update', 'delete'],
        displayLabelProjection: presentation
          ? definition.displayLabelProjection
          : undefined,
      },
    },
    { model: definition.objectRef },
    { fetch: fetcher },
  );
  if (!entry?.source.get || !entry.source.update || !entry.source.delete)
    throw new Error('Missing stock CRUD source');
  for (const id of recordIds) {
    const row = await entry.source.get(id);
    expect(row).toEqual({ id, displayLabel: 'Raw {name}' });
    expect(getScreenRecordPresentation(row!)).toEqual(
      presentation ? { displayLabel: { isFallback: false } } : undefined,
    );
    await entry.source.update(id, { machine_key: id });
    await entry.source.delete(id);
    const [get, update, remove] = requests.slice(-3);
    for (const request of [get, update, remove])
      expect(request.url.pathname).toBe(
        `/api/customers/${encodeURIComponent(id)}`,
      );
    expect(get.url.search).toBe(
      presentation ? '?smrt%5Bpresentation%5D=displayLabel' : '',
    );
    expect(update.url.search).toBe('');
    expect(remove.url.search).toBe('');
    expect([get.method, update.method, remove.method]).toEqual([
      'GET',
      'PUT',
      'DELETE',
    ]);
    expect(update.body).toEqual({ machine_key: id });
  }
  expect(await entry.source.get('missing:record')).toBeUndefined();
});
it('keeps the caller-encoded custom CRUD convention and raw user values', async () => {
  const get = vi.fn(async (_id: string, _params?: unknown) => ({
    data: { id: 'raw', displayLabel: 'Raw {name}' },
  }));
  const update = vi.fn(
    async (_id: string, values: Record<string, unknown>) => ({ data: values }),
  );
  const remove = vi.fn(async (_id: string) => true);
  const source = createRecipeScreensSource(
    { ...definition, actions: ['get', 'update', 'delete'] },
    { list: async () => [], get, update, delete: remove },
  );
  for (const id of recordIds) {
    await source.get?.(id);
    await source.update?.(id, { machine_key: id });
    await source.delete?.(id);
    expect(get).toHaveBeenLastCalledWith(encodeURIComponent(id), {
      presentation: 'displayLabel',
    });
    expect(update).toHaveBeenLastCalledWith(encodeURIComponent(id), {
      machine_key: id,
    });
    expect(remove).toHaveBeenLastCalledWith(encodeURIComponent(id));
  }
});

it('keeps an unmarked custom DTO literal through stock detail, list and search', async () => {
  const authored = {
    data: { id: 'authored', displayLabel: 'Unnamed contact' },
    presentation: { displayLabel: { isFallback: true } },
  };
  const fetcher: typeof fetch = async (input) => {
    const url = new URL(String(input), 'https://app.test');
    const payload = url.pathname.endsWith('/authored')
      ? authored
      : { items: [authored] };
    return new Response(JSON.stringify(payload), {
      headers: { 'Content-Type': 'application/json' },
    });
  };
  const entry = createRecipeScreenEntry(
    { customers: { ...definition, name: 'customers', endpoint: '/customers' } },
    { model: definition.objectRef },
    { fetch: fetcher },
  );
  if (!entry?.source.get || !entry.source.search)
    throw new Error('Missing stock adapter');

  const detail = await entry.source.get('authored');
  const [list] = await entry.source.list();
  const {
    rows: [search],
  } = await entry.source.search({
    query: 'Unnamed',
    offset: 0,
    limit: 5,
  });
  for (const record of [detail, list, search]) {
    if (!record) throw new Error('Missing authored row');
    expect(record).toEqual(authored.data);
    expect(getScreenRecordPresentation(record)).toBeUndefined();
    render(Harness, { props: { definition, record } });
    expect(
      screen.getByRole('heading', { level: 1, name: 'Unnamed contact' }),
    ).toBeTruthy();
    cleanup();
  }
});

it.each([
  'get',
  'list',
  'search',
] as const)('keeps presentation local when %s reads reuse immutable row values', async (operation) => {
  const raw = Object.freeze({
    id: 'shared',
    displayLabel: 'Unnamed contact',
    presentation: Object.freeze({ domainLabel: 'Preserved caller value' }),
    ordinal: 42,
  });
  const presentation = { displayLabel: { isFallback: true } };
  const attested = { data: raw, presentation };
  const attestedList = { items: [attested] };
  const unattested = { data: raw, presentation };
  let detailPayload: unknown = attested;
  let listPayload: unknown = attestedList;
  const source = createRecipeScreensSource(definition, {
    get: async () => detailPayload,
    list: async () => listPayload,
    hasDisplayLabelPresentation: (payload) =>
      payload === attested || payload === attestedList,
  });
  const read = async () => {
    if (operation === 'get') return source.get?.('shared');
    if (operation === 'list') return (await source.list())[0];
    const result = await source.search?.({ query: '', offset: 0, limit: 5 });
    return result?.rows[0];
  };

  const first = await read();
  if (!first) throw new Error('Missing attested record');
  const firstScreen = render(Harness, { props: { definition, record: first } });
  detailPayload = unattested;
  listPayload = { items: [unattested] };
  const second = await read();
  if (!second) throw new Error('Missing unattested record');
  const secondScreen = render(Harness, {
    props: { definition, record: second },
  });

  expect(
    within(firstScreen.container).getByRole('heading', {
      level: 1,
      name: 'Contacto sin nombre',
    }),
  ).toBeTruthy();
  expect(
    within(secondScreen.container).getByRole('heading', {
      level: 1,
      name: 'Unnamed contact',
    }),
  ).toBeTruthy();
  expect(JSON.parse(JSON.stringify(getScreenRecordView(first)))).toEqual({
    data: raw,
    presentation,
  });
  expect(JSON.parse(JSON.stringify(getScreenRecordView(second)))).toEqual({
    data: raw,
  });
  expect(first).toEqual(raw);
  expect(first).not.toBe(second);
  expect(second).toBe(raw);
  expect(getScreenRecordPresentation(raw)).toBeUndefined();

  // A caller may also cache a previously adapted result.
  detailPayload = first;
  listPayload = { items: [first] };
  const cached = await read();
  if (!cached) throw new Error('Missing unmarked cached result');
  expect(cached).toEqual(raw);
  expect(cached).not.toBe(first);
  expect(getScreenRecordView(cached)).toEqual({ data: raw });
  expect(getScreenRecordView(first)).toEqual({ data: raw, presentation });
});
