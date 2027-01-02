import type { OperationContext } from '@happyvertical/smrt-core/operation-surface';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ProductCollection } from './lib/collections/ProductCollection.js';
import { SkuCollection } from './lib/collections/SkuCollection.js';
import type { ProductCodeGuard } from './lib/product-stock-corrections.js';
import {
  listStockProducts,
  PRODUCT_CODE_CHANGE_CHECK,
  productStockRecipeSurface,
  productStockSetupOperation,
  resolveStockProduct,
} from './lib/product-stock-setup.js';

const tenantId = '00000000-0000-4000-8000-000000000627';
const otherTenant = '00000000-0000-4000-8000-000000000628';
const actorId = 'approved-owner';
const context: OperationContext = {
  tenantId,
  actor: { type: 'user', id: actorId },
};
const input = { operationId: 'reviewed-beans', name: '  Market beans  ' };
const databaseType = process.env.SMRT_TEST_PGLITE === '1' ? 'pglite' : 'sqlite';

describe(`Products native setup on ${databaseType}`, () => {
  let db: DatabaseInterface;

  beforeEach(async () => {
    db = await getTestDatabase({
      type: databaseType,
      url: ':memory:',
      classes: ['Product', 'Sku'],
    });
    enableTenancy();
  });
  afterEach(async () => {
    disableTenancy();
    await db.close?.();
  });

  function create(approved = true) {
    return productStockRecipeSurface({
      resolveActorProfileId: () => null,
    }).create(
      {
        database: async () => db,
        secretMasterKey: async () => null,
      },
      {
        permit: ({ operation, context }) =>
          approved &&
          operation.permission === 'products.simple.setup-stock-product' &&
          context.actor.id === actorId,
      },
    );
  }

  function rows(target = tenantId) {
    return withTenant({ tenantId: target }, async () => ({
      products: await (await ProductCollection.create({ db })).list({
        where: { tenantId: target },
      }),
      skus: await (await SkuCollection.create({ db })).list({
        where: { tenantId: target },
      }),
    }));
  }

  it('lists stock products of the current tenant and tells made-up codes apart', async () => {
    const surface = await create();
    const setup = (operationId: string, name: string, skuCode?: string) =>
      surface.invoke('setupStockProduct', context, {
        operationId,
        name,
        ...(skuCode ? { skuCode } : {}),
      });
    await setup('coded', 'Honey', 'K1');
    await setup('uncoded', 'Eggs');
    const retired = await setup('retired', 'Bowls', 'K2');
    await withTenant({ tenantId }, async () => {
      const skus = await SkuCollection.create({ db });
      const sku = await skus.get(String(retired.skuId));
      if (!sku) throw new Error('The product was not added.');
      sku.active = false;
      await sku.save();
    });
    const listed = await withTenant({ tenantId }, () =>
      listStockProducts(db, tenantId),
    );
    const reader = await productStockRecipeSurface({
      resolveActorProfileId: () => null,
    }).create(
      { database: async () => db, secretMasterKey: async () => null },
      {
        permit: ({ operation }) =>
          operation.permission === 'products.simple.list-stock-products',
      },
    );
    await expect(
      surface.invoke('listStockProducts', context, {}),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(await reader.invoke('listStockProducts', context, {})).toEqual({
      products: listed,
    });
    await expect(
      withTenant({ tenantId: otherTenant }, () =>
        reader.invoke('listStockProducts', context, {}),
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(
      listed
        .map(({ name, skuCode, ownCode, active }) => [
          name,
          active,
          ownCode,
          ownCode && skuCode,
        ])
        .sort(),
    ).toEqual([
      ['Bowls', false, true, 'K2'],
      ['Eggs', true, false, false],
      ['Honey', true, true, 'K1'],
    ]);
    expect(
      await withTenant({ tenantId: otherTenant }, () =>
        listStockProducts(db, otherTenant),
      ),
    ).toEqual([]);
    await expect(
      withTenant({ tenantId: otherTenant }, () =>
        listStockProducts(db, tenantId),
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(listStockProducts(db, tenantId)).rejects.toMatchObject({
      code: 'forbidden',
    });
  });

  it('requires the confirmed owner grant and refuses caller-supplied lifecycle or identity', async () => {
    const blocked = await create(false);
    const operation = productStockSetupOperation.operation;
    await expect(
      blocked.invoke(operation, context, input),
    ).rejects.toMatchObject({ code: 'forbidden' });
    const approved = await create();
    await expect(
      approved.invoke(
        operation,
        { ...context, actor: { type: 'agent', id: actorId } },
        input,
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      withTenant({ tenantId: otherTenant }, () =>
        approved.invoke(operation, context, input),
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
    for (const patch of [
      { name: ' ' },
      { name: 'x'.repeat(121) },
      { skuCode: 'A\tB' },
      { skuCode: 'x'.repeat(81) },
      { productId: 'foreign' },
      { tenantId: otherTenant },
      { unit: 'kg' },
      { price: 1200 },
    ]) {
      await expect(
        approved.invoke(operation, context, { ...input, ...patch }),
      ).rejects.toMatchObject({ code: 'invalid' });
    }
    expect(await rows()).toEqual({ products: [], skus: [] });
  });

  it('atomically creates the linked rows and returns the same generated code on retry', async () => {
    const surface = await create();
    const operation = productStockSetupOperation.operation;
    const [saved, replay] = await Promise.all([
      surface.invoke(operation, context, input),
      surface.invoke(operation, context, {
        ...input,
        name: 'Market beans',
        skuCode: '',
      }),
    ]);
    expect(saved).toMatchObject({
      name: 'Market beans',
      productId: expect.any(String),
      skuId: expect.any(String),
      skuCode: expect.stringMatching(/^SKU-[A-F0-9]{16}$/),
    });
    expect(replay).toEqual(saved);
    expect(await rows()).toMatchObject({
      products: [{ id: saved.productId, tenantId, name: 'Market beans' }],
      skus: [
        {
          id: saved.skuId,
          tenantId,
          productId: saved.productId,
          code: saved.skuCode,
          active: true,
        },
      ],
    });
    await expect(
      surface.invoke(operation, context, { ...input, name: 'Green beans' }),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      surface.invoke(operation, context, { ...input, skuCode: saved.skuCode }),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect((await rows()).products).toHaveLength(1);
  });

  it('keeps an explicit code and rejects an existing tenant SKU without adopting it', async () => {
    const surface = await create();
    const operation = productStockSetupOperation.operation;
    const explicit = { ...input, skuCode: '  BEANS-42  ' };
    const saved = await surface.invoke(operation, context, explicit);
    expect(saved).toMatchObject({ skuCode: 'BEANS-42' });
    await expect(
      surface.invoke(operation, context, {
        ...explicit,
        name: 'Different beans',
        operationId: 'new-confirmation',
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
    const second = await surface.invoke(
      operation,
      { ...context, tenantId: otherTenant },
      explicit,
    );
    expect(second).toMatchObject({ skuCode: 'BEANS-42' });
    expect(second.productId).not.toBe(saved.productId);
    expect((await rows()).products).toHaveLength(1);
    expect((await rows(otherTenant)).products).toHaveLength(1);
  });

  it('resolves only active SKU links in the authorized tenant transaction', async () => {
    const surface = await create();
    const operation = productStockSetupOperation.operation;
    const explicit = { ...input, skuCode: 'BEANS-42' };
    const local = await surface.invoke(operation, context, explicit);
    const foreign = await surface.invoke(
      operation,
      { ...context, tenantId: otherTenant },
      { ...explicit, name: 'Foreign beans' },
    );
    function lookup(tenant: string, name: string, actorTenant = tenant) {
      return withTenant({ tenantId: actorTenant }, async () => {
        if (!db.transaction) throw new Error('Missing test transaction');
        return db.transaction((tx) =>
          resolveStockProduct(tx, tenant, explicit.skuCode, name),
        );
      });
    }
    await expect(lookup(tenantId, 'Market beans')).resolves.toEqual({
      productId: local.productId,
      skuId: local.skuId,
      skuCode: 'BEANS-42',
    });
    await expect(lookup(otherTenant, 'Foreign beans')).resolves.toMatchObject({
      skuId: foreign.skuId,
    });
    await expect(
      lookup(tenantId, 'Market beans', otherTenant),
    ).rejects.toMatchObject({
      code: 'forbidden',
    });
    await db.query(
      'UPDATE product_skus SET product_id = ? WHERE id = ?',
      foreign.productId,
      local.skuId,
    );
    await expect(lookup(tenantId, 'Market beans')).rejects.toMatchObject({
      code: 'conflict',
    });
    await db.query(
      'UPDATE product_skus SET product_id = ?, active = ? WHERE id = ?',
      local.productId,
      false,
      local.skuId,
    );
    await expect(lookup(tenantId, 'Market beans')).rejects.toMatchObject({
      code: 'conflict',
    });
  });

  it('rolls back the product and leaves the same operation retryable if SKU insertion fails', async () => {
    const surface = await create();
    const operation = productStockSetupOperation.operation;
    await surface.invoke(operation, context, {
      ...input,
      operationId: 'original-bin',
    });
    await db.query(
      'CREATE UNIQUE INDEX fixture_sku_name_conflict ON product_skus(name)',
    );
    await expect(
      surface.invoke(operation, context, {
        ...input,
        operationId: 'second-bin',
      }),
    ).rejects.toMatchObject({ code: 'internal' });
    expect((await rows()).products).toHaveLength(1);
    expect((await rows()).skus).toHaveLength(1);
    await db.query('DROP INDEX fixture_sku_name_conflict');
    const saved = await surface.invoke(operation, context, {
      ...input,
      operationId: 'second-bin',
    });
    expect(saved).toMatchObject({ name: 'Market beans' });
    expect((await rows()).products).toHaveLength(2);
    expect((await rows()).skus).toHaveLength(2);
  });

  describe('corrections', () => {
    const owner = (codeGuard?: ProductCodeGuard, direct = false) =>
      productStockRecipeSurface({
        resolveActorProfileId: () => null,
        // The host's answer from the other recipes that are on.
        ...(direct
          ? { codeGuard }
          : codeGuard && {
              check: async ({ name, subject, context: asked, database }) => ({
                answered: name === PRODUCT_CODE_CHANGE_CHECK,
                reason:
                  name === PRODUCT_CODE_CHANGE_CHECK
                    ? await codeGuard({
                        database: database as DatabaseInterface,
                        tenantId: asked.tenantId,
                        skuId: String(subject.skuId),
                      })
                    : undefined,
              }),
            }),
      }).create(
        { database: async () => db, secretMasterKey: async () => null },
        { permit: ({ context }) => context.actor.id === actorId },
      );
    const add = async (
      surface: Awaited<ReturnType<typeof owner>>,
      operationId: string,
      skuCode: string,
    ) =>
      surface.invoke(productStockSetupOperation.operation, context, {
        operationId,
        name: 'Market beans',
        skuCode,
      });

    it('corrects the name and code of one product in place and keeps what they were', async () => {
      const surface = await owner();
      const saved = await add(surface, 'beans', 'BEANS-1');
      const change = {
        operationId: 'fix-beans',
        skuId: saved.skuId,
        name: ' Green beans ',
        skuCode: 'GREEN-1',
      };
      const corrected = await surface.invoke(
        'correctStockProduct',
        context,
        change,
      );
      expect(corrected).toEqual({
        productId: saved.productId,
        skuId: saved.skuId,
        name: 'Green beans',
        skuCode: 'GREEN-1',
        hidden: false,
        previous: { name: 'Market beans', skuCode: 'BEANS-1', hidden: false },
      });
      expect(await rows()).toMatchObject({
        products: [{ id: saved.productId, name: 'Green beans' }],
        skus: [{ id: saved.skuId, name: 'Green beans', code: 'GREEN-1' }],
      });
      expect(
        await surface.invoke('correctStockProduct', context, change),
      ).toEqual(corrected);
      await expect(
        surface.invoke('correctStockProduct', context, {
          ...change,
          name: 'Other beans',
        }),
      ).rejects.toMatchObject({ code: 'conflict' });
      // Leaving the code out keeps it.
      expect(
        await surface.invoke('correctStockProduct', context, {
          operationId: 'name-only',
          skuId: saved.skuId,
          name: 'Runner beans',
        }),
      ).toMatchObject({ name: 'Runner beans', skuCode: 'GREEN-1' });
    });

    it('refuses a code another product has, a guarded code and a bad name', async () => {
      const reason = 'A draft sale still uses this product.';
      const surface = await owner(async ({ skuId }) =>
        skuId === guarded.skuId ? reason : undefined,
      );
      const guarded = await add(surface, 'beans', 'BEANS-1');
      const other = await add(surface, 'peas', 'PEAS-1');
      const change = {
        operationId: 'fix',
        skuId: other.skuId,
        name: 'Peas',
        skuCode: 'BEANS-1',
      };
      await expect(
        surface.invoke('correctStockProduct', context, change),
      ).rejects.toMatchObject({
        code: 'conflict',
        message: 'Another product already uses this SKU code.',
      });
      await surface.invoke('hideStockProduct', context, {
        operationId: 'hide',
        skuId: guarded.skuId,
      });
      await expect(
        surface.invoke('correctStockProduct', context, change),
      ).rejects.toMatchObject({
        message: 'A hidden product already uses this SKU code.',
      });
      await expect(
        surface.invoke('correctStockProduct', context, {
          ...change,
          skuId: guarded.skuId,
          skuCode: 'NEW-1',
        }),
      ).rejects.toMatchObject({ code: 'conflict', message: reason });
      const direct = await owner(async () => reason, true);
      await expect(
        direct.invoke('correctStockProduct', context, {
          ...change,
          skuId: guarded.skuId,
          skuCode: 'NEW-1',
        }),
      ).rejects.toMatchObject({ code: 'conflict', message: reason });
      // The name alone never waits for the code.
      await expect(
        surface.invoke('correctStockProduct', context, {
          ...change,
          operationId: 'name',
          skuId: guarded.skuId,
          name: 'Fava beans',
        }),
      ).resolves.toMatchObject({ name: 'Fava beans', skuCode: 'BEANS-1' });
      for (const patch of [{ name: ' ' }, { skuCode: 'A\tB' }])
        await expect(
          surface.invoke('correctStockProduct', context, {
            ...change,
            ...patch,
          }),
        ).rejects.toMatchObject({ code: 'invalid' });
      expect((await rows()).skus).toHaveLength(2);
    });

    it('hides and shows a product without touching its rows or another tenant', async () => {
      const surface = await owner();
      const saved = await add(surface, 'beans', 'BEANS-1');
      const target = { operationId: 'hide', skuId: saved.skuId };
      await expect(
        surface.invoke(
          'hideStockProduct',
          { ...context, tenantId: otherTenant },
          target,
        ),
      ).rejects.toMatchObject({ code: 'not_found' });
      await expect(
        surface.invoke('hideStockProduct', context, target),
      ).resolves.toMatchObject({ hidden: true, previous: { hidden: false } });
      expect(await rows()).toMatchObject({
        products: [{ id: saved.productId }],
        skus: [{ id: saved.skuId, active: false, code: 'BEANS-1' }],
      });
      await expect(add(surface, 'again', 'BEANS-1')).rejects.toMatchObject({
        message: expect.stringContaining('A hidden product'),
      });
      await expect(
        surface.invoke('showStockProduct', context, {
          ...target,
          operationId: 'show',
        }),
      ).resolves.toMatchObject({ hidden: false });
      expect((await rows()).skus).toMatchObject([{ active: true }]);
    });
  });
});
