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
import { pathToFileURL } from 'node:url';
import {
  loadPinnedSdkCatalog,
  sdkCatalogDigest,
} from '../packages/smrt-dev-mcp/src/knowledge/sdk-catalog.ts';
import {
  refreshLatestSdkCatalog,
  refreshSdkCatalog,
} from './refresh-sdk-catalog.mjs';
import { checkPin, formatSummary } from './sdk-catalog-pin-advisory.mjs';

const producer = '@happyvertical/sdk-mcp';
const locked = '1.2.9';
const candidate = '1.2.10';
const registry = 'https://npm.happyvertical.com/';
const npmrc = `@happyvertical:registry=${registry}`;
const published = '2026-12-01T00:00:00.000Z';
const now = Date.parse(published);
const hour = 60 * 60 * 1000;
const pin = {
  status: 'available',
  pin: { requestedVersion: locked, releaseVersion: locked },
};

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
      bytes: readFileSync(join(temp, 'package/dist/catalog.json')),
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
    const metadataUrl = `${registry}@happyvertical%2fsdk-mcp`;
    if (url.href === metadataUrl) return Response.json(document);
    if (url.href.startsWith(`${metadataUrl}/`)) {
      return Response.json(
        document.versions[url.href.slice(metadataUrl.length + 1)] ?? {},
      );
    }
    return new Response(archives.get(url.href), {
      status: archives.has(url.href) ? 200 : 404,
    });
  };
  return { fetcher, requests };
}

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
      requested: locked,
      candidate,
      age,
      status,
    });
    assert.deepEqual(requests, [
      `${registry}@happyvertical%2fsdk-mcp`,
      good.metadata.dist.tarball,
    ]);
    assert.match(formatSummary(result), /SMRT Dev MCP maintainers/);
    assert.match(formatSummary(result), /Refresh SDK Catalog/);
  }
});

test('verified equal pin stays current even when the release exceeds 72 hours', async () => {
  const { fetcher } = mockRegistry({ release: equal });
  const result = await checkPin({ pin, npmrc, now: now + 90 * hour, fetcher });
  assert.equal(result.status, 'current');
});

