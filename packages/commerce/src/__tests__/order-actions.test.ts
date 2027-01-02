import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import {
  ProductCollection,
  SkuCollection,
} from '@happyvertical/smrt-products/collections';
import { withTenant } from '@happyvertical/smrt-tenancy';
import { isTransactionHandle } from '@happyvertical/sql/query';
import { afterEach, beforeEach, describe, expect } from 'vitest';
import { deterministicId } from '../billing/units.js';
import { ContractCollection } from '../collections/ContractCollection.js';
import { ContractLineItemCollection } from '../collections/ContractLineItemCollection.js';
import { CustomerCollection } from '../collections/CustomerCollection.js';
import { FulfillmentCollection } from '../collections/FulfillmentCollection.js';
import { FulfillmentLineItemCollection } from '../collections/FulfillmentLineItemCollection.js';
import { VendorCollection } from '../collections/VendorCollection.js';
import { CommerceOrderActionCollection } from '../models/CommerceOrderAction.js';
import { Order, PurchaseOrder } from '../models/Contract.js';
import {
  issuePurchaseOrder,
  postSale,
  receivePurchaseOrderLine,
} from '../order-actions.js';
import {
  type CommerceStockLocationValidator,
  normalizeCommerceStockBindingSettings,
  validateCommerceStockBindingSettings,
} from '../order-stock-binding.js';
import {
  acceptWarehouseSale,
  type CommerceRecipeStockMovement,
  type CommerceRecipeStockScope,
  issueStockedPurchaseOrder,
  postMarketSale,
  receiveStockedPurchaseLine,
  shipWarehouseFulfillment,
} from '../order-stock-recipes.js';
import {
  commerceMarketStockRecipeSurface,
  commerceStockRecipeSurface,
} from '../order-stock-surface.js';
import {
  ContractStatus,
  CustomerStatus,
  FulfillmentStatus,
  FulfillmentType,
} from '../types/index.js';
import { findOldMoneySchema } from '../upgrade/detect.js';
import {
  seedV2Tenant,
  tenantIt,
  useTenancy,
  V2_TENANT,
} from './helpers/v2-tenant.js';

const it = tenantIt();
const databaseType = process.env.SMRT_TEST_PGLITE === '1' ? 'pglite' : 'sqlite';
const principal = { tenantId: V2_TENANT, actorId: 'test-clerk' };
const effectiveAt = '2026-12-14T15:00:00.000Z';

