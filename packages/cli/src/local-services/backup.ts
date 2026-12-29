// Backup and restore (#6445): the owner backs this computer's data up to a
// folder or, where the product offers it, to the vault; it then runs by itself.
// `@happyvertical/smrt-cli/app` owns the snapshot format, the targets and every
// restore refusal; this module owns the owner's choice, the schedule, the
// recovery code step and what the page, the routes and the MCP tools share.
// Local profile only.
//
// The recovery code is a credential. It is returned once, by `createCode`, to
// the owner's page only, and is never logged, stored or given to a tool.
import { join, resolve } from 'node:path';
import {
  dataRootSiblingPath,
  readVaultSyncRecord,
  removeStaleRestoreSiblings,
  requireVaultRestore,
  resolveLocalRuntimePaths,
  switchVaultAccount,
  type VaultWriterStatus,
  vaultChainStatus,
  withOperationLock,
} from '@happyvertical/smrt-app-runtime';
import type { ServiceAccountClient } from '@happyvertical/smrt-app-runtime/service-account';
import type {
  VaultKeyLifecycle,
  VaultKeyStore,
} from '@happyvertical/smrt-app-runtime/vault-key-lifecycle';
import type {
  BackupRefusalCode,
  BackupState,
  FoundBackups,
  ServiceAccountView,
} from '@happyvertical/smrt-types';
import { registerPermissionDefinitions } from '@happyvertical/smrt-users';
import type { SnapshotKeyProvider } from '../app/index.js';
import {
  type CandidateRules,
  discardRestoreRequest,
  downloadVaultSnapshot,
  openCandidate,
  type RestoreRequest,
  readRestoreRequest,
  restoreProblemOf,
  writeRestoreRequest,
} from './backup-restore.js';
import {
  accountKeyStore,
  accountRecords,
  type BackupAccount,
  type BackupPlace,
  type BackupProblem,
  type BackupSchedule,
  type BackupSet,
  type BackupTargetId,
  backupCli,
  backupContext,
  backupKeyStore,
  changeBackupSettings,
  configureTarget,
  decodeRecord,
  findBackupSets,
  isFolder,
  isSchedule,
  makeFolder,
  memoryKeyStore,
  newDeviceId,
  newRecoveryCode,
  openAccount,
  readBackupSettings,
  readRecoveryCode,
  type SavedBackup,
  setDirname,
  writeSetRecords,
} from './backup-store.js';
import {
  accountLifecycle,
  type OpenVault,
  openVault,
  registeredEntitlements,
  snapshotKeys,
  VAULT_TARGET,
  type VaultService,
  vaultServiceAt,
} from './backup-vault.js';
import { BACKUP_VAULT_FEATURE } from './feature-grants.js';
import {
  isNotOffered,
  type LocalServiceCaller,
  type LocalServiceOwner,
  LocalServiceRefusal,
  mayUseServiceTools,
  serviceJson,
} from './refusal.js';
import {
  closeServiceAccount,
  localServiceAccount,
  serviceAccountChanged,
} from './service-account.js';
import type { VaultAccountRecords } from './vault-backup-host.js';
import {
  followChosenVault,
  leaveVault,
  stopFollowing,
  vaultStatusNow,
} from './vault-follow.js';

export const BACKUP_PERMISSION = 'backup.customize';
const FOLDER_TARGET = 'app-folder';
const DAY = 24 * 60 * 60_000;
const INTERVALS = { daily: DAY, weekly: 7 * DAY };
/** How often the schedule looks at the clock: also how soon after sleep. */
const TICK_MS = 60_000;
const FIRST_RETRY_MS = 5 * 60_000;
const LONGEST_RETRY_MS = 6 * 60 * 60_000;

/** Call before the runtime starts: it seeds the owner's permissions then. */
export function registerBackupPermissions(): void {
  registerPermissionDefinitions([
    {
      slug: BACKUP_PERMISSION,
      category: 'backup',
      name: 'Change backup',
      description:
        'Choose where and when this computer is backed up, back up now and restore',
    },
  ]);
}

export type { BackupRefusalCode, BackupState, FoundBackups };

const REFUSALS: Record<BackupRefusalCode, [number, string]> = {
  invalid: [400, 'The request is not valid.'],
  busy: [409, 'A backup or a restore is running. Try again when it is done.'],
  no_target: [409, 'Choose where to back up first.'],
  path_too_long: [
    409,
    'This backup holds file names that are too long for this computer.',
  ],
  vault_not_offered: [409, 'The vault is not available for this app.'],
  code_not_kept: [409, 'The owner must create and confirm the recovery code.'],
  joined_elsewhere: [
    409,
    'Another computer set the vault up first. Enter its recovery code.',
  ],
  connect_code: [400, 'The service did not accept this code.'],
  service_unreachable: [503, 'The service did not answer.'],
  code_exists: [409, 'The recovery code was already created and confirmed.'],
  code_needed: [409, 'These backups need their recovery code.'],
  code_wrong: [400, 'This recovery code does not open the backups.'],
  not_saved: [500, 'The backup settings could not be saved.'],
  settings_damaged: [409, 'The backup settings cannot be read.'],
  folder_unusable: [400, 'This folder cannot be used for backups.'],
  sign_in_needed: [409, 'Nobody is signed in to the vault account.'],
  lapsed: [402, 'The plan no longer includes the vault.'],
  restore_first: [409, 'This computer must restore from the vault first.'],
  vault_busy: [409, 'Another device is using the vault. Try again shortly.'],
  vault_unreachable: [503, 'The vault did not answer.'],
  vault_refused: [502, 'The vault’s answer cannot be trusted.'],
  backup_damaged: [409, 'This backup is damaged or incomplete.'],
  no_backups: [404, 'No backup of this app was found.'],
  other_computer: [
    409,
    'This backup is from another computer. Say that it is no longer used (originRetired).',
  ],
  other_kind: [
    409,
    'This backup was made by another kind of app and cannot be opened here. Nothing was changed.',
  ],
  newer_missing: [
    409,
    'A newer backup existed and is missing. Compare the fingerprint, or accept the older one (acceptUnverifiedHead).',
  ],
  head_unverified: [
    409,
    'The backup cannot be proven to follow this computer’s. Compare the fingerprint, or accept it (acceptUnverifiedHead).',
  ],
  head_mismatch: [409, 'The vault’s latest backup has another fingerprint.'],
  head_rolled_back: [
    409,
    'The vault offers an older backup than this computer has seen.',
  ],
  head_forked: [409, 'The vault offers a different history.'],
  failed: [500, 'It did not work. Try again.'],
};

