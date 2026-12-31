// Which rows of a worksheet belong to the table under one row of headings.
// Plain data in, plain data out: no database, no app, no package.
//
// Nothing here guesses that a row is not data. A row is left out only for a
// reason that can be checked (it repeats the headings, it adds up the rows
// above it, it has nothing in the table's columns, the person said so);
// every other row is data, and a row that cannot be data is a problem the
// caller refuses by its number.
import type { Cell, Sheet } from '@happyvertical/spreadsheets';

/** Why a row of the chosen worksheet is not imported. */
export type WorkbookLeftOutReason =
  /** It says the headings again. */
  | 'repeated_headings'
  /** It adds up the counted column of the rows above it. */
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
   * `unnamed`: nothing in the columns that name a row, and it is no total.
   * `total`: it is labelled a total and does not add up the rows above.
   */
  problem?: { kind: 'unnamed' } | { kind: 'total'; says: number; sum: number };
}

/** A cell that only has formatting, spaces or a formula showing nothing is blank. */
export function filled(cell: Cell | undefined): cell is Cell {
  if (!cell) return false;
  const { value, formula, type } = cell;
  if (type === 'error') return true;
  if (value === null || value === undefined) return !!formula;
  return typeof value !== 'string' || value.trim() !== '';
}

const label = (cell: Cell | undefined) =>
  typeof cell?.value === 'string'
    ? cell.value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
    : '';
const totalLabel = /^(?:(?:grand|sub)[- ]?)?totals?:?$/;
const aggregates = ['SUM', 'SUBTOTAL', 'AGGREGATE'];

/** A formula that adds up earlier rows of the same worksheet. */
function sumsRowsAbove(cell: Cell | undefined, sheet: string, row: number) {
  return !!(
    cell?.formula?.functions.some((name) => aggregates.includes(name)) &&
    cell.formula.references.some(
      (reference) =>
        !reference.name &&
        (!reference.sheet || reference.sheet === sheet) &&
        reference.range.end.row < row,
    )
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
  /** The column that counts what a row adds. */
  count?: number;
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
  const { headerRow, picked, names, count, lastRow, nextTable } = table;
  const leaveOut = new Set(table.leaveOut);
  const headings = picked.map(
    (col) => [col, label(sheet.cells.get(headerRow, col))] as const,
  );
  const repeatsHeadings = (cells: Cells) => {
    const said = headings.filter(([col]) => filled(cells.get(col)));
    return (
      said.length > 0 &&
      names.every((col) => said.some(([c]) => c === col)) &&
      said.every(
        ([col, heading]) => heading && label(cells.get(col)) === heading,
      )
    );
  };
  // What each column adds up to: since the last total, and in all.
  let sinceTotal = new Map<number, number>();
  const overall = new Map<number, number>();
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
    if (repeatsHeadings(cells)) {
      yield leave('repeated_headings');
      continue;
    }
    const named = names.filter((col) => filled(cells.get(col)));
    const labelled =
      named.length === 1 && totalLabel.test(label(cells.get(named[0])));
    // With no counted column a row called Total is a thing of that name.
    // A formula that adds up the rows above, and does: a subtotal, whatever
    // its row is called, unless the row is named in full like a thing.
    const subtotal =
      count !== undefined &&
      named.length < names.length &&
      sumsRowsAbove(cells.get(count), sheet.name, row);
    if (!named.length || ((labelled || subtotal) && count !== undefined)) {
      const says = count === undefined ? undefined : figure(cells.get(count));
      const sums = [sinceTotal, overall];
      // Anything else in the row that is not a sum of the rows above or
      // the word for one (a date, a buyer, a price of its own) makes it a
      // row of that name.
      const others = picked.filter(
        (col) => col !== count && col !== named[0] && filled(cells.get(col)),
      );
      const adds =
        says !== undefined &&
        sums.some(
          (sum) =>
            near(says, sum.get(count as number)) &&
            others.every((col) => {
              const cell = cells.get(col);
              const value = figure(cell);
              return value === undefined
                ? totalLabel.test(label(cell))
                : near(value, sum.get(col));
            }),
        );
      if (adds) {
        sinceTotal = new Map();
        yield leave('total');
        continue;
      }
      if (!named.length) {
        yield { row, cells, problem: { kind: 'unnamed' } };
        continue;
      }
      // Labelled a total, with nothing else that would make it a thing.
      if (labelled && !others.length) {
        if (!filled(cells.get(count as number))) {
          yield leave('total');
          continue;
        }
        if (says !== undefined) {
          yield {
            row,
            cells,
            problem: {
              kind: 'total',
              says,
              sum: sinceTotal.get(count as number) ?? 0,
            },
          };
          continue;
        }
      }
    }
    for (const col of picked) {
      const value = figure(cells.get(col));
      if (value !== undefined)
        for (const sums of [sinceTotal, overall])
          sums.set(col, (sums.get(col) ?? 0) + value);
    }
    yield { row, cells };
  }
}

/** Adjacent rows left out for the same reason, as one named range. */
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
    if (last?.reason === reason && previous === row - 1) {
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
