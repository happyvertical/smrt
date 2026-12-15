import { expect, test } from '@playwright/test';
import { availablePresets } from '../src/themes/presets.js';

const controls = '[data-default-controls] > [data-smrt-component]';

for (const preset of availablePresets) {
  test(`${preset} sizes default actions and fields together`, async ({ page }) => {
    expect(await page.evaluate(() => matchMedia('(pointer: fine)').matches)).toBe(
      true,
    );
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const density of ['comfortable', 'compact', 'touch']) {
        await page.goto(
          `/e2e/density-responsive.html?surface=preset&preset=${preset}&density=${density}`,
        );
        await expect(page.locator(controls)).toHaveCount(4);
        const heights = await page.locator(controls).evaluateAll((elements) =>
          elements.map((element) => element.getBoundingClientRect().height),
        );
        expect(heights, `${density} at ${width}px`).toEqual(
          Array(4).fill(heights[0]),
        );
        if (density === 'touch') expect(heights[0]).toBeGreaterThanOrEqual(48);
      }
    }
  });

  test(`${preset} applies compact desktop geometry on the local provider`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const delivery of ['', '&inline']) {
      await page.goto(
        `/e2e/density-responsive.html?surface=preset&preset=${preset}&density=compact${delivery}`,
      );
      const wrapper = page.locator('[data-smrt-component="ThemeProvider"]');
      await expect(wrapper).toHaveAttribute('data-density', 'compact');
      await expect(page.locator('html')).not.toHaveAttribute('data-density');
      await expect(page.locator('html')).toHaveCSS('font-size', '16px');

      const targets = page.locator(controls);
      await expect(targets).toHaveCount(4);
      for (const target of await targets.all()) {
        await expect(target).toHaveCSS('font-size', '14px');
        expect((await target.boundingBox())?.height).toBe(32);
      }

      const body = page.getByText('Account details', { exact: true });
      await expect(body).toHaveCSS('font-size', '14px');
      const cardBody = page.locator(
        '[data-smrt-component="Card"] [data-smrt-part="body"]',
      );
      await expect(cardBody).toHaveCSS('padding-top', '18px');
      const row = page.getByRole('row').filter({ hasText: 'Item' });
      const rowHeight = (await row.boundingBox())?.height;
      expect(rowHeight).toBeGreaterThanOrEqual(36);
      expect(rowHeight).toBeLessThanOrEqual(37);
    }
  });
}

for (const { width, hasTouch } of [
  { width: 390, hasTouch: false },
  { width: 390, hasTouch: true },
  { width: 1440, hasTouch: true },
]) {
  test.describe(`targets at ${width}px with ${hasTouch ? 'coarse' : 'fine'} pointer`, () => {
    test.use({ viewport: { width, height: 900 }, hasTouch });

    if (hasTouch) {
      for (const preset of availablePresets) {
        test(`${preset} comfortable controls are at least 44px tall`, async ({ page }) => {
          for (const delivery of ['', '&inline']) {
            await page.goto(
              `/e2e/density-responsive.html?surface=preset&preset=${preset}&density=comfortable${delivery}`,
            );
            expect(
              await page.evaluate(() => matchMedia('(pointer: coarse)').matches),
            ).toBe(true);
            const targets = page.locator(controls);
            await expect(targets).toHaveCount(4);
            for (const target of await targets.all()) {
              expect((await target.boundingBox())?.height).toBeGreaterThanOrEqual(44);
            }
          }
        });
      }
    }

    test('sizes compact controls for the pointer type', async ({ page }) => {
      await page.goto(
        '/e2e/density-responsive.html?surface=preset&density=compact',
      );
      expect(
        await page.evaluate(() => matchMedia('(pointer: coarse)').matches),
      ).toBe(hasTouch);
      if (hasTouch) {
        const targets = page.locator(`${controls}, [data-smrt-component="Button"]`);
        await expect(targets).toHaveCount(6);
        for (const target of await targets.all()) {
          expect((await target.boundingBox())?.height).toBeGreaterThanOrEqual(44);
        }
      } else {
        const targets = page.locator(controls);
        await expect(targets).toHaveCount(4);
        const heights = await targets.evaluateAll((elements) =>
          elements.map((element) => element.getBoundingClientRect().height),
        );
        expect(heights).toEqual(Array(4).fill(heights[0]));
        expect(heights[0]).toBeLessThan(44);
        await expect(page.getByRole('textbox', { name: 'Name' })).toHaveCSS(
          'font-size', '16px',
        );
        await expect(page.getByRole('combobox', { name: 'Status' })).toHaveCSS(
          'font-size', '16px',
        );
      }
    });
  });
}
