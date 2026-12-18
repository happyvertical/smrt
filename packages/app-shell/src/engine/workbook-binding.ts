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
import { columnName } from '@happyvertical/spreadsheets';
import { MAX_FIELDS, MAX_MODELS } from './definition.ts';
import {
  allocateWorkbookKey,
  catalogColumnCells,
  catalogColumnSourceRows,
  type WorkbookCatalog,
  type WorkbookCatalogColumn,
  type WorkbookCatalogLink,
  type WorkbookCatalogRegion,
  workbookIdentifierDigits,
} from './workbook-catalog.ts';
import {
  prepareWorkbookDesign,
  type WorkbookDesign,
} from './workbook-design.ts';
import {
  isWorkbookCurrencyCode,
  isWorkbookCurrencyLabel,
  type WorkbookBindings,
  type WorkbookIntent,
  workbookLabelCurrencyCodes,
} from './workbook-intent.ts';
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

interface WorkbookBindingOptions {
  /** ISO currency supplied explicitly by the verified owner. */
  ownerCurrency?: string;
  unifiedSales?: boolean;
}

interface VerifiedWorkbookBindingOptions extends WorkbookBindingOptions {
  onHandColumn?: string;
}

const maxSalesEvidenceWork = 2_000_000;

function moneyEvidence(
  catalog: WorkbookCatalog,
  column: WorkbookCatalogColumn,
) {
  // A bare currency symbol (such as $) does not identify a currency.
  const codes = new Set(workbookLabelCurrencyCodes(column.label));
  let formatted = Boolean(column.currencyFormat);
  for (const cell of catalogColumnCells(catalog, column.id)) {
    if (cell?.formatKind !== 'currency') continue;
    formatted = true;
    for (const match of (cell.numberFormat ?? '').matchAll(
      /\[\$([A-Z]{3})(?=[-\]])|"([A-Z]{3})"/g,
    )) {
      const code = match[1] ?? match[2];
      if (isWorkbookCurrencyCode(code)) codes.add(code);
    }
  }
  return { column, codes, marked: formatted || codes.size > 0 };
}

function currencyFromEvidence(
  codes: ReadonlySet<string>,
  ownerCurrency: string | undefined,
): string | null | undefined {
  const [source] = codes;
  if (codes.size > 1 || (source && ownerCurrency && source !== ownerCurrency))
    return null;
  return source ?? ownerCurrency;
}

function currencyScale(currency: string): number | undefined {
  return new Intl.NumberFormat('en', {
    style: 'currency',
    currency,
  }).resolvedOptions().maximumFractionDigits;
}

function measureValue(
  cell: Parameters<typeof coerceCell>[0],
  field: PlanField,
  minimum: number,
): number | undefined {
  const result = coerceCell(cell, field);
  if (
    result.ok &&
    typeof result.value === 'number' &&
    result.value >= minimum &&
    (field.type !== 'integer' || !workbookIdentifierDigits(cell))
  )
    return result.value;
}

function measureValues(
  catalog: WorkbookCatalog,
  column: WorkbookCatalogColumn,
  type: 'integer' | 'money',
  minimum: number,
  money?: PlanField['money'],
) {
  if (!column.complete || column.uncachedFormulaCount) return;
  const field: PlanField = { ...sourceField(column, true), type, money };
  const result: number[] = [];
  for (const cell of catalogColumnCells(catalog, column.id)) {
    const value = measureValue(cell, field, minimum);
    if (value === undefined) return;
    result.push(value);
  }
  return result;
}

/** Opening stock choices with verified whole balances for every source row. */
export function verifiedWorkbookStockColumns(
  catalog: WorkbookCatalog,
  stock: WorkbookCatalogRegion,
  excluded: ReadonlySet<string>,
  onHandColumn?: string,
): WorkbookCatalogColumn[] {
  if (stock.summaryRows?.length) return [];
  const candidates = stock.columns.filter(
    ({ id, kind, complete, uncachedFormulaCount }) =>
      kind === 'integer' &&
      complete &&
      !uncachedFormulaCount &&
      !excluded.has(id) &&
      (onHandColumn === undefined || id === onHandColumn),
  );
  if (stock.rows * candidates.length * 3 > maxSalesEvidenceWork) return [];
  return candidates.filter(
    (column) =>
      !moneyEvidence(catalog, column).marked &&
      measureValues(catalog, column, 'integer', 0)?.length === stock.rows,
  );
}

