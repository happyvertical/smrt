import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer } from '../index.js';
import {
  buildKnowledgeIndex,
  findCapability,
  renderFindCapabilityMarkdown,
  type SmrtKnowledgeIndex,
} from './index.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..', '..');

let sharedIndex: SmrtKnowledgeIndex;

beforeAll(async () => {
  sharedIndex = await buildKnowledgeIndex({
    rootDir: repoRoot,
    includeDocs: true,
  });
}, 60_000);

describe('findCapability benchmark queries (#6630)', () => {
  it.each([
    ['webhook signature', ['@happyvertical/smrt-webhooks']],
    ['tenant field overrides', ['@happyvertical/smrt-fields']],
    ['nightly job', ['@happyvertical/smrt-jobs', '@happyvertical/smrt-agents']],
    ['invoice', ['@happyvertical/smrt-commerce']],
    ['invoice line item money', ['@happyvertical/smrt-commerce']],
    [
      'minimal row test',
      ['@happyvertical/smrt-vitest', '@happyvertical/smrt-core'],
    ],
  ])('ranks owning package in top 3 for benchmark query %j', async (query, expectedOwners) => {
    const result = await findCapability({
      query,
      rootDir: repoRoot,
      index: sharedIndex,
      limit: 10,
    });
    expect(result.matches.length).toBeGreaterThan(0);
    const top3Packages = result.matches
      .slice(0, 3)
      .map((match) => match.packageName);
    expect(
      top3Packages.some((pkg) => expectedOwners.includes(pkg)),
      `Expected top 3 for "${query}" to include one of ${expectedOwners.join(', ')}, got: ${JSON.stringify(
        result.matches.slice(0, 3).map((m) => ({
          kind: m.kind,
          name: m.name,
          pkg: m.packageName,
          score: m.score,
        })),
      )}`,
    ).toBe(true);
  });

  it('indexes UI slots (./ui), recipes, CLI commands, and MCP tools with filters', async () => {
    const uiResult = await findCapability({
      query: 'article card',
      rootDir: repoRoot,
      index: sharedIndex,
      kinds: ['ui-slot'],
    });
    expect(uiResult.matches[0]).toMatchObject({
      kind: 'ui-slot',
      packageName: '@happyvertical/smrt-content',
    });
    expect(uiResult.matches[0]?.entrypoint).toContain(
      '@happyvertical/smrt-content/ui',
    );

    const recipeResult = await findCapability({
      query: 'form customization',
      rootDir: repoRoot,
      index: sharedIndex,
      kinds: ['recipe'],
    });
    expect(recipeResult.matches[0]).toMatchObject({
      kind: 'recipe',
      id: 'fields.form-customization',
      packageName: '@happyvertical/smrt-fields',
    });

    const cliResult = await findCapability({
      query: 'smrt add package',
      rootDir: repoRoot,
      index: sharedIndex,
      kinds: ['cli-command'],
    });
    expect(cliResult.matches[0]?.packageName).toBe('@happyvertical/smrt-cli');

    const md = renderFindCapabilityMarkdown(recipeResult);
    expect(md).toContain('# SMRT Capability Search: form customization');
    expect(md).toContain('fields.form-customization');
  });
});

describe('findCapability in an isolated downstream consumer project', () => {
  let consumerDir: string;

  beforeAll(() => {
    consumerDir = mkdtempSync(join(tmpdir(), 'smrt-find-cap-consumer-'));
    writeFileSync(
      join(consumerDir, 'package.json'),
      JSON.stringify({
        name: '@acme/downstream-app',
        private: true,
        dependencies: { '@happyvertical/smrt-core': '0.81.0' },
      }),
    );
    const installedCore = join(
      consumerDir,
      'node_modules',
      '@happyvertical',
      'smrt-core',
    );
    mkdirSync(installedCore, { recursive: true });
    writeFileSync(
      join(installedCore, 'package.json'),
      JSON.stringify({
        name: '@happyvertical/smrt-core',
        version: '0.81.0',
        description: 'Core SMRT framework',
      }),
    );
  });

  afterAll(() => {
    rmSync(consumerDir, { recursive: true, force: true });
  });

  it('discovers uninstalled upstream packages with available status and smrt add hint', async () => {
    const result = await findCapability({
      query: 'webhook signature',
      rootDir: consumerDir,
    });
    const webhookMatch = result.matches
      .slice(0, 3)
      .find((m) => m.packageName === '@happyvertical/smrt-webhooks');
    expect(webhookMatch).toBeDefined();
    expect(webhookMatch?.installStatus).toBe('available');
    expect(webhookMatch?.installHint).toBe(
      'smrt add @happyvertical/smrt-webhooks',
    );

    const installedOnly = await findCapability({
      query: 'webhook signature',
      rootDir: consumerDir,
      installedOnly: true,
    });
    expect(
      installedOnly.matches.some(
        (m) => m.packageName === '@happyvertical/smrt-webhooks',
      ),
    ).toBe(false);
  });

  it('serves find-capability over the MCP server envelope with sanitized rootDir', async () => {
    const server = createServer();
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);
    try {
      const response = (await client.callTool({
        name: 'find-capability',
        arguments: {
          query: 'tenant field overrides',
          rootDir: consumerDir,
          limit: 5,
        },
      })) as {
        structuredContent?: {
          ok: boolean;
          data: { rootDir: string; matches: Array<{ packageName: string }> };
        };
      };
      expect(response.structuredContent?.ok).toBe(true);
      expect(response.structuredContent?.data.rootDir).toBe('.');
      expect(
        response.structuredContent?.data.matches
          .slice(0, 3)
          .some((m) => m.packageName === '@happyvertical/smrt-fields'),
      ).toBe(true);
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });
});
