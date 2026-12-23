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
}

/**
 * - `first`: this device has no position, so any chained head is accepted.
 * - `same` / `extends`: the head is, or provably descends from, the position.
 * - `rolled-back`: the head is older than the position.
 * - `forked`: the head contradicts the position: another snapshot at the same
 *   sequence, or a history that names another one there or skips it.
 * - `unverified`: more than {@link MAX_VAULT_LINEAGE} snapshots lie between,
 *   so the head neither proves nor contradicts the position.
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

/** Judge an authenticated `head` against this device's own `lineage`. */
export function compareVaultHead(
  lineage: readonly VaultLineageEntry[],
  head: VaultSnapshotHead,
): VaultHeadRelation {
  if (head.lineage === null) return 'not-chained';
  const position = lineage[0];
  if (!position) return 'first';
  if (head.sequence < position.sequence) return 'rolled-back';
  if (head.sequence === position.sequence) {
    return head.digest === position.digest ? 'same' : 'forked';
  }
  const known = head.lineage.find(
    (entry) => entry.sequence === position.sequence,
  );
  if (known) return known.digest === position.digest ? 'extends' : 'forked';
  const oldest = head.lineage.at(-1);
  // Only a full list may end above the position without contradicting it.
  return head.lineage.length === MAX_VAULT_LINEAGE &&
    oldest !== undefined &&
    oldest.sequence > position.sequence
    ? 'unverified'
    : 'forked';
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
