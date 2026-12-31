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
//
// The start can be cut off at any point. Until the data in place is this
// location's own and usable, the request stays and says how far it got
// (`installed`): a desktop shell lets the host start on a half-restored data
// root only because of that record (`interruptedRestoreOf`).
import { existsSync } from 'node:fs';
import { copyFile, readdir, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  acquireWriterLease,
  clearVaultWriterRecord,
  dataRootSiblingPath,
  dataRootSwapPending,
  fitsWindowsPathLimit,
  inspectDataRootInstallation,
  inspectInstallationCustody,
  isLocationsOwnInstallation,
  keepOwnAccess,
  MAX_RESTORE_REQUEST_BYTES,
  RESTORE_REQUEST_FILENAME,
  readPrivateFileBounded,
  readVaultSyncRecord,
  recoverDataRootSwap,
  removeStaleRestoreSiblings,
  restoreInstallation,
  sameDataRoot,
  setAsideStamp,
  swapDataRoot,
  withOperationLock,
  writePrivateFileAtomicSync,
} from '@happyvertical/smrt-app-runtime';
import type {
  SnapshotKeyProvider,
  VaultRestoreProvider,
} from '../app/index.js';
import { hasLegacyBuilderDatabase } from '../app/legacy-builder-data.js';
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
  /** Verify additional product databases and match their recorded definitions. */
  verifyAdditionalData?(candidate: string): void | Promise<void>;
}

/** Which data the swap put in place, written before the swap is final. */
interface Installed {
  /** Where the replaced data was moved to; null when there was none. */
  previous: string | null;
  /** The installation in the restored data, and the one in the replaced. */
  installationId: string | null;
  replacedId: string | null;
  /** The old data goes back, for this reason. */
  undo?: BackupProblem;
}

/** What waits for the next start. Holds no secret. */
export interface RestoreRequest {
  v: 1;
  /** The data root it is for; a request for another one is not followed. */
  dataRoot: string;
  attempts: number;
  installed?: Installed;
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
  const text = await readPrivateFileBounded(
    requestPath(stateRoot),
    MAX_RESTORE_REQUEST_BYTES,
  );
  if (text === null) return null;
  const value = JSON.parse(text) as RestoreRequest;
  if (
    value?.v !== 1 ||
    !Number.isInteger(value.attempts) ||
    typeof value.dataRoot !== 'string'
  )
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
  place: Pick<BackupPlace, 'dataRoot' | 'stateRoot'>,
  originRetired: boolean,
  rules: CandidateRules,
  platformName: NodeJS.Platform = process.platform,
): Promise<void> {
  await verifyCandidateRoot(
    candidate,
    place,
    originRetired,
    rules,
    platformName,
  );
  await verifyAdditionalCandidateData(candidate, rules);
}

async function verifyAdditionalCandidateData(
  candidate: string,
  rules: CandidateRules,
): Promise<void> {
  try {
    if (hasLegacyBuilderDatabase(candidate) && !rules.verifyAdditionalData)
      throw new RestoreRefused('backup_damaged');
    await rules.verifyAdditionalData?.(candidate);
  } catch (error) {
    throw error instanceof RestoreRefused
      ? error
      : new RestoreRefused('backup_damaged');
  }
}

async function verifyCandidateRoot(
  candidate: string,
  {
    dataRoot: liveRoot,
    stateRoot,
  }: Pick<BackupPlace, 'dataRoot' | 'stateRoot'>,
  originRetired: boolean,
  rules: CandidateRules,
  platformName: NodeJS.Platform = process.platform,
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
  const here = installationOf(liveRoot);
  // The same installation too, once another computer has taken it over.
  if (
    !originRetired &&
    (here !== restored.installationId ||
      !isLocationsOwnInstallation(join(candidate, 'secrets'), stateRoot))
  )
    throw new RestoreRefused('other_computer');
  // Without a record of its own, another installation's data can never be
  // taken into custody here.
  if (
    restored.status === 'unrecorded' &&
    here !== null &&
    here !== restored.installationId
  )
    throw new RestoreRefused('backup_damaged');
  if (!(await fitsHere(candidate, liveRoot, platformName)))
    throw new RestoreRefused('path_too_long');
}

/**
 * Whether every file still fits below the data root. A backup from a computer
 * with a shorter user name can hold paths that are too long on this one.
 */
