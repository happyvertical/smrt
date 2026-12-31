// Map the sheets of a workbook onto the operations the app's package recipes
// declare (#6692), and work out what an import would run before it runs
// anything. Pure: a workbook, a mapping and the operations the app offers in;
// a plan and its review out. No database, no app, and no package is named
// here: a mapping is data a person reviews, and it may only name what
// `packageOperations()` listed.
import { createHash } from 'node:crypto';
import type { Cell, Sheet, Workbook } from '@happyvertical/spreadsheets';
import {
  filled,
  leftOutRanges,
  tableRows,
  type WorkbookLeftOutReason,
  type WorkbookLeftOutRows,
} from './workbook-tables.ts';
import {
  MAX_PACKAGE_BATCH,
  type PackageOperationInfo,
} from './worker-protocol.ts';

/** Where the value of one input of an operation comes from. */
export type WorkbookPackageBinding =
  /** A column of the table, by its key in `columns`. */
  | { column: string }
  /** The same value for every row. */
  | { value: string | number | boolean }
  /** What an earlier step of the same table answered. */
  | { step: string; result: string };

/** One declared operation, run for a row or once for each distinct thing. */
export interface WorkbookPackageStep {
  key: string;
  /** The recipe and the operation, as `packageOperations()` names them. */
  recipe: string;
  operation: string;
  /**
   * Columns whose values name one thing (a product, a place). The step runs
   * once for each distinct set of values, however many rows name it. An
   * empty list is one thing for the whole table (a place every row shares).
   * Left out, the step runs once for each row.
   */
  each?: string[];
  input: Record<string, WorkbookPackageBinding>;
  /** Rows the step does not run for (a count of zero adds no stock). */
  unless?: { column: string; equals: string | number };
}

/** One table of a worksheet and the steps each of its rows takes. */
export interface WorkbookPackageTable {
  key: string;
  sheet: string;
  /** The row of headings, counted from 1. */
  headerRow: number;
  /** The person's own end of the table. Left out: to the end of the sheet. */
  lastRow?: number;
  /** Column key to the heading it has in `headerRow`. */
  columns: Record<string, string>;
  /** Columns that name a row. A row with none of them is not data. */
  names: string[];
  /** The column that counts what a row adds. Its sum is the review's total. */
  count?: string;
  /** Columns that tell one row from another. Two rows alike are refused. */
  unique?: string[];
  steps: WorkbookPackageStep[];
}

export interface WorkbookPackageMapping {
  version: 1;
  tables: WorkbookPackageTable[];
}

type Scalar = string | number | boolean;

/** One operation the import will ask for, with the rows it stands for. */
export interface WorkbookPackageRun {
  /**
   * What makes this request the same request when it is made again: the
   * operation and the values that name its row or its thing. Never the file,
   * so the same product in next month's workbook is the same request.
   */
  id: string;
  table: string;
  step: string;
  recipe: string;
  operation: string;
  sheet: string;
  /** The sheet rows it was read from, in order. */
  rows: number[];
  input: Record<string, Scalar | { run: string; result: string }>;
}

export interface WorkbookPackageReview {
  tables: {
    key: string;
    sheet: string;
    headerRow: number;
    /** Rows read as data. */
    rows: number;
    /** Every other row below the headings, with the reason. */
    leftOut: WorkbookLeftOutRows[];
    /** The sum of the counted column over the rows read. */
    total?: { heading: string; sum: number };
    steps: {
      key: string;
      recipe: string;
      operation: string;
      /** The package's own words for what the operation does. */
      description: string;
      /** How many times it will be asked for. */
      runs: number;
      /** Rows it does not run for (`unless`). */
      skipped: number;
    }[];
  }[];
}

export interface WorkbookPackagePlan {
  version: 1;
  /** In the order they run: a run never comes before one it reads from. */
  runs: WorkbookPackageRun[];
  review: WorkbookPackageReview;
  /** Changes when anything the import would ask for changes. */
  fingerprint: string;
}

