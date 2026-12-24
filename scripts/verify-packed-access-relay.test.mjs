import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { packedRelayProblems } from './verify-packed-access-relay.mjs';

const external = new Map([
  ['dist/index.js', 'import { WebSocket, WebSocketServer } from "ws";\n'],
  ['dist/client.js', 'import { WebSocket } from "ws";\n'],
  ['dist/chunks/protocol-abc.js', 'export const RELAY_CLOSE = {};\n'],
]);

test('accepts entries that import ws from the installed package', () => {
  assert.deepEqual(packedRelayProblems(external), []);
});

test('accepts the import in a chunk the entries share', () => {
  const files = new Map([
    ['dist/index.js', 'import "./chunks/sockets-abc.js";\n'],
    ['dist/client.js', 'import "./chunks/sockets-abc.js";\n'],
    ['dist/chunks/sockets-abc.js', "import { WebSocket } from 'ws';\n"],
  ]);
  assert.deepEqual(packedRelayProblems(files), []);
});

test('refuses the browser stub of ws inlined in a chunk (#6481)', () => {
  const files = new Map([
    ['dist/index.js', 'var import_browser = require_browser();\n'],
    ['dist/client.js', 'var import_browser = require_browser();\n'],
    [
      'dist/chunks/protocol-abc.js',
      "throw new Error('ws does not work in the browser. Browser clients must use the native WebSocket object');\n",
    ],
  ]);
  assert.deepEqual(packedRelayProblems(files), [
    'dist/chunks/protocol-abc.js contains the browser stub of ws',
    'no packed script imports ws from the installed package',
  ]);
});

test('refuses a tarball without one of the two entries', () => {
  const files = new Map(external);
  files.delete('dist/client.js');
  assert.deepEqual(packedRelayProblems(files), ['dist/client.js is missing']);
});

test('the release pack validation runs the packed relay check', () => {
  const source = readFileSync(
    new URL('./validate-publish-packages.js', import.meta.url),
    'utf8',
  );
  assert.match(
    source,
    /pkg\.name === '@happyvertical\/smrt-access-relay'[\s\S]{0,400}verify-packed-access-relay\.mjs/,
  );
});

test('the shared library build keeps ws external', () => {
  const source = readFileSync(
    new URL('../vite.config.base.ts', import.meta.url),
    'utf8',
  );
  const externals = source.slice(
    source.indexOf('external: ['),
    source.indexOf('...(options.svelte'),
  );
  assert.match(externals, /^\s*'ws',$/m);
});
