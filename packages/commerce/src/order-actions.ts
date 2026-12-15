import { ObjectRegistry } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { getTenantId } from '@happyvertical/smrt-tenancy';
import { deterministicId } from './billing/units.js';
import { FulfillmentCollection } from './collections/FulfillmentCollection.js';
import { FulfillmentLineItemCollection } from './collections/FulfillmentLineItemCollection.js';
import { withLockedContract } from './contract-money.js';
import {
  COMMERCE_ORDER_ACTION_WRITE,
  CommerceOrderAction,
  CommerceOrderActionCollection,
} from './models/CommerceOrderAction.js';
import { Order, PurchaseOrder } from './models/Contract.js';
import type { ContractLineItem } from './models/ContractLineItem.js';
import { MoneyValidationError, numberDecimal } from './money.js';
import { withTenantMoneyRuntime } from './tenant-money-barrier.js';
import {
  ContractStatus,
  FulfillmentStatus,
  FulfillmentType,
} from './types/index.js';

/** Trusted identity supplied by the authorized host, separately from command input. */
export interface CommerceOrderPrincipal {
  tenantId: string;
  actorId: string;
}

/** Source identity, order, and UTC effective instant for an order command. */
export interface CommerceOrderActionInput {
  operationId: string;
  contractId: string;
  effectiveAt: string;
}

/** An approved receiving location can be recorded on the issue action. */
export interface IssuePurchaseOrderInput extends CommerceOrderActionInput {
  locationId?: string;
}

/** Explicit evidence of the quantity actually received on one issued line. */
export interface ReceivePurchaseOrderLineInput
  extends CommerceOrderActionInput {
  lineId: string;
  skuId: string;
  unit: string;
  locationId: string;
  quantity: number;
}

/** Frozen Commerce line identity and quantity for recipe-owned effects. */
export interface CommerceStockLine {
  lineId: string;
  skuId: string;
  unit: string;
  quantity: number;
}

interface ActionReceiptBase
  extends CommerceOrderActionInput,
    CommerceOrderPrincipal {
  id: string;
  /** Opaque identity of the trusted recipe scope when composed. */
  compositionKey?: string;
}

export interface SalePostReceipt extends ActionReceiptBase {
  kind: 'sale-post';
  lines: CommerceStockLine[];
  unlinkedLineCount?: number;
}

export interface PurchaseIssueReceipt extends ActionReceiptBase {
  kind: 'purchase-issue';
  locationId: string | null;
  lines: CommerceStockLine[];
  unlinkedLineCount?: number;
}

export interface PurchaseLineReceipt extends ActionReceiptBase {
  kind: 'purchase-receive';
  issueId: string;
  line: CommerceStockLine & { locationId: string };
  remainingQuantity: number;
}

export interface ShipPostedOrderInput extends CommerceOrderActionInput {
  fulfillmentId: string;
}

export interface ShipPostedOrderReceipt extends ActionReceiptBase {
  kind: 'fulfillment-ship';
  fulfillmentId: string;
  saleActionId: string;
  lines: CommerceStockLine[];
}

/** Immutable action evidence; exact replay returns the original receipt. */
export interface CommerceOrderActionResult<Receipt> {
  receipt: Receipt;
  replayed: boolean;
}

type Receipt =
  | SalePostReceipt
  | PurchaseIssueReceipt
  | PurchaseLineReceipt
  | ShipPostedOrderReceipt;
type ReceiptFor<Kind> = Extract<Receipt, { kind: Kind }>;
type ActionRequest =
  | { kind: 'sale-post' }
  | { kind: 'fulfillment-ship'; fulfillmentId: string }
  | { kind: 'purchase-issue'; locationId: string | null }
  | {
      kind: 'purchase-receive';
      line: CommerceStockLine & { locationId: string };
    };

const QUANTITY_SCALE = 1_000_000n;

function invalid(message: string): never {
  throw new MoneyValidationError('INVALID_MONEY_INPUT', message);
}

function identifier(value: string, label: string): string {
  if (typeof value !== 'string' || value.trim() !== value || !value)
    invalid(`${label} must be a nonempty trimmed string`);
  return value;
}

function effectiveInstant(value: string): string {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(value)
  )
    invalid('Effective time must be an ISO 8601 UTC instant');
  const date = new Date(value);
  const expected = value.length === 20 ? value.replace(/Z$/, '.000Z') : value;
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== expected)
    invalid('Effective time must be a valid UTC instant');
  return expected;
}

