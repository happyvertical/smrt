import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runImport } from '@happyvertical/smrt-spreadsheets/import';
import {
  type Cell,
  createSheet,
  createWorkbook,
} from '@happyvertical/spreadsheets';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hostOwner } from '../test/engine-principal.ts';
import type { Command } from './commands.ts';
import { EMPTY_APP } from './definition.ts';
import { importNames, WORKBOOK_LOOKUP, WORKBOOK_ROW } from './import-names.ts';
import { createEngineImportTarget } from './import-target.ts';
import { AppHost, MemoryVersionStore } from './index.ts';
import { onPglite } from './pglite-env.ts';
import { MAX_SALE_LINES } from './sale-posting.ts';
import {
  lowerWorkbookBindings,
  resolveVerifiedWorkbookBindings,
} from './workbook-binding.ts';
import { buildWorkbookCatalog } from './workbook-catalog.ts';
import {
  observeWorkbookHistory,
  prepareWorkbookDesign,
} from './workbook-design.ts';
import {
  deriveWorkbookImportDecisions,
  replayWorkbookSaleHistoryDecision,
  resolveWorkbookSaleHistoryDecision,
  WorkbookImportDecisionError,
  type WorkbookSaleHistoryDecision,
} from './workbook-import-decisions.ts';
import {
  validateWorkbookIntent,
  type WorkbookIntent,
} from './workbook-intent.ts';
import {
  composeWorkbookProposal,
  type WorkbookProposalComposition,
} from './workbook-proposal.ts';

const sourceDigest = 'e'.repeat(64);

function makeSheet(name: string, rows: (string | number | Cell)[][]) {
  const sheet = createSheet(name);
  for (const [y, row] of rows.entries())
    for (const [x, value] of row.entries())
      sheet.cells.set(
        y + 1,
        x + 1,
        typeof value === 'object'
          ? value
          : { value, type: typeof value === 'number' ? 'number' : 'text' },
      );
  return sheet;
}

type Grouping =
  | 'rows'
  | 'inline'
  | 'linked'
  | 'linked-differing-buyers'
  | 'customer-date';

