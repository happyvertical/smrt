import { createHash } from 'node:crypto';
import { ISO_4217_MINOR_UNITS } from '@happyvertical/smrt-ui/currency';
import {
  type Cell,
  getSpreadsheets,
  profileWorkbook,
  type RegionProfile,
  SpreadsheetError,
  type Workbook,
} from '@happyvertical/spreadsheets';

import {
  workbookBuyerKey as buyerKey,
  conflictingCounterpartyMessage,
  conflictingWorkbookCounterparties,
} from './workbook-counterparty.js';
import {
  productCodes,
  summarizeWorkbookRows,
  withPreviewDigest,
} from './workbook-rows.js';
import {
  figureColumns,
  filled,
  joinWorkbookTables,
  leftOutRanges,
  tableRows,
  type WorkbookLeftOutReason,
  type WorkbookLeftOutRows,
} from './workbook-tables.js';

export { normalized as workbookNameKey } from './workbook-repeats.js';

export const NATIVE_WORKBOOK_MAX_BYTES = 32 * 1024 * 1024;
export const NATIVE_WORKBOOK_TOO_LARGE = `Choose an XLSX file up to ${NATIVE_WORKBOOK_MAX_BYTES / (1024 * 1024)} MB. Split a larger workbook into parts.`;
const limits = {
  maxInputBytes: NATIVE_WORKBOOK_MAX_BYTES,
  // Uncompressed XML of every part together.
  maxTotalBytes: 256 * 1024 * 1024,
  maxSheets: 64,
  maxCells: 1_000_000,
  maxRows: 100_000,
  maxColumns: 256,
};
const maxRowsPerRole = 20_000;
// Commerce records at most this many lines on one historical sale.
const maxLinesPerHistoricalSale = 1_000;
const figure = (value: number) => value.toLocaleString('en-US');
const digest = (value: string | Uint8Array) =>
  createHash('sha256').update(value).digest('hex');

export type WorkbookMappedValue = { column: number } | { value: string };

interface WorkbookRoleMapping {
  sheet: string;
  headerRow: number;
  /** Set to include exactly the intended data rows when the region is ambiguous. */
  lastRow?: number;
  product?: number;
  productKey?: number;
  sku?: number;
  quantity: number;
  unit: WorkbookMappedValue;
  /** A record ID column with IDs that stay unique across exports of the same source. */
  rowKey?: number;
}

export interface NativeWorkbookMapping {
  stock?: WorkbookRoleMapping & {
    product: number;
    location: WorkbookMappedValue;
    effectiveDate?: WorkbookMappedValue;
  };
  sales?: WorkbookRoleMapping & {
    date: number;
    unitPrice: number;
    lineTotal?: number;
    currency: WorkbookMappedValue;
    transaction:
      | { column: number }
      | { mode: 'row' }
      | { mode: 'buyer-date'; column: number; buyers: string[] };
    counterparty?: number;
    location?: number;
  };
}

interface WorkbookProductRow {
  row: number;
  sourceRowId: string;
  /** The product this row belongs to, shared by every row of that product. */
  productKey: string;
  /** How the row itself names its product, when it was linked to another one. */
  sourceProductKey?: string;
  product: string;
  sku?: string;
  quantity: number;
  unit: string;
}

export interface WorkbookOpeningRow extends WorkbookProductRow {
  location: string;
  effectiveDate?: string;
  /** What the app holds now, when this row is a new count of existing stock. */
  onHand?: number;
}

export interface WorkbookHistoricalSaleRow extends WorkbookProductRow {
  /** Cross-export comparison, available only for an explicitly mapped source line ID. */
  sourceLineIdentity?: string;
  date: string;
  transactionKey: string;
  sourceReference?: string;
  counterparty?: string;
  location?: string;
  unitPriceMinor: number;
  amountMinor: number;
  currency: string;
}

export interface NativeWorkbookPreview {
  version: 1;
  cookbookId: 'stock-market';
  sourceKey: string;
  sourceDigest: string;
  previewDigest: string;
  mapping: NativeWorkbookMapping;
  opening: WorkbookOpeningRow[];
  /** Observed sales evidence. No status, tax, payment or stock effect is inferred. */
  sales: WorkbookHistoricalSaleRow[];
  summary: {
    openingRows: number;
    products: number;
    saleLines: number;
    saleTransactions: number;
    salesTotalsMinor: Record<string, number>;
  };
  /** Rows of the chosen worksheets that are not imported. Absent when none are. */
  leftOut?: WorkbookLeftOutRows[];
  /** Products already in the app, by product key. Absent when none are. */
  links?: Record<string, WorkbookProductLink>;
  /** What the person answered about unclear rows. Absent when nothing was asked. */
  decisions?: WorkbookDecisions;
}

export interface WorkbookProductLink {
  productId: string;
  skuId: string;
  skuCode: string;
  product: string;
}

