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
import { packageCatalogs } from '../src/lib/i18n/catalogs.js';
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
  const canonical = canonicalCatalogs(packageCatalogs);
  expect(canonicalCatalogs(catalogs)).toEqual(canonical);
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
it('reproduces the complete generated stream from either source order', () => {
  const reversed = [...packageCatalogs].reverse().map((catalog) => ({
    ...catalog,
    messages: [...catalog.messages].reverse(),
  }));

  const compressed = compressCatalogs(packageCatalogs);
  expect(
    decodeCatalogBase85(compressed.data, compressed.compressedBytes)[9],
  ).toBe(255);
  expect(
    decodeCatalogBase85(
      compressedCatalogData.data,
      compressedCatalogData.compressedBytes,
    )[9],
  ).toBe(255);
  // Gzip stream bytes vary slightly across OS zlib builds (macOS vs Linux);
  // verify host determinism across source orders and semantic payload identity.
  expect(compressCatalogs(reversed)).toEqual(compressed);
  const semantic = ({
    format,
    decodedBytes,
    sha256,
    canonicalSha256,
    catalogCount,
    messageCount,
  }: typeof compressed) => ({
    format,
    decodedBytes,
    sha256,
    canonicalSha256,
    catalogCount,
    messageCount,
  });
  expect(semantic(compressed)).toEqual(semantic(compressedCatalogData));
});

it('decodes a fixed legacy gzip/Base85 stream with absolute row IDs', async () => {
  const legacy = {
    format: 1,
    data: '/0fI-!!!!!!ag]=2ZB^2m9;dubGSeX45iDlxj;6%]iDT(FZ(z?_kmf1FwE4?*bZ:ETh.4MBNVZM@69-iKq#x3YDnXlVbrHFCy6BE@!#{24FJGu3HROhlV?.+m5wN1lV:ciQ7G=qmq_Uq!!!!!',
    compressedBytes: 115,
    decodedBytes: 121,
    sha256: '66f35edf67b4a4a07476ba18ac5e761df3ae20fda4906365f2270991692b167c',
    catalogCount: 1,
    messageCount: 3,
  };
  const english = {
    key: 'legacy.preview.editor.title',
    locale: 'en',
    template: 'Open 🦉 {label}',
    packageName: 'legacy',
  };

  await expect(loadCompressedPlannerData(legacy)).resolves.toEqual([
    {
      packageName: 'legacy',
      messages: [
        english,
        english,
        {
          key: 'legacy.preview.editor.title',
          locale: 'es',
          template: 'Abrir 🦉 {label}',
        },
      ],
    },
  ]);
});

it('applies signed deltas across groups and resets both IDs per owner', () => {
  const pool = {
    v: 2,
    t: ['', 'Second', 'Segundo', 'Tercero'],
    c: [
      [
        'a',
        [
          [
            'a.one',
            [
              ['title', 1, 2, 1],
              ['next', -1, 1],
            ],
          ],
          ['a.two', [['title', 0, -1]]],
        ],
      ],
      ['b', [['b.one', [['title', 1, 2]]]]],
    ],
  };

  expect(expandPlannerCatalogs(pool, 2, 8)).toEqual([
    {
      packageName: 'a',
      messages: [
        {
          key: 'a.one.title',
          locale: 'en',
          template: 'Second',
          packageName: 'a',
        },
        { key: 'a.one.title', locale: 'es', template: 'Segundo' },
        { key: 'a.one.next', locale: 'en', template: '' },
        { key: 'a.one.next', locale: 'es', template: 'Tercero' },
        { key: 'a.two.title', locale: 'en', template: '' },
        { key: 'a.two.title', locale: 'es', template: 'Segundo' },
      ],
    },
    {
      packageName: 'b',
      messages: [
        { key: 'b.one.title', locale: 'en', template: 'Second' },
        { key: 'b.one.title', locale: 'es', template: 'Segundo' },
      ],
    },
  ]);
});

it('rejects invalid delta types, missing locale IDs and reconstructed bounds', () => {
  for (const row of [
    ['title'],
    ['title', 0],
    ['title', '0', 0],
    ['title', 0, null],
    ['title', 0.5, 0],
    ['title', -1, 0],
    ['title', 0, 1],
    ['title', Number.MAX_SAFE_INTEGER + 1, 0],
  ]) {
    expect(() =>
      expandPlannerCatalogs(
        { v: 2, t: ['only'], c: [['owner', [['owner', [row]]]]] },
        1,
        2,
      ),
    ).toThrow('PLANNER_CATALOG_DATA_INVALID');
  }
  expect(() =>
    expandPlannerCatalogs(
      {
        v: 2,
        t: ['first', 'second'],
        c: [
          [
            'owner',
            [
              [
                'owner',
                [
                  ['first', 1, 0],
                  ['overflow', Number.MAX_SAFE_INTEGER, 0],
                ],
              ],
            ],
          ],
        ],
      },
      1,
      4,
    ),
  ).toThrow('PLANNER_CATALOG_DATA_INVALID');
});

it('rejects incomplete locale pairs and keeps an empty catalog owner', async () => {
  for (const locale of ['en', 'es']) {
    expect(() =>
      compressCatalogs([
        {
          packageName: 'owner',
          messages: [{ key: 'owner.title', locale, template: '' }],
        },
      ]),
    ).toThrow('missing canonical locale');
  }
  const catalogs = [{ packageName: 'owner', messages: [] }];
  await expect(
    loadCompressedPlannerData(compressCatalogs(catalogs)),
  ).resolves.toEqual(catalogs);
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
