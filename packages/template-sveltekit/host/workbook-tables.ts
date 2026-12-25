import type {
  Cell,
  CellType,
  RegionProfile,
  Sheet,
} from '@happyvertical/spreadsheets';

/** Why a row of the chosen worksheet is not imported. */
export type WorkbookLeftOutReason =
  | 'heading'
  | 'repeated_headings'
  | 'total'
  | 'note'
  | 'other_table'
  | 'after_last_row'
  | 'skipped_product'
  | 'already_imported';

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
type Row = { row: number; cells: Cells };

/** A cell that only has formatting, spaces or a formula showing nothing is blank. */
export function filled(cell: Cell | undefined): cell is Cell {
  if (!cell) return false;
  const { value, formula, type } = cell;
  if (type === 'error') return true;
  if (value === null || value === undefined) return !!formula;
  return typeof value !== 'string' || value.trim() !== '';
}

const isText = (cell: Cell | undefined) =>
  filled(cell) && typeof cell.value === 'string' && !cell.formula;
const isFigure = (cell: Cell | undefined) =>
  filled(cell) &&
  ((typeof cell.value === 'number' && Number.isFinite(cell.value)) ||
    cell.value instanceof Date);
/** A count typed as text. The row holding it is data that cannot be read. */
const isTextFigure = (cell: Cell | undefined) =>
  isText(cell) && /^[-+]?\d[\d.,\s]*$/.test(String(cell?.value).trim());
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

interface Table {
  headerRow: number;
  start: number;
  end: number;
  /** The columns a row is read from. */
  picked: readonly number[];
  /** Columns that name the product or count it, the first one counting. */
  keys: readonly number[];
  /** Columns that hold figures in a data row of this table. */
  measures: readonly number[];
  totalsRows?: readonly number[];
  /** The person's own end of the table: nothing before it is another table. */
  lastRow?: number;
}

/**
 * Read a table row by row past blank rows. A blank row, formatted or not, does
 * not end the table; a table with its own headings does.
 */
