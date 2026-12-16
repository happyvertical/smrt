import { expect, test } from '@playwright/test';

for (const inlineVariables of [false, true]) {
  const delivery = inlineVariables ? 'inline variables' : 'stylesheet';
  test(`nested comfortable typography with ${delivery}`, async ({ page }) => {
    await page.goto(
      `/e2e/density-responsive.html?surface=nested${inlineVariables ? '&inline' : ''}`,
    );
    await expect(page.getByText('Compact body text')).toHaveCSS(
      'font-size',
      '14px',
    );
    await expect(page.getByText('Unpainted body text')).toHaveCSS(
      'font-size',
      '14px',
    );
    await expect(page.getByText('Comfortable body text')).toHaveCSS(
      'font-size',
      '16px',
    );
  });
}