/** Answers to the questions a review asks. Nothing is chosen for the person. */
export interface WorkbookDecisions {
  /** By question: `new`, `skip`, `sku:<id>` or `row:<product key>`. */
  products?: Record<string, string>;
  /** By location name: `new` or `location:<id>`. */
  locations?: Record<string, string>;
  /** Sales that look already imported: rows to add anyway, or all of them. */
  repeats?: 'all' | number[];
  /** Which list of repeats that answers, as the review named it. */
  repeatsFor?: string;
}

export class NativeWorkbookError extends Error {
  constructor(
    readonly code:
      | 'limit'
      | 'invalid_workbook'
      | 'invalid_mapping'
      | 'ambiguous_row',
    message: string,
    readonly row?: number,
  ) {
    super(message);
    this.name = 'NativeWorkbookError';
  }
}

function invalid(message: string, row?: number): never {
  throw new NativeWorkbookError('invalid_mapping', message, row);
}

function safeText(
  value: Cell['value'] | undefined,
  max = 160,
): string | undefined {
  const string =
    typeof value === 'number' && Number.isFinite(value)
      ? String(value)
      : typeof value === 'string'
        ? value
        : '';
  const clean = string.trim();
  return clean && clean.length <= max && !/\p{Cc}/u.test(clean)
    ? clean
    : undefined;
}

function mappedCounterparty(
  cell: Cell | undefined,
  row: number,
): string | undefined {
  if (!cell) return undefined;
  const { value, type, formula } = cell;
  if (
    !formula &&
    (type === 'empty' ||
      (type === 'text' &&
        typeof value === 'string' &&
        !value.trim() &&
        !/\p{Cc}/u.test(value)))
  )
    return undefined;
  const text =
    type === 'text' || type === 'number' ? safeText(value) : undefined;
  if (!text)
    invalid(
      'Enter a readable counterparty of at most 160 characters or leave the cell blank.',
      row,
    );
  return text;
}

type Profile = ReturnType<typeof profileWorkbook>;

/** The profile with each table put back together across blank rows. */
function joinTables(book: Workbook, profile: Profile): Profile {
  const joined = new Map<string, string>();
  const sheets = profile.sheets.map((entry) => {
    const sheet = book.sheets.find(({ name }) => name === entry.name);
    if (!sheet) return entry;
    const result = joinWorkbookTables(sheet, entry.regions);
    for (const [from, to] of result.joined) joined.set(from, to);
    return { ...entry, regions: result.tables };
  });
  const link = <T extends { region: string }>(side: T): T => ({
    ...side,
    region: joined.get(side.region) ?? side.region,
  });
  return {
    ...profile,
    sheets,
    overlaps: profile.overlaps
      .map((overlap) => ({
        ...overlap,
        from: link(overlap.from),
        to: link(overlap.to),
      }))
      .filter(({ from, to }) => from.region !== to.region),
  };
}

function visibleText(value: Cell['value'] | undefined): string | undefined {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return safeText(typeof value === 'string' ? value.slice(0, 160) : value);
}

async function readWorkbook(input: Uint8Array) {
  if (!input.byteLength || input.byteLength > NATIVE_WORKBOOK_MAX_BYTES)
    throw new NativeWorkbookError('limit', NATIVE_WORKBOOK_TOO_LARGE);
  // Own the byte snapshot before awaiting the adapter.
  const bytes = new Uint8Array(input);
  try {
    const book = await (await getSpreadsheets({ type: 'xlsx' })).read(
      bytes,
      limits,
    );
    const profile = profileWorkbook(book, {
      ...limits,
      // Work budgets for headers, formulas and column overlaps.
      maxProfileWork: 1_000_000_000,
      maxColumnPairs: 100_000,
      maxDependencyChecks: 50_000_000,
      sampleSize: 3,
    });
    return {
      book,
      profile: joinTables(book, profile),
      sourceDigest: digest(bytes),
    };
  } catch (error) {
    if (!(error instanceof SpreadsheetError)) throw error;
    if (error.code === 'LIMIT_EXCEEDED')
      throw new NativeWorkbookError(
        'limit',
        `This workbook is too big to import. It can hold ${figure(limits.maxCells)} cells and ${figure(limits.maxRows)} rows a worksheet, on up to ${limits.maxSheets} worksheets of ${limits.maxColumns} columns. Delete what the import does not need, or split it into parts.`,
      );
    throw new NativeWorkbookError(
      'invalid_workbook',
      'Choose a readable Excel workbook saved as .xlsx.',
    );
  }
}

