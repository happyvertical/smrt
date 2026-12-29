// What the backup feature keeps on this computer (#6445): the owner's choice,
// its last results, the sealing keys and the sets of snapshots in a folder.
//
// The settings live in the private state root, not the data root: they say how
// THIS computer backs up, so a restored snapshot must not replace them.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  DESKTOP_KEYCHAIN_ENV,
  defaultLocalSealedKeyDirectory,
  defaultLocalVaultKeyDirectory,
  readPrivateFileBounded,
  writePrivateFileAtomicSync,
} from '@happyvertical/smrt-app-runtime';
import {
  createVaultKeyLifecycle,
  type VaultKeyLifecycle,
  type VaultKeyStore,
} from '@happyvertical/smrt-app-runtime/vault-key-lifecycle';
import {
  createFileVaultKeyStore,
  createKeychainVaultKeyStore,
} from '@happyvertical/smrt-app-runtime/vault-key-store';
import type {
  BackupProblem,
  BackupSchedule,
  BackupTargetId,
  RestoreResult,
} from '@happyvertical/smrt-types';
import type {
  AppCommandDependencies,
  AppContext,
  BackupTargetDependencies,
} from '../app/index.js';
import type { VaultAccountRecords } from './vault-backup-host.js';

export const BACKUP_SETTINGS_FILENAME = 'backup-settings.json';
/** The wrapped keys beside a folder's snapshots; useless without the code. */
export const RECOVERY_FILENAME = 'recovery.json';
const MAX_BYTES = 256 * 1024;

export type { BackupProblem, BackupSchedule, BackupTargetId, RestoreResult };

export interface BackupAccount {
  accountId: string;
  deviceId: string;
  /** The person typed the recovery code back, so it was kept. */
  confirmed: boolean;
}

/** The settings and results, as stored. */
export interface SavedBackup {
  target: BackupTargetId | null;
  /** The folder the owner chose; the set is a directory of the app's in it. */
  folder: string | null;
  schedule: BackupSchedule;
  accounts: Partial<Record<BackupTargetId, BackupAccount>>;
  /**
   * The highest snapshot number used, as decimal text; `vault:<account>` for
   * a vault account this computer left.
   */
  sequences: Partial<Record<string, string>>;
  last: { at: string; byteSize: number; target: BackupTargetId } | null;
  failure: { at: string; problem: BackupProblem; count: number } | null;
  /** What the entitlement lookup last said. */
  vaultGranted: boolean;
  restored: RestoreResult | null;
}

export const UNSET_BACKUP: SavedBackup = {
  target: null,
  folder: null,
  schedule: 'daily',
  accounts: {},
  sequences: {},
  last: null,
  failure: null,
  vaultGranted: false,
  restored: null,
};

const isTarget = (value: unknown): value is BackupTargetId =>
  value === 'folder' || value === 'vault';
export const isSchedule = (value: unknown): value is BackupSchedule =>
  value === 'daily' || value === 'weekly' || value === 'off';

function parseSettings(text: string): SavedBackup {
  const value = JSON.parse(text) as Partial<SavedBackup> & { v?: unknown };
  const record = (item: unknown) =>
    typeof item === 'object' && item !== null && !Array.isArray(item);
  const dated = (item: { at?: unknown } | null | undefined) =>
    item === null ||
    (record(item) && Number.isFinite(Date.parse(String(item?.at))));
  if (
    value?.v !== 1 ||
    !(value.target === null || isTarget(value.target)) ||
    !(value.folder === null || typeof value.folder === 'string') ||
    !isSchedule(value.schedule) ||
    !record(value.accounts) ||
    !record(value.sequences) ||
    !Object.values(value.sequences ?? {}).every((n) =>
      /^\d{1,20}$/.test(String(n)),
    ) ||
    typeof value.vaultGranted !== 'boolean' ||
    !dated(value.last) ||
    !dated(value.failure) ||
    !dated(value.restored)
  )
    throw new Error('not version 1 backup settings');
  const { v: _version, ...saved } = value;
  return saved as SavedBackup;
}

/** The saved settings; `damaged` when the file exists and cannot be read. */
export async function readBackupSettings(
  stateRoot: string,
): Promise<{ saved: SavedBackup; damaged: boolean }> {
  try {
    const text = await readPrivateFileBounded(
      join(stateRoot, BACKUP_SETTINGS_FILENAME),
      MAX_BYTES,
    );
    return {
      saved: text === null ? { ...UNSET_BACKUP } : parseSettings(text),
      damaged: false,
    };
  } catch {
    return { saved: { ...UNSET_BACKUP }, damaged: true };
  }
}

let writing: Promise<unknown> = Promise.resolve();

/**
 * Change the saved settings: read, changed and replaced whole (0600), one at a
 * time. A damaged file is left alone and refuses, unless `replace` says that
 * the owner is choosing again.
 */
