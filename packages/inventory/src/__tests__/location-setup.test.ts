import type { OperationContext } from '@happyvertical/smrt-core/operation-surface';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InventoryLocationCollection } from '../collections/InventoryLocationCollection.js';
import { StockLevelCollection } from '../collections/StockLevelCollection.js';
import { StockMovementCollection } from '../collections/StockMovementCollection.js';
import { StockRecipe } from '../recipes.js';
import { isActiveInventoryStockLocation } from '../stock/binding-target.js';
import {
  INVENTORY_STOCK_LOCATION_CHECK,
  inventoryStockRecipeSurface,
} from '../stock/surface.js';

const tenantId = '00000000-0000-4000-8000-000000000627';
const otherTenant = '00000000-0000-4000-8000-000000000628';
const ownerId = 'location-owner';
const input = { operationId: 'first-use-location', name: 'Market floor' };
const context: OperationContext = {
  tenantId,
  actor: { type: 'user', id: ownerId },
};
const databaseType = process.env.SMRT_TEST_PGLITE === '1' ? 'pglite' : 'sqlite';

describe(`Inventory native location setup on ${databaseType}`, () => {
  let db: DatabaseInterface;
  const resolveActorProfileId = vi.fn(() => {
    throw new Error('Location setup cannot run a stock movement');
  });

  beforeEach(async () => {
    db = await getTestDatabase({ type: databaseType, url: ':memory:' });
    resolveActorProfileId.mockClear();
    enableTenancy();
  });
  afterEach(async () => {
    disableTenancy();
    await db.close?.();
  });

  function create(
    approved: (context: OperationContext) => boolean = () => true,
  ) {
    return inventoryStockRecipeSurface({
      requireTransaction: true,
      resolveActorProfileId,
    }).create(
      { database: async () => db, secretMasterKey: async () => null },
      {
        permit: ({ operation, context }) =>
          operation.permission === 'inventory.stock.setup-location' &&
          approved(context),
      },
    );
  }

  async function locations(target = tenantId) {
    return withTenant({ tenantId: target }, async () =>
      (await InventoryLocationCollection.create({ db })).list({
        where: { tenantId: target },
      }),
    );
  }

  async function stockIsUntouched() {
    await withTenant({ tenantId }, async () => {
      expect(await (await StockLevelCollection.create({ db })).count()).toBe(0);
      expect(await (await StockMovementCollection.create({ db })).count()).toBe(
        0,
      );
    });
    expect(resolveActorProfileId).not.toHaveBeenCalled();
  }

  it('resolves separately reviewed names with replay and tenant isolation', async () => {
    const surface = await create();
    const named = { ...input, mode: 'named' };
    const [first, concurrent] = await Promise.all([
      surface.invoke('setupLocation', context, named),
      surface.invoke('setupLocation', context, {
        ...named,
        operationId: 'concurrent-name',
      }),
    ]);
    expect(concurrent).toEqual(first);
    const second = await surface.invoke('setupLocation', context, {
      ...named,
      operationId: 'dock',
      name: 'Receiving dock',
    });
    expect(second.id).not.toBe(first.id);
    expect(await surface.invoke('setupLocation', context, named)).toEqual(
      first,
    );
    expect(
      await surface.invoke('setupLocation', context, {
        ...named,
        operationId: 'another-review',
      }),
    ).toEqual(first);
    await expect(
      surface.invoke('setupLocation', context, input),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      surface.invoke('setupLocation', context, {
        ...named,
        name: 'Changed name',
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
    const other = await surface.invoke(
      'setupLocation',
      { ...context, tenantId: otherTenant },
      named,
    );
    expect(other.id).not.toBe(first.id);
    expect(await locations()).toHaveLength(2);
    const denied = await create(() => false);
    await expect(
      denied.invoke('setupLocation', context, named),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await stockIsUntouched();
  });

  it('rolls back named location and replay evidence with the caller transaction', async () => {
    if (!db.transaction) throw new Error('Test requires transactions');
    await expect(
      db.transaction(async (tx) => {
        const surface = await inventoryStockRecipeSurface({
          resolveActorProfileId,
        }).create(
          { database: async () => tx, secretMasterKey: async () => null },
          { permit: () => true },
        );
        await surface.invoke('setupLocation', context, {
          ...input,
          mode: 'named',
        });
        throw new Error('outer failure');
      }),
    ).rejects.toThrow('outer failure');
    expect(await locations()).toHaveLength(0);
    const surface = await create();
    await surface.invoke('setupLocation', context, { ...input, mode: 'named' });
    expect(await locations()).toHaveLength(1);
  });

  it('refuses inactive and ambiguous exact names among multiple locations', async () => {
    const surface = await create();
    await withTenant({ tenantId }, async () => {
      const collection = await InventoryLocationCollection.create({ db });
      await collection.create({ code: 'A', name: 'Duplicate' });
      await collection.create({ code: 'B', name: 'Duplicate' });
      await collection.create({ code: 'C', name: 'Closed', active: false });
    });
    for (const name of ['Duplicate', 'Closed']) {
      await expect(
        surface.invoke('setupLocation', context, {
          operationId: name,
          name,
          mode: 'named',
        }),
      ).rejects.toMatchObject({ code: 'conflict' });
    }
    expect(await locations()).toHaveLength(3);
  });

  it('validates a binding location only while it is active and owned by the admitted tenant', async () => {
    const location = await withTenant({ tenantId }, async () => {
      const locations = await InventoryLocationCollection.create({ db });
      return locations.create({ code: 'CHECK', name: 'Approved dock' });
    });
    const locationId = location.id;
    if (!locationId) throw new Error('Missing location fixture identity');
    const target = { database: db, tenantId, locationId };
    const definition = inventoryStockRecipeSurface({ resolveActorProfileId });
    const check = definition.checks?.[INVENTORY_STOCK_LOCATION_CHECK];
    if (!check) throw new Error('Missing stock location check');
    const request = { database: db, tenantId, subject: { locationId } };
    expect(await check(request)).toBeUndefined();
    expect(await check({ ...request, tenantId: otherTenant })).toBeDefined();
    expect(await check({ ...request, subject: {} })).toBeDefined();
    expect(await isActiveInventoryStockLocation(target)).toBe(true);
    expect(
      await isActiveInventoryStockLocation({
        ...target,
        tenantId: otherTenant,
      }),
    ).toBe(false);
    expect(
      await withTenant({ tenantId: otherTenant }, () =>
        isActiveInventoryStockLocation(target),
      ),
    ).toBe(false);
    expect(
      await isActiveInventoryStockLocation({
        ...target,
        locationId: crypto.randomUUID(),
      }),
    ).toBe(false);
    await withTenant({ tenantId }, async () => {
      location.active = false;
      await location.save();
    });
    expect(await check(request)).toBeDefined();
    expect(await isActiveInventoryStockLocation(target)).toBe(false);
  });

  it('requires a confirmed human owner grant and offers no stock-write authority', async () => {
    const offered = StockRecipe.relationships.offers[0].operations;
    expect(offered.setupLocation).toBe('setupLocation');
    const blocked = await create(() => false);
    await expect(
      blocked.invoke('setupLocation', context, input),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(await locations()).toEqual([]);
    const allowed = await create(
      ({ actor, tenantId: target }) =>
        target === tenantId && actor.id === ownerId,
    );
    await expect(
      allowed.invoke(
        'setupLocation',
        { ...context, actor: { type: 'agent', id: ownerId } },
        input,
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      allowed.invoke(
        'setupLocation',
        { ...context, actor: { type: 'user', id: 'somebody-else' } },
        input,
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      allowed.invoke('postReceipt', context, {
        operationId: 'not-granted',
        skuId: 'sku',
        locationId: 'location',
        qty: 1,
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(await locations()).toEqual([]);
    await stockIsUntouched();
  });

  it('creates exactly one strict tenant row and replays id, code and name', async () => {
    const surface = await create();
    const [first, retry] = await Promise.all([
      surface.invoke('setupLocation', context, input),
      surface.invoke('setupLocation', context, input),
    ]);
    expect(first).toMatchObject({
      id: '2ff91ba3-39fc-83f9-b925-cc779abe682d',
      code: 'LOC-2FF91BA339FCD3F9',
      name: input.name,
    });
    expect(retry).toEqual(first);
    expect(
      await surface.invoke('setupLocation', context, {
        ...input,
        operationId: 'new-owner-confirmation',
      }),
    ).toEqual(first);
    expect(await locations()).toMatchObject([
      { ...first, tenantId, active: true },
    ]);
    await expect(
      surface.invoke('setupLocation', context, {
        ...input,
        name: 'Different market',
      }),
    ).rejects.toMatchObject({
      code: 'conflict',
      message: expect.stringContaining('operation ID'),
    });
    await expect(
      surface.invoke('setupLocation', context, {
        operationId: 'second-setup',
        name: 'Different market',
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(await locations()).toMatchObject([{ ...first, tenantId }]);
    await stockIsUntouched();
  });

  it('reuses a sole named active location and rejects ambiguity without changing legacy rows', async () => {
    const surface = await create();
    const existing = await withTenant({ tenantId }, async () =>
      (await InventoryLocationCollection.create({ db })).create({
        code: 'EXISTING',
        name: input.name,
      }),
    );
    expect(await surface.invoke('setupLocation', context, input)).toEqual({
      id: existing.id,
      code: 'EXISTING',
      name: input.name,
    });
    await withTenant({ tenantId }, async () =>
      (await InventoryLocationCollection.create({ db })).create({
        code: 'SECOND',
        name: 'Other floor',
      }),
    );
    await expect(
      surface.invoke('setupLocation', context, {
        ...input,
        operationId: 'ambiguous-setup',
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect((await locations()).map(({ code }) => code).sort()).toEqual([
      'EXISTING',
      'SECOND',
    ]);
    await stockIsUntouched();
  });

  it('refuses cross-tenant contexts, spoofed fields and inactive locations', async () => {
    const surface = await create();
    await expect(
      withTenant({ tenantId: otherTenant }, () =>
        surface.invoke('setupLocation', context, input),
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      withTenant({ tenantId, userId: 'other-user' }, () =>
        surface.invoke('setupLocation', context, input),
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
    for (const args of [
      { ...input, name: ' ' },
      { ...input, name: 'bad\tlabel' },
      { ...input, tenantId: otherTenant },
      { ...input, code: 'SPOOF' },
      { ...input, actorId: ownerId },
      { ...input, active: false },
    ]) {
      await expect(
        surface.invoke('setupLocation', context, args),
      ).rejects.toMatchObject({ code: 'invalid' });
    }
    const separate = await surface.invoke(
      'setupLocation',
      { ...context, tenantId: otherTenant },
      input,
    );
    expect(await locations()).toEqual([]);
    expect(await locations(otherTenant)).toMatchObject([
      { ...separate, tenantId: otherTenant },
    ]);
    await withTenant({ tenantId }, async () =>
      (await InventoryLocationCollection.create({ db })).create({
        code: 'RETIRED',
        name: input.name,
        active: false,
      }),
    );
    await expect(
      surface.invoke('setupLocation', context, input),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(await locations()).toMatchObject([
      { code: 'RETIRED', active: false },
    ]);
    await stockIsUntouched();
  });
});
