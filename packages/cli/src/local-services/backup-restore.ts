// Restore of a local app (#6445). A running app never replaces its own data:
// the snapshot is fetched and checked while the app runs, a request without any
// secret is left in the state root, and the next start puts the data in place
// before anything opens it (`settlePendingRestore`). A restore that fails
// leaves the old data where it was, and the app opens with the reason.
//
// Vault restores run the CLI's `restoreLatest` whole, with every refusal it
// has; only the download happens early. A folder's snapshot has no history to
// compare, so it is opened with the CLI's `decryptSnapshot`, checked the same
// way and swapped in by the runtime's journalled swap.
import { existsSync, renameSync } from 'node:fs';
import { copyFile, readdir, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  acquireWriterLease,
  dataRootSiblingPath,
  dataRootSwapPending,
  inspectDataRootInstallation,
  readPrivateFileBounded,
  recoverDataRootSwap,
  removeStaleRestoreSiblings,
  restoreInstallation,
  swapDataRoot,
  withOperationLock,
  writePrivateFileAtomicSync,
} from '@happyvertical/smrt-app-runtime';
import type {
  SnapshotKeyProvider,
  VaultRestoreProvider,
} from '../app/index.js';
import {
  type BackupAccount,
  type BackupPlace,
  type BackupProblem,
  backupCli,
  backupKeyStore,
  changeBackupSettings,
} from './backup-store.js';
import {
  openVault,
  snapshotKeys,
  type VaultService,
  vaultServiceAt,
} from './backup-vault.js';

/** The app-runtime's database file under the data root. */
export const APPLICATION_DATABASE = 'application.sqlite';
export const RESTORE_REQUEST_FILENAME = 'restore-request.json';
const VAULT_DOWNLOAD_FILENAME = 'restore-download.hvsnap';
/** A start that dies in the middle is tried again this often, then given up. */
const MAX_ATTEMPTS = 3;

/** A restore that did not happen, with the reason for the page. */
export class RestoreRefused extends Error {
  constructor(readonly problem: BackupProblem) {
    super(`The restore was refused (${problem})`);
  }
}

/** What a host knows about its own data: which snapshots this app can open. */
export interface CandidateRules {
  /**
   * Throws {@link RestoreRefused} for data this app could not open:
   * `other_kind` for another kind of app, `backup_damaged` for its own data
   * when that is not whole. Asked before anything is replaced. `database` is
   * the candidate's application database, already found whole.
   */
  verify(candidate: string, database: DatabaseSync): void | Promise<void>;
  /** Passed to `restoreLatest`, which checks the app shell's second database. */
  userAppEngine?: NonNullable<
    Parameters<
      typeof import('../app/index.js').restoreLatest
    >[0]['userAppEngine']
  >;
}

/**
 * Whether an application database belongs to the cookbook host. Told by its
 * own table, so it also holds for a backup made before this was asked.
 */
export const isCookbookData = (database: DatabaseSync): boolean =>
  database
    .prepare(
      "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = '_smrt_cookbook_host'",
    )
    .get() !== undefined;

/** What waits for the next start. Holds no secret. */
export interface RestoreRequest {
  v: 1;
  attempts: number;
  /** When the snapshot was made; null: the vault's latest. */
  snapshotAt: string | null;
  /** The person said the computer the snapshot came from is out of use. */
  originRetired: boolean;
  source:
    | {
        kind: 'folder';
        candidate: string;
        /** The backup account this computer carries on with afterwards. */
        adopt?: { account: BackupAccount; folder: string };
      }
    | {
        kind: 'vault';
        accountId: string;
        sequence: number;
        expectHead?: string;
        acceptUnverifiedHead: boolean;
      };
}

const requestPath = (stateRoot: string) =>
  join(stateRoot, RESTORE_REQUEST_FILENAME);

export async function readRestoreRequest(
  stateRoot: string,
): Promise<RestoreRequest | null> {
  const text = await readPrivateFileBounded(requestPath(stateRoot), 16 * 1024);
  if (text === null) return null;
  const value = JSON.parse(text) as RestoreRequest;
  if (value?.v !== 1 || !Number.isInteger(value.attempts))
    throw new Error('not a version 1 restore request');
  return value;
}

