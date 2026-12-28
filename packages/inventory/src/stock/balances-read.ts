import { OperationError } from '@happyvertical/smrt-core/operation-surface';
import { getCurrentTenant, isSystemContext } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { InventoryLocationCollection } from '../collections/InventoryLocationCollection.js';
import { StockLevelCollection } from '../collections/StockLevelCollection.js';

export interface StockBalance {
  skuId: string;
  locationId: string;
  available: number;
  /** Held for an order and still on the shelf. */
  allocated: number;
}

/**
 * Every stock location and balance of a tenant, so a new count can be compared
 * with what is recorded. Reads only; the caller owns permission checks.
 */
export async function listStockBalances(
  database: DatabaseInterface,
  tenantId: string,
): Promise<{
  locations: { id: string; name: string; active: boolean }[];
  balances: StockBalance[];
}> {
  if (isSystemContext() || getCurrentTenant()?.tenantId !== tenantId)
    throw new OperationError(
      'forbidden',
      'Listing stock balances needs an authorized tenant.',
    );
  const locations = await (
    await InventoryLocationCollection.create({ db: database })
  ).list({ where: { tenantId }, orderBy: 'id ASC' });
  const levels = await StockLevelCollection.create({ db: database });
  const balances = new Map<string, StockBalance>();
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const page = await levels.list({
      where: { tenantId, 'state in': ['available', 'allocated'] },
      orderBy: 'id ASC',
      limit: pageSize,
      offset,
    });
    for (const { skuId, locationId, state, qty } of page) {
      const key = JSON.stringify([skuId, locationId]);
      const balance = balances.get(key) ?? {
        skuId,
        locationId,
        available: 0,
        allocated: 0,
      };
      if (state === 'available' || state === 'allocated')
        balance[state] += Number(qty);
      balances.set(key, balance);
    }
    if (page.length < pageSize) break;
  }
  return {
    locations: locations.flatMap(({ id, name, active }) =>
      id ? [{ id, name, active }] : [],
    ),
    balances: [...balances.values()],
  };
}
