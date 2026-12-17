import { randomUUID } from 'node:crypto';
import {
  type Cell,
  createSheet,
  createWorkbook,
} from '@happyvertical/spreadsheets';
import { expect, it, vi } from 'vitest';
import { type AppDefinition, EMPTY_APP } from '../../engine/definition.ts';
import { importNames } from '../../engine/import-names.ts';
import {
  lowerWorkbookBindings,
  resolveVerifiedWorkbookBindings,
} from '../../engine/workbook-binding.ts';
import { buildWorkbookCatalog } from '../../engine/workbook-catalog.ts';
import { prepareWorkbookDesign } from '../../engine/workbook-design.ts';
import {
  deriveWorkbookImportDecisions,
  resolveWorkbookSaleHistoryDecision,
  type WorkbookSaleHistoryDecision,
} from '../../engine/workbook-import-decisions.ts';
import type { WorkbookIntent } from '../../engine/workbook-intent.ts';
import { composeWorkbookProposal } from '../../engine/workbook-proposal.ts';
import { workbookRefreshPrefix } from '../../engine/workbook-refresh-source.ts';
import { AppApprovedImportCollection } from '../objects/AppApprovedImport.ts';
import {
  sealApprovedWorkbookEtl,
  workbookSourceSchemas,
} from './approved-import.ts';
import * as host from './host.ts';
import {
  listWorkbookRefreshSources,
  prepareWorkbookRefresh,
  stageWorkbookRefresh,
} from './import-refresh.ts';
import { setOwnerCheck } from './owner.ts';

const digest = 'ab'.repeat(32);
const sourceId = randomUUID();
const date = (day: number): Cell => ({
  type: 'date',
  value: new Date(Date.UTC(2025, 8, day)),
});
const rows = [
  ['A', 2, 5.25, 'Asha', date(1)],
  ['B', 1, 8.5, 'Asha', date(1)],
  ['A', 1, 5.25, 'Isha', date(2)],
];

function sheet(name: string, data: (string | number | Cell)[][]) {
  const result = createSheet(name);
  for (const [i, row] of data.entries())
    for (const [j, value] of row.entries())
      result.cells.set(
        i + 1,
        j + 1,
        typeof value === 'object'
          ? value
          : {
              value,
              type: typeof value === 'number' ? 'number' : 'text',
            },
      );
  return result;
}

function workbook(sales = rows, amount = 'Rate (CAD)', onHand = 10) {
  return createWorkbook([
    sheet('Opening', [
      ['SKU', 'On hand'],
      ['A', onHand],
      ['B', 6],
    ]),
    sheet('Past sales', [
      ['SKU', 'Quantity', amount, 'Customer', 'Date'],
      ...sales,
    ]),
  ]);
}

function fixture(group: boolean) {
  const book = workbook();
  const catalog = buildWorkbookCatalog(book, 1_000);
  const [stock, sales] = catalog.regions;
  const intent: WorkbookIntent = {
    version: 1,
    goal: 'Review and record sales',
    questions: [],
    activities: [
      {
        label: 'Review prices',
        status: 'observed',
        evidence: [{ region: sales.id }],
      },
    ],
    regions: [
      { region: stock.id, role: 'primary', visibility: 'visible' },
      { region: sales.id, role: 'history', visibility: 'visible' },
    ],
    tasks: [
      {
        key: 'browse_stock',
        kind: 'browse',
        region: stock.id,
        label: 'Browse stock',
      },
    ],
    sales: { stockRegion: stock.id, historyRegion: sales.id },
    history: { kind: 'rows', region: sales.id },
  };
  const bindings = resolveVerifiedWorkbookBindings(catalog, intent);
  if (!bindings) throw new Error('Missing verified test bindings.');
  const lowered = lowerWorkbookBindings(catalog, intent, bindings, {
    unifiedSales: true,
  });
  const { plan, design, proposal } = prepareWorkbookDesign(
    lowered.plan,
    lowered.design,
    { unifiedSales: true },
  );
  if (!proposal) throw new Error('Missing test Sales proposal.');
  const engineNames = importNames(plan, EMPTY_APP);
  const approved: AppDefinition = structuredClone(EMPTY_APP);
  for (const table of plan.tables) {
    const { model, fields } = engineNames.tables[table.key];
    approved.models[model] = {
      fields: Object.fromEntries(
        table.fields.map((field) => [fields[field.key], { ...field }]),
      ),
    };
  }
  const stockModel = engineNames.tables[proposal.stock.table].model;
  approved.models[stockModel].fields.workbookLookup = {
    type: 'text',
    hidden: true,
  };
  const options = deriveWorkbookImportDecisions(
    catalog,
    intent,
    bindings,
    digest,
  ).saleHistory;
  const first = options?.combinations[0];
  if (!options || !first)
    throw new Error('Missing test customer-and-date choice.');
  const saleHistory: WorkbookSaleHistoryDecision = group
    ? {
        strategy: 'customer-date',
        pairId: options.pairId,
        buyerColumn: first.buyerColumn,
        dateColumn: first.dateColumn,
        separateBuyerKeys: [],
      }
    : { strategy: 'rows' };
  const selection = resolveWorkbookSaleHistoryDecision(
    catalog,
    intent,
    bindings,
    digest,
    saleHistory,
  );
  const projection = composeWorkbookProposal(
    proposal,
    engineNames,
    approved,
    ['sku'],
    {
      plan,
      design,
      sourceDigest: digest,
      saleHistory: selection,
    },
  );
  for (const cmd of projection.commands) {
    if (cmd.type === 'defineModel')
      approved.models[cmd.name] = { fields: cmd.fields ?? {} };
    if (cmd.type === 'defineReport') {
      approved.reports ??= {};
      approved.reports[cmd.name] = cmd.definition;
    }
  }
  const posting = projection.postingCommand?.definition;
  if (!posting || !projection.revenueReport)
    throw new Error('Missing test Sales projection.');
  approved.salePosting = posting;
  const prefixFingerprints = workbookRefreshPrefix(plan, book);
  const mapping = {
    format: 2 as const,
    publication: { current: 1 },
    salesProjection: {
      money: proposal.money,
      engine: {
        sale: posting.sale,
        line: posting.line,
        revenue: { report: projection.revenueReport },
      },
    },
    etl: sealApprovedWorkbookEtl({
      version: 1,
      revision: randomUUID(),
      intent,
      bindings,
      design,
      plan: { ...plan, engineNames },
      source: {
        digest,
        catalogDigest: 'cd'.repeat(32),
        schemas: workbookSourceSchemas(plan, book),
        prefixFingerprints,
      },
      decisions: {
        saleHistory,
        ...(selection.strategy === 'customer-date' && {
          groupBuyerKeys: selection.groupBuyerKeys,
        }),
      },
    }),
  };
  return {
    mapping,
    refresh: (
      book: ReturnType<typeof workbook>,
      previous = prefixFingerprints,
    ) =>
      prepareWorkbookRefresh(
        mapping,
        book,
        approved,
        sourceId,
        previous,
        1_000,
      ),
  };
}

