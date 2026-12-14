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

type Grouping = 'rows' | 'inline' | 'linked' | 'linked-differing-buyers';

function fixture(grouping: Grouping) {
  const grouped = grouping !== 'rows';
  const date: Cell = { type: 'date', value: new Date('2025-12-11T00:00:00Z') };
  const book = createWorkbook([
    makeSheet('Opening', [
      ['Item', 'Count'],
      ['A', 10],
      ['B', 6],
    ]),
    makeSheet('Past transactions', [
      ['Item', 'Units', 'Rate (CAD)', 'Receipt number', 'Buyer name', 'Day'],
      ['A', 2, 5.25, '0001', 'Asha', date],
      [
        'B',
        1,
        8.5,
        '0001',
        grouping === 'linked-differing-buyers' ? 'Tariq' : 'Asha',
        date,
      ],
      ['A', 1, 5.25, '0002', 'Isha', date],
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
  const catalog = buildWorkbookCatalog(book, 100);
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
    history: grouped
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
  return { ...prepared, proposal: prepared.proposal, book };
}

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

  async function stage(grouping: Grouping) {
    const grouped = grouping !== 'rows';
    const { plan, design, proposal, book } = fixture(grouping);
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
            { plan, design, sourceDigest },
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
      kind: grouped ? 'receipts' : 'rows',
    });
    const counts = await projection.materialize(draft, owner(), run);
    expect(counts).toEqual({
      sales: grouped ? 2 : 3,
      lines: 3,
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
    const { projection, owner, target, commandLog, proposal, design, plan } =
      await stage(grouping);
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
    expect(commandLog.slice(0, 4).map(({ type }) => type)).toEqual([
      'defineModel',
      'hideField',
      'defineModel',
      'defineReport',
    ]);
    expect(commandLog.slice(4, 6).map(({ type }) => type)).toEqual([
      'loadRecords',
      'loadRecords',
    ]);
    expect(commandLog.slice(6).every(({ type }) => type === 'hideField')).toBe(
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
      ],
      WORKBOOK_ROW,
    );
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
