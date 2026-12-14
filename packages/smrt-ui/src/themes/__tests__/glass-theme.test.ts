import { describe, expect, it } from 'vitest';
import { generateThemeVariables } from '../css-generator.js';
import { glassTheme } from '../glass/index.js';

describe('Glass desktop surfaces (#6246)', () => {
  const light = generateThemeVariables(glassTheme, false);
  const dark = generateThemeVariables(glassTheme, true);

  it('uses stronger, wider palette tints on the dark ground', () => {
    const groundStops = (value: string) =>
      Array.from(
        value.matchAll(
          /color-mix\(in srgb, var\(--smrt-color-(primary|tertiary)\) (\d+)%, transparent\), transparent (\d+)%/g,
        ),
        ([, role, alpha, extent]) => ({
          role,
          alpha: Number(alpha),
          extent: Number(extent),
        }),
      );

    const lightStops = groundStops(light['--smrt-ground-image']);
    const darkStops = groundStops(dark['--smrt-ground-image']);
    for (const stops of [lightStops, darkStops]) {
      expect(stops.map(({ role }) => role)).toEqual(['primary', 'tertiary']);
    }
    for (const [index, stop] of darkStops.entries()) {
      expect(stop.alpha).toBeGreaterThan(lightStops[index].alpha * 2);
      expect(stop.extent).toBeGreaterThan(lightStops[index].extent);
    }
  });

  it('uses a translucent white input fill in light mode and a quieter edge in dark mode', () => {
    expect(light['--smrt-surface-control']).toMatch(
      /^color-mix\(in srgb, #ffffff [1-9]\d?%, transparent\)$/,
    );
    expect(dark['--smrt-hairline-strong-color']).toMatch(
      /^color-mix\(in srgb, var\(--smrt-color-on-surface\) (?:[1-4]\d|50)%, transparent\)$/,
    );
  });
});
