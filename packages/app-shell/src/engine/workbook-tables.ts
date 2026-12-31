// Which rows of a worksheet belong to the table under one row of headings.
// Plain data in, plain data out: no database, no app, no package.
//
// Nothing here guesses that a row is not data. A row is left out only on
// complete evidence that can be checked: every heading is said again, every
// figure is one plain sum of its own column above and agrees with it, nothing
// is in the table's columns, or the person named the row. A row that could be
// data or something else (a row called Total with a typed figure, a row that
// says only some of the headings) is a problem the caller refuses by its
// number, until the person names it or ends the table above it.
import type { Cell, Sheet } from '@happyvertical/spreadsheets';

/** Why a row of the chosen worksheet is not imported. */
export type WorkbookLeftOutReason =
  /** It says the headings again. */
  | 'repeated_headings'
  /** Its figures are plain sums of the rows above it. */
  | 'total'
  /** It has nothing in the columns the table reads. */
  | 'note'
  /** The mapping names it as a row to leave out. */
  | 'named'
  /** It is at or below the headings of another table of the mapping. */
  | 'other_table'
  | 'after_last_row';

/** Rows of one worksheet that an import leaves out, named in the review. */
export interface WorkbookLeftOutRows {
  sheet: string;
  reason: WorkbookLeftOutReason;
  from: number;
  to: number;
  count: number;
  /** What a single left-out row says, so a person can recognize it. */
  text?: string;
}

type Cells = ReadonlyMap<number, Cell>;

/** A row below the headings: data, left out for a reason, or a problem. */
export interface WorkbookTableRow {
  row: number;
  cells: Cells;
  leftOut?: WorkbookLeftOutReason;
  /**
   * `unnamed`: nothing in the columns that name a row, and no formula shows
   * it to be a total.
   * `total`: it may be a total of the rows above or a row of its own (it is
   * called a total, or a figure of it adds up rows above), and nothing
   * proves which.
   * `headings`: it says some of the headings again and nothing else.
   */
  problem?:
    | { kind: 'unnamed' }
    | { kind: 'total'; says?: number; sum?: number }
    | { kind: 'headings' };
}

/** A cell that only has formatting, spaces or a formula showing nothing is blank. */
export function filled(cell: Cell | undefined): cell is Cell {
  if (!cell) return false;
  const { value, formula, type } = cell;
  if (type === 'error') return true;
  if (value === null || value === undefined) return !!formula;
  return typeof value !== 'string' || value.trim() !== '';
}

/** How headings, and the words for a total, are compared: as a person reads them. */
export function comparable(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/** A whole number shown with leading zeros, such as a code kept as 000123. */
export const ZEROS = /^0{2,}$/;

/** A cell as text a person would read. */
export function cellText(cell: Cell): string | undefined {
  const { value } = cell;
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number' && Number.isFinite(value)) {
    const zeros = cell.numberFormat?.trim() ?? '';
    return ZEROS.test(zeros) && Number.isSafeInteger(value) && value >= 0
      ? String(value).padStart(zeros.length, '0')
      : String(value);
  }
  if (value instanceof Date && !Number.isNaN(value.getTime()))
    return value.toISOString();
  return undefined;
}

/** The digits the general number format shows before it rounds. */
const GENERAL_DIGITS = 10;

/**
 * What a cell says as text, only where the sheet shows what is kept. A
 * number shown rounded, as a power, a date, a percentage or a price reads
 * differently from the value kept, so it has no text here.
 */
export function shownText(cell: Cell): string | undefined {
  const { value } = cell;
  if (typeof value === 'string' || typeof value === 'boolean')
    return cellText(cell);
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  // A cell with no format of its own is shown in the general one, and so is
  // a number in a cell set to text.
  const format = cell.numberFormat?.trim() || 'General';
  if (format === '@' || /^general$/i.test(format)) {
    const digits = String(value).replace(/[-.]/g, '');
    const plain = value === 0 || Math.abs(value) >= 1e-4;
    return plain && /^\d+$/.test(digits) && digits.length <= GENERAL_DIGITS
      ? String(value)
      : undefined;
  }
  // A sheet shows fifteen digits of a number and zeros after them.
  if (!Number.isInteger(value) || Math.abs(value) >= 1e15) return undefined;
  if (format === '0') return String(value);
  return ZEROS.test(format) && value >= 0 ? cellText(cell) : undefined;
}

