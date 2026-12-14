/** Narrow app-shell projections of the canonical simple-products, stock and sales recipes. */
import { parseRuntimeReportSpec } from '@happyvertical/smrt-reports';
import {
  IMPORT_PLAN_SCHEMA,
  type ImportPlan,
  type LoadBatch,
  PLAN_KEY_PATTERN,
  type PlanField,
  validatePlan,
} from '@happyvertical/smrt-spreadsheets/import';
import { range } from '@happyvertical/spreadsheets';
import type { Command } from './commands.ts';
import type { Row } from './data-migrations.ts';
import type { AppDefinition } from './definition.ts';
import type { AppHost } from './host.ts';
import {
  type ImportNames,
  importNames,
  WORKBOOK_LOOKUP,
  WORKBOOK_ROW,
} from './import-names.ts';
import type { EnginePrincipal } from './principal.ts';
import type { WorkbookSaleHistoryPreview } from './workbook-import-decisions.ts';
import {
  composeWorkbookSalesHistory,
  type WorkbookSalesHistoryOptions,
} from './workbook-sales-history.ts';

const key = { type: 'string', pattern: PLAN_KEY_PATTERN.source };
function object(properties: Record<string, unknown>, optional: string[] = []) {
  return {
    type: 'object',
    additionalProperties: false,
    properties,
    required: Object.keys(properties).filter(
      (name) => !optional.includes(name),
    ),
  };
}

export const WORKBOOK_PROPOSAL_SCHEMA = {
  ...IMPORT_PLAN_SCHEMA,
  properties: {
    ...(IMPORT_PLAN_SCHEMA.properties as Record<string, unknown>),
    proposal: object({
      kind: { const: 'salesAndStock' },
      stock: object({ table: key, onHand: key }),
      history: object(
        { table: key, product: key, quantity: key, unitPrice: key, total: key },
        ['total'],
      ),
    }),
  },
};

export const WORKBOOK_PROPOSAL_GUIDE =
  'When the workbook clearly provides a product stock snapshot and separate historical sale lines, propose the supported product, stock and sales contributions with proposal.kind salesAndStock. ' +
  'Give stock.table, stock.onHand, history.table, history.product (a required reference to stock.table), history.quantity, and history.unitPrice. ' +
  'Use exact plan keys, a unique required stock lookup key, required direct whole number fields for stock on hand and quantity sold, and a required direct money field with explicit currency and scale for unit price. ' +
  'Set history.total only for a money field in the same units that represents quantity times unit price. The app computes this total if omitted. ' +
  'Map historical lines individually and leave distinct off. Keep the opening stock snapshot as supplied. Do not synthesize historical receipt headers. ' +
  'Omit proposal for other workbooks, including contacts or ambiguous business data.';

export interface WorkbookProposalSelection {
  kind: 'salesAndStock';
  stock: { table: string; onHand: string };
  history: {
    table: string;
    product: string;
    quantity: string;
    unitPrice: string;
    total?: string;
  };
}

export interface WorkbookProposal extends WorkbookProposalSelection {
  history: WorkbookProposalSelection['history'] & { total: string };
  money: { currency: string; scale: number };
  projection?: 'unified-sale-v1';
}

export interface WorkbookProposalReview extends WorkbookProposal {
  stock: WorkbookProposal['stock'] & { rows: number };
  history: WorkbookProposal['history'] & { rows: number; revenue: number };
  saleModel: string;
  lineModel: string;
  unifiedSales?: {
    sales: number;
    items: number;
    grouping: 'rows' | 'receipts' | 'customer-date';
    groupingSummary?: WorkbookSaleHistoryPreview;
    sourceTables: string[];
    revenueReport: string;
  };
}

export interface WorkbookRecipeRef {
  id: 'products.simple' | 'inventory.stock' | 'commerce.sales';
  version: 1;
  models: string[];
  postingModel?: string;
}

export interface ProvenWorkbookProposal {
  review: WorkbookProposalReview;
  recipeRefs: WorkbookRecipeRef[];
}

export class WorkbookProposalError extends Error {
  constructor(
    readonly path: string,
    message: string,
  ) {
    super(message);
    this.name = 'WorkbookProposalError';
  }
}

/** Keep the app-shell classifier outside the reusable spreadsheet plan schema. */
export function splitWorkbookProposal(input: unknown): {
  plan: unknown;
  selection?: WorkbookProposalSelection;
} {
  if (!input || typeof input !== 'object' || !Object.hasOwn(input, 'proposal'))
    return { plan: input };
  const { proposal, ...plan } = input as ImportPlan & {
    proposal: WorkbookProposalSelection;
  };
  return { plan, selection: proposal };
}

