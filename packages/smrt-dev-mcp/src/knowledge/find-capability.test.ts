import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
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
  it('discovers recipes via OxcScanner fallback when a package has no built artifacts', async () => {
    const tempPkgRoot = mkdtempSync(join(tmpdir(), 'smrt-recipe-fallback-'));
    try {
      mkdirSync(join(tempPkgRoot, 'src'), { recursive: true });
      writeFileSync(
        join(tempPkgRoot, 'package.json'),
        JSON.stringify({
          name: '@acme/unbuilt-recipes',
          version: '0.1.0',
          exports: { '.': './dist/index.js' },
          dependencies: { '@happyvertical/smrt-core': '0.81.6' },
        }),
      );
      writeFileSync(
        join(tempPkgRoot, 'src', 'recipes.ts'),
        `import { SmrtRecipe } from '@happyvertical/smrt-core';
export class UnbuiltCustomizationRecipe extends SmrtRecipe {
  static id = 'unbuilt.form-customization';
  static label = 'Unbuilt form customization';
  static summary = 'Customize unbuilt forms without prior dist artifacts.';
  static synonyms = ['form defaults'];
}
`,
      );
      const fallbackIndex = await buildKnowledgeIndex({
        rootDir: tempPkgRoot,
        includeDocs: false,
      });
      const result = await findCapability({
        query: 'unbuilt form customization',
        rootDir: tempPkgRoot,
        index: fallbackIndex,
        kinds: ['recipe'],
      });
      expect(result.matches[0]).toMatchObject({
        kind: 'recipe',
        id: 'unbuilt.form-customization',
        packageName: '@acme/unbuilt-recipes',
      });
    } finally {
      rmSync(tempPkgRoot, { recursive: true, force: true });
    }
  });
});