function fixture(
  grouping: Grouping,
  extraBuyers: string[] = [],
  unitLabels: string[] = [],
) {
  const receipts = grouping !== 'rows' && grouping !== 'customer-date';
  const date: Cell = { type: 'date', value: new Date('2025-12-11T00:00:00Z') };
  const book = createWorkbook([
    makeSheet('Opening', [
      ['Item', 'Count'],
      ['A', 10],
      ['B', 6],
    ]),
    grouping === 'customer-date'
      ? makeSheet('Past transactions', [
          [
            'Item',
            'Units',
            'Rate (CAD)',
            'Buyer name',
            'Sale Date',
            'Transaction Date',
          ],
          ['A', 2, 5.25, 'Asha', '2025-12-11', date],
          ['A', 2, 5.25, 'Asha', '2025-12-11', date],
          ['A', 2, 5.25, 'Asha', '2025-12-12', date],
          ['A', 2, 5.25, 'Asha', '', date],
          ['A', 2, 5.25, 'Asha', '2025-02-30', date],
          ['A', 2, 5.25, 'Asha ', '2025-12-11', date],
          ['A', 2, 5.25, 'ASHA', '2025-12-11', date],
          ['B', 1, 8.5, "Farmers' Market", '2025-12-11', date],
          ['B', 1, 8.5, "Farmers' Market", '2025-12-11', date],
          ['B', 1, 8.5, 'Patron #7', '2025-12-11', date],
          ['B', 1, 8.5, 'Patron #7', '2025-12-11', date],
          ['B', 1, 8.5, 'Lea', '2025-12-11', date],
          ['B', 1, 8.5, 'Lea', '2025-12-11', date],
          ['B', 1, 8.5, '', '2025-12-11', date],
          ...extraBuyers.map((buyer) => [
            'B',
            1,
            8.5,
            buyer,
            '2025-12-11',
            date,
          ]),
        ])
      : makeSheet('Past transactions', [
          [
            'Item',
            'Units',
            'Rate (CAD)',
            'Receipt number',
            'Buyer name',
            'Day',
            ...unitLabels,
          ],
          ['A', 2, 5.25, '0001', 'Asha', date, ...unitLabels.map(() => 'bag')],
          [
            'B',
            1,
            8.5,
            '0001',
            grouping === 'linked-differing-buyers' ? 'Tariq' : 'Asha',
            date,
            ...unitLabels.map(() => 'bunch'),
          ],
          ['A', 1, 5.25, '0002', 'Isha', date, ...unitLabels.map(() => 'bag')],
        ]),
    ...(grouping === 'linked'
      ? [
          makeSheet('Saved receipts', [
            ['Receipt number', 'Buyer'],
            ['0001', 'Asha'],
            ['0002', 'Isha'],
          ]),
        ]
      : grouping === 'linked-differing-buyers'
        ? [
            makeSheet('Saved receipts', [
              ['Receipt number'],
              ['0001'],
              ['0002'],
            ]),
          ]
        : []),
  ]);
  const catalog = buildWorkbookCatalog(book, 2_000_000);
  const [stock, lines, headers] = catalog.regions;
  const intent: WorkbookIntent = {
    version: 1,
    goal: 'Review transactions and record new sales',
    questions: [],
    activities: [
      {
        label: 'Review lines',
        status: 'observed',
        evidence: [{ region: lines.id }],
      },
    ],
    regions: [
      { region: stock.id, role: 'primary', visibility: 'visible' },
      { region: lines.id, role: 'history', visibility: 'visible' },
      ...(headers
        ? [
            {
              region: headers.id,
              role: 'history',
              visibility: 'visible',
            } as const,
          ]
        : []),
    ],
    tasks: [
      {
        kind: 'browse',
        key: 'browse_stock',
        label: 'Browse stock',
        region: stock.id,
      },
    ],
    sales: { stockRegion: stock.id, historyRegion: lines.id },
    history: receipts
      ? {
          kind: 'receipts',
          region: lines.id,
          receipt: lines.columns[3].id,
          ...(headers
            ? { headerRegion: headers.id }
            : {
                headerColumns: [
                  lines.columns[3].id,
                  lines.columns[4].id,
                  lines.columns[5].id,
                ],
              }),
        }
      : { kind: 'rows', region: lines.id },
  };
  const checkedIntent = validateWorkbookIntent(intent, catalog, {
    requireExplicitReceipt: true,
  });
  const bindings = resolveVerifiedWorkbookBindings(catalog, checkedIntent);
  if (!bindings) throw new Error('Missing fixture sales bindings');
  const { plan, design } = lowerWorkbookBindings(
    catalog,
    checkedIntent,
    bindings,
  );
  const prepared = prepareWorkbookDesign(plan, design);
  if (!prepared.proposal) throw new Error('Missing fixture sales proposal');
  return {
    ...prepared,
    proposal: prepared.proposal,
    book,
    catalog,
    intent: checkedIntent,
    bindings,
  };
}

function groupingInput(
  { catalog, intent, bindings }: ReturnType<typeof fixture>,
  keepSeparate: string[],
) {
  const offered = deriveWorkbookImportDecisions(
    catalog,
    intent,
    bindings,
    sourceDigest,
  );
  if (!offered.saleHistory) throw new Error('Missing sale history options');
  const choice = offered.saleHistory;
  const buyer = choice.buyerColumns.find(({ label }) => label === 'Buyer name');
  const date = choice.dateColumns.find(({ label }) => label === 'Sale Date');
  if (!buyer || !date) throw new Error('Missing buyer/date candidates');
  const decision = {
    strategy: 'customer-date',
    pairId: choice.pairId,
    buyerColumn: buyer.id,
    dateColumn: date.id,
    separateBuyerKeys: buyer.separateBuyers
      .filter(({ label }) => keepSeparate.includes(label))
      .map(({ key }) => key),
  } satisfies WorkbookSaleHistoryDecision;
  return { decision, choice };
}

function groupingChoice(
  source: ReturnType<typeof fixture>,
  keepSeparate: string[],
) {
  const { decision } = groupingInput(source, keepSeparate);
  return resolveWorkbookSaleHistoryDecision(
    source.catalog,
    source.intent,
    source.bindings,
    sourceDigest,
    decision,
  );
}

