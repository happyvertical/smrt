import {
  coerceCell,
  PLAN_VALUE_LIMITS,
  type PlanField,
} from '@happyvertical/smrt-spreadsheets/import';
import {
  type Cell,
  columnName,
  profileWorkbook,
  type Range,
  rangeAddress,
  type Workbook,
} from '@happyvertical/spreadsheets';
import { MAX_FIELDS, MAX_MODELS } from './definition.ts';

type ColumnKind = 'text' | 'integer' | 'number' | 'boolean' | 'date';

export interface WorkbookCatalogColumn {
  id: string;
  key: string;
  label: string;
  column: number;
  kind: ColumnKind;
  unique: boolean;
  complete: boolean;
  examples: string[];
  currencyFormat?: string;
  formulaCount: number;
  uncachedFormulaCount: number;
}

export interface WorkbookCatalogRegion {
  id: string;
  key: string;
  label: string;
  sheet: string;
  range: string;
  headerRow: number;
  rows: number;
  summaryRows?: number[];
  columns: WorkbookCatalogColumn[];
}

export interface WorkbookCatalogLink {
  fromRegion: string;
  fromColumn: string;
  toRegion: string;
  toColumn: string;
}

export interface WorkbookCatalogCaption {
  sheet: string;
  range: string;
}

export interface WorkbookCatalog {
  version: 1;
  regions: WorkbookCatalogRegion[];
  links: WorkbookCatalogLink[];
  captions?: WorkbookCatalogCaption[];
  receiptGroups: {
    region: string;
    receipt: string;
    groups: number;
    headerColumns: string[];
  }[];
}

export class WorkbookCatalogError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkbookCatalogError';
  }
}

type ColumnEvidence = {
  region: WorkbookCatalogRegion;
  column: WorkbookCatalogColumn;
  cells: (Cell | undefined)[];
  sourceRows: number[];
  maxReceiptGroupSize?: number;
};
const evidenceOf = new WeakMap<WorkbookCatalog, Map<string, ColumnEvidence>>();

export function catalogColumnCells(
  catalog: WorkbookCatalog,
  column: string,
): readonly (Cell | undefined)[] {
  const cells = evidenceOf.get(catalog)?.get(column)?.cells;
  if (!cells)
    throw new WorkbookCatalogError(
      'Rebuild the workbook catalog from its source before binding fields.',
    );
  return cells;
}

export function catalogColumnSourceRows(
  catalog: WorkbookCatalog,
  column: string,
): readonly number[] {
  const rows = evidenceOf.get(catalog)?.get(column)?.sourceRows;
  if (!rows)
    throw new WorkbookCatalogError(
      'Rebuild the workbook catalog from its source before binding fields.',
    );
  return rows;
}

const RESERVED_KEYS = new Set([
  ...Object.getOwnPropertyNames(Object.prototype),
  'prototype',
]);
export function allocateWorkbookKey(
  label: string,
  fallback: string,
  used: Set<string>,
): string {
  const readable = label
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const base =
    /^[a-z]/.test(readable) && !RESERVED_KEYS.has(readable)
      ? readable
      : fallback;
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? '' : `_${n}`;
    const key = `${base.slice(0, 63 - suffix.length)}${suffix}`;
    if (used.has(key) || RESERVED_KEYS.has(key)) continue;
    used.add(key);
    return key;
  }
}

function encloses(outer: Range, inner: Range): boolean {
  return (
    outer.start.row <= inner.start.row &&
    outer.end.row >= inner.end.row &&
    outer.start.col <= inner.start.col &&
    outer.end.col >= inner.end.col
  );
}

function overlapping(a: Range, b: Range): boolean {
  return (
    a.start.row <= b.end.row &&
    a.end.row >= b.start.row &&
    a.start.col <= b.end.col &&
    a.end.col >= b.start.col
  );
}

function occupied(cell: Cell | undefined): cell is Cell {
  return (
    !!cell &&
    (Boolean(cell.formula) ||
      cell.type === 'error' ||
      (cell.type !== 'empty' &&
        cell.value != null &&
        (typeof cell.value !== 'string' || cell.value.trim().length > 0)))
  );
}

