import { createHash } from 'node:crypto';
import type { ImportPlan } from '@happyvertical/smrt-spreadsheets/import';
import {
  range,
  rangeAddress,
  type Workbook,
} from '@happyvertical/spreadsheets';

export interface WorkbookSourcePrefix {
  endRow: number;
  digest: string;
}
export type WorkbookSourcePrefixes = Record<string, WorkbookSourcePrefix>;

/** Hash source coordinates and exact typed values, cached formulas and formats. */
export function workbookRefreshPrefix(
  plan: ImportPlan,
  book: Workbook,
): WorkbookSourcePrefixes {
  return Object.fromEntries(
    plan.tables.map(({ key, source }) => {
      const sheet = book.sheets.find((item) => item.name === source.sheet);
      if (!sheet) throw new Error('A saved workbook sheet is missing.');
      const { start, end } = range(source.range);
      const hash = createHash('sha256').update(
        JSON.stringify([1, source.sheet, source.headerRow, start, end]),
      );
      for (const [row, cells] of sheet.cells.rows()) {
        if (row < start.row || row > end.row) continue;
        for (const [col, cell] of cells) {
          if (col < start.col || col > end.col) continue;
          hash.update(
            JSON.stringify([
              row,
              col,
              cell.type,
              cell.value ?? null,
              cell.formula ?? null,
              cell.numberFormat ?? null,
            ]),
          );
        }
      }
      return [key, { endRow: end.row, digest: hash.digest('hex') }];
    }),
  );
}

export function withWorkbookRefreshEnds(
  plan: ImportPlan,
  prefixes: WorkbookSourcePrefixes,
): ImportPlan {
  return {
    ...plan,
    tables: plan.tables.map((table) => {
      const { start, end } = range(table.source.range);
      const row = prefixes[table.key]?.endRow;
      if (!Number.isSafeInteger(row) || row < end.row)
        throw new Error('The saved workbook source range is invalid.');
      return {
        ...table,
        source: {
          ...table.source,
          range: rangeAddress({ start, end: { row, col: end.col } }),
        },
      };
    }),
  };
}
