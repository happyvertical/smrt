import { createHash } from 'node:crypto';
import type { DatabaseInterface } from '@happyvertical/sql';
import {
  LOAD_LIMITS,
  quote,
  type Row,
  replayId,
  same,
  stored,
} from './data-migrations.ts';
import {
  type AppDefinition,
  coerceValue,
  snake,
  tableFor,
} from './definition.ts';
import { AppError } from './errors.ts';
import {
  WORKBOOK_LOOKUP,
  WORKBOOK_RECEIPT,
  WORKBOOK_ROW,
  WORKBOOK_SOURCE_DIGEST,
  WORKBOOK_SOURCE_SHEET,
} from './import-bookkeeping.ts';
import { canonical } from './publish.ts';
import {
  finalizeStoredSale,
  MAX_SALE_LINES,
  withoutRefreshDeleteGuards,
} from './sale-posting.ts';
import type { WorkbookSourcePrefixes } from './workbook-refresh-source.ts';

const sha = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const col = (key: string) => quote(snake(key));
const incompatible = () =>
  new AppError(
    'The workbook refresh does not match the approved sales and source.',
  );

export interface WorkbookSalesAppend {
  sourceId: string;
  sourceDigest: string;
  etlFingerprint: string;
  targetSignature: string;
  sourcePrefixes: WorkbookSourcePrefixes;
  previousLinks: string;
  sales: Row[];
  items: Row[];
  revenue: number;
}

export function salesTargetSignature(def: AppDefinition) {
  const binding = def.salePosting;
  if (!binding) throw incompatible();
  const { sale, line, stock } = binding;
  return createHash('sha256')
    .update(
      canonical([
        binding,
        def.models[sale.model]?.fields,
        def.models[line.model]?.fields,
        def.models[stock.model]?.fields[WORKBOOK_LOOKUP],
      ]),
    )
    .digest('hex');
}

export function workbookCoordinate(row: Row): string {
  if (
    typeof row[WORKBOOK_SOURCE_SHEET] !== 'string' ||
    !row[WORKBOOK_SOURCE_SHEET] ||
    !Number.isSafeInteger(row[WORKBOOK_ROW]) ||
    Number(row[WORKBOOK_ROW]) < 1
  )
    throw incompatible();
  return JSON.stringify([row[WORKBOOK_SOURCE_SHEET], row[WORKBOOK_ROW]]);
}

export function workbookLinksDigest(links: [string, string][]): string {
  return createHash('sha256').update(canonical(links.sort())).digest('hex');
}

export function assertWorkbookSalesAppend(
  def: AppDefinition,
  input: WorkbookSalesAppend,
) {
  const binding = def.salePosting;
  if (
    !binding ||
    !uuid.test(input.sourceId) ||
    !sha.test(input.sourceDigest) ||
    !sha.test(input.etlFingerprint) ||
    !sha.test(input.previousLinks) ||
    salesTargetSignature(def) !== input.targetSignature ||
    !Array.isArray(input.sales) ||
    !Array.isArray(input.items) ||
    !input.sales.length ||
    !input.items.length ||
    input.sales.length + input.items.length > LOAD_LIMITS.rows ||
    Buffer.byteLength(JSON.stringify(input)) > LOAD_LIMITS.bytes ||
    !Number.isSafeInteger(input.revenue) ||
    input.revenue < 0 ||
    !input.sourcePrefixes ||
    !Object.keys(input.sourcePrefixes).length ||
    Object.values(input.sourcePrefixes).some(
      (prefix) =>
        !Number.isSafeInteger(prefix?.endRow) ||
        prefix.endRow < 1 ||
        !sha.test(prefix.digest),
    )
  )
    throw incompatible();
  return binding;
}

function lineage(row: Row, sourceId: string, model: string) {
  const coord = workbookCoordinate(row);
  if (
    row[WORKBOOK_SOURCE_DIGEST] !== sourceId ||
    row[WORKBOOK_LOOKUP] !== JSON.stringify([sourceId, ...JSON.parse(coord)]) ||
    (row[WORKBOOK_RECEIPT] != null && typeof row[WORKBOOK_RECEIPT] !== 'string')
  )
    throw incompatible();
  return {
    key: row[WORKBOOK_LOOKUP] as string,
    id: replayId(sourceId + model, coord),
  };
}

