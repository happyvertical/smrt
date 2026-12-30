import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { build, createLogger } from 'vite';

const packageDir = fileURLToPath(new URL('..', import.meta.url));
const logger = createLogger('warn');
const warn = logger.warn.bind(logger);
const externalized = [];
logger.warn = (message, options) => {
  if (message.includes('externalized for browser compatibility')) {
    externalized.push(message);
  }
  warn(message, options);
};
const bundle = await build({
  configFile: false,
  root: packageDir,
  customLogger: logger,
  logLevel: 'warn',
  build: {
    target: 'es2022',
    write: false,
    reportCompressedSize: false,
    rollupOptions: {
      input: resolve(packageDir, 'scripts/browser-local-context.ts'),
      // The native SQLite profile does not load core's optional PGlite peer.
      external: ['@electric-sql/pglite'],
      output: { entryFileNames: 'entry.js' },
    },
  },
});
if (externalized.length) throw new Error(externalized.join('\n'));

const files = new Map(
  bundle.output.map((item) => [
    `/${item.fileName}`,
    item.type === 'chunk' ? item.code : item.source,
  ]),
);
const browser = await chromium.launch({
  executablePath:
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || chromium.executablePath(),
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
  await page.route('https://tenancy.test/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') {
      await route.fulfill({
        contentType: 'text/html',
        body: '<body><script type="module" src="/entry.js"></script></body>',
      });
      return;
    }
    const body = files.get(path);
    await route.fulfill({
      status: body === undefined ? 404 : 200,
      contentType: 'text/javascript',
      body,
    });
  });
  await page.goto('https://tenancy.test/');
  await page
    .waitForFunction(() => document.body.textContent === 'Browser local tenancy passed')
    .catch(() => {
      throw new Error(errors.join('\n') || 'Browser local probe did not finish');
    });
  if (errors.length) throw new Error(errors.join('\n'));
  console.log(await page.evaluate(() => document.body.textContent));
} finally {
  await browser.close();
}
