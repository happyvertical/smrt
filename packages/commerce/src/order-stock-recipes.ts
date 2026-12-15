import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { OperationError } from '@happyvertical/smrt-core/operation-surface';
import { isTransactionHandle } from '@happyvertical/sql/query';
import { deterministicId } from './billing/units.js';
import {
  type CommerceMarketDraftInput,
  type CommerceOrderActionInput,
  type CommerceOrderPrincipal,
  type CommercePurchaseDraftInput,
  type CommerceStockLine,
  createStockRecipeDraft,
  issuePurchaseOrder,
  postSale,
  type ReceivePurchaseOrderLineInput,
  receivePurchaseOrderLine,
  type ShipPostedOrderInput,
  shipPostedOrderFulfillment,
} from './order-actions.js';

/** Saved provider choice and approved location and units for this stock binding. */
export interface CommerceRecipeStockBinding {
  id: string;
  locationId: string;
  skuUnits: Readonly<Record<string, string>>;
}

export type CommerceRecipeStockOperation =
  | 'issue'
  | 'reserve'
  | 'fulfill'
  | 'receive';

/** Stock interface v1 arguments, with custody supplied by the bound runtime. */
export type CommerceRecipeStockMovement = {
  operationId: string;
  skuId: string;
  locationId: string;
  qty: number;
  effectiveAt: string;
  sourceType: 'CommerceOrderAction';
  sourceId: string;
  reasonCode: string;
  reservationOperationId?: string;
};

/** Trusted host transaction and its scoped sibling operation invoker. */
export interface CommerceRecipeStockScope {
  database: DatabaseInterface;
  invoke(
    bindingId: 'stock',
    operation: CommerceRecipeStockOperation,
    input: CommerceRecipeStockMovement,
  ): Promise<unknown>;
}

type Policy =
  | 'market-sale'
  | 'warehouse-sale'
  | 'purchase-receipt'
  | 'market-draft'
  | 'purchase-draft';

function validateId(value: string): void {
  if (typeof value !== 'string' || !value || value.trim() !== value)
    throw new OperationError(
      'invalid',
      'Commerce stock binding requires valid identities and units',
    );
}

async function recipeContext(
  scope: CommerceRecipeStockScope,
  binding: CommerceRecipeStockBinding,
  policy: Policy,
) {
  if (!isTransactionHandle(scope.database))
    throw new OperationError(
      'invalid',
      'Commerce stock recipes require a trusted database transaction',
    );
  validateId(binding.id);
  validateId(binding.locationId);
  const skuUnits = Object.entries(binding.skuUnits).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  if (!skuUnits.length)
    throw new OperationError(
      'invalid',
      'Commerce stock binding requires approved SKU units',
    );
  for (const [skuId, unit] of skuUnits) {
    validateId(skuId);
    validateId(unit);
  }
  const compositionKey = await deterministicId([
    'commerce-order-composition-v1',
    policy,
    binding.id,
    binding.locationId,
    JSON.stringify(skuUnits),
  ]);
  return {
    compositionKey,
    locationId: binding.locationId,
    skuUnits: new Map(skuUnits),
  };
}

/** Create a market order draft without posting any stock movement. */
export async function createMarketDraftOrder(
  scope: CommerceRecipeStockScope,
  principal: CommerceOrderPrincipal,
  binding: CommerceRecipeStockBinding,
  input: CommerceMarketDraftInput,
) {
  const approved = await recipeContext(scope, binding, 'market-draft');
  return createStockRecipeDraft(
    scope.database,
    principal,
    input,
    'market-order-draft',
    approved.skuUnits,
    approved.compositionKey,
  );
}

/** Create a purchase order draft without issuing it or receiving stock. */
export async function createStockedDraftPurchaseOrder(
  scope: CommerceRecipeStockScope,
  principal: CommerceOrderPrincipal,
  binding: CommerceRecipeStockBinding,
  input: CommercePurchaseDraftInput,
) {
  const approved = await recipeContext(scope, binding, 'purchase-draft');
  return createStockRecipeDraft(
    scope.database,
    principal,
    input,
    'purchase-order-draft',
    approved.skuUnits,
    approved.compositionKey,
  );
}

type ApprovedStock = Awaited<ReturnType<typeof recipeContext>>;

function requireApprovedLines(
  approved: ApprovedStock,
  lines: readonly Pick<CommerceStockLine, 'skuId' | 'unit'>[],
  unlinkedLineCount = 0,
): void {
  if (!lines.length || unlinkedLineCount !== 0)
    throw new OperationError(
      'invalid',
      'Each Commerce order line requires an approved SKU and unit',
    );
  for (const line of lines) {
    if (approved.skuUnits.get(line.skuId) !== line.unit)
      throw new OperationError(
        'invalid',
        'Commerce order SKU and unit must match the approved stock binding',
      );
  }
}

