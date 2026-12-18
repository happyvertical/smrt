// Native sales bind existing models and use one local app-database transaction.
import { createHash } from 'node:crypto';
import type { DatabaseInterface } from '@happyvertical/sql';
import type { AppDefinition, FieldDef } from './definition.ts';
import { snake, tableFor } from './definition.ts';
import { AppError } from './errors.ts';

export interface SalePostingDef {
  sale: { model: string; gross: string; request: string };
  line: {
    model: string;
    sale: string;
    product: string;
    quantity: string;
    unitPrice: string;
  };
  stock: { model: string; onHand: string };
}

export type SalePostingState = 'historical' | 'posted' | 'draft';

export interface SalePostingResult {
  id: string;
  gross: number;
  alreadyPosted: boolean;
}

type Row = Record<string, unknown>;
const isObject = (v: unknown): v is Row =>
  !!v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
const hasKeys = (v: unknown, keys: string[]): v is Record<string, string> =>
  isObject(v) &&
  Object.keys(v).length === keys.length &&
  keys.every((k) => Object.hasOwn(v, k) && typeof v[k] === 'string');

export function validSalePosting(def: AppDefinition): boolean {
  const binding: unknown = def.salePosting;
  if (
    !isObject(binding) ||
    Object.keys(binding).length !== 3 ||
    !hasKeys(binding.sale, ['model', 'gross', 'request']) ||
    !hasKeys(binding.line, [
      'model',
      'sale',
      'product',
      'quantity',
      'unitPrice',
    ]) ||
    !hasKeys(binding.stock, ['model', 'onHand'])
  )
    return false;
  const { sale, line, stock } = binding;
  const models = [sale.model, line.model, stock.model];
  if (
    new Set(models).size !== 3 ||
    models.some(
      (m) =>
        !Object.hasOwn(def.models, m) ||
        !def.models[m]?.fields ||
        def.models[m]?.extends,
    )
  )
    return false;
  const boundTables = new Set(models.map((m) => tableFor(m)));
  if (
    boundTables.size !== 3 ||
    Object.entries(def.models).some(
      ([m, model]) =>
        !models.includes(m) && boundTables.has(tableFor(m, model)),
    )
  )
    return false;
  const field = (model: string, key: string): FieldDef | undefined =>
    Object.hasOwn(def.models[model].fields, key)
      ? def.models[model].fields[key]
      : undefined;
  const { type, money, calculated, required, hidden } =
    field(sale.model, sale.gross) ?? {};
  const request = field(sale.model, sale.request);
  const price = field(line.model, line.unitPrice);
  const isReference = (key: string, model: string) => {
    const f = field(line.model, key);
    return (
      f?.type === 'reference' && f.ref === model && f.required && !f.hidden
    );
  };
  const isQuantity = (f?: FieldDef) =>
    !!f && !f.hidden && !f.calculated && ['number', 'integer'].includes(f.type);
  return (
    type === 'money' &&
    !!money &&
    !calculated &&
    !required &&
    !hidden &&
    request?.type === 'text' &&
    !request.required &&
    !request.calculated &&
    price?.type === 'money' &&
    !price.hidden &&
    !price.calculated &&
    !!price.money &&
    money.currency === price.money.currency &&
    money.scale === price.money.scale &&
    isReference(line.sale, sale.model) === true &&
    isReference(line.product, stock.model) === true &&
    isQuantity(field(line.model, line.quantity)) &&
    isQuantity(field(stock.model, stock.onHand))
  );
}

const col = (field: string) => `"${snake(field)}"`;
const table = (model: string) => `"${tableFor(model)}"`;
const WRITE_KEY = 'posting_sale';
const TRIGGER_PREFIX = '_app_sale_';
export const MAX_SALE_LINES = 200;

export function saleDefinitionKey(binding?: SalePostingDef) {
  if (!binding) return '';
  const { sale, line, stock } = binding;
  return JSON.stringify([
    sale.model,
    sale.gross,
    sale.request,
    line.model,
    line.sale,
    line.product,
    line.quantity,
    line.unitPrice,
    stock.model,
    stock.onHand,
  ]);
}

/** Uses database guards so every CRUD, cascade, method and bulk-load path
 * obeys the same invariant, including generated REST and MCP operations. */
