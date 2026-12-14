import {
  parseRuntimeReportSpec,
  RuntimeReportError,
} from '@happyvertical/smrt-reports';
import {
  coerceCell,
  type ImportPlan,
  ImportPlanError,
  type PlanField,
  type PlanTable,
  validatePlan,
} from '@happyvertical/smrt-spreadsheets/import';
import { MAX_FIELDS, MAX_MODELS } from './definition.ts';
import {
  allocateWorkbookKey,
  catalogColumnCells,
  type WorkbookCatalog,
  type WorkbookCatalogColumn,
  type WorkbookCatalogRegion,
  workbookIdentifierDigits,
} from './workbook-catalog.ts';
import {
  prepareWorkbookDesign,
  type WorkbookDesign,
} from './workbook-design.ts';
import type { WorkbookBindings, WorkbookIntent } from './workbook-intent.ts';
import { WorkbookProposalError } from './workbook-proposal.ts';

export class WorkbookBindingError extends Error {
  constructor(
    readonly path: string,
    message: string,
  ) {
    super(message);
    this.name = 'WorkbookBindingError';
  }
}

function refuse(path: string, message: string): never {
  throw new WorkbookBindingError(path, message);
}

function sourceField(
  column: WorkbookCatalogColumn,
  required = false,
): PlanField {
  return {
    key: column.key,
    label: column.label,
    type: column.kind,
    column: column.column,
    ...(required ? { required } : {}),
  };
}

function sourceTable(
  region: WorkbookCatalogRegion,
  label = region.label,
): PlanTable {
  return {
    key: region.key,
    label,
    source: {
      sheet: region.sheet,
      range: region.range,
      headerRow: region.headerRow,
    },
    fields: region.columns.map((column) => sourceField(column)),
  };
}

function appendReference(
  table: PlanTable,
  column: WorkbookCatalogColumn,
  target: PlanTable,
  key: string,
): string {
  const field = allocateWorkbookKey(
    `${column.key}_link`,
    'linked_record',
    new Set(table.fields.map((item) => item.key)),
  );
  table.fields.push({
    key: field,
    label: `${column.label.slice(0, 190)} link`,
    type: 'reference',
    required: true,
    reference: { table: target.key, by: [key], columns: [column.column] },
  });
  return field;
}

