// The browser's side of a package workbook import: the mapping lives here
// between the proposal, the review and Apply, and the two ways a person gets
// past a row the import refuses are edits to it.

/** What `/api/shell/import/packages/review` answers. */
export interface PackageImportReview {
  fingerprint: string;
  runs: number;
  undo: 'none';
  repeat: 'same_person';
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
  /** The table the rows are refused in. */
  table?: string;
}

interface Table {
  key: string;
  sheet: string;
  headerRow: number;
  lastRow?: number;
  leaveOut?: number[];
}
export interface PackageMapping {
  version: 1;
  tables: Table[];
}

/**
 * The mapping with the refused table edited. The refusal says which table it
 * is: two tables side by side both lie over the row, and an edit to the wrong
 * one would leave out a row that was good.
 */
function change(
  mapping: PackageMapping,
  key: string | undefined,
  edit: (table: Table) => Table | undefined,
): PackageMapping | undefined {
  const at = mapping.tables.findIndex((table) => table.key === key);
  const next = at < 0 ? undefined : edit(mapping.tables[at]);
  return next
    ? { ...mapping, tables: mapping.tables.with(at, next) }
    : undefined;
}

/** The mapping with the refused table ending on the row above `row`. */
export function endTableAbove(
  mapping: PackageMapping,
  key: string | undefined,
  row: number,
): PackageMapping | undefined {
  // A table cannot end on its own headings.
  return change(mapping, key, (table) =>
    row - 1 > table.headerRow ? { ...table, lastRow: row - 1 } : undefined,
  );
}

/** The mapping with `row` of the refused table named as not data. */
export function leaveRowOut(
  mapping: PackageMapping,
  key: string | undefined,
  row: number,
): PackageMapping | undefined {
  return change(mapping, key, (table) =>
    row > table.headerRow
      ? {
          ...table,
          leaveOut: [...new Set([...(table.leaveOut ?? []), row])].sort(
            (a, b) => a - b,
          ),
        }
      : undefined,
  );
}
