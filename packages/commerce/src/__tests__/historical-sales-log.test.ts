import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import {
  ProductCollection,
  SkuCollection,
} from '@happyvertical/smrt-products/collections';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContractCollection } from '../collections/ContractCollection.js';
import { CustomerCollection } from '../collections/CustomerCollection.js';
import { InvoiceCollection } from '../collections/InvoiceCollection.js';
import { PaymentCollection } from '../collections/PaymentCollection.js';
import {
  getHistoricalSale,
  type HistoricalSaleInput,
  historicalSaleAmountFromUnitPrice,
  listHistoricalSales,
  recordHistoricalSale,
  reportHistoricalSales,
} from '../historical-sales-log.js';
import {
  HistoricalSaleCollection,
  HistoricalSaleSourceRowCollection,
} from '../models/HistoricalSale.js';

const tenantId = '00000000-0000-4000-8000-000000000627';
const otherTenant = '00000000-0000-4000-8000-000000000628';
const actor = { id: 'confirmed-owner', type: 'user' as const };
const scope = {
  tenantId,
  actor,
  permissions: [
    'commerce.historical-sales.read',
    'commerce.historical-sales.record',
  ],
};
const input: HistoricalSaleInput = {
  sourceId: 'prairie-farm-sales-ledger',
  groupKey: 'order-0001',
  soldOn: '2022-03-14',
  currency: 'CAD',
  counterparty: 'Farm store',
  reference: 'Farm sale 1',
  lines: [
    {
      rowKey: 'sheet-1/row-06',
      description: 'Wheat flour',
      amountMinor: 849,
      quantity: '2',
      unit: 'bag',
      unitPriceMinor: 429,
    },
    {
      rowKey: 'sheet-1/row-07',
      description: 'Rye flour',
      amountMinor: 250,
      amountBasis: 'quantity-times-unit-price',
      quantity: '0.5',
      unit: 'kg',
      unitPriceMinor: 500,
    },
  ],
};

