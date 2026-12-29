/**
 * `smrt app restore-latest` (#4805): replace the local data root with the
 * vault account's latest snapshot, then make this device the primary writer's
 * successor.
 *
 * Order (security review on #4668):
 * 1. Under `operation.lock` and the writer lease (taken with swap recovery
 *    allowed), settle any interrupted swap. Nothing else can write: the web
 *    process and every operator command need the same lease, so no SQLite
 *    connection is open on the live root while it is replaced (smrt#3379).
 * 2. Refuse a retired location (moved away or migrated to the cloud) and an
 *    unreadable custody record, so a restore never undoes a retirement.
 *    Refuse to discard unpublished local writes without `--discard-local`,
 *    and refuse a latest sequence below this location's highest seen one
 *    (the relay is untrusted; the sequence is bound into every envelope), or
 *    one the relay itself admits is not the newest that existed.
 * 3. Acquire the relay lease with base = the target sequence, so no other
 *    device can publish past it while this one restores.
 * 4. Download the ciphertext beside the data root, decrypt it into a new
 *    candidate (authenticated against the trusted account and sequence), and
 *    verify SQLite integrity and the installation it carries. The relay lease
 *    is renewed on a timer through the download and decrypt (the lease is
 *    shorter than a large download) and a lost lease aborts them. The snapshot
 *    must come from a device the adopted account head has not revoked and be
 *    sealed at or above that head's key-generation floor, and its manifest's
 *    history must contain the snapshot this location is based on (#4811).
 * 5. Swap the roots under the journal (rollback on failure) and record the
 *    new vault position. Installation custody moves here only on the
 *    operator's explicit `--origin-retired` (#4704): releasing the relay
 *    lease does not stop the origin, which may re-acquire. The key provider's
 *    sealing sequence moves above the relay head, so the next backup is not
 *    refused as behind a head this device just restored.
 */

import { lstatSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  acquireWriterLease,
  clearVaultWriterRecord,
  compareVaultHead,
  dataRootSiblingPath,
  extendVaultLineage,
  inspectDataRootInstallation,
  inspectLocationCustodyRecord,
  keepOwnAccess,
  matchesVaultHeadFingerprint,
  missingNewerSnapshot,
  pinVaultPosition,
  readActiveWriterLease,
  readVaultSyncRecord,
  recoverDataRootSwap,
  removeStaleRestoreSiblings,
  restoreInstallation,
  type SwapDataRootOptions,
  swapDataRoot,
  type VaultLeaseClient,
  VaultLeaseError,
  type VaultLeaseTimers,
  type VaultSnapshotHead,
  type VaultSyncRecord,
  vaultHeadFingerprint,
  vaultSyncFor,
  withOperationLock,
  writeVaultSyncRecord,
} from '@happyvertical/smrt-app-runtime';
import { AppCommandError, errorCode } from './errors.js';
import { type AppContext, preparedStateRoot } from './runtime.js';
import {
  decryptSnapshot,
  readSnapshotHeader,
  type SnapshotByteSource,
  type SnapshotKeyProvider,
  type SnapshotOpenContext,
} from './snapshot-framing.js';
import {
  hasUserApp,
  loadUserAppEngine,
  type UserAppEngine,
  userAppDirectory,
} from './user-app-portability.js';
import {
  isVaultHeadReport,
  openVaultHead,
  readAccountTrust,
  snapshotHead,
} from './vault-head.js';

/** Usage of `smrt app restore-latest`. */
export const RESTORE_LATEST_USAGE =
  'Usage: smrt app restore-latest [--discard-local] [--replace-installation] [--origin-retired] [--expect-head <fingerprint>] [--accept-unverified-head] [--recover]';

/** Latest snapshot on a vault target, as the relay client reports it. */
export interface VaultSnapshotReference {
  sequence: number;
  /** Device that produced it; checked by the envelope's authenticated data. */
  deviceId: string;
}

/** The relay's answer to "what is the latest snapshot". */
export interface VaultHeadReport {
  /** Latest committed snapshot, or `null` when the account has none. */
  snapshot: VaultSnapshotReference | null;
  /** Highest sequence ever committed on this account, by its own account. */
  highWaterSequence: number;
}

/**
 * Read side of a vault backup target (the relay client of #4804 implements
 * it). Values are untrusted: the snapshot's own authentication decides.
 */
export interface VaultSnapshotSource {
  latest(): Promise<VaultHeadReport>;
  /**
   * Read parts of that snapshot's ciphertext, so its identity and history
   * can be checked without downloading it.
   */
  open(sequence: number): Promise<SnapshotByteSource>;
  /**
   * Write that snapshot's ciphertext to `destination`, a new file. When
   * `signal` aborts (the relay lease was lost) the download stops and rejects.
   */
  download(
    sequence: number,
    destination: string,
    options?: { signal?: AbortSignal },
  ): Promise<void>;
}

/**
 * What the adopted, signed account head says about whom to believe. The relay
 * is untrusted, so which devices are revoked and which key generations may
 * still be accepted come from the local key lifecycle, never the relay.
 */
