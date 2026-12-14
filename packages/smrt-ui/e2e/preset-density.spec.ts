import { expect, test } from '@playwright/test';
import { availablePresets } from '../src/themes/presets.js';

const controls = '[data-default-controls] > [data-smrt-component]';

for (const preset of availablePresets) {
  test(`${preset} sizes default actions and fields together`, async ({ page }) => {
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const density of ['comfortable', 'compact', 'touch']) {
        await page.goto(`/e2e/density-responsive.html?surface=preset&preset=${preset}&density=${density}`);
        await expect(page.locator(controls)).toHaveCount(4);
        const heights = await page.locator(controls).evaluateAll((elements) =>
          elements.map((element) => element.getBoundingClientRect().height),
        );
        expect(heights, `${density} at ${width}px`).toEqual(Array(4).fill(heights[0]));
        if (density === 'touch') expect(heights[0]).toBeGreaterThanOrEqual(48);
      }
    }
  });
}
