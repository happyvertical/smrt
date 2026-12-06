import { expect, test } from '@playwright/test';

// This spec also runs through the shared built-preview CI configuration.
test.use({ viewport: { width: 320, height: 800 } });

test('Spanish expansion, live switching and RTL preserve usable controls at phone width', async ({
  page,
}, testInfo) => {
  await page.goto('/localization.html');
  await expect(
    page.getByRole('button', { name: 'Cargar modelo', exact: true }),
  ).toBeVisible();
  await expect(page.getByText('Arrastra y suelta archivos aquí')).toBeVisible();
  await expect(page.getByText('42,5 %')).toBeVisible();
  await page.getByRole('button', { name: 'Toggle direction' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const load = page.getByRole('button', { name: 'Cargar modelo', exact: true });
  await load.focus();
  await expect(load).toBeFocused();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  const box = await load.boundingBox();
  if (!box) throw new Error('Load control has no rendered bounds');
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
  await page.screenshot({
    path: testInfo.outputPath('spanish-rtl-phone.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Switch locale' }).click();
  await expect(
    page.getByRole('button', { name: 'Load model', exact: true }),
  ).toBeVisible();
  await expect(page.getByText('Drag and drop files here')).toBeVisible();
  await page.getByRole('button', { name: 'Switch locale' }).click();
  await page.locator('input[type=file]').setInputFiles({
    name: 'invalid.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('text'),
  });
  await expect(page.getByRole('alert')).toHaveText(
    'Se rechazó 1 archivo: tipo no permitido',
  );
});
