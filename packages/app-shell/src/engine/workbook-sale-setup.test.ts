import { checkPlan } from '@happyvertical/smrt-spreadsheets/import';
import {
  type Cell,
  createSheet,
  createWorkbook,
} from '@happyvertical/spreadsheets';
import { describe, expect, it } from 'vitest';
import {
  lowerWorkbookBindings,
  resolveVerifiedWorkbookBindings,
} from './workbook-binding.ts';
import { buildWorkbookCatalog } from './workbook-catalog.ts';
import type { WorkbookIntent } from './workbook-intent.ts';
import {
  discoverWorkbookSaleSetups,
  resolveWorkbookSaleSetup,
} from './workbook-sale-setup.ts';

type Value = string | number | Cell | null;

function sheet(label: string, rows: Value[][]) {
  const result = createSheet(label);
  for (const [row, values] of rows.entries())
    for (const [column, value] of values.entries()) {
      if (value === null) continue;
      result.cells.set(
        row + 1,
        column + 1,
        typeof value === 'object'
          ? value
          : { value, type: typeof value === 'number' ? 'number' : 'text' },
      );
    }
  return result;
}

function money(value: number): Cell {
  return {
    value,
    type: 'number',
    formatKind: 'currency',
    numberFormat: '$0.00',
  };
}

function salesFixture({
  explicitCurrency,
  duplicateKeys = false,
  competingKeys = false,
  badTotal = false,
  ambiguousQuantity = false,
  missingProduct = false,
  duplicateLabels = false,
}: {
  explicitCurrency?: string;
  duplicateKeys?: boolean;
  competingKeys?: boolean;
  badTotal?: boolean;
  ambiguousQuantity?: boolean;
  missingProduct?: boolean;
  duplicateLabels?: boolean;
} = {}) {
  const cost = explicitCurrency ? `Rate (${explicitCurrency})` : 'Rate';
  const stock = sheet('Warehouse list', [
    [
      'Item',
      'Opening tally',
      duplicateLabels ? 'Opening tally' : 'Restock target',
      'Negative',
      'Empty',
      'Fraction',
      ...(competingKeys ? ['Alternate item'] : []),
    ],
    ['X54', 40, 10, -1, 3, 0.5, ...(competingKeys ? ['K63'] : [])],
    [
      duplicateKeys ? 'X54' : 'K63',
      32,
      8,
      -2,
      null,
      0.5,
      ...(competingKeys ? ['X54'] : []),
    ],
    ['A22', 23, 7, 3, 2, 0.25, ...(competingKeys ? ['A22'] : [])],
  ]);
  const sales = sheet('Dispatch entries', [
    [
      'Item',
      'Number',
      cost,
      'Extension',
      'Ticket',
      ...(ambiguousQuantity ? ['Second number'] : []),
    ],
    [
      missingProduct ? 'B18' : 'X54',
      2,
      money(4.25),
      money(8.5),
      'D91',
      ...(ambiguousQuantity ? [2] : []),
    ],
    [
      'K63',
      1,
      money(2.5),
      money(badTotal ? 3.25 : 2.5),
      'D91',
      ...(ambiguousQuantity ? [1] : []),
    ],
    [
      'X54',
      3,
      money(4.25),
      money(12.75),
      'D92',
      ...(ambiguousQuantity ? [3] : []),
    ],
  ]);
  const notes = sheet('Notes', [
    ['Person', 'Note'],
    ['Mira', 'Sent a copy'],
    ['Arun', 'Confirmed'],
  ]);
  const book = createWorkbook([stock, sales, notes]);
  const catalog = buildWorkbookCatalog(book, 1000);
  const [opening, history, other] = catalog.regions;
  const prior: WorkbookIntent = {
    version: 1,
    goal: 'Review everything saved in the file',
    activities: [
      {
        label: 'Review rows together',
        status: 'observed',
        evidence: [{ region: opening.id }],
      },
    ],
    questions: ['Who should check the notes?'],
    regions: [
      {
        region: opening.id,
        label: 'Warehouse',
        role: 'primary',
        visibility: 'visible',
      },
      {
        region: history.id,
        label: 'Dispatch',
        role: 'primary',
        visibility: 'visible',
      },
      {
        region: other.id,
        label: 'Owner notes',
        role: 'primary',
        visibility: 'visible',
      },
    ],
    tasks: [
      {
        kind: 'browse',
        key: 'browse_stock',
        label: 'Browse stock',
        region: opening.id,
      },
    ],
    history: null,
    sales: null,
  };
  return { book, catalog, opening, history, other, prior };
}

