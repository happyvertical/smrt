import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import {
  createOperationSurface,
  type HostOperationDefinition,
  type OperationContext,
  OperationError,
  type OperationSchema,
  type OperationSurface,
  type RecipeSurfaceDefinition,
  type RecipeSurfaceHost,
} from '@happyvertical/smrt-core/operation-surface';
import { isTransactionHandle } from '@happyvertical/sql/query';
import { MoneyValidationError } from './money.js';
import {
  CommerceDraftOperationConflictError,
  type CommerceMarketDraftChangeInput,
  type CommerceMarketDraftInput,
  type CommerceOrderActionInput,
  type CommercePurchaseDraftInput,
  type ReceivePurchaseOrderLineInput,
  type ShipPostedOrderInput,
} from './order-actions.js';
import {
  type CommerceStockLocationValidator,
  normalizeCommerceRecipeStockBinding,
  validateCommerceStockBindingTargets,
} from './order-stock-binding.js';
import {
  acceptWarehouseSale,
  type CommerceRecipeStockBinding,
  type CommerceRecipeStockScope,
  cancelMarketDraftOrder,
  changeMarketDraftOrder,
  createMarketDraftOrder,
  createStockedDraftPurchaseOrder,
  issueStockedPurchaseOrder,
  postMarketSale,
  receiveStockedPurchaseLine,
  reverseMarketSale,
  shipWarehouseFulfillment,
} from './order-stock-recipes.js';

export type CommerceStockRecipeId =
  | 'commerce.market-stock'
  | 'commerce.warehouse-stock'
  | 'commerce.purchase-stock';

type OperationName =
  | 'createDraftOrder'
  | 'changeDraftOrder'
  | 'cancelDraftOrder'
  | 'reverseMarketSale'
  | 'createDraftPurchaseOrder'
  | 'postMarketSale'
  | 'acceptWarehouseSale'
  | 'shipWarehouseFulfillment'
  | 'issueStockedPurchaseOrder'
  | 'receiveStockedPurchaseLine';

const id = { type: 'string', minLength: 1, maxLength: 256 };
const order = {
  contractId: id,
  operationId: id,
  effectiveAt: { type: 'string', minLength: 1, maxLength: 64 },
};

const draft: Record<string, OperationSchema> = {
  operationId: id,
  effectiveAt: order.effectiveAt,
  currency: { type: 'string', minLength: 3, maxLength: 3 },
  reference: { type: 'string', maxLength: 100 },
  lines: {
    type: 'array',
    maxItems: 100,
    items: {
      type: 'object',
      properties: {
        skuId: id,
        quantity: { type: 'number' },
        unitPrice: { type: 'number' },
      },
      required: ['skuId', 'quantity', 'unitPrice'],
      additionalProperties: false,
    },
  },
};

function operation(
  group: string,
  name: OperationName,
  command: string,
  description: string,
  fields: Record<string, OperationSchema> = {},
  baseFields: Record<string, OperationSchema> = order,
): HostOperationDefinition<OperationName> {
  return {
    name,
    tool: `commerce_${command.replaceAll('-', '_')}`,
    description,
    permission: `commerce.stock.${command}`,
    effect: 'write',
    idempotent: true,
    openWorld: false,
    http: { method: 'POST', path: `/${group}/${command}` },
    cli: { command: [group, command] },
    inputSchema: {
      type: 'object',
      properties: { ...baseFields, ...fields },
      required: [...Object.keys(baseFields), ...Object.keys(fields)].filter(
        (field) => field !== 'reference',
      ),
      additionalProperties: false,
    },
  };
}

const operationsByRecipe: Record<
  CommerceStockRecipeId,
  readonly HostOperationDefinition<OperationName>[]
> = {
  'commerce.market-stock': [
    operation(
      'commerce-market-stock',
      'createDraftOrder',
      'create-draft-order',
      'Create a market order draft with approved items.',
      { customerId: id },
      draft,
    ),
    operation(
      'commerce-market-stock',
      'changeDraftOrder',
      'change-draft-order',
      'Correct a draft sale. Give its full new content: lines left out are removed.',
      { contractId: id, customerId: id },
      draft,
    ),
    operation(
      'commerce-market-stock',
      'cancelDraftOrder',
      'cancel-draft-order',
      'Cancel a draft sale that has not been posted.',
    ),
    operation(
      'commerce-market-stock',
      'postMarketSale',
      'post-market-sale',
      'Post a market sale and issue available stock.',
    ),
    operation(
      'commerce-market-stock',
      'reverseMarketSale',
      'reverse-market-sale',
      'Undo a posted sale: cancel it and put its stock back.',
    ),
  ],
  'commerce.warehouse-stock': [
    operation(
      'commerce-warehouse-stock',
      'acceptWarehouseSale',
      'accept-warehouse-sale',
      'Accept a warehouse sale and reserve its stock.',
    ),
    operation(
      'commerce-warehouse-stock',
      'shipWarehouseFulfillment',
      'ship-warehouse-fulfillment',
      'Ship a warehouse fulfillment and consume its reservations.',
      {
        fulfillmentId: id,
      },
    ),
  ],
  'commerce.purchase-stock': [
    operation(
      'commerce-purchase-stock',
      'createDraftPurchaseOrder',
      'create-draft-purchase-order',
      'Create a purchase order draft with approved items.',
      { vendorId: id },
      draft,
    ),
    operation(
      'commerce-purchase-stock',
      'issueStockedPurchaseOrder',
      'issue-purchase-order',
      'Issue a purchase order to its vendor.',
    ),
    operation(
      'commerce-purchase-stock',
      'receiveStockedPurchaseLine',
      'receive-purchase-line',
      'Receive the delivered quantity against an issued purchase order line.',
      {
        lineId: id,
        skuId: id,
        unit: id,
        locationId: id,
        quantity: { type: 'number' },
      },
    ),
  ],
};