function quantityUnits(quantity: number): bigint {
  const decimal = numberDecimal(quantity, 6);
  if (decimal.coefficient <= 0n) invalid('Order quantity must be positive');
  return decimal.coefficient * (QUANTITY_SCALE / decimal.scale);
}

function fromQuantityUnits(units: bigint): number {
  const fraction = (units % QUANTITY_SCALE).toString().padStart(6, '0');
  return Number(`${units / QUANTITY_SCALE}.${fraction}`);
}

async function stockLines(
  db: DatabaseInterface,
  tenantId: string,
  lines: ContractLineItem[],
): Promise<CommerceStockLine[]> {
  if (!lines.length) invalid('An order requires at least one line');
  const result: CommerceStockLine[] = [];
  const { SkuCollection } = await import(
    '@happyvertical/smrt-products/collections'
  );
  const skus = lines.some((line) => line.skuId)
    ? await SkuCollection.create({ db })
    : null;
  for (const line of lines) {
    if (line.tenantId !== tenantId)
      invalid('Order line belongs to a different tenant');
    quantityUnits(line.quantity);
    if (!line.skuId && !line.unit) continue;
    const lineId = identifier(line.id ?? '', 'Order line ID');
    const skuId = identifier(line.skuId, 'Catalog SKU ID');
    const unit = identifier(line.unit, 'Quantity unit');
    const sku = await skus?.get({ id: skuId, tenantId }, { cache: false });
    if (
      !sku ||
      sku.tenantId !== tenantId ||
      (line.productId && line.productId !== sku.productId) ||
      (line.sku && line.sku !== sku.code)
    )
      invalid('Catalog SKU does not match the tenant and order line');
    result.push({ lineId, skuId, unit, quantity: line.quantity });
  }
  return result;
}

function retainedReceipt<Kind extends Receipt['kind']>(
  row: CommerceOrderAction,
  kind: Kind,
): ReceiptFor<Kind> {
  const receipt: Receipt = JSON.parse(row.receiptJson);
  if (receipt.kind !== kind || receipt.id !== row.id)
    invalid('Stored order action evidence does not match its identity');
  return receipt as ReceiptFor<Kind>;
}

async function runAction<Request extends ActionRequest>(
  root: DatabaseInterface,
  principal: CommerceOrderPrincipal,
  input: CommerceOrderActionInput,
  request: Request,
  apply: (
    db: DatabaseInterface,
    actions: CommerceOrderActionCollection,
    base: ActionReceiptBase,
  ) => Promise<{
    receipt: ReceiptFor<Request['kind']>;
    receiptSequence?: number;
    remainingUnits?: string;
  }>,
  compositionKey?: string,
): Promise<CommerceOrderActionResult<ReceiptFor<Request['kind']>>> {
  const tenantId = identifier(principal.tenantId, 'Tenant ID');
  const tenant = getTenantId();
  if (tenant && tenant !== tenantId)
    invalid('Order action belongs to a different tenant');
  const operationId = identifier(input.operationId, 'Operation ID');
  const base = {
    id: await deterministicId([
      'commerce-order-action-v1',
      tenantId,
      operationId,
    ]),
    tenantId,
    actorId: identifier(principal.actorId, 'Actor ID'),
    operationId,
    contractId: identifier(input.contractId, 'Order ID'),
    effectiveAt: effectiveInstant(input.effectiveAt),
    ...(compositionKey === undefined
      ? {}
      : { compositionKey: identifier(compositionKey, 'Composition key') }),
  };
  const requestJson = JSON.stringify({ ...base, ...request });
  return withTenantMoneyRuntime(root, tenantId, async ({ db }) => {
    const actions = await CommerceOrderActionCollection.create({ db });
    const prior = await actions.get(
      { id: base.id, tenantId },
      { cache: false },
    );
    if (prior) {
      if (prior.requestJson !== requestJson)
        invalid('Operation ID is already used by a different order action');
      return {
        receipt: retainedReceipt(prior, request.kind) as ReceiptFor<
          Request['kind']
        >,
        replayed: true,
      };
    }
    const { receipt, receiptSequence, remainingUnits } = await apply(
      db,
      actions,
      base,
    );
    const row = new (ObjectRegistry.resolveEffectiveConstructor(
      CommerceOrderAction,
    ))({
      db,
      id: base.id,
      tenantId,
      contractId: base.contractId,
      kind: request.kind,
      lineId: request.kind === 'purchase-receive' ? request.line.lineId : '',
      receiptSequence,
      remainingUnits,
      requestJson,
      receiptJson: JSON.stringify(receipt),
    });
    await row.initialize();
    await row.append(COMMERCE_ORDER_ACTION_WRITE);
    return { receipt, replayed: false };
  });
}

