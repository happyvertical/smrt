import { ObjectRegistry } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import {
  type OperationContext,
  OperationError,
} from '@happyvertical/smrt-core/operation-surface';
import { getCurrentTenant, isSystemContext } from '@happyvertical/smrt-tenancy';
import { isTransactionHandle } from '@happyvertical/sql/query';
import { deterministicId, isUuid } from './billing/units.js';
import { CustomerCollection } from './collections/CustomerCollection.js';
import {
  type HistoricalSaleInput,
  historicalSaleDate,
  MAX_HISTORICAL_SALE_LINES,
  normalizeHistoricalSale,
  safeHistoricalSaleAmount,
} from './historical-sale-facts.js';
import {
  HISTORICAL_SALE_WRITE,
  HistoricalSale,
  HistoricalSaleCollection,
  HistoricalSaleSourceRow,
  HistoricalSaleSourceRowCollection,
} from './models/HistoricalSale.js';

export {
  type HistoricalSaleAmountBasis,
  type HistoricalSaleInput,
  historicalSaleAmountFromUnitPrice,
} from './historical-sale-facts.js';

const readPermission = 'commerce.historical-sales.read';
const recordPermission = 'commerce.historical-sales.record';
export const commerceHistoricalSalesPermissions = [
  {
    slug: readPermission,
    name: 'Read historical sales',
    description: 'View and total reviewed historical sales.',
    category: 'commerce',
  },
  {
    slug: recordPermission,
    name: 'Record historical sales',
    description: 'Retain original sales from a reviewed source.',
    category: 'commerce',
  },
] as const;

export interface HistoricalSalesScope {
  tenantId: string;
  permissions: readonly string[];
}

export type HistoricalSaleSummary = Pick<
  HistoricalSale,
  | 'sourceId'
  | 'groupKey'
  | 'soldOn'
  | 'currency'
  | 'amountMinor'
  | 'rowCount'
  | 'reference'
  | 'customerId'
  | 'counterparty'
> & { id: string };

export type HistoricalSaleLine = Pick<
  HistoricalSaleSourceRow,
  | 'rowKey'
  | 'description'
  | 'amountMinor'
  | 'amountBasis'
  | 'quantity'
  | 'unit'
  | 'unitPriceMinor'
  | 'skuId'
>;

export type HistoricalSaleReceipt = HistoricalSaleSummary & {
  lines: HistoricalSaleLine[];
};

function admitted(scope: HistoricalSalesScope, permission: string) {
  const active = getCurrentTenant();
  if (
    !isUuid(scope.tenantId) ||
    isSystemContext() ||
    active?.tenantId !== scope.tenantId ||
    !scope.permissions.includes(permission)
  )
    throw new OperationError(
      'forbidden',
      'Historical sales require permission in the current tenant.',
    );
  return active;
}

function summary(sale: HistoricalSale): HistoricalSaleSummary {
  if (!sale.id)
    throw new OperationError(
      'unavailable',
      'Historical sale identity is unavailable.',
    );
  const {
    id,
    sourceId,
    groupKey,
    soldOn,
    currency,
    amountMinor,
    rowCount,
    reference,
    customerId,
    counterparty,
  } = sale;
  return {
    id,
    sourceId,
    groupKey,
    soldOn,
    currency,
    amountMinor,
    rowCount,
    reference,
    customerId,
    counterparty,
  };
}

async function detail(
  db: DatabaseInterface,
  sale: HistoricalSale,
): Promise<HistoricalSaleReceipt> {
  const saleSummary = summary(sale);
  const rows = await (
    await HistoricalSaleSourceRowCollection.create({ db })
  ).list({
    where: { tenantId: sale.tenantId, saleId: saleSummary.id },
    limit: MAX_HISTORICAL_SALE_LINES + 1,
  });
  if (rows.length !== saleSummary.rowCount)
    throw new OperationError(
      'unavailable',
      'Historical sale source details are incomplete.',
    );
  const lines = rows
    .sort((a, b) => (a.rowKey > b.rowKey ? 1 : a.rowKey < b.rowKey ? -1 : 0))
    .map((row) => {
      if (row.sourceId !== saleSummary.sourceId)
        throw new OperationError(
          'unavailable',
          'Historical sale source details do not match.',
        );
      const {
        rowKey,
        description,
        amountMinor,
        amountBasis,
        quantity,
        unit,
        unitPriceMinor,
        skuId,
      } = row;
      return {
        rowKey,
        description,
        amountMinor,
        amountBasis,
        quantity,
        unit,
        unitPriceMinor,
        skuId,
      };
    });
  return { ...saleSummary, lines };
}

