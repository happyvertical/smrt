import {
  type Cell,
  createSheet,
  createWorkbook,
  getSpreadsheets,
} from '@happyvertical/spreadsheets';
import { describe, expect, it } from 'vitest';
import {
  inspectNativeWorkbook,
  listNativeWorkbookBuyers,
  type NativeWorkbookMapping,
  previewNativeWorkbook,
} from '../host/workbook.js';
import { adviseWorkbook } from '../host/workbook-advisor.js';

type Value = string | number | null | Cell;
type Rows = Value[][];

function cell(value: Value): Cell | undefined {
  if (value === null) return undefined;
  if (typeof value === 'object') return value;
  return { value, type: typeof value === 'number' ? 'number' : 'text' };
}
/** A cell Excel keeps only for its formatting. */
const formatted: Cell = {
  value: null,
  type: 'empty',
  numberFormat: '#,##0.00',
};
const sum = (value: number, formula: string): Cell => ({
  value,
  type: 'number',
  formula: { text: formula } as Cell['formula'],
});

async function workbook(...sheets: [string, Rows][]) {
  return (await getSpreadsheets({ type: 'xlsx' })).write(
    createWorkbook(
      sheets.map(([name, rows]) => {
        const sheet = createSheet(name);
        rows.forEach((values, row) => {
          values.forEach((value, column) => {
            const entry = cell(value);
            if (entry) sheet.cells.set(row + 1, column + 1, entry);
          });
        });
        return sheet;
      }),
    ),
  );
}

const stockHeadings = ['Code', 'Item', 'Unit', 'Price', 'Quantity'];
const stockRow = (n: number): Value[] => [
  `K${n}`,
  `Item ${n}`,
  'jar',
  2.5,
  n,
];
const stock: NativeWorkbookMapping['stock'] = {
  sheet: 'Stock',
  headerRow: 1,
  sku: 1,
  product: 2,
  unit: { column: 3 },
  quantity: 5,
  location: { value: 'Shop' },
};
const salesHeadings = ['Date', 'Item', 'Qty sold', 'Price each', 'Buyer'];
const saleRow = (n: number): Value[] => [
  '2026-12-01',
  `Item ${n}`,
  n,
  2,
  `Buyer ${n}`,
];
const sales: NativeWorkbookMapping['sales'] = {
  sheet: 'Sales',
  headerRow: 1,
  date: 1,
  product: 2,
  quantity: 3,
  unitPrice: 4,
  counterparty: 5,
  unit: { value: 'jar' },
  currency: { value: 'CAD' },
  transaction: { mode: 'row' },
};
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

const roles = [
  {
    role: 'stock',
    sheet: 'Stock',
    headings: stockHeadings,
    row: stockRow,
    mapping: { stock },
    read: (preview: Awaited<ReturnType<typeof previewNativeWorkbook>>) =>
      preview.opening,
  },
  {
    role: 'past sales',
    sheet: 'Sales',
    headings: salesHeadings,
    row: saleRow,
    mapping: { sales },
    read: (preview: Awaited<ReturnType<typeof previewNativeWorkbook>>) =>
      preview.sales,
  },
] as const;