export function writeRestoreRequest(
  stateRoot: string,
  request: RestoreRequest,
): void {
  writePrivateFileAtomicSync(
    requestPath(stateRoot),
    `${JSON.stringify(request)}\n`,
  );
}

const vaultDownloadPath = (stateRoot: string) =>
  join(stateRoot, VAULT_DOWNLOAD_FILENAME);

/** Forget a prepared restore and what it fetched. Nothing else is touched. */
export async function discardRestoreRequest(place: BackupPlace): Promise<void> {
  await rm(requestPath(place.stateRoot), { force: true });
  await rm(vaultDownloadPath(place.stateRoot), { force: true });
  // Candidates only: kept previous roots have another name.
  const name = `.${basename(place.dataRoot)}.restore-`;
  const parent = dirname(place.dataRoot);
  for (const entry of await readdir(parent).catch(() => []))
    if (entry.startsWith(name))
      await rm(join(parent, entry), { recursive: true, force: true });
}

/**
 * Check a candidate data root as `restore-latest` does: its databases are
 * whole, it is this kind of app's and the installation in it is usable here. A
 * snapshot of another installation needs `originRetired`, or the app could not
 * start on it.
 */
export async function assertUsableCandidate(
  candidate: string,
  liveRoot: string,
  originRetired: boolean,
  rules: CandidateRules,
): Promise<void> {
  let database: DatabaseSync | undefined;
  try {
    // Never the live file: this copy has no other reader.
    database = new DatabaseSync(join(candidate, APPLICATION_DATABASE));
    const rows = database.prepare('PRAGMA integrity_check').all();
    if (rows.length !== 1 || Object.values(rows[0])[0] !== 'ok')
      throw new Error('integrity');
    await rules.verify(candidate, database);
  } catch (error) {
    throw error instanceof RestoreRefused
      ? error
      : new RestoreRefused('backup_damaged');
  } finally {
    database?.close();
  }
  let restored: ReturnType<typeof inspectDataRootInstallation>;
  try {
    restored = inspectDataRootInstallation(join(candidate, 'secrets'));
  } catch {
    throw new RestoreRefused('backup_damaged');
  }
  if (restored.status !== 'consistent' && restored.status !== 'unrecorded')
    throw new RestoreRefused('backup_damaged');
  if (!originRetired && installationOf(liveRoot) !== restored.installationId)
    throw new RestoreRefused('other_computer');
}

function installationOf(root: string): string | null {
  try {
    return inspectDataRootInstallation(join(root, 'secrets')).installationId;
  } catch {
    return null;
  }
}

/** Open a folder's snapshot into a checked candidate beside the data root. */
export async function openCandidate(
  place: BackupPlace,
  options: {
    source: string;
    accountId: string;
    keys: Pick<SnapshotKeyProvider, 'openingKey'>;
    originRetired: boolean;
    rules: CandidateRules;
  },
): Promise<string> {
  const { decryptSnapshot } = await backupCli();
  const candidate = dataRootSiblingPath(place.dataRoot, 'restore');
  try {
    try {
      await decryptSnapshot({
        source: options.source,
        destination: candidate,
        context: { accountId: options.accountId },
        keys: options.keys,
        expectedKind: 'data-root',
      });
    } catch (error) {
      // A full disk is not a damaged backup.
      if ((error as { code?: unknown }).code === 'ENOSPC') throw error;
      throw new RestoreRefused('backup_damaged');
    }
    await assertUsableCandidate(
      candidate,
      place.dataRoot,
      options.originRetired,
      options.rules,
    );
    return candidate;
  } catch (error) {
    await rm(candidate, { recursive: true, force: true });
    throw error;
  }
}