function requiredDirect(field: PlanField | undefined): field is PlanField {
  return field?.required === true && field.column !== undefined;
}

function validWholeColumn(field: PlanField | undefined): boolean {
  return requiredDirect(field) && ['integer', 'number'].includes(field.type);
}

function overlappingSources(
  a: ImportPlan['tables'][number]['source'],
  b: ImportPlan['tables'][number]['source'],
): boolean {
  if (a.sheet !== b.sheet) return false;
  const left = range(a.range);
  const right = range(b.range);
  return (
    a.headerRow <= right.end.row &&
    b.headerRow <= left.end.row &&
    left.start.col <= right.end.col &&
    right.start.col <= left.end.col
  );
}

/** Resolve required plan roles before running the canonical checker and loader. */
export function prepareWorkbookProposal(
  plan: ImportPlan,
  selection: WorkbookProposalSelection,
): { plan: ImportPlan; proposal: WorkbookProposal } {
  const fail = (path: string, message: string): never => {
    throw new WorkbookProposalError(`proposal.${path}`, message);
  };
  const next = structuredClone(plan);
  const stock = next.tables.find(
    (table) => table.key === selection.stock.table,
  );
  const history = next.tables.find(
    (table) => table.key === selection.history.table,
  );
  if (
    !stock ||
    !history ||
    stock === history ||
    overlappingSources(stock.source, history.source)
  )
    return fail(
      'history.table',
      'Stock and historical lines need separate source ranges.',
    );
  if (stock.source.distinct || history.source.distinct)
    return fail(
      'history.table',
      'Stock and historical sources must keep each workbook row.',
    );
  const onHand = stock.fields.find(
    (field) => field.key === selection.stock.onHand,
  );
  if (!validWholeColumn(onHand))
    return fail(
      'stock.onHand',
      'Opening stock needs a required whole-number source column.',
    );
  if (
    !stock.lookupKey?.length ||
    !stock.lookupKey.every((name) => {
      const field = stock.fields.find((item) => item.key === name);
      return requiredDirect(field) && field.column !== onHand?.column;
    })
  )
    return fail(
      'stock.table',
      'Stock needs a required, separate product lookup key.',
    );
  const product = history.fields.find(
    (field) => field.key === selection.history.product,
  );
  if (product?.required !== true || product.reference?.table !== stock.key)
    return fail(
      'history.product',
      'Every historical line needs a required product link to stock.',
    );
  const quantity = history.fields.find(
    (field) => field.key === selection.history.quantity,
  );
  if (!validWholeColumn(quantity))
    return fail(
      'history.quantity',
      'Sold quantity needs a required whole-number source column.',
    );
  const price = history.fields.find(
    (field) => field.key === selection.history.unitPrice,
  );
  if (!requiredDirect(price) || price.type !== 'money' || !price.money)
    return fail(
      'history.unitPrice',
      'Unit price needs a required money column with currency and decimal scale.',
    );
  if (
    price.column === quantity?.column ||
    product.reference.columns.some(
      (column) => column === quantity?.column || column === price.column,
    )
  )
    return fail(
      'history.unitPrice',
      'Product, quantity and unit price need separate source columns.',
    );

  let total = selection.history.total;
  if (total !== undefined) {
    const field = history.fields.find((field) => field.key === total);
    if (
      !field ||
      field === price ||
      field.type !== 'money' ||
      field.money?.currency !== price.money.currency ||
      field.money?.scale !== price.money.scale ||
      field.column === price.column ||
      (field.column !== undefined &&
        (field.column === quantity?.column ||
          product.reference.columns.includes(field.column)))
    )
      return fail(
        'history.total',
        'Line total needs a separate money field with the same currency and scale as unit price.',
      );
  } else {
    const used = new Set(history.fields.map((field) => field.key));
    total = 'historical_revenue';
    for (let n = 2; used.has(total); n++) total = `historical_revenue_${n}`;
    history.fields.push({
      key: total,
      label: 'Line total',
      type: 'money',
      money: price.money,
      calculated: {
        op: 'mul',
        left: { col: selection.history.quantity },
        right: { col: selection.history.unitPrice },
      },
    });
  }
  return {
    plan: validatePlan(next),
    proposal: {
      kind: 'salesAndStock',
      stock: selection.stock,
      history: { ...selection.history, total },
      money: price.money,
    },
  };
}

