import {
  createSheet,
  createWorkbook,
  getSpreadsheets,
} from '@happyvertical/spreadsheets';
import { describe, expect, it } from 'vitest';
import {
  type NativeWorkbookMapping,
  type NativeWorkbookPreview,
  previewNativeWorkbook,
  type WorkbookDecisions,
} from '../host/workbook.js';
import {
  matchWorkbook,
  namesByCode,
  type WorkbookAppRecords,
  WorkbookEvidence,
} from '../host/workbook-match.js';

type Rows = (string | number)[][];
let source = 0;

async function read(
  sheets: { stock?: Rows; sales?: Rows },
  names?: ReadonlyMap<string, string>,
  sales: Partial<NonNullable<NativeWorkbookMapping['sales']>> = {},
) {
  const book = createWorkbook(
    Object.entries(sheets).map(([name, rows]) => {
      const sheet = createSheet(name);
      rows.forEach((row, r) => {
        row.forEach((value, c) => {
          if (value !== '')
            sheet.cells.set(r + 1, c + 1, {
              value,
              type: typeof value === 'number' ? 'number' : 'text',
            });
        });
      });
      return sheet;
    }),
  );
  const column = (rows: Rows | undefined, heading: string) => {
    const index = rows?.[0].indexOf(heading) ?? -1;
    return index < 0 ? undefined : index + 1;
  };
  const optional = (rows: Rows | undefined, fields: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(fields).flatMap(([key, heading]) => {
        const at = column(rows, heading);
        return at ? [[key, at]] : [];
      }),
    );
  const mapping = {
    ...(sheets.stock && {
      stock: {
        sheet: 'stock',
        headerRow: 1,
        ...optional(sheets.stock, {
          product: 'Item',
          sku: 'SKU',
          productKey: 'Code',
          quantity: 'Quantity',
        }),
        unit: { column: column(sheets.stock, 'Unit') },
        location: { column: column(sheets.stock, 'Place') },
        effectiveDate: { value: '2026-12-01' },
      },
    }),
    ...(sheets.sales && {
      sales: {
        sheet: 'sales',
        headerRow: 1,
        ...optional(sheets.sales, {
          product: 'Item',
          sku: 'SKU',
          productKey: 'Code',
          quantity: 'Sold',
          date: 'Date',
          unitPrice: 'Price',
          rowKey: 'Line',
          counterparty: 'Buyer',
        }),
        unit: column(sheets.sales, 'Unit')
          ? { column: column(sheets.sales, 'Unit') }
          : { value: 'each' },
        currency: { value: 'CAD' },
        transaction: column(sheets.sales, 'Receipt')
          ? { column: column(sheets.sales, 'Receipt') }
          : { mode: 'row' },
        ...sales,
      },
    }),
  };
  const bytes = await (await getSpreadsheets({ type: 'xlsx' })).write(book);
  return previewNativeWorkbook(bytes, mapping, `source-${++source}`, names);
}

/** An app that applies workbooks the way the host does, in memory. */
class App {
  records: WorkbookAppRecords = { products: [], locations: [], balances: [] };
  evidence = new WorkbookEvidence();
  add(name: string, code?: string, units: string[] = []) {
    const n = this.records.products.length + 1;
    const skuId = `s${n}`;
    this.records.products.push({
      productId: `p${n}`,
      skuId,
      skuCode: code ?? `SKU-${String(n).padStart(16, '0')}`,
      ownCode: !!code,
      name,
      units,
    });
    return skuId;
  }
  match(preview: NativeWorkbookPreview, decisions?: WorkbookDecisions) {
    return matchWorkbook(preview, this.records, this.evidence, decisions);
  }
  apply(source: NativeWorkbookPreview, decisions?: WorkbookDecisions) {
    const { preview, pending } = this.match(source, decisions);
    expect(pending).toBe(false);
    const rows = [...preview.opening, ...preview.sales];
    const products = [...new Set(rows.map((row) => row.productKey))].map(
      (key) => {
        const row = rows.find(({ productKey }) => productKey === key);
        const code = row?.sku ?? /^external:(.*)/.exec(key)?.[1];
        return {
          key,
          skuId:
            preview.links?.[key]?.skuId ?? this.add(String(row?.product), code),
        };
      },
    );
    for (const row of preview.opening) {
      const { locations, balances } = this.records;
      let place = locations.find(({ name }) => name === row.location);
      if (!place) {
        place = {
          id: `l${locations.length + 1}`,
          name: row.location,
          active: true,
        };
        locations.push(place);
      }
      const locationId = place.id;
      const skuId = String(
        products.find(({ key }) => key === row.productKey)?.skuId,
      );
      const balance = balances.find(
        (entry) => entry.skuId === skuId && entry.locationId === locationId,
      );
      if (balance) balance.available = row.quantity - balance.allocated;
      else
        balances.push({
          skuId,
          locationId,
          available: row.quantity,
          allocated: 0,
        });
    }
    this.evidence.add({
      preview,
      receipt: { products },
      filename: 'earlier.xlsx',
    });
    return preview;
  }
  get names() {
    return this.records.products.map(({ name }) => name);
  }
}

