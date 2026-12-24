import type { VaultAccountHead } from '@happyvertical/smrt-app-runtime/vault-key-lifecycle';
import type {
  VaultDeviceSigner,
  VaultEntitlementSource,
} from '@happyvertical/smrt-cli/app';

// Startup imports this published entry outside the SvelteKit server bundle, as
// `./local-help` does. The registry symbol lets both copies see one host.
const slot = Symbol.for('@happyvertical/smrt-app-shell/vault-backup');

/**
 * The account's published key records, bytes as base64url. None of them is secret in
 * the clear: two are sealed under the recovery code, the head is signed.
 */
export interface VaultAccountRecords {
  head: VaultAccountHead;
  authorityRecord: string;
  recoveryRecord: string;
}

/**
 * What a product supplies to offer vault backup: who the signed-in account is,
 * this device's registered signer, and where the account's key records are
 * published. The shell owns the rest (keys, code, schedule, backup, restore).
 */
export interface VaultBackupHost {
  /**
   * This device's signer, already registered with the relay for the signed-in
   * account; undefined while nobody is signed in. Never a prompt.
   */
  signer(): Promise<VaultDeviceSigner | undefined>;
  /** The account's records as last published, or undefined for a new account. */
  readRecords(accountId: string): Promise<VaultAccountRecords | undefined>;
  /** Publish the records. Called again with the same ones: idempotent. */
  publishRecords(
    accountId: string,
    records: VaultAccountRecords,
  ): Promise<void>;
  /**
   * The cached device entitlement the relay client checks before it sends.
   * Default: the feature grant source the product registered.
   */
  entitlements?: VaultEntitlementSource;
  /** Transport to the relay. Default: the global `fetch`. */
  fetch?: typeof fetch;
}

const registry = globalThis as Record<symbol, VaultBackupHost | undefined>;

/**
 * Register the product's vault account from trusted startup code, before
 * importing the shell's `./start` or `./embed` entry. Returns its removal.
 */
export function installVaultBackupHost(host: VaultBackupHost): () => void {
  if (registry[slot]) throw new Error('A vault backup host is already set.');
  registry[slot] = host;
  return () => {
    if (registry[slot] === host) delete registry[slot];
  };
}

export function vaultBackupHost(): VaultBackupHost | undefined {
  return registry[slot];
}
