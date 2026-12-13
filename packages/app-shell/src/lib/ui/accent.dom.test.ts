// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { accentCss } from './accent.ts';

// With a product accent configured, a user's palette pick must win: every
// accent rule has to stop matching once `data-palette-picked` is on the root.
const selectorsOf = (css: string) =>
  css
    .split('\n')
    .flatMap((rule) => rule.slice(0, rule.indexOf('{')).split(','));

afterEach(() => {
  const root = document.documentElement;
  for (const a of ['data-theme', 'data-color-scheme', 'data-palette-picked'])
    root.removeAttribute(a);
  document.body.replaceChildren();
});

describe('product accent versus a user palette pick', () => {
  for (const scheme of ['light', 'dark'] as const) {
    it(`applies in ${scheme} until a palette is picked, then yields`, () => {
      const css = accentCss({
        SMRT_APP_SHELL_ACCENT: '#0b6a5a',
        SMRT_APP_SHELL_ACCENT_DARK: '#5fd0bb',
      });
      const root = document.documentElement;
      root.setAttribute('data-theme', 'smrt');
      root.setAttribute('data-color-scheme', scheme);
      const nav = document.createElement('nav');
      nav.className = 'smrt-tenant-nav';
      document.body.append(nav);
      const selectors = selectorsOf(css).filter((s) =>
        s.includes(`'${scheme}'`),
      );
      expect(selectors.length).toBeGreaterThan(0);
      const hits = () =>
        selectors.filter((s) =>
          (s.includes('.smrt-tenant-nav') ? nav : root).matches(s),
        );
      expect(hits().length).toBeGreaterThan(0);
      root.setAttribute('data-palette-picked', '');
      expect(hits()).toEqual([]);
    });
  }
});
