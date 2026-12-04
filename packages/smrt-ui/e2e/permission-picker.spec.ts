import { expect, test } from '@playwright/test';

for (const width of [320, 390]) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`permission picker fits ${width}px in ${scheme} theme with keyboard and touch defaults`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`/e2e/density-responsive.html?surface=permissions&scheme=${scheme}`);
      const picker = page.locator('[data-smrt-component="PermissionPicker"]');
      await expect(picker).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const search = page.getByRole('searchbox', { name: 'Search permissions' });
      await search.focus();
      await page.keyboard.press('Tab');
      const summary = page.getByText('Construction', { exact: true }).locator('..');
      await expect(summary).toBeFocused();
      expect(await summary.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
      await page.keyboard.press('Enter');
      await page.keyboard.press('Tab');
      await expect(page.getByRole('checkbox', { name: /^Manage SpecialistConstructionRecords/ })).toBeFocused();
      const label = picker.locator('[data-smrt-component="Checkbox"] [data-smrt-part="label"]').filter({ hasText: 'SpecialistConstructionRecords' });
      await expect(label).toBeVisible();
      expect(await label.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const slug = page.locator('code').filter({ hasText: 'extraordinarily_long_unbroken' });
      await expect(slug).toBeVisible();
      expect(await slug.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
      const hitSize = await page.locator('[data-smrt-part="option"] [data-smrt-component="Checkbox"]').first().evaluate((element) => getComputedStyle(element, '::before').blockSize);
      expect(Number.parseFloat(hitSize)).toBeGreaterThanOrEqual(44);
      const surface = await page.locator('main').evaluate((element) => ({
        background: getComputedStyle(element).backgroundColor,
        color: getComputedStyle(element).color,
      }));
      expect(surface.background).not.toBe('rgba(0, 0, 0, 0)');
      expect(surface.color).not.toBe(surface.background);
    });
  }
}

test('preserves native permission payload and focus across locale changes and a host retry', async ({ page }) => {
  await page.goto('/e2e/density-responsive.html?surface=permissions&native-contract=true');
  const form = page.getByRole('form', { name: 'Role grants' });
  const pending = form.getByRole('checkbox', { name: 'Pending grant', includeHidden: true });
  const original = form.getByRole('checkbox', { name: 'Original grant', includeHidden: true });
  const fallback = form.locator('details').filter({ has: page.getByText('Pending grant', { exact: true }) });
  await form.getByRole('searchbox').fill('grant');
  await expect(fallback).toHaveAttribute('open', '');
  await original.press('Space');
  await pending.press('Space');
  await expect(original).not.toBeChecked();
  await expect(pending).toBeChecked();
  const payload = () => form.evaluate((element: HTMLFormElement) => new FormData(element).getAll('grant'));
  const switchLocale = page.getByRole('button', { name: 'Switch locale' });
  for (const [caption, count] of [['Otros', '1 seleccionados'], ['Other', '1 selected']]) {
    await switchLocale.evaluate((button: HTMLButtonElement) => button.click());
    await expect(pending).toBeFocused();
    await expect(fallback.locator('summary > span').first()).toHaveText(caption);
    await expect(fallback.locator('[data-smrt-part="count"]')).toHaveText(count);
    await expect(form.locator('details')).toHaveCount(3);
    expect(await payload()).toEqual(['.read']);
  }
  await page.getByRole('button', { name: 'Retry grants' }).click();
  expect(await payload()).toEqual(['.write']);
});

test('reconciles host selection on the same focused native control and open group', async ({ page }) => {
  await page.goto('/e2e/density-responsive.html?surface=permissions&native-contract=true');
  const form = page.getByRole('form', { name: 'Role grants' });
  const search = form.getByRole('searchbox');
  await search.fill('grant');
  const group = form.locator('details').filter({
    has: page.getByText('Pending grant', { exact: true }),
  });
  await expect(group).toHaveAttribute('open', '');
  const original = group.getByRole('checkbox', { name: 'Original grant' });
  const pending = group.getByRole('checkbox', { name: 'Pending grant' });
  await original.focus();
  await page.keyboard.press('Space');
  await expect(original).not.toBeChecked();
  await pending.focus();
  await page.keyboard.press('Space');
  await expect(pending).toBeChecked();
  await search.clear();
  await expect(search).toHaveValue('');
  await expect(group).not.toHaveAttribute('open', '');
  await group.locator('summary').press('Enter');
  await expect(group).toHaveAttribute('open', '');
  await pending.focus();
  await expect(pending).toBeFocused();

  const payload = () => form.evaluate((element: HTMLFormElement) => new FormData(element).getAll('grant'));
  expect(await payload()).toEqual(['.read']);
  const pendingNode = await pending.elementHandle();
  const originalNode = await original.elementHandle();
  const groupNode = await group.elementHandle();
  await page.evaluate(() => window.dispatchEvent(new Event('permission-picker:host-retry')));

  await expect.poll(payload).toEqual(['.write']);
  await expect(group.locator('[data-smrt-part="count"]')).toHaveText('1 selected');
  expect.soft(await group.evaluate((element, before) => element === before, groupNode)).toBe(true);
  expect.soft(await pendingNode.evaluate((element) => element === document.activeElement)).toBe(true);
  expect.soft(await pendingNode.evaluate((element) => element.isConnected)).toBe(true);
  expect.soft(await originalNode.evaluate((element) => element.isConnected)).toBe(true);
  expect.soft(await group.evaluate((element: HTMLDetailsElement) => element.open)).toBe(true);
  await expect(search).toHaveValue('');
  expect(await payload()).toEqual(['.write']);
  expect(await pendingNode.evaluate((element: HTMLInputElement) => element.checked)).toBe(false);
  expect(await originalNode.evaluate((element: HTMLInputElement) => element.checked)).toBe(true);
  await page.keyboard.press('Space');
  await expect(group).toHaveAttribute('open', '');
  await expect(pending).toBeFocused();
  expect(await payload()).toEqual(['.read', '.write']);
});

test('blocks native password submission through an empty localized mismatch override', async ({ page }) => {
  await page.goto('/e2e/density-responsive.html?surface=permissions&native-contract=true');
  const form = page.getByRole('form', { name: 'Credential form' });
  const password = form.locator('#credential');
  const confirm = form.locator('#credential-confirm');
  const valid = () => form.evaluate((element: HTMLFormElement) => element.checkValidity());
  await password.fill('long-example-a');
  await confirm.fill('long-example-b');
  expect(await valid()).toBe(false);
  await page.getByRole('button', { name: 'Switch locale' }).click();
  await expect(confirm).toHaveJSProperty('validationMessage', 'Passwords do not match');
  await form.evaluate((element) => {
    element.addEventListener('submit', () => { element.dataset.submitted = 'yes'; });
  });
  await form.getByRole('button', { name: 'Check credentials' }).click();
  await expect(form).not.toHaveAttribute('data-submitted', 'yes');
  await confirm.fill('long-example-a');
  expect(await valid()).toBe(true);
  await form.getByRole('button', { name: 'Check credentials' }).click();
  await expect(form).toHaveAttribute('data-submitted', 'yes');
});