export function changeBackupSettings(
  stateRoot: string,
  change: (saved: SavedBackup) => Partial<SavedBackup>,
  replace = false,
): Promise<SavedBackup> {
  const result = writing.then(async () => {
    const { saved, damaged } = await readBackupSettings(stateRoot);
    if (damaged && !replace)
      throw new Error('the backup settings cannot be read');
    const next = { ...saved, ...change(saved) };
    writePrivateFileAtomicSync(
      join(stateRoot, BACKUP_SETTINGS_FILENAME),
      `${JSON.stringify({ v: 1, ...next })}\n`,
    );
    return next;
  });
  writing = result.catch(() => undefined);
  return result;
}

// ---------- the recovery code

/** No I, L, O or U: nothing to misread. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A new recovery code: 160 random bits as eight groups of four. */
export function newRecoveryCode(): string {
  const letters = [...randomBytes(32)].map((byte) => ALPHABET[byte & 31]);
  return (letters.join('').match(/.{4}/g) as string[]).join('-');
}

/** The code as sealed under, from however it was typed; undefined if it cannot be one. */
export function readRecoveryCode(typed: unknown): string | undefined {
  if (typeof typed !== 'string' || typed.length > 200) return undefined;
  const code = typed
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replaceAll('O', '0')
    .replace(/[IL]/g, '1');
  return new RegExp(`^[${ALPHABET}]{32}$`).test(code) ? code : undefined;
}

// ---------- keys

/**
 * One account's items in this computer's key store, apart from the app's own
 * and from every other account's.
 */
export function accountKeyStore(
  store: VaultKeyStore,
  target: BackupTargetId,
  accountId: string,
): VaultKeyStore {
  const digest = createHash('sha256').update(accountId).digest('hex');
  const prefix = `backup-${target}-${digest.slice(0, 16)}.`;
  return {
    get: (name) => store.get(prefix + name),
    set: (name, value) => store.set(prefix + name, value),
    delete: (name) => store.delete(prefix + name),
  };
}

/** A key store that forgets everything, for opening someone else's snapshot. */
export function memoryKeyStore(): VaultKeyStore {
  const items = new Map<string, Uint8Array>();
  return {
    get: async (name) => items.get(name)?.slice() ?? null,
    set: async (name, value) => void items.set(name, value.slice()),
    delete: async (name) => void items.delete(name),
  };
}

const encode = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
export const decodeRecord = (text: string) =>
  new Uint8Array(Buffer.from(String(text), 'base64url'));

/** What another computer needs, with the code, to hold this account's key. */
export async function accountRecords(
  lifecycle: VaultKeyLifecycle,
): Promise<VaultAccountRecords> {
  const { head, authorityRecord } = await lifecycle.accountHead();
  const status = await lifecycle.status();
  if (!authorityRecord || !status)
    throw new Error('the backup account is incomplete on this computer');
  return {
    head,
    authorityRecord: encode(authorityRecord),
    recoveryRecord: encode(
      await lifecycle.recoveryRecord({
        generation: status.currentGeneration,
        keyId: status.currentKeyId,
      }),
    ),
  };
}

/** Open an account in `store` with its records and code. False: a wrong code. */
export async function openAccount(
  store: VaultKeyStore,
  account: { accountId: string; deviceId: string },
  records: VaultAccountRecords,
  code: string,
): Promise<VaultKeyLifecycle | false> {
  const lifecycle = createVaultKeyLifecycle({ store });
  try {
    await lifecycle.enrollFromRecovery({
      ...account,
      head: records.head,
      authorityRecord: decodeRecord(records.authorityRecord),
      recoveryRecord: decodeRecord(records.recoveryRecord),
      recoverySecret: code,
    });
  } catch (error) {
    if ((error as { code?: unknown }).code === 'recovery_rejected')
      return false;
    throw error;
  }
  return lifecycle;
}

// ---------- the sets of snapshots in a folder

/**
 * The directory of one account's snapshots inside the folder the person chose.
 * Its own, because retention deletes by number: two computers that back up to
 * one drive must never clean up each other's.
 */
export const setDirname = (accountId: string) =>
  `smrt-backup-${createHash('sha256').update(accountId).digest('hex').slice(0, 12)}`;
const SET_DIRNAME = /^smrt-backup-[0-9a-f]{12}$/;

export interface BackupSet {
  /** The directory's name; what a restore names. */
  id: string;
  directory: string;
  accountId: string;
  records: VaultAccountRecords;
}

export function writeSetRecords(
  directory: string,
  appId: string,
  accountId: string,
  records: VaultAccountRecords,
): void {
  writePrivateFileAtomicSync(
    join(directory, RECOVERY_FILENAME),
    `${JSON.stringify({ v: 1, appId, accountId, ...records })}\n`,
  );
}