describe('findCapability in an isolated downstream consumer project', () => {
  let consumerDir: string;
  let shippedPkgRoot: string;

  beforeAll(async () => {
    shippedPkgRoot = mkdtempSync(join(tmpdir(), 'smrt-find-cap-shipped-'));
    mkdirSync(join(shippedPkgRoot, 'dist'), { recursive: true });
    const mcpPkgJson = JSON.parse(
      readFileSync(
        join(repoRoot, 'packages', 'smrt-dev-mcp', 'package.json'),
        'utf8',
      ),
    ) as { name: string; version: string };
    writeFileSync(
      join(shippedPkgRoot, 'package.json'),
      JSON.stringify({ name: mcpPkgJson.name, version: mcpPkgJson.version }),
    );
    const { shipPackageKnowledge } = (await import(
      pathToFileURL(join(repoRoot, 'scripts', 'ship-knowledge-pages.mjs')).href
    )) as {
      shipPackageKnowledge: (pkgDir: string, rootDir: string) => string[];
    };
    shipPackageKnowledge(shippedPkgRoot, repoRoot);

    // In isolated CI test shards, sibling packages (e.g. products/commerce)
    // have not been built yet, so catalog.json lacks their dist-only
    // component entries. Backfill missing component/recipe entries from the
    // source-scanned monorepo index so downstream discovery tests remain
    // self-contained without a full workspace build.
    const catalogPath = join(
      shippedPkgRoot,
      'dist',
      'knowledge',
      'catalog.json',
    );
    const catalog = JSON.parse(readFileSync(catalogPath, 'utf8')) as {
      schemaVersion: number;
      cliVersion?: string;
      entries: Array<Record<string, unknown>>;
      diagnostics: string[];
    };
    const seenIds = new Set(
      catalog.entries.map((entry) => `${entry.category}:${entry.id}`),
    );
    for (const pkg of sharedIndex.packages) {
      if (pkg.isWorkspaceRoot || pkg.isPrivate || pkg.kind === 'sdk') continue;
      for (const obj of pkg.objects) {
        const id = obj.qualifiedName ?? obj.className;
        if (seenIds.has(`component:${id}`)) continue;
        seenIds.add(`component:${id}`);
        catalog.entries.push({
          layer: 'smrt',
          packageName: pkg.name,
          version: pkg.version,
          origin: 'release-catalog',
          category: 'component',
          id,
          title: obj.className,
          source: `${pkg.relativeDirectory}/src`,
          summary: `@smrt() model ${obj.className} in ${pkg.name}.`,
        });
      }
      for (const recipe of pkg.recipes ?? pkg.domainKnowledge?.recipes ?? []) {
        if (seenIds.has(`recipe:${recipe.id}`)) continue;
        seenIds.add(`recipe:${recipe.id}`);
        catalog.entries.push({
          layer: 'smrt',
          packageName: pkg.name,
          version: pkg.version,
          origin: 'release-catalog',
          category: 'recipe',
          id: recipe.id,
          title: recipe.label,
          source: `${pkg.relativeDirectory}/src`,
          summary: recipe.summary,
          keywords: recipe.synonyms?.join(' '),
          next: 'smrt kitchen',
        });
      }
    }
    writeFileSync(catalogPath, `${JSON.stringify(catalog)}\n`);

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
    if (consumerDir) rmSync(consumerDir, { recursive: true, force: true });
    if (shippedPkgRoot)
      rmSync(shippedPkgRoot, { recursive: true, force: true });
  });

  it('discovers uninstalled upstream packages with available status and smrt add hint', async () => {
    const result = await findCapability({
      query: 'webhook signature',
      rootDir: consumerDir,
      packageRoot: shippedPkgRoot,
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
      packageRoot: shippedPkgRoot,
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

  it('handles Object.prototype keys like "constructor" without throwing', async () => {
    const result = await findCapability({
      query: 'constructor',
      rootDir: consumerDir,
      packageRoot: shippedPkgRoot,
    });
    expect(Array.isArray(result.matches)).toBe(true);
  });

  it('discovers @happyvertical/smrter and registered CLI commands like users:grant-installation-owner', async () => {
    const smrterResult = await findCapability({
      query: 'smrter',
      rootDir: consumerDir,
      packageRoot: shippedPkgRoot,
      kinds: ['package'],
    });
    expect(
      smrterResult.matches.some(
        (m) => m.packageName === '@happyvertical/smrter',
      ),
    ).toBe(true);

    const cliCmdResult = await findCapability({
      query: 'users:grant-installation-owner',
      rootDir: consumerDir,
      packageRoot: shippedPkgRoot,
      kinds: ['cli-command'],
    });
    expect(
      cliCmdResult.matches.some((m) =>
        m.name.includes('users:grant-installation-owner'),
      ),
    ).toBe(true);
  });

  it('never misclassifies domain models like Sku or type-only aliases like WorkerRunner as services, while indexing star-reexported factories like createDispatchBus and smrt app subcommands', async () => {
    const svcResult = await findCapability({
      query: 'Sku',
      rootDir: consumerDir,
      packageRoot: shippedPkgRoot,
      kinds: ['service'],
    });
    expect(svcResult.matches.some((m) => m.name === 'Sku')).toBe(false);

    const workerRunnerSvc = await findCapability({
      query: 'WorkerRunner',
      rootDir: consumerDir,
      packageRoot: shippedPkgRoot,
      kinds: ['service'],
    });
    expect(workerRunnerSvc.matches.some((m) => m.name === 'WorkerRunner')).toBe(
      false,
    );

    const dispatchBusSvc = await findCapability({
      query: 'createDispatchBus',
      rootDir: consumerDir,
      packageRoot: shippedPkgRoot,
      kinds: ['service'],
    });
    expect(
      dispatchBusSvc.matches.some(
        (m) =>
          m.name === 'createDispatchBus' &&
          m.packageName === '@happyvertical/smrt-core',
      ),
    ).toBe(true);

    const appStartCli = await findCapability({
      query: 'smrt app start',
      rootDir: consumerDir,
      packageRoot: shippedPkgRoot,
      kinds: ['cli-command'],
    });
    expect(
      appStartCli.matches.some((m) => m.name.startsWith('smrt app start')),
    ).toBe(true);

    const appDoctorCli = await findCapability({
      query: 'smrt app doctor',
      rootDir: consumerDir,
      packageRoot: shippedPkgRoot,
      kinds: ['cli-command'],
    });
    expect(
      appDoctorCli.matches.some((m) => m.name.startsWith('smrt app doctor')),
    ).toBe(true);

    const modelResult = await findCapability({
      query: 'Sku',
      rootDir: consumerDir,
      packageRoot: shippedPkgRoot,
      kinds: ['model'],
    });
    expect(
      modelResult.matches.some(
        (m) =>
          m.name === 'Sku' && m.packageName === '@happyvertical/smrt-products',
      ),
    ).toBe(true);
  });

  it('indexes single-package root-owned models and keeps newer release-only models marked available with their release version', async () => {
    const appDir = mkdtempSync(join(tmpdir(), 'smrt-single-app-'));
    try {
      writeFileSync(
        join(appDir, 'package.json'),
        JSON.stringify({
          name: '@acme/single-app',
          version: '0.1.0',
          dependencies: {
            '@happyvertical/smrt-commerce': '0.77.9',
            '@happyvertical/smrt-cli': '0.77.9',
            '@happyvertical/spreadsheets': '0.40.0',
          },
        }),
      );
      mkdirSync(join(appDir, '.smrt'), { recursive: true });
      writeFileSync(
        join(appDir, '.smrt', 'smrt-knowledge.json'),
        JSON.stringify({
          schemaVersion: 1,
          packageName: '@acme/single-app',
          packageVersion: '0.1.0',
          sensitiveFieldsExcluded: true,
          prompts: [],
          recipes: [],
          relationships: { dependsOn: [], dependedOnBy: [], edges: [] },
          sourceHashes: {},
          objects: [
            {
              name: 'BakeryBatchTicket',
              qualifiedName: '@acme/single-app:BakeryBatchTicket',
              description: 'Custom downstream bakery batch model.',
              fields: [],
              relationships: [],
              methods: [],
              surfaces: [],
            },
          ],
          surfaces: [],
        }),
      );

      // Simulate an older installed @happyvertical/smrt-commerce@0.77.9 that
      // predates ProcurementRfqRecord.
      const oldCommerceDir = join(
        appDir,
        'node_modules',
        '@happyvertical',
        'smrt-commerce',
      );
      mkdirSync(join(oldCommerceDir, 'dist'), { recursive: true });
      writeFileSync(
        join(oldCommerceDir, 'package.json'),
        JSON.stringify({
          name: '@happyvertical/smrt-commerce',
          version: '0.77.9',
          description: 'Older commerce install',
        }),
      );
      writeFileSync(
        join(oldCommerceDir, 'dist', 'smrt-knowledge.json'),
        JSON.stringify({
          schemaVersion: 1,
          packageName: '@happyvertical/smrt-commerce',
          packageVersion: '0.77.9',
          sensitiveFieldsExcluded: true,
          prompts: [],
          recipes: [],
          relationships: { dependsOn: [], dependedOnBy: [], edges: [] },
          sourceHashes: {},
          objects: [
            {
              name: 'Invoice',
              qualifiedName: '@happyvertical/smrt-commerce:Invoice',
              description: 'Installed 0.77.9 Invoice model.',
              fields: [],
              relationships: [],
              methods: [],
              surfaces: [],
            },
          ],
          surfaces: [],
        }),
      );

      const rootModelSearch = await findCapability({
        query: 'BakeryBatchTicket',
        rootDir: appDir,
        packageRoot: shippedPkgRoot,
        kinds: ['model'],
      });
      expect(rootModelSearch.matches[0]).toMatchObject({
        name: 'BakeryBatchTicket',
        packageName: '@acme/single-app',
        installStatus: 'workspace',
      });

      const releaseOnlyModel = await findCapability({
        query: 'ProcurementRfqRecord',
        rootDir: appDir,
        packageRoot: shippedPkgRoot,
        kinds: ['model'],
      });
      const rfqMatch = releaseOnlyModel.matches.find(
        (m) => m.name === 'ProcurementRfqRecord',
      );
      expect(rfqMatch).toBeDefined();
      expect(rfqMatch?.installStatus).toBe('available');
      expect(rfqMatch?.version).not.toBe('0.77.9');
      expect(rfqMatch?.installHint).toMatch(
        /^pnpm up @happyvertical\/smrt-commerce@\^/,
      );

      const installedOnlyRfq = await findCapability({
        query: 'ProcurementRfqRecord',
        rootDir: appDir,
        packageRoot: shippedPkgRoot,
        kinds: ['model'],
        installedOnly: true,
      });
      expect(
        installedOnlyRfq.matches.some((m) => m.name === 'ProcurementRfqRecord'),
      ).toBe(false);

      // Simulate an older installed @happyvertical/smrt-cli@0.77.9 that had
      // `db:migrate` in its dist bundle, predating `users:grant-installation-owner`.
      const oldCliDir = join(
        appDir,
        'node_modules',
        '@happyvertical',
        'smrt-cli',
      );
      mkdirSync(join(oldCliDir, 'dist'), { recursive: true });
      writeFileSync(
        join(oldCliDir, 'package.json'),
        JSON.stringify({
          name: '@happyvertical/smrt-cli',
          version: '0.77.9',
          description: 'Older CLI install',
        }),
      );
      writeFileSync(
        join(oldCliDir, 'dist', 'index.js'),
        "export const commands = { 'db:migrate': {} };\n",
      );

      const oldCliExistingCmd = await findCapability({
        query: 'db:migrate',
        rootDir: appDir,
        packageRoot: shippedPkgRoot,
        kinds: ['cli-command'],
      });
      const migrateMatch = oldCliExistingCmd.matches.find((m) =>
        m.name.includes('db:migrate'),
      );
      expect(migrateMatch).toMatchObject({
        installStatus: 'installed',
        version: '0.77.9',
      });

      const newerCliCmd = await findCapability({
        query: 'users:grant-installation-owner',
        rootDir: appDir,
        packageRoot: shippedPkgRoot,
        kinds: ['cli-command'],
      });
      const grantMatch = newerCliCmd.matches.find((m) =>
        m.name.includes('users:grant-installation-owner'),
      );
      expect(grantMatch).toBeDefined();
      expect(grantMatch?.installStatus).toBe('available');
      expect(grantMatch?.version).not.toBe('0.77.9');
      expect(grantMatch?.installHint).toMatch(
        /^pnpm up @happyvertical\/smrt-cli@\^/,
      );

      const installedOnlyGrant = await findCapability({
        query: 'users:grant-installation-owner',
        rootDir: appDir,
        packageRoot: shippedPkgRoot,
        kinds: ['cli-command'],
        installedOnly: true,
      });
      expect(
        installedOnlyGrant.matches.some((m) =>
          m.name.includes('users:grant-installation-owner'),
        ),
      ).toBe(false);

      // Simulate an installed SDK package (@happyvertical/spreadsheets@0.40.0)
      // that lacks the required public export (`export-missing`): must stay
      // `available` with an upgrade hint rather than being promoted by
      // `localPackages.has(pkgName)` to `installed @0.40.0`.
      const oldSpreadsheetsDir = join(
        appDir,
        'node_modules',
        '@happyvertical',
        'spreadsheets',
      );
      mkdirSync(oldSpreadsheetsDir, { recursive: true });
      writeFileSync(
        join(oldSpreadsheetsDir, 'package.json'),
        JSON.stringify({
          name: '@happyvertical/spreadsheets',
          version: '0.40.0',
          exports: {
            './other': './dist/other.js',
          },
        }),
      );

      const sdkExportMissing = await findCapability({
        query: 'getSpreadsheets',
        rootDir: appDir,
        packageRoot: shippedPkgRoot,
        kinds: ['sdk-capability'],
      });
      const sdkMatch = sdkExportMissing.matches.find(
        (m) => m.packageName === '@happyvertical/spreadsheets',
      );
      expect(sdkMatch).toBeDefined();
      expect(sdkMatch?.installStatus).toBe('available');
      expect(sdkMatch?.version).not.toBe('0.40.0');
      expect(sdkMatch?.installHint).toMatch(
        /^pnpm up @happyvertical\/spreadsheets@\^/,
      );

      const sdkInstalledOnly = await findCapability({
        query: 'getSpreadsheets',
        rootDir: appDir,
        packageRoot: shippedPkgRoot,
        kinds: ['sdk-capability'],
        installedOnly: true,
      });
      expect(
        sdkInstalledOnly.matches.some(
          (m) => m.packageName === '@happyvertical/spreadsheets',
        ),
      ).toBe(false);
    } finally {
      rmSync(appDir, { recursive: true, force: true });
    }
  });
});