test('a missing or stale checked-in pin avoids fetching registry data', async () => {
  const { fetcher, requests } = mockRegistry();
  for (const uncertain of [
    { status: 'missing', diagnostic: 'missing' },
    { status: 'corrupt', diagnostic: 'requested version differs' },
  ]) {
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

function temporaryData(t, requestedVersion) {
  const path = mkdtempSync(join(tmpdir(), 'smrt-sdk-refresh-fixture-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  const directory = pathToFileURL(`${path}/`);
  const manifest = new URL('pin.json', directory);
  const leaf = new URL('capability-catalog.json', directory);
  writeFileSync(
    manifest,
    JSON.stringify({
      schemaVersion: 1,
      packageName: producer,
      requestedVersion,
    }),
  );
  writeFileSync(leaf, equal.bytes);
  return { directory, manifest, leaf };
}

test('refresh fetches the exact requested release and saves a deterministic verified pair', async (t) => {
  const { directory, manifest, leaf } = temporaryData(t, candidate);
  const { fetcher, requests } = mockRegistry();
  const result = await refreshSdkCatalog({ directory, npmrc, fetcher });
  assert.deepEqual(requests, [
    `${registry}@happyvertical%2fsdk-mcp/${candidate}`,
    good.metadata.dist.tarball,
  ]);
  assert.deepEqual(readFileSync(leaf), good.bytes);
  const pinBytes = readFileSync(manifest);
  assert.deepEqual(JSON.parse(pinBytes), result);
  const loaded = loadPinnedSdkCatalog(directory);
  assert.equal(loaded.status, 'available');
  assert.deepEqual(loaded.pin, result);
  assert.equal(loaded.catalog.release.version, candidate);
  await refreshSdkCatalog({ directory, npmrc, fetcher });
  assert.deepEqual(readFileSync(manifest), pinBytes);
  assert.deepEqual(readFileSync(leaf), good.bytes);
  writeFileSync(
    manifest,
    JSON.stringify({ ...result, requestedVersion: '1.2.11' }),
  );
  const mismatch = loadPinnedSdkCatalog(directory);
  assert.equal(mismatch.status, 'corrupt');
  assert.match(mismatch.diagnostic, /requested SDK catalog version differs/);
});

test('refresh leaves both files unchanged when requested or archive evidence is invalid', async (t) => {
  const scenarios = [
    {
      version: '^1.2.10',
      registry: npmrc,
      mock: mockRegistry(),
      error: /exact stable/,
    },
    {
      version: candidate,
      registry: '@happyvertical:registry=https://outside.example/',
      mock: mockRegistry(),
      error: /scope registry/,
    },
    {
      version: candidate,
      registry: npmrc,
      mock: mockRegistry({ body: 'wrong data' }),
      error: /integrity mismatch/,
    },
    {
      version: candidate,
      registry: npmrc,
      mock: mockRegistry({
        release: fixtureRelease(candidate, {
          modify: (catalog) => {
            catalog.release.revision = 'unverified';
          },
        }),
      }),
      error: /full producer release revision/,
    },
    {
      version: candidate,
      registry: npmrc,
      mock: mockRegistry({
        edit: (document) => {
          document.versions[candidate].version = locked;
        },
      }),
      error: /matching exact/,
    },
    {
      version: candidate,
      registry: npmrc,
      mock: mockRegistry({
        edit: (document) => {
          document.versions[candidate].dist.tarball =
            'https://outside.example/archive.tgz';
        },
      }),
      error: /archive URL/,
    },
  ];
  for (const { version, registry, mock, error } of scenarios) {
    const { directory, manifest, leaf } = temporaryData(t, version);
    const originalPin = readFileSync(manifest);
    await assert.rejects(
      refreshSdkCatalog({ directory, npmrc: registry, fetcher: mock.fetcher }),
      error,
    );
    assert.deepEqual(readFileSync(manifest), originalPin);
    assert.deepEqual(readFileSync(leaf), equal.bytes);
  }
});

test('refresh preserves an updated request made while fetching', async (t) => {
  const { directory, manifest, leaf } = temporaryData(t, candidate);
  const { fetcher } = mockRegistry();
  const newPin = JSON.stringify({
    schemaVersion: 1,
    packageName: producer,
    requestedVersion: '1.2.11',
  });
  const moveRequest = async (url, options) => {
    writeFileSync(manifest, newPin);
    return fetcher(url, options);
  };
  await assert.rejects(
    refreshSdkCatalog({ directory, npmrc, fetcher: moveRequest }),
    /changed during refresh/,
  );
  assert.equal(readFileSync(manifest, 'utf8'), newPin);
  assert.deepEqual(readFileSync(leaf), equal.bytes);
});

test('Renovate still inherits shared updates and no longer writes the catalog pin', () => {
  const config = JSON.parse(
    readFileSync(new URL('../renovate.json', import.meta.url)),
  );
  assert.deepEqual(config.extends, [
    'local>happyvertical/renovate-config:smrt',
  ]);
  assert.ok(
    !config.customManagers?.some(
      ({ depNameTemplate }) => depNameTemplate === producer,
    ),
  );
});

async function seedLockedData(t) {
  const data = temporaryData(t, locked);
  await refreshSdkCatalog({
    directory: data.directory,
    npmrc,
    fetcher: mockRegistry({ release: equal }).fetcher,
  });
  return data;
}

test('scheduled generation adopts exact verified release bytes and reruns as a no-op', async (t) => {
  const { directory, manifest, leaf } = await seedLockedData(t);
  const { fetcher, requests } = mockRegistry();
  const adopted = await refreshLatestSdkCatalog({ directory, npmrc, fetcher });
  assert.equal(adopted.releaseVersion, candidate);
  assert.equal(loadPinnedSdkCatalog(directory).status, 'available');
  assert.deepEqual(readFileSync(leaf), good.bytes);
  assert.deepEqual(requests, [
    `${registry}@happyvertical%2fsdk-mcp`,
    good.metadata.dist.tarball,
    `${registry}@happyvertical%2fsdk-mcp/${candidate}`,
    good.metadata.dist.tarball,
  ]);

  const pinBytes = readFileSync(manifest);
  assert.equal(
    await refreshLatestSdkCatalog({ directory, npmrc, fetcher }),
    undefined,
  );
  assert.deepEqual(readFileSync(manifest), pinBytes);
  assert.deepEqual(readFileSync(leaf), good.bytes);
});

test('scheduled generation leaves the verified pair intact on registry or compatibility failure', async (t) => {
  const { directory, manifest, leaf } = await seedLockedData(t);
  const pinBytes = readFileSync(manifest);
  const { fetcher } = mockRegistry();
  const exact = `${registry}@happyvertical%2fsdk-mcp/${candidate}`;
  const invalid = [
    [
      mockRegistry({ body: 'bad digest' }).fetcher,
      /archive could not be verified/,
    ],
    [
      mockRegistry({
        release: fixtureRelease(candidate, {
          modify: (data) => {
            data.schemaVersion = 2;
          },
        }),
      }).fetcher,
      /Unsupported SDK catalog schema/,
    ],
    [
      (url, options) =>
        url.href === exact
          ? Response.json(equal.metadata)
          : fetcher(url, options),
      /matching exact SDK release metadata/,
    ],
    [
      () => {
        throw new Error('offline');
      },
      /metadata could not be read/,
    ],
  ];
  for (const [fetcher, diagnostic] of invalid) {
    await assert.rejects(
      refreshLatestSdkCatalog({ directory, npmrc, fetcher }),
      diagnostic,
    );
    assert.deepEqual(readFileSync(manifest), pinBytes);
    assert.deepEqual(readFileSync(leaf), equal.bytes);
  }
});

test('scheduled generation rejects a request-only edit before registry access', async (t) => {
  const { directory, manifest, leaf } = await seedLockedData(t);
  const request = {
    ...JSON.parse(readFileSync(manifest)),
    requestedVersion: candidate,
  };
  writeFileSync(manifest, JSON.stringify(request));
  const { fetcher, requests } = mockRegistry();
  await assert.rejects(
    refreshLatestSdkCatalog({ directory, npmrc, fetcher }),
    /requested SDK catalog version differs/,
  );
  assert.deepEqual(requests, []);
  assert.deepEqual(JSON.parse(readFileSync(manifest)), request);
  assert.deepEqual(readFileSync(leaf), equal.bytes);
});