it('offers exact source-scoped choices and leaves incomplete, conflicting, channel and exception rows separate', () => {
  const source = fixture('customer-date');
  const { decision, choice } = groupingInput(source, ['Patron #7']);
  expect(
    choice.buyerColumns[0].separateBuyers.map(({ label }) => label),
  ).toEqual(['Asha', 'Patron #7', 'Lea']);
  const combo = choice.combinations.find(
    ({ dateColumn }) => dateColumn === decision.dateColumn,
  );
  expect(combo).toMatchObject({
    preview: {
      sourceRows: 14,
      sales: 11,
      groupedSales: 3,
      groupedRows: 6,
      separateRows: 8,
      largestGroup: 2,
    },
    buyerEffects: expect.arrayContaining([
      {
        key: decision.separateBuyerKeys[0],
        groupedRows: 2,
        groups: 1,
        sizes: [{ items: 2, groups: 1 }],
      },
    ]),
  });
  const projection = groupingChoice(source, ['Patron #7']);
  if (projection.strategy !== 'customer-date')
    throw new Error('Grouping did not resolve');
  expect([...projection.rows.keys()]).toEqual([2, 3, 13, 14]);
  expect(projection.preview).toMatchObject({
    sourceRows: 14,
    sales: 12,
    groupedSales: 2,
    groupedRows: 4,
    separateRows: 10,
    samples: [
      { buyer: 'Asha', date: '2025-12-11', items: 2 },
      { buyer: 'Lea', date: '2025-12-11', items: 2 },
    ],
  });
  expect(projection.groupBuyerKeys).toHaveLength(2);
  for (const [digest, input] of [
    ['f'.repeat(64), decision],
    [sourceDigest, { ...decision, dateColumn: decision.buyerColumn }],
    [
      sourceDigest,
      { ...decision, buyerColumn: source.catalog.regions[0].columns[0].id },
    ],
    [sourceDigest, { ...decision, separateBuyerKeys: ['f'.repeat(64)] }],
    [
      sourceDigest,
      {
        ...decision,
        separateBuyerKeys: [
          ...decision.separateBuyerKeys,
          ...decision.separateBuyerKeys,
        ],
      },
    ],
  ] satisfies [string, WorkbookSaleHistoryDecision][])
    expect(() =>
      resolveWorkbookSaleHistoryDecision(
        source.catalog,
        source.intent,
        source.bindings,
        digest,
        input,
      ),
    ).toThrow(WorkbookImportDecisionError);
  expect(
    resolveWorkbookSaleHistoryDecision(
      source.catalog,
      source.intent,
      source.bindings,
      sourceDigest,
      { strategy: 'rows' },
    ),
  ).toEqual({ strategy: 'rows' });
});

it.each([
  'rows',
  'inline',
  'linked',
] as const)('gives verified receipt identities precedence (design=%s)', (grouping) => {
  const { catalog, intent, bindings } = fixture(grouping);
  expect(
    deriveWorkbookImportDecisions(catalog, intent, bindings, sourceDigest),
  ).toEqual({ version: 1 });
});

it('limits refresh grouping to originally approved buyers and keeps oversize groups separate', () => {
  const source = fixture('customer-date');
  const { decision } = groupingInput(source, ['Patron #7']);
  const projection = groupingChoice(source, ['Patron #7']);
  if (projection.strategy !== 'customer-date')
    throw new Error('Grouping did not resolve');
  const appended = fixture('customer-date', [
    'New buyer',
    'New buyer',
    ...Array.from({ length: MAX_SALE_LINES }, () => 'Asha'),
  ]);
  const replay = replayWorkbookSaleHistoryDecision(
    appended.catalog,
    appended.intent,
    appended.bindings,
    'a'.repeat(64),
    {
      buyerColumn: decision.buyerColumn,
      dateColumn: decision.dateColumn,
      groupBuyerKeys: projection.groupBuyerKeys,
      approvedSourceDigest: sourceDigest,
    },
  );
  if (replay.strategy !== 'customer-date')
    throw new Error('Grouping did not replay');
  expect([...replay.rows.keys()]).toEqual([13, 14]);
  expect(replay.groupBuyerKeys).toEqual(projection.groupBuyerKeys);
  expect(replay.preview).toMatchObject({
    sourceRows: MAX_SALE_LINES + 16,
    sales: MAX_SALE_LINES + 15,
    groupedRows: 2,
  });
});