/** A mapping or a row the import cannot take, in words for the person. */
export class WorkbookPackageError extends Error {
  constructor(
    message: string,
    /** `mapping`: the mapping is wrong. `rows`: the sheet has to change. */
    readonly code: 'mapping' | 'rows',
    readonly sheet?: string,
    /** The sheet rows the message is about. */
    readonly rows: number[] = [],
  ) {
    super(message);
    this.name = 'WorkbookPackageError';
  }
}

export const WORKBOOK_PACKAGE_LIMITS = {
  tables: 20,
  steps: 12,
  columns: 60,
  rows: 10_000,
} as const;

const KEY = /^[a-z][a-z0-9_]{0,62}$/;
/** The replay key core asks a repeatable operation to read from its input. */
const REPLAY_KEY = 'operationId';

const mapping = (message: string): never => {
  throw new WorkbookPackageError(message, 'mapping');
};

/** How codes, names and places are compared: as a person reads them. */
export function comparable(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

const digest = (parts: unknown[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex');

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function closed(value: unknown, what: string, allowed: readonly string[]) {
  if (!isRecord(value)) return mapping(`${what} must be an object.`);
  for (const key of Object.keys(value))
    if (!allowed.includes(key))
      mapping(`${what} has a part this import does not know: ${key}.`);
  return value;
}

function keyList(value: unknown, what: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string'))
    return mapping(`${what} must be a list of column keys.`);
  if (new Set(value).size !== value.length)
    mapping(`${what} names a column twice.`);
  return value as string[];
}

interface InputProperty {
  type: 'string' | 'number' | 'integer' | 'boolean';
  enum?: readonly unknown[];
  minLength?: number;
  maxLength?: number;
}

/** The inputs of an operation a sheet can fill, and the ones it must. */
function inputsOf(operation: PackageOperationInfo) {
  const schema = operation.inputSchema;
  const properties = new Map<string, InputProperty | null>();
  if (schema.type === 'object' && isRecord(schema.properties))
    for (const [name, property] of Object.entries(schema.properties)) {
      const type = isRecord(property) ? property.type : undefined;
      properties.set(
        name,
        type === 'string' ||
          type === 'number' ||
          type === 'integer' ||
          type === 'boolean'
          ? (property as unknown as InputProperty)
          : null,
      );
    }
  const required = Array.isArray(schema.required)
    ? schema.required.filter((name): name is string => typeof name === 'string')
    : [];
  return { properties, required };
}

function parseBinding(
  value: unknown,
  what: string,
  table: WorkbookPackageTable,
  earlier: ReadonlyMap<string, WorkbookPackageStep>,
): WorkbookPackageBinding {
  const binding = closed(value, what, ['column', 'value', 'step', 'result']);
  if (typeof binding.column === 'string' && Object.keys(binding).length === 1) {
    if (!Object.hasOwn(table.columns, binding.column))
      mapping(`${what} reads a column the table does not have.`);
    return { column: binding.column };
  }
  if (
    Object.keys(binding).length === 1 &&
    (typeof binding.value === 'string' ||
      typeof binding.value === 'boolean' ||
      (typeof binding.value === 'number' && Number.isFinite(binding.value)))
  )
    return { value: binding.value };
  if (
    typeof binding.step === 'string' &&
    typeof binding.result === 'string' &&
    binding.result &&
    Object.keys(binding).length === 2
  ) {
    if (!earlier.has(binding.step))
      mapping(`${what} reads a step that does not come before it.`);
    return { step: binding.step, result: binding.result };
  }
  return mapping(
    `${what} must name a column, a fixed value, or an earlier step's answer.`,
  );
}

/**
 * Check a mapping against what the app offers and return it as its own copy.
 * Only an operation in `operations` can be named, so a mapping can ask for
 * nothing the caller could not run by hand; an operation that cannot be
 * repeated safely, or that cannot be undone, is never filled from a sheet.
 */
export function validateWorkbookPackageMapping(
  input: unknown,
  operations: readonly PackageOperationInfo[],
): WorkbookPackageMapping {
  let copy: unknown;
  try {
    copy = JSON.parse(JSON.stringify(input));
  } catch {
    return mapping('The mapping must be plain data.');
  }
  const root = closed(copy, 'The mapping', ['version', 'tables']);
  if (root.version !== 1) mapping('The mapping must be version 1.');
  if (
    !Array.isArray(root.tables) ||
    !root.tables.length ||
    root.tables.length > WORKBOOK_PACKAGE_LIMITS.tables
  )
    mapping(
      `The mapping needs between 1 and ${WORKBOOK_PACKAGE_LIMITS.tables} tables.`,
    );
  const tableKeys = new Set<string>();
  const tables = (root.tables as unknown[]).map((raw, index) => {
    const what = `Table ${index + 1}`;
    const table = closed(raw, what, [
      'key',
      'sheet',
      'headerRow',
      'lastRow',
      'columns',
      'names',
      'count',
      'unique',
      'steps',
    ]);
    if (typeof table.key !== 'string' || !KEY.test(table.key))
      mapping(`${what} needs a short lower-case key.`);
    if (tableKeys.has(table.key as string))
      mapping(`Two tables share the key ${table.key}.`);
    tableKeys.add(table.key as string);
    if (typeof table.sheet !== 'string' || !table.sheet)
      mapping(`${what} must name its worksheet.`);
    for (const row of ['headerRow', 'lastRow'] as const)
      if (
        (row === 'headerRow' || table[row] !== undefined) &&
        (!Number.isSafeInteger(table[row]) || (table[row] as number) < 1)
      )
        mapping(`${what}: ${row} must be a row number.`);
    if (
      !isRecord(table.columns) ||
      !Object.keys(table.columns).length ||
      Object.keys(table.columns).length > WORKBOOK_PACKAGE_LIMITS.columns
    )
      mapping(`${what} must name the columns it reads.`);
    const columns: Record<string, string> = {};
    for (const [key, heading] of Object.entries(
      table.columns as Record<string, unknown>,
    )) {
      if (!KEY.test(key) || typeof heading !== 'string' || !comparable(heading))
        mapping(`${what}: each column needs a key and its heading.`);
      columns[key] = heading as string;
    }
    const headings = Object.values(columns).map(comparable);
    if (new Set(headings).size !== headings.length)
      mapping(`${what} reads one heading as two columns.`);
    const known = (keys: string[], part: string) => {
      for (const key of keys)
        if (!Object.hasOwn(columns, key))
          mapping(`${what}: ${part} names a column the table does not have.`);
      return keys;
    };
    const names = known(keyList(table.names, `${what}: names`), 'names');
    if (!names.length) mapping(`${what} must say which columns name a row.`);
    const count =
      table.count === undefined
        ? undefined
        : typeof table.count === 'string'
          ? known([table.count], 'count')[0]
          : mapping(`${what}: count must be a column key.`);
    const unique =
      table.unique === undefined
        ? undefined
        : known(keyList(table.unique, `${what}: unique`), 'unique');
    if (unique && !unique.length)
      mapping(`${what}: unique must name at least one column.`);
    const parsed: WorkbookPackageTable = {
      key: table.key as string,
      sheet: table.sheet as string,
      headerRow: table.headerRow as number,
      ...(table.lastRow === undefined
        ? {}
        : { lastRow: table.lastRow as number }),
      columns,
      names,
      ...(count === undefined ? {} : { count }),
      ...(unique ? { unique } : {}),
      steps: [],
    };
    if (
      !Array.isArray(table.steps) ||
      !table.steps.length ||
      table.steps.length > WORKBOOK_PACKAGE_LIMITS.steps
    )
      mapping(
        `${what} needs between 1 and ${WORKBOOK_PACKAGE_LIMITS.steps} steps.`,
      );
    const earlier = new Map<string, WorkbookPackageStep>();
    for (const [at, rawStep] of (table.steps as unknown[]).entries()) {
      const where = `${what}, step ${at + 1}`;
      const step = closed(rawStep, where, [
        'key',
        'recipe',
        'operation',
        'each',
        'input',
        'unless',
      ]);
      if (typeof step.key !== 'string' || !KEY.test(step.key))
        mapping(`${where} needs a short lower-case key.`);
      if (earlier.has(step.key as string))
        mapping(`${what} has two steps with the key ${step.key}.`);
      const operation = operations.find(
        (o) => o.recipe === step.recipe && o.name === step.operation,
      );
      // Unknown, turned off and not permitted answer alike.
      if (!operation) return mapping(`${where} is not offered by this app.`);
      if (operation.effect !== 'write')
        mapping(
          `${where}: “${operation.description}” is not something a sheet can fill.`,
        );
      const { properties, required } = inputsOf(operation);
      if (properties.get(REPLAY_KEY)?.type !== 'string')
        mapping(
          `${where}: “${operation.description}” cannot be repeated safely, so a sheet cannot fill it.`,
        );
      const each =
        step.each === undefined
          ? undefined
          : known(keyList(step.each, `${where}: each`), 'each');
      if (!isRecord(step.input)) mapping(`${where} must bind its inputs.`);
      const bound: Record<string, WorkbookPackageBinding> = {};
      for (const [name, rawBinding] of Object.entries(
        step.input as Record<string, unknown>,
      )) {
        if (name === REPLAY_KEY)
          mapping(`${where}: the import sets ${REPLAY_KEY} itself.`);
        if (!properties.has(name))
          mapping(
            `${where} binds an input the operation does not take: ${name}.`,
          );
        const property = properties.get(name);
        if (!property)
          return mapping(
            `${where}: the input ${name} cannot be read from a sheet.`,
          );
        const binding = parseBinding(
          rawBinding,
          `${where}, input ${name}`,
          parsed,
          earlier,
        );
        if ('step' in binding) {
          const source = earlier.get(binding.step) as WorkbookPackageStep;
          // One thing cannot be made from the answer of a single row, and a
          // thing named by fewer columns may stand for several of the other.
          if (
            each &&
            (!source.each || source.each.some((c) => !each.includes(c)))
          )
            mapping(
              `${where}, input ${name}: a step that runs once for each thing cannot read a step that runs more often.`,
            );
        }
        if ('value' in binding)
          checkValue(binding.value, property, where, name);
        bound[name] = binding;
      }
      for (const name of required)
        if (name !== REPLAY_KEY && !Object.hasOwn(bound, name))
          mapping(`${where} leaves out an input the operation needs: ${name}.`);
      let unless: WorkbookPackageStep['unless'];
      if (step.unless !== undefined) {
        const rule = closed(step.unless, `${where}: unless`, [
          'column',
          'equals',
        ]);
        if (
          typeof rule.column !== 'string' ||
          !Object.hasOwn(columns, rule.column) ||
          (typeof rule.equals !== 'string' &&
            !(typeof rule.equals === 'number' && Number.isFinite(rule.equals)))
        )
          return mapping(`${where}: unless must name a column and a value.`);
        if (each)
          mapping(
            `${where}: a step that runs once for each thing has no unless.`,
          );
        unless = { column: rule.column, equals: rule.equals };
      }
      const made: WorkbookPackageStep = {
        key: step.key as string,
        recipe: operation.recipe,
        operation: operation.name,
        ...(each ? { each } : {}),
        input: bound,
        ...(unless ? { unless } : {}),
      };
      earlier.set(made.key, made);
      parsed.steps.push(made);
    }
    return parsed;
  });
  return { version: 1, tables };
}

function checkValue(
  value: Scalar,
  property: InputProperty,
  where: string,
  name: string,
) {
  const problem = valueProblem(value, property);
  if (problem) mapping(`${where}, input ${name}: the fixed value ${problem}.`);
}

/** Why a value does not fit an input, or nothing. */
function valueProblem(value: Scalar, property: InputProperty) {
  if (property.type === 'string') {
    if (typeof value !== 'string') return 'must be text';
    if (value.length < (property.minLength ?? 0)) return 'is too short';
    if (value.length > (property.maxLength ?? Number.POSITIVE_INFINITY))
      return `is longer than ${property.maxLength} characters`;
  } else if (property.type === 'boolean') {
    if (typeof value !== 'boolean') return 'must be yes or no';
  } else {
    if (typeof value !== 'number' || !Number.isFinite(value))
      return 'must be a number';
    if (property.type === 'integer' && !Number.isSafeInteger(value))
      return 'must be a whole number';
  }
  if (property.enum && !property.enum.includes(value))
    return `must be one of: ${property.enum.join(', ')}`;
  return undefined;
}

/** A cell as text a person would read. */
function cellText(cell: Cell): string | undefined {
  const { value } = cell;
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (value instanceof Date && !Number.isNaN(value.getTime()))
    return value.toISOString();
  return undefined;
}

interface ReadTable {
  table: WorkbookPackageTable;
  sheet: Sheet;
  column: Map<string, number>;
  data: { row: number; cells: ReadonlyMap<number, Cell> }[];
  leftOut: { row: number; reason: WorkbookLeftOutReason; text?: string }[];
}

/** Find the table's columns under its headings and read its rows. */
function readTable(
  book: Workbook,
  table: WorkbookPackageTable,
  operations: ReadonlyMap<string, PackageOperationInfo>,
): ReadTable {
  const sheet = book.sheets.find(({ name }) => name === table.sheet);
  if (!sheet)
    throw new WorkbookPackageError(
      `The workbook has no worksheet named “${table.sheet}”.`,
      'rows',
      table.sheet,
    );
  const refuse = (message: string, rows: number[] = []): never => {
    throw new WorkbookPackageError(message, 'rows', sheet.name, rows);
  };
  const headings = new Map<string, number[]>();
  let first = Number.POSITIVE_INFINITY;
  let last = 0;
  const headed = new Set<number>();
  for (const [row, cells] of sheet.cells.rows()) {
    if ([...cells.values()].some(filled)) last = Math.max(last, row);
    if (row !== table.headerRow) continue;
    for (const [col, cell] of cells) {
      if (!filled(cell)) continue;
      headed.add(col);
      const label = comparable(cellText(cell));
      headings.set(label, [...(headings.get(label) ?? []), col]);
    }
  }
  const column = new Map<string, number>();
  for (const [key, heading] of Object.entries(table.columns)) {
    const found = headings.get(comparable(heading)) ?? [];
    if (found.length !== 1)
      refuse(
        found.length
          ? `Worksheet “${sheet.name}” has more than one column headed “${heading}” in row ${table.headerRow}.`
          : `Worksheet “${sheet.name}” has no column headed “${heading}” in row ${table.headerRow}.`,
        [table.headerRow],
      );
    column.set(key, found[0]);
    first = Math.min(first, found[0]);
  }
  if (
    table.lastRow !== undefined &&
    (table.lastRow <= table.headerRow || table.lastRow > last)
  )
    refuse(
      `Worksheet “${sheet.name}”: the last row must be between ${table.headerRow + 1} and ${last}.`,
    );
  // The table is as wide as its headings run without a gap.
  let start = first;
  let end = Math.max(...column.values());
  while (headed.has(start - 1)) start--;
  while (headed.has(end + 1)) end++;
  const col = (key: string) => column.get(key) as number;
  // Columns bound to a number hold figures; the counted one comes first.
  const figures = new Set<number>();
  for (const step of table.steps) {
    const operation = operations.get(`${step.recipe}\n${step.operation}`);
    if (!operation) continue;
    const { properties } = inputsOf(operation);
    for (const [name, binding] of Object.entries(step.input)) {
      const type = properties.get(name)?.type;
      if ('column' in binding && (type === 'number' || type === 'integer'))
        figures.add(col(binding.column));
    }
  }
  const counted = table.count === undefined ? undefined : col(table.count);
  if (counted !== undefined) figures.delete(counted);
  const measures = [...(counted === undefined ? [] : [counted]), ...figures];
  const names = table.names.map(col);
  const data: ReadTable['data'] = [];
  const leftOut: ReadTable['leftOut'] = [];
  for (const { row, cells, leftOut: reason } of tableRows(sheet, {
    headerRow: table.headerRow,
    start,
    end,
    picked: [...column.values()],
    keys: [...new Set([...names, ...(counted === undefined ? [] : [counted])])],
    measures,
    lastRow: table.lastRow,
  })) {
    if (reason) {
      const text = [...cells.values()]
        .flatMap((cell) => (filled(cell) ? (cellText(cell) ?? []) : []))
        .join(' · ')
        .slice(0, 80);
      leftOut.push({ row, reason, ...(text ? { text } : {}) });
      continue;
    }
    data.push({ row, cells });
    if (data.length > WORKBOOK_PACKAGE_LIMITS.rows)
      refuse(
        `One import takes up to ${WORKBOOK_PACKAGE_LIMITS.rows} rows of a table. Set a last row on “${sheet.name}”, or split the workbook.`,
      );
  }
  if (!data.length)
    refuse(
      `Worksheet “${sheet.name}” has no rows under the headings in row ${table.headerRow}.`,
    );
  return { table, sheet, column, data, leftOut };
}

/**
 * Work out every operation an import of `book` through `mapping` would ask
 * for, and what a person should see first. Nothing is run. A row that cannot
 * be read refuses the whole import and is named by its worksheet and number.
 */
export function planWorkbookPackageImport(
  book: Workbook,
  input: unknown,
  operations: readonly PackageOperationInfo[],
): WorkbookPackagePlan {
  const { tables } = validateWorkbookPackageMapping(input, operations);
  const offered = new Map(
    operations.map((o) => [`${o.recipe}\n${o.name}`, o] as const),
  );
  const runs: WorkbookPackageRun[] = [];
  const byId = new Map<string, WorkbookPackageRun>();
  /** How many rows already asked for exactly this, in any table. */
  const repeats = new Map<string, number>();
  const review: WorkbookPackageReview = { tables: [] };

  for (const table of tables) {
    const { sheet, column, data, leftOut } = readTable(book, table, offered);
    const heading = (key: string) => table.columns[key];
    const refuse = (message: string, rows: number[]): never => {
      throw new WorkbookPackageError(
        `Worksheet “${sheet.name}”, ${rows.length > 1 ? 'rows' : 'row'} ${rows.join(' and ')}: ${message}`,
        'rows',
        sheet.name,
        rows,
      );
    };
    const cellOf = (
      { cells }: ReadTable['data'][number],
      key: string,
    ): Cell | undefined => {
      const cell = cells.get(column.get(key) as number);
      return filled(cell) ? cell : undefined;
    };

    /** A cell as a person reads it; blank when it is empty. */
    const textOf = (entry: ReadTable['data'][number], key: string) => {
      const cell = cellOf(entry, key);
      return cell ? (cellText(cell) ?? '') : '';
    };

    /** The value of a column for an input, or nothing when the cell is blank. */
    const read = (
      entry: ReadTable['data'][number],
      key: string,
      property: InputProperty,
    ): Scalar | undefined => {
      const cell = cellOf(entry, key);
      if (!cell) return undefined;
      const at = `“${heading(key)}”`;
      if (cell.type === 'error')
        return refuse(`${at} shows an error.`, [entry.row]);
      let value: Scalar | undefined;
      if (property.type === 'string') value = cellText(cell);
      else if (property.type === 'boolean')
        value = typeof cell.value === 'boolean' ? cell.value : undefined;
      else if (typeof cell.value === 'number') value = cell.value;
      else if (typeof cell.value === 'string')
        return refuse(
          `${at} is typed as text, not as a number: “${cell.value.trim().slice(0, 40)}”.`,
          [entry.row],
        );
      if (value === undefined || value === '')
        return refuse(`${at} cannot be read.`, [entry.row]);
      const problem = valueProblem(value, property);
      if (problem) refuse(`${at} ${problem}.`, [entry.row]);
      return value;
    };

    if (table.unique) {
      const seen = new Map<string, number>();
      for (const entry of data) {
        const key = JSON.stringify(
          table.unique.map((c) => comparable(textOf(entry, c))),
        );
        const before = seen.get(key);
        if (before !== undefined)
          refuse(
            `both are ${table.unique.map((c) => `“${heading(c)}”`).join(' and ')} ${table.unique
              .map((c) => `“${textOf(entry, c)}”`)
              .join(', ')}. Keep one of them.`,
            [before, entry.row],
          );
        seen.set(key, entry.row);
      }
    }

    /** For each row, the run each step gave it (absent: the step skipped it). */
    const ranFor = new Map<number, Map<string, WorkbookPackageRun>>();
    const stepReviews: WorkbookPackageReview['tables'][number]['steps'] = [];
    for (const step of table.steps) {
      const operation = offered.get(
        `${step.recipe}\n${step.operation}`,
      ) as PackageOperationInfo;
      const { properties, required } = inputsOf(operation);
      let made = 0;
      let skipped = 0;
      for (const entry of data) {
        const mine = ranFor.get(entry.row) ?? new Map();
        ranFor.set(entry.row, mine);
        if (step.unless) {
          const cell = cellOf(entry, step.unless.column);
          const value = cell ? (cell.value as unknown) : undefined;
          const equal =
            typeof step.unless.equals === 'number'
              ? value === step.unless.equals
              : comparable(textOf(entry, step.unless.column)) ===
                comparable(step.unless.equals);
          if (equal) {
            skipped++;
            continue;
          }
        }
        const resolved: WorkbookPackageRun['input'] = {};
        let waits = false;
        for (const [name, binding] of Object.entries(step.input)) {
          const property = properties.get(name) as InputProperty;
          if ('value' in binding) resolved[name] = binding.value;
          else if ('column' in binding) {
            const value = read(entry, binding.column, property);
            if (value !== undefined) resolved[name] = value;
            else if (required.includes(name))
              refuse(`“${heading(binding.column)}” is empty.`, [entry.row]);
          } else {
            const source = mine.get(binding.step);
            // The step it reads from did not run for this row.
            if (!source) waits = true;
            else resolved[name] = { run: source.id, result: binding.result };
          }
        }
        if (waits) {
          skipped++;
          continue;
        }
        if (step.each) {
          const named = step.each.map((c) => {
            const text = comparable(textOf(entry, c));
            if (!text) refuse(`“${heading(c)}” is empty.`, [entry.row]);
            return text;
          });
          const id = digest([
            'workbook-package-v1',
            step.recipe,
            step.operation,
            'each',
            // One thing for the whole table is told apart by what it is.
            ...(named.length
              ? named
              : Object.keys(resolved)
                  .sort()
                  .map((name) => [name, comparableInput(resolved[name])])),
          ]);
          const known = byId.get(id);
          if (known) {
            // The same thing named again must be described the same way.
            const differs = [
              ...new Set([
                ...Object.keys(known.input),
                ...Object.keys(resolved),
              ]),
            ].find(
              (name) =>
                comparableInput(known.input[name]) !==
                comparableInput(resolved[name]),
            );
            if (differs !== undefined) {
              const binding = step.input[differs];
              const at =
                binding && 'column' in binding
                  ? `“${heading(binding.column)}”`
                  : differs;
              const earlier =
                known.sheet === sheet.name
                  ? `row ${known.rows[0]}`
                  : `“${known.sheet}” row ${known.rows[0]}`;
              refuse(
                `${at} differs from ${earlier} for the same ${
                  step.each.map((c) => `“${heading(c)}”`).join(' and ') ||
                  'thing'
                }. Make them agree.`,
                known.sheet === sheet.name
                  ? [known.rows[0], entry.row]
                  : [entry.row],
              );
            }
            if (known.sheet === sheet.name) known.rows.push(entry.row);
            mine.set(step.key, known);
            continue;
          }
          const run: WorkbookPackageRun = {
            id,
            table: table.key,
            step: step.key,
            recipe: step.recipe,
            operation: step.operation,
            sheet: sheet.name,
            rows: [entry.row],
            input: resolved,
          };
          byId.set(id, run);
          runs.push(run);
          mine.set(step.key, run);
          made++;
          continue;
        }
        // A row is told from another by its own values, never by its file or
        // its place in it: the same row in a later workbook is the same
        // request, and two rows alike in one workbook are two.
        const identity = [
          step.recipe,
          step.operation,
          ...(table.unique
            ? table.unique.map((c) => comparable(textOf(entry, c)))
            : Object.keys(resolved)
                .sort()
                .map((name) => [name, comparableInput(resolved[name])])),
        ];
        const base = digest(['workbook-package-v1', 'row', ...identity]);
        const nth = repeats.get(base) ?? 0;
        repeats.set(base, nth + 1);
        const id = nth ? digest([base, nth]) : base;
        const run: WorkbookPackageRun = {
          id,
          table: table.key,
          step: step.key,
          recipe: step.recipe,
          operation: step.operation,
          sheet: sheet.name,
          rows: [entry.row],
          input: resolved,
        };
        byId.set(id, run);
        runs.push(run);
        mine.set(step.key, run);
        made++;
      }
      stepReviews.push({
        key: step.key,
        recipe: step.recipe,
        operation: step.operation,
        description: operation.description,
        runs: made,
        skipped,
      });
    }

    let total: WorkbookPackageReview['tables'][number]['total'];
    if (table.count !== undefined) {
      let sum = 0;
      for (const entry of data) {
        const cell = cellOf(entry, table.count);
        if (!cell) continue;
        if (typeof cell.value !== 'number' || !Number.isFinite(cell.value))
          refuse(
            `“${heading(table.count)}” is typed as text, not as a number: “${textOf(entry, table.count).slice(0, 40)}”.`,
            [entry.row],
          );
        sum += cell.value as number;
      }
      total = { heading: heading(table.count), sum };
    }
    review.tables.push({
      key: table.key,
      sheet: sheet.name,
      headerRow: table.headerRow,
      rows: data.length,
      leftOut: leftOutRanges(sheet.name, leftOut),
      ...(total ? { total } : {}),
      steps: stepReviews,
    });
  }
  if (runs.length > MAX_PACKAGE_BATCH)
    throw new WorkbookPackageError(
      `This workbook needs ${runs.length} saves and one import takes at most ${MAX_PACKAGE_BATCH}. Import it in parts.`,
      'rows',
    );
  return {
    version: 1,
    runs,
    review,
    fingerprint: digest(
      runs.map(({ id, recipe, operation, input }) => [
        id,
        recipe,
        operation,
        Object.keys(input)
          .sort()
          .map((name) => [name, input[name]]),
      ]),
    ),
  };
}

function comparableInput(
  value: Scalar | { run: string; result: string } | undefined,
): string {
  if (value === undefined) return '\u0000';
  if (typeof value === 'string') return `s:${comparable(value)}`;
  if (typeof value === 'object') return `r:${value.run}:${value.result}`;
  return `${typeof value}:${String(value)}`;
}

/** The replay key an operation reads, with the import's own for this run. */
export function workbookPackageReplayKey(run: WorkbookPackageRun) {
  return { [REPLAY_KEY]: `workbook-${run.id}` };
}
