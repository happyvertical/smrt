import { isDeepStrictEqual } from 'node:util';
import { parseRuntimeReportSpec } from '@happyvertical/smrt-reports';
import type {
  ImportPlan,
  PlanField,
  PlanTable,
} from '@happyvertical/smrt-spreadsheets/import';
import type { Command } from './commands.ts';
import {
  LOAD_LIMITS,
  type LoadRecordsCommand,
  type Row,
  same,
  stored,
} from './data-migrations.ts';
import {
  type AppDefinition,
  coerceValue,
  type FieldDef,
  MAX_FIELDS,
} from './definition.ts';
import {
  WORKBOOK_RECEIPT,
  WORKBOOK_SOURCE_DIGEST,
  WORKBOOK_SOURCE_SHEET,
} from './import-bookkeeping.ts';
import {
  type ImportNames,
  importNames,
  WORKBOOK_LOOKUP,
  WORKBOOK_ROW,
} from './import-names.ts';
import { MAX_SALE_LINES } from './sale-posting.ts';
import type { WorkbookDesign } from './workbook-design.ts';
import type { WorkbookSaleHistoryProjection } from './workbook-import-decisions.ts';
import { isWorkbookBuyerLabel } from './workbook-intent.ts';
import {
  type WorkbookProposal,
  type WorkbookProposalComposition,
  WorkbookProposalError,
} from './workbook-proposal.ts';

export interface WorkbookSalesHistoryOptions {
  plan: ImportPlan;
  design: WorkbookDesign;
  sourceDigest: string;
  saleHistory?: WorkbookSaleHistoryProjection;
}

const lineageFields: Record<string, FieldDef> = {
  [WORKBOOK_ROW]: { type: 'integer', label: 'Workbook row' },
  [WORKBOOK_LOOKUP]: { type: 'text', label: 'Workbook lookup' },
  [WORKBOOK_SOURCE_SHEET]: { type: 'text', label: 'Workbook sheet' },
  [WORKBOOK_SOURCE_DIGEST]: { type: 'text', label: 'Workbook fingerprint' },
  [WORKBOOK_RECEIPT]: { type: 'text', label: 'Workbook receipt key' },
};
const quantityField = 'quantity';
const priceField = 'unitPrice';
const totalField = 'total';
const grossField = 'gross';
const requestField = 'requestFingerprint';

function mismatch(
  message = 'Stored sales must match the proved workbook rows.',
) {
  return new WorkbookProposalError('proposal.projection', message);
}

/** Original direct scalar fields can appear on the canonical records as optional
 * context. Related records and calculation definitions remain in source staging. */
function contextFields(
  table: PlanTable,
  names: ImportNames,
  fields: Record<string, FieldDef>,
  keep: (field: PlanField) => boolean,
  promoteDate = false,
) {
  const eligible = table.fields.flatMap((field) =>
    field.column !== undefined && field.type !== 'reference' && keep(field)
      ? [field]
      : [],
  );
  const dates = eligible.filter(({ type }) => type === 'date');
  const attributes: { id: string; source: string; definition: FieldDef }[] = [];
  for (const { key, label, type, money, choices } of eligible) {
    const canonicalDate = promoteDate && type === 'date' && dates.length === 1;
    const base = canonicalDate ? 'date' : names.tables[table.key].fields[key];
    let id = base;
    if (!canonicalDate)
      for (let suffix = 2; Object.hasOwn(fields, id); suffix++) {
        const tail = String(suffix);
        id = base.slice(0, 40 - tail.length) + tail;
      }
    if (!Object.hasOwn(fields, id) && Object.keys(fields).length >= MAX_FIELDS)
      break;
    const definition: FieldDef = {
      type,
      label,
      ...(money ? { money } : {}),
      ...(choices ? { choices } : {}),
    };
    fields[id] = definition;
    attributes.push({ id, source: key, definition });
  }
  return {
    field: (source: string | undefined) =>
      attributes.find((attribute) => attribute.source === source)?.id,
    read: (values: Row): Row =>
      Object.fromEntries(
        attributes.map(({ id, source, definition }) => {
          const typed = coerceValue(definition, values[source]);
          if (!typed.ok) throw mismatch();
          return [id, stored(typed.value)];
        }),
      ),
  };
}