it('keeps exact owner grouping through append, with the previous source prefix pinned', () => {
  const { refresh } = fixture(true);
  expect(refresh(workbook())).toBeUndefined();
  const appended = workbook([
    ...rows,
    ['A', 1, 5.25, 'Asha', date(3)],
    ['B', 2, 8.5, 'Asha', date(3)],
    ['A', 1, 5.25, 'New buyer', date(3)],
    ['B', 1, 8.5, 'New buyer', date(3)],
  ]);
  const next = refresh(appended);
  expect(next).toMatchObject({
    revenue: 3600,
    sales: [expect.anything(), expect.anything(), expect.anything()],
    items: Array(4).fill(expect.anything()),
  });
  if (!next) throw new Error('Expected an append.');
  expect(refresh(appended, next.sourcePrefixes)).toBeUndefined();
  expect(() => refresh(workbook(), next.sourcePrefixes)).toThrow(
    /does not match/,
  );
  expect(() =>
    refresh(workbook([...rows, ['A', 1, 5.25, 'Asha', date(1)]])),
  ).toThrow(/already in the app/);
});

it('preserves rows by default and asks for a fresh review for stock, currency, or prefix edits', () => {
  const { refresh } = fixture(false);
  expect(
    refresh(workbook([...rows, ['A', 1, 5.25, 'Asha', date(1)]]))?.sales,
  ).toHaveLength(1);
  expect(() => refresh(workbook(rows, 'Rate (USD)'))).toThrow(/does not match/);
  expect(() => refresh(workbook(rows, undefined, 12))).toThrow(
    /does not match/,
  );
  expect(() => refresh(workbook([rows[1], rows[0], rows[2]]))).toThrow(
    /does not match/,
  );
});

it('refuses members and hides foreign workbook receipts from a verified owner', async () => {
  const owner = { id: 'test-owner', tenantId: 'test-tenant' };
  const member = { id: 'test-member', tenantId: owner.tenantId };
  const foreign = {
    id: randomUUID(),
    ownerId: 'a-different-owner',
    tenantId: owner.tenantId,
    mapping: JSON.stringify(fixture(false).mapping),
  };
  const profile = vi.spyOn(host, 'requireLocalProfile').mockResolvedValue();
  const database = vi
    .spyOn(host, 'getShellDb')
    .mockResolvedValue({} as Awaited<ReturnType<typeof host.getShellDb>>);
  setOwnerCheck(async (principal) => principal.id === owner.id);
  const collection = vi
    .spyOn(AppApprovedImportCollection, 'create')
    .mockResolvedValue({
      get: vi.fn().mockResolvedValue(foreign),
      list: vi.fn().mockResolvedValue([foreign]),
    } as unknown as AppApprovedImportCollection);
  try {
    await expect(listWorkbookRefreshSources(member)).rejects.toMatchObject({
      status: 403,
    });
    await expect(listWorkbookRefreshSources(owner)).resolves.toEqual([]);
    const request = new Request('http://shell/api/shell/import/refresh', {
      method: 'POST',
    });
    await expect(
      stageWorkbookRefresh(owner, foreign.id, request),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      stageWorkbookRefresh(member, foreign.id, request),
    ).rejects.toMatchObject({ status: 403 });
  } finally {
    collection.mockRestore();
    database.mockRestore();
    profile.mockRestore();
    setOwnerCheck(null);
  }
});
