import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { OperationError } from '@happyvertical/smrt-core/operation-surface';
import { isTransactionHandle } from '@happyvertical/sql/query';
import { deterministicId } from './billing/units.js';
import {
  type CommerceMarketDraftChangeInput,
  type CommerceMarketDraftInput,
  type CommerceOrderActionInput,
  type CommerceOrderPrincipal,
  type CommercePurchaseDraftInput,
  type CommerceStockLine,
  cancelStockRecipeDraft,
  changeStockRecipeDraft,
  createStockRecipeDraft,
  issuePurchaseOrder,
  postSale,
  type ReceivePurchaseOrderLineInput,
  receivePurchaseOrderLine,
  reversePostedSale,
  type ShipPostedOrderInput,
  type StockOrderComposition,
  shipPostedOrderFulfillment,
} from './order-actions.js';

import {
  type CommerceRecipeStockBinding,
  normalizeCommerceRecipeStockBinding,
} from './order-stock-binding.js';
import { acceptsLineSplit } from './order-uncounted-lines.js';

export type { CommerceRecipeStockBinding } from './order-stock-binding.js';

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
  const normalized = normalizeCommerceRecipeStockBinding(binding);
  if (!normalized)
    throw new OperationError(
      'invalid',
      'Commerce stock binding requires valid identities and approved SKU units',
    );
  const skuUnits = Object.entries(normalized.skuUnits).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  const identity = [policy, normalized.id, normalized.locationId];
  const [key, legacyKey] = await Promise.all([
    deterministicId(['commerce-order-composition-v2', ...identity]),
    deterministicId([
      'commerce-order-composition-v1',
      ...identity,
      JSON.stringify(skuUnits),
    ]),
  ]);
  const approvedUnits = new Map(skuUnits);
  // A sale may carry labour, a service or a fee beside its stock lines.
  const linePolicy =
    policy === 'purchase-receipt' || policy === 'purchase-draft'
      ? 'counted-lines-only'
      : 'with-uncounted-lines';
  const composition: StockOrderComposition = {
    key,
    legacyKey,
    checkLines(lines, unlinkedLineCount = 0) {
      if (!acceptsLineSplit(linePolicy, lines.length, unlinkedLineCount))
        throw new OperationError(
          'invalid',
          'Each Commerce order line requires an approved SKU and unit',
        );
      for (const line of lines) {
        // A draft keeps every line; one that is not counted has no unit to check.
        if (
          line.stockCounted === false &&
          linePolicy === 'with-uncounted-lines'
        )
          continue;
        if (approvedUnits.get(line.skuId) !== line.unit)
          throw new OperationError(
            'invalid',
            'A product on this order has no unit in your recording settings, or a different one. Set the unit there, or change the order',
          );
      }
    },
  };
  return {
    composition,
    locationId: normalized.locationId,
    skuUnits: approvedUnits,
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
    approved.composition,
  );
}

/** Correct a market order draft. Its lines take the units approved now. */
export async function changeMarketDraftOrder(
  scope: CommerceRecipeStockScope,
  principal: CommerceOrderPrincipal,
  binding: CommerceRecipeStockBinding,
  input: CommerceMarketDraftChangeInput,
) {
  const approved = await recipeContext(scope, binding, 'market-draft');
  return changeStockRecipeDraft(
    scope.database,
    principal,
    input,
    approved.skuUnits,
    approved.composition,
  );
}

/** Undoing follows the recorded lines, whatever units are approved today. */
function withoutLineChecks({
  composition,
}: Awaited<ReturnType<typeof recipeContext>>): StockOrderComposition {
  return { ...composition, checkLines: () => undefined };
}

/** Cancel a market order draft, even one that can no longer be posted. */
export async function cancelMarketDraftOrder(
  scope: CommerceRecipeStockScope,
  principal: CommerceOrderPrincipal,
  binding: CommerceRecipeStockBinding,
  input: CommerceOrderActionInput,
) {
  return cancelStockRecipeDraft(
    scope.database,
    principal,
    input,
    withoutLineChecks(await recipeContext(scope, binding, 'market-draft')),
  );
}

/** Undo a posted market sale and put its stock back in the owning transaction. */
export async function reverseMarketSale(
  scope: CommerceRecipeStockScope,
  principal: CommerceOrderPrincipal,
  binding: CommerceRecipeStockBinding,
  input: CommerceOrderActionInput,
) {
  const approved = await recipeContext(scope, binding, 'market-sale');
  const result = await reversePostedSale(
    scope.database,
    principal,
    input,
    withoutLineChecks(approved),
  );
  const { receipt } = result;
  if (!result.replayed)
    for (const line of receipt.lines)
      await scope.invoke(
        'stock',
        'receive',
        await movement('receive', receipt, approved, line, 'sale-reversal'),
      );
  return result;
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
    approved.composition,
  );
}

type ApprovedStock = Awaited<ReturnType<typeof recipeContext>>;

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
  reasonCode = operation === 'receive' ? 'purchase' : 'sale',
): Promise<CommerceRecipeStockMovement> {
  return {
    operationId: await stockOperationId(operation, receipt.id, line.lineId),
    skuId: line.skuId,
    locationId: approved.locationId,
    qty: line.quantity,
    effectiveAt: receipt.effectiveAt,
    sourceType: 'CommerceOrderAction',
    sourceId: receipt.id,
    reasonCode,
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
    approved.composition,
  );
  const { receipt } = result;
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
    approved.composition,
  );
  const { receipt } = result;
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
  return issuePurchaseOrder(
    scope.database,
    principal,
    {
      ...input,
      locationId: approved.locationId,
    },
    approved.composition,
  );
}

/** Record the explicit delivered quantity and receive it through the approved port. */
export async function receiveStockedPurchaseLine(
  scope: CommerceRecipeStockScope,
  principal: CommerceOrderPrincipal,
  binding: CommerceRecipeStockBinding,
  input: ReceivePurchaseOrderLineInput,
) {
  const approved = await recipeContext(scope, binding, 'purchase-receipt');
  approved.composition.checkLines([input]);
  if (input.locationId !== approved.locationId)
    throw new OperationError(
      'invalid',
      'Purchase receipt location must match the approved stock binding',
    );
  const result = await receivePurchaseOrderLine(
    scope.database,
    principal,
    input,
    approved.composition,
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