/**
 * Keep saved workbook outputs and translate only complete same-row Excel
 * comparisons against the explicitly selected on-hand measure. Every saved
 * result must agree with its formula before the live field can be published.
 */
function addStockFormulaFields(
  table: PlanTable,
  catalog: WorkbookCatalog,
  stock: WorkbookCatalogRegion,
  onHand: WorkbookCatalogColumn,
  quantities: readonly number[],
  excluded: ReadonlySet<string>,
) {
  const fields = new Map(table.fields.map((field) => [field.key, field]));
  const byLetter = new Map(
    stock.columns.map((column) => [columnName(column.column), column]),
  );
  const formula =
    /^=?\s*IF\(\s*(\$?[A-Z]+)(\$?\d+)\s*(<=|<)\s*(\$?[A-Z]+)(\$?\d+)\s*,\s*"([^"\r\n]{1,40})"\s*,\s*"([^"\r\n]{1,40})"\s*\)$/i;
  for (const column of stock.columns) {
    const cached = fields.get(column.key);
    if (!cached || !column.formulaCount || column.id === onHand.id) continue;
    cached.label = `${column.label.slice(0, 180)} (workbook value)`;
    if (
      column.kind !== 'text' ||
      column.formulaCount !== stock.rows ||
      table.fields.length >= MAX_FIELDS - 2 ||
      stock.rows * stock.columns.length > maxSalesEvidenceWork
    )
      continue;
    const cells = catalogColumnCells(catalog, column.id);
    const rows = catalogColumnSourceRows(catalog, column.id);
    const first = cells[0]?.formula?.text.match(formula);
    if (!first) continue;
    const [, firstLeft, , op, firstRight, , low, enough] = first;
    const letter = (ref: string) => ref.replace(/^\$/, '').toUpperCase();
    const threshold = byLetter.get(letter(firstRight));
    if (
      byLetter.get(letter(firstLeft)) !== onHand ||
      !threshold ||
      threshold === onHand ||
      excluded.has(threshold.id) ||
      threshold.kind !== 'integer' ||
      threshold.formulaCount ||
      moneyEvidence(catalog, threshold).marked ||
      low === enough
    )
      continue;
    const thresholds = measureValues(catalog, threshold, 'integer', 0);
    if (
      !thresholds ||
      !cells.every((cell, index) => {
        if (cell?.formula?.dialect !== 'excel-a1') return false;
        const match = cell.formula.text.match(formula);
        if (!match) return false;
        const [, left, leftRow, comparison, right, rightRow, yes, no] = match;
        const quantity = quantities[index];
        const limit = thresholds[index];
        const isLow = op === '<=' ? quantity <= limit : quantity < limit;
        return (
          letter(left) === letter(firstLeft) &&
          letter(right) === letter(firstRight) &&
          Number(leftRow.replace(/^\$/, '')) === rows[index] &&
          Number(rightRow.replace(/^\$/, '')) === rows[index] &&
          comparison === op &&
          yes === low &&
          no === enough &&
          cell.value === (isLow ? low : enough)
        );
      })
    )
      continue;

    const key = allocateWorkbookKey(
      `${column.key}_live`,
      'live_stock_status',
      new Set(table.fields.map((field) => field.key)),
    );
    table.fields.push({
      key,
      label: `${column.label.slice(0, 190)} (live)`,
      type: 'text',
      cachedColumn: column.column,
      calculated: {
        op: 'case',
        branches: [
          {
            when: {
              op: 'or',
              operands: [
                { op: 'isNull', operand: { col: onHand.key } },
                { op: 'isNull', operand: { col: threshold.key } },
              ],
            },
            // biome-ignore lint/suspicious/noThenProperty: SQL expression data.
            then: { value: null },
          },
          {
            when: {
              op: op === '<=' ? 'lte' : 'lt',
              left: { col: onHand.key },
              right: { col: threshold.key },
            },
            // biome-ignore lint/suspicious/noThenProperty: SQL expression data.
            then: { value: low },
          },
        ],
        else: { value: enough },
      },
    });
  }
}

