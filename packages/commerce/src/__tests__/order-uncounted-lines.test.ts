import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { OperationError } from '@happyvertical/smrt-core/operation-surface';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import {
  ProductCollection,
  SkuCollection,
} from '@happyvertical/smrt-products/collections';
import { afterEach, beforeEach, describe, expect } from 'vitest';
import { ContractCollection } from '../collections/ContractCollection.js';
import { ContractLineItemCollection } from '../collections/ContractLineItemCollection.js';
import { CustomerCollection } from '../collections/CustomerCollection.js';
import { FulfillmentCollection } from '../collections/FulfillmentCollection.js';
import { FulfillmentLineItemCollection } from '../collections/FulfillmentLineItemCollection.js';
import { VendorCollection } from '../collections/VendorCollection.js';
import { CommerceOrderActionCollection } from '../models/CommerceOrderAction.js';
import { Order, PurchaseOrder } from '../models/Contract.js';
import {
  acceptWarehouseSale,
  type CommerceRecipeStockMovement,
  type CommerceRecipeStockScope,
  issueStockedPurchaseOrder,
  postMarketSale,
  reverseMarketSale,
  shipWarehouseFulfillment,
} from '../order-stock-recipes.js';
import type { CommerceStockRecipeId } from '../order-stock-surface.js';
import { ContractStatus, FulfillmentType } from '../types/index.js';
import { commerceStockRecipeSurface } from './helpers/stock-surface.js';
import {
  seedV2Tenant,
  tenantIt,
  useTenancy,
  V2_TENANT,
} from './helpers/v2-tenant.js';

const it = tenantIt();
const databaseType = process.env.SMRT_TEST_PGLITE === '1' ? 'pglite' : 'sqlite';
const principal = { tenantId: V2_TENANT, actorId: 'test-clerk' };
const context = {
  tenantId: principal.tenantId,
  actor: { type: 'user' as const, id: principal.actorId },
};
const effectiveAt = '2026-12-14T15:00:00.000Z';

type Effect = { action: string; skuId: string; qty: number };

