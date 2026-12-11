import { cleanup, render } from '@testing-library/svelte';
import { createRawSnippet, tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ThemeContext } from '../context.svelte.js';
import ThemeProvider from '../ThemeProvider.svelte';
import { themeScript } from '../theme-script.js';
import { readThemeStorage, writeThemeStorage } from '../theme-storage.js';
import PaletteFixture from './theme-provider-palette.fixture.svelte';

const key = 'smrt-theme';
const cookieName = 'smrt-theme-test';
const pick = JSON.stringify({
  preset: 'glass',
  colorScheme: 'dark',
  palette: 'teal',
});
const children = createRawSnippet(() => ({
  render: () => '<span>child</span>',
}));

beforeEach(() => {
  localStorage.clear();
  document.documentElement.setAttribute('data-smrt-theme-cookie', cookieName);
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  // biome-ignore lint/suspicious/noDocumentCookie: synchronous prepaint persistence must also support WebKit without Cookie Store API
  document.cookie = `${cookieName}=; Path=/; Max-Age=0`;
  document.documentElement.removeAttribute('data-smrt-theme-cookie');
  vi.restoreAllMocks();
});

describe('opt-in host cookie persistence', () => {
  it('mirrors user changes and clearPalette from the real provider', async () => {
    let theme: ThemeContext | undefined;
    render(PaletteFixture, {
      props: {
        inner: false,
        onhost: (value) => {
          theme = value;
        },
      },
    });
    await tick();
    if (!theme) throw new Error('missing context');
    theme.setPreset('glass');
    theme.setColorScheme('dark');
    theme.setPalette('rose');
    expect(
      JSON.parse(readThemeStorage('palette-host', cookieName) || '{}'),
    ).toMatchObject({ preset: 'glass', colorScheme: 'dark', palette: 'rose' });
    theme.clearPalette();
    expect(
      JSON.parse(readThemeStorage('palette-host', cookieName) || '{}'),
    ).not.toHaveProperty('palette');
  });

  it('restores preset, scheme and palette after origin storage disappears', async () => {
    writeThemeStorage(key, pick, cookieName);
    localStorage.clear(); // Models a new loopback origin; host cookies remain.
    const view = render(ThemeProvider, { props: { children } });
    await tick();
    const root = view.container.firstElementChild!;
    expect(root.getAttribute('data-theme')).toBe('glass');
    expect(root.getAttribute('data-color-scheme')).toBe('dark');
    expect(root.getAttribute('data-palette')).toBe('teal');
    expect(root.hasAttribute('data-palette-picked')).toBe(true);
  });

  it('stamps the cookie choice before paint, even when localStorage is blocked', () => {
    writeThemeStorage(key, pick, cookieName);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    // biome-ignore lint/security/noGlobalEval: execute the actual browser bootstrap
    (0, eval)(themeScript({ cookieName }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('glass');
    expect(document.documentElement.getAttribute('data-color-scheme')).toBe(
      'dark',
    );
    expect(document.documentElement.getAttribute('data-palette')).toBe('teal');
  });

  it('keeps normal web storage isolated from cookies', () => {
    writeThemeStorage(key, pick, cookieName);
    localStorage.clear();
    expect(readThemeStorage(key)).toBeNull();
    writeThemeStorage(key, '{}');
    expect(readThemeStorage(key, cookieName)).toBe(pick);
  });

  it('falls back for corrupt and non-object cookies', () => {
    localStorage.setItem(key, pick);
    for (const bad of ['%invalid', 'null', '[]', '"string"']) {
      // biome-ignore lint/suspicious/noDocumentCookie: synchronous prepaint persistence must also support WebKit without Cookie Store API
      document.cookie = `${cookieName}=${bad}; Path=/`;
      expect(readThemeStorage(key, cookieName)).toBe(pick);
    }
  });

  it('writes cookies despite a localStorage failure and replaces a cleared palette', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    writeThemeStorage(key, pick, cookieName);
    expect(readThemeStorage(key, cookieName)).toBe(pick);
    writeThemeStorage(key, '{"preset":"studio"}', cookieName);
    expect(JSON.parse(readThemeStorage(key, cookieName)!)).toEqual({
      preset: 'studio',
    });
  });

  it('does not use the host cookie for local providers', async () => {
    writeThemeStorage(key, pick, cookieName);
    localStorage.clear();
    const view = render(ThemeProvider, {
      props: { children, scope: 'local', preset: 'studio' },
    });
    await tick();
    expect(view.container.firstElementChild?.getAttribute('data-theme')).toBe(
      'studio',
    );
  });
});
