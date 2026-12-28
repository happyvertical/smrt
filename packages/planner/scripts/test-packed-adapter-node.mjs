import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { moduleImports } from '../../../scripts/verify-packed-planner.mjs';

const fixture = fileURLToPath(
  new URL('./fixtures/adapter-node/', import.meta.url),
);
const timeout = 10_000;

export function copyAdapterNodeFixture(consumer) {
  cpSync(fixture, consumer, { recursive: true });
}

async function listen(server) {
  const lines = createInterface({ input: server.stdout });
  let startupTimer;
  try {
    return await new Promise((ready, failed) => {
      startupTimer = setTimeout(
        () => failed(new Error('adapter-node server did not start')),
        timeout,
      );
      server.once('error', failed);
      server.once('exit', (code) =>
        failed(new Error(`adapter-node server exited with code ${code}`)),
      );
      lines.on('line', (line) => {
        const listening = line.match(
          /^Listening on (http:\/\/127\.0\.0\.1:\d+)$/,
        );
        if (listening) ready(listening[1]);
      });
    });
  } finally {
    clearTimeout(startupTimer);
    lines.close();
  }
}

export async function checkAdapterNode(consumer, pnpmCli, env, rootSite) {
  execFileSync(process.execPath, [pnpmCli, 'exec', 'vite', 'build'], {
    cwd: consumer,
    env,
    stdio: 'inherit',
  });

  // Verify the adapter output as well as Vite's SSR module graph.
  const buildServer = resolve(consumer, 'build/server');
  const imports = readdirSync(buildServer, { recursive: true })
    .filter((file) => file.endsWith('.js'))
    .flatMap((file) =>
      moduleImports(readFileSync(resolve(buildServer, file), 'utf8')),
    );
  assert.ok(
    !imports.includes('@happyvertical/smrt-planner/app'),
    'adapter-node output externalized the Planner app helper',
  );

  const serverEnv = {
    ...env,
    HOST: '127.0.0.1',
    PORT: '0',
    PROTOCOL_HEADER: 'x-forwarded-proto',
    SHUTDOWN_TIMEOUT: '1',
  };
  delete serverEnv.ORIGIN;
  const server = spawn(process.execPath, ['build/index.js'], {
    cwd: consumer,
    env: serverEnv,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const closed = new Promise((done) => server.once('close', done));
  try {
    const origin = await listen(server);
    const request = (path, method = 'GET') =>
      fetch(new URL(path, origin), {
        method,
        headers: { origin, 'x-forwarded-proto': 'http' },
        signal: AbortSignal.timeout(timeout),
      });

    const index = await request('/');
    assert.equal(index.status, 200, 'Planner index');
    assert.equal(index.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(index.headers.get('cache-control'), 'no-cache');
    const html = await index.text();
    assert.equal(html, readFileSync(resolve(rootSite, 'index.html'), 'utf8'));
    const asset = html.match(
      /["']((?:\.\/|\/)?_app\/immutable\/[^"']+\.js)["']/,
    )?.[1];
    assert.ok(asset, 'Planner index does not reference an immutable JS asset');

    const script = await request(asset);
    assert.equal(script.status, 200, asset);
    assert.equal(script.headers.get('content-type'), 'text/javascript');
    assert.equal(
      script.headers.get('cache-control'),
      'public, max-age=31536000, immutable',
    );
    const expectedAsset = readFileSync(
      resolve(rootSite, `.${new URL(asset, origin).pathname}`),
    );
    assert.ok(expectedAsset.equals(Buffer.from(await script.arrayBuffer())));

    for (const path of ['/missing-page', '/_app/immutable/missing.js']) {
      const missing = await request(path);
      assert.equal(missing.status, 404, path);
      assert.equal(missing.headers.get('cache-control'), null, path);
    }

    const materialized = await request('/materialize', 'POST');
    assert.equal(materialized.status, 204, 'materialize Planner app');
    for (const file of ['404.html', 'planner.config.json']) {
      const bundled = readFileSync(resolve(consumer, 'bundled-site', file));
      const direct = readFileSync(resolve(consumer, 'site', file));
      assert.ok(bundled.equals(direct), `${file} differs from direct Node output`);
    }
    console.log(
      'Inlined adapter-node consumer verified served and materialized Planner assets',
    );
  } finally {
    server.kill();
    await closed;
  }
}