/** Sales that mix counted stock with labour, services and fees (#6503). */
describe(`Commerce sales with lines whose stock is not counted (${databaseType})`, () => {
  let db: DatabaseInterface;
  useTenancy();
  beforeEach(async () => {
    db = await getTestDatabase({ type: databaseType, url: ':memory:' });
    // A 5% default tax code, so totals show that every line is taxed.
    await seedV2Tenant(db, V2_TENANT);
  });
  afterEach(async () => {
    await db.close?.();
  });

  async function catalogItem(name: string, stockCounted?: boolean) {
    const product = await (await ProductCollection.create({ db })).create({
      name,
      ...(stockCounted === undefined ? {} : { stockCounted }),
    });
    const sku = await (await SkuCollection.create({ db })).create({
      productId: product.id,
      code: crypto.randomUUID(),
    });
    if (!product.id || !sku.id) throw new Error('Missing catalog fixture');
    return { productId: product.id, skuId: sku.id, code: sku.code };
  }

  async function setStockCounted(productId: string, stockCounted: boolean) {
    const product = await (await ProductCollection.create({ db })).get(
      { id: productId },
      { cache: false },
    );
    if (!product) throw new Error('Missing product fixture');
    Object.assign(product, { stockCounted });
    await product.save();
  }

  async function customerId() {
    const customer = await (await CustomerCollection.create({ db })).create({});
    if (!customer.id) throw new Error('Missing customer fixture');
    return customer.id;
  }

  async function order(contractId: string) {
    const found = await (await ContractCollection.create({ db })).get(
      { id: contractId },
      { cache: false },
    );
    if (!found) throw new Error('Missing order');
    return found;
  }

  async function evidence(contractId: string) {
    return (await CommerceOrderActionCollection.create({ db })).list({
      where: { contractId },
    });
  }

  /** Runs a recipe in one transaction and records what it asks of stock. */
  function stockTransaction<T>(
    effects: Effect[],
    run: (scope: CommerceRecipeStockScope) => Promise<T>,
    refuse?: (effect: CommerceRecipeStockMovement) => boolean,
  ): Promise<T> {
    if (!db.transaction) throw new Error('Test adapter requires transactions');
    return db.transaction(async (tx) => {
      const pending: Effect[] = [];
      const result = await run({
        database: tx,
        invoke: async (_bindingId, action, effect) => {
          // What the stock provider answers when there is not enough.
          if (refuse?.(effect))
            throw new OperationError(
              'conflict',
              'Insufficient stock for this operation.',
            );
          pending.push({ action, skuId: effect.skuId, qty: effect.qty });
        },
      });
      effects.push(...pending);
      return result;
    });
  }

  async function surface(
    recipe: CommerceStockRecipeId,
    skuUnits: Record<string, string>,
    refuse?: (effect: CommerceRecipeStockMovement) => boolean,
  ) {
    const effects: Effect[] = [];
    const mounted = await commerceStockRecipeSurface(
      recipe,
      async () => ({ id: 'approved-provider', locationId: 'shop', skuUnits }),
      ({ tenantId, locationId }) =>
        tenantId === principal.tenantId && locationId === 'shop',
    ).create(
      {
        database: async () => db,
        secretMasterKey: async () => null,
        transaction: <T>(
          run: (scope: CommerceRecipeStockScope) => Promise<T>,
        ) => stockTransaction(effects, run, refuse),
      },
      { permit: () => true },
    );
    return { surface: mounted, effects };
  }

  it('drafts and posts a sale of a counted product and a service, taking stock for the counted line only', async () => {
    const pads = await catalogItem('Brake pads');
    const tuneUp = await catalogItem('Tune-up', false);
    const { surface: market, effects } = await surface(
      'commerce.market-stock',
      { [pads.skuId]: 'each' },
    );
    const draftInput = {
      customerId: await customerId(),
      currency: 'CAD',
      effectiveAt,
      operationId: 'draft-mixed',
      lines: [
        { skuId: pads.skuId, quantity: 2, unitPrice: 1500 },
        { skuId: tuneUp.skuId, quantity: 1, unitPrice: 6000 },
      ],
    };
    const draft = (await market.invoke(
      'createDraftOrder',
      context,
      draftInput,
    )) as { receipt: { contractId: string } };
    expect(draft).toMatchObject({
      replayed: false,
      receipt: {
        status: ContractStatus.DRAFT,
        subtotal: 9000,
        taxAmount: 450,
        totalAmount: 9450,
        lines: [
          { skuId: pads.skuId, unit: 'each', quantity: 2, unitPrice: 1500 },
          {
            skuId: tuneUp.skuId,
            productId: tuneUp.productId,
            sku: tuneUp.code,
            description: 'Tune-up',
            unit: '',
            stockCounted: false,
            quantity: 1,
            unitPrice: 6000,
          },
        ],
      },
    });
    expect(
      await market.invoke('createDraftOrder', context, draftInput),
    ).toEqual({ ...draft, replayed: true });
    expect(effects).toEqual([]);

    const { contractId } = draft.receipt;
    const postInput = { contractId, operationId: 'post-mixed', effectiveAt };
    const posted = await market.invoke('postMarketSale', context, postInput);
    expect(posted).toMatchObject({
      replayed: false,
      receipt: {
        kind: 'sale-post',
        lines: [{ skuId: pads.skuId, unit: 'each', quantity: 2 }],
        unlinkedLineCount: 1,
      },
    });
    expect(effects).toEqual([{ action: 'issue', skuId: pads.skuId, qty: 2 }]);
    expect(await order(contractId)).toMatchObject({
      status: ContractStatus.ACCEPTED,
      subtotal: 9000,
      taxAmount: 450,
      totalAmount: 9450,
    });

    // Replaying the posting answers from its receipt: nothing is issued again.
    expect(await market.invoke('postMarketSale', context, postInput)).toEqual({
      ...posted,
      replayed: true,
    });
    expect(effects).toHaveLength(1);
  });

  it('posts a sale with a line that names no product, taking stock for the linked line only', async () => {
    const pads = await catalogItem('Brake pads');
    const sale = new Order({
      db,
      customerId: await customerId(),
      currency: 'CAD',
    });
    await sale.initialize();
    await sale.save();
    const lines = await ContractLineItemCollection.create({ db });
    await lines.create({
      contractId: sale.id,
      productId: pads.productId,
      sku: pads.code,
      skuId: pads.skuId,
      description: 'Brake pads',
      unit: 'each',
      quantity: 2,
      unitPrice: 1500,
    });
    await lines.create({
      contractId: sale.id,
      description: 'Delivery fee',
      quantity: 1,
      unitPrice: 800,
    });
    const contractId = sale.id ?? '';
    const binding = {
      id: 'approved-provider',
      locationId: 'shop',
      skuUnits: { [pads.skuId]: 'each' },
    };
    const input = { contractId, operationId: 'post-fee', effectiveAt };
    const effects: Effect[] = [];
    const posted = await stockTransaction(effects, (scope) =>
      postMarketSale(scope, principal, binding, input),
    );
    expect(posted.receipt).toMatchObject({
      lines: [{ skuId: pads.skuId, quantity: 2 }],
      unlinkedLineCount: 1,
    });
    expect(effects).toEqual([{ action: 'issue', skuId: pads.skuId, qty: 2 }]);
    expect(await order(contractId)).toMatchObject({
      status: ContractStatus.ACCEPTED,
      subtotal: 3800,
      taxAmount: 190,
      totalAmount: 3990,
    });
    const replay = await stockTransaction(effects, (scope) =>
      postMarketSale(scope, principal, binding, input),
    );
    expect(replay).toEqual({ ...posted, replayed: true });
    expect(effects).toHaveLength(1);
  });

  it('undoes a mixed sale and puts back only the stock it took', async () => {
    const pads = await catalogItem('Brake pads');
    const tuneUp = await catalogItem('Tune-up', false);
    const sale = new Order({
      db,
      customerId: await customerId(),
      currency: 'CAD',
    });
    await sale.initialize();
    await sale.save();
    const lines = await ContractLineItemCollection.create({ db });
    await lines.create({
      contractId: sale.id,
      productId: pads.productId,
      sku: pads.code,
      skuId: pads.skuId,
      description: 'Brake pads',
      unit: 'each',
      quantity: 2,
      unitPrice: 1500,
    });
    // Labour: a product whose stock is not counted.
    await lines.create({
      contractId: sale.id,
      productId: tuneUp.productId,
      sku: tuneUp.code,
      skuId: tuneUp.skuId,
      description: 'Tune-up',
      unit: '',
      quantity: 1,
      unitPrice: 6000,
    });
    // A fee that names no product at all.
    await lines.create({
      contractId: sale.id,
      description: 'Delivery fee',
      quantity: 1,
      unitPrice: 800,
    });
    const contractId = sale.id ?? '';
    const binding = {
      id: 'approved-provider',
      locationId: 'shop',
      skuUnits: { [pads.skuId]: 'each' },
    };
    const effects: Effect[] = [];
    const posted = await stockTransaction(effects, (scope) =>
      postMarketSale(scope, principal, binding, {
        contractId,
        operationId: 'post-to-undo',
        effectiveAt,
      }),
    );
    expect(posted.receipt).toMatchObject({
      lines: [{ skuId: pads.skuId, quantity: 2 }],
      unlinkedLineCount: 2,
    });
    expect(effects).toEqual([{ action: 'issue', skuId: pads.skuId, qty: 2 }]);

    // The marker changing later does not change what the sale took.
    await setStockCounted(tuneUp.productId, true);
    const undo = { contractId, operationId: 'undo-mixed', effectiveAt };
    const undone = await stockTransaction(effects, (scope) =>
      reverseMarketSale(scope, principal, binding, undo),
    );
    expect(undone).toMatchObject({
      replayed: false,
      receipt: {
        kind: 'sale-reverse',
        saleActionId: posted.receipt.id,
        lines: [{ skuId: pads.skuId, quantity: 2 }],
      },
    });
    // Only the brake pads go back: nothing for the labour or the fee.
    expect(effects).toEqual([
      { action: 'issue', skuId: pads.skuId, qty: 2 },
      { action: 'receive', skuId: pads.skuId, qty: 2 },
    ]);
    // The sale keeps every line and its amount; only its status changes.
    expect(await order(contractId)).toMatchObject({
      status: ContractStatus.CANCELLED,
      subtotal: 9800,
      taxAmount: 490,
      totalAmount: 10290,
    });
    expect(await lines.list({ where: { contractId } })).toHaveLength(3);

    const again = await stockTransaction(effects, (scope) =>
      reverseMarketSale(scope, principal, binding, undo),
    );
    expect(again).toEqual({ ...undone, replayed: true });
    expect(effects).toHaveLength(2);
  });

  it('changes and cancels a draft that carries a service, without touching stock', async () => {
    const pads = await catalogItem('Brake pads');
    const tuneUp = await catalogItem('Tune-up', false);
    const { surface: market, effects } = await surface(
      'commerce.market-stock',
      { [pads.skuId]: 'each' },
    );
    const buyer = await customerId();
    const draft = (await market.invoke('createDraftOrder', context, {
      customerId: buyer,
      currency: 'CAD',
      effectiveAt,
      operationId: 'draft-to-change',
      lines: [
        { skuId: pads.skuId, quantity: 2, unitPrice: 1500 },
        { skuId: tuneUp.skuId, quantity: 1, unitPrice: 6000 },
      ],
    })) as { receipt: { contractId: string } };
    const { contractId } = draft.receipt;

    const changed = await market.invoke('changeDraftOrder', context, {
      contractId,
      customerId: buyer,
      currency: 'CAD',
      effectiveAt,
      operationId: 'change-draft',
      lines: [
        { skuId: pads.skuId, quantity: 1, unitPrice: 1500 },
        { skuId: tuneUp.skuId, quantity: 2, unitPrice: 6000 },
      ],
    });
    expect(changed).toMatchObject({
      receipt: {
        subtotal: 13500,
        taxAmount: 675,
        totalAmount: 14175,
        lines: [
          { skuId: pads.skuId, unit: 'each', quantity: 1 },
          { skuId: tuneUp.skuId, unit: '', stockCounted: false, quantity: 2 },
        ],
      },
    });
    await market.invoke('cancelDraftOrder', context, {
      contractId,
      effectiveAt,
      operationId: 'cancel-draft',
    });
    expect((await order(contractId)).status).toBe(ContractStatus.CANCELLED);
    expect(effects).toEqual([]);
  });

  it('refuses the whole sale when the counted line is short of stock, then posts it once stock is there', async () => {
    const pads = await catalogItem('Brake pads');
    const tuneUp = await catalogItem('Tune-up', false);
    let short = true;
    const { surface: market, effects } = await surface(
      'commerce.market-stock',
      { [pads.skuId]: 'each' },
      () => short,
    );
    const draft = (await market.invoke('createDraftOrder', context, {
      customerId: await customerId(),
      currency: 'CAD',
      effectiveAt,
      operationId: 'draft-short',
      lines: [
        { skuId: tuneUp.skuId, quantity: 1, unitPrice: 6000 },
        { skuId: pads.skuId, quantity: 2, unitPrice: 1500 },
      ],
    })) as { receipt: { contractId: string } };
    const { contractId } = draft.receipt;
    const input = { contractId, operationId: 'post-short', effectiveAt };
    await expect(
      market.invoke('postMarketSale', context, input),
    ).rejects.toMatchObject({
      code: 'conflict',
      message: 'Insufficient stock for this operation.',
    });
    expect((await order(contractId)).status).toBe(ContractStatus.DRAFT);
    // Only the draft is on record: the refused posting left no evidence.
    expect(await evidence(contractId)).toHaveLength(1);
    expect(effects).toEqual([]);

    short = false;
    await market.invoke('postMarketSale', context, input);
    expect((await order(contractId)).status).toBe(ContractStatus.ACCEPTED);
    expect(effects).toEqual([{ action: 'issue', skuId: pads.skuId, qty: 2 }]);
  });

  it('keeps a posted sale as it was recorded when the products change afterwards', async () => {
    const pads = await catalogItem('Brake pads');
    const tuneUp = await catalogItem('Tune-up', false);
    const skuUnits = { [pads.skuId]: 'each' };
    const { surface: market, effects } = await surface(
      'commerce.market-stock',
      skuUnits,
    );
    const draft = (await market.invoke('createDraftOrder', context, {
      customerId: await customerId(),
      currency: 'CAD',
      effectiveAt,
      operationId: 'draft-flip',
      lines: [
        { skuId: pads.skuId, quantity: 2, unitPrice: 1500 },
        { skuId: tuneUp.skuId, quantity: 1, unitPrice: 6000 },
      ],
    })) as { receipt: { contractId: string } };
    const input = {
      contractId: draft.receipt.contractId,
      operationId: 'post-flip',
      effectiveAt,
    };
    const posted = await market.invoke('postMarketSale', context, input);
    expect(effects).toHaveLength(1);

    await setStockCounted(tuneUp.productId, true);
    await setStockCounted(pads.productId, false);
    expect(await market.invoke('postMarketSale', context, input)).toEqual({
      ...posted,
      replayed: true,
    });
    expect(effects).toEqual([{ action: 'issue', skuId: pads.skuId, qty: 2 }]);
  });

  it('decides at posting: a product marked not counted after the draft moves no stock', async () => {
    const pads = await catalogItem('Brake pads');
    const fitting = await catalogItem('Fitting');
    const { surface: market, effects } = await surface(
      'commerce.market-stock',
      { [pads.skuId]: 'each', [fitting.skuId]: 'each' },
    );
    const draft = (await market.invoke('createDraftOrder', context, {
      customerId: await customerId(),
      currency: 'CAD',
      effectiveAt,
      operationId: 'draft-later',
      lines: [
        { skuId: pads.skuId, quantity: 2, unitPrice: 1500 },
        { skuId: fitting.skuId, quantity: 1, unitPrice: 2500 },
      ],
    })) as { receipt: { contractId: string } };
    await setStockCounted(fitting.productId, false);
    const posted = await market.invoke('postMarketSale', context, {
      contractId: draft.receipt.contractId,
      operationId: 'post-later',
      effectiveAt,
    });
    expect(posted).toMatchObject({
      receipt: { lines: [{ skuId: pads.skuId }], unlinkedLineCount: 1 },
    });
    expect(effects).toEqual([{ action: 'issue', skuId: pads.skuId, qty: 2 }]);
    expect(await order(draft.receipt.contractId)).toMatchObject({
      status: ContractStatus.ACCEPTED,
      subtotal: 5500,
      totalAmount: 5775,
    });
  });

  it('refuses a product that became counted after the draft and has no approved unit', async () => {
    const tuneUp = await catalogItem('Tune-up', false);
    const pads = await catalogItem('Brake pads');
    const { surface: market, effects } = await surface(
      'commerce.market-stock',
      { [pads.skuId]: 'each' },
    );
    const draft = (await market.invoke('createDraftOrder', context, {
      customerId: await customerId(),
      currency: 'CAD',
      effectiveAt,
      operationId: 'draft-counted-later',
      lines: [{ skuId: tuneUp.skuId, quantity: 1, unitPrice: 6000 }],
    })) as { receipt: { contractId: string } };
    await setStockCounted(tuneUp.productId, true);
    await expect(
      market.invoke('postMarketSale', context, {
        contractId: draft.receipt.contractId,
        operationId: 'post-counted-later',
        effectiveAt,
      }),
    ).rejects.toMatchObject({ code: 'invalid' });
    expect((await order(draft.receipt.contractId)).status).toBe(
      ContractStatus.DRAFT,
    );
    expect(effects).toEqual([]);
  });

  it('posts a sale of services alone without asking stock for anything', async () => {
    const pads = await catalogItem('Brake pads');
    const tuneUp = await catalogItem('Tune-up', false);
    const { surface: market, effects } = await surface(
      'commerce.market-stock',
      { [pads.skuId]: 'each' },
    );
    const draft = (await market.invoke('createDraftOrder', context, {
      customerId: await customerId(),
      currency: 'CAD',
      effectiveAt,
      operationId: 'draft-service',
      lines: [{ skuId: tuneUp.skuId, quantity: 1.5, unitPrice: 6000 }],
    })) as { receipt: { contractId: string } };
    const posted = await market.invoke('postMarketSale', context, {
      contractId: draft.receipt.contractId,
      operationId: 'post-service',
      effectiveAt,
    });
    expect(posted).toMatchObject({
      receipt: { lines: [], unlinkedLineCount: 1 },
    });
    expect(effects).toEqual([]);
    expect(await order(draft.receipt.contractId)).toMatchObject({
      status: ContractStatus.ACCEPTED,
      subtotal: 9000,
      totalAmount: 9450,
    });
  });

  it('treats a product whose marker was never set as counted', async () => {
    const pads = await catalogItem('Brake pads');
    const legacy = await catalogItem('Chain');
    // A row written before the column existed reads NULL.
    await db.query('UPDATE products SET stock_counted = NULL WHERE id = ?', [
      legacy.productId,
    ]);
    const input = {
      customerId: await customerId(),
      currency: 'CAD',
      effectiveAt,
      lines: [{ skuId: legacy.skuId, quantity: 1, unitPrice: 900 }],
    };
    const unapproved = await surface('commerce.market-stock', {
      [pads.skuId]: 'each',
    });
    await expect(
      unapproved.surface.invoke('createDraftOrder', context, {
        ...input,
        operationId: 'draft-legacy-unapproved',
      }),
    ).rejects.toMatchObject({ code: 'invalid' });

    const approved = await surface('commerce.market-stock', {
      [pads.skuId]: 'each',
      [legacy.skuId]: 'each',
    });
    const draft = (await approved.surface.invoke('createDraftOrder', context, {
      ...input,
      operationId: 'draft-legacy',
    })) as { receipt: { contractId: string; lines: object[] } };
    expect(draft.receipt.lines[0]).not.toHaveProperty('stockCounted');
    await approved.surface.invoke('postMarketSale', context, {
      contractId: draft.receipt.contractId,
      operationId: 'post-legacy',
      effectiveAt,
    });
    expect(approved.effects).toEqual([
      { action: 'issue', skuId: legacy.skuId, qty: 1 },
    ]);
  });

  it('reserves and ships only the counted line of a warehouse sale', async () => {
    const pads = await catalogItem('Brake pads');
    const tuneUp = await catalogItem('Tune-up', false);
    const sale = new Order({
      db,
      customerId: await customerId(),
      currency: 'CAD',
    });
    await sale.initialize();
    await sale.save();
    const contractId = sale.id ?? '';
    const lines = await ContractLineItemCollection.create({ db });
    const stocked = await lines.create({
      contractId,
      productId: pads.productId,
      sku: pads.code,
      skuId: pads.skuId,
      description: 'Brake pads',
      unit: 'each',
      quantity: 2,
      unitPrice: 1500,
    });
    await lines.create({
      contractId,
      productId: tuneUp.productId,
      sku: tuneUp.code,
      skuId: tuneUp.skuId,
      description: 'Tune-up',
      quantity: 1,
      unitPrice: 6000,
    });
    const binding = {
      id: 'approved-warehouse',
      locationId: 'shop',
      skuUnits: { [pads.skuId]: 'each' },
    };
    const effects: Effect[] = [];
    const accepted = await stockTransaction(effects, (scope) =>
      acceptWarehouseSale(scope, principal, binding, {
        contractId,
        operationId: 'accept',
        effectiveAt,
      }),
    );
    expect(accepted.receipt).toMatchObject({
      lines: [{ skuId: pads.skuId, quantity: 2 }],
      unlinkedLineCount: 1,
    });
    expect(effects).toEqual([{ action: 'reserve', skuId: pads.skuId, qty: 2 }]);

    const fulfillment = await (
      await FulfillmentCollection.create({ db })
    ).create({ contractId, fulfillmentType: FulfillmentType.SHIPMENT });
    await (await FulfillmentLineItemCollection.create({ db })).create({
      fulfillmentId: fulfillment.id,
      contractLineItemId: stocked.id,
      quantityFulfilled: 2,
    });
    const shipped = await stockTransaction(effects, (scope) =>
      shipWarehouseFulfillment(scope, principal, binding, {
        contractId,
        fulfillmentId: fulfillment.id ?? '',
        operationId: 'ship',
        effectiveAt,
      }),
    );
    // What a later action undoes or ships is the receipt's stock lines only.
    expect(shipped.receipt.lines).toEqual(accepted.receipt.lines);
    expect(effects).toEqual([
      { action: 'reserve', skuId: pads.skuId, qty: 2 },
      { action: 'fulfill', skuId: pads.skuId, qty: 2 },
    ]);
  });

  it('keeps purchase orders to counted stock', async () => {
    const pads = await catalogItem('Brake pads');
    const tuneUp = await catalogItem('Tune-up', false);
    const vendor = await (await VendorCollection.create({ db })).create({
      name: 'Parts supplier',
    });
    const skuUnits = { [pads.skuId]: 'each', [tuneUp.skuId]: 'hour' };
    const { surface: purchasing, effects } = await surface(
      'commerce.purchase-stock',
      skuUnits,
    );
    await expect(
      purchasing.invoke('createDraftPurchaseOrder', context, {
        vendorId: vendor.id,
        currency: 'CAD',
        effectiveAt,
        operationId: 'po-service',
        lines: [{ skuId: tuneUp.skuId, quantity: 1, unitPrice: 6000 }],
      }),
    ).rejects.toMatchObject({
      code: 'invalid',
      message: expect.stringContaining('Stock is not counted'),
    });

    const po = new PurchaseOrder({ db, vendorId: vendor.id, currency: 'CAD' });
    await po.initialize();
    await po.save();
    const lines = await ContractLineItemCollection.create({ db });
    await lines.create({
      contractId: po.id,
      productId: pads.productId,
      sku: pads.code,
      skuId: pads.skuId,
      description: 'Brake pads',
      unit: 'each',
      quantity: 10,
      unitPrice: 700,
    });
    await lines.create({
      contractId: po.id,
      description: 'Freight',
      quantity: 1,
      unitPrice: 2000,
    });
    await expect(
      stockTransaction(effects, (scope) =>
        issueStockedPurchaseOrder(
          scope,
          principal,
          { id: 'approved-provider', locationId: 'shop', skuUnits },
          { contractId: po.id ?? '', operationId: 'po-issue', effectiveAt },
        ),
      ),
    ).rejects.toThrow('requires an approved SKU and unit');
    expect(effects).toEqual([]);
  });
});
