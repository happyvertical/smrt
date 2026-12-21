// Nothing an assistant, an MCP client or a generic REST/CLI surface can reach
// uploads, lists file names, returns stored bytes or extracted text, or closes a
// document. Driven on a real boot, with the widest owner token and the plugin's
// delegated one, and with the one thing that used to open `Asset` (an enabled
// `assets.library`) attempted for real.

import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  hasRuntimeExposureGate,
  isRuntimeModelEnabled,
} from '@happyvertical/smrt-core/runtime-exposure';
import { disableTenancy } from '@happyvertical/smrt-tenancy';
import { PermissionResolver } from '@happyvertical/smrt-users';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { HOST_OWNED_PACKAGES } from '../host/host-owned.js';
import { readItem, uploadFile } from './support/intakeRequests.js';
import {
  application,
  compileFixture,
  type Fixture,
} from './support/nativeCookbookApp.js';

let generatedNativeProfile: unknown;
vi.mock('virtual:smrt-cookbook-native-profile', () => ({
  nativeStockProfile: generatedNativeProfile,
}));

let root: string;
let fixtureData: Fixture;
beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'smrt-intake-surfaces-')));
  fixtureData = await compileFixture(join(root, 'source'), (profile) => {
    generatedNativeProfile = profile;
  });
});
afterAll(async () => {
  disableTenancy();
  await rm(root, { recursive: true, force: true });
});

const PACKAGES = ['assets', 'tags', 'ingestion'] as const;
/** Anything that names a document, a file, a store or a decision about one. */
const DOCUMENT_WORDS =
  /intake|document|asset|evidence|upload|file|pdf|attach|tag|resolve|decide|approve/i;

type App = Awaited<ReturnType<typeof application>>;

async function mcp(
  app: App,
  token: string,
  method: string,
  params: Record<string, unknown> = {},
) {
  const url = new URL('/mcp', 'http://127.0.0.1:4999');
  const name = typeof params.name === 'string' ? params.name : undefined;
  const response = await app.host().mcp({
    url,
    request: new Request(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': method,
        ...(name ? { 'mcp-name': name } : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method,
        params: {
          ...params,
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      }),
    }),
    params: {},
    locals: {},
    cookies: { get: () => undefined, getAll: () => [] },
    getClientAddress: () => '127.0.0.1',
    route: { id: null },
  } as never);
  expect(response.status).toBe(200);
  const text = await response.text();
  const line = text.split('\n').find((entry) => entry.startsWith('data: '));
  return JSON.parse(line ? line.slice('data: '.length) : text) as {
    result?: {
      tools?: Array<{
        name: string;
        description?: string;
        inputSchema?: unknown;
      }>;
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
    };
  };
}

it('the host lists assets and tags as its own, beside ingestion', () => {
  for (const name of ['assets', 'tags', 'ingestion'])
    expect(HOST_OWNED_PACKAGES).toContain(`@happyvertical/smrt-${name}`);
});

it('no assistant, MCP client or generic surface can reach a document, even with assets.library enabled', async () => {
  const app = await application(join(root, 'profile-surfaces'), fixtureData);
  try {
    const require = createRequire(import.meta.url);
    const models = PACKAGES.flatMap((name) =>
      Object.keys(
        (
          require(`../../${name}/dist/manifest.json`) as {
            objects: Record<string, unknown>;
          }
        ).objects,
      ),
    );
    expect(models.length).toBeGreaterThan(20);

    // A document the tools must never show.
    const upload = await uploadFile(app, {
      pages: ['Secret CANARY text'],
      name: 'secret-CANARY.pdf',
    });
    const id = ((await upload.json()) as { id: string }).id;
    await vi.waitFor(
      async () => {
        const read = (await (await readItem(app, id)).json()) as {
          state?: string;
        };
        expect(read.state ?? JSON.stringify(read)).toMatch(
          /completed|failed|needs/,
        );
      },
      { timeout: 60_000, interval: 250 },
    );

    const local = await app.runtime().localRuntime();
    const issue = async (scopes: string[]) =>
      (await local.mcpTokens!.issue({ scopes })).token;
    const db = await app.runtime().database();
    const held = [
      ...(
        await (
          await PermissionResolver.create({ db })
        ).resolvePermissions(app.owner.userId, app.owner.tenantId)
      ).permissions,
    ];
    // The widest token an owner can mint that reaches app, recipe and cookbook
    // tools (a token carries at most 64 scopes).
    const wide = await issue(
      held.filter((p) => /^(app|recipes|cookbook)\./.test(p)),
    );
    const plugin = await issue(['app.plugin']);

    // 1. The catalog offers nothing for these packages, and enabling fails.
    for (const query of [
      'assets',
      'tags',
      'document',
      'file',
      'ingestion intake',
    ]) {
      const found = await mcp(app, wide, 'tools/call', {
        name: 'recipes_search',
        arguments: { query },
      });
      const ids = JSON.stringify(
        found.result?.structuredContent?.recipes ?? [],
      );
      expect(ids, query).not.toMatch(/assets\.|tags\.|ingestion\./);
    }
    for (const recipe of [
      'assets.library',
      'assets.attachments',
      'tags.taxonomy',
      'ingestion.inbox',
    ]) {
      const enabled = await mcp(app, wide, 'tools/call', {
        name: 'recipes_enable',
        arguments: { id: recipe, expectedRevision: 0 },
      });
      expect(enabled.result?.isError, recipe).toBe(true);
    }

    // 2. Every model of the three packages stays closed on every surface:
    // REST, MCP, CLI, the assistant and the screens.
    expect(hasRuntimeExposureGate()).toBe(true);
    for (const surface of [
      'rest',
      'mcp',
      'cli',
      'assistant',
      'screen',
    ] as const)
      expect(
        models.filter((model) =>
          isRuntimeModelEnabled(model, {
            surface,
            tenantId: app.owner.tenantId,
          }),
        ),
        surface,
      ).toEqual([]);

    // 3. The tools an MCP client and the assistant are offered.
    for (const [label, token] of [
      ['owner token', wide],
      ['plugin token', plugin],
    ] as const) {
      const listed = (await mcp(app, token, 'tools/list')).result?.tools ?? [];
      expect(listed.length, label).toBeGreaterThan(5);
      for (const tool of listed) {
        expect(tool.name, `${label}: ${tool.name}`).not.toMatch(DOCUMENT_WORDS);
        expect(
          JSON.stringify([tool.description, tool.inputSchema]),
          `${label}: ${tool.name}`,
        ).not.toMatch(/intake|evidence|extracted|filename|upload|\.pdf/i);
      }
    }
    for (const tool of await app.assistantTools())
      expect(tool.definition.name).not.toMatch(DOCUMENT_WORDS);

    // 4. The one thing an MCP client can learn: a count by kind.
    const summary = await mcp(app, wide, 'tools/call', {
      name: 'attention_summary',
      arguments: {},
    });
    expect(summary.result?.structuredContent).toEqual({
      count: 1,
      kinds: [{ kind: 'document', count: 1 }],
      unavailable: false,
    });
    expect(JSON.stringify(summary)).not.toMatch(/secret|canary|\.pdf/i);
    // And it is not offered at all to the plugin's delegated token.
    const delegated = (await mcp(app, plugin, 'tools/list')).result?.tools?.map(
      (tool) => tool.name,
    );
    expect(delegated).not.toContain('attention_summary');
  } finally {
    await app.close();
  }
}, 180_000);
