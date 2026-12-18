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
import {
  buildWorkbookCatalog,
  type WorkbookCatalog,
} from './workbook-catalog.ts';
import type { WorkbookIntent } from './workbook-intent.ts';
import { deriveWorkbookOperationChoices } from './workbook-operation-choices.ts';

function sheet(name: string, rows: (string | number | Cell | null)[][]) {
  const sheet = createSheet(name);
  for (const [row, values] of rows.entries()) {
    for (const [col, value] of values.entries()) {
      if (value === null) continue;
      sheet.cells.set(
        row + 1,
        col + 1,
        typeof value === 'object'
          ? value
          : { type: typeof value === 'number' ? 'number' : 'text', value },
      );
    }
  }
  return sheet;
}

function browse(catalog: WorkbookCatalog): WorkbookIntent {
  const first = catalog.regions[0].id;
  return {
    version: 1,
    goal: 'Continue working with source records',
    activities: [
      {
        label: 'Browse records',
        status: 'observed',
        evidence: [{ region: first }],
      },
    ],
    questions: ['What should we record next?'],
    regions: catalog.regions.map(({ id }) => ({
      region: id,
      role: 'primary',
      visibility: 'visible',
    })),
    tasks: [
      {
        key: 'browse_source',
        label: 'Browse records',
        kind: 'browse',
        region: first,
      },
    ],
    sales: null,
    history: null,
  };
}

function fixture(sheets: Parameters<typeof createWorkbook>[0]) {
  const book = createWorkbook(sheets);
  const catalog = buildWorkbookCatalog(book, 1000);
  const intent = browse(catalog);
  return { book, catalog, intent };
}

function salesFixture({
  missingLink = false,
  ambiguous = false,
  currency = 'code',
  extraLedger = false,
}: {
  missingLink?: boolean;
  ambiguous?: boolean;
  currency?: 'code' | 'symbol' | 'unmarked';
  extraLedger?: boolean;
} = {}) {
  const price = (value: number): number | Cell =>
    currency !== 'symbol'
      ? value
      : {
          type: 'number',
          value,
          formatKind: 'currency',
          numberFormat: '$0.00',
        };
  const opening = sheet('Opening balance', [
    ['Parcel', 'Available'],
    ['S-4', 20],
    ['S-9', 18],
    ['S-7', 12],
  ]);
  const ledgerRows = [
    [
      currency === 'code' ? 'Rate (CAD)' : 'Rate',
      'Units',
      'Parcel',
      'Slip',
      'Buyer',
      'Line value',
    ],
    [price(5.25), 2, missingLink ? 'S-0' : 'S-4', '0005', 'Zia', 10.5],
    [price(8.7), 1, 'S-9', '0005', 'Zia', 8.7],
    [price(5.25), 3, 'S-4', '0008', 'Tao', 15.75],
  ];
  const lines = sheet('Dispatch ledger', ledgerRows);
  const sheets = [opening, lines];
  if (ambiguous) {
    opening.cells.set(1, 3, { type: 'text', value: 'Other parcel ID' });
    for (const [i, value] of ['S-9', 'S-4', 'S-7'].entries())
      opening.cells.set(i + 2, 3, { type: 'text', value });
  }
  if (extraLedger) sheets.push(sheet('Other dispatch ledger', ledgerRows));
  const result = fixture(sheets);
  return {
    ...result,
    opening: result.catalog.regions[0],
    lines: result.catalog.regions[1],
  };
}

function serviceFixture({ alternate = false } = {}) {
  return fixture([
    sheet('Workshop machines', [
      ['Asset tag', 'Name'],
      ['M-22', 'Cutter'],
      ['M-24', 'Lathe'],
      ['M-29', 'Press'],
    ]),
    sheet('Service records', [
      ['Machine tag', 'Action'],
      ['M-22', 'Remove dust'],
      ['M-24', 'Replace belt'],
      ['M-22', 'Change oil'],
    ]),
    ...(alternate
      ? [
          sheet('Storage groups', [
            ['Group tag', 'Name'],
            ['M-22', 'East'],
            ['M-24', 'West'],
            ['M-29', 'South'],
          ]),
        ]
      : []),
  ]);
}

