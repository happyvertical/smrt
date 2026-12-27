/**
 * A palette's brand colour must not read as a status colour (#6137): green's
 * primary stays distinct from its success, rose's from its error (and teal's
 * from success, orange's from warning). Palettes are free-standing, so a
 * palette that needs a different status shade carries its own.
 */
import { describe, expect, it } from 'vitest';
import { palettes } from '../palettes.js';

function lab(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(lin);
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
const deltaE = (a: string, b: string) => {
  const [p, q] = [lab(a), lab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};

const MIN_DELTA_E = 25;
const PAIRS = [
  ['green', 'success'],
  ['teal', 'success'],
  ['rose', 'error'],
  ['orange', 'warning'],
  ['charcoal-gold', 'warning'],
] as const;

describe('brand colour vs its neighbouring status colour', () => {
  for (const [id, status] of PAIRS) {
    for (const scheme of ['light', 'dark'] as const) {
      it(`${id} primary is distinct from its ${status} (${scheme})`, () => {
        const palette = palettes[id];
        expect(
          deltaE(palette[scheme].primary, palette[scheme][status]),
        ).toBeGreaterThanOrEqual(MIN_DELTA_E);
      });
    }
  }
});