/** Keep long digit strings and padded numeric identifiers in their source spelling. */
export function workbookIdentifierDigits(cell: Cell | undefined): boolean {
  if (!cell || !['text', 'number'].includes(cell.type)) return false;
  const text =
    cell.type === 'text'
      ? String(cell.value).trim()
      : (cell.originalText ?? String(cell.value));
  return (
    /^[+-]?\d{16,}$/.test(text) ||
    /^[+-]?0\d/.test(text) ||
    (typeof cell.value === 'number' &&
      Number.isInteger(cell.value) &&
      Math.abs(cell.value) >= 1e15)
  );
}

function columnKind(cells: (Cell | undefined)[]): ColumnKind {
  const types = new Set(
    cells
      .filter(occupied)
      .filter((cell) => cell.value != null)
      .map((cell) => cell.type),
  );
  if (types.size !== 1) return 'text';
  if (types.has('number') && !cells.some(workbookIdentifierDigits))
    return cells.every(
      (cell) => cell?.value == null || Number.isSafeInteger(cell.value),
    )
      ? 'integer'
      : 'number';
  if (types.has('boolean')) return 'boolean';
  if (types.has('date')) return 'date';
  return 'text';
}

function catalogValue(cell: Cell | undefined, type: ColumnKind) {
  const field: PlanField = { key: 'source', label: 'Source', type };
  const value = coerceCell(cell, field);
  return value.ok ? value.value : null;
}

/** Saved text uses the same coercion as relationship evidence, including source spelling. */
export function catalogColumnText(catalog: WorkbookCatalog, column: string) {
  return evidenceOf
    .get(catalog)
    ?.get(column)
    ?.cells.map((cell) => catalogValue(cell, 'text'));
}

export function catalogLargestReceiptGroup(
  catalog: WorkbookCatalog,
  receipt: string,
) {
  return evidenceOf.get(catalog)?.get(receipt)?.maxReceiptGroupSize;
}

function labelOf(value: string, fallback: string): string {
  return (value.trim() || fallback).slice(0, PLAN_VALUE_LIMITS.maxLabel);
}

const MAX_CATALOG_SIZE = 120_000;
const MAX_EVIDENCE_WORK = 2_000_000;
const MAX_LINKS = 1_200;

