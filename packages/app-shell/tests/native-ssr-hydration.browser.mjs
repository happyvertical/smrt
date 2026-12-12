/** Opt-in: node --test packages/app-shell/tests/native-ssr-hydration.browser.mjs */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';
import { chromium } from 'playwright-core';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tokens = {
  localeToken: '%smrt.locale%',
  directionToken: '%smrt.direction%',
};
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

// Inspect ordinary JavaScript syntax in the actual SSR hydration payload. Do
// not execute it, import Kit internals, or substitute the production hook.
function serializedRecords(html) {
  const records = [];
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'ObjectExpression') {
      const literals = Object.fromEntries(
        node.properties.flatMap((property) => {
          if (property.type !== 'Property' || property.value.type !== 'Literal')
            return [];
          return [
            [property.key.name ?? property.key.value, property.value.value],
          ];
        }),
      );
      if (Object.hasOwn(literals, 'localeToken')) records.push(literals);
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') visit(value);
    }
  }
  for (const match of html.matchAll(
    /<script\b([^>]*)>([\s\S]*?)<\/script>/gi,
  )) {
    if (/\bsrc\s*=|application\/ld\+json|application\/json/i.test(match[1]))
      continue;
    visit(parse(match[2], { ecmaVersion: 'latest', sourceType: 'module' }));
  }
  return records;
}