/** What a cell says, the way a heading is found by what it says. */
const label = (cell: Cell | undefined) =>
  cell ? comparable(cellText(cell)) : '';
const totalLabel = /^(?:(?:grand|sub)[- ]?)?totals?:?$/;
const aggregates = ['SUM', 'SUBTOTAL', 'AGGREGATE'];

const above =
  (sheet: string, row: number) =>
  (reference: {
    name?: unknown;
    sheet?: string;
    range: { end: { row: number } };
  }) =>
    !reference.name &&
    (!reference.sheet || reference.sheet === sheet) &&
    reference.range.end.row < row;

/** A formula that reads earlier rows of the same worksheet through a sum. */
function sumsRowsAbove(cell: Cell | undefined, sheet: string, row: number) {
  return !!(
    cell?.formula?.functions.some((name) => aggregates.includes(name)) &&
    cell.formula.references.some(above(sheet, row))
  );
}

const CELL = String.raw`\$?[A-Z]{1,3}\$?\d+`;
const PLAIN_SUM = new RegExp(
  String.raw`^\s*(?:SUM\s*\(|SUBTOTAL\s*\(\s*(?:9|109)\s*,)\s*${CELL}(?:\s*:\s*${CELL})?\s*\)\s*$`,
  'i',
);

/**
 * A formula that is one plain sum of its own column, rows above only, and
 * nothing else: no arithmetic, other function, column or worksheet.
 */
function plainSum(cell: Cell | undefined, row: number, col: number) {
  const formula = cell?.formula;
  const [reference, ...more] = formula?.references ?? [];
  return !!(
    formula &&
    PLAIN_SUM.test(formula.text) &&
    reference &&
    !more.length &&
    reference.range.start.col === col &&
    reference.range.end.col === col &&
    reference.range.end.row < row
  );
}
const figure = (cell: Cell | undefined) =>
  typeof cell?.value === 'number' && Number.isFinite(cell.value)
    ? cell.value
    : undefined;

export interface WorkbookTableShape {
  headerRow: number;
  /** The columns a row is read from. */
  picked: readonly number[];
  /** Columns that name a row. */
  names: readonly number[];
  /** The person's own end of the table. */
  lastRow?: number;
  /** The row of the next table's headings on this worksheet. */
  nextTable?: number;
  /** Rows the person said are not data. */
  leaveOut?: readonly number[];
}

/**
 * Read a table row by row, in order, to the end of the worksheet. A blank
 * row does not end it.
 */
