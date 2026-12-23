/**
 * The hash chain of a vault account's snapshots, as a device remembers it
 * (#4811).
 *
 * Every snapshot published to a vault account carries, inside its
 * authenticated manifest, the sequence and manifest digest of the snapshots
 * before it, newest first: the predecessor and up to
 * {@link MAX_VAULT_LINEAGE} in all. A device keeps the same list for its own
 * position in `vault-sync.json`. The relay holds no key, so it can neither
 * make nor edit a manifest; it can only choose which authentic snapshot to
 * present. {@link compareVaultHead} decides whether what it presents extends
 * what this device has seen.
 *
 * Carrying the list, rather than one link, is what lets a device that was
 * away check the chain from the head alone after the relay's retention has
 * pruned the snapshots in between.
 */

import {
  codesMatch,
  encodeFields,
  sha256,
  shortCode,
} from './vault-account-head.js';
import type { VaultSyncRecord } from './vault-sync-state.js';

/** One snapshot of the chain. */
export interface VaultLineageEntry {
  readonly sequence: number;
  /** Lowercase hex SHA-256 that identifies the snapshot's manifest. */
  readonly digest: string;
}

/** Entries a manifest and `vault-sync.json` carry, newest first. */
export const MAX_VAULT_LINEAGE = 256;

const DIGEST = /^[0-9a-f]{64}$/;
const FINGERPRINT_TAG = 'smrt-vault-snapshot-head-v1';
const MANIFEST_TAG = 'smrt-vault-snapshot-manifest-v2';

/**
 * Digest that identifies one snapshot in the chain: its manifest (which
 * commits to the content and to the snapshots before it) together with the
 * account and producing device, which the manifest bytes do not repeat.
 */
export function vaultManifestDigest(
  accountId: string,
  deviceId: string,
  manifest: Uint8Array,
): string {
  return Buffer.from(
    sha256(encodeFields([MANIFEST_TAG, accountId, deviceId, manifest])),
  ).toString('hex');
}

/** True for a valid list: known digests, strictly descending sequences. */
export function isVaultLineage(value: unknown): value is VaultLineageEntry[] {
  return (
    Array.isArray(value) &&
    value.length <= MAX_VAULT_LINEAGE &&
    value.every(
      (entry, index) =>
        Number.isSafeInteger(entry?.sequence) &&
        entry.sequence >= 1 &&
        typeof entry.digest === 'string' &&
        DIGEST.test(entry.digest) &&
        (index === 0 || entry.sequence < value[index - 1].sequence),
    )
  );
}

/** The list for a snapshot that follows `previous`, bounded. */
export function extendVaultLineage(
  previous: readonly VaultLineageEntry[],
  entry: VaultLineageEntry,
): VaultLineageEntry[] {
  return [
    { sequence: entry.sequence, digest: entry.digest },
    ...previous.slice(0, MAX_VAULT_LINEAGE - 1),
  ];
}

/** An authenticated snapshot head, as its manifest describes it. */
export interface VaultSnapshotHead extends VaultLineageEntry {
  /**
   * The snapshots before it; empty for the account's first snapshot, `null`
   * for a snapshot that was never part of a vault line.
   */
  readonly lineage: readonly VaultLineageEntry[] | null;
  /**
   * Written in snapshot format 1, before the chain existed: it names no
   * predecessors (`lineage` is `null`) and may have some.
   */
  readonly legacy?: boolean;
}

/** The part of the sync record a head is judged against. */
export type VaultPosition = Pick<
  VaultSyncRecord,
  'baseSequence' | 'lineage' | 'legacyPosition'
>;

/**
 * - `first`: this device has no position, so any chained head is accepted.
 * - `same` / `extends`: the head is, or provably descends from, the position.
 * - `rolled-back`: the head is older than the position.
 * - `forked`: the head contradicts the position: another snapshot at the same
 *   sequence, or a history that names another one there or skips it.
 * - `unverified`: the head neither proves nor contradicts the position: more
 *   than {@link MAX_VAULT_LINEAGE} snapshots lie between, or snapshots of
 *   format 1, which name no predecessors.
 * - `not-chained`: the snapshot was sealed for a file or another target.
 */
export type VaultHeadRelation =
  | 'first'
  | 'same'
  | 'extends'
  | 'rolled-back'
  | 'forked'
  | 'unverified'
  | 'not-chained';

