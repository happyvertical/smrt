// What the account's plan includes, from the grant source the product
// registered for this process. smrt-features builds with the CLI, so the CLI
// cannot depend on it; its slot on `globalThis` is the contract between
// packages (`FEATURE_GRANT_SOURCE_SLOT_KEY`), as smrt-subscriptions uses it.
// The app shell's tests hold these values to those of smrt-features.

export const GRANT_SOURCE_SLOT = '@happyvertical/smrt-features:grant-source';
export const BACKUP_VAULT_FEATURE = 'backup.vault';
export const REMOTE_ACCESS_FEATURE = 'remote.access';

interface GrantSource {
  getGrants(tenantId: string): Promise<{ featureKeys: string[] } | null>;
}

/** The features granted to the tenant. No source: nothing is included. */
export async function grantedFeatures(tenantId: string): Promise<string[]> {
  const source = (globalThis as Record<symbol, GrantSource | undefined>)[
    Symbol.for(GRANT_SOURCE_SLOT)
  ];
  return (await source?.getGrants(tenantId))?.featureKeys ?? [];
}
