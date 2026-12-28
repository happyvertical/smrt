// A backup of an app with a package on, handled by a process that has not
// opened any app yet (#6516): the functions that read, write and check a
// bundle learn the offered packages themselves. Each "process" here is a
// fresh copy of the engine's modules, so the recipe catalog starts with only
// what the engine ships. SQLite only: nothing here is about the database.
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { onPglite } from './pglite-env.ts';

const PACKAGES = [
  '@happyvertical/smrt-products',
  '@happyvertical/smrt-inventory',
];
const STOCK = 'inventory.stock';
const TENANT = '00000000-0000-4000-8000-0000000000c6';
const OWNER_ID = '00000000-0000-4000-8000-00000000a001';
const packed = process.env.SMRT_APP_SHELL_WORKER === 'bundle';

const dirs: string[] = [];
const tmp = (name: string) => {
  const dir = mkdtempSync(join(tmpdir(), name));
  dirs.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** The engine as a process that has just started sees it. */
async function freshEngine() {
  vi.resetModules();
  const engine = await import('./index.ts');
  const { RECIPES } = await import('./recipe-catalog.ts');
  expect(Object.keys(RECIPES)).not.toContain(STOCK);
  return engine;
}

describe.skipIf(packed || onPglite)(
  'a backup handled by a process that has opened no app',
  () => {
    it('is written, checked and restored the same as by one that has', async () => {
      // One process runs the app and makes the backup.
      const warm = await freshEngine();
      const { hostOwner } = await import('../test/engine-principal.ts');
      const dir = tmp('engine-cold-');
      const store = new warm.MemoryVersionStore();
      const host = await warm.AppHost.open(dir, {
        store,
        tenantId: TENANT,
        packages: PACKAGES,
      });
      const owner = () => hostOwner(host, OWNER_ID);
      for (const recipe of ['products.clothing', STOCK])
        await host.execute(
          owner(),
          { type: 'enableRecipe', recipe },
          { author: 'owner', approved: true },
        );
      const product = await host.create(owner(), 'Product', {
        name: 'Mug',
        specifications: { glaze: 'blue', sizes: [1, 2] },
      });
      const sku = await host.create(owner(), 'Sku', {
        productId: product.id,
        code: 'MUG-1',
      });
      const location = (await host.packageOperation(
        owner(),
        STOCK,
        'setupLocation',
        { operationId: randomUUID(), name: 'Shop' },
      )) as { id: string };
      await host.packageOperation(owner(), STOCK, 'postReceipt', {
        operationId: randomUUID(),
        skuId: sku.id,
        locationId: location.id,
        qty: 5,
      });
      await host.close();
      const versions = await store.list();
      const bundle = await warm.exportUserApp({ dataDir: dir, versions });

      // Another process, told which packages its host offers, writes the
      // same backup: the same columns of the same kinds, the same digest.
      const cold = await freshEngine();
      const again = await cold.exportUserApp({
        dataDir: dir,
        versions,
        packages: PACKAGES,
      });
      expect(again.digest).toBe(bundle.digest);
      expect(again.tables.map((t) => [t.name, t.columns])).toEqual(
        bundle.tables.map((t) => [t.name, t.columns]),
      );

      // One that is told of no package says so, instead of writing a backup
      // that reads the package's tables as something else.
      const bare = await freshEngine();
      await expect(
        bare.exportUserApp({ dataDir: dir, versions }),
      ).rejects.toThrow(/inventory\.stock|products\.clothing/);

      // A restore checks the database it is about to put in place with
      // `inspectUserApp`. Told the packages, it finds a definition it can
      // read. Told none, it does not, and the restore refuses the backup
      // rather than install a database nothing has checked.
      const checker = await freshEngine();
      await expect(
        checker.inspectUserApp({ dataDir: dir, packages: PACKAGES }),
      ).resolves.toMatchObject({ integrity: true, recorded: true });
      const unaware = await freshEngine();
      await expect(
        unaware.inspectUserApp({ dataDir: dir }),
      ).resolves.toMatchObject({ integrity: true, recorded: false });

      // And a third restores it without having opened an app first.
      const restorer = await freshEngine();
      const target = tmp('engine-cold-back-');
      await expect(
        restorer.importUserApp({
          dataDir: target,
          bundle,
          packages: PACKAGES,
        }),
      ).resolves.toMatchObject({ status: 'imported' });
      await expect(
        restorer.verifyUserApp({ dataDir: target, bundle }),
      ).resolves.toMatchObject({ ok: true });
    }, 180_000);
  },
);
