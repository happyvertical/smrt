/**
 * Control-boundary contrast floor, every preset (#2322).
 *
 * WCAG 2.2 SC 1.4.11 requires the visual boundary that identifies a UI
 * component to clear 3:1 against its adjacent background. Preserve the
 * palette outline contract for every preset. Glass and Native also verify the
 * actual `--smrt-hairline-strong` drawn by the form primitives, including alpha
 * mixes and aliases, across the semantic surfaces they use.
 *
 * `outlineVariant` is deliberately NOT held to this floor. It is the quiet
 * hairline for dividers, panel edges, and readout rows; raising it would erase
 * the distinction the two tokens exist to draw.
 */

import { describe, expect, it } from 'vitest';
import { generateThemeVariables } from '../css-generator.js';
import { themes } from '../registry.js';
import type { ColorPalette } from '../types.js';

/** Every surface role a control can be placed on. */
const SURFACES = [
  'surface',
  'surfaceVariant',
  'surfaceContainer',
  'surfaceContainerLow',
  'surfaceContainerHigh',
  'surfaceContainerHighest',
  'surfaceContainerLowest',
  'surfaceDim',
  'surfaceBright',
  'background',
] as const satisfies readonly (keyof ColorPalette)[];

type Rgb = [number, number, number];

/**
 * Parse `#rrggbb` or `rgba(r, g, b, a)` into a straight-alpha colour.
 *
 * The glass preset expresses its surfaces and outlines as `rgba(...)`, so a
 * hex-only parser silently skips exactly the preset whose translucency makes
 * contrast hardest to reason about — which is how glass sat at 1.42:1 unnoticed.
 */
function parseColor(value: string): { rgb: Rgb; alpha: number } | null {
  const hex = value.trim().match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = Number.parseInt(hex[1], 16);
    return { rgb: [(n >> 16) & 255, (n >> 8) & 255, n & 255], alpha: 1 };
  }
  const rgba = value
    .trim()
    .match(
      /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)$/i,
    );
  if (rgba) {
    return {
      rgb: [Number(rgba[1]), Number(rgba[2]), Number(rgba[3])],
      alpha: rgba[4] === undefined ? 1 : Number(rgba[4]),
    };
  }
  return null;
}

/** Resolve the concrete token inputs rather than assuming the palette role. */
function resolve(
  value: string,
  variables: Record<string, string>,
  depth = 0,
): string {
  if (depth > 20) throw new Error(`Cyclic token: ${value}`);
  const expanded = value.replace(/var\((--[\w-]+)\)/g, (_, token: string) => {
    if (!(token in variables)) throw new Error(`Missing token: ${token}`);
    return resolve(variables[token], variables, depth + 1);
  });
  const mix = expanded.match(
    /^color-mix\(in srgb, (.+) ([\d.]+)%, transparent\)$/,
  );
  if (!mix) return expanded;
  const color = parseColor(mix[1]);
  if (!color) throw new Error(`Unparseable mix: ${expanded}`);
  return `rgba(${color.rgb.join(', ')}, ${(color.alpha * Number(mix[2])) / 100})`;
}

/** Composite `value` over an opaque backdrop, resolving any alpha. */
function flatten(value: string, backdrop: Rgb): Rgb | null {
  const parsed = parseColor(value);
  if (!parsed) return null;
  const { rgb, alpha } = parsed;
  return rgb.map((c, i) =>
    Math.round(c * alpha + backdrop[i] * (1 - alpha)),
  ) as Rgb;
}

