import assert from 'node:assert/strict';
import test from 'node:test';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import manifest from '@happyvertical/smrt-products/manifest' with { type: 'json' };
import {
  productStockActivationModelIds,
  productStockCorrectionOperations,
  productStockRecipeSurface,
  productStockSetupOperation,
} from '@happyvertical/smrt-products/stock-setup';

test('plain Node mounts the built stock setup operation from the Products manifest', async (t) => {
  const definition = productStockRecipeSurface({
    resolveActorProfileId: () => null,
  });
  const recipe = manifest.recipes.find(({ id }) => id === definition.recipeId);
  assert.equal(recipe.relationshipPackage, '@happyvertical/smrt-products');
  const offer = recipe.relationships.offers.find(
    ({ id }) => id === 'catalog-setup',
  );
  const operation = productStockSetupOperation.operation;
  assert.equal(offer.operations.setupStockProduct, operation);
  assert.deepEqual(
    definition.operations.map(({ name }) => name),
    [
      operation,
      ...productStockCorrectionOperations.map((entry) => entry.operation),
      'listStockProducts',
    ],
  );

  const tenantId = '00000000-0000-4000-8000-000000000627';
  const actor = { type: 'user', id: 'catalog-owner' };
  const db = await getTestDatabase({
    type: 'sqlite',
    url: ':memory:',
    classes: [...productStockActivationModelIds],
  });
  t.after(() => db.close?.());
  const surface = await definition.create(
    { database: async () => db, secretMasterKey: async () => null },
    {
      permit: ({ operation, context }) =>
        operation.permission === 'products.simple.setup-stock-product' &&
        context.tenantId === tenantId &&
        context.actor.id === actor.id,
    },
  );
  const input = { operationId: 'reviewed-catalog-product', name: 'Market beans' };
  const saved = await surface.invoke(operation, { tenantId, actor }, input);
  assert.deepEqual(
    await surface.invoke(operation, { tenantId, actor }, input),
    saved,
  );
  assert.match(saved.skuCode, /^SKU-[A-F0-9]{16}$/);
  const products = await db.query('SELECT id FROM products');
  const skus = await db.query('SELECT id, product_id FROM product_skus');
  assert.deepEqual(products.rows, [{ id: saved.productId }]);
  assert.deepEqual(skus.rows, [{ id: saved.skuId, product_id: saved.productId }]);
});