/** A refusal with a code the page translates; the text is for API clients. */
export class BackupRefusal extends LocalServiceRefusal {
  constructor(readonly code: BackupRefusalCode) {
    super(...REFUSALS[code]);
  }
}

export interface BackupChanges {
  target?: BackupTargetId | null;
  folder?: string;
  schedule?: BackupSchedule;
}

function only(body: Record<string, unknown>, allowed: string[]): void {
  if (Object.keys(body).some((key) => !allowed.includes(key)))
    throw new BackupRefusal('invalid');
}

/** The owner's choices and nothing else, or a 400. */
export function parseBackupChanges(
  body: Record<string, unknown>,
): BackupChanges {
  only(body, ['target', 'folder', 'schedule']);
  const { target, folder, schedule } = body;
  if (
    Object.keys(body).length === 0 ||
    ![undefined, null, 'folder', 'vault'].includes(target as string) ||
    !(folder === undefined || typeof folder === 'string') ||
    !(schedule === undefined || isSchedule(schedule))
  )
    throw new BackupRefusal('invalid');
  return body as BackupChanges;
}

/** The one-time code, or undefined to go on without one. */
export function parseConnect(
  body: Record<string, unknown>,
): string | undefined {
  only(body, ['code']);
  if (!['undefined', 'string'].includes(typeof body.code))
    throw new BackupRefusal('invalid');
  return body.code as string | undefined;
}

export interface RestoreChoice {
  source: BackupTargetId;
  /** Folder: where the backups are, one of its sets and one snapshot of it. */
  folder?: string;
  set?: string;
  snapshot?: string;
  /** Needed when this computer does not hold the backups' key. */
  code?: string;
  originRetired?: boolean;
  expectHead?: string;
  acceptUnverifiedHead?: boolean;
}

export function parseRestoreChoice(
  body: Record<string, unknown>,
): RestoreChoice {
  const texts = ['folder', 'set', 'snapshot', 'code', 'expectHead'];
  const flags = ['originRetired', 'acceptUnverifiedHead'];
  only(body, ['source', ...texts, ...flags]);
  if (
    !(body.source === 'folder' || body.source === 'vault') ||
    texts.some((k) => !['undefined', 'string'].includes(typeof body[k])) ||
    flags.some((k) => !['undefined', 'boolean'].includes(typeof body[k])) ||
    (body.source === 'folder' && !body.folder)
  )
    throw new BackupRefusal('invalid');
  return body as unknown as RestoreChoice;
}

/** What the Connect step asks of the client. */
export type ServiceAccount = Pick<
  ServiceAccountClient,
  | 'disconnect'
  | 'enrol'
  | 'refresh'
  | 'resumeEnrolment'
  | 'signer'
  | 'start'
  | 'status'
>;

export interface BackupServiceOptions {
  place: BackupPlace;
  /**
   * The product's relay and account; none: the vault is never mentioned. A
   * function is asked on every use, for an account that is connected later.
   */
  vault?: VaultService | (() => VaultService | undefined);
  /** The product's hosted service; none: it is never mentioned. */
  account?: () => ServiceAccount | undefined;
  /** The installation's tenant, for a backup that nobody asked for. */
  tenantId?: () => Promise<string | null>;
  /** Whether the plan includes the vault; undefined: the last answer stands. */
  granted?: (tenantId: string) => Promise<boolean | undefined>;
  writerStatus?: () => Promise<VaultWriterStatus>;
  /** Take the writer lease of a vault that was just chosen. Never rejects. */
  follow?: () => Promise<void>;
  /** The vault is not the target (any more): nothing it said counts. */
  leave?: () => Promise<void>;
  /** End this process so that its supervisor starts it again; absent: the
   * person closes and opens the app. */
  restart?: () => void;
  store?: VaultKeyStore;
  warn?: (line: string) => void;
  now?: () => number;
  /** Copy the running app's data root to a new directory, all of one moment. */
  copy: (root: string, destination: string) => Promise<void>;
  /** Which snapshots this app can open. */
  rules: CandidateRules;
}

export interface BackupService {
  /** Look at the clock now and every minute. Never rejects. */
  start(): void;
  /** One look at the clock; resolves when what it started is done. */
  tick(): Promise<void>;
  state(tenantId: string): Promise<BackupState>;
  update(tenantId: string, changes: BackupChanges): Promise<BackupState>;
  /** Start a backup and answer at once: `running` says when it is done. */
  run(tenantId: string): Promise<BackupState>;
  /** A new recovery code, shown once. A secret: see the module comment. */
  createCode(tenantId: string): Promise<{ code: string }>;
  /** The typed code proves that it was kept; the first backup then starts. */
  confirmCode(tenantId: string, typed: unknown): Promise<BackupState>;
  look(folder: string): Promise<FoundBackups>;
  /**
   * Connect this computer to the hosted service with a one-time code. Without
   * one: finish a try that was cut off, or ask about the plan again.
   */
  connect(tenantId: string, code?: string): Promise<BackupState>;
  /** Forget the service here. Its backups and the plan stay there. */
  disconnect(tenantId: string): Promise<BackupState>;
  prepareRestore(tenantId: string, choice: RestoreChoice): Promise<BackupState>;
  cancelRestore(tenantId: string): Promise<BackupState>;
  /** Resolves when nothing is running any more. Starts nothing new. */
  close(): Promise<void>;
}

/**
 * When the next backup is due, or null when none is scheduled. `owed`: a key
 * change still owes the vault one, whatever the schedule says.
 */
export function nextRun(
  saved: SavedBackup,
  now: number,
  owed = false,
): number | null {
  const { target, schedule, last, failure } = saved;
  if (!target || !saved.accounts[target]?.confirmed) return null;
  if (schedule === 'off' && !owed) return null;
  // Never backed up here: now.
  const since = failure ?? (last?.target === target && !owed ? last : null);
  const at = since ? Date.parse(since.at) : Number.NaN;
  // A date to come means the clock was set back: it says nothing, so now.
  if (!(at <= now)) return now;
  return (
    at +
    (failure
      ? Math.min(
          FIRST_RETRY_MS * 2 ** Math.min(failure.count - 1, 16),
          LONGEST_RETRY_MS,
        )
      : INTERVALS[schedule === 'weekly' ? 'weekly' : 'daily'])
  );
}

