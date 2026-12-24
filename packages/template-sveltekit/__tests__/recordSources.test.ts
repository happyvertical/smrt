import type { PrincipalRun } from '@happyvertical/smrt-agents';
import { ObjectRegistry } from '@happyvertical/smrt-core';
import { expect, it, vi } from 'vitest';
import {
  createRecordSources,
  type RecordReaders,
  recordField,
} from '../host/record-sources.js';
import { createRecordTools } from '../host/record-tools.js';

const run = {
  assertToolAllowed() {},
  context: { userId: 'owner', tenantId: 'farm' },
  permissions: new Set(['history.read']),
} as unknown as PrincipalRun;

const readers = (over: Partial<RecordReaders> = {}): RecordReaders => ({
  readableLists: async () => [],
  listRows: async () => [],
  recordNames: async () => new Map([['sku-1', 'Eggs']]),
  stockUnits: async () => new Map(),
  pastSales: async () => ({
    sales: new Map([
      [
        's1',
        {
          id: 's1',
          soldOn: '2026-06-04',
          currency: 'CAD',
          reference: null,
          customerId: null,
          counterparty: 'Saturday market',
        },
      ],
    ]),
    lines: [
      line('s1', 'Eggs (old name)', 'sku-1', 1200),
      line('s1', 'Delivery', null, 500),
      line('not-permitted', 'Secret', null, 99_900),
    ],
  }),
  ...over,
});
const line = (
  saleId: string,
  description: string,
  skuId: string | null,
  amountMinor: number,
) => ({
  saleId,
  description,
  skuId,
  amountMinor,
  quantity: '1',
  unit: 'each',
  unitPriceMinor: amountMinor,
});
const sources = (over?: Partial<RecordReaders>) =>
  createRecordSources({
    readers: readers(over),
    lists: [],
    isHidden: () => false,
    db: {},
  })({});

it('reads past sales by product, and only lines of sales it may see', async () => {
  const [, report] = createRecordTools(await sources());
  const result = await report.execute({
    run,
    args: {
      list: 'Past sales',
      calculate: [{ what: 'sum', field: 'amount' }, { what: 'count' }],
      groupBy: ['product', 'customer'],
    },
  } as never);
  expect(result).toMatchObject({
    rows: [
      {
        product: 'Eggs',
        customer: 'Saturday market',
        'sum amount': '12.00 CAD',
        count: 1,
      },
      { product: 'Delivery', 'sum amount': '5.00 CAD', count: 1 },
    ],
    // One sale, though it held two products.
    overall: [{ 'sum amount': '17.00 CAD', count: 1 }],
  });
});

const list = (
  label: string,
  fields: string[],
  lookup: Record<string, unknown> = {},
) => ({
  model: label,
  fields,
  permission: 'x',
  lookup: { label, ...lookup },
});

it('leaves out a supplier whose name this person may not read', async () => {
  vi.spyOn(ObjectRegistry, 'getAllFields').mockResolvedValue(new Map() as never);
  const [find] = createRecordTools(
    await sources({
      readableLists: async () => [
        list('Suppliers', ['profileId'], {
          names: { profileId: 'name' },
          namedBy: 'profileId',
        }),
      ],
      listRows: async () => [
        { id: 'v1', profileId: 'p1' },
        { id: 'v2', profileId: 'p2' },
      ],
      recordNames: async () => new Map([['p1', 'Hill Farm']]),
    }),
  );
  expect(
    await find.execute({ run, args: { list: 'Suppliers' } } as never),
  ).toMatchObject({ found: 1, records: [{ name: 'Hill Farm' }] });
});

it('offers no suppliers when their naming field is hidden', async () => {
  const [find] = createRecordTools(
    await sources({
      readableLists: async () => [
        list('Suppliers', ['currency'], {
          names: { profileId: 'name' },
          namedBy: 'profileId',
        }),
      ],
    }),
  );
  await expect(
    find.execute({ run, args: { list: 'Suppliers' } } as never),
  ).rejects.toThrow('list must be one of Past sales');
});

it('reads only the days asked for, so a long list still answers', async () => {
  const asked: unknown[] = [];
  const [find] = createRecordTools(
    await sources({
      readableLists: async () => [
        list('Orders', ['createdAt']),
        list('Order items', ['orderId'], {
          date: 'createdAt',
          parent: { field: 'orderId', models: ['Orders'], fields: ['createdAt'] },
        }),
      ],
      listRows: async (model, _locals, _most, only) => {
        asked.push([model, only]);
        return model === 'Orders'
          ? [{ id: 'o1', createdAt: '2026-06-04T12:00:00.000Z' }]
          : [{ id: 'i1', orderId: 'o1' }];
      },
    }),
  );
  expect(
    await find.execute({
      run,
      args: { list: 'Order items', from: '2026-06-01', to: '2026-06-30' },
    } as never),
  ).toMatchObject({ found: 1 });
  expect(asked).toEqual([
    [
      'Orders',
      {
        between: { field: 'createdAt', from: '2026-06-01', to: '2026-06-30' },
      },
    ],
    ['Order items', { among: { field: 'orderId', values: ['o1'] } }],
  ]);
});

it('offers no lookups to someone who can see no lists', async () => {
  expect(createRecordTools(await sources({ pastSales: async () => null }))).toEqual(
    [],
  );
});

it('asks for a shorter period rather than totalling part of a list', async () => {
  vi.spyOn(ObjectRegistry, 'getAllFields').mockResolvedValue(
    new Map([['name', { type: 'text' }]]) as never,
  );
  const [, report] = createRecordTools(
    await sources({
      readableLists: async () => [
        {
          model: 'missing:Model',
          fields: ['name'],
          permission: 'x',
          lookup: { label: 'Things' },
        },
      ],
      listRows: async () => null,
    }),
  );
  await expect(
    report.execute({ run, args: { list: 'Things' } } as never),
  ).rejects.toThrow(/too many records/);
});

it('never offers a sensitive field, and treats ids as links', () => {
  expect(recordField('taxId', { type: 'text', sensitive: true })).toBeNull();
  expect(
    recordField('pin', { type: 'text', _meta: { sensitive: true } }),
  ).toBeNull();
  expect(recordField('customerId', { type: 'text' })).toMatchObject({
    id: true,
  });
  expect(
    recordField('total', { type: 'integer', ui: { format: 'money' } }),
  ).toEqual({ name: 'total', type: 'money' });
  expect(recordField('contacts', { type: 'json' })).toBeNull();
});
