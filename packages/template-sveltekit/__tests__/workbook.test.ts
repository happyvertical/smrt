import { readFile } from 'node:fs/promises';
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
  NATIVE_WORKBOOK_MAX_BYTES,
  previewNativeWorkbook,
} from '../host/workbook.js';

const mapping = {
  stock: {
    sheet: 'Open count',
    headerRow: 2,
    productKey: 1,
    product: 2,
    quantity: 3,
    unit: { value: 'each' },
    location: { value: 'Store' },
  },
  sales: {
    sheet: 'Orders archive',
    headerRow: 1,
    date: 1,
    transaction: { column: 2 },
    rowKey: 3,
    productKey: 4,
    product: 5,
    quantity: 6,
    unitPrice: 7,
    unit: { value: 'each' },
    currency: { value: 'CAD' },
  },
} satisfies NativeWorkbookMapping;

function cell(value: string | number): Cell {
  return { type: typeof value === 'number' ? 'number' : 'text', value };
}
async function bytes(quantity = 4, change: { unitPrice?: number; secondId?: string; secondDate?: string } = {}) {
  const stock = createSheet('Open count');
  stock.cells.set('A1', cell('Count prepared by store manager'));
  const stockRows = [['Code', 'Description', 'Opening count'], ['ABC', 'Mugs', quantity]];
  const sales = createSheet('Orders archive');
  const salesRows = [
    ['Date', 'Reference', 'Line', 'Item code', 'Item', 'Sold', 'Unit price'],
    ['2026-12-01', 'Receipt 7', '7-1', 'ABC', 'Mugs', 1, change.unitPrice ?? 2.05],
    [change.secondDate ?? '2026-12-01', 'Receipt 7', change.secondId ?? '7-2', 'ABC', 'Mugs', 2, 3.01],
  ];
  stockRows.forEach((values, row) => values.forEach((v, column) => stock.cells.set(row + 2, column + 1, cell(v))));
  salesRows.forEach((values, row) => values.forEach((v, column) => sales.cells.set(row + 1, column + 1, cell(v))));
  const adapter = await getSpreadsheets({ type: 'xlsx' });
  return adapter.write(createWorkbook([stock, sales]));
}

async function recordedSales({
  count = 1,
  quantity = 1,
  unitPrice = '1.25',
  amount = '1.25',
  soldOn = '2026-12-01',
  reference = 'Receipt 7',
  lineIdPrefix = '7',
  lineIds = [] as string[],
} = {}) {
  const sheet = createSheet('Orders archive');
  const rows = [
    ['Date', 'Reference', 'Line', 'Item code', 'Item', 'Sold', 'Price', 'Total'],
    ...Array.from({ length: lineIds.length || count }, (_, index) => [
      soldOn,
      reference,
      lineIds[index] ?? `${lineIdPrefix}-${index + 1}`,
      'ABC',
      'Mugs',
      quantity,
      unitPrice,
      amount,
    ]),
  ];
  rows.forEach((values, row) => {
    values.forEach((value, column) => {
      sheet.cells.set(row + 1, column + 1, cell(value));
    });
  });
  return (await getSpreadsheets({ type: 'xlsx' })).write(
    createWorkbook([sheet]),
  );
}