/** The page's reason for a refusal of `restore-latest` or of the relay. */
export function restoreProblemOf(error: unknown): BackupProblem {
  if (error instanceof RestoreRefused) return error.problem;
  switch ((error as { code?: unknown } | null)?.code) {
    case 'no_snapshot':
      return 'no_backups';
    case 'newer_snapshot_missing':
      return 'newer_missing';
    case 'chain_unverified':
      return 'head_unverified';
    case 'head_mismatch':
      return 'head_mismatch';
    case 'downgrade_refused':
      return 'head_rolled_back';
    case 'chain_forked':
      return 'head_forked';
    case 'candidate_invalid':
      return 'backup_damaged';
    case 'installation_mismatch':
      return 'other_computer';
    case 'credentials_unavailable':
    case 'not_connected':
      return 'sign_in_needed';
    case 'entitlement_required':
    case 'not_included':
    case 'subscription_lapsed':
    case 'retention_expired':
      return 'lapsed';
    case 'must_restore_first':
    case 'lease_lost':
    case 'stale_sequence':
      return 'restore_first';
    case 'lease_held':
    case 'publish_in_progress':
    case 'records_conflict':
      return 'vault_busy';
    case 'unavailable':
    case 'relay_unavailable':
    case 'rate_limited':
      return 'vault_unreachable';
    case 'chain_missing':
    case 'revoked_device':
    case 'rotation_pending':
    case 'generation_too_old':
    case 'account_state_unavailable':
    case 'relay_inconsistent':
    case 'account_superseded':
    case 'account_mismatch':
    case 'wrong_account':
    case 'records_invalid':
    case 'device_revoked':
    case 'unauthorized':
    case 'protocol':
    case 'integrity':
      return 'vault_refused';
    default:
      return 'failed';
  }
}

/** Fetch the vault's latest snapshot now, so the start need not wait for it. */
export async function downloadVaultSnapshot(
  place: BackupPlace,
  vault: VaultRestoreProvider,
  sequence: number,
): Promise<void> {
  const path = vaultDownloadPath(place.stateRoot);
  await rm(path, { force: true });
  await vault.snapshots.download(sequence, path);
}

async function installFolder(
  place: BackupPlace,
  request: RestoreRequest & { source: { kind: 'folder' } },
  operationInstance: string,
  rules: CandidateRules,
): Promise<string | null> {
  const { stateRoot, dataRoot: liveRoot } = place;
  const { candidate } = request.source;
  const swap = (candidateRoot: string) =>
    swapDataRoot({ stateRoot, liveRoot, candidateRoot, keepPrevious: true });
  let previousRoot: string | null = null;
  // Gone after an earlier attempt: that start put it in place and was cut off
  // before it could say so.
  if (existsSync(candidate) || request.attempts === 0) {
    await assertUsableCandidate(
      candidate,
      liveRoot,
      request.originRetired,
      rules,
    );
    ({ previousRoot } = await swap(candidate));
  }
  if (!request.originRetired) return previousRoot;
  try {
    await restoreInstallation({
      ...place,
      operationInstance,
      originRetired: true,
    });
  } catch (error) {
    // The app would refuse to start on it: put the old data back.
    if (previousRoot) {
      const back = dataRootSiblingPath(liveRoot, 'restore');
      renameSync(previousRoot, back);
      const failed = await swap(back);
      if (failed.previousRoot)
        await rm(failed.previousRoot, { recursive: true, force: true });
    }
    throw error;
  }
  return previousRoot;
}

async function installVault(
  place: BackupPlace,
  request: RestoreRequest & { source: { kind: 'vault' } },
  operationInstance: string,
  service: VaultService | undefined,
  rules: CandidateRules,
): Promise<string | null> {
  const { source, originRetired } = request;
  const vault =
    service &&
    (await openVault(place, service, {
      store: backupKeyStore(place),
      quick: true,
    }));
  if (!vault || vault.signer.accountId !== source.accountId)
    throw new RestoreRefused('sign_in_needed');
  const { restoreLatest } = await backupCli();
  const { snapshots } = vault.restore;
  const report = await restoreLatest({
    ...place,
    liveRoot: place.dataRoot,
    operationInstance,
    keys: await snapshotKeys(place, 'vault', vault.lifecycle),
    vault: {
      ...vault.restore,
      snapshots: {
        latest: () => snapshots.latest(),
        open: (sequence) => snapshots.open(sequence),
        // The bytes fetched while the app ran. `restoreLatest` authenticates
        // them like any download, and refuses if another one is the latest.
        download: async (sequence, destination) => {
          if (sequence !== source.sequence)
            throw new RestoreRefused('newer_missing');
          await copyFile(vaultDownloadPath(place.stateRoot), destination);
        },
      },
      // Before the swap: `restoreLatest` alone would leave an app that cannot
      // start if the installation is another one and nobody declared it.
      verifyCandidate: (candidate) =>
        assertUsableCandidate(candidate, place.dataRoot, originRetired, rules),
    },
    // The owner was shown what is replaced; the old data is always kept.
    discardLocal: true,
    replaceInstallation: true,
    originRetired,
    expectHead: source.expectHead,
    acceptUnverifiedHead: source.acceptUnverifiedHead,
    ...(rules.userAppEngine ? { userAppEngine: rules.userAppEngine } : {}),
  });
  return report.previousRoot;
}

