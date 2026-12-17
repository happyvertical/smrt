import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type ImportPlan,
  runImport,
  validatePlan,
} from '@happyvertical/smrt-spreadsheets/import';
import { createSheet, createWorkbook } from '@happyvertical/spreadsheets';
import { Ajv } from 'ajv';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hostOwner } from '../test/engine-principal.ts';
import { EMPTY_APP } from './definition.ts';
import { importNames } from './import-names.ts';
import { createEngineImportTarget } from './import-target.ts';
import { AppHost, MemoryVersionStore } from './index.ts';
import { onPglite } from './pglite-env.ts';
import {
  compileWorkbookDesign,
  prepareWorkbookDesign,
  splitWorkbookDesign,
  WORKBOOK_DESIGN_SCHEMA,
  type WorkbookDesign,
} from './workbook-design.ts';

function put(
  sheet: ReturnType<typeof createSheet>,
  row: number,
  cells: (string | number | null)[],
) {
  cells.forEach((value, col) => {
    if (value !== null)
      sheet.cells.set(row, col + 1, {
        value,
        type: typeof value === 'number' ? 'number' : 'text',
      });
  });
}

const currency = { currency: 'CAD', scale: 2 };

function salesWorkbook(variant?: 'conflicting' | 'missing') {
  const catalogue = createSheet('Uppsättning');
  put(catalogue, 2, ['Artikel', 'Saldo']);
  put(catalogue, 3, ['A', 10]);
  put(catalogue, 4, ['B', 6]);
  const ledger = createSheet('Kvitton');
  put(ledger, 4, ['Mängd', 'Handling', 'Köpare', 'Varan', 'Styckpris']);
  put(ledger, 5, [2, '0001', 'Ada', 'A', 5]);
  put(ledger, 6, [
    1,
    variant === 'missing' ? null : '0001',
    variant === 'conflicting' ? 'Lotta' : 'Ada',
    'B',
    8,
  ]);
  put(ledger, 7, [1, '0002', 'Lee', 'A', 5]);
  const plan: ImportPlan = {
    version: 1,
    tables: [
      {
        key: 'linjer',
        label: 'Detaljer',
        source: { sheet: ledger.name, range: 'A4:E7', headerRow: 4 },
        fields: [
          {
            key: 'handling',
            label: 'Handling',
            type: 'reference',
            required: true,
            reference: { table: 'kvitto', by: ['kod'], columns: [2] },
          },
          {
            key: 'artikel',
            label: 'Artikel',
            type: 'reference',
            required: true,
            reference: { table: 'sale', by: ['sku'], columns: [4] },
          },
          {
            key: 'mangd',
            label: 'Mängd',
            type: 'integer',
            required: true,
            column: 1,
          },
          {
            key: 'pris',
            label: 'Styckpris',
            type: 'money',
            money: currency,
            required: true,
            column: 5,
          },
        ],
      },
      {
        key: 'sale',
        label: 'Lager',
        source: { sheet: catalogue.name, range: 'A2:B4', headerRow: 2 },
        lookupKey: ['sku'],
        titleField: 'sku',
        fields: [
          {
            key: 'sku',
            label: 'Artikel',
            type: 'text',
            required: true,
            column: 1,
          },
          {
            key: 'antal',
            label: 'Saldo',
            type: 'integer',
            required: true,
            column: 2,
          },
        ],
      },
      {
        key: 'kvitto',
        label: 'Kvitton',
        source: {
          sheet: ledger.name,
          range: 'B4:C7',
          headerRow: 4,
          distinct: true,
        },
        lookupKey: ['kod'],
        titleField: 'kod',
        fields: [
          {
            key: 'kod',
            label: 'Handling',
            type: 'text',
            required: true,
            column: 2,
          },
          { key: 'kund', label: 'Köpare', type: 'text', column: 3 },
        ],
      },
    ],
  };
  const design: WorkbookDesign = {
    version: 1,
    goal: 'Track opening stock and record new sales',
    activities: [
      {
        label: 'Read past transactions',
        status: 'observed',
        evidence: [{ table: 'linjer', field: 'handling' }],
      },
      {
        label: 'Record sales against stock',
        status: 'inferred',
        evidence: [{ table: 'sale', field: 'antal' }],
      },
    ],
    questions: [],
    models: [
      { table: 'sale', role: 'primary', visibility: 'visible' },
      { table: 'kvitto', role: 'history', visibility: 'visible' },
      { table: 'linjer', role: 'history', visibility: 'supporting' },
    ],
    tasks: [
      {
        key: 'history',
        label: 'Find a receipt',
        kind: 'browse',
        table: 'kvitto',
      },
      { key: 'stock', label: 'Check stock', kind: 'browse', table: 'sale' },
    ],
    history: {
      kind: 'receipts',
      lines: 'linjer',
      headers: 'kvitto',
      lineReceipt: 'handling',
    },
    sales: {
      kind: 'salesAndStock',
      stock: { table: 'sale', onHand: 'antal' },
      history: {
        table: 'linjer',
        product: 'artikel',
        quantity: 'mangd',
        unitPrice: 'pris',
      },
    },
  };
  return { plan, design, workbook: createWorkbook([ledger, catalogue]) };
}

