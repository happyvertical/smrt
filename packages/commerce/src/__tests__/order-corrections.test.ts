import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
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
import { InvoiceCollection } from '../collections/InvoiceCollection.js';
import { InvoiceLineItemCollection } from '../collections/InvoiceLineItemCollection.js';
import { PaymentAllocationCollection } from '../collections/PaymentAllocationCollection.js';
import { PaymentCollection } from '../collections/PaymentCollection.js';
import { setDocumentLines } from '../document-lines.js';
import {
  recordInvoicePayment,
  recordInvoiceSent,
} from '../invoice-payments.js';
import { CommerceOrderActionCollection } from '../models/CommerceOrderAction.js';
import { openOrderCodeReason } from '../order-stock-binding.js';
import type {
  CommerceRecipeStockMovement,
  CommerceRecipeStockScope,
} from '../order-stock-recipes.js';
import { reverseRecordedPayment } from '../payment-reversal.js';
import { ensureTenantSettlementAccounts } from '../settlement-accounts.js';
import {
  ContractStatus,
  FulfillmentStatus,
  FulfillmentType,
  InvoiceStatus,
  PaymentMethod,
  PaymentStatus,
} from '../types/index.js';
import { commerceStockRecipeSurface } from './helpers/stock-surface.js';
import {
  seedV2Tenant,
  tenantIt,
  useTenancy,
  V2_TENANT,
} from './helpers/v2-tenant.js';

const it = tenantIt();
const databaseType = process.env.SMRT_TEST_PGLITE === '1' ? 'pglite' : 'sqlite';
const effectiveAt = '2026-12-14T15:00:00.000Z';
const context = {
  tenantId: V2_TENANT,
  actor: { type: 'user' as const, id: 'test-clerk' },
};