function selectFirst(
  catalog: ReturnType<typeof buildWorkbookCatalog>,
  prior?: WorkbookIntent,
) {
  const [setup] = discoverWorkbookSaleSetups(catalog, prior);
  if (!setup) throw new Error('Missing a workbook sales setup');
  return {
    key: setup.key,
    onHandColumn: setup.balances[0].key,
    currency: 'CAD',
  };
}

describe('workbook sales setup', () => {
  it('proves sales from explicitly chosen stock and currency without an accepted design', () => {
    const { catalog, book, opening, history, other } = salesFixture();
    expect(discoverWorkbookSaleSetups(catalog)).toEqual([
      {
        key: `${history.id}:${opening.id}`,
        sourceLabel: 'Dispatch entries',
        targetLabel: 'Warehouse list',
        balances: [
          { key: opening.columns[1].id, label: 'Opening tally' },
          { key: opening.columns[2].id, label: 'Restock target' },
        ],
      },
    ]);
    const selection = selectFirst(catalog);
    const setup = resolveWorkbookSaleSetup(catalog, selection);
    if (!setup) throw new Error('Missing proved sales setup');
    expect(setup.intent).toMatchObject({
      sales: { stockRegion: opening.id, historyRegion: history.id },
      history: { kind: 'rows', region: history.id },
      regions: [
        { region: opening.id, role: 'primary' },
        { region: history.id, role: 'history' },
        { region: other.id, role: 'reference' },
      ],
    });
    expect(setup.bindings).toMatchObject({
      history: null,
      sales: { currency: 'CAD', scale: 2, onHand: opening.columns[1].id },
    });
    expect(
      resolveVerifiedWorkbookBindings(catalog, setup.intent),
    ).toBeUndefined();
    const { plan, design } = lowerWorkbookBindings(
      catalog,
      setup.intent,
      setup.bindings,
      { ownerCurrency: selection.currency },
    );
    expect(design.history).toEqual({ kind: 'rows' });
    const proved = checkPlan(plan, book);
    expect(proved.ok).toBe(true);
    expect(proved.facts.tables[history.key].planned).toBe(3);
    expect(proved.facts.sums[opening.key][opening.columns[1].key]).toBe(95);

    const alternate = resolveWorkbookSaleSetup(catalog, {
      ...selection,
      onHandColumn: opening.columns[2].id,
    });
    expect(alternate?.bindings.sales?.onHand).toBe(opening.columns[2].id);
  });

  it('preserves a Browse design and removes only incompatible history writes', () => {
    const { catalog, opening, history, other, prior } = salesFixture();
    prior.tasks.push(
      {
        kind: 'create',
        key: 'add_dispatch',
        label: 'Add dispatch',
        region: history.id,
      },
      { kind: 'create', key: 'add_note', label: 'Add note', region: other.id },
    );
    const original = structuredClone(prior);
    const selection = selectFirst(catalog, prior);
    const result = resolveWorkbookSaleSetup(catalog, selection, prior);
    expect(result?.intent).toMatchObject({
      goal: original.goal,
      questions: original.questions,
      activities: original.activities,
      regions: [
        original.regions[0],
        { ...original.regions[1], role: 'history' },
        original.regions[2],
      ],
      tasks: [original.tasks[0], original.tasks[2]],
      history: { kind: 'rows', region: history.id },
      sales: { stockRegion: opening.id, historyRegion: history.id },
    });
    expect(prior).toEqual(original);
  });

  it('retains the separate source rows when a partially designed sale grouped by a ticket', () => {
    const { catalog, opening, history, prior } = salesFixture();
    prior.regions[1].role = 'history';
    prior.sales = { stockRegion: opening.id, historyRegion: history.id };
    prior.history = {
      kind: 'receipts',
      region: history.id,
      receipt: history.columns[4].id,
    };
    const selection = selectFirst(catalog, prior);
    expect(resolveWorkbookSaleSetup(catalog, selection, prior)).toMatchObject({
      intent: { history: { kind: 'rows', region: history.id } },
      bindings: { history: null },
    });
  });

  it('requires the offered pair and column and an exact ISO currency', () => {
    const { catalog, opening, history } = salesFixture();
    const selection = selectFirst(catalog);
    for (const choice of [
      { ...selection, key: `${opening.id}:${history.id}` },
      { ...selection, onHandColumn: history.columns[0].id },
      { ...selection, onHandColumn: opening.columns[0].id },
      { ...selection, onHandColumn: opening.columns[3].id },
      { ...selection, currency: 'cad' },
      { ...selection, currency: 'XXX' },
      { ...selection, currency: 'JPY' },
    ])
      expect(resolveWorkbookSaleSetup(catalog, choice)).toBeUndefined();
  });

  it('declines a currency that conflicts with explicit source evidence', () => {
    const { catalog } = salesFixture({ explicitCurrency: 'USD' });
    const selection = selectFirst(catalog);
    expect(resolveWorkbookSaleSetup(catalog, selection)).toBeUndefined();
    expect(
      resolveWorkbookSaleSetup(catalog, { ...selection, currency: 'USD' })
        ?.bindings.sales?.currency,
    ).toBe('USD');
  });

  it.each([
    { duplicateKeys: true },
    { competingKeys: true },
    { missingProduct: true },
    { duplicateLabels: true },
  ])('declines ambiguous or unmatched source layouts (%j)', (options) => {
    const { catalog } = salesFixture(options);
    expect(discoverWorkbookSaleSetups(catalog)).toEqual([]);
  });

  it.each([
    { badTotal: true },
    { ambiguousQuantity: true },
  ])('requires exact unique full-row amount bindings (%j)', (options) => {
    const { catalog } = salesFixture(options);
    expect(
      resolveWorkbookSaleSetup(catalog, selectFirst(catalog)),
    ).toBeUndefined();
  });

  it('preserves unrelated history and reports and replaces incompatible sales amount reports', () => {
    const { catalog, other, history, prior } = salesFixture();
    const unrelated: WorkbookIntent = {
      ...prior,
      history: { kind: 'rows', region: other.id },
      regions: prior.regions.map((r) =>
        r.region === other.id ? { ...r, role: 'history' } : r,
      ),
    };
    const reference: WorkbookIntent = {
      ...prior,
      regions: prior.regions.map((r) =>
        r.region === history.id ? { ...r, role: 'reference' } : r,
      ),
    };
    expect(discoverWorkbookSaleSetups(catalog, unrelated)).toEqual([]);
    const selection = selectFirst(catalog, reference);
    expect(
      resolveWorkbookSaleSetup(catalog, selection, reference)?.intent.regions[1]
        .role,
    ).toBe('history');
    const report: WorkbookIntent = {
      ...prior,
      reports: [
        {
          key: 'count_other_records',
          label: 'Count other records',
          region: other.id,
          operation: 'count',
        },
        {
          key: 'dispatch_amounts',
          label: 'Total dispatch amounts',
          region: history.id,
          operation: 'sum',
          field: history.columns[3].id,
        },
      ],
    };
    expect(
      resolveWorkbookSaleSetup(catalog, selectFirst(catalog, report), report)
        ?.intent.reports,
    ).toEqual(report.reports?.slice(0, 1));
  });

  it('does not invent sales for unrelated contacts', () => {
    const book = createWorkbook([
      sheet('Contacts', [
        ['Name', 'Email'],
        ['Mira', 'mira@example.com'],
        ['Arun', 'arun@example.com'],
      ]),
    ]);
    expect(
      discoverWorkbookSaleSetups(buildWorkbookCatalog(book, 1000)),
    ).toEqual([]);
  });
});