async function stockOperationId(
  operation: CommerceRecipeStockOperation,
  receiptId: string,
  lineId: string,
): Promise<string> {
  return deterministicId([
    'commerce-stock-effect-v1',
    operation,
    receiptId,
    lineId,
  ]);
}

async function movement(
  operation: CommerceRecipeStockOperation,
  receipt: { id: string; effectiveAt: string },
  approved: ApprovedStock,
  line: CommerceStockLine,
): Promise<CommerceRecipeStockMovement> {
  return {
    operationId: await stockOperationId(operation, receipt.id, line.lineId),
    skuId: line.skuId,
    locationId: approved.locationId,
    qty: line.quantity,
    effectiveAt: receipt.effectiveAt,
    sourceType: 'CommerceOrderAction',
    sourceId: receipt.id,
    reasonCode: operation === 'receive' ? 'purchase' : 'sale',
  };
}

async function postStockedSale(
  scope: CommerceRecipeStockScope,
  principal: CommerceOrderPrincipal,
  binding: CommerceRecipeStockBinding,
  input: CommerceOrderActionInput,
  policy: 'market-sale' | 'warehouse-sale',
  operation: 'issue' | 'reserve',
) {
  const approved = await recipeContext(scope, binding, policy);
  const result = await postSale(
    scope.database,
    principal,
    input,
    approved.compositionKey,
  );
  const { receipt } = result;
  requireApprovedLines(
    approved,
    receipt.lines,
    receipt.unlinkedLineCount ?? -1,
  );
  if (!result.replayed) {
    for (const line of receipt.lines)
      await scope.invoke(
        'stock',
        operation,
        await movement(operation, receipt, approved, line),
      );
  }
  return result;
}

/** Post a market order and issue its available stock in the owning transaction. */
export function postMarketSale(
  scope: CommerceRecipeStockScope,
  principal: CommerceOrderPrincipal,
  binding: CommerceRecipeStockBinding,
  input: CommerceOrderActionInput,
) {
  return postStockedSale(
    scope,
    principal,
    binding,
    input,
    'market-sale',
    'issue',
  );
}

/** Accept a warehouse order and reserve its available stock for later shipment. */
export function acceptWarehouseSale(
  scope: CommerceRecipeStockScope,
  principal: CommerceOrderPrincipal,
  binding: CommerceRecipeStockBinding,
  input: CommerceOrderActionInput,
) {
  return postStockedSale(
    scope,
    principal,
    binding,
    input,
    'warehouse-sale',
    'reserve',
  );
}

/** Ship a saved warehouse fulfillment and consume the exact committed reservations. */
export async function shipWarehouseFulfillment(
  scope: CommerceRecipeStockScope,
  principal: CommerceOrderPrincipal,
  binding: CommerceRecipeStockBinding,
  input: ShipPostedOrderInput,
) {
  const approved = await recipeContext(scope, binding, 'warehouse-sale');
  const result = await shipPostedOrderFulfillment(
    scope.database,
    principal,
    input,
    approved.compositionKey,
  );
  const { receipt } = result;
  requireApprovedLines(approved, receipt.lines);
  if (!result.replayed) {
    for (const line of receipt.lines) {
      await scope.invoke('stock', 'fulfill', {
        ...(await movement('fulfill', receipt, approved, line)),
        sourceId: receipt.saleActionId,
        reservationOperationId: await stockOperationId(
          'reserve',
          receipt.saleActionId,
          line.lineId,
        ),
      });
    }
  }
  return result;
}

/** Issue a PO to its vendor and retain the approved location for later receipts. */
export async function issueStockedPurchaseOrder(
  scope: CommerceRecipeStockScope,
  principal: CommerceOrderPrincipal,
  binding: CommerceRecipeStockBinding,
  input: CommerceOrderActionInput,
) {
  const approved = await recipeContext(scope, binding, 'purchase-receipt');
  const result = await issuePurchaseOrder(
    scope.database,
    principal,
    {
      ...input,
      locationId: approved.locationId,
    },
    approved.compositionKey,
  );
  requireApprovedLines(
    approved,
    result.receipt.lines,
    result.receipt.unlinkedLineCount ?? -1,
  );
  return result;
}

/** Record the explicit delivered quantity and receive it through the approved port. */
export async function receiveStockedPurchaseLine(
  scope: CommerceRecipeStockScope,
  principal: CommerceOrderPrincipal,
  binding: CommerceRecipeStockBinding,
  input: ReceivePurchaseOrderLineInput,
) {
  const approved = await recipeContext(scope, binding, 'purchase-receipt');
  requireApprovedLines(approved, [input]);
  if (input.locationId !== approved.locationId)
    throw new OperationError(
      'invalid',
      'Purchase receipt location must match the approved stock binding',
    );
  const result = await receivePurchaseOrderLine(
    scope.database,
    principal,
    input,
    approved.compositionKey,
  );
  if (!result.replayed) {
    await scope.invoke(
      'stock',
      'receive',
      await movement('receive', result.receipt, approved, result.receipt.line),
    );
  }
  return result;
}
