import { expect, type Page, test } from '@playwright/test';

const gate = (page: Page) => page.getByRole('dialog', { name: 'Delete project?' });
const answer = (page: Page) => page.getByRole('status', { name: 'Agent answer' });

test('only a real click or key press allows an agent action', async ({ page }) => {
  await page.goto('/e2e/feedback.html');
  const ask = page.getByRole('button', { name: 'Ask the person' });

  await ask.click();
  await expect(gate(page).getByRole('button', { name: 'Cancel' })).toBeFocused();
  const allow = gate(page).getByRole('button', { name: 'Delete' });
  await allow.evaluate((button: HTMLButtonElement) => button.click());
  await expect(gate(page)).toBeVisible();
  await expect(answer(page)).toHaveText('waiting');
  await allow.click();
  await expect(answer(page)).toHaveText('allowed');

  await ask.click();
  await gate(page).getByRole('button', { name: 'Delete' }).focus();
  await page.keyboard.press('Enter');
  await expect(answer(page)).toHaveText('allowed');

  await ask.click();
  await expect(gate(page).getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(answer(page)).toHaveText('refused');
});

test('a long request scrolls and keeps the buttons on screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 420 });
  await page.goto('/e2e/feedback.html');
  await page.getByRole('button', { name: 'Ask with a long request' }).click();
  await expect(gate(page).getByRole('button', { name: 'Delete' })).toBeInViewport({ ratio: 1 });
  await expect(gate(page).getByRole('button', { name: 'Cancel' })).toBeInViewport({ ratio: 1 });
  await expect(gate(page).getByRole('heading')).toBeInViewport({ ratio: 1 });
});