it('keeps named market days and farm stands separate while offering ambiguous business labels', () => {
  const source = fixture('customer-date', [
    'Saturday Market',
    'Saturday Market',
    'Farm Stand',
    'Farm Stand',
    'Market Kitchen',
    'Market Kitchen',
    'Market Fresh Grocers',
    'Market Fresh Grocers',
  ]);
  const { choice } = groupingInput(source, []);
  expect(choice.buyerColumns[0].alwaysSeparateBuyers).toEqual([
    "Farmers' Market",
    'Saturday Market',
    'Farm Stand',
  ]);
  expect(
    choice.buyerColumns[0].separateBuyers.map(({ label }) => label),
  ).toEqual([
    'Asha',
    'Patron #7',
    'Lea',
    'Market Kitchen',
    'Market Fresh Grocers',
  ]);
  expect(choice.combinations[0].preview).toMatchObject({
    sourceRows: 22,
    groupedRows: 10,
    separateRows: 12,
  });
});

it('keeps buyers outside the offered name and count bounds separate', () => {
  const source = fixture(
    'customer-date',
    Array.from({ length: 101 }, (_, i) => [`Customer ${i}`, `Customer ${i}`])
      .flat()
      .concat(['A'.repeat(101), 'A'.repeat(101)]),
  );
  const { choice } = groupingInput(source, []);
  const projection = groupingChoice(source, []);
  if (projection.strategy !== 'customer-date')
    throw new Error('Grouping did not resolve');
  expect(choice.buyerColumns[0].separateBuyers).toHaveLength(100);
  expect(projection.preview).toMatchObject({
    sourceRows: 218,
    groupedRows: 200,
    separateRows: 18,
  });
});

