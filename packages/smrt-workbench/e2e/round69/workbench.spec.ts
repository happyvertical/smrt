import { expect, type Page, test } from '@playwright/test';

const moduleNav = (page: Page) =>
  page.locator(
    '.smrt-workbench-host__node-selected .smrt-workbench-host__section-list',
  );

const selectRoute = (page: Page, id: string) =>
  page.locator(`[data-workbench-route-entry="@fixture/widgets:${id}"]`).click();

const switchLocale = (page: Page) =>
  page.getByRole('button', { name: 'Switch fixture locale' }).click();

test.beforeEach(async ({ page }) => {
  await page.goto('/e2e/round69/');
  await expect(page.locator('.smrt-workbench-host__root')).toHaveAttribute(
    'data-hydrated',
    'true',
  );
});

test('preserves resolved descriptions and localizes only absent version and type', async ({
  page,
}) => {
  const index = page.getByTestId('workbench-package-index');
  await expect(index.getByRole('button', { name: /widgets/ })).toContainText(
    'unversioned',
  );
  await switchLocale(page);
  await expect
    .soft(index.getByRole('button', { name: /widgets/ }))
    .toContainText('sin versión');
  await expect(
    index.getByRole('button', { name: /^@fixture\/versioned / }),
  ).toContainText('2.3.4-rc.1');
  await expect(
    index.getByRole('button', { name: /^@fixture\/literal-version / }),
  ).toContainText('unversioned');

  await moduleNav(page)
    .getByRole('button', { name: 'API', exact: true })
    .click();
  const objects = page.getByTestId('workbench-api-objects');
  await objects.locator('summary').click();
  await expect
    .soft(objects.getByText('Authored field help', { exact: true }))
    .toBeVisible();
  await expect
    .soft(objects.getByText('desconocido', { exact: true }))
    .toBeVisible();
  await expect(
    objects.getByText('custom_wire_type', { exact: true }),
  ).toBeVisible();
  await expect
    .soft(objects.getByText('unknown', { exact: true }))
    .toHaveCount(1);

  for (const [tab, description, parameter, identifier] of [
    [
      'rest',
      'Authored REST endpoint help',
      'Authored REST parameter help',
      '/api/widgets',
    ],
    [
      'cli',
      'Authored CLI command help',
      'Authored CLI parameter help',
      'widget:get',
    ],
    [
      'mcp',
      'Authored MCP tool help',
      'Authored MCP parameter help',
      'widget_list',
    ],
  ]) {
    await page.getByTestId(`workbench-api-tab-${tab}`).click();
    const panel = page.getByTestId(`workbench-api-${tab}`);
    await expect
      .soft(panel.getByText(description, { exact: true }))
      .toBeVisible();
    await expect
      .soft(panel.getByText(parameter, { exact: true }))
      .toBeVisible();
    await expect(panel.getByText(identifier, { exact: true })).toBeVisible();
    await expect.soft(panel).not.toContainText('fixture.missing.');
    if (tab === 'rest') {
      await expect(
        panel.getByText('Límite 10.000', { exact: true }),
      ).toBeVisible();
    }
  }
});

test('renders localized module examples and document titles with their declared variables', async ({
  page,
}) => {
  await moduleNav(page)
    .getByRole('button', { name: 'Examples', exact: true })
    .click();
  const examples = page.getByTestId('workbench-tab-examples');
  await expect
    .soft(examples.getByRole('heading', { name: 'README example 2' }))
    .toBeVisible();
  await expect(
    examples.getByText('const widget = 1;', { exact: true }),
  ).toBeVisible();
  await switchLocale(page);
  await expect
    .soft(examples.getByRole('heading', { name: 'Ejemplo 2 de README' }))
    .toBeVisible();
  await expect
    .soft(page.getByText('Módulo para 10.000 componentes', { exact: true }))
    .toBeVisible();

  await page.goto('/e2e/round69/?package');
  const docs = page.getByTestId('workbench-document-view');
  await expect(docs).toContainText('Unchanged document source.');
  await expect
    .soft(docs.getByRole('heading', { name: 'Document 10,000' }))
    .toBeVisible();
  await switchLocale(page);
  await expect
    .soft(docs.getByRole('heading', { name: 'Documento 10.000' }))
    .toBeVisible();
});

