import { expect, test } from '@playwright/test';

// Run with `pnpm exec playwright test -c e2e/connect-ai.playwright.config.ts`.
// Set CONNECT_AI_SHOTS=<dir> to also write the review screenshots.
const shots = process.env.CONNECT_AI_SHOTS;
const states = ['closed', 'multi'] as const;
const sizes = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'narrow', width: 360, height: 800 },
] as const;

for (const managed of states)
  for (const scheme of ['light', 'dark'] as const)
    for (const size of sizes)
      test(`local model is visible without scrolling and nothing overflows: ${managed} ${scheme} ${size.name}`, async ({
        page,
      }) => {
        await page.setViewportSize(size);
        await page.goto(`/connect-ai.html?managed=${managed}&scheme=${scheme}`);
        const local = page.getByRole('heading', {
          name: 'Download a local model',
        });
        await expect(local).toBeVisible();
        const box = await local.boundingBox();
        if (!box) throw new Error('Local model card has no bounds');
        if (size.name === 'desktop') {
          // The whole card face, not just its title, is above the fold at 1280x800.
          expect(box.y + box.height).toBeLessThan(size.height - 120);
          await expect(
            page
              .getByText('Not available on this computer yet.')
              .or(page.getByText('Choose from 3 models.')),
          ).toBeInViewport();
        }
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth,
          ),
        ).toBe(true);
        if (managed === 'multi') {
          const toggle = page.getByRole('button', {
            name: 'Set up local model',
          });
          await toggle.click();
          await expect(toggle).toHaveAttribute('aria-expanded', 'true');
          await expect(
            page.getByRole('checkbox', { name: 'I accept the model license' }),
          ).toBeVisible();
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= window.innerWidth,
            ),
          ).toBe(true);
        }
        if (shots)
          await page.screenshot({
            path: `${shots}/${managed}-${scheme}-${size.name}.png`,
            fullPage: true,
          });
      });

test('groups, order and headings are real', async ({ page }) => {
  await page.goto('/connect-ai.html?managed=multi');
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([
    'Sign in',
    'On this computer',
    'Your own key',
  ]);
});
