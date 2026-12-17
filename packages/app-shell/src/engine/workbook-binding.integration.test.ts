import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  checkPlan,
  planLoad,
  runImport,
} from '@happyvertical/smrt-spreadsheets/import';
import {
  type Cell,
  createSheet,
  createWorkbook,
} from '@happyvertical/spreadsheets';
import { describe, expect, it } from 'vitest';
import { hasWorkbookStock, liveWorkbookStockField } from '../lib/ui/stock.ts';
import { hostOwner } from '../test/engine-principal.ts';
import type { Command } from './commands.ts';
import { createEngineImportTarget } from './import-target.ts';
import { AppHost, MemoryVersionStore } from './index.ts';
import { onPglite } from './pglite-env.ts';
import { MAX_SALE_LINES } from './sale-posting.ts';
import {
  lowerWorkbookBindings,
  resolveVerifiedWorkbookBindings,
  verifiedWorkbookStockColumns,
  WorkbookBindingError,
} from './workbook-binding.ts';
import {
  buildWorkbookCatalog,
  type WorkbookCatalog,
  WorkbookCatalogError,
} from './workbook-catalog.ts';
import { prepareWorkbookDesign } from './workbook-design.ts';
import {
  intentVariables,
  validateWorkbookIntent,
  type WorkbookBindings,
  type WorkbookIntent,
} from './workbook-intent.ts';

const formula = {
  text: 'A5*E5',
  dialect: 'excel-a1' as const,
  functions: [],
  references: [],
};
const emptyBindings: WorkbookBindings = {
  version: 1,
  lookups: [],
  links: [],
  sales: null,
  history: null,
};

function sheet(
  name: string,
  rows: (string | number | null | Cell)[][],
  start = 1,
) {
  const result = createSheet(name);
  rows.forEach((values, y) => {
    values.forEach((value, x) => {
      if (value !== null)
        result.cells.set(
          start + y,
          x + 1,
          typeof value === 'object'
            ? value
            : {
                value,
                type: typeof value === 'number' ? 'number' : 'text',
              },
        );
    });
  });
  return result;
}

function intentFor(catalog: WorkbookCatalog): WorkbookIntent {
  return {
    version: 1,
    goal: 'Continue the workbook in an app',
    questions: [],
    activities: [
      {
        label: 'Review source records',
        status: 'observed',
        evidence: [{ region: catalog.regions[0].id }],
      },
    ],
    regions: catalog.regions.map(({ id }) => ({
      region: id,
      role: 'primary',
      visibility: 'visible',
    })),
    tasks: [
      {
        key: 'browse_source',
        label: 'Browse source records',
        kind: 'browse',
        region: catalog.regions[0].id,
      },
    ],
    history: null,
    sales: null,
  };
}

function salesFixture({
  separate = false,
  varyHeader = false,
  blankFormula = false,
  noReceiptRepeats = false,
  reorder = false,
  invalidAmount = false,
  status: stockStatus = undefined,
}: {
  separate?: boolean;
  varyHeader?: boolean;
  blankFormula?: boolean;
  noReceiptRepeats?: boolean;
  reorder?: boolean;
  invalidAmount?: boolean;
  status?: 'verified' | 'unsupported' | 'stale';
} = {}) {
  const stock = sheet(
    'Uppsättning',
    [
      ['Artikel', 'Saldo'],
      ['A', 10],
      ['B', 6],
    ],
    2,
  );
  if (stockStatus) {
    stock.cells.set('B3', { type: 'number', value: 24 });
    stock.cells.set('C2', { type: 'text', value: 'Minimum' });
    stock.cells.set('D2', { type: 'text', value: 'Action' });
    for (const [row, threshold] of [
      [3, 18],
      [4, 6],
    ]) {
      stock.cells.set(row, 3, { type: 'number', value: threshold });
      stock.cells.set(row, 4, {
        type: 'text',
        value: row === 3 || stockStatus === 'stale' ? 'OK' : 'REORDER',
        formula: {
          ...formula,
          text:
            stockStatus === 'unsupported' && row === 4
              ? 'IF(B3<=C4,"REORDER","OK")'
              : `IF(B${row}<=C${row},"REORDER","OK")`,
        },
      });
    }
  }
  const totals: Cell[] = [
    {
      type: blankFormula ? 'empty' : 'number',
      value: blankFormula ? null : invalidAmount ? 3 : 10,
      formula,
    },
    { type: 'number', value: 8, formula },
    { type: 'number', value: 5, formula },
  ];
  const ledger = sheet(
    'Kvitton',
    [
      ['Mängd', 'Handling', 'Köpare', 'Varan', 'Styckpris (CAD)', 'Belopp'],
      [2, '0001', 'Ada', 'A', 5, totals[0]],
      [
        1,
        noReceiptRepeats ? '0003' : '0001',
        varyHeader ? 'Lotta' : 'Ada',
        'B',
        8,
        totals[1],
      ],
      [1, '0002', 'Lee', 'A', 5, totals[2]],
    ],
    4,
  );
  const headers = sheet('Beställningar', [
    ['Nummer', 'Kontaktnamn'],
    ['0001', 'Ada'],
    ['0002', 'Lee'],
  ]);
  const sources = reorder ? [ledger, stock] : [stock, ledger];
  if (separate) sources.push(headers);
  const book = createWorkbook(sources);
  const catalog = buildWorkbookCatalog(book, 1000);
  const opening = catalog.regions.find(({ label }) => label === stock.name);
  const lines = catalog.regions.find(({ label }) => label === ledger.name);
  if (!opening || !lines) throw new Error('Missing sales fixture sources');
  const receipts = catalog.regions.find(({ label }) => label === headers.name);
  const [sku, onHand] = opening.columns;
  const [quantity, receipt, customer, product, unitPrice, total] =
    lines.columns;
  const intent = intentFor(catalog);
  intent.regions.forEach((entry) => {
    if (entry.region !== opening.id) entry.role = 'history';
  });
  intent.sales = { stockRegion: opening.id, historyRegion: lines.id };
  intent.history = {
    region: lines.id,
    kind: 'receipts',
    receipt: receipt.id,
    ...(receipts
      ? { headerRegion: receipts.id }
      : { headerColumns: [receipt.id, customer.id] }),
  };
  const bindings: WorkbookBindings = {
    version: 1,
    lookups: [{ region: opening.id, column: sku.id }],
    links: [
      {
        fromRegion: lines.id,
        fromColumn: product.id,
        toRegion: opening.id,
        toColumn: sku.id,
      },
    ],
    sales: {
      onHand: onHand.id,
      product: product.id,
      quantity: quantity.id,
      unitPrice: unitPrice.id,
      total: total.id,
      currency: 'CAD',
      scale: 2,
    },
    history: {
      receipt: receipt.id,
      headerColumns: receipts
        ? receipts.columns.map(({ id }) => id)
        : [receipt.id, customer.id],
    },
  };
  if (receipts) {
    const headerKey = receipts.columns[0].id;
    bindings.lookups.push({ region: receipts.id, column: headerKey });
    bindings.links.push({
      fromRegion: lines.id,
      fromColumn: receipt.id,
      toRegion: receipts.id,
      toColumn: headerKey,
    });
  }
  return {
    book,
    catalog,
    intent,
    bindings,
    opening,
    lines,
    receipts,
    receipt,
    product,
    total,
  };
}