/** Post a draft Order and freeze its totals and linked stock lines. */
export async function postSale(
  db: DatabaseInterface,
  principal: CommerceOrderPrincipal,
  input: CommerceOrderActionInput,
  compositionKey?: string,
): Promise<CommerceOrderActionResult<SalePostReceipt>> {
  return runAction(
    db,
    principal,
    input,
    { kind: 'sale-post' } as const,
    (tx, _actions, base) =>
      withLockedContract(
        tx,
        base.tenantId,
        base.contractId,
        async (order, lines) => {
          if (
            !(order instanceof Order) ||
            order.status !== ContractStatus.DRAFT ||
            !order.customerId
          )
            invalid('Only a draft Order with a customer can be posted');
          const linkedLines = await stockLines(tx, base.tenantId, lines);
          order.status = ContractStatus.ACCEPTED;
          order.issueDate = new Date(base.effectiveAt);
          await order.save();
          return {
            receipt: {
              ...base,
              kind: 'sale-post',
              lines: linkedLines,
              unlinkedLineCount: lines.length - linkedLines.length,
            },
          };
        },
      ),
    compositionKey,
  );
}

/** Issue a draft PurchaseOrder to its vendor. This records no physical receipt. */
export async function issuePurchaseOrder(
  db: DatabaseInterface,
  principal: CommerceOrderPrincipal,
  input: IssuePurchaseOrderInput,
  compositionKey?: string,
): Promise<CommerceOrderActionResult<PurchaseIssueReceipt>> {
  const locationId =
    input.locationId === undefined
      ? null
      : identifier(input.locationId, 'Receiving location ID');
  return runAction(
    db,
    principal,
    input,
    { kind: 'purchase-issue', locationId } as const,
    (tx, _actions, base) =>
      withLockedContract(
        tx,
        base.tenantId,
        base.contractId,
        async (order, lines) => {
          if (
            !(order instanceof PurchaseOrder) ||
            order.status !== ContractStatus.DRAFT ||
            !order.vendorId
          )
            invalid('Only a draft PurchaseOrder with a vendor can be issued');
          const linkedLines = await stockLines(tx, base.tenantId, lines);
          order.status = ContractStatus.SENT;
          order.issueDate = new Date(base.effectiveAt);
          await order.save();
          return {
            receipt: {
              ...base,
              kind: 'purchase-issue',
              locationId,
              lines: linkedLines,
              unlinkedLineCount: lines.length - linkedLines.length,
            },
          };
        },
      ),
    compositionKey,
  );
}

/** Record a partial or full receipt on one line of a package-issued PurchaseOrder. */
export async function receivePurchaseOrderLine(
  db: DatabaseInterface,
  principal: CommerceOrderPrincipal,
  input: ReceivePurchaseOrderLineInput,
  compositionKey?: string,
): Promise<CommerceOrderActionResult<PurchaseLineReceipt>> {
  const line = {
    lineId: identifier(input.lineId, 'Order line ID'),
    skuId: identifier(input.skuId, 'Catalog SKU ID'),
    unit: identifier(input.unit, 'Quantity unit'),
    locationId: identifier(input.locationId, 'Receiving location ID'),
    quantity: input.quantity,
  };
  const received = quantityUnits(line.quantity);
  return runAction(
    db,
    principal,
    input,
    { kind: 'purchase-receive', line } as const,
    (tx, actions, base) =>
      withLockedContract(tx, base.tenantId, base.contractId, async (order) => {
        if (
          !(order instanceof PurchaseOrder) ||
          (order.status !== ContractStatus.SENT &&
            order.status !== ContractStatus.ACCEPTED)
        )
          invalid('Only an issued or accepted PurchaseOrder can be received');
        const scope = { tenantId: base.tenantId, contractId: base.contractId };
        const issue = await actions.get(
          { ...scope, kind: 'purchase-issue' },
          { cache: false },
        );
        if (!issue) invalid('PurchaseOrder has no Commerce issue evidence');
        const issued = retainedReceipt(issue, 'purchase-issue');
        if (issued.compositionKey !== base.compositionKey)
          invalid(
            'Receipt must use the same approved context as the PurchaseOrder issue',
          );
        const scheduled = issued.lines.find(
          (ordered) => ordered.lineId === line.lineId,
        );
        if (
          !scheduled ||
          scheduled.skuId !== line.skuId ||
          scheduled.unit !== line.unit ||
          issued.locationId !== line.locationId
        )
          invalid(
            'Receipt must match the issued line SKU, unit and receiving location',
          );
        if (base.effectiveAt < issued.effectiveAt)
          invalid('Receipt effective time cannot precede PurchaseOrder issue');

        const [last] = await actions.list({
          where: { ...scope, kind: 'purchase-receive', lineId: line.lineId },
          orderBy: 'receiptSequence DESC',
          limit: 1,
        });
        const remaining =
          (last
            ? BigInt(last.remainingUnits)
            : quantityUnits(scheduled.quantity)) - received;
        if (remaining < 0n)
          invalid('Receipt quantity exceeds the outstanding order quantity');

        return {
          receipt: {
            ...base,
            kind: 'purchase-receive',
            issueId: issued.id,
            line,
            remainingQuantity: fromQuantityUnits(remaining),
          },
          remainingUnits: remaining.toString(),
          receiptSequence: (last?.receiptSequence ?? 0) + 1,
        };
      }),
    compositionKey,
  );
}

