/**
 * The ThemeBridge applies the document's `theme.palette` to the provider as the
 * visitor's own pick (as it does the preset), reads a palette picked through the
 * provider back into the document, leaves the provider alone when the document
 * names none, and clears what it applied when the document drops it (Undo).
 */
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cookbookStore } from '../src/lib/cookbook/store.svelte.ts';
import Host from './theme-palette-bridge.host.fixture.svelte';

type Context = {
  state: { palette: string; palettePicked: boolean };
  setPalette(id: string): void;
  clearPalette(): void;
};
let app: ReturnType<typeof mount> | undefined;
let target: HTMLElement;
let context: Context;
const settle = async () => {
  for (let n = 0; n < 12; n++) {
    flushSync();
    await tick();
  }
};
const mountHost = async (palette?: string) => {
  app = mount(Host, {
    target,
    props: {
      palette,
      expose: (value: unknown) => {
        context = value as Context;
      },
    },
  });
  cookbookStore.loaded = true;
  await settle();
  await new Promise((resolve) => setTimeout(resolve, 5));
  await settle();
};

let values: Map<string, string>;
beforeEach(() => {
  cookbookStore.reset();
  values = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
    clear: () => values.clear(),
  });
  target = document.createElement('div');
  document.body.append(target);
});
afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  target.remove();
  vi.unstubAllGlobals();
  cookbookStore.reset();
});

it('applies the document palette as a pick', async () => {
  cookbookStore.setTheme({ palette: 'teal' });
  await mountHost('violet');
  expect(context.state).toMatchObject({ palette: 'teal', palettePicked: true });
});

it('leaves the provider alone when the document names no palette', async () => {
  await mountHost('violet');
  expect(context.state).toMatchObject({
    palette: 'violet',
    palettePicked: false,
  });
  expect(cookbookStore.theme?.palette).toBeUndefined();
});

it('applies a later document change, and clears it when the document drops it', async () => {
  await mountHost('violet');
  cookbookStore.setTheme({ palette: 'rose' });
  await settle();
  expect(context.state).toMatchObject({ palette: 'rose', palettePicked: true });
  cookbookStore.setTheme(undefined);
  await settle();
  expect(context.state).toMatchObject({
    palette: 'violet',
    palettePicked: false,
  });
});

it('writes a palette picked through the provider into the document', async () => {
  await mountHost();
  context.setPalette('orange');
  await settle();
  expect(cookbookStore.theme?.palette).toBe('orange');
  context.clearPalette();
  await settle();
  expect(cookbookStore.theme?.palette).toBeUndefined();
});

it('does not write a pick restored from browser storage into the document', async () => {
  values.set('palette-test', JSON.stringify({ palette: 'green' }));
  await mountHost();
  expect(context.state).toMatchObject({
    palette: 'green',
    palettePicked: true,
  });
  expect(cookbookStore.theme).toBeUndefined();
});

it('keeps a document palette the provider does not know, rather than rewriting it', async () => {
  cookbookStore.setTheme({ palette: 'forest' });
  await mountHost();
  await settle();
  expect(cookbookStore.theme?.palette).toBe('forest');
  expect(context.state.palette).toBe('blue');
});
