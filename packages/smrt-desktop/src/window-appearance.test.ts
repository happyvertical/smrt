import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const template = readFileSync(
  new URL('../wrapper/src/appearance.js', import.meta.url),
  'utf8',
);
const state = {
  origin: 'http://127.0.0.1:49152',
  protocol: 'http:',
  material: 'vibrancy',
  reduced: false,
  accent: '#007aff',
  text: '#000000',
};
function page(href = state.origin, subframe = false, ready = true) {
  const attributes = new Map<string, string>();
  const properties = new Map<string, string>();
  const root = {
    setAttribute: (key: string, value: string) => attributes.set(key, value),
    removeAttribute: (key: string) => attributes.delete(key),
    toggleAttribute: (key: string, value: boolean) =>
      value ? attributes.set(key, '') : attributes.delete(key),
    style: {
      setProperty: (key: string, value: string) => properties.set(key, value),
      removeProperty: (key: string) => properties.delete(key),
    },
  };
  const listeners: (() => void)[] = [];
  const window: { top?: unknown } = {};
  window.top = subframe ? {} : window;
  const document = {
    documentElement: ready ? root : null,
    addEventListener: (_name: string, listener: () => void) =>
      listeners.push(listener),
  };
  const context = vm.createContext({
    window,
    document,
    location: new URL(href),
  });
  return {
    attributes,
    properties,
    run: (value: unknown) =>
      vm.runInContext(
        template.replace(
          '/*__SMRT_NATIVE_APPEARANCE__*/ null',
          JSON.stringify(value),
        ),
        context,
      ),
    ready: () => {
      document.documentElement = root;
      for (const listener of listeners) listener();
    },
  };
}

describe('native appearance bridge', () => {
  it('sets material and accent, then removes stale capabilities when OS settings change', () => {
    const fixture = page();
    fixture.run(state);
    expect(fixture.attributes.get('data-window-material')).toBe('vibrancy');
    expect(fixture.properties.get('--smrt-os-accent')).toBe('#007aff');
    expect(fixture.properties.get('--smrt-os-accent-text')).toBe('#000000');
    fixture.run({
      ...state,
      material: null,
      reduced: true,
      accent: null,
      text: null,
    });
    expect(fixture.attributes.has('data-window-material')).toBe(false);
    expect(fixture.attributes.has('data-os-reduced-transparency')).toBe(true);
    expect(fixture.properties.size).toBe(0);
    fixture.run(state);
    expect(fixture.attributes.has('data-os-reduced-transparency')).toBe(false);
  });

  it('rejects a different origin, loopback port, scheme, and subframes', () => {
    for (const origin of [
      'https://example.com',
      'http://127.0.0.1:49153',
      'https://127.0.0.1:49152',
      'tauri://localhost',
      'blob:http://127.0.0.1:49152/object',
    ]) {
      const fixture = page(origin);
      fixture.run(state);
      expect(fixture.attributes.size).toBe(0);
      expect(fixture.properties.size).toBe(0);
    }
    const fixture = page(state.origin, true);
    fixture.run(state);
    expect(fixture.attributes.size).toBe(0);
  });

  it('waits for the document root and supports guarded cloud metadata', () => {
    const fixture = page('https://work.example', false, false);
    fixture.run({
      ...state,
      origin: 'https://work.example',
      protocol: 'https:',
      material: null,
    });
    expect(fixture.properties.size).toBe(0);
    fixture.ready();
    expect(fixture.properties.get('--smrt-os-accent')).toBe('#007aff');
    expect(fixture.attributes.has('data-window-material')).toBe(false);
  });
});