function servicePlan() {
  const plan: ImportPlan = {
    version: 1,
    tables: [
      {
        key: 'zapas',
        label: 'Equipment',
        source: { sheet: 'Eq', range: 'A3:B5', headerRow: 3 },
        lookupKey: ['tag'],
        fields: [
          {
            key: 'tag',
            label: 'Inventory tag',
            type: 'text',
            required: true,
            column: 1,
          },
        ],
      },
      {
        key: 'revisions',
        label: 'Maintenance',
        source: { sheet: 'Support', range: 'A1:D4', headerRow: 1 },
        fields: [
          {
            key: 'tag_link',
            label: 'Equipment',
            type: 'reference',
            required: true,
            reference: { table: 'zapas', by: ['tag'], columns: [2] },
          },
          {
            key: 'spent',
            label: 'Cost',
            type: 'money',
            money: currency,
            column: 4,
          },
        ],
      },
    ],
  };
  const design: WorkbookDesign = {
    version: 1,
    goal: 'File equipment service records',
    activities: [
      {
        label: 'Schedule maintenance',
        status: 'inferred',
        evidence: [{ table: 'revisions', field: 'tag_link' }],
      },
    ],
    questions: ['Who handles recurring inspections?'],
    models: [
      { table: 'zapas', role: 'primary', visibility: 'visible' },
      { table: 'revisions', role: 'related', visibility: 'supporting' },
    ],
    tasks: [
      {
        key: 'log_service',
        label: 'Log service',
        kind: 'related',
        table: 'revisions',
        parentTable: 'zapas',
        parentField: 'tag_link',
      },
      {
        key: 'add_asset',
        label: 'Add equipment',
        kind: 'create',
        table: 'zapas',
      },
    ],
    history: { kind: 'rows' },
  };
  return { plan: validatePlan(plan), design };
}

it('keeps the mapping schema compatible and rejects open or competing design shapes', () => {
  const accepts = new Ajv({ strict: false }).compile(WORKBOOK_DESIGN_SCHEMA);
  const { plan, design, workbook: _workbook } = salesWorkbook();
  expect(accepts({ ...plan })).toBe(true);
  expect(accepts({ ...plan, proposal: design.sales })).toBe(true);
  expect(accepts({ ...plan, design })).toBe(true);
  expect(accepts({ ...plan, design, proposal: design.sales })).toBe(false);
  expect(accepts({ ...plan, design: { ...design, kind: 'other' } })).toBe(
    false,
  );
  expect(splitWorkbookDesign({ ...plan, design })).toEqual({ plan, design });
  expect(() =>
    splitWorkbookDesign({ ...plan, design, proposal: design.sales }),
  ).toThrow('legacy proposal');
});