async function fitsHere(
  candidate: string,
  liveRoot: string,
  platformName: NodeJS.Platform,
): Promise<boolean> {
  if (platformName !== 'win32') return true;
  const entries = await readdir(candidate, {
    recursive: true,
    withFileTypes: true,
  });
  const longest = entries.reduce(
    (most, { parentPath, name }) =>
      Math.max(most, join(parentPath, name).length - candidate.length - 1),
    0,
  );
  return fitsWindowsPathLimit(liveRoot, longest);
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
      place,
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

/** Everything one start needs to carry out the request. */
interface Carrying {
  place: BackupPlace;
  operationInstance: string;
  rules: CandidateRules;
  service: VaultService | undefined;
  /** The request as it is on disk. */
  request: RestoreRequest;
}

/**
 * The data in place is not usable yet and could not be put right: the request
 * stays, so that the next start, which the desktop shell then allows, goes on.
 */
class RestoreUnsettled extends Error {}

function keep(work: Carrying, change: Partial<RestoreRequest>): void {
  work.request = { ...work.request, ...change };
  writeRestoreRequest(work.place.stateRoot, work.request);
}

/** Recorded before the swap is final, so a cut-off start is told apart. */
const noteInstalled =
  (work: Carrying) =>
  (liveRoot: string, previous: string | null): void =>
    keep(work, {
      installed: {
        previous,
        installationId: installationOf(liveRoot),
        replacedId: previous && installationOf(previous),
      },
    });

/**
 * Take custody of the data in place, if this location does not have it. Only
 * of the installation this restore put there: anything else is not its to
 * declare.
 */
async function takeCustody(
  work: Carrying,
  installationId: string | null,
): Promise<void> {
  const { appId, dataDirectory, sourceRoot, dataRoot } = work.place;
  const location = { appId, dataDirectory, sourceRoot };
  try {
    if (installationId === null || installationOf(dataRoot) !== installationId)
      throw new Error('another installation is in place');
    const { status } = await inspectInstallationCustody(location);
    if (status === 'in-custody' || status === 'unrecorded') return;
    // Agreed when the restore was prepared; an older backup of this very
    // installation needs no agreement.
    await restoreInstallation({
      ...location,
      operationInstance: work.operationInstance,
      originRetired: true,
    });
  } catch (error) {
    throw new RestoreUnsettled('custody', { cause: error });
  }
}

/**
 * Put the replaced data back. The restored copy goes, anything else is kept.
 * `served`: an earlier start put the restored data in place, so the app may
 * have run on it since. Then the access of now goes back with the old data,
 * and what was restored is kept: it may hold what was written meanwhile.
 */
async function putBack(
  work: Carrying,
  problem: BackupProblem,
  served: boolean,
): Promise<void> {
  const { stateRoot, dataRoot: liveRoot } = work.place;
  const { installed } = work.request;
  if (!installed) return;
  const { previous } = installed;
  if (previous === null) throw new RestoreUnsettled('nothing to put back');
  try {
    keep(work, { installed: { ...installed, undo: problem } });
    // Gone: an earlier start already put it back.
    if (existsSync(previous)) {
      // A phone, a token or a session may have been revoked since.
      // No live root any more: nothing of now to keep, so none goes back.
      if (served) await keepOwnAccess(previous, liveRoot);
      await swapDataRoot({
        stateRoot,
        liveRoot,
        candidateRoot: previous,
        // Only the restored copy is disposable, and only untouched.
        keepPrevious:
          served || installationOf(liveRoot) !== installed.installationId,
      });
      await rm(setAsideStamp(previous), { force: true });
    }
  } catch (error) {
    throw new RestoreUnsettled('put back', { cause: error });
  }
  await takeCustody(work, installed.replacedId);
  keep(work, { installed: undefined });
}

/** Whether the restored data and its place in the vault are both recorded. */
function vaultPositionKept({ place, request }: Carrying): boolean {
  if (request.source.kind !== 'vault') return false;
  let sync: ReturnType<typeof readVaultSyncRecord>;
  try {
    sync = readVaultSyncRecord(place.stateRoot);
  } catch {
    return false;
  }
  return (
    sync?.accountId === request.source.accountId &&
    sync.baseSequence === request.source.sequence &&
    !sync.localWritesPending
  );
}

async function installFolder(work: Carrying, candidate: string): Promise<void> {
  const { place, request, rules } = work;
  const { stateRoot, dataRoot: liveRoot } = place;
  await assertUsableCandidate(candidate, place, request.originRetired, rules);
  // Now and not when it was prepared: a phone, a token or a session may be
  // revoked in between.
  await keepOwnAccess(candidate, liveRoot);
  await swapDataRoot({
    stateRoot,
    liveRoot,
    candidateRoot: candidate,
    keepPrevious: true,
    // Cut off in the middle, the next start still has it.
    keepCandidate: true,
    beforeCommit: noteInstalled(work),
  });
}

async function installVault(
  work: Carrying,
  source: RestoreRequest['source'] & { kind: 'vault' },
): Promise<void> {
  const { place, request, rules, service, operationInstance } = work;
  const { originRetired } = request;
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
  await restoreLatest({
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
        verifyCandidateRoot(candidate, place, originRetired, rules),
      ...(rules.verifyAdditionalData
        ? {
            verifyAdditionalData: (candidate: string) =>
              verifyAdditionalCandidateData(candidate, rules),
          }
        : {}),
    },
    beforeCommit: noteInstalled(work),
    // The owner was shown what is replaced; the old data is always kept.
    discardLocal: true,
    replaceInstallation: true,
    // Custody is taken here, where a failure is not swallowed.
    originRetired: false,
    expectHead: source.expectHead,
    acceptUnverifiedHead: source.acceptUnverifiedHead,
  });
}

