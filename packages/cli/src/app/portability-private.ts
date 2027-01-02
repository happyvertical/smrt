/** Explicit, application-authorized local transfer. No cloud or filesystem fallback. */
import type {
  PrivateAssetAccess,
  PrivateAssetByteDriver,
} from '@happyvertical/smrt-assets';
import { parsePrivateAssetLocator } from '@happyvertical/smrt-assets/locator';
import type { DatabaseInterface } from '@happyvertical/sql';
import {
  AssetPortabilityError,
  assetRows,
  MAX_ASSET_BYTES,
  MAX_ASSET_COUNT,
  MAX_TOTAL_ASSET_BYTES,
  type PortableTable,
} from './portability-assets.js';
import type {
  SnapshotKeyProvider,
  SnapshotOpenContext,
} from './snapshot-framing.js';

/** The host supplies this authority independently of the artifact. */
export interface PrivateTransfer {
  access: PrivateAssetAccess;
  driver: PrivateAssetByteDriver;
  /** Driver-owned byte tables outside the application's portable manifest. */
  storageTables: readonly string[];
  keys: SnapshotKeyProvider;
  context: SnapshotOpenContext;
}

function denied(): never {
  throw new AssetPortabilityError('private-transfer-denied');
}

/** Match the AssetStore identity before any private read, staging or import. */
export function privateAttachments(
  tables: PortableTable[],
  transfer: PrivateTransfer,
) {
  const { tenantId, ownerProfileId, actorUserId, assetIds } = transfer.access;
  if (
    ![tenantId, ownerProfileId, actorUserId].every(
      (id) => typeof id === 'string' && id.trim(),
    )
  )
    denied();
  if (
    !transfer.storageTables?.length ||
    transfer.storageTables.some((name) =>
      tables.some((table) => table.name.toLowerCase() === name.toLowerCase()),
    )
  )
    denied();
  const allowed = new Set(assetIds);
  const locators = new Map<string, string>();
  const payloads = new Map<string, Buffer | undefined>();
  const rows = assetRows(tables);
  if (rows.length > MAX_ASSET_COUNT)
    throw new AssetPortabilityError('too-many-assets');
  for (const table of tables) {
    for (const row of table.rows) {
      if (
        (table.name === 'tenants' && row.id !== tenantId) ||
        (row.tenant_id != null && row.tenant_id !== tenantId)
      )
        denied();
    }
  }
  for (const row of rows) {
    if (row.access_mode !== 'private') continue;
    if (typeof row.source_uri !== 'string') denied();
    const uri = row.source_uri;
    const locator = parsePrivateAssetLocator(uri);
    if (
      locator.tenantId !== tenantId ||
      row.tenant_id !== tenantId ||
      locator.ownerProfileId !== ownerProfileId ||
      row.owner_profile_id !== ownerProfileId ||
      locator.assetId !== row.id ||
      locator.typeSlug !== (row.type_slug || 'file') ||
      !allowed.has(locator.assetId) ||
      locators.has(locator.assetId)
    )
      denied();
    locators.set(locator.assetId, uri);
    payloads.set(locator.assetId, undefined);
  }
  const limit = Math.min(
    MAX_ASSET_BYTES,
    transfer.driver.maxAssetBytes ?? MAX_ASSET_BYTES,
  );
  if (!Number.isSafeInteger(limit) || limit < 0) denied();
  async function matches(tx: DatabaseInterface) {
    for (const [id, uri] of locators) {
      const bytes = payloads.get(id);
      const stored = await transfer.driver.read(tx, uri);
      if (!stored || !bytes?.equals(stored)) return false;
    }
    return true;
  }
  return {
    payloads,
    matches,
    async read(tx: DatabaseInterface) {
      let total = 0;
      for (const [id, uri] of locators) {
        const bytes = await transfer.driver.read(tx, uri);
        if (!bytes || bytes.length > limit) denied();
        total += bytes.length;
        if (total > MAX_TOTAL_ASSET_BYTES)
          throw new AssetPortabilityError('asset-total-too-large');
        payloads.set(id, Buffer.from(bytes));
      }
    },
    async write(tx: DatabaseInterface) {
      for (const [id, uri] of locators) {
        const bytes = payloads.get(id);
        if (
          !bytes ||
          bytes.length > limit ||
          (await transfer.driver.read(tx, uri)) !== null
        )
          denied();
        await transfer.driver.write(tx, uri, bytes);
      }
      if (!(await matches(tx))) denied();
    },
  };
}
