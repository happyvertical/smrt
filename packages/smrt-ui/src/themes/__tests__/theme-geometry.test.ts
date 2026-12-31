/**
 * `Theme.geometry` (#6634): regular-density nav item, table cell and card
 * geometry, overridden by compact and touch density on both delivery paths.
 */
import { render } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import { createTheme, registerTheme } from '../create-theme';
import {
  generateCompactDensityCSS,
  generateThemeCSS,
  generateThemeVariables,
} from '../css-generator';
import ThemeProvider from '../ThemeProvider.svelte';

const tokens = [
  '--smrt-nav-item-size',
  '--smrt-table-cell-padding-block',
  '--smrt-card-padding-scale',
] as const;
const defaults = ['2.25rem', 'var(--smrt-spacing-3)', '1'];
const compact = ['1.75rem', '0.375rem', '0.75'];
const custom = ['2rem', '0.5rem', '0.9'];

const base = {
  id: 'geometry-test',
  name: 'Geometry',
  light: { primary: '#336699', background: '#ffffff' },
};
const plain = createTheme(base);
const sized = createTheme({
  ...base,
  geometry: {
    navItemSize: '2rem',
    tableCellPaddingBlock: '0.5rem',
    cardPaddingScale: '0.9',
  },
});

const pick = (variables: Record<string, string>) =>
  tokens.map((token) => variables[token]);

/** The last value each token gets from the rules matching a density. */
function cascade(css: string, density?: string): (string | undefined)[] {
  const values: Record<string, string> = {};
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const only = selector.match(/data-density="(\w+)"/)?.[1];
    if (only && only !== density) continue;
    for (const [, name, value] of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
      values[name] = value;
    }
  }
  return tokens.map((token) => values[token]);
}

const stylesheet = (theme: typeof plain) =>
  `${generateThemeCSS(theme, false)}\n${generateCompactDensityCSS(theme)}`;

describe('theme geometry', () => {
  it('exports the density rules from the public themes entry', async () => {
    const entry = await import('../index');
    expect(entry.generateCompactDensityCSS).toBe(generateCompactDensityCSS);
  });

  it('leaves a theme without it unchanged', () => {
    expect(plain).not.toHaveProperty('geometry');
    expect(pick(generateThemeVariables(plain, false))).toEqual(defaults);
    expect(generateCompactDensityCSS(plain)).not.toContain('touch');
  });

  it.each([
    [undefined, custom],
    ['comfortable', custom],
    ['compact', compact],
    ['touch', defaults],
  ] as const)('resolves %s density inline and in CSS', (density, expected) => {
    expect(pick(generateThemeVariables(sized, false, { density }))).toEqual(
      expected,
    );
    expect(cascade(stylesheet(sized), density)).toEqual(expected);
  });

  it.each([
    ['comfortable', custom],
    ['compact', compact],
    ['touch', defaults],
  ] as const)('writes %s density on a mounted ThemeProvider', (density, expected) => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
    registerTheme(sized);
    const view = render(ThemeProvider, {
      props: {
        preset: sized.id,
        density,
        persist: false,
        children: createRawSnippet(() => ({ render: () => '<p>Body</p>' })),
      },
    });
    const root = view.container.querySelector<HTMLElement>(
      '[data-smrt-component="ThemeProvider"]',
    )!;
    expect(tokens.map((token) => root.style.getPropertyValue(token))).toEqual(
      expected,
    );
    view.unmount();
    vi.unstubAllGlobals();
  });

  it('changes only the fields the theme sets', () => {
    const navOnly = createTheme({ ...base, geometry: { navItemSize: '2rem' } });
    expect(pick(generateThemeVariables(navOnly, false))).toEqual([
      '2rem',
      ...defaults.slice(1),
    ]);
    const css = generateCompactDensityCSS(navOnly);
    expect(css.slice(css.indexOf('"touch"'))).toBe(
      '"touch"] {\n  --smrt-nav-item-size: 2.25rem;\n}',
    );
  });
});
