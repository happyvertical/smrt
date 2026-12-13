import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  accentCss,
  accentSwatch,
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

  it('writes the primary colour and the selected-item fill only: no surface, text or border token', () => {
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
        '--smrt-app-shell-action',
        '--smrt-app-shell-accent-container',
        '--smrt-app-shell-on-accent-container',
        '--smrt-color-secondary-container',
        '--smrt-color-on-secondary-container',
        '--smrt-color-primary-container',
        '--smrt-color-on-primary-container',
      ]),
    );
  });

  it('outranks the preset on every element the preset themes (#6123)', () => {
    const css = accentCss({ SMRT_APP_SHELL_ACCENT: '#0b6a5a' });
    for (const scheme of ['light', 'dark']) {
      // The preset is `[data-theme="smrt"][data-color-scheme="..."]` (two
      // attribute selectors), matched by <html> and by the ThemeProvider's
      // own element. One more than that, so stylesheet order cannot decide.
      expect(css).toContain(
        `[data-theme][data-color-scheme='${scheme}']:not([data-forced-colors]):not([data-palette-picked]),`,
      );
      expect(css).not.toContain(
        `\n:root[data-color-scheme='${scheme}']{--smrt-color-primary`,
      );
    }
  });

  it('keeps every container except the selected nav item neutral', () => {
    const css = accentCss({ SMRT_APP_SHELL_ACCENT: '#0b6a5a' });
    const rules = css.split('\n');
    // root rules: the container pair points at neutral shell tokens
    for (const rule of rules.filter((r) =>
      r.includes('{--smrt-color-primary:'),
    )) {
      expect(rule).toContain(
        '--smrt-color-primary-container:var(--smrt-color-surface-container-high)',
      );
      expect(rule).toContain(
        '--smrt-color-on-primary-container:var(--smrt-color-on-surface)',
      );
    }
    // the accent fill is applied to the navigation alone
    const scoped = rules.filter((r) => r.includes('.smrt-tenant-nav{'));
    expect(scoped).toHaveLength(2);
    for (const rule of scoped) {
      expect(rule).toContain(
        '--smrt-color-secondary-container:var(--smrt-app-shell-accent-container)',
      );
      expect(rule).toContain(
        '--smrt-color-on-secondary-container:var(--smrt-app-shell-on-accent-container)',
      );
    }
    for (const rule of rules.filter((r) => !r.includes('.smrt-tenant-nav{'))) {
      expect(rule).not.toMatch(/--smrt-color-(?:on-)?secondary-container:/);
    }
  });

  it("yields to a user's palette pick: no accent rule matches once data-palette-picked is set", () => {
    const css = accentCss({
      SMRT_APP_SHELL_ACCENT: '#0b6a5a',
      SMRT_APP_SHELL_ACCENT_DARK: '#5fd0bb',
    });
    const rules = css.split('\n');
    expect(rules).toHaveLength(4);
    for (const rule of rules) {
      const selectors = rule.slice(0, rule.indexOf('{')).split(',');
      for (const selector of selectors)
        expect(selector).toContain(':not([data-palette-picked])');
    }
  });

  it('never lets input text reach the CSS', () => {
    expect(accentCss({ SMRT_APP_SHELL_ACCENT: '#fff;}</style><script>' })).toBe(
      '',
    );
  });

  it('is empty without config', () => {
    expect(accentCss({})).toBe('');
  });
});

describe('default action colour', () => {
  const css = readFileSync(
    new URL('./ui.css', import.meta.url),
    'utf8',
  ).replace(/\/\*[\s\S]*?\*\//g, '');
  const declared = [
    ...css.matchAll(/([^{}]+)\{[^{}]*--smrt-app-shell-action:\s*([^;}]+)/g),
  ].map(([, selector, value]) => ({
    selector: selector.trim().replace(/\s+/g, ' '),
    value: value.trim(),
  }));

  it('is the theme primary in both schemes, never a fixed shade', () => {
    expect(declared).toEqual([
      {
        selector: ':root, [data-color-scheme]',
        value: 'var(--smrt-color-primary)',
      },
    ]);
    expect(css).not.toMatch(/--smrt-app-shell-action:\s*#/);
  });
});

describe('monochrome product accent', () => {
  const env = {
    SMRT_APP_SHELL_ACCENT: '#1a1a1a',
    SMRT_APP_SHELL_ACCENT_DARK: '#e6e6e6',
  };

  it('keeps the text on its buttons and selected fill readable in both modes', () => {
    const { light, dark } = productAccent(
      env.SMRT_APP_SHELL_ACCENT,
      env.SMRT_APP_SHELL_ACCENT_DARK,
    );
    if (!light || !dark) throw new Error('expected both modes');
    expect([light.primary, dark.primary]).toEqual(['#1a1a1a', '#e6e6e6']);
    for (const t of [light, dark]) {
      expect(
        contrastRatio(rgb(t.primary), rgb(t.onPrimary)),
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(rgb(t.container), rgb(t.onContainer)),
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('the colour row draws it per mode; no accent means no swatch', () => {
    expect(accentSwatch(env)).toEqual({ light: '#1a1a1a', dark: '#e6e6e6' });
    expect(accentSwatch({})).toBeNull();
    expect(accentSwatch({ SMRT_APP_SHELL_ACCENT: 'red' })).toBeNull();
  });
});