const stockHead = ['SKU', 'Item', 'Unit', 'Quantity', 'Place'];
const plainHead = ['Date', 'Item', 'Sold', 'Price', 'Buyer'];

describe('linking products', () => {
  it('links sales that only have a name to the stock product with a code', async () => {
    const names = ['Eggs', 'Honey', 'Jam', 'Bread', 'Milk', 'Tea'];
    const matched = new App().match(
      await read({
        stock: [
          stockHead,
          ...names.map((name, n) => [`K${n}`, name, 'each', n + 1, 'Shop']),
          ...[6, 7, 8, 9].map((n) => [`K${n}`, `Item ${n}`, 'each', n, 'Shop']),
        ],
        sales: [
          plainHead,
          ...names.map((name) => ['2026-12-02', name.toUpperCase(), 1, 2, '']),
        ],
      }),
    );
    expect(matched.pending).toBe(false);
    expect(matched.preview.summary.products).toBe(10);
    expect(matched.preview.sales[0]).toMatchObject({
      productKey: 'sku:K0',
      sourceProductKey: 'name:EGGS',
    });
  });

  it('asks when stock products share the name, and never copies or guesses', async () => {
    const source = await read({
      stock: [
        stockHead,
        ['S', 'Shirt', 'each', 3, 'Shop'],
        ['M', 'Shirt', 'each', 4, 'Shop'],
      ],
      sales: [plainHead, ['2026-12-02', 'Shirt', 1, 20, '']],
    });
    const app = new App();
    const asked = app.match(source);
    expect(asked.pending).toBe(true);
    expect(asked.questions.products).toMatchObject([
      {
        id: 'sales:name:Shirt',
        reason: 'several',
        rows: [2],
        options: [{ code: 'S' }, { code: 'M' }],
      },
    ]);
    const answer = (value: string) =>
      app.match(source, { products: { 'sales:name:Shirt': value } });
    const linked = answer(asked.questions.products[0].options[1].value);
    expect(linked.pending).toBe(false);
    expect(linked.preview.sales[0].productKey).toBe('sku:M');
    expect(linked.preview.summary.products).toBe(2);
    expect(answer('new').preview.summary.products).toBe(3);
    const left = answer('skip');
    expect(left.preview.sales).toEqual([]);
    expect(left.preview.leftOut).toEqual([
      { sheet: 'sales', reason: 'skipped_product', from: 2, to: 2, count: 1 },
    ]);
    expect(answer('sku:unknown').pending).toBe(true);
  });

  it('asks when the units differ, also for one product name on both sheets', async () => {
    for (const code of ['K1', '']) {
      const source = await read({
        stock: [
          [code ? 'SKU' : 'Shelf', ...stockHead.slice(1)],
          [code || 'A', 'Eggs', 'dozen', 5, 'Shop'],
        ],
        sales: [plainHead, ['2026-12-02', 'Eggs', 1, 6, '']],
      });
      const app = new App();
      const { questions, pending } = app.match(source);
      expect(pending).toBe(true);
      expect(questions.products).toMatchObject([
        { reason: 'unit', unit: 'each', options: [{ unit: 'dozen' }] },
      ]);
      const [{ id, options }] = questions.products;
      expect(
        app.match(source, { products: { [id]: options[0].value } }).preview
          .summary.products,
      ).toBe(1);
      expect(
        app.match(source, { products: { [id]: 'new' } }).preview.summary
          .products,
      ).toBe(2);
    }
  });

  it('links a later sales workbook by name, and by code alone', async () => {
    const app = new App();
    app.apply(
      await read({
        stock: [
          stockHead,
          ['K1', 'Eggs', 'each', 5, 'Shop'],
          ['K2', 'Honey', 'each', 5, 'Shop'],
        ],
      }),
    );
    const byName = app.apply(
      await read({ sales: [plainHead, ['2026-12-02', 'Eggs', 1, 6, '']] }),
    );
    expect(byName.links).toMatchObject({ 'name:Eggs': { skuCode: 'K1' } });
    const byCode = app.apply(
      await read(
        {
          sales: [
            ['Date', 'SKU', 'Sold', 'Price'],
            ['2026-12-03', 'k2', 1, 9],
          ],
        },
        namesByCode(app.records, app.evidence),
      ),
    );
    expect(byCode.links).toMatchObject({ 'sku:k2': { product: 'Honey' } });
    expect(app.names).toEqual(['Eggs', 'Honey']);
  });

  it.each([
    ['Code', 'Code'],
    ['SKU', 'Code'],
    ['Code', 'SKU'],
    ['SKU', 'SKU'],
  ])('links the same codes across two workbooks matched as %s and %s', async (first, second) => {
    const app = new App();
    app.apply(
      await read({
        stock: [
          [first, ...stockHead.slice(1)],
          ['K1', 'Eggs', 'each', 5, 'Shop'],
        ],
      }),
    );
    app.apply(
      await read({
        sales: [
          ['Date', second, 'Item', 'Sold', 'Price'],
          ['2026-12-02', 'K1', 'Eggs', 1, 6],
        ],
      }),
    );
    expect(app.names).toEqual(['Eggs']);
  });

  it('asks before one code names two products', async () => {
    const app = new App();
    app.apply(
      await read({ stock: [stockHead, ['1', 'Eggs', 'each', 5, 'Shop']] }),
    );
    const other = await read({
      stock: [stockHead, ['1', 'Shirts', 'each', 5, 'Shop']],
    });
    const { questions, pending } = app.match(other);
    expect(pending).toBe(true);
    expect(questions.products).toMatchObject([
      { reason: 'name', product: 'Shirts', options: [{ product: 'Eggs' }] },
    ]);
    const all = app.match(other, { products: { '*': 'new' } });
    expect(all.pending).toBe(false);
    expect(all.preview.links).toBeUndefined();
  });

  it('does not offer to add stock in another unit to a product', async () => {
    const app = new App();
    app.apply(
      await read({ stock: [stockHead, ['K1', 'Eggs', 'dozen', 5, 'Shop']] }),
    );
    const other = await read({
      stock: [stockHead, ['K1', 'Eggs', 'each', 60, 'Shop']],
    });
    const { questions } = app.match(other);
    expect(questions.products[0].options).toMatchObject([
      { unit: 'dozen', otherUnit: true },
    ]);
    const [{ id, options }] = questions.products;
    expect(
      app.match(other, { products: { [id]: options[0].value } }).pending,
    ).toBe(true);
  });

  it('keeps sizes with their own codes apart without asking', async () => {
    const rows: Rows = [
      stockHead,
      ['S', 'Shirt', 'each', 3, 'Shop'],
      ['M', 'Shirt', 'each', 4, 'Shop'],
    ];
    const app = new App();
    app.apply(await read({ stock: rows }));
    expect(app.names).toEqual(['Shirt', 'Shirt']);
    const again = app.match(
      await read({ stock: [...rows, ['L', 'Shirt', 'each', 5, 'Shop']] }),
    );
    expect(again.pending).toBe(false);
    expect(Object.keys(again.preview.links ?? {})).toEqual(['sku:S', 'sku:M']);
  });

  it('leaves a simple review exactly as it was read', async () => {
    const source = await read({
      stock: [stockHead, ['K1', 'Eggs', 'each', 5, 'Shop']],
      sales: [
        ['Date', 'SKU', 'Item', 'Sold', 'Price'],
        ['2026-12-02', 'K1', 'Eggs', 1, 6],
      ],
    });
    expect(new App().match(source).preview).toEqual(source);
  });
});

