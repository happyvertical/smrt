// @vitest-environment jsdom

import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { I18nSnapshot, I18nStore } from '@happyvertical/smrt-ui/i18n';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { build } from 'vite';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { Props } from '../svelte/PlaygroundHost.svelte';
import type {
  PlaygroundComponentModule,
  SmrtPlaygroundEntry,
  SmrtPlaygroundModule,
} from '../types.js';
import type Draft from './PlaygroundHost.draft.fixture.svelte';
import type Harness from './PlaygroundHost.lifecycle.fixture.svelte';

type BrowserFixture = {
  Draft: typeof Draft;
  mountHarness: (
    target: HTMLElement,
    props: {
      store: I18nStore;
      modules: SmrtPlaygroundModule[];
      entryId: string;
      host?: Props;
    },
  ) => ReturnType<typeof Harness>;
  createI18nContext: (snapshot: I18nSnapshot) => I18nStore;
  tick: () => Promise<void>;
  unmount: (instance: ReturnType<typeof Harness>) => Promise<void>;
};
const browser = window as Window & { playgroundLifecycle?: BrowserFixture };
let compiled: string;
let fixture: BrowserFixture;

// Build a client bundle, as in the generated route suite, so its Svelte
// runtime and context coexist with this package's SSR tests.
beforeAll(async () => {
  const root = process.cwd();
  const browserEntry = join(root, 'src/__tests__/virtual-lifecycle-browser.js');
  const result = await build({
    root,
    configFile: false,
    logLevel: 'error',
    plugins: [
      {
        name: 'playground-lifecycle-browser-fixture',
        resolveId(id) {
          return id === browserEntry ? browserEntry : undefined;
        },
        load(id) {
          if (id !== browserEntry) return;
          return `
            import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
            import { mount, tick, unmount } from 'svelte';
            import Draft from './PlaygroundHost.draft.fixture.svelte';
            import Harness from './PlaygroundHost.lifecycle.fixture.svelte';
            window.playgroundLifecycle = {
              Draft, createI18nContext, tick, unmount,
              mountHarness: (target, props) => mount(Harness, { target, props })
            };
          `;
        },
      },
      svelte(),
    ],
    resolve: { dedupe: ['svelte', '@happyvertical/smrt-ui'] },
    build: {
      write: false,
      minify: false,
      lib: {
        entry: browserEntry,
        name: 'PlaygroundLifecycle',
        formats: ['iife'],
      },
    },
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  const entry =
    'output' in bundle && bundle.output.find((item) => item.type === 'chunk');
  assert(entry);
  compiled = entry.code;
}, 60_000);

const packageName = '@fixture/drafts';

const english: I18nSnapshot = {
  locale: 'en',
  messages: { 'fixture.preview': 'Draft preview', 'fixture.live': 'Live' },
};
const spanish: I18nSnapshot = {
  locale: 'es',
  messages: {
    'fixture.preview': 'Vista previa del borrador',
    'fixture.live': 'En directo',
  },
};

let target: HTMLElement;
let harness: ReturnType<typeof Harness>;

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  browser.eval(compiled);
  assert(browser.playgroundLifecycle);
  fixture = browser.playgroundLifecycle;
  target = document.createElement('div');
  document.body.append(target);
});
afterEach(async () => {
  if (harness) await fixture.unmount(harness);
  delete browser.playgroundLifecycle;
  target.remove();
  vi.unstubAllGlobals();
});

function entry(
  loadComponent: SmrtPlaygroundEntry['loadComponent'],
  id = 'draft',
): SmrtPlaygroundEntry {
  return {
    id,
    title: 'Draft preview',
    titleKey: 'fixture.preview',
    loadComponent,
    props: { caption: 'Default props' },
    modes: {
      mock: true,
      live: { labelKey: 'fixture.live', props: { caption: 'Live props' } },
    },
  };
}
function modules(...entries: SmrtPlaygroundEntry[]): SmrtPlaygroundModule[] {
  return [{ packageName, entries }];
}
function start(store: I18nStore, ...entries: SmrtPlaygroundEntry[]) {
  harness = fixture.mountHarness(target, {
    store,
    modules: modules(...entries),
    entryId: `${packageName}:draft`,
  });
}
function find<T extends HTMLElement>(selector: string): T {
  const element = target.querySelector<T>(selector);
  assert(element, selector);
  return element;
}
const input = () =>
  find<HTMLInputElement>('[data-testid="playground-preview-stage"] input');
const output = () => find('[data-testid="playground-preview-stage"] output');

