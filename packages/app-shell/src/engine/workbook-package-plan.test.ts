// The mapping of sheets onto declared package operations, and the row rules
// the December import's faults taught (#6692; cases of #6493, #6494, #6495).
// Pure: workbooks are built in code and the operations are made up here.
import { readFileSync } from 'node:fs';
import {
  type Cell,
  createSheet,
  createWorkbook,
} from '@happyvertical/spreadsheets';
import { describe, expect, it } from 'vitest';
import {
  planWorkbookPackageImport,
  validateWorkbookPackageMapping,
  type WorkbookPackageMapping,
  type WorkbookPackageTable,
} from './workbook-package-plan.ts';
import type { PackageOperationInfo } from './worker-protocol.ts';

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
  formula: {
    text: formula,
    functions: ['SUM'],
    references: [
      {
        range: { start: { row: 2, col: 5 }, end: { row: 3, col: 5 } },
      },
    ],
  } as unknown as Cell['formula'],
});

function workbook(...sheets: [string, Rows][]) {
  return createWorkbook(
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
  );
}

const id = { type: 'string', minLength: 1, maxLength: 256 };
function operation(
  name: string,
  properties: Record<string, unknown>,
  required: string[],
  effect: PackageOperationInfo['effect'] = 'write',
): PackageOperationInfo {
  return {
    recipe: 'shop',
    name,
    tool: `shop_${name}`,
    description: `Do ${name}.`,
    permission: `shop.${name}`,
    effect,
    inputSchema: {
      type: 'object',
      properties,
      required,
      additionalProperties: false,
    },
  };
}
const OPERATIONS = [
  operation(
    'addThing',
    {
      operationId: id,
      name: { type: 'string', minLength: 1, maxLength: 120 },
      code: { type: 'string', maxLength: 80 },
      kind: { type: 'string', enum: ['counted', 'not_counted'] },
    },
    ['operationId', 'name'],
  ),
  operation(
    'addPlace',
    { operationId: id, name: { type: 'string', minLength: 1, maxLength: 80 } },
    ['operationId', 'name'],
  ),
  operation(
    'receive',
    {
      operationId: id,
      thingId: id,
      placeId: id,
      qty: { type: 'number' },
      lines: { type: 'array' },
    },
    ['operationId', 'thingId', 'placeId', 'qty'],
  ),
  operation(
    'recordSale',
    {
      operationId: id,
      soldOn: { type: 'string', maxLength: 64 },
      thingId: id,
      qty: { type: 'number' },
      each: { type: 'number' },
      buyer: { type: 'string', maxLength: 120 },
      receipt: { type: 'string', maxLength: 80 },
      line: { type: 'string', maxLength: 80 },
    },
    ['operationId', 'soldOn', 'thingId', 'qty'],
  ),
  operation('wipe', { operationId: id }, ['operationId'], 'destructive'),
  operation('look', { operationId: id }, [], 'read'),
  operation('setRate', { rate: { type: 'number' } }, ['rate']),
];

