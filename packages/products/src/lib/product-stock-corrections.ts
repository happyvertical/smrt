import type { DatabaseConfig } from '@happyvertical/smrt-core';
import {
  type HostOperationDefinition,
  OperationError,
  type OperationSchema,
} from '@happyvertical/smrt-core/operation-surface';
import type { DatabaseInterface } from '@happyvertical/sql';
import { ProductCollection } from './collections/ProductCollection.js';
import { SkuCollection } from './collections/SkuCollection.js';

/**
 * Says why this stock item's code cannot change now, or nothing when it can.
 * Products cannot see the orders that copied the code; the host can.
 */
export type ProductCodeGuard = (target: {
  database: DatabaseInterface;
  tenantId: string;
  skuId: string;
}) => Promise<string | undefined>;

const id = { type: 'string', minLength: 1, maxLength: 256 } as const;

function operation(
  name: string,
  command: string,
  description: string,
  fields: Record<string, OperationSchema> = {},
  required: string[] = [],
): HostOperationDefinition {
  return {
    name,
    tool: `products_simple_${command.replaceAll('-', '_')}`,
    permission: `products.simple.${command}`,
    description,
    effect: 'write',
    idempotent: true,
    openWorld: false,
    http: { method: 'POST', path: `/products/simple/${command}` },
    cli: { command: ['products-simple', command] },
    inputSchema: {
      type: 'object',
      properties: { operationId: id, skuId: id, ...fields },
      required: ['operationId', 'skuId', ...required],
      additionalProperties: false,
    },
  };
}

export const productCorrectionOperations: readonly HostOperationDefinition[] = [
  operation(
    'correctStockProduct',
    'correct-stock-product',
    'Correct the name or SKU code of one product, or change whether its stock is counted. Leave the code or the stock choice out to keep it.',
    {
      name: { type: 'string', minLength: 1, maxLength: 120 },
      skuCode: { type: 'string', maxLength: 80 },
      stock: {
        type: 'string',
        enum: ['counted', 'not_counted'],
        description:
          'Leave out to keep the product as it is. Give not_counted for labour, a service or a fee, or counted for goods kept in stock. The choice covers every stock item of the product.',
      },
    },
    ['name'],
  ),
  operation(
    'hideStockProduct',
    'hide-stock-product',
    'Hide one product from lists and new sales. Its history stays.',
  ),
  operation(
    'showStockProduct',
    'show-stock-product',
    'Show a hidden product in lists and new sales again.',
  ),
];

export function businessText(
  value: unknown,
  maxLength: number,
): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text.length <= maxLength && !/\p{Cc}/u.test(text) ? text : undefined;
}

interface ProductState {
  name: string;
  skuCode: string;
  hidden: boolean;
  /** Present when the change named the stock choice. */
  stockCounted?: boolean;
}

/** What the product was and what it is now, kept as the operation's result. */
interface CorrectionResult extends ProductState {
  productId: string;
  skuId: string;
  previous: ProductState;
}