export function createBackupService(
  options: BackupServiceOptions,
): BackupService {
  const { place } = options;
  const vault = () =>
    typeof options.vault === 'function' ? options.vault() : options.vault;
  const { stateRoot } = place;
  const store = options.store ?? backupKeyStore(place);
  const warn = options.warn ?? (() => undefined);
  const now = options.now ?? Date.now;
  const iso = () => new Date(now()).toISOString();
  let work: Promise<unknown> | null = null;
  let running = false;
  let closed = false;
  let timer: ReturnType<typeof setInterval> | undefined;

  const read = () => readBackupSettings(stateRoot);
  async function save(
    change: Parameters<typeof changeBackupSettings>[1],
    replace = false,
  ): Promise<void> {
    try {
      await changeBackupSettings(stateRoot, change, replace);
    } catch {
      warn('Backup settings were not saved');
      throw new BackupRefusal('not_saved');
    }
  }

  /** One thing at a time; a second one is told, never queued behind it. */
  async function alone<T>(step: () => Promise<T>): Promise<T> {
    if (work || closed) throw new BackupRefusal('busy');
    const result = step();
    work = result
      .catch(() => undefined)
      .finally(() => {
        work = null;
      });
    return result;
  }

  async function refreshGrant(tenantId: string): Promise<boolean> {
    const { saved, damaged } = await read();
    if (!vault()) return false;
    const granted = await options.granted?.(tenantId).catch(() => undefined);
    if (granted === undefined || granted === saved.vaultGranted || damaged)
      return granted ?? saved.vaultGranted;
    await save(() => ({ vaultGranted: granted })).catch(() => undefined);
    return granted;
  }

  const due = async (saved: SavedBackup) =>
    nextRun(
      saved,
      now(),
      saved.target === 'vault' &&
        (await (await backupCli()).readVaultBackupOwed(stateRoot)) !== null,
    );

  let tenant = '';
  const vaultNow = async (): Promise<OpenVault> => {
    const tenantId =
      tenant || (await options.tenantId?.().catch(() => null)) || '';
    const service = vault();
    const open =
      service && (await openVault(place, service, { store, tenantId }));
    if (!open)
      throw new BackupRefusal(service ? 'sign_in_needed' : 'vault_not_offered');
    return open;
  };

  // ---------- backing up

  async function backUpFolder(
    saved: SavedBackup,
    account: BackupAccount,
    copy: string,
  ): Promise<Record<string, unknown>> {
    // Not made here: a drive that is not connected must not become a folder.
    if (!saved.folder || !(await isFolder(saved.folder)))
      throw new BackupRefusal('folder_unusable');
    const cli = await backupCli();
    const directory = join(saved.folder, setDirname(account.accountId));
    const context = await backupContext(place);
    const lifecycle = accountLifecycle(store, 'folder', account.accountId);
    const target = new cli.FileBackupTarget({ name: FOLDER_TARGET, directory });
    await target.preflight();
    await configureTarget(context, stateRoot, FOLDER_TARGET, {
      kind: 'file',
      path: directory,
    });
    // Before the snapshot: one without its records could not be opened.
    writeSetRecords(
      directory,
      place.appId,
      account.accountId,
      await accountRecords(lifecycle),
    );
    const [newest] = await target.list();
    return withOperationLock(stateRoot, 'backup', async () =>
      cli.backupToTarget(context, {
        targetName: FOLDER_TARGET,
        dataRoot: copy,
        snapshotKeys: await snapshotKeys(
          place,
          'folder',
          lifecycle,
          newest?.sequence,
        ),
      }),
    );
  }

  async function backUpVault(
    account: BackupAccount,
    copy: () => Promise<string>,
  ): Promise<Record<string, unknown>> {
    const open = await vaultNow();
    if (open.signer.accountId !== account.accountId)
      throw new BackupRefusal('sign_in_needed');
    const cli = await backupCli();
    await configureTarget(open.context, stateRoot, VAULT_TARGET, {
      kind: 'vault',
      url: (vault() as VaultService).url,
    });
    const publish = async () => {
      const dataRoot = await copy();
      return withOperationLock(stateRoot, 'backup', async () =>
        cli.backupToTarget(open.context, {
          targetName: VAULT_TARGET,
          dataRoot,
          snapshotKeys: await vaultKeys(open),
        }),
      );
    };
    // A key change that was cut off still owes a publish and a backup.
    let report: Record<string, unknown> | undefined;
    let failure: unknown;
    const owed = await cli.resumeOwedVaultBackup({
      stateRoot,
      publish: async () =>
        (vault() as VaultService).host.publishRecords(
          account.accountId,
          await accountRecords(open.lifecycle),
        ),
      backup: async () => {
        try {
          report = await publish();
        } catch (error) {
          failure = error;
          throw error;
        }
      },
    });
    if (owed === 'failed')
      throw failure ?? new BackupRefusal('vault_unreachable');
    return report ?? publish();
  }

  function vaultKeys(open: OpenVault): Promise<SnapshotKeyProvider> {
    const sync = readVaultSyncRecord(stateRoot);
    return snapshotKeys(
      place,
      'vault',
      open.lifecycle,
      BigInt(sync?.highestSeenSequence ?? 0),
    );
  }

  /** One backup. The result is saved; it never rejects. */
  async function backUp(): Promise<void> {
    running = true;
    let made: string | undefined;
    try {
      const { saved, damaged } = await read();
      if (damaged) return;
      const { target } = saved;
      if (!target) return;
      const account = saved.accounts[target];
      if (!account?.confirmed) return;
      const copy = async () => {
        // Named like a restore candidate, so a start sweeps one left behind.
        made = dataRootSiblingPath(place.dataRoot, 'restore');
        await options.copy(place.dataRoot, made);
        return made;
      };
      try {
        const report =
          target === 'vault'
            ? await backUpVault(account, copy)
            : await backUpFolder(saved, account, await copy());
        const { byteSize } = report.object as { byteSize: number };
        await save(() => ({
          last: { at: iso(), byteSize, target },
          failure: null,
        }));
      } catch (error) {
        const problem =
          error instanceof BackupRefusal
            ? (error.code as BackupProblem)
            : target === 'folder' && isFolderFault(error)
              ? 'folder_unusable'
              : restoreProblemOf(error);
        // The cause's code, which names no path: it tells a full disk from a
        // refused write.
        const cause = (error as { code?: unknown } | null)?.code;
        warn(
          `The backup did not run (${problem}${
            typeof cause === 'string' && cause !== problem ? `: ${cause}` : ''
          })`,
        );
        await save(({ failure }) => ({
          failure: { at: iso(), problem, count: (failure?.count ?? 0) + 1 },
        }));
      }
    } catch {
      // Not saved, and said so: the next look at the clock tries again.
    } finally {
      const { rm } = await import('node:fs/promises');
      if (made)
        await rm(made, { recursive: true, force: true }).catch(() => undefined);
      running = false;
    }
  }

  // ---------- the recovery code

  /** The account whose records the vault already has, or undefined. */
  async function joining(open: OpenVault) {
    return (vault() as VaultService).host.readRecords(open.signer.accountId);
  }

  async function codeState(saved: SavedBackup): Promise<BackupState['code']> {
    const { target } = saved;
    if (!target) return null;
    const account = saved.accounts[target];
    if (target === 'folder') return account?.confirmed ? 'kept' : 'create';
    if (account?.confirmed) return 'kept';
    // Not answered: the page says why the vault does not work.
    const known = await vaultNow()
      .then(joining)
      .catch(() => undefined);
    return known ? 'enter' : 'create';
  }

  /**
   * The device's place in an account that has data. `follows`: this computer
   * backs up to it, so it must restore before writing; one that only restores
   * from it stays writable.
   */
  async function joinVault(
    typed: string,
    follows: boolean,
  ): Promise<BackupAccount | false> {
    const open = await vaultNow();
    const { accountId, deviceId } = open.signer;
    for (let left = JOIN_ATTEMPTS; ; left -= 1) {
      const records = await joining(open);
      if (!records) throw new BackupRefusal('no_backups');
      const lifecycle = await takePlace(open, records, typed);
      if (!lifecycle) return false;
      try {
        await (vault() as VaultService).host.publishRecords(
          accountId,
          await accountRecords(lifecycle),
        );
        break;
      } catch (error) {
        // Another computer joined in between: join what it published.
        if (!isRecordsConflict(error) || left <= 1) throw error;
      }
    }
    await switchTo(open, typed, follows);
    const { snapshot } = await open.restore.snapshots.latest();
    if (
      follows &&
      snapshot &&
      vaultChainStatus(stateRoot).state === 'unfollowed'
    )
      requireVaultRestore(stateRoot, accountId);
    return { accountId, deviceId, confirmed: true };
  }

  /**
   * This computer's keys in an account as the service holds it. Only for one
   * that did not confirm a code yet, so nothing was sealed here.
   */
  async function takePlace(
    open: OpenVault,
    records: VaultAccountRecords,
    typed: string,
  ): Promise<VaultKeyLifecycle | false> {
    const { lifecycle, signer } = open;
    const held = await lifecycle.status();
    if (held) {
      const own = held.devices.find((one) => one.deviceId === held.deviceId);
      const known = records.head.devices.some(
        (one) =>
          one.deviceId === own?.deviceId && one.publicKey === own.publicKey,
      );
      if (known) {
        // An earlier try that was cut off after it was published.
        await lifecycle.acceptAccountHead(
          records.head,
          decodeRecord(records.authorityRecord),
        );
        return (await opens(lifecycle, typed)) && lifecycle;
      }
    }
    const { accountId, deviceId } = signer;
    const items = accountKeyStore(store, 'vault', accountId);
    // A place, or a whole account, that lost to what was published: nobody
    // else ever saw it, and it cannot be published over the other any more.
    if (held) for (const name of UNCONFIRMED_ITEMS) await items.delete(name);
    return openAccount(items, { accountId, deviceId }, records, typed);
  }

  /** Leave the history of another account behind, if this computer has one. */
  async function switchTo(
    { lifecycle, restore, signer }: OpenVault,
    recoverySecret: string,
    backsUp: boolean,
  ): Promise<void> {
    const from = readVaultSyncRecord(stateRoot)?.accountId;
    if (!from || from === signer.accountId) return;
    await withOperationLock(stateRoot, 'backup', ({ instance }) =>
      switchVaultAccount({
        stateRoot,
        lifecycle,
        from,
        to: signer.accountId,
        lease: restore.lease,
        role: 'joined',
        recoverySecret,
        backsUp,
        operationInstance: instance,
      }),
    );
  }

  async function opens(lifecycle: VaultKeyLifecycle, code: string) {
    const check = await lifecycle.checkRecoverySecret(code);
    return check.authority && check.currentKey !== false;
  }

  // ---------- restoring

  async function snapshotsOf(set: BackupSet) {
    const { FileBackupTarget } = await backupCli();
    return new FileBackupTarget({
      name: FOLDER_TARGET,
      directory: set.directory,
    }).list();
  }

  async function sets(folder: string): Promise<BackupSet[]> {
    const path = absolute(folder);
    if (!path || !(await isFolder(path)))
      throw new BackupRefusal('folder_unusable');
    const found = await findBackupSets(path, place.appId).catch(() => []);
    if (found.length === 0) throw new BackupRefusal('no_backups');
    return found;
  }

  /** This computer's keys for a set, if it holds them. */
  async function heldKeys(set: BackupSet) {
    const lifecycle = accountLifecycle(store, 'folder', set.accountId);
    const status = await lifecycle.status().catch(() => null);
    return status?.accountId === set.accountId ? lifecycle : null;
  }

  async function prepareFolder(choice: RestoreChoice): Promise<RestoreRequest> {
    const found = await sets(choice.folder as string);
    const set = choice.set
      ? found.find(({ id }) => id === choice.set)
      : found[0];
    const snapshots = set ? await snapshotsOf(set) : [];
    const snapshot = choice.snapshot
      ? snapshots.find(({ id }) => id === choice.snapshot)
      : snapshots[0];
    if (!set || !snapshot) throw new BackupRefusal('no_backups');
    let lifecycle = await heldKeys(set);
    if (!lifecycle || choice.code !== undefined) {
      const code = readRecoveryCode(choice.code);
      if (choice.code === undefined) throw new BackupRefusal('code_needed');
      if (!code) throw new BackupRefusal('code_wrong');
      const account = {
        accountId: set.accountId,
        deviceId: newDeviceId(),
      };
      const opened = await openAccount(
        memoryKeyStore(),
        account,
        set.records,
        code,
      );
      if (!opened) throw new BackupRefusal('code_wrong');
      // Kept for the next try, and for the backups that follow a restore.
      if (!lifecycle)
        await openAccount(
          accountKeyStore(store, 'folder', set.accountId),
          account,
          set.records,
          code,
        );
      lifecycle ??= opened;
    }
    const { createLifecycleSnapshotKeys } = await backupCli();
    const candidate = await openCandidate(place, {
      source: join(set.directory, snapshot.id),
      accountId: set.accountId,
      keys: createLifecycleSnapshotKeys({
        lifecycle,
        nextSequence: () => {
          throw new Error('a restore seals nothing');
        },
      }),
      originRetired: choice.originRetired === true,
      rules: options.rules,
    });
    // Without a backup account of its own, this computer carries on with the
    // restored one: same folder, same code. Only once the restore is in place:
    // other data must not follow this set's own.
    const { saved } = await read();
    const held = await accountLifecycle(
      store,
      'folder',
      set.accountId,
    ).status();
    const chosen = absolute(choice.folder as string) as string;
    const adopt =
      held && !saved.accounts.folder?.confirmed
        ? {
            account: {
              accountId: set.accountId,
              deviceId: held.deviceId,
              confirmed: true,
            },
            // The folder that holds the set, also when the set was named.
            folder: chosen === set.directory ? resolve(chosen, '..') : chosen,
          }
        : undefined;
    return {
      v: 1,
      dataRoot: place.dataRoot,
      attempts: 0,
      snapshotAt: snapshot.createdAt.toISOString(),
      originRetired: choice.originRetired === true,
      source: { kind: 'folder', candidate, ...(adopt ? { adopt } : {}) },
    };
  }

  async function prepareVault(choice: RestoreChoice): Promise<RestoreRequest> {
    const open = await vaultNow();
    const { saved } = await read();
    const held = saved.accounts.vault;
    if (!held?.confirmed || held.accountId !== open.signer.accountId) {
      // A new computer: the code makes it a device of the account.
      if (choice.code === undefined) throw new BackupRefusal('code_needed');
      const code = readRecoveryCode(choice.code);
      const follows = (saved.target ?? 'vault') === 'vault';
      const account = code && (await joinVault(code, follows));
      if (!account) throw new BackupRefusal('code_wrong');
      await save(({ accounts, target }) => ({
        accounts: { ...accounts, vault: account },
        target: target ?? 'vault',
      }));
    }
    const { checkVaultHead } = await backupCli();
    const check = await checkVaultHead({
      stateRoot,
      vault: open.restore,
      keys: await vaultKeys(open),
    });
    const accept = choice.acceptUnverifiedHead === true;
    // Said now, while the app runs. `restoreLatest` judges it all again.
    switch (check.state) {
      case 'no-snapshot':
        throw new BackupRefusal('no_backups');
      case 'newer-snapshot-missing':
        if (!accept) throw new BackupRefusal('newer_missing');
        break;
      case 'unverified':
        if (!accept) throw new BackupRefusal('head_unverified');
        break;
      case 'rolled-back':
        throw new BackupRefusal('head_rolled_back');
      case 'forked':
        throw new BackupRefusal('head_forked');
      case 'unauthenticated':
      case 'untrusted':
        throw new BackupRefusal('vault_refused');
      case 'unreachable':
        throw new BackupRefusal('vault_unreachable');
    }
    const { snapshot } = await open.restore.snapshots.latest();
    if (!snapshot) throw new BackupRefusal('no_backups');
    await downloadVaultSnapshot(place, open.restore, snapshot.sequence);
    return {
      v: 1,
      dataRoot: place.dataRoot,
      attempts: 0,
      // The relay's own dates are not vouched for; the page says "latest".
      snapshotAt: null,
      originRetired: choice.originRetired === true,
      source: {
        kind: 'vault',
        accountId: open.signer.accountId,
        sequence: snapshot.sequence,
        ...(choice.expectHead?.trim()
          ? { expectHead: choice.expectHead.trim() }
          : {}),
        acceptUnverifiedHead: accept,
      },
    };
  }

  // ---------- the hosted service

  /** The last disconnect was not confirmed by the service. */
  let mayBeHeld = false;

  async function accountView(): Promise<ServiceAccountView | null> {
    const account = options.account?.();
    if (!account) return null;
    try {
      const { state, enrolmentPending, problem } =
        await account.status(BACKUP_VAULT_FEATURE);
      return {
        state:
          state === 'unreachable' && problem === 'unauthorized'
            ? 'refused'
            : state,
        pending: enrolmentPending,
        ...(state === 'not_connected' && mayBeHeld ? { mayBeHeld } : {}),
      };
    } catch {
      return { state: 'unreadable', pending: false };
    }
  }

  /**
   * Another account than before is a vault of its own: with its own recovery
   * code, and with no history here. The old account's keys stay on this
   * computer.
   */
  async function settleAccount(): Promise<void> {
    const signer = await options.account?.()?.signer();
    const { saved, damaged } = await read();
    const held = saved.accounts.vault;
    if (!signer || damaged || !held || held.accountId === signer.accountId)
      return;
    await options.leave?.();
    await save(
      ({ accounts: { vault: _old, ...accounts }, last, sequences }) => ({
        accounts,
        // Numbers start again with an account (the relay refuses a high first
        // one), and go on if this computer ever comes back to the old one.
        sequences: {
          ...sequences,
          [`vault:${held.accountId}`]: sequences.vault ?? '0',
          vault: sequences[`vault:${signer.accountId}`] ?? '0',
        },
        last: last?.target === 'vault' ? null : last,
        failure: null,
      }),
    );
  }

  function accountRefusal(error: unknown): never {
    const code = (error as { code?: unknown } | null)?.code;
    switch (code) {
      case 'invalid_code':
      case 'code_refused':
        throw new BackupRefusal('connect_code');
      case 'busy':
        throw new BackupRefusal('busy');
      case 'unavailable':
      case 'rate_limited':
        throw new BackupRefusal('service_unreachable');
      default:
        warn('The hosted service could not be connected');
        throw new BackupRefusal('failed');
    }
  }

  const accountNow = (): ServiceAccount => {
    const account = options.account?.();
    if (!account) throw new BackupRefusal('vault_not_offered');
    return account;
  };

  // ---------- state

  async function stateNow(offered: boolean): Promise<BackupState> {
    const { saved, damaged } = await read();
    const request = await readRestoreRequest(stateRoot).catch(() => null);
    const next = damaged ? null : await due(saved);
    const writer = await options.writerStatus?.();
    // Whatever the target is: a refusal is never left without its way out.
    const concerned = saved.target === 'vault' || writer?.writable === false;
    const recorded = concerned ? vaultChainStatus(stateRoot) : null;
    // An account this computer left has no part in the one it is on now.
    const chain =
      recorded?.accountId &&
      recorded.accountId !== saved.accounts.vault?.accountId
        ? { ...recorded, state: 'unfollowed' as const, head: null }
        : recorded;
    const enrolled = saved.accounts.vault?.confirmed === true;
    const account = await accountView();
    const joined = account !== null && account.state !== 'not_connected';
    return {
      account,
      target: saved.target,
      folder: saved.folder,
      schedule: saved.schedule,
      vaultOffered: offered,
      code: await codeState(saved),
      running,
      nextRunAt: next === null ? null : new Date(next).toISOString(),
      last: saved.last,
      problem: damaged
        ? { code: 'settings_damaged', at: null }
        : saved.failure && {
            code: saved.failure.problem,
            at: saved.failure.at,
          },
      vault: chain && {
        chain: chain.state,
        fingerprint: chain.head?.fingerprint ?? null,
        // Without a place in an account that has data, all of this computer's
        // data is unpublished, as `restore-latest` counts it.
        pending:
          chain.localWritesPending ||
          (chain.state === 'unfollowed' && writer?.action === 'restore-first'),
        writable: writer?.writable ?? true,
        action: writer?.action ?? null,
        issue: writer?.vaultIssue ?? null,
      },
      restore: {
        prepared: request && {
          snapshotAt: request.snapshotAt,
          restarts: options.restart !== undefined,
        },
        result: saved.restored,
        vault:
          vault() && (offered || concerned || enrolled || joined)
            ? { needsCode: !enrolled }
            : null,
      },
    };
  }

  /** A failure of an owner action, with a code the page can word. */
  async function explained<T>(step: () => Promise<T>): Promise<T> {
    try {
      return await step();
    } catch (error) {
      if (error instanceof LocalServiceRefusal) throw error;
      const problem = restoreProblemOf(error);
      warn(`Backup: an action failed (${problem})`);
      throw new BackupRefusal(problem);
    }
  }

  const state = async (tenantId: string) => {
    tenant = tenantId;
    return stateNow(await refreshGrant(tenantId));
  };
  const act = async (tenantId: string, step: () => Promise<unknown>) => {
    tenant = tenantId;
    await alone(() => explained(step));
    return state(tenantId);
  };

  const service: BackupService = {
    start() {
      if (timer || closed) return;
      timer = setInterval(() => void service.tick(), TICK_MS);
      timer.unref?.();
      void (async () => {
        // The plan first: the backup that is due asks for it.
        options.account?.()?.start();
        await settleAccount().catch(() => undefined);
        // A copy that a crash left behind; a prepared restore keeps its own.
        if ((await readRestoreRequest(stateRoot)) === null)
          removeStaleRestoreSiblings(place.dataRoot);
      })()
        .catch(() => undefined)
        .then(() => service.tick());
    },

    async tick() {
      if (work || closed) return;
      try {
        const { saved, damaged } = await read();
        const next = damaged ? null : await due(saved);
        // A prepared restore replaces this data: nothing to add to it.
        if (
          next === null ||
          next > now() ||
          (await readRestoreRequest(stateRoot))
        )
          return;
        await alone(backUp);
      } catch {
        // Another action began, or the request cannot be read: the next look.
      }
    },

    state,

    update: (tenantId, changes) =>
      act(tenantId, async () => {
        const offered = await refreshGrant(tenantId);
        let folder: string | undefined;
        if (changes.folder !== undefined) {
          folder = absolute(changes.folder);
          if (!folder || !(await makeFolder(folder)))
            throw new BackupRefusal('folder_unusable');
          if (await insideAppData(place, folder))
            throw new BackupRefusal('folder_unusable');
        }
        const { saved } = await read();
        if (changes.target === 'vault' && !offered)
          throw new BackupRefusal('vault_not_offered');
        if (changes.target === 'folder' && !(folder ?? saved.folder))
          throw new BackupRefusal('folder_unusable');
        await save(
          (current) => ({
            ...(changes.target === undefined ? {} : { target: changes.target }),
            ...(folder === undefined ? {} : { folder }),
            ...(changes.schedule === undefined
              ? {}
              : { schedule: changes.schedule }),
            // A new place starts afresh; the old result says nothing about it.
            ...(folder !== undefined && folder !== current.folder
              ? { last: null, failure: null }
              : changes.target !== undefined &&
                  changes.target !== current.target
                ? { failure: null }
                : {}),
          }),
          true,
        );
        // Chosen again, with the code confirmed before: nothing else says so.
        if (changes.target === 'vault') await options.follow?.();
        else if (changes.target !== undefined) await options.leave?.();
      }),

    async run(tenantId) {
      tenant = tenantId;
      const { saved, damaged } = await read();
      if (damaged) throw new BackupRefusal('settings_damaged');
      if (!saved.target) throw new BackupRefusal('no_target');
      if (!saved.accounts[saved.target]?.confirmed)
        throw new BackupRefusal('code_not_kept');
      if (work || closed) throw new BackupRefusal('busy');
      void alone(backUp).catch(() => undefined);
      return state(tenantId);
    },

    async createCode(tenantId) {
      tenant = tenantId;
      return alone(() =>
        explained(async () => {
          const { saved } = await read();
          const { target } = saved;
          if (!target) throw new BackupRefusal('no_target');
          if (saved.accounts[target]?.confirmed)
            throw new BackupRefusal('code_exists');
          let account = {
            accountId: `folder-${newDeviceId()}`,
            deviceId: newDeviceId(),
          };
          if (target === 'vault') {
            const open = await vaultNow();
            if (await joining(open)) throw new BackupRefusal('code_needed');
            const { accountId, deviceId } = open.signer;
            account = { accountId, deviceId };
          }
          // Nothing was sealed under a code nobody confirmed: start over.
          const items = accountKeyStore(store, target, account.accountId);
          for (const name of UNCONFIRMED_ITEMS) await items.delete(name);
          const lifecycle = accountLifecycle(store, target, account.accountId);
          const code = newRecoveryCode();
          await lifecycle.initializeAccount({
            ...account,
            recoverySecret: readRecoveryCode(code) as string,
          });
          await save(({ accounts }) => ({
            accounts: {
              ...accounts,
              [target]: { ...account, confirmed: false },
            },
          }));
          return { code };
        }),
      );
    },

    async confirmCode(tenantId, typed) {
      await act(tenantId, async () => {
        const { saved } = await read();
        const { target } = saved;
        if (!target) throw new BackupRefusal('no_target');
        const account = saved.accounts[target];
        if (account?.confirmed) throw new BackupRefusal('code_exists');
        const code = readRecoveryCode(typed);
        if (!code) throw new BackupRefusal('code_wrong');
        let kept: BackupAccount | false;
        if (target === 'vault' && (await joining(await vaultNow()))) {
          kept = await joinVault(code, true);
        } else {
          if (!account) throw new BackupRefusal('code_not_kept');
          const lifecycle = accountLifecycle(store, target, account.accountId);
          kept = (await opens(lifecycle, code)) && {
            ...account,
            confirmed: true,
          };
          // Published only now: an account nobody can recover never appears.
          if (kept && target === 'vault')
            await (vault() as VaultService).host
              .publishRecords(
                account.accountId,
                await accountRecords(lifecycle),
              )
              .catch((error: unknown) => {
                // From here on the code to enter is the other computer's.
                throw isRecordsConflict(error)
                  ? new BackupRefusal('joined_elsewhere')
                  : error;
              });
          if (kept && target === 'vault')
            await switchTo(await vaultNow(), code, true);
        }
        if (!kept) throw new BackupRefusal('code_wrong');
        await save(({ accounts }) => ({
          accounts: { ...accounts, [target]: kept },
          failure: null,
        }));
      });
      // Before the first backup, which then publishes under the same lease.
      await options.follow?.();
      void service.tick();
      return state(tenantId);
    },

    look: (folder) =>
      explained(async () => ({
        sets: await Promise.all(
          (await sets(folder)).map(async (set) => ({
            id: set.id,
            needsCode: (await heldKeys(set)) === null,
            snapshots: (await snapshotsOf(set)).map((snapshot) => ({
              id: snapshot.id,
              at: snapshot.createdAt.toISOString(),
              byteSize: snapshot.byteSize,
            })),
          })),
        ),
      })),

    connect: (tenantId, code) =>
      act(tenantId, async () => {
        const account = accountNow();
        const { state: now } = await account.status().catch(accountRefusal);
        if (now !== 'not_connected') await account.refresh();
        else if (code === undefined)
          await account.resumeEnrolment().catch(accountRefusal);
        else await account.enrol(code).catch(accountRefusal);
        mayBeHeld = false;
        await settleAccount();
        serviceAccountChanged(tenantId);
      }),

    disconnect: (tenantId) =>
      act(tenantId, async () => {
        const { desktop } = await accountNow()
          .disconnect()
          .catch(accountRefusal);
        mayBeHeld = desktop === 'unconfirmed';
        serviceAccountChanged(tenantId);
      }),

    async prepareRestore(tenantId, choice) {
      const result = await act(tenantId, async () => {
        if (choice.source === 'vault' && !vault())
          throw new BackupRefusal('vault_not_offered');
        await discardRestoreRequest(place);
        writeRestoreRequest(
          stateRoot,
          choice.source === 'vault'
            ? await prepareVault(choice)
            : await prepareFolder(choice),
        );
        await save(() => ({ restored: null }));
      });
      // After the answer left: the person sees that the app starts again.
      if (options.restart) setTimeout(options.restart, 1_000).unref?.();
      return result;
    },

    cancelRestore: (tenantId) =>
      act(tenantId, () => discardRestoreRequest(place)),

    async close() {
      closed = true;
      clearInterval(timer);
      await work;
    },
  };
  return service;
}

