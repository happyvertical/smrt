import {
  listAssetKeys,
  MAX_LOCAL_ASSET_BYTES,
  validAssetKey,
} from './local-assets.js';
import {
  isLocalIdentity,
  type LocalPortability,
  type LocalPortableValue,
  type LocalProfileContext,
  LocalProfileError,
  type LocalProfileIdentity,
} from './local-contract.js';

type RecoveryPurpose = 'backup' | 'transfer';
const MAGIC = 'SMRT-MOBILE-1';
const HEADER_LENGTH = `${MAGIC} ${'0'.repeat(8)} sha256:${'0'.repeat(64)}\n`
  .length;
const HEADER = /^SMRT-MOBILE-1 ([0-9a-f]{8}) (sha256:[a-f0-9]{64})\n$/u;
const SHA256 = /^sha256:[a-f0-9]{64}$/u;
const MAX_ASSET_COUNT = 10_000;
const MAX_MANIFEST_BYTES = 16 * 1024 * 1024;
export const MAX_ARTIFACT_BYTES = 512 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

interface RecoveryAsset {
  key: string;
  byteLength: number;
  contentDigest: string;
}

interface VerifiedAsset {
  key: string;
  blob: Blob;
  contentDigest: string;
}

interface VerifiedRecovery {
  identity: LocalProfileIdentity;
  migrations: readonly string[];
  data: LocalPortableValue;
  assets: VerifiedAsset[];
}