/**
 * Judge an authenticated `head` against this device's own position (`null` or
 * sequence 0 when it has none).
 *
 * A position migrated from an older release knows its sequence but not its
 * digest until {@link pinVaultPosition}. Until then the sequence alone
 * decides, as it did in that release.
 */
export function compareVaultHead(
  position: VaultPosition | null,
  head: VaultSnapshotHead,
): VaultHeadRelation {
  const legacyHead = head.legacy === true;
  if (head.lineage === null && !legacyHead) return 'not-chained';
  const base = position?.baseSequence ?? 0;
  if (!position || base === 0) return legacyHead ? 'unverified' : 'first';
  if (head.sequence < base) return 'rolled-back';
  const digest = position.lineage[0]?.digest;
  if (head.sequence === base) {
    const same = digest === undefined ? legacyHead : head.digest === digest;
    return same ? 'same' : 'forked';
  }
  const legacyPosition = position.legacyPosition === true;
  // No release publishes format 1 on top of a format 2 snapshot.
  if (head.lineage === null) return legacyPosition ? 'unverified' : 'forked';
  const known = head.lineage.find((entry) => entry.sequence === base);
  if (known) {
    return digest === undefined || known.digest === digest
      ? 'extends'
      : 'forked';
  }
  // A list may end above the position without contradicting it only when it is
  // full, or when it can start at a later format 1 snapshot.
  const oldest = head.lineage.at(-1);
  return oldest !== undefined &&
    oldest.sequence > base &&
    (head.lineage.length === MAX_VAULT_LINEAGE || legacyPosition)
    ? 'unverified'
    : 'forked';
}

/**
 * `sync` with the digest of its own snapshot filled in, for a position
 * migrated from an older release; any other record is returned unchanged.
 * `head` must have compared as `same`.
 */
export function pinVaultPosition(
  sync: VaultSyncRecord,
  head: VaultSnapshotHead,
): VaultSyncRecord {
  if (sync.baseSequence === 0 || sync.lineage.length > 0) return sync;
  if (compareVaultHead(sync, head) !== 'same') {
    throw new Error('The snapshot is not the one at this vault position.');
  }
  return {
    ...sync,
    lineage: [{ sequence: head.sequence, digest: head.digest }],
  };
}

/**
 * Short code that identifies a snapshot head, for a person to compare on two
 * devices (`ABCD-EFGH-IJKL`). Equal codes mean the same snapshot and, through
 * the chain, the same history.
 */
export function vaultHeadFingerprint(
  accountId: string,
  head: VaultLineageEntry,
): string {
  return shortCode(
    sha256(
      encodeFields([
        FINGERPRINT_TAG,
        accountId,
        BigInt(head.sequence),
        Buffer.from(head.digest, 'hex'),
      ]),
    ),
  );
}

/** Compare a typed fingerprint; case, spaces and dashes are ignored. */
export function matchesVaultHeadFingerprint(
  accountId: string,
  head: VaultLineageEntry,
  typed: unknown,
): boolean {
  return codesMatch(vaultHeadFingerprint(accountId, head), typed);
}

/**
 * The highest sequence that existed on the relay above `latest`, when a
 * snapshot is missing: it was removed, or its commit is finishing or was cut
 * off. `null` when nothing is missing or a person accepted this very gap.
 *
 * The relay's own claim is untrusted and only ever raises suspicion: it is
 * kept apart from the downgrade floor.
 */
export function missingNewerSnapshot(
  sync: Pick<VaultSyncRecord, 'relayHighWater' | 'acceptedHighWater'> | null,
  latest: number,
  reported: number,
): number | null {
  const mark = Math.max(reported, sync?.relayHighWater ?? 0);
  return mark > latest && mark > (sync?.acceptedHighWater ?? 0) ? mark : null;
}

/** A head a screen can show: its sequence and comparable fingerprint. */
export interface VaultHeadView {
  sequence: number;
  fingerprint: string;
}

export function vaultHeadView(
  accountId: string,
  head: VaultLineageEntry | undefined,
): VaultHeadView | null {
  return head
    ? {
        sequence: head.sequence,
        fingerprint: vaultHeadFingerprint(accountId, head),
      }
    : null;
}