/** Tries to join while other computers join too. */
const JOIN_ATTEMPTS = 5;

const isRecordsConflict = (error: unknown): boolean =>
  (error as { code?: unknown } | null)?.code === 'records_conflict';

/** What `initializeAccount` writes; the lifecycle refuses to replace it. */
const UNCONFIRMED_ITEMS = ['registry', 'device-secret', 'authority'];

/** An absolute path as typed or pasted, or undefined. */
function absolute(folder: string): string | undefined {
  const path = folder.trim();
  return path && resolve(path) === path.replace(/(?<=.)[/\\]+$/, '')
    ? resolve(path)
    : undefined;
}

/** The app's own data cannot hold its backups, nor the other way round. */
async function insideAppData(
  place: BackupPlace,
  folder: string,
): Promise<boolean> {
  const { realpath } = await import('node:fs/promises');
  const { sep } = await import('node:path');
  const real = await realpath(folder);
  return [place.dataRoot, place.stateRoot].some((root) =>
    `${real}${sep}`.startsWith(`${root}${sep}`),
  );
}

/** The CLI's refusal of a directory, or the disk's own error. */
function isFolderFault(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return (
    code === 'invalid_config' ||
    code === 'unavailable' ||
    ['ENOENT', 'EACCES', 'EPERM', 'EROFS', 'EIO', 'ENOSPC'].includes(
      String(code),
    )
  );
}