async function readSet(
  directory: string,
  appId: string,
): Promise<BackupSet | null> {
  try {
    const text = await readPrivateFileBounded(
      join(directory, RECOVERY_FILENAME),
      MAX_BYTES,
    );
    if (text === null) return null;
    const value = JSON.parse(text) as VaultAccountRecords & {
      v?: unknown;
      appId?: unknown;
      accountId?: unknown;
    };
    if (
      value.v !== 1 ||
      value.appId !== appId ||
      typeof value.accountId !== 'string' ||
      typeof value.authorityRecord !== 'string' ||
      typeof value.recoveryRecord !== 'string' ||
      typeof value.head !== 'object'
    )
      return null;
    const { head, authorityRecord, recoveryRecord, accountId } = value;
    return {
      id: setDirname(accountId),
      directory,
      accountId,
      records: { head, authorityRecord, recoveryRecord },
    };
  } catch {
    return null;
  }
}

/** This app's sets in `folder`, or `folder` itself when it is one. */
export async function findBackupSets(
  folder: string,
  appId: string,
): Promise<BackupSet[]> {
  const own = await readSet(folder, appId);
  if (own) return [own];
  const found = await Promise.all(
    (await readdir(folder))
      .filter((name) => SET_DIRNAME.test(name))
      .map((name) => readSet(join(folder, name), appId)),
  );
  return found.filter((set) => set !== null);
}

export const isFolder = (folder: string): Promise<boolean> =>
  stat(folder).then(
    (info) => info.isDirectory(),
    () => false,
  );

/** The chosen folder, made if only it is missing (not its parents: a missing
 * parent is most often a drive that is not connected). */
export async function makeFolder(folder: string): Promise<boolean> {
  await mkdir(folder, { mode: 0o700 }).catch(() => undefined);
  return isFolder(folder);
}

// ---------- the CLI's operations

/** Where this installation lives; the same inputs as `smrt app …` uses. */
export interface BackupPlace {
  appId: string;
  sourceRoot: string;
  dataDirectory: string | undefined;
  dataRoot: string;
  stateRoot: string;
}

/** The runtime's own key custody: the keychain on the desktop, else its files. */
export function backupKeyStore(place: BackupPlace): VaultKeyStore {
  const files = defaultLocalVaultKeyDirectory(place.dataRoot);
  return process.env[DESKTOP_KEYCHAIN_ENV] === '1'
    ? createKeychainVaultKeyStore({
        productId: place.appId,
        directory: defaultLocalSealedKeyDirectory(place.dataRoot),
        fallbackDirectory: files,
      })
    : createFileVaultKeyStore(files);
}

/**
 * Loaded on use: an app that never backs up does not load it. The CLI owns the
 * snapshot format, the targets, retention and every restore refusal.
 */
export const backupCli = () => import('../app/index.js');

/** The CLI's context for `place`, with only what backup and restore read. */
export async function backupContext(
  place: BackupPlace,
  backup: BackupTargetDependencies = {},
): Promise<AppContext> {
  const runtime = await import('@happyvertical/smrt-app-runtime');
  const deps: Partial<AppCommandDependencies> = {
    runtime,
    resolveRuntime: async () =>
      ({ profile: 'local' }) as Awaited<
        ReturnType<AppCommandDependencies['resolveRuntime']>
      >,
    fetch: globalThis.fetch,
    backup,
  };
  return {
    sourceRoot: place.sourceRoot,
    appId: place.appId,
    io: { stdout: () => undefined, stderr: () => undefined },
    deps: deps as AppCommandDependencies,
  };
}

/** Make the CLI's stored target `name` say `args`, replacing another one. */
export async function configureTarget(
  context: AppContext,
  stateRoot: string,
  name: string,
  wanted: { kind: 'file'; path: string } | { kind: 'vault'; url: string },
): Promise<void> {
  const cli = await backupCli();
  const found = cli.readBackupConfig(stateRoot).targets[name];
  if (
    found?.kind === wanted.kind &&
    (wanted.kind === 'file'
      ? 'path' in found && found.path === wanted.path
      : 'url' in found && found.url === cli.normalizeRelayUrl(wanted.url))
  )
    return;
  if (found) await cli.runBackupsCommand(context, ['targets', 'remove', name]);
  await cli.runBackupsCommand(context, [
    'targets',
    'add',
    name,
    '--kind',
    wanted.kind,
    ...(wanted.kind === 'file'
      ? ['--path', wanted.path, '--keep-last', String(KEEP_LAST)]
      : ['--url', wanted.url]),
  ]);
}

/** Snapshots a folder keeps; the relay has its own retention. */
export const KEEP_LAST = 14;
export const newDeviceId = () => `device-${randomUUID()}`;