export interface VaultAccountTrust {
  /** Lowest key generation a restored snapshot may be sealed under. */
  minimumGeneration: bigint;
  /** Devices the head has revoked; their snapshots are never restored. */
  revokedDeviceIds: readonly string[];
  /**
   * A revocation still waits for its key rotation, so the revoked device
   * still holds the current key and nothing about a snapshot can exclude it.
   * Restore refuses until the rotation is published.
   */
  rotationPending?: boolean;
}

/** Vault collaborators for restore-latest, supplied by the embedding host. */
export interface VaultRestoreProvider {
  /** The vault account this installation follows (trusted local config). */
  accountId: string;
  lease: VaultLeaseClient;
  snapshots: VaultSnapshotSource;
  /**
   * Revoked devices and the key-generation floor of the adopted account head
   * (`snapshotAccountTrustFromLifecycle` derives it from the key lifecycle).
   * Fails closed: restore refuses when it cannot be read.
   */
  accountTrust(): Promise<VaultAccountTrust>;
  /** Timer seam for lease renewal during the restore (tests, embedding). */
  leaseTimers?: VaultLeaseTimers;
  /** Monotonic milliseconds for renewal deadlines. Default `performance.now()`. */
  leaseMonotonicNow?: () => number;
  /** Application schema compatibility check of the candidate root. */
  verifyCandidate?(root: string): Promise<void> | void;
}

/** Restore refusal with a stable code for callers and the UI. */
export class RestoreLatestError extends Error {
  readonly code:
    | 'vault_not_configured'
    | 'local_writes_pending'
    | 'no_snapshot'
    | 'downgrade_refused'
    | 'candidate_invalid'
    | 'installation_mismatch'
    | 'location_retired'
    | 'custody_unusable'
    | 'writer_lost'
    | 'revoked_device'
    | 'rotation_pending'
    | 'generation_too_old'
    | 'account_state_unavailable'
    | 'relay_inconsistent'
    | 'account_superseded'
    | 'position_exists'
    | 'newer_snapshot_missing'
    | 'chain_missing'
    | 'chain_forked'
    | 'chain_unverified'
    | 'head_mismatch';

  constructor(code: RestoreLatestError['code'], message: string) {
    super(message);
    this.name = 'RestoreLatestError';
    this.code = code;
  }
}

/** Options for {@link restoreLatest}. */
export interface RestoreLatestOptions {
  appId: string;
  sourceRoot: string;
  dataDirectory?: string;
  stateRoot: string;
  /** The live data root (`resolveLocalRuntimePaths(...).root`). */
  liveRoot: string;
  operationInstance?: string;
  /** Required unless `recoverOnly`. */
  vault?: VaultRestoreProvider;
  keys?: Pick<SnapshotKeyProvider, 'openingKey' | 'advanceSealingSequence'>;
  /** Replace unpublished local writes. The previous root is always kept. */
  discardLocal?: boolean;
  /** Accept a snapshot of a different installation than the live one. */
  replaceInstallation?: boolean;
  /**
   * Operator asserts the device the snapshot came from is no longer active,
   * so installation custody moves here (`restoreInstallation`). Without it
   * custody stays pending and the app refuses to start until declared.
   */
  originRetired?: boolean;
  /** As for `swapDataRoot`: the data is in place, the swap not yet final. */
  beforeCommit?: SwapDataRootOptions['beforeCommit'];
  /**
   * Fingerprint another device shows for the account's head. The restore
   * refuses any other head: the only full protection for a device that has
   * never seen this account and so cannot notice an old copy.
   */
  expectHead?: string;
  /**
   * Accept a head although a newer snapshot once existed, or although too
   * many snapshots passed to prove it follows this device's. Never accepts a
   * rollback or a contradicting history.
   */
  acceptUnverifiedHead?: boolean;
  /** Only settle an interrupted swap. */
  recoverOnly?: boolean;
  /** Test seam: replace the loader of the app shell engine. */
  userAppEngine?: () => Promise<UserAppEngine>;
}

/** Secret-free outcome. */
export interface RestoreLatestReport {
  schemaVersion: 1;
  status: 'restored' | 'up-to-date' | 'recovered';
  recovery: 'none' | 'rolled-back' | 'finished';
  sequence: number | null;
  previousRoot: string | null;
  custody: 'moved' | 'pending';
  /**
   * The sequence this device's next backup must exceed after the restore, or
   * `null` when the key provider does not manage a sealing counter.
   */
  sealingFloor: number | null;
  /** Fingerprint of the restored head, to compare with another device. */
  headFingerprint: string | null;
}

function exists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return false;
    throw error;
  }
}

/** SQLite integrity of the candidate. The connection closes before the swap. */
function verifyDatabase(candidate: string): void {
  const file = join(candidate, 'application.sqlite');
  if (!exists(file)) {
    throw new RestoreLatestError(
      'candidate_invalid',
      'The snapshot does not contain an application database.',
    );
  }
  let database: DatabaseSync | undefined;
  try {
    // Read-write, so a WAL left in the snapshot is checkpointed into the
    // candidate rather than leaving a shared-memory file behind.
    database = new DatabaseSync(file);
    const rows = database.prepare('PRAGMA integrity_check').all() as Array<
      Record<string, unknown>
    >;
    if (rows.length !== 1 || Object.values(rows[0])[0] !== 'ok') {
      throw new Error('integrity');
    }
  } catch {
    throw new RestoreLatestError(
      'candidate_invalid',
      'The snapshot database failed its integrity check.',
    );
  } finally {
    database?.close();
  }
}

