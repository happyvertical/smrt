import { randomBytes } from 'node:crypto';
import type { PasswordPolicyOptions } from '@happyvertical/smrt-users';
import type { DatabaseInterface } from '@happyvertical/sql';
import { LocalRuntimeError } from './local-runtime-error.js';
import type { VaultKeyStore } from './vault-key-store.js';

/** Server-owned rules for passwords protected by the local installation. */
export type LocalPasswordPolicyOptions = Omit<
  PasswordPolicyOptions,
  'pepper' | 'allowUnpepperedPasswords'
>;

const PEPPER_BYTES = 32;
const CREDENTIAL_TABLE = 'users_password_credentials';

function itemName(installationId: string): string {
  return `smrt-users.password-pepper.${installationId}`;
}

function unavailable(): LocalRuntimeError {
  return new LocalRuntimeError(
    'local_password_policy_unavailable',
    'The installation password key is unavailable. Recover the original local key store or use a new installation.',
  );
}

/** Called only before publishing a fresh seed, under the initialization lock. */
export async function prepareFreshInstallationPasswordKey(
  db: DatabaseInterface,
  store: VaultKeyStore,
  installationId: string,
): Promise<void> {
  const table = await db.query(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
    CREDENTIAL_TABLE,
  );
  if (
    table.rows.length > 0 &&
    (await db.query(`SELECT 1 FROM ${CREDENTIAL_TABLE} LIMIT 1`)).rows.length >
      0
  ) {
    throw new LocalRuntimeError(
      'local_password_policy_unavailable',
      'An installation password key cannot be enrolled over existing password credentials.',
    );
  }
  const name = itemName(installationId);
  const bytes = new Uint8Array(randomBytes(PEPPER_BYTES));
  try {
    const existing = await store.get(name);
    if (existing !== null) {
      existing.fill(0);
      throw unavailable();
    }
    await store.set(name, bytes);
  } catch {
    throw unavailable();
  } finally {
    bytes.fill(0);
  }
}

/** Never creates a key. The validated installation ID determines custody. */
export async function readLocalPasswordPolicy(
  store: VaultKeyStore,
  installationId: string,
  policy: LocalPasswordPolicyOptions,
): Promise<PasswordPolicyOptions> {
  let bytes: Uint8Array | null = null;
  try {
    bytes = await store.get(itemName(installationId));
    if (bytes?.length !== PEPPER_BYTES) throw unavailable();
    const protectedPolicy: PasswordPolicyOptions = { ...policy };
    Object.defineProperty(protectedPolicy, 'pepper', {
      value: Buffer.from(bytes).toString('hex'),
    });
    return Object.freeze(protectedPolicy);
  } catch {
    throw unavailable();
  } finally {
    bytes?.fill(0);
  }
}
