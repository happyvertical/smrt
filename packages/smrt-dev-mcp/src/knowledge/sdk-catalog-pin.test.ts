import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  loadPinnedSdkCatalog,
  loadSdkCatalog,
  type SdkCatalogPin,
} from './sdk-catalog.js';

const source = new URL('./sdk-catalog-data/', import.meta.url);
const bytes = readFileSync(new URL('capability-catalog.json', source));
const pin: SdkCatalogPin = JSON.parse(
  readFileSync(new URL('pin.json', source), 'utf8'),
);
const temporary: string[] = [];

function fixture(
  changes: Record<string, unknown> = {},
  catalog: Buffer = bytes,
): URL {
  const root = mkdtempSync(join(tmpdir(), 'smrt-sdk-data-pin-'));
  temporary.push(root);
  const directory = pathToFileURL(root + sep);
  writeFileSync(
    new URL('pin.json', directory),
    JSON.stringify({ ...pin, ...changes }),
  );
  writeFileSync(new URL('capability-catalog.json', directory), catalog);
  return directory;
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of temporary.splice(0))
    rmSync(root, { recursive: true, force: true });
});

describe('pinned released SDK catalog data', () => {
  it('loads the verified raw export and release identity without the SDK module', () => {
    const input = loadPinnedSdkCatalog(fixture());
    expect(input.status).toBe('available');
    if (input.status !== 'available') throw new Error(input.diagnostic);
    expect(input.bytes).toEqual(bytes);
    expect(createHash('sha256').update(input.bytes).digest('hex')).toBe(
      pin.contentSha256,
    );
    expect(input.catalog.release).toEqual({
      packageName: pin.packageName,
      version: pin.releaseVersion,
      revision: pin.revision,
    });
    expect(input.catalog.digest).toBe(pin.catalogDigest);
    expect(input.catalog.capabilities).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'spreadsheet.read-xlsx' }),
      ]),
    );
    vi.stubEnv('SMRT_SDK_CATALOG_PATH', undefined);
    expect(loadSdkCatalog()).toEqual({
      status: 'available',
      catalog: input.catalog,
    });
  });

  it('refuses an updated requested version until the exact bytes are refreshed', () => {
    expect(
      loadPinnedSdkCatalog(fixture({ requestedVersion: '999.0.0' })),
    ).toEqual({
      status: 'corrupt',
      diagnostic: expect.stringContaining(
        'node scripts/refresh-sdk-catalog.mjs',
      ),
    });
  });

  it('refuses a byte-level change even if canonical catalog content is preserved', () => {
    const unchangedPayload = Buffer.concat([bytes, Buffer.from('\n')]);
    expect(loadPinnedSdkCatalog(fixture({}, unchangedPayload))).toEqual({
      status: 'corrupt',
      diagnostic: expect.stringContaining('content or producer provenance'),
    });
  });

  it('refuses mismatched producer provenance even with the original bytes', () => {
    expect(loadPinnedSdkCatalog(fixture({ revision: '0'.repeat(40) }))).toEqual(
      {
        status: 'corrupt',
        diagnostic: expect.stringContaining('content or producer provenance'),
      },
    );
  });

  it.each([
    {
      archiveUrl:
        'https://registry.npmjs.org.evil.example/@happyvertical/sdk-mcp/-/sdk-mcp-0.124.2.tgz',
    },
    { archiveIntegrity: 'sha256-incorrect' },
  ])('refuses invalid archive provenance %j', (fields) => {
    expect(loadPinnedSdkCatalog(fixture(fields))).toEqual({
      status: 'corrupt',
      diagnostic: 'The SDK catalog pin is invalid.',
    });
  });
});