export async function inspectNativeWorkbook(bytes: Uint8Array) {
  const { book, profile, sourceDigest } = await readWorkbook(bytes);
  const visible = new Set(
    book.sheets
      .filter(({ state }) => state === 'visible')
      .map(({ name }) => name),
  );
  const visibleRegions = new Set(
    profile.sheets
      .filter(({ name }) => visible.has(name))
      .flatMap(({ regions }) => regions.map(({ id }) => id)),
  );
  return {
    cookbookId: 'stock-market' as const,
    sourceDigest,
    relationships: profile.overlaps
      .filter(
        ({ from, to }) =>
          visibleRegions.has(from.region) && visibleRegions.has(to.region),
      )
      .slice(0, 128),
    sheets: profile.sheets
      .filter(({ name }) => visible.has(name))
      .map(({ name, regions }) => ({
        name,
        regions: regions.map((region) => ({
          id: region.id,
          range: region.range,
          headerRows: [...region.headerRowCandidates],
          columns: region.columns.map(
            ({ column, header, samples, typeCounts }) => ({
              column,
              header: visibleText(header),
              samples: samples.flatMap((sample) => visibleText(sample) ?? []),
              typeCounts,
            }),
          ),
        })),
      })),
  };
}

type Data = Record<string, unknown>;

function fields(value: unknown, allowed: string[], label: string): Data {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Object.keys(value).some((key) => !allowed.includes(key))
  ) {
    invalid(`Review the ${label} mapping.`);
  }
  return value as Data;
}

function positiveInteger(
  value: unknown,
  maximum: number,
  label: string,
): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > maximum
  )
    invalid(`Choose a valid ${label}.`);
  return value;
}

function column(value: unknown, label: string) {
  return positiveInteger(value, limits.maxColumns, `${label} column`);
}

function textChoice(value: unknown, title: string): WorkbookMappedValue {
  const choice = fields(value, ['column', 'value'], title);
  if (Object.keys(choice).length !== 1)
    invalid(`Choose a column or enter one ${title}.`);
  if (Object.hasOwn(choice, 'column'))
    return { column: column(choice.column, title) };
  const text =
    typeof choice.value === 'string' ? safeText(choice.value) : undefined;
  if (text === undefined) invalid(`Enter a ${title}.`);
  return { value: text };
}

const roleKeys = [
  'sheet',
  'headerRow',
  'lastRow',
  'product',
  'productKey',
  'sku',
  'quantity',
  'unit',
  'rowKey',
];

function role(value: Data): WorkbookRoleMapping {
  const sheet = typeof value.sheet === 'string' ? value.sheet : '';
  if (!safeText(sheet, 128)) invalid('Choose a worksheet.');
  const optional = (key: 'productKey' | 'sku' | 'rowKey') =>
    value[key] === undefined ? {} : { [key]: column(value[key], key) };
  return {
    sheet,
    headerRow: positiveInteger(value.headerRow, limits.maxRows, 'header row'),
    ...(value.lastRow === undefined
      ? {}
      : {
          lastRow: positiveInteger(value.lastRow, limits.maxRows, 'last row'),
        }),
    ...(value.product === undefined
      ? {}
      : { product: column(value.product, 'product') }),
    ...optional('productKey'),
    ...optional('sku'),
    quantity: column(value.quantity, 'quantity'),
    unit: textChoice(value.unit, 'unit'),
    ...optional('rowKey'),
  };
}

function saleGrouping(
  input: unknown,
): NonNullable<NativeWorkbookMapping['sales']>['transaction'] {
  const value = fields(input, ['column', 'mode', 'buyers'], 'sale grouping');
  if (value.mode === 'buyer-date') {
    if (
      !Array.isArray(value.buyers) ||
      value.buyers.length < 1 ||
      value.buyers.length > 100
    )
      invalid('Select the named buyers whose lines should be grouped by date.');
    const buyers = [
      ...new Set(
        Array.from(value.buyers, (label: unknown) => {
          const text = typeof label === 'string' ? safeText(label) : undefined;
          if (!text)
            invalid(
              'Select the named buyers whose lines should be grouped by date.',
            );
          return buyerKey(text);
        }),
      ),
    ].sort();
    return {
      mode: 'buyer-date',
      column: column(value.column, 'buyer'),
      buyers,
    };
  }
  if (Object.keys(value).length === 1) {
    if (value.mode === 'row') return { mode: 'row' };
    if (Object.hasOwn(value, 'column'))
      return { column: column(value.column, 'transaction ID') };
  }
  return invalid(
    'Choose a transaction ID column, select named buyers to group by date, or confirm one sale per row.',
  );
}

