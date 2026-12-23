// The vault side of backup (#6445): one place that turns the product's
// `VaultBackupHost`, its relay address and this computer's keys into the CLI's
// relay client. The live app, the start of the app and the writer lease use it.
import {
  DESKTOP_KEYCHAIN_ENV,
  defaultLocalSealedKeyDirectory,
  defaultLocalVaultKeyDirectory,
} from '@happyvertical/smrt-app-runtime';
import type { VaultWriterConnection } from '@happyvertical/smrt-app-runtime/sveltekit';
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
  AppContext,
  SnapshotKeyProvider,
  VaultDeviceSigner,
  VaultEntitlementSource,
  VaultRestoreProvider,
} from '@happyvertical/smrt-cli/app';
import {
  accountKeyStore,
  type BackupPlace,
  type BackupTargetId,
  backupCli,
  backupContext,
  changeBackupSettings,
  readBackupSettings,
} from './backup-store.ts';
import { type VaultBackupHost, vaultBackupHost } from './vault-backup-host.ts';

/** The CLI target's name in `backup-targets.json`. */
export const VAULT_TARGET = 'app-vault';

/** The product's relay and account; the entitlement is asked separately. */
export interface VaultService {
  url: string;
  host: VaultBackupHost;
}

/** Undefined unless the product has both a relay address and an account host. */
export function vaultServiceFromEnv(
  env: Record<string, string | undefined> = process.env,
): VaultService | undefined {
  const url = env.SMRT_APP_SHELL_VAULT_URL?.trim();
  const host = vaultBackupHost();
  return url && host ? { url, host } : undefined;
}

/**
 * The plan's features, from the grant source the product registered for this
 * process, as phone access reads them. No source: nothing is included.
 */
export const registeredEntitlements = (
  tenantId: string,
): VaultEntitlementSource => ({
  async status() {
    const { getFeatureGrantSource } = await import(
      '@happyvertical/smrt-features'
    );
    const grants = await getFeatureGrantSource()?.getGrants(tenantId);
    return { featureKeys: grants?.featureKeys ?? [] };
  },
});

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

export const accountLifecycle = (
  store: VaultKeyStore,
  target: BackupTargetId,
  accountId: string,
): VaultKeyLifecycle =>
  createVaultKeyLifecycle({ store: accountKeyStore(store, target, accountId) });

/**
 * The keys that seal and open one account's snapshots. The number of the next
 * snapshot is saved before it is used, so it is never used twice; `atLeast`
 * is the highest one known elsewhere (the folder's, or the chain's).
 */
export async function snapshotKeys(
  place: BackupPlace,
  target: BackupTargetId,
  lifecycle: VaultKeyLifecycle,
  atLeast = 0n,
): Promise<SnapshotKeyProvider> {
  const { createLifecycleSnapshotKeys } = await backupCli();
  const raise = async (to: (used: bigint) => bigint) => {
    let next = 0n;
    await changeBackupSettings(place.stateRoot, ({ sequences }) => {
      const used = BigInt(sequences[target] ?? 0);
      next = to(used > atLeast ? used : atLeast);
      return { sequences: { ...sequences, [target]: next.toString() } };
    });
    return next;
  };
  return createLifecycleSnapshotKeys({
    lifecycle,
    nextSequence: () => raise((used) => used + 1n),
    advanceSequence: async (above) => {
      await raise((used) => (used > above ? used : above));
    },
  });
}

export interface OpenVault {
  signer: VaultDeviceSigner;
  lifecycle: VaultKeyLifecycle;
  /** The CLI's context with this account behind the vault target. */
  context: AppContext;
  /** Lease, snapshots and account trust, as `restore-latest` takes them. */
  restore: VaultRestoreProvider;
}

/** This device on the vault account, or undefined while nobody is signed in. */
export async function openVault(
  place: BackupPlace,
  service: VaultService,
  options: {
    store: VaultKeyStore;
    /** The tenant the plan is looked up for; not needed for a restore. */
    tenantId?: string;
    /** Bounds for the start of the app, which waits for the answer. */
    quick?: boolean;
  },
): Promise<OpenVault | undefined> {
  const { host } = service;
  const signer = await host.signer();
  if (!signer) return undefined;
  const cli = await backupCli();
  const lifecycle = accountLifecycle(options.store, 'vault', signer.accountId);
  const context = await backupContext(place, {
    credentials: {
      driveCredentials: async () => undefined,
      vaultSigner: async () => signer,
    },
    entitlements:
      host.entitlements ?? registeredEntitlements(options.tenantId ?? ''),
    fetch: host.fetch,
    vault: {
      accountTrust: () => cli.snapshotAccountTrustFromLifecycle(lifecycle),
      ...(options.quick ? { attempts: 1, requestTimeoutMs: 8_000 } : {}),
    },
  });
  const target = cli.createBackupTarget(context, VAULT_TARGET, {
    kind: 'vault',
    url: service.url,
  });
  if (!(target instanceof cli.VaultRelayBackupTarget))
    throw new Error('the vault target has another kind');
  return {
    signer,
    lifecycle,
    context,
    restore: await target.restoreProvider(),
  };
}

/**
 * The writer lease of this installation, for the runtime's `vaultWriter`:
 * only once the owner chose the vault and confirmed the code. Null when the
 * owner backs up elsewhere or not at all: nothing the relay said counts then.
 * Undefined when the vault cannot be asked, or when the choice cannot be read:
 * the runtime then goes by what it last recorded.
 */
export async function vaultWriterConnection(
  place: BackupPlace,
  service: VaultService | undefined = vaultServiceFromEnv(),
): Promise<VaultWriterConnection | null | undefined> {
  const { saved, damaged } = await readBackupSettings(place.stateRoot);
  if (damaged) return undefined;
  if (saved.target !== 'vault') return null;
  const account = saved.accounts.vault;
  if (!service || !account?.confirmed) return undefined;
  const vault = await openVault(place, service, {
    store: backupKeyStore(place),
  });
  return vault && vault.signer.accountId === account.accountId
    ? { accountId: account.accountId, lease: vault.restore.lease }
    : undefined;
}
