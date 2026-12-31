import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { confirmListener, readManifest } from '../Sources/SmrtIosNative/Local/launch.mjs';

const manifest = {
  version: 1,
  executable: 'app-node',
  args: ['build/index.js'],
  workingDirectory: 'app',
  dataDirectory: 'runtime',
  healthRoute: '/api/_runtime/health',
  ownerClaimRoute: '/api/_runtime/owner-link',
  env: { SMRT_APP_SHELL_NAME: 'App' },
};

test('accepts a single mobile app and rejects paths, routes and environment overrides', () => {
  assert.equal(readManifest(JSON.stringify(manifest)).entry, 'build/index.js');
  for (const override of [
    { args: ['../other-server.js'] },
    { args: ['build/index.js', 'another.js'] },
    { workingDirectory: '../app' },
    { dataDirectory: '/tmp/storage' },
    { healthRoute: 'http://127.0.0.1:3000/' },
    { ownerClaimRoute: '//elsewhere.test' },
    { ownerClaimRoute: '/api/../owner' },
    { ownerClaimRoute: '/api/owner?launch=other' },
    { env: { SMRT_DESKTOP_OWNER_LINK_SECRET: 'override' } },
    { env: { HOST: '0.0.0.0' } },
    { env: { SMRT_APP_PRIVATE_ROOT: '/tmp' } },
  ]) assert.throws(() => readManifest(JSON.stringify({ ...manifest, ...override })));
});

test('the claimed listener must be the local app, even when another port answers health', async (t) => {
  let hits = 0;
  const incumbent = createServer((_, response) => {
    hits++;
    response.end();
  }).listen(0, '127.0.0.1');
  await once(incumbent, 'listening');
  t.after(() => incumbent.close());
  const port = incumbent.address().port;
  const app = createServer().listen(port, '127.0.0.1');
  const [collision] = await once(app, 'error');
  assert.equal(collision.code, 'EADDRINUSE');
  await assert.rejects(confirmListener(app, port, manifest.healthRoute));
  assert.equal(hits, 0);
});

test('rejects incorrect port, redirects and non-2xx responses before handoff', async (t) => {
  let status = 503;
  const server = createServer((request, response) => {
    assert.equal(request.url, manifest.healthRoute);
    assert.equal(request.headers.authorization, undefined);
    response.writeHead(status, { Location: '/elsewhere' }).end();
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const port = server.address().port;
  await assert.rejects(confirmListener(server, port + 1, manifest.healthRoute));
  await assert.rejects(confirmListener(server, port, manifest.healthRoute));
  status = 302;
  await assert.rejects(confirmListener(server, port, manifest.healthRoute));
  status = 200;
  await confirmListener(server, port, manifest.healthRoute);
});
