import type { DatabaseConfig } from '@happyvertical/smrt-core';
import {
  createOperationSurface,
  type HostOperationDefinition,
  OperationError,
  type RecipeSurfaceDefinition,
  type RecipeSurfaceFactoryHost,
} from '@happyvertical/smrt-core/operation-surface';
import {
  getCurrentTenant,
  isSystemContext,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { ProductCollection } from './collections/ProductCollection.js';
import { SkuCollection } from './collections/SkuCollection.js';
import {
  businessText,
  type ProductCodeGuard,
  productCorrectionOperations,
  runProductCorrection,
} from './product-stock-corrections.js';
import { SimpleProductsRecipe } from './recipes.js';

const offered = SimpleProductsRecipe.relationships.offers[0].operations;

export const productStockSetupOperation = {
  recipeId: SimpleProductsRecipe.id,
  operation: offered.setupStockProduct,
} as const;

/** Changes to an existing product, each approved like the setup write. */
export const productStockCorrectionOperations = [
  {
    recipeId: SimpleProductsRecipe.id,
    operation: offered.correctStockProduct,
  },
  { recipeId: SimpleProductsRecipe.id, operation: offered.hideStockProduct },
  { recipeId: SimpleProductsRecipe.id, operation: offered.showStockProduct },
] as const;

const stockItem = {
  label: 'Product',
  widget: 'reference',
  model: '@happyvertical/smrt-products:Sku',
} as const;

/** Storage needed by this setup write, independently of generated CRUD exposure. */
export const productStockActivationModelIds = [
  '@happyvertical/smrt-products:Product',
  '@happyvertical/smrt-products:Sku',
] as const;

/** The native profile reads these models while Products owns its writes. */
export const productStockProtectedModelIds = productStockActivationModelIds;

const stockChoices = {
  counted: 'Count stock for this product',
  not_counted: 'Do not count stock (labour, a service or a fee)',
} as const;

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
      stock: { label: 'Stock', optionLabels: stockChoices },
    },
  },
  {
    ...productStockCorrectionOperations[0],
    title: 'Change product',
    consequence:
      'Correct the name or code, or change whether stock is counted. Sales already recorded keep the name they were made with. If you stop counting a product, the stock already recorded for it stays on your stock list as it is.',
    success: 'Product changed.',
    record: 'skuId',
    fields: {
      skuId: stockItem,
      name: { label: 'Product name', from: 'name' },
      skuCode: { label: 'SKU code', from: 'code' },
      stock: {
        label: 'Stock (leave empty to keep it as it is)',
        optionLabels: stockChoices,
      },
    },
  },
  {
    ...productStockCorrectionOperations[1],
    title: 'Hide product',
    consequence:
      'Take this product off your lists and out of new sales. Its sales and stock history stay, and you can show it again.',
    success: 'Product hidden.',
    record: 'skuId',
    fields: { skuId: stockItem },
  },
  {
    ...productStockCorrectionOperations[2],
    title: 'Show product again',
    consequence: 'Put this product back on your lists and in new sales.',
    success: 'Product shown again.',
    record: 'skuId',
    fields: { skuId: stockItem },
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
      stock: {
        type: 'string',
        enum: ['counted', 'not_counted'],
        description:
          'Leave out or give counted for goods kept in stock. Give not_counted for labour, a service or a fee: it is sold like any other product and no stock is counted for it.',
      },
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
  /** False when the owner has hidden it. Its code stays taken. */
  active: boolean;
}