const freshSales = {
  requireExplicitReceipt: true,
  preferVerifiedSaleReceipts: true,
};

function setSavedColumn(
  source: ReturnType<typeof createSheet>,
  column: number,
  title: string,
  values: (string | number | Date)[],
) {
  source.cells.set(4, column, { type: 'text', value: title });
  values.forEach((value, index) => {
    source.cells.set(5 + index, column, {
      type:
        value instanceof Date
          ? 'date'
          : typeof value === 'number'
            ? 'number'
            : 'text',
      value,
    });
  });
}

it.each([
  'unsupported',
  'stale',
] as const)('retains %s reorder formula values without inventing a live status', (status) => {
  const { catalog, intent, bindings, opening } = salesFixture({ status });
  const { plan } = lowerWorkbookBindings(catalog, intent, bindings);
  const fields = plan.tables.find(({ key }) => key === opening.key)?.fields;
  expect(fields).toContainEqual({
    key: 'action',
    label: 'Action (workbook value)',
    type: 'text',
    column: 4,
  });
  expect(fields?.some(({ key }) => key === 'action_live')).toBe(false);
});

it.skipIf(onPglite)('updates live reorder status after posting', async () => {
  const { book, catalog, intent, bindings, opening } = salesFixture({
    status: 'verified',
  });
  const { plan } = lowerWorkbookBindings(catalog, intent, bindings);
  const dir = mkdtempSync(join(tmpdir(), 'smrt-reorder-'));
  const live = await AppHost.open(join(dir, 'live'), {
    store: new MemoryVersionStore(),
  });
  let draft: AppHost | undefined;
  try {
    const copy = await live.forkDraft(hostOwner(live), join(dir, 'draft'), {
      store: new MemoryVersionStore(),
    });
    draft = copy;
    const owner = hostOwner(copy);
    const target = createEngineImportTarget(copy, () => hostOwner(copy));
    const result = await runImport({ workbook: book, plan, target });
    expect(result.findings).toEqual([]);
    expect(result.ok).toBe(true);
    await target.seal();
    const [product] = Object.keys(copy.def.models).filter(
      (model) => copy.def.models[model].label === opening.label,
    );
    const [first, second] = (await copy.list(hostOwner(copy), product)).sort(
      (left, right) =>
        String(left.artikel).localeCompare(String(right.artikel)),
    );
    expect(first).toMatchObject({
      saldo: 24,
      minimum: 18,
      action: 'OK',
      actionLive: 'OK',
    });
    expect(second).toMatchObject({
      saldo: 6,
      minimum: 6,
      action: 'REORDER',
      actionLive: 'REORDER',
    });

    const money = {
      type: 'money',
      money: { currency: 'CAD', scale: 2 },
    } as const;
    const commands: Command[] = [
      {
        type: 'defineModel',
        name: 'Sale',
        fields: { gross: money, request: { type: 'text' } },
      },
      {
        type: 'defineModel',
        name: 'SaleLine',
        fields: {
          sale: { type: 'reference', ref: 'Sale', required: true },
          product: { type: 'reference', ref: product, required: true },
          quantity: { type: 'integer' },
          price: money,
        },
      },
      {
        type: 'defineSalePosting',
        definition: {
          sale: { model: 'Sale', gross: 'gross', request: 'request' },
          line: {
            model: 'SaleLine',
            sale: 'sale',
            product: 'product',
            quantity: 'quantity',
            unitPrice: 'price',
          },
          stock: { model: product, onHand: 'saldo' },
        },
      },
    ];
    for (const command of commands)
      await copy.execute(owner, command, { author: 'owner' });
    const preview = await live.previewPublish(copy);
    const principal = hostOwner(live);
    await live.publishDraft(principal, copy, {
      approved: true,
      author: 'owner',
      expect: preview.digest,
    });
    const description = live.describe();
    expect(hasWorkbookStock(description, product)).toBe(true);
    expect(description.models[product].fields).not.toHaveProperty(
      'workbookRow',
    );
    expect(liveWorkbookStockField(description, product)).toBe('actionLive');
    const legacy = structuredClone(description);
    delete legacy.models[product].fields.actionLive;
    expect(hasWorkbookStock(legacy, product)).toBe(true);
    expect(liveWorkbookStockField(legacy, product)).toBeUndefined();
    const submission = {
      id: crypto.randomUUID(),
      data: {},
      lines: [{ product: first.id, quantity: 7, unitPrice: 500 }],
    };
    expect(
      await live.createPostedSale(hostOwner(live), submission),
    ).toMatchObject({
      alreadyPosted: false,
    });
    expect(
      await live.createPostedSale(hostOwner(live), submission),
    ).toMatchObject({
      alreadyPosted: true,
    });
    expect(
      await live.get(hostOwner(live), product, String(first.id)),
    ).toMatchObject({
      saldo: 17,
      minimum: 18,
      action: 'OK',
      actionLive: 'REORDER',
    });
    await live.update(hostOwner(live), product, String(first.id), {
      minimum: null,
    });
    expect(
      await live.get(hostOwner(live), product, String(first.id)),
    ).toMatchObject({
      saldo: 17,
      minimum: null,
      action: 'OK',
      actionLive: null,
    });
  } finally {
    await draft?.close();
    await live.close();
    rmSync(dir, { force: true, recursive: true });
  }
});

