/**
 * smrt, material, studio and glass share ONE role-color set (#6134);
 * happyvertical is a brand theme and keeps its own.
 */

import { describe, expect, it } from 'vitest';
import { themes } from '../registry.js';
import { roleColorPresets, roleColors } from '../role-colors.js';
import type { ColorPalette } from '../types.js';

const keys = Object.keys(roleColors.light) as (keyof ColorPalette)[];

describe('shared role colors', () => {
  it('covers the seven families plus inversePrimary, in both schemes', () => {
    expect(keys).toHaveLength(29);
    expect(Object.keys(roleColors.dark)).toEqual(keys);
  });

  for (const scheme of ['light', 'dark'] as const) {
    it(`smrt, material, studio and glass have identical ${scheme} role colors`, () => {
      for (const id of roleColorPresets) {
        const palette = themes[id][scheme];
        for (const key of keys) {
          expect(palette[key], `${id} ${scheme} ${key}`).toBe(
            roleColors[scheme][key as keyof typeof roleColors.light],
          );
        }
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
