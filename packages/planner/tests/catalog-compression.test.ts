import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { expect, it, vi } from 'vitest';
import {
  canonicalCatalogs,
  compressCatalogs,
  encodeBase85,
  poolCatalogs,
} from '../../../scripts/catalog-compression.mjs';
import { compressedCatalogData } from '../src/lib/i18n/catalog.compressed.generated.js';
import {
  decodeCatalogBase85,
  expandPlannerCatalogs,
  loadCompressedPlannerData,
} from '../src/lib/i18n/catalog-codec.js';
import { loadPlannerCatalogs } from '../src/lib/i18n/compressed-catalogs.js';

it('roundtrips every byte and partial block without JS/HTML delimiter escaping', () => {
  for (let length = 0; length < 261; length++) {
    const bytes = Uint8Array.from(
      { length },
      (_, index) => (index * 97 + length) % 256,
    );
    const encoded = encodeBase85(bytes);
    expect(encoded).not.toMatch(/["'\\`$&<>]/);
    expect(JSON.stringify(encoded).length).toBe(encoded.length + 2);
    expect(decodeCatalogBase85(encoded, bytes.length)).toEqual(bytes);
  }
  for (const invalid of ['"', '<', '\\', '~~~~~'])
    expect(() => decodeCatalogBase85(invalid, 4)).toThrow();
  expect(() =>
    decodeCatalogBase85(encodeBase85(Uint8Array.of(0, 0, 1, 2)), 2),
  ).toThrow();
});
it('preserves exact owner metadata, Unicode, both locales and duplicate multiplicity', () => {
  const catalogs = [
    {
      packageName: 'owner',
      messages: [
        {
          key: 'owner.fields.Record.name.label',
          locale: 'en',
          template: 'Á — 🦉 {name}',
          packageName: 'owner',
        },
        {
          key: 'owner.fields.Record.name.label',
          locale: 'en',
          template: 'Á — 🦉 {name}',
          packageName: 'owner',
        },
        {
          key: 'owner.fields.Record.name.label',
          locale: 'es',
          template: 'Nombre í — 🦉 {name}',
        },
      ],
    },
  ];
  const input = structuredClone(catalogs),
    data = compressCatalogs(catalogs);
  const bytes = gunzipSync(
    decodeCatalogBase85(data.data, data.compressedBytes),
  );
  const decoded = expandPlannerCatalogs(
    JSON.parse(bytes.toString()),
    data.catalogCount,
    data.messageCount,
  );
  expect(decoded).toEqual(canonicalCatalogs(catalogs));
  expect(catalogs).toEqual(input);
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(data.sha256);
  expect(() =>
    expandPlannerCatalogs(
      { v: 1, t: ['x'], c: [['owner', [['owner', [['bad', 0, 99]]]]]] },
      1,
      2,
    ),
  ).toThrow();
});
it('loads the complete canonical bilingual payload with the native decoder', async () => {
  const catalogs = await loadPlannerCatalogs();
  expect(catalogs).toHaveLength(compressedCatalogData.catalogCount);
  expect(
    catalogs.reduce((sum, catalog) => sum + catalog.messages.length, 0),
  ).toBe(compressedCatalogData.messageCount);
  expect(
    createHash('sha256')
      .update(JSON.stringify(canonicalCatalogs(catalogs)))
      .digest('hex'),
  ).toBe(compressedCatalogData.canonicalSha256);
  const own = catalogs.find(
    (catalog) => catalog.packageName === '@happyvertical/smrt-planner',
  );
  expect(own).toBeDefined();
  expect(
    own?.messages.every(
      (message) => message.packageName === '@happyvertical/smrt-planner',
    ),
  ).toBe(true);
});
it('rejects pre-start and in-flight cancellation without leaving startup active', async () => {
  const before = new AbortController();
  before.abort();
  await expect(
    loadPlannerCatalogs({ signal: before.signal }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  const during = new AbortController(),
    promise = loadPlannerCatalogs({ signal: during.signal });
  during.abort();
  await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
});
it('fails explicitly when the native browser decoder is absent', async () => {
  vi.stubGlobal('DecompressionStream', undefined);
  try {
    await expect(loadPlannerCatalogs()).rejects.toThrow(
      'PLANNER_CATALOG_NATIVE_DECODER_UNAVAILABLE',
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it('rejects checksum corruption, truncation, inflated bytes and inconsistent record bounds', async () => {
  const data = compressCatalogs([
    {
      packageName: 'owner',
      messages: [
        { key: 'owner.key', locale: 'en', template: 'English' },
        { key: 'owner.key', locale: 'es', template: 'Español' },
      ],
    },
  ]);
  await expect(
    loadCompressedPlannerData({ ...data, sha256: '0'.repeat(64) }),
  ).rejects.toThrow();
  await expect(
    loadCompressedPlannerData({ ...data, data: data.data.slice(0, -1) }),
  ).rejects.toThrow();
  await expect(
    loadCompressedPlannerData({ ...data, decodedBytes: data.decodedBytes - 1 }),
  ).rejects.toThrow();
  await expect(
    loadCompressedPlannerData({ ...data, messageCount: data.messageCount + 1 }),
  ).rejects.toThrow();
});
it('bounds stalled native startup and releases cancellation before returning', async () => {
  vi.useFakeTimers();
  const stream = vi.spyOn(Blob.prototype, 'stream').mockImplementation(
    () =>
      new ReadableStream<Uint8Array<ArrayBuffer>>({
        pull: () => new Promise<void>(() => {}),
      }),
  );
  try {
    const pending = expect(loadPlannerCatalogs()).rejects.toThrow(
      'PLANNER_CATALOG_DECODE_TIMEOUT',
    );
    await vi.advanceTimersByTimeAsync(5001);
    await pending;
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    stream.mockRestore();
    vi.useRealTimers();
  }
});

it('pools all English first-use templates before Spanish with global dedup and remapped references', () => {
  const catalogs = [
    {
      packageName: 'a',
      messages: [
        { key: 'a.alpha.one', locale: 'en', template: 'First English' },
        { key: 'a.alpha.one', locale: 'es', template: 'Shared' },
        { key: 'a.alpha.two', locale: 'en', template: 'Shared' },
        { key: 'a.alpha.two', locale: 'es', template: 'Solo español' },
      ],
    },
    {
      packageName: 'b',
      messages: [
        { key: 'b.alpha.one', locale: 'en', template: 'Last English' },
        { key: 'b.alpha.one', locale: 'es', template: 'Solo español' },
      ],
    },
  ];
  const input = structuredClone(catalogs);
  const pooled = poolCatalogs(catalogs);
  expect(pooled.t).toEqual([
    'First English',
    'Shared',
    'Last English',
    'Solo español',
  ]);
  expect(pooled.c).toEqual([
    [
      'a',
      [
        [
          'a.alpha',
          [
            ['one', 0, 1],
            ['two', 1, 3],
          ],
        ],
      ],
    ],
    ['b', [['b.alpha', [['one', 2, 3]]]]],
  ]);
  expect(
    poolCatalogs(
      [...catalogs].reverse().map((catalog) => ({
        ...catalog,
        messages: [...catalog.messages].reverse(),
      })),
    ),
  ).toEqual(pooled);
  const data = compressCatalogs(catalogs);
  const decoded = expandPlannerCatalogs(
    JSON.parse(
      gunzipSync(
        decodeCatalogBase85(data.data, data.compressedBytes),
      ).toString(),
    ),
    data.catalogCount,
    data.messageCount,
  );
  expect(canonicalCatalogs(decoded)).toEqual(canonicalCatalogs(catalogs));
  expect(catalogs).toEqual(input);
});