describe('workbook catalog and binding', () => {
  it.each([
    false,
    true,
  ])('lowers localized sales with retained calculated amounts and stock (reordered: %s)', (reorder) => {
    const { book, catalog, intent, bindings, opening, lines, receipt, total } =
      salesFixture({ reorder });
    expect(resolveVerifiedWorkbookBindings(catalog, intent)).toEqual(bindings);
    const lowered = lowerWorkbookBindings(catalog, intent, bindings);
    const prepared = prepareWorkbookDesign(lowered.plan, lowered.design);
    const proof = checkPlan(prepared.plan, book);
    expect(proof.ok, JSON.stringify(proof.findings)).toBe(true);
    expect(total).toMatchObject({ formulaCount: 3, uncachedFormulaCount: 0 });
    expect(proof.facts.sums[opening.key].saldo).toBe(16);
    expect(proof.facts.sums[lines.key].belopp).toBe(2300);
    const history = lowered.design.history;
    expect(history.kind).toBe('receipts');
    if (history.kind !== 'receipts') return;
    expect(proof.facts.tables[history.headers].planned).toBe(2);
    const loaded = [...planLoad(prepared.plan, book).batches()].find(
      (batch) => batch.table === lines.key,
    )?.records;
    expect(
      loaded?.map(({ sourceRow, values, references }) => [
        sourceRow,
        values[receipt.key],
        references[history.lineReceipt].key,
      ]),
    ).toEqual([
      [5, '0001', ['0001']],
      [6, '0001', ['0001']],
      [7, '0002', ['0002']],
    ]);
  });

  it('verifies numeric receipt IDs against independent buyer evidence after renaming sources', () => {
    const { book, intent, bindings, lines } = salesFixture();
    const ledger = book.sheets[1];
    book.sheets[0].name = 'Tab 17';
    ledger.name = 'Tab 29';
    setSavedColumn(ledger, 2, 'Numéro de reçu', [41001, 41001, 41002]);
    const catalog = buildWorkbookCatalog(book, 1000);
    const proposed = validateWorkbookIntent(intent, catalog, freshSales);
    expect(proposed.history).toEqual(intent.history);
    expect(JSON.parse(intentVariables(catalog).evidence).salesChoices).toEqual([
      {
        stockRegion: intent.sales?.stockRegion,
        historyRegion: intent.sales?.historyRegion,
        inlineReceiptIds: [lines.columns[1].id],
        linkedReceiptIds: [],
      },
    ]);
    expect(resolveVerifiedWorkbookBindings(catalog, proposed)).toEqual(
      bindings,
    );
    const { plan, design } = lowerWorkbookBindings(catalog, proposed, bindings);
    expect(checkPlan(prepareWorkbookDesign(plan, design).plan, book).ok).toBe(
      true,
    );
  });

  it('recognizes explicit source receipt serials with independent dates under neutral headings', () => {
    const { book, intent } = salesFixture();
    const ledger = book.sheets[1];
    setSavedColumn(ledger, 2, 'Recorded reference', [
      'RCPT-100',
      'RCPT-100',
      'RCPT-220',
    ]);
    setSavedColumn(ledger, 3, 'Associated value', ['Ada', 'Ada', 'Lee']);
    setSavedColumn(ledger, 7, 'Observed value', [
      '2025-01-10',
      '2025-01-10',
      '2025-01-12',
    ]);
    expect(
      validateWorkbookIntent(
        intent,
        buildWorkbookCatalog(book, 1000),
        freshSales,
      ).history,
    ).toEqual(intent.history);
  });

  it('keeps every original row when a proposal uses a repeating dimension as a receipt', () => {
    const { book, intent, bindings, lines } = salesFixture();
    const ledger = book.sheets[1];
    setSavedColumn(ledger, 7, 'Date de vente', [
      '2025-01-10',
      '2025-01-11',
      '2025-01-11',
    ]);
    setSavedColumn(ledger, 8, 'Channel', ['Garage', 'Garage', 'Pop-up']);
    setSavedColumn(ledger, 9, 'Venue', ['Depot', 'Annex', 'Annex']);
    const catalog = buildWorkbookCatalog(book, 1000);
    const source = catalog.regions.find(({ id }) => id === lines.id);
    if (!source) throw new Error('Missing source');
    for (const index of [0, 3, 6, 7, 8]) {
      const receipt = source.columns[index].id;
      const proposed = validateWorkbookIntent(
        {
          ...intent,
          history: {
            kind: 'receipts',
            region: lines.id,
            receipt,
            headerColumns: [receipt],
          },
        },
        catalog,
        freshSales,
      );
      expect(proposed.history).toEqual({ kind: 'rows', region: lines.id });
      const { plan, design } = lowerWorkbookBindings(
        catalog,
        proposed,
        { ...bindings, history: null },
        { ownerCurrency: 'CAD' },
      );
      const proof = checkPlan(prepareWorkbookDesign(plan, design).plan, book);
      expect(proof.ok).toBe(true);
      expect(proof.facts.tables[source.key].planned).toBe(3);
      expect(proof.facts.sums[source.key].belopp).toBe(2300);
    }
  });

  it.each([
    [
      'Order date',
      [new Date('2025-01-10'), new Date('2025-01-11'), new Date('2025-01-11')],
    ],
    ['Buyer name', ['Ada', 'Rae', 'Lee']],
    ['Currency code', ['CAD', 'USD', 'CAD']],
  ] as const)('checks omitted %s context across every line of each apparent receipt', (label, values) => {
    const { book, intent, lines } = salesFixture();
    const ledger = book.sheets[1];
    setSavedColumn(ledger, 2, 'Receipt ID', [41001, 41001, 41002]);
    setSavedColumn(ledger, 7, label, [...values]);
    const catalog = buildWorkbookCatalog(book, 1000);
    expect(validateWorkbookIntent(intent, catalog, freshSales).history).toEqual(
      {
        kind: 'rows',
        region: lines.id,
      },
    );
    expect(validateWorkbookIntent(intent, catalog).history).toEqual(
      intent.history,
    );
  });

  it('retains an exact dedicated receipt header subject to context agreement', () => {
    const { book, intent, lines } = salesFixture({ separate: true });
    const header = book.sheets[2];
    header.cells.set('B1', { type: 'text', value: 'Buyer' });
    expect(
      validateWorkbookIntent(
        intent,
        buildWorkbookCatalog(book, 1000),
        freshSales,
      ).history,
    ).toEqual(intent.history);
    header.name = 'Tab 29';
    header.cells.set('A1', { type: 'text', value: 'Numéro de reçu' });
    expect(
      validateWorkbookIntent(
        intent,
        buildWorkbookCatalog(book, 1000),
        freshSales,
      ).history,
    ).toEqual(intent.history);
    header.cells.set('B2', { type: 'text', value: 'Rae' });
    expect(
      validateWorkbookIntent(
        intent,
        buildWorkbookCatalog(book, 1000),
        freshSales,
      ).history,
    ).toEqual({ kind: 'rows', region: lines.id });
  });

  it.each([
    'Currency code',
    'Receipt Currency',
    'Moneda del recibo',
    'Devise de la facture',
    'Rechnungswährung',
  ])('requires linked receipt %s to agree with sales amounts', (label) => {
    const { book, intent, lines } = salesFixture({ separate: true });
    const header = book.sheets[2];
    header.cells.set('C1', { type: 'text', value: label });
    header.cells.set('C2', { type: 'text', value: 'CAD' });
    header.cells.set('C3', { type: 'text', value: 'CAD' });

    const lower = (history: WorkbookIntent['history'], unifiedSales = true) => {
      const catalog = buildWorkbookCatalog(book, 1000);
      const checked = validateWorkbookIntent(
        { ...intent, history },
        catalog,
        freshSales,
      );
      expect(checked.history).toEqual(history);
      const binding = resolveVerifiedWorkbookBindings(catalog, checked);
      if (!binding)
        throw new Error(
          'Expected proved sales amounts and exact workbook links',
        );
      return lowerWorkbookBindings(catalog, checked, binding, { unifiedSales });
    };

    const matching = lower(intent.history);
    expect(matching.design.history.kind).toBe('receipts');
    expect(checkPlan(matching.plan, book).ok).toBe(true);

    header.cells.set('C3', { type: 'text', value: 'USD' });
    expect(() => lower(intent.history)).toThrow(
      expect.objectContaining({
        path: 'source.currencyConflict',
      }),
    );
    header.cells.set('C3', { type: 'text', value: ' usd ' });
    expect(() => lower(intent.history)).toThrow(
      expect.objectContaining({ path: 'source.currencyConflict' }),
    );
    expect(lower(intent.history, false).design.history.kind).toBe('receipts');
    const separate = lower({ kind: 'rows', region: lines.id });
    expect(separate.design.history).toEqual({ kind: 'rows' });
    expect(checkPlan(separate.plan, book)).toMatchObject({
      ok: true,
      facts: { tables: { [lines.key]: { planned: 3 } } },
    });
  });

  it.each([
    'Currency code',
    'Sales currency',
    'Moneda de la venta',
    'Försäljningsvaluta',
  ])('checks inline %s even when omitted from the chosen header columns', (label) => {
    const { book, intent } = salesFixture();
    const ledger = book.sheets[1];
    setSavedColumn(ledger, 2, 'Receipt ID', [41001, 41001, 41002]);
    setSavedColumn(ledger, 7, label, ['CAD', 'CAD', 'USD']);
    const catalog = buildWorkbookCatalog(book, 1000);
    const checked = validateWorkbookIntent(intent, catalog, freshSales);
    expect(checked.history).toEqual(intent.history);
    const binding = resolveVerifiedWorkbookBindings(catalog, checked);
    if (!binding)
      throw new Error('Expected proved inline receipts and sales amounts');
    expect(() =>
      lowerWorkbookBindings(catalog, checked, binding, { unifiedSales: true }),
    ).toThrow(expect.objectContaining({ path: 'source.currencyConflict' }));
  });

  it('ignores exchange rates, explanatory currency notes and unselected source roles', () => {
    const { book, intent } = salesFixture({ separate: true });
    const [stock, , header] = book.sheets;
    header.cells.set('C1', { type: 'text', value: 'Exchange rate' });
    header.cells.set('D1', { type: 'text', value: 'Receipt currency notes' });
    for (const address of ['C2', 'C3', 'D2', 'D3'])
      header.cells.set(address, { type: 'text', value: 'USD' });
    stock.cells.set('C2', { type: 'text', value: 'Receipt currency' });
    for (const address of ['C3', 'C4'])
      stock.cells.set(address, { type: 'text', value: 'USD' });

    const catalog = buildWorkbookCatalog(book, 1000);
    const checked = validateWorkbookIntent(intent, catalog, freshSales);
    expect(checked.history).toEqual(intent.history);
    const binding = resolveVerifiedWorkbookBindings(catalog, checked);
    if (!binding) throw new Error('Expected proved receipts and sales amounts');
    const { design, plan } = lowerWorkbookBindings(catalog, checked, binding, {
      unifiedSales: true,
    });
    expect(design.history.kind).toBe('receipts');
    expect(checkPlan(plan, book).ok).toBe(true);
  });

  it('retains every line when a source group exceeds the restore limit', () => {
    const { book, intent, lines } = salesFixture();
    const ledger = book.sheets[1];
    ledger.cells.set('B4', { type: 'text', value: 'Receipt ID' });
    for (let row = 8; row < 8 + MAX_SALE_LINES - 1; row++) {
      [1, '0001', 'Ada', 'A', 5, 5].forEach((value, column) => {
        ledger.cells.set(row, column + 1, {
          type: typeof value === 'number' ? 'number' : 'text',
          value,
        });
      });
    }
    const catalog = buildWorkbookCatalog(book, 10_000);
    expect(catalog.regions.find(({ id }) => id === lines.id)?.rows).toBe(
      MAX_SALE_LINES + 2,
    );
    expect(validateWorkbookIntent(intent, catalog, freshSales).history).toEqual(
      {
        kind: 'rows',
        region: lines.id,
      },
    );
  });

  it('uses original receipt headers from a separate source once every header has a line', () => {
    const { book, catalog, intent, bindings, receipts } = salesFixture({
      separate: true,
    });
    const resolved = resolveVerifiedWorkbookBindings(catalog, intent);
    expect(resolved?.sales).toEqual(bindings.sales);
    expect(resolved?.history).toEqual(bindings.history);
    expect(resolved?.links).toEqual(expect.arrayContaining(bindings.links));
    expect(resolved?.links).toHaveLength(2);
    const { plan, design } = lowerWorkbookBindings(catalog, intent, bindings);
    const header = plan.tables.find(({ key }) => key === receipts?.key);
    expect(header?.source).toEqual({
      sheet: 'Beställningar',
      range: 'A1:B3',
      headerRow: 1,
    });
    expect(design.history).toMatchObject({
      kind: 'receipts',
      headers: header?.key,
    });
    expect(checkPlan(prepareWorkbookDesign(plan, design).plan, book).ok).toBe(
      true,
    );
  });

  it.each([
    [{ varyHeader: true }, 'attributes that agree'],
    [{ noReceiptRepeats: true }, 'repeated source receipt ID'],
    [{ blankFormula: true }, 'Save the formula results'],
    [{ invalidAmount: true }, 'saved line total'],
  ] as const)('refuses an unproved explicit sales design (%j)', (variant, reason) => {
    const { catalog, intent, bindings } = salesFixture(variant);
    expect(resolveVerifiedWorkbookBindings(catalog, intent)).toBeUndefined();
    expect(() => lowerWorkbookBindings(catalog, intent, bindings)).toThrow(
      reason,
    );
  });

  it('refuses a separate receipt header with no historical line', () => {
    const { book, intent, bindings } = salesFixture({ separate: true });
    book.sheets[2].cells.set('A4', { type: 'text', value: '0004' });
    const catalog = buildWorkbookCatalog(book, 1000);
    expect(resolveVerifiedWorkbookBindings(catalog, intent)).toBeUndefined();
    expect(() => lowerWorkbookBindings(catalog, intent, bindings)).toThrow(
      'at least one verified line',
    );
  });

  it('uses complete exact asset keys and compiles an add-related task without losing the source ID', () => {
    const book = createWorkbook([
      sheet('Appareils', [
        ['Nom', 'Étiquette'],
        ['Grue', 'L-002'],
        ['Pompe', 'L-004'],
      ]),
      sheet('Entretiens', [
        ['Étiquette du bien', 'Action', 'Coût'],
        ['L-002', 'Révision', 41.5],
        ['L-004', 'Inspection', 0],
      ]),
    ]);
    const catalog = buildWorkbookCatalog(book, 1000);
    const [assets, jobs] = catalog.regions;
    const intent = intentFor(catalog);
    intent.regions[1].role = 'related';
    intent.tasks.push({
      key: 'add_service',
      label: 'Add service',
      kind: 'related',
      region: jobs.id,
      parent: assets.id,
    });
    const lookup = { region: assets.id, column: assets.columns[1].id };
    const link = {
      fromRegion: jobs.id,
      fromColumn: jobs.columns[0].id,
      toRegion: assets.id,
      toColumn: lookup.column,
    };
    const bindings = { ...emptyBindings, lookups: [lookup], links: [link] };
    intent.tasks.push({ ...intent.tasks[1], key: 'record_service' });
    expect(resolveVerifiedWorkbookBindings(catalog, intent)).toEqual(bindings);
    const { plan, design } = lowerWorkbookBindings(catalog, intent, bindings);
    const task = design.tasks.find(({ key }) => key === 'add_service');
    expect(task?.parentField).toBe('etiquette_du_bien_link');
    const loaded = [...planLoad(plan, book).batches()].find(
      (batch) => batch.table === jobs.key,
    )?.records;
    expect(loaded?.[0]).toMatchObject({
      values: { etiquette_du_bien: 'L-002', cout: 41.5 },
      references: { etiquette_du_bien_link: { key: ['L-002'] } },
    });
    expect(checkPlan(plan, book).ok).toBe(true);
    book.sheets[1].cells.set('D1', { type: 'text', value: 'Appareil' });
    book.sheets[1].cells.set('D2', { type: 'text', value: 'Grue' });
    book.sheets[1].cells.set('D3', { type: 'text', value: 'Pompe' });
    const withTwoLinks = buildWorkbookCatalog(book, 1000);
    expect(
      resolveVerifiedWorkbookBindings(withTwoLinks, intent),
    ).toBeUndefined();
    expect(
      resolveVerifiedWorkbookBindings(withTwoLinks, intentFor(withTwoLinks)),
    ).toEqual(emptyBindings);
    expect(() =>
      lowerWorkbookBindings(catalog, intent, {
        ...bindings,
        links: [{ ...link, fromColumn: jobs.columns[1].id }],
      }),
    ).toThrow(WorkbookBindingError);
  });

  it('preserves contact rows and exact lexical identifiers without inferring sales, receipts, or deduplication', () => {
    const book = createWorkbook([
      sheet('連絡先', [
        ['Name', 'Phone', 'Subscribed'],
        ['Ren', '000072', { type: 'boolean', value: true }],
        ['Ren', '000072', { type: 'boolean', value: true }],
        ['Ada', '9999999999999999', null],
      ]),
    ]);
    const catalog = buildWorkbookCatalog(book, 1000);
    const intent = intentFor(catalog);
    expect(resolveVerifiedWorkbookBindings(catalog, intent)).toEqual(
      emptyBindings,
    );
    const { plan, design } = lowerWorkbookBindings(
      catalog,
      intent,
      emptyBindings,
    );
    const [result] = [...planLoad(plan, book).batches()];
    expect(result.records.map(({ values }) => values.phone)).toEqual([
      '000072',
      '000072',
      '9999999999999999',
    ]);
    expect(design.sales).toBeUndefined();
    expect(design.history).toEqual({ kind: 'rows' });
    expect(plan.reports).toBeUndefined();
    expect(() =>
      lowerWorkbookBindings(catalog, intent, {
        ...emptyBindings,
        lookups: [
          {
            region: catalog.regions[0].id,
            column: catalog.regions[0].columns[1].id,
          },
        ],
      }),
    ).toThrow('complete, unique');
  });

  it('uses the selected receipt ID even when other complete keys repeat', () => {
    const { catalog, intent, lines, receipt } = salesFixture();
    intent.sales = null;
    intent.history = { kind: 'receipts', region: lines.id };
    expect(
      catalog.receiptGroups.filter(({ region }) => region === lines.id).length,
    ).toBeGreaterThan(1);
    expect(resolveVerifiedWorkbookBindings(catalog, intent)).toBeUndefined();
    intent.history.receipt = receipt.id;
    expect(resolveVerifiedWorkbookBindings(catalog, intent)).toEqual({
      ...emptyBindings,
      history: { receipt: receipt.id, headerColumns: [receipt.id] },
    });
  });

  it('refuses a receipt with a conflicting unclassified field even if the binding omits it', () => {
    const { catalog, intent, bindings, receipt } = salesFixture({
      varyHeader: true,
    });
    if (intent.history?.kind !== 'receipts' || !bindings.history)
      throw new Error('Missing selected fixture receipts');
    intent.history.headerColumns = [receipt.id];
    bindings.history.headerColumns = [receipt.id];
    expect(resolveVerifiedWorkbookBindings(catalog, intent)).toBeUndefined();
    expect(() => lowerWorkbookBindings(catalog, intent, bindings)).toThrow(
      '“Köpare” varies within a receipt',
    );
    intent.history = { kind: 'rows', region: intent.history.region };
    expect(resolveVerifiedWorkbookBindings(catalog, intent)?.sales).toEqual(
      bindings.sales,
    );
  });

  it.each([
    ['USD', 2, 'Use the currency identified'],
    ['XYZ', 2, 'Use the currency identified'],
    ['CAD', 4, 'Use the standard number of decimal places'],
    ['CAD', 0, 'Use the standard number of decimal places'],
  ] as const)('refuses model binding with an unsupported %s currency or %i scale', (currency, scale, message) => {
    const { catalog, intent, bindings } = salesFixture();
    const sales = bindings.sales;
    if (!sales) throw new Error('Missing fixture sales binding');
    expect(() =>
      lowerWorkbookBindings(catalog, intent, {
        ...bindings,
        sales: { ...sales, currency, scale },
      }),
    ).toThrow(message);
  });

  it('fills missing source currency only from the typed owner declaration', () => {
    const { book, intent, bindings } = salesFixture();
    const ledger = book.sheets[1];
    ledger.cells.set('E4', { type: 'text', value: 'Styckpris' });
    [5, 8, 5].forEach((value, index) => {
      ledger.cells.set(index + 5, 5, {
        type: 'number',
        value,
        formatKind: 'currency',
        numberFormat: '$0.00',
      });
    });
    const catalog = buildWorkbookCatalog(book, 1000);
    expect(resolveVerifiedWorkbookBindings(catalog, intent)).toBeUndefined();
    expect(() => lowerWorkbookBindings(catalog, intent, bindings)).toThrow(
      expect.objectContaining({ path: 'source.currency' }),
    );

    const options = { ownerCurrency: 'CAD' };
    expect(resolveVerifiedWorkbookBindings(catalog, intent, options)).toEqual(
      bindings,
    );
    const { plan } = lowerWorkbookBindings(catalog, intent, bindings, options);
    const amounts = plan.tables.flatMap(({ fields }) =>
      fields.filter(({ type }) => type === 'money').map(({ money }) => money),
    );
    expect(amounts).toEqual([
      { currency: 'CAD', scale: 2 },
      { currency: 'CAD', scale: 2 },
    ]);
    expect(checkPlan(plan, book).ok).toBe(true);
    const sales = bindings.sales;
    if (!sales) throw new Error('Missing fixture sales binding');
    expect(() =>
      lowerWorkbookBindings(
        catalog,
        intent,
        { ...bindings, sales: { ...sales, currency: 'USD' } },
        options,
      ),
    ).toThrow(expect.objectContaining({ path: 'bindings.sales.currency' }));
  });

  it('preserves explicit workbook currency and refuses conflicting declarations and amounts', () => {
    const { book, catalog, intent, bindings } = salesFixture();
    const agreed = { ownerCurrency: 'CAD' };
    expect(resolveVerifiedWorkbookBindings(catalog, intent, agreed)).toEqual(
      bindings,
    );
    expect(lowerWorkbookBindings(catalog, intent, bindings, agreed)).toEqual(
      lowerWorkbookBindings(catalog, intent, bindings),
    );

    const conflict = { ownerCurrency: 'USD' };
    expect(
      resolveVerifiedWorkbookBindings(catalog, intent, conflict),
    ).toBeUndefined();
    expect(() =>
      lowerWorkbookBindings(catalog, intent, bindings, conflict),
    ).toThrow(expect.objectContaining({ path: 'source.currencyConflict' }));

    book.sheets[1].cells.set('F4', { type: 'text', value: 'Belopp (USD)' });
    const mixed = buildWorkbookCatalog(book, 1000);
    for (const options of [undefined, agreed, conflict]) {
      expect(
        resolveVerifiedWorkbookBindings(mixed, intent, options),
      ).toBeUndefined();
      expect(() =>
        lowerWorkbookBindings(mixed, intent, bindings, options),
      ).toThrow(expect.objectContaining({ path: 'source.currencyConflict' }));
    }
  });

  it.each([
    'XYZ',
    'cad',
    ' CAD ',
    '$',
    '',
  ])('refuses unsupported or malformed owner currency %s', (ownerCurrency) => {
    const { catalog, intent, bindings } = salesFixture();
    expect(
      resolveVerifiedWorkbookBindings(catalog, intent, { ownerCurrency }),
    ).toBeUndefined();
    expect(() =>
      lowerWorkbookBindings(catalog, intent, bindings, { ownerCurrency }),
    ).toThrow(expect.objectContaining({ path: 'owner.currency' }));
  });

  it('uses the declared currency scale without changing the source amounts', () => {
    const { book, intent, bindings, lines, total } = salesFixture();
    const ledger = book.sheets[1];
    ledger.cells.set('E4', { type: 'text', value: 'Styckpris' });
    [5.125, 8, 5].forEach((value, index) => {
      ledger.cells.set(index + 5, 5, {
        type: 'number',
        value,
        formatKind: 'currency',
        numberFormat: '$0.00',
      });
    });
    ledger.cells.set('F5', { type: 'number', value: 10.25, formula });
    const catalog = buildWorkbookCatalog(book, 1000);
    const sales = bindings.sales;
    if (!sales) throw new Error('Missing fixture sales binding');
    const options = { ownerCurrency: 'KWD' };
    const precise = {
      ...bindings,
      sales: { ...sales, currency: 'KWD', scale: 3 },
    };
    expect(resolveVerifiedWorkbookBindings(catalog, intent, options)).toEqual(
      precise,
    );
    const { plan } = lowerWorkbookBindings(catalog, intent, precise, options);
    const proof = checkPlan(plan, book);
    expect(proof.ok).toBe(true);
    expect(proof.facts.sums[lines.key][total.key]).toBe(23250);
    expect(() =>
      lowerWorkbookBindings(
        catalog,
        intent,
        { ...precise, sales: { ...precise.sales, scale: 2 } },
        options,
      ),
    ).toThrow(expect.objectContaining({ path: 'bindings.sales.scale' }));
    expect(() =>
      lowerWorkbookBindings(catalog, intent, bindings, {
        ownerCurrency: 'CAD',
      }),
    ).toThrow(expect.objectContaining({ path: 'bindings.sales.unitPrice' }));
  });

  it('requires an explicit currency and leaves ambiguous numeric assignments open', () => {
    const { book, intent } = salesFixture();
    const [stock, ledger] = book.sheets;
    ledger.cells.set('E4', { type: 'text', value: 'Styckpris' });
    expect(
      resolveVerifiedWorkbookBindings(buildWorkbookCatalog(book, 1000), intent),
    ).toBeUndefined();
    for (const [row, value] of [
      [5, 5],
      [6, 8],
      [7, 5],
    ]) {
      ledger.cells.set(row, 5, {
        type: 'number',
        value,
        formatKind: 'currency',
        numberFormat: '[$CAD]0.00',
      });
    }
    const resolved = resolveVerifiedWorkbookBindings(
      buildWorkbookCatalog(book, 1000),
      intent,
    );
    expect(resolved?.sales).toMatchObject({ currency: 'CAD', scale: 2 });
    ledger.cells.set('F4', { type: 'text', value: 'Belopp (USD)' });
    expect(
      resolveVerifiedWorkbookBindings(buildWorkbookCatalog(book, 1000), intent),
    ).toBeUndefined();
    ledger.cells.set('F4', { type: 'text', value: 'Belopp' });
    stock.cells.set('C2', { type: 'text', value: 'Andra' });
    stock.cells.set('C3', { type: 'number', value: 3 });
    stock.cells.set('C4', { type: 'number', value: 4 });
    const ambiguous = buildWorkbookCatalog(book, 1000);
    expect(resolveVerifiedWorkbookBindings(ambiguous, intent)).toBeUndefined();
    expect(
      resolveVerifiedWorkbookBindings(ambiguous, intent, {
        ownerCurrency: 'CAD',
      }),
    ).toBeUndefined();
  });

  it('uses only the exact verified stock balance selected by its source column ID', () => {
    const { book, opening, intent, bindings, lines } = salesFixture();
    const stock = book.sheets[0];
    stock.cells.set('C2', { type: 'text', value: 'Andra' });
    stock.cells.set('C3', { type: 'number', value: 3 });
    stock.cells.set('C4', { type: 'number', value: 4 });
    const catalog = buildWorkbookCatalog(book, 1000);
    const region = catalog.regions.find(({ id }) => id === opening.id);
    if (!region) throw new Error('Missing opening stock fixture');
    const [sku, onHand, alternate] = region.columns;
    const excluded = new Set([sku.id]);
    expect(verifiedWorkbookStockColumns(catalog, region, excluded)).toEqual([
      onHand,
      alternate,
    ]);
    expect(resolveVerifiedWorkbookBindings(catalog, intent)).toBeUndefined();
    expect(
      resolveVerifiedWorkbookBindings(catalog, intent, {
        onHandColumn: onHand.id,
      }),
    ).toEqual(bindings);
    expect(
      resolveVerifiedWorkbookBindings(catalog, intent, {
        onHandColumn: alternate.id,
      })?.sales,
    ).toEqual({ ...bindings.sales, onHand: alternate.id });

    for (const onHandColumn of ['unknown', sku.id, lines.columns[0].id]) {
      expect(
        resolveVerifiedWorkbookBindings(catalog, intent, { onHandColumn }),
      ).toBeUndefined();
    }
    stock.cells.set('C4', { type: 'number', value: -1 });
    const negative = buildWorkbookCatalog(book, 1000);
    expect(resolveVerifiedWorkbookBindings(negative, intent)).toEqual(bindings);
    expect(
      resolveVerifiedWorkbookBindings(negative, intent, {
        onHandColumn: alternate.id,
      }),
    ).toBeUndefined();
  });

  it('leaves the amount role unresolved when two prices exactly match every saved total', () => {
    const { book, intent } = salesFixture();
    const ledger = book.sheets[1];
    ledger.cells.set('A5', { type: 'number', value: 1 });
    ledger.cells.set('F5', { type: 'number', value: 5, formula });
    expect(
      resolveVerifiedWorkbookBindings(buildWorkbookCatalog(book, 1000), intent),
    ).toBeUndefined();
  });

  it('binds grouped money totals and source row counts to checked report specs', () => {
    const { catalog, intent, bindings, opening, lines, product, total } =
      salesFixture();
    intent.reports = [
      {
        key: 'sale_totals',
        label: 'Totals by product',
        region: lines.id,
        operation: 'sum',
        field: total.id,
        groupBy: product.id,
      },
      {
        key: 'item_count',
        label: 'Stock items',
        region: opening.id,
        operation: 'count',
      },
    ];
    const lowered = lowerWorkbookBindings(catalog, intent, bindings);
    expect(lowered.plan.reports).toMatchObject([
      {
        key: 'sale_totals',
        spec: {
          source: lines.key,
          measures: [{ fn: 'sum', field: total.key }],
          dimensions: [{ field: product.key }],
        },
      },
      {
        key: 'item_count',
        spec: {
          source: opening.key,
          measures: [{ fn: 'count' }],
          dimensions: [],
        },
      },
    ]);
    intent.reports[0].field = product.id;
    expect(() => lowerWorkbookBindings(catalog, intent, bindings)).toThrow(
      'sum report needs a numeric field',
    );
    intent.reports[0].field = total.id;
    intent.reports[1].key = 'sale_totals';
    expect(() => lowerWorkbookBindings(catalog, intent, bindings)).toThrow(
      'unique key',
    );
  });

  it('refuses ambiguous headers and does not omit a recognized workbook total row', () => {
    expect(() =>
      buildWorkbookCatalog(
        createWorkbook([
          sheet('No headers', [
            [1, 2],
            [3, 4],
          ]),
        ]),
        1000,
      ),
    ).toThrow(WorkbookCatalogError);
    const totals = createWorkbook([
      sheet('Counts', [
        ['Name', 'Count'],
        ['First', 2],
        ['Second', 3],
        [
          'Total',
          {
            type: 'number',
            value: 5,
            formula: {
              ...formula,
              text: 'SUM(B2:B3)',
              functions: ['SUM'],
              references: [
                {
                  range: { start: { row: 2, col: 2 }, end: { row: 3, col: 2 } },
                  absolute: {
                    startRow: false,
                    startCol: false,
                    endRow: false,
                    endCol: false,
                  },
                },
              ],
            },
          },
        ],
      ]),
    ]);
    const catalog = buildWorkbookCatalog(totals, 1000);
    const result = lowerWorkbookBindings(
      catalog,
      intentFor(catalog),
      emptyBindings,
    );
    expect(catalog.regions[0]).toMatchObject({ rows: 3, summaryRows: [4] });
    expect(
      [...planLoad(result.plan, totals).batches()][0].records,
    ).toHaveLength(3);
  });

  it('tracks only the coordinates of a detached title above an independent table', () => {
    const title = 'Private review heading';
    const book = createWorkbook([
      sheet('Entretiens', [
        [title],
        [],
        [],
        [null, null, null, 'Étiquette', 'Action'],
        [null, null, null, 'L-002', 'Révision'],
        [null, null, null, 'L-004', 'Inspection'],
      ]),
    ]);
    const catalog = buildWorkbookCatalog(book, 1000);
    expect(catalog.captions).toEqual([{ sheet: 'Entretiens', range: 'A1:A1' }]);
    expect(JSON.stringify(catalog)).not.toContain(title);
    expect(intentVariables(catalog).evidence).not.toContain(title);
    const intent = intentFor(catalog);
    const { plan } = lowerWorkbookBindings(catalog, intent, emptyBindings);
    expect(plan.tables[0].source.range).toBe('D4:E6');
    expect(checkPlan(plan, book).ok).toBe(true);
    const [loaded] = [...planLoad(plan, book).batches()];
    expect(loaded.records.map(({ sourceRow }) => sourceRow)).toEqual([5, 6]);
  });

  it.each([
    ['standalone text', [['Note']]],
    ['below a table', [['Name', 'Count'], ['First', 1], [], ['Note']]],
    [
      'on the table header row',
      [
        ['Note', null, 'Name', 'Count'],
        [null, null, 'First', 1],
      ],
    ],
    [
      'a two-cell key-value row',
      [['Note', 'Value'], [], [], ['Name', 'Count'], ['First', 1]],
    ],
    [
      'without a blank row',
      [['Note'], [null, 'Name', 'Count'], [null, 'First', 1]],
    ],
    [
      'a computed title',
      [
        [{ type: 'text', value: 'Note', formula }],
        [],
        [],
        ['Name', 'Count'],
        ['First', 1],
      ],
    ],
  ] satisfies [
    string,
    (string | number | null | Cell)[][],
  ][])('refuses to exclude %s as a caption', (_name, rows) => {
    expect(() =>
      buildWorkbookCatalog(createWorkbook([sheet('Source', rows)]), 1000),
    ).toThrow(WorkbookCatalogError);
  });
});
