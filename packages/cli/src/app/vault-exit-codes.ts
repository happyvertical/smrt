import type { VaultLeaseError } from '@happyvertical/smrt-app-runtime';
import type { RestoreLatestError } from './restore-latest.js';

/**
 * Exit codes of vault refusals (#4826), so scripts can tell them apart. One
 * code per condition, whichever error class reports it. Documented in the
 * README; never renumber a published entry.
 */
export const VAULT_EXIT_CODES: Readonly<Record<string, number>> = Object.freeze(
  {
    // Writer lease
    must_restore_first: 20,
    lease_held: 21,
    publish_in_progress: 22,
    lease_lost: 23,
    vault_lease_lost: 24,
    account_superseded: 25,
    relay_error: 26,
    // Restore-latest, adopt and prune
    vault_not_configured: 30,
    local_writes_pending: 31,
    no_snapshot: 32,
    downgrade_refused: 33,
    candidate_invalid: 34,
    installation_mismatch: 35,
    location_retired: 36,
    custody_unusable: 37,
    writer_lost: 38,
    revoked_device: 39,
    rotation_pending: 40,
    generation_too_old: 41,
    account_state_unavailable: 42,
    relay_inconsistent: 43,
    position_exists: 44,
    newer_snapshot_missing: 45,
    chain_missing: 46,
    chain_forked: 47,
    chain_unverified: 48,
    head_mismatch: 49,
    // Vault relay backup target
    subscription_lapsed: 50,
    retention_expired: 51,
    stale_sequence: 52,
    account_mismatch: 53,
    position_unrecorded: 54,
    // Every lease and restore code must appear above.
  } satisfies Record<
    VaultLeaseError['code'] | RestoreLatestError['code'],
    number
  > &
    Record<string, number>,
);

const VAULT_ERROR_NAMES = new Set([
  'VaultLeaseError',
  'VaultWriteRefusedError',
  'RestoreLatestError',
  'BackupTargetError',
]);

/** The stable code and exit code of a vault refusal, else `undefined`. */
export function vaultFailure(
  error: unknown,
): { code: string; exitCode: number } | undefined {
  if (!(error instanceof Error) || !VAULT_ERROR_NAMES.has(error.name)) {
    return undefined;
  }
  const code = (error as { code?: unknown }).code;
  if (typeof code !== 'string' || !Object.hasOwn(VAULT_EXIT_CODES, code)) {
    return undefined;
  }
  return { code, exitCode: VAULT_EXIT_CODES[code] as number };
}
