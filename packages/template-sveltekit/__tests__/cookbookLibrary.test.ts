import { readFile } from 'node:fs/promises';
import { validateCookbook } from '@happyvertical/smrt-core/cookbook';
import { createCookbookEngine } from '@happyvertical/smrt-core/cookbook/engine';
import { BUNDLED_COOKBOOK_TEMPLATES } from '@happyvertical/smrt-core/cookbook/tools';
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
    expect(hostCookbookLibrary('stock-market', stock)).toEqual([
      { id: 'stock-market', name: 'Stock and orders', document: stock },
      ...expected,
    ]);
    for (const { document } of hostCookbookLibrary('stock-market', stock)!) {
      expect(validateCookbook(document).ok).toBe(true);
    }
  });

  it('keeps Planner, CLI, and Core bundled starter cookbooks byte-for-byte in sync', async () => {
    expect(hostCookbookLibrary(undefined, stock)).toBeUndefined();
    const { cookbooks } = JSON.parse(
      await readFile(
        new URL('../../planner/src/lib/library/library.json', import.meta.url),
        'utf8',
      ),
    ) as { cookbooks: Array<{ id: string; document: Cookbook }> };
    const bundled = BUNDLED_COOKBOOK_TEMPLATES;
    expect(bundled.map(({ id }) => id)).toEqual([
      'bakery',
      'mechanic',
      'welder',
      'yoga-studio',
    ]);
    for (const [id, item, label] of [
      ['mechanic', 'item:products:Product', 'Parts catalog'],
      ['welder', 'item:commerce:Order', 'Work orders'],
      ['yoga-studio', 'item:commerce:Customer', 'Students'],
    ]) {
      const template = bundled.find((entry) => entry.id === id);
      expect(template?.document.layout?.items?.[item]?.label).toBe(label);
    }
    for (const entry of bundled) {
      const plannerEntry = cookbooks.find((item) => item.id === entry.id);
      const cliDoc = JSON.parse(
        await readFile(
          new URL(
            `../../cli/cookbooks/${entry.id}.cookbook.json`,
            import.meta.url,
          ),
          'utf8',
        ),
      ) as Cookbook;
      expect(entry.document).toEqual(plannerEntry?.document);
      expect(cliDoc).toEqual(plannerEntry?.document);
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
