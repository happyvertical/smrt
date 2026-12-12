import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import {
  appearanceScript,
  productTheme,
  resolveAppearance,
  THEME_PRESETS,
} from './theme.js';

describe('productTheme (SMRT_APP_SHELL_THEME)', () => {
  it('defaults to smrt when unset or blank', () => {
    expect(productTheme({})).toBe('smrt');
    expect(productTheme({ SMRT_APP_SHELL_THEME: '  ' })).toBe('smrt');
  });
  it.each(THEME_PRESETS)('accepts %s', (name) => {
    expect(productTheme({ SMRT_APP_SHELL_THEME: name })).toBe(name);
    expect(
      productTheme({ SMRT_APP_SHELL_THEME: ` ${name.toUpperCase()} ` }),
    ).toBe(name);
  });
  it('an unknown name is smrt, with a warning', () => {
    const warn = vi.fn();
    expect(productTheme({ SMRT_APP_SHELL_THEME: 'neon' }, warn)).toBe('smrt');
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0][0]).toContain('neon');
  });
});

describe('resolveAppearance', () => {
  it('the product default and the computer scheme when nothing is saved', () => {
    expect(
      resolveAppearance(null, { SMRT_APP_SHELL_THEME: 'material' }),
    ).toEqual({
      preset: 'material',
      colorScheme: 'system',
      palette: null,
      saved: false,
    });
  });
  it('the owner’s saved choice wins over the product default', () => {
    expect(
      resolveAppearance(
        { theme: 'glass', colorScheme: 'dark' },
        { SMRT_APP_SHELL_THEME: 'material' },
      ),
    ).toEqual({
      preset: 'glass',
      colorScheme: 'dark',
      palette: null,
      saved: true,
    });
  });
  it('keeps a configured default palette distinct from the saved pick', () => {
    const env = {
      SMRT_APP_SHELL_THEME: 'native',
      SMRT_APP_SHELL_THEME_SCHEME: 'dark',
      SMRT_APP_SHELL_THEME_PALETTE: 'blue',
    };
    expect(resolveAppearance(null, env)).toEqual({
      preset: 'native',
      colorScheme: 'dark',
      palette: null,
      defaultPalette: 'blue',
      saved: false,
    });
    expect(
      resolveAppearance({ colorScheme: 'system', palette: 'rose' }, env),
    ).toMatchObject({
      colorScheme: 'system',
      palette: 'rose',
      defaultPalette: 'blue',
      saved: true,
    });
  });
  it('a saved palette id is kept, anything else is dropped', () => {
    expect(resolveAppearance({ palette: 'rose' }, {})).toMatchObject({
      palette: 'rose',
      saved: true,
    });
    expect(resolveAppearance({ palette: "x';alert(1)" }, {})).toMatchObject({
      palette: null,
      saved: false,
    });
  });
  it('ignores values that are not names', () => {
    expect(
      resolveAppearance({ theme: '"><script>', colorScheme: 'sepia' }, {}),
    ).toEqual({
      preset: 'smrt',
      colorScheme: 'system',
      palette: null,
      saved: false,
    });
  });
});

describe('appearanceScript', () => {
  it('forces the saved look, else only fills what the browser lacks', () => {
    const saved = appearanceScript({
      preset: 'studio',
      colorScheme: 'light',
      palette: 'violet',
      saved: true,
    });
    expect(saved).toContain('var f=true');
    expect(saved).toContain('c.preset="studio"');
    expect(saved).toContain("c.colorScheme='light'");
    expect(saved).toContain('c.palette="violet"');
    expect(
      appearanceScript({
        preset: 'material',
        colorScheme: 'system',
        palette: null,
        saved: false,
      }),
    ).toContain('var f=false');
  });
  it.each([
    true,
    false,
  ])('keeps or clears the cached palette according to saved own appearance (%s)', (saved) => {
    const remembered = {
      preset: 'glass',
      colorScheme: 'dark',
      palette: 'teal',
    };
    const localStorage = {
      getItem: () => JSON.stringify(remembered),
      setItem: vi.fn(),
    };
    runInNewContext(
      appearanceScript({
        preset: 'material',
        colorScheme: 'light',
        palette: null,
        saved,
      }),
      { localStorage },
    );
    expect(localStorage.setItem).toHaveBeenCalledExactlyOnceWith(
      'smrt-theme',
      JSON.stringify(
        saved ? { preset: 'material', colorScheme: 'light' } : remembered,
      ),
    );
  });
  it('never emits anything but validated names', () => {
    const script = appearanceScript({
      preset: "x';alert(1);'" as never,
      colorScheme: '</script>' as never,
      palette: "x';alert(2);'",
      saved: false,
    });
    expect(script).not.toContain('alert');
    expect(script).not.toContain('</script>');
  });
});
