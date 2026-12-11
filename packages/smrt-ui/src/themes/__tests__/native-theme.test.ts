import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  generateSystemAccentCSS,
  generateThemeVariables,
} from '../css-generator.js';
import { nativeTheme } from '../native/index.js';
import { generatePaletteCSS } from '../palette-css.js';
import { palettes } from '../palettes.js';
import { themePresets } from '../presets.js';
import { availablePresets, getTheme } from '../registry.js';
import { roleColors } from '../role-colors.js';

describe('native desktop preset', () => {
  it('registers system typography and neutral geometry', () => {
    expect(availablePresets).toContain('native');
    expect(getTheme('native')).toBe(nativeTheme);
    expect(nativeTheme.fontFamily).toBe(
      'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    );
    expect(nativeTheme.fontFamilyMono).toMatch(/^ui-monospace/);
    expect(nativeTheme.borderRadius.md).toBe('0.375rem');
  });

  it('declares web-font loading per resolved preset', () => {
    for (const id of ['native', 'glass', 'studio', 'material'] as const) {
      expect(getTheme(id).fontStylesheet).toBeNull();
    }
    expect(getTheme('smrt').fontStylesheet).toBe('fonts.css');
    expect(getTheme('happyvertical').fontStylesheet).toBe(
      'happyvertical-fonts.css',
    );
    expect(
      themePresets.find((p) => p.id === 'native')?.fontStylesheet,
    ).toBeNull();
  });

  it('generates supported system colours and ships their aliases verbatim', () => {
    const css = generateSystemAccentCSS(nativeTheme);
    expect(css).toContain(
      '@supports (color: AccentColor) and (color: AccentColorText)',
    );
    expect(css).toContain('--smrt-system-accent: AccentColor;');
    expect(css).toContain('--smrt-system-accent-text: AccentColorText;');
    const shipped = readFileSync(
      join(process.cwd(), 'src/themes/styles/native.css'),
      'utf8',
    );
    expect(shipped).toContain(css);
    expect(generateSystemAccentCSS(getTheme('studio'))).not.toContain(
      '@supports',
    );
  });

  for (const isDark of [false, true]) {
    it(`keeps concrete shared roles and no blur (dark=${isDark})`, () => {
      const scheme = isDark ? 'dark' : 'light';
      expect(nativeTheme[scheme]).toMatchObject(roleColors[scheme]);
      const vars = generateThemeVariables(nativeTheme, isDark);
      expect(vars['--smrt-color-primary']).toBe(
        `var(--smrt-os-accent, var(--smrt-system-accent, ${roleColors[scheme].primary}))`,
      );
      expect(vars['--smrt-color-on-primary']).toBe(
        `var(--smrt-os-accent-text, var(--smrt-system-accent-text, ${roleColors[scheme].onPrimary}))`,
      );
      // Palette delivery replaces the OS pair; all numerical derivation keeps
      // concrete colours. Product/user ordering is pinned in palette-precedence.
      for (const palette of Object.values(palettes)) {
        const overridden = generateThemeVariables(nativeTheme, isDark, {
          palette,
        });
        expect(overridden['--smrt-color-primary']).toBe(
          palette[scheme].primary,
        );
        expect(overridden['--smrt-color-on-primary']).toBe(
          palette[scheme].onPrimary,
        );
        expect(generatePaletteCSS(palette)).toContain('[data-theme="native"]');
      }
      expect(vars['--smrt-glass-blur']).toBe('0px');
      expect(vars['--smrt-control-radius']).toBe('var(--smrt-radius-md)');
    });
  }
});
