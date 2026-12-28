import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveDatabase } from '@happyvertical/smrt-core';
import {
  type OperationContext,
  OperationError,
} from '@happyvertical/smrt-core/operation-surface';
import {
  ProductCollection,
  SkuCollection,
} from '@happyvertical/smrt-products/collections';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StockOperationReceipt } from '../index.js';
import { StockRecipe } from '../recipes.js';
import {
  createStockService,
  InsufficientStockError,
  StockOperationConflictError,
  type StockReceiptInput,
  StockReservationConflictError,
  type StockService,
} from '../services/StockService.js';
import { inventoryStockRecipeSurface } from '../stock/surface.js';

const pglite = process.env.SMRT_TEST_PGLITE === '1';

describe(`transactional stock posting (${pglite ? 'PGlite' : 'SQLite'})`, () => {
  let scratch: string;
  let db: Awaited<ReturnType<typeof resolveDatabase>>;
  let stock: StockService;
  let tenantId: string;
  let input: StockReceiptInput;

  async function createTarget() {
    const products = await ProductCollection.create({ db });
    const skus = await SkuCollection.create({ db });
    const product = await products.create({ name: 'Carrots' });
    if (!product.id) throw new Error('Missing fixture product ID');
    const sku = await skus.create({
      productId: product.id,
      code: randomUUID(),
    });
    const location = await stock.locations.create({
      code: randomUUID(),
      name: 'Receiving',
    });
    if (!sku.id || !location.id)
      throw new Error('Missing fixture stock target ID');
    return { skuId: sku.id, locationId: location.id };
  }

  beforeEach(async () => {
    scratch = mkdtempSync(join(tmpdir(), 'stock-posting-'));
    db = await resolveDatabase(
      pglite
        ? { type: 'pglite', url: 'memory://', dbid: randomUUID() }
        : { type: 'sqlite', url: join(scratch, 'stock.db') },
    );
    stock = await createStockService({ db });
    enableTenancy();
    tenantId = randomUUID();
    input = await withTenant({ tenantId }, async () => ({
      ...(await createTarget()),
      operationId: 'receipt-1',
      qty: 10,
      effectiveAt: '2025-09-17T00:00:00.000Z',
      reasonCode: 'harvest',
      sourceType: 'HarvestLog',
      sourceId: 'plot-2',
      actorProfileId: randomUUID(),
      note: 'North field – récolte',
    }));
  });

  afterEach(async () => {
    disableTenancy();
    await db?.close?.();
    rmSync(scratch, { recursive: true, force: true });
  });

  it('exports the storage class for activation while guarding generic writes', async () => {
    const receipt = new StockOperationReceipt({ db });
    await expect(receipt.save()).rejects.toThrow('require StockService');
    await expect(receipt.delete()).rejects.toThrow('cannot be deleted');
  });

  it('writes dated attribution, persists replay, and refuses changed intent', async () => {
    await withTenant({ tenantId }, async () => {
      const result = await stock.postReceipt(input);
      // Compare persisted evidence with the original Node hashing path.
      const legacyHash = (values: readonly unknown[]) =>
        createHash('sha256').update(JSON.stringify(values)).digest('hex');
      const idHash = legacyHash([
        'inventory-stock-operation',
        tenantId,
        input.operationId,
      ]);
      const legacyId = `${idHash.slice(0, 8)}-${idHash.slice(8, 12)}-8${idHash.slice(13, 16)}-8${idHash.slice(17, 20)}-${idHash.slice(20, 32)}`;
      const receipt = await db.get('inventory_stock_operation_receipts', {
        id: legacyId,
        tenant_id: tenantId,
      });
      expect(receipt).toMatchObject({
        fingerprint: legacyHash([
          'receipt',
          input.skuId,
          input.locationId,
          'available',
          input.qty,
          input.reasonCode,
          input.sourceType,
          input.sourceId,
          input.actorProfileId,
          input.note,
          null,
          input.effectiveAt,
        ]),
        movement_id: result.movementId,
      });
      expect(result.effectiveAt).toBe(input.effectiveAt);
      expect(Date.parse(result.recordedAt)).toBeGreaterThan(
        Date.parse(result.effectiveAt),
      );
      const reopened = await createStockService({ db });
      expect(
        await reopened.postReceipt({
          ...input,
          effectiveAt: new Date(result.effectiveAt),
        }),
      ).toEqual(result);
      await expect(reopened.postReceipt({ ...input, qty: 11 })).rejects.toThrow(
        StockOperationConflictError,
      );
      await expect(
        reopened.postCorrection({ ...input, delta: -1, reasonCode: 'count' }),
      ).rejects.toThrow(StockOperationConflictError);
      const correction = await reopened.postCorrection({
        ...input,
        operationId: 'correction-1',
        delta: -1,
        reasonCode: 'count',
        effectiveAt: undefined,
      });
      expect(correction.recordedAt).toBe(correction.effectiveAt);
      expect(
        await reopened.postCorrection({
          ...input,
          operationId: 'correction-1',
          delta: -1,
          reasonCode: 'count',
          effectiveAt: undefined,
        }),
      ).toEqual(correction);
      const ledger = await reopened.movements.findBySku(input.skuId);
      expect(ledger).toHaveLength(2);
      expect(ledger.find(({ id }) => id === result.movementId)).toMatchObject({
        reasonCode: 'harvest',
        sourceType: 'HarvestLog',
        sourceId: 'plot-2',
        note: 'North field – récolte',
        actorProfileId: input.actorProfileId,
      });
      expect(
        Number(
          (await reopened.levels.getLevel(input.skuId, input.locationId))?.qty,
        ),
      ).toBe(9);
    });
  });

  it('rejects malformed and insufficient postings and keeps the refused ID reusable', async () => {
    await withTenant({ tenantId }, async () => {
      await expect(
        stock.postReceipt({ ...input, operationId: ' ' }),
      ).rejects.toThrow(/operation ID/);
      await expect(
        stock.postReceipt({ ...input, effectiveAt: 'bad date' }),
      ).rejects.toThrow(/effective date/);
      await expect(stock.postReceipt({ ...input, qty: 0 })).rejects.toThrow(
        /positive/,
      );
      await expect(
        stock.postCorrection({ ...input, delta: -1, reasonCode: '' }),
      ).rejects.toThrow(/reason/);
      const correction = { ...input, delta: -1, reasonCode: 'count' };
      await expect(stock.postCorrection(correction)).rejects.toThrow(
        InsufficientStockError,
      );
      expect(await stock.movements.findBySku(input.skuId)).toHaveLength(0);
      await stock.postReceipt({ ...input, operationId: 'opening' });
      await stock.postCorrection(correction);
      expect(
        Number(
          (await stock.levels.getLevel(input.skuId, input.locationId))?.qty,
        ),
      ).toBe(9);
    });
  });

  it('scopes both targets and replay to the ambient tenant', async () => {
    await expect(stock.postReceipt(input)).rejects.toThrow(/active tenant/);
    await withTenant({ tenantId }, () => stock.postReceipt(input));
    await withTenant({ tenantId: randomUUID() }, async () => {
      const targets = await createTarget();
      await expect(stock.postReceipt(input)).rejects.toThrow(
        /unavailable in this tenant/,
      );
      await expect(
        stock.postReceipt({ ...input, skuId: targets.skuId }),
      ).rejects.toThrow(/unavailable in this tenant/);
      await expect(
        stock.postReceipt({ ...input, locationId: targets.locationId }),
      ).rejects.toThrow(/unavailable in this tenant/);
      await stock.postReceipt({ ...input, ...targets });
      expect(await stock.movements.findBySku(targets.skuId)).toHaveLength(1);
    });
  });

  it('rolls back sibling business rows, the balance, movement, and replay record together', async () => {
    await withTenant({ tenantId }, async () => {
      const headerId = randomUUID();
      const lineId = randomUUID();
      let abortedMovementId: string | undefined;
      await expect(
        stock.withTransaction(async (tx) => {
          // Real durable rows used as stand-ins for an application's header and line.
          const headers = await ProductCollection.create({ db: tx.db });
          const lines = await SkuCollection.create({ db: tx.db });
          await headers.create({ id: headerId, name: 'Business transaction' });
          await lines.create({ id: lineId, productId: headerId, code: lineId });
          abortedMovementId = (await tx.postReceipt(input)).movementId;
          throw new Error('business write failed');
        }),
      ).rejects.toThrow('business write failed');
      const headers = await ProductCollection.create({ db });
      const lines = await SkuCollection.create({ db });
      expect(await headers.list({ where: { id: headerId } })).toHaveLength(0);
      expect(await lines.list({ where: { id: lineId } })).toHaveLength(0);
      expect(
        await stock.levels.getLevel(input.skuId, input.locationId),
      ).toBeNull();
      expect(await stock.movements.findBySku(input.skuId)).toHaveLength(0);
      const retry = await stock.postReceipt(input);
      expect(retry.movementId).not.toBe(abortedMovementId);
      expect(await stock.postReceipt(input)).toEqual(retry);
    });
  });

  it('rolls back the enclosing transaction when its caller catches a failed posting', async () => {
    await withTenant({ tenantId }, async () => {
      await expect(
        stock.withTransaction(
          async (tx) => {
            await tx.postReceipt(input);
            await expect(
              tx.postCorrection({
                ...input,
                operationId: 'short',
                delta: -11,
                reasonCode: 'count',
              }),
            ).rejects.toThrow(InsufficientStockError);
          },
          { requireTransaction: true },
        ),
      ).rejects.toThrow(InsufficientStockError);
      expect(
        await stock.levels.getLevel(input.skuId, input.locationId),
      ).toBeNull();
      expect(await stock.movements.findBySku(input.skuId)).toHaveLength(0);
    });
  });

  it('refuses strict composition before running a callback on an adapter without transactions', async () => {
    const transaction = db.transaction;
    try {
      db.transaction = undefined;
      let reached = false;
      await expect(
        stock.withTransaction(
          async () => {
            reached = true;
          },
          { requireTransaction: true },
        ),
      ).rejects.toThrow(/requires a database transaction/);
      expect(reached).toBe(false);
      await withTenant({ tenantId }, async () => {
        await expect(stock.postReceipt(input)).rejects.toThrow(
          /requires a database transaction/,
        );
        expect(await stock.movements.findBySku(input.skuId)).toHaveLength(0);
      });
    } finally {
      db.transaction = transaction;
    }
  });

  it('persists one receipt under concurrent duplicate requests', async () => {
    await withTenant({ tenantId }, async () => {
      const overlap = await Promise.allSettled([
        stock.postReceipt(input),
        stock.postReceipt(input),
      ]);
      const result = await stock.postReceipt(input);
      for (const attempt of overlap) {
        if (attempt.status === 'fulfilled')
          expect(attempt.value).toEqual(result);
      }
      expect(overlap.some(({ status }) => status === 'fulfilled')).toBe(true);
      expect(await stock.movements.findBySku(input.skuId)).toHaveLength(1);
      expect(
        Number(
          (await stock.levels.getLevel(input.skuId, input.locationId))?.qty,
        ),
      ).toBe(10);
    });
  });

  it('rejects a second concurrent depletion and replays a matching retry', async () => {
    await withTenant({ tenantId }, async () => {
      await stock.postReceipt(input);
      const results = await Promise.allSettled(
        ['one', 'two'].map((operationId) =>
          stock.postCorrection({
            ...input,
            operationId,
            delta: -7,
            reasonCode: 'count',
          }),
        ),
      );
      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      expect(
        Number(
          (await stock.levels.getLevel(input.skuId, input.locationId))?.qty,
        ),
      ).toBe(3);
      const winningOperation =
        results[0].status === 'fulfilled' ? 'one' : 'two';
      expect(
        await stock.postCorrection({
          ...input,
          operationId: winningOperation,
          delta: -7,
          reasonCode: 'count',
        }),
      ).toEqual(results.find((result) => result.status === 'fulfilled')?.value);
      expect(await stock.movements.findBySku(input.skuId)).toHaveLength(2);
    });
  });

  it('issues available stock without borrowing a deferred reservation', async () => {
    await withTenant({ tenantId }, async () => {
      await stock.postReceipt(input);
      const reserve = {
        ...input,
        qty: 6,
        operationId: 'hold',
        reasonCode: 'warehouse-hold',
        sourceType: 'Order',
        sourceId: 'order-1',
      };
      const held = await stock.postReservation(reserve);
      expect(await stock.postReservation(reserve)).toEqual(held);
      const issue = {
        ...input,
        qty: 4,
        operationId: 'cash-sale',
        reasonCode: 'market-sale',
      };
      const issued = await stock.postIssue(issue);
      expect(await stock.postIssue(issue)).toEqual(issued);
      await expect(
        stock.postIssue({ ...issue, operationId: 'oversell', qty: 1 }),
      ).rejects.toThrow(InsufficientStockError);
      expect(
        Number(
          (
            await stock.levels.getLevel(
              input.skuId,
              input.locationId,
              'allocated',
            )
          )?.qty,
        ),
      ).toBe(6);
      expect(
        Number(
          (await stock.levels.getLevel(input.skuId, input.locationId))?.qty,
        ),
      ).toBe(0);
      expect(await stock.movements.get(issued.movementId)).toMatchObject({
        fromState: 'available',
        toState: null,
        reasonCode: 'market-sale',
      });
    });
  });

  it('fulfills one owned reservation in full and rejects partial, foreign, and duplicate claims', async () => {
    const targets = { skuId: input.skuId, locationId: input.locationId };
    const reserve = {
      ...targets,
      qty: 4,
      operationId: 'hold-1',
      sourceType: 'Order',
      sourceId: 'order-1',
    };
    await withTenant({ tenantId }, async () => {
      await stock.postReceipt(input);
      await stock.postReservation(reserve);
      await stock.postReservation({
        ...reserve,
        operationId: 'hold-2',
        sourceId: 'order-2',
        qty: 6,
      });
      const fulfill = {
        ...reserve,
        operationId: 'ship-1',
        reservationOperationId: 'hold-1',
        reasonCode: 'warehouse-shipped',
      };
      await expect(
        stock.postFulfillment({ ...fulfill, qty: 2 }),
      ).rejects.toThrow(StockReservationConflictError);
      await expect(
        stock.postFulfillment({ ...fulfill, sourceId: 'order-2' }),
      ).rejects.toThrow(StockReservationConflictError);
      await expect(
        stock.postFulfillment({
          ...fulfill,
          reservationOperationId: 'missing',
        }),
      ).rejects.toThrow(StockReservationConflictError);
      const posting = await stock.postFulfillment(fulfill);
      expect(await stock.postFulfillment(fulfill)).toEqual(posting);
      await expect(
        stock.postFulfillment({ ...fulfill, operationId: 'ship-again' }),
      ).rejects.toThrow(StockReservationConflictError);
      await expect(
        stock.postFulfillment({ ...fulfill, reasonCode: 'changed' }),
      ).rejects.toThrow(StockOperationConflictError);
      expect(await stock.movements.get(posting.movementId)).toMatchObject({
        fromState: 'allocated',
        toState: null,
        reasonCode: 'warehouse-shipped',
        sourceId: 'order-1',
      });
      expect(
        Number(
          (
            await stock.levels.getLevel(
              input.skuId,
              input.locationId,
              'allocated',
            )
          )?.qty,
        ),
      ).toBe(6);
      expect(await stock.movements.findBySku(input.skuId)).toHaveLength(4);
    });
    await withTenant({ tenantId: randomUUID() }, async () => {
      const foreign = await createTarget();
      await expect(
        stock.postFulfillment({
          ...reserve,
          ...foreign,
          operationId: 'ship-1',
          reservationOperationId: 'hold-1',
        }),
      ).rejects.toThrow(StockReservationConflictError);
    });
  });

  it('commits only one fulfillment for concurrent attempts on the same reservation', async () => {
    await withTenant({ tenantId }, async () => {
      await stock.postReceipt(input);
      const hold = {
        skuId: input.skuId,
        locationId: input.locationId,
        operationId: 'contended-hold',
        qty: 5,
        sourceType: 'Order',
        sourceId: 'order-1',
      };
      await stock.postReservation(hold);
      // A pooled check alone would accept both attempts.
      await stock.postReservation({
        ...hold,
        operationId: 'second-hold',
        sourceId: 'order-2',
      });
      const first = {
        ...hold,
        operationId: 'fulfill-a',
        reservationOperationId: hold.operationId,
      };
      const second = { ...first, operationId: 'fulfill-b' };
      const contenders = await Promise.allSettled([
        stock.postFulfillment(first),
        stock.postFulfillment(second),
      ]);
      expect(
        contenders.filter(({ status }) => status === 'fulfilled'),
      ).toHaveLength(1);
      const [winner, rejected] =
        contenders[0].status === 'fulfilled'
          ? [first, second]
          : [second, first];
      expect(await stock.postFulfillment(winner)).toEqual(
        contenders.find(({ status }) => status === 'fulfilled')?.value,
      );
      await expect(stock.postFulfillment(rejected)).rejects.toThrow(
        StockReservationConflictError,
      );
      expect(
        Number(
          (
            await stock.levels.getLevel(
              input.skuId,
              input.locationId,
              'allocated',
            )
          )?.qty,
        ),
      ).toBe(5);
      expect(await stock.movements.findBySku(input.skuId)).toHaveLength(4);
    });
  });

  it('mounts the advertised commands under explicit grants and trusted attribution', async () => {
    const context: OperationContext = {
      tenantId,
      actor: { type: 'user', id: randomUUID() },
    };
    const profile = randomUUID();
    const definition = inventoryStockRecipeSurface({
      resolveActorProfileId: ({ actor }) =>
        actor.id === context.actor.id ? profile : null,
    });
    expect(definition.recipeId).toBe(StockRecipe.id);
    expect(definition.operations.map(({ name }) => name)).toEqual(
      Object.values(StockRecipe.relationships.offers[0].operations),
    );
    const surface = await definition.create(
      { database: async () => db, secretMasterKey: async () => null },
      {
        permit: ({ operation }) =>
          ['inventory.stock.receive', 'inventory.stock.correct'].includes(
            operation.permission,
          ),
      },
    );
    const { actorProfileId: _actor, ...request } = input;
    await expect(
      surface.invoke('postReceipt', context, { ...request, tenantId }),
    ).rejects.toMatchObject({ code: 'invalid' });
    await expect(
      surface.invoke('postReceipt', context, input),
    ).rejects.toMatchObject({ code: 'invalid' });
    await expect(
      surface.invoke(
        'postReceipt',
        { ...context, actor: { type: 'agent', id: 'unmapped' } },
        request,
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      surface.invoke('postCorrection', context, {
        operationId: 'correction',
        skuId: input.skuId,
        locationId: input.locationId,
        delta: -1,
        reasonCode: 'count',
        state: 'allocated',
      }),
    ).rejects.toMatchObject({ code: 'invalid' });
    await expect(
      surface.invoke('postIssue', context, request),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await withTenant({ tenantId: randomUUID() }, async () => {
      await expect(
        surface.invoke('postReceipt', context, request),
      ).rejects.toMatchObject({ code: 'forbidden' });
    });
    const response = await surface.rest(
      new Request('http://test/inventory/stock/receive', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(request),
      }),
      { path: '/inventory/stock/receive', context },
    );
    expect(response.status).toBe(200);
    const posted = await response.json();
    expect(await surface.invoke('postReceipt', context, request)).toEqual(
      posted,
    );
    await withTenant({ tenantId }, async () => {
      expect(await stock.movements.get(posted.movementId)).toMatchObject({
        actorProfileId: profile,
        reasonCode: 'harvest',
      });
    });
  });

  it('refuses a caller the host has no Profile for, unless the host allows it', async () => {
    const context: OperationContext = {
      tenantId,
      actor: { type: 'user', id: randomUUID() },
    };
    const { actorProfileId: _actor, ...request } = input;
    // None, blank and nothing at all are the same answer; a host that says
    // no more than that keeps the refusal it always had.
    for (const none of [null, '', '  ', undefined]) {
      const surface = await inventoryStockRecipeSurface({
        resolveActorProfileId: () => none as string | null,
      }).create(
        { database: async () => db, secretMasterKey: async () => null },
        { permit: () => true },
      );
      await expect(
        surface.invoke('postReceipt', context, request),
      ).rejects.toMatchObject({
        code: 'forbidden',
        message: 'The stock operation requires an attributed profile.',
      });
    }
    await withTenant({ tenantId }, async () => {
      expect(await stock.movements.findBySku(input.skuId)).toHaveLength(0);
    });
  });

  it('writes a movement with no Profile when the host allows it and has none for the caller', async () => {
    const context: OperationContext = {
      tenantId,
      actor: { type: 'user', id: randomUUID() },
    };
    const surface = await inventoryStockRecipeSurface({
      resolveActorProfileId: () => null,
      allowUnattributed: true,
    }).create(
      { database: async () => db, secretMasterKey: async () => null },
      { permit: () => true },
    );
    const { actorProfileId: _actor, ...request } = input;
    // The payload still cannot name one.
    await expect(
      surface.invoke('postReceipt', context, input),
    ).rejects.toMatchObject({ code: 'invalid' });
    const posted = (await surface.invoke('postReceipt', context, request)) as {
      movementId: string;
    };
    await withTenant({ tenantId }, async () => {
      expect(await stock.movements.get(posted.movementId)).toMatchObject({
        actorProfileId: null,
        reasonCode: input.reasonCode,
      });
      expect(await stock.movements.findBySku(input.skuId)).toHaveLength(1);
    });
    // Every other operation writes its movement the same way.
    const target = { skuId: input.skuId, locationId: input.locationId };
    const source = { sourceType: 'Order', sourceId: 'order-1' };
    await surface.invoke('postCorrection', context, {
      ...target,
      operationId: 'correction-none',
      delta: -1,
      reasonCode: 'count',
    });
    await surface.invoke('postIssue', context, {
      ...target,
      operationId: 'issue-none',
      qty: 2,
    });
    await surface.invoke('postReservation', context, {
      ...target,
      ...source,
      operationId: 'reservation-none',
      qty: 3,
    });
    await surface.invoke('postFulfillment', context, {
      ...target,
      ...source,
      operationId: 'fulfillment-none',
      reservationOperationId: 'reservation-none',
      qty: 3,
    });
    await withTenant({ tenantId }, async () => {
      const movements = await stock.movements.findBySku(input.skuId);
      expect(movements).toHaveLength(5);
      expect(movements.map((m) => m.actorProfileId)).toEqual(
        movements.map(() => null),
      );
    });
  });

  it('writes nothing when a host that allows no Profile still refuses a caller by throwing', async () => {
    const context: OperationContext = {
      tenantId,
      actor: { type: 'user', id: randomUUID() },
    };
    const surface = await inventoryStockRecipeSurface({
      allowUnattributed: true,
      resolveActorProfileId: () => {
        throw new OperationError(
          'forbidden',
          'The stock operation requires an attributed profile.',
        );
      },
    }).create(
      { database: async () => db, secretMasterKey: async () => null },
      { permit: ({ operation }) => operation.name === 'postReceipt' },
    );
    const { actorProfileId: _actor, ...request } = input;
    await expect(
      surface.invoke('postReceipt', context, request),
    ).rejects.toMatchObject({
      code: 'forbidden',
      message: 'The stock operation requires an attributed profile.',
    });
    await withTenant({ tenantId }, async () => {
      expect(await stock.movements.findBySku(input.skuId)).toHaveLength(0);
    });
  });

  it('runs an admitted mounted operation once inside the host scope', async () => {
    const context: OperationContext = {
      tenantId,
      actor: { type: 'user', id: randomUUID() },
    };
    const profileId = randomUUID();
    const definition = inventoryStockRecipeSurface({
      resolveActorProfileId: () => profileId,
    });
    const scopes: string[] = [];
    const surface = await definition.create(
      { database: async () => db, secretMasterKey: async () => null },
      {
        permit: ({ operation }) => operation.name === 'postReceipt',
        async runScoped(call, run) {
          expect(call.context).toEqual(context);
          scopes.push(call.operation.name);
          return run();
        },
        async around(_call, run) {
          const result = await run();
          await expect(Promise.resolve().then(run)).rejects.toMatchObject({
            code: 'conflict',
          });
          return result;
        },
      },
    );
    const { actorProfileId: _actor, ...request } = input;
    await expect(
      surface.invoke('postReceipt', context, request),
    ).resolves.toMatchObject({ movementId: expect.any(String) });
    expect(scopes).toEqual(['postReceipt']);
    await withTenant({ tenantId }, async () => {
      expect(await stock.movements.findBySku(input.skuId)).toHaveLength(1);
    });
  });

  it('joins the SDK transaction handle and rolls back the host and package writes together', async () => {
    const definition = inventoryStockRecipeSurface({
      resolveActorProfileId: () => randomUUID(),
      requireTransaction: true,
    });
    const context: OperationContext = {
      tenantId,
      actor: { type: 'system', id: 'worker' },
    };
    const createSurface = (database: () => Promise<unknown>) =>
      definition.create(
        { database, secretMasterKey: async () => null },
        { permit: () => true },
      );
    const { actorProfileId: _actor, ...request } = input;
    const root = await createSurface(async () => db);
    await expect(
      root.invoke('postReceipt', context, request),
    ).rejects.toMatchObject({ code: 'unavailable' });
    const siblingId = randomUUID();
    if (!db.transaction)
      throw new Error('The test executor must support transactions');
    await withTenant({ tenantId }, async () => {
      await expect(
        db.transaction?.(async (txDb) => {
          const sibling = await ProductCollection.create({ db: txDb });
          await sibling.create({ id: siblingId, name: 'Host write' });
          const joined = await createSurface(async () => txDb);
          await joined.invoke('postReceipt', context, request);
          throw new Error('host rollback');
        }),
      ).rejects.toThrow('host rollback');
      const siblings = await ProductCollection.create({ db });
      expect(await siblings.get(siblingId)).toBeNull();
      expect(await stock.movements.findBySku(input.skuId)).toHaveLength(0);
      expect(
        await stock.levels.getLevel(input.skuId, input.locationId),
      ).toBeNull();
      await stock.postReceipt(input);
    });
  });
});
