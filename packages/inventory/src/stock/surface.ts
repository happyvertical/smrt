import type { DatabaseConfig } from '@happyvertical/smrt-core';
import {
  createOperationSurface,
  OperationError,
  type OperationSurfaceOptions,
  type RecipeSurfaceDefinition,
  type RecipeSurfaceFactory,
  type RecipeSurfaceFactoryHost,
} from '@happyvertical/smrt-core/operation-surface';
import {
  getCurrentTenant,
  isSystemContext,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { isTransactionHandle } from '@happyvertical/sql/query';
import { LotMismatchError, LotNotFoundError } from '../services/lot-errors.js';
import {
  createStockService,
  InsufficientStockError,
  type StockCorrectionInput,
  type StockFulfillmentInput,
  type StockIssueInput,
  StockOperationConflictError,
  StockPostingTargetError,
  StockPostingValidationError,
  type StockReceiptInput,
  StockReservationConflictError,
  type StockReservationInput,
  StockTransactionRequiredError,
} from '../services/StockService.js';
import { isActiveInventoryStockLocation } from './binding-target.js';
import { inventoryStockForms } from './forms.js';
import { setupStockLocation } from './location-setup.js';
import {
  INVENTORY_STOCK_OPERATIONS,
  type InventoryStockOperationName,
} from './operations.js';

/**
 * What the stock recipe needs from its host: core's one host contract for a
 * recipe surface. Kept as a name of its own for callers that import it.
 */
export type InventoryStockRecipeOptions = RecipeSurfaceFactoryHost;

/**
 * What the stock surface needs from its host: the trusted caller's Profile id
 * (`resolveActorProfileId`; no id in the payload is used) and, for a composed
 * participant, `requireTransaction`. A caller the host has no Profile for
 * (a null or blank answer) is refused and nothing is written, unless the host
 * set `allowUnattributed`: then the movement is written with no Profile.
 */
export interface InventoryStockSurfaceOptions
  extends RecipeSurfaceFactoryHost,
    Pick<
      OperationSurfaceOptions<InventoryStockOperationName>,
      'permit' | 'around' | 'runScoped'
    > {
  database: () => DatabaseConfig | Promise<DatabaseConfig>;
}

export function createInventoryStockSurface(
  options: InventoryStockSurfaceOptions,
) {
  return createOperationSurface<InventoryStockOperationName>({
    operations: INVENTORY_STOCK_OPERATIONS,
    permit: options.permit,
    around: options.around,
    runScoped: options.runScoped,
    async run(name, context, input) {
      const active = getCurrentTenant();
      if (
        isSystemContext() ||
        (active && active.tenantId !== context.tenantId)
      ) {
        throw new OperationError(
          'forbidden',
          'Stock operation is outside the active tenant.',
        );
      }
      if (name === 'setupLocation') {
        if (
          context.actor.type !== 'user' ||
          (active?.userId && active.userId !== context.actor.id)
        )
          throw new OperationError(
            'forbidden',
            'Location setup needs a permitted owner.',
          );
        return withTenant(
          { tenantId: context.tenantId, userId: context.actor.id },
          async () => ({
            ...(await setupStockLocation(
              await options.database(),
              context,
              input,
            )),
          }),
        );
      }
      return withTenant({ tenantId: context.tenantId }, async () => {
        const db = await options.database();
        if (options.requireTransaction && !isTransactionHandle(db)) {
          throw new OperationError(
            'unavailable',
            'The host did not supply an active stock transaction.',
          );
        }
        // The host's answer, never the payload's. None refuses the caller,
        // unless the host said it keeps its own record of who acted: then the
        // movement carries no Profile.
        const resolved = await options.resolveActorProfileId(context, db);
        const actorProfileId = resolved?.trim() ? resolved : null;
        if (!actorProfileId && !options.allowUnattributed) {
          throw new OperationError(
            'forbidden',
            'The stock operation requires an attributed profile.',
          );
        }
        const stock = await createStockService({ db });
        const posting = { ...input, actorProfileId };
        try {
          switch (name) {
            case 'postReceipt':
              return {
                ...(await stock.postReceipt(
                  posting as unknown as StockReceiptInput,
                )),
              };
            case 'postCorrection':
              return {
                ...(await stock.postCorrection(
                  posting as unknown as StockCorrectionInput,
                )),
              };
            case 'postIssue':
              return {
                ...(await stock.postIssue(
                  posting as unknown as StockIssueInput,
                )),
              };
            case 'postReservation':
              return {
                ...(await stock.postReservation(
                  posting as unknown as StockReservationInput,
                )),
              };
            case 'postFulfillment':
              return {
                ...(await stock.postFulfillment(
                  posting as unknown as StockFulfillmentInput,
                )),
              };
          }
        } catch (error) {
          if (error instanceof StockPostingValidationError)
            throw new OperationError('invalid', error.message);
          if (
            error instanceof StockPostingTargetError ||
            error instanceof LotNotFoundError ||
            error instanceof LotMismatchError
          ) {
            throw new OperationError(
              'not_found',
              'Stock item, location, or lot is unavailable in this tenant.',
            );
          }
          if (error instanceof InsufficientStockError)
            throw new OperationError(
              'conflict',
              'Insufficient stock for this operation.',
            );
          if (
            error instanceof StockOperationConflictError ||
            error instanceof StockReservationConflictError
          ) {
            throw new OperationError('conflict', error.message);
          }
          if (error instanceof StockTransactionRequiredError)
            throw new OperationError('unavailable', error.message);
          throw error;
        }
      });
    },
  });
}

/**
 * The question the stock recipe answers for other packages: is
 * `subject.locationId` an active stock location of this tenant? Asked through
 * the host's `check` (core `RecipeSurfaceFactoryHost`).
 */
export const INVENTORY_STOCK_LOCATION_CHECK =
  '@happyvertical/smrt-inventory:stock-location';

/**
 * The stock recipe's operations for a host to mount. `StockRecipe` names this
 * export in `static operationSurface`, so a host finds it from the manifest.
 */
export const inventoryStockRecipeSurface: RecipeSurfaceFactory = (
  factoryHost,
): RecipeSurfaceDefinition => {
  return {
    recipeId: 'inventory.stock',
    operations: INVENTORY_STOCK_OPERATIONS,
    permissions: INVENTORY_STOCK_OPERATIONS.map(
      ({ permission, description }) => ({
        slug: permission,
        name: description,
        description,
        category: 'inventory',
      }),
    ),
    forms: inventoryStockForms,
    // Another package asks here whether a location it was told to use is
    // one of this tenant's active stock locations.
    checks: {
      [INVENTORY_STOCK_LOCATION_CHECK]: async ({
        database,
        tenantId,
        subject,
      }) =>
        typeof subject.locationId === 'string' &&
        (await isActiveInventoryStockLocation({
          database: database as DatabaseInterface,
          tenantId,
          locationId: subject.locationId,
        }))
          ? undefined
          : 'That stock location is not available.',
    },
    async create(host, hooks) {
      return createInventoryStockSurface({
        resolveActorProfileId: (context, database) =>
          factoryHost.resolveActorProfileId(context, database),
        requireTransaction: factoryHost.requireTransaction,
        allowUnattributed: factoryHost.allowUnattributed,
        ...hooks,
        database: async () => (await host.database()) as DatabaseConfig,
      });
    },
  };
};
