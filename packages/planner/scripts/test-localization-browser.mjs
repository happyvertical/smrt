import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { chromeExecutable } from './chrome.mjs';

const evidence = process.env.PLANNER_LOCALIZATION_EVIDENCE;
if (evidence) await mkdir(evidence, { recursive: true });
const server = await createServer({
  configFile: false,
  root: resolve(import.meta.dirname, '..'),
  plugins: [svelte({ configFile: false }), {
    name: 'planner-localization-fixture',
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        if (request.url !== '/__localization') return next();
        try {
          const { renderPage } = await server.ssrLoadModule('/tests/localization-browser-server.ts');
          const rendered = renderPage('es');
          const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${rendered.head}<style>body{margin:0;padding:1rem;font-family:system-ui}main{max-width:48rem;margin:auto;display:grid;gap:1rem}*{box-sizing:border-box}button,a{overflow-wrap:anywhere}textarea{max-width:100%}</style></head><body><div id="app">${rendered.body}</div><script type="module" src="/tests/localization-browser-client.ts"></script></body></html>`;
          if (evidence) await writeFile(resolve(evidence, 'server-es.html'), html);
          response.setHeader('Content-Type', 'text/html');
          response.end(await server.transformIndexHtml('/__localization', html));
        } catch (error) { response.statusCode = 500; response.end(String(error.stack)); }
      });
    },
  }],
  resolve: { dedupe: ['svelte', '@happyvertical/smrt-ui'] },
  server: { host: '127.0.0.1', port: 0 },
});
await server.listen();
const browser = await chromium.launch({ executablePath: chromeExecutable('planner localization'), headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 900 } });
  const failures = [];
  page.on('pageerror', (error) => failures.push(error.message));
  page.on('console', (message) => { if (/hydration_mismatch|hydration_attribute_changed|hydration_html_changed/.test(message.text())) failures.push(message.text()); });
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/__localization`);
  await page.waitForFunction(() => window.plannerHydrated);
  assert.equal(await page.locator('h2').textContent(), 'Especificaciones');
  assert.equal(await page.locator('a').first().getAttribute('aria-label'), 'Ayuda de Mi café {name}');
  await page.locator('button').first().click();
  await page.getByRole('button', { name: 'Copiado' }).waitFor();
  await page.evaluate(() => window.plannerLocale('en'));
  assert.equal(await page.locator('h2').textContent(), 'Specs');
  await page.getByRole('button', { name: 'Copied' }).waitFor();
  await page.evaluate(() => window.plannerLocale('es'));
  if (evidence) await page.screenshot({ path: resolve(evidence, 'spanish-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 360, height: 900 });
  await page.evaluate(async () => { document.documentElement.dir = 'rtl'; await window.plannerLocale('es', true); });
  assert.equal(await page.locator('a').first().getAttribute('aria-label'), 'Ayuda de Mi café {name} — Ayuda de Mi café {name} — Ayuda de Mi café {name}');
  if(evidence) {
    await page.screenshot({path:resolve(evidence,'mobile-before-assertion.png'),fullPage:true});
    await writeFile(resolve(evidence,'overflow.json'),JSON.stringify(await page.locator('*').evaluateAll((nodes)=>nodes.map((node)=>{const r=node.getBoundingClientRect();return {tag:node.tagName,class:node.className,text:node.textContent?.slice(0,80),left:r.left,right:r.right,width:r.width};}).filter((r)=>r.left < -1 || r.right > 361)),null,2));
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const buttons = await page.locator('button').evaluateAll((buttons) => buttons.map((button) => { const rect = button.getBoundingClientRect(); return { left: rect.left, right: rect.right, width: rect.width, height: rect.height }; }));
  assert.ok(buttons.every((rect) => rect.left >= 0 && rect.right <= 360 && rect.width > 0 && rect.height > 0));
  await page.locator('button').first().focus();
  assert.equal(await page.locator('button').first().evaluate((button) => button === document.activeElement), true);
  if (evidence) {
    await page.screenshot({ path: resolve(evidence, 'spanish-expanded-rtl-mobile.png'), fullPage: true });
    await writeFile(resolve(evidence, 'browser-evidence.json'), JSON.stringify({ failures, width: 360, dir: 'rtl', expansion: 3, buttons, scrollWidth: await page.evaluate(() => document.documentElement.scrollWidth) }, null, 2));
  }
  assert.deepEqual(failures, []);
  console.log('PASS: SSR hydration, mounted locale switching, user placeholders, Spanish expansion and RTL at 360px');
} finally { await browser.close(); await server.close(); }