/** All-row evidence stays in process. Only the bounded catalog is sent to the designer. */
export function buildWorkbookCatalog(
  book: Workbook,
  maxCells: number,
  options: { excludeSummaryRows?: boolean } = {},
): WorkbookCatalog {
  let profile: ReturnType<typeof profileWorkbook>;
  try {
    profile = profileWorkbook(book, { maxCells, sampleSize: 2 });
  } catch {
    throw new WorkbookCatalogError(
      'This workbook is too complex to plan safely. Split it into smaller workbooks.',
    );
  }
  const catalog: WorkbookCatalog = {
    version: 1,
    regions: [],
    links: [],
    receiptGroups: [],
  };
  const evidence = new Map<string, ColumnEvidence>();
  const keys = new Set<string>();
  const sheets = new Map(book.sheets.map((sheet) => [sheet.name, sheet]));
  let work = 0;
  const charge = (units: number) => {
    work += units;
    if (work > MAX_EVIDENCE_WORK)
      throw new WorkbookCatalogError(
        'The workbook has too many possible source relationships to verify at once. Split it into smaller workbooks.',
      );
  };
  for (const { name, regions } of profile.sheets) {
    const sheet = sheets.get(name);
    if (!sheet) continue;
    const boxes = sheet.tables
      .filter((table) => table.headerRow)
      .map((table) => ({
        box: table.range,
        label: table.name,
        hasHeader: true,
        explicit: true,
        summaryRows: table.totalsRow ? [table.range.end.row] : [],
      }));
    for (const [index, region] of regions.entries()) {
      charge(boxes.length + regions.length);
      if (
        boxes.some(
          ({ box, explicit }) => explicit && encloses(box, region.range),
        )
      )
        continue;
      // A disconnected cell island entirely inside a table belongs to that table.
      if (
        regions.some(
          (outer, other) =>
            other !== index &&
            encloses(outer.range, region.range) &&
            (!encloses(region.range, outer.range) || other < index),
        )
      )
        continue;
      boxes.push({
        box: region.range,
        label: name,
        hasHeader: region.headerRowCandidates[0] === region.range.start.row,
        explicit: false,
        summaryRows: region.totalsRows,
      });
    }
    for (const [
      index,
      { box, label: sourceLabel, hasHeader, explicit, summaryRows },
    ] of boxes.entries()) {
      charge(
        boxes.length +
          (box.end.row - box.start.row + 1) * (box.end.col - box.start.col + 1),
      );
      if (boxes.slice(0, index).some((other) => overlapping(box, other.box)))
        throw new WorkbookCatalogError(
          `Source regions on “${name}” overlap. Separate the tables before importing.`,
        );
      if (!hasHeader) {
        const { row, col } = box.start;
        // A detached caption is a plain-text island above all table data, with
        // a blank row in between. Every other source box is checked normally.
        if (
          !explicit &&
          row === box.end.row &&
          col === box.end.col &&
          boxes.every(
            (other) => other.box === box || other.box.start.row > row + 1,
          ) &&
          boxes.some(
            (other) =>
              other.hasHeader &&
              other.box.end.row > other.box.start.row &&
              col <= other.box.end.col,
          )
        ) {
          const cell = sheet.cells.get(row, col);
          if (cell?.type === 'text' && !cell.formula && occupied(cell)) {
            catalog.captions ??= [];
            catalog.captions.push({
              sheet: name,
              range: rangeAddress(box),
            });
            continue;
          }
        }
        throw new WorkbookCatalogError(
          `The source at “${name}” ${rangeAddress(box)} needs a clear first row of column headings.`,
        );
      }
      if (
        catalog.regions.length >= MAX_MODELS ||
        box.end.col - box.start.col + 1 > MAX_FIELDS - 2
      )
        throw new WorkbookCatalogError(
          'The workbook has too many source tables or fields for this app.',
        );
      const regionNumber = catalog.regions.length + 1;
      const label = labelOf(sourceLabel, `Table ${regionNumber}`);
      const region: WorkbookCatalogRegion = {
        id: `r${regionNumber}`,
        key: allocateWorkbookKey(label, `table_${regionNumber}`, keys),
        label,
        sheet: name,
        range: rangeAddress(box),
        headerRow: box.start.row,
        rows: 0,
        columns: [],
        ...(summaryRows.length ? { summaryRows } : {}),
      };
      const columnKeys = new Set<string>();
      const rowCells: (Cell | undefined)[][] = [];
      const sourceRows: number[] = [];
      const excluded = new Set(options.excludeSummaryRows ? summaryRows : []);
      for (let row = box.start.row + 1; row <= box.end.row; row++) {
        if (excluded.has(row)) continue;
        const cells = Array.from(
          { length: box.end.col - box.start.col + 1 },
          (_, i) => sheet.cells.get(row, box.start.col + i),
        );
        if (cells.some(occupied)) {
          rowCells.push(cells);
          sourceRows.push(row);
        }
      }
      region.rows = rowCells.length;
      for (let col = box.start.col; col <= box.end.col; col++) {
        const cells = rowCells.map((row) => row[col - box.start.col]);
        const heading = sheet.cells.get(box.start.row, col);
        if (!occupied(heading) && !cells.some(occupied)) continue;
        if (heading?.formula || heading?.type === 'error')
          throw new WorkbookCatalogError(
            `The heading at “${name}” ${columnName(col)}${box.start.row} needs a saved plain label.`,
          );
        const fallback = `Column ${columnName(col)}`;
        const label = labelOf(String(heading?.value ?? ''), fallback);
        const kind = columnKind(cells);
        const values = cells.map((cell) => catalogValue(cell, kind));
        const complete =
          values.length > 0 &&
          values.every((value) => value !== null && value !== '');
        const formulaCount = cells.filter((cell) => cell?.formula).length;
        const uncachedFormulaCount = cells.filter(
          (cell) =>
            cell?.formula && (cell.value == null || cell.type === 'empty'),
        ).length;
        const formats = new Set(
          cells.flatMap((cell) =>
            cell?.formatKind === 'currency' && cell.numberFormat
              ? [cell.numberFormat.slice(0, 96)]
              : [],
          ),
        );
        const column = {
          id: `${region.id}c${region.columns.length + 1}`,
          key: allocateWorkbookKey(
            label,
            `column_${columnName(col).toLowerCase()}`,
            columnKeys,
          ),
          label,
          column: col,
          kind,
          unique: complete && new Set(values).size === values.length,
          complete,
          examples: [
            ...new Set(
              values
                .filter((value) => value != null && value !== '')
                .map((value) => String(value).slice(0, 64)),
            ),
          ].slice(0, 2),
          formulaCount,
          uncachedFormulaCount,
          ...(formats.size === 1 ? { currencyFormat: [...formats][0] } : {}),
        };
        region.columns.push(column);
        evidence.set(column.id, { region, column, cells, sourceRows });
      }
      if (region.columns.length) catalog.regions.push(region);
    }
  }
  if (!catalog.regions.length)
    throw new WorkbookCatalogError(
      'The workbook needs a source table with column headings.',
    );

  const complete = [...evidence.values()].filter(
    ({ column }) => column.complete && !column.uncachedFormulaCount,
  );
  const keysIn = new Map(
    complete.map(({ column, cells }) => [
      column.id,
      new Set(cells.map((cell) => catalogValue(cell, 'text'))),
    ]),
  );
  for (const candidate of complete) {
    const { region, column, cells } = candidate;
    if (!['text', 'integer'].includes(column.kind)) continue;
    const key = keysIn.get(column.id);
    if (!key) continue;
    if (column.unique && key.size === region.rows) {
      for (const source of complete) {
        charge(1);
        if (source.region === region) continue;
        const from = keysIn.get(source.column.id);
        if (!from || from.size > key.size) continue;
        charge(from.size);
        if ([...from].every((value) => key.has(value))) {
          if (catalog.links.length >= MAX_LINKS)
            throw new WorkbookCatalogError(
              'The workbook has too many exact relationship candidates to design at once. Split it into smaller workbooks.',
            );
          catalog.links.push({
            fromRegion: source.region.id,
            fromColumn: source.column.id,
            toRegion: region.id,
            toColumn: column.id,
          });
        }
      }
    } else if (key.size < region.rows) {
      const groups = new Map<unknown, number>();
      let maxReceiptGroupSize = 0;
      const receiptKeys = cells.map((cell) => {
        const key = catalogValue(cell, column.kind);
        const size = (groups.get(key) ?? 0) + 1;
        groups.set(key, size);
        maxReceiptGroupSize = Math.max(maxReceiptGroupSize, size);
        return key;
      });
      candidate.maxReceiptGroupSize = maxReceiptGroupSize;
      // Compare saved typed values and their source spelling, including blanks.
      const headerColumns = region.columns
        .filter((candidate) => {
          const values = evidence.get(candidate.id)?.cells;
          if (!values || candidate.uncachedFormulaCount) return false;
          charge(values.length);
          const byReceipt = new Map<unknown, unknown>();
          return values.every((value, index) => {
            const id = receiptKeys[index];
            const spelling = catalogValue(value, 'text');
            if (byReceipt.has(id)) return byReceipt.get(id) === spelling;
            byReceipt.set(id, spelling);
            return true;
          });
        })
        .map((candidate) => candidate.id);
      catalog.receiptGroups.push({
        region: region.id,
        receipt: column.id,
        groups: key.size,
        headerColumns,
      });
    }
  }
  if (JSON.stringify(catalog).length > MAX_CATALOG_SIZE)
    throw new WorkbookCatalogError(
      'The workbook has too much structure to design at once. Split it into smaller workbooks.',
    );
  evidenceOf.set(catalog, evidence);
  return catalog;
}
