import { describe, expect, it } from 'vitest';
import type {
  WorkbookCatalog,
  WorkbookCatalogColumn,
  WorkbookCatalogRegion,
} from './workbook-catalog.ts';
import {
  bindingVariables,
  intentVariables,
  validateWorkbookBindings,
  validateWorkbookIntent,
  type WorkbookBindings,
  type WorkbookIntent,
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
  column('c5', 'Price (CAD)', 3, { kind: 'number' }),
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
  it('allows different goals and capability choices over the same evidence', () => {
    const posting = saleDesign();
    const browsing: WorkbookIntent = {
      ...posting,
      goal: 'Browse historical counter sales',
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
    design.tasks[1] = { ...design.tasks[1], kind: 'create' };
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
    ).toThrow(/a parent region with evidence/);
    expect(() =>
      validateWorkbookBindings(
        { version: 1, lookups: [], links: [], sales: null, history: null },
        catalog,
        design,
      ),
    ).toThrow(/parent link/);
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
    expect(validateWorkbookBindings(bindings, workbook, design)).toEqual(
      bindings,
    );
    bindings.links.pop();
    expect(() => validateWorkbookBindings(bindings, workbook, design)).toThrow(
      /distinct receipt ID/,
    );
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
    expect(validateWorkbookIntent(design, catalog).reports).toEqual([
      units,
      count,
    ]);
    design.reports = [{ ...units, field: 'c2' }];
    expect(() => validateWorkbookIntent(design, catalog)).toThrow(
      /numeric column in the report region/,
    );
    design.reports = [{ ...units, groupBy: 'c1' }];
    expect(() => validateWorkbookIntent(design, catalog)).toThrow(
      /grouping column in the report region/,
    );
    design.reports = [{ ...count, field: 'c2' }];
    expect(() => validateWorkbookIntent(design, catalog)).toThrow(
      /count its rows/,
    );
    design.reports = [units, units];
    expect(() => validateWorkbookIntent(design, catalog)).toThrow(
      /distinct report key/,
    );
  });
});
