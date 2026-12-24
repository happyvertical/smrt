import type { PrincipalRun } from '@happyvertical/smrt-agents';
import { describe, expect, it } from 'vitest';
import {
  addExactly,
  dayBounds,
  createRecordTools,
  localMoment,
  MAX_RECORD_ROWS,
  moneyText,
  type RecordRow,
  type RecordSource,
} from '../host/record-tools.js';

const run = { assertToolAllowed() {} } as unknown as PrincipalRun;
const sale = (
  saleId: string,
  soldOn: string,
  product: string,
  quantity: string,
  unit: string,
  amount: number,
  currency = 'CAD',
  customer?: string,
) => ({ saleId, soldOn, product, quantity, unit, amount, currency, customer });
const rows: RecordRow[] = [
  sale('a', '2026-05-30', 'Eggs', '2', 'dozen', 1200, 'CAD', 'Café Roma'),
  sale('a', '2026-05-30', 'Kale', '0.1', 'kg', 101, 'CAD', 'Café Roma'),
  sale('b', '2026-06-01', 'Eggs', '3', 'dozen', 1800),
  sale('c', '2026-06-30', 'Kale', '0.2', 'kg', 202, 'USD'),
];
const source = (over: Partial<RecordSource> = {}): RecordSource => ({
  label: 'Past sales',
  fields: [
    { name: 'soldOn', type: 'date' },
    { name: 'product', type: 'text' },
    { name: 'skuId', type: 'text', id: true },
    { name: 'quantity', type: 'number' },
    { name: 'unit', type: 'text' },
    { name: 'amount', type: 'money' },
    { name: 'currency', type: 'text' },
    { name: 'customer', type: 'text' },
  ],
  date: 'soldOn',
  currency: 'currency',
  unit: 'unit',
  countBy: 'saleId',
  load: async () => rows,
  ...over,
});
const call = async (
  name: 'find' | 'report',
  args: Record<string, unknown>,
  from = source(),
) =>
  (await createRecordTools([from])[name === 'find' ? 0 : 1].execute({
    run,
    args: { list: 'Past sales', ...args },
  } as never)) as Record<string, any>;
const sum = (field: string) => [{ what: 'sum', field }];

