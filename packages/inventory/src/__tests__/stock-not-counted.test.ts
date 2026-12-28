import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveDatabase } from '@happyvertical/smrt-core';
import type { OperationContext } from '@happyvertical/smrt-core/operation-surface';
import {
  ProductCollection,
  SkuCollection,
} from '@happyvertical/smrt-products/collections';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  resolveStockLevelQuery,
  type StockLevelsReader,
  StockNotCountedError,
  StockPostingValidationError,
  stockCountedReader,
} from '../index.js';
import {
  createStockService,
  type StockService,
} from '../services/StockService.js';
import { inventoryStockRecipeSurface } from '../stock/surface.js';

const pglite = process.env.SMRT_TEST_PGLITE === '1';

/** Stock is never kept for a product that says it is not counted (#6503). */
describe(`products whose stock is not counted (${pglite ? 'PGlite' : 'SQLite'})`, () => {
  let scratch: string;
  let db: Awaited<ReturnType<typeof resolveDatabase>>;
  let stock: StockService;
  let tenantId: string;
  let locationId: string;
  let operation = 0;

  async function item(name: string, stockCounted?: boolean) {
    const product = await (await ProductCollection.create({ db })).create({
      name,
      ...(stockCounted === undefined ? {} : { stockCounted }),
    });
    const sku = await (await SkuCollection.create({ db })).create({
      productId: product.id ?? '',
      code: randomUUID(),
      name,
    });
    if (!product.id || !sku.id) throw new Error('Missing catalog fixture');
    return { productId: product.id, skuId: sku.id, name };
  }

  async function setStockCounted(productId: string, stockCounted: boolean) {
    const product = await (await ProductCollection.create({ db })).get(
      { id: productId },
      { cache: false },
    );
    if (!product) throw new Error('Missing product fixture');
    Object.assign(product, { stockCounted });
    await product.save();
  }

  function posting(skuId: string) {
    return {
      operationId: `operation-${++operation}`,
      skuId,
      locationId,
      effectiveAt: '2026-12-14T15:00:00.000Z',
      sourceType: 'Test',
      sourceId: 'not-counted',
      actorProfileId: randomUUID(),
    };
  }

  async function rows(skuId: string) {
    return {
      levels: (await stock.levels.list({ where: { skuId } })).map((level) => ({
        state: level.state,
        qty: Number(level.qty),
      })),
      movements: (await stock.movements.findBySku(skuId)).length,
    };
  }

  beforeEach(async () => {
    scratch = mkdtempSync(join(tmpdir(), 'stock-not-counted-'));
    db = await resolveDatabase(
      pglite
        ? { type: 'pglite', url: 'memory://', dbid: randomUUID() }
        : { type: 'sqlite', url: join(scratch, 'stock.db') },
    );
    stock = await createStockService({ db });
    enableTenancy();
    tenantId = randomUUID();
    locationId = await withTenant({ tenantId }, async () => {
      const location = await stock.locations.create({
        code: randomUUID(),
        name: 'Shop',
      });
      return location.id ?? '';
    });
  });

  afterEach(async () => {
    disableTenancy();
    await db?.close?.();
    rmSync(scratch, { recursive: true, force: true });
  });

  it('refuses to receive, count, issue or reserve it, and writes nothing', async () => {
    await withTenant({ tenantId }, async () => {
      const tuneUp = await item('Tune-up', false);
      const refused = [
        () => stock.postReceipt({ ...posting(tuneUp.skuId), qty: 100 }),
        () =>
          stock.postCorrection({
            ...posting(tuneUp.skuId),
            delta: 5,
            reasonCode: 'count',
          }),
        () => stock.postIssue({ ...posting(tuneUp.skuId), qty: 1 }),
        () => stock.postReservation({ ...posting(tuneUp.skuId), qty: 1 }),
      ];
      for (const attempt of refused) {
        const error = await attempt().then(
          () => undefined,
          (reason: unknown) => reason,
        );
        expect(error).toBeInstanceOf(StockNotCountedError);
        expect(error).toBeInstanceOf(StockPostingValidationError);
        expect((error as Error).message).toContain(
          'Stock is not counted for this product',
        );
      }
      expect(await rows(tuneUp.skuId)).toEqual({ levels: [], movements: 0 });

      // A counted product beside it is received as always.
      const pads = await item('Brake pads');
      await stock.postReceipt({ ...posting(pads.skuId), qty: 4 });
      expect(await rows(pads.skuId)).toEqual({
        levels: [{ state: 'available', qty: 4 }],
        movements: 1,
      });
    });
  });

  it('tells a mounted caller why, in words they can act on', async () => {
    const context: OperationContext = {
      tenantId,
      actor: { type: 'user', id: randomUUID() },
    };
    const surface = await inventoryStockRecipeSurface({
      resolveActorProfileId: () => randomUUID(),
    }).create(
      { database: async () => db, secretMasterKey: async () => null },
      { permit: () => true },
    );
    const tuneUp = await withTenant({ tenantId }, () => item('Tune-up', false));
    const { actorProfileId: _actor, ...request } = posting(tuneUp.skuId);
    await expect(
      surface.invoke('postReceipt', context, { ...request, qty: 100 }),
    ).rejects.toMatchObject({
      code: 'invalid',
      message: expect.stringContaining('Stock is not counted for this product'),
    });
  });

  it('keeps what was posted while it was counted, ships what was reserved, and takes postings again once it is', async () => {
    await withTenant({ tenantId }, async () => {
      const fitting = await item('Fitting');
      const receipt = { ...posting(fitting.skuId), qty: 10 };
      const received = await stock.postReceipt(receipt);
      const reservation = {
        ...posting(fitting.skuId),
        qty: 2,
        sourceType: 'Order',
        sourceId: 'order-1',
      };
      await stock.postReservation(reservation);
      const before = await rows(fitting.skuId);

      await setStockCounted(fitting.productId, false);
      // The earlier receipt still answers a retry of the same request.
      expect(await stock.postReceipt(receipt)).toEqual(received);
      await expect(
        stock.postIssue({ ...posting(fitting.skuId), qty: 1 }),
      ).rejects.toBeInstanceOf(StockNotCountedError);
      const fulfillment = {
        ...posting(fitting.skuId),
        qty: 2,
        sourceType: 'Order',
        sourceId: 'order-1',
        reservationOperationId: reservation.operationId,
      };
      await expect(
        stock.postReservation({ ...posting(fitting.skuId), qty: 1 }),
      ).rejects.toBeInstanceOf(StockNotCountedError);
      // A fulfillment that names no accepted reservation is no way round.
      await expect(
        stock.postFulfillment({
          ...fulfillment,
          operationId: 'no-such-reservation-fulfillment',
          reservationOperationId: 'no-such-reservation',
        }),
      ).rejects.toThrow();
      expect(await rows(fitting.skuId)).toEqual(before);

      // Stock reserved while it was counted can still leave: the order that
      // holds it is not stranded.
      await stock.postFulfillment(fulfillment);
      expect(
        (await rows(fitting.skuId)).levels.sort((a, b) =>
          a.state.localeCompare(b.state),
        ),
      ).toEqual([
        { state: 'allocated', qty: 0 },
        { state: 'available', qty: 8 },
      ]);

      await setStockCounted(fitting.productId, true);
      await stock.postIssue({ ...posting(fitting.skuId), qty: 1 });
      expect(
        (await rows(fitting.skuId)).levels.sort((a, b) =>
          a.state.localeCompare(b.state),
        ),
      ).toEqual([
        { state: 'allocated', qty: 0 },
        { state: 'available', qty: 7 },
      ]);
    });
  });

  it('counts a product whose marker was never set', async () => {
    await withTenant({ tenantId }, async () => {
      const chain = await item('Chain');
      // A row written before the column existed reads NULL.
      await db.query('UPDATE products SET stock_counted = NULL WHERE id = ?', [
        chain.productId,
      ]);
      await stock.postReceipt({ ...posting(chain.skuId), qty: 3 });
      expect((await rows(chain.skuId)).levels).toEqual([
        { state: 'available', qty: 3 },
      ]);
      expect(
        await stockCountedReader({ database: db, tenantId })(chain.skuId),
      ).toBe(true);
    });
  });

  it('answers a stock-level lookup with "not counted" instead of a quantity', async () => {
    await withTenant({ tenantId }, async () => {
      const pads = await item('Brake pads');
      const tuneUp = await item('Tune-up', false);
      // Stock left from before the product stopped being counted.
      const fitting = await item('Fitting');
      await stock.postReceipt({ ...posting(pads.skuId), qty: 4 });
      await stock.postReceipt({ ...posting(fitting.skuId), qty: 100 });
      await setStockCounted(fitting.productId, false);

      const skus = await SkuCollection.create({ db });
      const reader = (
        isStockCounted?: StockLevelsReader['isStockCounted'],
      ): StockLevelsReader => ({
        pageSkus: async () => ({
          rows: (await skus.list({})).map((row) => ({
            id: row.id ?? '',
            label: row.name,
          })),
          more: false,
        }),
        skusByIds: async (ids) =>
          (await skus.listByIds([...ids])).map((row) => ({
            id: row.id ?? '',
            label: row.name,
          })),
        pageLocations: async () => ({ rows: [], more: false }),
        locationsByIds: async (ids) =>
          (await stock.locations.listByIds([...ids])).map((row) => ({
            id: row.id ?? '',
            label: row.name,
          })),
        levelsForSku: async (skuId) =>
          (await stock.levels.list({ where: { skuId } })).map((row) => ({
            locationId: row.locationId,
            state: row.state,
            qty: Number(row.qty),
          })),
        isStockCounted,
      });
      const counted = stockCountedReader({ database: db, tenantId });

      expect(
        await resolveStockLevelQuery(reader(counted), { product: 'Tune-up' }),
      ).toEqual({
        status: 'not_counted',
        product: { id: tuneUp.skuId, label: 'Tune-up' },
      });
      expect(
        await resolveStockLevelQuery(reader(counted), {
          skuId: fitting.skuId,
        }),
      ).toEqual({
        status: 'not_counted',
        product: { id: fitting.skuId, label: 'Fitting' },
      });
      expect(
        await resolveStockLevelQuery(reader(counted), {
          product: 'Brake pads',
        }),
      ).toMatchObject({ status: 'ok', totals: { available: 4 } });

      // A host that does not ask reads what is stored, as before.
      expect(
        await resolveStockLevelQuery(reader(), { skuId: fitting.skuId }),
      ).toMatchObject({ status: 'ok', totals: { available: 100 } });
    });
  });
});
