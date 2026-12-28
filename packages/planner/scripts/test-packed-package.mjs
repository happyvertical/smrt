import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { moduleImports } from '../../../scripts/verify-packed-planner.mjs';
import { chromeExecutable } from './chrome.mjs';
import {
  checkAdapterNode,
  copyAdapterNodeFixture,
} from './test-packed-adapter-node.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const packageJson = JSON.parse(
  readFileSync(resolve(root, 'package.json'), 'utf8'),
);
const suppliedTarball =
  process.argv.slice(2).find((argument) => argument !== '--') ??
  process.env.PACKED_TARBALL;

if (!suppliedTarball) {
  console.error(
    'usage: pnpm test:package -- /absolute/path/to/smrt-planner-<version>.tgz',
  );
  process.exit(2);
}

const tarball = resolve(suppliedTarball);
if (!existsSync(tarball)) {
  console.error(`packed package not found: ${tarball}`);
  process.exit(2);
}

const appContents = execFileSync('tar', ['-tzf', tarball], { encoding: 'utf8' })
  .trim()
  .split('\n')
  .filter((entry) => entry.startsWith('package/app/_app/immutable/'))
  .map((entry) => entry.slice('package/app/'.length));
const sharedRuntimes = appContents.filter((entry) =>
  /^_app\/immutable\/vendor\/web-llm-[a-f0-9]{64}\.js$/.test(entry),
);
const [runtimePath] = sharedRuntimes;
if (sharedRuntimes.length !== 1) {
  throw new Error(`expected one shared hosted WebLLM runtime, found ${sharedRuntimes.length}`);
}
const [workerPath] = appContents.filter((entry) =>
  /^_app\/immutable\/workers\/llm\.worker-[\w-]+\.js$/.test(entry),
);
if (!workerPath) throw new Error('the packed hosted WebLLM worker is missing');
const workerImport = posix.relative(posix.dirname(workerPath), runtimePath);
const worker = execFileSync('tar', ['-xzOf', tarball, `package/app/${workerPath}`], {
  encoding: 'utf8',
});
if (!moduleImports(worker).includes(workerImport)) {
  throw new Error('the module worker does not import the shared WebLLM runtime');
}
const licensePaths = appContents.filter((entry) =>
  /^_app\/immutable\/vendor\/web-llm-LICENSE-[a-f0-9]{64}\.txt$/.test(entry),
);
const [licensePath] = licensePaths;
if (licensePaths.length !== 1) {
  throw new Error('expected one content-addressed packaged WebLLM license');
}

const consumer = mkdtempSync(resolve(tmpdir(), 'smrt-planner-consumer-'));

function checkHostedRuntime(site) {
  const source = readFileSync(resolve(site, runtimePath));
  const hash = createHash('sha256').update(source).digest('hex');
  if (basename(runtimePath) !== `web-llm-${hash}.js`) {
    throw new Error('the packaged WebLLM filename does not match its content');
  }
  const license = readFileSync(resolve(site, licensePath));
  const licenseHash = createHash('sha256').update(license).digest('hex');
  if (
    basename(licensePath) !== `web-llm-LICENSE-${licenseHash}.txt` ||
    !license.toString('utf8').includes('Apache License')
  ) {
    throw new Error('the packaged WebLLM license does not match its content');
  }
  const clientReferencesRuntime = appContents.some((entry) => {
    if (posix.dirname(entry) !== '_app/immutable/chunks' || !entry.endsWith('.js')) {
      return false;
    }
    const reference = posix.relative(posix.dirname(entry), runtimePath);
    return readFileSync(resolve(site, entry), 'utf8').includes(reference);
  });
  if (!clientReferencesRuntime) {
    throw new Error('the Planner page does not import the shared WebLLM runtime');
  }
}

async function probeHostedRuntime(page, origin, prefix) {
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
  await page.goto(`${origin}${prefix}/web-llm-probe.html`);
  await page.evaluate(
    async ({ vendor, worker }) => {
      const module = await import(vendor);
      for (const name of [
        'CreateMLCEngine',
        'CreateWebWorkerMLCEngine',
        'WebWorkerMLCEngineHandler',
      ]) {
        if (typeof module[name] !== 'function') {
          throw new Error(`shared WebLLM export is missing: ${name}`);
        }
      }
      const endpoint = new Worker(worker, { type: 'module' });
      try {
        const client = new module.WebWorkerMLCEngine(endpoint);
        await Promise.race([
          client.unload(),
          new Promise((_, reject) => {
            setTimeout(() => reject(new Error('WebLLM worker did not reply')), 10_000);
          }),
        ]);
      } finally {
        endpoint.terminate();
      }
    },
    {
      vendor: `${prefix}/${runtimePath}`,
      worker: `${prefix}/${workerPath}`,
    },
  );
}