function resolveSales(
  catalog: WorkbookCatalog,
  stock: WorkbookCatalogRegion,
  history: WorkbookCatalogRegion,
  product: string,
  excluded: Set<string>,
  { ownerCurrency, onHandColumn }: VerifiedWorkbookBindingOptions,
): WorkbookBindings['sales'] {
  if (stock.summaryRows?.length || history.summaryRows?.length) return null;
  const numeric = ({ id, kind }: WorkbookCatalogColumn) =>
    !excluded.has(id) && (kind === 'integer' || kind === 'number');
  const stockColumns = stock.columns.filter(
    (column) =>
      numeric(column) &&
      (onHandColumn === undefined || column.id === onHandColumn),
  );
  const historyColumns = history.columns.filter(numeric);
  let work =
    stock.rows * stockColumns.length + history.rows * historyColumns.length;
  // Bound both coercion and the pairwise amount comparisons independently of
  // the workbook's upload limit. All successful comparisons use every row.
  if (work * 3 > maxSalesEvidenceWork) return null;
  work *= 3;
  const onHand = verifiedWorkbookStockColumns(
    catalog,
    stock,
    excluded,
    onHandColumn,
  );
  if (onHand.length !== 1) return null;

  const evidence = historyColumns.map((column) =>
    moneyEvidence(catalog, column),
  );
  const marked = evidence.filter(({ marked }) => marked);
  const currencies = new Set(marked.flatMap(({ codes }) => [...codes]));
  const currency = currencyFromEvidence(currencies, ownerCurrency);
  if (!currency || marked.length > 2) return null;
  const scale = currencyScale(currency);
  if (scale === undefined || scale > 6) return null;
  const money = { currency, scale };
  const quantities = evidence.flatMap(({ column, marked }) => {
    const units =
      !marked &&
      column.kind === 'integer' &&
      measureValues(catalog, column, 'integer', 1);
    return units ? [{ id: column.id, units }] : [];
  });
  const amounts = evidence.flatMap(({ column, marked }) => {
    const minor = measureValues(catalog, column, 'money', 0, money);
    return minor ? [{ id: column.id, marked, minor }] : [];
  });
  // Keep an apparent saved amount in the proof even when its values fail
  // to reconcile. Absence of an exact match does not mean there is no total.
  const totals = evidence.length === 2 ? [undefined] : amounts;
  let selected: WorkbookBindings['sales'] = null;
  for (const { id: quantity, units } of quantities) {
    for (const price of amounts) {
      if (price.id === quantity) continue;
      for (const total of totals) {
        if (++work > maxSalesEvidenceWork) return null;
        if (
          total?.id === quantity ||
          total?.id === price.id ||
          Number(price.marked) + Number(total?.marked ?? false) !==
            marked.length
        )
          continue;
        work += history.rows;
        if (work > maxSalesEvidenceWork) return null;
        if (
          !units.every((unit, index) => {
            const amount = unit * price.minor[index];
            return (
              Number.isSafeInteger(amount) &&
              (!total || amount === total.minor[index])
            );
          })
        )
          continue;
        if (selected) return null;
        selected = {
          onHand: onHand[0].id,
          product,
          quantity,
          unitPrice: price.id,
          ...(total ? { total: total.id } : {}),
          ...money,
        };
      }
    }
  }
  return selected;
}