const dialect = process.env.SMRT_TEST_PGLITE === '1' ? 'pglite' : 'sqlite';
describe(`reviewed historical sales on ${dialect}`, () => {
  let db: DatabaseInterface;
  beforeEach(async () => {
    db = await getTestDatabase({ type: dialect, url: ':memory:' });
    await HistoricalSaleCollection.create({ db });
    await HistoricalSaleSourceRowCollection.create({ db });
    enableTenancy();
  });
  afterEach(async () => {
    disableTenancy();
    await db.close?.();
  });

  const inTenant = <T>(work: () => Promise<T>, id = tenantId) =>
    withTenant({ tenantId: id, userId: actor.id }, work);

  function transaction<T>(work: (tx: DatabaseInterface) => Promise<T>) {
    if (!db.transaction) throw new Error('Expected a transactional fixture');
    return db.transaction(work);
  }

  function record(selection = input, principal = scope) {
    return inTenant(
      () => transaction((tx) => recordHistoricalSale(tx, principal, selection)),
      principal.tenantId,
    );
  }

  it('replays one reviewed group, keeps source facts, and totals historical sales by original currency', async () => {
    const sale = await record();
    expect(sale).toMatchObject({
      id: expect.any(String),
      soldOn: input.soldOn,
      amountMinor: 1099,
      rowCount: 2,
      counterparty: 'Farm store',
      customerId: null,
      lines: [
        {
          amountMinor: 849,
          amountBasis: 'source',
          unitPriceMinor: 429,
          quantity: '2',
          skuId: null,
        },
        {
          amountMinor: 250,
          amountBasis: 'quantity-times-unit-price',
          unitPriceMinor: 500,
          quantity: '0.5',
        },
      ],
    });
    expect(
      await record({ ...input, lines: [...input.lines].reverse() }),
    ).toEqual(sale);
    await expect(
      record({ ...input, soldOn: '2022-03-20' }),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      record({ ...input, groupKey: 'other-group' }),
    ).rejects.toMatchObject({ code: 'conflict' });
    const [line] = input.lines;
    const foreignCurrency = await record({
      ...input,
      groupKey: 'usd-group',
      currency: 'USD',
      lines: [{ ...line, rowKey: 'sheet-1/row-08', amountMinor: 300 }],
    });
    await inTenant(async () => {
      expect(await getHistoricalSale(db, scope, sale.id)).toEqual(sale);
      const page = await listHistoricalSales(db, scope, { limit: 1 });
      expect(page.sales).toHaveLength(1);
      expect(page.nextCursor).toEqual(expect.any(String));
      const second = await listHistoricalSales(db, scope, {
        limit: 1,
        cursor: page.nextCursor ?? undefined,
      });
      expect(second.nextCursor).toBeNull();
      expect(
        [...page.sales, ...second.sales].map(({ id }) => id).sort(),
      ).toEqual([sale.id, foreignCurrency.id].sort());
      expect(
        await reportHistoricalSales(db, scope, {
          from: input.soldOn,
          to: input.soldOn,
        }),
      ).toEqual({
        from: input.soldOn,
        to: input.soldOn,
        totals: [
          { currency: 'CAD', amountMinor: 1099, saleCount: 1, rowCount: 2 },
          { currency: 'USD', amountMinor: 300, saleCount: 1, rowCount: 1 },
        ],
      });
      expect(
        await reportHistoricalSales(db, scope, {
          from: '2022-03-15',
          to: '2022-03-20',
        }),
      ).toMatchObject({ totals: [] });
      expect(await (await ContractCollection.create({ db })).count()).toBe(0);
      expect(await (await InvoiceCollection.create({ db })).count()).toBe(0);
      expect(await (await PaymentCollection.create({ db })).count()).toBe(0);
    });
  });

  it('holds 1,000 lines on one sale and refuses a 1,001st', async () => {
    const lines = Array.from({ length: 1001 }, (_, index) => ({
      rowKey: `row-${String(index).padStart(4, '0')}`,
      description: 'Flour',
      amountMinor: 100,
    }));
    await expect(
      inTenant(() =>
        transaction((tx) =>
          recordHistoricalSale(tx, scope, { ...input, lines }),
        ),
      ),
    ).rejects.toThrow('between 1 and 1000');
    const sale = await inTenant(() =>
      transaction((tx) =>
        recordHistoricalSale(tx, scope, {
          ...input,
          lines: lines.slice(0, 1000),
        }),
      ),
    );
    const read = await inTenant(() => getHistoricalSale(db, scope, sale.id));
    expect(read?.lines).toHaveLength(1000);
  });

  /** Copies the recorded sale under the numbers given. Uses SQLite's printf. */
  const seed = async (from: number, to: number) => {
    const columns = (await db.query('SELECT * FROM historical_sales LIMIT 1'))
      .rows[0] as Record<string, unknown>;
    const names = Object.keys(columns);
    const values = names.map((name) =>
      name === 'id'
        ? "printf('10000000-0000-4000-8000-%012d', n)"
        : name === 'slug' || name === 'group_key'
          ? "'seeded-' || n"
          : name,
    );
    await db.query(
      `WITH RECURSIVE numbers(n) AS (SELECT ${from} UNION ALL SELECT n + 1 FROM numbers WHERE n < ${to})
     INSERT INTO historical_sales (${names.join(', ')})
     SELECT ${values.join(', ')} FROM numbers,
       (SELECT * FROM historical_sales WHERE group_key = 'order-0001')`,
    );
  };

  it.skipIf(dialect === 'pglite')(
    'totals a period of more than 10,000 sales, and up to 250,000',
    async () => {
      await inTenant(() =>
        transaction((tx) => recordHistoricalSale(tx, scope, input)),
      );
      const report = () =>
        inTenant(() =>
          reportHistoricalSales(db, scope, {
            from: '2022-01-01',
            to: '2022-12-31',
          }),
        );
      await seed(1, 249_999);
      const started = performance.now();
      const all = await report();
      console.log(
        '250,000-sale report ms',
        Math.round(performance.now() - started),
      );
      expect(all.totals).toEqual([
        expect.objectContaining({ currency: 'CAD', saleCount: 250_000 }),
      ]);
      await seed(250_000, 250_000);
      await expect(report()).rejects.toThrow('at most 250,000');
    },
    300_000,
  );

  it.skipIf(dialect === 'pglite')(
    'counts again when sales are added while a report is read',
    async () => {
      await inTenant(() =>
        transaction((tx) => recordHistoricalSale(tx, scope, input)),
      );
      await seed(1_001, 7_000);
      let adding = 1;
      let next = 1;
      const list = HistoricalSaleCollection.prototype.list;
      // A sale that sorts before the page just read, so no later page has it.
      const spy = vi
        .spyOn(HistoricalSaleCollection.prototype, 'list')
        .mockImplementation(async function (this: never, ...args) {
          const rows = await list.apply(this, args);
          if (rows.length === 5_000 && adding-- > 0) await seed(next, next++);
          return rows;
        } as typeof list);
      const report = () =>
        inTenant(() =>
          reportHistoricalSales(db, scope, {
            from: '2022-01-01',
            to: '2022-12-31',
          }),
        );
      try {
        expect((await report()).totals).toEqual([
          expect.objectContaining({ currency: 'CAD', saleCount: 6_002 }),
        ]);
        adding = Number.POSITIVE_INFINITY;
        await expect(report()).rejects.toMatchObject({ code: 'conflict' });
      } finally {
        spy.mockRestore();
      }
    },
    60_000,
  );

  it('rejects unauthorized or ambiguous records before writing and isolates overlapping source keys by tenant', async () => {
    const noWrite = {
      ...scope,
      permissions: ['commerce.historical-sales.read'],
    };
    await expect(record(input, noWrite)).rejects.toMatchObject({
      code: 'forbidden',
    });
    const agent = { ...scope, actor: { ...actor, type: 'agent' as const } };
    await expect(record(input, agent)).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(
      inTenant(() => recordHistoricalSale(db, scope, input)),
    ).rejects.toMatchObject({ code: 'unavailable' });
    await expect(
      inTenant(
        () => transaction((tx) => recordHistoricalSale(tx, scope, input)),
        otherTenant,
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      record({ ...input, soldOn: '2022-02-30' }),
    ).rejects.toMatchObject({ code: 'invalid' });
    await expect(record({ ...input, currency: 'ZZZ' })).rejects.toMatchObject({
      code: 'invalid',
    });
    await expect(
      record({ ...input, lines: [input.lines[0], input.lines[0]] }),
    ).rejects.toMatchObject({ code: 'invalid' });
    await expect(
      record({ ...input, lines: [{ ...input.lines[1], amountMinor: 251 }] }),
    ).rejects.toMatchObject({ code: 'invalid' });
    expect(() => historicalSaleAmountFromUnitPrice('0.1', 1)).toThrow(
      /rounding/,
    );
    expect(() =>
      historicalSaleAmountFromUnitPrice('9', Number.MAX_SAFE_INTEGER),
    ).toThrow(/exact currency range/);
    const sale = await record();
    const otherScope = { ...scope, tenantId: otherTenant };
    await inTenant(async () => {
      expect(await getHistoricalSale(db, otherScope, sale.id)).toBeNull();
      expect(await listHistoricalSales(db, otherScope)).toEqual({
        sales: [],
        nextCursor: null,
      });
    }, otherTenant);
    expect((await record(input, otherScope)).id).not.toBe(sale.id);
    await expect(
      inTenant(() => listHistoricalSales(db, { ...scope, permissions: [] })),
    ).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('preserves exact tenant links and refuses foreign customer or SKU IDs', async () => {
    const parties = (target: string) =>
      inTenant(async () => {
        const customer = await (await CustomerCollection.create({ db })).create(
          {},
        );
        const product = await (await ProductCollection.create({ db })).create({
          name: 'Fixture product',
        });
        const sku = await (await SkuCollection.create({ db })).create({
          code: 'ITEM',
          productId: product.id,
        });
        if (!customer.id || !sku.id) throw new Error('Missing link fixture');
        return { customerId: customer.id, skuId: sku.id };
      }, target);
    const foreign = await parties(otherTenant);
    await expect(
      record({ ...input, customerId: foreign.customerId }),
    ).rejects.toMatchObject({ code: 'invalid' });
    await expect(
      record({
        ...input,
        lines: [{ ...input.lines[0], skuId: foreign.skuId }],
      }),
    ).rejects.toMatchObject({ code: 'invalid' });
    const existing = await parties(tenantId);
    expect(
      await record({
        ...input,
        customerId: existing.customerId,
        lines: [{ ...input.lines[0], skuId: existing.skuId }],
      }),
    ).toMatchObject({
      customerId: existing.customerId,
      lines: [{ skuId: existing.skuId }],
    });
  });

  it('rolls back the sale and its row claims if the reviewed host transaction fails', async () => {
    await expect(
      inTenant(() =>
        transaction(async (tx) => {
          await recordHistoricalSale(tx, scope, input);
          throw new Error('Review persistence failed');
        }),
      ),
    ).rejects.toThrow('Review persistence failed');
    expect(await inTenant(() => listHistoricalSales(db, scope))).toEqual({
      sales: [],
      nextCursor: null,
    });
    expect(
      await inTenant(async () =>
        (await HistoricalSaleSourceRowCollection.create({ db })).count(),
      ),
    ).toBe(0);
    await expect(record()).resolves.toMatchObject({ rowCount: 2 });
    await inTenant(async () => {
      const [stored] = await (
        await HistoricalSaleCollection.create({ db })
      ).list();
      await expect(stored.save()).rejects.toThrow(/owning command/);
      await expect(stored.delete()).rejects.toThrow(/deleted/);
    });
  });
});