it('compiles related and create tasks with allocated model and field identities', () => {
  const { plan, design } = servicePlan();
  const previous = {
    ...EMPTY_APP,
    models: { Zapas: { fields: {} } },
    experience: {
      title: 'My app',
      navigation: [{ model: 'Zapas', visible: true }],
      tasks: [
        {
          id: 'browse',
          label: 'Browse',
          kind: 'browse' as const,
          model: 'Zapas',
        },
      ],
    },
  };
  const names = importNames(plan, previous);
  const prepared = prepareWorkbookDesign(plan, design);
  expect(prepared.proposal).toBeUndefined();
  expect(compileWorkbookDesign(plan, prepared.design, names, previous)).toEqual(
    {
      title: 'My app',
      description: 'File equipment service records',
      navigation: [
        { model: 'Zapas', visible: true },
        { model: 'Zapas2', visible: true },
        { model: 'Revisions', visible: false },
      ],
      tasks: [
        previous.experience.tasks[0],
        {
          id: 'log_service',
          label: 'Log service',
          kind: 'related',
          model: 'Revisions',
          parentModel: 'Zapas2',
          parentField: 'tagLink',
        },
        {
          id: 'add_asset',
          label: 'Add equipment',
          kind: 'create',
          model: 'Zapas2',
        },
      ],
    },
  );
});

it('keeps a readable goal in the generated Home title when the full description is long', () => {
  const { plan, design } = servicePlan();
  design.goal =
    'Track equipment service and routine inspections. Review overdue service work with the yard crew at the start of each month.';
  const result = compileWorkbookDesign(
    plan,
    design,
    importNames(plan, EMPTY_APP),
    EMPTY_APP,
  );
  expect(result.title).toBe('Track equipment service and routine inspections.');
  expect(result.description).toBe(design.goal);
});

it('bounds evidence and questions and refuses foreign bindings, duplicate tasks and unsupported actions', () => {
  const { plan, design } = servicePlan();
  expect(() =>
    prepareWorkbookDesign(plan, {
      ...design,
      questions: Array(9).fill('Who?'),
    }),
  ).toThrow('bounded evidence');
  const extraEvidence = Array(9).fill({ table: 'revisions' });
  const evidence = (list: (typeof design.activities)[number]['evidence']) => ({
    ...design,
    activities: [{ ...design.activities[0], evidence: list }],
  });
  expect(() => prepareWorkbookDesign(plan, evidence(extraEvidence))).toThrow(
    'bounded evidence',
  );
  expect(() =>
    prepareWorkbookDesign(
      plan,
      evidence([{ table: 'revisions', field: 'tag' }]),
    ),
  ).toThrow('mapped source');
  expect(() => prepareWorkbookDesign(plan, { ...design, tasks: [] })).toThrow();
  expect(() =>
    prepareWorkbookDesign(plan, {
      ...design,
      tasks: [{ ...design.tasks[0], kind: 'send' }],
    }),
  ).toThrow();
  expect(() =>
    prepareWorkbookDesign(plan, {
      ...design,
      tasks: [design.tasks[0], design.tasks[0]],
    }),
  ).toThrow('distinct task key');
  expect(() =>
    prepareWorkbookDesign(plan, {
      ...design,
      tasks: [{ ...design.tasks[0], parentTable: 'revisions' }],
    }),
  ).toThrow('mapped parent');
  design.models[1].role = 'history';
  expect(() => prepareWorkbookDesign(plan, design)).toThrow(
    'support browse tasks',
  );
});

