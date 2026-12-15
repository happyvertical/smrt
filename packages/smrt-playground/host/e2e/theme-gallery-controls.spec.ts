import { expect, type Page, test } from '@playwright/test';

/** Opt-in toolbar on /theme-gallery (?controls=1). No screenshots. */
const toolbar = '[data-testid="gallery-controls"]';
const ready = '[data-testid="theme-gallery"][data-ready="true"]';
const themeProvider = '[data-smrt-component="ThemeProvider"]';

const primary = (page: Page) =>
  page.evaluate(() =>
    getComputedStyle(document.querySelector('[data-theme]') as Element)
      .getPropertyValue('--smrt-color-primary')
      .trim(),
  );

const select = (page: Page, name: string) =>
  page.locator(`${toolbar} select[name="${name}"]`);

test('toolbar is absent by default and present with controls=1', async ({
  page,
}) => {
  await page.goto('/theme-gallery?theme=smrt&scheme=light');
  await expect(page.locator(ready)).toBeVisible();
  await expect(page.locator(toolbar)).toHaveCount(0);
  await page.goto('/theme-gallery?theme=smrt&scheme=light&controls=1');
  await expect(page.locator(toolbar)).toBeVisible();
  await expect(select(page, 'theme')).toHaveValue('smrt');
  await expect(select(page, 'scheme')).toHaveValue('light');
  await expect(page.getByLabel('Palette')).toHaveCount(1);
  await expect(page.getByLabel('Density')).toHaveValue('comfortable');
});

test('selects change their own param and drive the page', async ({ page }) => {
  await page.goto('/theme-gallery?theme=smrt&scheme=light&controls=1');
  await expect(page.locator(ready)).toBeVisible();
  const before = await primary(page);

  await select(page, 'theme').selectOption('glass');
  await expect(page).toHaveURL(/theme=glass/);
  await expect(page).toHaveURL(/scheme=light/);
  await expect(page).toHaveURL(/controls=1/);
  await expect(page.locator('[data-theme]').first()).toHaveAttribute(
    'data-theme',
    'glass',
  );

  await expect(page.locator(ready)).toBeVisible(); // hydrated
  await select(page, 'scheme').selectOption('dark');
  await expect(page).toHaveURL(/scheme=dark/);
  await expect(page.locator(ready)).toBeVisible(); // hydrated
  await expect(page).toHaveURL(/theme=glass/);
  await expect(page.locator('[data-color-scheme="dark"]').first()).toBeAttached();
  await expect(select(page, 'scheme')).toHaveValue('dark');

  await expect(page.locator(ready)).toBeVisible(); // hydrated
  await select(page, 'palette').selectOption('violet');
  await expect(page).toHaveURL(/palette=violet/);
  await expect(page.locator(ready)).toBeVisible(); // hydrated
  await expect(page).toHaveURL(/theme=glass/);
  await expect(page.locator('[data-palette="violet"]').first()).toBeAttached();
  await expect(select(page, 'palette')).toHaveValue('violet');
  const violet = await primary(page);
  expect(violet).not.toBe('');
  expect(violet).not.toBe(before);

  await select(page, 'density').selectOption('compact');
  await expect(page).toHaveURL(/density=compact/);
  await expect(page.locator(ready)).toBeVisible();
  await expect(page.locator(themeProvider)).toHaveAttribute('data-density', 'compact');
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
    theme: 'glass',
    scheme: 'dark',
    controls: '1',
    palette: 'violet',
    density: 'compact',
  });

  await select(page, 'scheme').selectOption('light');
  await expect(page).toHaveURL(/scheme=light/);
  await expect(page.locator(ready)).toBeVisible();
  await expect(select(page, 'density')).toHaveValue('compact');

  await page.goBack();
  await expect(page).toHaveURL(/scheme=dark/);
  await expect(select(page, 'density')).toHaveValue('compact');
  await page.goBack();
  await expect(page).toHaveURL(/scheme=dark/);
  await expect(page).not.toHaveURL(/density=/);
  await expect(page.locator(themeProvider)).toHaveAttribute('data-density', 'comfortable');
  await expect(select(page, 'density')).toHaveValue('comfortable');
});

test('palette select is disabled in place for happyvertical', async ({
  page,
}) => {
  await page.goto('/theme-gallery?theme=happyvertical&controls=1');
  await expect(select(page, 'palette')).toBeDisabled();
  await expect(select(page, 'palette')).toHaveAttribute('title', /fixed colours/);
});

test('toolbar height is identical across themes and schemes', async ({
  page,
}) => {
  const heights = new Set<number>();
  for (const [theme, scheme, extra] of [
    ['material', 'light', ''],
    ['glass', 'dark', '&palette=rose&density=compact'],
    ['studio', 'dark', ''],
    ['happyvertical', 'light', ''],
  ]) {
    await page.goto(
      `/theme-gallery?theme=${theme}&scheme=${scheme}${extra}&controls=1`,
    );
    await expect(page.locator(ready)).toBeVisible();
    const box = await page.locator(toolbar).boundingBox();
    heights.add(Math.round(box!.height));
  }
  expect(heights.size).toBe(1);
});

