/**
 * Primary-as-text contrast floor, every preset (#4567).
 *
 * Ghost `Button`s, links and other quiet controls draw their text in
 * `primary` on whatever surface they sit on. WCAG 2.2 SC 1.4.3 asks 4.5:1 for
 * normal-size text, and Glass light shipped `#007aff`, which is 3.6:1 on its
 * background — "Mark read" in a NotificationBell panel was faint enough for
 * QA to measure it. This pins `primary` to the AA floor on every surface a
 * control can be read on, in every preset and scheme, and `onPrimary` to the
 * same floor on `primary` itself (filled buttons).
 *
 * `surfaceDim` is not a reading surface (it is the dimmed-page role under
 * overlays), so it is deliberately left out.
 *
 * No preset is allow-listed: every preset and scheme must reach 4.5:1.
 */

import { describe, expect, it } from 'vitest';
import { shippedPalettes } from '../palettes.js';
import { themes } from '../registry.js';
import type { ColorPalette } from '../types.js';

const TEXT_SURFACES = [
  'surface',
  'surfaceVariant',
  'surfaceContainer',
  'surfaceContainerLow',
  'surfaceContainerHigh',
  'surfaceContainerHighest',
  'surfaceContainerLowest',
  'surfaceBright',
  'background',
] as const satisfies readonly (keyof ColorPalette)[];

const AA_TEXT = 4.5;

type Rgb = [number, number, number];

function parseColor(value: string): { rgb: Rgb; alpha: number } | null {
  const hex = value.trim().match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = Number.parseInt(hex[1], 16);
    return { rgb: [(n >> 16) & 255, (n >> 8) & 255, n & 255], alpha: 1 };
  }
  // Glass's surface ladder: `color-mix(in srgb, #rrggbb N%, transparent)`.
  const mixed = value
    .trim()
    .match(
      /^color-mix\(in srgb,\s*#([0-9a-f]{6})\s+([\d.]+)%,\s*transparent\)$/i,
    );
  if (mixed) {
    const n = Number.parseInt(mixed[1], 16);
    return {
      rgb: [(n >> 16) & 255, (n >> 8) & 255, n & 255],
      alpha: Number(mixed[2]) / 100,
    };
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

describe('primary clears the 4.5:1 text floor (#4567)', () => {
  for (const theme of Object.values(themes)) {
    for (const scheme of ['light', 'dark'] as const) {
      const palette = theme[scheme];

      const key = `${theme.id} ${scheme}`;
      const floor = AA_TEXT;
      const onPrimaryFloor = AA_TEXT;

      it(`${key}: primary reads as text on every surface (floor ${floor}:1)`, () => {
        const page = flatten(palette.background, [255, 255, 255]);
        expect(
          page,
          `${theme.id} ${scheme} background must be parseable`,
        ).not.toBeNull();
        const primary = flatten(palette.primary, page as Rgb);
        expect(
          primary,
          `${theme.id} ${scheme} primary must be parseable`,
        ).not.toBeNull();

        const failures: string[] = [];
        for (const surfaceName of TEXT_SURFACES) {
          const surface = flatten(palette[surfaceName] as string, page as Rgb);
          expect(
            surface,
            `${theme.id} ${scheme} ${surfaceName} must be parseable`,
          ).not.toBeNull();
          const ratio = contrast(primary as Rgb, surface as Rgb);
          if (ratio < floor)
            failures.push(`${surfaceName} ${ratio.toFixed(2)}:1`);
        }
        expect(failures, `${key} primary below ${floor}:1`).toEqual([]);
      });

      it(`${key}: onPrimary reads as text on primary (floor ${onPrimaryFloor}:1)`, () => {
        const page = flatten(palette.background, [255, 255, 255]) as Rgb;
        const primary = flatten(palette.primary, page) as Rgb;
        const onPrimary = flatten(palette.onPrimary, primary);
        expect(onPrimary).not.toBeNull();
        expect(contrast(onPrimary as Rgb, primary)).toBeGreaterThanOrEqual(
          onPrimaryFloor,
        );
      });
    }
  }
});

/**
 * Shipped palettes (#6137). A palette's primary is read as text on every
 * surface of the presets that take palettes, and its on-primary on it, at the
 * same 4.5:1 floor. This is a quality bar on what smrt-ui ships; custom
 * palettes are not restricted at runtime. No palette is allow-listed.
 */
describe('every shipped palette clears the 4.5:1 text floor (#6137)', () => {
  const PALETTED = (
    ['smrt', 'material', 'studio', 'glass', 'native'] as const
  ).map((id) => themes[id]);
  for (const palette of shippedPalettes) {
    for (const scheme of ['light', 'dark'] as const) {
      it(`${palette.id} ${scheme}: primary reads on every surface of smrt, material, studio and glass`, () => {
        const failures: string[] = [];
        for (const theme of PALETTED) {
          const surfaces = theme[scheme];
          const page = flatten(surfaces.background, [255, 255, 255]) as Rgb;
          const primary = flatten(palette[scheme].primary, page) as Rgb;
          for (const surfaceName of TEXT_SURFACES) {
            const surface = flatten(surfaces[surfaceName] as string, page);
            expect(surface, `${theme.id} ${surfaceName}`).not.toBeNull();
            const ratio = contrast(primary, surface as Rgb);
            if (ratio < AA_TEXT)
              failures.push(`${theme.id} ${surfaceName} ${ratio.toFixed(2)}:1`);
          }
        }
        expect(
          failures,
          `${palette.id} ${scheme} primary below ${AA_TEXT}:1`,
        ).toEqual([]);
      });

      it(`${palette.id} ${scheme}: primary reads on every surface-ladder step of smrt, material, studio and glass`, () => {
        const failures: string[] = [];
        for (const theme of PALETTED) {
          const ladder = theme.surfaces?.[scheme];
          expect(ladder, `${theme.id} ${scheme} ladder`).toBeDefined();
          const page = flatten(
            ladder?.ground as string,
            [255, 255, 255],
          ) as Rgb;
          const primary = flatten(palette[scheme].primary, page) as Rgb;
          for (const step of [
            'ground',
            'panel',
            'control',
            'raised',
            'sunken',
          ] as const) {
            const surface = flatten(ladder?.[step] as string, page);
            expect(surface, `${theme.id} ${step}`).not.toBeNull();
            const ratio = contrast(primary, surface as Rgb);
            if (ratio < AA_TEXT)
              failures.push(`${theme.id} ${step} ${ratio.toFixed(2)}:1`);
          }
        }
        expect(failures, `${palette.id} ${scheme} ladder`).toEqual([]);
      });

      it(`${palette.id} ${scheme}: onPrimary reads on primary`, () => {
        const primary = flatten(
          palette[scheme].primary,
          [255, 255, 255],
        ) as Rgb;
        const onPrimary = flatten(palette[scheme].onPrimary, primary) as Rgb;
        expect(contrast(onPrimary, primary)).toBeGreaterThanOrEqual(AA_TEXT);
      });

      it(`${palette.id} ${scheme}: on-container roles read on their containers`, () => {
        for (const family of ['primary', 'tertiary'] as const) {
          const container = flatten(
            palette[scheme][`${family}Container` as const],
            [255, 255, 255],
          ) as Rgb;
          const on = flatten(
            palette[scheme][
              family === 'primary'
                ? 'onPrimaryContainer'
                : 'onTertiaryContainer'
            ],
            container,
          ) as Rgb;
          expect(
            contrast(on, container),
            `${family} container`,
          ).toBeGreaterThanOrEqual(AA_TEXT);
        }
      });
    }
  }
});
