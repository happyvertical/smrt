import { readFile } from 'node:fs/promises';
import { validateCookbook } from '@happyvertical/smrt-core/cookbook';
import { createCookbookEngine } from '@happyvertical/smrt-core/cookbook/engine';
import type { Cookbook } from '@happyvertical/smrt-types';
import { describe, expect, it } from 'vitest';
import {
  hostCompositionIdentity,
  hostCookbookLibrary,
} from '../host/cookbook-library.js';

const stock: Cookbook = {
  $schema: 'https://smrt.happyvertical.com/schemas/cookbook/v1.json',
  version: 1,
  name: 'Stock and orders',
  recipes: ['inventory.stock'],
  features: [],
  policies: [],
};

describe('portable host cookbook library', () => {
  it('matches all canonical planner documents, plus the stock profile when selected', async () => {
    const { cookbooks } = JSON.parse(
      await readFile(
        new URL('../../planner/src/lib/library/library.json', import.meta.url),
        'utf8',
      ),
    );
    const expected = cookbooks.map(
      ({
        id,
        name,
        document,
      }: {
        id: string;
        name: string;
        document: Cookbook;
      }) => ({ id, name, document }),
    );
    expect(expected).toHaveLength(16);
    expect(hostCookbookLibrary()).toEqual(expected);
    expect(hostCookbookLibrary('stock-market', stock)).toEqual([
      { id: 'stock-market', name: 'Stock and orders', document: stock },
      ...expected,
    ]);
    for (const { document } of hostCookbookLibrary()) {
      expect(validateCookbook(document).ok).toBe(true);
    }
  });

  it('leaves missing providers visible to the cookbook engine without enabling them', () => {
    const engine = createCookbookEngine({
      catalog: {
        recipes: [],
        models: [],
        cookbooks: hostCookbookLibrary('stock-market', stock),
      },
    });
    expect(
      engine.run({ name: 'apply_cookbook', input: { id: 'bakery' } }).ok,
    ).toBe(true);
    expect(engine.snapshot().unavailable).toContain('ledgers.bookkeeping');
    expect(engine.snapshot().unavailable).toContain('products.ingredients');
  });

  it('pins the provider closure and runtime profile independent of manifest discovery order', () => {
    const providers = [
      { packageName: '@happyvertical/smrt-commerce', packageVersion: '0.79.5' },
      {
        packageName: '@happyvertical/smrt-inventory',
        packageVersion: '0.79.5',
      },
    ];
    const identity = hostCompositionIdentity(providers, 'stock-market');
    expect(
      hostCompositionIdentity([...providers].reverse(), 'stock-market'),
    ).toBe(identity);
    expect(hostCompositionIdentity(providers)).not.toBe(identity);
    expect(
      hostCompositionIdentity(providers.slice(1), 'stock-market'),
    ).not.toBe(identity);
    expect(
      hostCompositionIdentity(
        [{ ...providers[0], packageVersion: '0.79.6' }, providers[1]],
        'stock-market',
      ),
    ).not.toBe(identity);
  });
});