function expectChecked(
  { book, catalog }: Pick<ReturnType<typeof fixture>, 'book' | 'catalog'>,
  intent: WorkbookIntent,
) {
  const bindings = resolveVerifiedWorkbookBindings(catalog, intent);
  if (!bindings) throw new Error('Missing verified workbook bindings');
  const { plan, design } = lowerWorkbookBindings(catalog, intent, bindings);
  expect(checkPlan(plan, book)).toMatchObject({ ok: true, findings: [] });
  return { bindings, design, plan };
}

describe('workbook operation choices', () => {
  it('offers stock-backed posting for a browse design and keeps historical rows separate', () => {
    const result = salesFixture();
    const { opening, lines, intent, catalog } = result;
    const original = structuredClone(intent);
    const choices = deriveWorkbookOperationChoices(catalog, intent);
    expect(choices).toEqual([
      {
        key: `sale:${lines.id}:${opening.id}`,
        kind: 'sale',
        sourceLabel: 'Dispatch ledger',
        targetLabel: 'Opening balance',
        intent: {
          ...original,
          sales: { stockRegion: opening.id, historyRegion: lines.id },
          history: { region: lines.id, kind: 'rows' },
          regions: [
            original.regions[0],
            { ...original.regions[1], role: 'history' },
          ],
        },
      },
    ]);
    expect(intent).toEqual(original);
    expect(deriveWorkbookOperationChoices(catalog, intent)).toEqual(choices);
    const { bindings, design, plan } = expectChecked(result, choices[0].intent);
    expect(bindings?.sales).toMatchObject({ currency: 'CAD', scale: 2 });
    expect(design.history).toEqual({ kind: 'rows' });
    expect(plan.tables).toHaveLength(2);
  });

  it.each([
    'related',
    'reference',
  ] as const)('offers a verified sale when a browse-only design calls the source %s', (role) => {
    const result = salesFixture();
    const { catalog, intent, lines } = result;
    intent.regions[1].role = role;
    const [choice, ...others] = deriveWorkbookOperationChoices(catalog, intent);
    expect(others).toEqual([]);
    expect(choice).toMatchObject({
      kind: 'sale',
      intent: {
        history: { kind: 'rows', region: lines.id },
        regions: [intent.regions[0], { ...intent.regions[1], role: 'history' }],
      },
    });
    expect(intent.regions[1].role).toBe(role);
    expectChecked(result, choice.intent);
  });

  it('preserves an explicitly selected and provable receipt grouping', () => {
    const result = salesFixture();
    const { catalog, intent, lines } = result;
    intent.regions[1].role = 'history';
    intent.history = {
      region: lines.id,
      kind: 'receipts',
      receipt: lines.columns[3].id,
      headerColumns: [lines.columns[3].id, lines.columns[4].id],
    };
    const [choice] = deriveWorkbookOperationChoices(catalog, intent);
    expect(choice).toMatchObject({
      kind: 'sale',
      intent: { history: intent.history },
    });
    expect(expectChecked(result, choice.intent).design.history.kind).toBe(
      'receipts',
    );
  });

  it.each([
    ['a currency symbol without a currency code', { currency: 'symbol' }],
    ['unmarked raw amounts without a currency code', { currency: 'unmarked' }],
    ['an incomplete product link', { missingLink: true }],
    ['two possible product keys', { ambiguous: true }],
    [
      'two transaction regions using the same opening stock',
      { extraLedger: true },
    ],
  ] as const)('offers neither posting nor generic entry with %s', (_label, options) => {
    const { catalog, intent } = salesFixture(options);
    expect(deriveWorkbookOperationChoices(catalog, intent)).toEqual([]);
  });

  it('protects live tasks and reports that would change meaning on money conversion', () => {
    const { catalog, intent, lines } = salesFixture();
    const live: WorkbookIntent = {
      ...intent,
      tasks: [
        ...intent.tasks,
        {
          key: 'edit_ledger',
          label: 'Edit ledger',
          kind: 'create',
          region: lines.id,
        },
      ],
    };
    const report: WorkbookIntent = {
      ...intent,
      reports: [
        {
          key: 'average_input',
          label: 'Raw rates',
          region: lines.id,
          operation: 'sum',
          field: lines.columns[0].id,
        },
      ],
    };
    expect(deriveWorkbookOperationChoices(catalog, live)).toEqual([]);
    expect(deriveWorkbookOperationChoices(catalog, report)).toEqual([]);
  });

  it('adds service entry against the source asset and retains the original rows and browse task', () => {
    const result = serviceFixture();
    const [assets, service] = result.catalog.regions;
    const { catalog, intent } = result;
    intent.regions[1] = {
      ...intent.regions[1],
      label: 'Maintenance log',
      role: 'history',
    };
    intent.history = { region: service.id, kind: 'rows' };
    const original = structuredClone(intent);
    const [choice, ...others] = deriveWorkbookOperationChoices(catalog, intent);
    expect(others).toEqual([]);
    expect(choice).toMatchObject({
      kind: 'related',
      sourceLabel: 'Maintenance log',
      targetLabel: 'Workshop machines',
      intent: {
        goal: intent.goal,
        activities: intent.activities,
        questions: intent.questions,
        history: null,
        regions: [intent.regions[0], { ...intent.regions[1], role: 'related' }],
        tasks: [
          ...intent.tasks,
          { kind: 'related', parent: assets.id, region: service.id },
        ],
      },
    });
    expect(intent).toEqual(original);
    const { plan } = expectChecked(result, choice.intent);
    expect(checkPlan(plan, result.book).facts.tables[service.key].planned).toBe(
      3,
    );
  });

  it('omits related entry when the same source values could identify different parents', () => {
    const { catalog, intent } = serviceFixture({ alternate: true });
    expect(deriveWorkbookOperationChoices(catalog, intent)).toEqual([]);
  });

  it('offers distinct evidenced parent choices without assigning either', () => {
    const { catalog, intent } = fixture([
      sheet('Workshop machines', [['Asset tag'], ['M-22'], ['M-24']]),
      sheet('Site directory', [['Location tag'], ['L-15'], ['L-17']]),
      sheet('Service records', [
        ['Machine', 'Site', 'Action'],
        ['M-22', 'L-15', 'Remove dust'],
        ['M-24', 'L-17', 'Replace belt'],
        ['M-22', 'L-17', 'Change oil'],
      ]),
    ]);
    expect(deriveWorkbookOperationChoices(catalog, intent)).toMatchObject([
      {
        kind: 'related',
        sourceLabel: 'Service records',
        targetLabel: 'Workshop machines',
      },
      {
        kind: 'related',
        sourceLabel: 'Service records',
        targetLabel: 'Site directory',
      },
    ]);
    expect(intent.tasks).toHaveLength(1);
  });

  it('does not propose an operation from an unrelated Contacts sheet alone', () => {
    const { catalog, intent } = fixture([
      sheet('Contacts', [
        ['Name', 'Email'],
        ['Kai', 'kai@example.com'],
        ['Mo', 'mo@example.com'],
      ]),
    ]);
    expect(deriveWorkbookOperationChoices(catalog, intent)).toEqual([]);
  });

  it('stops optional discovery when too many independent pairs can be considered', () => {
    const { catalog, intent } = fixture(
      Array.from({ length: 9 }, (_, index) => [
        sheet(`Assets ${index}`, [
          ['Asset tag'],
          [`A-${index}-1`],
          [`A-${index}-2`],
        ]),
        sheet(`Service ${index}`, [
          ['Asset tag', 'Action'],
          [`A-${index}-1`, 'Test'],
          [`A-${index}-2`, 'Reset'],
          [`A-${index}-1`, 'Clean'],
        ]),
      ]).flat(),
    );
    expect(deriveWorkbookOperationChoices(catalog, intent)).toEqual([]);
  });
});