/** Ship an existing fulfillment against a posted order in its original composed scope. */
export async function shipPostedOrderFulfillment(
  db: DatabaseInterface,
  principal: CommerceOrderPrincipal,
  input: ShipPostedOrderInput,
  compositionKey: string,
): Promise<CommerceOrderActionResult<ShipPostedOrderReceipt>> {
  const fulfillmentId = identifier(input.fulfillmentId, 'Fulfillment ID');
  return runAction(
    db,
    principal,
    input,
    { kind: 'fulfillment-ship', fulfillmentId } as const,
    (tx, actions, base) =>
      withLockedContract(tx, base.tenantId, base.contractId, async (order) => {
        if (
          !(order instanceof Order) ||
          order.status !== ContractStatus.ACCEPTED
        )
          invalid('Shipment requires an accepted Order');
        const sale = await actions.get(
          {
            tenantId: base.tenantId,
            contractId: base.contractId,
            kind: 'sale-post',
          },
          { cache: false },
        );
        if (!sale) invalid('Shipment requires Commerce sale evidence');
        const posted = retainedReceipt(sale, 'sale-post');
        if (posted.compositionKey !== base.compositionKey)
          invalid(
            'Shipment must use the same approved context as sale posting',
          );
        if (base.effectiveAt < posted.effectiveAt)
          invalid('Shipment effective time cannot precede sale posting');

        const fulfillment = await (
          await FulfillmentCollection.create({ db: tx })
        ).get({ id: fulfillmentId, tenantId: base.tenantId }, { cache: false });
        if (
          !fulfillment ||
          fulfillment.tenantId !== base.tenantId ||
          fulfillment.contractId !== base.contractId ||
          fulfillment.fulfillmentType !== FulfillmentType.SHIPMENT ||
          (fulfillment.status !== FulfillmentStatus.PENDING &&
            fulfillment.status !== FulfillmentStatus.PROCESSING)
        )
          invalid(
            'Shipment requires a pending or processing fulfillment for this Order',
          );
        const items = await (
          await FulfillmentLineItemCollection.create({ db: tx })
        ).findByFulfillment(fulfillmentId);
        const shippedItems = new Map(
          items.map((item) => [item.contractLineItemId, item]),
        );
        if (
          !posted.lines.length ||
          items.length !== posted.lines.length ||
          shippedItems.size !== posted.lines.length ||
          posted.lines.some((line) => {
            const item = shippedItems.get(line.lineId);
            return (
              !item ||
              item.tenantId !== base.tenantId ||
              item.quantityFulfilled !== line.quantity
            );
          })
        )
          invalid(
            'Shipment lines must exactly match posted lines and quantities',
          );

        fulfillment.markShipped();
        fulfillment.shippedAt = new Date(base.effectiveAt);
        await fulfillment.save();
        return {
          receipt: {
            ...base,
            kind: 'fulfillment-ship',
            fulfillmentId,
            saleActionId: posted.id,
            lines: posted.lines,
          },
        };
      }),
    compositionKey,
  );
}
