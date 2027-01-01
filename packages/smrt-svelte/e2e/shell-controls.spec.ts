import { expect, test } from '@playwright/test';

test('keeps a real IndexedDB draft through reload and hides it on tenant switch', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 320, height: 760 });
  await page.goto('/shell-controls.html?save');
  const status = page.getByRole('status');
  await expect(status).toHaveText('1 unsent');
  await page.reload();
  await expect(status).toHaveText('1 unsent');
  await expect(page.locator('body')).not.toContainText('private draft');
  await page
    .getByRole('button', { name: /Open account menu Connection North/ })
    .click();
  await page.getByRole('menuitem', { name: 'South' }).click();
  await expect(
    page.getByRole('button', { name: /Connection South/ }),
  ).toBeVisible();
  await expect(status).toHaveCount(0);
  await page.reload();
  await expect(status).toHaveText('1 unsent');
  expect(errors).toEqual([]);
});