describe('Commerce order actions', () => {
  let db: DatabaseInterface;
  useTenancy();
  beforeEach(async () => {
    db = await getTestDatabase({ type: databaseType, url: ':memory:' });
    await seedV2Tenant(db, V2_TENANT, { percent: null });
  });
  afterEach(async () => {
    await db.close?.();
  });

  async function orderWithLine(kind: 'sale' | 'purchase', quantity = 10) {
    const party =
      kind === 'sale'
        ? await (await CustomerCollection.create({ db })).create({})
        : await (await VendorCollection.create({ db })).create({
            name: 'Synthetic vendor',
          });
    const order =
      kind === 'sale'
        ? new Order({ db, customerId: party.id, currency: 'CAD' })
        : new PurchaseOrder({ db, vendorId: party.id, currency: 'CAD' });
    await order.initialize();
    await order.save();
    const product = await (await ProductCollection.create({ db })).create({
      name: 'Synthetic item',
    });
    const sku = await (await SkuCollection.create({ db })).create({
      productId: product.id,
      code: crypto.randomUUID(),
    });
    const line = await (await ContractLineItemCollection.create({ db })).create(
      {
        contractId: order.id,
        productId: product.id,
        sku: sku.code,
        skuId: sku.id,
        description: 'Synthetic item',
        unit: 'kg',
        quantity,
        unitPrice: 100,
      },
    );
    if (!order.id || !line.id || !sku.id)
      throw new Error('Missing test identity');
    return {
      order,
      line,
      contractId: order.id,
      receivedLine: {
        lineId: line.id,
        skuId: sku.id,
        unit: 'kg',
        locationId: 'test-dock',
      },
    };
  }

  async function status(contractId: string) {
    return (
      await (
        await ContractCollection.create({ db })
      ).get({ id: contractId }, { cache: false })
    )?.status;
  }

  it('finds legacy money storage on the active SQL dialect', async () => {
    expect(await findOldMoneySchema(db)).toEqual([]);
    await db.query(
      'ALTER TABLE contract_line_items ADD COLUMN legacy_amount INTEGER',
    );
    expect(await findOldMoneySchema(db)).toEqual([
      'contract_line_items.legacy_amount',
    ]);
  });

  it('posts a real Order once and freezes its priced lines and evidence', async () => {
    const { contractId, order, line } = await orderWithLine('sale', 3);
    const input = { contractId, operationId: 'sale-1', effectiveAt };
    expect(await status(contractId)).toBe(ContractStatus.DRAFT);

    const result = await postSale(db, principal, input);
    expect(result.replayed).toBe(false);
    expect(result.receipt).toMatchObject({
      kind: 'sale-post',
      ...principal,
      ...input,
      lines: [{ skuId: line.skuId, quantity: 3, unit: 'kg' }],
    });
    expect(await status(contractId)).toBe(ContractStatus.ACCEPTED);
    expect(await postSale(db, principal, input)).toEqual({
      ...result,
      replayed: true,
    });
    await expect(
      postSale(db, principal, { ...input, operationId: 'sale-2' }),
    ).rejects.toThrow('draft Order');
    await expect(
      postSale(db, { ...principal, actorId: 'other' }, input),
    ).rejects.toThrow('different order action');
    line.unit = 'each';
    await expect(line.save()).rejects.toThrow();
    await expect(order.delete()).rejects.toThrow(
      'action history cannot be deleted',
    );
  });

  it('requires explicit issue, rejects mismatched receipts and handles fractional remaining quantities', async () => {
    const { order, contractId, receivedLine } = await orderWithLine(
      'purchase',
      10.3,
    );
    const issue = {
      contractId,
      operationId: 'issue-1',
      effectiveAt,
      locationId: receivedLine.locationId,
    };
    const input = {
      ...receivedLine,
      contractId,
      operationId: 'receive-1',
      effectiveAt: '2026-12-15T15:00:00Z',
      quantity: 4.1,
    };
    await expect(
      receivePurchaseOrderLine(db, principal, input),
    ).rejects.toThrow('issued or accepted');
    const issued = await issuePurchaseOrder(db, principal, issue);
    expect(issued.receipt.kind).toBe('purchase-issue');
    expect(await issuePurchaseOrder(db, principal, issue)).toEqual({
      ...issued,
      replayed: true,
    });
    expect(await status(contractId)).toBe(ContractStatus.SENT);

    for (const patch of [
      { skuId: 'other' },
      { unit: 'each' },
      { locationId: 'other' },
      { lineId: 'other' },
    ])
      await expect(
        receivePurchaseOrderLine(db, principal, { ...input, ...patch }),
      ).rejects.toThrow('must match');
    for (const quantity of [0, -1, Number.NaN, 10.300001])
      await expect(
        receivePurchaseOrderLine(db, principal, { ...input, quantity }),
      ).rejects.toThrow();
    await expect(
      receivePurchaseOrderLine(
        db,
        { ...principal, tenantId: crypto.randomUUID() },
        input,
      ),
    ).rejects.toThrow('different tenant');
    const first = await receivePurchaseOrderLine(db, principal, input);
    expect(first.receipt).toMatchObject({
      remainingQuantity: 6.2,
      issueId: issued.receipt.id,
    });
    await expect(
      receivePurchaseOrderLine(db, principal, { ...input, quantity: 4 }),
    ).rejects.toThrow('different order action');
    const closed = await receivePurchaseOrderLine(db, principal, {
      ...input,
      operationId: 'receive-2',
      quantity: 6.2,
    });
    expect(closed.receipt.remainingQuantity).toBe(0);
    expect(await receivePurchaseOrderLine(db, principal, input)).toEqual({
      ...first,
      replayed: true,
    });
    await expect(
      receivePurchaseOrderLine(db, principal, {
        ...input,
        operationId: 'receive-3',
        quantity: 0.1,
      }),
    ).rejects.toThrow('outstanding order quantity');
    expect(await status(contractId)).toBe(ContractStatus.SENT);

    const latest = await (await ContractCollection.create({ db })).get(
      { id: contractId },
      { cache: false },
    );
    if (!latest) throw new Error('Purchase order missing');
    latest.status = ContractStatus.CANCELLED;
    await latest.save();
    await expect(
      receivePurchaseOrderLine(db, principal, {
        ...input,
        operationId: 'receive-3',
      }),
    ).rejects.toThrow('issued or accepted');
    await expect(order.delete()).rejects.toThrow(
      'action history cannot be deleted',
    );
  });

  it('requires issue evidence even when a legacy PurchaseOrder is already sent', async () => {
    const { contractId, receivedLine } = await orderWithLine('purchase');
    const order = await (await ContractCollection.create({ db })).get(
      { id: contractId },
      { cache: false },
    );
    if (!order) throw new Error('Purchase order missing');
    order.status = ContractStatus.SENT;
    await order.save();
    await expect(
      receivePurchaseOrderLine(db, principal, {
        ...receivedLine,
        contractId,
        effectiveAt,
        operationId: 'legacy-receipt',
        quantity: 1,
      }),
    ).rejects.toThrow('no Commerce issue evidence');
  });

  it('serializes concurrent receipts against the same remaining balance', async () => {
    const { contractId, receivedLine } = await orderWithLine('purchase', 5);
    await issuePurchaseOrder(db, principal, {
      contractId,
      effectiveAt,
      operationId: 'issue-1',
      locationId: receivedLine.locationId,
    });
    const request = { ...receivedLine, contractId, effectiveAt, quantity: 4 };
    const outcomes = await Promise.allSettled(
      ['receipt-1', 'receipt-2'].map((operationId) =>
        receivePurchaseOrderLine(db, principal, { ...request, operationId }),
      ),
    );
    const [accepted] = outcomes.filter(
      (outcome) => outcome.status === 'fulfilled',
    );
    const [denied] = outcomes.filter(
      (outcome) => outcome.status === 'rejected',
    );
    expect(accepted?.value.receipt.remainingQuantity).toBe(1);
    expect(denied?.reason).toEqual(
      expect.objectContaining({
        message: expect.stringContaining('outstanding order quantity'),
      }),
    );
  });

  it('rolls back order and receipt writes with the caller transaction', async () => {
    const { contractId, receivedLine } = await orderWithLine('purchase', 5);
    const issue = {
      contractId,
      effectiveAt,
      operationId: 'issue-1',
      locationId: receivedLine.locationId,
    };
    const input = {
      ...receivedLine,
      contractId,
      effectiveAt,
      operationId: 'receipt-1',
      quantity: 5,
    };
    if (!db.transaction) throw new Error('Test adapter requires transactions');
    await expect(
      db.transaction(async (tx) => {
        await issuePurchaseOrder(tx, principal, issue);
        await receivePurchaseOrderLine(tx, principal, input);
        throw new Error('rollback sibling');
      }),
    ).rejects.toThrow('rollback sibling');
    expect(await status(contractId)).toBe(ContractStatus.DRAFT);
    expect((await issuePurchaseOrder(db, principal, issue)).replayed).toBe(
      false,
    );
    const received = await receivePurchaseOrderLine(db, principal, input);
    expect(received.replayed).toBe(false);
    expect(received.receipt.remainingQuantity).toBe(0);
  });
  function stockTransaction<T>(
    operation: (scope: CommerceRecipeStockScope) => Promise<T>,
    invoke: (
      scope: CommerceRecipeStockScope,
      action: string,
      input: CommerceRecipeStockMovement,
    ) => Promise<void>,
  ): Promise<T> {
    if (!db.transaction) throw new Error('Test adapter requires transactions');
    return db.transaction(async (tx) => {
      const scope: CommerceRecipeStockScope = {
        database: tx,
        invoke: async (_bindingId, action, input) =>
          invoke(scope, action, input),
      };
      return operation(scope);
    });
  }

  it('rolls back later-line market rejection and refuses changed recipe mode or location on retry', async () => {
    const { contractId, line } = await orderWithLine('sale', 3);
    await (await ContractLineItemCollection.create({ db })).create({
      contractId,
      description: 'Second line',
      skuId: line.skuId,
      unit: 'kg',
      quantity: 2,
      unitPrice: 100,
    });
    const input = { contractId, operationId: 'market-post', effectiveAt };
    const binding = {
      id: 'approved-provider',
      locationId: 'market',
      skuUnits: { [line.skuId]: 'kg' },
    };
    await db.query(
      'CREATE TABLE test_stock_calls (operation_id TEXT PRIMARY KEY, qty REAL)',
    );
    const attempted: string[] = [];
    await expect(
      stockTransaction(
        (scope) => postMarketSale(scope, principal, binding, input),
        async ({ database }, action, effect) => {
          expect(action).toBe('issue');
          attempted.push(effect.operationId);
          if (attempted.length === 2)
            throw new Error('later line is unavailable');
          await database.query(
            'INSERT INTO test_stock_calls VALUES (?, ?)',
            effect.operationId,
            effect.qty,
          );
        },
      ),
    ).rejects.toThrow('later line is unavailable');
    expect(await status(contractId)).toBe(ContractStatus.DRAFT);
    expect((await db.query('SELECT * FROM test_stock_calls')).rows).toEqual([]);

    const committed: string[] = [];
    const invoke = async (
      { database }: CommerceRecipeStockScope,
      action: string,
      effect: CommerceRecipeStockMovement,
    ) => {
      expect(action).toBe('issue');
      committed.push(effect.operationId);
      await database.query(
        'INSERT INTO test_stock_calls VALUES (?, ?)',
        effect.operationId,
        effect.qty,
      );
    };
    await stockTransaction(
      (scope) => postMarketSale(scope, principal, binding, input),
      invoke,
    );
    expect(new Set(committed)).toEqual(new Set(attempted));
    expect(await status(contractId)).toBe(ContractStatus.ACCEPTED);
    const replay = await stockTransaction(
      (scope) => postMarketSale(scope, principal, binding, input),
      invoke,
    );
    expect(replay.replayed).toBe(true);
    expect(committed).toHaveLength(2);
    await expect(
      stockTransaction(
        (scope) =>
          postMarketSale(
            scope,
            principal,
            { ...binding, locationId: 'other-market' },
            input,
          ),
        invoke,
      ),
    ).rejects.toThrow('different order action');
    await expect(
      stockTransaction(
        (scope) => acceptWarehouseSale(scope, principal, binding, input),
        invoke,
      ),
    ).rejects.toThrow('different order action');
    await expect(
      postMarketSale(
        { database: db, invoke: async () => undefined },
        principal,
        binding,
        input,
      ),
    ).rejects.toThrow('trusted database transaction');
  });

  it('matches whole-line warehouse shipments to the exact reservation source and remaining custody', async () => {
    const { contractId, line, receivedLine } = await orderWithLine('sale', 3);
    const input = { contractId, operationId: 'warehouse-accept', effectiveAt };
    const binding = {
      id: 'approved-warehouse',
      locationId: 'warehouse',
      skuUnits: { [line.skuId]: 'kg' },
    };
    const entries: Array<{
      action: string;
      effect: CommerceRecipeStockMovement;
    }> = [];
    const invoke = async (
      _scope: CommerceRecipeStockScope,
      action: string,
      effect: CommerceRecipeStockMovement,
    ) => {
      entries.push({ action, effect });
    };
    const accepted = await stockTransaction(
      (scope) => acceptWarehouseSale(scope, principal, binding, input),
      invoke,
    );
    expect(entries.map((entry) => entry.action)).toEqual(['reserve']);
    const fulfillments = await FulfillmentCollection.create({ db });
    const fulfillment = await fulfillments.create({
      contractId,
      fulfillmentType: FulfillmentType.SHIPMENT,
    });
    if (!fulfillment.id) throw new Error('Missing test fulfillment ID');
    const item = await (
      await FulfillmentLineItemCollection.create({ db })
    ).create({
      fulfillmentId: fulfillment.id,
      contractLineItemId: receivedLine.lineId,
      quantityFulfilled: 2,
    });
    const shipment = {
      contractId,
      fulfillmentId: fulfillment.id,
      operationId: 'ship',
      effectiveAt,
    };
    await expect(
      stockTransaction(
        (scope) =>
          shipWarehouseFulfillment(scope, principal, binding, shipment),
        invoke,
      ),
    ).rejects.toThrow('exactly match posted lines');
    item.quantityFulfilled = 3;
    await item.save();
    await expect(
      stockTransaction(
        (scope) =>
          shipWarehouseFulfillment(scope, principal, binding, shipment),
        async () => {
          throw new Error('reservation unavailable');
        },
      ),
    ).rejects.toThrow('reservation unavailable');
    expect(
      (await fulfillments.get({ id: fulfillment.id }, { cache: false }))
        ?.status,
    ).toBe(FulfillmentStatus.PENDING);
    const shipped = await stockTransaction(
      (scope) => shipWarehouseFulfillment(scope, principal, binding, shipment),
      invoke,
    );
    expect(shipped.receipt.saleActionId).toBe(accepted.receipt.id);
    expect(entries.map((entry) => entry.action)).toEqual([
      'reserve',
      'fulfill',
    ]);
    expect(entries[1]?.effect).toMatchObject({
      sourceId: entries[0]?.effect.sourceId,
      reservationOperationId: entries[0]?.effect.operationId,
      qty: 3,
    });
    expect(entries[1]?.effect.operationId).not.toBe(
      entries[0]?.effect.operationId,
    );
    expect(
      (await fulfillments.get({ id: fulfillment.id }, { cache: false }))
        ?.status,
    ).toBe(FulfillmentStatus.SHIPPED);
    expect(
      (
        await stockTransaction(
          (scope) =>
            shipWarehouseFulfillment(scope, principal, binding, shipment),
          invoke,
        )
      ).replayed,
    ).toBe(true);
    expect(entries).toHaveLength(2);
  });

  it('refuses warehouse fulfillment of a market sale under the same stock binding', async () => {
    const { contractId, line } = await orderWithLine('sale');
    const binding = {
      id: 'shared-dock',
      locationId: 'warehouse',
      skuUnits: { [line.skuId]: 'kg' },
    };
    const sale = { contractId, operationId: 'market-sale', effectiveAt };
    await stockTransaction(
      (scope) => postMarketSale(scope, principal, binding, sale),
      async () => {},
    );
    await expect(
      stockTransaction(
        (scope) =>
          shipWarehouseFulfillment(scope, principal, binding, {
            ...sale,
            operationId: 'warehouse-shipment',
            fulfillmentId: 'unused-fulfillment',
          }),
        async () => {
          throw new Error('An incompatible policy cannot move stock');
        },
      ),
    ).rejects.toThrow('same approved context');
    const actions = await CommerceOrderActionCollection.create({ db });
    expect(await actions.list({ where: { contractId } })).toHaveLength(1);
  });

  it('routes only explicit, approved PO deliveries to receive stock', async () => {
    const { contractId, line, receivedLine } = await orderWithLine(
      'purchase',
      10,
    );
    const binding = {
      id: 'approved-site',
      locationId: receivedLine.locationId,
      skuUnits: { [line.skuId]: 'kg' },
    };
    const issue = { contractId, operationId: 'issue-stock-order', effectiveAt };
    const entries: CommerceRecipeStockMovement[] = [];
    const invoke = async (
      _scope: CommerceRecipeStockScope,
      action: string,
      effect: CommerceRecipeStockMovement,
    ) => {
      expect(action).toBe('receive');
      entries.push(effect);
    };
    await stockTransaction(
      (scope) => issueStockedPurchaseOrder(scope, principal, binding, issue),
      invoke,
    );
    expect(entries).toHaveLength(0);
    const input = {
      ...receivedLine,
      contractId,
      operationId: 'partial',
      effectiveAt,
      quantity: 4,
    };
    await expect(
      stockTransaction(
        (scope) =>
          receiveStockedPurchaseLine(scope, principal, binding, {
            ...input,
            unit: 'case',
          }),
        invoke,
      ),
    ).rejects.toThrow('no unit in your recording settings');
    await expect(
      stockTransaction(
        (scope) =>
          receiveStockedPurchaseLine(
            scope,
            principal,
            { ...binding, id: 'other-provider' },
            input,
          ),
        invoke,
      ),
    ).rejects.toThrow('same approved context');
    const first = await stockTransaction(
      (scope) => receiveStockedPurchaseLine(scope, principal, binding, input),
      invoke,
    );
    expect(first.receipt.remainingQuantity).toBe(6);
    expect(entries).toMatchObject([
      { sourceId: first.receipt.id, qty: 4, locationId: binding.locationId },
    ]);
    const replay = await stockTransaction(
      (scope) => receiveStockedPurchaseLine(scope, principal, binding, input),
      invoke,
    );
    expect(replay.replayed).toBe(true);
    expect(entries).toHaveLength(1);
  });
  it('accepts v1 issue and replay evidence only with the exact original approval', async () => {
    const { contractId, line, receivedLine } = await orderWithLine('purchase');
    const binding = {
      id: 'legacy-dock',
      locationId: receivedLine.locationId,
      skuUnits: { [line.skuId]: 'kg' },
    };
    const v1 = await deterministicId([
      'commerce-order-composition-v1',
      'purchase-receipt',
      binding.id,
      binding.locationId,
      JSON.stringify([[line.skuId, 'kg']]),
    ]);
    const issue = { contractId, operationId: 'legacy-issue', effectiveAt };
    const issued = await issuePurchaseOrder(
      db,
      principal,
      { ...issue, locationId: binding.locationId },
      v1,
    );
    const earlier = {
      ...receivedLine,
      contractId,
      operationId: 'legacy-partial',
      effectiveAt,
      quantity: 2,
    };
    const earlierReceipt = await receivePurchaseOrderLine(
      db,
      principal,
      earlier,
      v1,
    );
    const next = { ...earlier, operationId: 'next-partial', quantity: 3 };
    const widened = {
      ...binding,
      skuUnits: { ...binding.skuUnits, unrelated: 'each' },
    };
    const effects: CommerceRecipeStockMovement[] = [];
    const receive = (
      approval: typeof binding,
      input: typeof earlier,
      actor = principal,
    ) =>
      stockTransaction(
        (scope) => receiveStockedPurchaseLine(scope, actor, approval, input),
        async (_scope, _operation, movement) => {
          effects.push(movement);
        },
      );

    expect(
      await stockTransaction(
        (scope) => issueStockedPurchaseOrder(scope, principal, binding, issue),
        async () => {
          throw new Error('Issue must leave stock untouched');
        },
      ),
    ).toEqual({ ...issued, replayed: true });
    expect(await receive(binding, earlier)).toEqual({
      ...earlierReceipt,
      replayed: true,
    });
    await expect(
      receive(binding, earlier, { ...principal, actorId: 'different-clerk' }),
    ).rejects.toThrow('Operation ID is already used');
    await expect(receive(widened, earlier)).rejects.toThrow(
      'Operation ID is already used',
    );
    await expect(receive(widened, next)).rejects.toThrow(
      'same approved context',
    );
    expect(effects).toEqual([]);

    const continued = await receive(binding, next);
    expect(continued.receipt).toMatchObject({
      issueId: issued.receipt.id,
      remainingQuantity: 5,
    });
    expect(continued.receipt.compositionKey).not.toBe(v1);
    expect(await receive(binding, next)).toEqual({
      ...continued,
      replayed: true,
    });
    expect(effects).toHaveLength(1);
  });

  async function draftSurface(
    kind: 'sale' | 'purchase',
    skuUnits: Record<string, string>,
  ) {
    const recipe =
      kind === 'sale' ? 'commerce.market-stock' : 'commerce.purchase-stock';
    const permission =
      kind === 'sale'
        ? 'commerce.stock.create-draft-order'
        : 'commerce.stock.create-draft-purchase-order';
    const definition = commerceStockRecipeSurface(
      recipe,
      async (_context, transaction) => {
        expect(transaction).not.toBe(db);
        return { id: 'approved-provider', locationId: 'native-dock', skuUnits };
      },
      ({ tenantId, locationId }) =>
        tenantId === principal.tenantId && locationId === 'native-dock',
    );
    const effects: string[] = [];
    const surface = await definition.create(
      {
        database: async () => db,
        secretMasterKey: async () => null,
        transaction: <T>(
          run: (scope: CommerceRecipeStockScope) => Promise<T>,
        ) =>
          stockTransaction(run, async (_scope, action) => {
            effects.push(action);
            throw new Error('Drafts cannot change stock');
          }),
      },
      {
        permit: ({ operation, context }) =>
          context.tenantId === principal.tenantId &&
          context.actor.id === principal.actorId &&
          operation.permission === permission,
      },
    );
    return {
      surface,
      effects,
      context: {
        tenantId: principal.tenantId,
        actor: { type: 'user' as const, id: principal.actorId },
      },
    };
  }

  it.each([
    'sale',
    'purchase',
  ] as const)('creates a %s draft, keeps its snapshot on replay, and holds lifecycle actions separately', async (kind) => {
    const { order, line, receivedLine } = await orderWithLine(kind);
    const operation =
      kind === 'sale' ? 'createDraftOrder' : 'createDraftPurchaseOrder';
    const lifecycle =
      kind === 'sale' ? 'postMarketSale' : 'issueStockedPurchaseOrder';
    const { surface, context, effects } = await draftSurface(kind, {
      [line.skuId]: 'kg',
    });
    const party =
      order instanceof Order
        ? { customerId: order.customerId }
        : { vendorId: order.vendorId };
    const input = {
      ...party,
      currency: 'CAD',
      reference: '  Market pickup 42  ',
      effectiveAt,
      operationId: 'create-native-draft',
      lines: [{ skuId: receivedLine.skuId, quantity: 2.25, unitPrice: 160 }],
    };
    const created = await surface.invoke(operation, context, input);
    const { receipt } = created as {
      receipt: { id: string; contractId: string; lines: { lineId: string }[] };
    };
    expect(created).toMatchObject({
      replayed: false,
      receipt: {
        ...party,
        ...principal,
        status: ContractStatus.DRAFT,
        currency: 'CAD',
        reference: 'Market pickup 42',
        subtotal: 360,
        lines: [
          {
            skuId: receivedLine.skuId,
            sku: line.sku,
            productId: line.productId,
            description: 'Synthetic item',
            quantity: 2.25,
            unit: 'kg',
            unitPrice: 160,
          },
        ],
      },
    });
    const stored = await (await ContractCollection.create({ db })).get(
      { id: receipt.contractId },
      { cache: false },
    );
    expect(stored).toMatchObject({
      status: ContractStatus.DRAFT,
      reference: 'Market pickup 42',
    });
    const lines = await (await ContractLineItemCollection.create({ db })).list({
      where: { contractId: receipt.contractId },
    });
    expect(lines.map(({ id }) => id)).toEqual([receipt.lines[0].lineId]);

    const products = await ProductCollection.create({ db });
    const renamed = await products.get({ id: line.productId });
    if (!renamed) throw new Error('Catalog fixture disappeared');
    renamed.name = 'Renamed after the draft';
    await renamed.save();
    expect(
      await surface.invoke(operation, context, {
        ...input,
        reference: 'Market pickup 42',
      }),
    ).toEqual({ ...created, replayed: true });
    await expect(
      surface.invoke(operation, context, {
        ...input,
        reference: 'Market pickup 43',
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      surface.invoke(operation, context, {
        ...input,
        lines: [{ ...input.lines[0], unitPrice: 161 }],
      }),
    ).rejects.toMatchObject({
      code: 'conflict',
      message: expect.stringContaining('Operation ID'),
    });
    await expect(
      surface.invoke(lifecycle, context, {
        effectiveAt,
        operationId: 'held-lifecycle',
        contractId: receipt.contractId,
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(await status(receipt.contractId)).toBe(ContractStatus.DRAFT);
    const evidence = await (
      await CommerceOrderActionCollection.create({ db })
    ).list({
      where: { contractId: receipt.contractId },
    });
    expect(evidence).toHaveLength(1);
    await expect(evidence[0].delete()).rejects.toThrow(
      'Commerce order action history cannot be deleted',
    );
    expect(effects).toEqual([]);
  });

  it('refuses a wrong actor, foreign or inactive counterparty, and unsupported draft fields and amounts', async () => {
    const { order, line } = await orderWithLine('sale');
    if (!(order instanceof Order)) throw new Error('Missing sale fixture');
    const { surface, context, effects } = await draftSurface('sale', {
      [line.skuId]: 'kg',
    });
    const input = {
      customerId: order.customerId,
      currency: 'CAD',
      effectiveAt,
      operationId: 'invalid-native-draft',
      lines: [{ skuId: line.skuId, quantity: 1, unitPrice: 50 }],
    };
    await expect(
      surface.invoke(
        'createDraftOrder',
        {
          ...context,
          actor: { ...context.actor, id: 'another-actor' },
        },
        input,
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
    const foreign = await withTenant(
      { tenantId: crypto.randomUUID() },
      async () => (await CustomerCollection.create({ db })).create({}),
    );
    const inactive = await (await CustomerCollection.create({ db })).create({
      status: CustomerStatus.INACTIVE,
    });
    for (const patch of [
      { customerId: foreign.id },
      { customerId: inactive.id },
      { status: ContractStatus.ACCEPTED },
      { currency: 'ZZZ' },
      { currency: 'cad' },
      { reference: 'r'.repeat(81) },
      { reference: 'Shop\tFloor' },
      { lines: [{ ...input.lines[0], quantity: 0 }] },
      { lines: [{ ...input.lines[0], quantity: 1.1234567 }] },
      { lines: [{ ...input.lines[0], unitPrice: 2.25 }] },
      { lines: [{ ...input.lines[0], unitPrice: -1 }] },
      { lines: [{ ...input.lines[0], unit: 'box' }] },
      { lines: [input.lines[0], input.lines[0]] },
    ]) {
      await expect(
        surface.invoke('createDraftOrder', context, { ...input, ...patch }),
      ).rejects.toMatchObject({ code: 'invalid' });
    }
    expect(
      await (await CommerceOrderActionCollection.create({ db })).list(),
    ).toEqual([]);
    expect(effects).toEqual([]);
  });

  it('rolls back the header, an earlier line, and attempt evidence when a later line overflows', async () => {
    const { order, line } = await orderWithLine('sale');
    if (!(order instanceof Order)) throw new Error('Missing sale fixture');
    const second = await (await SkuCollection.create({ db })).create({
      productId: line.productId,
      code: crypto.randomUUID(),
    });
    if (!second.id) throw new Error('Missing second SKU fixture');
    const { surface, context, effects } = await draftSurface('sale', {
      [line.skuId]: 'kg',
      [second.id]: 'kg',
    });
    const contracts = await ContractCollection.create({ db });
    const lines = await ContractLineItemCollection.create({ db });
    const before = [await contracts.count(), await lines.count()];
    const input = {
      customerId: order.customerId,
      currency: 'CAD',
      effectiveAt,
      operationId: 'rollback-native-draft',
      lines: [
        { skuId: line.skuId, quantity: 1, unitPrice: 50 },
        { skuId: second.id, quantity: 2, unitPrice: Number.MAX_SAFE_INTEGER },
      ],
    };
    await expect(
      surface.invoke('createDraftOrder', context, input),
    ).rejects.toMatchObject({ code: 'invalid' });
    expect([await contracts.count(), await lines.count()]).toEqual(before);
    expect(
      await (await CommerceOrderActionCollection.create({ db })).list(),
    ).toEqual([]);
    // The failed attempt did not consume the operation ID.
    const attempts = await Promise.all(
      [1, 2].map(() =>
        surface.invoke('createDraftOrder', context, {
          ...input,
          lines: [input.lines[0]],
        }),
      ),
    );
    expect(attempts.map(({ replayed }) => replayed).sort()).toEqual([
      false,
      true,
    ]);
    const retained = await (
      await CommerceOrderActionCollection.create({ db })
    ).list();
    expect(JSON.parse(retained[0].requestJson)).not.toHaveProperty('reference');
    expect(
      await surface.invoke('createDraftOrder', context, {
        ...input,
        lines: [input.lines[0]],
        reference: '  ',
      }),
    ).toMatchObject({ replayed: true });
    expect([await contracts.count(), await lines.count()]).toEqual(
      before.map((count) => count + 1),
    );
    expect(effects).toEqual([]);
  });

  it('validates installed stock binding targets without changing approved identity or unit order', async () => {
    const item = await orderWithLine('sale');
    const settings = {
      id: 'ignored-legacy-settings-id',
      locationId: 'approved-dock',
      skuUnits: { [item.line.skuId]: 'kg' },
    };
    const binding = normalizeCommerceStockBindingSettings(settings);
    expect(binding).toEqual({
      id: 'stock-market-v1',
      locationId: 'approved-dock',
      skuUnits: { [item.line.skuId]: 'kg' },
    });
    expect(
      normalizeCommerceStockBindingSettings({
        ...settings,
        locationId: ' padded ',
      }),
    ).toBeNull();

    const products = await ProductCollection.create({ db });
    const product = await products.get({ id: item.line.productId });
    if (!product) throw new Error('Product fixture was not persisted');
    product.inStock = false;
    await product.save();

    const validateLocation: CommerceStockLocationValidator = (target) =>
      target.tenantId === principal.tenantId &&
      target.locationId === 'approved-dock';
    const target = {
      database: db,
      tenantId: principal.tenantId,
      settings,
      validateLocation,
    };
    expect(await validateCommerceStockBindingSettings(target)).toBe(true);
    expect(
      await validateCommerceStockBindingSettings({
        ...target,
        settings: { ...settings, locationId: 'unavailable-dock' },
      }),
    ).toBe(false);

    const skus = await SkuCollection.create({ db });
    const wrongTenant = crypto.randomUUID();
    const foreignProduct = await withTenant(
      { tenantId: wrongTenant },
      async () =>
        (await ProductCollection.create({ db })).create({
          name: 'Other tenant product',
        }),
    );
    if (!foreignProduct.id)
      throw new Error('Foreign product fixture was not persisted');
    const detached = await skus.create({
      code: crypto.randomUUID(),
      productId: foreignProduct.id,
    });
    expect(
      await validateCommerceStockBindingSettings({
        ...target,
        settings: { ...settings, skuUnits: { [detached.id ?? '']: 'kg' } },
      }),
    ).toBe(false);
  });

  it('rechecks provider and catalog targets in its transaction while retaining matching draft intent', async () => {
    const { order, line } = await orderWithLine('sale');
    if (!(order instanceof Order))
      throw new Error('Sale fixture was not persisted');
    const binding = normalizeCommerceStockBindingSettings({
      locationId: 'approved-dock',
      skuUnits: { [line.skuId]: 'kg' },
    });
    if (!binding) throw new Error('Valid stock setting failed to load');

    let loaded: DatabaseInterface | undefined;
    let approved = true;
    let available = true;
    const definition = commerceMarketStockRecipeSurface({
      resolveActorProfileId: () => null,
      bindingSettings: ({ database, recipeId, bindingId }) => {
        expect({ recipeId, bindingId }).toEqual({
          recipeId: 'commerce.market-stock',
          bindingId: 'stock',
        });
        loaded = database as DatabaseInterface;
        return approved ? binding : null;
      },
      check: async ({ name, subject, database, context }) => {
        expect(database).toBe(loaded);
        expect(isTransactionHandle(database)).toBe(true);
        expect({ name, subject, tenantId: context.tenantId }).toEqual({
          name: '@happyvertical/smrt-inventory:stock-location',
          subject: { locationId: binding.locationId },
          tenantId: principal.tenantId,
        });
        return { answered: true, reason: available ? undefined : 'Inactive' };
      },
    });
    const surface = await definition.create(
      {
        database: async () => db,
        secretMasterKey: async () => null,
        transaction: <T>(
          run: (scope: CommerceRecipeStockScope) => Promise<T>,
        ) =>
          stockTransaction(run, async () => {
            throw new Error('Draft cannot invoke stock');
          }),
      },
      {
        permit: ({ operation }) =>
          operation.permission === 'commerce.stock.create-draft-order',
      },
    );
    const context = {
      tenantId: principal.tenantId,
      actor: { type: 'user' as const, id: principal.actorId },
    };
    const input = {
      customerId: order.customerId,
      currency: 'CAD',
      effectiveAt,
      operationId: 'validated-binding-draft',
      lines: [{ skuId: line.skuId, quantity: 1, unitPrice: 50 }],
    };
    approved = false;
    await expect(
      surface.invoke('createDraftOrder', context, input),
    ).rejects.toMatchObject({ code: 'unavailable' });
    approved = true;
    const receipt = await surface.invoke('createDraftOrder', context, input);
    expect(receipt).toMatchObject({
      replayed: false,
      receipt: {
        compositionKey: await deterministicId([
          'commerce-order-composition-v2',
          'market-draft',
          'stock-market-v1',
          'approved-dock',
        ]),
      },
    });
    expect(await surface.invoke('createDraftOrder', context, input)).toEqual({
      ...receipt,
      replayed: true,
    });

    available = false;
    await expect(
      surface.invoke('createDraftOrder', context, input),
    ).rejects.toMatchObject({ code: 'conflict' });
    available = true;
    const skus = await SkuCollection.create({ db });
    const sku = await skus.get({ id: line.skuId }, { cache: false });
    if (!sku) throw new Error('SKU fixture was not persisted');
    sku.active = false;
    await sku.save();
    await expect(
      surface.invoke('createDraftOrder', context, {
        ...input,
        operationId: 'inactive-stock-target',
      }),
    ).rejects.toMatchObject({ code: 'invalid' });
  });

  it('refuses to start a native operation when the installed provider validator is missing', async () => {
    const definition: ReturnType<typeof commerceStockRecipeSurface> =
      Reflect.apply(commerceStockRecipeSurface, undefined, [
        'commerce.market-stock',
        async () => {
          throw new Error('Unvalidated binding was loaded');
        },
      ]);
    const surface = await definition.create(
      {
        database: async () => db,
        secretMasterKey: async () => null,
        transaction: async () => {
          throw new Error('Unvalidated transaction was started');
        },
      },
      { permit: () => true },
    );
    await expect(
      surface.invoke(
        'postMarketSale',
        {
          tenantId: principal.tenantId,
          actor: { type: 'user', id: principal.actorId },
        },
        { contractId: 'ignored', operationId: 'must-not-start', effectiveAt },
      ),
    ).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('exposes a market recipe operation using the host-approved binding and caller custody', async () => {
    const { contractId, line } = await orderWithLine('sale', 2);
    const binding = {
      id: 'approved-site',
      locationId: 'market-dock',
      skuUnits: { [line.skuId]: 'kg' },
    };
    const definition = commerceStockRecipeSurface(
      'commerce.market-stock',
      async (_context, transaction) => {
        expect(transaction).not.toBe(db);
        return binding;
      },
      ({ tenantId, locationId }) =>
        tenantId === principal.tenantId && locationId === binding.locationId,
    );
    const calls: CommerceRecipeStockMovement[] = [];
    const host = {
      database: async () => db,
      secretMasterKey: async () => null,
      transaction: <T>(run: (scope: CommerceRecipeStockScope) => Promise<T>) =>
        stockTransaction(run, async (_scope, _action, movement) => {
          calls.push(movement);
        }),
    };
    const surface = await definition.create(host, {
      permit: ({ context, operation }) =>
        context.actor.id === principal.actorId &&
        operation.permission === 'commerce.stock.post-market-sale',
    });
    const context = {
      tenantId: principal.tenantId,
      actor: { type: 'user' as const, id: principal.actorId },
    };
    const input = { contractId, operationId: 'market-surface', effectiveAt };
    await expect(
      surface.invoke(
        'postMarketSale',
        { ...context, actor: { ...context.actor, id: 'other' } },
        input,
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      surface.invoke('postMarketSale', context, {
        ...input,
        locationId: 'other',
      }),
    ).rejects.toMatchObject({ code: 'invalid' });
    const result = await surface.invoke('postMarketSale', context, input);
    expect(result.receipt).toMatchObject({
      actorId: principal.actorId,
      tenantId: principal.tenantId,
    });
    expect(calls).toMatchObject([{ locationId: binding.locationId, qty: 2 }]);
  });
});