describe('native workbook preview', () => {
  it('profiles the shipped sample without guessing its unit', async () => {
    const input = await readFile(new URL('../fixtures/native-stock-market/opening-stock.xlsx', import.meta.url));
    const result = await inspectNativeWorkbook(input);
    expect(result.sheets.map(({ name }) => name)).toEqual(['Stock Snapshot', 'Historical Sales']);
    expect(result.sheets[0].regions[0].columns[0]).toMatchObject({ column: 1, header: 'Product ID' });
    const preview = await previewNativeWorkbook(input, {
      stock: { ...mapping.stock, sheet: 'Stock Snapshot', headerRow: 1, lastRow: 2 },
    }, 'inventory');
    expect(preview.opening).toMatchObject([{ row: 2, product: 'Product A', productKey: 'external:A', quantity: 10, unit: 'each' }]);
    expect(preview.sales).toEqual([]);
  });

  it('keeps stable source identities across changed bytes and different mapping key order', async () => {
    const input = await bytes();
    const preview = await previewNativeWorkbook(input, mapping, 'market');
    expect(preview.summary).toEqual({
      openingRows: 1,
      products: 1,
      saleLines: 2,
      saleTransactions: 1,
      salesTotalsMinor: { CAD: 807 },
    });
    expect(preview.opening[0]).toMatchObject({ quantity: 4, location: 'Store' });
    expect(preview.sales.map(({ unitPriceMinor, currency }) => [unitPriceMinor, currency])).toEqual([[205, 'CAD'], [301, 'CAD']]);
    expect(preview.sales[0].transactionKey).toBe(preview.sales[1].transactionKey);
    expect(await previewNativeWorkbook(input, { sales: mapping.sales, stock: mapping.stock }, 'market')).toEqual(preview);
    const changed = await previewNativeWorkbook(await bytes(9), mapping, 'market');
    expect(changed.sourceDigest).not.toBe(preview.sourceDigest);
    expect(changed.previewDigest).not.toBe(preview.previewDigest);
    expect(changed.opening[0].sourceRowId).toBe(preview.opening[0].sourceRowId);
    const separate = await previewNativeWorkbook(input, mapping, 'another-market');
    expect(separate.opening[0].sourceRowId).not.toBe(preview.opening[0].sourceRowId);
  });

  it('compares explicit source line IDs across independent re-exports without changing receipt identity', async () => {
    const sales = { ...mapping.sales, lineTotal: 8 };
    const original = await previewNativeWorkbook(
      await recordedSales({ lineIdPrefix: 'Line A' }),
      { sales },
      'store-archive',
    );
    const corrected = await previewNativeWorkbook(
      await recordedSales({
        soldOn: '2026-11-29',
        reference: 'Corrected sale 99',
        lineIdPrefix: 'ＬＩＮＥ Ａ',
      }),
      { sales },
      'store-re-export',
    );
    const first = original.sales[0];
    const repeated = corrected.sales[0];
    expect(original.sourceDigest).not.toBe(corrected.sourceDigest);
    expect(first.sourceRowId).not.toBe(repeated.sourceRowId);
    expect(first.transactionKey).not.toBe(repeated.transactionKey);
    expect(first.date).not.toBe(repeated.date);
    expect(first.sourceLineIdentity).toMatch(/^[a-f0-9]{64}$/u);
    expect(repeated.sourceLineIdentity).toBe(first.sourceLineIdentity);

    const different = await recordedSales({ lineIdPrefix: 'Line B' });
    const distinct = await previewNativeWorkbook(different, { sales }, 'store-new');
    expect(distinct.sales[0].sourceLineIdentity).toMatch(/^[a-f0-9]{64}$/u);
    expect(distinct.sales[0].sourceLineIdentity).not.toBe(first.sourceLineIdentity);
    const natural = await previewNativeWorkbook(
      different,
      { sales: { ...sales, rowKey: undefined } },
      'store-new',
    );
    expect(natural.sales[0]).not.toHaveProperty('sourceLineIdentity');
    expect(JSON.stringify(original.sales[0])).not.toContain('Line A');
  });

  it('refuses duplicate normalized sales line IDs in one workbook', async () => {
    const input = await recordedSales({
      lineIds: ['Line A-1', 'ＬＩＮＥ Ａ-1'],
    });
    const sales = {
      ...mapping.sales,
      lineTotal: 8,
      transaction: { mode: 'row' },
    } as const;
    await expect(
      previewNativeWorkbook(input, { sales }, 'store-archive'),
    ).rejects.toMatchObject({
      code: 'ambiguous_row',
      message: expect.stringContaining('same source line ID'),
      row: 3,
    });
  });

  it('preserves mapped locations, opening date, currency and explicit line amounts', async () => {
    const stock = createSheet('Counts');
    const sales = createSheet('Sales');
    const countRows = [
      ['ID', 'Product', 'Count', 'Location'],
      ['A', 'Mugs', 2, 'Store'],
      ['A', 'Mugs', 1, 'Warehouse'],
    ];
    const saleRows = [
      ['Date', 'Product', 'Code', 'Quantity', 'Unit price', 'Currency', 'Total'],
      ['2026-12-01', 'Mugs', 'A', 1.5, 1.03, 'CAD', 1.55],
      ['2026-12-01', 'Mugs', 'A', 2, 2, 'USD', 3.5],
    ];
    for (const [sheet, rows] of [[stock, countRows], [sales, saleRows]] as const)
      rows.forEach((values, row) => values.forEach((value, column) =>
        sheet.cells.set(row + 1, column + 1, cell(value)),
      ));
    const input = await (await getSpreadsheets({ type: 'xlsx' })).write(createWorkbook([stock, sales]));
    const draft: NativeWorkbookMapping = {
      stock: {
        ...mapping.stock,
        sheet: 'Counts', headerRow: 1, location: { column: 4 },
        effectiveDate: { value: '2026-12-01' },
      },
      sales: {
        sheet: 'Sales', headerRow: 1, date: 1, product: 2, productKey: 3, quantity: 4,
        unitPrice: 5, currency: { column: 6 }, lineTotal: 7, rowKey: 6,
        unit: { value: 'each' }, transaction: { mode: 'row' },
      },
    };
    const preview = await previewNativeWorkbook(input, draft, 'heterogeneous');
    expect(preview.opening.map(({ location, quantity, effectiveDate }) =>
      [location, quantity, effectiveDate])).toEqual([
        ['Store', 2, '2026-12-01'], ['Warehouse', 1, '2026-12-01'],
      ]);
    expect(preview.sales.map(({ currency, amountMinor }) => [currency, amountMinor]))
      .toEqual([['CAD', 155], ['USD', 350]]);
    expect(preview.summary.saleTransactions).toBe(2);
  });

  it('groups only selected observed buyer and date; repeated channel rows stay distinct', async () => {
    const source = createSheet('Sales');
    const rows = [
      ['Date', 'Buyer', 'Product', 'Quantity', 'Unit price'],
      ['2026-12-01', 'Cafe One', 'Mugs', 1, 2],
      ['2026-12-01', 'cafe one', 'Mugs', 2, 2],
      ['2026-12-01', 'Market', 'Mugs', 3, 2],
      ['2026-12-01', 'Market', 'Mugs', 4, 2],
    ];
    rows.forEach((values, row) => values.forEach((value, col) =>
      source.cells.set(row + 1, col + 1, cell(value)),
    ));
    const input = await (await getSpreadsheets({ type: 'xlsx' })).write(createWorkbook([source]));
    expect(await listNativeWorkbookBuyers(input, { sheet: 'Sales', headerRow: 1, column: 2 }))
      .toEqual(['Cafe One', 'Market']);
    const sales = {
      sheet: 'Sales', headerRow: 1, date: 1, product: 3, quantity: 4, unitPrice: 5,
      unit: { value: 'each' }, currency: { value: 'CAD' },
      transaction: { mode: 'buyer-date', column: 2, buyers: ['Cafe One'] },
    } as const;
    const result = await previewNativeWorkbook(input, { sales }, 'market-source');
    expect(result.summary).toMatchObject({ saleLines: 4, saleTransactions: 3 });
    expect(result.sales[0].transactionKey).toBe(result.sales[1].transactionKey);
    expect(result.sales[2].transactionKey).not.toBe(result.sales[3].transactionKey);
    expect(result.sales.reduce((sum, line) => sum + line.amountMinor, 0)).toBe(2000);
    await expect(previewNativeWorkbook(input, {
      sales: { ...sales, transaction: { ...sales.transaction, buyers: ['Unobserved'] } },
    }, 'market-source')).rejects.toMatchObject({ code: 'invalid_mapping' });
  });

  it('reuses an explicitly mapped product code and handles XLSX numeric precision', async () => {
    const input = await bytes(4, { unitPrice: 2.0500000000000003 });
    const preview = await previewNativeWorkbook(input, {
      stock: mapping.stock, sales: { ...mapping.sales, product: undefined },
    }, 'product-code');
    expect(preview.sales[0]).toMatchObject({ product: 'Mugs', productKey: 'external:ABC', unitPriceMinor: 205 });
    await expect(previewNativeWorkbook(input, {
      sales: { ...mapping.sales, product: undefined },
    }, 'product-code')).rejects.toMatchObject({ code: 'invalid_mapping', row: 2 });
  });

  it.each([0.30000000000000004, 1e-7])(
    'refuses a mapped source total when quantity %s cannot be stored',
    async (quantity) => {
      await expect(
        previewNativeWorkbook(
          await recordedSales({ quantity }),
          { sales: { ...mapping.sales, lineTotal: 8 } },
          'quantity-limits',
        ),
      ).rejects.toMatchObject({
        code: 'invalid_mapping',
        row: 2,
        message: expect.stringContaining('sale quantity'),
      });
    },
  );

  it('accepts 1,000 lines per reviewed transaction and refuses a 1,001st', async () => {
    const sales = { ...mapping.sales, lineTotal: 8 };
    const input = await recordedSales({ count: 1001 });
    const limited = await previewNativeWorkbook(
      input,
      { sales: { ...sales, lastRow: 1001 } },
      'many-lines',
    );
    expect(limited.summary).toMatchObject({ saleLines: 1000, saleTransactions: 1 });
    await expect(
      previewNativeWorkbook(input, { sales }, 'many-lines'),
    ).rejects.toMatchObject({
      code: 'invalid_mapping',
      row: 1002,
      message: expect.stringContaining('at most 1,000 lines'),
    });
    const separate = await previewNativeWorkbook(
      input,
      { sales: { ...sales, transaction: { mode: 'row' } } },
      'many-lines',
    );
    expect(separate.summary).toMatchObject({ saleLines: 1001, saleTransactions: 1001 });
  });

  it('uses exact ISO minor units for original prices and amounts and refuses codes with no minor unit', async () => {
    const input = await recordedSales({
      quantity: 1.234567890123,
      unitPrice: '1.234',
      amount: '2.990',
    });
    const sales = { ...mapping.sales, lineTotal: 8 };
    const result = await previewNativeWorkbook(
      input,
      { sales: { ...sales, currency: { value: 'IQD' } } },
      'currency-limits',
    );
    expect(result.sales[0]).toMatchObject({
      quantity: 1.234567890123,
      currency: 'IQD',
      unitPriceMinor: 1234,
      amountMinor: 2990,
    });
    await expect(
      previewNativeWorkbook(
        input,
        { sales: { ...sales, currency: { value: 'XDR' } } },
        'currency-limits',
      ),
    ).rejects.toMatchObject({
      code: 'invalid_mapping',
      row: 2,
      message: expect.stringContaining('supported three-letter currency'),
    });
  });

  it('refuses bounded-read, unsupported identity, and ambiguous mappings', async () => {
    await expect(inspectNativeWorkbook(new Uint8Array(NATIVE_WORKBOOK_MAX_BYTES + 1))).rejects.toMatchObject({ code: 'limit' });
    await expect(inspectNativeWorkbook(Buffer.from('not an xlsx'))).rejects.toMatchObject({ code: 'invalid_workbook' });
    const input = await bytes();
    await expect(previewNativeWorkbook(input, { stock: { ...mapping.stock, unit: undefined } }, 'market')).rejects.toMatchObject({ code: 'invalid_mapping' });
    await expect(previewNativeWorkbook(input, { sales: { ...mapping.sales, transaction: undefined } }, 'market')).rejects.toMatchObject({ code: 'invalid_mapping' });
    await expect(previewNativeWorkbook(await bytes(4, {secondId:'7-1'}), mapping, 'market')).rejects.toMatchObject({ code: 'ambiguous_row', row: 3 });
    await expect(previewNativeWorkbook(await bytes(4, {secondDate:'2026-12-02'}), mapping, 'market')).rejects.toMatchObject({ code: 'ambiguous_row', row: 3 });
    await expect(previewNativeWorkbook(await bytes(4, {unitPrice:2.001}), mapping, 'market')).rejects.toMatchObject({ code: 'invalid_mapping', row: 2 });
  });
});
