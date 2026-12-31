// Where a product says its packages are installed (#6693): a folder, a file
// in it, or either as a `file:` URL all name the same place to resolve from.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, expect, it } from 'vitest';
import {
  offeredPackages,
  packagesFromEnv,
  setOfferedPackages,
} from './offered-packages.ts';

const product = mkdtempSync(join(tmpdir(), 'offered-'));
const inside = join(product, 'package.json');
afterAll(() => {
  setOfferedPackages(undefined);
  rmSync(product, { recursive: true, force: true });
});

it('offers nothing when the product names no package', () => {
  expect(packagesFromEnv({})).toEqual({});
});

it('resolves from inside the folder, however the folder is written', () => {
  const from = (value: string) =>
    packagesFromEnv({
      SMRT_APP_SHELL_PACKAGES: '@acme/stock, @acme/stock,plain',
      SMRT_APP_SHELL_PACKAGES_FROM: value,
    });
  for (const value of [product, pathToFileURL(product).href, inside])
    expect(from(value)).toEqual({
      packages: ['@acme/stock', 'plain'],
      packagesFrom: inside,
    });
  expect(() => from('relative/place')).toThrow(/absolute path/);
});

it('refuses a name that is not a package name', () => {
  expect(() =>
    packagesFromEnv({ SMRT_APP_SHELL_PACKAGES: '../elsewhere' }),
  ).toThrow(/not a package name/);
});

it('reads an embedder’s folder the same way', () => {
  setOfferedPackages({ packages: ['@acme/stock'], packagesFrom: product });
  expect(offeredPackages().packagesFrom).toBe(inside);
  setOfferedPackages({
    packages: ['@acme/stock'],
    packagesFrom: pathToFileURL(product),
  });
  expect(offeredPackages().packagesFrom).toBe(inside);
});
