import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createRuntimeDiagnosticsWebMcpTool,
  registerRuntimeDiagnosticsWebMcp,
} from '../src/components/app/runtime-diagnostics-webmcp.ts';

test('imports on Node and only admits relative endpoints with a trusted fetch injection', async () => {
  assert.equal(typeof globalThis.document, 'undefined');
  assert.equal(registerRuntimeDiagnosticsWebMcp(), null);

  const calls = [];
  const fetchFn = async (input, opts) => {
    calls.push([input, opts.mode]);
    return new Response('{}');
  };
  for (const endpoint of ['/custom', 'nested/diagnostics']) {
    const tool = createRuntimeDiagnosticsWebMcpTool(fetchFn, endpoint);
    assert.equal(await tool.execute({}), '{}');
  }
  assert.deepEqual(calls, [
    ['/custom', 'same-origin'],
    ['nested/diagnostics', 'same-origin'],
  ]);

  for (const endpoint of [
    'https://unbound.invalid/diagnostics',
    '//unbound.invalid/diagnostics',
  ]) {
    const tool = createRuntimeDiagnosticsWebMcpTool(fetchFn, endpoint);
    assert.deepEqual(JSON.parse(await tool.execute({})), {
      ok: false,
      error: { code: 'diagnostics_unavailable' },
    });
  }
  assert.equal(calls.length, 2);
});