async function correct(
  transaction: DatabaseInterface,
  tenantId: string,
  skuId: string,
  change: {
    name?: string;
    skuCode?: string;
    hidden?: boolean;
    stockCounted?: boolean;
  },
  codeGuard?: ProductCodeGuard,
): Promise<CorrectionResult> {
  const products = await ProductCollection.create({ db: transaction });
  const skus = await SkuCollection.create({ db: transaction });
  const sku = await skus.get({ id: skuId, tenantId }, { cache: false });
  const product = sku?.productId
    ? await products.get({ id: sku.productId, tenantId }, { cache: false })
    : null;
  if (
    !sku?.id ||
    sku.tenantId !== tenantId ||
    !product?.id ||
    product.tenantId !== tenantId
  )
    throw new OperationError('not_found', 'This product was not found.');

  // A size or colour can have its own name; the product then keeps its name.
  const namesProduct = !sku.name || sku.name === product.name;
  // The marker is the product's, so it covers every stock item of it.
  const stock =
    change.stockCounted === undefined
      ? undefined
      : { was: product.stockCounted !== false, is: change.stockCounted };
  const previous = {
    name: sku.name || product.name,
    skuCode: sku.code,
    hidden: !sku.active,
    ...(stock ? { stockCounted: stock.was } : {}),
  };
  const next = {
    name: change.name ?? previous.name,
    skuCode: change.skuCode || previous.skuCode,
    hidden: change.hidden ?? previous.hidden,
    ...(stock ? { stockCounted: stock.is } : {}),
  };
  if (next.skuCode !== previous.skuCode) {
    // The code is the row's natural key, so a clash must stop before any write.
    const [taken] = await skus.list({
      where: { code: next.skuCode, tenantId },
      limit: 1,
    });
    if (taken)
      throw new OperationError(
        'conflict',
        taken.active
          ? 'Another product already uses this SKU code.'
          : 'A hidden product already uses this SKU code.',
      );
    const reason = await codeGuard?.({
      database: transaction,
      tenantId,
      skuId,
    });
    if (reason) throw new OperationError('conflict', reason);
  }
  const renamed = namesProduct && next.name !== previous.name;
  const recount = stock && stock.is !== stock.was ? stock.is : undefined;
  if (renamed) product.name = next.name;
  if (recount !== undefined) product.stockCounted = recount;
  if (renamed || recount !== undefined) await product.save();
  sku.name = next.name;
  sku.code = next.skuCode;
  sku.active = !next.hidden;
  await sku.save();
  const saved = await skus.get({ id: skuId, tenantId }, { cache: false });
  if (
    saved?.productId !== product.id ||
    saved.code !== next.skuCode ||
    saved.active === next.hidden
  )
    throw new OperationError('conflict', 'The product could not be changed.');
  if (recount !== undefined) {
    const kept = await products.get(
      { id: product.id, tenantId },
      { cache: false },
    );
    if (!kept || (kept.stockCounted !== false) !== recount)
      throw new OperationError('conflict', 'The product could not be changed.');
  }
  return { productId: product.id, skuId, ...next, previous };
}

/** Run one approved product change exactly once for its operation ID. */
export async function runProductCorrection(
  name: string,
  {
    database,
    tenantId,
    actorId,
    input,
    codeGuard,
  }: {
    database: DatabaseConfig;
    tenantId: string;
    actorId: string;
    input: Record<string, unknown>;
    codeGuard?: ProductCodeGuard;
  },
): Promise<CorrectionResult> {
  const definition = productCorrectionOperations.find(
    (entry) => entry.name === name,
  );
  const { operationId, skuId } = input;
  if (
    !definition ||
    typeof operationId !== 'string' ||
    operationId.trim() !== operationId ||
    typeof skuId !== 'string'
  )
    throw new OperationError('invalid', 'Choose a product to change.');
  let change: Parameters<typeof correct>[3];
  if (name === 'correctStockProduct') {
    const label = businessText(input.name, 120);
    const skuCode =
      input.skuCode === undefined ? '' : businessText(input.skuCode, 80);
    if (!label || skuCode === undefined)
      throw new OperationError(
        'invalid',
        'Enter a product name and a valid SKU code.',
      );
    const { stock } = input;
    if (stock !== undefined && stock !== 'counted' && stock !== 'not_counted')
      throw new OperationError(
        'invalid',
        'Choose whether stock is counted for this product.',
      );
    change = {
      name: label,
      skuCode,
      ...(stock === undefined ? {} : { stockCounted: stock === 'counted' }),
    };
  } else change = { hidden: name === 'hideStockProduct' };

  const { resolveDatabase, runOnce, RunOnceClaimError } = await import(
    '@happyvertical/smrt-core'
  );
  const db = await resolveDatabase(database);
  if (!db.transaction)
    throw new OperationError(
      'unavailable',
      'Changing a product requires a database transaction.',
    );
  try {
    const requested = JSON.stringify({ skuId, ...change });
    const saved = await runOnce(
      {
        db,
        tenantId,
        actor: actorId,
        token: `${definition.permission}:${operationId}`,
        // One claim per submission; changing its reviewed fields is a conflict.
        content: { version: 1 },
      },
      async (transaction) => ({
        requested,
        result: await correct(transaction, tenantId, skuId, change, codeGuard),
      }),
    );
    if (saved.requested !== requested)
      throw new OperationError(
        'conflict',
        'This operation ID was used for a different change.',
      );
    return saved.result;
  } catch (error) {
    if (error instanceof RunOnceClaimError)
      throw new OperationError(
        'unavailable',
        'Retry the change using the same operation ID.',
      );
    throw error;
  }
}
