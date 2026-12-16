import { getCurrentTenant, isSystemContext } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { InventoryLocationCollection } from '../collections/InventoryLocationCollection.js';

/** Verify the stock provider's chosen location on the caller's admitted executor. */
export async function isActiveInventoryStockLocation({
  database,
  tenantId,
  locationId,
}: {
  database: DatabaseInterface;
  tenantId: string;
  locationId: string;
}): Promise<boolean> {
  const active = getCurrentTenant();
  if (
    !tenantId ||
    tenantId.trim() !== tenantId ||
    !locationId ||
    locationId.trim() !== locationId ||
    isSystemContext() ||
    (active && active.tenantId !== tenantId)
  )
    return false;
  const locations = await InventoryLocationCollection.create({ db: database });
  const location = await locations.get(
    { id: locationId, tenantId },
    { cache: false },
  );
  return (
    location?.id === locationId &&
    location.tenantId === tenantId &&
    location.active === true
  );
}