/** Turn selected evidence into an ordinary import plan. Source ranges and fields come only from the catalog. */
export function lowerWorkbookBindings(
  catalog: WorkbookCatalog,
  intent: WorkbookIntent,
  bindings: WorkbookBindings,
): { plan: ImportPlan; design: WorkbookDesign } {
  const regionById = new Map(
    catalog.regions.map((region) => [region.id, region]),
  );
  const region = (id: string, path: string) =>
    regionById.get(id) ??
    refuse(path, 'Choose a source region from this workbook.');
  const column = (source: WorkbookCatalogRegion, id: string, path: string) =>
    source.columns.find((item) => item.id === id) ??
    refuse(path, 'Choose a column from that source region.');
  const tables = new Map<string, PlanTable>();
  for (const selected of intent.regions) {
    const source = region(selected.region, 'intent.regions');
    if (tables.has(source.id))
      refuse('intent.regions', 'Choose one role for each source region.');
    for (const field of source.columns) {
      if (field.uncachedFormulaCount)
        refuse(
          'source.formulas',
          `Save the formula results in “${source.label}”, column “${field.label}”, before importing.`,
        );
      const cells = catalogColumnCells(catalog, field.id);
      if (cells.some((cell) => cell?.type === 'error'))
        refuse(
          'source.cells',
          `Resolve spreadsheet errors in “${source.label}”, column “${field.label}”, before importing.`,
        );
      if (
        cells.some(
          (cell) =>
            cell?.value instanceof Date &&
            cell.value.getTime() % 86_400_000 !== 0,
        )
      )
        refuse(
          'source.cells',
          `“${source.label}”, column “${field.label}”, includes times that this import cannot store exactly.`,
        );
    }
    tables.set(source.id, sourceTable(source, selected.label));
  }
  if (tables.size !== regionById.size)
    refuse(
      'intent.regions',
      'Assign a role to every source table to preserve its rows and columns.',
    );
  const tableFor = (id: string, path: string) =>
    tables.get(id) ?? refuse(path, 'Choose a mapped source region.');
  const lookupByRegion = new Map<string, WorkbookCatalogColumn>();
  for (const choice of bindings.lookups) {
    const table = tableFor(choice.region, 'bindings.lookups');
    const key = column(
      region(choice.region, 'bindings.lookups'),
      choice.column,
      'bindings.lookups',
    );
    if (
      lookupByRegion.has(choice.region) ||
      !key.complete ||
      !key.unique ||
      !['text', 'integer'].includes(key.kind)
    )
      refuse(
        'bindings.lookups',
        'Use one complete, unique text or whole-number source column as each lookup key.',
      );
    lookupByRegion.set(choice.region, key);
    const field = table.fields.find((item) => item.key === key.key);
    if (field) field.required = true;
    table.lookupKey = [key.key];
    table.titleField = key.key;
  }
  const links = new Map<string, { field: string; to: string }>();
  for (const link of bindings.links) {
    const from = column(
      region(link.fromRegion, 'bindings.links'),
      link.fromColumn,
      'bindings.links',
    );
    const target = lookupByRegion.get(link.toRegion);
    if (
      links.has(from.id) ||
      target?.id !== link.toColumn ||
      !catalog.links.some(
        (candidate) =>
          candidate.fromRegion === link.fromRegion &&
          candidate.fromColumn === link.fromColumn &&
          candidate.toRegion === link.toRegion &&
          candidate.toColumn === link.toColumn,
      )
    )
      refuse(
        'bindings.links',
        'Choose a verified reference from a complete source column to the selected unique key.',
      );
    const field = appendReference(
      tableFor(link.fromRegion, 'bindings.links'),
      from,
      tableFor(link.toRegion, 'bindings.links'),
      target.key,
    );
    links.set(from.id, { field, to: link.toRegion });
  }

  const design: WorkbookDesign = {
    version: 1,
    goal: intent.goal,
    questions: intent.questions,
    activities: intent.activities.map(({ label, status, evidence }) => ({
      label,
      status,
      evidence: evidence.map((item) => ({
        table: tableFor(item.region, 'intent.activities').key,
        ...(item.column
          ? {
              field: column(
                region(item.region, 'intent.activities'),
                item.column,
                'intent.activities',
              ).key,
            }
          : {}),
      })),
    })),
    models: intent.regions.map((item) => ({
      table: tableFor(item.region, 'intent.regions').key,
      role: item.role,
      visibility: item.visibility,
    })),
    tasks: intent.tasks.map(({ key, label, kind, region: id, parent }) => {
      const task = {
        key,
        label,
        kind,
        table: tableFor(id, 'intent.tasks').key,
      };
      if (kind !== 'related') return task;
      const parentTable = parent && tableFor(parent, 'intent.tasks').key;
      const matching = region(id, 'intent.tasks').columns.flatMap((item) => {
        const link = links.get(item.id);
        return link && link.to === parent ? [link.field] : [];
      });
      if (!parentTable || matching.length !== 1)
        return refuse(
          'intent.tasks',
          'A related task needs one verified link from its source table to the chosen parent.',
        );
      return { ...task, parentTable, parentField: matching[0] };
    }),
    history: { kind: 'rows' },
  };
  const plan: ImportPlan = { version: 1, tables: [...tables.values()] };

  if (intent.history?.kind === 'receipts') {
    const selected =
      bindings.history ??
      refuse(
        'bindings.history',
        'Select source evidence for the receipt headers and lines.',
      );
    const source = region(intent.history.region, 'intent.history');
    const lines = tableFor(source.id, 'intent.history');
    if (source.summaryRows?.length)
      refuse(
        'bindings.history',
        'A source with saved summary rows cannot prove that every row is a receipt line.',
      );
    const receipt = column(source, selected.receipt, 'bindings.history');
    if (!receipt.complete || !['text', 'integer'].includes(receipt.kind))
      refuse(
        'bindings.history',
        'Every line needs a saved text or whole-number receipt ID.',
      );
    if (intent.history.headerRegion) {
      const headerSource = region(
        intent.history.headerRegion,
        'intent.history',
      );
      const headers = tableFor(headerSource.id, 'intent.history');
      const headerKey = lookupByRegion.get(headerSource.id);
      const link = links.get(receipt.id);
      const used = new Set(
        catalogColumnCells(catalog, receipt.id).map((cell) => {
          const value = coerceCell(cell, {
            key: 'receipt',
            label: 'Receipt',
            type: 'text',
          });
          return value.ok ? value.value : null;
        }),
      );
      if (
        !headerKey ||
        !selected.headerColumns.includes(headerKey.id) ||
        link?.to !== headerSource.id ||
        used.size !== headerSource.rows
      )
        refuse(
          'bindings.history',
          'Every original receipt needs a unique source key and at least one verified line.',
        );
      for (const id of selected.headerColumns)
        column(headerSource, id, 'bindings.history');
      design.history = {
        kind: 'receipts',
        lines: lines.key,
        headers: headers.key,
        lineReceipt: link.field,
      };
    } else {
      const groups = catalog.receiptGroups.find(
        (candidate) =>
          candidate.region === source.id && candidate.receipt === receipt.id,
      );
      const attributes = new Set(selected.headerColumns);
      if (
        !groups ||
        !attributes.has(receipt.id) ||
        attributes.size !== selected.headerColumns.length ||
        [...attributes].some((id) => !groups.headerColumns.includes(id))
      )
        refuse(
          'bindings.history',
          'Use a repeated source receipt ID and attributes that agree across every line of each receipt.',
        );
      if (links.has(receipt.id))
        refuse(
          'bindings.history',
          'The repeated receipt ID already has a different reference binding.',
        );
      const headers: PlanTable = {
        key: allocateWorkbookKey(
          `${source.key}_receipts`,
          'receipt_headers',
          new Set(plan.tables.map((table) => table.key)),
        ),
        label: 'Receipt headers',
        source: { ...lines.source, distinct: true },
        fields: source.columns
          .filter((item) => attributes.has(item.id))
          .map((item) => sourceField(item, item.id === receipt.id)),
        lookupKey: [receipt.key],
        titleField: receipt.key,
      };
      plan.tables.push(headers);
      design.models.push({
        table: headers.key,
        role: 'history',
        visibility: 'supporting',
      });
      design.history = {
        kind: 'receipts',
        lines: lines.key,
        headers: headers.key,
        lineReceipt: appendReference(lines, receipt, headers, receipt.key),
      };
    }
  } else if (bindings.history) {
    refuse(
      'bindings.history',
      'Only the receipt design can extract receipt headers.',
    );
  }

  if (intent.sales) {
    const selected =
      bindings.sales ??
      refuse(
        'bindings.sales',
        'Select the verified stock, product, quantity, and price columns.',
      );
    const stock = region(intent.sales.stockRegion, 'intent.sales');
    const history = region(intent.sales.historyRegion, 'intent.sales');
    if (stock.summaryRows?.length || history.summaryRows?.length)
      refuse(
        'bindings.sales',
        'Opening stock and historical sales sources must contain individual rows without saved summary rows.',
      );
    const stockTable = tableFor(stock.id, 'intent.sales');
    const historyTable = tableFor(history.id, 'intent.sales');
    const money = { currency: selected.currency, scale: selected.scale };
    const salesColumns = new Set([
      selected.product,
      selected.quantity,
      selected.unitPrice,
      ...(selected.total ? [selected.total] : []),
    ]);
    if (salesColumns.size !== (selected.total ? 4 : 3))
      refuse(
        'bindings.sales',
        'Product, quantity, unit price and supplied total need separate source columns.',
      );
    if (
      intent.history?.kind === 'receipts' &&
      !intent.history.headerRegion &&
      bindings.history?.headerColumns.some((id) => salesColumns.has(id))
    )
      refuse(
        'bindings.history',
        'Historical products, quantities and amounts belong on the original receipt lines.',
      );
    const measure = (
      table: PlanTable,
      source: WorkbookCatalogRegion,
      id: string,
      type: 'integer' | 'money',
      path: string,
      minimum: number,
    ) => {
      const evidence = column(source, id, path);
      if (lookupByRegion.get(source.id)?.id === id || links.has(id))
        refuse(
          path,
          'Keep identifiers and relationship columns separate from quantities and amounts.',
        );
      const field =
        table.fields.find((item) => item.key === evidence.key) ??
        refuse(path, 'Choose a mapped source measure.');
      Object.assign(field, {
        type,
        required: true,
        ...(type === 'money' ? { money } : {}),
      });
      const values = catalogColumnCells(catalog, evidence.id).map((cell) => {
        const result = coerceCell(cell, field);
        if (
          !result.ok ||
          typeof result.value !== 'number' ||
          result.value < minimum ||
          (type === 'integer' && workbookIdentifierDigits(cell))
        )
          return refuse(
            path,
            `Every “${evidence.label}” value must fit the selected units and be at least ${minimum}.`,
          );
        return result.value;
      });
      return { key: field.key, values };
    };
    const stockField = measure(
      stockTable,
      stock,
      selected.onHand,
      'integer',
      'bindings.sales.onHand',
      0,
    );
    const product = column(history, selected.product, 'bindings.sales.product');
    const productLink = links.get(product.id);
    if (productLink?.to !== stock.id)
      refuse(
        'bindings.sales.product',
        'Every historical line must link to the verified product key in opening stock.',
      );
    const quantity = measure(
      historyTable,
      history,
      selected.quantity,
      'integer',
      'bindings.sales.quantity',
      1,
    );
    const unitPrice = measure(
      historyTable,
      history,
      selected.unitPrice,
      'money',
      'bindings.sales.unitPrice',
      0,
    );
    const total = selected.total
      ? measure(
          historyTable,
          history,
          selected.total,
          'money',
          'bindings.sales.total',
          0,
        )
      : undefined;
    quantity.values.forEach((count, index) => {
      const amount = count * unitPrice.values[index];
      if (
        !Number.isSafeInteger(amount) ||
        (total && amount !== total.values[index])
      )
        refuse(
          'bindings.sales.total',
          'The saved line total must equal quantity times unit price in exact minor units.',
        );
    });
    design.sales = {
      kind: 'salesAndStock',
      stock: { table: stockTable.key, onHand: stockField.key },
      history: {
        table: historyTable.key,
        product: productLink.field,
        quantity: quantity.key,
        unitPrice: unitPrice.key,
        ...(total ? { total: total.key } : {}),
      },
    };
  } else if (bindings.sales) {
    refuse('bindings.sales', 'Only the sales design can bind stock posting.');
  }
  if (intent.reports?.length) {
    const keys = new Set(['historical_revenue', 'posted_revenue']);
    plan.reports = intent.reports.map((report) => {
      const path = 'intent.reports';
      if (keys.has(report.key))
        refuse(path, 'Use a unique key for each workbook report.');
      keys.add(report.key);
      const source = region(report.region, path);
      const table = tableFor(source.id, path);
      const field = report.field && column(source, report.field, path).key;
      const group = report.groupBy && column(source, report.groupBy, path).key;
      const measure = table.fields.find((item) => item.key === field);
      if (
        report.operation === 'sum' &&
        (!measure || !['integer', 'number', 'money'].includes(measure.type))
      )
        refuse(
          path,
          'A sum report needs a numeric field from the selected workbook table.',
        );
      if (report.operation === 'count' && field)
        refuse(
          path,
          'A row count report counts the selected table without a measure field.',
        );
      try {
        return {
          key: report.key,
          label: report.label,
          spec: parseRuntimeReportSpec({
            version: 1,
            title: report.label,
            source: table.key,
            dimensions: group ? [{ field: group, as: 'category' }] : [],
            measures:
              report.operation === 'sum'
                ? [{ field, fn: 'sum', as: 'total_value' }]
                : [{ fn: 'count', as: 'row_count' }],
          }),
        };
      } catch (error) {
        if (error instanceof RuntimeReportError)
          return refuse(path, error.message);
        throw error;
      }
    });
  }
  if (
    plan.tables.length + (design.sales ? 2 : 0) > MAX_MODELS ||
    plan.tables.some(
      (table) =>
        table.fields.length +
          (design.sales?.history.table === table.key &&
          !design.sales.history.total
            ? 1
            : 0) >
        MAX_FIELDS - 2,
    )
  )
    refuse(
      'bindings',
      'This design has too many tables or fields for the app to store all of its source data.',
    );
  try {
    const validated = validatePlan(plan);
    prepareWorkbookDesign(validated, design);
    return { plan: validated, design };
  } catch (error) {
    if (
      error instanceof ImportPlanError ||
      error instanceof WorkbookProposalError
    )
      return refuse(error.path, error.message);
    throw error;
  }
}
