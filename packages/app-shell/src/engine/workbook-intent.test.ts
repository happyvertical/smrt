import {
  type Cell,
  createSheet,
  createWorkbook,
} from '@happyvertical/spreadsheets';
import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import {
  buildWorkbookCatalog,
  type WorkbookCatalog,
  type WorkbookCatalogColumn,
  type WorkbookCatalogRegion,
} from './workbook-catalog.ts';
import {
  bindingVariables,
  intentVariables,
  validateWorkbookBindings,
  validateWorkbookIntent,
  type WorkbookBindings,
  type WorkbookIntent,
  workbookBindingsSchema,
  workbookIntentSchema,
} from './workbook-intent.ts';

function column(
  id: string,
  label: string,
  offset: number,
  options: Partial<WorkbookCatalogColumn> = {},
): WorkbookCatalogColumn {
  return {
    id,
    key: id.toLowerCase(),
    label,
    column: offset,
    kind: 'text',
    unique: false,
    complete: true,
    formulaCount: 0,
    uncachedFormulaCount: 0,
    examples: [],
    ...options,
  };
}

function region(
  id: string,
  label: string,
  columns: WorkbookCatalogColumn[],
): WorkbookCatalogRegion {
  return {
    id,
    key: id.toLowerCase(),
    label,
    sheet: label,
    range: 'A1:E10',
    headerRow: 1,
    rows: 9,
    columns,
  };
}

const stock = region('r1', 'Warehouse', [
  column('c1', 'Item code', 1, { unique: true }),
  column('c2', 'Available units', 2, { kind: 'integer' }),
]);
const sales = region('r2', 'Counter sales', [
  column('c3', 'Item code', 1),
  column('c4', 'Units', 2, { kind: 'integer' }),
  column('c5', 'Price (CAD)', 3, {
    kind: 'number',
    currencyFormat: '"CAD"0.00',
  }),
  column('c6', 'Receipt number', 4),
  column('c7', 'Sale total (CAD)', 5, { kind: 'number', formulaCount: 9 }),
]);
const productLink = {
  fromRegion: sales.id,
  fromColumn: 'c3',
  toRegion: stock.id,
  toColumn: 'c1',
};
const catalog: WorkbookCatalog = {
  version: 1,
  regions: [stock, sales],
  links: [productLink],
  receiptGroups: [
    { region: sales.id, receipt: 'c6', groups: 3, headerColumns: ['c6'] },
  ],
};

function saleDesign(): WorkbookIntent {
  return {
    version: 1,
    goal: 'Run the counter and keep track of stock',
    activities: [
      {
        label: 'Review past sales',
        evidence: [{ region: sales.id, column: 'c3' }],
        status: 'observed',
      },
      {
        label: 'Record the next sale',
        evidence: [{ region: stock.id, column: 'c2' }],
        status: 'inferred',
      },
    ],
    questions: [],
    regions: [
      {
        region: stock.id,
        role: 'primary',
        visibility: 'visible',
        label: 'Counter stock',
      },
      { region: sales.id, role: 'history', visibility: 'visible' },
    ],
    tasks: [
      {
        key: 'browse_goods',
        label: 'Check stock',
        kind: 'browse',
        region: stock.id,
      },
      {
        key: 'past_sales',
        label: 'Find past sales',
        kind: 'browse',
        region: sales.id,
      },
    ],
    sales: { stockRegion: stock.id, historyRegion: sales.id },
    history: { region: sales.id, kind: 'receipts' },
  };
}

function saleBindings(): WorkbookBindings {
  return {
    version: 1,
    lookups: [{ region: stock.id, column: 'c1' }],
    links: [productLink],
    sales: {
      onHand: 'c2',
      product: 'c3',
      quantity: 'c4',
      unitPrice: 'c5',
      total: 'c7',
      currency: 'CAD',
      scale: 2,
    },
    history: { receipt: 'c6', headerColumns: ['c6'] },
  };
}

