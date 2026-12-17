import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { disableTenancy } from '@happyvertical/smrt-tenancy';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import {
  application,
  compileFixture,
  type Fixture,
  selectTemplate,
} from './support/nativeCookbookApp.js';

// An Inventory release that predates the stock-level lookup: the host must
// still start and simply not offer the tool.
let generatedNativeProfile: { inventory: Record<string, unknown> } | undefined;
vi.mock('virtual:smrt-cookbook-native-profile', () => ({
  nativeStockProfile: generatedNativeProfile && {
    ...generatedNativeProfile,
    inventory: Object.fromEntries(
      Object.entries(generatedNativeProfile.inventory).filter(
        ([key]) =>
          ![
            'INVENTORY_STOCK_LEVELS_READ',
            'STOCK_LEVEL_READ_PERMISSIONS',
            'resolveStockLevelQuery',
          ].includes(key),
      ),
    ),
  },
}));

let root: string;
let fixtureData: Fixture;

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'smrt-stock-older-')));
  fixtureData = await compileFixture(join(root, 'source'), (profile) => {
    generatedNativeProfile = profile as typeof generatedNativeProfile;
  });
});

afterAll(async () => {
  disableTenancy();
  await rm(root, { recursive: true, force: true });
});

it('starts on an older Inventory and does not offer the stock-level lookup', async () => {
  const app = await application(join(root, 'older'), fixtureData);
  try {
    expect(app.surface()?.stockLevels).toBeTypeOf('function');
    await selectTemplate(app, 'fresh');
    await selectTemplate(app, 'stock-market');
    expect(
      (await app.assistantTools()).map((t) => t.definition.name),
    ).not.toContain('inventory_stock_levels');
    const response = await app.request(
      '/api/recipes/inventory/stock/levels?product=kale',
    );
    expect(response.status).toBe(404);
  } finally {
    await app.close();
    disableTenancy();
  }
}, 120000);