const stockHeadings = ['Code', 'Item', 'Unit', 'Price', 'Quantity'];
const stockRow = (n: number): Value[] => [`K${n}`, `Item ${n}`, 'jar', 2.5, n];
const stock: WorkbookPackageTable = {
  key: 'stock',
  sheet: 'Stock',
  headerRow: 1,
  columns: { code: 'Code', item: 'Item', qty: 'Quantity' },
  names: ['code', 'item'],
  count: 'qty',
  unique: ['code'],
  steps: [
    {
      key: 'thing',
      recipe: 'shop',
      operation: 'addThing',
      each: ['code'],
      input: { name: { column: 'item' }, code: { column: 'code' } },
    },
    {
      key: 'place',
      recipe: 'shop',
      operation: 'addPlace',
      each: [],
      input: { name: { value: 'Shop' } },
    },
    {
      key: 'opening',
      recipe: 'shop',
      operation: 'receive',
      unless: { column: 'qty', equals: 0 },
      input: {
        thingId: { step: 'thing', result: 'thingId' },
        placeId: { step: 'place', result: 'id' },
        qty: { column: 'qty' },
      },
    },
  ],
};
const salesHeadings = ['Date', 'Item', 'Qty sold', 'Price each', 'Buyer'];
const saleRow = (n: number): Value[] => [
  '2026-12-01',
  `Item ${n}`,
  n,
  2,
  `Buyer ${n}`,
];
const sales: WorkbookPackageTable = {
  key: 'sales',
  sheet: 'Sales',
  headerRow: 1,
  columns: {
    date: 'Date',
    item: 'Item',
    qty: 'Qty sold',
    each: 'Price each',
    buyer: 'Buyer',
  },
  names: ['item'],
  count: 'qty',
  steps: [
    {
      key: 'thing',
      recipe: 'shop',
      operation: 'addThing',
      each: ['item'],
      input: { name: { column: 'item' } },
    },
    {
      key: 'sale',
      recipe: 'shop',
      operation: 'recordSale',
      input: {
        soldOn: { column: 'date' },
        thingId: { step: 'thing', result: 'thingId' },
        qty: { column: 'qty' },
        each: { column: 'each' },
        buyer: { column: 'buyer' },
      },
    },
  ],
};
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);
const one = (table: WorkbookPackageTable): WorkbookPackageMapping => ({
  version: 1,
  tables: [table],
});
const plan = (
  book: ReturnType<typeof workbook>,
  mapping: WorkbookPackageMapping,
) => planWorkbookPackageImport(book, mapping, OPERATIONS);

const roles = [
  {
    role: 'stock',
    table: stock,
    headings: stockHeadings,
    row: stockRow,
    counted: 'Quantity',
    step: 'opening',
  },
  {
    role: 'past sales',
    table: sales,
    headings: salesHeadings,
    row: saleRow,
    counted: 'Qty sold',
    step: 'sale',
  },
] as const;

