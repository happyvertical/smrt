import type { DatabaseConfig } from '@happyvertical/smrt-core';
import {
  createOperationSurface,
  type HostOperationDefinition,
  OperationError,
  type RecipeSurfaceDefinition,
} from '@happyvertical/smrt-core/operation-surface';
import {
  getCurrentTenant,
  isSystemContext,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { ProductCollection } from './collections/ProductCollection.js';
import { SkuCollection } from './collections/SkuCollection.js';
import { SimpleProductsRecipe } from './recipes.js';

export const productStockSetupOperation = {
  recipeId: SimpleProductsRecipe.id,
  operation:
    SimpleProductsRecipe.relationships.offers[0].operations.setupStockProduct,
} as const;

/** Storage needed by this setup write, independently of generated CRUD exposure. */
export const productStockActivationModelIds = [
  '@happyvertical/smrt-products:Product',
  '@happyvertical/smrt-products:Sku',
] as const;

/** The native profile reads these models while Products owns its writes. */
export const productStockProtectedModelIds = productStockActivationModelIds;

export const productStockForms = [
  {
    ...productStockSetupOperation,
    title: 'Add stock product',
    consequence:
      'Create one product and its stock-keeping unit. Leave the SKU code blank to generate one.',
    success: 'Stock product added.',
    fields: {
      name: { label: 'Product name' },
      skuCode: { label: 'SKU code (optional)' },
    },
  },
] as const;

const setupOperation = {
  name: productStockSetupOperation.operation,
  tool: 'products_simple_setup_stock_product',
  permission: 'products.simple.setup-stock-product',
  description: 'Add one product and its stock-keeping unit.',
  effect: 'write',
  idempotent: true,
  openWorld: false,
  http: { method: 'POST', path: '/products/simple/setup-stock-product' },
  cli: { command: ['products-simple', 'setup-stock-product'] },
  inputSchema: {
    type: 'object',
    properties: {
      operationId: { type: 'string', minLength: 1, maxLength: 256 },
      name: { type: 'string', minLength: 1, maxLength: 120 },
      skuCode: { type: 'string', maxLength: 80 },
    },
    required: ['operationId', 'name'],
    additionalProperties: false,
  },
} as const satisfies HostOperationDefinition;

interface SetupResult {
  productId: string;
  skuId: string;
  name: string;
  skuCode: string;
}

const namespace = 'products.simple.setup-stock-product';

function businessText(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text.length <= maxLength && !/\p{Cc}/u.test(text) ? text : undefined;
}

async function makeIdentity(
  tenantId: string,
  actorId: string,
  operationId: string,
  kind: 'product' | 'sku',
) {
  const { createHash } = await import('node:crypto');
  const digest = createHash('sha256')
    .update(
      JSON.stringify([namespace, 1, tenantId, actorId, operationId, kind]),
    )
    .digest();
  const code = `SKU-${digest.toString('hex', 0, 8).toUpperCase()}`;
  // UUIDv8 for the same physical identity even after claim retention expires.
  digest[6] = (digest[6] & 0x0f) | 0x80;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.toString('hex', 0, 16);
  return {
    id: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`,
    code,
  };
}

/**
 * Resolve a current catalog identity inside an already authorized tenant write.
 * The caller owns permission checks and must use the returned IDs in this transaction.
 */
export async function resolveStockProduct(
  transaction: DatabaseInterface,
  tenantId: string,
  skuCode: string,
  name: string,
): Promise<Omit<SetupResult, 'name'> | null> {
  const { isTransactionHandle } = await import('@happyvertical/sql/query');
  if (
    !isTransactionHandle(transaction) ||
    isSystemContext() ||
    getCurrentTenant()?.tenantId !== tenantId
  )
    throw new OperationError(
      'forbidden',
      'Catalog resolution needs an authorized tenant transaction.',
    );

  const skus = await SkuCollection.create({ db: transaction });
  const [sku] = await skus.list({
    where: { code: skuCode, tenantId },
    limit: 1,
  });
  if (!sku) return null;
  const products = await ProductCollection.create({ db: transaction });
  const product = sku.productId
    ? await products.get({ id: sku.productId, tenantId }, { cache: false })
    : null;
  if (
    !sku.id ||
    sku.code !== skuCode ||
    sku.tenantId !== tenantId ||
    !sku.active ||
    !product?.id ||
    product.id !== sku.productId ||
    product.tenantId !== tenantId ||
    product.name !== name
  )
    throw new OperationError(
      'conflict',
      `SKU ${skuCode} does not match an active catalog item with the mapped product name. Reconcile the workbook and catalog before applying.`,
    );
  return { productId: product.id, skuId: sku.id, skuCode };
}

export interface StockProduct {
  productId: string;
  skuId: string;
  skuCode: string;
  name: string;
  /** False when setup made the code up because the owner gave none. */
  ownCode: boolean;
}

/**
 * List the tenant's active stock products, so a caller can link a record that
 * names a product to the one it means. The caller owns permission checks.
 */
export async function listStockProducts(
  database: DatabaseInterface,
  tenantId: string,
): Promise<StockProduct[]> {
  if (isSystemContext() || getCurrentTenant()?.tenantId !== tenantId)
    throw new OperationError(
      'forbidden',
      'Listing stock products needs an authorized tenant.',
    );
  const skus = await SkuCollection.create({ db: database });
  const products = await ProductCollection.create({ db: database });
  const listed: StockProduct[] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const page = await skus.list({
      where: { tenantId },
      orderBy: 'id ASC',
      limit: pageSize,
      offset,
    });
    const ids = [...new Set(page.flatMap(({ productId }) => productId || []))];
    const owners = new Map(
      (ids.length ? await products.listByIds(ids) : [])
        .filter((product) => product.tenantId === tenantId)
        .map((product) => [product.id, product.name]),
    );
    for (const sku of page) {
      const name = sku.productId ? owners.get(sku.productId) : undefined;
      if (sku.id && sku.productId && sku.active && name !== undefined)
        listed.push({
          productId: sku.productId,
          skuId: sku.id,
          skuCode: sku.code,
          name,
          ownCode: !/^SKU-[0-9A-F]{16}$/.test(sku.code),
        });
    }
    if (page.length < pageSize) return listed;
  }
}

async function writeStockProduct(
  transaction: DatabaseInterface,
  tenantId: string,
  proposed: SetupResult,
): Promise<SetupResult> {
  const { isTransactionHandle } = await import('@happyvertical/sql/query');
  if (!isTransactionHandle(transaction))
    throw new OperationError(
      'unavailable',
      'Product setup requires a database transaction.',
    );

  const products = await ProductCollection.create({ db: transaction });
  const skus = await SkuCollection.create({ db: transaction });
  const prior = await products.get(
    { id: proposed.productId, tenantId },
    { cache: false },
  );
  if (prior)
    throw new OperationError(
      'conflict',
      'This operation already identifies a product.',
    );
  if (
    (await skus.list({ where: { code: proposed.skuCode, tenantId }, limit: 1 }))
      .length
  )
    throw new OperationError(
      'conflict',
      'The SKU code is already used in this catalog.',
    );

  const product = await products.create({
    id: proposed.productId,
    slug: `stock-product-${proposed.productId}`,
    tenantId,
    name: proposed.name,
    _insertOnly: true,
  });
  const sku = await skus.create({
    id: proposed.skuId,
    slug: `stock-sku-${proposed.skuId}`,
    tenantId,
    productId: proposed.productId,
    name: proposed.name,
    code: proposed.skuCode,
    _insertOnly: true,
  });
  if (
    product.id !== proposed.productId ||
    product.tenantId !== tenantId ||
    product.name !== proposed.name ||
    sku.id !== proposed.skuId ||
    sku.tenantId !== tenantId ||
    sku.productId !== proposed.productId ||
    sku.code !== proposed.skuCode ||
    sku.name !== proposed.name ||
    sku.active !== true
  )
    throw new OperationError(
      'conflict',
      'Product setup could not preserve its catalog identity.',
    );
  return proposed;
}

async function setupStockProduct(
  database: DatabaseConfig,
  tenantId: string,
  actorId: string,
  { operationId, name, skuCode }: Record<string, unknown>,
): Promise<SetupResult> {
  const label = businessText(name, 120);
  const code = skuCode === undefined ? '' : businessText(skuCode, 80);
  if (
    !label ||
    code === undefined ||
    typeof operationId !== 'string' ||
    !operationId.length ||
    operationId.trim() !== operationId ||
    operationId.length > 256
  )
    throw new OperationError(
      'invalid',
      'Enter a product name and a valid optional SKU code.',
    );

  const { resolveDatabase, runOnce, RunOnceClaimError } = await import(
    '@happyvertical/smrt-core'
  );
  const db = await resolveDatabase(database);
  if (!db.transaction)
    throw new OperationError(
      'unavailable',
      'Product setup requires a database transaction.',
    );
  const [product, sku] = await Promise.all([
    makeIdentity(tenantId, actorId, operationId, 'product'),
    makeIdentity(tenantId, actorId, operationId, 'sku'),
  ]);
  try {
    const saved = await runOnce(
      {
        db,
        tenantId,
        actor: actorId,
        token: `${namespace}:${operationId}`,
        // One claim per submission; changing its reviewed fields is a conflict.
        content: { version: 1 },
      },
      async (transaction) => ({
        requestedCode: code,
        result: await writeStockProduct(transaction, tenantId, {
          productId: product.id,
          skuId: sku.id,
          name: label,
          skuCode: code || sku.code,
        }),
      }),
    );
    if (saved.result.name !== label || saved.requestedCode !== code)
      throw new OperationError(
        'conflict',
        'This operation ID was used for different product details.',
      );
    return saved.result;
  } catch (error) {
    if (error instanceof RunOnceClaimError)
      throw new OperationError(
        'unavailable',
        'Retry product setup using the same operation ID.',
      );
    throw error;
  }
}

/** Mount the separately approved first-use catalog operation. */
export function productStockRecipeSurface(): RecipeSurfaceDefinition {
  return {
    recipeId: productStockSetupOperation.recipeId,
    operations: [setupOperation],
    permissions: [
      {
        slug: setupOperation.permission,
        category: 'products',
        name: 'Add stock product',
        description: setupOperation.description,
      },
    ],
    async create(host, hooks) {
      return createOperationSurface<string>({
        ...hooks,
        operations: [setupOperation],
        async run(_name, { tenantId, actor }, input) {
          const active = getCurrentTenant();
          if (
            actor.type !== 'user' ||
            isSystemContext() ||
            (active && active.tenantId !== tenantId) ||
            (active?.userId && active.userId !== actor.id)
          )
            throw new OperationError(
              'forbidden',
              'Product setup needs a permitted owner.',
            );

          return withTenant({ tenantId, userId: actor.id }, async () => ({
            ...(await setupStockProduct(
              (await host.database()) as DatabaseConfig,
              tenantId,
              actor.id,
              input,
            )),
          }));
        },
      });
    },
  };
}