/**
 * The app shell's user app database (`user-app/app.db`), when the snapshot
 * carries one: SQLite integrity and a readable, valid recorded definition,
 * checked by the engine (the only code that opens it). Without the engine the
 * restore fails closed rather than install a database nothing has checked.
 */
export async function verifyUserAppDatabase(
  candidate: string,
  load: () => Promise<UserAppEngine>,
): Promise<void> {
  if (!hasUserApp(candidate)) return;
  let inspection: Awaited<ReturnType<UserAppEngine['inspectUserApp']>>;
  try {
    inspection = await (await load()).inspectUserApp({
      dataDir: userAppDirectory(candidate),
    });
  } catch {
    throw new RestoreLatestError(
      'candidate_invalid',
      'The snapshot carries an app shell user app that could not be checked.',
    );
  }
  if (!inspection.integrity) {
    throw new RestoreLatestError(
      'candidate_invalid',
      'The snapshot user app database failed its integrity check.',
    );
  }
  if (!inspection.recorded) {
    throw new RestoreLatestError(
      'candidate_invalid',
      'The snapshot user app database has no readable definition.',
    );
  }
}

/** The candidate must carry one consistent installation, the live one unless replacing. */
function verifyInstallation(
  candidate: string,
  liveRoot: string,
  replaceInstallation: boolean,
): void {
  const restored = inspectDataRootInstallation(join(candidate, 'secrets'));
  if (restored.status !== 'consistent' && restored.status !== 'unrecorded') {
    throw new RestoreLatestError(
      'candidate_invalid',
      `The snapshot's installation identity is not usable (${restored.status}).`,
    );
  }
  if (!exists(liveRoot) || replaceInstallation) return;
  const current = exists(join(liveRoot, 'secrets'))
    ? inspectDataRootInstallation(join(liveRoot, 'secrets'))
    : ({ installationId: null, status: 'empty' } as const);
  const comparable =
    current.status === 'consistent' ||
    current.status === 'unrecorded' ||
    current.status === 'empty';
  if (
    !comparable ||
    (current.installationId !== null &&
      current.installationId !== restored.installationId)
  ) {
    throw new RestoreLatestError(
      'installation_mismatch',
      'The snapshot belongs to a different installation than this data root; pass --replace-installation to replace it.',
    );
  }
}

/**
 * The account layer replaced this vault account (#4817). The relay's refusal
 * is a stop signal only: restore never follows it to another account, because
 * which account an installation follows is the host's trusted configuration.
 */
async function supersededAware<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === 'account_superseded') {
      throw new RestoreLatestError(
        'account_superseded',
        'The relay reports that this vault account was replaced by a new one, so its snapshots are not restored. If a vault restart was started, follow the new vault account on this device and restore from it; otherwise nothing was changed.',
      );
    }
    throw error;
  }
}

type HeadConsent = Pick<
  RestoreLatestOptions,
  'expectHead' | 'acceptUnverifiedHead'
>;

/**
 * The relay's latest snapshot, refused when it is older than this device has
 * seen or, without consent, when the relay admits a newer one existed. The
 * returned mark is what the person thereby accepts.
 */
async function offeredHead(
  vault: VaultRestoreProvider,
  stateRoot: string,
  sync: VaultSyncRecord | null,
  consent: HeadConsent,
): Promise<{
  latest: VaultSnapshotReference | null;
  marks: Pick<VaultSyncRecord, 'relayHighWater' | 'acceptedHighWater'>;
}> {
  const report = await supersededAware(() => vault.snapshots.latest());
  if (!isVaultHeadReport(report)) {
    throw new RestoreLatestError(
      'relay_inconsistent',
      'The vault relay reports an unusable latest sequence.',
    );
  }
  const latest = report.snapshot;
  const sequence = latest?.sequence ?? 0;
  const seen = sync?.highestSeenSequence ?? 0;
  if (sequence < seen) {
    throw new RestoreLatestError(
      'downgrade_refused',
      `The vault offered ${latest ? `sequence ${sequence}` : 'no snapshot'}, older than sequence ${seen} this device has already seen.`,
    );
  }
  const relayHighWater = Math.max(
    sync?.relayHighWater ?? 0,
    report.highWaterSequence,
  );
  const missing = missingNewerSnapshot(
    sync,
    sequence,
    report.highWaterSequence,
  );
  if (missing !== null && !consent.acceptUnverifiedHead) {
    // Remembered, so the relay cannot make the gap disappear by not
    // mentioning it again. Never creates a position where there is none.
    if (
      sync &&
      relayHighWater > sync.relayHighWater &&
      readVaultSyncRecord(stateRoot) !== null
    ) {
      writeVaultSyncRecord(stateRoot, { ...sync, relayHighWater });
    }
    throw new RestoreLatestError(
      'newer_snapshot_missing',
      `The vault offered ${latest ? `sequence ${sequence}` : 'no snapshot'}, but sequence ${missing} existed: that newer snapshot is gone, or its publish is just finishing or was cut off. Try again shortly and compare the head fingerprint with your other device ("smrt app backups status"); pass --accept-unverified-head to continue from the older one.`,
    );
  }
  return {
    latest,
    marks: {
      relayHighWater,
      acceptedHighWater: Math.max(sync?.acceptedHighWater ?? 0, missing ?? 0),
    },
  };
}