/**
 * List the tenant's stock products, hidden ones too, so a caller can link a
 * record that names a product to the one it means. The caller owns permission
 * checks.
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
      if (sku.id && sku.productId && name !== undefined)
        listed.push({
          productId: sku.productId,
          skuId: sku.id,
          skuCode: sku.code,
          name,
          ownCode: !/^SKU-[0-9A-F]{16}$/.test(sku.code),
          active: sku.active,
        });
    }
    if (page.length < pageSize) return listed;
  }
}

async function writeStockProduct(
  transaction: DatabaseInterface,
  tenantId: string,
  proposed: SetupResult,
  stockCounted = true,
): Promise<SetupResult> {
  const { isTransactionHandle } = await import('@happyvertical/sql/query');
  if (!isTransactionHandle(transaction))
    throw new OperationError(
      'unavailable',
      'Product setup requires a database transaction.',
    );

  const products = await ProductCollection.create({ db: transaction });
  const skus = await SkuCollection.create({ db: transaction });
  const [taken] = await skus.list({
    where: { code: proposed.skuCode, tenantId },
    limit: 1,
  });
  const prior = await products.get(
    { id: proposed.productId, tenantId },
    { cache: false },
  );
  if (prior)
    throw new OperationError(
      'conflict',
      'This operation already identifies a product.',
    );
  if (taken)
    throw new OperationError(
      'conflict',
      taken.active
        ? 'The SKU code is already used in this catalog.'
        : 'A hidden product already uses this SKU code. Show that product again, or use another code.',
    );

  const product = await products.create({
    id: proposed.productId,
    slug: `stock-product-${proposed.productId}`,
    tenantId,
    name: proposed.name,
    stockCounted,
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
    (product.stockCounted !== false) !== stockCounted ||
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
  { operationId, name, skuCode, stock }: Record<string, unknown>,
): Promise<SetupResult> {
  const label = businessText(name, 120);
  const code = skuCode === undefined ? '' : businessText(skuCode, 80);
  const stockCounted = stock !== 'not_counted';
  if (
    !label ||
    code === undefined ||
    (stock !== undefined && stock !== 'counted' && stock !== 'not_counted') ||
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
        // Absent on a submission saved before the choice existed: counted.
        ...(stockCounted ? {} : { stockNotCounted: true }),
        result: await writeStockProduct(
          transaction,
          tenantId,
          {
            productId: product.id,
            skuId: sku.id,
            name: label,
            skuCode: code || sku.code,
          },
          stockCounted,
        ),
      }),
    );
    if (
      saved.result.name !== label ||
      saved.requestedCode !== code ||
      (saved.stockNotCounted === true) === stockCounted
    )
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

/**
 * The stock products of this business, hidden ones too: what links a name or
 * a code to the stock unit an operation takes (`skuId`). A simple catalogue
 * has no list of stock units of its own, so this is how a caller reads them.
 */
const listOperation = {
  name: 'listStockProducts',
  tool: 'products_simple_list_stock_products',
  permission: 'products.simple.list-stock-products',
  description: 'List products with the stock unit and code of each.',
  effect: 'read',
  idempotent: true,
  openWorld: false,
  http: { method: 'GET', path: '/products/simple/stock-products' },
  cli: { command: ['products-simple', 'list-stock-products'] },
  inputSchema: {
    type: 'object',
    properties: {},
    additionalProperties: false,
  },
} as const satisfies HostOperationDefinition;

const operations = [
  setupOperation,
  ...productCorrectionOperations,
  listOperation,
];

/**
 * The question Products asks the other recipes before it changes a stock
 * item's code: does anything still rely on the old code of `subject.skuId`?
 * A recipe that does (Commerce, for an order that is still a draft) answers
 * with its reason in `checks` under this name. Asked through the host's
 * `check` (core `RecipeSurfaceFactoryHost`).
 */
export const PRODUCT_CODE_CHANGE_CHECK =
  '@happyvertical/smrt-products:sku-code-change';

/**
 * The simple products recipe's operations for a host to mount.
 * `SimpleProductsRecipe` names this export in `static operationSurface`.
 */
export function productStockRecipeSurface(
  factoryHost: Partial<RecipeSurfaceFactoryHost> & {
    /** Direct callers can still protect codes without a recipe host. */
    codeGuard?: ProductCodeGuard;
  } = {},
): RecipeSurfaceDefinition {
  return {
    recipeId: productStockSetupOperation.recipeId,
    operations,
    permissions: operations.map(({ name, permission, description }) => ({
      slug: permission,
      category: 'products',
      name:
        productStockForms.find(({ operation }) => operation === name)?.title ??
        description,
      description,
    })),
    forms: productStockForms,
    async create(host, hooks) {
      return createOperationSurface<string>({
        ...hooks,
        operations,
        async run(name, context, input) {
          const { tenantId, actor } = context;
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

          // Refuse a code change while other work still relies on the old
          // code. The host asks the recipes that are on; with none to ask,
          // nothing objects.
          const codeGuard: ProductCodeGuard = async (target) => {
            const answer = await factoryHost.check?.({
              name: PRODUCT_CODE_CHANGE_CHECK,
              subject: { skuId: target.skuId },
              context,
              database: target.database,
            });
            return answer?.reason ?? (await factoryHost.codeGuard?.(target));
          };

          return withTenant({ tenantId, userId: actor.id }, async () => {
            const database = (await host.database()) as DatabaseConfig;
            if (name === listOperation.name)
              return {
                products: await listStockProducts(
                  database as unknown as DatabaseInterface,
                  tenantId,
                ),
              };
            return {
              ...(name === setupOperation.name
                ? await setupStockProduct(database, tenantId, actor.id, input)
                : await runProductCorrection(name, {
                    database,
                    tenantId,
                    actorId: actor.id,
                    input,
                    codeGuard,
                  })),
            };
          });
        },
      });
    },
  };
}
