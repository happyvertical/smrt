// Run with NODE 26; RUNTIME_ROOT may point to an installed monorepo checkout.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
const root = process.env.RUNTIME_ROOT || resolve(import.meta.dirname, '../../..');
const require = createRequire(`${root}/package.json`);
const { createServer } = await import(require.resolve('vite'));
const { svelte } = await import(require.resolve('@sveltejs/vite-plugin-svelte'));
const { chromium } = require('@playwright/test');
const fixture = fileURLToPath(new URL('./fixture', import.meta.url));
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
    { find: /^@happyvertical\/smrt-ui\/i18n\/catalog$/, replacement: `${ui}/i18n/catalog.js` },
    { find: /^@happyvertical\/smrt-ui\/i18n\/format$/, replacement: `${ui}/i18n/format.js` },
    { find: /^@happyvertical\/smrt-ui\/i18n$/, replacement: `${ui}/i18n/index.js` },
    { find: /^@happyvertical\/smrt-ui$/, replacement: `${ui}/index.js` },
  ] },
  plugins: [resolveSvelte, svelte(), { name: 'fixture-ssr', configureServer(server) { server.middlewares.use((req, res, next) => { if (!req.url.startsWith('/fixture')) return next(); return renderFixture(req, res); }); } }], server: { port: 5193, fs: { allow: [root, resolve(fixture, '../../../../..')] } },
});
await server.listen();
const { render, App } = await server.ssrLoadModule(`${fixture}/server.js`);
for (const locale of ['en', 'es', 'unknown']) {
  const html = render(App, { props: { initialLocale: locale, populated: true } }).body;
  assert.ok(html.includes(locale === 'es' ? 'Últimas noticias' : 'Latest News'));
  assert.ok(html.includes('Original article'));
  assert.ok(html.includes('°C'));
  assert.ok(html.includes('72') && html.includes('°F'));
  assert.ok(html.includes('2026-01-02T01:00:00Z'));
  assert.ok(html.includes(locale === 'es' ? '1 de enero de 2026' : 'January 1, 2026'));
}
renderFixture = async (req, res) => {
  const props = { initialLocale: req.url.includes('es') ? 'es' : 'en', populated: req.url.includes('populated') };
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
  await page.goto('http://localhost:5193/fixture');
  await page.getByRole('heading', { name: 'Latest News' }).waitFor();
  assert.deepEqual(await page.locator('.temp').allTextContents(), ['1,235°C', '72°F']);
  await page.getByRole('button', { name: 'Switch fixture locale' }).click();
  await page.getByRole('heading', { name: 'Últimas noticias' }).waitFor();
  assert.equal(await page.locator('[aria-label="Tiempo actual"]').count(), 3);
  assert.equal(await page.locator('html').getAttribute('lang'), 'es');
  assert.equal(await page.locator('html').getAttribute('dir'), 'ltr');
  assert.deepEqual(await page.locator('.temp').allTextContents(), ['1235°C', '72°F']);
  assert.equal(await page.locator('.summary').textContent(), 'Upstream clear');
  await page.getByRole('button', { name: 'Switch fixture locale' }).click();
  await page.getByRole('heading', { name: 'Latest News' }).waitFor();
  assert.deepEqual(await page.locator('.temp').allTextContents(), ['1,235°C', '72°F']);
  await page.getByRole('button', { name: 'Switch fixture locale' }).click();
  await page.getByRole('heading', { name: 'Últimas noticias' }).waitFor();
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
  assert.deepEqual(errors, []);
  console.log('PASS SSR en/es/fallback; hydration; mounted locale switch; aria; upstream preservation; zoned dates; mobile expansion/RTL');
} finally { await browser.close(); await server.close(); }