export function normalizeNativeWorkbookMapping(
  input: unknown,
): NativeWorkbookMapping {
  const mapping = fields(input, ['stock', 'sales'], 'workbook');
  const result: NativeWorkbookMapping = {};
  if (mapping.stock !== undefined) {
    const stock = fields(
      mapping.stock,
      [...roleKeys, 'location', 'effectiveDate'],
      'opening stock',
    );
    result.stock = {
      ...role(stock),
      product: column(stock.product, 'product'),
      location: textChoice(stock.location, 'location'),
      ...(stock.effectiveDate === undefined
        ? {}
        : { effectiveDate: textChoice(stock.effectiveDate, 'opening date') }),
    };
  }
  if (mapping.sales !== undefined) {
    const sales = fields(
      mapping.sales,
      [
        ...roleKeys,
        'date',
        'unitPrice',
        'lineTotal',
        'currency',
        'transaction',
        'counterparty',
        'location',
      ],
      'sales',
    );
    result.sales = {
      ...role(sales),
      date: column(sales.date, 'sale date'),
      unitPrice: column(sales.unitPrice, 'unit price'),
      ...(sales.lineTotal === undefined
        ? {}
        : { lineTotal: column(sales.lineTotal, 'line total') }),
      currency: textChoice(sales.currency, 'currency'),
      transaction: saleGrouping(sales.transaction),
      ...(sales.counterparty === undefined
        ? {}
        : { counterparty: column(sales.counterparty, 'counterparty') }),
      ...(sales.location === undefined
        ? {}
        : { location: column(sales.location, 'sale location') }),
    };
  }
  if (!result.stock && !result.sales)
    invalid('Select opening stock or historical sales to review.');
  return result;
}

const normalizedText = (value: string) =>
  value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

interface LeftOutRow {
  row: number;
  reason: WorkbookLeftOutReason;
  text?: string;
}
/** What became of the rows below one table's headings. */
interface MappedRows {
  sheet: string;
  /** Its heading row and every row read. */
  used: Set<number>;
  leftOut: LeftOutRow[];
}

/** Each left-out row once, without rows that the other table reads. */
function rowsLeftOut(roles: readonly MappedRows[]): WorkbookLeftOutRows[] {
  const outside = ({ reason }: LeftOutRow) =>
    reason === 'other_table' || reason === 'after_last_row';
  const sheets = new Map<string, Map<number, LeftOutRow>>();
  for (const role of roles) {
    const rows = sheets.get(role.sheet) ?? new Map<number, LeftOutRow>();
    sheets.set(role.sheet, rows);
    for (const entry of role.leftOut) {
      const read = roles.some(
        (other) =>
          other !== role &&
          other.sheet === role.sheet &&
          other.used.has(entry.row),
      );
      const earlier = rows.get(entry.row);
      if (!(read && outside(entry)) && (!earlier || outside(earlier)))
        rows.set(entry.row, entry);
    }
  }
  return [...sheets].flatMap(([sheet, rows]) =>
    leftOutRanges(sheet, [...rows.values()]),
  );
}

type ReadRole = (
  row: number,
  read: (column: number) => Cell | undefined,
) => void;

/** Name the worksheet and row of a row that cannot be read. */
function locatedError(error: unknown, sheet: string) {
  if (!(error instanceof NativeWorkbookError) || error.row === undefined)
    return error;
  const text = error.message.replace(/\.$/, '');
  return new NativeWorkbookError(
    error.code,
    `${sheet}, row ${error.row}: ${text}.`,
    error.row,
  );
}

function mappedRows(
  book: Workbook,
  regions: RegionProfile[],
  mapping: Pick<WorkbookRoleMapping, 'sheet' | 'headerRow' | 'lastRow'>,
  columns: readonly (number | undefined)[],
  callback: ReadRole,
  /** Which columns name and count the product; left out for a whole table. */
  reading?: { quantity: number; names: readonly (number | undefined)[] },
): MappedRows {
  const sheet = book.sheets.find(
    ({ name, state }) => name === mapping.sheet && state === 'visible',
  );
  if (!sheet) invalid('The selected worksheet is unavailable.');
  const defined = (values: readonly (number | undefined)[]) => [
    ...new Set(values.filter((value): value is number => value !== undefined)),
  ];
  const picked = defined(columns);
  const candidates = regions.filter(
    ({ range, headerRowCandidates }) =>
      headerRowCandidates.includes(mapping.headerRow) &&
      picked.every((id) => id >= range.start.col && id <= range.end.col),
  );
  if (candidates.length !== 1)
    invalid('Choose one table header containing all the mapped columns.');
  const region = candidates[0];
  if (
    picked.some(
      (id) => !safeText(sheet.cells.get(mapping.headerRow, id)?.value),
    )
  )
    invalid('Every mapped column must have a readable header.');
  if (mapping.lastRow !== undefined) {
    let last = 0;
    for (const [row, cells] of sheet.cells.rows())
      if ([...cells.values()].some(filled)) last = row;
    if (mapping.lastRow <= mapping.headerRow || mapping.lastRow > last)
      invalid(
        `Choose a last data row between ${mapping.headerRow + 1} and ${last}, or leave it blank.`,
      );
  }
  const whole = region.columns.map(({ column }) => column);
  let count = 0;
  const leftOut: LeftOutRow[] = [];
  const used = new Set([mapping.headerRow]);
  for (const { row, cells, leftOut: reason } of tableRows(sheet, {
    headerRow: mapping.headerRow,
    start: region.range.start.col,
    end: region.range.end.col,
    picked: reading ? picked : whole,
    keys: reading ? defined([...reading.names, reading.quantity]) : whole,
    measures: reading ? [reading.quantity] : figureColumns(region),
    totalsRows: region.totalsRows,
    lastRow: mapping.lastRow,
  })) {
    if (reason) {
      const text = [...cells.values()]
        .flatMap(({ value }) => visibleText(value) ?? [])
        .join(' · ');
      leftOut.push({ row, reason, ...(text && { text: text.slice(0, 80) }) });
      continue;
    }
    if (++count > maxRowsPerRole)
      throw new NativeWorkbookError(
        'limit',
        `One import takes up to ${figure(maxRowsPerRole)} rows of stock and ${figure(maxRowsPerRole)} of sales. Set a last data row, or split the workbook into parts.`,
      );
    used.add(row);
    try {
      callback(row, (id) => cells.get(id));
    } catch (error) {
      throw locatedError(error, sheet.name);
    }
  }
  if (!count) invalid('The selected table does not contain data rows.');
  return { sheet: sheet.name, used, leftOut };
}