const contentType = (file) =>
  file.endsWith('.html')
    ? 'text/html; charset=utf-8'
    : file.endsWith('.js')
      ? 'text/javascript; charset=utf-8'
      : file.endsWith('.css')
        ? 'text/css; charset=utf-8'
        : file.endsWith('.json')
          ? 'application/json; charset=utf-8'
          : file.endsWith('.wasm')
            ? 'application/wasm'
            : 'application/octet-stream';

const runtimeCsp =
  "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'";

async function browserContract(rootSite, site) {
  const executablePath = chromeExecutable('test:package');
  const providerRequests = [];
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/provider/v1/chat/completions') {
      let body = '';
      for await (const chunk of request) body += chunk;
      providerRequests.push({
        body,
        authorization: request.headers.authorization ?? '',
      });
      response.writeHead(401, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: 'credential rejected' }));
      return;
    }
    const prefix = url.pathname.startsWith('/plan/') ? '/plan' : '';
    const path = url.pathname.slice(prefix.length);
    if (path === '/web-llm-probe.html') {
      response.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': runtimeCsp,
      });
      response.end('<!doctype html><title>Packaged WebLLM</title>');
      return;
    }
    if (!prefix && !path.startsWith('/_app/')) {
      response.writeHead(404).end();
      return;
    }
    const directory = prefix ? site : rootSite;
    const relativePath = path.replace(/^\/+/, '');
    let file = resolve(
      directory,
      !relativePath
        ? 'index.html'
        : relativePath.endsWith('/')
          ? `${relativePath}index.html`
          : relativePath,
    );
    if (!existsSync(file) && !basename(relativePath).includes('.')) {
      file = resolve(directory, '404.html');
    }
    if (!existsSync(file)) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      'content-type': contentType(file),
      ...(relativePath === workerPath && { 'content-security-policy': runtimeCsp }),
    });
    response.end(readFileSync(file));
  });
  await new Promise((accept) => server.listen(Number(process.env.PLANNER_TEST_PORT ?? 0), '127.0.0.1', accept));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('test server failed');
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox'],
  });
  try {
    const page = await browser.newPage();
    const requests = [];
    page.on('request', (request) => requests.push(request.url()));
    const nested = `${origin}/plan/m/products/Product/missing`;
    const navigation = await page.goto(nested, { waitUntil: 'networkidle' });
    if (navigation?.status() !== 200) throw new Error('nested fallback did not answer 200');
    await page.getByRole('link', { name: 'Planner' }).first().waitFor();
    if (requests.some((url) => new URL(url).pathname.startsWith('/_app/'))) {
      throw new Error('fallback requested a root-level app asset');
    }
    if (!requests.some((url) => new URL(url).pathname.startsWith('/plan/_app/'))) {
      throw new Error('fallback did not request prefixed app assets');
    }
    const plannerLink = page.getByRole('link', { name: 'Planner' }).first();
    const plannerHref = await plannerLink.getAttribute('href');
    if (!plannerHref?.startsWith('/plan/')) {
      throw new Error(`in-app link lost the base prefix: ${plannerHref}`);
    }
    await Promise.all([
      page.waitForURL((url) => url.pathname === '/plan/'),
      plannerLink.click(),
    ]);
    await page.goto(nested, { waitUntil: 'networkidle' });
    await page.goBack({ waitUntil: 'networkidle' });
    if (!new URL(page.url()).pathname.startsWith('/plan/')) {
      throw new Error('back navigation lost the base prefix');
    }
    await page.goForward({ waitUntil: 'networkidle' });
    if (
      new URL(page.url()).pathname.replace(/\/$/, '') !==
      '/plan/m/products/Product/missing'
    ) {
      throw new Error(`forward navigation lost the nested URL: ${page.url()}`);
    }

    await page.goto(`${origin}/plan/ai/`, { waitUntil: 'networkidle' });
    const mode = page.getByLabel('Assistant mode');
    if ((await mode.inputValue()) !== 'byo') throw new Error('BYO was not initial');
    await mode.selectOption('browser');
    if ((await mode.inputValue()) !== 'browser') throw new Error('WebLLM selection failed');
    if (requests.some((url) => /huggingface|mlc\.ai|wasm\/model/i.test(url))) {
      throw new Error('selecting WebLLM started a model download');
    }
    if (
      requests.some((url) => {
        const { pathname } = new URL(url);
        return pathname.endsWith(runtimePath) || pathname.endsWith(workerPath);
      })
    ) {
      throw new Error('selecting WebLLM fetched the vendor or worker before consent');
    }
    await mode.selectOption('byo');
    await page.getByLabel('Model provider').selectOption('custom');
    await page
      .getByRole('textbox', { name: 'Address', exact: true })
      .fill(`${origin}/provider/v1`);
    await page
      .getByRole('textbox', { name: 'Model', exact: true })
      .fill('hosted-test');
    await page.getByLabel('Key').fill('browser-secret-value');
    await page.getByRole('button', { name: 'Test connection' }).click();
    await page.getByRole('alert').waitFor();
    if ((await mode.inputValue()) !== 'byo') throw new Error('failure changed inference mode');
    if (providerRequests.length !== 1) throw new Error('provider test was not observed');
    if (providerRequests[0].authorization !== 'Bearer browser-secret-value') {
      throw new Error('provider key was not origin-bound to Authorization');
    }
    if (providerRequests[0].body.includes('browser-secret-value')) {
      throw new Error('provider key leaked into request body');
    }
    const browserState = await page.evaluate(async () => ({
      local: JSON.stringify(localStorage),
      session: JSON.stringify(sessionStorage),
      url: location.href,
      history: JSON.stringify(history.state),
      databases:
        typeof indexedDB.databases === 'function'
          ? (await indexedDB.databases()).map((entry) => entry.name)
          : [],
    }));
    const serialized = JSON.stringify(browserState);
    if (serialized.includes('browser-secret-value')) {
      throw new Error('memory-only key leaked into browser persistence or URL');
    }
    await Promise.all([
      page.waitForURL((url) => url.pathname === '/plan/'),
      page.getByRole('link', { name: 'Planner' }).first().click(),
    ]);
    const dismissSetup = page.getByRole('button', {
      name: /I don't need AI/,
    });
    // The first-run form replaces the tabs only once the layout has hydrated
    // the AI state, after the tabs first render: wait for it, not a snapshot.
    await page.waitForLoadState('networkidle');
    if (
      await dismissSetup.waitFor({ timeout: 5000 }).then(
        () => true,
        () => false,
      )
    ) {
      await dismissSetup.click();
    }
    const leftPanel = page.locator('#smrt-admin-shell-left-panel');
    if ((await leftPanel.count()) !== 1) {
      throw new Error('the packaged planner is not inside its AppShell');
    }
    await page.getByRole('button', { name: 'Edit layout' }).click();
    await page.getByRole('button', { name: 'Hide Left sidebar' }).click();
    await page.waitForFunction(
      () => document.querySelector('#smrt-admin-shell-left-panel') === null,
    );
    await page.waitForTimeout(400);
    await page.reload({ waitUntil: 'networkidle' });
    if ((await leftPanel.count()) !== 0) {
      throw new Error('the planner shell layout edit did not persist on reload');
    }
    await page.getByRole('tab', { name: 'Export' }).click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download cookbook' }).click();
    const download = await downloadPromise;
    const downloadPath = await download.path();
    if (!downloadPath) throw new Error('cookbook export had no file');
    const exported = readFileSync(downloadPath, 'utf8');
    if (exported.includes('browser-secret-value')) {
      throw new Error('memory-only key leaked into cookbook export');
    }
    if (JSON.parse(exported).layout?.panels?.left?.visible !== false) {
      throw new Error('cookbook export omitted the live shell layout edit');
    }

    await page.goto(`${origin}/plan/ai/`, { waitUntil: 'networkidle' });
    await page.getByLabel('Model provider').selectOption('custom');
    if (
      (await page
        .getByRole('textbox', { name: 'Model', exact: true })
        .inputValue()) !== 'hosted-test'
    ) {
      throw new Error('model preference did not persist');
    }
    if ((await page.getByLabel('Key').inputValue()) !== '') {
      throw new Error('memory-only key survived reload');
    }
    const missingAsset = await page.evaluate(() =>
      fetch('/plan/_app/missing.js').then((response) => response.status),
    );
    if (missingAsset !== 404) throw new Error('missing planner asset did not stay 404');
    const siteMiss = await page.evaluate(() =>
      fetch('/ordinary-site-miss').then((response) => response.status),
    );
    if (siteMiss !== 404) throw new Error('ordinary site miss did not stay 404');
    await page.goto(
      `${origin}/plan/?kitchenPlan=plan-12345678&kitchenPort=1234`,
      { waitUntil: 'networkidle' },
    );
    const liveBinding = await page.evaluate(() =>
      sessionStorage.getItem('smrt-planner:live-kitchen:v1'),
    );
    if (liveBinding !== null || (await page.getByText('Kitchen live preview').count())) {
      throw new Error('production app accepted a development Kitchen preview link');
    }
    await probeHostedRuntime(await browser.newPage(), origin, '');
    await probeHostedRuntime(await browser.newPage(), origin, '/plan');
    console.log('Hosted WebLLM page and worker share one same-origin runtime at root and /plan');
  } finally {
    await browser.close();
    await new Promise((accept, reject) =>
      server.close((error) => (error ? reject(error) : accept())),
    );
  }
}