function unclassifiedReceiptColumn(
  catalog: WorkbookCatalog,
  region: WorkbookCatalogRegion,
  receipt: string,
  lineColumns: ReadonlySet<string>,
) {
  const group = catalog.receiptGroups.find(
    (candidate) =>
      candidate.region === region.id && candidate.receipt === receipt,
  );
  return region.columns.find(
    ({ id }) => !lineColumns.has(id) && !group?.headerColumns.includes(id),
  );
}

/** Resolve only choices proved by the catalog and called for by the accepted intent. */
export function resolveVerifiedWorkbookBindings(
  catalog: WorkbookCatalog,
  intent: WorkbookIntent,
  options: VerifiedWorkbookBindingOptions = {},
): WorkbookBindings | undefined {
  const { ownerCurrency } = options;
  if (ownerCurrency !== undefined && !isWorkbookCurrencyCode(ownerCurrency))
    return;
  const links = new Map<string, WorkbookCatalogLink>();
  const lookups = new Map<string, string>();
  const bindLink = (from: string, to: string, sourceColumn?: string) => {
    const matches = catalog.links.filter(
      (link) =>
        link.fromRegion === from &&
        link.toRegion === to &&
        (sourceColumn === undefined || link.fromColumn === sourceColumn),
    );
    if (matches.length !== 1) return;
    const [link] = matches;
    const selected = links.get(link.fromColumn);
    const lookup = lookups.get(to);
    if ((selected && selected !== link) || (lookup && lookup !== link.toColumn))
      return;
    links.set(link.fromColumn, link);
    lookups.set(to, link.toColumn);
    return link;
  };
  for (const task of intent.tasks) {
    if (
      task.kind === 'related' &&
      (!task.parent || !bindLink(task.region, task.parent))
    )
      return;
  }

  const findRegion = (id: string) =>
    catalog.regions.find((region) => region.id === id);
  let history: WorkbookBindings['history'] = null;
  if (intent.history?.kind === 'receipts') {
    const { region, receipt, headerRegion, headerColumns } = intent.history;
    const source = findRegion(region);
    if (!receipt || !source || source.summaryRows?.length) return;
    if (headerRegion) {
      const headers = findRegion(headerRegion);
      const link = headers && bindLink(region, headerRegion, receipt);
      if (
        !link ||
        !headers ||
        receiptValueCount(catalog, receipt) !== headers.rows
      )
        return;
      history = { receipt, headerColumns: headers.columns.map(({ id }) => id) };
    } else {
      const group = catalog.receiptGroups.find(
        (candidate) =>
          candidate.region === region && candidate.receipt === receipt,
      );
      if (!group || links.has(receipt)) return;
      const attributes = headerColumns ?? [receipt];
      if (!attributes.every((id) => group.headerColumns.includes(id))) return;
      history = { receipt, headerColumns: attributes };
    }
  }

  let sales: WorkbookBindings['sales'] = null;
  if (intent.sales) {
    const opening = findRegion(intent.sales.stockRegion);
    const lines = findRegion(intent.sales.historyRegion);
    const product = opening && lines && bindLink(lines.id, opening.id);
    if (!opening || !lines || !product) return;
    const excluded = new Set([
      ...links.keys(),
      ...lookups.values(),
      ...(history?.headerColumns ?? []),
    ]);
    if (history?.headerColumns.includes(product.fromColumn)) return;
    sales = resolveSales(
      catalog,
      opening,
      lines,
      product.fromColumn,
      excluded,
      options,
    );
    if (!sales) return;
    if (
      history &&
      intent.history?.kind === 'receipts' &&
      !intent.history.headerRegion &&
      unclassifiedReceiptColumn(
        catalog,
        lines,
        history.receipt,
        new Set([
          sales.product,
          sales.quantity,
          sales.unitPrice,
          ...(sales.total ? [sales.total] : []),
        ]),
      )
    )
      return;
  }

  return {
    version: 1,
    lookups: [...lookups].map(([region, column]) => ({ region, column })),
    links: [...links.values()],
    history,
    sales,
  };
}