describe('records_report', () => {
  it('never adds up different currencies or units', async () => {
    const money = await call('report', { calculate: sum('amount') });
    expect(money.rows).toEqual([
      { currency: 'CAD', 'sum amount': '31.01 CAD' },
      { currency: 'USD', 'sum amount': '2.02 USD' },
    ]);
    const stock = await call('report', { calculate: sum('quantity') });
    expect(stock.rows).toEqual([
      { unit: 'dozen', 'sum quantity': '5 dozen' },
      { unit: 'kg', 'sum quantity': '0.3 kg' },
    ]);
  });

  it('groups, orders, limits and still gives the whole total', async () => {
    const best = await call('report', {
      calculate: sum('amount'),
      groupBy: ['product'],
      filters: [{ field: 'currency', value: 'cad' }],
      limit: 1,
    });
    expect(best.rows).toEqual([{ product: 'Eggs', 'sum amount': '30.00 CAD' }]);
    expect(best.rowsNotShown).toBe(1);
    expect(best.overall).toEqual([{ 'sum amount': '31.01 CAD' }]);
  });

    it('keeps currencies apart in the whole total when grouped by them', async () => {
    const report = await call('report', {
      calculate: sum('amount'),
      groupBy: ['currency', 'product'],
    });
    expect(report.overall).toEqual([
      { currency: 'CAD', 'sum amount': '31.01 CAD' },
      { currency: 'USD', 'sum amount': '2.02 USD' },
    ]);
  });

  it('keeps a stored day on its own date, wherever this computer is', () => {
    expect(localMoment('2026-12-23T00:00:00.000Z')).toBe('2026-12-23');
    expect(localMoment(new Date('2026-12-23T00:00:00Z'))).toBe('2026-12-23');
    const { from = '', before = '' } = dayBounds('2026-12-23', '2026-12-23');
    const inside = (at: string) => at >= from && at < before;
    expect(inside('2026-12-23T00:00:00.000Z')).toBe(true);
    expect(inside(new Date(2026, 11, 23, 23, 59).toISOString())).toBe(true);
    expect(inside('2026-12-25T00:00:00.000Z')).toBe(false);
  });

  it('splits by month, not by every day, when given the date itself', async () => {
    const many = Array.from({ length: 40 }, (_, index) => ({
      ...rows[1],
      saleId: `s${index}`,
      [source().date as string]: new Date(Date.UTC(2026, 5, 11 + index))
        .toISOString()
        .slice(0, 10),
    }));
    const long = source({ load: async () => many });
    const groupBy = [long.date as string];
    expect((await call('report', { groupBy, calculate: [{ what: 'count' }] }, long)).rows).toEqual([
      { month: '2026-06', count: 20 },
      { month: '2026-07', count: 20 },
    ]);
    const daily = await call('report', { groupBy, period: 'day' }, long);
    expect(daily.rows).toHaveLength(40);
  });

  it('shows money beside a count, unless currencies would split the count', async () => {
    const args = { groupBy: ['customer'], calculate: [{ what: 'count' }], limit: 1 };
    const sale = (customer: string, amount: string, currency = 'CAD') => ({
      ...rows[1],
      saleId: `${customer}${amount}${currency}`,
      customer,
      amount,
      currency,
    });
    const ofSales = (...sales: ReturnType<typeof sale>[]) =>
      call('report', args, source({ load: async () => sales }));
    const one = await ofSales(sale('A', '100'), sale('A', '200'), sale('B', '900'));
    expect(one.rows).toEqual([{ customer: 'A', count: 2, 'sum amount': '3.00 CAD' }]);
    const two = await ofSales(
      sale('A', '100'),
      sale('A', '200'),
      sale('A', '100', 'USD'),
      sale('A', '200', 'USD'),
      sale('B', '100'),
      sale('B', '200'),
      sale('B', '300'),
    );
    expect(two.rows).toEqual([{ customer: 'A', count: 4 }]);
  });

  it('adds up what was earned when not told what to add', async () => {
    const report = await call('report', { groupBy: ['month'] });
    expect(report).toEqual(
      await call('report', {
        period: 'month',
        calculate: [...sum('amount'), { what: 'count' }],
      }),
    );
    expect(report.rows[0]).toHaveProperty('month');
    expect(report.rows[0]).toHaveProperty('sum amount');
  });

  it('ranks things counted in different units by what they earned', async () => {
    const report = await call('report', {
      groupBy: ['product'],
      calculate: sum('quantity'),
      order: 'highest_first',
    });
    expect(Object.keys(report.rows[0])).toEqual(
      expect.arrayContaining(['sum amount', 'sum quantity']),
    );
    // One total of what was earned, and none of kilograms plus dozens.
    for (const line of report.overall) {
      expect(line).not.toHaveProperty('unit');
      expect(line).not.toHaveProperty('sum quantity');
    }
    const single = await call(
      'report',
      { calculate: sum('quantity') },
      source({ load: async () => [rows[1]] }),
    );
    expect(Object.keys(single.rows[0])).toEqual(['sum quantity']);
  });

  it('keeps one row for a customer who bought in several units', async () => {
    const line = (product: string, unit: string, quantity: string) => ({
      ...rows[1],
      customer: 'Farm gate',
      product,
      unit,
      quantity,
      amount: 500,
      currency: 'CAD',
    });
    const bought = source({
      load: async () => [
        line('Eggs', 'dozen', '2'),
        line('Garlic', 'kg', '1.5'),
        line('Potatoes', 'kg', '3'),
      ],
    });
    const calculate = sum('quantity');
    expect(
      (await call('report', { groupBy: ['customer'], calculate }, bought)).rows,
    ).toEqual([
      {
        customer: 'Farm gate',
        'sum amount': '15.00 CAD',
        'sum quantity': '2 dozen + 4.5 kg',
      },
    ]);
    // Asked only "by product", each has one unit, so it is counted as well.
    const each = await call('report', { groupBy: ['product'] }, bought);
    expect(each.rows).toContainEqual({
      product: 'Garlic',
      'sum amount': '5.00 CAD',
      'sum quantity': '1.5 kg',
      count: 1,
    });
    expect(each.overall).toEqual([{ 'sum amount': '15.00 CAD', count: 1 }]);
  });

  it('adds small and long quantities exactly', async () => {
    const tiny = ['0.0000004', '0.000000000001', 0.1, 0.2].map((quantity) => ({
      ...rows[1],
      quantity,
    }));
    const report = await call(
      'report',
      { calculate: sum('quantity') },
      source({ load: async () => tiny }),
    );
    expect(report.rows).toEqual([{ 'sum quantity': '0.300000400001 kg' }]);
        expect(addExactly(['1', '0.0000000000000001'])).toBe('1.0000000000000001');
    expect(addExactly(['-90071992547409.93', '-0.0010'])).toBe(
      '-90071992547409.931',
    );
    expect(addExactly(['1200', '34'])).toBe(1234);
    expect(addExactly(['0.0000004'])).toBe(4e-7);
    expect(addExactly([-1.5, '2', null, 'x'])).toBe(0.5);
  });

  it('counts a sale once, however many products it held', async () => {
    expect((await call('report', { calculate: [{ what: 'count' }] })).rows).toEqual([{ count: 3 }]);
  });

  it('splits by period in time order, whole days included', async () => {
    const months = await call('report', { period: 'month', calculate: [{ what: 'count' }] });
    expect(months.rows).toEqual([
      { month: '2026-05', count: 1 },
      { month: '2026-06', count: 2 },
    ]);
    const june = await call('report', { calculate: [{ what: 'count' }], from: '2026-06-01', to: '2026-06-30' });
    expect(june.rows).toEqual([{ count: 2 }]);
    const weeks = await call('report', { calculate: [{ what: 'count' }], period: 'week', from: '2026-06-01' });
    // 1 June 2026 is a Monday.
    expect(weeks.rows[0]).toEqual({ week: 'week of 2026-06-01', count: 1 });
  });

  it('says so when nothing matched, with the values there are', async () => {
    const none = await call('report', {
      filters: [{ field: 'product', value: 'Honey' }],
      calculate: sum('amount'),
    });
    expect(none).toMatchObject({
      nothingMatched: true,
      rows: [],
      choices: { product: ['Eggs', 'Kale'] },
    });
  });

  it('refuses what it cannot work out, in words a model can act on', async () => {
    await expect(call('report', { calculate: sum('product') })).rejects.toThrow(
      /not a number.*quantity, amount/,
    );
    await expect(call('report', { calculate: sum('nope') })).rejects.toThrow(
      /no field "nope".*soldOn/,
    );
    await expect(call('report', { from: '2026-02-30' })).rejects.toThrow(
      /dates such as/,
    );
    await expect(
      call('report', { period: 'month' }, source({ date: undefined })),
    ).rejects.toThrow(/no date/);
    await expect(call('report', { list: 'Secrets' })).rejects.toThrow(
      /must be one of Past sales/,
    );
    const many = Array(MAX_RECORD_ROWS + 1).fill(rows[0]);
    await expect(
      call('report', {}, source({ load: async () => many })),
    ).rejects.toThrow(/too many records/);
  });
});

