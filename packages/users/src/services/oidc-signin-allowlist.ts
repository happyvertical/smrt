/**
 * OIDC sign-in allowlist (#6060).
 *
 * A deployment that shares an identity provider with other applications can
 * restrict who may sign in. The allowlist is configured under
 * `packages.users.auth.oidc.allowlist` and overridden per list by
 * `SMRT_USERS_OIDC_ALLOWED_*` environment variables. It is evaluated against
 * validated claims, before any profile, user, tenant, or session is created.
 *
 * No allowlist configured keeps the open behaviour. Once an allowlist exists
 * it fails closed: a person signs in only when they match at least one entry.
 *
 * @packageDocumentation
 */

import type { OidcClaims } from '../collections/UserCollection.js';

/** Sign-in allowlist as written in `packages.users.auth.oidc.allowlist`. */
export interface OidcSignInAllowlistConfig {
  /** Verified email addresses (case-insensitive). Needs `email_verified`. */
  emails?: string[];
  /**
   * Provider `sub` values (exact, case-sensitive). Write `<issuer>|<sub>` to
   * pin a subject to one issuer when several providers are configured.
   */
  subjects?: string[];
  /** Values of the groups claim; any one match admits the person. */
  groups?: string[];
  /** Claim that carries group names. Default `groups`. */
  groupsClaim?: string;
}

/** The effective allowlist after env overrides, with normalized entries. */
export interface ResolvedOidcSignInAllowlist {
  emails: ReadonlySet<string>;
  subjects: ReadonlySet<string>;
  groups: ReadonlySet<string>;
  groupsClaim: string;
}

export const DEFAULT_OIDC_GROUPS_CLAIM = 'groups';

/** Environment variables that override the config lists (comma separated). */
export const OIDC_ALLOWLIST_ENV = Object.freeze({
  emails: 'SMRT_USERS_OIDC_ALLOWED_EMAILS',
  subjects: 'SMRT_USERS_OIDC_ALLOWED_SUBJECTS',
  groups: 'SMRT_USERS_OIDC_ALLOWED_GROUPS',
  groupsClaim: 'SMRT_USERS_OIDC_GROUPS_CLAIM',
} as const);

type Env = Readonly<Record<string, string | undefined>>;

function splitList(raw: string | undefined): string[] | undefined {
  if (raw === undefined) return undefined;
  const items = raw
    .split(/[,\n]/u)
    .map((item) => item.trim())
    .filter(Boolean);
  return items.length > 0 ? items : undefined;
}

function cleanList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * Resolve the effective allowlist, or `null` when none is configured (the open
 * behaviour). An `allowlist` object present in config is an allowlist even
 * when every list is empty: that refuses everyone rather than silently
 * opening sign-in. A blank environment variable is "unset".
 */
export function resolveOidcSignInAllowlist(
  config: OidcSignInAllowlistConfig | undefined,
  env: Env = typeof process === 'undefined' ? {} : process.env,
): ResolvedOidcSignInAllowlist | null {
  const envEmails = splitList(env[OIDC_ALLOWLIST_ENV.emails]);
  const envSubjects = splitList(env[OIDC_ALLOWLIST_ENV.subjects]);
  const envGroups = splitList(env[OIDC_ALLOWLIST_ENV.groups]);
  // Any present value (null, a string, an array, an empty object) is a
  // declared allowlist: a malformed one must refuse, never silently open.
  const declared = config !== undefined;
  if (!declared && !envEmails && !envSubjects && !envGroups) return null;

  const claimName =
    env[OIDC_ALLOWLIST_ENV.groupsClaim]?.trim() ||
    (typeof config?.groupsClaim === 'string' && config.groupsClaim.trim()) ||
    DEFAULT_OIDC_GROUPS_CLAIM;

  return {
    emails: new Set(
      (envEmails ?? cleanList(config?.emails)).map((e) => e.toLowerCase()),
    ),
    subjects: new Set(envSubjects ?? cleanList(config?.subjects)),
    groups: new Set(envGroups ?? cleanList(config?.groups)),
    groupsClaim: claimName,
  };
}

/** What matched, for logs and tests. Never the claim values themselves. */
export type OidcAllowlistDecision =
  | { allowed: true; via: 'email' | 'subject' | 'group' }
  | { allowed: false; emailVerified: boolean };

/**
 * Decide whether validated claims may sign in. An email entry matches only
 * when the provider asserted `email_verified === true` for that address; an
 * absent or false flag never admits by email. Subject and group matches do not
 * depend on the email.
 */
export function evaluateOidcSignInAllowlist(
  allowlist: ResolvedOidcSignInAllowlist,
  claims: OidcClaims,
): OidcAllowlistDecision {
  const emailVerified = claims.email_verified === true;
  if (
    emailVerified &&
    typeof claims.email === 'string' &&
    allowlist.emails.has(claims.email.trim().toLowerCase())
  ) {
    return { allowed: true, via: 'email' };
  }
  if (
    claims.sub &&
    (allowlist.subjects.has(claims.sub) ||
      allowlist.subjects.has(`${claims.iss}|${claims.sub}`))
  ) {
    return { allowed: true, via: 'subject' };
  }
  if (claims.groups?.some((group) => allowlist.groups.has(group))) {
    return { allowed: true, via: 'group' };
  }
  return { allowed: false, emailVerified };
}

/** Read a groups claim (array of strings, or one string) from a payload. */
export function readGroupsClaim(
  payload: Record<string, unknown>,
  claimName: string,
): string[] | undefined {
  const raw = payload[claimName];
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  const groups = list
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean);
  return groups.length > 0 ? groups : undefined;
}
