import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type AssetEnsureVariantInput,
  createAssetRuntime,
} from '@happyvertical/smrt-assets';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import type { DatabaseInterface } from '@happyvertical/sql';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createLocalAssetProcessor,
  extractAssetImageMetadataFromBuffer,
  normalizeAssetImageMetadata,
} from './index';

describe('smrt-assets local processor', () => {
  let db: DatabaseInterface;
  let storageDir: string;

  beforeEach(async () => {
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    storageDir = mkdtempSync(join(tmpdir(), 'smrt-assets-local-'));
  });

  afterEach(async () => {
    if (db && typeof db.close === 'function') {
      await db.close();
    }
    if (storageDir && existsSync(storageDir)) {
      rmSync(storageDir, { recursive: true, force: true });
    }
  });

  async function samplePng(width = 24, height = 12): Promise<Buffer> {
    return sharp({
      create: {
        width,
        height,
        channels: 4,
        background: { r: 20, g: 120, b: 180, alpha: 1 },
      },
    })
      .png()
      .toBuffer();
  }

  it('extracts image metadata from local bytes', async () => {
    const metadata = await extractAssetImageMetadataFromBuffer(
      await samplePng(),
    );

    expect(metadata).toMatchObject({
      width: 24,
      height: 12,
      mimeType: 'image/png',
      gps: null,
    });
  });

  type ExifEntry = {
    tag: number;
    type: number;
    count: number;
    data?: Buffer;
    offset?: number;
  };

  /** Little-endian TIFF block: IFD0 pointing at one Exif and one GPS IFD. */
  function exifTiff(exif: ExifEntry[], gps: ExifEntry[], tail: Buffer) {
    const size = (entries: ExifEntry[]) => 2 + entries.length * 12 + 4;
    const exifAt = 8 + size([{}, {}] as ExifEntry[]);
    const gpsAt = exifAt + size(exif);
    let dataAt = gpsAt + size(gps);
    const chunks: Buffer[] = [];
    const ifd = (entries: ExifEntry[]) => {
      const out = Buffer.alloc(size(entries));
      out.writeUInt16LE(entries.length, 0);
      entries.forEach((entry, index) => {
        const at = 2 + index * 12;
        out.writeUInt16LE(entry.tag, at);
        out.writeUInt16LE(entry.type, at + 2);
        out.writeUInt32LE(entry.count, at + 4);
        if (entry.offset !== undefined) {
          out.writeUInt32LE(entry.offset, at + 8);
        } else if (entry.data && entry.data.length <= 4) {
          entry.data.copy(out, at + 8);
        } else if (entry.data) {
          out.writeUInt32LE(dataAt, at + 8);
          chunks.push(entry.data);
          dataAt += entry.data.length;
        }
      });
      return out;
    };
    const pointer = (tag: number, offset: number) => ({
      tag,
      type: 4,
      count: 1,
      offset,
    });
    const header = Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0]);
    const ifds = [
      ifd([pointer(0x8769, exifAt), pointer(0x8825, gpsAt)]),
      ifd(exif),
      ifd(gps),
    ];
    // `tail` sits where offsets `tailOffset(...)` point: after all entry data.
    return Buffer.concat([header, ...ifds, ...chunks, tail]);
  }

  async function jpegWithExif(tiff: Buffer, trailing = Buffer.alloc(0)) {
    const jpeg = await sharp({
      create: { width: 8, height: 4, channels: 3, background: '#123456' },
    })
      .jpeg()
      .toBuffer();
    const header = Buffer.from([0xff, 0xe1, 0, 0]);
    header.writeUInt16BE(2 + 6 + tiff.length, 2);
    return Buffer.concat([
      jpeg.subarray(0, 2),
      header,
      Buffer.from('Exif\0\0', 'binary'),
      tiff,
      jpeg.subarray(2),
      trailing,
    ]);
  }

  const ascii = (tag: number, text: string): ExifEntry => ({
    tag,
    type: 2,
    count: text.length,
    data: Buffer.from(text, 'binary'),
  });
  const rationals = (tag: number, values: number[]): ExifEntry => {
    const data = Buffer.alloc(values.length * 8);
    values.forEach((value, index) => {
      data.writeUInt32LE(value, index * 8);
      data.writeUInt32LE(1, index * 8 + 4);
    });
    return { tag, type: 5, count: values.length, data };
  };

  it('parses capture time and GPS from a JPEG EXIF segment', async () => {
    const tiff = exifTiff(
      [ascii(0x9003, '2026:03:04 05:06:07\0\0\0')],
      [
        ascii(0x0001, 'N\0'),
        rationals(0x0002, [52, 27, 54]),
        ascii(0x0003, 'W\0'),
        rationals(0x0004, [114, 2, 59]),
      ],
      Buffer.alloc(0),
    );

    const metadata = await extractAssetImageMetadataFromBuffer(
      await jpegWithExif(tiff),
    );

    expect(metadata.capturedAt).toBe(
      new Date('2026-03-04 05:06:07').toISOString(),
    );
    expect(metadata.gps?.latitude).toBeCloseTo(52.465, 6);
    expect(metadata.gps?.longitude).toBeCloseTo(-114.04972222222221, 6);
  });

  it('reads crafted NUL runs in EXIF text in bounded time', async () => {
    const run = Buffer.concat([Buffer.alloc(56_000), Buffer.from('x')]);
    const entries = Array.from({ length: 12 }, () => ({
      tag: 0x9003,
      type: 2,
      count: run.length,
    }));
    const tailAt = exifTiff(entries, [], Buffer.alloc(0)).length;
    const tiff = exifTiff(
      entries.map((entry) => ({ ...entry, offset: tailAt })),
      [],
      run,
    );
    const data = await jpegWithExif(tiff);

    const started = performance.now();
    const metadata = await extractAssetImageMetadataFromBuffer(data);

    expect(performance.now() - started).toBeLessThan(2_000);
    expect(metadata.capturedAt).toBeNull();
  }, 120_000);

  it('ignores EXIF values that point outside the EXIF segment', async () => {
    const date = Buffer.from('2026:03:04 05:06:07\0', 'binary');
    const probe = { tag: 0x9003, type: 2, count: date.length, offset: 0 };
    const tiffLength = exifTiff([probe], [], Buffer.alloc(0)).length;
    const clean = await jpegWithExif(exifTiff([probe], [], Buffer.alloc(0)));
    // TIFF header starts after SOI, the APP1 marker and length, and "Exif".
    const tiffStart = 12;
    const offset = clean.length - tiffStart;
    expect(offset).toBeGreaterThan(tiffLength);
    const data = await jpegWithExif(
      exifTiff([{ ...probe, offset }], [], Buffer.alloc(0)),
      date,
    );

    const metadata = await extractAssetImageMetadataFromBuffer(data);

    expect(metadata.capturedAt).toBeNull();
  });

  it('normalizes EXIF rational GPS metadata', () => {
    const metadata = normalizeAssetImageMetadata({
      exif: {
        GPSLatitude: [
          { numerator: 52, denominator: 1 },
          { numerator: 27, denominator: 1 },
          { numerator: 54, denominator: 1 },
        ],
        GPSLongitude: [
          { numerator: 114, denominator: 1 },
          { numerator: 2, denominator: 1 },
          { numerator: 59, denominator: 1 },
        ],
        GPSLongitudeRef: 'W',
      },
    });
    expect(metadata.gps?.latitude).toBeCloseTo(52.465, 6);
    expect(metadata.gps?.longitude).toBeCloseTo(-114.04972222222221, 6);
  });

  it('generates and caches standard image variants', async () => {
    const processor = createLocalAssetProcessor({
      variants: {
        thumb: { width: 16, height: 16, fit: 'cover' },
      },
    });
    const runtime = await createAssetRuntime({
      db,
      storage: storageDir,
      capabilityProviders: [processor],
    });
    const source = await runtime.storeSourceAsset(
      'source.png',
      await samplePng(),
      { mimeType: 'image/png', typeSlug: 'image' },
    );

    const processed = await runtime.processAsset(source, {
      variants: [{ variant: 'thumb' }],
    });
    const generated = processed.variants?.[0];
    const cached = await runtime.ensureVariant(source, { variant: 'thumb' });

    expect(processed.metadata).toMatchObject({ width: 24, height: 12 });
    expect(source.getMetadata()).toMatchObject({
      imageMetadata: { width: 24, height: 12 },
    });
    expect(generated).toMatchObject({
      variant: 'thumb',
      source: 'generated',
    });
    expect(generated?.asset.mimeType).toBe('image/webp');
    expect(generated?.asset.typeSlug).toBe('image-variant');
    expect(generated?.asset.sourceAssetId).toBe(source.id);
    expect(generated?.asset.externalId).toContain('smrt-assets:variant');
    expect(generated?.asset.getMetadata()).toMatchObject({
      assetVariant: {
        sourceAssetId: source.id,
        variant: 'thumb',
        width: 16,
        height: 16,
      },
    });
    expect(cached.source).toBe('cached');
    expect(cached.asset.id).toBe(generated?.asset.id);
  });

  it('skips non-image variants so another provider can handle them', async () => {
    const fallbackProvider = {
      name: 'fallback',
      ensureVariant: async ({ asset, request }: AssetEnsureVariantInput) => ({
        asset,
        variant: request.variant,
        source: 'external' as const,
      }),
    };
    const runtime = await createAssetRuntime({
      db,
      storage: storageDir,
      capabilityProviders: [createLocalAssetProcessor(), fallbackProvider],
    });
    const source = await runtime.storeSourceAsset(
      'source.mp4',
      Buffer.from('video bytes'),
      { mimeType: 'video/mp4', typeSlug: 'video' },
    );

    await expect(
      runtime.ensureVariant(source, { variant: 'poster' }),
    ).resolves.toMatchObject({
      variant: 'poster',
      source: 'external',
    });
  });

  it('throws clearly for custom variants without dimensions', async () => {
    const runtime = await createAssetRuntime({
      db,
      storage: storageDir,
      capabilityProviders: [createLocalAssetProcessor()],
    });
    const source = await runtime.storeSourceAsset(
      'source.png',
      await samplePng(),
      { mimeType: 'image/png', typeSlug: 'image' },
    );

    await expect(
      runtime.ensureVariant(source, { variant: 'unknown' }),
    ).rejects.toThrow(/requires width and height/);
  });
});
