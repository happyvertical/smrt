/**
 * Judging the vault head a relay presents (#4811): shared by restore-latest,
 * position adoption and the live status check a screen or
 * `smrt app backups status` shows.
 *
 * The relay is blind and untrusted. It can withhold snapshots or present old
 * ones, but it cannot make a manifest, so the authenticated head is compared
 * with the chain this device recorded (`vault-sync.json`). What each check
 * proves, and what stays open: `agents/encrypted-snapshots.md`.
 */

import {
  compareVaultHead,
  missingNewerSnapshot,
  readVaultSyncRecord,
  type VaultHeadView,
  type VaultSnapshotHead,
  type VaultSyncRecord,
  vaultHeadView,
} from '@happyvertical/smrt-app-runtime';
import type {
  VaultAccountTrust,
  VaultHeadReport,
  VaultRestoreProvider,
  VaultSnapshotReference,
} from './restore-latest.js';
import {
  EncryptedSnapshotError,
  openSnapshotManifest,
  type SnapshotChain,
  type SnapshotKeyProvider,
} from './snapshot-framing.js';

/** The chain head an authenticated snapshot stands for. */
export function snapshotHead(
  sequence: number,
  chain: SnapshotChain,
): VaultSnapshotHead {
  return {
    sequence,
    digest: chain.manifestDigest,
    lineage: chain.lineage,
    ...(chain.legacy ? { legacy: true } : {}),
  };
}

/** Authenticate the offered head's manifest without its content. */
export async function openVaultHead(
  vault: Pick<VaultRestoreProvider, 'accountId' | 'snapshots'>,
  keys: Pick<SnapshotKeyProvider, 'openingKey'>,
  offered: VaultSnapshotReference,
): Promise<VaultSnapshotHead & { generation: bigint }> {
  const { header, chain } = await openSnapshotManifest(
    await vault.snapshots.open(offered.sequence),
    {
      context: {
        accountId: vault.accountId,
        deviceId: offered.deviceId,
        sequence: BigInt(offered.sequence),
      },
      keys,
      expectedKind: 'data-root',
    },
  );
  return {
    ...snapshotHead(offered.sequence, chain),
    generation: header.generation,
  };
}

/** The adopted account head's verdicts, or a throw when they are unusable. */
export async function readAccountTrust(
  vault: Pick<VaultRestoreProvider, 'accountTrust'>,
): Promise<VaultAccountTrust> {
  const trust = await vault.accountTrust();
  if (
    typeof trust?.minimumGeneration !== 'bigint' ||
    trust.minimumGeneration < 1n ||
    !Array.isArray(trust.revokedDeviceIds)
  ) {
    throw new Error('The vault account state is invalid');
  }
  return trust;
}

/** True for a usable answer: a real sequence and a high-water mark. */
export function isVaultHeadReport(value: VaultHeadReport): boolean {
  const sequence = value?.snapshot?.sequence;
  return (
    Number.isSafeInteger(value?.highWaterSequence) &&
    value.highWaterSequence >= 0 &&
    (value.snapshot === null ||
      (Number.isSafeInteger(sequence) && (sequence as number) >= 1))
  );
}

/**
 * - `unfollowed`: this installation has no vault position yet.
 * - `in-sync`: the relay's latest snapshot is the one this device is based on.
 * - `restore-available`: another device published; the head extends ours.
 * - `no-snapshot`: the account has none yet.
 * - `newer-snapshot-missing`: a newer snapshot existed and is gone, or its
 *   publish is just finishing or was cut off.
 * - `rolled-back`: the relay offers less than this device has already seen.
 * - `forked`: the relay offers a history that contradicts this device's.
 * - `unverified`: the head cannot prove that it follows: too many snapshots
 *   lie between, or it was written in format 1, which carries no history.
 * - `unauthenticated`: the offered head is not a valid snapshot of this
 *   account, or was not sealed as part of its history.
 * - `untrusted`: its producer is revoked, its key generation too old, or the
 *   account state cannot be read.
 * - `unreachable`: the relay did not answer, or this position is unreadable.
 */