async function load(
  rows: Iterable<Row>,
  command: Omit<LoadRecordsCommand, 'rows'>,
  run: (command: Command) => Promise<unknown>,
) {
  const overhead = Buffer.byteLength(JSON.stringify({ ...command, rows: [] }));
  let batch: Row[] = [];
  let bytes = overhead;
  for (const row of rows) {
    const size = Buffer.byteLength(JSON.stringify(row)) + 1;
    if (size + overhead > LOAD_LIMITS.bytes) throw mismatch();
    if (batch.length >= 500 || bytes + size > LOAD_LIMITS.bytes) {
      await run({ ...command, rows: batch });
      batch = [];
      bytes = overhead;
    }
    batch.push(row);
    bytes += size;
  }
  if (batch.length) await run({ ...command, rows: batch });
}

export function composeWorkbookSalesHistory(
  proposal: WorkbookProposal,
  names: ImportNames,
  occupied: AppDefinition,
  source: WorkbookProposalComposition,
  { plan, design, sourceDigest, saleHistory }: WorkbookSalesHistoryOptions,
): WorkbookProposalComposition {
  const { history: role } = proposal;
  const history = plan.tables.find(({ key }) => key === role.table);
  const receipts =
    design.history.kind === 'receipts' ? design.history : undefined;
  const headerTable =
    receipts && plan.tables.find(({ key }) => key === receipts.headers);
  const grouped =
    saleHistory?.strategy === 'customer-date' ? saleHistory : undefined;
  const chosenBuyer = history?.fields.find(
    ({ key }) => key === grouped?.buyerField,
  );
  const chosenDate = history?.fields.find(
    ({ key }) => key === grouped?.dateField,
  );
  if (
    !history ||
    !/^[a-f0-9]{64}$/.test(sourceDigest) ||
    (receipts &&
      (receipts.lines !== role.table || !headerTable?.lookupKey?.length)) ||
    (grouped &&
      (receipts ||
        grouped.sourceDigest !== sourceDigest ||
        grouped.table !== history.key ||
        grouped.source.sheet !== history.source.sheet ||
        grouped.source.range !== history.source.range ||
        grouped.source.headerRow !== history.source.headerRow ||
        history.source.distinct ||
        history.source.skipRows?.length ||
        chosenBuyer?.column === undefined ||
        chosenBuyer.type !== 'text' ||
        chosenDate?.column === undefined ||
        !['date', 'text'].includes(chosenDate.type) ||
        chosenBuyer.column === chosenDate.column))
  )
    throw mismatch('Unified sales need a checked history source.');

  const sourceTables = [history.key, ...(headerTable ? [headerTable.key] : [])];
  const stock = names.tables[proposal.stock.table];
  const supporting = importNames(
    {
      tables: [
        { key: 'sale', fields: [] },
        { key: 'sale_item', fields: [] },
      ],
      reports: [{ key: 'sales_revenue' }],
    },
    occupied,
  );
  const saleModel = supporting.tables.sale.model;
  const lineModel = supporting.tables.sale_item.model;
  const revenueReport = supporting.reports.sales_revenue;
  const money = { type: 'money', money: proposal.money } as const;
  const saleFields: Record<string, FieldDef> = {
    name: { type: 'text', label: 'Sale name' },
    date: { type: 'date', label: 'Sale date' },
    [grossField]: { ...money, label: 'Sale total' },
    [requestField]: { type: 'text', label: 'Request fingerprint' },
    ...lineageFields,
  };
  const lineFields: Record<string, FieldDef> = {
    sale: { type: 'reference', ref: saleModel, required: true, label: 'Sale' },
    product: {
      type: 'reference',
      ref: stock.model,
      required: true,
      label: 'Product',
    },
    [quantityField]: { type: 'integer', required: true, label: 'Quantity' },
    [priceField]: { ...money, required: true, label: 'Unit price' },
    [totalField]: {
      ...money,
      label: 'Line total',
      calculated: {
        op: 'mul',
        left: { col: quantityField },
        right: { col: priceField },
      },
    },
    ...lineageFields,
  };
  const boundLineFields = new Set<string>([
    role.product,
    role.quantity,
    role.unitPrice,
    role.total,
    ...(receipts ? [receipts.lineReceipt] : []),
  ]);
  const lineColumns = new Set(
    history.fields.flatMap((field) =>
      boundLineFields.has(field.key)
        ? [
            ...(field.reference?.columns ?? []),
            ...(field.column === undefined ? [] : [field.column]),
          ]
        : [],
    ),
  );
  const isBuyer = (field: PlanField) =>
    field.type === 'text' &&
    field.column !== undefined &&
    isWorkbookBuyerLabel(field.label);
  const buyers = history.fields.filter(
    (field) =>
      isBuyer(field) &&
      (field.column === undefined || !lineColumns.has(field.column)),
  );
  if (
    grouped &&
    ((chosenBuyer?.column !== undefined &&
      lineColumns.has(chosenBuyer.column)) ||
      (chosenDate?.column !== undefined && lineColumns.has(chosenDate.column)))
  )
    throw mismatch();
  const buyer = grouped
    ? chosenBuyer
    : buyers.length === 1
      ? buyers[0]
      : undefined;
  const lineDateColumns = history.fields.flatMap(({ type, column }) =>
    type === 'date' && column !== undefined ? [column] : [],
  );
  const saleContext = headerTable
    ? contextFields(headerTable, names, saleFields, () => true, true)
    : contextFields(
        history,
        names,
        saleFields,
        (field) =>
          field === buyer ||
          (grouped
            ? field === chosenDate && field.type === 'date'
            : field.type === 'date'),
        true,
      );
  const receiptBuyer =
    headerTable && buyer && !headerTable.fields.some(isBuyer)
      ? contextFields(history, names, saleFields, (field) => field === buyer)
      : undefined;
  const headerBuyers = headerTable?.fields.filter(isBuyer) ?? [];
  const counterparty = headerTable
    ? headerBuyers.length === 1
      ? saleContext.field(headerBuyers[0].key)
      : receiptBuyer?.field(buyer?.key)
    : saleContext.field(buyer?.key);
  const receiptReference =
    headerTable?.lookupKey?.length === 1
      ? saleContext.field(headerTable.lookupKey[0])
      : undefined;
  const reference =
    receiptReference &&
    receiptReference !== counterparty &&
    saleFields[receiptReference]?.type === 'text'
      ? receiptReference
      : undefined;
  const headerColumns = headerTable?.source.distinct
    ? headerTable.fields.flatMap(({ column }) =>
        column === undefined ? [] : [column],
      )
    : [];
  const itemOmissions = new Set([
    ...lineColumns,
    ...(headerTable
      ? headerColumns
      : [
          ...(grouped ? [] : lineDateColumns),
          ...(buyer?.column === undefined ? [] : [buyer.column]),
        ]),
  ]);
  const itemContext = contextFields(
    history,
    names,
    lineFields,
    ({ column }) => column !== undefined && !itemOmissions.has(column),
  );
  const itemUnits = history.fields.flatMap(({ key, label, type }) => {
    if (
      type !== 'text' ||
      !/^(?:unit|uom|unit of measure(?:ment)?)$/i.test(
        label.trim().replace(/\s+/g, ' '),
      )
    )
      return [];
    const field = itemContext.field(key);
    return field ? [field] : [];
  });
  const unit = itemUnits.length === 1 ? itemUnits[0] : undefined;
  const postingCommand: NonNullable<
    WorkbookProposalComposition['postingCommand']
  > = {
    type: 'defineSalePosting',
    definition: {
      sale: { model: saleModel, gross: grossField, request: requestField },
      line: {
        model: lineModel,
        sale: 'sale',
        product: 'product',
        quantity: quantityField,
        unitPrice: priceField,
      },
      stock: {
        model: stock.model,
        onHand: stock.fields[proposal.stock.onHand],
      },
    },
  };
  const commands: Command[] = [
    {
      type: 'defineModel',
      name: saleModel,
      label: 'Sales',
      titleField: 'name',
      fields: saleFields,
    },
    { type: 'hideField', model: saleModel, field: requestField },
    {
      type: 'defineModel',
      name: lineModel,
      label: 'Sale items',
      fields: lineFields,
    },
    {
      type: 'defineTransaction',
      definition: {
        kind: 'sale',
        model: saleModel,
        header: {
          date: 'date',
          total: grossField,
          ...(counterparty ? { counterparty } : {}),
          ...(reference ? { reference } : {}),
        },
        lines: {
          model: lineModel,
          parentField: 'sale',
          subject: 'product',
          ...(unit ? { unit } : {}),
          quantity: quantityField,
          unitPrice: priceField,
          amount: totalField,
        },
      },
    },
    {
      type: 'defineReport',
      name: revenueReport,
      definition: {
        label: 'Sales revenue',
        spec: parseRuntimeReportSpec({
          version: 1,
          title: 'Sales revenue',
          source: saleModel,
          measures: [{ fn: 'sum', field: grossField, as: 'revenue' }],
        }),
      },
    },
  ];

  function lineage(sheet: string, row: number, receipt?: string): Row {
    return {
      [WORKBOOK_ROW]: row,
      [WORKBOOK_LOOKUP]: JSON.stringify([sourceDigest, sheet, row]),
      [WORKBOOK_SOURCE_SHEET]: sheet,
      [WORKBOOK_SOURCE_DIGEST]: sourceDigest,
      [WORKBOOK_RECEIPT]: receipt ?? null,
    };
  }

  const sales = new Map<
    string,
    { row: Row; units: Map<string, number>; items: number; buyer?: Row }
  >();
  const items = new Map<number, Row>();
  let materialized = false;
  function plannedRows() {
    if (
      !sales.size ||
      !items.size ||
      [...sales.values()].some((sale) => !sale.items) ||
      (grouped &&
        (grouped.preview.sourceRows !== items.size ||
          grouped.preview.sales !== sales.size ||
          grouped.rows.size !== grouped.preview.groupedRows ||
          [...grouped.rows.keys()].some((row) => !items.has(row))))
    )
      throw mismatch();
    return {
      sales: Array.from(sales.values(), ({ row, buyer }) => ({
        ...row,
        ...buyer,
      })),
      items: Array.from(items.values(), (row) => ({ ...row })),
    };
  }
  return {
    commands,
    saleModel,
    lineModel,
    sourceTables,
    revenueReport,
    postingCommand,
    plannedRows,
    observe(batch) {
      source.observe(batch);
      if (batch.table === headerTable?.key) {
        for (const { sourceRow, values } of batch.records) {
          const parts = headerTable.lookupKey?.map((key) => values[key]) ?? [];
          const key = JSON.stringify(parts);
          if (
            !parts.length ||
            parts.some((part) => part == null || part === '') ||
            sales.has(key)
          )
            throw mismatch();
          sales.set(key, {
            row: {
              ...lineage(headerTable.source.sheet, sourceRow, key),
              ...saleContext.read(values),
              name: parts.map(String).join(' / '),
              [grossField]: 0,
            },
            items: 0,
            units: new Map(),
          });
        }
      } else if (batch.table === history.key) {
        for (const { sourceRow, values, references } of batch.records) {
          if (items.has(sourceRow)) throw mismatch();
          const product = references[role.product];
          const quantity = values[role.quantity];
          const price = values[role.unitPrice];
          if (
            !product ||
            typeof quantity !== 'number' ||
            typeof price !== 'number'
          )
            throw mismatch();
          const total = quantity * price;
          const receipt = receipts
            ? references[receipts.lineReceipt]
            : undefined;
          if (receipts && receipt?.table !== headerTable?.key) throw mismatch();
          const group = grouped?.rows.get(sourceRow);
          const firstRow = group?.firstRow ?? sourceRow;
          if (
            group &&
            grouped &&
            (values[grouped.buyerField] !== group.buyer ||
              values[grouped.dateField] !== group.date ||
              firstRow > sourceRow)
          )
            throw mismatch();
          const key = receipt ? JSON.stringify(receipt.key) : String(firstRow);
          if (!receipts && firstRow === sourceRow)
            sales.set(key, {
              row: {
                ...lineage(history.source.sheet, sourceRow),
                ...saleContext.read(values),
                ...(group ? { date: `${group.date}T00:00:00.000Z` } : {}),
                name: `Sale ${sourceRow}`,
                [grossField]: 0,
              },
              items: 0,
              units: new Map(),
            });
          const parent = sales.get(key);
          if (!parent || parent.items >= MAX_SALE_LINES)
            throw mismatch(
              'Keep the original sales rows when a receipt exceeds the supported item count.',
            );
          const productLookup = JSON.stringify(product.key);
          const units = (parent.units.get(productLookup) ?? 0) + quantity;
          if (!Number.isSafeInteger(units)) throw mismatch();
          parent.units.set(productLookup, units);
          const gross = Number(parent.row[grossField]) + total;
          if (!Number.isSafeInteger(gross)) throw mismatch();
          parent.row[grossField] = gross;
          if (receiptBuyer) {
            const value = receiptBuyer.read(values);
            if (!parent.items) parent.buyer = value;
            else if (!isDeepStrictEqual(parent.buyer, value))
              parent.buyer = undefined;
          }
          parent.items++;
          items.set(sourceRow, {
            ...lineage(
              history.source.sheet,
              sourceRow,
              receipt ? key : undefined,
            ),
            ...itemContext.read(values),
            sale: parent.row[WORKBOOK_LOOKUP],
            product: productLookup,
            [quantityField]: quantity,
            [priceField]: price,
          });
        }
      }
    },
    async materialize(host, _caller, run) {
      if (!host.draft || host.def.salePosting || materialized) throw mismatch();
      const planned = plannedRows();
      await load(
        planned.sales,
        { type: 'loadRecords', model: saleModel, mode: 'insert' },
        run,
      );
      await load(
        planned.items,
        {
          type: 'loadRecords',
          model: lineModel,
          mode: 'insert',
          references: {
            sale: { model: saleModel, by: WORKBOOK_LOOKUP },
            product: { model: stock.model, by: WORKBOOK_LOOKUP },
          },
        },
        run,
      );
      for (const model of [saleModel, lineModel])
        for (const field of Object.keys(lineageFields))
          await run({ type: 'hideField', model, field });
      materialized = true;
      return { sales: sales.size, lines: items.size };
    },
    async prove(host, caller) {
      const report = host.def.reports?.[revenueReport]?.spec;
      if (
        !materialized ||
        !isDeepStrictEqual(host.def.salePosting, postingCommand.definition) ||
        report?.source !== saleModel ||
        report.measures.length !== 1 ||
        report.measures[0].fn !== 'sum' ||
        report.measures[0].field !== grossField
      )
        throw mismatch();
      const original = await source.prove(host, caller);
      const [stockRows, saleRows, lineRows] = await Promise.all([
        host.readStoredRows(
          caller,
          stock.model,
          ['id', WORKBOOK_LOOKUP],
          WORKBOOK_ROW,
        ),
        host.readStoredRows(
          caller,
          saleModel,
          ['id', ...Object.keys(saleFields)],
          WORKBOOK_ROW,
        ),
        host.readStoredRows(
          caller,
          lineModel,
          ['id', ...Object.keys(lineFields)],
          WORKBOOK_ROW,
        ),
      ]);
      if (
        saleRows.length !== sales.size ||
        lineRows.length !== items.size ||
        lineRows.length !== original.review.history.rows
      )
        throw mismatch();
      const products = new Map(
        stockRows.map((row) => [row[WORKBOOK_LOOKUP], row.id]),
      );
      const expectedSales = new Map(
        Array.from(sales.values(), ({ row, buyer }) => [
          row[WORKBOOK_LOOKUP],
          { ...row, ...buyer },
        ]),
      );
      const parentIds = new Map<unknown, string>();
      let gross = 0;
      for (const row of saleRows) {
        const key = row[WORKBOOK_LOOKUP];
        const expected = expectedSales.get(key);
        if (
          !expected ||
          parentIds.has(key) ||
          typeof row.id !== 'string' ||
          !row.id ||
          row[requestField] != null ||
          Object.entries(expected).some(
            ([field, value]) => !same(row[field], value),
          )
        )
          throw mismatch();
        parentIds.set(key, row.id);
        gross += Number(row[grossField]);
        if (!Number.isSafeInteger(gross)) throw mismatch();
      }
      if (gross !== original.review.history.revenue) throw mismatch();
      const seen = new Set<number>();
      for (const row of lineRows) {
        const index = Number(row[WORKBOOK_ROW]);
        const expected = items.get(index);
        const sale = expected && parentIds.get(expected.sale);
        const product = expected && products.get(expected.product);
        if (
          !expected ||
          !sale ||
          typeof product !== 'string' ||
          !product ||
          seen.has(index) ||
          row[totalField] !==
            Number(expected[quantityField]) * Number(expected[priceField]) ||
          Object.entries({ ...expected, sale, product }).some(
            ([field, value]) => !same(row[field], value),
          )
        )
          throw mismatch();
        seen.add(index);
      }
      return {
        recipeRefs: original.recipeRefs.map((recipe) =>
          recipe.id === 'commerce.sales'
            ? {
                ...recipe,
                postingModel: saleModel,
                models: [stock.model, saleModel, lineModel],
              }
            : recipe,
        ),
        review: {
          ...original.review,
          projection: 'unified-sale-v1',
          saleModel,
          lineModel,
          unifiedSales: {
            sales: sales.size,
            items: items.size,
            grouping: receipts
              ? 'receipts'
              : grouped
                ? 'customer-date'
                : 'rows',
            ...(grouped ? { groupingSummary: grouped.preview } : {}),
            sourceTables,
            revenueReport,
          },
        },
      };
    },
  };
}