export async function syncSaleGuards(
  db: DatabaseInterface,
  binding?: SalePostingDef,
  previous?: SalePostingDef,
) {
  const names = [
    'header_insert',
    'header_update',
    'header_delete',
    'line_insert',
    'line_update',
    'line_delete',
    'stock_delete',
  ];
  if (!binding && !previous) return;
  for (const name of names)
    await db.query(`DROP TRIGGER IF EXISTS ${TRIGGER_PREFIX}${name}`);
  if (!binding) return;
  const { sale, line, stock } = binding;
  const gross = col(sale.gross);
  const request = col(sale.request);
  const header = table(sale.model);
  const lines = table(line.model);
  const parent = col(line.sale);
  const product = col(line.product);
  const isPosted = (id: string) =>
    `EXISTS (SELECT 1 FROM ${header} WHERE id = ${id} AND ${gross} IS NOT NULL)`;
  const guard = (name: string, op: string, on: string, when: string) =>
    db.query(`CREATE TRIGGER ${TRIGGER_PREFIX}${name} BEFORE ${op} ON ${on}
      WHEN ${when} BEGIN SELECT RAISE(ABORT, 'Posted sale records are read-only'); END`);
  const hasRequest = (row: string) =>
    `NULLIF(${row}.${request}, '') IS NOT NULL`;
  await guard(
    'header_insert',
    'INSERT',
    header,
    `NEW.${gross} IS NOT NULL OR ${hasRequest('NEW')} OR ${isPosted('NEW.id')}`,
  );
  await guard(
    'header_update',
    'UPDATE',
    header,
    `OLD.${gross} IS NOT NULL OR ((NEW.${gross} IS NOT NULL OR ${hasRequest('NEW')})
      AND OLD.id IS NOT (SELECT value FROM _app_meta WHERE key = '${WRITE_KEY}'))`,
  );
  await guard('header_delete', 'DELETE', header, `OLD.${gross} IS NOT NULL`);
  await guard(
    'line_insert',
    'INSERT',
    lines,
    `${isPosted(`NEW.${parent}`)} OR ${isPosted(`(SELECT ${parent} FROM ${lines} WHERE id = NEW.id)`)}`,
  );
  await guard(
    'line_update',
    'UPDATE',
    lines,
    `${isPosted(`OLD.${parent}`)} OR ${isPosted(`NEW.${parent}`)}`,
  );
  await guard('line_delete', 'DELETE', lines, isPosted(`OLD.${parent}`));
  await guard(
    'stock_delete',
    'DELETE',
    table(stock.model),
    `EXISTS (SELECT 1 FROM ${lines} JOIN ${header}
      ON ${header}.id = ${lines}.${parent}
      WHERE ${lines}.${product} = OLD.id AND ${header}.${gross} IS NOT NULL)`,
  );
}

/** Engine schema steps can rewrite an unrelated field on a posted row.
 * Run on the migration transaction's handle; leave all other guards in place. */
export async function rewriteSaleSchemaField<T>(
  db: DatabaseInterface,
  binding: SalePostingDef,
  tableName: string,
  column: string,
  rewrite: () => Promise<T>,
): Promise<T> {
  const { sale, line, stock } = binding;
  const isHeader = tableName === tableFor(sale.model);
  const isLine = tableName === tableFor(line.model);
  const fields = isHeader
    ? [sale.gross, sale.request]
    : isLine
      ? [line.sale, line.product, line.quantity, line.unitPrice]
      : tableName === tableFor(stock.model)
        ? [stock.onHand]
        : [];
  if (fields.some((name) => snake(name) === column)) {
    if (await hasStoredSaleResult(db, binding))
      throw new AppError(
        'Fields used for sale posting cannot be rewritten after a sale is posted.',
      );
    return rewrite();
  }
  if (!isHeader && !isLine) return rewrite();

  const name = isHeader ? 'header_update' : 'line_update';
  await db.query(`DROP TRIGGER IF EXISTS ${TRIGGER_PREFIX}${name}`);
  // On failure the migration rolls back, including the trigger drop.
  const result = await rewrite();
  await syncSaleGuards(db, binding);
  return result;
}