/**
 * Do the restore, or what an earlier start left of it. Returns where the
 * replaced data is kept. Whatever it throws, the old data is in place and
 * usable, except for {@link RestoreUnsettled}.
 */
async function carryOut(work: Carrying): Promise<string | null> {
  const { place, request } = work;
  const { source } = request;
  // Rolled back since: the swap it speaks of never became final.
  const { installed } = request;
  // Put in place by an earlier start: the app may have run on it since.
  let served = installed !== undefined;
  if (installed?.undo) {
    await putBack(work, installed.undo, served);
    throw new RestoreRefused(installed.undo);
  }
  if (
    installed &&
    (!existsSync(place.dataRoot) ||
      (installed.previous !== null && !existsSync(installed.previous)))
  )
    keep(work, { installed: undefined });
  try {
    if (work.request.installed) {
      // A vault restore whose place in the history was not recorded yet would
      // be refused by the next backup: start it over from the old data.
      if (source.kind === 'vault' && !vaultPositionKept(work))
        await putBack(work, 'failed', served);
    }
    // What is installed from here on is installed by this start.
    if (!work.request.installed) served = false;
    if (!work.request.installed) {
      if (request.attempts >= MAX_ATTEMPTS) throw new RestoreRefused('failed');
      keep(work, { attempts: request.attempts + 1 });
      if (source.kind === 'folder') await installFolder(work, source.candidate);
      else await installVault(work, source);
    }
  } catch (error) {
    // Data that is in place and in the vault's history stays: putting the old
    // data back there would publish it as the newest.
    if (error instanceof RestoreUnsettled) throw error;
    if (!work.request.installed) throw error;
    if (!vaultPositionKept(work)) {
      await putBack(work, restoreProblemOf(error), served);
      throw error;
    }
  }
  const done = work.request.installed;
  // The vault's latest was already here.
  if (!done) return null;
  if (source.kind === 'vault') clearVaultWriterRecord(place.stateRoot);
  try {
    await takeCustody(work, done.installationId);
  } catch (error) {
    if (source.kind === 'vault' || done.previous === null) throw error;
    await putBack(work, 'failed', served);
    throw new RestoreRefused('failed');
  }
  return done.previous;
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
    // First, so that a start cut off here only says it again.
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
    await discardRestoreRequest(place);
    if (problem) warn(`The restore did not happen (${problem})`);
  };
  let owned = false;
  try {
    const interrupted = dataRootSwapPending(stateRoot);
    let request: RestoreRequest | null = null;
    let unreadable = false;
    try {
      request = await readRestoreRequest(stateRoot);
      if (request && !sameDataRoot(request.dataRoot, place.dataRoot)) {
        request = null;
        unreadable = true;
      }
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
          previous = await carryOut({
            place,
            operationInstance: lock.instance,
            rules: options.rules,
            service: options.service ?? vaultServiceAt(place),
            request,
          });
        } catch (error) {
          // The request stays for the next start: see `RestoreUnsettled`. So
          // does one next to a swap that cannot be settled.
          if (
            error instanceof RestoreUnsettled ||
            dataRootSwapPending(stateRoot)
          )
            throw error;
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