describe('workbook intent', () => {
  it('keeps the supported sale when a fresh design also suggests writing directly to its historical lines', () => {
    const design = saleDesign();
    design.history = { region: sales.id, kind: 'rows' };
    design.tasks.push({
      key: 'record_sale',
      label: 'Record another sale',
      kind: 'create',
      region: sales.id,
    });

    const resolved = validateWorkbookIntent(design, catalog, {
      requireExplicitReceipt: true,
      resolveHistoryRole: true,
      resolveSalesTask: true,
    });
    expect(resolved.sales).toEqual(design.sales);
    expect(resolved.tasks).toEqual(design.tasks.slice(0, 2));
    expect(design.tasks.at(-1)?.kind).toBe('create');
    expect(() =>
      validateWorkbookIntent(design, catalog, { resolveHistoryRole: true }),
    ).toThrow(expect.objectContaining({ path: 'intent.tasks.2.kind' }));
  });

  it('keeps a read-only task when the direct sales-history write is the only task proposed', () => {
    const design = saleDesign();
    design.history = { region: sales.id, kind: 'rows' };
    design.tasks = [
      {
        key: 'record_sale',
        label: 'Record another sale',
        kind: 'create',
        region: sales.id,
      },
    ];

    const options = { resolveHistoryRole: true, resolveSalesTask: true };
    const resolved = validateWorkbookIntent(design, catalog, options);
    expect(resolved.tasks).toEqual([
      {
        key: 'browse_sale_history',
        label: sales.label,
        kind: 'browse',
        region: sales.id,
      },
    ]);
    expect(() =>
      validateWorkbookIntent({ ...design, sales: null }, catalog, options),
    ).toThrow(expect.objectContaining({ path: 'intent.tasks.0.kind' }));
  });

  it('keeps portable length checks on the wire and rejects blank design text on the host', () => {
    const wire = workbookIntentSchema(catalog);
    expect(wire.properties.goal).toEqual({
      type: 'string',
      minLength: 1,
      maxLength: 500,
    });
    expect(() =>
      validateWorkbookIntent({ ...saleDesign(), goal: ' \n ' }, catalog),
    ).toThrow(expect.objectContaining({ path: 'intent.goal' }));
  });

  it('allows different goals and capability choices over the same evidence', () => {
    const posting = saleDesign();
    const browsing: WorkbookIntent = {
      ...posting,
      goal: 'Report on historical counter sales and disable future entries',
      activities: posting.activities.slice(0, 1),
      sales: null,
      history: { region: sales.id, kind: 'rows' },
    };
    expect(validateWorkbookIntent(posting, catalog)).toEqual(posting);
    expect(validateWorkbookIntent(browsing, catalog)).toEqual(browsing);
    expect(validateWorkbookBindings(saleBindings(), catalog, posting)).toEqual(
      saleBindings(),
    );
    expect(
      validateWorkbookBindings(
        { version: 1, lookups: [], links: [], sales: null, history: null },
        catalog,
        browsing,
      ),
    ).toMatchObject({ sales: null, history: null });
    expect(() =>
      validateWorkbookBindings(saleBindings(), catalog, browsing),
    ).toThrow(/supported by this design/);
  });

  it('exposes related equipment work without offering sales for linked integer measurements', () => {
    const equipment = region('r1', 'Reçus', [
      column('c1', 'Code matériel', 1, { unique: true }),
      column('c2', 'Stock', 2, { kind: 'integer' }),
    ]);
    const interventions = region('r2', 'Ventes', [
      column('c3', 'Code matériel', 1),
      column('c4', 'Durée', 2, { kind: 'integer' }),
      column('c5', 'Pression mesurée', 3, { kind: 'number' }),
    ]);
    const serviceCatalog = {
      ...catalog,
      regions: [equipment, interventions],
      receiptGroups: [],
    };
    const evidence = JSON.parse(intentVariables(serviceCatalog).evidence);
    expect(evidence.salesChoices).toEqual([]);
    expect(evidence.links).toEqual([['r2', 'c3', 'r1', 'c1']]);
    const design = saleDesign();
    design.history = null;
    expect(() => validateWorkbookIntent(design, serviceCatalog)).toThrow(
      /workbook roles/,
    );
    design.goal = 'Consigner les inspections du matériel';
    design.sales = null;
    design.regions[1].role = 'related';
    design.tasks[1] = {
      key: 'consigner_inspection',
      label: 'Consigner une inspection',
      kind: 'related',
      region: interventions.id,
      parent: equipment.id,
    };
    expect(validateWorkbookIntent(design, serviceCatalog)).toEqual(design);
  });

  it('offers historical lines with saved line extensions and a separate whole stock balance', () => {
    const balance = createSheet('Feuille sans titre');
    const lines = createSheet('Données sauvegardées');
    const populate = (
      sheet: typeof balance,
      startRow: number,
      startColumn: number,
      rows: (string | number | Cell)[][],
    ) => {
      rows.forEach((cells, y) => {
        cells.forEach((value, x) => {
          sheet.cells.set(
            startRow + y,
            startColumn + x,
            typeof value === 'object'
              ? value
              : { type: typeof value === 'number' ? 'number' : 'text', value },
          );
        });
      });
    };
    const total = (text: string, value: number): Cell => ({
      type: 'number',
      value,
      formula: { text, dialect: 'excel-a1', functions: [], references: [] },
    });
    populate(balance, 3, 2, [
      ['Code article', 'Désignation', 'Quantité disponible'],
      ['A', 'Tasse', 10],
      ['B', 'Pot', 6],
    ]);
    populate(lines, 5, 3, [
      ['Nº de reçu', 'Code article', 'Prix unitaire', 'Qté', 'Montant'],
      ['P01', 'A', 8, 2, total('F6*E6', 16)],
      ['P01', 'B', 5, 1, total('=E7*$F7', 5)],
      ['P02', 'A', 8, 1, total('F8*E8', 8)],
    ]);
    const actual = buildWorkbookCatalog(createWorkbook([lines, balance]), 100);
    expect(JSON.parse(intentVariables(actual).evidence).salesChoices).toEqual([
      {
        stockRegion: 'r2',
        historyRegion: 'r1',
        inlineReceiptIds: [],
        linkedReceiptIds: [],
      },
    ]);
  });

  it('uses a uniquely evidenced parent for a fresh create task in a related region', () => {
    const design = saleDesign();
    design.sales = null;
    design.history = null;
    design.regions[1].role = 'related';
    design.tasks = [
      {
        key: 'new_entry',
        label: 'Create new entry',
        kind: 'create',
        region: sales.id,
      },
    ];
    expect(validateWorkbookIntent(design, catalog).tasks).toEqual(design.tasks);
    expect(
      validateWorkbookIntent(design, catalog, { resolveRelatedCreate: true })
        .tasks,
    ).toEqual([{ ...design.tasks[0], kind: 'related', parent: stock.id }]);

    const secondParent = region('r3', 'Alternate catalog', [
      column('c8', 'Alternate item code', 1, { unique: true }),
    ]);
    const ambiguous = {
      ...catalog,
      regions: [...catalog.regions, secondParent],
      links: [
        ...catalog.links,
        { ...productLink, toRegion: secondParent.id, toColumn: 'c8' },
      ],
    };
    design.regions.push({
      region: secondParent.id,
      role: 'reference',
      visibility: 'supporting',
    });
    expect(() =>
      validateWorkbookIntent(design, ambiguous, { resolveRelatedCreate: true }),
    ).toThrow(/Choose a verified parent/);
  });

  it('uses explicit history declarations to resolve fresh browse-only roles', () => {
    const design = saleDesign();
    design.regions[1].role = 'related';
    design.history = { region: sales.id, kind: 'receipts', receipt: 'c6' };
    const fresh = { requireExplicitReceipt: true, resolveHistoryRole: true };
    const result = validateWorkbookIntent(design, catalog, fresh);
    expect(result).toEqual({
      ...design,
      regions: [design.regions[0], { ...design.regions[1], role: 'history' }],
    });
    expect(design.regions[1].role).toBe('related');
    expect(validateWorkbookIntent(result, catalog)).toEqual(result);
    expect(() => validateWorkbookIntent(design, catalog)).toThrow(
      /history role/,
    );

    const saleOnly = validateWorkbookIntent(
      { ...design, history: null },
      catalog,
      fresh,
    );
    expect(saleOnly.regions[1].role).toBe('history');

    const headers = region('r3', 'Receipt headers', [
      column('c8', 'Receipt identity', 1, { unique: true }),
    ]);
    const linked = {
      ...catalog,
      regions: [...catalog.regions, headers],
      links: [
        ...catalog.links,
        {
          fromRegion: sales.id,
          fromColumn: 'c6',
          toRegion: headers.id,
          toColumn: 'c8',
        },
      ],
    };
    design.regions.push({
      region: headers.id,
      role: 'reference',
      visibility: 'supporting',
    });
    design.history.headerRegion = headers.id;
    expect(validateWorkbookIntent(design, linked, fresh).regions[2]).toEqual({
      ...design.regions[2],
      role: 'history',
    });
  });

  it.each([
    { region: sales.id, kind: 'receipts' },
    { region: sales.id, kind: 'receipts', receipt: 'c4' },
    {
      region: sales.id,
      kind: 'receipts',
      receipt: 'c6',
      headerColumns: ['c5'],
    },
    {
      region: sales.id,
      kind: 'receipts',
      receipt: 'c6',
      headerRegion: stock.id,
    },
    'receipts',
  ])('keeps separate sales rows for invalid fresh history %j', (history) => {
    const proposal = { ...saleDesign(), history };
    const strict = { requireExplicitReceipt: true };
    expect(() => validateWorkbookIntent(proposal, catalog, strict)).toThrow(
      expect.objectContaining({
        path: expect.stringMatching(/^intent\.history(?:\.|$)/),
      }),
    );
    expect(
      validateWorkbookIntent(proposal, catalog, {
        ...strict,
        preferVerifiedSaleReceipts: true,
      }),
    ).toEqual({
      ...proposal,
      history: { kind: 'rows', region: sales.id },
    });
    expect(proposal.history).toBe(history);
  });

  it('validates the entire fresh sales design again after repairing history', () => {
    const proposal = {
      ...saleDesign(),
      history: { kind: 'receipts', region: sales.id, receipt: 'unknown' },
    };
    const fresh = {
      requireExplicitReceipt: true,
      preferVerifiedSaleReceipts: true,
    };
    const duplicateTask = {
      ...proposal,
      tasks: [proposal.tasks[0], proposal.tasks[0]],
    };
    expect(() => validateWorkbookIntent(duplicateTask, catalog, fresh)).toThrow(
      expect.objectContaining({ path: 'intent.tasks.1.key' }),
    );
    const badRole = {
      ...proposal,
      regions: [
        { ...proposal.regions[0], role: 'related' },
        proposal.regions[1],
      ],
    };
    expect(() => validateWorkbookIntent(badRole, catalog, fresh)).toThrow(
      expect.objectContaining({ path: 'intent.sales' }),
    );
    for (const invalid of [
      { ...proposal, sales: null },
      {
        ...proposal,
        sales: { stockRegion: sales.id, historyRegion: stock.id },
      },
      { ...proposal, buyer: 'unsupported' },
    ]) {
      expect(() => validateWorkbookIntent(invalid, catalog, fresh)).toThrow();
    }
    expect(() =>
      validateWorkbookIntent(proposal, { ...catalog, links: [] }, fresh),
    ).toThrow();
  });

  it('preserves null history and still requires the history field in a fresh sales design', () => {
    const { history: _history, ...proposal } = saleDesign();
    const fresh = {
      requireExplicitReceipt: true,
      preferVerifiedSaleReceipts: true,
    };
    expect(
      validateWorkbookIntent({ ...proposal, history: null }, catalog, fresh),
    ).toEqual({ ...proposal, history: null });
    expect(() => validateWorkbookIntent(proposal, catalog, fresh)).toThrow(
      expect.objectContaining({ path: 'intent' }),
    );
  });

  it('rejects fresh write and stock conflicts instead of changing the proposed workflow', () => {
    const design = saleDesign();
    design.regions[1].role = 'related';
    design.history = { region: sales.id, kind: 'receipts', receipt: 'c6' };
    const fresh = {
      requireExplicitReceipt: true,
      resolveHistoryRole: true,
      resolveRelatedCreate: true,
    };
    const { key, label, region } = design.tasks[1];
    const historicalTask = { key, label, region };
    design.tasks[1] = { ...historicalTask, kind: 'create' };
    expect(() => validateWorkbookIntent(design, catalog, fresh)).toThrow(
      expect.objectContaining({
        path: 'intent.tasks.1.kind',
        message: expect.stringContaining('browse'),
      }),
    );
    expect(design.tasks[1].kind).toBe('create');

    design.tasks[1] = { ...historicalTask, kind: 'browse' };
    design.regions[0].role = 'reference';
    const {
      key: stockKey,
      label: stockLabel,
      region: stockRegion,
    } = design.tasks[0];
    const stockTask = { key: stockKey, label: stockLabel, region: stockRegion };
    design.tasks[0] = { ...stockTask, kind: 'create' };
    expect(() => validateWorkbookIntent(design, catalog, fresh)).toThrow(
      expect.objectContaining({ path: 'intent.tasks.0.kind' }),
    );

    design.tasks[0] = { ...stockTask, kind: 'browse' };
    design.history = { region: stock.id, kind: 'rows' };
    expect(() => validateWorkbookIntent(design, catalog, fresh)).toThrow(
      expect.objectContaining({ path: 'intent.history.region' }),
    );
    expect(design.regions[0].role).toBe('reference');
  });

  it('rejects unknown roles, unlisted evidence IDs and columns from another region', () => {
    const design = saleDesign();
    expect(() =>
      validateWorkbookIntent(
        {
          ...design,
          regions: [{ ...design.regions[0], role: 'write' }, design.regions[1]],
        },
        catalog,
      ),
    ).toThrow(/supported workbook roles/);
    expect(() =>
      validateWorkbookIntent(
        {
          ...design,
          regions: [
            { ...design.regions[0], region: 'other' },
            design.regions[1],
          ],
        },
        catalog,
      ),
    ).toThrow(/evidence IDs/);
    const first = design.activities[0];
    design.activities[0] = {
      ...first,
      evidence: [{ region: stock.id, column: 'c3' }],
    };
    expect(() => validateWorkbookIntent(design, catalog)).toThrow(
      /named region/,
    );
    design.activities[0] = {
      ...first,
      evidence: [{ region: stock.id, column: 'wrong' }],
    };
    expect(() => validateWorkbookIntent(design, catalog)).toThrow(
      /evidence IDs/,
    );
  });

  it('rejects writes to history and demands an evidenced link for related work', () => {
    const design = saleDesign();
    const { key, label, region } = design.tasks[1];
    design.tasks[1] = { key, label, region, kind: 'create' };
    expect(() => validateWorkbookIntent(design, catalog)).toThrow(
      /support browse tasks/,
    );
    design.sales = null;
    design.history = null;
    design.regions[1].role = 'related';
    design.tasks[1] = { ...design.tasks[1], kind: 'related', parent: stock.id };
    expect(validateWorkbookIntent(design, catalog)).toEqual(design);
    expect(() =>
      validateWorkbookIntent(design, { ...catalog, links: [] }),
    ).toThrow(expect.objectContaining({ path: 'intent.tasks.1' }));
    expect(() =>
      validateWorkbookBindings(
        { version: 1, lookups: [], links: [], sales: null, history: null },
        catalog,
        design,
      ),
    ).toThrow(/parent link/);
  });

  it('offers only independent actions when there is no real parent, and admits exact directed parent pairs', () => {
    const local = saleDesign();
    local.regions = local.regions.slice(0, 1);
    local.tasks = local.tasks.slice(0, 1);
    local.activities = local.activities.slice(1);
    local.sales = null;
    local.history = null;
    const selfOnly = {
      ...catalog,
      regions: [stock],
      links: [{ ...productLink, fromRegion: stock.id, fromColumn: 'c2' }],
      receiptGroups: [],
    };
    const accepts = new Ajv({ strict: false }).compile(
      workbookIntentSchema(selfOnly),
    );
    expect(accepts(local)).toBe(true);
    const task = local.tasks[0];
    for (const wrong of [
      { ...task, kind: 'related', parent: stock.id },
      { ...task, kind: 'browse', parent: stock.id },
      { ...task, kind: 'create', parent: stock.id },
      { ...task, kind: 'create', region: 'forged' },
      { ...task, kind: 'remove' },
    ]) {
      expect(accepts({ ...local, tasks: [wrong] })).toBe(false);
    }
    expect(JSON.parse(intentVariables(selfOnly).evidence).taskParents).toEqual(
      [],
    );

    const design = saleDesign();
    design.sales = null;
    design.history = null;
    design.regions[1].role = 'related';
    const related = { ...design.tasks[1], kind: 'related', parent: stock.id };
    const acceptsLinked = new Ajv({ strict: false }).compile(
      workbookIntentSchema(catalog),
    );
    expect(acceptsLinked({ ...design, tasks: [related] })).toBe(true);
    expect(JSON.parse(intentVariables(catalog).evidence).taskParents).toEqual([
      { region: sales.id, parent: stock.id },
    ]);
    for (const wrong of [
      { ...related, region: stock.id, parent: sales.id },
      { ...related, parent: sales.id },
      { ...related, parent: 'forged' },
      { ...related, parent: undefined },
    ]) {
      expect(acceptsLinked({ ...design, tasks: [wrong] })).toBe(false);
    }
  });

  it('limits sales and receipt choices to complete candidate tuples', () => {
    const otherStock = region('r3', 'Stock ledger', [
      column('c8', 'Stock code', 1, { unique: true }),
      column('c9', 'Balance', 2, { kind: 'integer' }),
    ]);
    const otherSales = region('r4', 'Ledger history', [
      column('c10', 'Stock code', 1),
      column('c11', 'Quantity', 2, { kind: 'integer' }),
      column('c12', 'Price', 3, {
        kind: 'number',
        currencyFormat: '0.00"CAD"',
      }),
    ]);
    const workbook = {
      ...catalog,
      regions: [...catalog.regions, otherStock, otherSales],
      links: [
        ...catalog.links,
        {
          fromRegion: otherSales.id,
          fromColumn: 'c10',
          toRegion: otherStock.id,
          toColumn: 'c8',
        },
      ],
    };
    const design = saleDesign();
    design.regions.push(
      { region: otherStock.id, role: 'reference', visibility: 'supporting' },
      { region: otherSales.id, role: 'history', visibility: 'visible' },
    );
    const validHistory = {
      region: sales.id,
      kind: 'receipts',
      receipt: 'c6',
      headerColumns: ['c6'],
    };
    const accepts = new Ajv({ strict: false }).compile(
      workbookIntentSchema(workbook),
    );
    expect(accepts({ ...design, history: validHistory })).toBe(true);
    expect(accepts({ ...design, history: validHistory, sales: null })).toBe(
      true,
    );
    expect(
      accepts({
        ...design,
        history: validHistory,
        sales: { stockRegion: otherStock.id, historyRegion: sales.id },
      }),
    ).toBe(false);
    for (const wrong of [
      { ...validHistory, region: otherSales.id },
      { ...validHistory, receipt: 'c4' },
      { ...validHistory, headerColumns: ['c5'] },
      {
        ...validHistory,
        headerRegion: otherStock.id,
        headerColumns: undefined,
      },
    ]) {
      expect(accepts({ ...design, history: wrong })).toBe(false);
    }
    expect(accepts(design)).toBe(false);
    expect(validateWorkbookIntent(design, workbook)).toEqual(design);
  });

  it('checks exact links, typed amounts, and consistent receipt headers', () => {
    const design = saleDesign();
    const bindings = saleBindings();
    expect(() =>
      validateWorkbookBindings({ ...bindings, links: [] }, catalog, design),
    ).toThrow(/product link/);
    expect(() =>
      validateWorkbookBindings(
        {
          ...bindings,
          sales: { ...bindings.sales, quantity: 'c2' },
        },
        catalog,
        design,
      ),
    ).toThrow(/ETL roles/);
    expect(() =>
      validateWorkbookBindings(
        {
          ...bindings,
          history: { receipt: 'c6', headerColumns: ['c6', 'c7'] },
        },
        catalog,
        design,
      ),
    ).toThrow(/header identity/);
    expect(() =>
      validateWorkbookBindings(
        {
          ...bindings,
          mappings: [{ sheet: 'Warehouse', range: 'A1:B10' }],
        },
        catalog,
        design,
      ),
    ).toThrow(/ETL roles/);
  });

  it('binds a separate receipt header region through its source identity', () => {
    const headers = region('r3', 'Receipts', [
      column('c8', 'Receipt number', 1, { unique: true }),
      column('c9', 'Clerk', 2),
    ]);
    const receiptLink = {
      fromRegion: sales.id,
      fromColumn: 'c6',
      toRegion: headers.id,
      toColumn: 'c8',
    };
    const workbook = {
      ...catalog,
      regions: [...catalog.regions, headers],
      links: [...catalog.links, receiptLink],
      receiptGroups: [],
    };
    const design = saleDesign();
    design.regions.push({
      region: headers.id,
      role: 'history',
      visibility: 'supporting',
    });
    design.history = {
      region: sales.id,
      kind: 'receipts',
      headerRegion: headers.id,
    };
    const bindings = saleBindings();
    bindings.lookups.push({ region: headers.id, column: 'c8' });
    bindings.links.push(receiptLink);
    bindings.history = { receipt: 'c6', headerColumns: ['c8', 'c9'] };
    expect(validateWorkbookIntent(design, workbook)).toEqual(design);
    const explicit = {
      ...design,
      history: { ...design.history, receipt: 'c6' },
    };
    expect(
      validateWorkbookIntent(explicit, workbook, {
        requireExplicitReceipt: true,
      }),
    ).toEqual(explicit);
    expect(() =>
      validateWorkbookIntent(
        {
          ...explicit,
          history: { ...explicit.history, receipt: 'c3' },
        },
        workbook,
        { requireExplicitReceipt: true },
      ),
    ).toThrow(/evidence IDs/);
    expect(validateWorkbookBindings(bindings, workbook, design)).toEqual(
      bindings,
    );
    bindings.links.pop();
    expect(() => validateWorkbookBindings(bindings, workbook, design)).toThrow(
      /distinct receipt ID/,
    );
  });

  it('offers receipts for the selected stock pair only when their IDs are independent of product links', () => {
    const altStock = region('r3', 'Back room', [
      column('c8', 'Alternate item code', 1, { unique: true }),
      column('c9', 'Available units', 2, { kind: 'integer' }),
    ]);
    const headers = region('r4', 'Past orders', [
      column('c10', 'Past order ID', 1, { unique: true }),
    ]);
    const otherProductLink = { ...productLink, fromColumn: 'c6' };
    const workbook = {
      ...catalog,
      regions: [...catalog.regions, altStock, headers],
      links: [
        ...catalog.links,
        { ...otherProductLink, toRegion: altStock.id, toColumn: 'c8' },
        {
          ...productLink,
          toRegion: headers.id,
          toColumn: 'c10',
        },
      ],
      receiptGroups: [
        // Missing or conflicting transaction IDs leave the item code as the
        // only repeating candidate. The exact header link also uses that ID.
        { region: sales.id, receipt: 'c3', groups: 2, headerColumns: ['c3'] },
      ],
    };
    const design = saleDesign();
    design.regions.push(
      { region: altStock.id, role: 'reference', visibility: 'supporting' },
      { region: headers.id, role: 'history', visibility: 'supporting' },
    );
    const fresh = { requireExplicitReceipt: true };
    const evidence = JSON.parse(intentVariables(workbook).evidence);
    expect(evidence.salesChoices).toEqual([
      {
        stockRegion: stock.id,
        historyRegion: sales.id,
        inlineReceiptIds: [],
        linkedReceiptIds: [],
      },
      {
        stockRegion: altStock.id,
        historyRegion: sales.id,
        inlineReceiptIds: [],
        linkedReceiptIds: [],
      },
    ]);
    const grouped = {
      region: sales.id,
      kind: 'receipts',
      receipt: 'c3',
    } as const;
    const accepts = new Ajv({ strict: false }).compile(
      workbookIntentSchema(workbook),
    );
    expect(accepts({ ...design, history: grouped })).toBe(true);
    expect(() =>
      validateWorkbookIntent({ ...design, history: grouped }, workbook, fresh),
    ).toThrow(expect.objectContaining({ path: 'intent.history.receipt' }));

    const linked = { ...grouped, headerRegion: headers.id };
    expect(() =>
      validateWorkbookIntent({ ...design, history: linked }, workbook, fresh),
    ).toThrow(expect.objectContaining({ path: 'intent.history.receipt' }));

    for (const history of [grouped, linked]) {
      for (const sale of [
        null,
        { stockRegion: altStock.id, historyRegion: sales.id },
      ]) {
        const other = { ...design, sales: sale, history };
        expect(validateWorkbookIntent(other, workbook, fresh)).toEqual(other);
      }
    }
    const rows = {
      ...design,
      history: { region: sales.id, kind: 'rows' as const },
    };
    expect(validateWorkbookIntent(rows, workbook, fresh)).toEqual(rows);

    const twoProductLinks = {
      ...workbook,
      links: [...workbook.links, { ...otherProductLink }],
    };
    const conflicting = { ...design, history: grouped };
    expect(validateWorkbookIntent(conflicting, twoProductLinks)).toEqual(
      conflicting,
    );
    expect(() =>
      validateWorkbookIntent(conflicting, twoProductLinks, fresh),
    ).toThrow(expect.objectContaining({ path: 'intent.history.receipt' }));
  });

  it('keeps explicit receipt choices and rejects using the same repetition as the product link', () => {
    const withProductGroups = {
      ...catalog,
      receiptGroups: [
        ...catalog.receiptGroups,
        { region: sales.id, receipt: 'c3', groups: 2, headerColumns: ['c3'] },
      ],
    };
    const design = saleDesign();
    expect(validateWorkbookIntent(design, withProductGroups)).toEqual(design);
    expect(() =>
      validateWorkbookIntent(design, withProductGroups, {
        requireExplicitReceipt: true,
      }),
    ).toThrow(expect.objectContaining({ path: 'intent.history' }));
    design.history = { region: sales.id, kind: 'receipts', receipt: 'c3' };
    expect(() => validateWorkbookIntent(design, withProductGroups)).toThrow(
      /product link separate from the receipt ID/,
    );
    design.history = {
      region: sales.id,
      kind: 'receipts',
      receipt: 'c6',
      headerColumns: ['c6', 'c7'],
    };
    expect(() => validateWorkbookIntent(design, withProductGroups)).toThrow(
      /stable header columns/,
    );
    design.history.headerColumns = ['c6'];
    expect(validateWorkbookIntent(design, withProductGroups)).toEqual(design);
    expect(
      validateWorkbookBindings(saleBindings(), withProductGroups, design),
    ).toEqual(saleBindings());
    const acceptsBinding = new Ajv({ strict: false }).compile(
      workbookBindingsSchema(withProductGroups, design),
    );
    const wrongBinding = {
      ...saleBindings(),
      history: { receipt: 'c3', headerColumns: ['c3'] },
    };
    expect(acceptsBinding(saleBindings())).toBe(true);
    expect(acceptsBinding(wrongBinding)).toBe(false);
    expect(() =>
      validateWorkbookBindings(wrongBinding, withProductGroups, design),
    ).toThrow(expect.objectContaining({ path: 'bindings.history.receipt' }));
  });

  it('projects compact evidence without source coordinates or formula text', () => {
    const evidence = JSON.parse(intentVariables(catalog).evidence);
    expect(evidence.regions[0]).toMatchObject({
      id: 'r1',
      columns: [
        ['c1', 'Item code', 'text', 'key', null],
        ['c2', 'Available units', 'integer', 'complete', null],
      ],
    });
    expect(evidence.regions[0]).not.toHaveProperty('range');
    expect(evidence.regions[0]).not.toHaveProperty('headerRow');
    const bindingEvidence = JSON.parse(
      bindingVariables(catalog, saleDesign()).evidence,
    );
    expect(bindingEvidence.design).toMatchObject({
      sales: { stockRegion: 'r1', historyRegion: 'r2' },
    });
  });

  it('allows bounded recurring reports and validates measures and grouping against the source', () => {
    const design = saleDesign();
    design.history = { region: sales.id, kind: 'receipts', receipt: 'c6' };
    const units = {
      key: 'units_by_item',
      label: 'Units sold by item',
      region: sales.id,
      operation: 'sum' as const,
      field: 'c4',
      groupBy: 'c3',
    };
    const count = {
      key: 'stock_lines',
      label: 'Stock lines',
      region: stock.id,
      operation: 'count' as const,
    };
    design.reports = [units, count];
    const acceptsWire = new Ajv({ strict: false }).compile(
      workbookIntentSchema(catalog),
    );
    expect(acceptsWire(design)).toBe(true);
    expect(validateWorkbookIntent(design, catalog).reports).toEqual([
      units,
      count,
    ]);
    const { field: _field, ...sumWithoutField } = units;
    for (const invalid of [
      { ...units, field: 'c2' },
      { ...units, groupBy: 'c1' },
      { ...count, field: 'c2' },
      { ...units, field: 'c3' },
      sumWithoutField,
    ]) {
      design.reports = [invalid];
      expect(acceptsWire(design)).toBe(false);
      expect(() => validateWorkbookIntent(design, catalog)).toThrow(
        /supported workbook roles, tasks and evidence IDs/,
      );
    }
    design.reports = [units, units];
    expect(() => validateWorkbookIntent(design, catalog)).toThrow(
      /distinct report key/,
    );
  });
});
