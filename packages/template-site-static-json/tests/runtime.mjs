// Run with NODE 26; RUNTIME_ROOT may point to an installed monorepo checkout.
import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
const root = process.env.RUNTIME_ROOT || resolve(import.meta.dirname, '../../..');
const require = createRequire(`${root}/package.json`);
const { createServer } = await import(require.resolve('vite'));
const { svelte } = await import(require.resolve('@sveltejs/vite-plugin-svelte'));
const { chromium } = require('@playwright/test');
const { JSDOM } = require('jsdom');
const fixture = fileURLToPath(new URL('./fixture', import.meta.url));
const template = resolve(fixture, '../../template');
const ui = `${root}/packages/smrt-ui/dist`;
const svelteRequire = createRequire(`${root}/packages/smrt-ui/package.json`);
const svelteRoot = resolve(svelteRequire.resolve('svelte/package.json'), '..');
const svelteExports = svelteRequire('svelte/package.json').exports;
const resolveSvelte = { name: 'fixture-svelte-resolution', enforce: 'pre', resolveId(id, importer, options) {
  if (id !== 'svelte' && !id.startsWith('svelte/')) return;
  const entry = svelteExports[id === 'svelte' ? '.' : `.${id.slice(6)}`];
  if (!entry) return;
  const target = typeof entry === 'string' ? entry : (!options?.ssr && entry.browser) || entry.default;
  if (target) return resolve(svelteRoot, target);
} }; 
let renderFixture;
const server = await createServer({
  configFile: false, root: fixture, ssr: { noExternal: true }, optimizeDeps: { noDiscovery: true, include: [] },
  resolve: { alias: [
    { find: /^#lib\//, replacement: `${template}/src/lib/` },
    { find: /^@happyvertical\/smrt-ui\/i18n\/catalog$/, replacement: `${ui}/i18n/catalog.js` },
    { find: /^@happyvertical\/smrt-ui\/i18n\/format$/, replacement: `${ui}/i18n/format.js` },
    { find: /^@happyvertical\/smrt-ui\/i18n$/, replacement: `${ui}/i18n/index.js` },
    { find: /^@happyvertical\/smrt-ui$/, replacement: `${ui}/index.js` },
  ] },
  plugins: [resolveSvelte, svelte(), { name: 'fixture-ssr', configureServer(server) { server.middlewares.use((req, res, next) => { if (!req.url.startsWith('/fixture')) return next(); return renderFixture(req, res); }); } }], server: { port: 5193, fs: { allow: [root, resolve(fixture, '../../../../..')] } },
});
await server.listen();
const { render, App } = await server.ssrLoadModule(`${fixture}/server.js`);
const title = {
  en: 'Community - Local News & Weather',
  es: 'Community - Noticias locales y tiempo',
};
const empty = {
  en: 'No news articles yet. Please check back soon.',
  es: 'Todavía no hay noticias. Vuelve a visitarnos pronto.',
};
const weatherName = { en: 'Current weather', es: 'Tiempo actual' };

async function verifyStockRoute() {
  const { default: Route } = await server.ssrLoadModule(`${fixture}/Route.svelte`);
  const layoutModule = pathToFileURL(`${template}/src/routes/+layout.server.ts`).href;
  const pageModule = pathToFileURL(`${template}/src/routes/+page.server.ts`).href;
  // The SSR fixture runs outside Kit's generated TypeScript project. Preserve
  // the actual route modules and resolve their extensionless Kit imports.
  const resolution = registerHooks({
    resolve(specifier, context, next) {
      if ([layoutModule, pageModule].includes(context.parentURL) && specifier === '../site.config') {
        return next('../site.config.ts', context);
      }
      return next(specifier, context);
    },
  });
  let loadLayout, loadPage;
  try {
    ({ load: loadLayout } = await import(layoutModule));
    ({ load: loadPage } = await import(pageModule));
  } finally {
    resolution.deregister();
  }
  const { handle } = await import(`${template}/src/hooks.server.ts`);
  const shell = await readFile(`${template}/src/app.html`, 'utf8');
  const site = await mkdtemp(resolve(tmpdir(), 'smrt-static-route-'));
  const cwd = process.cwd();
  const editorial = {
    title: 'Using %smrt.locale% & %smrt.direction%',
    description: 'Published %smrt.direction% <text>',
    nav: 'News %smrt.locale% %smrt.direction%',
  };
  try {
    await mkdir(`${site}/data`);
    await writeFile(`${site}/smrt.config.mjs`, 'export default ' + JSON.stringify({
      site: {
        name: 'Community',
        description: 'Editorial description',
        location: { name: 'Edmonton', timezone: 'America/Edmonton' },
        navigation: {
          primary: [{ label: editorial.nav, href: '/about/' }],
          footer: [{ label: editorial.nav, href: '/contact/' }],
        },
      },
    }));
    await writeFile(`${site}/data/contents.json`, JSON.stringify([{
      _meta_type: 'MeetingRecap',
      slug: 'story',
      category: 'news',
      title: editorial.title,
      description: editorial.description,
      publish_date: '2026-01-02T01:00:00Z',
    }]));
    process.chdir(site);
    const cases = [
      ['missing', undefined, undefined],
      ['blank', ' ', undefined],
      ['invalid', 'no reading', undefined],
      ['nonfinite', 'Infinity', undefined],
      ['zero', 0, '0°C'],
      ['string zero', '0', '0°C'],
      ['finite', -5.6, '-6°C'],
    ];
    for (const [name, reading, expected] of cases) {
      await writeFile(`${site}/data/events.json`, JSON.stringify([
        ['Monday (09:00)', reading],
        ['Monday (10:00)', 9],
      ].map(([name, temperature]) => ({
        _meta_type: 'WeatherForecast',
        name,
        _meta_data: { issuedAt: '2026-01-01T00:00:00Z', conditions: 'Publisher clear', temperature },
      }))));
      const layoutData = await loadLayout();
      const actual = layoutData.weather[0];
      const minimum = expected === undefined ? 9 : Math.min(9, Math.round(Number(reading)));
      const pageData = { ...await loadPage({ parent: async () => layoutData }), timeZone: layoutData.timeZone };
      const ssr = render(Route, { props: { layoutData, pageData } });
      const html = await handle({ event: {}, resolve: async (_event, options) =>
        options.transformPageChunk({
          html: shell.replace('%sveltekit.head%', () => ssr.head).replace('%sveltekit.body%', () => ssr.body),
          done: true,
        }),
      });
      const { window } = new JSDOM(html);
      try {
        const doc = window.document;
        assert.equal(doc.querySelector('.temp')?.textContent, expected, name);
        assert.equal(actual.high, 9, name);
        assert.equal(actual.low, minimum, name);
        assert.equal(doc.querySelector('.summary')?.textContent, 'Publisher clear', name);
        assert.equal(doc.documentElement.lang, layoutData.locale, name);
        assert.equal(doc.documentElement.dir, 'ltr', name);
        assert.equal(doc.querySelector('.article-card h2')?.textContent, editorial.title, name);
        assert.equal(doc.querySelector('.article-card .description')?.textContent, editorial.description, name);
        assert.equal(doc.querySelector('a[href="/about/"]')?.textContent, editorial.nav, name);
        assert.equal(doc.querySelector('a[href="/contact/"]')?.textContent, editorial.nav, name);
        assert.ok(html.includes('Published %smrt.direction% &lt;text'), name);
      } finally {
        window.close();
      }
    }
  } finally {
    process.chdir(cwd);
    await rm(site, { recursive: true, force: true });
  }
}

try {
  await verifyStockRoute();
  for (const locale of ['en', 'es', 'unknown']) {
    const expectedLocale = locale === 'es' ? 'es' : 'en';
    for (const populated of [true, false]) {
      const ssr = render(App, { props: { initialLocale: locale, populated } });
      const { window } = new JSDOM(`<!doctype html><head>${ssr.head}</head><body>${ssr.body}</body>`);
      try {
        const doc = window.document;
        assert.equal(doc.title, title[expectedLocale]);
        assert.equal(doc.querySelector('h1')?.textContent, locale === 'es' ? 'Últimas noticias' : 'Latest News');
        assert.deepEqual(
          [...doc.querySelectorAll('[role="group"].weather-header')].map((group) => group.getAttribute('aria-label')),
          [weatherName[expectedLocale], weatherName[expectedLocale], weatherName[expectedLocale]],
        );
        assert.deepEqual([...doc.querySelectorAll('.temp')].map((value) => value.textContent), [
          locale === 'es' ? '1235°C' : '1,235°C', '72°F',
        ]);
        if (populated) {
          assert.equal(doc.querySelector('.article-card h2')?.textContent, 'Original article');
          assert.equal(doc.querySelector('time')?.getAttribute('datetime'), '2026-01-02T01:00:00Z');
          assert.equal(doc.querySelector('time')?.textContent, locale === 'es' ? '1 de enero de 2026' : 'January 1, 2026');
        } else {
          assert.equal(doc.querySelector('.empty-state p')?.textContent, empty[expectedLocale]);
        }
      } finally {
        window.close();
      }
    }
  }
} catch (error) {
  await server.close();
  throw error;
}
renderFixture = async (req, res) => {
  const props = { initialLocale: req.url.includes('unknown') ? 'unknown' : req.url.includes('es') ? 'es' : 'en', populated: req.url.includes('populated') };
  const ssr = render(App, { props });
  res.setHeader('Content-Type', 'text/html');
  res.end(await server.transformIndexHtml(req.url, `<!doctype html><html><head>${ssr.head}</head><body><div id="app">${ssr.body}</div><script>window.fixtureProps=${JSON.stringify(props)}</script><script type="module" src="/client.js"></script></body></html>`));
};
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 780 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (/hydration/i.test(m.text())) errors.push(m.text()); });
  async function assertMountedCaptions(locale) {
    assert.equal(await page.title(), title[locale]);
    assert.equal(await page.locator('.empty-state p').textContent(), empty[locale]);
    assert.equal(await page.getByRole('group', { name: weatherName[locale], exact: true }).count(), 3);
  }

  await page.goto('http://localhost:5193/fixture');
  await page.getByRole('heading', { name: 'Latest News' }).waitFor();
  await assertMountedCaptions('en');
  assert.deepEqual(await page.locator('.temp').allTextContents(), ['1,235°C', '72°F']);
  await page.getByRole('button', { name: 'Switch fixture locale' }).click();
  await page.getByRole('heading', { name: 'Últimas noticias' }).waitFor();
  await assertMountedCaptions('es');
  assert.equal(await page.locator('html').getAttribute('lang'), 'es');
  assert.equal(await page.locator('html').getAttribute('dir'), 'ltr');
  assert.deepEqual(await page.locator('.temp').allTextContents(), ['1235°C', '72°F']);
  assert.equal(await page.locator('.summary').textContent(), 'Upstream clear');
  await page.getByRole('button', { name: 'Switch fixture locale' }).click();
  await page.getByRole('heading', { name: 'Latest News' }).waitFor();
  await assertMountedCaptions('en');
  assert.deepEqual(await page.locator('.temp').allTextContents(), ['1,235°C', '72°F']);
  await page.getByRole('button', { name: 'Switch fixture locale' }).click();
  await page.getByRole('heading', { name: 'Últimas noticias' }).waitFor();
  await assertMountedCaptions('es');
  assert.deepEqual(await page.locator('.temp').allTextContents(), ['1235°C', '72°F']);
  await page.screenshot({ path: '/tmp/static-template-es.png', fullPage: true });
  await page.getByRole('button', { name: 'Expand RTL fixture' }).click();
  assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
  assert.deepEqual(await page.locator('.temp').allTextContents(), ['1235°C', '72°F']);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: '/tmp/static-template-rtl.png', fullPage: true });
  await page.goto('http://localhost:5193/fixture-es-populated');
  await page.getByRole('heading', { name: 'Últimas noticias' }).waitFor();
  assert.equal(await page.locator('time').textContent(), '1 de enero de 2026');
  await page.getByRole('button', { name: 'Switch fixture locale' }).click();
  await page.getByRole('heading', { name: 'Latest News' }).waitFor();
  assert.deepEqual(await page.locator('.temp').allTextContents(), ['1,235°C', '72°F']);
  assert.equal(await page.locator('time').textContent(), 'January 1, 2026');
  await page.goto('http://localhost:5193/fixture-unknown');
  await page.getByRole('heading', { name: 'Latest News' }).waitFor();
  await assertMountedCaptions('en');
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  assert.deepEqual(errors, []);
  console.log('PASS stock route forecast availability and publisher strings; SSR en/es/fallback titles, weather names and empty copy; hydration and mounted switch; zoned dates; mobile expansion/RTL');
} finally { await browser.close(); await server.close(); }
