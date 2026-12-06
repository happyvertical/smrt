import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { expect, it } from 'vitest';
import { testHomeEnvironment } from '../../../../../vitest/src/test-home.js';
import { KITCHEN_UI_CONTENT, KITCHEN_UI_URI } from './ui.js';

it('serves the canonical English-first capability resource over real MCP stdio', async () => {
  const work = mkdtempSync(join(tmpdir(), 'kitchen-probe-locale-'));
  const client = new Client({
    name: 'kitchen-probe-locale-test',
    version: '1.0.0',
  });
  const transport = new StdioClientTransport({
    command: resolve('../../node_modules/.bin/tsx'),
    args: [
      resolve('src/index.ts'),
      'kitchen',
      'mcp',
      '--no-registry',
      '--ui-smoke',
    ],
    cwd: work,
    env: { ...testHomeEnvironment(), PATH: process.env.PATH ?? '', HOME: work },
    stderr: 'pipe',
  });
  try {
    await client.connect(transport);
    const resources = await client.listResources();
    expect(resources.resources).toContainEqual({
      uri: KITCHEN_UI_URI,
      name: KITCHEN_UI_CONTENT.name,
      mimeType: KITCHEN_UI_CONTENT.mimeType,
    });
    const first = await client.readResource({ uri: KITCHEN_UI_URI });
    const second = await client.readResource({ uri: KITCHEN_UI_URI });
    // MCP ResourceContents omits the list-only resource name.
    const { name: _name, ...contents } = KITCHEN_UI_CONTENT;
    expect(first.contents).toEqual([contents]);
    expect(second).toEqual(first);
    const tools = await client.listTools();
    expect(
      tools.tools.find((tool) => tool.name === 'kitchen_ui_smoke')?.annotations,
    ).toMatchObject({ readOnlyHint: true });
    await expect(
      client.readResource({ uri: `${KITCHEN_UI_URI}?locale=es` }),
    ).rejects.toThrow();
  } finally {
    await client.close();
    rmSync(work, { recursive: true, force: true });
  }
}, 60_000);