describe('records_find', () => {
  it('searches without regard to case or accents typed the same way', async () => {
    const found = await call('find', { search: 'café' });
    expect(found.found).toBe(2);
    expect(found.records[0]).toMatchObject({ customer: 'Café Roma' });
  });

  it('compares money in whole currency and sorts newest first', async () => {
    const found = await call('find', {
      filters: [{ field: 'amount', op: 'at_least', value: 12 }],
    });
    expect(found.records.map((r: RecordRow) => r.amount)).toEqual([
      '18.00 CAD',
      '12.00 CAD',
    ]);
  });

  it('says which other list holds a name that is not in this one', async () => {
    const list = (label: string, names: string[]) =>
      source({
        label,
        fields: [{ name: 'name', type: 'text' }],
        date: undefined,
        load: async () => names.map((name) => ({ name })),
      });
    const broken = { ...list('Broken', []), load: async () => { throw new Error('x'); } };
    const [find] = createRecordTools([
      list('Customers', ['Café Roma']),
      list('Suppliers', ['Hill Farm Dairy', 'Hill Farm Poultry']),
      broken,
    ]);
    const look = (args: object) =>
      find.execute({ run, args } as never) as Promise<Record<string, unknown>>;
    const filters = [{ field: 'name', op: 'contains', value: 'Hill Farm' }];
    for (const args of [{ search: 'hill farm' }, { filters }])
      expect((await look({ list: 'Customers', ...args })).note).toBe(
        'Not in Customers, but found in Suppliers: look there before you answer.',
      );
    expect(await look({ list: 'Customers', search: 'Nobody' })).not.toHaveProperty(
      'note',
    );
    expect(await look({ list: 'Suppliers', filters })).toMatchObject({
      found: 2,
      severalMatch: expect.stringContaining('first ask the owner'),
    });
    expect(
      await look({ list: 'Suppliers', search: 'Dairy' }),
    ).not.toHaveProperty('severalMatch');
  });

  it('says how many there are when it shows only some', async () => {
    const found = await call('find', { limit: 1 });
    expect(found).toMatchObject({ found: 4, showing: 1 });
    expect(found.records).toHaveLength(1);
  });

  it('names a loose match instead of passing it off as exact', async () => {
    const found = await call('find', {
      filters: [{ field: 'product', value: 'egg' }],
    });
    expect(found.found).toBe(2);
    expect(found.note).toContain('included Eggs');
  });
});

it('writes amounts with the currency’s own decimals', () => {
  expect(moneyText(650, 'CAD')).toBe('6.50 CAD');
  expect(moneyText(650, 'JPY')).toBe('650 JPY');
  // Shown without decimals by Intl, stored with them.
  expect(moneyText(50_000, 'HUF')).toBe('500.00 HUF');
  expect(moneyText(500_000, 'IQD')).toBe('500.000 IQD');
  expect(moneyText(-5)).toBe('-0.05');
});

it('keeps a plain date and reads a moment in local time', () => {
  expect(localMoment('2026-06-01')).toBe('2026-06-01');
  const at = new Date(2026, 5, 1, 23, 30);
  expect(localMoment(at.toISOString())).toBe('2026-06-01 23:30');
  expect(localMoment('soon')).toBeNull();
});
