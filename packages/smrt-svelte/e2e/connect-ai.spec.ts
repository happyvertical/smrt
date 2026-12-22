import { expect, test } from '@playwright/test';

// Run with `pnpm exec playwright test -c e2e/connect-ai.playwright.config.ts`.
// Set CONNECT_AI_SHOTS=<dir> to also write the review screenshots.
const shots = process.env.CONNECT_AI_SHOTS;
const sizes = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'narrow', width: 375, height: 800 },
] as const;
const screens = [
  ['choices', '?', 'Run a model on this computer'],
  ['choices-mac', '?mac', 'Use the AI built into this Mac'],
  ['choices-connected', '?connected', 'Change'],
  ['chatgpt', '?ai=chatgpt', 'Continue with ChatGPT'],
  ['chatgpt-waiting', '?ai=chatgpt&waiting', 'Cancel sign-in'],
  ['chatgpt-connected', '?ai=chatgpt&connected', 'Sign out of ChatGPT'],
  ['local', '?ai=local', 'Download model'],
  ['local-downloading', '?ai=local&managed=installing', 'Cancel download'],
  ['api-key', '?ai=api-key', undefined],
  ['tools', '?ai=tools', 'Use Claude Code'],
  ['built-in', '?ai=built-in&mac', "Use this Mac's AI"],
] as const;

for (const variant of ['wizard', 'settings'] as const)
  for (const [name, query, control] of screens)
    for (const scheme of ['light', 'dark'] as const)
      for (const size of sizes)
        test(`${variant} ${name} fits: ${scheme} ${size.name}`, async ({
          page,
        }) => {
          await page.setViewportSize(size);
          await page.goto(
            `/connect-ai.html${query}&scheme=${scheme}&variant=${variant}`,
          );
          await expect(
            control
              ? page.getByRole('button', { name: control })
              : page.getByRole('heading', { name: 'Use an API key' }),
          ).toBeVisible();
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= window.innerWidth,
            ),
          ).toBe(true);
          if (shots)
            await page.screenshot({
              path: `${shots}/${variant}-${name}-${scheme}-${size.name}.png`,
              fullPage: true,
            });
        });

test('every choice is above the fold at 1280x800', async ({ page }) => {
  await page.setViewportSize(sizes[0]);
  await page.goto('/connect-ai.html?mac');
  const choices = page.getByRole('list', { name: 'Your AI' });
  await expect(choices.getByRole('button')).toHaveCount(4);
  for (const choice of await choices.getByRole('button').all())
    await expect(choice).toBeInViewport({ ratio: 1 });
});

test('browser Back leaves a screen, and a reload returns to it', async ({
  page,
}) => {
  await page.goto('/connect-ai.html');
  await page.getByRole('button', { name: /^Sign in with ChatGPT/ }).click();
  const heading = page.getByRole('heading', { name: 'Sign in with ChatGPT' });
  await expect(heading).toBeFocused();
  await expect(page).toHaveURL(/ai=chatgpt/);
  await page.reload();
  await expect(heading).toBeVisible();
  await page.goBack();
  await expect(
    page.getByRole('button', { name: /^Sign in with ChatGPT/ }),
  ).toBeVisible();
  await expect(page).not.toHaveURL(/ai=/);
});

for (const scheme of ['light', 'dark'] as const)
  test(`the ChatGPT button keeps a theme ring and the stepper shows focus: ${scheme}`, async ({
    page,
  }) => {
    await page.goto(`/connect-ai.html?ai=chatgpt&scheme=${scheme}`);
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
  });