// The operation-surface package is browser-safe and keeps its SDK handle
// opaque. The coordinator checks SDK transaction provenance before using it.
type CommerceStockRecipeHost = RecipeSurfaceHost & {
  transaction?<T>(
    body: (scope: {
      database: unknown;
      invoke: CommerceRecipeStockScope['invoke'];
    }) => Promise<T>,
  ): Promise<T>;
};

/** Mount one package-owned Commerce stock policy using approved binding settings. */
export function commerceStockRecipeSurface(
  recipeId: CommerceStockRecipeId,
  loadApprovedBinding: (
    context: OperationContext,
    database: DatabaseInterface,
  ) => Promise<CommerceRecipeStockBinding>,
  validateLocation: CommerceStockLocationValidator,
): RecipeSurfaceDefinition {
  const operations = operationsByRecipe[recipeId];
  return {
    recipeId,
    operations,
    permissions: operations.map(({ permission, description }) => ({
      slug: permission,
      name: description,
      description,
      category: 'commerce',
    })),
    async create(host: CommerceStockRecipeHost, hooks) {
      return createOperationSurface<OperationName>({
        ...hooks,
        operations,
        async run(name, context, input) {
          if (typeof validateLocation !== 'function')
            throw new OperationError(
              'unavailable',
              'Commerce stock requires its installed location validator',
            );
          if (!host.transaction)
            throw new OperationError(
              'unavailable',
              'Commerce stock requires a bound recipe transaction',
            );
          const principal = {
            tenantId: context.tenantId,
            actorId: context.actor.id,
          };
          try {
            return await host.transaction<Record<string, unknown>>(
              async (transaction) => {
                if (!isTransactionHandle(transaction.database))
                  throw new OperationError(
                    'unavailable',
                    'Commerce stock requires a trusted database transaction',
                  );
                const database = transaction.database as DatabaseInterface;
                const binding = normalizeCommerceRecipeStockBinding(
                  await loadApprovedBinding(context, database),
                );
                if (!binding)
                  throw new OperationError(
                    'invalid',
                    'Commerce stock binding requires valid identities and approved SKU units',
                  );
                if (
                  !(await validateCommerceStockBindingTargets({
                    database,
                    tenantId: context.tenantId,
                    binding,
                    validateLocation,
                  }))
                ) {
                  throw new OperationError(
                    'conflict',
                    'The approved stock location or catalog targets are no longer available.',
                  );
                }
                const scope = {
                  database,
                  invoke: transaction.invoke.bind(transaction),
                };
                const orderInput = input as unknown as CommerceOrderActionInput;
                switch (name) {
                  case 'createDraftOrder':
                    return {
                      ...(await createMarketDraftOrder(
                        scope,
                        principal,
                        binding,
                        input as unknown as CommerceMarketDraftInput,
                      )),
                    };
                  case 'changeDraftOrder':
                    return {
                      ...(await changeMarketDraftOrder(
                        scope,
                        principal,
                        binding,
                        input as unknown as CommerceMarketDraftChangeInput,
                      )),
                    };
                  case 'cancelDraftOrder':
                    return {
                      ...(await cancelMarketDraftOrder(
                        scope,
                        principal,
                        binding,
                        orderInput,
                      )),
                    };
                  case 'reverseMarketSale':
                    return {
                      ...(await reverseMarketSale(
                        scope,
                        principal,
                        binding,
                        orderInput,
                      )),
                    };
                  case 'createDraftPurchaseOrder':
                    return {
                      ...(await createStockedDraftPurchaseOrder(
                        scope,
                        principal,
                        binding,
                        input as unknown as CommercePurchaseDraftInput,
                      )),
                    };
                  case 'postMarketSale':
                    return {
                      ...(await postMarketSale(
                        scope,
                        principal,
                        binding,
                        orderInput,
                      )),
                    };
                  case 'acceptWarehouseSale':
                    return {
                      ...(await acceptWarehouseSale(
                        scope,
                        principal,
                        binding,
                        orderInput,
                      )),
                    };
                  case 'shipWarehouseFulfillment':
                    return {
                      ...(await shipWarehouseFulfillment(
                        scope,
                        principal,
                        binding,
                        input as unknown as ShipPostedOrderInput,
                      )),
                    };
                  case 'issueStockedPurchaseOrder':
                    return {
                      ...(await issueStockedPurchaseOrder(
                        scope,
                        principal,
                        binding,
                        orderInput,
                      )),
                    };
                  case 'receiveStockedPurchaseLine':
                    return {
                      ...(await receiveStockedPurchaseLine(
                        scope,
                        principal,
                        binding,
                        input as unknown as ReceivePurchaseOrderLineInput,
                      )),
                    };
                }
              },
            );
          } catch (error) {
            if (error instanceof CommerceDraftOperationConflictError)
              throw new OperationError('conflict', error.message);
            if (error instanceof MoneyValidationError)
              throw new OperationError('invalid', error.publicMessage);
            throw error;
          }
        },
      }) as OperationSurface<string>;
    },
  };
}
