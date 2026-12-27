/**
 * Palettes (#6137): one role-colour set per palette, delivered by one generator
 * to the static stylesheet, the JS provider and custom registered palettes.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createPalette, registerPalette } from '../create-palette.js';
import { createTheme } from '../create-theme.js';
import { generateThemeVariables } from '../css-generator.js';
import {
  generatePaletteCSS,
  generatePalettesStylesheet,
} from '../palette-css.js';
import {
  getAllPalettes,
  getPalette,
  getPaletteOptions,
  isValidPalette,
  resolvePalette,
} from '../palette-registry.js';
import {
  generatePaletteVariables,
  generateThemePaletteVariables,
} from '../palette-tokens.js';
import {
  availablePalettes,
  defaultPaletteId,
  palettes,
  shippedPalettes,
} from '../palettes.js';
import { themes } from '../registry.js';
import { roleColorKeys, roleColors } from '../role-colors.js';
import { colorTokenName } from '../shared.js';
import type { Theme } from '../types.js';

const PALETTED = (
  ['smrt', 'material', 'studio', 'glass', 'native'] as const
).map((id) => themes[id]);
const SCHEMES = [
  ['light', false],
  ['dark', true],
] as const;

const read = (name: string) =>
  readFileSync(join(process.cwd(), 'src/themes/styles', name), 'utf8');

describe('shipped palettes', () => {
  it('ship blue (default), violet, teal, green, orange, rose and charcoal-gold', () => {
    expect(availablePalettes).toEqual([
      'blue',
      'violet',
      'teal',
      'green',
      'orange',
      'rose',
      'charcoal-gold',
    ]);
    expect(defaultPaletteId).toBe('blue');
    expect(shippedPalettes.map((p) => p.name)).toEqual([
      'Blue',
      'Violet',
      'Teal',
      'Green',
      'Orange',
      'Rose',
      'Charcoal Gold',
    ]);
  });

  it('blue is exactly the shared role colours', () => {
    expect(palettes.blue.light).toBe(roleColors.light);
    expect(palettes.blue.dark).toBe(roleColors.dark);
  });

  it('every palette is complete in both schemes', () => {
    for (const palette of shippedPalettes) {
      for (const scheme of ['light', 'dark'] as const) {
        expect(Object.keys(palette[scheme]), `${palette.id} ${scheme}`).toEqual(
          roleColorKeys,
        );
        for (const value of Object.values(palette[scheme])) {
          expect(value).toMatch(/^#[0-9a-f]{6}$/);
        }
      }
    }
  });

  it('uses the owner-approved draft primaries (light-scheme ones tuned for contrast)', () => {
    expect(palettes.violet.light.primary).toBe('#6d3fd4');
    expect(palettes.violet.dark.primary).toBe('#b9a2ff');
    expect(palettes.rose.light.primary).toBe('#be123c');
    expect(palettes.rose.dark.primary).toBe('#ff8fa3');
    expect(palettes.teal.dark.primary).toBe('#4fd1c5');
    expect(palettes.green.dark.primary).toBe('#6fd08c');
    expect(palettes.orange.dark.primary).toBe('#ff9a5c');
    expect(palettes['charcoal-gold'].light.primary).toBe('#8a5300');
    expect(palettes['charcoal-gold'].dark.primary).toBe('#f2a817');
    expect(palettes['charcoal-gold'].light.secondary).toBe('#5e4e41');
    expect(palettes['charcoal-gold'].dark.secondary).toBe('#b4a497');
  });
});

describe('default is a no-op', () => {
  it('blue reproduces the preset variables, replacing only an OS-dependent primary pair', () => {
    for (const theme of PALETTED) {
      for (const [, isDark] of SCHEMES) {
        const base = generateThemeVariables(theme, isDark);
        const blue = generateThemeVariables(theme, isDark, {
          palette: palettes.blue,
        });
        if (theme.systemAccent) {
          // An explicit blue app palette replaces only the OS-dependent pair;
          // all other preset variables must still be identical.
          const colors = isDark ? theme.dark : theme.light;
          expect(blue['--smrt-color-primary']).toBe(colors.primary);
          expect(blue['--smrt-color-on-primary']).toBe(colors.onPrimary);
          base['--smrt-color-primary'] = blue['--smrt-color-primary'];
          base['--smrt-color-on-primary'] = blue['--smrt-color-on-primary'];
        }
        expect(blue, `${theme.id} ${isDark ? 'dark' : 'light'}`).toEqual(base);
      }
    }
  });

  it('glass blue containers are the exact translucent strings it always had', () => {
    expect(themes.glass.light.primaryContainer).toBe('rgba(29, 78, 216, 0.15)');
    expect(themes.glass.dark.primaryContainer).toBe(
      'rgba(120, 175, 255, 0.25)',
    );
  });

  it('happyvertical ignores a palette entirely', () => {
    const hv = themes.happyvertical;
    expect(hv.fixedPalette).toBe(true);
    for (const palette of shippedPalettes) {
      for (const [, isDark] of SCHEMES) {
        expect(generateThemePaletteVariables(hv, palette, isDark)).toEqual({});
        expect(generateThemeVariables(hv, isDark, { palette })).toEqual(
          generateThemeVariables(hv, isDark),
        );
      }
    }
    expect(read('palettes.css')).not.toContain('data-theme="happyvertical"');
  });
});

describe('each palette on each preset and scheme', () => {
  for (const palette of shippedPalettes) {
    for (const theme of PALETTED) {
      for (const [scheme, isDark] of SCHEMES) {
        it(`${palette.id} on ${theme.id} ${scheme}`, () => {
          const vars = generateThemeVariables(theme, isDark, { palette });
          const role = palette[scheme];
          for (const key of roleColorKeys) {
            const name = colorTokenName(key);
            const isContainer =
              key.endsWith('Container') && !key.startsWith('on');
            if (theme.id === 'glass' && isContainer) {
              // translucent tint of the palette's role hue, never solid
              expect(vars[name], `${key}`).toMatch(
                /^rgba\(\d+, \d+, \d+, 0\.(15|25)\)$/,
              );
              const alpha = isDark ? '0.25' : '0.15';
              expect(vars[name].endsWith(`${alpha})`)).toBe(true);
            } else {
              expect(vars[name], `${key}`).toBe(role[key]);
            }
          }
        });
      }
    }
  }

  it('glass containers tint the selected palette hue, not blue', () => {
    const v = generateThemeVariables(themes.glass, false, {
      palette: palettes.violet,
    });
    expect(v['--smrt-color-primary-container']).toBe(
      'rgba(109, 63, 212, 0.15)',
    );
    expect(v['--smrt-color-tertiary-container']).toBe(
      'rgba(15, 118, 110, 0.15)',
    );
    const d = generateThemeVariables(themes.glass, true, {
      palette: palettes.rose,
    });
    expect(d['--smrt-color-primary-container']).toBe(
      'rgba(255, 143, 163, 0.25)',
    );
  });
});

describe('no baked hues', () => {
  const channels = (hex: string) => {
    const n = Number.parseInt(hex.slice(1), 16);
    return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
  };

  for (const palette of shippedPalettes.filter((p) => p.id !== 'blue')) {
    for (const theme of PALETTED) {
      for (const [scheme, isDark] of SCHEMES) {
        it(`${palette.id} on ${theme.id} ${scheme} leaks no blue-palette colour`, () => {
          const own = new Set(Object.values(palette[scheme]));
          const roleKeySet = new Set<string>(roleColorKeys);
          // Neutral surface/outline/ink colours defined by the preset itself
          // (e.g. smrt's cool-grey onSurfaceVariant/surfaceContainerHighest)
          // are preset-owned neutrals, not leaked blue-palette role colours.
          const presetOwned = new Set(
            Object.entries(theme[scheme])
              .filter(([key]) => !roleKeySet.has(key))
              .map(([, value]) => String(value).toLowerCase()),
          );
          const blue = Object.values(palettes.blue[scheme]).filter(
            (hex) => !own.has(hex) && !presetOwned.has(hex),
          );
          const vars = generateThemeVariables(theme, isDark, { palette });
          const text = Object.values(vars).join('\n').toLowerCase();
          for (const hex of blue) {
            expect(text, `${hex} survives`).not.toContain(hex);
            expect(text, `${hex} survives as rgb`).not.toContain(channels(hex));
          }
        });
      }
    }
  }

  it('hand-authored static CSS carries no role hue literal', () => {
    const literals =
      /#(1d4ed8|78afff|dbe7ff|14233d|b7d3ff|0b2a6b|0b1a33|6b4eff|b9a8ff)\b|rgba?\(\s*(29,\s*78,\s*216|120,\s*175,\s*255)/i;
    for (const preset of ['smrt', 'material', 'studio', 'glass', 'native']) {
      const css = read(`${preset}.css`);
      const authored = css.replace(
        /\/\* generated-system-accent:start \*\/[\s\S]*?\/\* generated-system-accent:end \*\//g,
        '',
      );
      const handAuthored = authored.slice(
        authored.indexOf('@layer smrt.theme {'),
      );
      expect(handAuthored, `${preset}.css`).not.toMatch(literals);
    }
    expect(read('base.css')).not.toMatch(literals);
  });
});

describe('static palette stylesheet', () => {
  it('palettes.css is the verbatim generator output', () => {
    expect(read('palettes.css')).toBe(
      generatePalettesStylesheet(shippedPalettes),
    );
  });

  it('emits a rule per palette, scheme and preset group', () => {
    const css = read('palettes.css');
    for (const palette of shippedPalettes) {
      for (const scheme of ['light', 'dark']) {
        expect(css).toContain(
          `[data-palette="${palette.id}"][data-color-scheme="${scheme}"]`,
        );
      }
    }
    // Blue is normally a no-op; native's explicit app default replaces OS accent.
    expect(css).toContain(
      ':is(html, div)[data-palette="blue"][data-color-scheme="light"]:where([data-theme="native"])',
    );
    expect(css).not.toContain(
      ':is(html, div)[data-palette="blue"][data-color-scheme="light"]:where([data-theme="material"]',
    );
    expect(css).toContain(
      ':is(html, div)[data-palette="violet"][data-color-scheme="light"]:where',
    );
  });

  it('preset stylesheets are untouched by palettes', () => {
    for (const preset of ['smrt', 'material', 'studio', 'glass', 'native']) {
      expect(read(`${preset}.css`)).not.toContain('data-palette');
    }
  });

  it('groups glass apart from the solid-container presets', () => {
    const css = generatePaletteCSS(palettes.violet);
    expect(css).toContain(':where([data-theme="glass"])');
    expect(css).toMatch(
      /:where\(\[data-theme="material"\], \[data-theme="studio"\], \[data-theme="smrt"\], \[data-theme="native"\]\)/,
    );
    expect(css).toContain('rgba(109, 63, 212, 0.15)');
  });
});

describe('registry', () => {
  it('resolves unknown, absent and malformed ids to blue', () => {
    expect(resolvePalette(undefined).id).toBe('blue');
    expect(resolvePalette(null).id).toBe('blue');
    expect(resolvePalette('nope').id).toBe('blue');
    expect(resolvePalette('__proto__').id).toBe('blue');
    expect(isValidPalette('constructor')).toBe(false);
    expect(isValidPalette(5)).toBe(false);
    expect(() => getPalette('nope')).toThrow(/Unknown palette: nope/);
  });

  it('lists shipped palettes first with labels', () => {
    expect(getAllPalettes()).toHaveLength(7);
    expect(getPaletteOptions().slice(0, 2)).toEqual([
      { value: 'blue', label: 'Blue' },
      { value: 'violet', label: 'Violet' },
    ]);
    expect(getPaletteOptions().at(6)).toEqual({
      value: 'charcoal-gold',
      label: 'Charcoal Gold',
    });
  });

  it('registers a custom palette that starts from blue and resolves by id', () => {
    const forest = createPalette({
      id: 'forest-test',
      name: 'Forest',
      light: { primary: '#14532d' },
      dark: { primary: '#86efac', onPrimary: '#052e16' },
    });
    expect(forest.light.secondary).toBe(palettes.blue.light.secondary);
    registerPalette(forest);
    expect(isValidPalette('forest-test')).toBe(true);
    expect(resolvePalette('forest-test')).toBe(forest);
    expect(getPaletteOptions().at(-1)).toEqual({
      value: 'forest-test',
      label: 'Forest',
    });
    const vars = generateThemeVariables(themes.smrt, false, {
      palette: forest,
    });
    expect(vars['--smrt-color-primary']).toBe('#14532d');
    const css = generatePaletteCSS(forest);
    expect(css).toContain('[data-palette="forest-test"]');
    expect(css).toContain('--smrt-color-primary: #14532d;');
  });

  it('places no contrast restriction on a custom palette', () => {
    expect(() =>
      createPalette({
        id: 'unreadable',
        name: 'Unreadable',
        light: { primary: '#ffffff', onPrimary: '#fefefe' },
      }),
    ).not.toThrow();
  });

  it('refuses ids and values that could escape the stylesheet', () => {
    expect(() => createPalette({ id: 'Bad Id', name: 'x' })).toThrow(TypeError);
    expect(() => createPalette({ id: 'a"]{}', name: 'x' })).toThrow(TypeError);
    expect(() =>
      createPalette({
        id: 'evil',
        name: 'x',
        light: { primary: 'red;}</style><script>' },
      }),
    ).toThrow(TypeError);
    expect(() => registerPalette({ ...palettes.violet, id: 'violet' })).toThrow(
      /shipped palette/,
    );
    expect(() =>
      registerPalette({
        id: 'partial',
        name: 'p',
        light: { primary: '#000000' } as never,
        dark: palettes.blue.dark,
      }),
    ).toThrow(TypeError);
  });

  it('accepts colour functions and token references', () => {
    expect(() =>
      createPalette({
        id: 'functional',
        name: 'Fn',
        light: {
          primary: 'rgb(10 20 30 / 50%)',
          primaryContainer: 'color-mix(in srgb, red 20%, transparent)',
          tertiary: 'var(--brand-tertiary)',
        },
      }),
    ).not.toThrow();
  });

  it('tints a non-hex role colour with color-mix on glass', () => {
    const fn = createPalette({
      id: 'functional-glass',
      name: 'Fn',
      light: { primary: 'rgb(10 20 30)' },
    });
    const vars = generateThemeVariables(themes.glass, false, { palette: fn });
    expect(vars['--smrt-color-primary-container']).toBe(
      'color-mix(in srgb, rgb(10 20 30) 15%, transparent)',
    );
  });
});

describe('generatePaletteVariables', () => {
  it('honours a custom prefix and emits only role colours', () => {
    const vars = generatePaletteVariables(palettes.teal, true, {
      prefix: '--x',
    });
    expect(Object.keys(vars)).toHaveLength(roleColorKeys.length);
    expect(vars['--x-color-primary']).toBe(palettes.teal.dark.primary);
    expect(Object.keys(vars).every((k) => k.startsWith('--x-color-'))).toBe(
      true,
    );
  });

  it('is the only difference a palette makes to a theme', () => {
    const plain = generateThemeVariables(themes.studio, false);
    const painted = generateThemeVariables(themes.studio, false, {
      palette: palettes.orange,
    });
    const changed = Object.keys(plain).filter((k) => plain[k] !== painted[k]);
    expect(changed.every((k) => k.startsWith('--smrt-color-'))).toBe(true);
    expect(Object.keys(painted)).toEqual(Object.keys(plain));
  });

  it('ignores the palette for a theme with fixedPalette (custom brand themes too)', () => {
    const brand = { ...themes.smrt, fixedPalette: true } as Theme;
    expect(
      generateThemeVariables(brand, false, { palette: palettes.rose }),
    ).toEqual(generateThemeVariables(brand, false));
  });
});

describe('custom themes', () => {
  const brand = {
    id: 'palette-brand',
    name: 'Brand',
    light: { primary: '#445566', background: '#ffffff' },
  };

  it('take a selected palette over their own role colours', () => {
    const theme = createTheme(brand);
    const vars = generateThemeVariables(theme, false, {
      palette: palettes.teal,
    });
    expect(vars['--smrt-color-primary']).toBe(palettes.teal.light.primary);
    expect(generateThemeVariables(theme, false)['--smrt-color-primary']).toBe(
      '#445566',
    );
  });

  it('can opt out with fixedPalette, or ask for translucent containers', () => {
    const fixed = createTheme({ ...brand, fixedPalette: true });
    expect(
      generateThemeVariables(fixed, false, { palette: palettes.teal })[
        '--smrt-color-primary'
      ],
    ).toBe('#445566');
    const frosted = createTheme({
      ...brand,
      id: 'palette-frosted',
      paletteContainerAlpha: { light: 0.2, dark: 0.3 },
    });
    expect(
      generateThemeVariables(frosted, true, { palette: palettes.rose })[
        '--smrt-color-primary-container'
      ],
    ).toBe('rgba(255, 143, 163, 0.3)');
  });
});
