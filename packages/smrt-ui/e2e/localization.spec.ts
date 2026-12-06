import { expect, test } from '@playwright/test';

for (const dir of ['ltr', 'rtl']) {
  test(`Spanish expansion and ${dir} retain reachable localized controls at 320px`, async ({page}, testInfo) => {
    await page.setViewportSize({width:320,height:900});
    await page.goto('/e2e/localization.html');
    await page.locator('html').evaluate((el, direction) => el.dir = direction, dir);
    await expect(page.getByRole('group', {name:'Añadir reacción'})).toBeVisible();
    await expect(page.getByRole('button', {name:'Pulgar hacia arriba'})).toBeVisible();
    await page.getByRole('searchbox', {name:'Buscar permisos'}).fill('unmatched long Spanish query');
    const empty = page.getByRole('status').filter({hasText:'No hay permisos que coincidan'});
    await expect(empty).toBeVisible();
    expect(await empty.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.getByRole('searchbox', {name:'Buscar permisos'}).fill('');
    await page.getByRole('searchbox', {name:'Buscar permisos'}).focus();
    await page.keyboard.press('Tab');
    await expect(page.locator('summary').first()).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({path:testInfo.outputPath(`spanish-${dir}.png`),fullPage:true});
    await page.getByRole('button', {name:'Switch locale'}).click();
    await expect(page.getByRole('group', {name:'Add reaction'})).toBeVisible();
    await page.getByRole('button',{name:'Switch',exact:true}).click();
    await expect(page.getByRole('radiogroup',{name:'Toggle color scheme'})).toBeVisible();
  });
}

test('Spanish SSR hydrates matching text and switches locale without warnings', async ({page,request}) => {
  const errors: string[] = [];
  page.on('console', (message) => {if(message.type() === 'error' || message.text().includes('hydration')) errors.push(message.text());});
  page.on('pageerror',(error)=>errors.push(error.message));
  const response = await request.get('/e2e/localization-ssr');
  const html = await response.text();
  expect(html).toContain('No hay elementos disponibles');
  expect(html).toContain('Pulgar hacia arriba');
  await page.goto('/e2e/localization-ssr');
  await expect(page.getByRole('group', {name:'Añadir reacción'})).toBeVisible();
  await page.getByRole('button', {name:'Switch locale'}).click();
  await expect(page.getByRole('group', {name:'Add reaction'})).toBeVisible();
  expect(errors).toEqual([]);
});