describe.each(roles)('rows below a blank row: $role', (fixture) => {
  const { sheet, headings, row, mapping, read } = fixture;
  const preview = async (rows: Rows, patch: object = {}) => {
    const [[role, base]] = Object.entries(mapping);
    return previewNativeWorkbook(
      await workbook([sheet, rows]),
      { [role]: { ...base, ...patch } },
      'source',
    );
  };
  const total = (rows: readonly { quantity: number }[]) =>
    rows.reduce((all, { quantity }) => all + quantity, 0);

  it('imports every row below an empty row', async () => {
    const result = await preview([
      headings,
      ...range(1, 10).map(row),
      [],
      ...range(11, 20).map(row),
    ]);
    expect(read(result)).toHaveLength(20);
    expect(total(read(result))).toBe(210);
    expect(result.leftOut).toBeUndefined();
  });

  it('imports every row below a blank row that has formatting', async () => {
    const bytes = await workbook([
      sheet,
      [
        headings,
        ...range(1, 10).map(row),
        headings.map(() => formatted),
        ...range(11, 20).map(row),
      ],
    ]);
    const saved = await (await getSpreadsheets({ type: 'xlsx' })).read(bytes);
    const kept = saved.sheets[0].cells.get(12, 1);
    expect(kept?.value ?? null).toBeNull();
    expect(kept?.numberFormat).toBe('#,##0.00');
    const result = await previewNativeWorkbook(bytes, mapping, 'source');
    expect(total(read(result))).toBe(210);
  });

  it('reads a sheet with a blank row right under its headings', async () => {
    const rows = [headings, [], ...range(1, 4).map(row)];
    const inspection = await inspectNativeWorkbook(await workbook([sheet, rows]));
    expect(
      inspection.sheets[0].regions.flatMap(({ headerRows }) => headerRows),
    ).toEqual([1]);
    expect(
      inspection.sheets[0].regions[0].columns.map(({ header }) => header),
    ).toEqual(headings);
    expect(total(read(await preview(rows)))).toBe(10);
  });

  it('keeps a separate table out and names its rows', async () => {
    const result = await preview([
      headings,
      ...range(1, 3).map(row),
      [],
      ['Supplier', 'Contact', 'Notes', 'City', 'Phone'],
      ['Acme', 'Ann', 'Weekly', 'Calgary', 5551234],
      ['Best', 'Bob', 'Monthly', 'Edmonton', 5554321],
    ]);
    expect(total(read(result))).toBe(6);
    expect(result.leftOut).toEqual([
      { sheet, reason: 'other_table', from: 6, to: 8, count: 3 },
    ]);
  });

  it('leaves out notes, section names, totals and repeated headings, and names them', async () => {
    const section: Value[] = headings.map((_, index) =>
      index === 0 ? 'Preserves' : null,
    );
    const totals: Value[] = headings.map(() => null);
    totals[0] = 'Total';
    totals[headings.indexOf(fixture.role === 'stock' ? 'Quantity' : 'Qty sold')] =
      10;
    const result = await preview([
      headings,
      section,
      ...range(1, 2).map(row),
      [],
      headings,
      ...range(3, 4).map(row),
      totals,
      [],
      ['Counted by', 'Ann'],
    ]);
    expect(total(read(result))).toBe(10);
    expect(
      result.leftOut?.map(({ reason, from, to }) => [reason, from, to]),
    ).toEqual([
      ['heading', 2, 2],
      ['repeated_headings', 6, 6],
      ['total', 9, 9],
      ['note', 11, 11],
    ]);
    expect(result.leftOut?.[0].text).toBe('Preserves');
  });

  it('names the worksheet and row of a row it cannot read', async () => {
    const broken = row(5);
    broken[headings.indexOf('Item')] = null;
    await expect(
      preview([headings, ...range(1, 3).map(row), [], row(4), broken]),
    ).rejects.toMatchObject({
      code: 'invalid_mapping',
      row: 7,
      message: expect.stringContaining(`${sheet}, row 7`),
    });
  });

  it('stops at a last row typed below the blank row', async () => {
    const rows = [headings, row(1), [], row(2), row(3)];
    const result = await preview(rows, { lastRow: 4 });
    expect(total(read(result))).toBe(3);
    expect(result.leftOut).toMatchObject([
      { reason: 'after_last_row', from: 5, to: 5 },
    ]);
    await expect(preview(rows, { lastRow: 9 })).rejects.toThrow(
      'between 2 and 5',
    );
  });
});