export async function hasStoredSaleResult(
  db: DatabaseInterface,
  binding: SalePostingDef,
): Promise<boolean> {
  const { model, gross, request } = binding.sale;
  const result = await db.query(
    `SELECT 1 FROM ${table(model)}
     WHERE ${col(gross)} IS NOT NULL OR NULLIF(${col(request)}, '') IS NOT NULL LIMIT 1`,
  );
  return result.rows.length !== 0;
}

interface LineInput {
  product: string;
  quantity: number;
  unitPrice: number;
}
const positiveInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const parseLine = (row: Row, allowFree = false): LineInput => {
  const { product, quantity, unitPrice } = row;
  if (
    typeof product !== 'string' ||
    !product ||
    product.length > 200 ||
    !positiveInteger(quantity) ||
    (!positiveInteger(unitPrice) && !(allowFree && unitPrice === 0))
  )
    throw new AppError(
      'Each sale line needs a product, a positive whole quantity and a positive price in minor units.',
    );
  return { product, quantity, unitPrice };
};

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (isObject(value))
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(',')}}`;
  return JSON.stringify(value);
}

export function parseSaleSubmission(value: unknown) {
  if (
    !isObject(value) ||
    Object.keys(value).length !== 3 ||
    typeof value.id !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value.id,
    ) ||
    !isObject(value.data) ||
    !Array.isArray(value.lines) ||
    !value.lines.length ||
    value.lines.length > MAX_SALE_LINES
  )
    throw new AppError(
      `A sale needs a UUID v4, header fields and 1 to ${MAX_SALE_LINES} sale lines.`,
    );
  const lines = value.lines.map((row) => {
    if (!isObject(row) || Object.keys(row).length !== 3)
      throw new AppError('Invalid sale line.');
    return parseLine(row);
  });
  return {
    id: value.id.toLowerCase(),
    data: value.data,
    lines,
    fingerprint: createHash('sha256')
      .update(canonical({ data: value.data, lines }))
      .digest('hex'),
  };
}

export async function readSaleHead(
  db: DatabaseInterface,
  sale: SalePostingDef['sale'],
  id: string,
): Promise<{ gross: number | null; fingerprint: string | null } | undefined> {
  const result = await db.query(
    `SELECT ${col(sale.gross)} AS gross, ${col(sale.request)} AS fingerprint
      FROM ${table(sale.model)} WHERE id = ?`,
    [id],
  );
  return result.rows[0] as
    | { gross: number | null; fingerprint: string | null }
    | undefined;
}

function saleTotals(rows: Row[], allowFree = false) {
  if (!rows.length || rows.length > MAX_SALE_LINES)
    throw new AppError(`A sale needs 1 to ${MAX_SALE_LINES} saved sale lines.`);
  let gross = 0;
  const needs = new Map<string, number>();
  for (const row of rows) {
    const { product, quantity, unitPrice } = parseLine(row, allowFree);
    const needed = (needs.get(product) ?? 0) + quantity;
    gross += quantity * unitPrice;
    if (!Number.isSafeInteger(needed) || !Number.isSafeInteger(gross))
      throw new AppError(
        'The sale total or product quantity exceeds the exact whole-number range.',
      );
    needs.set(product, needed);
  }
  return { gross, needs };
}

/** Validate the posted subset of a populated, isolated restore before publishing it. */
export async function validateRestoredSales(
  db: DatabaseInterface,
  binding: SalePostingDef,
): Promise<void> {
  const { sale, line, stock } = binding;
  const { rows } = await db.query(
    `SELECT h.id AS id, h.${col(sale.gross)} AS gross,
      h.${col(sale.request)} AS fingerprint, l.id AS line_id,
      l.${col(line.product)} AS product, l.${col(line.quantity)} AS quantity,
      l.${col(line.unitPrice)} AS "unitPrice", s.id AS stock_id
     FROM ${table(sale.model)} h
     LEFT JOIN ${table(line.model)} l ON l.${col(line.sale)} = h.id
     LEFT JOIN ${table(stock.model)} s ON s.id = l.${col(line.product)}
     WHERE h.${col(sale.gross)} IS NOT NULL OR NULLIF(h.${col(sale.request)}, '') IS NOT NULL
     ORDER BY h.id`,
  );
  let current: Row | undefined;
  let lines: Row[] = [];
  const verifyTotal = () => {
    // Imported historical lines can represent free items, but new postings
    // still require a positive unit price and use the existing fingerprint.
    if (
      current &&
      saleTotals(lines, current.fingerprint === null).gross !== current.gross
    )
      throw new AppError('The backup has an inconsistent posted sale total.');
  };
  for (const row of rows) {
    if (!current || row.id !== current.id) {
      verifyTotal();
      current = row;
      lines = [];
      if (
        typeof row.id !== 'string' ||
        !row.id ||
        (!positiveInteger(row.gross) &&
          !(row.fingerprint === null && row.gross === 0)) ||
        (row.fingerprint !== null &&
          (typeof row.fingerprint !== 'string' ||
            !/^[0-9a-f]{64}$/.test(row.fingerprint)))
      )
        throw new AppError('The backup has an invalid posted sale header.');
    }
    if (typeof row.line_id !== 'string' || !row.line_id || !row.stock_id)
      throw new AppError(
        'The backup has a posted sale without saved lines or products.',
      );
    if (lines.length === MAX_SALE_LINES)
      throw new AppError(
        `A sale needs 1 to ${MAX_SALE_LINES} saved sale lines.`,
      );
    lines.push(row);
  }
  verifyTotal();
}

export async function postStoredSale(
  db: DatabaseInterface,
  binding: SalePostingDef,
  id: string,
  writeStock: (id: string, onHand: number) => Promise<unknown>,
  fingerprint?: string,
): Promise<SalePostingResult> {
  const { sale, line, stock } = binding;
  const result = await db.query(
    `SELECT ${col(line.product)} AS product, ${col(line.quantity)} AS quantity,
      ${col(line.unitPrice)} AS "unitPrice" FROM ${table(line.model)}
      WHERE ${col(line.sale)} = ? LIMIT ?`,
    [id, MAX_SALE_LINES + 1],
  );
  const { gross, needs } = saleTotals(result.rows);
  for (const [product, quantity] of needs) {
    const read = await db.query(
      `SELECT ${col(stock.onHand)} AS quantity FROM ${table(stock.model)} WHERE id = ?`,
      [product],
    );
    const onHand = read.rows[0]?.quantity;
    if (
      typeof onHand !== 'number' ||
      !Number.isSafeInteger(onHand) ||
      onHand < 0
    )
      throw new AppError(
        'A product is missing or has an invalid on-hand quantity.',
      );
    if (onHand < quantity)
      throw new AppError('A product does not have enough stock for this sale.');
    await writeStock(product, onHand - quantity);
  }
  await finalizeStoredSale(db, sale, id, gross, fingerprint);
  return { id, gross, alreadyPosted: false };
}

/** Finalize a checked open sale on its caller's SQLite write transaction. */
export async function finalizeStoredSale(
  db: DatabaseInterface,
  sale: SalePostingDef['sale'],
  id: string,
  gross: number,
  fingerprint?: string,
): Promise<void> {
  // An operation-only write capability in the existing engine metadata table.
  // The marker is set and removed in the same transaction as the stock and
  // gross writes. An error or crash cannot leave the guard open.
  await db.query('INSERT INTO _app_meta (key, value) VALUES (?, ?)', [
    WRITE_KEY,
    id,
  ]);
  const update = await db.query(
    `UPDATE ${table(sale.model)} SET ${col(sale.gross)} = ?, ${col(sale.request)} = ?
      WHERE id = ? AND ${col(sale.gross)} IS NULL`,
    [gross, fingerprint ?? null, id],
  );
  if (update.rowCount !== 1)
    throw new AppError('The sale changed while it was being posted.');
  await db.query('DELETE FROM _app_meta WHERE key = ?', [WRITE_KEY]);
}

/** The refresh inverse removes only its deterministic rows; guard DDL rolls
 * back with any failed delete. Use only on the migration transaction. */
export async function withoutRefreshDeleteGuards(
  db: DatabaseInterface,
  binding: SalePostingDef,
  remove: () => Promise<void>,
): Promise<void> {
  for (const name of ['header_delete', 'line_delete'])
    await db.query(`DROP TRIGGER IF EXISTS ${TRIGGER_PREFIX}${name}`);
  await remove();
  await syncSaleGuards(db, binding);
}