try {
  copyAdapterNodeFixture(consumer);
  writeFileSync(
    resolve(consumer, 'package.json'),
    `${JSON.stringify(
      {
        name: 'smrt-planner-packed-consumer',
        private: true,
        type: 'module',
        dependencies: {
          '@happyvertical/smrt-planner': `file:${tarball}`,
          '@sveltejs/kit': '3.4.1',
          svelte: '5.57.1',
        },
        devDependencies: {
          '@sveltejs/adapter-node': '6.0.6',
          '@sveltejs/vite-plugin-svelte': '7.3.0',
          vite: '8.3.7',
        },
      },
      null,
      2,
    )}\n`,
  );
  writeFileSync(
    resolve(consumer, '.npmrc'),
    '@happyvertical:registry=https://npm.happyvertical.com/\n',
  );
  // The release gate packs the planner beside its unpublished siblings: resolve
  // every @happyvertical package from those tarballs instead of the registry.
  const siblings = process.env.PLANNER_PACKED_DEPS_DIR;
  if (siblings) {
    const overrides = readdirSync(siblings)
      .filter((file) => file.endsWith('.tgz'))
      .map((file) => {
        const path = resolve(siblings, file);
        const manifest = JSON.parse(
          execFileSync('tar', ['-xOf', path, 'package/package.json'], {
            encoding: 'utf8',
          }),
        );
        return `  '${manifest.name}': 'file:${path}'`;
      })
      .sort();
    writeFileSync(
      resolve(consumer, 'pnpm-workspace.yaml'),
      `overrides:\n${overrides.join('\n')}\n`,
    );
  }
  writeFileSync(
    resolve(consumer, 'verify.mjs'),
    `
      import { existsSync, readFileSync } from 'node:fs';
      import { appOptions } from './app-options.js';
      import { resolve } from 'node:path';
      import { createHeadlessPlanner } from '@happyvertical/smrt-planner/core';
      import { appFile, materializeApp } from '@happyvertical/smrt-planner/app';
      import pkg from '@happyvertical/smrt-planner/package.json' with { type: 'json' };

      if (pkg.name !== '@happyvertical/smrt-planner') throw new Error('wrong package name');
      if (pkg.version !== ${JSON.stringify(packageJson.version)}) throw new Error('wrong package version');
      const planner = createHeadlessPlanner();
      const result = planner.run({ name: 'add_cookbook', input: { id: 'bakery' } });
      if (!result.ok || result.snapshot.recipes.length === 0) throw new Error('headless planner failed');
      if (!existsSync(appFile('index.html'))) throw new Error('packaged app is missing');
      const site = resolve('site');
      materializeApp({ ...appOptions, outDir: site });
      const fallback = readFileSync(resolve(site, '404.html'), 'utf8');
      if (fallback.includes('"/_app/')) throw new Error('fallback has root asset references');
      if (!fallback.includes('"/plan/_app/')) throw new Error('fallback lacks prefixed assets');
      if (!fallback.includes('base: "/plan"')) throw new Error('fallback runtime base is wrong');
      const config = readFileSync(resolve(site, 'planner.config.json'), 'utf8');
      if (!config.endsWith('\\n') || config.includes('key')) throw new Error('unsafe or unstable config');
      console.log(${JSON.stringify(`${basename(tarball)} consumer verified`)});
    `,
  );

  const env = {
    ...process.env,
    NPM_CONFIG_USERCONFIG: resolve(consumer, '.npmrc'),
  };
  const pnpmCli = process.env.npm_execpath;
  if (!pnpmCli) {
    throw new Error('test:package must run through pnpm');
  }
  execFileSync(
    process.execPath,
    [pnpmCli, 'install', '--ignore-scripts', '--no-frozen-lockfile'],
    { cwd: consumer, env, stdio: 'inherit' },
  );
  execFileSync(process.execPath, ['verify.mjs'], {
    cwd: consumer,
    env,
    stdio: 'inherit',
  });
  const rootSite = resolve(consumer, 'node_modules/@happyvertical/smrt-planner/app');
  const site = resolve(consumer, 'site');
  await checkAdapterNode(consumer, pnpmCli, env, rootSite);
  checkHostedRuntime(rootSite);
  checkHostedRuntime(site);
  await browserContract(rootSite, site);
} finally {
  rmSync(consumer, { recursive: true, force: true });
}
