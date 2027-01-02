import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import {
  createOperationSurface,
  type HostOperationDefinition,
  type OperationContext,
  OperationError,
  type OperationSchema,
  type OperationSurface,
  type RecipeSurfaceCheckAnswer,
  type RecipeSurfaceDefinition,
  type RecipeSurfaceFactory,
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
  type CommerceRecipeStockBinding,
  type CommerceStockLocationValidator,
  normalizeCommerceRecipeStockBinding,
  normalizeCommerceStockBindingSettings,
  openOrderCodeReason,
  validateCommerceStockBindingSettings,
  validateCommerceStockBindingTargets,
} from './order-stock-binding.js';
import { commerceStockForms } from './order-stock-forms.js';
import {
  acceptWarehouseSale,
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

/** The binding slot every Commerce stock recipe declares. */
const STOCK_BINDING = 'stock';
/**
 * The question the stock provider answers: is this location one of the
 * tenant's active stock locations? Inventory's stock recipe answers it.
 */
const STOCK_LOCATION_CHECK = '@happyvertical/smrt-inventory:stock-location';
/**
 * The question Products asks before it changes a stock item's code. Commerce
 * objects while an order that copied the code is still a draft.
 */
const CODE_CHANGE_CHECK = '@happyvertical/smrt-products:sku-code-change';

type AskSibling = (
  name: string,
  subject: Readonly<Record<string, unknown>>,
) => Promise<RecipeSurfaceCheckAnswer>;

/** The stock provider's own answer about a location, asked through the host. */
const locationValidator =
  (ask: AskSibling): CommerceStockLocationValidator =>
  async ({ locationId }) => {
    const answer = await ask(STOCK_LOCATION_CHECK, { locationId });
    // No provider answered: nothing vouches for the location.
    return answer.answered && !answer.reason;
  };

/**
 * One Commerce stock recipe's operations for a host to mount. The host
 * supplies the owner-approved stock settings (`bindingSettings`) and the
 * sibling recipes' answers (`check`); nothing else is wired per package.
 */
function stockRecipeSurface(
  recipeId: CommerceStockRecipeId,
): RecipeSurfaceFactory {
  return (factoryHost): RecipeSurfaceDefinition => {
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
      forms: commerceStockForms.filter((form) => form.recipeId === recipeId),
      checks: {
        [CODE_CHANGE_CHECK]: async ({ database, tenantId, subject }) =>
          typeof subject.skuId === 'string'
            ? openOrderCodeReason({
                database: database as DatabaseInterface,
                tenantId,
                skuId: subject.skuId,
              })
            : undefined,
      },
      bindings: {
        [STOCK_BINDING]: {
          normalize: normalizeCommerceStockBindingSettings,
          validate: ({ database, tenantId, settings, check }) =>
            validateCommerceStockBindingSettings({
              database: database as DatabaseInterface,
              tenantId,
              settings,
              validateLocation: locationValidator(check),
            }),
        },
      },
      async create(host: CommerceStockRecipeHost, hooks) {
        return createOperationSurface<OperationName>({
          ...hooks,
          operations,
          async run(name, context, input) {
            const { bindingSettings, check } = factoryHost;
            if (typeof check !== 'function')
              throw new OperationError(
                'unavailable',
                'Commerce stock requires a host that asks the stock provider about its location',
              );
            if (typeof bindingSettings !== 'function')
              throw new OperationError(
                'unavailable',
                'Commerce stock requires a host that keeps the approved stock settings',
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
                  const saved = await bindingSettings({
                    recipeId,
                    bindingId: STOCK_BINDING,
                    context,
                    database,
                  });
                  if (saved === null || saved === undefined)
                    throw new OperationError(
                      'unavailable',
                      'Approve a stock location and product units before posting.',
                    );
                  // Settings a host saved under its own binding identity keep
                  // it; plain saved settings get the native one.
                  const binding =
                    normalizeCommerceRecipeStockBinding(saved) ??
                    normalizeCommerceStockBindingSettings(saved);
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
                      validateLocation: locationValidator((asked, subject) =>
                        check({ name: asked, subject, context, database }),
                      ),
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
                  const orderInput =
                    input as unknown as CommerceOrderActionInput;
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
  };
}

/** `commerce.market-stock`: named by `MarketStockRecipe.operationSurface`. */
export const commerceMarketStockRecipeSurface: RecipeSurfaceFactory =
  stockRecipeSurface('commerce.market-stock');
/** `commerce.warehouse-stock`: named by `WarehouseStockRecipe.operationSurface`. */
export const commerceWarehouseStockRecipeSurface: RecipeSurfaceFactory =
  stockRecipeSurface('commerce.warehouse-stock');
/** `commerce.purchase-stock`: named by `PurchaseStockRecipe.operationSurface`. */
export const commercePurchaseStockRecipeSurface: RecipeSurfaceFactory =
  stockRecipeSurface('commerce.purchase-stock');

/** The three stock recipes' factories by recipe id, for a host that mounts by id. */
export const commerceStockRecipeSurfaces: Readonly<
  Record<CommerceStockRecipeId, RecipeSurfaceFactory>
> = {
  'commerce.market-stock': commerceMarketStockRecipeSurface,
  'commerce.warehouse-stock': commerceWarehouseStockRecipeSurface,
  'commerce.purchase-stock': commercePurchaseStockRecipeSurface,
};

/**
 * Direct callers supply a named approval and the installed provider's validator.
 * Hosts discovering the recipe from its manifest use the factories above.
 */
export function commerceStockRecipeSurface(
  recipeId: CommerceStockRecipeId,
  loadApprovedBinding: (
    context: OperationContext,
    database: DatabaseInterface,
  ) => Promise<CommerceRecipeStockBinding>,
  validateLocation: CommerceStockLocationValidator,
): RecipeSurfaceDefinition {
  return commerceStockRecipeSurfaces[recipeId]({
    resolveActorProfileId: () => null,
    ...(typeof loadApprovedBinding === 'function' && {
      bindingSettings: async ({ context, database }) => {
        const binding = normalizeCommerceRecipeStockBinding(
          await loadApprovedBinding(context, database as DatabaseInterface),
        );
        if (!binding)
          throw new OperationError(
            'invalid',
            'Commerce stock binding requires valid identities and approved SKU units',
          );
        return binding;
      },
    }),
    ...(typeof validateLocation === 'function' && {
      check: async ({ name, subject, context, database }) => {
        if (
          name !== STOCK_LOCATION_CHECK ||
          typeof subject.locationId !== 'string'
        )
          return { answered: false };
        const active = await validateLocation({
          database: database as DatabaseInterface,
          tenantId: context.tenantId,
          locationId: subject.locationId,
        });
        return active === true
          ? { answered: true }
          : { answered: true, reason: 'That stock location is not available.' };
      },
    }),
  });
}