// ---------- this process's backups

const warnLine = (line: string) => void process.stderr.write(`${line}\n`);

/** What the SvelteKit runtime knows and this module needs. */
export interface BackupRuntime {
  applicationId(): string;
  applicationStateRoot(): string;
  vaultWriterStatus(): Promise<VaultWriterStatus>;
  admitVaultWrite(): Promise<void>;
  leaveVaultAccount(): Promise<void>;
}

/** Where this installation lives, known before anything is opened. */
export function localPlace(
  from: Pick<BackupRuntime, 'applicationId' | 'applicationStateRoot'>,
): BackupPlace {
  const location = {
    appId: from.applicationId(),
    sourceRoot: process.cwd(),
    dataDirectory: process.env.SMRT_DATA_DIR,
  };
  return {
    ...location,
    dataRoot: resolveLocalRuntimePaths(location).root,
    stateRoot: from.applicationStateRoot(),
  };
}

/** The plan, as the relay client itself will read it. */
export async function vaultGrantedTo(tenantId: string): Promise<boolean> {
  const { featureKeys } = await registeredEntitlements(tenantId).status();
  return featureKeys.includes(BACKUP_VAULT_FEATURE);
}

/** What one host supplies; everything else is the same for all of them. */
export interface BackupHost {
  /** Rejects (`code: 'not_found'`) where this app has no backup. */
  admit(): Promise<void>;
  copy: BackupServiceOptions['copy'];
  rules: CandidateRules;
  /** The installation's tenant, for a backup that nobody asked for. */
  tenantId(): Promise<string | null>;
  /** How this process starts again, or undefined when a person does it. */
  restart?(): (() => void) | undefined;
}