/**
 * Refuse an authenticated head that does not extend this device's position,
 * or is not the one the person read from another device.
 */
function assertHead(
  accountId: string,
  sync: VaultSyncRecord | null,
  head: VaultSnapshotHead,
  consent: HeadConsent,
): void {
  switch (compareVaultHead(sync, head)) {
    case 'not-chained':
      throw new RestoreLatestError(
        'chain_missing',
        'The latest snapshot was not sealed as part of the vault history (a file or Drive backup, or an export), so the relay must not offer it as the head; it is not restored.',
      );
    case 'rolled-back':
      throw new RestoreLatestError(
        'downgrade_refused',
        `The vault offered sequence ${head.sequence}, older than the one this device is based on.`,
      );
    case 'forked':
      throw new RestoreLatestError(
        'chain_forked',
        'The latest snapshot belongs to a different history than the one this device has seen, so it is not restored and nothing was changed. The relay is presenting an alternative line, or its store was replaced. Compare the head fingerprint with your other devices ("smrt app backups status").',
      );
    case 'unverified':
      if (consent.acceptUnverifiedHead) break;
      throw new RestoreLatestError(
        'chain_unverified',
        head.legacy
          ? 'The latest snapshot was written by an earlier release and carries no history, so it cannot prove that it is the newest one. Compare the head fingerprint with your other device ("smrt app backups status") and pass it as --expect-head together with --accept-unverified-head. The next backup of an upgraded device makes the history verifiable.'
          : 'So many snapshots were published since this device last synchronized, or they were written by an earlier release, that the latest one cannot prove it follows from it. Compare the head fingerprint with your other device ("smrt app backups status") and pass it as --expect-head together with --accept-unverified-head.',
      );
  }
  if (
    consent.expectHead !== undefined &&
    !matchesVaultHeadFingerprint(accountId, head, consent.expectHead)
  ) {
    throw new RestoreLatestError(
      'head_mismatch',
      `The vault's latest snapshot has the fingerprint ${vaultHeadFingerprint(accountId, head)}, not the expected one, so it is not used. Check that the other device finished its last backup, then compare again.`,
    );
  }
}

/** Judge the offered producer against the adopted signed account head. */
async function trustedProducer(
  vault: VaultRestoreProvider,
  deviceId: string,
): Promise<VaultAccountTrust> {
  let trust: VaultAccountTrust;
  try {
    trust = await readAccountTrust(vault);
  } catch {
    throw new RestoreLatestError(
      'account_state_unavailable',
      'The vault account state (revoked devices and key generations) could not be read from this device, so the latest snapshot cannot be trusted; check "smrt app vault status".',
    );
  }
  if (trust.rotationPending === true) {
    throw new RestoreLatestError(
      'rotation_pending',
      'A device revocation on this account has not been rotated yet, so the revoked device still holds the current key and its snapshots cannot be told from real ones; rotate the vault keys first, then restore.',
    );
  }
  if (trust.revokedDeviceIds.includes(deviceId)) {
    throw new RestoreLatestError(
      'revoked_device',
      'The latest snapshot was produced by a device that has been revoked from this account, so it is not restored. A device that is still enrolled must publish a new snapshot first.',
    );
  }
  return trust;
}

/** Refuse a downloaded snapshot sealed below the generation floor. */
async function assertGeneration(
  download: string,
  trust: VaultAccountTrust,
): Promise<void> {
  const { generation } = await readSnapshotHeader(download);
  if (generation < trust.minimumGeneration) {
    throw new RestoreLatestError(
      'generation_too_old',
      `The latest snapshot is sealed under key generation ${generation}, below generation ${trust.minimumGeneration} that the adopted account head requires after a device revocation, so it is not restored. A device that is still enrolled must publish a new snapshot first.`,
    );
  }
}

/** Furthest the relay's head may sit above its latest committed snapshot. */
const MAX_SEQUENCE_HOLE = 1_000;
/** Margin before a granted lease lapses, as in the lease keeper. */
const RENEWAL_SAFETY_MARGIN_MS = 5_000;