describe('sales that look imported already', () => {
  const day = (month: number, date: number) =>
    `2026-${String(month).padStart(2, '0')}-${String(date).padStart(2, '0')}`;
  const month = (number: number): Rows => [
    plainHead,
    ...Array.from({ length: 20 }, (_, n) => [
      day(number, n + 1),
      n % 2 ? 'Eggs' : 'Honey',
      1 + (n % 3),
      6,
      'Cafe',
    ]),
  ];

  it('takes one month after another with no line IDs', async () => {
    const app = new App();
    app.apply(await read({ sales: month(10) }));
    const next = app.match(await read({ sales: month(11) }));
    expect(next.pending).toBe(false);
    expect(next.questions.repeats).toEqual([]);
    expect(next.preview.sales).toHaveLength(20);
  });

  it('holds only the rows that overlap, and leaves them out or adds them', async () => {
    const app = new App();
    const october = month(10);
    app.apply(await read({ sales: october }));
    const overlap = await read({
      sales: [plainHead, ...october.slice(-3), ...month(11).slice(1)],
    });
    const asked = app.match(overlap);
    expect(asked.pending).toBe(true);
    expect(asked.questions.repeats).toMatchObject(
      [2, 3, 4].map((row) => ({
        row,
        reason: 'same',
        filename: 'earlier.xlsx',
      })),
    );
    const left = app.match(overlap, { repeats: [] });
    expect(left.pending).toBe(false);
    expect(left.preview.summary).toMatchObject({ saleLines: 20 });
    expect(left.preview.leftOut).toMatchObject([
      { reason: 'already_imported', from: 2, to: 4, count: 3 },
    ]);
    const one = app.match(overlap, { repeats: [3] });
    expect(one.preview.sales.map(({ row }) => row)).toContain(3);
    expect(one.preview.summary.saleLines).toBe(21);
    expect(
      app.match(overlap, { repeats: 'all' }).preview.summary.saleLines,
    ).toBe(23);
  });

  it('counts equal sales instead of matching them all to one', async () => {
    const app = new App();
    const sale = ['2026-10-01', 'Eggs', 1, 6, ''];
    app.apply(await read({ sales: [plainHead, sale, sale] }));
    const { questions } = app.match(
      await read({ sales: [plainHead, sale, sale, sale] }),
    );
    expect(questions.repeats).toHaveLength(2);
  });

  const lineHead = ['Receipt', 'Line', 'Date', 'Item', 'Sold', 'Price'];
  const line = (
    receipt: string,
    id: number,
    date: string,
    item: string,
    price: number,
  ) => [receipt, id, date, item, 1, price];

  it('compares a line ID together with its receipt', async () => {
    const app = new App();
    app.apply(
      await read({
        sales: [
          lineHead,
          line('A1', 1, '2026-10-01', 'Eggs', 6),
          line('A1', 2, '2026-10-01', 'Honey', 9),
        ],
      }),
    );
    const other = app.match(
      await read({
        sales: [
          lineHead,
          line('B1', 1, '2026-11-01', 'Honey', 9),
          line('B1', 2, '2026-11-01', 'Eggs', 6),
          line('A1', 3, '2026-10-01', 'Jam', 4),
        ],
      }),
    );
    expect(other.questions.repeats).toEqual([]);
    const corrected = app.match(
      await read({
        sales: [lineHead, line('A1', 2, '2026-10-01', 'Honey', 8)],
      }),
    );
    expect(corrected.questions.repeats).toMatchObject([
      { row: 2, reason: 'changed', reference: 'A1' },
    ]);
  });

  it('holds a line whose receipt number was changed', async () => {
    const app = new App();
    app.apply(
      await read({
        sales: [lineHead, line('A1', 7, '2026-10-01', 'Eggs', 6)],
      }),
    );
    expect(
      app.match(
        await read({
          sales: [lineHead, line('A2', 7, '2026-10-03', 'Eggs', 6)],
        }),
      ).questions.repeats,
    ).toMatchObject([{ row: 2, reason: 'changed' }]);
  });

  it('holds more rows of an imported receipt, and a line pasted twice', async () => {
    const head = ['Receipt', 'Date', 'Item', 'Sold', 'Price'];
    const app = new App();
    app.apply(
      await read({ sales: [head, ['A1', '2026-10-01', 'Eggs', 1, 6]] }),
    );
    const { questions } = app.match(
      await read({
        sales: [
          head,
          ['A1', '2026-10-01', 'Eggs', 1, 7],
          ['A2', '2026-10-02', 'Eggs', 1, 6],
          ['A2', '2026-10-02', 'Eggs', 1, 6],
        ],
      }),
    );
    expect(questions.repeats.map(({ row, reason }) => [row, reason])).toEqual([
      [2, 'changed'],
      [4, 'in_file'],
    ]);
  });

  it('accepts sales with line IDs after an import without them', async () => {
    const app = new App();
    app.apply(await read({ sales: month(10) }));
    const { pending } = app.match(
      await read({
        sales: [lineHead, line('B1', 1, '2026-11-20', 'Tea', 3)],
      }),
    );
    expect(pending).toBe(false);
  });
});

