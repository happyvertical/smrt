/**
 * smrt, material, studio and glass share ONE role-color set (#6134);
 * happyvertical is a brand theme and keeps its own.
 */

import { describe, expect, it } from 'vitest';
import { themes } from '../registry.js';
import { roleColorPresets, roleColors } from '../role-colors.js';
import type { ColorPalette } from '../types.js';

const keys = Object.keys(roleColors.light) as (keyof ColorPalette)[];
// Glass keeps translucent tinted containers (a glass-only override).
const GLASS_CONTAINERS = [
  'primaryContainer',
  'secondaryContainer',
  'tertiaryContainer',
  'infoContainer',
  'errorContainer',
  'warningContainer',
  'successContainer',
];

describe('shared role colors', () => {
  it('covers the seven families plus inversePrimary, in both schemes', () => {
    expect(keys).toHaveLength(29);
    expect(Object.keys(roleColors.dark)).toEqual(keys);
  });

  for (const scheme of ['light', 'dark'] as const) {
    it(`smrt, material, studio and glass have identical ${scheme} role colors, except glass's translucent containers`, () => {
      for (const id of roleColorPresets) {
        const palette = themes[id][scheme];
        for (const key of keys) {
          if (id === 'glass' && GLASS_CONTAINERS.includes(key)) continue;
          expect(palette[key], `${id} ${scheme} ${key}`).toBe(
            roleColors[scheme][key as keyof typeof roleColors.light],
          );
        }
      }
    });

    it(`glass containers are translucent tints of the shared ${scheme} hues`, () => {
      const palette = themes.glass[scheme];
      for (const key of GLASS_CONTAINERS) {
        expect(palette[key as keyof ColorPalette], key).toMatch(/^rgba\(/);
      }
    });

    it(`happyvertical does not share the ${scheme} role colors`, () => {
      const palette = themes.happyvertical[scheme];
      const shared = keys.filter(
        (key) =>
          palette[key] ===
          roleColors[scheme][key as keyof typeof roleColors.light],
      );
      expect(palette.primary).not.toBe(roleColors[scheme].primary);
      expect(shared.length).toBeLessThan(keys.length / 2);
    });
  }
});