const defaultLeaseTimers: VaultLeaseTimers = {
  set(callback, delayMs) {
    const handle = setTimeout(callback, delayMs);
    handle.unref?.();
    return handle;
  },
  clear(handle) {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

/**
 * Renews the relay lease on a timer while a long restore step runs. The relay
 * grants minutes; a download of a large snapshot can take longer. A refused
 * renewal (or relay failure past the lease's local deadline) aborts the step
 * through `signal` and is rethrown by {@link check}. Transient relay errors
 * are retried until the deadline, like the lease keeper.
 */
class LeaseRenewal {
  readonly signal: AbortSignal;
  private readonly controller = new AbortController();
  private readonly lease: VaultLeaseClient;
  private readonly timers: VaultLeaseTimers;
  private readonly now: () => number;
  private token: number;
  private deadline: number;
  private timer: unknown = null;
  private inFlight: Promise<void> | null = null;
  private failure: unknown;
  private stopped = false;

  constructor(
    vault: VaultRestoreProvider,
    granted: { fencingToken: number; ttlMs: number },
    sentAt: number,
  ) {
    this.lease = vault.lease;
    this.timers = vault.leaseTimers ?? defaultLeaseTimers;
    this.now = vault.leaseMonotonicNow ?? (() => performance.now());
    this.token = granted.fencingToken;
    this.deadline = sentAt + granted.ttlMs - RENEWAL_SAFETY_MARGIN_MS;
    this.signal = this.controller.signal;
    this.schedule(granted.ttlMs);
  }

  private schedule(delayBasisMs: number, fixed = false): void {
    if (this.stopped || this.failure !== undefined) return;
    this.timer = this.timers.set(
      () => {
        this.timer = null;
        this.inFlight = this.renew();
      },
      fixed ? delayBasisMs : Math.max(1_000, Math.floor(delayBasisMs / 3)),
    );
  }

  private async renew(): Promise<void> {
    const sentAt = this.now();
    try {
      const granted = await this.lease.renew(this.token);
      this.token = granted.fencingToken;
      this.deadline = sentAt + granted.ttlMs - RENEWAL_SAFETY_MARGIN_MS;
      this.schedule(granted.ttlMs);
    } catch (error) {
      if (
        error instanceof VaultLeaseError &&
        error.code === 'relay_error' &&
        this.now() < this.deadline
      ) {
        this.schedule(1_000, true);
        return;
      }
      this.failure = error;
      this.controller.abort();
    }
  }

  /** Throw the renewal failure, if any, once any renewal in flight settles. */
  async check(): Promise<void> {
    await this.inFlight;
    if (this.failure !== undefined) throw this.failure;
  }

  /** The fencing token to use for explicit renew and release calls. */
  get fencingToken(): number {
    return this.token;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = null;
    await this.inFlight;
  }
}

/** The sequence the next backup must exceed; bounded against a hostile head. */
function sealingFloorFor(latest: number, head: number): number {
  if (!Number.isSafeInteger(head) || head > latest + MAX_SEQUENCE_HOLE) {
    throw new RestoreLatestError(
      'relay_inconsistent',
      `The vault relay reports its head at sequence ${head} but its latest snapshot at ${latest}; restore refuses a head that far ahead of any committed snapshot.`,
    );
  }
  return Math.max(latest, head);
}

/** Raise the key provider's sealing counter; `null` when it has none. */
async function advanceSealing(
  keys: Pick<SnapshotKeyProvider, 'advanceSealingSequence'>,
  floor: number,
): Promise<number | null> {
  if (!keys.advanceSealingSequence) return null;
  await keys.advanceSealingSequence(BigInt(floor));
  return floor;
}

/**
 * Restore the vault account's latest snapshot into the live data root. The
 * caller holds `operation.lock`; this takes the writer lease itself.
 */
export async function restoreLatest(
  options: RestoreLatestOptions,
): Promise<RestoreLatestReport> {
  const { stateRoot, liveRoot } = options;
  const writer = acquireWriterLease(stateRoot, {
    operationInstance: options.operationInstance,
    dataRootSwapRecovery: true,
  });
  try {
    const recovery = recoverDataRootSwap(stateRoot, liveRoot);
    // No swap is pending now: plaintext left by a crash before the journal
    // existed (candidate, decrypt staging, ciphertext) is removed.
    removeStaleRestoreSiblings(liveRoot);
    if (options.recoverOnly) {
      return {
        schemaVersion: 1,
        status: 'recovered',
        recovery,
        sequence: null,
        previousRoot: null,
        custody: 'pending',
        sealingFloor: null,
        headFingerprint: null,
      };
    }
    const { vault, keys } = options;
    if (!vault || !keys) {
      throw new RestoreLatestError(
        'vault_not_configured',
        'Restore-latest needs a vault account and key provider, and none is configured for this installation.',
      );
    }
    // A location whose installation was moved away (a move, or a migration
    // to the cloud, #4806) must not be silently brought back into service by
    // a restore: the swap would put a live-looking data root where the
    // retirement says none belongs, and `--origin-retired` would re-activate
    // it. The operator reverses a retirement explicitly first.
    const location = inspectLocationCustodyRecord(stateRoot);
    if (location === 'retired') {
      throw new RestoreLatestError(
        'location_retired',
        'This location was retired (its installation moved to another device or to the cloud), so restoring here would silently put it back in service; run "smrt app installation restore --origin-retired" first if that is what you intend.',
      );
    }
    if (location === 'invalid') {
      throw new RestoreLatestError(
        'custody_unusable',
        'The installation custody record of this location cannot be verified; run "smrt app installation status" and resolve it before restoring.',
      );
    }
    const sync = vaultSyncFor(stateRoot, vault.accountId);
    // A data root with no recorded vault position may hold writes nobody
    // published, exactly like one whose keeper marked writes pending.
    const unpublished =
      sync.localWritesPending ||
      (readVaultSyncRecord(stateRoot) === null &&
        exists(join(liveRoot, 'application.sqlite')));
    if (unpublished && !options.discardLocal) {
      throw new RestoreLatestError(
        'local_writes_pending',
        'This device may have writes that were never published; publish them, or pass --discard-local to replace them (the current data root is kept).',
      );
    }
    const { latest, marks } = await offeredHead(
      vault,
      stateRoot,
      sync,
      options,
    );
    if (!latest) {
      throw new RestoreLatestError(
        'no_snapshot',
        'The vault account has no snapshot to restore.',
      );
    }
    if (
      latest.sequence === sync.baseSequence &&
      exists(liveRoot) &&
      !unpublished
    ) {
      // The same sequence is not yet the same snapshot.
      const head = await openVaultHead(vault, keys, latest);
      assertHead(vault.accountId, sync, head, options);
      writeVaultSyncRecord(stateRoot, {
        ...pinVaultPosition(sync, head),
        ...marks,
      });
      // Already at the latest, but a device whose sealing counter sits at or
      // below the head would be refused on every backup, and restoring again
      // is how it is told to recover: so move the counter here too.
      const sealingFloor = keys.advanceSealingSequence
        ? await advanceSealing(
            keys,
            sealingFloorFor(
              latest.sequence,
              (await vault.lease.status()).headSequence,
            ),
          )
        : null;
      clearVaultWriterRecord(stateRoot);
      return {
        schemaVersion: 1,
        status: 'up-to-date',
        recovery,
        sequence: latest.sequence,
        previousRoot: null,
        custody: 'pending',
        sealingFloor,
        headFingerprint: vaultHeadFingerprint(vault.accountId, head),
      };
    }

    // The relay is untrusted: who produced the snapshot and which key
    // generation it may use are judged against the adopted signed head.
    const trust = await trustedProducer(vault, latest.deviceId);

    const acquiredAt = (vault.leaseMonotonicNow ?? (() => performance.now()))();
    const grant = await supersededAware(() =>
      vault.lease.acquire(latest.sequence),
    );
    let sealingFloor: number | null = null;
    let renewal: LeaseRenewal | undefined;
    const download = dataRootSiblingPath(liveRoot, 'download');
    const candidate = dataRootSiblingPath(liveRoot, 'restore');
    let swapped = false;
    let previousRoot: string | null = null;
    let head: VaultSnapshotHead;
    try {
      const floor = sealingFloorFor(latest.sequence, grant.headSequence);
      mkdirSync(dirname(liveRoot), { recursive: true, mode: 0o700 });
      renewal = new LeaseRenewal(vault, grant, acquiredAt);
      try {
        await vault.snapshots.download(latest.sequence, download, {
          signal: renewal.signal,
        });
      } catch (error) {
        // A lost lease aborts the download; report that, not the abort.
        await renewal.check();
        throw error;
      }
      await renewal.check();
      await vault.lease.renew(renewal.fencingToken);
      await assertGeneration(download, trust);
      // Optional at open (A2), never here: the relay path must always bind
      // the snapshot to the sequence it was offered at (rollback) and to its
      // producing device, and enforce the generation floor. `Required<…>`
      // makes dropping either a compile error; restore-latest.test.ts refuses
      // a relay that serves another sequence or device.
      const context: Required<SnapshotOpenContext> = {
        accountId: vault.accountId,
        deviceId: latest.deviceId,
        sequence: BigInt(latest.sequence),
      };
      const { chain } = await decryptSnapshot({
        source: download,
        destination: candidate,
        context,
        keys,
        minimumGeneration: trust.minimumGeneration,
        expectedKind: 'data-root',
      });
      // Judged on the very bytes that are about to be installed.
      head = snapshotHead(latest.sequence, chain);
      assertHead(vault.accountId, sync, head, options);
      await renewal.check();
      rmSync(download, { force: true });
      verifyDatabase(candidate);
      await verifyUserAppDatabase(
        candidate,
        options.userAppEngine ?? (() => loadUserAppEngine(options.sourceRoot)),
      );
      verifyInstallation(
        candidate,
        liveRoot,
        options.replaceInstallation === true,
      );
      await vault.verifyCandidate?.(candidate);
      await renewal.check();
      await renewal.stop();
      await vault.lease.renew(renewal.fencingToken);
      await keepOwnAccess(candidate, liveRoot);
      const result = await swapDataRoot({
        stateRoot,
        liveRoot,
        candidateRoot: candidate,
        // Always kept: raw SQL and set-based deletes do not mark writes made
        // after the last publish (#4810), so "published" cannot be proven from
        // the position record alone. Removed only by `smrt app prune`.
        keepPrevious: true,
        beforeCommit: options.beforeCommit,
        assertWriter: () => {
          if (readActiveWriterLease(stateRoot)?.pid !== process.pid) {
            throw new RestoreLatestError(
              'writer_lost',
              'The local writer lease changed during the restore.',
            );
          }
        },
      });
      swapped = true;
      previousRoot = result.previousRoot;
      // Only after the commit: a rolled-back swap must never claim the new
      // base, or the next acquire would succeed on old data. A failure here
      // fails safe (the old base is refused), but say what to do.
      try {
        writeVaultSyncRecord(stateRoot, {
          accountId: vault.accountId,
          baseSequence: latest.sequence,
          highestSeenSequence: Math.max(
            sync.highestSeenSequence,
            latest.sequence,
          ),
          localWritesPending: false,
          lineage: extendVaultLineage(head.lineage ?? [], head),
          ...(head.legacy ? { legacyPosition: true } : {}),
          ...marks,
        });
      } catch (error) {
        throw new Error(
          `The data root was restored to sequence ${latest.sequence}, but its vault position could not be recorded; run restore-latest again before writing.`,
          { cause: error },
        );
      }
      // The read-only verdict the running app recorded is settled (#4810).
      clearVaultWriterRecord(stateRoot);
      // The restored position is now the base. Move the sealing counter past
      // the relay head, or the next backup is refused as behind it and
      // restoring again could not fix that. A failure here is safe (the
      // backup is refused, not corrupted) and rerunning restore repeats this.
      try {
        sealingFloor = await advanceSealing(keys, floor);
      } catch (error) {
        throw new Error(
          `The data root was restored to sequence ${latest.sequence}, but this device's next snapshot sequence could not be moved past the vault head; run restore-latest again before backing up.`,
          { cause: error },
        );
      }
    } finally {
      await renewal?.stop();
      rmSync(download, { force: true });
      if (!swapped) rmSync(candidate, { recursive: true, force: true });
      await vault.lease
        .release(renewal?.fencingToken ?? grant.fencingToken)
        .catch(() => undefined);
    }

    let custody: RestoreLatestReport['custody'] = 'pending';
    if (options.originRetired === true) {
      try {
        await restoreInstallation({
          appId: options.appId,
          dataDirectory: options.dataDirectory,
          sourceRoot: options.sourceRoot,
          operationInstance: options.operationInstance,
          originRetired: true,
        });
        custody = 'moved';
      } catch {
        custody = 'pending';
      }
    }
    return {
      schemaVersion: 1,
      status: 'restored',
      recovery,
      sequence: latest.sequence,
      previousRoot,
      custody,
      sealingFloor,
      headFingerprint: vaultHeadFingerprint(vault.accountId, head),
    };
  } finally {
    writer.release();
  }
}

/** Options for {@link adoptVaultPosition}. */
export type AdoptVaultPositionOptions = Pick<
  RestoreLatestOptions,
  | 'stateRoot'
  | 'liveRoot'
  | 'operationInstance'
  | 'vault'
  | 'keys'
  | 'expectHead'
  | 'acceptUnverifiedHead'
>;

/** Secret-free outcome of an adoption. */
export interface AdoptVaultPositionReport {
  schemaVersion: 1;
  status: 'adopted';
  /** The account sequence this device's data is now declared to be at. */
  sequence: number;
  sealingFloor: number | null;
  /** Fingerprint of the adopted head; `null` for an account without one. */
  headFingerprint: string | null;
}

/**
 * Declare this device's current data as the vault account's position (#4826),
 * for an existing account on a location with no `vault-sync.json`. Nothing
 * local is replaced; the next backup publishes this data as the latest.
 *
 * The sequence is not taken on the relay's word: the latest snapshot is
 * downloaded and authenticated at it (then discarded) before the downgrade
 * floor is raised to it, under the same producer and history rules as a
 * restore: the next backup links to it, so it must be a real head. The caller holds `operation.lock`.
 */
export async function adoptVaultPosition(
  options: AdoptVaultPositionOptions,
): Promise<AdoptVaultPositionReport> {
  const { stateRoot, liveRoot, vault, keys } = options;
  const writer = acquireWriterLease(stateRoot, {
    operationInstance: options.operationInstance,
  });
  try {
    if (!vault || !keys) {
      throw new RestoreLatestError(
        'vault_not_configured',
        'Adopting a vault position needs a vault account and key provider, and none is configured for this installation.',
      );
    }
    const location = inspectLocationCustodyRecord(stateRoot);
    if (location === 'retired') {
      throw new RestoreLatestError(
        'location_retired',
        'This location was retired, so it cannot adopt the vault account position.',
      );
    }
    if (location === 'invalid') {
      throw new RestoreLatestError(
        'custody_unusable',
        'The installation custody record of this location cannot be verified.',
      );
    }
    if (readVaultSyncRecord(stateRoot) !== null) {
      throw new RestoreLatestError(
        'position_exists',
        'This installation already records a vault position; adoption is only for one that records none.',
      );
    }
    const { latest, marks } = await offeredHead(
      vault,
      stateRoot,
      null,
      options,
    );
    const sequence = latest?.sequence ?? 0;
    const trust = latest ? await trustedProducer(vault, latest.deviceId) : null;
    let head: VaultSnapshotHead | null = null;
    const acquiredAt = (vault.leaseMonotonicNow ?? (() => performance.now()))();
    const grant = await supersededAware(() => vault.lease.acquire(sequence));
    const renewal = new LeaseRenewal(vault, grant, acquiredAt);
    const download = dataRootSiblingPath(liveRoot, 'download');
    const candidate = dataRootSiblingPath(liveRoot, 'restore');
    try {
      const floor = sealingFloorFor(sequence, grant.headSequence);
      if (latest && trust) {
        mkdirSync(dirname(liveRoot), { recursive: true, mode: 0o700 });
        await vault.snapshots.download(sequence, download, {
          signal: renewal.signal,
        });
        const context: Required<SnapshotOpenContext> = {
          accountId: vault.accountId,
          deviceId: latest.deviceId,
          sequence: BigInt(sequence),
        };
        await assertGeneration(download, trust);
        const { chain } = await decryptSnapshot({
          source: download,
          destination: candidate,
          context,
          keys,
          minimumGeneration: trust.minimumGeneration,
          expectedKind: 'data-root',
        });
        head = snapshotHead(sequence, chain);
        assertHead(vault.accountId, null, head, options);
      } else if (options.expectHead !== undefined) {
        throw new RestoreLatestError(
          'head_mismatch',
          'The vault account has no snapshot, so there is no head to match the expected fingerprint.',
        );
      }
      await renewal.check();
      writeVaultSyncRecord(stateRoot, {
        accountId: vault.accountId,
        baseSequence: sequence,
        highestSeenSequence: sequence,
        localWritesPending: true,
        lineage: head ? extendVaultLineage(head.lineage ?? [], head) : [],
        ...(head?.legacy ? { legacyPosition: true } : {}),
        ...marks,
      });
      const sealingFloor = await advanceSealing(keys, floor);
      clearVaultWriterRecord(stateRoot);
      return {
        schemaVersion: 1,
        status: 'adopted',
        sequence,
        sealingFloor,
        headFingerprint: head
          ? vaultHeadFingerprint(vault.accountId, head)
          : null,
      };
    } finally {
      await renewal.stop();
      rmSync(download, { force: true });
      rmSync(candidate, { recursive: true, force: true });
      await vault.lease.release(renewal.fencingToken).catch(() => undefined);
    }
  } finally {
    writer.release();
  }
}

/** Split the head options out of `args`; the rest stays with the caller. */
function headConsent(
  args: string[],
  usage: string,
): { consent: HeadConsent; rest: string[] } {
  const rest: string[] = [];
  const consent: HeadConsent = {};
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] as string;
    if (arg === '--accept-unverified-head') {
      consent.acceptUnverifiedHead = true;
    } else if (arg === '--expect-head') {
      index += 1;
      const value = args[index];
      if (!value || value.startsWith('--') || consent.expectHead) {
        throw new AppCommandError(
          `--expect-head needs one fingerprint. ${usage}`,
          2,
        );
      }
      consent.expectHead = value;
    } else {
      rest.push(arg);
    }
  }
  return { consent, rest };
}