/** List only labels in the owner's selected buyer column and exact sales table. */
export async function listNativeWorkbookBuyers(
  bytes: Uint8Array,
  input: { sheet: string; headerRow: number; lastRow?: number; column: number },
): Promise<string[]> {
  const stated = fields(
    input,
    ['sheet', 'headerRow', 'lastRow', 'column'],
    'buyer',
  );
  const sheet = typeof stated.sheet === 'string' ? stated.sheet : '';
  if (!safeText(sheet, 128)) invalid('Choose a worksheet.');
  const mapping = {
    sheet,
    headerRow: positiveInteger(stated.headerRow, limits.maxRows, 'header row'),
    ...(stated.lastRow === undefined
      ? {}
      : {
          lastRow: positiveInteger(stated.lastRow, limits.maxRows, 'last row'),
        }),
  };
  const buyer = column(stated.column, 'buyer');
  const { book, profile } = await readWorkbook(bytes);
  const labels = new Map<string, string>();
  const region =
    profile.sheets.find(({ name }) => name === sheet)?.regions ?? [];
  mappedRows(book, region, mapping, [buyer], (_row, read) => {
    const observed = safeText(read(buyer)?.value);
    if (!observed) return;
    const key = buyerKey(observed);
    if (!labels.has(key)) labels.set(key, observed);
    if (labels.size > 100)
      throw new NativeWorkbookError(
        'limit',
        'Narrow the selected sales table to at most 100 distinct buyer labels.',
      );
  });
  return [...labels.values()].sort();
}

type ReadCell = Parameters<ReadRole>[1];
const fromColumn = (choice: WorkbookMappedValue) =>
  'column' in choice ? [choice.column] : [];

function roleColumns(mapping: WorkbookRoleMapping) {
  return [
    mapping.product,
    mapping.quantity,
    mapping.productKey,
    mapping.sku,
    mapping.rowKey,
    ...fromColumn(mapping.unit),
  ];
}

function requiredText(
  read: ReadCell,
  field: WorkbookMappedValue,
  label: string,
  row: number,
): string {
  if ('value' in field) return field.value;
  const text = safeText(read(field.column)?.value);
  if (!text) invalid(`Enter a readable ${label}.`, row);
  return text;
}

function quantity(
  cell: Cell | undefined,
  row: number,
  allowZero: boolean,
): number {
  const value = cell?.value;
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value > Number.MAX_SAFE_INTEGER ||
    value < 0 ||
    (!allowZero && value === 0)
  )
    invalid(
      allowZero
        ? 'Choose a nonnegative numeric opening quantity.'
        : 'Choose a positive numeric sale quantity.',
      row,
    );
  return value;
}
function workbookDate(value: Cell['value'] | undefined, row: number): string {
  const source =
    value instanceof Date && Number.isFinite(value.valueOf())
      ? value.toISOString()
      : typeof value === 'string'
        ? value.trim()
        : '';
  const iso =
    /^(\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2}))?$/.exec(
      source,
    );
  const date = iso?.[1];
  if (
    !date ||
    !Number.isFinite(Date.parse(source)) ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date
  )
    invalid('Choose a valid Excel date or an ISO date.', row);
  return date;
}