export interface Backups {
  /** Backup of this process. */
  open(): Promise<BackupService>;
  /**
   * Start of a local app, after the runtime is ready: the schedule runs from
   * now on. Never rejects and nothing waits for it. An operator command that
   * runs beside the app must not start it.
   */
  start(runtime: BackupRuntime): Promise<void>;
  /** Shutdown: finish a backup that runs; the next start does what is due. */
  stop(): Promise<void>;
  /** Tests: a service in place of this process's. */
  set(next: BackupService | undefined): void;
  /** A route's answer; a refusal carries the code that the page words. */
  respond(run: (service: BackupService) => Promise<unknown>): Promise<Response>;
  /**
   * Run one tool as the verified owner; refusals are {@link BackupRefusal}. A
   * restore replaces everything, so the tool only asks for it (`askRestore`).
   */
  runTool<T>(
    name: string,
    args: Record<string, unknown>,
    owner: Pick<LocalServiceOwner, 'tenantId'>,
    askRestore: (choice: RestoreChoice) => Promise<T>,
  ): Promise<BackupState | FoundBackups | T>;
}

/** This process's backups for one host. Binding it starts nothing. */
export function bindBackups(host: BackupHost): Backups {
  let runtime: BackupRuntime | undefined;
  let service: Promise<BackupService> | undefined;

  async function open(): Promise<BackupService> {
    await host.admit();
    const from = runtime;
    if (!from) throw new BackupRefusal('busy');
    service ??= (async () => {
      const place = localPlace(from);
      return createBackupService({
        place,
        vault: () => vaultServiceAt(place),
        account: () => localServiceAccount(place),
        follow: () => followChosenVault(place),
        leave: () => leaveVault(from),
        granted: vaultGrantedTo,
        tenantId: () => host.tenantId(),
        writerStatus: () => vaultStatusNow(from),
        restart: host.restart?.(),
        warn: warnLine,
        copy: host.copy,
        rules: host.rules,
      });
    })();
    service.catch(() => {
      service = undefined;
    });
    return service;
  }

  return {
    open,

    async start(next) {
      runtime = next;
      if (process.env.SMRT_APP_SHELL_OPERATOR === '1') return;
      try {
        (await open()).start();
      } catch (error) {
        if (!isNotOffered(error)) warnLine('Backup is unavailable');
      }
    },

    async stop() {
      await (await service?.catch(() => undefined))?.close();
      await stopFollowing();
      if (runtime) closeServiceAccount(localPlace(runtime));
    },

    set(next) {
      service = next && Promise.resolve(next);
      runtime = next ? (runtime ?? ({} as BackupRuntime)) : undefined;
    },

    async respond(run) {
      try {
        return serviceJson(await run(await open()));
      } catch (error) {
        if (!(error instanceof BackupRefusal)) throw error;
        return serviceJson(
          { error: error.message, code: error.code },
          error.status,
        );
      }
    },

    async runTool(name, args, { tenantId }, askRestore) {
      const backups = await open();
      if (name === SET_BACKUP_TOOL)
        return backups.update(tenantId, parseBackupChanges(args));
      if (name === FIND_BACKUPS_TOOL) {
        only(args, ['folder']);
        if (typeof args.folder !== 'string') throw new BackupRefusal('invalid');
        return backups.look(args.folder);
      }
      if (name === RESTORE_BACKUP_TOOL) {
        if ('code' in args) throw new BackupRefusal('invalid');
        return askRestore(parseRestoreChoice(args));
      }
      only(args, []);
      if (name === RUN_BACKUP_TOOL) return backups.run(tenantId);
      if (name === CANCEL_RESTORE_TOOL) return backups.cancelRestore(tenantId);
      return backups.state(tenantId);
    },
  };
}