describe('table reading', () => {
  it('leaves out a subtotal formula in the quantity column', async () => {
    const preview = await previewNativeWorkbook(
      await workbook([
        'Stock',
        [
          stockHeadings,
          stockRow(1),
          stockRow(2),
          ['', 'Jars', '', null, sum(3, 'SUM(E2:E3)')],
          stockRow(3),
        ],
      ]),
      { stock },
      'source',
    );
    expect(preview.opening.map(({ quantity }) => quantity)).toEqual([1, 2, 3]);
    expect(preview.leftOut).toMatchObject([{ reason: 'total', from: 4 }]);
  });

  it('imports a product that is called Total', async () => {
    const preview = await previewNativeWorkbook(
      await workbook([
        'Stock',
        [stockHeadings, stockRow(1), ['K9', 'Total', 'jar', 4, 7]],
      ]),
      { stock },
      'source',
    );
    expect(preview.opening.map(({ product }) => product)).toEqual([
      'Item 1',
      'Total',
    ]);
  });

  it('does not ask about the heading row of an ordinary sheet', async () => {
    const inspection = await inspectNativeWorkbook(
      await workbook(['Stock', [stockHeadings, ...range(1, 4).map(stockRow)]]),
    );
    expect(inspection.sheets[0].regions[0].headerRows).toEqual([1]);
    const models = ['products.simple', 'inventory.stock', 'commerce.market-stock'];
    const advice = adviseWorkbook(inspection, {
      recipes: models.map((id) => ({
        id,
        label: id,
        models: [`x:${id}`],
        nav: [],
        requires: [],
      })),
      models: models.map((id) => ({ id: `x:${id}`, name: id, packageId: 'x' })),
    });
    expect(advice.uncertainties.join(' ')).not.toContain('heading row');
  });

  it('lists buyers below a blank row', async () => {
    const bytes = await workbook([
      'Sales',
      [salesHeadings, saleRow(1), [], saleRow(2)],
    ]);
    expect(
      await listNativeWorkbookBuyers(bytes, {
        sheet: 'Sales',
        headerRow: 1,
        column: 5,
      }),
    ).toEqual(['Buyer 1', 'Buyer 2']);
  });

  it('lets each receipt number its own lines and repeat a product', async () => {
    const headings = ['Receipt', 'Line', 'Date', 'Item', 'Qty', 'Price'];
    const mapping = {
      sales: {
        sheet: 'Sales',
        headerRow: 1,
        transaction: { column: 1 },
        rowKey: 2,
        date: 3,
        product: 4,
        quantity: 5,
        unitPrice: 6,
        unit: { value: 'jar' },
        currency: { value: 'CAD' },
      },
    };
    const lines: Rows = [
      headings,
      ['R1', 1, '2026-12-01', 'Honey', 1, 5],
      ['R1', 2, '2026-12-01', 'Honey', 2, 5],
      ['R2', 1, '2026-12-01', 'Honey', 1, 5],
    ];
    const bytes = await workbook(['Sales', lines]);
    const withLines = await previewNativeWorkbook(bytes, mapping, 'source');
    expect(new Set(withLines.sales.map((row) => row.sourceRowId)).size).toBe(3);
    const { rowKey: _line, ...withoutLine } = mapping.sales;
    const plain = await previewNativeWorkbook(
      bytes,
      { sales: withoutLine },
      'source',
    );
    expect(new Set(plain.sales.map((row) => row.sourceRowId)).size).toBe(3);
    expect(plain.summary).toMatchObject({ saleLines: 3, saleTransactions: 2 });
  });
});