describe.skipIf(onPglite)('unified workbook sales history', () => {
  let dir: string;
  let live: AppHost;
  let draft: AppHost;
  let store: MemoryVersionStore;
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'workbook-sales-history-'));
    store = new MemoryVersionStore();
    live = await AppHost.open(join(dir, 'live'), { store });
    draft = await live.forkDraft(hostOwner(live), join(dir, 'draft'), {
      store: new MemoryVersionStore(),
    });
  });
  afterEach(async () => {
    await draft?.close();
    await live?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function stage(grouping: Grouping, unitLabels: string[] = []) {
    const source = fixture(grouping, [], unitLabels);
    const { plan, design, proposal, book } = source;
    const saleHistory =
      grouping === 'customer-date'
        ? groupingChoice(source, ['Patron #7'])
        : undefined;
    const owner = () => hostOwner(draft);
    const commandLog: Command[] = [];
    const run = async (command: Command) => {
      const result = await draft.execute(owner(), command, {
        author: 'workbook import',
      });
      commandLog.push(command);
      return result;
    };
    const target = createEngineImportTarget(draft, owner);
    let projection: WorkbookProposalComposition | undefined;
    let verifyHistory: ReturnType<typeof observeWorkbookHistory> | undefined;
    const proof = await runImport({
      plan,
      workbook: book,
      batchSize: 1,
      target: {
        ...target,
        async applyStructure(input) {
          await target.applyStructure(input);
          projection = composeWorkbookProposal(
            proposal,
            target.names,
            draft.def,
            plan.tables.find(({ key }) => key === proposal.stock.table)
              ?.lookupKey ?? [],
            { plan, design, sourceDigest, saleHistory },
          );
          verifyHistory = observeWorkbookHistory(
            plan,
            design,
            target.names,
            proposal,
          );
          for (const command of projection.commands) await run(command);
        },
        async load(batch) {
          projection?.observe(batch);
          verifyHistory?.observe(batch);
          return target.load(batch);
        },
      },
    });
    expect(proof.ok).toBe(true);
    if (
      !projection?.materialize ||
      !projection.postingCommand ||
      !verifyHistory
    )
      throw new Error('Missing guarded sales projection');
    expect(await verifyHistory.prove(draft, owner())).toMatchObject({
      kind: design.history.kind,
    });
    const counts = await projection.materialize(draft, owner(), run);
    expect(counts).toEqual({
      sales:
        saleHistory?.strategy === 'customer-date'
          ? saleHistory.preview.sales
          : design.history.kind === 'receipts'
            ? 2
            : 3,
      lines:
        saleHistory?.strategy === 'customer-date'
          ? saleHistory.preview.sourceRows
          : 3,
    });
    return {
      projection,
      run,
      owner: owner(),
      target,
      commandLog,
      counts,
      proposal,
      design,
      plan,
    };
  }

  it.each([
    'rows',
    'inline',
    'linked',
  ] as const)('materializes exact linked items from proved rows before the sale guard (grouping=%s)', async (grouping) => {
    const grouped = grouping !== 'rows';
    const unitLabels =
      grouping === 'inline'
        ? ['Unit']
        : grouping === 'linked'
          ? ['Unit', 'UOM']
          : [];
    const { projection, owner, target, commandLog, proposal, design, plan } =
      await stage(grouping, unitLabels);
    const {
      saleModel,
      lineModel,
      postingCommand,
      revenueReport,
      sourceTables,
    } = projection;
    expect(postingCommand?.definition).toMatchObject({
      sale: { model: saleModel, gross: 'gross' },
      line: { model: lineModel, sale: 'sale', product: 'product' },
    });
    expect(commandLog.slice(0, 7).map(({ type }) => type)).toEqual([
      'defineModel',
      'hideField',
      'defineModel',
      'defineTransaction',
      'defineReport',
      'loadRecords',
      'loadRecords',
    ]);
    expect(commandLog.slice(7).every(({ type }) => type === 'hideField')).toBe(
      true,
    );
    expect(draft.def.salePosting).toBeUndefined();
    expect(sourceTables).toEqual([
      proposal.history.table,
      ...(design.history.kind === 'receipts' ? [design.history.headers] : []),
    ]);
    expect(Object.keys(draft.def.reports ?? {})).toEqual([revenueReport]);
    expect(draft.def.models[saleModel].fields[WORKBOOK_ROW].hidden).toBe(true);
    expect(draft.def.models[lineModel].fields[WORKBOOK_ROW].hidden).toBe(true);
    const buyer = grouping === 'linked' ? 'buyer' : 'buyerName';
    expect(draft.def.transactions).toEqual([
      expect.objectContaining({
        kind: 'sale',
        model: saleModel,
        header: expect.objectContaining({
          counterparty: buyer,
          date: 'date',
          total: 'gross',
        }),
        lines: {
          model: lineModel,
          parentField: 'sale',
          subject: 'product',
          ...(grouping === 'inline' ? { unit: 'unit' } : {}),
          quantity: 'quantity',
          unitPrice: 'unitPrice',
          amount: 'total',
        },
      }),
    ]);
    const sales = await draft.readStoredRows(
      owner,
      saleModel,
      [
        'id',
        WORKBOOK_ROW,
        'workbookSourceDigest',
        'workbookSourceSheet',
        'workbookReceipt',
        'gross',
        'date',
        buyer,
      ],
      WORKBOOK_ROW,
    );
    expect(sales.map((row) => row.gross)).toEqual(
      grouped ? [1900, 525] : [1050, 850, 525],
    );
    expect(sales.map((row) => row[WORKBOOK_ROW])).toEqual(
      grouping === 'linked' ? [2, 3] : grouped ? [2, 4] : [2, 3, 4],
    );
    expect(sales[0]).toMatchObject({
      workbookSourceDigest: sourceDigest,
      workbookSourceSheet:
        grouping === 'linked' ? 'Saved receipts' : 'Past transactions',
      workbookReceipt: grouped ? '["0001"]' : null,
      [buyer]: 'Asha',
      date: grouping === 'linked' ? null : '2025-12-11T00:00:00.000Z',
    });
    const items = await draft.readStoredRows(
      owner,
      lineModel,
      [
        'sale',
        'product',
        WORKBOOK_ROW,
        'workbookSourceDigest',
        'workbookReceipt',
        'quantity',
        'unitPrice',
        'total',
        ...(unitLabels.length ? ['unit'] : []),
        ...(unitLabels.length > 1 ? ['uom'] : []),
      ],
      WORKBOOK_ROW,
    );
    if (unitLabels.length)
      expect(items.map(({ unit }) => unit)).toEqual(['bag', 'bunch', 'bag']);
    if (unitLabels.length > 1)
      expect(items.map(({ uom }) => uom)).toEqual(['bag', 'bunch', 'bag']);
    expect(
      items.map((row) => [row.sale, row.quantity, row.unitPrice, row.total]),
    ).toEqual([
      [sales[0].id, 2, 525, 1050],
      [sales[grouped ? 0 : 1].id, 1, 850, 850],
      [sales[grouped ? 1 : 2].id, 1, 525, 525],
    ]);
    expect(items.map((row) => row[WORKBOOK_ROW])).toEqual([2, 3, 4]);
    expect(
      items.every((row) => row.workbookSourceDigest === sourceDigest),
    ).toBe(true);
    const stock = target.names.tables[proposal.stock.table];
    const stockRows = await draft.readStoredRows(
      owner,
      stock.model,
      ['id', WORKBOOK_LOOKUP, stock.fields[proposal.stock.onHand]],
      WORKBOOK_ROW,
    );
    expect(
      stockRows.map((row) => row[stock.fields[proposal.stock.onHand]]),
    ).toEqual([10, 6]);
    expect(items.map((row) => row.product)).toEqual([
      stockRows[0].id,
      stockRows[1].id,
      stockRows[0].id,
    ]);
    const history = target.names.tables[proposal.history.table];
    expect(await draft.countRows(owner, history.model)).toBe(3);
    expect(plan.tables).toHaveLength(grouped ? 3 : 2);
    await expect(projection.prove(draft, owner)).rejects.toThrow(
      /Stored sales/,
    );
    expect(live.def.models).toEqual({});
  });
  it('stores one canonical sale per approved group and preserves duplicate items and exact stock and revenue', async () => {
    const { projection, owner, proposal, target, counts } =
      await stage('customer-date');
    if (!projection.postingCommand) throw new Error('Missing posting command');
    const planned = projection.plannedRows?.();
    expect(planned?.sales.map((sale) => sale[WORKBOOK_ROW])).toEqual([
      2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15,
    ]);
    expect(planned?.items.map((item) => item[WORKBOOK_ROW])).toEqual(
      Array.from({ length: 14 }, (_, i) => i + 2),
    );
    expect(
      planned?.items
        .slice(0, 2)
        .map(({ sale, total, quantity, unitPrice }) => ({
          sale,
          total,
          quantity,
          unitPrice,
        })),
    ).toEqual([
      {
        sale: planned?.sales[0][WORKBOOK_LOOKUP],
        total: undefined,
        quantity: 2,
        unitPrice: 525,
      },
      {
        sale: planned?.sales[0][WORKBOOK_LOOKUP],
        total: undefined,
        quantity: 2,
        unitPrice: 525,
      },
    ]);
    await draft.initializeWorkbookSalePosting(
      owner,
      projection.postingCommand.definition,
      { sourceDigest, ...counts },
      'workbook import',
    );
    const { review } = await projection.prove(draft, owner);
    expect(review).toMatchObject({
      history: { rows: 14, revenue: 13300 },
      unifiedSales: {
        sales: 12,
        items: 14,
        grouping: 'customer-date',
        groupingSummary: { groupedSales: 2, groupedRows: 4, separateRows: 10 },
      },
    });
    const stock = target.names.tables[proposal.stock.table];
    const onHand = stock.fields[proposal.stock.onHand];
    const balances = await draft.readStoredRows(
      owner,
      stock.model,
      [onHand],
      WORKBOOK_ROW,
    );
    expect(balances.map((row) => row[onHand])).toEqual([10, 6]);
    expect(live.def.models).toEqual({});
  });

  it('copies a line buyer to a linked receipt only when every source line agrees', async () => {
    const { projection, owner } = await stage('linked-differing-buyers');
    const rows = await draft.readStoredRows(
      owner,
      projection.saleModel,
      ['buyerName'],
      WORKBOOK_ROW,
    );
    expect(rows.map((row) => row.buyerName ?? '')).toEqual(['', 'Isha']);
  });

  it('proves the guard and historical lineage across Apply before posting a new sale once', async () => {
    const { projection, owner, proposal, target, counts } = await stage('rows');
    if (!projection.postingCommand) throw new Error('Missing posting command');
    await expect(
      draft.execute(owner, projection.postingCommand, { author: 'owner' }),
    ).rejects.toThrow(/needs empty gross/);
    await draft.initializeWorkbookSalePosting(
      owner,
      projection.postingCommand.definition,
      {
        sourceDigest,
        ...counts,
      },
      'workbook import',
    );
    expect((await projection.prove(draft, owner)).review).toMatchObject({
      projection: 'unified-sale-v1',
      history: { rows: 3, revenue: 2425 },
      unifiedSales: {
        sales: 3,
        items: 3,
        grouping: 'rows',
        revenueReport: projection.revenueReport,
      },
    });
    await target.seal();
    const preview = await live.previewPublish(draft);
    await live.publishDraft(hostOwner(live), draft, {
      author: 'owner',
      approved: true,
      expect: preview.digest,
    });
    const stock = target.names.tables[proposal.stock.table];
    const onHand = stock.fields[proposal.stock.onHand];
    const rows = await live.readStoredRows(
      hostOwner(live),
      stock.model,
      ['id', onHand],
      WORKBOOK_ROW,
    );
    expect(rows.map((row) => row[onHand])).toEqual([10, 6]);
    const submission = {
      id: randomUUID(),
      data: { name: 'New sale' },
      lines: [{ product: rows[0].id, quantity: 2, unitPrice: 500 }],
    };
    expect(
      await live.createPostedSale(hostOwner(live), submission),
    ).toMatchObject({ gross: 1000, alreadyPosted: false });
    await live.close();
    live = await AppHost.open(join(dir, 'live'), { store });
    expect(
      await live.createPostedSale(hostOwner(live), submission),
    ).toMatchObject({ gross: 1000, alreadyPosted: true });
    expect(await live.countRows(hostOwner(live), projection.saleModel)).toBe(4);
    expect(await live.countRows(hostOwner(live), projection.lineModel)).toBe(4);
    expect(
      (await live.get(hostOwner(live), stock.model, String(rows[0].id)))[
        onHand
      ],
    ).toBe(8);
    const money = await live.readStoredRows(
      hostOwner(live),
      projection.saleModel,
      ['gross', WORKBOOK_ROW],
      WORKBOOK_ROW,
    );
    expect(money.reduce((sum, row) => sum + Number(row.gross), 0)).toBe(3425);
  });
});