describe.skipIf(onPglite)('verified workbook history', () => {
  let dir: string;
  let live: AppHost;
  let draft: AppHost;
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'workbook-design-'));
    live = await AppHost.open(join(dir, 'live'), {
      store: new MemoryVersionStore(),
    });
    draft = await live.forkDraft(hostOwner(live), join(dir, 'draft'), {
      store: new MemoryVersionStore(),
    });
  });
  afterEach(async () => {
    await draft?.close();
    await live?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function load(fixture: ReturnType<typeof salesWorkbook>) {
    const { design, plan, proposal } = prepareWorkbookDesign(
      validatePlan(fixture.plan),
      fixture.design,
    );
    const target = createEngineImportTarget(
      draft,
      () => hostOwner(draft),
      undefined,
      undefined,
      undefined,
      proposal,
      design,
    );
    const result = await runImport({
      plan,
      workbook: fixture.workbook,
      target,
      batchSize: 1,
    });
    return { target, result };
  }

  it('proves two distinct receipt headers, three linked rows and exact revenue without debiting opening stock', async () => {
    const { result, target } = await load(salesWorkbook());
    expect(result).toMatchObject({
      ok: true,
      loaded: { sale: 2, kvitto: 2, linjer: 3 },
    });
    const proof = await target.proveDesign();
    expect(proof?.history).toEqual({
      kind: 'receipts',
      headers: 2,
      lines: 3,
      revenue: 2300,
    });
    expect(
      proof?.experience.tasks.map((task) => [task.id, task.model]),
    ).toEqual([
      ['record_sale', 'Sale2'],
      ['history', 'Kvitto'],
      ['stock', 'Sale'],
    ]);
    expect(draft.def.experience).toEqual(proof?.experience);
    expect(draft.def.experience?.navigation).toContainEqual({
      model: 'SaleLine',
      visible: false,
    });
    expect(await target.proveProposal()).toMatchObject({
      recipeRefs: [
        { id: 'products.simple', models: ['Sale'] },
        { id: 'inventory.stock', models: ['Sale'] },
        { id: 'commerce.sales', postingModel: 'Sale2' },
      ],
      review: { history: { rows: 3, revenue: 2300 } },
    });
    expect(await draft.countRows(hostOwner(draft), 'Sale2')).toBe(0);
    const stock = await draft.list(hostOwner(draft), 'Sale');
    expect(stock.map((row) => [row.sku, row.antal]).sort()).toEqual([
      ['A', 10],
      ['B', 6],
    ]);
    expect(await draft.countRows(hostOwner(draft), 'SaleLine')).toBe(0);
    expect(live.def.models).toEqual({});
  });

  it.each([
    'conflicting',
    'missing',
  ] as const)('refuses %s receipt identities before staging structure', async (variant) => {
    const { result } = await load(salesWorkbook(variant));
    expect(result.ok).toBe(false);
    expect(result.findings.some(({ severity }) => severity === 'error')).toBe(
      true,
    );
    expect(result.loaded).toEqual({});
    expect(draft.def.models).toEqual({});
  });

  it('refuses an isolated header from a separate receipt source', async () => {
    const fixture = salesWorkbook();
    const headerSheet = createSheet('Kvittoblad');
    put(headerSheet, 1, ['Handling', 'Köpare']);
    put(headerSheet, 2, ['0001', 'Ada']);
    put(headerSheet, 3, ['0002', 'Lee']);
    put(headerSheet, 4, ['0003', 'Sam']);
    fixture.workbook.sheets.push(headerSheet);
    const headers = fixture.plan.tables[2];
    headers.source = { sheet: headerSheet.name, range: 'A1:B4', headerRow: 1 };
    headers.fields[0].column = 1;
    headers.fields[1].column = 2;
    const { target, result } = await load(fixture);
    expect(result.ok).toBe(true);
    await expect(target.proveDesign()).rejects.toThrow(
      'at least one verified line',
    );
    expect(live.def.models).toEqual({});
  });

  it('offers read-only receipt tasks without enabling new sale posting for a reporting goal', async () => {
    const fixture = salesWorkbook();
    fixture.design.goal = 'Review earlier receipts';
    delete fixture.design.sales;
    const { target, result } = await load(fixture);
    expect(result.ok).toBe(true);
    expect((await target.proveDesign())?.history).toEqual({
      kind: 'receipts',
      headers: 2,
      lines: 3,
    });
    expect(await target.proveProposal()).toBeUndefined();
    expect(draft.def.salePosting).toBeUndefined();
    expect(draft.def.experience?.tasks.map((task) => task.id)).toEqual([
      'history',
      'stock',
    ]);
  });

  it('allows missing receipt keys in rows mode while retaining all original lines', async () => {
    const fixture = salesWorkbook('missing');
    const [lines, stock] = fixture.plan.tables;
    const { key, label } = lines.fields[0];
    lines.fields[0] = { key, label, column: 2, type: 'text' };
    lines.fields.push({
      key: 'kund',
      label: 'Köpare',
      column: 3,
      type: 'text',
    });
    fixture.plan.tables = [lines, stock];
    fixture.design.history = { kind: 'rows' };
    fixture.design.models = fixture.design.models.filter(
      (model) => model.table !== 'kvitto',
    );
    fixture.design.tasks[0].table = 'linjer';
    const { target, result } = await load(fixture);
    expect(result).toMatchObject({ ok: true, loaded: { sale: 2, linjer: 3 } });
    expect((await target.proveDesign())?.history).toEqual({ kind: 'rows' });
    expect((await target.proveProposal())?.review.history).toMatchObject({
      rows: 3,
      revenue: 2300,
    });
    expect(draft.def.models).not.toHaveProperty('Kvitto');
  });
});