describe.each(roles)('rows below a blank row: $role', (fixture) => {
  const { table, headings, row, counted, step } = fixture;
  const read = (rows: Rows, patch: Partial<WorkbookPackageTable> = {}) => {
    const result = plan(
      workbook([table.sheet, rows]),
      one({ ...table, ...patch }),
    );
    const [reviewed] = result.review.tables;
    return {
      result,
      reviewed,
      rows: result.runs
        .filter((run) => run.step === step)
        .flatMap((run) => run.rows),
      leftOut: reviewed.leftOut.map(({ reason, from, to }) => [
        reason,
        from,
        to,
      ]),
    };
  };

  it('reads every row below an empty row', () => {
    const { reviewed, rows, leftOut } = read([
      headings,
      ...range(1, 10).map(row),
      [],
      ...range(11, 20).map(row),
    ]);
    expect(rows).toHaveLength(20);
    expect(reviewed.rows).toBe(20);
    expect(reviewed.total).toEqual({ heading: counted, sum: 210 });
    expect(leftOut).toEqual([]);
  });

  it('reads every row below a blank row that only has formatting', () => {
    const { reviewed } = read([
      headings,
      ...range(1, 10).map(row),
      headings.map(() => formatted),
      ...range(11, 20).map(row),
    ]);
    expect(reviewed.rows).toBe(20);
    expect(reviewed.total?.sum).toBe(210);
  });

  it('reads a sheet with a blank row right under its headings', () => {
    const { reviewed } = read([headings, [], ...range(1, 4).map(row)]);
    expect(reviewed.rows).toBe(4);
    expect(reviewed.total?.sum).toBe(10);
  });

  it('keeps a separate table out and names its rows', () => {
    const { reviewed } = read([
      headings,
      ...range(1, 3).map(row),
      [],
      ['Supplier', 'Contact', 'Notes', 'City', 'Phone'],
      ['Acme', 'Ann', 'Weekly', 'Calgary', 5551234],
      ['Best', 'Bob', 'Monthly', 'Edmonton', 5554321],
    ]);
    expect(reviewed.total?.sum).toBe(6);
    expect(reviewed.leftOut).toEqual([
      { sheet: table.sheet, reason: 'other_table', from: 6, to: 8, count: 3 },
    ]);
  });

  it('leaves out notes, section names, totals and repeated headings, and names them', () => {
    const section: Value[] = headings.map((_, index) =>
      index === 0 ? 'Preserves' : null,
    );
    const totals: Value[] = headings.map(() => null);
    totals[0] = 'Total';
    totals[headings.indexOf(counted)] = 10;
    const { reviewed, leftOut } = read([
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
    expect(reviewed.total?.sum).toBe(10);
    expect(leftOut).toEqual([
      ['heading', 2, 2],
      ['repeated_headings', 6, 6],
      ['total', 9, 9],
      ['note', 11, 11],
    ]);
    expect(reviewed.leftOut[0].text).toBe('Preserves');
  });

  it('names the worksheet and row of a row it cannot read', () => {
    const broken = row(5);
    broken[headings.indexOf('Item')] = null;
    expect(() =>
      read([headings, ...range(1, 3).map(row), [], row(4), broken]),
    ).toThrow(
      expect.objectContaining({
        code: 'rows',
        sheet: table.sheet,
        rows: [7],
        message: expect.stringContaining(`“${table.sheet}”, row 7`),
      }),
    );
  });

  it('stops at a last row typed below the blank row', () => {
    const rows = [headings, row(1), [], row(2), row(3)];
    const { reviewed } = read(rows, { lastRow: 4 });
    expect(reviewed.total?.sum).toBe(3);
    expect(reviewed.leftOut).toMatchObject([
      { reason: 'after_last_row', from: 5, to: 5 },
    ]);
    expect(() => read(rows, { lastRow: 9 })).toThrow('between 2 and 5');
  });
});

describe('table reading', () => {
  const read = (rows: Rows, table = stock) =>
    plan(workbook([table.sheet, rows]), one(table));
  const openings = (rows: Rows) =>
    read(rows)
      .runs.filter(({ step }) => step === 'opening')
      .map(({ input }) => input.qty);

  it('leaves out a subtotal formula in the counted column', () => {
    const result = read([
      stockHeadings,
      stockRow(1),
      stockRow(2),
      ['', 'Jars', '', null, sum(3, 'SUM(E2:E3)')],
      stockRow(3),
    ]);
    expect(result.review.tables[0]).toMatchObject({
      rows: 3,
      total: { sum: 6 },
      leftOut: [{ reason: 'total', from: 4 }],
    });
  });

  it('reads a thing that is called Total', () => {
    const result = read([
      stockHeadings,
      stockRow(1),
      ['K9', 'Total', 'jar', 4, 7],
    ]);
    expect(
      result.runs
        .filter(({ step }) => step === 'thing')
        .map(({ input }) => input.name),
    ).toEqual(['Item 1', 'Total']);
  });

  it('reads the sale of a thing called Total, with its date, price and buyer', () => {
    const result = plan(
      workbook([
        'Sales',
        [salesHeadings, saleRow(1), ['2026-12-02', 'Total', 3, 2, 'Ann']],
      ]),
      one(sales),
    );
    expect(result.review.tables[0]).toMatchObject({ rows: 2, leftOut: [] });
  });

  it('leaves out a total typed in with the unit repeated', () => {
    const result = read([
      stockHeadings,
      stockRow(1),
      stockRow(2),
      ['Total', null, 'jar', null, 3],
    ]);
    expect(result.review.tables[0]).toMatchObject({
      rows: 2,
      leftOut: [{ reason: 'total', from: 4, to: 4 }],
    });
  });

  it('reads on below a block of notes', () => {
    expect(
      openings([
        stockHeadings,
        stockRow(1),
        [],
        ['Counted by', 'Ann'],
        ['Checked by', 'Bob'],
        [],
        ...range(2, 3).map(stockRow),
      ]),
    ).toEqual([1, 2, 3]);
  });

  it('names a count typed as text below notes', () => {
    expect(() =>
      read([
        stockHeadings,
        stockRow(1),
        [],
        ['Counted by', 'Ann'],
        ['Checked by', 'Bob'],
        [],
        ['K2', 'Item 2', 'jar', '2.50', '2'],
        stockRow(3),
      ]),
    ).toThrow(/“Stock”, row 7: “Quantity” is typed as text/);
  });

  it('leaves a third table on the sheet out once, and reads the other two', () => {
    const result = plan(
      workbook([
        'Stock',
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
      ]),
      {
        version: 1,
        tables: [stock, { ...sales, sheet: 'Stock', headerRow: 6 }],
      },
    );
    expect(result.review.tables.map(({ rows }) => rows)).toEqual([3, 2]);
    expect(result.review.tables[1].leftOut).toEqual([
      { sheet: 'Stock', reason: 'other_table', from: 10, to: 12, count: 3 },
    ]);
  });

  it('finds its columns by their headings, wherever they stand', () => {
    const result = read([
      ['Quantity', 'Notes', 'Item', 'Code'],
      [4, 'dusty', 'Mug', 'M1'],
    ]);
    expect(result.runs.map(({ step, input }) => [step, input])).toEqual([
      ['thing', { name: 'Mug', code: 'M1' }],
      ['place', { name: 'Shop' }],
      [
        'opening',
        {
          thingId: { run: result.runs[0].id, result: 'thingId' },
          placeId: { run: result.runs[1].id, result: 'id' },
          qty: 4,
        },
      ],
    ]);
    expect(() =>
      read([
        ['Quantity', 'Item'],
        [4, 'Mug'],
      ]),
    ).toThrow('no column headed “Code” in row 1');
    expect(() =>
      read([
        ['Quantity', 'Item', 'Code', 'code'],
        [4, 'Mug', 'M1', 'x'],
      ]),
    ).toThrow('more than one column headed “Code”');
  });
});

describe('what one row asks for', () => {
  const read = (rows: Rows, table = stock) =>
    plan(workbook([table.sheet, rows]), one(table));

  it('makes one thing of rows that name it alike, and one place for the table', () => {
    const result = read([
      ['Code', 'Item', 'Quantity', 'Bin'],
      ['K1', 'Eggs', 5, 'a'],
      ['K2', 'Honey', 0, 'b'],
    ]);
    expect(result.review.tables[0].steps).toEqual([
      expect.objectContaining({ key: 'thing', runs: 2, skipped: 0 }),
      expect.objectContaining({ key: 'place', runs: 1, skipped: 0 }),
      // A count of nothing adds no stock.
      expect.objectContaining({
        key: 'opening',
        runs: 1,
        skipped: 1,
        description: 'Do receive.',
      }),
    ]);
    expect(result.runs.map(({ step }) => step)).toEqual([
      'thing',
      'thing',
      'place',
      'opening',
    ]);
  });

  it('refuses two rows that are the same thing at the same place, and names both', () => {
    expect(() =>
      read([
        stockHeadings,
        ['k1', 'Eggs', '', 1, 5],
        [' K1', 'Eggs', '', 1, 6],
      ]),
    ).toThrow(
      expect.objectContaining({
        rows: [2, 3],
        message: expect.stringMatching(/rows 2 and 3: both are “Code”/),
      }),
    );
  });

  it('refuses one code with two names, and names both rows', () => {
    const { unique: _unique, ...loose } = stock;
    expect(() =>
      read(
        [stockHeadings, ['K1', 'Eggs', '', 1, 5], ['K1', 'Milk', '', 1, 6]],
        loose,
      ),
    ).toThrow(
      expect.objectContaining({
        rows: [2, 3],
        message: expect.stringContaining('“Item” differs from row 2'),
      }),
    );
    // The same name in other letters is the same name.
    expect(
      read(
        [stockHeadings, ['K1', 'Eggs', '', 1, 5], ['k1', 'EGGS ', '', 1, 6]],
        loose,
      ).review.tables[0].steps[0].runs,
    ).toBe(1);
  });

  it('keeps one thing when two tables name it', () => {
    const byCode: WorkbookPackageTable = {
      ...sales,
      columns: { ...sales.columns, code: 'Code' },
      steps: [
        {
          ...sales.steps[0],
          each: ['code'],
          input: { name: { column: 'item' }, code: { column: 'code' } },
        },
        sales.steps[1],
      ],
    };
    const result = plan(
      workbook(
        ['Stock', [stockHeadings, stockRow(1)]],
        [
          'Sales',
          [
            [...salesHeadings, 'Code'],
            [...saleRow(1), 'k1'],
          ],
        ],
      ),
      { version: 1, tables: [stock, byCode] },
    );
    expect(result.runs.filter(({ step }) => step === 'thing')).toHaveLength(1);
    const [sale] = result.runs.filter(({ step }) => step === 'sale');
    expect(sale.input.thingId).toEqual({
      run: result.runs[0].id,
      result: 'thingId',
    });
  });

  it('refuses a value the operation does not take, by its row and heading', () => {
    expect(() =>
      read([stockHeadings, ['K1', 'x'.repeat(121), '', 1, 5]]),
    ).toThrow(/row 2: “Item” is longer than 120 characters/);
    expect(() => read([stockHeadings, [77, 'Eggs', '', 1, 5]])).not.toThrow();
    expect(read([stockHeadings, [77, 'Eggs', '', 1, 5]]).runs[0].input).toEqual(
      { name: 'Eggs', code: '77' },
    );
  });
});

describe('the same request again', () => {
  const ids = (rows: Rows, table: WorkbookPackageTable, step: string) =>
    plan(workbook([table.sheet, rows]), one(table))
      .runs.filter((run) => run.step === step)
      .map((run) => run.id);

  it('is the same request in another workbook, whatever rows surround it', () => {
    const first = ids(
      [stockHeadings, stockRow(1), stockRow(2)],
      stock,
      'thing',
    );
    const later = ids(
      [
        ['Item', 'Quantity', 'Code'],
        ['Item 2', 9, 'K2'],
        ['Item 3', 1, 'K3'],
      ],
      stock,
      'thing',
    );
    expect(later[0]).toBe(first[1]);
    expect(new Set([...first, ...later]).size).toBe(3);
  });

  it('gives the opening stock of one thing at one place one request, whatever it counts', () => {
    const [before] = ids([stockHeadings, stockRow(1)], stock, 'opening');
    const [after] = ids(
      [stockHeadings, ['K1', 'Item 1', 'jar', 2.5, 7]],
      stock,
      'opening',
    );
    expect(after).toBe(before);
  });

  it('takes a month of sales after another with no line numbers', () => {
    const october = ids(
      [salesHeadings, ...range(1, 20).map(saleRow)],
      sales,
      'sale',
    );
    const november = ids(
      [
        salesHeadings,
        ...range(1, 20).map((n) => ['2026-11-01', ...saleRow(n).slice(1)]),
      ],
      sales,
      'sale',
    );
    expect(new Set([...october, ...november]).size).toBe(40);
  });

  it('counts each earlier sale against one new row: two alike, then three', () => {
    const two = ids([salesHeadings, saleRow(1), saleRow(1)], sales, 'sale');
    const three = ids(
      [salesHeadings, saleRow(1), saleRow(1), saleRow(1)],
      sales,
      'sale',
    );
    expect(new Set(two).size).toBe(2);
    expect(three.slice(0, 2)).toEqual(two);
    expect(two).not.toContain(three[2]);
  });

  it('tells a line by its receipt: two receipts may number their lines alike', () => {
    const headings = ['Receipt', 'Line', 'Date', 'Item', 'Qty sold'];
    const byLine: WorkbookPackageTable = {
      ...sales,
      columns: {
        receipt: 'Receipt',
        line: 'Line',
        date: 'Date',
        item: 'Item',
        qty: 'Qty sold',
      },
      unique: ['receipt', 'line'],
      steps: [
        sales.steps[0],
        {
          ...sales.steps[1],
          input: {
            soldOn: { column: 'date' },
            thingId: { step: 'thing', result: 'thingId' },
            qty: { column: 'qty' },
            receipt: { column: 'receipt' },
            line: { column: 'line' },
          },
        },
      ],
    };
    const lines: Rows = [
      headings,
      ['A1', 1, '2026-12-01', 'Honey', 1],
      ['A1', 2, '2026-12-01', 'Honey', 2],
      ['B1', 1, '2026-12-01', 'Honey', 1],
      ['B1', 2, '2026-12-01', 'Honey', 2],
    ];
    expect(new Set(ids(lines, byLine, 'sale')).size).toBe(4);
    expect(() =>
      ids([...lines, ['A1', 2, '2026-12-02', 'Honey', 9]], byLine, 'sale'),
    ).toThrow(/rows 3 and 6/);
  });

  it('changes its fingerprint with anything it would ask for, and with nothing else', () => {
    const rows: Rows = [stockHeadings, stockRow(1), stockRow(2)];
    const print = (r: Rows) =>
      plan(workbook(['Stock', r]), one(stock)).fingerprint;
    expect(print(rows)).toBe(print([...rows, [], ['Counted by', 'Ann']]));
    expect(print(rows)).not.toBe(
      print([stockHeadings, stockRow(1), ['K2', 'Item 2', 'jar', 2.5, 3]]),
    );
  });
});

describe('a mapping', () => {
  const check = (patch: (table: WorkbookPackageTable) => unknown) =>
    validateWorkbookPackageMapping(
      { version: 1, tables: [patch(structuredClone(stock))] },
      OPERATIONS,
    );
  const step = (
    at: number,
    change: (s: WorkbookPackageTable['steps'][number]) => unknown,
  ) =>
    check((table) => {
      table.steps[at] = change(table.steps[at]) as never;
      return table;
    });

  it('is returned as its own copy', () => {
    const made = check((table) => table);
    expect(made).toEqual(one(stock));
    expect(made.tables[0]).not.toBe(stock);
  });

  it('may only name an operation the app offers the caller', () => {
    expect(() => step(0, (s) => ({ ...s, operation: 'addOther' }))).toThrow(
      'Table 1, step 1 is not offered by this app.',
    );
    expect(() =>
      validateWorkbookPackageMapping(one(stock), OPERATIONS.slice(1)),
    ).toThrow('is not offered by this app');
  });

  it('never fills an operation that reads, cannot be undone, or cannot be repeated safely', () => {
    for (const [name, words] of [
      ['look', 'not something a sheet can fill'],
      ['wipe', 'not something a sheet can fill'],
      ['setRate', 'cannot be repeated safely'],
    ])
      expect(() =>
        step(1, (s) => ({
          ...s,
          operation: name,
          input: name === 'setRate' ? { rate: { value: 1 } } : {},
        })),
      ).toThrow(words);
  });

  it('must bind what the operation needs, and nothing it does not take', () => {
    expect(() =>
      step(0, (s) => ({ ...s, input: { code: { column: 'code' } } })),
    ).toThrow('leaves out an input the operation needs: name');
    expect(() =>
      step(0, (s) => ({ ...s, input: { ...s.input, colour: { value: 'x' } } })),
    ).toThrow('binds an input the operation does not take: colour');
    expect(() =>
      step(0, (s) => ({
        ...s,
        input: { ...s.input, operationId: { value: 'mine' } },
      })),
    ).toThrow('the import sets operationId itself');
    expect(() =>
      step(2, (s) => ({ ...s, input: { ...s.input, lines: { value: 'x' } } })),
    ).toThrow('the input lines cannot be read from a sheet');
    expect(() =>
      step(0, (s) => ({ ...s, input: { ...s.input, kind: { value: 'big' } } })),
    ).toThrow('must be one of: counted, not_counted');
  });

  it('reads only its own columns and earlier steps', () => {
    expect(() =>
      step(0, (s) => ({ ...s, input: { name: { column: 'price' } } })),
    ).toThrow('reads a column the table does not have');
    expect(() =>
      step(0, (s) => ({
        ...s,
        input: { name: { step: 'opening', result: 'id' } },
      })),
    ).toThrow('reads a step that does not come before it');
    // One place cannot be made from the answer of each row's receipt.
    expect(() =>
      check((table) => {
        const [thing, place, opening] = table.steps;
        const { unless: _unless, ...everyRow } = opening;
        table.steps = [
          thing,
          place,
          everyRow,
          {
            ...place,
            key: 'again',
            input: { name: { step: 'opening', result: 'id' } },
          },
        ];
        return table;
      }),
    ).toThrow('cannot read a step that runs more often');
  });

  it('is closed: an unknown part is refused', () => {
    expect(() => check((table) => ({ ...table, where: 'x' }))).toThrow(
      'a part this import does not know: where',
    );
    expect(() =>
      validateWorkbookPackageMapping({ version: 2, tables: [stock] }, []),
    ).toThrow('version 1');
  });
});

describe('the import', () => {
  it('names no package, recipe or operation in its code', () => {
    for (const file of [
      'workbook-package-plan.ts',
      'workbook-package-apply.ts',
      'workbook-tables.ts',
    ]) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(source).not.toMatch(
        /@happyvertical\/smrt-(?!core|app-shell)|products\.|inventory\.|commerce\.|setupStockProduct|postReceipt|setupLocation|skuId|locationId/,
      );
    }
  });
});
