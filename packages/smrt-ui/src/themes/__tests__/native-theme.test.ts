import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getContrastRatio, hexToRgb } from '../../utils/theme/color.js';
import { createTheme } from '../create-theme.js';
import {
  generateCompactDensityCSS,
  generateSystemAccentCSS,
  generateThemeCSS,
  generateThemeVariables,
} from '../css-generator.js';
import { generateDensityVariables } from '../derive.js';
import { nativeTheme } from '../native/index.js';
import { generatePaletteCSS } from '../palette-css.js';
import { palettes } from '../palettes.js';
import { themePresets } from '../presets.js';
import { availablePresets, getTheme, themeIcons } from '../registry.js';
import { roleColors } from '../role-colors.js';
import { themeStyles } from '../styles/index.js';

describe('native desktop preset', () => {
  it('registers system typography and neutral geometry', () => {
    expect(availablePresets).toContain('native');
    expect(themeStyles.native).toBe('./native.css');
    expect(themeIcons.native).toBe('🖥️');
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

  it('lets custom presets declare a font sheet without changing absent metadata', () => {
    const options = {
      id: 'native-font-metadata-probe',
      name: 'Font metadata probe',
      light: { primary: '#336699', background: '#ffffff' },
    };
    expect(createTheme(options).fontStylesheet).toBeUndefined();
    expect(
      createTheme({ ...options, fontStylesheet: null }).fontStylesheet,
    ).toBeNull();
    expect(
      createTheme({ ...options, fontStylesheet: 'fonts.css' }).fontStylesheet,
    ).toBe('fonts.css');
  });

  it('generates supported system colours and ships their aliases verbatim', () => {
    const css = generateSystemAccentCSS(nativeTheme);
    expect(css).toContain(
      ':root {\n  --smrt-os-accent: initial;\n  --smrt-os-accent-text: initial;\n}',
    );
    for (const preset of availablePresets) {
      expect(generateSystemAccentCSS(getTheme(preset))).toContain(
        '--smrt-os-accent: initial;',
      );
    }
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

  it('provides compact geometry on every preset without changing existing densities', () => {
    const compact = generateDensityVariables('compact');
    expect(compact).toMatchObject({
      '--smrt-control-height': '2rem',
      '--smrt-control-height-small': '1.75rem',
      '--smrt-control-padding-scale': '0.45',
      '--smrt-compact-control-target-min': '2.75rem',
      '--smrt-typography-body-large-size': '0.875rem',
      '--smrt-typography-body-medium-size': '0.875rem',
      '--smrt-card-padding-scale': '0.75',
      '--smrt-nav-item-size': '1.75rem',
      '--smrt-table-cell-padding-block': '0.375rem',
      '--smrt-table-row-min-height': '2.25rem',
      '--smrt-shell-header-size': '2.75rem',
      '--smrt-shell-rail-size': '3.25rem',
      '--smrt-shell-sidebar-size': '14rem',
    });
    expect(
      generateThemeCSS(nativeTheme, false, { density: 'compact' }),
    ).toContain('--smrt-control-height: 2rem;');
    expect(generateDensityVariables('comfortable')).toEqual({});
    expect(generateDensityVariables('touch')).toEqual({});
    for (const preset of availablePresets) {
      const theme = getTheme(preset);
      for (const isDark of [false, true]) {
        const normal = generateThemeVariables(theme, isDark);
        for (const density of ['comfortable', 'touch'] as const) {
          expect(generateThemeVariables(theme, isDark, { density })).toEqual(
            normal,
          );
        }
        expect(
          generateThemeVariables(theme, isDark, { density: 'compact' }),
        ).toMatchObject(compact);
        expect(normal['--smrt-control-padding-scale']).toBe('1');
        expect(normal['--smrt-table-cell-padding-block']).toBe(
          'var(--smrt-spacing-3)',
        );
        expect(normal['--smrt-table-row-min-height']).toBe('0px');
      }
      const shipped = readFileSync(
        join(process.cwd(), `src/themes/styles/${preset}.css`),
        'utf8',
      );
      expect(shipped).toContain(generateCompactDensityCSS(theme));
    }
  });

  for (const isDark of [false, true]) {
    it(`keeps concrete shared roles and no blur (dark=${isDark})`, () => {
      const scheme = isDark ? 'dark' : 'light';
      expect(nativeTheme[scheme]).toMatchObject(roleColors[scheme]);
      const vars = generateThemeVariables(nativeTheme, isDark);
      // Inline defaults must not shadow the bridge values inherited from html.
      expect(vars).not.toHaveProperty('--smrt-os-accent');
      expect(vars).not.toHaveProperty('--smrt-os-accent-text');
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
      expect(vars['--smrt-hairline-strong-color']).toBe(
        'var(--smrt-color-outline)',
      );
      expect(
        getContrastRatio(
          hexToRgb(nativeTheme[scheme].outline),
          hexToRgb(vars['--smrt-surface-control']),
        ),
      ).toBeGreaterThanOrEqual(3);
      expect(vars['--smrt-glass-blur']).toBe('0px');
      expect(vars['--smrt-control-radius']).toBe('var(--smrt-radius-md)');
    });
  }
});
