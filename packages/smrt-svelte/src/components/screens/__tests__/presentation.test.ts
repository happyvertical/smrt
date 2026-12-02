import { resolve } from 'node:path';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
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
  const list = vi.fn(async () => ({
    items: [
      { data: fallback, presentation: { displayLabel: { isFallback: true } } },
      { data: real, presentation: { displayLabel: { isFallback: false } } },
    ],
  }));
  const get = vi.fn(async () => ({
    data: fallback,
    presentation: { displayLabel: { isFallback: true } },
  }));
  const source = createRecipeScreensSource(definition, { list, get });
  const rows = await source.list();
  expect(rows).toEqual([fallback, real]);
  expect(list).toHaveBeenCalledWith({ presentation: 'displayLabel' });
  expect(await source.get?.('id/encoded')).toBe(fallback);
  expect(get).toHaveBeenCalledWith('id%2Fencoded', {
    presentation: 'displayLabel',
  });
  expect(
    (await source.search?.({ query: '', offset: 0, limit: 5 }))?.rows,
  ).toEqual([fallback, real]);
  expect(getScreenRecordPresentation(fallback)?.displayLabel.isFallback).toBe(
    true,
  );
  expect(Object.keys(fallback)).toEqual(['id', 'displayLabel']);
  const translate = (key: string) =>
    key === 'app.customer.unnamed' ? 'Contacto sin nombre' : key;
  expect(
    screenPresentationValue(fallback, definition, 'displayLabel', translate),
  ).toBe('Contacto sin nombre');
  expect(
    screenPresentationValue(real, definition, 'displayLabel', translate),
  ).toBe('Unnamed contact');
  render(Harness, { props: { definition, record: fallback } });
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
  const opted = createRecipeScreensSource(definition, {
    list: async () => [
      {
        data: malformed,
        presentation: { displayLabel: { isFallback: 'true' } },
      },
      row,
    ],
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

it('uses the public opt-in URL for actual generated list/get fetchers', async () => {
  const calls: URL[] = [];
  const fetcher = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input), 'https://app.test');
    calls.push(url);
    const view = {
      data: { id: 'one', displayLabel: 'Unnamed contact' },
      presentation: { displayLabel: { isFallback: true } },
    };
    return new Response(
      JSON.stringify(url.pathname.endsWith('/one') ? view : { items: [view] }),
    );
  });
  const entry = createRecipeScreenEntry(
    { customers: { ...definition, name: 'customers', endpoint: '/customers' } },
    { model: definition.objectRef },
    { fetch: fetcher },
  );
  expect(entry).toBeTruthy();
  const listed = await entry!.source.list();
  const found = await entry!.source.get?.('one');
  expect(calls).toHaveLength(2);
  for (const url of calls) {
    expect(url.searchParams.get('smrt[presentation]')).toBe('displayLabel');
    expect(url.searchParams.has('presentation')).toBe(false);
  }
  expect(listed[0].displayLabel).toBe('Unnamed contact');
  expect(getScreenRecordPresentation(found!)?.displayLabel.isFallback).toBe(
    true,
  );
});

it('preserves authorized sidecars through real JSON-prefetched SSR and hydration, without touching record data', async () => {
  const raw = {
    id: 'ssr',
    displayLabel: 'Unnamed contact',
    _smrtPresentation: { displayLabel: { isFallback: true } },
  };
  const source = createRecipeScreensSource(definition, {
    list: async () => [
      { data: raw, presentation: { displayLabel: { isFallback: true } } },
    ],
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
