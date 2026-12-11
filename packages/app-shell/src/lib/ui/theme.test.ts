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
      saved: false,
    });
  });
  it('the owner’s saved choice wins over the product default', () => {
    expect(
      resolveAppearance(
        { theme: 'glass', colorScheme: 'dark' },
        { SMRT_APP_SHELL_THEME: 'material' },
      ),
    ).toEqual({ preset: 'glass', colorScheme: 'dark', saved: true });
  });
  it('ignores values that are not names', () => {
    expect(
      resolveAppearance({ theme: '"><script>', colorScheme: 'sepia' }, {}),
    ).toEqual({ preset: 'smrt', colorScheme: 'system', saved: false });
  });
});

describe('appearanceScript', () => {
  it('forces the saved look, else only fills what the browser lacks', () => {
    const saved = appearanceScript({
      preset: 'studio',
      colorScheme: 'light',
      saved: true,
    });
    const stored = new Map([
      [
        'smrt-theme',
        JSON.stringify({
          preset: 'glass',
          colorScheme: 'dark',
          palette: 'teal',
        }),
      ],
    ]);
    const storage = {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    };
    runInNewContext(saved, { localStorage: storage });
    expect(JSON.parse(stored.get('smrt-theme') ?? '{}')).toEqual({
      preset: 'studio',
      colorScheme: 'light',
      palette: 'teal',
    });
    runInNewContext(
      appearanceScript({
        preset: 'material',
        colorScheme: 'system',
        saved: false,
      }),
      { localStorage: storage },
    );
    expect(JSON.parse(stored.get('smrt-theme') ?? '{}')).toEqual({
      preset: 'studio',
      colorScheme: 'light',
      palette: 'teal',
    });
  });
  it('never emits anything but validated names', () => {
    const script = appearanceScript({
      preset: "x';alert(1);'" as never,
      colorScheme: '</script>' as never,
      saved: false,
    });
    expect(script).not.toContain('alert');
    expect(script).not.toContain('</script>');
  });
});

describe('desktop product theme defaults', () => {
  it('reads the agreed preset, palette and scheme environment contract', () => {
    expect(
      resolveAppearance(null, {
        SMRT_APP_SHELL_THEME_PRESET: 'studio',
        SMRT_APP_SHELL_THEME_PALETTE: 'teal',
        SMRT_APP_SHELL_THEME_SCHEME: 'dark',
        SMRT_APP_SHELL_THEME: 'material',
      }),
    ).toEqual({
      preset: 'studio',
      palette: 'teal',
      colorScheme: 'dark',
      saved: false,
    });
  });
  it('warns and ignores unknown product values', () => {
    const warn = vi.fn();
    expect(
      resolveAppearance(
        null,
        {
          SMRT_APP_SHELL_THEME_PRESET: 'missing',
          SMRT_APP_SHELL_THEME_PALETTE: 'missing',
          SMRT_APP_SHELL_THEME_SCHEME: 'missing',
        },
        warn,
      ),
    ).toEqual({ preset: 'smrt', colorScheme: 'system', saved: false });
    expect(warn).toHaveBeenCalledTimes(3);
  });
  it('keeps a server-saved choice above the product defaults', () => {
    expect(
      resolveAppearance(
        { theme: 'glass', colorScheme: 'light' },
        {
          SMRT_APP_SHELL_THEME_PRESET: 'studio',
          SMRT_APP_SHELL_THEME_PALETTE: 'rose',
          SMRT_APP_SHELL_THEME_SCHEME: 'dark',
        },
      ),
    ).toEqual({
      preset: 'glass',
      palette: 'rose',
      colorScheme: 'light',
      saved: true,
    });
  });
});
