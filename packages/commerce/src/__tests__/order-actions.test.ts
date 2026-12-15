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
import { VendorCollection } from '../collections/VendorCollection.js';
import { Order, PurchaseOrder } from '../models/Contract.js';
import {
  issuePurchaseOrder,
  postSale,
  receivePurchaseOrderLine,
} from '../order-actions.js';
import { ContractStatus } from '../types/index.js';
import {
  seedV2Tenant,
  tenantIt,
  useTenancy,
  V2_TENANT,
} from './helpers/v2-tenant.js';

const it = tenantIt();
const principal = { tenantId: V2_TENANT, actorId: 'test-clerk' };
const effectiveAt = '2026-12-14T15:00:00.000Z';

describe('Commerce order actions', () => {
  let db: DatabaseInterface;
  useTenancy();
  beforeEach(async () => {
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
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
});
