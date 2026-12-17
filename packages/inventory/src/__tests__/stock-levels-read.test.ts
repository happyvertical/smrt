import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveDatabase } from '@happyvertical/smrt-core';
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
  INVENTORY_STOCK_LEVELS_READ,
  INVENTORY_STOCK_OPERATIONS,
  resolveStockLevelQuery,
  type StockLevelsReader,
} from '../index.js';
import {
  createStockService,
  type StockService,
} from '../services/StockService.js';

const pglite = process.env.SMRT_TEST_PGLITE === '1';

describe(`stock-level reads (${pglite ? 'PGlite' : 'SQLite'})`, () => {
  let scratch: string;
  let db: Awaited<ReturnType<typeof resolveDatabase>>;
  let stock: StockService;
  let skus: SkuCollection;
  let products: ProductCollection;
  let tenantId: string;
  const units = new Map<string, { unit: string | null; conflict?: boolean }>();

  async function sku(name: string, code = randomUUID()) {
    const product = await products.create({ name });
    const row = await skus.create({ productId: product.id!, code, name });
    return row.id!;
  }
  async function location(name: string) {
    return (await stock.locations.create({ code: randomUUID(), name })).id!;
  }
  let post = 0;
  async function receive(skuId: string, locationId: string, qty: number) {
    await stock.postReceipt({
      operationId: `r-${++post}`,
      skuId,
      locationId,
      qty,
      effectiveAt: '2025-09-17T00:00:00.000Z',
      reasonCode: 'harvest',
      sourceType: 'HarvestLog',
      sourceId: 'plot',
      actorProfileId: randomUUID(),
    });
  }
  const pageOf = async (
    list: (o: {
      limit: number;
      offset: number;
      orderBy: string;
    }) => Promise<{ id?: string; name?: string; code?: string }[]>,
    page: number,
  ) => {
    const rows = await list({
      limit: 51,
      offset: (page - 1) * 50,
      orderBy: 'id ASC',
    });
    return {
      rows: rows.slice(0, 50).map((r) => ({ id: r.id!, label: r.name! })),
      more: rows.length > 50,
    };
  };
  const reader = (): StockLevelsReader => ({
    pageSkus: (page) => pageOf((o) => skus.list(o), page),
    skusByIds: async (ids) =>
      (await skus.listByIds([...ids])).map((r) => ({
        id: r.id!,
        label: r.name,
      })),
    pageLocations: (page) => pageOf((o) => stock.locations.list(o), page),
    locationsByIds: async (ids) =>
      (await stock.locations.listByIds([...ids])).map((r) => ({
        id: r.id!,
        label: r.name,
      })),
    levelsForSku: async (skuId) =>
      (await stock.levels.list({ where: { skuId } })).map((r) => ({
        locationId: r.locationId,
        state: r.state,
        qty: r.qty,
      })),
    unitFor: (skuId) => units.get(skuId) ?? { unit: null },
  });
  const read = (input: unknown) =>
    withTenant({ tenantId }, () => resolveStockLevelQuery(reader(), input));
  const snapshot = async () => {
    const out: unknown[] = [];
    for (const table of [
      'inventory_stock_levels',
      'inventory_stock_movements',
      'inventory_stock_operation_receipts',
    ])
      out.push(
        JSON.stringify(
          (await db.query(`SELECT * FROM ${table} ORDER BY id`)).rows ?? [],
        ),
      );
    return out;
  };

  beforeEach(async () => {
    scratch = mkdtempSync(join(tmpdir(), 'stock-levels-read-'));
    db = await resolveDatabase(
      pglite
        ? { type: 'pglite', url: 'memory://', dbid: randomUUID() }
        : { type: 'sqlite', url: join(scratch, 'stock.db') },
    );
    stock = await createStockService({ db });
    skus = await SkuCollection.create({ db });
    products = await ProductCollection.create({ db });
    enableTenancy();
    tenantId = randomUUID();
    units.clear();
  });

  afterEach(async () => {
    disableTenancy();
    await db?.close?.();
    rmSync(scratch, { recursive: true, force: true });
  });

  it('is a separate read-only definition outside the approved stock operations', () => {
    expect(INVENTORY_STOCK_LEVELS_READ).toMatchObject({
      effect: 'read',
      permission: 'stock_levels.read',
      http: { method: 'GET' },
    });
    expect(INVENTORY_STOCK_OPERATIONS.map(({ name }) => name)).not.toContain(
      INVENTORY_STOCK_LEVELS_READ.name,
    );
    expect(
      readFileSync(new URL('../stock/levels-read.ts', import.meta.url), 'utf8'),
    ).not.toMatch(/StockService/);
  });

  it('returns the exact decimal quantity and the approved unit', async () => {
    await withTenant({ tenantId }, async () => {
      const carrots = await sku('Carrots');
      const shed = await location('Shed');
      await receive(carrots, shed, 12.5);
      await stock.postCorrection({
        operationId: 'c-1',
        skuId: carrots,
        locationId: shed,
        delta: -0.25,
        reasonCode: 'count',
        effectiveAt: '2025-09-18T00:00:00.000Z',
        actorProfileId: randomUUID(),
      });
      units.set(carrots, { unit: 'kg' });
      const result = await resolveStockLevelQuery(reader(), {
        product: ' CARROTS ',
        location: 'shed',
      });
      expect(result).toEqual({
        status: 'ok',
        product: { id: carrots, label: 'Carrots' },
        matched: 'exact',
        unit: 'kg',
        unitConflict: false,
        levels: [
          {
            location: { id: shed, label: 'Shed' },
            state: 'available',
            qty: 12.25,
          },
        ],
        totals: { available: 12.25 },
      });
    });
  });

  it('lists every location when none is named and filters by state', async () => {
    await withTenant({ tenantId }, async () => {
      const kale = await sku('Kale');
      const shed = await location('Shed');
      const barn = await location('Barn');
      await receive(kale, shed, 1.1);
      await receive(kale, barn, 2.2);
      const all = await resolveStockLevelQuery(reader(), { skuId: kale });
      expect(all).toMatchObject({ status: 'ok', totals: { available: 3.3 } });
      if (all.status === 'ok')
        expect(all.levels.map((l) => l.location.label)).toEqual([
          'Barn',
          'Shed',
        ]);
      const none = await resolveStockLevelQuery(reader(), {
        skuId: kale,
        state: 'damaged',
      });
      expect(none).toMatchObject({ status: 'ok', levels: [], totals: {} });
    });
  });

  it('asks which product when several match and accepts an exact name', async () => {
    await withTenant({ tenantId }, async () => {
      const plain = await sku('Carrots');
      const bunched = await sku('Carrots (bunched)');
      const ambiguous = await resolveStockLevelQuery(reader(), {
        product: 'carrot',
      });
      expect(ambiguous).toMatchObject({
        status: 'ambiguous',
        field: 'product',
        more: false,
      });
      if (ambiguous.status === 'ambiguous')
        expect(ambiguous.alternatives.map((a) => a.id).sort()).toEqual(
          [plain, bunched].sort(),
        );
      expect(
        await resolveStockLevelQuery(reader(), { product: 'carrots' }),
      ).toMatchObject({ status: 'ok', product: { id: plain } });
    });
  });

  it('asks which location when several match', async () => {
    await withTenant({ tenantId }, async () => {
      const kale = await sku('Kale');
      const a = await location('Shed');
      const b = await location('Shed 2');
      await receive(kale, a, 1);
      await receive(kale, b, 2);
      const ambiguous = await resolveStockLevelQuery(reader(), {
        product: 'kale',
        location: 'she',
      });
      expect(ambiguous).toMatchObject({
        status: 'ambiguous',
        field: 'location',
      });
      expect(
        await resolveStockLevelQuery(reader(), {
          product: 'kale',
          location: 'shed',
        }),
      ).toMatchObject({ status: 'ok', totals: { available: 1 } });
      expect(
        await resolveStockLevelQuery(reader(), { product: 'kale' }),
      ).toMatchObject({ status: 'ok', totals: { available: 3 } });
      expect(
        await resolveStockLevelQuery(reader(), {
          product: 'kale',
          location: 'SHED 2',
        }),
      ).toMatchObject({ status: 'ok', totals: { available: 2 } });
    });
  });

  it('caps alternatives at ten and reports more', async () => {
    await withTenant({ tenantId }, async () => {
      for (let n = 0; n < 12; n++) await sku(`Bean ${n}`);
      const result = await resolveStockLevelQuery(reader(), {
        product: 'bean',
      });
      expect(result).toMatchObject({ status: 'ambiguous', more: true });
      if (result.status === 'ambiguous')
        expect(result.alternatives).toHaveLength(10);
    });
  });

  it('reports not found and rejects malformed input', async () => {
    await withTenant({ tenantId }, async () => {
      const kale = await sku('Kale');
      await location('Shed');
      expect(
        await resolveStockLevelQuery(reader(), { product: 'leek' }),
      ).toEqual({
        status: 'not_found',
        field: 'product',
      });
      expect(
        await resolveStockLevelQuery(reader(), {
          product: 'kale',
          location: 'barn',
        }),
      ).toEqual({ status: 'not_found', field: 'location' });
      expect(
        await resolveStockLevelQuery(reader(), { skuId: randomUUID() }),
      ).toEqual({ status: 'not_found', field: 'product' });
      for (const bad of [
        {},
        { product: 'kale', extra: 1 },
        { product: '' },
        { product: '   ' },
        { skuId: '   ' },
        { product: 'kale', location: '   ' },
        { product: 'kale', locationId: '   ' },
        { product: 'kale', skuId: kale },
        { skuId: kale, state: 'lost' },
      ])
        await expect(
          resolveStockLevelQuery(reader(), bad),
        ).rejects.toMatchObject({
          code: 'invalid',
        });
    });
  });

  it('reports a unit conflict instead of choosing a unit', async () => {
    await withTenant({ tenantId }, async () => {
      const kale = await sku('Kale');
      units.set(kale, { unit: 'kg', conflict: true });
      expect(
        await resolveStockLevelQuery(reader(), { skuId: kale }),
      ).toMatchObject({ unit: null, unitConflict: true });
    });
  });

  it('never crosses tenants', async () => {
    const other = randomUUID();
    const mine = await withTenant({ tenantId }, async () => {
      const id = await sku('Carrots');
      await receive(id, await location('Shed'), 5);
      return id;
    });
    const theirs = await withTenant({ tenantId: other }, async () => {
      const id = await sku('Carrots');
      await receive(id, await location('Shed'), 9);
      return id;
    });
    expect(await read({ product: 'carrots' })).toMatchObject({
      product: { id: mine },
      totals: { available: 5 },
    });
    const foreign = await withTenant({ tenantId: other }, () =>
      resolveStockLevelQuery(reader(), { product: 'carrots' }),
    );
    expect(foreign).toMatchObject({
      product: { id: theirs },
      totals: { available: 9 },
    });
    expect(
      await withTenant({ tenantId: other }, () =>
        resolveStockLevelQuery(reader(), { skuId: mine }),
      ),
    ).toEqual({ status: 'not_found', field: 'product' });
  });

  it('writes nothing', async () => {
    await withTenant({ tenantId }, async () => {
      const kale = await sku('Kale');
      const shed = await location('Shed');
      await receive(kale, shed, 4);
      const before = await snapshot();
      await resolveStockLevelQuery(reader(), { product: 'kale' });
      await resolveStockLevelQuery(reader(), { product: 'x' });
      await resolveStockLevelQuery(reader(), {
        product: 'kale',
        location: 's',
      });
      expect(await snapshot()).toEqual(before);
    });
  });
});
