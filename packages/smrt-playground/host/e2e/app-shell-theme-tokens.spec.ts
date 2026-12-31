import { existsSync, readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { accentCss, parseHexColor } from '../../../smrt-svelte/src/components/onboarding/product-accent.ts';
import { resolvePalette } from '../../../smrt-ui/src/themes/palette-registry.ts';

const read = (path: string) =>
  readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const ui = 'smrt-ui/src/';
const schemes = ['light', 'dark'] as const;

async function load(page: Page, preset: string, scheme: string, html: string, extra = '') {
  const styles = [
    read(`${ui}themes/styles/${preset}.css`),
    read(`${ui}themes/styles/base.css`),
    extra,
  ].map((content) => `<style>${content}</style>`).join('');
  await page.setContent(`<html data-theme="${preset}" data-color-scheme="${scheme}"><head>${styles}</head><body>${html}</body></html>`);
}

const computed = (page: Page, selector: string, properties: string[]) =>
  page.locator(selector).evaluate((element, names) => {
    const style = getComputedStyle(element);
    return Object.fromEntries(names.map((name) => [name, style.getPropertyValue(name)]));
  }, properties);

test('shell actions follow the product accent until the owner picks a palette', async ({ page }) => {
  for (const scheme of schemes) {
    await load(page, 'smrt', scheme, '<div class="action">Action</div><div class="expected">Primary</div>', `
      ${read(`${ui}themes/styles/palettes.css`)}
      ${accentCss({ SMRT_APP_SHELL_ACCENT: '#1a1a1a', SMRT_APP_SHELL_ACCENT_DARK: '#e6e6e6' })}
      .action { background: var(--smrt-app-shell-action, var(--smrt-color-primary)); color: var(--smrt-color-on-primary); }
      .expected { background: var(--smrt-color-primary); color: var(--smrt-color-on-primary); }`);
    const props = ['background-color', 'color'];
    const product = scheme === 'light' ? 'rgb(26, 26, 26)' : 'rgb(230, 230, 230)';
    await expect(page.locator('.action')).toHaveCSS('background-color', product);
    expect(await computed(page, '.action', props)).toEqual(await computed(page, '.expected', props));
    await page.locator('html').evaluate((root) => {
      root.setAttribute('data-palette', 'teal');
      root.setAttribute('data-palette-picked', '');
    });
    const picked = parseHexColor(resolvePalette('teal')[scheme].primary);
    if (!picked) throw new Error('Expected a hex palette primary');
    await expect(page.locator('.action')).toHaveCSS('background-color', `rgb(${picked.join(', ')})`);
    expect(await computed(page, '.action', props)).toEqual(await computed(page, '.expected', props));
    await page.locator('html').evaluate((root) => {
      root.removeAttribute('data-palette');
      root.removeAttribute('data-palette-picked');
    });
    await expect(page.locator('.action')).toHaveCSS('background-color', product);
  }
});

test('the playground ships no copied preset stylesheets', () => {
  for (const file of ['all', 'glass', 'material', 'studio']) {
    expect(existsSync(new URL(`../../../smrt-svelte/playground/static/themes/styles/${file}.css`, import.meta.url))).toBe(false);
  }
});
