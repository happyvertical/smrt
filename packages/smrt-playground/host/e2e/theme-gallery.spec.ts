import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Locator, test } from '@playwright/test';

const PRESETS = ['material', 'glass', 'studio', 'smrt', 'happyvertical', 'native'];
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 375, height: 812 };
const ready = '[data-testid="theme-gallery"][data-ready="true"]';
const offsetHeight = (locator: Locator) =>
  locator.evaluate((element) => (element as HTMLElement).offsetHeight);
const fontSize = (locator: Locator) =>
  locator.evaluate((element) =>
    Number.parseFloat(getComputedStyle(element).fontSize),
  );

for (const preset of PRESETS) {
  test(`theme gallery desktop density geometry ${preset}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });

    async function measure(density: 'comfortable' | 'compact') {
      await page.goto(`/theme-gallery?theme=${preset}&scheme=dark&density=${density}`);
      await expect(page.locator(ready)).toBeVisible();
      await expect(page.locator('[data-smrt-component="ThemeProvider"]')).toHaveAttribute(
        'data-density',
        density,
      );
      await page.evaluate(() => document.fonts.ready);

      const button = page.getByRole('button', { name: 'Save', exact: true });
      const input = page.locator('input[name="name"]');
      const select = page.locator('select[name="role"]');
      const row = page.getByRole('table', { name: 'Quarterly accounts' }).locator('tbody tr').first();
      const card = page.locator(`${ready} [data-smrt-component="Card"]`);
      const nav = page.locator('a[href="/theme-gallery"]:visible').first();

      const [
        buttonHeight,
        inputHeight,
        selectHeight,
        rowHeight,
        bodySize,
        copySize,
        cardHeight,
        navHeight,
        controlFonts,
      ] = await Promise.all([
        offsetHeight(button),
        offsetHeight(input),
        offsetHeight(select),
        offsetHeight(row),
        fontSize(page.locator('body')),
        fontSize(page.getByText(/^Body copy shows/)),
        offsetHeight(card),
        offsetHeight(nav),
        Promise.all([button, input, select].map(fontSize)),
      ]);
      return {
        button: buttonHeight,
        input: inputHeight,
        select: selectHeight,
        row: rowHeight,
        body: bodySize,
        copy: copySize,
        card: cardHeight,
        nav: navHeight,
        controlFonts,
      };
    }

    const comfortable = await measure('comfortable');
    const compact = await measure('compact');
    await testInfo.attach('density-geometry', {
      body: JSON.stringify({ preset, comfortable, compact }),
      contentType: 'application/json',
    });

    for (const [density, size] of Object.entries({ comfortable, compact })) {
      expect(size.button, `${density} button height`).toBeGreaterThan(0);
      expect(size.button, `${density} button and input alignment`).toBe(size.input);
      expect(size.button, `${density} button and select alignment`).toBe(size.select);
    }

    expect(Math.abs(compact.button - 32), 'compact control height').toBeLessThanOrEqual(2);
    expect(Math.abs(compact.row - 36), 'compact table row height').toBeLessThanOrEqual(2);
    expect(compact.body, 'compact body font size').toBe(14);
    expect(compact.copy, 'compact gallery copy font size').toBe(14);
    expect(compact.controlFonts, 'compact control font sizes').toEqual([14, 14, 14]);
    expect(compact.nav, 'compact navigation row height').toBeGreaterThanOrEqual(28);
    expect(compact.nav, 'compact navigation row height').toBeLessThanOrEqual(30);
    expect(compact.card, 'compact card height').toBeLessThan(comfortable.card);
    expect(compact.button).toBeLessThan(comfortable.button);
    expect(compact.row).toBeLessThan(comfortable.row);
    expect(compact.body).toBeLessThan(comfortable.body);
  });
}

/**
 * Baselines are Chromium-on-macOS (`*-darwin.png`, Playwright's default
 * `{platform}` snapshot suffix). Text rasterization differs on Linux, so CI
 * only asserts the page renders there; pixel comparison runs on darwin.
 * Update: `pnpm --filter smrt-playground-host test:e2e:update-snapshots`.
 */
const compareBaselines = process.platform === 'darwin';

test('native window ground opens only for Glass and respects transparency preferences', async ({ page }) => {
  for (const preset of ['glass', 'native']) {
    await page.goto(`/theme-gallery?theme=${preset}&scheme=dark`);
    await expect(page.locator('[data-testid="theme-gallery"][data-ready="true"]')).toBeVisible();
    const shell = page.locator('[data-smrt-component="AdminShell"]');
    await page.evaluate(() => document.documentElement.setAttribute('data-window-material', 'vibrancy'));
    const transparent = 'rgba(0, 0, 0, 0)';
    if (preset === 'glass') {
      await expect(shell).toHaveCSS('background-color', transparent);
    } else {
      await expect(shell).not.toHaveCSS('background-color', transparent);
    }
    await page.evaluate(() => document.documentElement.setAttribute('data-os-reduced-transparency', ''));
    await expect(shell).not.toHaveCSS('background-color', transparent);
  }
});

/** Optional directory for readable `<preset>-<scheme>-<width>.png` copies. */
const shotsDir = process.env.THEME_GALLERY_SHOTS_DIR?.trim();

const cases = [
  ...PRESETS.flatMap((preset) =>
    (['light', 'dark'] as const).map((scheme) => ({
      preset,
      scheme,
      viewport: DESKTOP,
    })),
  ),
  ...PRESETS.map((preset) => ({
    preset,
    scheme: 'dark' as const,
    viewport: PHONE,
  })),
];

for (const { preset, scheme, viewport } of cases) {
  const label = `${preset}-${scheme}-${viewport.width}`;

  test(`theme gallery ${label}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto(`/theme-gallery?theme=${preset}&scheme=${scheme}`);
    await expect(page.locator('[data-testid="theme-gallery"][data-ready="true"]')).toBeVisible();
    await expect(page.locator('[data-theme]').first()).toHaveAttribute(
      'data-theme',
      preset,
    );
    await expect(
      page.locator(`[data-color-scheme="${scheme}"]`).first(),
    ).toBeAttached();
    await page.evaluate(() => document.fonts.ready);
    // The shell scrolls inside its own main region, so a full-page capture only
    // sees one viewport. Grow the viewport to fit the tallest scroller (width
    // stays as specified) so the screenshot shows the whole composition.
    const extra = await page.evaluate(() => {
      let most = 0;
      for (const el of document.querySelectorAll('*')) {
        const overflow = getComputedStyle(el).overflowY;
        if (overflow === 'auto' || overflow === 'scroll') {
          most = Math.max(most, el.scrollHeight - el.clientHeight);
        }
      }
      return most;
    });
    if (extra > 0) {
      await page.setViewportSize({
        width: viewport.width,
        height: viewport.height + extra,
      });
    }
    // Let the scheme crossfade and the menu/toast enter animations settle.
    await page.waitForTimeout(500);

    if (shotsDir) {
      mkdirSync(shotsDir, { recursive: true });
      await page.screenshot({
        path: join(shotsDir, `${label}.png`),
        fullPage: true,
        animations: 'disabled',
        caret: 'hide',
      });
    }

    if (!compareBaselines) {
      await expect(page.locator('h1').first()).toBeVisible();
      return;
    }

    await expect(page).toHaveScreenshot(`${label}.png`, {
      fullPage: true,
      animations: 'disabled',
      caret: 'hide',
      maxDiffPixelRatio: 0.01,
    });
  });
}