/** `smrt app vault-adopt --yes`. */
export async function runVaultAdoptOperation(
  context: AppContext,
  args: string[],
): Promise<number> {
  const { consent, rest } = headConsent(
    args,
    'Usage: smrt app vault-adopt --yes [--expect-head <fingerprint>] [--accept-unverified-head]',
  );
  if (rest.length !== 1 || rest[0] !== '--yes') {
    throw new AppCommandError(
      "Usage: smrt app vault-adopt --yes [--expect-head <fingerprint>] [--accept-unverified-head]. It declares this device's current data as the vault account position: the next backup replaces the account's latest snapshot with it.",
      2,
    );
  }
  const runtime = await context.deps.resolveRuntime(context.sourceRoot);
  if (runtime.profile !== 'local') {
    throw new Error('app:vault-adopt is local-profile only.');
  }
  const paths = context.deps.runtime.resolveLocalRuntimePaths({
    appId: context.appId,
    dataDirectory: process.env.SMRT_DATA_DIR,
    sourceRoot: context.sourceRoot,
  });
  const stateRoot = preparedStateRoot(context);
  const report = await withOperationLock(stateRoot, 'vault-adopt', (lock) =>
    adoptVaultPosition({
      stateRoot,
      liveRoot: paths.root,
      operationInstance: lock.instance,
      vault: context.deps.vaultRestore,
      keys: context.deps.snapshotKeys,
      ...consent,
    }),
  );
  context.io.stdout(`${JSON.stringify(report, null, 2)}\n`);
  return 0;
}

