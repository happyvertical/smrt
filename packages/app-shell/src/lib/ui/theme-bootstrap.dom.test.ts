import {
  getTheme,
  registerTheme,
  themeScript,
} from '@happyvertical/smrt-ui/themes';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appearanceScript } from './theme.js';

function run(script: string) {
  // biome-ignore lint/security/noGlobalEval: executes the actual inline bootstrap
  (0, eval)(script);
}
beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-palette');
  document.documentElement.removeAttribute('data-palette-picked');
  window.matchMedia = vi.fn().mockReturnValue({ matches: false });
});

it('stamps server appearance on a fresh origin before the provider mounts', () => {
  run(
    appearanceScript({
      preset: 'native',
      colorScheme: 'dark',
      palette: 'rose',
      saved: true,
    }),
  );
  run(themeScript({ preset: 'material', palette: 'teal' }));
  expect(document.documentElement.getAttribute('data-theme')).toBe('native');
  expect(document.documentElement.getAttribute('data-color-scheme')).toBe(
    'dark',
  );
  expect(document.documentElement.getAttribute('data-palette')).toBe('rose');
  expect(document.documentElement.hasAttribute('data-palette-picked')).toBe(
    true,
  );
});

it('clears a stale cached palette when the server has no saved palette', () => {
  localStorage.setItem(
    'smrt-theme',
    JSON.stringify({ palette: 'orange', density: 'compact' }),
  );
  run(
    appearanceScript({
      preset: 'native',
      colorScheme: 'dark',
      palette: null,
      saved: true,
    }),
  );
  run(themeScript({ preset: 'native', palette: 'teal' }));
  expect(document.documentElement.getAttribute('data-palette')).toBe('teal');
  expect(document.documentElement.hasAttribute('data-palette-picked')).toBe(
    false,
  );
  expect(document.documentElement.getAttribute('data-density')).toBe('compact');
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
      appearanceScript({
        preset: 'smrt',
        colorScheme: 'system',
        palette: null,
        saved: false,
      }),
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
        palette: null,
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
    palette: null,
    saved: true,
  });
  expect(script).not.toContain('</script>');
  run(script);
  expect(JSON.parse(localStorage.getItem('smrt-theme') || 'null').preset).toBe(
    id,
  );
});
