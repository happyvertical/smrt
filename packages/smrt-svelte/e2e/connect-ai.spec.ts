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

test('a lone detected local server spans the row', async ({ page }) => {
  await page.goto('/connect-ai.html?managed=closed&servers=one');
  const card = page.getByRole('group', { name: 'Ollama' });
  await expect(card).toBeVisible();
  const [list, box] = await Promise.all([
    page.locator('ul.smrt-connect-ai__choices').nth(1).boundingBox(),
    card.boundingBox(),
  ]);
  if (!list || !box) throw new Error('missing bounds');
  expect(box.width).toBeGreaterThan(list.width - 2);
});

test('the status badge sits by the card title and the button stays on the right', async ({
  page,
}) => {
  await page.goto('/connect-ai.html?managed=closed');
  const card = page.getByRole('group', { name: 'Download a local model' });
  const [title, badge, button] = await Promise.all([
    card.getByRole('heading').boundingBox(),
    card.getByText('Not available', { exact: true }).boundingBox(),
    card.getByRole('button', { name: 'Set up local model' }).boundingBox(),
  ]);
  if (!title || !badge || !button) throw new Error('missing bounds');
  // Same line as the title, to its right, and left of the button's column.
  expect(
    Math.abs(badge.y + badge.height / 2 - (title.y + title.height / 2)),
  ).toBeLessThan(badge.height);
  expect(badge.x).toBeGreaterThan(title.x);
  expect(badge.x + badge.width).toBeLessThan(button.x);
});

for (const scheme of ['light', 'dark'] as const)
  test(`the ChatGPT button keeps a theme ring and the stepper shows focus: ${scheme}`, async ({
    page,
  }) => {
    await page.goto(`/connect-ai.html?managed=closed&scheme=${scheme}`);
    const siwc = page.getByRole('button', { name: 'Continue with ChatGPT' });
    await expect(siwc).toBeVisible();
    // The official artwork is unchanged: black, white text.
    expect(
      await siwc.evaluate((el) => getComputedStyle(el).backgroundColor),
    ).toBe('rgb(0, 0, 0)');
    expect(
      await siwc.evaluate((el) => getComputedStyle(el).boxShadow),
    ).not.toBe('none');
    const step = page.getByRole('button', { name: 'Choose a look' });
    await step.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    // The stepper rings the numbered circle (the button itself is unstyled).
    const ring = await step.locator('.smrt-stepper__mark').evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        style: style.outlineStyle,
        width: parseFloat(style.outlineWidth),
      };
    });
    expect(ring.style).not.toBe('none');
    expect(ring.width).toBeGreaterThan(0);
    if (shots)
      await page.screenshot({
        path: `${shots}/stepper-focus-${scheme}.png`,
        clip: { x: 300, y: 0, width: 680, height: 140 },
      });
  });

for (const scheme of ['light', 'dark'] as const)
  for (const size of sizes)
    test(`Settings uses the same cards and nothing overflows: ${scheme} ${size.name}`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      await page.goto(
        `/connect-ai.html?variant=settings&managed=multi&scheme=${scheme}`,
      );
      await expect(
        page.getByRole('button', { name: 'Use Ollama' }),
      ).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Use Lemonade' }),
      ).toBeVisible();
      await expect(
        page.getByRole('heading', { name: 'On this computer', level: 2 }),
      ).toBeVisible();
      await expect(
        page.getByRole('group', { name: 'Download a local model' }),
      ).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      if (shots)
        await page.screenshot({
          path: `${shots}/settings-${scheme}-${size.name}.png`,
          fullPage: true,
        });
    });