export function* tableRows(
  sheet: Sheet,
  table: Table,
): Generator<Row & { leftOut?: WorkbookLeftOutReason }> {
  const { headerRow, start, end, picked, keys, measures, lastRow } = table;
  const inside = (cells: Cells) =>
    [...cells].filter(
      ([col, cell]) => col >= start && col <= end && filled(cell),
    );
  const headings = new Map<number, Cell>();
  for (const col of picked) {
    const cell = sheet.cells.get(headerRow, col);
    if (cell) headings.set(col, cell);
  }
  const repeatsHeadings = (cells: Cells) =>
    headings.size > 0 &&
    [...headings].every(
      ([col, cell]) => label(cell) && label(cells.get(col)) === label(cell),
    );

  const blocks: { rows: Row[]; touching: boolean }[] = [];
  let previous = headerRow;
  const elsewhere: Row[] = [];
  for (const [row, cells] of sheet.cells.rows()) {
    if (row <= headerRow) continue;
    if (!inside(cells).length) {
      if ([...cells.values()].some(filled)) elsewhere.push({ row, cells });
      continue;
    }
    const block = blocks.at(-1);
    if (block && previous === row - 1) block.rows.push({ row, cells });
    else
      blocks.push({ rows: [{ row, cells }], touching: row === headerRow + 1 });
    previous = row;
  }

  // Below another table, until this one goes on. A block of notes has no figures.
  let separate: false | 'notes' | 'table' = false;
  let above: Cells | undefined;
  // Running sums of each column.
  let sinceTotal = new Map<number, number>();
  const overall = new Map<number, number>();
  const near = (col: number, value: number) =>
    [sinceTotal, overall].some((sums) => {
      const sum = sums.get(col) ?? 0;
      return Math.abs(value - sum) <= 1e-6 * Math.max(1, Math.abs(sum));
    });
  const isTotal = ({ row, cells }: Row) => {
    if (table.totalsRows?.includes(row)) return true;
    const count = cells.get(measures[0]);
    if (
      picked.some((col) => sumsRowsAbove(cells.get(col), sheet.name, row)) &&
      (!filled(count) || sumsRowsAbove(count, sheet.name, row))
    )
      return true;
    const texts = inside(cells).filter(([, cell]) => isText(cell));
    const alone = texts.length === 1 && totalLabel.test(label(texts[0][1]));
    if (alone && (!filled(count) || texts[0][0] === measures[0])) return true;
    // A total can repeat the unit or the place of the row above. Anything else
    // in the row, such as a date or a price, makes it a product of that name.
    const named = keys.find(
      (col) => col !== measures[0] && totalLabel.test(label(cells.get(col))),
    );
    const repeats =
      named !== undefined &&
      inside(cells).every(
        ([col, cell]) =>
          col === named ||
          col === measures[0] ||
          (isText(cell) && label(cell) === label(above?.get(col))),
      );
    if (
      !filled(count) ||
      typeof count.value !== 'number' ||
      !near(measures[0], count.value)
    )
      return false;
    // A date, or a price that does not add up the rows above, makes it a row of
    // its own, such as the sale of a product with this name.
    return (
      repeats ||
      (alone &&
        !inside(cells).some(
          ([col, cell]) =>
            isFigure(cell) &&
            !sumsRowsAbove(cell, sheet.name, row) &&
            (cell.value instanceof Date || !near(col, Number(cell.value))),
        ))
    );
  };

  const results: (Row & { leftOut?: WorkbookLeftOutReason })[] = [];
  for (const { rows, touching } of blocks) {
    let judged = touching || lastRow !== undefined;
    let note = false;
    for (const [index, entry] of rows.entries()) {
      const { row, cells } = entry;
      const leave = (leftOut: WorkbookLeftOutReason) =>
        results.push({ ...entry, leftOut });
      if (lastRow !== undefined && row > lastRow) {
        leave('after_last_row');
        continue;
      }
      if (repeatsHeadings(cells)) {
        separate = false;
        judged = true;
        leave('repeated_headings');
        continue;
      }
      if (!judged) {
        judged = true;
        const rest = rows.slice(index);
        const content = inside(cells).map(([, cell]) => cell);
        const textCount = (other: Cells) =>
          measures.some((col) => isTextFigure(other.get(col)));
        const figures = rest.some(
          (other) =>
            textCount(other.cells) ||
            inside(other.cells).some(([, cell]) => isFigure(cell)),
        );
        const ownHeadings =
          !textCount(cells) &&
          rest.length > 1 &&
          content.filter(isText).length > 1 &&
          !content.some(isFigure) &&
          (measures.some((col) => isText(cells.get(col))) ||
            !rest.some((other) =>
              measures.some((col) => isFigure(other.cells.get(col))),
            ));
        if (ownHeadings && separate !== 'table')
          separate = figures ? 'table' : 'notes';
        note = !figures;
      }
      // A named row with a count below notes belongs to this table again.
      const amount = cells.get(measures[0]);
      if (
        separate === 'notes' &&
        (isFigure(amount) || isTextFigure(amount)) &&
        keys.some((col) => col !== measures[0] && filled(cells.get(col)))
      )
        separate = false;
      if (separate) {
        leave('other_table');
        continue;
      }
      if (isTotal(entry)) {
        sinceTotal = new Map();
        leave('total');
        continue;
      }
      const read = picked.flatMap((col) => {
        const cell = cells.get(col);
        return filled(cell) ? [{ col, cell }] : [];
      });
      if (note || !read.length) {
        leave('note');
        continue;
      }
      if (!keys.some((col) => filled(cells.get(col)))) {
        if (read.every(({ cell }) => cell.formula)) {
          leave('note');
          continue;
        }
        if (read.length === 1) {
          leave('heading');
          continue;
        }
      }
      if (
        read.length === 1 &&
        isText(read[0].cell) &&
        !measures.includes(read[0].col) &&
        !inside(cells).some(([, cell]) => isFigure(cell))
      ) {
        leave('heading');
        continue;
      }
      for (const [col, { value }] of cells)
        if (typeof value === 'number' && Number.isFinite(value))
          for (const sums of [sinceTotal, overall])
            sums.set(col, (sums.get(col) ?? 0) + value);
      above = cells;
      results.push(entry);
    }
  }
  for (const entry of elsewhere)
    results.push({
      ...entry,
      leftOut:
        lastRow !== undefined && entry.row > lastRow
          ? 'after_last_row'
          : 'other_table',
    });
  yield* results.sort((a, b) => a.row - b.row);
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

const cellTypes = (): Record<CellType, number> => ({
  text: 0,
  number: 0,
  boolean: 0,
  date: 0,
  error: 0,
  empty: 0,
});

/** Columns that mostly hold figures under these headings. */
export function figureColumns(region: Pick<RegionProfile, 'columns'>) {
  return region.columns
    .filter(({ typeCounts: { number, date, text } }) => number + date > text)
    .map(({ column }) => column);
}

/**
 * The profiler ends a table at its first blank row. Put the rows below it back
 * with their headings, and offer only rows that can be headings.
 */
export function joinWorkbookTables(
  sheet: Sheet,
  regions: readonly RegionProfile[],
): { tables: RegionProfile[]; joined: Map<string, string> } {
  const joined = new Map<string, string>();
  const tables: RegionProfile[] = [];
  const cellsOf = (row: number, { range }: RegionProfile) => {
    const cells: (Cell | undefined)[] = [];
    for (let col = range.start.col; col <= range.end.col; col++)
      cells.push(sheet.cells.get(row, col));
    return cells.filter(filled);
  };
  const allText = (row: number, region: RegionProfile) =>
    cellsOf(row, region).every(isText);
  for (const region of [...regions].sort(
    (a, b) => a.range.start.row - b.range.start.row,
  )) {
    if (joined.has(region.id)) continue;
    const { range } = region;
    const candidates = region.headerRowCandidates.filter(
      (row, index, [first]) =>
        index === 0 || !allText(first, region) || allText(row, region),
    );
    // Headings with nothing right below them: the data starts after a gap.
    const last = cellsOf(range.end.row, region);
    const width = range.end.col - range.start.col + 1;
    const below = regions
      .filter(
        (other) =>
          other.range.start.row > range.end.row &&
          other.range.end.col >= range.start.col &&
          other.range.start.col <= range.end.col,
      )
      .map((other) => other.range.start.row);
    const loose =
      last.length > 1 &&
      last.length >= Math.ceil(width * 0.6) &&
      below.length > 0 &&
      !candidates.includes(range.end.row) &&
      Array.from(
        { length: range.end.row - range.start.row + 1 },
        (_, index) => range.start.row + index,
      ).every((row) => allText(row, region)) &&
      cellsOf(Math.min(...below), region).some(isFigure);
    if (loose) candidates.push(range.end.row);
    if (!candidates.length) {
      tables.push(region);
      continue;
    }
    const headerRow = candidates[0];
    const columns = region.columns.map(({ column }) => column);
    const figures = loose ? columns : figureColumns(region);
    const data: Row[] = [];
    for (const entry of tableRows(sheet, {
      headerRow,
      start: range.start.col,
      end: range.end.col,
      picked: columns,
      keys: columns,
      measures: figures,
      totalsRows: region.totalsRows,
    }))
      if (!entry.leftOut) data.push(entry);
    const end = Math.max(range.end.row, data.at(-1)?.row ?? 0);
    if (end === range.end.row && !loose) {
      tables.push({ ...region, headerRowCandidates: candidates });
      continue;
    }
    const rows = new Set(data.map(({ row }) => row));
    for (const other of regions)
      if (
        other.id !== region.id &&
        other.range.start.row > range.end.row &&
        other.range.start.col >= range.start.col &&
        other.range.end.col <= range.end.col &&
        [...rows].some(
          (row) => row >= other.range.start.row && row <= other.range.end.row,
        )
      )
        joined.set(other.id, region.id);
    tables.push({
      ...region,
      range: { start: range.start, end: { ...range.end, row: end } },
      headerRowCandidates: candidates,
      columns: region.columns.map((column) => {
        const typeCounts = cellTypes();
        const samples = new Set<Cell['value']>();
        for (const { cells } of data) {
          const cell = cells.get(column.column);
          typeCounts[filled(cell) ? cell.type : 'empty']++;
          if (filled(cell) && samples.size < 3) samples.add(cell.value);
        }
        return {
          ...column,
          header: String(
            sheet.cells.get(headerRow, column.column)?.value ?? '',
          ),
          typeCounts,
          samples: [...samples],
        };
      }),
    });
  }
  return { tables, joined };
}
