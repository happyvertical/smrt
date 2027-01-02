import { expect, test } from '@playwright/test';
import { compile, serve } from './fixture.js';

let bundle: Awaited<ReturnType<typeof compile>>;
let app: Awaited<ReturnType<typeof serve>>;

test.beforeAll(async () => {
  bundle = await compile();
});
test.afterAll(async () => {
  await bundle?.close();
});
test.beforeEach(async ({ context }) => {
  app = await serve(bundle);
  await context.addCookies([app.session()]);
});
test.afterEach(async () => {
  await app?.close();
});

const unchanged = { path: '/summary', conditional: true, kind: 'unchanged' };
const body = { path: '/summary', conditional: false, kind: 'data' };

test('hydrates the original server node and admits both protected projections without duplicate bodies', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const script = Promise.withResolvers<void>();
  await page.route('**/client.js', async (route) => {
    await script.promise;
    await route.continue();
  });
  const release = app.hold('/summary');
  const html = await page.goto(app.url, { waitUntil: 'commit' });
  expect(html?.headers()['cache-control']).toBe('private, no-store');
  const output = page.locator('output');
  await expect(output).toHaveText('First');
  const serverNode = await output.elementHandle();
  expect(app.reads).toEqual([]);
  script.resolve();
  await expect(page.locator('main')).toHaveAttribute('data-mounted', 'true');
  await expect.poll(() => app.reads).toEqual([unchanged]);
  await expect(output).toHaveText('First');
  expect(await serverNode?.evaluate((node) => node.isConnected)).toBe(true);
  await expect(page.locator('#bootstrap')).toHaveCount(0);
  release();
  await expect(
    page.getByRole('button', { name: 'Refresh diagnostics' }),
  ).toBeEnabled();
  await page.getByRole('button', { name: 'Refresh diagnostics' }).click();
  const inspection = page.locator('section');
  await expect(inspection).toContainText('notes.summary');
  await expect(inspection).not.toContainText(/ann|north|home|First/);
  const admit = app.hold('/notes');
  await page.getByText('Load notes').click();
  await expect
    .poll(() => app.reads)
    .toEqual([unchanged, { ...unchanged, path: '/notes' }]);
  await expect(page.locator('li')).toHaveCount(0);
  admit();
  await expect(page.locator('li')).toHaveText('First');
  expect(
    await page.evaluate(async () => ({
      storage: [localStorage.length, sessionStorage.length],
      databases: await indexedDB.databases(),
      caches: await caches.keys(),
      cookie: document.cookie,
    })),
  ).toEqual({ storage: [0, 0], databases: [], caches: [], cookie: '' });
  expect(errors).toEqual([]);
});

test('opens a parked destination and revisits both routes with conditional reads', async ({
  page,
}) => {
  await page.goto(`${app.url}/?preload`);
  await expect.poll(() => app.reads).toEqual([unchanged, body]);
  const refresh = page.getByRole('button', { name: 'Refresh diagnostics' });
  const inspection = page.locator('section');
  await expect
    .poll(async () => {
      await refresh.click();
      return inspection.textContent();
    })
    .toContain('idle');
  await expect(inspection).toContainText('notes.detail');
  await page.getByRole('button', { name: 'Detail' }).click();
  await expect(page.locator('output')).toHaveText('First');
  await page.getByRole('button', { name: 'List' }).click();
  await expect(page.locator('output')).toHaveText('First');
  await page.getByRole('button', { name: 'Detail' }).click();
  await expect(page.locator('output')).toHaveText('First');
  expect(app.reads).toEqual([unchanged, body, unchanged, unchanged, unchanged]);
});

test('joins a pending speculative read, then requires fresh admission before a protected reveal', async ({
  page,
}) => {
  const finishPreload = app.hold('/summary', 1);
  await page.goto(`${app.url}/?preload`);
  await expect.poll(() => app.reads).toEqual([unchanged, body]);
  await expect(page.locator('output')).toHaveText('First');
  await page.getByText('Detail').click();
  await expect(page.locator('output')).toHaveText('loading');
  expect(app.reads).toEqual([unchanged, body]);
  const admit = app.hold('/summary');
  finishPreload();
  await expect.poll(() => app.reads).toEqual([unchanged, body, unchanged]);
  await expect(page.locator('output')).toHaveText('loading');
  admit();
  await expect(page.locator('output')).toHaveText('First');
});