function relativeLuminance([r, g, b]: Rgb): number {
  const [rr, gg, bb] = [r, g, b].map((n) => {
    const s = n / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * rr + 0.7152 * gg + 0.0722 * bb;
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort(
    (x, y) => y - x,
  );
  return (hi + 0.05) / (lo + 0.05);
}

describe('control boundaries clear the 3:1 non-text floor (#2322)', () => {
  for (const theme of Object.values(themes)) {
    for (const scheme of ['light', 'dark'] as const) {
      const palette = theme[scheme];
      const variables = generateThemeVariables(theme, scheme === 'dark');
      const boundaries: [string, string][] = [['outline', palette.outline]];
      if (theme.id === 'glass' || theme.id === 'native') {
        const border = resolve(variables['--smrt-hairline-strong'], variables);
        boundaries.push(['hairline-strong', border.replace(/^1px solid /, '')]);
      }

      it.each(
        boundaries,
      )(`${theme.id} ${scheme}: %s is boundary-strength`, (name, boundary) => {
        // Translucent surfaces resolve against the scheme's own background,
        // which is the only backdrop the theme can promise.
        const page = flatten(palette.background, [255, 255, 255]);
        expect(
          page,
          `${theme.id} ${scheme} background must be parseable`,
        ).not.toBeNull();

        const failures: string[] = [];
        const surfaceInputs: [string, string][] = SURFACES.map((name) => [
          name,
          palette[name] as string,
        ]);
        if (name === 'hairline-strong') {
          for (const role of [
            'ground',
            'panel',
            'control',
            'raised',
            'sunken',
            'control-opaque',
          ]) {
            const token = `--smrt-surface-${role}`;
            surfaceInputs.push([token, resolve(variables[token], variables)]);
          }
        }
        for (const [surfaceName, fill] of surfaceInputs) {
          // Assert each parse BEFORE it is used as the next one's backdrop.
          // Folding these together would let an unparseable surface reach
          // `flatten` as a null backdrop, and the test would die on a
          // TypeError instead of naming the token that could not be read.
          const surface = flatten(fill, page as Rgb);
          expect(
            surface,
            `${theme.id} ${scheme} ${surfaceName} must be parseable`,
          ).not.toBeNull();

          const outline = flatten(boundary, surface as Rgb);
          expect(
            outline,
            `${theme.id} ${scheme} ${name} must be parseable`,
          ).not.toBeNull();

          const ratio = contrast(outline as Rgb, surface as Rgb);
          if (ratio < 3) failures.push(`${surfaceName} ${ratio.toFixed(2)}:1`);
        }

        expect(failures, `${theme.id} ${scheme} ${name} below 3:1`).toEqual([]);
      });
    }
  }

  it('keeps outline and outlineVariant as distinct roles', () => {
    // If a preset ever "fixes" its bezel by setting it equal to the boundary,
    // dividers become as loud as control edges and the two-token system
    // collapses. The hairline is allowed to be quiet — it just may not BE the
    // boundary token.
    for (const theme of Object.values(themes)) {
      for (const scheme of ['light', 'dark'] as const) {
        expect(
          theme[scheme].outlineVariant,
          `${theme.id} ${scheme} outlineVariant must stay distinct from outline`,
        ).not.toBe(theme[scheme].outline);
      }
    }
  });
});

// Token values are public styling API; these protect opt-in defaults and the
// opaque branch used when effects are unavailable or transparency is reduced.
describe('neutral surface effect contracts (#6143)', () => {
  for (const theme of Object.values(themes)) {
    for (const isDark of [false, true]) {
      it(`${theme.id} ${isDark ? 'dark' : 'light'} supplies opaque fallback fills`, () => {
        const variables = generateThemeVariables(theme, isDark);
        for (const name of [
          'panel-opaque-fill',
          'floating-opaque-fill',
          'surface-control-opaque',
        ]) {
          const color = parseColor(
            resolve(variables[`--smrt-${name}`], variables),
          );
          expect(color, name).not.toBeNull();
          expect(color?.alpha, name).toBe(1);
        }
        expect(variables['--smrt-backdrop-filter-disabled']).toBe('none');
        expect(variables['--smrt-glass-border']).toBe('var(--smrt-glass-edge)');
        expect(variables['--smrt-color-glass-border']).toBe(
          'var(--smrt-glass-edge)',
        );
      });
    }
  }

  it('preserves role-specific geometry and ground for opaque presets', () => {
    for (const theme of Object.values(themes).filter(
      (theme) => !theme.glass || theme.glass.blur === '0px',
    )) {
      for (const isDark of [false, true]) {
        const variables = generateThemeVariables(theme, isDark);
        expect(variables['--smrt-ground-image']).toBe('none');
        expect(variables['--smrt-window-ground-fill']).toBe(
          'var(--smrt-surface-ground)',
        );
        expect(variables['--smrt-chrome-radius']).toBe('0');
        expect(variables['--smrt-panel-radius']).toBe('initial');
        expect(variables['--smrt-floating-radius']).toBe('initial');
        expect(variables['--smrt-fallback-panel-fill']).toBe('initial');
        expect(variables['--smrt-fallback-floating-fill']).toBe('initial');
      }
    }
  });

  it('selects effects by capability rather than preset id', () => {
    const variables = generateThemeVariables(
      { ...themes.glass, id: 'material' },
      false,
    );
    expect(variables['--smrt-ground-image']).toContain('radial-gradient');
    expect(variables['--smrt-window-ground-fill']).toBe('transparent');
    expect(variables['--smrt-panel-backdrop-filter']).toContain('blur(');
    expect(variables['--smrt-chrome-sidebar-backdrop-filter']).toContain(
      'blur(',
    );
    expect(variables['--smrt-fallback-panel-fill']).toBe(
      'var(--smrt-panel-opaque-fill)',
    );
  });
});