function minorAmount(
  value: Cell['value'] | undefined,
  digits: number,
  row: number,
): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    // XLSX formula caches use binary floats. Admit only representation noise
    // around a whole minor unit and preserve authored extra decimal places.
    const scaled = value * 10 ** digits;
    const whole = Math.round(scaled);
    const tolerance = Math.min(1e-6, 4 * Number.EPSILON * Math.max(1, scaled));
    if (Number.isSafeInteger(whole) && Math.abs(scaled - whole) <= tolerance)
      return whole;
  }
  const text = safeText(value, 30) ?? '';
  const parts = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!parts)
    invalid(
      'Choose a nonnegative numeric amount without currency symbols.',
      row,
    );
  const fraction = (parts[2] ?? '').replace(/0+$/, '');
  if (fraction.length > digits)
    invalid(
      'The amount has more decimal places than the selected currency supports.',
      row,
    );
  const amount = Number(parts[1] + fraction.padEnd(digits, '0'));
  if (!Number.isSafeInteger(amount)) invalid('The amount is too large.', row);
  return amount;
}

// Workbook apply passes String(quantity) to Commerce's historical sale command.
function historicalQuantityText(qty: number, row: number): string {
  const text = String(qty);
  if (!/^(?:0|[1-9]\d{0,17})(?:\.\d{1,12})?$/u.test(text))
    invalid(
      'Use a sale quantity with up to 12 decimal places and no exponent.',
      row,
    );
  return text;
}

function extendedMinorPrice(price: number, qty: string, row: number): number {
  const [whole, fraction = ''] = qty.split('.');
  const divisor = 10n ** BigInt(fraction.length);
  const product = BigInt(price) * BigInt(whole + fraction);
  if (
    product % divisor !== 0n ||
    product / divisor > BigInt(Number.MAX_SAFE_INTEGER)
  )
    invalid(
      'Choose a line total column to confirm the price of this quantity.',
      row,
    );
  return Number(product / divisor);
}

function identify(
  read: ReadCell,
  mapping: WorkbookRoleMapping,
  row: number,
  allowZero: boolean,
  knownProducts?: ReadonlyMap<string, string>,
): Omit<WorkbookProductRow, 'sourceRowId'> {
  const skuCell = mapping.sku === undefined ? undefined : read(mapping.sku);
  const sku = safeText(skuCell?.value);
  if (skuCell?.value && !sku) invalid('Choose a readable SKU.', row);
  const external =
    mapping.productKey === undefined
      ? undefined
      : requiredText(read, { column: mapping.productKey }, 'product ID', row);
  const code = sku ?? external;
  const codeKey = external
    ? `external:${external}`
    : sku
      ? `sku:${sku}`
      : undefined;
  const product =
    mapping.product !== undefined
      ? requiredText(read, { column: mapping.product }, 'product name', row)
      : codeKey === undefined
        ? undefined
        : code && knownProducts?.get(normalizedText(code));
  if (!product)
    invalid(
      code
        ? `No product with the code ${code} is in the app or in the stock rows. Match a product name column, or add the product first.`
        : 'Match a product name column, or a code column that names each product.',
      row,
    );
  return {
    row,
    product,
    productKey: codeKey ?? `name:${product}`,
    ...(sku ? { sku } : {}),
    unit: requiredText(read, mapping.unit, 'unit', row),
    quantity: quantity(read(mapping.quantity), row, allowZero),
  };
}

