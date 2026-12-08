/**
 * The revision hash an approval is bound to.
 *
 * The hash covers everything that decides how much may be spent, plus the
 * revision number, tenant and budget id. Approving a revision therefore
 * authorizes exactly that amount: any change to the amount, cap, currency,
 * period, subject or revision number yields a different hash, which the
 * approvals ledger will not accept as the approved one.
 *
 * @packageDocumentation
 */

/** The fields the hash covers. */
export interface RevisionHashInput {
  tenantId: string;
  budgetId: string;
  revision: number;
  metaType: string;
  metaId: string;
  currency: string;
  plannedMinor: number;
  capMinor: number;
  periodKind: string;
  interval: string;
  startsOn: string;
  endsOn: string;
}

/** Version tag of the canonical string; bump only with a migration plan. */
export const REVISION_HASH_VERSION = 'smrt-budgets/v1';

/** The canonical string that is hashed (exposed for tests and audits). */
export function canonicalRevision(input: RevisionHashInput): string {
  return [
    REVISION_HASH_VERSION,
    input.tenantId,
    input.budgetId,
    String(input.revision),
    input.metaType,
    input.metaId,
    input.currency,
    String(input.plannedMinor),
    String(input.capMinor),
    input.periodKind,
    input.interval,
    input.startsOn,
    input.endsOn,
  ]
    .map((part) => String(part).replaceAll('|', '%7C'))
    .join('|');
}

/** Lowercase hex SHA-256 of the canonical revision string. */
export async function computeRevisionHash(
  input: RevisionHashInput,
): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalRevision(input));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}