/** `smrt app restore-latest [--discard-local] [--replace-installation] [--origin-retired] [--recover]`. */
export async function runRestoreLatestOperation(
  context: AppContext,
  rawArgs: string[],
): Promise<number> {
  const { consent, rest: args } = headConsent(rawArgs, RESTORE_LATEST_USAGE);
  const known = new Set([
    '--discard-local',
    '--replace-installation',
    '--origin-retired',
    '--recover',
  ]);
  const unknown = args.find((arg) => !known.has(arg));
  if (unknown !== undefined) {
    throw new Error(`Unknown restore-latest argument. ${RESTORE_LATEST_USAGE}`);
  }
  const runtime = await context.deps.resolveRuntime(context.sourceRoot);
  if (runtime.profile !== 'local') {
    throw new Error('app:restore-latest is local-profile only.');
  }
  const dataDirectory = process.env.SMRT_DATA_DIR;
  const paths = context.deps.runtime.resolveLocalRuntimePaths({
    appId: context.appId,
    dataDirectory,
    sourceRoot: context.sourceRoot,
  });
  const stateRoot = preparedStateRoot(context);
  const report = await withOperationLock(stateRoot, 'restore-latest', (lock) =>
    restoreLatest({
      appId: context.appId,
      sourceRoot: context.sourceRoot,
      dataDirectory,
      stateRoot,
      liveRoot: paths.root,
      operationInstance: lock.instance,
      vault: context.deps.vaultRestore,
      keys: context.deps.snapshotKeys,
      discardLocal: args.includes('--discard-local'),
      replaceInstallation: args.includes('--replace-installation'),
      originRetired: args.includes('--origin-retired'),
      recoverOnly: args.includes('--recover'),
      ...consent,
      userAppEngine: context.deps.userAppEngine,
    }),
  );
  context.io.stdout(`${JSON.stringify(report, null, 2)}\n`);
  return 0;
}
