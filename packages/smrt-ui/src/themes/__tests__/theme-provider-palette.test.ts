/**
 * ThemeProvider palettes (#6137): selection by id, user pick vs app default,
 * persistence, nesting, and where `primaryColor` sits in the order:
 *
 *   preset default < app default palette < product accent / primaryColor
 *   < the user's explicit palette pick
 */
import { render, waitFor } from '@testing-library/svelte';
import { createRawSnippet, tick } from 'svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPalette, registerPalette } from '../create-palette.js';
import { createTheme, registerTheme } from '../create-theme.js';
import { palettes } from '../palettes.js';
import ThemeProvider from '../ThemeProvider.svelte';
import type { ThemeContext } from '../types.js';
import Fixture from './theme-provider-palette.fixture.svelte';

const child = () =>
  createRawSnippet(() => ({ render: () => '<span>child</span>' }));

const STORAGE = 'smrt-theme';

it.each([
  undefined,
  'blue',
] as const)('stamps the Native provider only for an explicitly inherited blue palette (%s)', async (hostPalette) => {
  const { container } = render(Fixture, {
    props: { hostPalette, innerPreset: 'native' },
  });
  await tick();
  const [, native] = wrappers(container);
  expect(native.getAttribute('data-palette')).toBe(hostPalette ?? null);
  expect(native.hasAttribute('data-palette-picked')).toBe(false);
});
const HTML_ATTRS = [
  'data-theme',
  'data-color-scheme',
  'data-contrast',
  'data-density',
  'data-forced-colors',
  'data-palette',
  'data-palette-picked',
];

beforeEach(() => {
  localStorage.clear();
  const html = document.documentElement;
  for (const attr of HTML_ATTRS) html.removeAttribute(attr);
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
});

function wrappers(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      '[data-smrt-component="ThemeProvider"]',
    ),
  );
}

