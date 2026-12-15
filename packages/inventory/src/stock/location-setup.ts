import {
  RunOnceClaimError,
  resolveDatabase,
  runOnce,
} from '@happyvertical/smrt-core';
import {
  type OperationContext,
  OperationError,
} from '@happyvertical/smrt-core/operation-surface';
import type { DatabaseInterface } from '@happyvertical/sql';
import { isTransactionHandle } from '@happyvertical/sql/query';
import { InventoryLocationCollection } from '../collections/InventoryLocationCollection.js';
import { sha256Hex } from '../sha256.js';

interface LocationIdentity {
  id: string;
  code: string;
  name: string;
}

const namespace = 'inventory.stock.setup-location';

async function locationKey(tenantId: string) {
  const digest = await sha256Hex(JSON.stringify([namespace, 1, tenantId]));
  const code = `LOC-${digest.slice(0, 16).toUpperCase()}`;
  // Set the UUIDv8 version and RFC 4122 variant without changing the code.
  const variant = ((Number.parseInt(digest[16], 16) & 0x3) | 0x8).toString(16);
  const hex = `${digest.slice(0, 12)}8${digest.slice(13, 16)}${variant}${digest.slice(17, 32)}`;
  const id = [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
  return { id, code };
}

const locationConflict = () =>
  new OperationError(
    'conflict',
    'Choose an existing active stock location or use its exact name.',
  );

async function findExisting(
  locations: InventoryLocationCollection,
  tenantId: string,
  name: string,
): Promise<LocationIdentity | undefined> {
  const matches = await locations.list({ where: { tenantId }, limit: 2 });
  const [location] = matches;
  if (!location) return;
  if (
    matches.length !== 1 ||
    !location.active ||
    !location.id ||
    location.tenantId !== tenantId ||
    location.name !== name
  )
    throw locationConflict();
  return { id: location.id, code: location.code, name };
}

async function createOrReuse(
  tx: DatabaseInterface,
  tenantId: string,
  name: string,
): Promise<LocationIdentity> {
  if (!isTransactionHandle(tx) || !tx.transaction)
    throw new OperationError(
      'unavailable',
      'Location setup requires a database transaction.',
    );
  const locations = await InventoryLocationCollection.create({ db: tx });
  const existing = await findExisting(locations, tenantId, name);
  if (existing) return existing;

  const identity = { ...(await locationKey(tenantId)), name };
  try {
    // A different owner token can race the same first location. Keep the
    // transaction usable for a re-read if the strict insert loses.
    await tx.transaction(async (savepoint) => {
      const writer = await InventoryLocationCollection.create({
        db: savepoint,
      });
      await writer.create({ ...identity, tenantId, _insertOnly: true });
    });
    return identity;
  } catch (error) {
    const concurrent = await findExisting(locations, tenantId, name);
    if (concurrent) return concurrent;
    throw error;
  }
}

/** Called only by the tenant-bound, owner-granted Inventory operation. */
export async function setupStockLocation(
  database: Parameters<typeof resolveDatabase>[0],
  { tenantId, actor }: OperationContext,
  input: Record<string, unknown>,
): Promise<LocationIdentity> {
  const { operationId, name } = input;
  if (
    typeof operationId !== 'string' ||
    !operationId.length ||
    operationId.length > 256 ||
    operationId.trim() !== operationId ||
    typeof name !== 'string' ||
    !name.length ||
    name.length > 80 ||
    name.trim() !== name ||
    /\p{Cc}/u.test(name)
  )
    throw new OperationError(
      'invalid',
      'Enter a short location name and a valid operation ID.',
    );

  const db = await resolveDatabase(database);
  if (!db.transaction)
    throw new OperationError(
      'unavailable',
      'Location setup requires a database transaction.',
    );

  let location: LocationIdentity;
  try {
    location = await runOnce(
      {
        db,
        tenantId,
        actor: actor.id,
        token: `${namespace}:${operationId}`,
        // Keep one claim per submission ID, then compare the retained name.
        // Hashing the name into the claim key would admit a changed request.
        content: { version: 1 },
      },
      (tx) => createOrReuse(tx, tenantId, name),
    );
  } catch (error) {
    if (error instanceof RunOnceClaimError)
      throw new OperationError(
        'unavailable',
        'Retry location setup using the same operation ID.',
      );
    throw error;
  }
  if (location.name !== name)
    throw new OperationError(
      'conflict',
      'This operation ID was used for a different location name.',
    );
  return location;
}