describe('Correcting market sales', () => {
  let db: DatabaseInterface;
  /** What the owner approved, changed by a test as the owner would. */
  let binding: { locationId: string; skuUnits: Record<string, string> };
  let effects: (CommerceRecipeStockMovement & { action: string })[];
  let failStock: boolean;

  useTenancy();
  beforeEach(async () => {
    db = await getTestDatabase({ type: databaseType, url: ':memory:' });
    await seedV2Tenant(db, V2_TENANT, { percent: null });
    binding = { locationId: 'counter', skuUnits: {} };
    effects = [];
    failStock = false;
  });
  afterEach(async () => {
    await db.close?.();
  });

  async function product(name: string, unit = 'each') {
    const row = await (await ProductCollection.create({ db })).create({ name });
    const sku = await (await SkuCollection.create({ db })).create({
      productId: row.id ?? '',
      name,
      code: `${name}-1`,
    });
    if (!sku.id) throw new Error('Missing SKU');
    binding.skuUnits[sku.id] = unit;
    return sku.id;
  }

  async function customer() {
    const { id } = await (await CustomerCollection.create({ db })).create({});
    if (!id) throw new Error('Missing customer');
    return id;
  }

  async function invoke(name: string, input: Record<string, unknown>) {
    const surface = await commerceStockRecipeSurface(
      'commerce.market-stock',
      async () => ({ id: 'stock-market-v1', ...binding }),
      () => true,
    ).create(
      {
        database: async () => db,
        secretMasterKey: async () => null,
        transaction: <T>(
          run: (scope: CommerceRecipeStockScope) => Promise<T>,
        ) => {
          if (!db.transaction) throw new Error('Needs transactions');
          return db.transaction((tx) =>
            run({
              database: tx,
              invoke: async (_binding, action, movement) => {
                if (failStock) throw new Error('Stock is unavailable');
                effects.push({ action, ...movement });
              },
            }),
          );
        },
      },
      { permit: () => true },
    );
    return surface.invoke(name, context, {
      operationId: crypto.randomUUID(),
      effectiveAt,
      ...input,
    }) as Promise<{
      replayed: boolean;
      receipt: any;
    }>;
  }

  async function draft(
    skuId: string,
    customerId: string,
    quantity = 2,
  ): Promise<string> {
    const { receipt } = await invoke('createDraftOrder', {
      customerId,
      currency: 'CAD',
      reference: 'Saturday',
      lines: [{ skuId, quantity, unitPrice: 300 }],
    });
    return receipt.contractId;
  }

  const order = async (id: string) =>
    (await ContractCollection.create({ db })).get({ id }, { cache: false });
  const lines = async (contractId: string) =>
    (await ContractLineItemCollection.create({ db })).list({
      where: { contractId },
      orderBy: 'description ASC',
    });
  const history = async (contractId: string) =>
    (
      await (
        await CommerceOrderActionCollection.create({ db })
      ).list({
        where: { contractId },
      })
    )
      .map(({ kind }) => kind)
      .sort();
  async function setHidden(skuId: string) {
    const sku = await (await SkuCollection.create({ db })).get({ id: skuId });
    if (!sku) throw new Error('Missing SKU');
    sku.active = false;
    await sku.save();
  }

  it('changes or cancels a draft whose product lost its approved unit', async () => {
    const duplicate = await product('Bread');
    const bread = await product('Sourdough');
    const buyer = await customer();
    const first = await draft(duplicate, buyer);
    const second = await draft(duplicate, buyer);
    // The owner reviews recording again without the duplicate product.
    delete binding.skuUnits[duplicate];
    await expect(
      invoke('postMarketSale', { contractId: first }),
    ).rejects.toMatchObject({ code: 'invalid' });

    await invoke('changeDraftOrder', {
      contractId: first,
      customerId: buyer,
      currency: 'CAD',
      lines: [{ skuId: bread, quantity: 3, unitPrice: 450 }],
    });
    await invoke('postMarketSale', { contractId: first });
    expect(await order(first)).toMatchObject({
      status: ContractStatus.ACCEPTED,
      totalAmount: 1350,
    });
    expect(effects).toMatchObject([{ action: 'issue', skuId: bread, qty: 3 }]);

    const cancel = { contractId: second, operationId: 'cancel-second' };
    const cancelled = await invoke('cancelDraftOrder', cancel);
    expect((await order(second))?.status).toBe(ContractStatus.CANCELLED);
    expect(await invoke('cancelDraftOrder', cancel)).toEqual({
      ...cancelled,
      replayed: true,
    });
    expect(await history(second)).toEqual([
      'market-order-cancel',
      'market-order-draft',
    ]);
    expect(effects).toHaveLength(1);
    for (const name of ['cancelDraftOrder', 'postMarketSale'])
      await expect(invoke(name, { contractId: second })).rejects.toMatchObject({
        code: 'invalid',
      });
  });

  it('replaces a draft in full, keeps line identity and records what it was', async () => {
    const bread = await product('Bread');
    const cake = await product('Cake');
    const [before, after] = [await customer(), await customer()];
    const { receipt } = await invoke('createDraftOrder', {
      customerId: before,
      currency: 'CAD',
      reference: 'Saturday',
      lines: [
        { skuId: bread, quantity: 2, unitPrice: 300 },
        { skuId: cake, quantity: 1, unitPrice: 2000 },
      ],
    });
    const { contractId } = receipt;
    const [breadLine] = await lines(contractId);
    // The unit is the one approved now, not the one first saved.
    binding.skuUnits[bread] = 'loaf';
    const change = {
      contractId,
      operationId: 'fix-draft',
      customerId: after,
      currency: 'USD',
      reference: 'Sunday',
      lines: [{ skuId: bread, quantity: 4, unitPrice: 350 }],
    };
    const changed = await invoke('changeDraftOrder', change);
    expect(changed.receipt).toMatchObject({
      kind: 'market-order-change',
      customerId: after,
      currency: 'USD',
      totalAmount: 1400,
      lines: [{ lineId: breadLine.id, unit: 'loaf', quantity: 4 }],
      previous: {
        customerId: before,
        currency: 'CAD',
        reference: 'Saturday',
        totalAmount: 2600,
        lines: expect.arrayContaining([
          expect.objectContaining({ skuId: cake, unitPrice: 2000 }),
          expect.objectContaining({ skuId: bread, unit: 'each' }),
        ]),
      },
    });
    expect(changed.receipt.previous.lines).toHaveLength(2);
    expect(await order(contractId)).toMatchObject({
      status: ContractStatus.DRAFT,
      customerId: after,
      currency: 'USD',
      reference: 'Sunday',
      totalAmount: 1400,
    });
    expect(await lines(contractId)).toMatchObject([
      { id: breadLine.id, quantity: 4, unitPrice: 350, unit: 'loaf' },
    ]);
    expect(await invoke('changeDraftOrder', change)).toEqual({
      ...changed,
      replayed: true,
    });
    await expect(
      invoke('changeDraftOrder', { ...change, reference: 'Monday' }),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(effects).toEqual([]);
  });

  it('leaves a draft untouched when any part of a change is refused', async () => {
    const bread = await product('Bread');
    const cake = await product('Cake');
    const buyer = await customer();
    const contractId = await draft(bread, buyer);
    await setHidden(cake);
    const change = {
      contractId,
      customerId: buyer,
      currency: 'CAD',
      lines: [{ skuId: bread, quantity: 9, unitPrice: 1 }],
    };
    for (const patch of [
      { customerId: crypto.randomUUID() },
      { lines: [] },
      { lines: [...change.lines, { ...change.lines[0], skuId: cake }] },
      { lines: [{ ...change.lines[0], quantity: 0 }] },
      { contractId: crypto.randomUUID() },
    ])
      await expect(
        invoke('changeDraftOrder', { ...change, ...patch }),
      ).rejects.toMatchObject({ code: 'invalid' });
    expect(await lines(contractId)).toMatchObject([
      { quantity: 2, unitPrice: 300 },
    ]);
    expect(await history(contractId)).toEqual(['market-order-draft']);

    await invoke('postMarketSale', { contractId });
    await expect(invoke('changeDraftOrder', change)).rejects.toMatchObject({
      code: 'invalid',
      message: expect.stringContaining('has not been posted'),
    });
  });

  it('keeps recording on and a hidden product on its own draft', async () => {
    const bread = await product('Bread');
    const cake = await product('Cake');
    const buyer = await customer();
    const contractId = await draft(cake, buyer);
    await setHidden(cake);
    // Hiding one product must not stop sales of another.
    await invoke('postMarketSale', { contractId: await draft(bread, buyer) });
    await expect(draft(cake, buyer)).rejects.toMatchObject({ code: 'invalid' });
    await invoke('changeDraftOrder', {
      contractId,
      customerId: buyer,
      currency: 'CAD',
      lines: [{ skuId: cake, quantity: 1, unitPrice: 1500 }],
    });
    await invoke('postMarketSale', { contractId });
    expect((await order(contractId))?.status).toBe(ContractStatus.ACCEPTED);
  });

  it('undoes a posted sale once, linked to its posting, even after its product changed', async () => {
    const cake = await product('Cake', 'box');
    const contractId = await draft(cake, await customer(), 1.5);
    const posted = await invoke('postMarketSale', { contractId });
    await setHidden(cake);
    binding.skuUnits = { [await product('Bread')]: 'each' };

    failStock = true;
    const undo = { contractId, operationId: 'undo-sale' };
    await expect(invoke('reverseMarketSale', undo)).rejects.toThrow();
    expect((await order(contractId))?.status).toBe(ContractStatus.ACCEPTED);
    failStock = false;

    const undone = await invoke('reverseMarketSale', undo);
    expect(undone.receipt).toMatchObject({
      kind: 'sale-reverse',
      saleActionId: posted.receipt.id,
      lines: posted.receipt.lines,
    });
    expect(effects).toMatchObject([
      { action: 'issue', skuId: cake, qty: 1.5, reasonCode: 'sale' },
      {
        action: 'receive',
        skuId: cake,
        qty: 1.5,
        locationId: 'counter',
        reasonCode: 'sale-reversal',
        sourceId: undone.receipt.id,
      },
    ]);
    // The sale stays with its amount and its lines, only its status changes.
    expect(await order(contractId)).toMatchObject({
      status: ContractStatus.CANCELLED,
      totalAmount: 450,
    });
    expect(await lines(contractId)).toHaveLength(1);
    expect(await history(contractId)).toEqual([
      'market-order-draft',
      'sale-post',
      'sale-reverse',
    ]);
    expect(await invoke('reverseMarketSale', undo)).toEqual({
      ...undone,
      replayed: true,
    });
    await expect(
      invoke('reverseMarketSale', { contractId }),
    ).rejects.toMatchObject({ code: 'invalid' });
    expect(effects).toHaveLength(2);
  });

  it('says why a posted sale cannot be undone yet', async () => {
    const bread = await product('Bread');
    const buyer = await customer();
    const contractId = await draft(bread, buyer);
    const refused = (message: string, patch = {}) =>
      expect(
        invoke('reverseMarketSale', { contractId, ...patch }),
      ).rejects.toMatchObject({
        code: 'invalid',
        message: expect.stringContaining(message),
      });
    await refused('Only a posted sale');
    await invoke('postMarketSale', { contractId });
    await refused('before the day it was posted', {
      effectiveAt: '2026-12-13T15:00:00.000Z',
    });
    binding.locationId = 'van';
    await refused('different location');
    binding.locationId = 'counter';

    const invoices = await InvoiceCollection.create({ db });
    const invoice = await invoices.create({
      contractId,
      customerId: buyer,
      invoiceNumber: 'INV-1',
      currency: 'CAD',
    });
    await refused('has an invoice');
    invoice.status = InvoiceStatus.CANCELLED;
    await invoice.save();

    const payment = await (await PaymentCollection.create({ db })).create({
      contractId,
      customerId: buyer,
      amount: 600,
      currency: 'CAD',
      status: PaymentStatus.PENDING,
    });
    await refused('has a payment');
    payment.status = PaymentStatus.CANCELLED;
    await payment.save();

    const delivery = await (await FulfillmentCollection.create({ db })).create({
      contractId,
      fulfillmentType: FulfillmentType.SHIPMENT,
      status: FulfillmentStatus.PENDING,
    });
    await refused('has a delivery');
    delivery.status = FulfillmentStatus.CANCELLED;
    await delivery.save();

    await invoke('reverseMarketSale', { contractId });
    expect((await order(contractId))?.status).toBe(ContractStatus.CANCELLED);
  });

  it('keeps a draft as it is while money or a delivery is linked to it', async () => {
    const bread = await product('Bread');
    const buyer = await customer();
    const contractId = await draft(bread, buyer);
    const change = {
      contractId,
      customerId: await customer(),
      currency: 'USD',
      lines: [{ skuId: bread, quantity: 1, unitPrice: 300 }],
    };
    const refused = async (message: string) => {
      for (const [name, input] of [
        ['cancelDraftOrder', { contractId }],
        ['changeDraftOrder', change],
      ] as const)
        await expect(invoke(name, input)).rejects.toMatchObject({
          code: 'invalid',
          message: expect.stringContaining(message),
        });
      expect(await order(contractId)).toMatchObject({
        status: ContractStatus.DRAFT,
        customerId: buyer,
        currency: 'CAD',
      });
    };
    // A deposit may be taken before the sale is posted.
    const deposit = await (await PaymentCollection.create({ db })).create({
      contractId,
      customerId: buyer,
      amount: 100,
      currency: 'CAD',
      status: PaymentStatus.PENDING,
    });
    await refused('has a payment');
    deposit.status = PaymentStatus.CANCELLED;
    await deposit.save();

    const invoice = await (await InvoiceCollection.create({ db })).create({
      contractId,
      customerId: buyer,
      invoiceNumber: 'INV-1',
      currency: 'CAD',
    });
    await refused('has an invoice');
    invoice.status = InvoiceStatus.CANCELLED;
    await invoice.save();

    const delivery = await (await FulfillmentCollection.create({ db })).create({
      contractId,
      fulfillmentType: FulfillmentType.SHIPMENT,
      status: FulfillmentStatus.PENDING,
    });
    await refused('has a delivery');
    delivery.status = FulfillmentStatus.CANCELLED;
    await delivery.save();

    await invoke('changeDraftOrder', change);
    await invoke('cancelDraftOrder', { contractId });
    expect((await order(contractId))?.status).toBe(ContractStatus.CANCELLED);
  });

  /** A payment someone typed in, as received, with nobody else involved. */
  async function recordByHand(customerId: string, contractId: string | null) {
    const accounts = await ensureTenantSettlementAccounts(db, V2_TENANT, {
      currency: 'CAD',
    });
    const payment = await (await PaymentCollection.create({ db })).create({
      contractId,
      customerId,
      amount: 100,
      currency: 'CAD',
      method: PaymentMethod.CASH,
    });
    await payment.recordPayment({
      ledgerId: accounts.ledgerId,
      cashAccountId: accounts.cashAccountId,
      receivablesAccountId: accounts.receivablesAccountId,
      effectiveOn: '2026-12-14',
    });
    return String(payment.id);
  }
  const reversePayment = (paymentId: string) =>
    reverseRecordedPayment({
      db,
      tenantId: V2_TENANT,
      paymentId,
      actorId: 'test-clerk',
      reason: 'Typed in by mistake',
      requestId: `reverse-${paymentId}`,
    });

  it('stops holding a sale for a payment once that payment is reversed', async () => {
    const bread = await product('Bread');
    const buyer = await customer();
    const change = {
      customerId: buyer,
      currency: 'CAD',
      lines: [{ skuId: bread, quantity: 1, unitPrice: 300 }],
    };
    for (const [name, input] of [
      ['changeDraftOrder', change],
      ['cancelDraftOrder', {}],
      ['reverseMarketSale', {}],
    ] as const) {
      const contractId = await draft(bread, buyer);
      if (name === 'reverseMarketSale')
        await invoke('postMarketSale', { contractId });
      const correction = () => invoke(name, { contractId, ...input });
      const paymentId = await recordByHand(buyer, contractId);
      await expect(correction()).rejects.toMatchObject({
        code: 'invalid',
        message: expect.stringContaining('Refund, reverse or cancel'),
      });
      await reversePayment(paymentId);
      expect((await correction()).replayed).toBe(false);

      // Reversing again only repeats its answer; the sale stays corrected.
      const corrected = await order(contractId);
      const moved = effects.length;
      expect((await reversePayment(paymentId)).replayed).toBe(true);
      expect(await order(contractId)).toMatchObject({
        status:
          name === 'changeDraftOrder'
            ? ContractStatus.DRAFT
            : ContractStatus.CANCELLED,
        totalAmount: corrected?.totalAmount,
      });
      expect(effects).toHaveLength(moved);
    }
    expect(effects.map(({ action }) => action)).toEqual(['issue', 'receive']);
  });

  it('holds a sale for a payment taken on its invoice, even once that invoice is cancelled', async () => {
    const buyer = await customer();
    const contractId = await draft(await product('Bread'), buyer);
    const invoices = await InvoiceCollection.create({ db });
    const { id } = await invoices.create({
      contractId,
      customerId: buyer,
      invoiceNumber: 'INV-1',
      currency: 'CAD',
    });
    const invoiceId = String(id);
    await setDocumentLines(db, V2_TENANT, {
      document: 'invoice',
      documentId: invoiceId,
      lines: [{ description: 'Bread', quantity: 2, unitPrice: 300 }],
    });
    await recordInvoiceSent(db, V2_TENANT, invoiceId);
    const { paymentId } = await recordInvoicePayment(db, V2_TENANT, {
      invoiceId,
      operationId: 'deposit',
      amountMinor: 100,
    });
    const cancel = () => invoke('cancelDraftOrder', { contractId });
    await expect(cancel()).rejects.toMatchObject({
      message: expect.stringContaining('has an invoice'),
    });
    const invoice = await invoices.get({ id: invoiceId }, { cache: false });
    if (!invoice) throw new Error('Missing invoice');
    await invoice.cancelWithRevenueReversal({ bookCurrency: 'CAD' });
    await expect(cancel()).rejects.toMatchObject({
      message: expect.stringContaining('has a payment'),
    });
    await reversePayment(paymentId);
    await cancel();
    expect((await order(contractId))?.status).toBe(ContractStatus.CANCELLED);
  });

  it('leaves an undone sale alone when a payment on its cancelled invoice is reversed', async () => {
    const buyer = await customer();
    const contractId = await draft(await product('Bread'), buyer);
    await invoke('postMarketSale', { contractId });
    const invoices = await InvoiceCollection.create({ db });
    const load = async (id: string) => {
      const row = await invoices.get({ id }, { cache: false });
      if (!row) throw new Error('Missing invoice');
      return row;
    };
    const invoiceId = String(
      (
        await invoices.create({
          contractId,
          customerId: buyer,
          invoiceNumber: 'INV-1',
          currency: 'CAD',
        })
      ).id,
    );
    await (await InvoiceLineItemCollection.create({ db })).create({
      invoiceId,
      description: 'Bread',
      quantity: 2,
      unitPrice: 300,
    });
    const sent = await load(invoiceId);
    sent.markSent();
    await sent.save();
    // The payment names only the invoice, and the invoice is then cancelled.
    const paymentId = await recordByHand(buyer, null);
    await (await PaymentAllocationCollection.create({ db })).allocatePayment({
      paymentId,
      allocations: [{ id: crypto.randomUUID(), invoiceId, amount: 100 }],
    });
    const cancelled = await load(invoiceId);
    cancelled.cancel();
    await cancelled.save();
    await invoke('reverseMarketSale', { contractId });

    await reversePayment(paymentId);
    expect(await load(invoiceId)).toMatchObject({
      status: InvoiceStatus.CANCELLED,
      amountPaid: 0,
    });
    expect((await order(contractId))?.status).toBe(ContractStatus.CANCELLED);
    expect(effects.map(({ action }) => action)).toEqual(['issue', 'receive']);
    for (const name of ['reverseMarketSale', 'postMarketSale'])
      await expect(invoke(name, { contractId })).rejects.toMatchObject({
        code: 'invalid',
      });
  });

  it('undoes a sale on the day it was posted, whatever the time of day', async () => {
    const contractId = await draft(await product('Bread'), await customer());
    await invoke('postMarketSale', { contractId });
    // A form sends a day only; the sale was posted that afternoon.
    const undo = {
      contractId,
      operationId: 'undo-today',
      effectiveAt: '2026-12-14T00:00:00.000Z',
    };
    const undone = await invoke('reverseMarketSale', undo);
    expect((await order(contractId))?.status).toBe(ContractStatus.CANCELLED);
    // Its stock never comes back before it left.
    expect(effects[1]).toMatchObject({ action: 'receive', effectiveAt });
    expect(await invoke('reverseMarketSale', undo)).toEqual({
      ...undone,
      replayed: true,
    });
  });

  it('holds a product code only while a draft order still relies on it', async () => {
    const bread = await product('Bread');
    const reason = () =>
      openOrderCodeReason({ database: db, tenantId: V2_TENANT, skuId: bread });
    expect(await reason()).toBeUndefined();
    const contractId = await draft(bread, await customer());
    expect(await reason()).toContain('still a draft');
    await invoke('cancelDraftOrder', { contractId });
    expect(await reason()).toBeUndefined();
  });
});