/** Inline custom properties of an element, last declaration wins. */
function inline(el: HTMLElement): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (el.getAttribute('style') ?? '').split(';')) {
    const i = part.indexOf(':');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

const html = () => document.documentElement;

describe('default is a no-op', () => {
  it('stamps no palette attribute and emits no palette variable', async () => {
    const { container } = render(ThemeProvider, {
      props: { children: child(), persist: false },
    });
    await tick();
    const [root] = wrappers(container);
    expect(root.hasAttribute('data-palette')).toBe(false);
    expect(root.hasAttribute('data-palette-picked')).toBe(false);
    expect(html().hasAttribute('data-palette')).toBe(false);
    expect(html().hasAttribute('data-palette-picked')).toBe(false);
    expect(root.getAttribute('style')).toBeNull();
  });

  it('marks the root hydrated once mounted, ending the pre-hydration rule even under a stale <html> pick', async () => {
    document.documentElement.setAttribute('data-palette', 'violet');
    document.documentElement.setAttribute('data-palette-picked', '');
    const { container } = render(ThemeProvider, {
      props: { children: child(), persist: false, scope: 'local' },
    });
    await tick();
    const [root] = wrappers(container);
    expect(root.hasAttribute('data-palette-hydrated')).toBe(true);
    expect(root.hasAttribute('data-palette-picked')).toBe(false);
  });

  it('inline runtime output is unchanged with no palette', () => {
    const { container } = render(ThemeProvider, {
      props: { children: child(), persist: false, inlineVariables: true },
    });
    const vars = inline(wrappers(container)[0]);
    expect(vars['--smrt-color-primary']).toBe(palettes.blue.light.primary);
    expect(vars['--smrt-color-tertiary']).toBe(palettes.blue.light.tertiary);
  });

  it('stored preferences without a palette, and an unknown stored id, stay on the default', async () => {
    localStorage.setItem(STORAGE, JSON.stringify({ preset: 'smrt' }));
    const a = render(ThemeProvider, { props: { children: child() } });
    await tick();
    expect(wrappers(a.container)[0].hasAttribute('data-palette')).toBe(false);
    a.unmount();

    localStorage.setItem(STORAGE, JSON.stringify({ palette: 'chartreuse' }));
    let ctx!: ThemeContext;
    const b = render(Fixture, {
      props: { inner: false, onhost: (c) => (ctx = c) },
    });
    await tick();
    expect(ctx.state.palette).toBe('blue');
    expect(ctx.state.palettePicked).toBe(false);
    expect(wrappers(b.container)[0].hasAttribute('data-palette')).toBe(false);
  });

  it('an unknown app default falls back to blue', async () => {
    const { container } = render(ThemeProvider, {
      props: { children: child(), persist: false, palette: 'nope' },
    });
    await tick();
    expect(wrappers(container)[0].hasAttribute('data-palette')).toBe(false);
  });

  it('falls back to blue for an unknown nested app default', async () => {
    let child!: ThemeContext;
    const { container } = render(Fixture, {
      props: {
        hostPalette: 'violet',
        innerPalette: 'nope',
        oninner: (ctx) => (child = ctx),
      },
    });
    await tick();
    expect(child.state.palette).toBe('blue');
    expect(wrappers(container)[1].hasAttribute('data-palette')).toBe(false);
  });
});

describe('app default palette', () => {
  it('is reflected as data-palette on the wrapper and the document, not as a pick', async () => {
    const { container } = render(ThemeProvider, {
      props: { children: child(), persist: false, palette: 'violet' },
    });
    const [root] = wrappers(container);
    expect(root.getAttribute('data-palette')).toBe('violet'); // SSR-visible
    expect(root.hasAttribute('data-palette-picked')).toBe(false);
    await waitFor(() =>
      expect(html().getAttribute('data-palette')).toBe('violet'),
    );
    expect(html().hasAttribute('data-palette-picked')).toBe(false);
  });

  it('follows a prop change without becoming a pick, and is never persisted', async () => {
    const view = render(ThemeProvider, {
      props: { children: child(), palette: 'violet' },
    });
    await tick();
    await view.rerender({ palette: 'teal', colorScheme: 'dark' });
    await tick();
    expect(wrappers(view.container)[0].getAttribute('data-palette')).toBe(
      'teal',
    );
    expect(
      wrappers(view.container)[0].hasAttribute('data-palette-picked'),
    ).toBe(false);
    const stored = JSON.parse(localStorage.getItem(STORAGE) ?? '{}');
    expect(stored).not.toHaveProperty('palette');
  });

  it('a prop change never overrides the user pick', async () => {
    let ctx!: ThemeContext;
    const view = render(Fixture, {
      props: { hostPalette: 'violet', inner: false, onhost: (c) => (ctx = c) },
    });
    await tick();
    ctx.setPalette('rose');
    await tick();
    await view.rerender({ hostPalette: 'teal' });
    await tick();
    expect(ctx.state.palette).toBe('rose');
    expect(ctx.state.palettePicked).toBe(true);
  });
});

describe('user pick: setPalette, clearPalette, persistence', () => {
  it('setPalette picks, stamps both attributes and persists with preset and scheme', async () => {
    let ctx!: ThemeContext;
    const view = render(Fixture, {
      props: { inner: false, onhost: (c) => (ctx = c) },
    });
    await tick();
    ctx.setPalette('green');
    await tick();
    expect(ctx.state.palette).toBe('green');
    expect(ctx.state.palettePicked).toBe(true);
    expect(ctx.state.paletteDefinition).toBe(palettes.green);
    const [root] = wrappers(view.container);
    expect(root.getAttribute('data-palette')).toBe('green');
    expect(root.hasAttribute('data-palette-picked')).toBe(true);
    expect(html().getAttribute('data-palette')).toBe('green');
    expect(html().hasAttribute('data-palette-picked')).toBe(true);
    expect(
      JSON.parse(localStorage.getItem('palette-host') ?? '{}'),
    ).toMatchObject({
      preset: 'smrt',
      colorScheme: 'light',
      palette: 'green',
    });
  });

  it('picking the default blue is still a pick', async () => {
    let ctx!: ThemeContext;
    const view = render(Fixture, {
      props: { hostPalette: 'violet', inner: false, onhost: (c) => (ctx = c) },
    });
    await tick();
    ctx.setPalette('blue');
    await tick();
    expect(ctx.state.palettePicked).toBe(true);
    const [root] = wrappers(view.container);
    expect(root.getAttribute('data-palette')).toBe('blue');
    expect(root.hasAttribute('data-palette-picked')).toBe(true);
    expect(
      JSON.parse(localStorage.getItem('palette-host') ?? '{}').palette,
    ).toBe('blue');
  });

  it('an unknown id resolves to blue', async () => {
    let ctx!: ThemeContext;
    render(Fixture, { props: { inner: false, onhost: (c) => (ctx = c) } });
    await tick();
    ctx.setPalette('nope');
    expect(ctx.state.palette).toBe('blue');
  });

  it('clearPalette returns to the app default and removes the stored pick', async () => {
    let ctx!: ThemeContext;
    const view = render(Fixture, {
      props: { hostPalette: 'violet', inner: false, onhost: (c) => (ctx = c) },
    });
    await tick();
    ctx.setPalette('rose');
    await tick();
    ctx.clearPalette();
    await tick();
    expect(ctx.state.palette).toBe('violet');
    expect(ctx.state.palettePicked).toBe(false);
    const [root] = wrappers(view.container);
    expect(root.getAttribute('data-palette')).toBe('violet');
    expect(root.hasAttribute('data-palette-picked')).toBe(false);
    expect(html().hasAttribute('data-palette-picked')).toBe(false);
    expect(
      JSON.parse(localStorage.getItem('palette-host') ?? '{}'),
    ).not.toHaveProperty('palette');
  });

  it('restores a stored pick on load', async () => {
    localStorage.setItem('palette-host', JSON.stringify({ palette: 'orange' }));
    let ctx!: ThemeContext;
    const view = render(Fixture, {
      props: { hostPalette: 'violet', inner: false, onhost: (c) => (ctx = c) },
    });
    await waitFor(() => expect(ctx.state.palette).toBe('orange'));
    expect(ctx.state.palettePicked).toBe(true);
    expect(
      wrappers(view.container)[0].hasAttribute('data-palette-picked'),
    ).toBe(true);
  });

  it('does not store or read a pick when persist is false', async () => {
    localStorage.setItem(STORAGE, JSON.stringify({ palette: 'orange' }));
    const { container } = render(ThemeProvider, {
      props: { children: child(), persist: false },
    });
    await tick();
    expect(wrappers(container)[0].hasAttribute('data-palette')).toBe(false);
  });
});

describe('precedence against primaryColor', () => {
  // The stylesheet path: built-in preset, static CSS carries the palette.
  it('applies primaryColor with no pick, and an app default palette sits below it', async () => {
    const { container } = render(ThemeProvider, {
      props: {
        children: child(),
        persist: false,
        palette: 'violet',
        primaryColor: '#336699',
      },
    });
    await tick();
    const [root] = wrappers(container);
    expect(root.getAttribute('data-palette')).toBe('violet');
    expect(root.hasAttribute('data-palette-picked')).toBe(false);
    expect(inline(root)['--smrt-color-primary']).toBe('#336699');
  });

  it('a user pick displaces primaryColor (stylesheet path); clearing restores it', async () => {
    let ctx!: ThemeContext;
    const view = render(Fixture, {
      props: { hostPrimary: '#336699', inner: false, onhost: (c) => (ctx = c) },
    });
    await tick();
    const [root] = wrappers(view.container);
    expect(inline(root)['--smrt-color-primary']).toBe('#336699');

    ctx.setPalette('rose');
    await tick();
    expect(inline(root)).not.toHaveProperty('--smrt-color-primary');
    expect(inline(root)).not.toHaveProperty('--smrt-color-on-primary');
    expect(inline(root)).not.toHaveProperty('--smrt-color-primary-container');
    expect(root.hasAttribute('data-palette-picked')).toBe(true);

    ctx.clearPalette();
    await tick();
    expect(inline(root)['--smrt-color-primary']).toBe('#336699');
    expect(root.hasAttribute('data-palette-picked')).toBe(false);
  });

  it('inline path: palette tokens inline, primaryColor above an app default, pick above primaryColor', async () => {
    let ctx!: ThemeContext;
    const view = render(Fixture, {
      props: {
        hostPalette: 'violet',
        hostPrimary: '#336699',
        hostInline: true,
        inner: false,
        onhost: (c) => (ctx = c),
      },
    });
    await tick();
    const [root] = wrappers(view.container);
    // app default palette inline, primaryColor wins over it
    expect(inline(root)['--smrt-color-tertiary']).toBe(
      palettes.violet.light.tertiary,
    );
    expect(inline(root)['--smrt-color-primary']).toBe('#336699');

    ctx.setPalette('teal');
    await tick();
    expect(inline(root)['--smrt-color-primary']).toBe(
      palettes.teal.light.primary,
    );
    expect(inline(root)['--smrt-color-tertiary']).toBe(
      palettes.teal.light.tertiary,
    );

    ctx.clearPalette();
    await tick();
    expect(inline(root)['--smrt-color-primary']).toBe('#336699');
    expect(inline(root)['--smrt-color-tertiary']).toBe(
      palettes.violet.light.tertiary,
    );
  });

  it('a restored pick beats primaryColor from the first client render after mount', async () => {
    localStorage.setItem('palette-host', JSON.stringify({ palette: 'green' }));
    const view = render(Fixture, {
      props: { hostPrimary: '#336699', inner: false },
    });
    const [root] = wrappers(view.container);
    await waitFor(() =>
      expect(root.hasAttribute('data-palette-picked')).toBe(true),
    );
    expect(inline(root)).not.toHaveProperty('--smrt-color-primary');
  });

  it('a custom theme (inline by default) takes the pick above primaryColor', async () => {
    registerTheme(
      createTheme({
        id: 'palette-test-theme',
        name: 'Brand',
        light: { primary: '#445566', background: '#ffffff' },
      }),
    );
    let ctx!: ThemeContext;
    const view = render(Fixture, {
      props: { hostPrimary: '#336699', inner: false, onhost: (c) => (ctx = c) },
    });
    await tick();
    ctx.setPreset('palette-test-theme' as never);
    await tick();
    const [root] = wrappers(view.container);
    expect(inline(root)['--smrt-color-primary']).toBe('#336699');
    ctx.setPalette('orange');
    await tick();
    expect(inline(root)['--smrt-color-primary']).toBe(
      palettes.orange.light.primary,
    );
  });
});

describe('nested providers', () => {
  it('inherits the parent palette instead of redeclaring blue', async () => {
    const view = render(Fixture, { props: { hostPalette: 'violet' } });
    await tick();
    const [host, inner] = wrappers(view.container);
    expect(host.getAttribute('data-palette')).toBe('violet');
    expect(inner.getAttribute('data-palette')).toBe('violet');
    expect(inner.hasAttribute('data-palette-picked')).toBe(false);
  });

  it("the user's pick follows into a nested provider and displaces its primaryColor", async () => {
    let host!: ThemeContext;
    let inner!: ThemeContext;
    const view = render(Fixture, {
      props: {
        innerPrimary: '#aa3300',
        onhost: (c) => (host = c),
        oninner: (c) => (inner = c),
      },
    });
    await tick();
    const [, innerEl] = wrappers(view.container);
    expect(inline(innerEl)['--smrt-color-primary']).toBe('#aa3300');

    host.setPalette('rose');
    await tick();
    expect(inner.state.palette).toBe('rose');
    expect(inner.state.palettePicked).toBe(true);
    expect(innerEl.getAttribute('data-palette')).toBe('rose');
    expect(innerEl.hasAttribute('data-palette-picked')).toBe(true);
    expect(inline(innerEl)).not.toHaveProperty('--smrt-color-primary');

    host.clearPalette();
    await tick();
    expect(inline(innerEl)['--smrt-color-primary']).toBe('#aa3300');
  });

  it("a parent's pick beats a nested app default; the nested provider's own pick beats the parent's", async () => {
    let host!: ThemeContext;
    let inner!: ThemeContext;
    render(Fixture, {
      props: {
        innerPalette: 'green',
        onhost: (c) => (host = c),
        oninner: (c) => (inner = c),
      },
    });
    await tick();
    expect(inner.state.palette).toBe('green');
    host.setPalette('violet');
    await tick();
    expect(inner.state.palette).toBe('violet');
    inner.setPalette('teal');
    await tick();
    expect(inner.state.palette).toBe('teal');
    expect(host.state.palette).toBe('violet');
  });

  describe('with persistence on in both providers', () => {
    const KEY = 'palette-host';
    const stored = () => JSON.parse(localStorage.getItem(KEY) ?? '{}');

    it("the nested provider does not read the shared record as its own pick, so the parent's later pick reaches it", async () => {
      localStorage.setItem(KEY, JSON.stringify({ palette: 'rose' }));
      let host!: ThemeContext;
      let inner!: ThemeContext;
      render(Fixture, {
        props: {
          innerPersist: true,
          onhost: (c) => (host = c),
          oninner: (c) => (inner = c),
        },
      });
      await tick();
      expect(host.state.palette).toBe('rose');
      expect(inner.state.palette).toBe('rose');
      host.setPalette('violet');
      await tick();
      expect(inner.state.palette).toBe('violet');
      expect(stored().palette).toBe('violet');
      host.clearPalette();
      await tick();
      expect(inner.state.palette).toBe('blue');
      expect(inner.state.palettePicked).toBe(false);
    });

    it("a nested write to the shared record keeps the parent's palette", async () => {
      let host!: ThemeContext;
      let inner!: ThemeContext;
      render(Fixture, {
        props: {
          innerPersist: true,
          onhost: (c) => (host = c),
          oninner: (c) => (inner = c),
        },
      });
      await tick();
      host.setPalette('teal');
      await tick();
      inner.setPreset('glass');
      inner.setColorScheme('dark');
      await tick();
      expect(stored().palette).toBe('teal');
      expect(stored().preset).toBe('glass');
      // and the nested provider's own pick is session-only here
      inner.setPalette('orange');
      await tick();
      expect(inner.state.palette).toBe('orange');
      expect(stored().palette).toBe('teal');
    });

    it('a nested provider with its own storage key is an independent record', async () => {
      localStorage.setItem('inner-key', JSON.stringify({ palette: 'green' }));
      let inner!: ThemeContext;
      render(Fixture, {
        props: {
          innerPersist: true,
          innerStorageKey: 'inner-key',
          oninner: (c) => (inner = c),
        },
      });
      await tick();
      expect(inner.state.palette).toBe('green');
      expect(inner.state.palettePicked).toBe(true);
      inner.setPalette('rose');
      await tick();
      expect(
        JSON.parse(localStorage.getItem('inner-key') ?? '{}').palette,
      ).toBe('rose');
    });
  });

  it('a nested app default of blue leaves a violet default parent', async () => {
    const view = render(Fixture, {
      props: { hostPalette: 'violet', innerPalette: 'blue' },
    });
    await tick();
    const [, innerEl] = wrappers(view.container);
    expect(innerEl.hasAttribute('data-palette')).toBe(false);
  });

  it('the nested wrapper carries the attributes the stylesheet needs to win over its own preset rule', async () => {
    const view = render(Fixture, {
      props: { hostPalette: 'rose', innerPreset: 'glass' },
    });
    await tick();
    const [, innerEl] = wrappers(view.container);
    expect(innerEl.getAttribute('data-theme')).toBe('glass');
    expect(innerEl.getAttribute('data-color-scheme')).toBe('light');
    expect(innerEl.getAttribute('data-palette')).toBe('rose');
  });
});

describe('happyvertical ignores palettes', () => {
  it('stamps nothing and keeps primaryColor even with a pick', async () => {
    let ctx!: ThemeContext;
    const view = render(Fixture, {
      props: {
        hostPreset: 'happyvertical',
        hostPrimary: '#336699',
        inner: false,
        onhost: (c) => (ctx = c),
      },
    });
    await tick();
    ctx.setPalette('rose');
    await tick();
    const [root] = wrappers(view.container);
    expect(ctx.state.palettePicked).toBe(true); // the choice is recorded
    expect(root.hasAttribute('data-palette')).toBe(false);
    expect(root.hasAttribute('data-palette-picked')).toBe(false);
    expect(html().hasAttribute('data-palette-picked')).toBe(false);
    expect(inline(root)['--smrt-color-primary']).toBe('#336699');
  });
});

describe('custom registered palettes', () => {
  it('emits their rules (same generator as the shipped CSS) and resolves them by id', async () => {
    registerPalette(
      createPalette({
        id: 'provider-forest',
        name: 'Forest',
        light: { primary: '#14532d' },
        dark: { primary: '#86efac' },
      }),
    );
    let ctx!: ThemeContext;
    const view = render(Fixture, {
      props: { inner: false, onhost: (c) => (ctx = c) },
    });
    await tick();
    ctx.setPalette('provider-forest');
    await tick();
    expect(ctx.state.palette).toBe('provider-forest');
    expect(wrappers(view.container)[0].getAttribute('data-palette')).toBe(
      'provider-forest',
    );
    const style = document.head.querySelector(
      'style[data-smrt-palettes="custom"]',
    );
    expect(style?.textContent).toContain('[data-palette="provider-forest"]');
    expect(style?.textContent).toContain('--smrt-color-primary: #14532d;');
  });

  it('restores a stored custom pick', async () => {
    registerPalette(createPalette({ id: 'provider-stored', name: 'Stored' }));
    localStorage.setItem(
      'palette-host',
      JSON.stringify({ palette: 'provider-stored' }),
    );
    let ctx!: ThemeContext;
    render(Fixture, { props: { inner: false, onhost: (c) => (ctx = c) } });
    await waitFor(() => expect(ctx.state.palette).toBe('provider-stored'));
  });
});