for (const [caseName, mutate] of [
  [
    'expired',
    (html: string) => html.replace(/"issuedAt":\d+/g, '"issuedAt":1'),
  ],
  ['malformed', (html: string) => html.replace('"count":1', '"count":"bad"')],
  [
    'foreign',
    (html: string) =>
      html.replace(/("summary":.*?"principal":)"ann"/, '$1"ben"'),
  ],
] as const) {
  test(`rejects the ${caseName} bootstrap and recovers through an ordinary read`, async ({
    page,
  }) => {
    await page.route(app.url, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: mutate(await response.text()) });
    });
    const release = app.hold('/summary');
    await page.goto(app.url);
    await expect.poll(() => app.reads).toEqual([body]);
    await expect(page.locator('output')).toHaveText('loading');
    release();
    await expect(page.locator('output')).toHaveText('First');
  });
}

test('replaces changed view and collection representations on conditional admission', async ({
  page,
}) => {
  await page.route('**/client.js', async (route) => {
    await app.write('Updated', false);
    await route.continue();
  });
  await page.goto(app.url);
  await expect(page.locator('output')).toHaveText('Updated');
  await page.getByText('Load notes').click();
  await expect(page.locator('li')).toHaveText(['First', 'Updated']);
  expect(app.reads).toEqual([
    { ...unchanged, kind: 'data' },
    { ...unchanged, path: '/notes', kind: 'data' },
  ]);
});

test('never returns SSR content to a different actor, tenant, learner or target', async ({
  page,
  context,
}) => {
  for (const [id, folder] of [
    ['two', 'home'],
    ['three', 'home'],
    ['four', 'home'],
    ['one', 'other'],
  ] as const) {
    await context.addCookies([app.session(id, folder)]);
    const response = await page.goto(app.url);
    expect(response?.status()).toBe(403);
    expect(await response?.text()).toBe('');
  }
  expect(app.reads).toEqual([]);
});

test('ignores a late admission after live invalidation and recovers a missed change on reconnect', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const release = app.hold('/summary');
  await page.goto(app.url);
  await expect.poll(() => app.streams).toBe(1);
  await expect.poll(() => app.reads).toEqual([unchanged]);
  const refresh = app.hold('/summary');
  await app.write('Second');
  await expect.poll(() => app.reads).toEqual([unchanged, body]);
  await expect(page.locator('output')).toHaveText('loading');
  refresh();
  await expect(page.locator('output')).toHaveText('Second');
  release();
  const reconnect = app.hold('/events');
  app.disconnect();
  await expect.poll(() => app.connections).toBe(2);
  await expect.poll(() => app.reads).toEqual([unchanged, body, body]);
  await app.write('Third', false);
  const resumed = page.waitForResponse((response) =>
    response.url().includes('/summary'),
  );
  reconnect();
  await expect.poll(() => app.reads).toEqual([unchanged, body, body, body]);
  expect(await (await resumed).json()).toMatchObject({
    value: { latest: 'Third' },
  });
  await page.getByRole('button', { name: 'Refresh diagnostics' }).click();
  await expect(page.locator('section')).toContainText('network');
  expect(errors).toEqual([]);
  await expect(page.locator('output')).toHaveText('Third');
});

test('revocation clears the screen and inspection, and a new session gets a fresh owner', async ({
  page,
  context,
}) => {
  const finishPreload = app.hold('/summary', 1);
  await page.goto(`${app.url}/?preload`);
  await expect.poll(() => app.reads).toEqual([unchanged, body]);
  await expect(page.locator('output')).toHaveText('First');
  await page.getByText('Load notes').click();
  await expect(page.locator('li')).toHaveText('First');
  await page.getByText('Detail').click();
  await expect(page.locator('output')).toHaveText('loading');
  app.service.revoke('one');
  finishPreload();
  await expect(page.locator('output')).toHaveText('denied');
  expect(app.reads.at(-1)).toEqual({ ...unchanged, kind: 'denied' });
  await expect(page.locator('li')).toHaveCount(0);
  await expect(page.locator('section')).toContainText(
    'Diagnostics unavailable',
  );
  await expect.poll(() => app.streams).toBe(0);
  await context.addCookies([app.session('two', 'other')]);
  await page.getByText('Leave').click();
  await expect(page.locator('output')).toHaveText('Private');
  await expect.poll(() => app.reads.at(-1)).toEqual(unchanged);
  await expect(page.locator('body')).not.toContainText('First');
});
