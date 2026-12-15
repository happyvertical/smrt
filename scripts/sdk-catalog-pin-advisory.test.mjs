import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { sdkCatalogDigest } from '../packages/smrt-dev-mcp/src/knowledge/sdk-catalog.ts';
import {
  checkPin,
  formatSummary,
  readLockedPin,
} from './sdk-catalog-pin-advisory.mjs';

const producer = '@happyvertical/sdk-mcp';
const locked = '1.2.9';
const candidate = '1.2.10';
const registry = 'https://fixture.example/npm/';
const npmrc = `@happyvertical:registry=${registry}`;
const published = '2026-12-01T00:00:00.000Z';
const now = Date.parse(published);
const hour = 60 * 60 * 1000;
const pin = { declared: locked, version: locked, exact: true };

const manifest = { devDependencies: { [producer]: 'catalog:' } };
const workspace = `catalog:
  '${producer}': ${locked}
`;
const lockfile = `lockfileVersion: '9.0'

catalogs:
  default:
    '${producer}':
      specifier: ${locked}
      version: ${locked}

importers:
  packages/other:
    devDependencies:
      '${producer}':
        specifier: ${candidate}
        version: ${candidate}

  packages/smrt-dev-mcp:
    devDependencies:
      '${producer}':
        specifier: 'catalog:'
        version: ${locked}(zod@4.1.0)
  packages/other-later: {}
`;

