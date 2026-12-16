import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const pkg = JSON.parse(
  readFileSync(resolve(packageDir, 'package.json'), 'utf8'),
);

describe('package exports (#6324)', () => {
  it('exposes the built manifest the way other SMRT packages do', () => {
    expect(pkg.exports['./manifest']).toBe('./dist/manifest.json');
    expect(pkg.exports['./manifest.json']).toBe('./dist/manifest.json');
  });

  it('publishes dist, which holds the manifest', () => {
    expect(pkg.files).toContain('dist');
  });
});
