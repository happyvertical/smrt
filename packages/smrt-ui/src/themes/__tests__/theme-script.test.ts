/**
 * Tests for the themeScript() pre-paint bootstrap generator. The generated
 * script must mirror ThemeProvider's persistence resolution so apps stop
 * hand-duplicating it in app.html.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPalette, registerPalette } from '../create-palette.js';
import { createTheme, registerTheme } from '../create-theme.js';
import { themeScript } from '../theme-script.js';

function mockSystemDark(matches: boolean, extra: string[] = []) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes('prefers-color-scheme')
      ? matches
      : extra.some((q) => query.includes(q)),
    media: query,
  })) as unknown as typeof window.matchMedia;
}

function run(script: string) {
  // biome-ignore lint/security/noGlobalEval: the browser evals this inline bootstrap; testing that is the point
  (0, eval)(script);
}

describe('themeScript', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-color-scheme');
    for (const a of [
      'data-contrast',
      'data-density',
      'data-forced-colors',
      'data-palette',
      'data-palette-picked',
    ]) {
      document.documentElement.removeAttribute(a);
    }
    document.documentElement.classList.remove('dark');
  });

  it("uses Vitest's original jsdom Storage rather than Node host storage", () => {
    expect(localStorage).toBe(
      (globalThis as typeof globalThis & { jsdom: { window: Window } }).jsdom
        .window.localStorage,
    );
  });

  it('resolves system preference when nothing is stored', () => {
    mockSystemDark(true);
    run(themeScript({ preset: 'material' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe(
      'material',
    );
    expect(document.documentElement.getAttribute('data-color-scheme')).toBe(
      'dark',
    );
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('honours a stored scheme and preset over system and defaults', () => {
    mockSystemDark(true);
    localStorage.setItem(
      'smrt-theme',
      JSON.stringify({ preset: 'studio', colorScheme: 'light' }),
    );
    run(themeScript({ preset: 'material' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('studio');
    expect(document.documentElement.getAttribute('data-color-scheme')).toBe(
      'light',
    );
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('ships no inline variable payload — static CSS owns the values', () => {
    mockSystemDark(false);
    const script = themeScript({ preset: 'studio' });
    // The pre-paint script only stamps attributes; variable values come from
    // the static per-preset stylesheets selected by those attributes.
    expect(script).not.toContain('--smrt-');
    expect(script).not.toContain('bootstrap');
    // Grew from 1400 for the palette contract (id list, stored pick, fixed themes),
    // and to 1613 when 'charcoal-gold' joined shipped palettes.
    expect(script.length).toBeLessThan(1650);

    run(script);
    for (const property of Array.from(document.documentElement.style)) {
      expect(property.startsWith('--smrt-')).toBe(false);
    }
  });

  it('uses the custom storageKey', () => {
    mockSystemDark(false);
    localStorage.setItem('my-theme', JSON.stringify({ colorScheme: 'dark' }));
    run(themeScript({ storageKey: 'my-theme' }));
    expect(document.documentElement.getAttribute('data-color-scheme')).toBe(
      'dark',
    );
  });

  it('does not read stored preferences when persistence is disabled', () => {
    mockSystemDark(false);
    localStorage.setItem(
      'smrt-theme',
      JSON.stringify({ preset: 'studio', colorScheme: 'dark' }),
    );
    run(
      themeScript({
        persist: false,
        preset: 'material',
        defaultColorScheme: 'light',
      }),
    );
    expect(document.documentElement.getAttribute('data-theme')).toBe(
      'material',
    );
    expect(document.documentElement.getAttribute('data-color-scheme')).toBe(
      'light',
    );
  });

  it('ignores a raw (non-JSON) stored value like ThemeProvider', () => {
    mockSystemDark(true);
    localStorage.setItem('smrt-theme', 'light');
    run(themeScript());
    expect(document.documentElement.getAttribute('data-color-scheme')).toBe(
      'dark',
    );
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('ignores invalid persisted enum values', () => {
    mockSystemDark(false);
    localStorage.setItem(
      'smrt-theme',
      JSON.stringify({
        preset: 'not-a-theme',
        colorScheme: 'sepia',
      }),
    );
    run(themeScript({ preset: 'material', defaultColorScheme: 'light' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe(
      'material',
    );
    expect(document.documentElement.getAttribute('data-color-scheme')).toBe(
      'light',
    );
  });

  it('stamps a persisted registered custom theme pre-paint', () => {
    const brandTheme = createTheme({
      id: 'bootstrap-test-brand',
      name: 'Bootstrap Test Brand',
      light: { primary: '#336699', background: '#fefefe' },
      dark: { primary: '#99ccff', background: '#101820' },
    });
    registerTheme(brandTheme);
    mockSystemDark(false);
    localStorage.setItem(
      'smrt-theme',
      JSON.stringify({
        preset: 'bootstrap-test-brand',
        colorScheme: 'dark',
      }),
    );

    run(themeScript());

    expect(document.documentElement.getAttribute('data-theme')).toBe(
      'bootstrap-test-brand',
    );
    expect(document.documentElement.getAttribute('data-color-scheme')).toBe(
      'dark',
    );
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('still applies the fallback when localStorage access throws', () => {
    mockSystemDark(true);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });

    run(themeScript({ preset: 'studio' }));

    expect(document.documentElement.getAttribute('data-theme')).toBe('studio');
    expect(document.documentElement.getAttribute('data-color-scheme')).toBe(
      'dark',
    );
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('escapes executable inline-script terminators and separators', () => {
    const script = themeScript({
      storageKey: '</script><script>alert(1)</script>\u2028\u2029',
    });

    expect(script.toLowerCase()).not.toContain('</script');
    expect(script).not.toContain('\u2028');
    expect(script).not.toContain('\u2029');
    expect(script).toContain('\\u003c/script>');
  });

  it('stamps an explicit blue app palette for an OS-accent preset pre-paint', () => {
    mockSystemDark(false);
    run(themeScript({ preset: 'native', palette: 'blue', persist: false }));
    expect(document.documentElement.getAttribute('data-palette')).toBe('blue');
    expect(document.documentElement.hasAttribute('data-palette-picked')).toBe(
      false,
    );
  });

  it('restores compact density pre-paint and rejects unknown density', () => {
    mockSystemDark(false);
    localStorage.setItem('smrt-theme', JSON.stringify({ density: 'compact' }));
    run(themeScript());
    expect(document.documentElement.getAttribute('data-density')).toBe(
      'compact',
    );
    localStorage.setItem('smrt-theme', JSON.stringify({ density: 'squashed' }));
    run(themeScript());
    expect(document.documentElement.getAttribute('data-density')).not.toBe(
      'squashed',
    );
  });

  it('stamps contrast and persisted density pre-paint', () => {
    mockSystemDark(false, ['prefers-contrast: more']);
    localStorage.setItem('smrt-theme', JSON.stringify({ density: 'touch' }));
    run(themeScript());
    const el = document.documentElement;
    expect(el.getAttribute('data-contrast')).toBe('more');
    expect(el.getAttribute('data-density')).toBe('touch');
    expect(el.hasAttribute('data-forced-colors')).toBe(false);
  });

  it('lets an explicit persisted contrast beat the media query, but not forced-colors', () => {
    mockSystemDark(false, ['prefers-contrast: more']);
    localStorage.setItem(
      'smrt-theme',
      JSON.stringify({ contrast: 'standard' }),
    );
    run(themeScript());
    expect(document.documentElement.getAttribute('data-contrast')).toBe(
      'standard',
    );
    mockSystemDark(false, ['forced-colors']);
    run(themeScript());
    expect(document.documentElement.getAttribute('data-contrast')).toBe(
      'forced',
    );
    expect(document.documentElement.hasAttribute('data-forced-colors')).toBe(
      true,
    );
  });

  it('ignores invalid persisted density', () => {
    mockSystemDark(false);
    localStorage.setItem('smrt-theme', JSON.stringify({ density: 'huge' }));
    run(themeScript());
    expect(document.documentElement.hasAttribute('data-density')).toBe(false);
  });

  describe('palette contract (#6137)', () => {
    const attr = (name: string) => document.documentElement.getAttribute(name);
    const has = (name: string) => document.documentElement.hasAttribute(name);

    it('stamps nothing with no palette stored or configured (default no-op)', () => {
      mockSystemDark(false);
      run(themeScript());
      expect(has('data-palette')).toBe(false);
      expect(has('data-palette-picked')).toBe(false);
      localStorage.setItem('smrt-theme', JSON.stringify({ preset: 'smrt' }));
      run(themeScript());
      expect(has('data-palette')).toBe(false);
    });

    it('applies a stored pick pre-hydration and marks it picked', () => {
      mockSystemDark(false);
      localStorage.setItem('smrt-theme', JSON.stringify({ palette: 'rose' }));
      run(themeScript({ palette: 'violet' }));
      expect(attr('data-palette')).toBe('rose');
      expect(has('data-palette-picked')).toBe(true);
    });

    it('a stored blue pick still counts as a pick', () => {
      mockSystemDark(false);
      localStorage.setItem('smrt-theme', JSON.stringify({ palette: 'blue' }));
      run(themeScript());
      expect(attr('data-palette')).toBe('blue');
      expect(has('data-palette-picked')).toBe(true);
    });

    it('stamps the app default without a pick, and not at all for blue', () => {
      mockSystemDark(false);
      run(themeScript({ palette: 'teal' }));
      expect(attr('data-palette')).toBe('teal');
      expect(has('data-palette-picked')).toBe(false);
      document.documentElement.removeAttribute('data-palette');
      run(themeScript({ palette: 'blue' }));
      expect(has('data-palette')).toBe(false);
      run(themeScript({ palette: 'not-a-palette' }));
      expect(has('data-palette')).toBe(false);
    });

    it('an unknown stored id is not a pick', () => {
      mockSystemDark(false);
      localStorage.setItem(
        'smrt-theme',
        JSON.stringify({ palette: 'chartreuse' }),
      );
      run(themeScript({ palette: 'green' }));
      expect(attr('data-palette')).toBe('green');
      expect(has('data-palette-picked')).toBe(false);
      localStorage.setItem('smrt-theme', JSON.stringify({ palette: 7 }));
      run(themeScript());
      expect(has('data-palette-picked')).toBe(false);
    });

    it('knows custom palettes registered before it was generated', () => {
      mockSystemDark(false);
      registerPalette(createPalette({ id: 'script-forest', name: 'Forest' }));
      localStorage.setItem(
        'smrt-theme',
        JSON.stringify({ palette: 'script-forest' }),
      );
      run(themeScript());
      expect(attr('data-palette')).toBe('script-forest');
      expect(has('data-palette-picked')).toBe(true);
    });

    it('ignores the stored pick when persist is false', () => {
      mockSystemDark(false);
      localStorage.setItem('smrt-theme', JSON.stringify({ palette: 'rose' }));
      run(themeScript({ persist: false }));
      expect(has('data-palette')).toBe(false);
      expect(has('data-palette-picked')).toBe(false);
    });

    it('stamps no palette for a brand theme with fixed colours', () => {
      mockSystemDark(false);
      localStorage.setItem(
        'smrt-theme',
        JSON.stringify({ preset: 'happyvertical', palette: 'rose' }),
      );
      run(themeScript());
      expect(attr('data-theme')).toBe('happyvertical');
      expect(has('data-palette')).toBe(false);
      expect(has('data-palette-picked')).toBe(false);
    });
  });
});