test('keeps the same mounted draft and one load on locale changes', async ({
  page,
}) => {
  await selectRoute(page, 'draft');
  const draft = page.getByRole('textbox', { name: 'Route draft' });
  await draft.fill('Edited native draft');
  const original = await draft.elementHandle();
  const stage = page.getByTestId('workbench-route-stage');
  const literalRoute = page.locator(
    '[data-workbench-route-entry="@fixture/widgets:alternate"]',
  );
  await expect.soft(literalRoute).toHaveText('Alternate route');
  await expect
    .soft(
      stage.getByRole('heading', {
        name: 'Draft route 10,000 (SKU 0001, 0.0001, 0.0002, -0.0001, 0)',
        exact: true,
      }),
    )
    .toBeVisible();
  await expect(page.getByLabel('Bound draft')).toHaveText(
    'Edited native draft',
  );
  await expect(page.getByLabel('Draft loads')).toHaveText('1');

  await switchLocale(page);
  await expect.soft(literalRoute).toHaveText('Alternate route');
  await expect
    .soft(
      stage.getByRole('heading', {
        name: 'Ruta de borrador 10.000 (SKU 0001, 0,0001, 0,0002, -0,0001, 0)',
        exact: true,
      }),
    )
    .toBeVisible();
  await expect
    .soft(stage.getByText('Ruta para Widget', { exact: true }))
    .toBeVisible();
  await expect.soft(draft).toHaveValue('Edited native draft');
  await expect
    .soft(page.getByLabel('Bound draft'))
    .toHaveText('Edited native draft');
  await expect.soft(page.getByLabel('Draft loads')).toHaveText('1');
  expect.soft(await original?.evaluate((node) => node.isConnected)).toBe(true);
  await expect(stage.getByText('/draft', { exact: true })).toBeVisible();

  await switchLocale(page);
  await expect.soft(draft).toHaveValue('Edited native draft');
  await expect.soft(page.getByLabel('Draft loads')).toHaveText('1');
});

test('resets real route, loader, module and project changes', async ({
  page,
}) => {
  await selectRoute(page, 'draft');
  const draft = page.getByRole('textbox', { name: 'Route draft' });
  await draft.fill('Initial draft');
  await selectRoute(page, 'alternate');
  await expect(page.getByTestId('route-implementation')).toHaveText(
    'Alternate implementation',
  );
  await expect(draft).toHaveValue('');
  await selectRoute(page, 'draft');
  await draft.fill('Before replacement');
  await page.getByRole('button', { name: 'Replace draft loader' }).click();
  await expect(page.getByTestId('route-implementation')).toHaveText(
    'Replacement implementation',
  );
  await expect(draft).toHaveValue('');

  await draft.fill('Before same-loader module replacement');
  await page.getByRole('button', { name: 'Replace module source' }).click();
  await expect(page.getByLabel('Replacement loads')).toHaveText('2');
  await expect(draft).toHaveValue('');

  await draft.fill('Before project replacement');
  await page.getByRole('button', { name: 'Replace project source' }).click();
  await expect.soft(page.getByLabel('Replacement loads')).toHaveText('3');
  await expect.soft(draft).toHaveValue('');
});

test('keeps a pending locale-only load and ignores its result after a real selection change', async ({
  page,
}) => {
  await selectRoute(page, 'delayed');
  await expect(page.getByLabel('Delayed loads')).toHaveText('1');
  await switchLocale(page);
  await expect.soft(page.getByLabel('Delayed loads')).toHaveText('1');
  await selectRoute(page, 'alternate');
  await expect(page.getByTestId('route-implementation')).toHaveText(
    'Alternate implementation',
  );
  const draft = page.getByRole('textbox', { name: 'Route draft' });
  await draft.fill('Latest selection');
  await page.getByRole('button', { name: 'Resolve delayed loader' }).click();
  await expect
    .poll(async () =>
      Number(await page.getByLabel('Delayed settlements').textContent()),
    )
    .toBeGreaterThan(0);
  await expect(page.getByTestId('route-implementation')).toHaveText(
    'Alternate implementation',
  );
  await expect(draft).toHaveValue('Latest selection');
});
