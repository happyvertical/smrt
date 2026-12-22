import { expect, type Locator, type Page, test } from '@playwright/test';

function buttonMetrics(locator: Locator) {
  return locator.evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      height: node.getBoundingClientRect().height,
      fontSize: style.fontSize,
      lineHeight: style.lineHeight,
      paddingBlock: style.paddingBlock,
    };
  });
}

function navigationMetrics(page: Page, name = 'Job navigation') {
  return page
    .getByRole('navigation', { name })
    .getByRole('link', { name: 'Jobs' })
    .evaluate((link) => {
      const icon = link.querySelector('[data-smrt-part="icon"] svg');
      if (!icon) throw new Error('Missing navigation glyph');
      return {
        icon: icon.getBoundingClientRect().width,
        iconColor: getComputedStyle(icon).color,
        rowColor: getComputedStyle(link).color,
      };
    });
}

for (const hasTouch of [false, true]) {
  test.describe(hasTouch ? 'coarse pointer' : 'fine pointer', () => {
    test.use({ hasTouch });

    for (const width of [390, 1440]) {
      test(`comfortable control profile at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        const url = '/comfortable-controls.html';
        const link = page.getByRole('link', { name: 'Add job' });
        const formButton = page.getByRole('button', { name: 'Add project' });
        const small = page.getByRole('button', { name: 'Small action' });
        const touch = page.getByRole('button', { name: 'Touch action' });
        const nested = page.getByRole('button', { name: 'Nested action' });
        const current = page.getByRole('button', { name: 'Current action' });

        await page.goto(url);
        await expect(link).toBeVisible();
        expect(
          await page.evaluate(() => matchMedia('(pointer: coarse)').matches),
        ).toBe(hasTouch);
        const before = {
          link: await buttonMetrics(link),
          form: await buttonMetrics(formButton),
          small: await buttonMetrics(small),
          touch: await buttonMetrics(touch),
          nested: await buttonMetrics(nested),
          current: await buttonMetrics(current),
          nav: await navigationMetrics(page),
          rail: await navigationMetrics(page, 'Job rail'),
        };

        await page.goto(`${url}?classic`);
        await expect(link).toBeVisible();
        expect(await buttonMetrics(small)).toEqual(before.small);
        expect(await buttonMetrics(touch)).toEqual(before.touch);
        expect(await buttonMetrics(current)).toEqual(before.current);
        expect(await navigationMetrics(page, 'Job rail')).toEqual(before.rail);
        const now = await buttonMetrics(link);
        const form = await buttonMetrics(formButton);
        const nav = await navigationMetrics(page);
        if (hasTouch) {
          expect(now).toEqual(before.link);
          expect(form).toEqual(before.form);
          expect(nav).toEqual(before.nav);
          expect(await buttonMetrics(nested)).toEqual(before.nested);
        } else {
          expect(now).toEqual({
            height: 44,
            fontSize: '16px',
            lineHeight: '18px',
            paddingBlock: '12px',
          });
          expect(form).toEqual({ ...now, height: 48 });
          expect(await buttonMetrics(nested)).toEqual(now);
          expect(before.nav.icon).toBe(20);
          expect(nav.icon).toBe(18);
          expect(nav.iconColor).toBe(nav.rowColor);
          expect(before.nav.iconColor).not.toBe(nav.iconColor);
        }

        await page.keyboard.press('Tab');
        await expect(link).toBeFocused();
        await expect(link).toHaveCSS('outline-style', 'solid');
        await page.keyboard.press('Tab');
        await expect(formButton).toBeFocused();
        await expect(formButton).toHaveCSS('outline-style', 'solid');
      });
    }

    for (const density of ['compact', 'touch']) {
      test(`leaves ${density} density unchanged`, async ({ page }) => {
        const url = `/comfortable-controls.html?density=${density}`;
        const link = page.getByRole('link', { name: 'Add job' });
        const override = page.getByRole('button', {
          name: 'Local comfortable action',
        });
        await page.goto(url);
        await expect(link).toBeVisible();
        const before = await buttonMetrics(link);
        const overrideBefore = await buttonMetrics(override);
        const nav = await navigationMetrics(page);
        await page.goto(`${url}&classic`);
        await expect(link).toBeVisible();
        expect(await buttonMetrics(link)).toEqual(before);
        expect(await buttonMetrics(override)).toEqual(overrideBefore);
        expect(await navigationMetrics(page)).toEqual(nav);
      });
    }
  });
}