describe('rows that are counted once and named truthfully', () => {
  const read = async (rows: Rows, mapping: NativeWorkbookMapping) =>
    previewNativeWorkbook(await workbook(['Stock', rows]), mapping, 'source');

  it('does not list rows of the other table as left out, or a row twice', async () => {
    const result = await read(
      [
        stockHeadings,
        ...range(1, 3).map(stockRow),
        [],
        salesHeadings,
        ...range(1, 2).map(saleRow),
        [],
        ['Supplier', 'Contact', 'City'],
        ['Acme', 'Ann', 'Leduc'],
        ['Bolt', 'Bob', 'Devon'],
      ],
      { stock, sales: { ...sales, sheet: 'Stock', headerRow: 6 } },
    );
    expect(result.summary).toMatchObject({ openingRows: 3, saleLines: 2 });
    expect(result.leftOut).toEqual([
      { sheet: 'Stock', reason: 'other_table', from: 10, to: 12, count: 3 },
    ]);
  });

  it('reads on below a block of notes', async () => {
    const result = await read(
      [
        stockHeadings,
        stockRow(1),
        [],
        ['Counted by', 'Ann'],
        ['Checked by', 'Bob'],
        [],
        ...range(2, 3).map(stockRow),
      ],
      { stock },
    );
    expect(result.opening.map(({ quantity }) => quantity)).toEqual([1, 2, 3]);
    expect(result.leftOut).toMatchObject([{ from: 4, to: 5 }]);
  });

  it.each([
    ['a blank code', [null, 'Item 2', 'jar', 2.5, 2]],
    ['a section name', ['Bakery']],
  ])('reads on below notes from %s', async (_name, next) => {
    const result = await read(
      [
        stockHeadings,
        stockRow(1),
        [],
        ['Counted by', 'Ann'],
        ['Checked by', 'Bob'],
        [],
        next as Value[],
        stockRow(3),
      ],
      { stock },
    );
    expect(result.opening.at(-1)).toMatchObject({ row: 8, quantity: 3 });
    expect(result.opening).toHaveLength(next.length > 1 ? 3 : 2);
  });

  it('names a count typed as text below notes', async () => {
    await expect(
      read(
        [
          stockHeadings,
          stockRow(1),
          [],
          ['Counted by', 'Ann'],
          ['Checked by', 'Bob'],
          [],
          ['K2', 'Item 2', 'jar', '2.50', '2'],
          stockRow(3),
        ],
        { stock },
      ),
    ).rejects.toThrow('Stock, row 7');
  });

  it('imports a sale of a product named Total', async () => {
    const result = await previewNativeWorkbook(
      await workbook([
        'Sales',
        [
          salesHeadings,
          ['2026-12-01', 'Item 1', 1, 2, 'Buyer 1'],
          ['2026-12-01', 'Total', 1, 5, 'Buyer 1'],
        ],
      ]),
      { sales },
      'source',
    );
    expect(result.summary).toMatchObject({
      saleLines: 2,
      salesTotalsMinor: { CAD: 700 },
    });
  });

  it.each([1, 3])(
    'names a count typed as text below a blank row (%i rows)',
    async (count) => {
      const [first, ...rest] = range(2, count + 1).map(stockRow);
      const typed = [...first.slice(0, 3), '2.50', '2'];
      await expect(
        read([stockHeadings, stockRow(1), [], typed, ...rest], { stock }),
      ).rejects.toThrow('Stock, row 4');
    },
  );

  const day = (date: string): Cell => ({ value: new Date(date), type: 'date' });
  const { counterparty: _buyer, ...plainSales } = sales;

  it('imports a dated sale of a product named Total', async () => {
    const result = await previewNativeWorkbook(
      await workbook([
        'Sales',
        [
          salesHeadings.slice(0, 4),
          [day('2026-12-01'), 'Item 1', 1, 2],
          [day('2026-12-02'), 'Total', 1, 5],
          [null, 'Total', 2, null],
        ],
      ]),
      { sales: plainSales },
      'source',
    );
    expect(result.summary).toMatchObject({
      saleLines: 2,
      salesTotalsMinor: { CAD: 700 },
    });
    expect(result.leftOut).toMatchObject([{ reason: 'total', from: 4 }]);
  });

  it.each([
    ['a price of its own', 5, 2],
    ['the sum of the column', 6, 1],
    ['no price', null, 1],
  ])('reads a stock row named Total with %s', async (_name, price, rows) => {
    const result = await read(
      [
        ['Item', 'Quantity', 'Price'],
        ...(rows === 1 ? [['Item 0', 1, 4]] : []),
        ['Item 1', 1, 2],
        ['Total', rows === 1 ? 2 : 1, price],
      ],
      {
        stock: {
          sheet: 'Stock',
          headerRow: 1,
          product: 1,
          unit: { value: 'jar' },
          quantity: 2,
          location: { value: 'Shop' },
        },
      },
    );
    expect(result.opening.map(({ product }) => product)).toEqual(
      rows === 1 ? ['Item 0', 'Item 1'] : ['Item 1', 'Total'],
    );
  });

  it('compares a whole Total row with one sum, since the subtotal or overall', async () => {
    const counts = async (total: Value[]) =>
      (
        await read(
          [
            ['Item', 'Quantity', 'Price'],
            ['Item 1', 1, 5],
            ['Subtotal', 1, 5],
            ['Item 2', 1, 2],
            total,
          ],
          {
            stock: {
              sheet: 'Stock',
              headerRow: 1,
              product: 1,
              unit: { value: 'jar' },
              quantity: 2,
              location: { value: 'Shop' },
            },
          },
        )
      ).opening.map(({ quantity }) => quantity);
    expect(await counts(['Total', 2, 2])).toEqual([1, 1, 2]);
    expect(await counts(['Total', 2, 7])).toEqual([1, 1]);
    expect(await counts(['Total', 1, 2])).toEqual([1, 1]);
  });

  it('leaves out a typed total that repeats the unit', async () => {
    const result = await read(
      [
        stockHeadings,
        ...range(1, 3).map(stockRow),
        [null, 'Total', 'jar', null, 6],
      ],
      { stock },
    );
    expect(result.summary.openingRows).toBe(3);
    expect(result.leftOut).toMatchObject([{ reason: 'total', from: 5 }]);
  });
});
