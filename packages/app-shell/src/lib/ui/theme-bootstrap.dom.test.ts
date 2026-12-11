import {
  getTheme,
  registerTheme,
  themeScript,
} from '@happyvertical/smrt-ui/themes';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appearanceScript } from './theme.js';

const cookieName = 'smrt-theme-0123456789abcdef';
function run(script: string) {
  // biome-ignore lint/security/noGlobalEval: executes the actual inline bootstrap
  (0, eval)(script);
}
beforeEach(() => {
  localStorage.clear();
  // biome-ignore lint/suspicious/noDocumentCookie: synchronous prepaint persistence must also support WebKit without Cookie Store API
  document.cookie = `${cookieName}=; Path=/; Max-Age=0`;
  document.documentElement.removeAttribute('data-smrt-theme-cookie');
  document.documentElement.removeAttribute('data-palette');
  document.documentElement.removeAttribute('data-palette-picked');
  window.matchMedia = vi.fn().mockReturnValue({ matches: false });
});

describe('desktop preference bootstrap', () => {
  it('restores the host cookie to the new origin without losing palette', () => {
    const picked = { preset: 'glass', colorScheme: 'dark', palette: 'teal' };
    // biome-ignore lint/suspicious/noDocumentCookie: synchronous prepaint persistence must also support WebKit without Cookie Store API
    document.cookie = `${cookieName}=${encodeURIComponent(JSON.stringify(picked))}; Path=/`;
    run(
      appearanceScript({
        preset: 'smrt',
        colorScheme: 'system',
        saved: false,
        cookieName,
      }),
    );
    expect(JSON.parse(localStorage.getItem('smrt-theme')!)).toEqual(picked);
    expect(
      document.documentElement.getAttribute('data-smrt-theme-cookie'),
    ).toBe(cookieName);
  });
  it('keeps server-saved appearance authoritative and preserves the palette pick', () => {
    // biome-ignore lint/suspicious/noDocumentCookie: synchronous prepaint persistence must also support WebKit without Cookie Store API
    document.cookie = `${cookieName}=${encodeURIComponent(JSON.stringify({ preset: 'glass', colorScheme: 'dark', palette: 'teal' }))}; Path=/`;
    run(
      appearanceScript({
        preset: 'studio',
        colorScheme: 'light',
        saved: true,
        cookieName,
      }),
    );
    expect(JSON.parse(localStorage.getItem('smrt-theme')!)).toEqual({
      preset: 'studio',
      colorScheme: 'light',
      palette: 'teal',
    });
  });
  it('never opts ordinary web consumers into cookies', () => {
    run(
      appearanceScript({ preset: 'smrt', colorScheme: 'system', saved: false }),
    );
    expect(
      document.documentElement.hasAttribute('data-smrt-theme-cookie'),
    ).toBe(false);
    expect(document.cookie).not.toContain(cookieName);
  });
});

describe('shell prepaint theme setup', () => {
  it('applies a stored preset, scheme and palette before any provider mounts', () => {
    localStorage.setItem(
      'smrt-theme',
      JSON.stringify({
        preset: 'studio',
        colorScheme: 'dark',
        palette: 'rose',
      }),
    );
    run(
      appearanceScript({ preset: 'smrt', colorScheme: 'system', saved: false }),
    );
    run(themeScript({ preset: 'smrt', defaultColorScheme: 'system' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('studio');
    expect(document.documentElement.getAttribute('data-color-scheme')).toBe(
      'dark',
    );
    expect(document.documentElement.getAttribute('data-palette')).toBe('rose');
    expect(document.documentElement.hasAttribute('data-palette-picked')).toBe(
      true,
    );
  });
  it('resolves the system scheme before mounting when no choice is stored', () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-color-scheme: dark)',
    }));
    run(
      appearanceScript({
        preset: 'glass',
        colorScheme: 'system',
        saved: false,
      }),
    );
    run(themeScript({ preset: 'glass', defaultColorScheme: 'system' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('glass');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });
});

describe('product palette precedence before paint', () => {
  it('applies the app default until a user pick is stored', () => {
    run(
      themeScript({
        preset: 'studio',
        defaultColorScheme: 'light',
        palette: 'teal',
      }),
    );
    expect(document.documentElement.getAttribute('data-palette')).toBe('teal');
    expect(document.documentElement.hasAttribute('data-palette-picked')).toBe(
      false,
    );
    localStorage.setItem('smrt-theme', JSON.stringify({ palette: 'rose' }));
    run(
      themeScript({
        preset: 'studio',
        defaultColorScheme: 'light',
        palette: 'teal',
      }),
    );
    expect(document.documentElement.getAttribute('data-palette')).toBe('rose');
    expect(document.documentElement.hasAttribute('data-palette-picked')).toBe(
      true,
    );
  });
});

it('encodes a registered custom id safely in the inline appearance script', () => {
  const id = "registered'</script>\u2028";
  registerTheme({
    ...getTheme('studio'),
    id: id as ReturnType<typeof getTheme>['id'],
    name: 'Escaping fixture',
  });
  const script = appearanceScript({
    preset: id as ReturnType<typeof getTheme>['id'],
    colorScheme: 'light',
    saved: true,
  });
  expect(script).not.toContain('</script>');
  run(script);
  expect(JSON.parse(localStorage.getItem('smrt-theme') || 'null').preset).toBe(
    id,
  );
});