function fixtureRelease(
  version,
  { target = './dist/catalog.json', modify = () => {} } = {},
) {
  const base = JSON.parse(
    readFileSync(
      new URL(
        '../packages/smrt-dev-mcp/src/knowledge/fixtures/sdk-capability-catalog-v1.fixture.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  const { digest: _, ...payload } = base;
  payload.release.version = version;
  modify(payload);
  const temp = mkdtempSync(join(tmpdir(), 'smrt-sdk-advisory-fixture-'));
  try {
    mkdirSync(join(temp, 'package/dist'), { recursive: true });
    writeFileSync(
      join(temp, 'package/dist/catalog.json'),
      JSON.stringify({
        ...payload,
        digest: sdkCatalogDigest(payload),
      }),
    );
    writeFileSync(
      join(temp, 'package/package.json'),
      JSON.stringify({
        name: producer,
        version,
        exports: { './capability-catalog.json': target },
      }),
    );
    const archive = execFileSync('tar', ['-czf', '-', '-C', temp, 'package']);
    return {
      archive,
      metadata: {
        name: producer,
        version,
        dist: {
          tarball: `${registry}${producer}/-/sdk-mcp-${version}.tgz`,
          integrity: `sha512-${createHash('sha512').update(archive).digest('base64')}`,
        },
      },
    };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

const good = fixtureRelease(candidate);
const equal = fixtureRelease(locked);

function mockRegistry({
  release = good,
  alternatives = [],
  edit = () => {},
  body = release.archive,
} = {}) {
  const { version } = release.metadata;
  const document = {
    'dist-tags': { latest: version },
    versions: {
      [locked]: equal.metadata,
      [version]: structuredClone(release.metadata),
    },
    time: { [version]: published },
  };
  const archives = new Map([[release.metadata.dist.tarball, body]]);
  for (const alternative of alternatives) {
    const { version, dist } = alternative.metadata;
    document.versions[version] = structuredClone(alternative.metadata);
    document.time[version] = published;
    archives.set(dist.tarball, alternative.archive);
  }
  edit(document);
  const requests = [];
  const fetcher = async (url, options) => {
    requests.push(url.href);
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    return url.href === `${registry}@happyvertical%2fsdk-mcp`
      ? Response.json(document)
      : new Response(archives.get(url.href), {
          status: archives.has(url.href) ? 200 : 404,
        });
  };
  return { fetcher, requests };
}

test('selects the exact workspace catalog pin and Dev MCP importer resolution', () => {
  assert.deepEqual(readLockedPin(manifest, workspace, lockfile), pin);
  const directManifest = { dependencies: { [producer]: locked } };
  const directLock = lockfile.replace(
    `  packages/smrt-dev-mcp:
    devDependencies:
      '${producer}':
        specifier: 'catalog:'`,
    `  packages/smrt-dev-mcp:
    dependencies:
      '${producer}':
        specifier: ${locked}`,
  );
  assert.deepEqual(readLockedPin(directManifest, '', directLock), pin);
  const overrideLock = lockfile
    .replace(
      /catalogs:[\s\S]*?(?=importers:)/,
      `overrides:\n  '${producer}': ${locked}\n\n`,
    )
    .replace("specifier: 'catalog:'", `specifier: ${locked}`);
  assert.deepEqual(readLockedPin(manifest, workspace, overrideLock), pin);

  assert.equal(
    readLockedPin(manifest, workspace.replace(locked, candidate), lockfile)
      .exact,
    undefined,
  );
  assert.equal(
    readLockedPin(
      manifest,
      workspace,
      lockfile.replace(
        `version: ${locked}(zod@4.1.0)`,
        `version: ${candidate}`,
      ),
    ).exact,
    undefined,
  );
  assert.equal(readLockedPin({}, workspace, lockfile).version, undefined);
});

test('checks a verified newer catalog against the 72-hour threshold', async () => {
  for (const [age, status] of [
    [71.9, 'pending'],
    [72, 'investigate'],
    [73, 'investigate'],
  ]) {
    const { fetcher, requests } = mockRegistry();
    const result = await checkPin({
      pin,
      npmrc,
      now: now + age * hour,
      fetcher,
    });
    assert.deepEqual(result, {
      locked,
      declared: locked,
      candidate,
      age,
      status,
    });
    assert.deepEqual(requests, [
      `${registry}@happyvertical%2fsdk-mcp`,
      good.metadata.dist.tarball,
    ]);
    assert.match(formatSummary(result), /SMRT Dev MCP maintainers/);
    assert.match(formatSummary(result), /weekly dependency update/);
  }
});

test('verified equal pin stays current even when the release exceeds 72 hours', async () => {
  const { fetcher } = mockRegistry({ release: equal });
  const result = await checkPin({ pin, npmrc, now: now + 90 * hour, fetcher });
  assert.equal(result.status, 'current');
});

test('a missing or stale checked-in pin avoids fetching registry data', async () => {
  const { fetcher, requests } = mockRegistry();
  for (const uncertain of [{}, { declared: candidate, version: locked }]) {
    const result = await checkPin({ pin: uncertain, npmrc, now, fetcher });
    assert.equal(result.status, 'pin-unverified');
  }
  assert.deepEqual(requests, []);
});

test('invalid, stale or unavailable registry metadata remains advisory', async () => {
  const scenarios = [
    async () => {
      throw new Error('fixture network failure');
    },
    async () => new Response('', { status: 503 }),
    async () => new Response('{'),
    mockRegistry({
      edit: (doc) => {
        doc['dist-tags'].latest = '1.2.8';
      },
    }).fetcher,
    mockRegistry({
      edit: (doc) => {
        delete doc.versions[locked];
      },
    }).fetcher,
    mockRegistry({
      edit: (doc) => {
        delete doc.time[candidate];
      },
    }).fetcher,
    mockRegistry({
      edit: (doc) => {
        doc.time[candidate] = '2030-01-01T00:00:00Z';
      },
    }).fetcher,
    mockRegistry({
      edit: (doc) => {
        doc['dist-tags'].latest = '1.2.10-rc.1';
      },
    }).fetcher,
  ];
  for (const fetcher of scenarios) {
    const result = await checkPin({ pin, npmrc, now, fetcher });
    assert.equal(result.status, 'registry-unverified');
    assert.equal(result.age, undefined);
  }
});

test('an incompatible packed export, schema or binding is never called compatible', async () => {
  const scenarios = [
    [fixtureRelease(candidate, { target: '../outside.json' }), /JSON export/],
    [fixtureRelease(candidate, { target: null }), /JSON export/],
    [
      fixtureRelease(candidate, { target: './dist/missing.json' }),
      /readable file/,
    ],
    [
      fixtureRelease(candidate, {
        modify: (catalog) => {
          catalog.schemaVersion = 2;
        },
      }),
      /Unsupported/,
    ],
    [
      fixtureRelease(candidate, {
        modify: (catalog) => {
          catalog.packages = [];
        },
      }),
      /shape or digest/,
    ],
    [
      fixtureRelease(candidate, {
        modify: (catalog) => {
          catalog.release.version = locked;
        },
      }),
      /version differs/,
    ],
  ];
  for (const [release, diagnostic] of scenarios) {
    const { fetcher } = mockRegistry({ release });
    const result = await checkPin({
      pin,
      npmrc,
      now: now + 90 * hour,
      fetcher,
    });
    assert.equal(result.status, 'incompatible');
    assert.match(result.detail, diagnostic);
  }
});

test('blocks archive URLs outside the expected registry and rejects archive integrity mismatches', async () => {
  const redirected = mockRegistry({
    edit: (doc) => {
      doc.versions[candidate].dist.tarball =
        'https://unrelated.example/file.tgz';
    },
  });
  const mismatched = mockRegistry({ body: new Uint8Array([1, 2, 3]) });
  for (const { fetcher } of [redirected, mismatched]) {
    assert.equal(
      (await checkPin({ pin, npmrc, now, fetcher })).status,
      'registry-unverified',
    );
  }
  assert.equal(redirected.requests.length, 1);
});

test('finds the newest compatible predecessor when the latest is incompatible', async () => {
  const latest = fixtureRelease('1.2.11', {
    modify: (catalog) => {
      catalog.schemaVersion = 2;
    },
  });
  const { fetcher, requests } = mockRegistry({
    release: latest,
    alternatives: [good],
  });
  const result = await checkPin({ pin, npmrc, now: now + 90 * hour, fetcher });
  assert.equal(result.candidate, candidate);
  assert.equal(result.status, 'investigate');
  assert.match(result.detail, /1\.2\.11: Unsupported SDK catalog schema/);
  assert.equal(requests.length, 3);
});

test('reports an incomplete comparison after four newer releases', async () => {
  const latest = fixtureRelease('1.2.14', { target: null });
  const alternatives = [13, 12, 11].map((patch) =>
    fixtureRelease(`1.2.${patch}`, { target: null }),
  );
  const { fetcher, requests } = mockRegistry({
    release: latest,
    alternatives: [...alternatives, good],
  });
  const result = await checkPin({ pin, npmrc, now: now + 90 * hour, fetcher });
  assert.equal(result.status, 'registry-unverified');
  assert.match(result.detail, /only checked the 4 newest candidates/);
  assert.equal(requests.length, 5);
});
