/**
 * Machine-local vault position (`<state root>/vault-sync.json`, #4805).
 *
 * Records which snapshot sequence this location's data root is at
 * (`baseSequence`), the highest sequence it has ever seen published
 * (`highestSeenSequence`, the client-side downgrade floor: the relay is
 * untrusted, so a restore never goes below it), and whether writes may have
 * happened since the last publish (`localWritesPending`, so a restore never
 * silently discards them). `lineage` holds the manifest digests of the
 * snapshot at `baseSequence` and those before it (#4811), so a head that does
 * not extend them is refused. A record written before that (schema version 1)
 * is read as a position whose digest is not known yet and is rewritten on the
 * next change. The state root is never part of a data-root copy,
 * so a copied data root cannot carry a forged position. Holds no secrets.
 */

import { randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';
import { errorCode } from './error-code.js';
import {
  isVaultLineage,
  type VaultHeadView,
  type VaultLineageEntry,
  vaultHeadView,
} from './vault-lineage.js';

export const VAULT_SYNC_FILE = 'vault-sync.json';

const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;
const MAX_RECORD_BYTES = 64 * 1024;
const ACCOUNT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

/** Persisted vault position of one location. */
export interface VaultSyncRecord {
  readonly schemaVersion: 2;
  readonly accountId: string;
  readonly baseSequence: number;
  readonly highestSeenSequence: number;
  readonly localWritesPending: boolean;
  /**
   * The chain up to this position, newest first; the first entry is the
   * snapshot at `baseSequence`. Empty when `baseSequence` is 0, or while the
   * digest of a {@link legacyPosition} is not known yet.
   */
  readonly lineage: readonly VaultLineageEntry[];
  /**
   * The snapshot at `baseSequence` has format 1, which names no predecessors.
   * Absent once this location publishes or restores a format 2 snapshot.
   */
  readonly legacyPosition?: true;
  /** Highest sequence the relay ever claimed. Untrusted; a signal only. */
  readonly relayHighWater: number;
  /** Relay claim up to which a person accepted that snapshots are gone. */
  readonly acceptedHighWater: number;
}

/** What a caller writes; the relay marks default to 0. */
export type VaultSyncRecordInput = Omit<
  VaultSyncRecord,
  'schemaVersion' | 'relayHighWater' | 'acceptedHighWater'
> &
  Partial<Pick<VaultSyncRecord, 'relayHighWater' | 'acceptedHighWater'>>;

function sequence(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** The history fields of a schema version 1 record, which had none. */
function upgraded(
  value: Partial<VaultSyncRecord> | null,
): Partial<VaultSyncRecord> | null {
  if ((value as { schemaVersion?: unknown } | null)?.schemaVersion !== 1) {
    return value;
  }
  return {
    accountId: value?.accountId,
    baseSequence: value?.baseSequence,
    highestSeenSequence: value?.highestSeenSequence,
    localWritesPending: value?.localWritesPending,
    schemaVersion: 2,
    lineage: [],
    ...(value?.baseSequence === 0 ? {} : { legacyPosition: true as const }),
    relayHighWater: 0,
    acceptedHighWater: 0,
  };
}

/** The history belongs to the position; only a legacy one may lack it. */
function consistentHistory(
  baseSequence: number,
  lineage: readonly VaultLineageEntry[],
  legacyPosition: unknown,
): boolean {
  if (legacyPosition === undefined) {
    return (lineage[0]?.sequence ?? 0) === baseSequence;
  }
  return (
    legacyPosition === true &&
    baseSequence > 0 &&
    (lineage.length === 0 ||
      (lineage.length === 1 && lineage[0]?.sequence === baseSequence))
  );
}

function parse(text: string): VaultSyncRecord | null {
  let value: Partial<VaultSyncRecord> | null;
  try {
    value = upgraded(JSON.parse(text) as Partial<VaultSyncRecord> | null);
  } catch {
    return null;
  }
  if (
    value?.schemaVersion !== 2 ||
    typeof value.accountId !== 'string' ||
    !ACCOUNT_PATTERN.test(value.accountId) ||
    !sequence(value.baseSequence) ||
    !sequence(value.highestSeenSequence) ||
    value.highestSeenSequence < value.baseSequence ||
    typeof value.localWritesPending !== 'boolean' ||
    !isVaultLineage(value.lineage) ||
    !consistentHistory(
      value.baseSequence,
      value.lineage,
      value.legacyPosition,
    ) ||
    !sequence(value.relayHighWater) ||
    !sequence(value.acceptedHighWater)
  ) {
    return null;
  }
  return {
    schemaVersion: 2,
    accountId: value.accountId,
    baseSequence: value.baseSequence,
    highestSeenSequence: value.highestSeenSequence,
    localWritesPending: value.localWritesPending,
    lineage: value.lineage.map(({ sequence, digest }) => ({
      sequence,
      digest,
    })),
    ...(value.legacyPosition ? { legacyPosition: true as const } : {}),
    relayHighWater: value.relayHighWater,
    acceptedHighWater: value.acceptedHighWater,
  };
}

/** The location's record, `null` when absent. Throws when unsafe or damaged. */
export function readVaultSyncRecord(stateRoot: string): VaultSyncRecord | null {
  let descriptor: number | undefined;
  try {
    descriptor = openSync(
      join(stateRoot, VAULT_SYNC_FILE),
      constants.O_RDONLY | NO_FOLLOW,
    );
    const details = fstatSync(descriptor);
    const uid = process.getuid?.();
    if (
      !details.isFile() ||
      details.size > MAX_RECORD_BYTES ||
      (details.mode & 0o077) !== 0 ||
      (uid !== undefined && details.uid !== uid)
    ) {
      throw new Error('unsafe');
    }
    const record = parse(readFileSync(descriptor, 'utf8'));
    if (!record) throw new Error('malformed');
    return record;
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null;
    throw new Error(
      'The vault sync record cannot be verified; inspect the private state directory.',
    );
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

/**
 * `next` without going back behind `current`, the record on disk: a caller may
 * have read its position before another writer moved it. Within one account
 * the position and the marks only rise; a different account is a new line
 * (`switchVaultAccount`), which replaces the record.
 */
function advanced(
  current: VaultSyncRecord | null,
  next: VaultSyncRecord,
): VaultSyncRecord {
  if (current === null || current.accountId !== next.accountId) return next;
  const max = (
    key: 'highestSeenSequence' | 'relayHighWater' | 'acceptedHighWater',
  ) => Math.max(current[key], next[key]);
  const behind = next.baseSequence < current.baseSequence;
  // At the same snapshot the known digest stands, with the longer history.
  const known = current.lineage[0]?.digest;
  const lessKnown =
    next.baseSequence === current.baseSequence &&
    known !== undefined &&
    (next.lineage[0]?.digest !== known ||
      next.lineage.length < current.lineage.length);
  const { legacyPosition: _, ...rest } = next;
  const position = behind || lessKnown ? current : next;
  return {
    ...rest,
    baseSequence: position.baseSequence,
    lineage: position.lineage,
    ...(position.legacyPosition ? { legacyPosition: true as const } : {}),
    highestSeenSequence: max('highestSeenSequence'),
    // A stale view cannot say that nothing is unpublished.
    localWritesPending:
      next.localWritesPending || (behind && current.localWritesPending),
    relayHighWater: max('relayHighWater'),
    acceptedHighWater: max('acceptedHighWater'),
  };
}

/**
 * Atomically write the location's record (0600, fsynced) and return what was
 * stored. Never moves the position of the same account back; see
 * {@link advanced}. Throws when the record on disk is unsafe or damaged, since
 * its position would be lost.
 */
export function writeVaultSyncRecord(
  stateRoot: string,
  record: VaultSyncRecordInput,
): VaultSyncRecord {
  const valid = parse(
    JSON.stringify({
      relayHighWater: 0,
      acceptedHighWater: 0,
      ...record,
      schemaVersion: 2,
    }),
  );
  if (!valid) throw new Error('Invalid vault sync record.');
  const complete = advanced(readVaultSyncRecord(stateRoot), valid);
  const path = join(stateRoot, VAULT_SYNC_FILE);
  const temporary = `${path}.tmp-${randomBytes(8).toString('hex')}`;
  let descriptor: number | undefined;
  try {
    descriptor = openSync(
      temporary,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NO_FOLLOW,
      0o600,
    );
    writeSync(descriptor, `${JSON.stringify(complete)}\n`);
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptor = undefined;
    renameSync(temporary, path);
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
    rmSync(temporary, { force: true });
  }
  return complete;
}

/**
 * The record for `accountId`, or a fresh position at sequence 0. A record of
 * a different account is refused: one location follows one vault account.
 */
export function vaultSyncFor(
  stateRoot: string,
  accountId: string,
): VaultSyncRecord {
  const record = readVaultSyncRecord(stateRoot);
  if (record && record.accountId !== accountId) {
    throw new Error(
      'This installation follows a different vault account; it cannot switch accounts in place.',
    );
  }
  return (
    record ?? {
      schemaVersion: 2,
      accountId,
      baseSequence: 0,
      highestSeenSequence: 0,
      localWritesPending: false,
      lineage: [],
      relayHighWater: 0,
      acceptedHighWater: 0,
    }
  );
}

/** What this device knows about its vault chain without asking the relay. */
export interface VaultChainStatus {
  /** `unreadable`: the position record exists but cannot be verified. */
  state: 'unfollowed' | 'followed' | 'unreadable';
  accountId: string | null;
  /**
   * The snapshot this device's data is based on, with the fingerprint a
   * person compares with another device; `null` before the first one, and
   * after an upgrade until the next backup or restore has read its digest.
   */
  head: VaultHeadView | null;
  /** The device may hold changes that were never published. */
  localWritesPending: boolean;
  /** Highest sequence the relay claimed, as far as this device recorded. */
  relayHighWater: number;
}

/** Chain position and fingerprint for a screen. Never throws. */
export function vaultChainStatus(stateRoot: string): VaultChainStatus {
  const none = {
    accountId: null,
    head: null,
    localWritesPending: false,
    relayHighWater: 0,
  };
  let sync: VaultSyncRecord | null;
  try {
    sync = readVaultSyncRecord(stateRoot);
  } catch {
    return { state: 'unreadable', ...none };
  }
  if (!sync) return { state: 'unfollowed', ...none };
  return {
    state: 'followed',
    accountId: sync.accountId,
    head: vaultHeadView(sync.accountId, sync.lineage[0]),
    localWritesPending: sync.localWritesPending,
    relayHighWater: sync.relayHighWater,
  };
}