type StockRow = { row: number; lookup: string; onHand: number };
type HistoryRow = {
  row: number;
  lookup: string;
  quantity: number;
  price: number;
  total: number;
};

function revenueReport(
  name: string,
  label: string,
  source: string,
  field: string,
): Command {
  return {
    type: 'defineReport',
    name,
    definition: {
      label,
      spec: parseRuntimeReportSpec({
        version: 1,
        title: label,
        source,
        measures: [{ fn: 'sum', field, as: 'revenue' }],
      }),
    },
  };
}

/**
 * The executable contribution uses app-owned models and normal replayable commands.
 * These are the roles this shell supports from the three canonical recipes.
 */
function composeLegacyWorkbookProposal(
  proposal: WorkbookProposal,
  names: ImportNames,
  occupied: AppDefinition,
  stockLookupKey: readonly string[],
) {
  const stock = names.tables[proposal.stock.table];
  const history = names.tables[proposal.history.table];
  // Reuse the same model and report allocation rules as workbook tables.
  const supporting = importNames(
    {
      tables: [
        { key: 'sale', fields: [] },
        { key: 'sale_line', fields: [] },
      ],
      reports: [{ key: 'historical_revenue' }, { key: 'posted_revenue' }],
    },
    occupied,
  );
  const saleModel = supporting.tables.sale.model;
  const lineModel = supporting.tables.sale_line.model;
  const gross = 'gross';
  const request = 'requestFingerprint';
  const whole = { type: 'integer', required: true } as const;
  const money = { type: 'money', money: proposal.money } as const;
  const commands: Command[] = [
    {
      type: 'defineModel',
      name: saleModel,
      label: 'Sales',
      titleField: 'name',
      fields: {
        name: { type: 'text', label: 'Sale name' },
        date: { type: 'date', label: 'Sale date' },
        [gross]: { ...money, label: 'Posted total' },
        [request]: { type: 'text', label: 'Request fingerprint' },
      },
    },
    { type: 'hideField', model: saleModel, field: request },
    {
      type: 'defineModel',
      name: lineModel,
      label: 'Sale lines',
      fields: {
        sale: {
          type: 'reference',
          ref: saleModel,
          required: true,
          label: 'Sale',
        },
        product: {
          type: 'reference',
          ref: stock.model,
          required: true,
          label: 'Product',
        },
        quantity: { ...whole, label: 'Quantity' },
        unitPrice: { ...money, required: true, label: 'Unit price' },
      },
    },
    {
      type: 'defineSalePosting',
      definition: {
        sale: { model: saleModel, gross, request },
        line: {
          model: lineModel,
          sale: 'sale',
          product: 'product',
          quantity: 'quantity',
          unitPrice: 'unitPrice',
        },
        stock: {
          model: stock.model,
          onHand: stock.fields[proposal.stock.onHand],
        },
      },
    },
    {
      type: 'defineTransaction',
      definition: {
        kind: 'sale',
        model: saleModel,
        header: { date: 'date', total: gross },
        lines: {
          model: lineModel,
          parentField: 'sale',
          subject: 'product',
          quantity: 'quantity',
          unitPrice: 'unitPrice',
        },
      },
    },
    revenueReport(
      supporting.reports.historical_revenue,
      'Historical revenue',
      history.model,
      history.fields[proposal.history.total],
    ),
    revenueReport(
      supporting.reports.posted_revenue,
      'Posted revenue',
      saleModel,
      gross,
    ),
  ];
  const recipeRefs: WorkbookRecipeRef[] = [
    { id: 'products.simple', version: 1, models: [stock.model] },
    { id: 'inventory.stock', version: 1, models: [stock.model] },
    {
      id: 'commerce.sales',
      version: 1,
      models: [stock.model, history.model, saleModel, lineModel],
      postingModel: saleModel,
    },
  ];
  const stockRows: StockRow[] = [];
  const historyRows: HistoryRow[] = [];
  const badProof = () =>
    new WorkbookProposalError(
      'proposal',
      'The loaded stock and historical lines did not match their workbook rows.',
    );
  return {
    commands,
    saleModel,
    lineModel,
    observe(batch: LoadBatch) {
      if (batch.table === proposal.stock.table) {
        for (const { sourceRow, values } of batch.records) {
          const onHand = values[proposal.stock.onHand];
          if (
            typeof onHand !== 'number' ||
            !Number.isSafeInteger(onHand) ||
            onHand < 0
          )
            throw new WorkbookProposalError(
              'proposal.stock.onHand',
              'Opening stock must be a nonnegative whole number.',
            );
          const lookup = JSON.stringify(
            stockLookupKey.map((key) => values[key] ?? null),
          );
          stockRows.push({ row: sourceRow, lookup, onHand });
        }
      } else if (batch.table === proposal.history.table) {
        for (const { sourceRow, values, references } of batch.records) {
          const quantity = values[proposal.history.quantity];
          const price = values[proposal.history.unitPrice];
          const ref = references[proposal.history.product];
          if (
            !ref ||
            typeof quantity !== 'number' ||
            !Number.isSafeInteger(quantity) ||
            quantity < 1 ||
            typeof price !== 'number' ||
            !Number.isSafeInteger(price) ||
            price < 0 ||
            !Number.isSafeInteger(quantity * price)
          )
            throw new WorkbookProposalError(
              'proposal.history',
              'Historical lines need a linked product, a positive whole quantity and a nonnegative unit price.',
            );
          historyRows.push({
            row: sourceRow,
            lookup: JSON.stringify(ref.key),
            quantity,
            price,
            total: quantity * price,
          });
        }
      }
    },
    async prove(
      host: AppHost,
      caller: EnginePrincipal,
    ): Promise<ProvenWorkbookProposal> {
      const onHand = stock.fields[proposal.stock.onHand];
      const product = history.fields[proposal.history.product];
      const quantity = history.fields[proposal.history.quantity];
      const price = history.fields[proposal.history.unitPrice];
      const total = history.fields[proposal.history.total];
      const actualStock = await host.readStoredRows(
        caller,
        stock.model,
        ['id', WORKBOOK_ROW, WORKBOOK_LOOKUP, onHand],
        WORKBOOK_ROW,
      );
      const actualHistory = await host.readStoredRows(
        caller,
        history.model,
        [WORKBOOK_ROW, product, quantity, price, total],
        WORKBOOK_ROW,
      );
      if (
        !stockRows.length ||
        !historyRows.length ||
        actualStock.length !== stockRows.length ||
        actualHistory.length !== historyRows.length
      )
        throw badProof();
      const products = new Map<string, unknown>();
      for (const [index, row] of actualStock.entries()) {
        const expected = stockRows[index];
        if (
          row[WORKBOOK_ROW] !== expected.row ||
          row[WORKBOOK_LOOKUP] !== expected.lookup ||
          row[onHand] !== expected.onHand
        )
          throw badProof();
        products.set(expected.lookup, row.id);
      }
      let revenue = 0;
      for (const [index, row] of actualHistory.entries()) {
        const expected = historyRows[index];
        if (
          row[WORKBOOK_ROW] !== expected.row ||
          !products.has(expected.lookup) ||
          row[product] !== products.get(expected.lookup) ||
          row[quantity] !== expected.quantity ||
          row[price] !== expected.price ||
          row[total] !== expected.total
        )
          throw badProof();
        revenue += expected.total;
        if (!Number.isSafeInteger(revenue))
          throw new WorkbookProposalError(
            'proposal.history',
            'Historical revenue is too large to verify exactly.',
          );
      }
      return {
        recipeRefs,
        review: {
          ...proposal,
          stock: { ...proposal.stock, rows: actualStock.length },
          history: { ...proposal.history, rows: actualHistory.length, revenue },
          saleModel,
          lineModel,
        },
      };
    },
  };
}

export type WorkbookProposalComposition = ReturnType<
  typeof composeLegacyWorkbookProposal
> & {
  sourceTables?: string[];
  revenueReport?: string;
  postingCommand?: Extract<Command, { type: 'defineSalePosting' }>;
  plannedRows?(): { sales: Row[]; items: Row[] };
  materialize?(
    host: AppHost,
    caller: EnginePrincipal,
    run: (command: Command) => Promise<unknown>,
  ): Promise<{ sales: number; lines: number }>;
};

export function composeWorkbookProposal(
  proposal: WorkbookProposal,
  names: ImportNames,
  occupied: AppDefinition,
  stockLookupKey: readonly string[],
  options?: WorkbookSalesHistoryOptions,
): WorkbookProposalComposition {
  const source = composeLegacyWorkbookProposal(
    proposal,
    names,
    occupied,
    stockLookupKey,
  );
  if (options)
    return composeWorkbookSalesHistory(
      proposal,
      names,
      occupied,
      source,
      options,
    );
  if (proposal.projection)
    throw new WorkbookProposalError(
      'proposal.projection',
      'Unified sales need the checked workbook design and source fingerprint.',
    );
  return source;
}
