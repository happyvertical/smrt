import { existsSync, readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { accentCss, parseHexColor } from '../../../app-shell/src/lib/ui/accent.ts';
import { resolvePalette } from '../../../smrt-ui/src/themes/palette-registry.ts';

const read = (path: string) =>
  readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const app = 'app-shell/src/';
const ui = 'smrt-ui/src/';
const presets = ['smrt', 'material', 'glass', 'studio', 'happyvertical', 'native'];
const schemes = ['light', 'dark'] as const;
const style = (path: string) =>
  read(path).match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1]
    ?.replace(/:global\(([^()]*)\)/g, '$1') ?? '';

async function load(page: Page, preset: string, scheme: string, html: string, extra = '') {
  const styles = [
    read(`${ui}themes/styles/${preset}.css`),
    read(`${ui}themes/styles/base.css`),
    read(`${app}lib/ui/ui.css`),
    extra,
  ].map((content) => `<style>${content}</style>`).join('');
  await page.setContent(`<html data-theme="${preset}" data-color-scheme="${scheme}"><head>${styles}</head><body>${html}</body></html>`);
}

const computed = (page: Page, selector: string, properties: string[]) =>
  page.locator(selector).evaluate((element, names) => {
    const style = getComputedStyle(element);
    return Object.fromEntries(names.map((name) => [name, style.getPropertyValue(name)]));
  }, properties);

for (const preset of presets) {
  for (const scheme of schemes) {
    test(`${preset}/${scheme} shell panels follow the Card tokens`, async ({ page }) => {
      await load(page, preset, scheme, `
        <div class="smrt-card__root smrt-card__default">Card</div>
        <div class="smrt-app-shell__card">Shell card</div>
        <a class="smrt-app-shell__tile">Tile</a>
        <div class="smrt-app-shell__tablewrap">Table</div>`, style(`${ui}components/ui/Card.svelte`));
      const properties = ['background-color', 'border-top', 'border-radius', 'box-shadow', 'backdrop-filter'];
      const expected = await computed(page, '.smrt-card__root', properties);
      for (const name of ['card', 'tile', 'tablewrap']) {
        expect(await computed(page, `.smrt-app-shell__${name}`, properties)).toEqual(expected);
      }
    });

    test(`${preset}/${scheme} shell actions use the primary pair`, async ({ page }) => {
      await load(page, preset, scheme, `
        <div class="expected">Expected</div><div class="action">Count</div>
        <div class="smrt-change-card__root"><button class="primary">Apply</button></div>
        <div class="smrt-changes__actions"><button class="primary">Apply</button></div>`, `
        ${style(`${app}lib/components/ChangeCard.svelte`)}
        ${style(`${app}routes/changes/+page.svelte`)}
        .primary, .expected { background: var(--smrt-color-primary); color: var(--smrt-color-on-primary); }
        .action { background: var(--smrt-app-shell-action); color: var(--smrt-color-on-primary); }`);
      const properties = ['background-color', 'color'];
      const expected = await computed(page, '.expected', properties);
      expect(expected['background-color']).not.toBe('rgba(0, 0, 0, 0)');
      for (const selector of ['.action', '.smrt-change-card__root button', '.smrt-changes__actions button']) {
        expect(await computed(page, selector, properties)).toEqual(expected);
      }
    });
  }
}

test('shell controls follow the focus, disabled, typography and hover tokens', async ({ page }) => {
  await load(page, 'smrt', 'light', `
    <button class="smrt-app-shell__btn smrt-app-shell__btn-primary">Focus</button>
    <button disabled class="smrt-app-shell__btn smrt-app-shell__btn-small">Disabled</button>`, `
    html[data-theme][data-color-scheme] { --smrt-focus-ring-width: 5px; --smrt-focus-ring-offset: 3px;
      --smrt-focus-ring-color: rgb(1, 2, 3); --smrt-state-disabled: 0.23;
      --smrt-state-hover: 0.5; --smrt-color-primary: black; --smrt-color-on-primary: white;
      --smrt-typography-body-medium-size: 19px; }
    button { display: block; margin: 20px; }`);
  await page.keyboard.press('Tab');
  const first = page.getByRole('button', { name: 'Focus' });
  await expect(first).toHaveCSS('outline-width', '5px');
  await expect(first).toHaveCSS('outline-offset', '3px');
  await expect(first).toHaveCSS('outline-color', 'rgb(1, 2, 3)');
  const disabled = page.getByRole('button', { name: 'Disabled' });
  await expect(disabled).toHaveCSS('opacity', '0.23');
  await expect(disabled).toHaveCSS('font-size', '19px');
  await first.hover();
  await expect(first).toHaveCSS('filter', 'none');
  await expect(first).toHaveCSS('background-color', /color\(srgb 0\.5 0\.5 0\.5\)|rgb\(128, 128, 128\)/);
});

test('shell actions follow the product accent until the owner picks a palette', async ({ page }) => {
  for (const scheme of schemes) {
    await load(page, 'smrt', scheme, '<div class="action">Action</div><div class="expected">Primary</div>', `
      ${read(`${ui}themes/styles/palettes.css`)}
      ${accentCss({ SMRT_APP_SHELL_ACCENT: '#1a1a1a', SMRT_APP_SHELL_ACCENT_DARK: '#e6e6e6' })}
      .action { background: var(--smrt-app-shell-action); color: var(--smrt-color-on-primary); }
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

test('Glass assistant panels keep alpha while other presets are opaque', async ({ page }) => {
  for (const preset of presets) {
    for (const scheme of schemes) {
      await load(page, preset, scheme, `<section class="smrt-assistant-panel__panel">
        <div class="smrt-assistant-panel__result">Result</div>
        <div class="smrt-assistant-panel__block">Block</div></section>`, style(`${app}lib/assistant/AssistantPanel.svelte`));
      for (const name of ['panel', 'result', 'block']) {
        const { 'background-color': background } = await computed(page, `.smrt-assistant-panel__${name}`, ['background-color']);
        const alpha = /(?:,|\/)\s*0\.\d+\)$/;
        if (preset === 'glass') expect(background).toMatch(alpha);
        else expect(background).not.toMatch(alpha);
      }
    }
  }
});

test('the playground ships no copied preset stylesheets', () => {
  for (const file of ['all', 'glass', 'material', 'studio']) {
    expect(existsSync(new URL(`../../../smrt-svelte/playground/static/themes/styles/${file}.css`, import.meta.url))).toBe(false);
  }
});