test('toolbar selects follow the gallery color scheme', async ({ page }) => {
  const styles = (control: ReturnType<typeof select>) =>
    control.evaluate((element) => {
      const { backgroundColor, color, colorScheme } = getComputedStyle(element);
      return { backgroundColor, color, colorScheme };
    });
  const themeSelect = select(page, 'theme');
  await page.goto('/theme-gallery?theme=smrt&scheme=light&controls=1');
  await expect(page.locator(ready)).toBeVisible();
  await expect(themeSelect).toHaveCSS('color-scheme', 'light');
  const light = await styles(themeSelect);

  await page.goto('/theme-gallery?theme=smrt&scheme=dark&controls=1');
  await expect(page.locator(ready)).toBeVisible();
  for (const control of ['theme', 'palette', 'scheme', 'density']) {
    const dark = await styles(select(page, control));
    expect(dark.colorScheme).toBe('dark');
    expect(dark.backgroundColor).not.toBe(light.backgroundColor);
    expect(dark.color).not.toBe(light.color);
  }
});

test('a stale stored smrt-theme does not override the URL', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'smrt-theme',
      JSON.stringify({
        preset: 'glass',
        colorScheme: 'dark',
        palette: 'rose',
        density: 'touch',
      }),
    );
  });
  await page.goto('/theme-gallery?theme=smrt&scheme=light&controls=1');
  await expect(page.locator(ready)).toBeVisible();
  await expect(page.locator('[data-theme]').first()).toHaveAttribute(
    'data-theme',
    'smrt',
  );
  await expect(page.locator('[data-color-scheme="light"]').first()).toBeAttached();
  await expect(page.locator('[data-palette="rose"]')).toHaveCount(0);
  await expect(page.locator(themeProvider)).toHaveAttribute('data-density', 'comfortable');

  await select(page, 'density').selectOption('compact');
  await expect(page).toHaveURL(/density=compact/);
  await expect(page.locator(ready)).toBeVisible();
  await expect(page.locator(themeProvider)).toHaveAttribute('data-density', 'compact');
});

test('the density URL defaults to comfortable for unknown values', async ({ page }) => {
  for (const query of ['', '&density=touch', '&density=bogus']) {
    await page.goto(`/theme-gallery?theme=native&controls=1${query}`);
    await expect(page.locator(ready)).toBeVisible();
    await expect(select(page, 'density')).toHaveValue('comfortable');
    await expect(page.locator(themeProvider)).toHaveAttribute('data-density', 'comfortable');
  }
});

for (const size of [
  { width: 1280, height: 900 },
  { width: 800, height: 900 },
  { width: 375, height: 812 },
]) {
  for (const theme of ['material', 'smrt']) {
    for (const scheme of ['light', 'dark']) {
      test(`toolbar is in view on load ${theme}-${scheme}-${size.width}`, async ({
        page,
      }) => {
        await page.setViewportSize(size);
        await page.goto(
          `/theme-gallery?theme=${theme}&scheme=${scheme}&controls=1`,
        );
        await expect(page.locator(ready)).toBeVisible();
        await page.waitForTimeout(300);
        const box = await page.locator(toolbar).boundingBox();
        expect(box).not.toBeNull();
        expect(box!.y).toBeGreaterThanOrEqual(0);
        expect(box!.y + box!.height).toBeLessThanOrEqual(size.height);
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(size.width);
        const overflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth >
            document.documentElement.clientWidth,
        );
        expect(overflow).toBe(false);
      });
    }
  }
}

for (const density of ['comfortable', 'compact']) {
  test(`virtualized table keeps phone cards in their rows before and after hydration at ${density} density`, async ({ browser, page, baseURL }) => {
    const viewport = { width: 375, height: 812 };
    const url = `/theme-gallery?theme=native&virtual-cards=${density}`;
    const ssr = await browser.newContext({ baseURL, viewport, javaScriptEnabled: false });
    try {
      const serverPage = await ssr.newPage();
      for (const surface of [serverPage, page]) {
        await surface.setViewportSize(viewport);
        await surface.goto(url);
        if (surface === page) await expect(surface.locator(ready)).toBeVisible();
        else await expect(surface.locator(ready)).toHaveCount(0);

        const dataRows = surface.getByRole('table', { name: 'Quarterly accounts' }).locator('tbody tr');
        await expect(dataRows).toHaveCount(4);
        await expect.poll(() => dataRows.evaluateAll((rows) =>
          rows.every((row, index) => {
            const box = row.getBoundingClientRect();
            const next = rows[index + 1]?.getBoundingClientRect();
            const lastCell = row.lastElementChild?.getBoundingClientRect();
            return (
              getComputedStyle(row).display === 'grid' &&
              box.height > 48 &&
              lastCell !== undefined &&
              lastCell.bottom <= box.bottom &&
              (!next || box.bottom <= next.top)
            );
          })
        )).toBe(true);
      }
    } finally {
      await ssr.close();
    }

    await page.setViewportSize({ width: 1280, height: 900 });
    const table = page.getByRole('table', { name: 'Quarterly accounts' });
    await expect(table).toHaveAttribute('aria-rowcount', '5');
    await expect(table.locator('[data-smrt-part="spacer"]')).toHaveCount(1);
    await expect(table.locator('tbody tr:not([aria-hidden])')).toHaveCount(1);
  });
}
