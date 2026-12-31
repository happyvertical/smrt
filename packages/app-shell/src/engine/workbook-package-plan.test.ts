// The mapping of sheets onto declared package operations, and the row rules
// the December import's faults taught (#6692; cases of #6493, #6494, #6495).
// Pure: workbooks are built in code and the operations are made up here.
import { readFileSync } from 'node:fs';
import {
  type Cell,
  createSheet,
  createWorkbook,
  parseFormula,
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
  formula: parseFormula(formula),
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
      figures: ['name'],
    },
    {
      key: 'place',
      recipe: 'shop',
      operation: 'addPlace',
      each: [],
      input: { name: { value: 'Shop' } },
      identity: ['name'],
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
      figures: ['qty'],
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

  it('refuses a table of something else typed below, until the person ends the table', () => {
    const rows = [
      headings,
      ...range(1, 3).map(row),
      [],
      ['Supplier', 'Contact', 'Notes', 'City', 'Phone'],
      ['Acme', 'Ann', 'Weekly', 'Calgary', 5551234],
      ['Best', 'Bob', 'Monthly', 'Edmonton', 5554321],
    ];
    // Never a guess that rows are not data: the first of them is refused.
    expect(() => read(rows)).toThrow(
      expect.objectContaining({ code: 'rows', rows: [6] }),
    );
    const { reviewed } = read(rows, { lastRow: 4 });
    expect(reviewed.total?.sum).toBe(6);
    expect(reviewed.leftOut).toEqual([
      {
        sheet: table.sheet,
        reason: 'after_last_row',
        from: 6,
        to: 8,
        count: 3,
      },
    ]);
  });

  it('leaves out totals and repeated headings, and the rows the person names, and says which', () => {
    const section: Value[] = headings.map((_, index) =>
      index === 0 ? 'Preserves' : null,
    );
    const totals: Value[] = headings.map(() => null);
    totals[0] = 'Total';
    // A total is one a formula adds up; a typed figure could be a row.
    const at = 'ABCDE'[headings.indexOf(counted)];
    totals[headings.indexOf(counted)] = sum(10, `SUM(${at}2:${at}8)`);
    const rows = [
      headings,
      section,
      ...range(1, 2).map(row),
      [],
      headings,
      ...range(3, 4).map(row),
      totals,
      [],
      ['Counted by', 'Ann'],
    ];
    // A section name and a note stand in the table's columns: refused by
    // their row until the person says they are not rows.
    expect(() => read(rows)).toThrow(
      expect.objectContaining({ code: 'rows', rows: [2] }),
    );
    expect(() => read(rows, { leaveOut: [2] })).toThrow(
      expect.objectContaining({ code: 'rows', rows: [11] }),
    );
    const { reviewed, leftOut } = read(rows, { leaveOut: [2, 11] });
    expect(reviewed.total?.sum).toBe(10);
    expect(leftOut).toEqual([
      ['named', 2, 2],
      ['repeated_headings', 6, 6],
      ['total', 9, 9],
      ['named', 11, 11],
    ]);
    expect(reviewed.leftOut[0].text).toBe('Preserves');
  });

  it('refuses a row below a blank row that it cannot read, never leaves it out', () => {
    const at = headings.indexOf(counted);
    for (const value of ['ten', null]) {
      const broken = row(4);
      broken[at] = value;
      expect(() =>
        read([headings, ...range(1, 3).map(row), [], broken]),
      ).toThrow(
        expect.objectContaining({
          code: 'rows',
          rows: [6],
          message: expect.stringContaining(`“${counted}”`),
        }),
      );
    }
  });

  it('refuses a total that does not add up the rows above it', () => {
    const totals: Value[] = headings.map(() => null);
    totals[headings.indexOf('Item')] = 'Total';
    totals[headings.indexOf(counted)] = 99;
    expect(() => read([headings, ...range(1, 4).map(row), totals])).toThrow(
      /row 6: this may be a total of the rows above it or a row of its own, and the import does not guess \(it says 99; the rows above it add up to 10\)/,
    );
    // A formula that adds up the rows above and does not agree with them.
    const at = 'ABCDE'[headings.indexOf(counted)];
    totals[headings.indexOf(counted)] = sum(99, `SUM(${at}2:${at}5)`);
    expect(() => read([headings, ...range(1, 4).map(row), totals])).toThrow(
      expect.objectContaining({ code: 'rows', rows: [6] }),
    );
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

  it('refuses a row called Total that nothing else names, whatever else it says', () => {
    // It may be a sale of a thing of that name: the person says which.
    for (const rows of [
      [saleRow(1), ['2026-12-02', 'Total', 3, 2, 'Ann']],
      [saleRow(1), ['2026-12-02', 'Grand total', 1, 2, null]],
    ] as Rows[])
      expect(() =>
        plan(workbook(['Sales', [salesHeadings, ...rows]]), one(sales)),
      ).toThrow(expect.objectContaining({ code: 'rows', rows: [3] }));
  });

  it('refuses two tables that read the same rows', () => {
    expect(() =>
      plan(workbook(['Stock', [stockHeadings, stockRow(1)]]), {
        version: 1,
        tables: [stock, { ...stock, key: 'again' }],
      }),
    ).toThrow(/Two tables read the rows under row 1 of “Stock”/);
  });

  it('takes one thing at two places named by a column of one table', () => {
    const placed: WorkbookPackageTable = {
      ...stock,
      columns: { ...stock.columns, place: 'Place' },
      unique: ['code', 'place'],
      steps: stock.steps.map((step) =>
        step.key === 'place'
          ? {
              ...step,
              each: ['place'],
              input: { name: { column: 'place' } },
              identity: [],
            }
          : step,
      ),
    };
    const result = plan(
      workbook([
        'Stock',
        [
          [...stockHeadings, 'Place'],
          [...stockRow(1), 'Shop'],
          [...stockRow(1), 'Van'],
        ],
      ]),
      one(placed),
    );
    const openings = result.runs.filter(({ step }) => step === 'opening');
    expect(openings).toHaveLength(2);
    expect(openings[0].id).not.toBe(openings[1].id);
    expect(result.runs.filter(({ step }) => step === 'thing')).toHaveLength(1);
  });

  it('leaves out a total typed in with the unit repeated', () => {
    const result = read([
      stockHeadings,
      stockRow(1),
      stockRow(2),
      ['Total', null, 'jar', null, sum(3, 'SUM(E2:E3)')],
    ]);
    expect(result.review.tables[0]).toMatchObject({
      rows: 2,
      leftOut: [{ reason: 'total', from: 4, to: 4 }],
    });
  });

  it('reads on below notes the person named, and refuses them unnamed', () => {
    const rows = [
      stockHeadings,
      stockRow(1),
      [],
      ['Counted by', 'Ann'],
      ['Checked by', 'Bob'],
      [],
      ...range(2, 3).map(stockRow),
    ];
    expect(() => read(rows)).toThrow(/“Stock”, row 4: “Quantity” is empty/);
    expect(
      read(rows, { ...stock, leaveOut: [4, 5] })
        .runs.filter(({ step }) => step === 'opening')
        .map(({ input }) => input.qty),
    ).toEqual([1, 2, 3]);
  });

  it('leaves out a note that stands beside the table, and says so', () => {
    const result = read([
      stockHeadings,
      stockRow(1),
      [null, null, 'checked', null, null],
      stockRow(2),
    ]);
    expect(result.review.tables[0]).toMatchObject({
      rows: 2,
      leftOut: [{ reason: 'note', from: 3, to: 3, text: 'checked' }],
    });
  });

  it('reads every row of a table of names only, below blank rows too', () => {
    const things: WorkbookPackageTable = {
      key: 'things',
      sheet: 'Things',
      headerRow: 1,
      columns: { code: 'Code', item: 'Item' },
      names: ['code', 'item'],
      steps: [
        {
          key: 'thing',
          recipe: 'shop',
          operation: 'addThing',
          each: ['code'],
          input: { name: { column: 'item' }, code: { column: 'code' } },
          figures: ['name'],
        },
      ],
    };
    const names = (rows: Rows, table = things) =>
      read(rows, table).runs.map(({ input }) => input.name);
    expect(
      names([
        ['Code', 'Item'],
        ['M1', 'Mug'],
        [],
        ['B1', 'Bowl'],
        ['J1', 'Jug'],
        [],
        // A thing called Total, with a number for a code.
        [101, 'Total'],
      ]),
    ).toEqual(['Mug', 'Bowl', 'Jug', 'Total']);
    // One column.
    expect(
      names([['Item'], ['Shop'], [], ['Warehouse']], {
        ...things,
        columns: { item: 'Item' },
        names: ['item'],
        steps: [
          {
            key: 'thing',
            recipe: 'shop',
            operation: 'addThing',
            each: ['item'],
            input: { name: { column: 'item' } },
          },
        ],
      }),
    ).toEqual(['Shop', 'Warehouse']);
  });

  it('keeps the zeros a code is shown with, and refuses a number shown another way', () => {
    const shown = (numberFormat: string): Cell => ({
      value: 123,
      type: 'number',
      numberFormat,
    });
    const codes = (code: Cell) =>
      read([stockHeadings, [code, 'Eggs', 'jar', 1, 5]])
        .runs.filter(({ step }) => step === 'thing')
        .map(({ input }) => input.code);
    expect(codes(shown('000000'))).toEqual(['000123']);
    expect(codes(shown('General'))).toEqual(['123']);
    expect(() =>
      codes({ value: -12, type: 'number', numberFormat: '000000' }),
    ).toThrow(/row 2: “Code” is a number shown as “000000”/);
    expect(() => codes(shown('#,##0.00'))).toThrow(
      /row 2: “Code” is a number shown as “#,##0.00”/,
    );
  });

  it('names a count typed as text below notes', () => {
    expect(() =>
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
        { ...stock, leaveOut: [4, 5] },
      ),
    ).toThrow(/“Stock”, row 7: “Quantity” is typed as text/);
  });

  it('reads two tables of one worksheet apart, and a third only when it is ended above', () => {
    const rows: Rows = [
      stockHeadings,
      ...range(1, 3).map(stockRow),
      [],
      salesHeadings,
      ...range(1, 2).map(saleRow),
      [],
      ['Supplier', 'Contact', 'City'],
      ['Acme', 'Ann', 'Leduc'],
      ['Bolt', 'Bob', 'Devon'],
    ];
    const both = (lastRow?: number): WorkbookPackageMapping => ({
      version: 1,
      tables: [
        stock,
        {
          ...sales,
          sheet: 'Stock',
          headerRow: 6,
          ...(lastRow ? { lastRow } : {}),
        },
      ],
    });
    expect(() => plan(workbook(['Stock', rows]), both())).toThrow(
      expect.objectContaining({ rows: [10] }),
    );
    const result = plan(workbook(['Stock', rows]), both(8));
    expect(result.review.tables.map(({ rows: read }) => read)).toEqual([3, 2]);
    // The upper table stops at the lower one's headings.
    expect(result.review.tables[0].leftOut).toEqual([
      { sheet: 'Stock', reason: 'other_table', from: 6, to: 12, count: 6 },
    ]);
    expect(result.review.tables[1].leftOut).toEqual([
      { sheet: 'Stock', reason: 'after_last_row', from: 10, to: 12, count: 3 },
    ]);
    // An upper table may not be ended below the lower one's headings.
    expect(() =>
      plan(workbook(['Stock', rows]), {
        version: 1,
        tables: [
          { ...stock, lastRow: 7 },
          { ...sales, sheet: 'Stock', headerRow: 6, lastRow: 8 },
        ],
      }),
    ).toThrow(/ends below the headings of another table/);
  });

  it('reads two tables with the same headings on one worksheet once each', () => {
    const at = (name: string, key: string, headerRow: number) => ({
      ...stock,
      key,
      headerRow,
      steps: stock.steps.map((step) =>
        step.key === 'place'
          ? { ...step, input: { name: { value: name } } }
          : step,
      ),
    });
    const result = plan(
      workbook([
        'Stock',
        [
          stockHeadings,
          stockRow(1),
          stockRow(2),
          [],
          stockHeadings,
          stockRow(1),
        ],
      ]),
      { version: 1, tables: [at('Shop', 'shop', 1), at('Van', 'van', 5)] },
    );
    expect(result.review.tables.map(({ rows }) => rows)).toEqual([2, 1]);
    const openings = result.runs.filter(({ step }) => step === 'opening');
    expect(openings.map(({ rows }) => rows)).toEqual([[2], [3], [6]]);
    // One thing, at two places: two requests that are not each other's.
    expect(new Set(openings.map(({ id }) => id)).size).toBe(3);
    expect(result.runs.filter(({ step }) => step === 'thing')).toHaveLength(2);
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
        ['K1', 'Eggs', '', 1, 5],
        [' K1', 'Eggs', '', 1, 6],
      ]),
    ).toThrow(
      expect.objectContaining({
        rows: [2, 3],
        message: expect.stringMatching(
          /rows 2 and 3: this asks again for what row 2 asks: the same “Code”/,
        ),
      }),
    );
  });

  it('refuses one code with two names, and names both rows', () => {
    // Without `unique` a row is all it says, and nothing of it is a figure.
    const { unique: _unique, ...rest } = stock;
    const loose: WorkbookPackageTable = {
      ...rest,
      steps: rest.steps.map(({ figures, ...step }) =>
        step.each && figures ? { ...step, figures } : step,
      ),
    };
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
    // Spaces around a name are not part of it.
    expect(
      read(
        [stockHeadings, ['K1', 'Eggs', '', 1, 5], [' K1', 'Eggs ', '', 1, 6]],
        loose,
      ).review.tables[0].steps[0].runs,
    ).toBe(1);
    // Two spellings of one code are never taken as one thing, and never
    // asked for as two: the rows are refused until they agree.
    expect(() =>
      read(
        [stockHeadings, ['K1', 'Eggs', '', 1, 5], ['k1', 'Eggs', '', 1, 6]],
        loose,
      ),
    ).toThrow(
      expect.objectContaining({
        rows: [2, 3],
        message: expect.stringContaining(
          '“Code” is spelled another way in row 2',
        ),
      }),
    );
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
          figures: ['name'],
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
            [...saleRow(1), ' K1'],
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
          identity: ['soldOn'],
          figures: ['qty'],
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
      ids([...lines, ['A1', 2, '2026-12-01', 'Honey', 9]], byLine, 'sale'),
    ).toThrow(/rows 3 and 6/);
  });

  it('tells the stock of one thing at one place from its stock at another', () => {
    const at = (name: string, key = 'stock'): WorkbookPackageTable => ({
      ...stock,
      key,
      sheet: name,
      steps: stock.steps.map((step) =>
        step.key === 'place'
          ? { ...step, input: { name: { value: name } } }
          : step,
      ),
    });
    const rows: Rows = [stockHeadings, stockRow(1)];
    const opening = (
      book: ReturnType<typeof workbook>,
      tables: WorkbookPackageTable[],
      sheet: string,
    ) =>
      plan(book, { version: 1, tables }).runs.find(
        (run) => run.step === 'opening' && run.sheet === sheet,
      )?.id;
    // In two workbooks: not the same request.
    const shop = opening(workbook(['Shop', rows]), [at('Shop')], 'Shop');
    const van = opening(workbook(['Van', rows]), [at('Van')], 'Van');
    expect(shop).not.toBe(van);
    // In one workbook, whatever other tables stand before it: the same.
    const book = workbook(['Yard', rows], ['Van', rows], ['Shop', rows]);
    const all = [at('Yard', 'yard'), at('Van', 'van'), at('Shop', 'shop')];
    expect(opening(book, all, 'Shop')).toBe(shop);
    expect(opening(book, all, 'Van')).toBe(van);
    // Whatever it counts this time.
    expect(
      opening(
        workbook(['Shop', [stockHeadings, ['K1', 'Item 1', 'jar', 2.5, 40]]]),
        [at('Shop')],
        'Shop',
      ),
    ).toBe(shop);
    // Twice at one place, from two tables, is asked once or refused.
    expect(() =>
      plan(workbook(['Shop', rows], ['Again', rows]), {
        version: 1,
        tables: [at('Shop'), { ...at('Shop', 'again'), sheet: 'Again' }],
      }),
    ).toThrow(/“Again”, row 2: this asks again for what “Shop” row 2 asks/);
  });

  it('refuses one place for the whole table that its rows name two ways', () => {
    const placed: WorkbookPackageTable = {
      ...stock,
      columns: { ...stock.columns, place: 'Place' },
      steps: stock.steps.map((step) =>
        step.key === 'place'
          ? { ...step, input: { name: { column: 'place' } } }
          : step,
      ),
    };
    const headings = [...stockHeadings, 'Place'];
    const result = plan(
      workbook([
        'Stock',
        [headings, [...stockRow(1), 'Shop'], [...stockRow(2), 'Shop']],
      ]),
      one(placed),
    );
    expect(result.runs.filter(({ step }) => step === 'place')).toHaveLength(1);
    expect(() =>
      plan(
        workbook([
          'Stock',
          [headings, [...stockRow(1), 'Shop'], [...stockRow(2), 'Van']],
        ]),
        one(placed),
      ),
    ).toThrow(/rows 2 and 3: “Place” differs from row 2/);
  });

  it('asks nothing of a row for a step whose earlier step did not run for it', () => {
    const labelled: WorkbookPackageTable = {
      ...sales,
      columns: { ...sales.columns, receipt: 'Receipt' },
      steps: [
        sales.steps[0],
        { ...sales.steps[1], unless: { column: 'qty', equals: 0 } },
        {
          key: 'again',
          recipe: 'shop',
          operation: 'recordSale',
          input: {
            soldOn: { column: 'receipt' },
            thingId: { step: 'sale', result: 'thingId' },
            qty: { column: 'qty' },
          },
        },
      ],
    };
    // Nothing sold: the sale is skipped, and so is the step that reads it,
    // though the row has no receipt.
    const result = plan(
      workbook([
        'Sales',
        [
          [...salesHeadings, 'Receipt'],
          ['2026-12-01', 'Item 1', 0, 2, 'Ann', null],
          ['2026-12-01', 'Item 2', 2, 2, 'Bob', 'R1'],
        ],
      ]),
      one(labelled),
    );
    expect(
      result.review.tables[0].steps.map(({ runs, skipped }) => [runs, skipped]),
    ).toEqual([
      [2, 0],
      [1, 1],
      [1, 1],
    ]);
  });

  it('changes its fingerprint with anything it would ask for, and with nothing else', () => {
    const rows: Rows = [stockHeadings, stockRow(1), stockRow(2)];
    const print = (r: Rows, patch: Partial<WorkbookPackageTable> = {}) =>
      plan(workbook(['Stock', r]), one({ ...stock, ...patch })).fingerprint;
    expect(print(rows)).toBe(
      print([...rows, [], ['Counted by', 'Ann']], { leaveOut: [5] }),
    );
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

// The manager's two-family review of #6708: a row is left out only on
// complete evidence, a replay key covers the request and where it goes, and
// a value is sent as the sheet shows it.
describe('left out only on complete evidence', () => {
  const things: WorkbookPackageTable = {
    key: 'things',
    sheet: 'Things',
    headerRow: 1,
    columns: { item: 'Item', sku: 'SKU', qty: 'Quantity' },
    names: ['item'],
    count: 'qty',
    steps: [
      {
        key: 'thing',
        recipe: 'shop',
        operation: 'addThing',
        input: { name: { column: 'item' }, code: { column: 'sku' } },
      },
    ],
  };
  const head = ['Item', 'SKU', 'Quantity'];
  const read = (rows: Rows, table = things) =>
    plan(workbook([table.sheet, [head, ...rows]]), one(table));
  const refusedAt = (rows: Rows, row: number, table = things) => {
    try {
      read(rows, table);
    } catch (error) {
      expect(error).toMatchObject({ code: 'rows', rows: [row] });
      return (error as Error).message;
    }
    throw new Error(`row ${row} was not refused`);
  };
  const total = (value: number): Cell => sum(value, 'SUM(C2:C3)');

  it('refuses a row called Total that no formula proves is one', () => {
    // Blank count: nothing says it adds anything up.
    refusedAt([['Mug', 'M1', 1], ['Bowl', 'B1', 2], ['Total']], 4);
    // A typed number that happens to equal the rows above: a thing called
    // Total with three of it reads the same.
    expect(
      refusedAt(
        [
          ['Mug', 'M1', 1],
          ['Bowl', 'B1', 2],
          ['Total', null, 3],
        ],
        4,
      ),
    ).toMatch(/leave the row out/i);
    // The person says which it is.
    expect(
      read(
        [
          ['Mug', 'M1', 1],
          ['Bowl', 'B1', 2],
          ['Total', null, 3],
        ],
        { ...things, leaveOut: [4] },
      ).review.tables[0],
    ).toMatchObject({ rows: 2, leftOut: [{ reason: 'named', from: 4 }] });
  });

  it('leaves out a total its formula adds up, once a row was added', () => {
    expect(
      read([
        ['Mug', 'M1', 1],
        ['Bowl', 'B1', 2],
        ['Total', null, total(3)],
      ]).review.tables[0],
    ).toMatchObject({
      rows: 2,
      total: { sum: 3 },
      leftOut: [{ reason: 'total', from: 4 }],
    });
    // Nothing above it to add up: zero is not a total of no rows.
    refusedAt(
      [
        [null, null, total(0)],
        ['Mug', 'M1', 1],
      ],
      2,
    );
    refusedAt(
      [
        ['Mug', 'M1', 1],
        ['Bowl', 'B1', 2],
        ['Total', null, total(3)],
        [null, null, 0],
      ],
      5,
    );
    // A named row whose count adds up the rows above may be a subtotal.
    refusedAt(
      [
        ['Mug', 'M1', 1],
        ['Bowl', 'B1', 2],
        ['Cups in all', null, total(3)],
      ],
      4,
    );
  });

  it('takes a headings row only when every heading is said again', () => {
    // A thing called Item with nothing else is not the headings.
    refusedAt([['Mug', 'M1', 1], ['Item']], 3);
    expect(
      read([
        ['Mug', 'M1', 1],
        ['Item', null, 5],
        ['Item', 'SKU', 'Quantity'],
        ['Bowl', 'B1', 2],
      ]).review.tables[0],
    ).toMatchObject({
      rows: 3,
      leftOut: [{ reason: 'repeated_headings', from: 4 }],
    });
  });

  it('knows a heading that is a number when it is said again', () => {
    const years: WorkbookPackageTable = {
      ...things,
      columns: { item: 'Item', qty: '2026' },
      steps: [
        {
          key: 'thing',
          recipe: 'shop',
          operation: 'addThing',
          input: { name: { column: 'item' } },
        },
      ],
    };
    const result = plan(
      workbook([
        'Things',
        [
          ['Item', 2026],
          ['Mug', 1],
          ['Item', 2026],
          ['Bowl', 2],
        ],
      ]),
      one(years),
    );
    expect(result.review.tables[0]).toMatchObject({
      rows: 2,
      total: { sum: 3 },
      leftOut: [{ reason: 'repeated_headings', from: 3 }],
    });
  });

  it('reads no more of a left-out row than its preview shows', () => {
    let reads = 0;
    const wide: Value[] = [null, null, null];
    for (let i = 0; i < 2000; i++)
      wide.push({
        type: 'text',
        get value() {
          reads++;
          return 'note '.repeat(40);
        },
      } as Cell);
    const result = read([['Mug', 'M1', 1], wide]);
    const [left] = result.review.tables[0].leftOut;
    expect(left).toMatchObject({ reason: 'note', from: 3 });
    expect(left.text?.length).toBeLessThanOrEqual(80);
    expect(reads).toBeLessThan(100);
  });
});

describe('a replay key covers the request and where it goes', () => {
  const head = ['Code', 'Item', 'Place', 'Quantity'];
  const rows: Rows = [head, ['K1', 'Mug', 'North', 4]];
  const receive = (placeId: WorkbookPackageTable['steps'][number]['input']) =>
    ({
      key: 'opening',
      recipe: 'shop',
      operation: 'receive',
      input: {
        thingId: { step: 'thing', result: 'thingId' },
        qty: { column: 'qty' },
        ...placeId,
      },
      ...('step' in placeId.placeId ? {} : { identity: ['placeId'] }),
      figures: ['qty'],
    }) satisfies WorkbookPackageTable['steps'][number];
  const table = (
    steps: WorkbookPackageTable['steps'],
    key = 'stock',
  ): WorkbookPackageTable => ({
    key,
    sheet: 'Stock',
    headerRow: 1,
    columns: { code: 'Code', item: 'Item', place: 'Place', qty: 'Quantity' },
    names: ['code'],
    count: 'qty',
    unique: ['code'],
    steps: [
      {
        key: 'thing',
        recipe: 'shop',
        operation: 'addThing',
        each: ['code'],
        input: { name: { column: 'item' }, code: { column: 'code' } },
        figures: ['name'],
      },
      ...steps,
    ],
  });
  const ids = (book: ReturnType<typeof workbook>, t: WorkbookPackageTable) =>
    Object.fromEntries(
      plan(book, one(t)).runs.map((run) => [run.step, run.id]),
    );
  const place = (
    input: WorkbookPackageTable['steps'][number]['input'],
    each: string[],
  ) =>
    ({
      key: 'place',
      recipe: 'shop',
      operation: 'addPlace',
      each,
      input,
      identity: ['name'],
    }) satisfies WorkbookPackageTable['steps'][number];
  const toPlace = receive({ placeId: { step: 'place', result: 'id' } });

  it('tells one place for the whole table from another by its column', () => {
    const whole = table([place({ name: { column: 'place' } }, []), toPlace]);
    const north = ids(workbook(['Stock', rows]), whole);
    const south = ids(
      workbook(['Stock', [head, ['K1', 'Mug', 'South', 4]]]),
      whole,
    );
    expect(south.place).not.toBe(north.place);
    expect(south.opening).not.toBe(north.opening);
    expect(south.thing).toBe(north.thing);
  });

  it('tells two places given by their ids apart', () => {
    const at = (id: string) =>
      ids(
        workbook(['Stock', rows]),
        table([receive({ placeId: { value: id } })]),
      );
    expect(at('place-a').opening).not.toBe(at('place-b').opening);
    expect(at('place-a').opening).toBe(at('place-a').opening);
  });

  it('is the same request whether the place is typed in the mapping or read from a column', () => {
    const fixed = ids(
      workbook(['Stock', rows]),
      table([place({ name: { value: 'North' } }, []), toPlace]),
    );
    const column = ids(
      workbook(['Stock', rows]),
      table([place({ name: { column: 'place' } }, ['place']), toPlace]),
    );
    const whole = ids(
      workbook(['Stock', rows]),
      table([place({ name: { column: 'place' } }, []), toPlace]),
    );
    expect(column.place).toBe(fixed.place);
    expect(column.opening).toBe(fixed.opening);
    expect(whole.opening).toBe(fixed.opening);
  });

  it('never sends two names that differ only in their spacing to one place', () => {
    const two = (second: string) =>
      plan(
        workbook(['Stock', rows], ['More', [head, ['K2', 'Bowl', 'x', 1]]]),
        {
          version: 1,
          tables: [
            table([place({ name: { value: 'North Shop' } }, []), toPlace]),
            {
              ...table(
                [place({ name: { value: second } }, []), toPlace],
                'more',
              ),
              sheet: 'More',
            },
          ],
        },
      );
    // The same name: one place, and both tables post to it.
    expect(
      two('North Shop').runs.filter((run) => run.step === 'place'),
    ).toHaveLength(1);
    // Another spelling: refused, not merged into the first.
    expect(() => two('North  Shop')).toThrow(
      expect.objectContaining({
        code: 'rows',
        message: expect.stringContaining(
          'name is spelled another way in “Stock” row 2',
        ),
      }),
    );
    // In one table, from a column: both rows are named.
    const byColumn = table([
      place({ name: { column: 'place' } }, ['place']),
      toPlace,
    ]);
    expect(() =>
      plan(
        workbook([
          'Stock',
          [
            head,
            ['K1', 'Mug', 'North Shop', 4],
            ['K2', 'Bowl', 'north shop', 1],
          ],
        ]),
        one(byColumn),
      ),
    ).toThrow(
      expect.objectContaining({
        rows: [2, 3],
        message: expect.stringContaining(
          '“Place” is spelled another way in row 2',
        ),
      }),
    );
  });

  it('says in the review who a second import is safe for', () => {
    expect(plan(workbook(['Stock', rows]), one(table([]))).review.repeat).toBe(
      'same_person',
    );
  });
});

describe('values and the edges of a table', () => {
  const codes: WorkbookPackageTable = {
    key: 'codes',
    sheet: 'Codes',
    headerRow: 1,
    columns: { item: 'Item', code: 'Code', state: 'State' },
    names: ['item'],
    steps: [
      {
        key: 'thing',
        recipe: 'shop',
        operation: 'addThing',
        unless: { column: 'state', equals: 'gone' },
        input: { name: { column: 'item' }, code: { column: 'code' } },
      },
    ],
  };
  const head = ['Item', 'Code', 'State'];
  const refusedAt = (rows: Rows, row: number) => {
    try {
      plan(workbook(['Codes', [head, ...rows]]), one(codes));
    } catch (error) {
      expect(error).toMatchObject({ code: 'rows', rows: [row] });
      return;
    }
    throw new Error(`row ${row} was not refused`);
  };

  it('refuses a number that a whole-number format shows as another', () => {
    refusedAt(
      [['Mug', { value: 12.7, type: 'number', numberFormat: '0' } as Cell]],
      2,
    );
    expect(
      plan(
        workbook([
          'Codes',
          [
            head,
            ['Mug', { value: 12, type: 'number', numberFormat: '0' } as Cell],
          ],
        ]),
        one(codes),
      ).runs[0].input.code,
    ).toBe('12');
  });

  it('refuses a number too long for the general format to show as it is kept', () => {
    const general = (value: number) =>
      ({ value, type: 'number', numberFormat: 'General' }) as Cell;
    refusedAt([['Mug', general(123456789012)]], 2);
    refusedAt([['Mug', general(0.1 + 0.2)]], 2);
    expect(
      plan(workbook(['Codes', [head, ['Mug', general(12.5)]]]), one(codes))
        .runs[0].input.code,
    ).toBe('12.5');
  });

  it('refuses an error in the column that decides whether a row is skipped', () => {
    refusedAt(
      [
        ['Mug', 'M1', 'kept'],
        ['Bowl', 'B1', { value: '#REF!', type: 'error' } as Cell],
      ],
      3,
    );
    // The value is matched as it is written.
    expect(
      plan(
        workbook([
          'Codes',
          [head, ['Mug', 'M1', 'gone'], ['Bowl', 'B1', 'Gone']],
        ]),
        one(codes),
      ).runs.map((run) => run.input.name),
    ).toEqual(['Bowl']);
  });

  it('reads a table to its end when another starts beside it, lower down', () => {
    const left: WorkbookPackageTable = {
      key: 'left',
      sheet: 'Both',
      headerRow: 1,
      columns: { item: 'Item', code: 'Code' },
      names: ['item'],
      steps: [codes.steps[0]].map(({ unless: _unless, ...step }) => step),
    };
    const right: WorkbookPackageTable = {
      key: 'right',
      sheet: 'Both',
      headerRow: 3,
      columns: { place: 'Place' },
      names: ['place'],
      steps: [
        {
          key: 'place',
          recipe: 'shop',
          operation: 'addPlace',
          each: ['place'],
          input: { name: { column: 'place' } },
        },
      ],
    };
    const book = workbook([
      'Both',
      [
        ['Item', 'Code'],
        ['Mug', 'M1'],
        ['Bowl', 'B1', null, 'Place'],
        ['Jug', 'J1', null, 'North'],
        ['Pan', 'P1', null, 'South'],
      ],
    ]);
    const result = plan(book, { version: 1, tables: [left, right] });
    expect(result.review.tables.map((t) => [t.key, t.rows])).toEqual([
      ['left', 4],
      ['right', 2],
    ]);
    // A table under the first, in its columns, still ends it.
    const under = plan(
      workbook([
        'Both',
        [
          ['Item', 'Code'],
          ['Mug', 'M1'],
          [],
          ['Place', 'Item'],
          ['North', 'x'],
        ],
      ]),
      {
        version: 1,
        tables: [left, { ...right, headerRow: 4 }],
      },
    );
    expect(under.review.tables[0]).toMatchObject({
      rows: 1,
      leftOut: [{ reason: 'other_table', from: 4, to: 5 }],
    });
    // Its own last row may not reach into a table under it.
    expect(() =>
      plan(
        workbook([
          'Both',
          [
            ['Item', 'Code'],
            ['Mug', 'M1'],
            [],
            ['Place', 'Item'],
            ['North', 'x'],
          ],
        ]),
        {
          version: 1,
          tables: [
            { ...left, lastRow: 5 },
            { ...right, headerRow: 4 },
          ],
        },
      ),
    ).toThrow(/ends below the headings of another table/);
  });
});

describe('the delta check of the review fixes', () => {
  it('does not take a formula that only holds a sum for a total', () => {
    const things: WorkbookPackageTable = {
      key: 'things',
      sheet: 'Things',
      headerRow: 1,
      columns: { item: 'Item', qty: 'Quantity' },
      names: ['item'],
      count: 'qty',
      steps: [
        {
          key: 'thing',
          recipe: 'shop',
          operation: 'addThing',
          input: { name: { column: 'item' } },
        },
      ],
    };
    const guarded = sum(3, 'IF(FALSE,SUM(B2:B3),3)');
    expect(() =>
      plan(
        workbook([
          'Things',
          [
            ['Item', 'Quantity'],
            ['Mug', 1],
            ['Bowl', 2],
            ['Total', guarded],
          ],
        ]),
        one(things),
      ),
    ).toThrow(expect.objectContaining({ code: 'rows', rows: [4] }));
  });

  it('reads a name that fills no input like any other name', () => {
    const receipts: WorkbookPackageTable = {
      key: 'receipts',
      sheet: 'In',
      headerRow: 1,
      columns: { ref: 'Ref', item: 'Item' },
      names: ['item'],
      unique: ['ref'],
      steps: [
        {
          key: 'thing',
          recipe: 'shop',
          operation: 'addThing',
          input: { name: { column: 'item' } },
          identity: ['name'],
        },
      ],
    };
    const id = (ref: string) =>
      plan(
        workbook([
          'In',
          [
            ['Ref', 'Item'],
            [ref, 'Mug'],
          ],
        ]),
        one(receipts),
      ).runs[0].id;
    expect(id('r1')).toBe(id('R1 '));
    expect(id('r2')).not.toBe(id('r1'));
    // One thing named by a column that fills no input: two spellings of
    // the name are refused, never merged.
    const { unique: _unique, ...loose } = receipts;
    const byRef: WorkbookPackageTable = {
      ...loose,
      steps: [{ ...receipts.steps[0], each: ['ref'] }],
    };
    expect(() =>
      plan(
        workbook([
          'In',
          [
            ['Ref', 'Item'],
            ['R1', 'Mug'],
            ['r1', 'Mug'],
          ],
        ]),
        one(byRef),
      ),
    ).toThrow(
      expect.objectContaining({
        rows: [2, 3],
        message: expect.stringContaining(
          '“Ref” is spelled another way in row 2',
        ),
      }),
    );
  });

  it('lets a table lower down between the columns of another end nothing', () => {
    const wide: WorkbookPackageTable = {
      key: 'wide',
      sheet: 'Both',
      headerRow: 1,
      columns: { item: 'Item', code: 'Code' },
      names: ['item'],
      steps: [
        {
          key: 'thing',
          recipe: 'shop',
          operation: 'addThing',
          input: { name: { column: 'item' }, code: { column: 'code' } },
        },
      ],
    };
    const between: WorkbookPackageTable = {
      key: 'between',
      sheet: 'Both',
      headerRow: 3,
      columns: { place: 'Place' },
      names: ['place'],
      steps: [
        {
          key: 'place',
          recipe: 'shop',
          operation: 'addPlace',
          each: ['place'],
          input: { name: { column: 'place' } },
        },
      ],
    };
    const result = plan(
      workbook([
        'Both',
        [
          ['Item', null, 'Code'],
          ['Mug', null, 'M1'],
          ['Bowl', 'Place', 'B1'],
          ['Jug', 'North', 'J1'],
        ],
      ]),
      { version: 1, tables: [wide, between] },
    );
    expect(result.review.tables.map((t) => [t.key, t.rows])).toEqual([
      ['wide', 3],
      ['between', 1],
    ]);
  });

  it('holds a number with no format of its own to the general one', () => {
    const codes: WorkbookPackageTable = {
      key: 'codes',
      sheet: 'Codes',
      headerRow: 1,
      columns: { item: 'Item', code: 'Code' },
      names: ['item'],
      steps: [
        {
          key: 'thing',
          recipe: 'shop',
          operation: 'addThing',
          input: { name: { column: 'item' }, code: { column: 'code' } },
        },
      ],
    };
    expect(() =>
      plan(
        workbook([
          'Codes',
          [
            ['Item', 'Code'],
            ['Mug', 123456789012],
          ],
        ]),
        one(codes),
      ),
    ).toThrow(expect.objectContaining({ code: 'rows', rows: [2] }));
    expect(
      plan(
        workbook([
          'Codes',
          [
            ['Item', 'Code'],
            ['Mug', 4012],
          ],
        ]),
        one(codes),
      ).runs[0].input.code,
    ).toBe('4012');
  });
});

// The manager's delta review of #6708: one rule each for totals, keys,
// spellings, what a sheet shows, and how much is listed.
describe('the simpler rules', () => {
  const things: WorkbookPackageTable = {
    key: 'things',
    sheet: 'Things',
    headerRow: 1,
    columns: { item: 'Item', qty: 'Quantity', amount: 'Amount' },
    names: ['item'],
    count: 'qty',
    steps: [
      {
        key: 'thing',
        recipe: 'shop',
        operation: 'addThing',
        input: { name: { column: 'item' } },
      },
    ],
  };
  const head = ['Item', 'Quantity', 'Amount'];
  const read = (rows: Rows, table = things) =>
    plan(workbook(['Things', [head, ...rows]]), one(table));
  const refusal = (run: () => unknown) => {
    try {
      run();
    } catch (error) {
      return error as Error & { rows: number[]; code: string };
    }
    throw new Error('it was not refused');
  };
  const above: Rows = [
    ['Mug', 1, 10],
    ['Bowl', 2, 20],
  ];

  it('refuses a typed total in a table with several figures', () => {
    for (const total of [
      ['Total', 3, 30],
      ['Total', 3, sum(30, 'SUM(C2:C3)')],
      ['Subtotal', null, 30],
    ] as Value[][])
      expect(refusal(() => read([...above, total])).rows).toEqual([4]);
    // Every figure is a plain sum of its own column: a total.
    expect(
      read([...above, ['Total', sum(3, 'SUM(B2:B3)'), sum(30, 'SUM(C2:C3)')]])
        .review.tables[0].leftOut,
    ).toMatchObject([{ reason: 'total', from: 4 }]);
  });

  it('takes nothing but one plain sum of the column above for a total', () => {
    for (const formula of [
      'SUBTOTAL(1,B2:B3)',
      'SUBTOTAL(4,B2:B3)',
      'AGGREGATE(9,0,B2:B3)',
      'SUM(C2:C3)',
      'SUM(B2:C3)',
      '3+0*SUM(B2:B3)',
      '6-SUM(B2:B3)',
      'SUM(B2:B3)*1',
      'SUM(B2:B3*1)',
      'SUM(B2:B3,0)',
      "SUM('Other'!B2:B3)",
      'IF(FALSE,SUM(B2:B3),3)',
    ])
      expect(
        refusal(() => read([...above, ['Total', sum(3, formula)]])).rows,
        formula,
      ).toEqual([4]);
    for (const formula of [
      'SUM(B2:B3)',
      'SUM($B$2:$B$3)',
      'SUBTOTAL(9,B2:B3)',
      'SUBTOTAL(109, B2:B3)',
      'sum( B2:B3 )',
    ])
      expect(
        read([...above, ['Total', sum(3, formula)]]).review.tables[0].leftOut,
        formula,
      ).toMatchObject([{ reason: 'total', from: 4 }]);
  });

  const deliveries = (
    placeId: WorkbookPackageTable['steps'][number]['input'][string],
    declared: Partial<WorkbookPackageTable['steps'][number]> = {
      identity: ['placeId'],
      figures: ['qty'],
    },
  ): WorkbookPackageTable => ({
    key: 'in',
    sheet: 'In',
    headerRow: 1,
    columns: { code: 'Code', place: 'Place', qty: 'Quantity' },
    names: ['code'],
    unique: ['code'],
    steps: [
      {
        key: 'in',
        recipe: 'shop',
        operation: 'receive',
        input: {
          thingId: { column: 'code' },
          placeId,
          qty: { column: 'qty' },
        },
        ...declared,
      },
    ],
  });
  const received = (rows: Rows, table: WorkbookPackageTable) =>
    plan(
      workbook(['In', [['Code', 'Place', 'Quantity'], ...rows]]),
      one(table),
    ).runs.map((run) => run.id);

  it('gives one destination one key, fixed or read from a column, and two places two', () => {
    const column = deliveries({ column: 'place' });
    const [east] = received([['K1', 'East', 4]], column);
    expect(received([['K1', null, 4]], deliveries({ value: 'East' }))).toEqual([
      east,
    ]);
    expect(
      received([['K1', null, 9]], deliveries({ value: 'West' }))[0],
    ).not.toBe(east);
    const both = received(
      [
        ['K1', 'East', 4],
        ['K1', 'West', 4],
      ],
      column,
    );
    expect(both[0]).toBe(east);
    expect(both[1]).not.toBe(east);
  });

  it('covers an input the operation does not require, once it is declared', () => {
    const kind = (
      binding: WorkbookPackageTable['steps'][number]['input'][string],
      row: Value[] = ['Mug', 'counted'],
    ) =>
      plan(workbook(['Kinds', [['Item', 'Kind'], row]]), {
        version: 1,
        tables: [
          {
            key: 'kinds',
            sheet: 'Kinds',
            headerRow: 1,
            columns: { item: 'Item', kind: 'Kind' },
            names: ['item'],
            steps: [
              {
                key: 'thing',
                recipe: 'shop',
                operation: 'addThing',
                each: ['item'],
                input: { name: { column: 'item' }, kind: binding },
                identity: ['kind'],
              },
            ],
          },
        ],
      }).runs[0].id;
    expect(kind({ value: 'counted' })).toBe(kind({ column: 'kind' }));
    expect(kind({ value: 'counted' })).not.toBe(kind({ value: 'not_counted' }));
  });

  it('refuses a mapping that does not say what each input is', () => {
    const check = (table: WorkbookPackageTable) =>
      refusal(() => validateWorkbookPackageMapping(one(table), OPERATIONS));
    const place = { value: 'East' };
    for (const [declared, words] of [
      [{ figures: ['qty'] }, 'input placeId: say'],
      [{ identity: ['placeId'] }, 'input qty: say'],
      [{ identity: ['placeId', 'qty'], figures: ['qty'] }, 'both'],
      [{ identity: ['placeId', 'line'], figures: ['qty'] }, 'does not fill'],
      // What names the row cannot be a figure that may change.
      [{ identity: ['placeId'], figures: ['qty', 'thingId'] }, 'thingId'],
    ] as const) {
      const error = check(deliveries(place, declared as never));
      expect(error.code).toBe('mapping');
      expect(error.message).toContain(words);
    }
    // Rows alike are told apart by all they say: nothing there is a figure.
    const { unique: _unique, ...alike } = deliveries(place, {
      figures: ['qty'],
    });
    expect(check(alike).message).toContain('input qty');
  });

  it('refuses two spellings on every way to a key', () => {
    // Rows alike.
    const spelled = refusal(() =>
      read([
        ['Widget', 1, 1],
        ['widget', 1, 1],
      ]),
    );
    expect(spelled.rows).toEqual([2, 3]);
    expect(spelled.message).toContain('“Item” is spelled another way in row 2');
    // The same row twice is still two.
    expect(
      new Set(
        read([
          ['Widget', 1, 1],
          ['Widget', 1, 1],
        ]).runs.map((run) => run.id),
      ).size,
    ).toBe(2);
    // A table whose rows are unique meets a step for each thing.
    const grouped = (
      key: string,
      patch: Partial<WorkbookPackageTable>,
      step: Partial<WorkbookPackageTable['steps'][number]>,
    ): WorkbookPackageTable => ({
      ...things,
      key,
      sheet: key,
      columns: { item: 'Item', group: 'Group' },
      count: undefined,
      ...patch,
      steps: [{ ...things.steps[0], identity: ['name'], ...step }],
    });
    const { count: _a, ...rows } = grouped('rows', { unique: ['group'] }, {});
    const { count: _b, ...each } = grouped('each', {}, { each: ['group'] });
    const meet = (group: string) =>
      plan(
        workbook(
          [
            'rows',
            [
              ['Item', 'Group'],
              ['Mug', 'Group A'],
            ],
          ],
          [
            'each',
            [
              ['Item', 'Group'],
              ['Mug', group],
            ],
          ],
        ),
        { version: 1, tables: [rows, each] },
      );
    expect(meet('Group A').runs).toHaveLength(1);
    expect(refusal(() => meet('group a')).message).toContain(
      '“Group” is spelled another way in “rows” row 2',
    );
  });

  it('sends a number as text only where the sheet shows what is kept', () => {
    const number = (value: number, numberFormat?: string) =>
      ({
        value,
        type: 'number',
        ...(numberFormat ? { numberFormat } : {}),
      }) as Cell;
    const code = (cell: Value) =>
      plan(
        workbook([
          'In',
          [
            ['Code', 'Place', 'Quantity'],
            [cell, 'x', 1],
          ],
        ]),
        one(deliveries({ column: 'place' })),
      ).runs[0].input.thingId;
    for (const cell of [
      number(1e-7),
      number(0.00001),
      number(1e21),
      number(1.23456e24, 'General'),
      number(123456789012345, '@'),
      number(0.123456789012345, '@'),
      number(9007199254740991, '0'),
      number(9007199254740991, '00'),
      number(12.7, '0'),
      { value: new Date(Date.UTC(2026, 0, 2)), type: 'date' } as Cell,
    ])
      expect(refusal(() => code(cell)).rows).toEqual([2]);
    expect(code(number(4012, '@'))).toBe('4012');
    expect(code(number(-0.5))).toBe('-0.5');
    expect(code(number(123456789012, '0'))).toBe('123456789012');
  });

  it('holds the rule that skips a row to what the sheet shows', () => {
    const skipping: WorkbookPackageTable = {
      ...things,
      steps: [
        { ...things.steps[0], unless: { column: 'amount', equals: '12.7' } },
      ],
    };
    const amount = (numberFormat: string): Cell => ({
      value: 12.7,
      type: 'number',
      numberFormat,
    });
    expect(
      refusal(() => read([['Mug', 1, amount('0')]], skipping)).rows,
    ).toEqual([2]);
    expect(
      read([['Mug', 1, amount('General')]], skipping).review.tables[0].steps,
    ).toMatchObject([{ runs: 0, skipped: 1 }]);
  });

  it('lists only so many places where rows are left out', () => {
    const notes = (n: number): Rows =>
      Array.from({ length: n }, (_, i) => [
        [`Item ${i}`, 1, 1],
        [null, null, null, 'note'],
      ]).flat();
    expect(read(notes(500)).review.tables[0].leftOut).toHaveLength(500);
    const error = refusal(() => read(notes(501)));
    expect(error.code).toBe('rows');
    expect(error.message).toContain('500');
    // Everything below the end of the table is one place, gaps or not.
    const below = range(1, 600).flatMap((n): Rows => [[], [`Note ${n}`]]);
    expect(
      read([['Mug', 1, 1], ...below], { ...things, lastRow: 2 }).review
        .tables[0].leftOut,
    ).toMatchObject([{ reason: 'after_last_row', count: 600 }]);
  });
});
