import { describe, expect, it } from 'vitest';
import {
  accentCss,
  contrastRatio,
  parseHexColor,
  productAccent,
} from './accent.ts';

const rgb = (hex: string) => parseHexColor(hex) as [number, number, number];

describe('product accent', () => {
  it('parses only hex colours', () => {
    expect(parseHexColor('#0b6a5a')).toEqual([11, 106, 90]);
    expect(parseHexColor('#FFF')).toEqual([255, 255, 255]);
    for (const bad of ['red', 'rgb(0,0,0)', '#12', '#12345', '', null, 7])
      expect(parseHexColor(bad)).toBeNull();
  });

  it('passes WCAG AA text contrast on the shell surfaces in both modes', () => {
    const { light, dark } = productAccent('#0b6a5a', '#6fd9be');
    if (!light || !dark) throw new Error('expected both modes');
    for (const surface of ['#ffffff', '#edeff2'])
      expect(
        contrastRatio(rgb(light.primary), rgb(surface)),
      ).toBeGreaterThanOrEqual(4.5);
    for (const surface of ['#121417', '#1f242b'])
      expect(
        contrastRatio(rgb(dark.primary), rgb(surface)),
      ).toBeGreaterThanOrEqual(4.5);
    // button text and the selected-item text read on their fills
    for (const t of [light, dark]) {
      expect(
        contrastRatio(rgb(t.primary), rgb(t.onPrimary)),
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(rgb(t.container), rgb(t.onContainer)),
      ).toBeGreaterThanOrEqual(4.5);
    }
    expect(dark.primary).toBe('#6fd9be');
  });

  it('derives a readable dark shade when no dark colour is given', () => {
    const { dark } = productAccent('#0b6a5a');
    if (!dark) throw new Error('expected dark');
    expect(
      contrastRatio(rgb(dark.primary), rgb('#1f242b')),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it('ignores a dark colour that is too dark and a light colour that is too light', () => {
    const { light, dark } = productAccent('#ffee00', '#001a14');
    expect(light).toBeNull();
    expect(
      dark && contrastRatio(rgb(dark.primary), rgb('#1f242b')),
    ).toBeGreaterThanOrEqual(4.5);
    expect(productAccent('nope')).toEqual({ light: null, dark: null });
    expect(productAccent(undefined)).toEqual({ light: null, dark: null });
  });

  it('writes the primary family only: no surface, text or border token', () => {
    const css = accentCss({
      SMRT_APP_SHELL_ACCENT: '#0b6a5a',
      SMRT_APP_SHELL_ACCENT_DARK: '#6fd9be',
    });
    expect(css).toContain(":root[data-color-scheme='light']");
    expect(css).toContain(":root[data-color-scheme='dark']");
    const names = [...css.matchAll(/(--[a-z-]+):/g)].map((m) => m[1]);
    expect(new Set(names)).toEqual(
      new Set([
        '--smrt-color-primary',
        '--smrt-color-on-primary',
        '--smrt-color-primary-container',
        '--smrt-color-on-primary-container',
        '--smrt-app-shell-action',
      ]),
    );
    // validated hex only: nothing from the input reaches the CSS verbatim
    expect(accentCss({ SMRT_APP_SHELL_ACCENT: '#fff;}</style><script>' })).toBe(
      '',
    );
  });

  it('is empty without config', () => {
    expect(accentCss({})).toBe('');
  });
});
