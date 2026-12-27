import { ObjectRegistry } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import {
  getCurrentTenant,
  getTenantId,
  isSystemContext,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import { isTransactionHandle } from '@happyvertical/sql/query';
import {
  currencyMinorUnitExponent,
  deterministicId,
  normalizeCurrency,
} from './billing/units.js';
import { ContractCollection } from './collections/ContractCollection.js';
import { ContractLineItemCollection } from './collections/ContractLineItemCollection.js';
import { CustomerCollection } from './collections/CustomerCollection.js';
import { FulfillmentCollection } from './collections/FulfillmentCollection.js';
import { FulfillmentLineItemCollection } from './collections/FulfillmentLineItemCollection.js';
import { InvoiceCollection } from './collections/InvoiceCollection.js';
import { PaymentCollection } from './collections/PaymentCollection.js';
import { VendorCollection } from './collections/VendorCollection.js';
import { withLockedContract } from './contract-money.js';
import {
  COMMERCE_ORDER_ACTION_WRITE,
  CommerceOrderAction,
  CommerceOrderActionCollection,
} from './models/CommerceOrderAction.js';
import { Order, PurchaseOrder } from './models/Contract.js';
import type { ContractLineItem } from './models/ContractLineItem.js';
import { MoneyValidationError, numberDecimal } from './money.js';
import {
  isCurrentCommerceStockProduct,
  isTenantCommerceStockSku,
} from './order-stock-binding.js';
import {
  type DraftLineStock,
  draftLineStock,
  stockCountedReader,
} from './order-uncounted-lines.js';
import { withTenantMoneyRuntime } from './tenant-money-barrier.js';
import {
  ContractStatus,
  FulfillmentStatus,
  FulfillmentType,
  InvoiceStatus,
  PaymentStatus,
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

/** A requested quantity and explicit agreed price in minor currency units. */
export interface CommerceDraftLineInput {
  skuId: string;
  quantity: number;
  unitPrice: number;
}

interface CommerceDraftInput {
  operationId: string;
  effectiveAt: string;
  currency: string;
  /** Optional operator-entered reference for recognizing this draft. */
  reference?: string;
  lines: readonly CommerceDraftLineInput[];
}

export interface CommerceMarketDraftInput extends CommerceDraftInput {
  customerId: string;
}

export interface CommercePurchaseDraftInput extends CommerceDraftInput {
  vendorId: string;
}

/** The full corrected content of a saved draft sale; anything left out is cleared. */
export interface CommerceMarketDraftChangeInput
  extends CommerceMarketDraftInput {
  contractId: string;
}

/** Frozen Commerce line identity and quantity for recipe-owned effects. */
export interface CommerceStockLine {
  lineId: string;
  skuId: string;
  unit: string;
  quantity: number;
}

/** @internal Trusted approval used only by package-native stock recipes. */
export interface StockOrderComposition {
  key: string;
  legacyKey: string;
  checkLines(
    lines: readonly (Pick<CommerceStockLine, 'skuId' | 'unit'> &
      Pick<DraftLineStock, 'stockCounted'>)[],
    unlinkedLineCount?: number,
  ): void;
}

type OrderComposition = string | StockOrderComposition;

function checkComposedLines(
  composition: OrderComposition | undefined,
  lines: readonly CommerceStockLine[],
  unlinkedLineCount?: number,
) {
  if (typeof composition === 'object')
    composition.checkLines(lines, unlinkedLineCount);
}

function matchesComposition(
  retained: string | undefined,
  current: string | undefined,
  composition: OrderComposition | undefined,
) {
  return (
    retained === current ||
    (typeof composition === 'object' && retained === composition.legacyKey)
  );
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

interface DraftReceiptBase extends ActionReceiptBase {
  status: ContractStatus.DRAFT;
  currency: string;
  reference?: string;
  partyProfileId: string | null;
  subtotal: number;
  taxAmount: number;
  totalAmount: number;
  lines: (CommerceStockLine & {
    productId: string;
    sku: string;
    description: string;
    unitPrice: number;
    /** `false` on a line whose product's stock is not counted. */
    stockCounted?: false;
  })[];
}

export interface MarketDraftReceipt extends DraftReceiptBase {
  kind: 'market-order-draft';
  customerId: string;
}

type DraftContent = Pick<
  MarketDraftReceipt,
  | 'customerId'
  | 'currency'
  | 'reference'
  | 'subtotal'
  | 'taxAmount'
  | 'totalAmount'
  | 'lines'
>;

/** A correction to a draft sale, with what the draft held before it. */
export interface MarketDraftChangeReceipt extends DraftReceiptBase {
  kind: 'market-order-change';
  customerId: string;
  previous: Omit<DraftContent, 'customerId'> & { customerId: string | null };
}

/** A draft sale closed without ever being posted. */
export interface MarketDraftCancelReceipt extends ActionReceiptBase {
  kind: 'market-order-cancel';
}

/** An undone sale, linked to the posting whose stock it puts back. */
export interface SaleReversalReceipt extends ActionReceiptBase {
  kind: 'sale-reverse';
  saleActionId: string;
  lines: CommerceStockLine[];
}

export interface PurchaseDraftReceipt extends DraftReceiptBase {
  kind: 'purchase-order-draft';
  vendorId: string;
}

/** Immutable action evidence; exact replay returns the original receipt. */
export interface CommerceOrderActionResult<Receipt> {
  receipt: Receipt;
  replayed: boolean;
}

type Receipt =
  | MarketDraftReceipt
  | PurchaseDraftReceipt
  | MarketDraftChangeReceipt
  | MarketDraftCancelReceipt
  | SaleReversalReceipt
  | SalePostReceipt
  | PurchaseIssueReceipt
  | PurchaseLineReceipt
  | ShipPostedOrderReceipt;
type ReceiptFor<Kind> = Extract<Receipt, { kind: Kind }>;
type DraftRequest = {
  currency: string;
  reference?: string;
  lines: readonly CommerceDraftLineInput[];
} & (
  | { kind: 'market-order-draft'; customerId: string }
  | { kind: 'market-order-change'; customerId: string }
  | { kind: 'purchase-order-draft'; vendorId: string }
);

type ActionRequest =
  | DraftRequest
  | { kind: 'sale-post' }
  | { kind: 'market-order-cancel' }
  | { kind: 'sale-reverse' }
  | { kind: 'fulfillment-ship'; fulfillmentId: string }
  | { kind: 'purchase-issue'; locationId: string | null }
  | {
      kind: 'purchase-receive';
      line: CommerceStockLine & { locationId: string };
    };

/** A draft request reused an identity already committed to different intent. */
export class CommerceDraftOperationConflictError extends Error {
  override name = 'CommerceDraftOperationConflictError';
}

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
  const stockCounted = await stockCountedReader(db, tenantId);
  for (const line of lines) {
    if (line.tenantId !== tenantId)
      invalid('Order line belongs to a different tenant');
    quantityUnits(line.quantity);
    if (!line.skuId && !line.unit) continue;
    const lineId = identifier(line.id ?? '', 'Order line ID');
    const skuId = identifier(line.skuId, 'Catalog SKU ID');
    const sku = await skus?.get({ id: skuId, tenantId }, { cache: false });
    if (
      !sku ||
      sku.tenantId !== tenantId ||
      (line.productId && line.productId !== sku.productId) ||
      (line.sku && line.sku !== sku.code)
    )
      invalid('Catalog SKU does not match the tenant and order line');
    // Decided now, from the product as it is: such a line moves no stock.
    if (!(await stockCounted(sku.productId))) continue;
    const unit = identifier(line.unit, 'Quantity unit');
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
  composition?: OrderComposition,
): Promise<CommerceOrderActionResult<ReceiptFor<Request['kind']>>> {
  const approval = typeof composition === 'object' ? composition : undefined;
  const compositionKey =
    typeof composition === 'string' ? composition : approval?.key;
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
      if (
        prior.requestJson !== requestJson &&
        (!approval ||
          prior.requestJson !==
            JSON.stringify({
              ...base,
              compositionKey: approval.legacyKey,
              ...request,
            }))
      ) {
        const message =
          'Operation ID is already used by a different order action';
        if (
          request.kind === 'market-order-draft' ||
          request.kind === 'market-order-change' ||
          request.kind === 'purchase-order-draft'
        )
          throw new CommerceDraftOperationConflictError(message);
        invalid(message);
      }
      const receipt: Receipt = retainedReceipt(prior, request.kind);
      if (approval) {
        if (receipt.kind === 'purchase-receive') {
          approval.checkLines([receipt.line]);
        } else if (receipt.kind !== 'market-order-cancel') {
          approval.checkLines(
            receipt.lines,
            receipt.kind === 'sale-post' || receipt.kind === 'purchase-issue'
              ? (receipt.unlinkedLineCount ?? -1)
              : 0,
          );
        }
      }
      return {
        receipt: receipt as ReceiptFor<Request['kind']>,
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

function draftLines(
  input: readonly CommerceDraftLineInput[],
): CommerceDraftLineInput[] {
  if (!Array.isArray(input) || input.length < 1 || input.length > 100)
    invalid('An order draft needs between 1 and 100 lines');
  const seen = new Set<string>();
  return input.map(({ skuId, quantity, unitPrice }) => {
    identifier(skuId, 'Catalog SKU ID');
    if (seen.has(skuId)) invalid('An order draft cannot repeat a SKU');
    quantityUnits(quantity);
    if (!Number.isSafeInteger(unitPrice) || unitPrice < 0)
      invalid('Unit price must be a nonnegative integer in minor units');
    seen.add(skuId);
    return { skuId, quantity, unitPrice };
  });
}

function draftCurrency(value: string): string {
  try {
    const currency = normalizeCurrency(value);
    currencyMinorUnitExponent(currency);
    if (currency === value) return currency;
  } catch {
    // The caller receives one stable error, without echoing the input.
  }
  return invalid('Order currency must be a supported uppercase ISO currency');
}

function draftReference(value: string | undefined): { reference?: string } {
  if (value === undefined) return {};
  if (typeof value !== 'string') invalid('Order reference must be text');
  const reference = value.trim();
  if (reference.length > 80 || /\p{Cc}/u.test(reference))
    invalid(
      'Order reference must be at most 80 characters without control characters',
    );
  // Keep the same serialized intent and receipt for older unreferenced drafts.
  return reference ? { reference } : {};
}

/** The party a draft names, which must still be an active record of this tenant. */
async function draftParty(
  db: DatabaseInterface,
  tenantId: string,
  request: { customerId: string } | { vendorId: string },
) {
  const party =
    'customerId' in request
      ? await (await CustomerCollection.create({ db })).get(
          { id: request.customerId, tenantId },
          { cache: false },
        )
      : await (await VendorCollection.create({ db })).get(
          { id: request.vendorId, tenantId },
          { cache: false },
        );
  if (party?.tenantId !== tenantId || !party.isActive())
    invalid('This customer or vendor is not active or no longer exists');
  return party;
}

/** Snapshot one draft line from the current catalog and approved unit. */
async function draftLineSnapshot(
  db: DatabaseInterface,
  tenantId: string,
  approvedUnits: ReadonlyMap<string, string>,
  inputLine: CommerceDraftLineInput,
  kind: 'market-order-draft' | 'purchase-order-draft',
  /** A product hidden after it went on this draft may stay on it. */
  alreadyOnDraft = false,
) {
  const { ProductCollection, SkuCollection } = await import(
    '@happyvertical/smrt-products/collections'
  );
  const products = await ProductCollection.create({ db });
  const skus = await SkuCollection.create({ db });
  const sku = await skus.get(
    { id: inputLine.skuId, tenantId },
    { cache: false },
  );
  const product = sku?.productId
    ? await products.get({ id: sku.productId, tenantId }, { cache: false })
    : null;
  // A counted product needs its approved unit, and that is refused first.
  // A product whose stock is not counted goes on a sale without one.
  const stock = draftLineStock(
    kind,
    approvedUnits.get(inputLine.skuId),
    product,
  );
  if (stock.stockCounted !== false) identifier(stock.unit, 'Approved SKU unit');
  if (
    !isTenantCommerceStockSku(sku, tenantId, inputLine.skuId) ||
    (!sku.active && !alreadyOnDraft)
  )
    invalid('A product on this order is hidden or no longer available');
  if (!isCurrentCommerceStockProduct(product, tenantId, sku.productId))
    invalid('The selected SKU has no available product in this tenant');
  return {
    ...inputLine,
    productId: product.id,
    sku: sku.code,
    description: product.name,
    ...stock,
  };
}

/** The columns of a draft line. The not-counted marker lives on the receipt. */
function savedLine<T extends { stockCounted?: false }>(
  line: T,
): Omit<T, 'stockCounted'> {
  const { stockCounted: _marker, ...row } = line;
  return row;
}

/** Drafts are written by hosts, so check who is asking before any lookup. */
function draftPrincipal(
  root: DatabaseInterface,
  principal: CommerceOrderPrincipal,
) {
  if (!isTransactionHandle(root))
    invalid('Order draft requires a trusted transaction');
  const tenantId = identifier(principal.tenantId, 'Tenant ID');
  const actorId = identifier(principal.actorId, 'Actor ID');
  const active = getCurrentTenant();
  if (
    isSystemContext() ||
    (active &&
      (active.tenantId !== tenantId ||
        (active.userId && active.userId !== actorId)))
  )
    invalid('Order draft is outside the active tenant or actor');
  return { tenantId, actorId };
}

/** @internal Create a draft under the recipe's approved SKU-unit snapshot. */
export async function createStockRecipeDraft(
  root: DatabaseInterface,
  principal: CommerceOrderPrincipal,
  input: CommerceMarketDraftInput | CommercePurchaseDraftInput,
  kind: 'market-order-draft' | 'purchase-order-draft',
  approvedUnits: ReadonlyMap<string, string>,
  composition: StockOrderComposition,
): Promise<
  CommerceOrderActionResult<MarketDraftReceipt | PurchaseDraftReceipt>
> {
  const { tenantId, actorId } = draftPrincipal(root, principal);
  const operationId = identifier(input.operationId, 'Operation ID');
  const contractId = await deterministicId([
    'commerce-order-draft-v1',
    tenantId,
    operationId,
  ]);
  const currency = draftCurrency(input.currency);
  const lines = draftLines(input.lines);
  const reference = draftReference(input.reference);
  const request: Exclude<DraftRequest, { kind: 'market-order-change' }> =
    kind === 'market-order-draft'
      ? {
          kind,
          currency,
          lines,
          ...reference,
          customerId: identifier(
            (input as CommerceMarketDraftInput).customerId,
            'Customer ID',
          ),
        }
      : {
          kind,
          currency,
          lines,
          ...reference,
          vendorId: identifier(
            (input as CommercePurchaseDraftInput).vendorId,
            'Vendor ID',
          ),
        };

  return withTenant({ tenantId, userId: actorId }, () =>
    runAction(
      root,
      principal,
      { operationId, effectiveAt: input.effectiveAt, contractId },
      request,
      async (db, _actions, base) => {
        const status = ContractStatus.DRAFT;
        const common = {
          db,
          id: contractId,
          tenantId,
          currency,
          status,
          ...reference,
        };
        const party = await draftParty(db, tenantId, request);
        const draft =
          request.kind === 'market-order-draft'
            ? new (ObjectRegistry.resolveEffectiveConstructor(Order))({
                ...common,
                customerId: request.customerId,
              })
            : new (ObjectRegistry.resolveEffectiveConstructor(PurchaseOrder))({
                ...common,
                vendorId: request.vendorId,
              });
        await draft.initialize();
        draft.requireInsertOnSave({ preserveDerivedSlug: true });
        await draft.save();

        const storage = await ContractLineItemCollection.create({ db });
        const snapshots: DraftReceiptBase['lines'] = [];
        for (const inputLine of lines) {
          const line = await draftLineSnapshot(
            db,
            tenantId,
            approvedUnits,
            inputLine,
            request.kind,
          );
          const saved = await storage.create({
            ...savedLine(line),
            tenantId,
            contractId,
          });
          snapshots.push({
            ...line,
            lineId: identifier(saved.id ?? '', 'Order line ID'),
          });
        }
        const persisted = await (await ContractCollection.create({ db })).get(
          { id: contractId, tenantId },
          { cache: false },
        );
        if (!persisted || persisted.status !== status)
          invalid('The order draft could not be saved');
        const money = {
          currency,
          subtotal: persisted.subtotal,
          taxAmount: persisted.taxAmount,
          totalAmount: persisted.totalAmount,
        };
        const fields: DraftReceiptBase = {
          ...base,
          ...money,
          status,
          partyProfileId: party.profileId || null,
          ...reference,
          lines: snapshots,
        };
        return {
          receipt:
            request.kind === 'market-order-draft'
              ? {
                  ...fields,
                  kind: request.kind,
                  customerId: request.customerId,
                }
              : { ...fields, kind: request.kind, vendorId: request.vendorId },
        };
      },
      composition,
    ),
  );
}

const NOT_A_DRAFT =
  'Only a sale that has not been posted can be changed or cancelled this way';

/** @internal Replace the content of a draft sale under the current approval. */
export async function changeStockRecipeDraft(
  root: DatabaseInterface,
  principal: CommerceOrderPrincipal,
  input: CommerceMarketDraftChangeInput,
  approvedUnits: ReadonlyMap<string, string>,
  composition: StockOrderComposition,
): Promise<CommerceOrderActionResult<MarketDraftChangeReceipt>> {
  const { tenantId, actorId } = draftPrincipal(root, principal);
  const currency = draftCurrency(input.currency);
  const lines = draftLines(input.lines);
  const reference = draftReference(input.reference);
  const customerId = identifier(input.customerId, 'Customer ID');
  return withTenant({ tenantId, userId: actorId }, () =>
    runAction(
      root,
      principal,
      input,
      {
        kind: 'market-order-change',
        currency,
        lines,
        ...reference,
        customerId,
      } as const,
      (db, _actions, base) =>
        withLockedContract(
          db,
          tenantId,
          base.contractId,
          async (order, stored) => {
            if (
              !(order instanceof Order) ||
              order.status !== ContractStatus.DRAFT
            )
              invalid(NOT_A_DRAFT);
            if (stored.some((line) => !line.skuId))
              invalid(
                'This sale has a line with no product, so it cannot be changed here. Cancel it and make a new one',
              );
            await assertSaleStandsAlone(db, tenantId, base.contractId);
            const party = await draftParty(db, tenantId, { customerId });
            const previous = {
              customerId: order.customerId,
              currency: order.currency,
              ...(order.reference ? { reference: order.reference } : {}),
              subtotal: order.subtotal,
              taxAmount: order.taxAmount,
              totalAmount: order.totalAmount,
              lines: stored.map((line) => ({
                lineId: line.id ?? '',
                skuId: line.skuId,
                productId: line.productId ?? '',
                sku: line.sku,
                description: line.description,
                unit: line.unit,
                quantity: line.quantity,
                unitPrice: line.unitPrice,
              })),
            };
            // Resolve every line before the first write.
            const kept = new Map(stored.map((line) => [line.skuId, line]));
            const wanted = [];
            for (const line of lines)
              wanted.push(
                await draftLineSnapshot(
                  db,
                  tenantId,
                  approvedUnits,
                  line,
                  'market-order-draft',
                  kept.has(line.skuId),
                ),
              );

            order.customerId = customerId;
            order.currency = currency;
            order.reference = reference.reference ?? '';
            await order.save();
            const storage = await ContractLineItemCollection.create({ db });
            const snapshots: DraftReceiptBase['lines'] = [];
            const used = new Set<string | null | undefined>();
            for (const line of wanted) {
              // A line keeps its identity, discount and tax choice.
              // Read it here: saving the order or another line rewrote it.
              const id = kept.get(line.skuId)?.id;
              const current = id
                ? await storage.get({ id, tenantId }, { cache: false })
                : null;
              const saved = current
                ? await Object.assign(current, savedLine(line)).save()
                : await storage.create({
                    ...savedLine(line),
                    tenantId,
                    contractId: base.contractId,
                  });
              used.add(saved.id);
              snapshots.push({
                ...line,
                lineId: identifier(saved.id ?? '', 'Order line ID'),
              });
            }
            for (const line of stored)
              if (line.id && !used.has(line.id))
                await (
                  await storage.get({ id: line.id, tenantId }, { cache: false })
                )?.delete();

            const persisted = await (
              await ContractCollection.create({ db })
            ).get({ id: base.contractId, tenantId }, { cache: false });
            if (persisted?.status !== ContractStatus.DRAFT)
              invalid('The order draft could not be saved');
            return {
              receipt: {
                ...base,
                kind: 'market-order-change',
                status: ContractStatus.DRAFT,
                customerId,
                partyProfileId: party.profileId || null,
                currency,
                ...reference,
                subtotal: persisted.subtotal,
                taxAmount: persisted.taxAmount,
                totalAmount: persisted.totalAmount,
                lines: snapshots,
                previous,
              },
            };
          },
        ),
      composition,
    ),
  );
}

/** @internal Close a draft sale. It never touched stock, so nothing is put back. */
export async function cancelStockRecipeDraft(
  root: DatabaseInterface,
  principal: CommerceOrderPrincipal,
  input: CommerceOrderActionInput,
  composition: StockOrderComposition,
): Promise<CommerceOrderActionResult<MarketDraftCancelReceipt>> {
  return runAction(
    root,
    principal,
    input,
    { kind: 'market-order-cancel' } as const,
    (tx, _actions, base) =>
      withLockedContract(tx, base.tenantId, base.contractId, async (order) => {
        if (!(order instanceof Order) || order.status !== ContractStatus.DRAFT)
          invalid(NOT_A_DRAFT);
        await assertSaleStandsAlone(tx, base.tenantId, base.contractId);
        order.status = ContractStatus.CANCELLED;
        await order.save();
        return { receipt: { ...base, kind: 'market-order-cancel' } };
      }),
    composition,
  );
}

/** Money and deliveries linked to a sale come undone first, or are orphaned. */
async function assertSaleStandsAlone(
  db: DatabaseInterface,
  tenantId: string,
  contractId: string,
) {
  const where = { contractId, tenantId };
  const invoices = await (await InvoiceCollection.create({ db })).list({
    where: { ...where, 'status !=': InvoiceStatus.CANCELLED },
    limit: 1,
  });
  if (invoices.length)
    invalid('This sale has an invoice. Cancel the invoice first');
  const payments = await (await PaymentCollection.create({ db })).list({
    where: {
      ...where,
      kind: 'payment',
      'status in': [PaymentStatus.PENDING, PaymentStatus.COMPLETED],
    },
    limit: 1,
  });
  if (payments.length)
    invalid(
      'This sale has a payment. Refund, reverse or cancel the payment first',
    );
  const fulfillments = await (await FulfillmentCollection.create({ db })).list({
    where: { ...where, 'status !=': FulfillmentStatus.CANCELLED },
    limit: 1,
  });
  if (fulfillments.length)
    invalid('This sale has a delivery. Cancel the delivery first');
}

/** @internal Undo a posted sale; the caller puts back the lines on its receipt. */
export async function reversePostedSale(
  root: DatabaseInterface,
  principal: CommerceOrderPrincipal,
  input: CommerceOrderActionInput,
  composition: StockOrderComposition,
): Promise<CommerceOrderActionResult<SaleReversalReceipt>> {
  return runAction(
    root,
    principal,
    input,
    { kind: 'sale-reverse' } as const,
    (tx, actions, base) =>
      withLockedContract(tx, base.tenantId, base.contractId, async (order) => {
        if (
          !(order instanceof Order) ||
          order.status !== ContractStatus.ACCEPTED
        )
          invalid('Only a posted sale can be undone');
        const sale = await actions.get(
          {
            tenantId: base.tenantId,
            contractId: base.contractId,
            kind: 'sale-post',
          },
          { cache: false },
        );
        if (!sale)
          invalid(
            'This sale was not posted here, so there is no stock to put back',
          );
        const posted = retainedReceipt(sale, 'sale-post');
        if (
          !matchesComposition(
            posted.compositionKey,
            base.compositionKey,
            composition,
          )
        )
          invalid(
            'This sale took stock from a different location. Choose that location in Recording settings, then undo the sale',
          );
        // A form names only a day, so the sale's own day is never too early.
        if (base.effectiveAt.slice(0, 10) < posted.effectiveAt.slice(0, 10))
          invalid('A sale cannot be undone before the day it was posted');
        await assertSaleStandsAlone(tx, base.tenantId, base.contractId);
        order.status = ContractStatus.CANCELLED;
        await order.save();
        return {
          receipt: {
            ...base,
            // Stock never comes back before it left.
            effectiveAt:
              base.effectiveAt < posted.effectiveAt
                ? posted.effectiveAt
                : base.effectiveAt,
            kind: 'sale-reverse',
            saleActionId: posted.id,
            lines: posted.lines,
          },
        };
      }),
    composition,
  );
}

/** Post a draft Order and freeze its totals and linked stock lines. */
export async function postSale(
  db: DatabaseInterface,
  principal: CommerceOrderPrincipal,
  input: CommerceOrderActionInput,
  composition?: OrderComposition,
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
          checkComposedLines(
            composition,
            linkedLines,
            lines.length - linkedLines.length,
          );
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
    composition,
  );
}

/** Issue a draft PurchaseOrder to its vendor. This records no physical receipt. */
export async function issuePurchaseOrder(
  db: DatabaseInterface,
  principal: CommerceOrderPrincipal,
  input: IssuePurchaseOrderInput,
  composition?: OrderComposition,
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
          checkComposedLines(
            composition,
            linkedLines,
            lines.length - linkedLines.length,
          );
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
    composition,
  );
}

/** Record a partial or full receipt on one line of a package-issued PurchaseOrder. */
export async function receivePurchaseOrderLine(
  db: DatabaseInterface,
  principal: CommerceOrderPrincipal,
  input: ReceivePurchaseOrderLineInput,
  composition?: OrderComposition,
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
        if (
          !matchesComposition(
            issued.compositionKey,
            base.compositionKey,
            composition,
          )
        )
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
    composition,
  );
}

/** Ship an existing fulfillment against a posted order in its original composed scope. */
export async function shipPostedOrderFulfillment(
  db: DatabaseInterface,
  principal: CommerceOrderPrincipal,
  input: ShipPostedOrderInput,
  composition: OrderComposition,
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
        if (
          !matchesComposition(
            posted.compositionKey,
            base.compositionKey,
            composition,
          )
        )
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

        checkComposedLines(composition, posted.lines);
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
    composition,
  );
}