describe('a new count of stock the app holds', () => {
  const count = (quantity: number, place = 'Shop'): Rows => [
    stockHead,
    ['K1', 'Eggs', 'each', quantity, place],
  ];

  it('shows the old and the new count, and stock held for orders', async () => {
    const app = new App();
    app.apply(await read({ stock: count(12) }));
    app.records.balances[0].allocated = 2;
    app.records.balances[0].available = 5;
    const { preview, pending, questions } = app.match(
      await read({ stock: count(9) }),
    );
    expect(pending).toBe(false);
    expect(preview.opening).toMatchObject([{ quantity: 9, onHand: 7 }]);
    expect(preview.summary.products - Object.keys(preview.links ?? {}).length)
      .toBe(0);
    expect(questions.problems).toEqual([]);
    expect(
      app.match(await read({ stock: count(1) })).questions.problems[0],
    ).toContain('2 are held for orders');
  });

  it('takes a second stock file without codes', async () => {
    const head = stockHead.slice(1);
    const app = new App();
    app.apply(await read({ stock: [head, ['Eggs', 'each', 5, 'Shop']] }));
    app.apply(
      await read({
        stock: [
          head,
          ['Eggs', 'each', 4, 'Shop'],
          ['Honey', 'each', 6, 'Shop'],
        ],
      }),
    );
    expect(app.names).toEqual(['Eggs', 'Honey']);
    expect(app.records.balances.map(({ available }) => available)).toEqual([
      4, 6,
    ]);
  });

  it('asks whether a new place name is another place', async () => {
    const app = new App();
    app.apply(await read({ stock: count(12) }));
    expect(
      app.match(await read({ stock: count(9, ' shop') })).preview.opening[0],
    ).toMatchObject({ location: 'Shop', onHand: 12 });
    const moved = await read({ stock: count(9, 'Main store') });
    const asked = app.match(moved);
    expect(asked.pending).toBe(true);
    expect(asked.questions.locations).toMatchObject([
      { name: 'Main store', products: ['Eggs'], options: [{ name: 'Shop' }] },
    ]);
    const [{ options }] = asked.questions.locations;
    expect(
      app.match(moved, { locations: { 'Main store': options[0].value } })
        .preview.opening[0],
    ).toMatchObject({ location: 'Shop', onHand: 12 });
    const separate = app.match(moved, { locations: { 'Main store': 'new' } });
    expect(separate.pending).toBe(false);
    expect(separate.preview.opening[0]).not.toHaveProperty('onHand');
  });

  it('refuses two counts of one product at one place, naming both rows', async () => {
    const { pending, questions } = new App().match(
      await read({
        stock: [
          stockHead.slice(1),
          ['Eggs', 'each', 5, 'Shop'],
          ['eggs', 'each', 6, 'shop'],
        ],
      }),
    );
    expect(pending).toBe(true);
    expect(questions.problems[0]).toContain('Rows 2 and 3');
  });
});
