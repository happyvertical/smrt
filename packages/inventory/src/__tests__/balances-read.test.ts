import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InventoryLocationCollection } from '../collections/InventoryLocationCollection.js';
import { StockService } from '../services/StockService.js';
import { listStockBalances } from '../stock/balances-read.js';

const tenantId = '00000000-0000-4000-8000-000000000627';
const otherTenant = '00000000-0000-4000-8000-000000000628';

describe('stock balances', () => {
  let db: DatabaseInterface;
  beforeEach(async () => {
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    enableTenancy();
  });
  afterEach(async () => {
    disableTenancy();
    await db.close?.();
  });

  it('lists available and allocated stock by product and location, for one tenant', async () => {
    const locationId = await withTenant({ tenantId }, async () => {
      const locations = await InventoryLocationCollection.create({ db });
      const location = await locations.create({
        name: 'Shop',
        code: 'S',
        tenantId,
      });
      const stock = await StockService.create({ db });
      await stock.receive('sku-1', String(location.id), 10);
      await stock.reserve('sku-1', String(location.id), 4);
      return location.id;
    });
    expect(
      await withTenant({ tenantId }, () => listStockBalances(db, tenantId)),
    ).toEqual({
      locations: [{ id: locationId, name: 'Shop', active: true }],
      balances: [{ skuId: 'sku-1', locationId, available: 6, allocated: 4 }],
    });
    expect(
      await withTenant({ tenantId: otherTenant }, () =>
        listStockBalances(db, otherTenant),
      ),
    ).toEqual({ locations: [], balances: [] });
    await expect(
      withTenant({ tenantId: otherTenant }, () =>
        listStockBalances(db, tenantId),
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
  });
});
