# smrt-ui/data: DataTable footers and summaries

Module notes for `DataTable` (`src/components/data/`, `./data`). Package
orientation is in [../AGENTS.md](../AGENTS.md).

The theme sets cell block padding and the minimum body row height for regular
tables. Virtualized tables retain fixed-height rows in CSS pixels. Their
`virtualization.rowHeight` sizes the rendered rows and the scroll spacers, so
callers must choose a height that accommodates their cell content.

## Row headers

Set `rowHeader: true` on the `DataTableColumn` that names a row. Its body cells
render as `<th scope="row">` (with `role="rowheader"` in the phone card layout),
keep the `smrt-data-table__cell` class and `data-smrt-part="cell"`, and look
like the other cells. Selectors for that column must not assume `td`. Loading,
empty, structural and footer rows are unchanged: structural rows keep their own
label header.

## Footer rows

Three ways to put rows under the data, all outside the selectable,
virtualized body:

| Prop | Renders | Use for |
|---|---|---|
| `footer` (snippet, receives `{ rows }`) | one full-width `<tfoot>` cell | free content (a note, a link) |
| `structuralRows` (`kind: 'footer'`) | a `<tfoot>` row with per-column `values`, a `<th scope="row">` label | report rows you computed yourself |
| `summaries` | one `<tfoot>` row computed per column | counts, sums and averages |

`summary`, `subtotal` and `aggregate` structural rows render in a separate
body after the data instead.

## Column summaries (`summaries`, #3718)

`summaries: Record<columnId, 'count' | 'sum' | 'avg' | ((rows) => string)>`
renders one `footer` structural row (after any of yours), labelled
`summaryLabel` (default "Total", `ui.data_table.total`). Columns without an
entry get an empty cell.

- **Scope**: every filtered row, across pages; under manual pagination, only
  the rows given. A partial set is the caller's problem: pass a function
  summary (`() => formatted`) with a server total instead of `sum`.
- **Exact money**: integer input never leaves integers, so minor units are
  summed in minor units; a sum past `Number.MAX_SAFE_INTEGER` is an empty
  cell, never a rounded one. Format in the column's
  `summaryFormat(value, { kind, columnId, locale })` (money: divide by the
  currency's minor digits there); the default is `Intl.NumberFormat` in the
  table's locale. Numeric strings count; other values are skipped; `count`
  counts rows.
- **Alignment**: a `sum` / `avg` column without an explicit `align` is
  right-aligned (header, cells and footer).
- The arithmetic is the pure `DataTableSummaries.ts`
  (`buildDataTableSummaryRow`, `sumDataTableColumn`,
  `averageDataTableColumn`, `summarizeDataTableColumn`,
  `formatDataTableSummary`, `isNumericSummary`), exported from `./data` and
  Node-tested in `__tests__/DataTableSummaries.test.ts`; the rendered footer,
  alignment and axe are in `__tests__/DataTable.test.ts`.
