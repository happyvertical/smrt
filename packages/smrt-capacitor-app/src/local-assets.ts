import { parsePrivateAssetLocator } from '@happyvertical/smrt-assets/locator';
import type { DatabaseInterface } from '@happyvertical/sql';
import {
  isLocalUuid,
  type LocalPrivateAssets,
  LocalProfileError,
  type LocalProfileIdentity,
} from './local-contract.js';

export const MAX_LOCAL_ASSET_BYTES = 8 * 1024 * 1024;
const CHUNK_BYTES = 48 * 1024;

export function validAssetKey(tenantId: string, key: unknown): key is string {
  if (isLocalUuid(key)) return true;
  if (typeof key !== 'string' || key.length > 550) return false;
  try {
    return parsePrivateAssetLocator(key).tenantId === tenantId;
  } catch {
    return false;
  }
}

export async function createLocalAssetTables(executor: DatabaseInterface) {
  await executor.query(`CREATE TABLE _smrt_mobile_assets (
    tenantId TEXT NOT NULL, key TEXT NOT NULL, ordinal INTEGER NOT NULL,
    byteLength INTEGER NOT NULL, payload TEXT NOT NULL,
    PRIMARY KEY (tenantId, key, ordinal),
    FOREIGN KEY (tenantId) REFERENCES _smrt_mobile_profile (tenantId)
  )`);
}

function encodeBytes(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

function decodeBytes(encoded: string, byteLength: number): Uint8Array {
  if (encoded.length !== Math.ceil(byteLength / 3) * 4)
    throw new LocalProfileError('invalid-recovery');
  let binary: string;
  try {
    binary = atob(encoded);
  } catch {
    throw new LocalProfileError('invalid-recovery');
  }
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  if (bytes.length !== byteLength || encodeBytes(bytes) !== encoded) {
    throw new LocalProfileError('invalid-recovery');
  }
  return bytes;
}

function assertKey(tenantId: string, key: string) {
  if (!validAssetKey(tenantId, key))
    throw new LocalProfileError('incompatible');
}

function validByteLength(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_LOCAL_ASSET_BYTES
  );
}

async function readAsset(
  executor: DatabaseInterface,
  tenantId: string,
  key: string,
): Promise<Uint8Array | null> {
  assertKey(tenantId, key);
  const { rows } = await executor.query(
    'SELECT byteLength FROM _smrt_mobile_assets WHERE tenantId = ? AND key = ? AND ordinal = 0',
    tenantId,
    key,
  );
  if (!rows[0]) return null;
  const byteLength: unknown = rows[0].byteLength;
  if (!validByteLength(byteLength))
    throw new LocalProfileError('corrupt-profile');
  const bytes = new Uint8Array(byteLength);
  const chunkCount = Math.max(1, Math.ceil(byteLength / CHUNK_BYTES));
  const chunks = await executor.query(
    'SELECT ordinal, payload FROM _smrt_mobile_assets WHERE tenantId = ? AND key = ? ORDER BY ordinal LIMIT ?',
    tenantId,
    key,
    chunkCount + 1,
  );
  if (chunks.rows.length !== chunkCount)
    throw new LocalProfileError('corrupt-profile');
  for (const [ordinal, chunk] of chunks.rows.entries()) {
    if (chunk.ordinal !== ordinal || typeof chunk.payload !== 'string')
      throw new LocalProfileError('corrupt-profile');
    const offset = ordinal * CHUNK_BYTES;
    try {
      bytes.set(
        decodeBytes(chunk.payload, Math.min(CHUNK_BYTES, byteLength - offset)),
        offset,
      );
    } catch {
      throw new LocalProfileError('corrupt-profile');
    }
  }
  return bytes;
}

// At most 171 rows × five bind variables, below SQLite's historical 999
// parameter limit. A single statement keeps all chunks of the write atomic.
export async function restoreAsset(
  executor: DatabaseInterface,
  tenantId: string,
  key: string,
  bytes: Uint8Array,
) {
  assertKey(tenantId, key);
  const byteLength = bytes.byteLength;
  if (!validByteLength(byteLength))
    throw new LocalProfileError('limit-exceeded');
  const values: string[] = [];
  const params: Array<number | string> = [];
  const chunkCount = Math.max(1, Math.ceil(byteLength / CHUNK_BYTES));
  for (let ordinal = 0; ordinal < chunkCount; ordinal++) {
    const offset = ordinal * CHUNK_BYTES;
    const payload = encodeBytes(bytes.subarray(offset, offset + CHUNK_BYTES));
    values.push('(?, ?, ?, ?, ?)');
    params.push(
      tenantId,
      key,
      ordinal,
      ordinal === 0 ? byteLength : 0,
      payload,
    );
  }
  await executor.query(
    `INSERT INTO _smrt_mobile_assets VALUES ${values.join(', ')}`,
    ...params,
  );
}

async function removeAsset(
  executor: DatabaseInterface,
  tenantId: string,
  key: string,
) {
  assertKey(tenantId, key);
  const { rowCount } = await executor.query(
    'DELETE FROM _smrt_mobile_assets WHERE tenantId = ? AND key = ?',
    tenantId,
    key,
  );
  return rowCount > 0;
}

export function createLocalAssets(
  executor: DatabaseInterface,
  tenantId: string,
): LocalPrivateAssets {
  return Object.freeze({
    async put(bytes: Uint8Array) {
      const key = crypto.randomUUID();
      await restoreAsset(executor, tenantId, key, bytes);
      return key;
    },
    read: (key) => readAsset(executor, tenantId, key),
    remove: (key) => removeAsset(executor, tenantId, key),
  } satisfies LocalPrivateAssets);
}

export async function listAssetKeys(
  executor: DatabaseInterface,
  tenantId: string,
  limit: number,
): Promise<string[]> {
  const { rows } = await executor.query(
    'SELECT key FROM _smrt_mobile_assets WHERE tenantId = ? AND ordinal = 0 ORDER BY key LIMIT ?',
    tenantId,
    limit + 1,
  );
  if (rows.length > limit) throw new LocalProfileError('limit-exceeded');
  return rows.map(({ key }) => {
    if (!validAssetKey(tenantId, key))
      throw new LocalProfileError('corrupt-profile');
    return key;
  });
}

/** AssetStore private-byte driver bound to one resolved local profile identity. */
export function createLocalPrivateAssetDriver(identity: LocalProfileIdentity) {
  const { tenantId, datasetId, actorUserId } = identity;
  async function verify(executor: DatabaseInterface, key: string) {
    if (isLocalUuid(key)) throw new LocalProfileError('incompatible');
    assertKey(tenantId, key);
    const { rows } = await executor.query(
      'SELECT 1 FROM _smrt_mobile_profile WHERE singleton = 1 AND tenantId = ? AND datasetId = ? AND actorUserId = ?',
      tenantId,
      datasetId,
      actorUserId,
    );
    if (rows.length !== 1) throw new LocalProfileError('incompatible');
  }
  return Object.freeze({
    async write(executor: DatabaseInterface, key: string, data: Uint8Array) {
      await verify(executor, key);
      await restoreAsset(executor, tenantId, key, data);
    },
    async read(executor: DatabaseInterface, key: string) {
      await verify(executor, key);
      return readAsset(executor, tenantId, key);
    },
    async remove(executor: DatabaseInterface, key: string) {
      await verify(executor, key);
      await removeAsset(executor, tenantId, key);
    },
  });
}