/**
 * Before the runtime opens anything: finish or roll back a swap that was cut
 * off, then do the restore the owner prepared. Never rejects: whatever
 * happens, the app opens, and the page shows the result.
 */
export async function settlePendingRestore(
  place: BackupPlace,
  options: {
    rules: CandidateRules;
    service?: VaultService;
    warn?: (line: string) => void;
  },
): Promise<void> {
  const warn = options.warn ?? (() => undefined);
  const { stateRoot } = place;
  const done = async (
    problem: BackupProblem | null,
    previous: string | null,
    adopt?: { account: BackupAccount; folder: string },
  ) => {
    await discardRestoreRequest(place);
    await changeBackupSettings(stateRoot, ({ accounts, target, folder }) => ({
      ...(adopt
        ? {
            accounts: { ...accounts, folder: adopt.account },
            target: target ?? 'folder',
            folder: (target && folder) || adopt.folder,
          }
        : {}),
      restored: { at: new Date().toISOString(), problem, previous },
      ...(problem ? {} : { failure: null }),
    }));
    if (problem) warn(`The restore did not happen (${problem})`);
  };
  let owned = false;
  try {
    const interrupted = dataRootSwapPending(stateRoot);
    let request: RestoreRequest | null = null;
    let unreadable = false;
    try {
      request = await readRestoreRequest(stateRoot);
    } catch {
      unreadable = true;
    }
    if (!interrupted && !request && !unreadable) return;
    // `smrt app start` holds the operation lock for the app it starts, and
    // hands over its instance.
    const managed = process.env.SMRT_OPERATION_INSTANCE;
    const exclusively = <T>(run: (lock: { instance: string }) => Promise<T>) =>
      managed
        ? run({ instance: managed })
        : withOperationLock(stateRoot, 'restore', run);
    await exclusively(async (lock) => {
      const writer = acquireWriterLease(stateRoot, {
        operationInstance: lock.instance,
        dataRootSwapRecovery: true,
      });
      // From here this process owns the restore. The result is saved, and the
      // request and its files removed, while both locks are still held.
      owned = true;
      try {
        let previous: string | null = null;
        try {
          recoverDataRootSwap(stateRoot, place.dataRoot);
          if (!request) {
            removeStaleRestoreSiblings(place.dataRoot);
            if (unreadable) await done('failed', null);
            return;
          }
          if (request.attempts >= MAX_ATTEMPTS)
            throw new RestoreRefused('failed');
          writeRestoreRequest(stateRoot, {
            ...request,
            attempts: request.attempts + 1,
          });
          const { source } = request;
          previous =
            source.kind === 'folder'
              ? await installFolder(
                  place,
                  { ...request, source },
                  lock.instance,
                  options.rules,
                )
              : await installVault(
                  place,
                  { ...request, source },
                  lock.instance,
                  options.service ?? vaultServiceAt(place),
                  options.rules,
                );
        } catch (error) {
          await done(restoreProblemOf(error), null);
          return;
        }
        await done(
          null,
          previous,
          request.source.kind === 'folder' ? request.source.adopt : undefined,
        );
      } finally {
        writer.release();
      }
    });
  } catch {
    // Another instance holds the lock or the writer lease: the restore is
    // its to finish, so the request and its files stay as they are.
    warn(
      owned
        ? 'The restore result could not be saved'
        : 'A restore is waiting; another instance of the app holds the lock',
    );
  }
}