async function digest(bytes: BufferSource): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return `sha256:${Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

/** Recheck the bytes used to write in case an external file changed after preflight. */
export async function readVerifiedAsset(
  asset: VerifiedAsset,
): Promise<Uint8Array> {
  const bytes = await asset.blob.arrayBuffer();
  if ((await digest(bytes)) !== asset.contentDigest)
    throw new LocalProfileError('invalid-recovery');
  return new Uint8Array(bytes);
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new LocalProfileError('invalid-recovery');
  return value as Record<string, unknown>;
}

function parse(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    throw new LocalProfileError('invalid-recovery');
  }
}

async function validateData(
  portable: LocalPortability,
  data: unknown,
  identity: LocalProfileIdentity,
  schemaVersion: number,
  assetKeys: ReadonlySet<string>,
) {
  try {
    await portable.validate(data, { identity, schemaVersion, assetKeys });
  } catch {
    throw new LocalProfileError('invalid-recovery');
  }
}

export async function encodeRecovery(
  purpose: RecoveryPurpose,
  application: string,
  migrations: readonly string[],
  portable: LocalPortability,
  context: LocalProfileContext,
): Promise<Blob> {
  const { identity, executor } = context;
  const keys = await listAssetKeys(
    executor,
    identity.tenantId,
    MAX_ASSET_COUNT,
  );
  const data = await portable.export(context);
  await validateData(
    portable,
    data,
    identity,
    migrations.length,
    new Set(keys),
  );
  const assets: RecoveryAsset[] = [];
  const blobs: Blob[] = [];
  let artifactLength = HEADER_LENGTH;
  for (const key of keys) {
    const bytes = await context.assets.read(key);
    if (bytes === null) throw new LocalProfileError('corrupt-profile');
    artifactLength += bytes.byteLength;
    if (artifactLength > MAX_ARTIFACT_BYTES)
      throw new LocalProfileError('limit-exceeded');
    const owned = Uint8Array.from(bytes);
    assets.push({
      key,
      byteLength: owned.byteLength,
      contentDigest: await digest(owned),
    });
    blobs.push(new Blob([owned]));
  }
  const manifest = encoder.encode(
    JSON.stringify({
      purpose,
      application,
      migrations,
      identity,
      assets,
      data,
    }),
  );
  if (
    manifest.byteLength > MAX_MANIFEST_BYTES ||
    artifactLength + manifest.byteLength > MAX_ARTIFACT_BYTES
  ) {
    throw new LocalProfileError('limit-exceeded');
  }
  const sizeField = manifest.byteLength.toString(16).padStart(8, '0');
  const header = `${MAGIC} ${sizeField} ${await digest(manifest)}\n`;
  return new Blob([header, manifest, ...blobs], {
    type: 'application/octet-stream',
  });
}

async function manifestOf(artifact: Blob) {
  if (!(artifact instanceof Blob))
    throw new LocalProfileError('invalid-recovery');
  if (artifact.size > MAX_ARTIFACT_BYTES)
    throw new LocalProfileError('limit-exceeded');
  const header = await artifact.slice(0, HEADER_LENGTH).text();
  if (!header.startsWith(`${MAGIC} `))
    throw new LocalProfileError('incompatible');
  const matched = HEADER.exec(header);
  if (!matched?.[1] || matched[0] !== header)
    throw new LocalProfileError('invalid-recovery');
  const size = Number.parseInt(matched[1], 16);
  if (size > MAX_MANIFEST_BYTES) throw new LocalProfileError('limit-exceeded');
  const offset = HEADER_LENGTH + size;
  if (offset > artifact.size) throw new LocalProfileError('invalid-recovery');
  const bytes = await artifact.slice(HEADER_LENGTH, offset).arrayBuffer();
  if ((await digest(bytes)) !== matched[2])
    throw new LocalProfileError('invalid-recovery');
  let text: string;
  try {
    text = decoder.decode(bytes);
  } catch {
    throw new LocalProfileError('invalid-recovery');
  }
  return { payload: record(parse(text)), offset };
}

export async function readRecovery(
  artifact: Blob,
  purpose: RecoveryPurpose,
  application: string,
  migrations: readonly string[],
  portable: LocalPortability,
): Promise<VerifiedRecovery> {
  const { payload, offset } = await manifestOf(artifact);
  const ledger = payload.migrations;
  if (
    payload.purpose !== purpose ||
    payload.application !== application ||
    !Array.isArray(ledger) ||
    ledger.length > migrations.length ||
    ledger.some((id, index) => id !== migrations[index])
  ) {
    throw new LocalProfileError('incompatible');
  }
  if (
    !isLocalIdentity(payload.identity) ||
    !Array.isArray(payload.assets) ||
    !Object.hasOwn(payload, 'data')
  ) {
    throw new LocalProfileError('invalid-recovery');
  }
  const { datasetId, actorUserId, tenantId, ownerName } = payload.identity;
  const identity = Object.freeze({
    datasetId,
    actorUserId,
    tenantId,
    ownerName,
  });
  if (payload.assets.length > MAX_ASSET_COUNT)
    throw new LocalProfileError('limit-exceeded');
  const assets: VerifiedRecovery['assets'] = [];
  const assetKeys = new Set<string>();
  let end = offset;
  for (const value of payload.assets) {
    const entry = record(value);
    if (
      !validAssetKey(identity.tenantId, entry.key) ||
      assetKeys.has(entry.key) ||
      typeof entry.byteLength !== 'number' ||
      !Number.isSafeInteger(entry.byteLength) ||
      entry.byteLength < 0 ||
      typeof entry.contentDigest !== 'string' ||
      !SHA256.test(entry.contentDigest)
    ) {
      throw new LocalProfileError('invalid-recovery');
    }
    if (entry.byteLength > MAX_LOCAL_ASSET_BYTES)
      throw new LocalProfileError('limit-exceeded');
    const start = end;
    end += entry.byteLength;
    if (end > artifact.size) throw new LocalProfileError('invalid-recovery');
    const asset = {
      key: entry.key,
      blob: artifact.slice(start, end),
      contentDigest: entry.contentDigest,
    };
    await readVerifiedAsset(asset);
    assetKeys.add(entry.key);
    assets.push(asset);
  }
  if (end !== artifact.size) throw new LocalProfileError('invalid-recovery');
  await validateData(
    portable,
    payload.data,
    identity,
    ledger.length,
    assetKeys,
  );
  return {
    identity,
    migrations: ledger,
    data: payload.data as LocalPortableValue,
    assets,
  };
}