async function validateLinks(
  db: DatabaseInterface,
  tenantId: string,
  facts: ReturnType<typeof normalizeHistoricalSale>,
) {
  if (facts.customerId) {
    if (!isUuid(facts.customerId))
      throw new OperationError('invalid', 'Choose an available customer.');
    const customer = await (await CustomerCollection.create({ db })).get(
      { tenantId, id: facts.customerId },
      { cache: false },
    );
    if (customer?.tenantId !== tenantId)
      throw new OperationError('invalid', 'Choose an available customer.');
  }
  const skuIds = [
    ...new Set(facts.lines.flatMap(({ skuId }) => (skuId ? [skuId] : []))),
  ];
  if (skuIds.length) {
    if (!skuIds.every(isUuid))
      throw new OperationError('invalid', 'Choose available stock items.');
    const { SkuCollection } = await import(
      '@happyvertical/smrt-products/collections'
    );
    const skus = await (await SkuCollection.create({ db })).list({
      where: { tenantId, 'id in': skuIds },
      limit: skuIds.length,
    });
    if (
      skus.length !== skuIds.length ||
      skus.some((sku) => sku.tenantId !== tenantId)
    )
      throw new OperationError('invalid', 'Choose available stock items.');
  }
}

/** Apply one reviewed group on the host's transaction, isolated by a savepoint. */
export async function recordHistoricalSale(
  db: DatabaseInterface,
  context: OperationContext & HistoricalSalesScope,
  input: HistoricalSaleInput,
): Promise<HistoricalSaleReceipt> {
  const active = admitted(context, recordPermission);
  const { tenantId, actor } = context;
  if (
    actor.type !== 'user' ||
    !actor.id.trim() ||
    (active.userId && active.userId !== actor.id)
  )
    throw new OperationError(
      'forbidden',
      'Historical sales require a permitted person.',
    );
  if (!isTransactionHandle(db) || !db.transaction)
    throw new OperationError(
      'unavailable',
      'Historical sales require the reviewed import transaction.',
    );

  const facts = normalizeHistoricalSale(input);
  const { sourceId, groupKey, lines, ...header } = facts;
  const id = await deterministicId([
    'commerce.historical-sales',
    tenantId,
    sourceId,
    groupKey,
  ]);
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(facts)),
  );
  const factsDigest = Buffer.from(digest).toString('hex');
  return db.transaction(async (tx) => {
    const sales = await HistoricalSaleCollection.create({ db: tx });
    const previous = await sales.get({ id, tenantId }, { cache: false });
    if (previous) {
      if (previous.factsDigest !== factsDigest)
        throw new OperationError(
          'conflict',
          'This source sale differs from the recorded facts.',
        );
      return detail(tx, previous);
    }

    const rows = await HistoricalSaleSourceRowCollection.create({ db: tx });
    const claimed = await rows.list({
      where: {
        tenantId,
        sourceId,
        'rowKey in': lines.map(({ rowKey }) => rowKey),
      },
      limit: 1,
    });
    if (claimed.length)
      throw new OperationError(
        'conflict',
        'A source row already belongs to another historical sale.',
      );
    await validateLinks(tx, tenantId, facts);

    const sale = new (ObjectRegistry.resolveEffectiveConstructor(
      HistoricalSale,
    ))({ db: tx, id, slug: id, _skipLoad: true });
    await sale.initialize();
    Object.assign(sale, header, {
      tenantId,
      sourceId,
      groupKey,
      factsDigest,
      recordedBy: actor.id,
    });
    await sale.append(HISTORICAL_SALE_WRITE);
    for (const line of lines) {
      const rowId = await deterministicId([
        'commerce.historical-sales.row',
        tenantId,
        sourceId,
        line.rowKey,
      ]);
      const row = new (ObjectRegistry.resolveEffectiveConstructor(
        HistoricalSaleSourceRow,
      ))({
        db: tx,
        id: rowId,
        slug: rowId,
        _skipLoad: true,
      });
      await row.initialize();
      Object.assign(row, line, { tenantId, sourceId, saleId: id });
      await row.append(HISTORICAL_SALE_WRITE);
    }
    return { ...summary(sale), lines };
  });
}