/**
 * `?palette=<id>` selects the app's default palette (#6137). No screenshots:
 * this asserts the colour tokens the browser resolves, so it holds on every
 * platform. Absent or unknown is the default palette.
 */
const PALETTE_PRIMARY = {
  blue: { light: '#1d4ed8', dark: '#78afff' },
  violet: { light: '#6d3fd4', dark: '#b9a2ff' },
  teal: { light: '#0e6c65', dark: '#4fd1c5' },
  green: { light: '#126e35', dark: '#6fd08c' },
  orange: { light: '#ab390b', dark: '#ff9a5c' },
  rose: { light: '#be123c', dark: '#ff8fa3' },
} as const;

for (const preset of ['material', 'glass', 'studio', 'smrt', 'native']) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`theme gallery palette tokens ${preset}-${scheme}`, async ({ page }) => {
      for (const [palette, primary] of Object.entries(PALETTE_PRIMARY)) {
        await page.goto(
          `/theme-gallery?theme=${preset}&scheme=${scheme}&palette=${palette}`,
        );
        await expect(
          page.locator('[data-testid="theme-gallery"][data-ready="true"]'),
        ).toBeVisible();
        const resolved = await page.evaluate(() => {
          const root = document.querySelector<HTMLElement>(
            '[data-smrt-component="ThemeProvider"]',
          );
          const read = (el: Element) =>
            getComputedStyle(el).getPropertyValue('--smrt-color-primary').trim();
          return {
            wrapper: root ? read(root) : null,
            html: read(document.documentElement),
            attr: root?.getAttribute('data-palette') ?? null,
            picked: root?.hasAttribute('data-palette-picked') ?? null,
          };
        });
        expect(resolved.wrapper, `${palette} wrapper`).toBe(primary[scheme]);
        expect(resolved.html, `${palette} html`).toBe(primary[scheme]);
        // Native needs an explicit Blue attribute to override its OS accent.
        expect(resolved.attr).toBe(palette === 'blue' && preset !== 'native' ? null : palette);
        expect(resolved.picked).toBe(false);
      }
    });
  }
}

test('theme gallery ignores an unknown palette and leaves the default untouched', async ({
  page,
}) => {
  await page.goto('/theme-gallery?theme=smrt&scheme=light&palette=chartreuse');
  await expect(
    page.locator('[data-testid="theme-gallery"][data-ready="true"]'),
  ).toBeVisible();
  const attr = await page.evaluate(() =>
    document
      .querySelector('[data-smrt-component="ThemeProvider"]')
      ?.hasAttribute('data-palette'),
  );
  expect(attr).toBe(false);
});

test('theme gallery accepts the native preset', async ({ page }) => {
  await page.goto('/theme-gallery?theme=native&scheme=dark');
  await expect(page.locator('[data-testid="theme-gallery"][data-ready="true"]')).toBeVisible();
  const root = page.locator('[data-smrt-component="ThemeProvider"]');
  await expect(root).toHaveAttribute('data-theme', 'native');
  const appearance = await root.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      font: style.getPropertyValue('--smrt-font-family').trim(),
      blur: style.getPropertyValue('--smrt-glass-blur').trim(),
      radius: style.getPropertyValue('--smrt-control-radius').trim(),
    };
  });
  expect(appearance.font).toMatch(/^system-ui/);
  expect(appearance.blur).toBe('0px');
  expect(appearance.radius).toBe('0.375rem');
});