it('refuses overlarge receipt groups before any commands can load a sale', () => {
  const { plan, design, proposal } = fixture('inline');
  if (design.history.kind !== 'receipts')
    throw new Error('Missing receipt mapping');
  const history = design.history;
  const headers = plan.tables.find(({ key }) => key === history.headers);
  if (!headers?.lookupKey?.length) throw new Error('Missing receipt key');
  const projection = composeWorkbookProposal(
    proposal,
    importNames(plan, EMPTY_APP),
    EMPTY_APP,
    [],
    { plan, design, sourceDigest },
  );
  const key = '0001';
  projection.observe({
    table: headers.key,
    index: 0,
    records: [
      { sourceRow: 2, values: { [headers.lookupKey[0]]: key }, references: {} },
    ],
  });
  expect(() =>
    projection.observe({
      table: history.lines,
      index: 0,
      records: Array.from({ length: MAX_SALE_LINES + 1 }, (_, index) => ({
        sourceRow: index + 2,
        values: {
          [proposal.history.quantity]: 1,
          [proposal.history.unitPrice]: 500,
        },
        references: {
          [proposal.history.product]: {
            table: proposal.stock.table,
            key: ['A'],
          },
          [history.lineReceipt]: { table: headers.key, key: [key] },
        },
      })),
    }),
  ).toThrow(/supported item count/);
});