function period(from?: string, to?: string) {
  const lower = from === undefined ? undefined : historicalSaleDate(from);
  const upper = to === undefined ? undefined : historicalSaleDate(to);
  if (lower && upper && lower > upper)
    throw new OperationError(
      'invalid',
      'The start of the period must precede its end.',
    );
  return {
    ...(lower ? { 'soldOn >=': lower } : {}),
    ...(upper ? { 'soldOn <=': upper } : {}),
  };
}

export async function listHistoricalSales(
  db: DatabaseInterface,
  scope: HistoricalSalesScope,
  {
    from,
    to,
    cursor,
    limit = 50,
  }: { from?: string; to?: string; cursor?: string; limit?: number } = {},
): Promise<{ sales: HistoricalSaleSummary[]; nextCursor: string | null }> {
  admitted(scope, readPermission);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100)
    throw new OperationError(
      'invalid',
      'Choose a page size between 1 and 100.',
    );
  const base = { tenantId: scope.tenantId, ...period(from, to) };
  let where: Record<string, unknown> | Record<string, unknown>[][] = base;
  if (cursor !== undefined) {
    const [date, id, extra] = cursor.split('/');
    if (extra !== undefined || !isUuid(id))
      throw new OperationError('invalid', 'Use a valid historical sales page.');
    const soldOn = historicalSaleDate(date);
    where = [
      [{ ...base, 'soldOn <': soldOn }],
      [{ ...base, soldOn, 'id <': id }],
    ];
  }
  const rows = await (await HistoricalSaleCollection.create({ db })).list({
    where,
    limit: limit + 1,
    orderBy: ['soldOn DESC', 'id DESC'],
  });
  const sales = rows.slice(0, limit).map(summary);
  const last = sales.at(-1);
  return {
    sales,
    nextCursor:
      rows.length > limit && last ? `${last.soldOn}/${last.id}` : null,
  };
}

export async function getHistoricalSale(
  db: DatabaseInterface,
  scope: HistoricalSalesScope,
  id: string,
): Promise<HistoricalSaleReceipt | null> {
  admitted(scope, readPermission);
  if (!isUuid(id))
    throw new OperationError(
      'invalid',
      'Use a valid historical sale identity.',
    );
  const sale = await (await HistoricalSaleCollection.create({ db })).get(
    { id, tenantId: scope.tenantId },
    { cache: false },
  );
  return sale ? detail(db, sale) : null;
}

/** Exact source totals for the period, separated by original currency. */
export async function reportHistoricalSales(
  db: DatabaseInterface,
  scope: HistoricalSalesScope,
  { from, to }: { from: string; to: string },
) {
  admitted(scope, readPermission);
  const lower = historicalSaleDate(from);
  const upper = historicalSaleDate(to);
  const cap = 250_000;
  const page = 5_000;
  const sales = await HistoricalSaleCollection.create({ db });
  const where = { tenantId: scope.tenantId, ...period(lower, upper) };
  const totals = new Map<
    string,
    { amount: bigint; saleCount: number; rowCount: number }
  >();
  // Read by identity in pages, so only one page of sales is held at a time.
  let after: string | undefined;
  let read = 0;
  let attempts = 0;
  for (;;) {
    const rows = await sales.list({
      where: {
        ...where,
        ...(after && { 'id >': after }),
      },
      orderBy: 'id ASC',
      limit: page,
    });
    read += rows.length;
    if (read > cap)
      throw new OperationError(
        'invalid',
        `A report covers at most ${cap.toLocaleString('en-US')} sales. Choose a shorter period.`,
      );
    for (const sale of rows) {
      const total = totals.get(sale.currency) ?? {
        amount: 0n,
        saleCount: 0,
        rowCount: 0,
      };
      total.amount += BigInt(sale.amountMinor);
      total.saleCount += 1;
      total.rowCount += sale.rowCount;
      totals.set(sale.currency, total);
    }
    if (rows.length === page) {
      after = rows[rows.length - 1].id ?? undefined;
      continue;
    }
    // Sales added between two pages would leave a total of neither state.
    if (read <= page || (await sales.count({ where })) === read) break;
    if (++attempts === 3)
      throw new OperationError(
        'conflict',
        'Sales are being added right now. Run the report again in a moment.',
      );
    totals.clear();
    after = undefined;
    read = 0;
  }
  return {
    from: lower,
    to: upper,
    totals: [...totals.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([currency, total]) => ({
        currency,
        amountMinor: safeHistoricalSaleAmount(total.amount),
        saleCount: total.saleCount,
        rowCount: total.rowCount,
      })),
  };
}