function databaseRow(def: AppDefinition, model: string, input: Row): Row {
  const fields = def.models[model].fields;
  return Object.fromEntries(
    Object.entries(input).map(([key, value]) => {
      if (!Object.hasOwn(fields, key) || fields[key].calculated)
        throw incompatible();
      const typed = coerceValue(fields[key], value);
      if (!typed.ok) throw incompatible();
      return [snake(key), stored(typed.value)];
    }),
  );
}

async function insertAndRead(
  db: DatabaseInterface,
  table: string,
  id: string,
  data: Row,
) {
  const now = new Date().toISOString();
  const row = {
    ...data,
    id,
    slug: id,
    context: '',
    created_at: now,
    updated_at: now,
  };
  const keys = Object.keys(row);
  await db.query(
    `INSERT INTO ${quote(table)} (${keys.map(quote).join(',')}) VALUES (${keys.map(() => '?').join(',')})`,
    Object.values(row),
  );
  const { rows } = await db.query(
    `SELECT * FROM ${quote(table)} WHERE id = ?`,
    [id],
  );
  if (
    rows.length !== 1 ||
    Object.entries(data).some(
      ([column, value]) => !same(rows[0][column], value),
    )
  )
    throw incompatible();
}

/** Only called on the isolated worker's boot transaction, including publication rehearsal. */
export async function runWorkbookSalesAppend(
  db: DatabaseInterface,
  def: AppDefinition,
  input: WorkbookSalesAppend,
  up: boolean,
) {
  const binding = assertWorkbookSalesAppend(def, input);
  const { sale, line, stock } = binding;
  const saleTable = tableFor(sale.model, def.models[sale.model]);
  const lineTable = tableFor(line.model, def.models[line.model]);
  const stockTable = tableFor(stock.model, def.models[stock.model]);
  const sales = new Map<
    string,
    {
      id: string;
      row: Row;
      gross: number;
      actual: number;
      count: number;
      quantities: Map<string, number>;
    }
  >();
  const saleIds = new Set<string>();
  for (const row of input.sales) {
    const { key, id } = lineage(row, input.sourceId, sale.model);
    const gross = row[sale.gross];
    if (
      saleIds.has(id) ||
      typeof gross !== 'number' ||
      !Number.isSafeInteger(gross) ||
      gross < 0 ||
      row[sale.request] != null
    )
      throw incompatible();
    sales.set(key, {
      id,
      row,
      gross,
      actual: 0,
      count: 0,
      quantities: new Map(),
    });
    saleIds.add(id);
  }

  const prior = await db.query(
    `SELECT i.${col(WORKBOOK_SOURCE_SHEET)} AS sheet, i.${col(WORKBOOK_ROW)} AS row,
      s.${col(WORKBOOK_SOURCE_SHEET)} AS "saleSheet", s.${col(WORKBOOK_ROW)} AS "saleRow"
      FROM ${quote(lineTable)} i JOIN ${quote(saleTable)} s ON s.id = i.${col(line.sale)}
      WHERE i.${col(WORKBOOK_SOURCE_DIGEST)} IN (?, ?)
        AND s.${col(WORKBOOK_SOURCE_DIGEST)} IN (?, ?) AND s.${col(sale.gross)} IS NOT NULL
      LIMIT ?`,
    [
      input.sourceDigest,
      input.sourceId,
      input.sourceDigest,
      input.sourceId,
      LOAD_LIMITS.rows + 1,
    ],
  );

  const products = new Map<string, string>();
  const itemIds = new Set<string>();
  const items: { id: string; data: Row; group: string }[] = [];
  for (const row of input.items) {
    const { id } = lineage(row, input.sourceId, line.model);
    const parent = sales.get(String(row[line.sale]));
    const product = row[line.product];
    const quantity = row[line.quantity];
    const price = row[line.unitPrice];
    if (
      !parent ||
      itemIds.has(id) ||
      typeof product !== 'string' ||
      typeof quantity !== 'number' ||
      !Number.isSafeInteger(quantity) ||
      quantity < 1 ||
      typeof price !== 'number' ||
      !Number.isSafeInteger(price) ||
      price < 0 ||
      ++parent.count > MAX_SALE_LINES
    )
      throw incompatible();
    parent.actual += quantity * price;
    const units = (parent.quantities.get(product) ?? 0) + quantity;
    if (!Number.isSafeInteger(parent.actual) || !Number.isSafeInteger(units))
      throw incompatible();
    parent.quantities.set(product, units);
    if (!products.has(product)) {
      const match = await db.query(
        `SELECT id FROM ${quote(stockTable)} WHERE ${col(WORKBOOK_LOOKUP)} = ? LIMIT 2`,
        [product],
      );
      if (match.rows.length !== 1 || typeof match.rows[0].id !== 'string')
        throw incompatible();
      products.set(product, match.rows[0].id);
    }
    itemIds.add(id);
    items.push({
      id,
      data: databaseRow(def, line.model, {
        ...row,
        [line.sale]: parent.id,
        [line.product]: products.get(product),
      }),
      group: workbookCoordinate(row),
    });
  }
  let revenue = 0;
  for (const { gross, actual, count } of sales.values()) {
    if (!count || actual !== gross) throw incompatible();
    revenue += gross;
    if (!Number.isSafeInteger(revenue)) throw incompatible();
  }
  if (revenue !== input.revenue) throw incompatible();

  const links: [string, string][] = prior.rows.map(
    ({ sheet, row, saleSheet, saleRow }) => [
      JSON.stringify([sheet, row]),
      JSON.stringify([saleSheet, saleRow]),
    ],
  );
  if (prior.rows.length > LOAD_LIMITS.rows) throw incompatible();
  const itemCoordinates = new Set(items.map(({ group }) => group));
  const old = links.filter(([key]) => !itemCoordinates.has(key));
  const addedSaleCoordinates = new Set(input.sales.map(workbookCoordinate));
  if (
    workbookLinksDigest(old) !== input.previousLinks ||
    old.some(([, sale]) => addedSaleCoordinates.has(sale)) ||
    links.length - old.length !== (up ? 0 : items.length)
  )
    throw incompatible();

  if (!up) {
    // Other app records may link to Sales. Keep them intact rather than cascading.
    if (
      Object.entries(def.models).some(([model, md]) =>
        Object.entries(md.fields).some(
          ([key, field]) =>
            field.type === 'reference' &&
            (field.ref === line.model || field.ref === sale.model) &&
            !(model === line.model && key === line.sale),
        ),
      )
    )
      throw new AppError(
        'Other app records can link to these sales. Undo those links before undoing the refresh.',
      );
    await withoutRefreshDeleteGuards(db, binding, async () => {
      for (const { id } of items)
        if (
          (
            await db.query(
              `DELETE FROM ${quote(lineTable)} WHERE id = ? AND ${col(WORKBOOK_SOURCE_DIGEST)} = ?`,
              [id, input.sourceId],
            )
          ).rowCount !== 1
        )
          throw incompatible();
      for (const { id } of sales.values())
        if (
          (
            await db.query(
              `DELETE FROM ${quote(saleTable)} WHERE id = ? AND ${col(WORKBOOK_SOURCE_DIGEST)} = ?`,
              [id, input.sourceId],
            )
          ).rowCount !== 1
        )
          throw incompatible();
    });
    return;
  }

  // Insert open headers and items through the ordinary guards, then finalize
  // each verified header through the existing transaction-only capability.
  for (const { id, row } of sales.values())
    await insertAndRead(
      db,
      saleTable,
      id,
      databaseRow(def, sale.model, {
        ...row,
        [sale.gross]: null,
        [sale.request]: null,
      }),
    );
  for (const { id, data } of items)
    await insertAndRead(db, lineTable, id, data);
  for (const { id, gross } of sales.values())
    await finalizeStoredSale(db, sale, id, gross);
}