export type VaultHeadState =
  | 'unfollowed'
  | 'in-sync'
  | 'restore-available'
  | 'no-snapshot'
  | 'newer-snapshot-missing'
  | 'rolled-back'
  | 'forked'
  | 'unverified'
  | 'unauthenticated'
  | 'untrusted'
  | 'unreachable';

/** Secret-free result of {@link checkVaultHead}. */
export interface VaultHeadCheck {
  state: VaultHeadState;
  /** The snapshot this device's data is based on. */
  local: VaultHeadView | null;
  /** The relay's latest snapshot, once its manifest authenticated. */
  relay: VaultHeadView | null;
  /** Highest sequence the relay admits to; untrusted. */
  highWaterSequence: number | null;
  /** This device may hold changes that were never published. */
  localWritesPending: boolean;
}

/**
 * Compare the relay's head with this device's chain. Reads only: no lease, no
 * download of the content, nothing recorded. Never throws; a relay failure is
 * the state `unreachable`.
 */
export async function checkVaultHead(options: {
  stateRoot: string;
  vault: Pick<VaultRestoreProvider, 'accountId' | 'snapshots' | 'accountTrust'>;
  keys: Pick<SnapshotKeyProvider, 'openingKey'>;
}): Promise<VaultHeadCheck> {
  const { stateRoot, vault, keys } = options;
  const check: VaultHeadCheck = {
    state: 'unreachable',
    local: null,
    relay: null,
    highWaterSequence: null,
    localWritesPending: false,
  };
  const as = (state: VaultHeadState) => ({ ...check, state });
  let sync: VaultSyncRecord | null;
  let report: VaultHeadReport;
  try {
    sync = readVaultSyncRecord(stateRoot);
    if (sync && sync.accountId !== vault.accountId) sync = null;
    check.local = vaultHeadView(vault.accountId, sync?.lineage[0]);
    check.localWritesPending = sync?.localWritesPending ?? false;
    report = await vault.snapshots.latest();
    if (!isVaultHeadReport(report)) return check;
  } catch {
    return check;
  }
  check.highWaterSequence = report.highWaterSequence;
  const offered = report.snapshot;
  const latest = offered?.sequence ?? 0;
  if (sync && latest < sync.highestSeenSequence) return as('rolled-back');
  if (!offered) {
    return as(
      missingNewerSnapshot(sync, 0, report.highWaterSequence) !== null
        ? 'newer-snapshot-missing'
        : 'no-snapshot',
    );
  }
  let minimumGeneration: bigint;
  try {
    const trust = await readAccountTrust(vault);
    if (
      trust.rotationPending === true ||
      trust.revokedDeviceIds.includes(offered.deviceId)
    ) {
      return as('untrusted');
    }
    minimumGeneration = trust.minimumGeneration;
  } catch {
    return as('untrusted');
  }
  let head: Awaited<ReturnType<typeof openVaultHead>>;
  try {
    head = await openVaultHead(vault, keys, offered);
  } catch (error) {
    return as(
      error instanceof EncryptedSnapshotError
        ? 'unauthenticated'
        : 'unreachable',
    );
  }
  if (head.generation < minimumGeneration) return as('untrusted');
  check.relay = vaultHeadView(vault.accountId, head);
  const relation = compareVaultHead(sync, head);
  switch (relation) {
    case 'not-chained':
      return as('unauthenticated');
    case 'rolled-back':
    case 'forked':
    case 'unverified':
      return as(relation);
  }
  if (missingNewerSnapshot(sync, latest, report.highWaterSequence) !== null) {
    return as('newer-snapshot-missing');
  }
  if (!sync) return as('unfollowed');
  return as(relation === 'same' ? 'in-sync' : 'restore-available');
}
