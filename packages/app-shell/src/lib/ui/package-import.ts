// The browser's side of a package workbook import: the mapping lives here
// between the proposal, the review and Apply, and the two ways a person gets
// past a row the import refuses are edits to it.

/** What `/api/shell/import/packages/review` answers. */
export interface PackageImportReview {
  fingerprint: string;
  runs: number;
  undo: 'none';
  tables: {
    key: string;
    sheet: string;
    headerRow: number;
    rows: number;
    leftOut: { reason: string; from: number; to: number }[];
    total?: { heading: string; sum: number };
    steps: {
      key: string;
      description: string;
      runs: number;
      skipped: number;
    }[];
  }[];
}

export interface PackageImportRefusal {
  error: string;
  code: string;
  sheet?: string;
  rows?: number[];
}

interface Table {
  sheet: string;
  headerRow: number;
  lastRow?: number;
  leaveOut?: number[];
}
export interface PackageMapping {
  version: 1;
  tables: Table[];
}

/** The table of the worksheet that the row lies under, if any. */
function tableOver(
  mapping: PackageMapping,
  sheet: string | undefined,
  row: number,
): number {
  let found = -1;
  mapping.tables.forEach((table, at) => {
    if (
      (sheet === undefined || table.sheet === sheet) &&
      table.headerRow < row &&
      (found < 0 || table.headerRow > mapping.tables[found].headerRow)
    )
      found = at;
  });
  return found;
}

function change(
  mapping: PackageMapping,
  sheet: string | undefined,
  row: number,
  edit: (table: Table) => Table,
): PackageMapping | undefined {
  const at = tableOver(mapping, sheet, row);
  if (at < 0) return undefined;
  return {
    ...mapping,
    tables: mapping.tables.map((table, i) => (i === at ? edit(table) : table)),
  };
}

/** The mapping with the table over `row` ending on the row above it. */
export function endTableAbove(
  mapping: PackageMapping,
  sheet: string | undefined,
  row: number,
): PackageMapping | undefined {
  const at = tableOver(mapping, sheet, row);
  // A table cannot end on its own headings.
  if (at < 0 || row - 1 <= mapping.tables[at].headerRow) return undefined;
  return change(mapping, sheet, row, (table) => ({
    ...table,
    lastRow: row - 1,
  }));
}

/** The mapping with `row` named as a row that is not data. */
export function leaveRowOut(
  mapping: PackageMapping,
  sheet: string | undefined,
  row: number,
): PackageMapping | undefined {
  return change(mapping, sheet, row, (table) => ({
    ...table,
    leaveOut: [...new Set([...(table.leaveOut ?? []), row])].sort(
      (a, b) => a - b,
    ),
  }));
}
