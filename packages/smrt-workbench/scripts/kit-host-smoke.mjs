import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { writeFileSync, rmSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const hostRoot = resolve(import.meta.dirname, '../host');
const require = createRequire(join(hostRoot, 'package.json'));
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const configFile = join(hostRoot, 'vite.config.ts');
const previous = process.env.SMRT_WORKBENCH_ALLOW_REMOTE;
const cwd = process.cwd();
const protectedFile = join(hostRoot, `.env.smrt-kit3-smoke-${process.pid}`);
let server;
try {
  process.chdir(hostRoot);
  delete process.env.SMRT_WORKBENCH_ALLOW_REMOTE;
  await assert.rejects(
    createServer({ configFile, root: hostRoot, server: { host: '0.0.0.0', port: 0 } }),
    /Refusing to expose the workbench/,
  );
  console.log('Remote bind rejected without opt-in');
  process.env.SMRT_WORKBENCH_ALLOW_REMOTE = '1';
  const trusted = await createServer({ configFile, root: hostRoot, server: { host: '0.0.0.0', port: 0 } });
  await trusted.close();
  delete process.env.SMRT_WORKBENCH_ALLOW_REMOTE;
  console.log('Explicit trusted-network opt-in accepted before listening');
  writeFileSync(protectedFile, 'SMRT_SMOKE_PUBLIC_SENTINEL=protected\n');
  server = await createServer({ configFile, root: hostRoot, server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const address = server.httpServer.address();
  assert.equal(typeof address, 'object');
  const origin = `http://127.0.0.1:${address.port}`;
  const route = await fetch(origin);
  const body = await route.text();
  assert.equal(route.status, 200, body);
  assert.match(body, /workbench/i);
  const denied = await fetch(`${origin}/@fs/${protectedFile}`);
  assert.equal(denied.status, 403);
  console.log('Loopback route 200; protected environment file 403');
} finally {
  await server?.close();
  rmSync(protectedFile, { force: true });
  process.chdir(cwd);
  if (previous === undefined) delete process.env.SMRT_WORKBENCH_ALLOW_REMOTE;
  else process.env.SMRT_WORKBENCH_ALLOW_REMOTE = previous;
}
