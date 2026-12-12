import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readInstalledPackageManifest } from './installed-package-manifest.js';
import { groupPackageSpecs, parsePackageSpec } from './package-entry.js';

describe('package manifest entries', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'smrt-entry-'));
    const dir = join(root, 'node_modules/@acme/shop');
    mkdirSync(join(dir, 'dist'), { recursive: true });
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({
        name: '@acme/shop',
        exports: {
          './manifest.json': './dist/manifest.json',
          './part/manifest.json': './dist/part.json',
          './foreign/manifest.json': './dist/foreign.json',
        },
      }),
    );
    writeFileSync(join(dir, 'dist/manifest.json'), '{"objects":{"All":{}}}');
    writeFileSync(
      join(dir, 'dist/part.json'),
      '{"packageName":"@acme/shop","objects":{"Part":{}}}',
    );
    writeFileSync(
      join(dir, 'dist/foreign.json'),
      '{"packageName":"@acme/other","objects":{"Foreign":{}}}',
    );
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const objects = (spec: string) =>
    Object.keys(
      readInstalledPackageManifest<{ objects: object }>(spec, root)?.manifest
        ?.objects ?? {},
    );

  it('parses scoped and unscoped specs and lets the whole package win', () => {
    expect(parsePackageSpec('@acme/shop/part')).toEqual({
      packageName: '@acme/shop',
      entry: 'part',
    });
    expect(parsePackageSpec('shop')).toEqual({ packageName: 'shop' });
    expect([
      ...groupPackageSpecs(['@acme/shop/part', '@acme/shop', 'other/a']),
    ]).toEqual([
      ['@acme/shop', []],
      ['other', ['a']],
    ]);
  });

  it('reads only the entry manifest, and nothing for an unknown entry', () => {
    expect(objects('@acme/shop')).toEqual(['All']);
    expect(objects('@acme/shop/part')).toEqual(['Part']);
    expect(objects('@acme/shop/missing')).toEqual([]);
    expect(objects('@acme/shop/foreign')).toEqual([]);
  });

  it.each([
    '@acme/shop/',
    '@acme/../part',
    '@acme/shop//part',
  ])('refuses the malformed selection %s', (spec) =>
    expect(() => parsePackageSpec(spec)).toThrow(TypeError));
});