function receiptValueCount(catalog: WorkbookCatalog, receipt: string) {
  return new Set(
    catalogColumnCells(catalog, receipt).map((cell) => {
      const value = coerceCell(cell, {
        key: 'receipt',
        label: 'Receipt',
        type: 'text',
      });
      return value.ok ? value.value : null;
    }),
  ).size;
}

/** Turn selected evidence into an ordinary import plan. Source ranges and fields come only from the catalog. */
export function lowerWorkbookBindings(
  catalog: WorkbookCatalog,
  intent: WorkbookIntent,
  bindings: WorkbookBindings,
  { ownerCurrency, unifiedSales = false }: WorkbookBindingOptions = {},
): { plan: ImportPlan; design: WorkbookDesign } {
  if (ownerCurrency !== undefined && !isWorkbookCurrencyCode(ownerCurrency))
    refuse('owner.currency', 'Choose a supported ISO currency code.');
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
      if (
        !headerKey ||
        !selected.headerColumns.includes(headerKey.id) ||
        link?.to !== headerSource.id ||
        receiptValueCount(catalog, receipt.id) !== headerSource.rows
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
    const amountIds = [
      selected.unitPrice,
      ...(selected.total ? [selected.total] : []),
    ];
    const currencies = new Set(
      amountIds.flatMap((id) => [
        ...moneyEvidence(
          catalog,
          column(history, id, 'bindings.sales.currency'),
        ).codes,
      ]),
    );
    const currency = currencyFromEvidence(currencies, ownerCurrency);
    if (currency === null)
      refuse(
        'source.currencyConflict',
        'The source sales amounts and any owner declaration must use one currency.',
      );
    if (currency === undefined)
      refuse(
        'source.currency',
        'Use one explicit currency code on the source sales amounts.',
      );
    if (selected.currency !== currency)
      refuse(
        'bindings.sales.currency',
        currencies.size
          ? 'Use the currency identified in the workbook sales amounts.'
          : 'Use the currency explicitly declared for the sales amounts.',
      );
    if (unifiedSales && intent.history?.kind === 'receipts') {
      const receiptSources = [history];
      if (intent.history.headerRegion)
        receiptSources.push(
          region(intent.history.headerRegion, 'intent.history'),
        );
      if (
        receiptSources.some((source) =>
          source.columns.some(
            ({ id, label }) =>
              isWorkbookCurrencyLabel(label, { includeQualified: true }) &&
              catalogColumnCells(catalog, id).some((cell) => {
                const code =
                  typeof cell?.value === 'string'
                    ? cell.value.trim().toUpperCase()
                    : '';
                return isWorkbookCurrencyCode(code) && code !== currency;
              }),
          ),
        )
      )
        refuse(
          'source.currencyConflict',
          'The receipt currency disagrees with the sales amounts. Correct the source currency codes before grouping these receipts.',
        );
    }
    const scale = currencyScale(currency);
    if (scale === undefined || scale !== selected.scale)
      refuse(
        'bindings.sales.scale',
        'Use the standard number of decimal places for the workbook currency.',
      );
    const money = { currency, scale };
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
      bindings.history
    ) {
      if (bindings.history.headerColumns.some((id) => salesColumns.has(id)))
        refuse(
          'bindings.history',
          'Historical products, quantities and amounts belong on the original receipt lines.',
        );
      const unclassified = unclassifiedReceiptColumn(
        catalog,
        history,
        bindings.history.receipt,
        salesColumns,
      );
      if (unclassified)
        refuse(
          'bindings.history',
          `“${unclassified.label}” varies within a receipt and has no verified sales line role. Keep the original rows or clarify the receipt design.`,
        );
    }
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
        const value = measureValue(cell, field, minimum);
        if (value === undefined)
          return refuse(
            path,
            `Every “${evidence.label}” value must fit the selected units and be at least ${minimum}.`,
          );
        return value;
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
    addStockFormulaFields(
      stockTable,
      catalog,
      stock,
      column(stock, selected.onHand, 'bindings.sales.onHand'),
      stockField.values,
      new Set([lookupByRegion.get(stock.id)?.id ?? '', ...links.keys()]),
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
