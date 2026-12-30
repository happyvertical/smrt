import type { OperationContext } from '@happyvertical/smrt-core/operation-surface';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MaterialCollection } from './lib/collections/MaterialCollection.js';
import { ProductCollection } from './lib/collections/ProductCollection.js';
import {
  productStockForms,
  productStockRecipeSurface,
  productStockSetupOperation,
} from './lib/product-stock-setup.js';

const tenantId = '00000000-0000-4000-8000-000000006503';
const actorId = 'approved-owner';
const context: OperationContext = {
  tenantId,
  actor: { type: 'user', id: actorId },
};
const databaseType = process.env.SMRT_TEST_PGLITE === '1' ? 'pglite' : 'sqlite';

/** The one marker that says stock is not counted for a product (#6503). */
describe(`Product stock counting on ${databaseType}`, () => {
  let db: DatabaseInterface;

  beforeEach(async () => {
    db = await getTestDatabase({
      type: databaseType,
      url: ':memory:',
      classes: ['Product', 'Material', 'Sku'],
    });
    enableTenancy();
  });
  afterEach(async () => {
    disableTenancy();
    await db.close?.();
  });

  function reload(id: string | null | undefined) {
    return withTenant({ tenantId }, async () =>
      (await ProductCollection.create({ db })).get({ id }, { cache: false }),
    );
  }

  it('counts stock unless a product says otherwise, and keeps the choice', async () => {
    const [goods, labour, fabric] = await withTenant({ tenantId }, async () => {
      const products = await ProductCollection.create({ db });
      const materials = await MaterialCollection.create({ db });
      return [
        await products.create({ name: 'Brake pads' }),
        await products.create({ name: 'Tune-up', stockCounted: false }),
        await materials.create({ name: 'Canvas' }),
      ];
    });
    expect(goods.stockCounted).toBe(true);
    expect(labour.stockCounted).toBe(false);
    expect(fabric.stockCounted).toBe(true);
    expect((await reload(goods.id))?.stockCounted).toBe(true);
    expect((await reload(labour.id))?.stockCounted).toBe(false);

    const again = await reload(labour.id);
    if (!again) throw new Error('Missing product fixture');
    again.stockCounted = true;
    await withTenant({ tenantId }, () => again.save());
    expect((await reload(labour.id))?.stockCounted).toBe(true);
  });

  it('reads a row from before the marker existed as counted', async () => {
    const product = await withTenant({ tenantId }, async () =>
      (await ProductCollection.create({ db })).create({ name: 'Chain' }),
    );
    await db.query('UPDATE products SET stock_counted = NULL WHERE id = ?', [
      product.id,
    ]);
    expect((await reload(product.id))?.stockCounted).toBe(true);
  });

  function surface() {
    return productStockRecipeSurface({
      resolveActorProfileId: () => null,
    }).create(
      { database: async () => db, secretMasterKey: async () => null },
      { permit: () => true },
    );
  }

  it('sets up a product whose stock is not counted, and offers the choice on its form', async () => {
    const setup = await surface();
    const operation = productStockSetupOperation.operation;
    const input = {
      operationId: 'reviewed-tune-up',
      name: 'Tune-up',
      stock: 'not_counted',
    };
    const saved = await setup.invoke(operation, context, input);
    expect(saved).toMatchObject({
      name: 'Tune-up',
      productId: expect.any(String),
      skuId: expect.any(String),
    });
    expect((await reload(saved.productId as string))?.stockCounted).toBe(false);
    expect(await setup.invoke(operation, context, input)).toEqual(saved);

    // The same reviewed submission cannot come back with another choice.
    for (const stock of ['counted', undefined])
      await expect(
        setup.invoke(operation, context, { ...input, stock }),
      ).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      setup.invoke(operation, context, {
        operationId: 'reviewed-other',
        name: 'Other',
        stock: 'sometimes',
      }),
    ).rejects.toMatchObject({ code: 'invalid' });

    const counted = await setup.invoke(operation, context, {
      operationId: 'reviewed-pads',
      name: 'Brake pads',
    });
    expect((await reload(counted.productId as string))?.stockCounted).toBe(
      true,
    );
    const explicit = await setup.invoke(operation, context, {
      operationId: 'reviewed-chain',
      name: 'Chain',
      stock: 'counted',
    });
    expect((await reload(explicit.productId as string))?.stockCounted).toBe(
      true,
    );
    await expect(
      setup.invoke(operation, context, {
        operationId: 'reviewed-chain',
        name: 'Chain',
        stock: 'not_counted',
      }),
    ).rejects.toMatchObject({ code: 'conflict' });

    // Hosts draw the form from text and number inputs: the choice is a list.
    expect(productStockForms[0].fields.stock.optionLabels).toEqual({
      counted: expect.any(String),
      not_counted: expect.any(String),
    });
  });

  it('switches stock counting off and on for a product that already exists', async () => {
    const setup = await surface();
    const saved = await setup.invoke(
      productStockSetupOperation.operation,
      context,
      { operationId: 'reviewed-sharpening', name: 'Sharpening' },
    );
    const productId = saved.productId as string;
    const change = {
      operationId: 'sharpening-is-labour',
      skuId: saved.skuId,
      name: 'Sharpening',
      stock: 'not_counted',
    };
    const off = await setup.invoke('correctStockProduct', context, change);
    expect(off).toMatchObject({
      productId,
      name: 'Sharpening',
      stockCounted: false,
      previous: { name: 'Sharpening', stockCounted: true },
    });
    expect((await reload(productId))?.stockCounted).toBe(false);

    // A correction that leaves the choice out keeps it, and says nothing of it.
    const renamed = await setup.invoke('correctStockProduct', context, {
      operationId: 'sharpening-renamed',
      skuId: saved.skuId,
      name: 'Knife sharpening',
    });
    expect(renamed).toMatchObject({ name: 'Knife sharpening' });
    expect(renamed).not.toHaveProperty('stockCounted');
    expect(renamed.previous).not.toHaveProperty('stockCounted');
    expect((await reload(productId))?.stockCounted).toBe(false);

    // The reviewed change replays as saved and cannot return with another choice.
    expect(await setup.invoke('correctStockProduct', context, change)).toEqual(
      off,
    );
    expect((await reload(productId))?.stockCounted).toBe(false);
    await expect(
      setup.invoke('correctStockProduct', context, {
        ...change,
        stock: 'counted',
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      setup.invoke('correctStockProduct', context, {
        ...change,
        operationId: 'sharpening-sometimes',
        stock: 'sometimes',
      }),
    ).rejects.toMatchObject({ code: 'invalid' });

    const on = await setup.invoke('correctStockProduct', context, {
      operationId: 'sharpening-counted-again',
      skuId: saved.skuId,
      name: 'Knife sharpening',
      stock: 'counted',
    });
    expect(on).toMatchObject({
      stockCounted: true,
      previous: { stockCounted: false },
    });
    expect((await reload(productId))?.stockCounted).toBe(true);

    expect(productStockForms[1].fields.stock.optionLabels).toEqual(
      productStockForms[0].fields.stock.optionLabels,
    );
  });
});
