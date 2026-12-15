import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  renderCapabilityDiscovery,
  resolveCapabilityDiscovery,
} from './capability-discovery.js';

const catalogPath = fileURLToPath(
  new URL('./fixtures/sdk-capability-catalog-v1.fixture.json', import.meta.url),
);
let rootDir: string;

beforeEach(async () => {
  rootDir = await mkdtemp(join(tmpdir(), 'smrt-sdk-catalog-test-'));
});

afterEach(async () => {
  await rm(rootDir, { recursive: true, force: true });
});

function discover(query = 'Can we read xlsx?') {
  return resolveCapabilityDiscovery({ rootDir, query, catalogPath });
}

async function installWorkbook(version: string, exports: unknown) {
  const directory = join(rootDir, 'node_modules/@happyvertical/spreadsheets');
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, 'package.json'),
    JSON.stringify({
      name: '@happyvertical/spreadsheets',
      version,
      exports,
    }),
  );
  // Even a package listed as locally available must never be imported.
  await writeFile(
    join(directory, 'index.js'),
    'throw new Error("Do not load me")',
  );
}

describe('fixture-first SDK discovery', () => {
  it('returns provenance and a public binding on a clean project', async () => {
    const discovery = await discover();
    expect(discovery).toMatchObject({
      catalogStatus: 'available',
      release: { version: '0.124.1' },
      digest:
        'sha256:56bd51d47912213ef8280b3a730c4346fbcc9ccd77b0efce4ccfb0b42f8f537f',
      coverage: { inventory: 'complete', intents: 'partial' },
      matches: [
        {
          local: { status: 'missing' },
          exposure: 'unknown',
          capability: {
            binding: {
              importPath: '@happyvertical/spreadsheets',
              symbol: 'getSpreadsheets',
              member: 'read',
            },
            example: { id: 'xlsx-workbook-roundtrip' },
          },
        },
      ],
    });
    expect(renderCapabilityDiscovery(discovery)).toContain(
      '(await getSpreadsheets(...)).read(...)',
    );
    expect(await discover()).toEqual(discovery);
    expect((await discover('xlsx')).matches).toEqual(discovery.matches);
  });

  it('reports an older installed version missing the public export', async () => {
    await installWorkbook('0.40.0', { './other': './index.js' });
    const { matches } = await discover();
    expect(matches[0]).toMatchObject({
      local: { status: 'export-missing', version: '0.40.0' },
      exposure: 'unknown',
    });
  });

  it('leaves the symbol unverified at a different installed version', async () => {
    await installWorkbook('0.125.0', { '.': './index.js' });
    const { matches } = await discover();
    expect(matches[0]).toMatchObject({
      local: { status: 'version-unverified', version: '0.125.0' },
      exposure: 'unknown',
    });
  });

  it('uses the current host principal for exact-version installed bindings', async () => {
    await installWorkbook('0.124.1', {
      '.': { types: './types.d.ts', import: './index.js' },
    });
    expect((await discover()).matches[0]).toMatchObject({
      local: { status: 'binding-available' },
      exposure: 'unknown',
    });
    const canUseBinding = ({
      principal,
      localVersion,
    }: {
      principal: string;
      localVersion: string;
    }) => {
      expect(localVersion).toBe('0.124.1');
      if (principal === 'unreachable') throw new Error('Host unavailable');
      return principal === 'workspace-owner';
    };
    for (const [principal, exposure] of [
      ['guest', 'denied'],
      ['workspace-owner', 'exposed'],
      ['unreachable', 'unknown'],
      ['', 'unknown'],
    ]) {
      const { matches } = await resolveCapabilityDiscovery({
        rootDir,
        catalogPath,
        query: 'read xlsx',
        host: { principal, canUseBinding },
      });
      expect(matches[0].exposure).toBe(exposure);
    }
  });

  it('limits verified absence to the producer-declared scope', async () => {
    const scoped = await discover(
      'Does @happyvertical/spreadsheets read legacy XLS?',
    );
    expect(scoped.matches).toEqual([]);
    expect(scoped.verifiedAbsences).toEqual([
      expect.objectContaining({
        packageName: '@happyvertical/spreadsheets',
        evidenceUrl: expect.stringContaining('/spreadsheets.test.ts'),
      }),
    ]);
    const global = await discover('Can the SDK read legacy XLS?');
    expect(global.verifiedAbsences).toEqual([]);
    expect(global.matches).toEqual([]);
    expect(renderCapabilityDiscovery(global)).toContain(
      'availability is unknown',
    );
  });

  it('diagnoses missing, unsupported, invalid JSON, invalid shape and changed digest', async () => {
    const input = join(rootDir, 'catalog.json');
    const lookup = () =>
      resolveCapabilityDiscovery({
        rootDir,
        catalogPath: input,
        query: 'read xlsx',
      });
    expect((await lookup()).catalogStatus).toBe('missing');
    const fixture = JSON.parse(await readFile(catalogPath, 'utf8'));
    for (const [contents, expected] of [
      [JSON.stringify({ ...fixture, schemaVersion: 2 }), 'unsupported-schema'],
      ['{', 'corrupt'],
      [
        JSON.stringify({
          ...fixture,
          coverage: { inventory: 'future', intents: 'complete' },
        }),
        'corrupt',
      ],
      [JSON.stringify({ ...fixture, digest: 'sha256:mismatch' }), 'corrupt'],
    ]) {
      await writeFile(input, contents);
      expect(await lookup()).toMatchObject({
        catalogStatus: expected,
        matches: [],
        verifiedAbsences: [],
      });
    }
  });
});
