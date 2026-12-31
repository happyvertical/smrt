import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

/**
 * The palette precedence order (#6137), proven in a real cascade rather than
 * a specificity calculation: the shipped smrt-ui stylesheets plus an accent
 * rule shaped exactly like the framework product accent helper (`product-accent.ts`,
 * (0,3,0)), in both source orders. No screenshots.
 *
 *   preset default < app default palette < product accent < user pick
 */
const styles = (name: string) =>
  readFileSync(
    fileURLToPath(
      new URL(`../../../smrt-ui/src/themes/styles/${name}.css`, import.meta.url),
    ),
    'utf8',
  );
const CSS = {
  smrt: styles('smrt'),
  glass: styles('glass'),
  happyvertical: styles('happyvertical'),
  palettes: styles('palettes'),
};
const ACCENT = '#ff00ff';
const accent = (scheme: string) =>
  `[data-theme][data-color-scheme='${scheme}']:not([data-forced-colors]),` +
  `:root[data-color-scheme='${scheme}']:not([data-theme]){--smrt-color-primary:${ACCENT}}`;

type Case = {
  html: string;
  wrapper: string;
  wrapperStyle?: string;
};

async function resolve(
  page: import('@playwright/test').Page,
  order: 'accent-last' | 'accent-first',
  c: Case,
) {
  const sheets = `<style>${CSS.smrt}${CSS.glass}${CSS.happyvertical}</style>`;
  const pal = `<style>${CSS.palettes}</style>`;
  const acc = `<style>${accent('light')}</style>`;
  const head = order === 'accent-last' ? sheets + pal + acc : sheets + acc + pal;
  await page.setContent(
    `<!doctype html><html ${c.html}><head>${head}</head><body>` +
      `<div id="w" class="smrt-theme-provider__root" ${c.wrapper} style="${c.wrapperStyle ?? ''}"></div>` +
      `</body></html>`,
  );
  return page.evaluate(() => {
    const read = (el: Element, name: string) =>
      getComputedStyle(el).getPropertyValue(name).trim();
    const w = document.getElementById('w') as HTMLElement;
    return {
      html: read(document.documentElement, '--smrt-color-primary'),
      wrapper: read(w, '--smrt-color-primary'),
      tertiary: read(w, '--smrt-color-tertiary'),
      container: read(w, '--smrt-color-primary-container'),
    };
  });
}

const SMRT = 'data-theme="smrt" data-color-scheme="light"';
const GLASS = 'data-theme="glass" data-color-scheme="light"';

for (const order of ['accent-last', 'accent-first'] as const) {
  test.describe(`source order ${order}`, () => {
    test('the preset alone is blue; an app default palette loses to the accent', async ({
      page,
    }) => {
      const none = await resolve(page, order, { html: SMRT, wrapper: SMRT });
      expect(none.wrapper).toBe(ACCENT); // accent over the preset
      const def = await resolve(page, order, {
        html: `${SMRT} data-palette="violet"`,
        wrapper: `${SMRT} data-palette="violet"`,
      });
      expect(def.wrapper).toBe(ACCENT); // app default < accent
      // ...but the default palette still colours what the accent does not set
      expect(def.tertiary).toBe('#0f766e');
      expect(def.container).toBe('#e6dbff');
    });

    test('the user pick beats the accent, an explicit blue pick included', async ({
      page,
    }) => {
      const picked = await resolve(page, order, {
        html: `${SMRT} data-palette="violet" data-palette-picked`,
        wrapper: `${SMRT} data-palette="violet" data-palette-picked`,
      });
      expect(picked.html).toBe('#6d3fd4');
      expect(picked.wrapper).toBe('#6d3fd4');
      const blue = await resolve(page, order, {
        html: `${SMRT} data-palette="blue" data-palette-picked`,
        wrapper: `${SMRT} data-palette="blue" data-palette-picked`,
      });
      expect(blue.wrapper).toBe('#1d4ed8');
    });

    test('before hydration a stored pick on <html> beats an inline primaryColor on the wrapper', async ({
      page,
    }) => {
      const pre = await resolve(page, order, {
        html: `${SMRT} data-palette="violet" data-palette-picked`,
        wrapper: SMRT,
        wrapperStyle: '--smrt-color-primary:#00ff00',
      });
      expect(pre.wrapper).toBe('#6d3fd4');
    });

    test("a nested provider's own pick beats the host's", async ({ page }) => {
      const nested = await resolve(page, order, {
        html: `${SMRT} data-palette="violet" data-palette-picked`,
        wrapper: `${SMRT} data-palette="rose" data-palette-picked`,
      });
      expect(nested.wrapper).toBe('#be123c');
    });

    test('glass keeps translucent containers in any palette', async ({
      page,
    }) => {
      const glass = await resolve(page, order, {
        html: `${GLASS} data-palette="rose"`,
        wrapper: `${GLASS} data-palette="rose"`,
      });
      expect(glass.container.replace(/\s/g, '')).toBe('rgba(190,18,60,0.15)');
    });

    test('happyvertical ignores a palette attribute', async ({ page }) => {
      const hv = await resolve(page, order, {
        html: 'data-theme="happyvertical" data-color-scheme="light" data-palette="rose" data-palette-picked',
        wrapper:
          'data-theme="happyvertical" data-color-scheme="light" data-palette="rose" data-palette-picked',
      });
      expect(hv.container).not.toMatch(/190,\s*18,\s*60/);
      expect(hv.wrapper).not.toBe('#be123c');
    });
  });
}
