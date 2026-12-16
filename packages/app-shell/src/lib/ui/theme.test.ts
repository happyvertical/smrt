import { describe, expect, it, vi } from 'vitest';
import { productTheme, resolveAppearance, THEME_PRESETS } from './theme.js';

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
      density: 'comfortable',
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
      density: 'comfortable',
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
      density: 'comfortable',
      palette: null,
      defaultPalette: 'blue',
      saved: false,
    });
    expect(
      resolveAppearance({ colorScheme: 'system', palette: 'rose' }, env),
    ).toMatchObject({
      colorScheme: 'system',
      density: 'comfortable',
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
  it('preserves legacy appearance and falls back to the product density until the owner picks one', () => {
    const env = { SMRT_APP_SHELL_THEME_DENSITY: 'compact' };
    const legacy = { theme: 'native', palette: 'rose' };
    expect(resolveAppearance(legacy, env)).toMatchObject({
      preset: 'native',
      palette: 'rose',
      density: 'compact',
      saved: true,
    });
    expect(resolveAppearance(legacy, env).densitySaved).toBeUndefined();
    expect(
      resolveAppearance({ ...legacy, density: 'touch' }, env).densitySaved,
    ).toBeUndefined();
    expect(resolveAppearance({ density: 'comfortable' }, env)).toMatchObject({
      density: 'comfortable',
      densitySaved: true,
      saved: true,
    });
  });
  it('ignores values that are not names', () => {
    expect(
      resolveAppearance({ theme: '"><script>', colorScheme: 'sepia' }, {}),
    ).toEqual({
      preset: 'smrt',
      colorScheme: 'system',
      density: 'comfortable',
      palette: null,
      saved: false,
    });
  });
});