test('native SSR and hydration preserve record markers for supported locales', {
  timeout: 180_000,
}, async () => {
  const work = await realpath(
    await mkdtemp(join(tmpdir(), 'smrt-native-ssr-')),
  );
  const evidence = process.env.SMRT_NATIVE_SSR_EVIDENCE_DIR;
  if (evidence) await mkdir(evidence, { recursive: true, mode: 0o700 });
  const launchSecret = randomBytes(32).toString('hex');
  const secrets = [launchSecret];
  const redact = (text) =>
    secrets
      .reduce(
        (value, secret) => value.replaceAll(secret, '[redacted]'),
        String(text),
      )
      .replace(/([?&](?:token|launch)=)[^&\s"<>]+/g, '$1[redacted]');
  const port = await new Promise((done, fail) => {
    const socket = createServer();
    socket.once('error', fail);
    socket.listen(0, '127.0.0.1', () => {
      const address = socket.address();
      socket.close(() => done(address.port));
    });
  });
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['build/index.js'], {
    cwd: packageRoot,
    env: {
      PATH: process.env.PATH,
      XDG_STATE_HOME: join(work, 'state'),
      SMRT_DATA_DIR: join(work, 'data'),
      SMRT_APP_ID: 'native-ssr-hydration-test',
      SMRT_RUNTIME_PROFILE: 'local',
      SMRT_DESKTOP_OWNER_LINK_SECRET: launchSecret,
      HOST: '127.0.0.1',
      PORT: String(port),
      ORIGIN: origin,
      SMRT_APP_SHELL_SHUTDOWN_MS: '5000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  child.stdout.on('data', (bytes) => {
    serverLog += bytes;
  });
  child.stderr.on('data', (bytes) => {
    serverLog += bytes;
  });
  let browser;
  const proof = {
    scope:
      'actual native EN/ES SSR and hydration; unsupported ar falls back to en, no positive native RTL claim',
    locales: [],
  };
  try {
    const deadline = Date.now() + 45_000;
    while (true) {
      if (child.exitCode !== null)
        throw new Error(
          `Native server exited: ${redact(serverLog.slice(-3000))}`,
        );
      try {
        if ((await fetch(`${origin}/api/_runtime/health`)).ok) break;
      } catch {
        /* Wait for this test's listener only. */
      }
      assert.ok(
        Date.now() < deadline,
        `Native startup deadline: ${redact(serverLog.slice(-3000))}`,
      );
      await new Promise((done) => setTimeout(done, 100));
    }
    browser = await chromium.launch({
      headless: true,
      executablePath:
        process.env.CHROME_PATH ||
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    });
    const context = await browser.newContext();
    // Normal loopback desktop bootstrap. The launch secret and session cookie
    // remain in memory and are never written to the evidence directory.
    const claim = await context.request.get(
      `${origin}/api/_runtime/owner-link?launch=${launchSecret}`,
    );
    assert.ok(claim.ok(), 'Normal desktop owner bootstrap failed');
    secrets.push(...(await context.cookies()).map((cookie) => cookie.value));
    const call = await context.request.post(`${origin}/mcp`, {
      headers: {
        origin,
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': 'tools/call',
        'mcp-name': 'app_definemodel',
      },
      data: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientInfo': {
              name: 'native-ssr-browser',
              version: '1',
            },
            'io.modelcontextprotocol/clientCapabilities': {},
          },
          name: 'app_definemodel',
          arguments: {
            name: 'NativeMarker',
            fields: {
              localeToken: { type: 'text' },
              directionToken: { type: 'text' },
            },
          },
        },
      },
    });
    const wire = await call.text();
    assert.ok(
      call.ok(),
      `Public builder HTTP ${call.status()}: ${redact(wire)}`,
    );
    const result = JSON.parse(
      wire.startsWith('event:') || wire.startsWith('data:')
        ? wire
            .split('\n')
            .find((line) => line.startsWith('data:'))
            .slice(5)
        : wire,
    );
    assert.ok(
      !result.error && !result.result?.isError,
      `Public builder refused: ${redact(wire)}`,
    );
    let pending;
    const checkDeadline = Date.now() + 30_000;
    do {
      pending = await (
        await context.request.get(`${origin}/api/shell/changes`)
      ).json();
      if (pending.canApply && pending.digest) break;
      assert.notEqual(
        pending.checkState,
        'blocked',
        `Public owner checks blocked: ${redact(JSON.stringify(pending.blockers))}`,
      );
      assert.ok(
        Date.now() < checkDeadline,
        'Normal owner checks did not produce a review digest',
      );
      await new Promise((done) => setTimeout(done, 100));
    } while (true);
    const applied = await context.request.post(
      `${origin}/api/shell/changes/apply`,
      {
        headers: { origin },
        data: { expect: pending.digest, generation: pending.generation },
      },
    );
    assert.ok(
      applied.ok(),
      `Normal owner Apply HTTP ${applied.status()}: ${redact(await applied.text())}`,
    );
    const created = await context.request.post(
      `${origin}/api/shell/records/NativeMarker`,
      { headers: { origin }, data: tokens },
    );
    assert.equal(
      created.status(),
      201,
      `Record create HTTP ${created.status()}`,
    );
    const record = await created.json();
    assert.equal(record.localeToken, tokens.localeToken);
    assert.equal(record.directionToken, tokens.directionToken);
    const errors = [];
    const hydrationErrors = [];
    const loadedAssets = new Map();
    const assetReads = [];
    const page = await context.newPage();
    page.on('response', (response) => {
      const pathname = new URL(response.url()).pathname;
      if (pathname.startsWith('/_app/immutable/') && pathname.endsWith('.js'))
        assetReads.push(
          response
            .body()
            .then((bytes) => loadedAssets.set(pathname, hash(bytes))),
        );
    });
    page.on('pageerror', (error) => errors.push(redact(error.message)));
    page.on('console', (message) => {
      if (
        ['error', 'warning'].includes(message.type()) &&
        /hydrat/i.test(message.text())
      )
        hydrationErrors.push(redact(message.text()));
    });
    for (const [requested, expected] of [
      ['en', 'en'],
      ['es', 'es'],
      ['ar', 'en'],
    ]) {
      const url = `${origin}/m/NativeMarker?lang=${requested}`;
      const response = await context.request.get(url);
      assert.equal(response.status(), 200);
      const html = await response.text();
      assert.match(
        html,
        new RegExp(`<html\\b[^>]*lang="${expected}"[^>]*dir="ltr"`),
      );
      const payload = serializedRecords(html).find(
        (row) => row.id === record.id,
      );
      assert.ok(payload, 'Actual serialized hydration record is present');
      assert.equal(payload.localeToken, tokens.localeToken);
      assert.equal(payload.directionToken, tokens.directionToken);
      const noJs = await browser.newContext({
        javaScriptEnabled: false,
        storageState: await context.storageState(),
      });
      try {
        const ssrPage = await noJs.newPage();
        await ssrPage.goto(url);
        for (const token of Object.values(tokens))
          assert.equal(
            await ssrPage
              .getByRole('cell', { name: token, exact: true })
              .count(),
            1,
            'Server-rendered record cell',
          );
        if (evidence) {
          await writeFile(
            join(evidence, `${requested}-ssr-table.html`),
            await ssrPage
              .getByRole('table')
              .evaluate((element) => element.outerHTML),
            { mode: 0o600 },
          );
          await writeFile(
            join(evidence, `${requested}-hydration-record.json`),
            `${JSON.stringify(payload, null, 2)}\n`,
            { mode: 0o600 },
          );
        }
      } finally {
        await noJs.close();
      }
      await page.goto(url);
      await page.waitForLoadState('networkidle');
      for (const token of Object.values(tokens))
        assert.equal(
          await page.getByRole('cell', { name: token, exact: true }).count(),
          1,
          'Hydrated record cell',
        );
      assert.deepEqual(
        await page
          .locator('html')
          .evaluate((element) => ({ lang: element.lang, dir: element.dir })),
        { lang: expected, dir: 'ltr' },
      );
      assert.deepEqual(errors, []);
      assert.deepEqual(hydrationErrors, []);
      if (evidence)
        await page
          .getByRole('table')
          .screenshot({ path: join(evidence, `${requested}-record.png`) });
      proof.locales.push({
        requested,
        expected,
        direction: 'ltr',
        ssrSha256: hash(html),
        hydrationRecord: { id: record.id, ...tokens },
        serverRenderedMarkers: true,
        hydratedMarkers: true,
        pageErrors: [...errors],
        hydrationErrors: [...hydrationErrors],
      });
      if (requested === 'es') {
        // A separate DOM-only direction stress, NOT a native RTL locale or SSR
        // claim: the stock app currently enables only English and Spanish.
        await page.locator('html').evaluate((element) => {
          element.dir = 'rtl';
        });
        for (const token of Object.values(tokens))
          assert.equal(
            await page.getByRole('cell', { name: token, exact: true }).count(),
            1,
          );
        assert.deepEqual(
          await page
            .locator('html')
            .evaluate((element) => ({ lang: element.lang, dir: element.dir })),
          { lang: 'es', dir: 'rtl' },
        );
        if (evidence)
          await page
            .getByRole('table')
            .screenshot({ path: join(evidence, 'rtl-dom-only-record.png') });
        proof.rtlDomOnlyStress = {
          nativeLocaleOrSsrClaim: false,
          intervention:
            'standard document root dir attribute changed after Spanish hydration',
          locale: 'es',
          direction: 'rtl',
          literalMarkersPreserved: true,
        };
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    for (const token of Object.values(tokens)) {
      const cell = page.getByRole('cell', { name: token, exact: true });
      assert.equal(
        await cell.evaluate((element) => {
          const content = element.querySelector('a') ?? element;
          return getComputedStyle(content).overflowWrap;
        }),
        'normal',
        'Phone record values wrap between words',
      );
    }
    await Promise.all(assetReads);
    proof.loadedBrowserAssets = Object.fromEntries([...loadedAssets].sort());
    proof.sourceAndBuild = {};
    for (const file of [
      'src/hooks.server.ts',
      'src/i18n/document.ts',
      'src/i18n/locales.ts',
      'src/routes/+layout.server.ts',
      'src/routes/approvals/+page.svelte',
      'build/server/index.js',
    ])
      proof.sourceAndBuild[file] = hash(
        await readFile(join(packageRoot, file)),
      );
    proof.runtime = { version: process.version, executable: process.execPath };
    if (evidence)
      await writeFile(
        join(evidence, 'browser-proof.json'),
        `${JSON.stringify(proof, null, 2)}\n`,
        { mode: 0o600 },
      );
  } catch (error) {
    throw new Error(redact(error.message), { cause: undefined });
  } finally {
    await browser?.close();
    child.kill('SIGTERM');
    await Promise.race([
      new Promise((done) => child.once('exit', done)),
      new Promise((done) => setTimeout(done, 7000)),
    ]);
    if (child.exitCode === null) child.kill('SIGKILL');
    // Only this scenario's generated SQLite/state root; no user data or
    // evidence is removed. Bootstrap credentials must not survive the test.
    await rm(work, { recursive: true, force: true });
  }
});