/** A content-bound, side-effect-free proposal. Persist this with its tenant and source lineage before review. */
export async function previewNativeWorkbook(
  bytes: Uint8Array,
  input: unknown,
  sourceKey: string,
  /** Names of products already in the app, by normalized code. */
  catalogNames?: ReadonlyMap<string, string>,
): Promise<NativeWorkbookPreview> {
  if (typeof sourceKey !== 'string' || !/^[\w-]{1,128}$/.test(sourceKey))
    invalid('Choose a valid workbook source.');
  const mapping = normalizeNativeWorkbookMapping(input);
  const { book, profile, sourceDigest } = await readWorkbook(bytes);
  const regions = (sheet: string) =>
    profile.sheets.find(({ name }) => name === sheet)?.regions ?? [];
  const opening: WorkbookOpeningRow[] = [];
  const sales: WorkbookHistoricalSaleRow[] = [];
  const tables: MappedRows[] = [];
  const rows = new Map<string, number>();
  const salesLineIdentities = new Map<string, number>();
  // Stock and sales are compared with each other in the review, not here.
  const products = {
    stock: new Map<string, { identity: string; row: number }>(),
    sale: new Map<string, { identity: string; row: number }>(),
  };
  const skuProducts = {
    stock: new Map<string, string>(),
    sale: new Map<string, string>(),
  };
  const transactions = new Map<
    string,
    { signature: string; lineCount: number; counterparty?: string }
  >();
  const buyersSeen = new Set<string>();
  const stockRows = new Set<number>();
  const salesTotals = new Map<string, number>();
  function rowIdentity(
    role: 'stock' | 'sale',
    map: WorkbookRoleMapping,
    read: ReadCell,
    line: Omit<WorkbookProductRow, 'sourceRowId'>,
    key: string[],
    reference?: string,
  ) {
    const { productKey, product, sku, unit, row } = line;
    const identity = JSON.stringify([product, sku ?? null, unit]);
    const known = products[role].get(productKey);
    if (
      (known && known.identity !== identity) ||
      (sku &&
        skuProducts[role].has(sku) &&
        skuProducts[role].get(sku) !== productKey)
    )
      throw new NativeWorkbookError(
        'ambiguous_row',
        `This row has the same product name or code as ${known ? `row ${known.row}` : 'an earlier row'}, but a different name, code or unit. Correct the rows in the workbook and choose it again`,
        row,
      );
    if (!known) products[role].set(productKey, { identity, row });
    if (sku) skuProducts[role].set(sku, productKey);
    const explicitKey =
      map.rowKey === undefined
        ? undefined
        : requiredText(read, { column: map.rowKey }, 'source row ID', row);
    const idOf = (...natural: string[]) =>
      digest(JSON.stringify([sourceKey, role, ...natural]));
    let sourceRowId =
      explicitKey === undefined
        ? idOf('values', ...key)
        : idOf('external', explicitKey);
    let sourceLineIdentity: string | undefined;
    if (role === 'sale' && explicitKey !== undefined) {
      sourceLineIdentity = digest(
        JSON.stringify([
          'historical-workbook-line-v1',
          explicitKey.normalize('NFKC').trim().toLowerCase(),
        ]),
      );
      // Receipts may each number their own lines from 1.
      const line = JSON.stringify([
        reference && normalizedText(reference),
        sourceLineIdentity,
      ]);
      const earlier = salesLineIdentities.get(line);
      if (earlier !== undefined)
        throw new NativeWorkbookError(
          'ambiguous_row',
          `This row has the same source line ID as row ${earlier}. Match a column with a different ID on every line, or leave the line ID out`,
          row,
        );
      salesLineIdentities.set(line, row);
      if (rows.has(sourceRowId) && reference !== undefined)
        sourceRowId = idOf('external', explicitKey, reference);
    } else if (role === 'sale' && reference !== undefined) {
      // The same product can be on one receipt more than once.
      for (let again = 2; rows.has(sourceRowId); again++)
        sourceRowId = idOf('values', ...key, String(again));
    }
    const earlier = rows.get(sourceRowId);
    if (earlier !== undefined)
      throw new NativeWorkbookError(
        'ambiguous_row',
        role === 'stock' && explicitKey === undefined
          ? `This row counts the same product at the same location as row ${earlier}. Keep one of the two rows in the workbook and choose it again`
          : `This row has the same source identity as row ${earlier}. Match a column with a different ID on every row, or leave the row ID out`,
        row,
      );
    rows.set(sourceRowId, row);
    return { sourceRowId, sourceLineIdentity };
  }
  if (mapping.stock) {
    const stock = mapping.stock;
    const table = mappedRows(
      book,
      regions(stock.sheet),
      stock,
      [
        ...roleColumns(stock),
        ...fromColumn(stock.location),
        ...(stock.effectiveDate ? fromColumn(stock.effectiveDate) : []),
      ],
      (row, read) => {
        const line = identify(read, stock, row, true);
        const location = requiredText(
          read,
          stock.location,
          'stock location',
          row,
        );
        const { sourceRowId } = rowIdentity('stock', stock, read, line, [
          line.productKey,
          location,
        ]);
        const choice = stock.effectiveDate;
        const effectiveDate = choice
          ? workbookDate(
              'value' in choice ? choice.value : read(choice.column)?.value,
              row,
            )
          : undefined;
        stockRows.add(row);
        opening.push({
          ...line,
          sourceRowId,
          location,
          ...(effectiveDate ? { effectiveDate } : {}),
        });
      },
      {
        quantity: stock.quantity,
        names: [stock.product, stock.productKey, stock.sku],
      },
    );
    tables.push(table);
  }
  if (mapping.sales) {
    const map = mapping.sales;
    const knownProducts = new Map(catalogNames);
    for (const { productKey, sku, product } of opening)
      for (const code of productCodes({ productKey, sku }))
        knownProducts.set(normalizedText(code), product);
    const table = mappedRows(
      book,
      regions(map.sheet),
      map,
      [
        ...roleColumns(map),
        map.date,
        map.unitPrice,
        ...(map.lineTotal === undefined ? [] : [map.lineTotal]),
        ...fromColumn(map.currency),
        ...('column' in map.transaction ? [map.transaction.column] : []),
        ...(map.counterparty === undefined ? [] : [map.counterparty]),
        ...(map.location === undefined ? [] : [map.location]),
      ],
      (row, read) => {
        const line = identify(read, map, row, false, knownProducts);
        if (
          mapping.stock?.sheet === map.sheet &&
          mapping.stock.product === map.product &&
          mapping.stock.quantity === map.quantity &&
          stockRows.has(row)
        )
          invalid(
            'Opening stock and sales cannot use the same source rows.',
            row,
          );
        const date = workbookDate(read(map.date)?.value, row);
        const currency = requiredText(
          read,
          map.currency,
          'currency',
          row,
        ).toUpperCase();
        const digits = ISO_4217_MINOR_UNITS.get(currency);
        if (digits == null)
          invalid('Choose a supported three-letter currency code.', row);
        const quantityText = historicalQuantityText(line.quantity, row);
        const unitPriceMinor = minorAmount(
          read(map.unitPrice)?.value,
          digits,
          row,
        );
        const amountMinor =
          map.lineTotal === undefined
            ? extendedMinorPrice(unitPriceMinor, quantityText, row)
            : minorAmount(read(map.lineTotal)?.value, digits, row);
        const total = (salesTotals.get(currency) ?? 0) + amountMinor;
        if (!Number.isSafeInteger(total))
          invalid('The total for this currency is too large.', row);
        salesTotals.set(currency, total);
        const grouping = map.transaction;
        const groupMode = 'mode' in grouping ? grouping.mode : 'key';
        const buyerColumn =
          'mode' in grouping && grouping.mode === 'buyer-date'
            ? grouping.column
            : undefined;
        const buyer =
          buyerColumn === undefined
            ? undefined
            : map.counterparty === undefined
              ? mappedCounterparty(read(buyerColumn), row)
              : safeText(read(buyerColumn)?.value);
        const observedBuyer = buyer === undefined ? undefined : buyerKey(buyer);
        if (observedBuyer !== undefined) buyersSeen.add(observedBuyer);
        const counterparty =
          map.counterparty === undefined
            ? buyer
            : mappedCounterparty(read(map.counterparty), row);
        const location =
          map.location === undefined
            ? undefined
            : safeText(read(map.location)?.value);
        const reference =
          'mode' in grouping
            ? undefined
            : requiredText(
                read,
                { column: grouping.column },
                'transaction ID',
                row,
              );
        const { sourceRowId, sourceLineIdentity } = rowIdentity(
          'sale',
          map,
          read,
          line,
          groupMode === 'key'
            ? ['transaction-line', reference ?? '', line.productKey]
            : ['worksheet-row', map.sheet, String(row)],
          reference,
        );
        const transactionKey =
          reference !== undefined
            ? digest(JSON.stringify([sourceKey, 'transaction', reference]))
            : 'mode' in grouping &&
                grouping.mode === 'buyer-date' &&
                observedBuyer !== undefined &&
                grouping.buyers.includes(observedBuyer)
              ? digest(
                  JSON.stringify([
                    sourceKey,
                    'buyer-date',
                    observedBuyer,
                    date,
                    currency,
                  ]),
                )
              : sourceRowId;
        const signature = JSON.stringify([date, currency]);
        const prior = transactions.get(transactionKey);
        if (prior && prior.signature !== signature)
          throw new NativeWorkbookError(
            'ambiguous_row',
            'The same transaction ID uses more than one date or currency.',
            row,
          );
        if (
          conflictingWorkbookCounterparties(
            map,
            prior?.counterparty,
            counterparty,
          )
        )
          throw new NativeWorkbookError(
            'ambiguous_row',
            conflictingCounterpartyMessage,
            row,
          );
        const lineCount = (prior?.lineCount ?? 0) + 1;
        if (lineCount > maxLinesPerHistoricalSale)
          invalid(
            `A sale can contain at most ${figure(maxLinesPerHistoricalSale)} lines. Review how the rows are grouped.`,
            row,
          );
        transactions.set(transactionKey, {
          signature,
          lineCount,
          counterparty: prior?.counterparty ?? counterparty,
        });
        sales.push({
          ...line,
          sourceRowId,
          ...(sourceLineIdentity === undefined ? {} : { sourceLineIdentity }),
          date,
          transactionKey,
          ...(reference === undefined ? {} : { sourceReference: reference }),
          ...(counterparty === undefined ? {} : { counterparty }),
          ...(location === undefined ? {} : { location }),
          unitPriceMinor,
          amountMinor,
          currency,
        });
      },
      {
        quantity: map.quantity,
        names: [map.product, map.productKey, map.sku],
      },
    );
    tables.push(table);
  }
  const grouping = mapping.sales?.transaction;
  if (
    grouping &&
    'mode' in grouping &&
    grouping.mode === 'buyer-date' &&
    grouping.buyers.some((buyer) => !buyersSeen.has(buyer))
  )
    invalid('Group only named buyers present in the selected sales rows.');
  const leftOut = rowsLeftOut(tables);
  const result: Omit<NativeWorkbookPreview, 'previewDigest'> = {
    version: 1 as const,
    cookbookId: 'stock-market' as const,
    sourceKey,
    sourceDigest,
    mapping,
    opening,
    sales,
    summary: summarizeWorkbookRows(opening, sales),
    ...(leftOut.length ? { leftOut } : {}),
  };
  return withPreviewDigest(result);
}