it('keeps the lazy preview and its draft through locale, mode, and same-loader props updates', async () => {
  const store = fixture.createI18nContext(english);
  const loaderLocales: string[] = [];
  const load = vi.fn(async () => {
    loaderLocales.push(store.locale);
    return { default: fixture.Draft };
  });
  const original = entry(load);
  start(store, original);
  await fixture.tick();
  await fixture.tick();
  const draft = input();
  draft.value = 'Unsaved draft';
  draft.dispatchEvent(new Event('input', { bubbles: true }));
  expect(loaderLocales).toEqual(['en']);
  expect(load.mock.contexts[0]).toMatchObject({ id: 'draft' });
  expect(output().textContent).toBe('Default props');

  store.snapshot = spanish;
  await fixture.tick();
  expect(find('[data-testid="playground-preview-title"]').textContent).toBe(
    'Vista previa del borrador',
  );
  expect.soft(loaderLocales).toEqual(['en']);
  await fixture.tick();
  expect(input().value).toBe('Unsaved draft');
  expect(input()).toBe(draft);
  const live = find<HTMLButtonElement>('[data-playground-mode="live"]');
  expect(live.textContent?.trim()).toBe('En directo');
  live.click();
  await fixture.tick();
  expect(output().textContent).toBe('Live props');

  harness.replaceModules(
    modules({
      ...original,
      modes: {
        ...original.modes,
        live: { props: { caption: 'Replaced props' } },
      },
    }),
  );
  store.snapshot = english;
  await fixture.tick();
  expect(find('[data-testid="playground-preview-title"]').textContent).toBe(
    'Draft preview',
  );
  expect(output().textContent).toBe('Replaced props');
  expect(input()).toBe(draft);
  expect(input().value).toBe('Unsaved draft');
  expect(load).toHaveBeenCalledTimes(1);
});

it('reloads for a replacement loader or selection and ignores superseded results', async () => {
  const first = Promise.withResolvers<PlaygroundComponentModule>();
  const replaced = Promise.withResolvers<PlaygroundComponentModule>();
  const chosen = Promise.withResolvers<PlaygroundComponentModule>();
  const load = vi.fn(() => first.promise);
  const replacement = vi
    .fn()
    .mockReturnValueOnce(replaced.promise)
    .mockReturnValueOnce(chosen.promise);
  start(fixture.createI18nContext(english), entry(load));
  await fixture.tick();

  harness.replaceModules(
    modules(entry(replacement), entry(replacement, 'other')),
  );
  await fixture.tick();
  expect(load).toHaveBeenCalledTimes(1);
  expect(replacement).toHaveBeenCalledTimes(1);

  harness.selectEntry(`${packageName}:other`);
  await fixture.tick();
  expect(replacement).toHaveBeenCalledTimes(2);
  expect(replacement.mock.contexts[1]).toMatchObject({ id: 'other' });

  chosen.resolve(fixture.Draft);
  await fixture.tick();
  const draft = input();
  first.resolve(fixture.Draft);
  replaced.resolve({ default: fixture.Draft });
  await fixture.tick();
  expect(input()).toBe(draft);
});

function startWith(host: Props, entryId = `${packageName}:draft`) {
  const load = async () => ({ default: fixture.Draft });
  harness = fixture.mountHarness(target, {
    store: fixture.createI18nContext(english),
    modules: modules(entry(load, 'first'), entry(load)),
    entryId,
    host,
  });
}
const frame = () =>
  target.querySelector('[data-testid="playground-preview-frame"]');
function chooseWidth(value: 'full' | 'phone') {
  find<HTMLInputElement>(`input[type="radio"][value="${value}"]`).click();
}

it('offers no width control without a frame address', async () => {
  startWith({});
  await fixture.tick();
  await fixture.tick();
  expect(input()).toBeTruthy();
  expect(target.querySelector('input[type="radio"]')).toBeNull();
  expect(frame()).toBeNull();
});

it('frames the supplied address at phone width and follows the selected mode', async () => {
  const previewFrameHref = vi.fn(
    ({ qualifiedId, mode }) => `/frame?entry=${qualifiedId}&mode=${mode}`,
  );
  startWith({ previewFrameHref });
  await fixture.tick();
  await fixture.tick();
  expect(frame()).toBeNull();
  expect(previewFrameHref).not.toHaveBeenCalled();

  chooseWidth('phone');
  await fixture.tick();
  expect(frame()?.getAttribute('src')).toBe(
    `/frame?entry=${packageName}:draft&mode=mock`,
  );
  expect(frame()?.getAttribute('title')).toContain('Draft preview');
  expect(
    target.querySelector('[data-testid="playground-preview-stage"] input'),
  ).toBeNull();

  const mockFrame = frame();
  find<HTMLButtonElement>('[data-playground-mode="live"]').click();
  await fixture.tick();
  expect(frame()?.getAttribute('src')).toBe(
    `/frame?entry=${packageName}:draft&mode=live`,
  );
  expect(frame()).not.toBe(mockFrame);

  chooseWidth('full');
  await fixture.tick();
  expect(frame()).toBeNull();
  expect(output().textContent).toBe('Live props');
});

it('renders only the addressed preview, in the requested mode', async () => {
  startWith({
    previewOnly: true,
    previewMode: 'live',
    previewFrameHref: () => '/unused',
  });
  await fixture.tick();
  await fixture.tick();
  expect(output().textContent).toBe('Live props');
  expect(
    target.querySelector(
      'header, nav, aside, button, input[type="radio"], iframe',
    ),
  ).toBeNull();
});

it('falls back to the first mode and never substitutes an unknown entry', async () => {
  startWith({ previewOnly: true, previewMode: 'nonsense' });
  await fixture.tick();
  await fixture.tick();
  expect(output().textContent).toBe('Default props');

  harness.selectEntry(`${packageName}:missing`);
  await fixture.tick();
  await fixture.tick();
  expect(target.querySelector('output')).toBeNull();
  expect(target.textContent).toContain('Preview unavailable');
});