export function* tableRows(
  sheet: Sheet,
  table: WorkbookTableShape,
): Generator<WorkbookTableRow> {
  const { headerRow, picked, names, lastRow, nextTable } = table;
  const leaveOut = new Set(table.leaveOut);
  const headings = picked.map(
    (col) => [col, label(sheet.cells.get(headerRow, col))] as const,
  );
  /**
   * `all`: every heading is said again, in its own column. `some`: what the
   * row says in the table's columns is headings and nothing else, but not
   * all of them, so it may be a thing of that name.
   */
  const repeatsHeadings = (cells: Cells): 'all' | 'some' | undefined => {
    let said = 0;
    for (const [col, heading] of headings) {
      if (!filled(cells.get(col))) continue;
      if (!heading || label(cells.get(col)) !== heading) return undefined;
      said++;
    }
    return said === headings.length ? 'all' : said ? 'some' : undefined;
  };
  // What each column adds up to, and over how many rows: since the last
  // total, and in all. No rows add up to nothing, never to zero.
  const scope = () => ({ rows: 0, sums: new Map<number, number>() });
  let sinceTotal = scope();
  const overall = scope();
  const near = (value: number, sum = 0) =>
    Math.abs(value - sum) <= 1e-6 * Math.max(1, Math.abs(sum));

  const rows = [...sheet.cells.rows()]
    .filter(([row]) => row > headerRow)
    .sort(([a], [b]) => a - b);
  for (const [row, cells] of rows) {
    if (![...cells.values()].some(filled)) continue;
    const leave = (leftOut: WorkbookLeftOutReason): WorkbookTableRow => ({
      row,
      cells,
      leftOut,
    });
    if (lastRow !== undefined && row > lastRow) {
      yield leave('after_last_row');
      continue;
    }
    if (nextTable !== undefined && row >= nextTable) {
      yield leave('other_table');
      continue;
    }
    if (leaveOut.has(row)) {
      yield leave('named');
      continue;
    }
    if (!picked.some((col) => filled(cells.get(col)))) {
      yield leave('note');
      continue;
    }
    const repeats = repeatsHeadings(cells);
    if (repeats === 'all') {
      yield leave('repeated_headings');
      continue;
    }
    if (repeats === 'some') {
      yield { row, cells, problem: { kind: 'headings' } };
      continue;
    }
    const named = names.filter((col) => filled(cells.get(col)));
    const figures = picked.filter(
      (col) => figure(cells.get(col)) !== undefined,
    );
    // Called a total, and nothing else names it.
    const labelled =
      named.length > 0 &&
      named.every((col) => totalLabel.test(label(cells.get(col))));
    const agrees = ({ rows: summed, sums }: ReturnType<typeof scope>) =>
      summed > 0 &&
      figures.every((col) =>
        near(figure(cells.get(col)) as number, sums.get(col)),
      );
    // A total: not named in full like a thing, and all it says is one plain
    // sum after another of its own column above, each agreeing with it.
    if (
      (labelled || named.length < names.length) &&
      figures.length > 0 &&
      figures.every((col) => plainSum(cells.get(col), row, col)) &&
      picked.every(
        (col) =>
          !filled(cells.get(col)) ||
          figures.includes(col) ||
          named.includes(col) ||
          totalLabel.test(label(cells.get(col))),
      ) &&
      (agrees(sinceTotal) || agrees(overall))
    ) {
      sinceTotal = scope();
      yield leave('total');
      continue;
    }
    if (!named.length) {
      yield { row, cells, problem: { kind: 'unnamed' } };
      continue;
    }
    // Called a total, or a figure of it adds up rows above: it may be a
    // total, and it may be a row.
    if (
      labelled ||
      picked.some((col) => sumsRowsAbove(cells.get(col), sheet.name, row))
    ) {
      const col = figures.at(0);
      yield {
        row,
        cells,
        problem: {
          kind: 'total',
          ...(col === undefined
            ? {}
            : {
                says: figure(cells.get(col)),
                sum: sinceTotal.sums.get(col) ?? 0,
              }),
        },
      };
      continue;
    }
    for (const sums of [sinceTotal, overall]) {
      sums.rows++;
      for (const col of picked) {
        const value = figure(cells.get(col));
        if (value !== undefined)
          sums.sums.set(col, (sums.sums.get(col) ?? 0) + value);
      }
    }
    yield { row, cells };
  }
}

/**
 * Adjacent rows left out for the same reason, as one named range. Below the
 * end of the table nothing else stands between them, so blank rows do not
 * part them.
 */
export function leftOutRanges(
  sheet: string,
  rows: readonly {
    row: number;
    reason: WorkbookLeftOutReason;
    text?: string;
  }[],
): WorkbookLeftOutRows[] {
  const ranges: WorkbookLeftOutRows[] = [];
  let previous = 0;
  for (const { row, reason, text } of [...rows].sort((a, b) => a.row - b.row)) {
    const last = ranges.at(-1);
    const past = reason === 'after_last_row' || reason === 'other_table';
    if (last?.reason === reason && (past || previous === row - 1)) {
      last.to = row;
      last.count++;
      delete last.text;
    } else
      ranges.push({
        sheet,
        reason,
        from: row,
        to: row,
        count: 1,
        ...(text ? { text } : {}),
      });
    previous = row;
  }
  return ranges;
}
