// The product's hosted service (`serviceAccount` in smrt-desktop.json): one
// client per process, which is also the vault's account host. Without that
// field there is no client, and nothing about a hosted service is shown.
// With it, nothing is sent until the owner enters a code.
import {
  createServiceAccountClient,
  type ServiceAccountClient,
} from '@happyvertical/smrt-app-runtime/service-account';
import { type BackupPlace, backupKeyStore } from './backup-store.js';
import {
  installVaultBackupHost,
  vaultBackupHost,
} from './vault-backup-host.js';

/** `{ origin, entitlementKeys }` as JSON, set by the desktop bundle. */
export const SERVICE_ACCOUNT_ENV = 'SMRT_APP_SHELL_SERVICE_ACCOUNT';

interface OpenAccount {
  stateRoot: string;
  client: ServiceAccountClient;
  close(): void;
}

// Startup code and the server bundle may each hold a copy of this module.
const slot = Symbol.for('@happyvertical/smrt-cli/service-account');
const registry = globalThis as Record<symbol, OpenAccount | undefined>;

/**
 * This process's client, made and installed on first use. Undefined when the
 * product names no service, or brings a vault account host of its own.
 */
export function localServiceAccount(
  place: BackupPlace,
  env: Record<string, string | undefined> = process.env,
): ServiceAccountClient | undefined {
  const open = registry[slot];
  if (open) return open.stateRoot === place.stateRoot ? open.client : undefined;
  const text = env[SERVICE_ACCOUNT_ENV]?.trim();
  if (!text || vaultBackupHost()) return undefined;
  let client: ServiceAccountClient;
  try {
    const { origin, entitlementKeys } = JSON.parse(text);
    client = createServiceAccountClient({
      origin,
      trustedKeys: entitlementKeys,
      keyStore: backupKeyStore(place),
      stateDirectory: place.stateRoot,
    });
  } catch {
    // The bundler checks it; this is a value that somebody set by hand.
    process.stderr.write('The service account configuration is not valid\n');
    return undefined;
  }
  const uninstall = installVaultBackupHost(client);
  registry[slot] = {
    stateRoot: place.stateRoot,
    client,
    close() {
      client.stop();
      uninstall();
    },
  };
  return client;
}

type AccountChange = (tenantId: string) => void;
const listenersSlot = Symbol.for(
  '@happyvertical/smrt-cli/service-account-changes',
);
const changeListeners = (): Set<AccountChange> => {
  const all = globalThis as Record<symbol, Set<AccountChange> | undefined>;
  all[listenersSlot] ??= new Set();
  return all[listenersSlot];
};

/** Called after the owner connected or disconnected. Returns the undo. */
export function onServiceAccountChange(listener: AccountChange): () => void {
  changeListeners().add(listener);
  return () => void changeListeners().delete(listener);
}

export function serviceAccountChanged(tenantId: string): void {
  for (const listener of changeListeners()) listener(tenantId);
}

/** Shutdown. The computer stays connected. */
export function closeServiceAccount(place: BackupPlace): void {
  const open = registry[slot];
  if (open?.stateRoot !== place.stateRoot) return;
  delete registry[slot];
  open.close();
}