// ---------- MCP tools

export const GET_BACKUP_TOOL = 'app_getbackup';
export const SET_BACKUP_TOOL = 'app_setbackup';
export const RUN_BACKUP_TOOL = 'app_runbackup';
export const FIND_BACKUPS_TOOL = 'app_findbackups';
export const RESTORE_BACKUP_TOOL = 'app_restorebackup';
export const CANCEL_RESTORE_TOOL = 'app_cancelrestore';

const nothing = {
  type: 'object',
  properties: {},
  additionalProperties: false,
} as const;

/**
 * Parity with `/api/shell/backup*` but for the recovery code: no tool creates,
 * shows, confirms or takes it. It opens every backup, and a tool's arguments
 * and results are kept in transcripts and sent to a model provider. A restore
 * by tool therefore works where this computer already holds the key.
 */
export const backupMcpTools = [
  {
    name: GET_BACKUP_TOOL,
    description:
      'Read backup: the target, the schedule, the last and the next backup, a problem if there is one, the vault state with its head fingerprint, and a restore that waits for the next start.',
    inputSchema: nothing,
    annotations: { readOnlyHint: true, openWorldHint: false },
    side: 'shell',
    risky: false,
  },
  {
    name: SET_BACKUP_TOOL,
    description:
      'Choose where to back up (folder with its absolute path, vault when offered, or null for nowhere) and how often. The owner creates the recovery code in Settings before the first backup runs.',
    inputSchema: {
      type: 'object',
      properties: {
        target: { enum: ['folder', 'vault', null] },
        folder: { type: 'string' },
        schedule: { enum: ['daily', 'weekly', 'off'] },
      },
      additionalProperties: false,
      minProperties: 1,
    },
    annotations: {
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    side: 'shell',
    risky: false,
  },
  {
    name: RUN_BACKUP_TOOL,
    description:
      'Start a backup now. It answers at once; app_getbackup shows when it is done.',
    inputSchema: nothing,
    annotations: {
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    side: 'shell',
    risky: false,
  },
  {
    name: FIND_BACKUPS_TOOL,
    description:
      'List the backups of this app in a folder (absolute path), newest first, and whether restoring one needs the recovery code.',
    inputSchema: {
      type: 'object',
      properties: { folder: { type: 'string' } },
      required: ['folder'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    side: 'shell',
    risky: false,
  },
  {
    name: RESTORE_BACKUP_TOOL,
    description:
      'Ask the owner to replace all data on this computer with a backup. Nothing happens until the owner approves it; the data is then replaced at the next start of the app (the desktop app starts again by itself) and the replaced data is kept beside it. Backups that need the recovery code are restored in Settings.',
    inputSchema: {
      type: 'object',
      properties: {
        source: { enum: ['folder', 'vault'] },
        folder: { type: 'string' },
        set: { type: 'string' },
        snapshot: { type: 'string' },
        originRetired: {
          type: 'boolean',
          description:
            'The owner says the computer that made the backup is no longer used with this app.',
        },
        expectHead: {
          type: 'string',
          description: 'Vault: the fingerprint another device shows.',
        },
        acceptUnverifiedHead: {
          type: 'boolean',
          description:
            'Vault: the owner accepts a backup that cannot be proven to be the latest.',
        },
      },
      required: ['source'],
      additionalProperties: false,
    },
    annotations: {
      destructiveHint: true,
      // An identical request that still waits is the same one.
      idempotentHint: true,
      openWorldHint: true,
    },
    side: 'shell',
    risky: true,
  },
  {
    name: CANCEL_RESTORE_TOOL,
    description: 'Forget a restore that waits for the next start.',
    inputSchema: nothing,
    annotations: {
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    side: 'shell',
    risky: false,
  },
] as const;

export function isBackupTool(name: string): boolean {
  return backupMcpTools.some((tool) => tool.name === name);
}

/** Bearer clients need an explicit settings grant as well as live ownership. */
export const allowsBackupMcp = (principal: LocalServiceCaller): boolean =>
  mayUseServiceTools(principal, BACKUP_PERMISSION);
