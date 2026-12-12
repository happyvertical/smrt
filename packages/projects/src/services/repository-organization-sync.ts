/**
 * Organization-wide repository sync.
 *
 * Lists every repository of an owner through `@happyvertical/repos`, upserts
 * one tenant-scoped `Repository` row per listed repository, carries the
 * archived flag and the activity snapshot, and marks rows the provider no
 * longer lists. Idempotent, throttled, and safe for a scheduled job: it opens
 * no transaction (a nested `transaction()` takes a new pooled connection, not
 * a savepoint), so a failure leaves earlier rows saved and a rerun converges.
 */

import {
  getCurrentTenant,
  isSystemContext,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { RepositoryCollection } from '../collections/Repositories';
import { SYNC_THROTTLE_MS } from '../constants';
import type { Repository } from '../models/Repository';
import { callRepositoryProvider } from '../repository-client-scope';
import { resolveRepositoryToken } from '../repository-token';
import type { RepositoryCiState, RepositoryProviderType } from '../types';

/** Latest release as reported by the organization listing. */
export interface OrganizationRepositoryRelease {
  tag: string;
  publishedAt: string | null;
  url: string;
}

/**
 * One repository of an organization listing. Structurally compatible with
 * `GitHubRepositorySummary` from `@happyvertical/repos`.
 */
export interface OrganizationRepositorySummary {
  owner: string;
  name: string;
  description: string | null;
  defaultBranch: string | null;
  url: string;
  isPrivate: boolean;
  archived: boolean;
  pushedAt: string | null;
  openPullRequestCount: number;
  latestRelease: OrganizationRepositoryRelease | null;
  ciState: RepositoryCiState;
}

/** Input handed to an {@link OrganizationRepositoryLister}. */
export interface OrganizationRepositoryListInput {
  owner: string;
  /** Resolved read-only token. */
  token: string;
  baseUrl?: string;
  signal?: AbortSignal;
}

/**
 * Lists the repositories of an organization. The default implementation is
 * `listOrganizationRepositories` from `@happyvertical/repos`; tests and
 * alternative providers inject their own. The lister must collect every
 * page before returning; a failed or partial traversal must reject.
 */
export type OrganizationRepositoryLister = (
  input: OrganizationRepositoryListInput,
) => Promise<{ repositories: OrganizationRepositorySummary[] }>;

/** Options for {@link syncOrganizationRepositories}. */
export interface SyncOrganizationOptions {
  /** Organization (or user) login to list. */
  owner: string;
  /** Env var / module config key holding a read-only token. Default `FORGEJO_TOKEN` for Forgejo or `GITHUB_TOKEN`. */
  tokenConfigKey?: string;
  /** Provider. Non-GitHub providers require an injected lister. */
  providerType?: RepositoryProviderType;
  /** API base URL for self-hosted providers. */
  baseUrl?: string;
  /** Run inside this tenant's context. An active tenant requires system authorization to switch. */
  tenantId?: string;
  /** Ignore the {@link SYNC_THROTTLE_MS} throttle. */
  force?: boolean;
  /** Throttle window in ms. Defaults to {@link SYNC_THROTTLE_MS}. */
  throttleMs?: number;
  /** Lister override (tests, alternative providers). */
  lister?: OrganizationRepositoryLister;
  /** Clock override for tests. */
  now?: () => Date;
  signal?: AbortSignal;
}

/** Outcome of one organization sync. */
export interface SyncOrganizationResult {
  owner: string;
  /** True when no listing was made. */
  skipped: boolean;
  /** Why nothing was listed, or why vanish detection was withheld. */
  reason?: 'throttled' | 'empty-listing';
  /** Repositories in the provider listing. */
  listed: number;
  created: number;
  updated: number;
  /** Listed repositories currently archived. */
  archived: number;
  /** Rows newly marked missing by this run. */
  vanished: number;
  /** Rows that were missing and are listed again. */
  restored: number;
}

/**
 * Default lister: `listOrganizationRepositories` from `@happyvertical/repos`
 * (released in 0.111.11). Resolved lazily so older SDKs fail with a clear
 * message instead of an import error.
 */
export const defaultOrganizationRepositoryLister: OrganizationRepositoryLister =
  async (input) => {
    const sdk = (await import('@happyvertical/repos')) as unknown as {
      listOrganizationRepositories?: (options: {
        owner: string;
        token?: string;
        baseUrl?: string;
        signal?: AbortSignal;
      }) => Promise<{ repositories: OrganizationRepositorySummary[] }>;
    };
    if (typeof sdk.listOrganizationRepositories !== 'function') {
      throw new Error(
        'Organization sync requires @happyvertical/repos >= 0.111.11 (listOrganizationRepositories).',
      );
    }
    return sdk.listOrganizationRepositories({
      owner: input.owner,
      token: input.token,
      baseUrl: input.baseUrl,
      signal: input.signal,
    });
  };

const sameOwner = (a: string, b: string): boolean =>
  a.toLowerCase() === b.toLowerCase();

/** Case-insensitive identity: GitHub logins and names ignore case. */
const rowKey = (owner: string, name: string): string =>
  `${owner}/${name}`.toLowerCase();

function toDate(value: string | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function summaryFields(
  s: OrganizationRepositorySummary,
  fallbackBranch?: string,
) {
  return {
    owner: s.owner,
    name: s.name,
    fullName: `${s.owner}/${s.name}`,
    description: s.description ?? '',
    defaultBranch: s.defaultBranch ?? fallbackBranch ?? 'main',
    isPrivate: s.isPrivate,
    url: s.url,
    archived: s.archived,
    lastPushedAt: toDate(s.pushedAt),
    openPullRequestCount: s.openPullRequestCount,
    ciState: s.ciState,
    latestReleaseTag: s.latestRelease?.tag ?? '',
    latestReleaseDate: toDate(s.latestRelease?.publishedAt ?? null),
    latestReleaseUrl: s.latestRelease?.url ?? '',
    missingSince: null,
  };
}

/** Validate the full Forgejo snapshot before any row is written or marked missing. */
function readForgejoListing(
  listing: { repositories: OrganizationRepositorySummary[] },
  owner: string,
  baseUrl: string,
): OrganizationRepositorySummary[] {
  const origin = new URL(baseUrl).origin;
  if (!Array.isArray(listing?.repositories)) {
    throw new Error('Invalid Forgejo organization listing.');
  }
  return listing.repositories.map((summary) => {
    if (
      typeof summary?.owner !== 'string' ||
      !sameOwner(summary.owner, owner) ||
      typeof summary.name !== 'string' ||
      !summary.name.trim() ||
      typeof summary.url !== 'string' ||
      parseForgejoBaseUrl(summary.url)?.origin !== origin ||
      typeof summary.isPrivate !== 'boolean' ||
      typeof summary.archived !== 'boolean' ||
      !Number.isSafeInteger(summary.openPullRequestCount) ||
      summary.openPullRequestCount < 0 ||
      (summary.description != null &&
        typeof summary.description !== 'string') ||
      (summary.defaultBranch != null &&
        typeof summary.defaultBranch !== 'string') ||
      (summary.pushedAt != null && typeof summary.pushedAt !== 'string') ||
      (summary.latestRelease != null &&
        (typeof summary.latestRelease.tag !== 'string' ||
          parseForgejoBaseUrl(summary.latestRelease.url)?.origin !== origin ||
          (summary.latestRelease.publishedAt != null &&
            typeof summary.latestRelease.publishedAt !== 'string')))
    ) {
      throw new Error('Invalid Forgejo organization listing.');
    }
    const { ciState } = summary;
    return {
      ...summary,
      ciState:
        ciState === 'success' ||
        ciState === 'failure' ||
        ciState === 'pending' ||
        ciState === 'none'
          ? ciState
          : 'unknown',
    };
  });
}

function parseForgejoBaseUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    if (
      (url.protocol !== 'http:' && url.protocol !== 'https:') ||
      url.username ||
      url.password
    )
      return null;
    const host = url.hostname.toLowerCase().replace(/\.+$/, '');
    return host === 'github.com' || host.endsWith('.github.com') ? null : url;
  } catch {
    return null;
  }
}

function applySummary(
  repo: Repository,
  s: OrganizationRepositorySummary,
): void {
  Object.assign(repo, summaryFields(s, repo.defaultBranch));
}

/**
 * Sync every repository of an organization into `Repository` rows.
 *
 * - Upserts by (tenant, provider, owner, name); a rerun with an unchanged
 *   listing creates nothing.
 * - Sets `archived` and the activity snapshot from the listing.
 * - Rows of the same owner that the listing no longer contains get
 *   `missingSince`; they come back (cleared) if listed again. Repositories of
 *   other owners (added by name) are never touched. Vanish detection is
 *   withheld when the listing is empty, since that usually means lost access.
 * - Throttled by `lastObservedAt` once a pass has completed; a pass that
 *   failed midway is retried immediately.
 * - Scoped to the ambient tenant (or `tenantId`); with no tenant context only
 *   global (null-tenant) rows are read or written.
 * - Owner and name match case-insensitively; stored casing follows the provider.
 *
 * @param collection - Repository collection (tenant scope comes from context)
 * @param input - See {@link SyncOrganizationOptions}
 */
export async function syncOrganizationRepositories(
  collection: RepositoryCollection,
  input: SyncOrganizationOptions,
): Promise<SyncOrganizationResult> {
  // Keep the destination and credential selection together across async work.
  const tenantId = input.tenantId;
  const options = {
    owner: input.owner,
    providerType: input.providerType,
    baseUrl: input.baseUrl,
    tokenConfigKey: input.tokenConfigKey,
    force: input.force,
    throttleMs: input.throttleMs,
    lister: input.lister,
    now: input.now,
    signal: input.signal,
  };
  if (tenantId) {
    const activeTenant = getCurrentTenant();
    if (
      activeTenant &&
      activeTenant.tenantId !== tenantId &&
      !isSystemContext()
    ) {
      throw new Error(
        'Organization sync does not match the active tenant context.',
      );
    }
    return withTenant({ tenantId }, () =>
      syncOrganizationInContext(collection, options),
    );
  }
  return syncOrganizationInContext(collection, options);
}

async function syncOrganizationInContext(
  collection: RepositoryCollection,
  options: Omit<SyncOrganizationOptions, 'tenantId'>,
): Promise<SyncOrganizationResult> {
  const owner = options.owner?.trim();
  if (!owner) throw new Error('syncOrganization requires an owner');
  const providerType = options.providerType ?? 'github';
  if (providerType !== 'github' && !options.lister) {
    throw new Error(
      `Organization listing is not implemented for provider '${providerType}'.`,
    );
  }
  const forgejoBase =
    providerType === 'forgejo'
      ? parseForgejoBaseUrl(options.baseUrl ?? '')
      : null;
  if (
    providerType === 'forgejo' &&
    (!forgejoBase || forgejoBase.search || forgejoBase.hash)
  ) {
    throw new Error(
      'Forgejo organization sync requires a valid Forgejo API base URL.',
    );
  }
  const clock = options.now ?? (() => new Date());
  const result: SyncOrganizationResult = {
    owner,
    skipped: false,
    listed: 0,
    created: 0,
    updated: 0,
    archived: 0,
    vanished: 0,
    restored: 0,
  };

  // Rows of exactly this tenant. Under a tenant context the query is already
  // filtered; with no context (system/scheduled run) an optional-scope query
  // spans every tenant, so restrict to the global (null-tenant) rows rather
  // than reading or mutating another tenant's records.
  const scopeTenantId = getCurrentTenant()?.tenantId ?? null;
  const existing = (await collection.list({ where: { providerType } })).filter(
    (r) => sameOwner(r.owner, owner) && (r.tenantId ?? null) === scopeTenantId,
  );

  if (
    forgejoBase &&
    existing.some(
      (repo) =>
        parseForgejoBaseUrl(repo.baseUrl)?.origin !== forgejoBase.origin,
    )
  ) {
    throw new Error(
      'Forgejo organization sync does not match the stored repository host.',
    );
  }
  const throttleMs = options.throttleMs ?? SYNC_THROTTLE_MS;
  if (!options.force && existing.length > 0) {
    const newest = Math.max(
      0,
      ...existing.map((r) => r.lastObservedAt?.getTime() ?? 0),
    );
    // lastObservedAt is stamped only after a pass completes, so a failed
    // partial run is never throttled.
    if (newest > 0 && clock().getTime() - newest < throttleMs) {
      return { ...result, skipped: true, reason: 'throttled' };
    }
  }

  const tokenConfigKey =
    options.tokenConfigKey ??
    (providerType === 'forgejo' ? 'FORGEJO_TOKEN' : 'GITHUB_TOKEN');
  const lister = options.lister ?? defaultOrganizationRepositoryLister;
  const listing = await callRepositoryProvider(providerType, () =>
    lister({
      owner,
      token: resolveRepositoryToken(tokenConfigKey),
      baseUrl: options.baseUrl,
      signal: options.signal,
    }),
  );
  const summaries = forgejoBase
    ? readForgejoListing(listing, owner, forgejoBase.href)
    : listing.repositories;

  const now = clock();
  const byKey = new Map(existing.map((r) => [rowKey(r.owner, r.name), r]));
  const seen = new Set<string>();
  const touched: Repository[] = [];

  for (const summary of summaries) {
    const key = rowKey(summary.owner, summary.name);
    if (seen.has(key)) continue;
    seen.add(key);
    let repo = byKey.get(key);
    if (repo) {
      if (repo.missingSince) result.restored++;
      applySummary(repo, summary);
      result.updated++;
    } else {
      // create() persists immediately: the first row written must already
      // carry its real identity, or a failed follow-up save would strand an
      // empty-identity placeholder that breaks the unique index on retry.
      repo = await collection.create({
        providerType,
        tokenConfigKey,
        baseUrl: options.baseUrl ?? '',
        ...summaryFields(summary),
      });
      result.created++;
    }
    if (summary.archived) result.archived++;
    await repo.save();
    touched.push(repo);
  }
  result.listed = seen.size;

  if (seen.size === 0) {
    return { ...result, reason: 'empty-listing' };
  }
  for (const repo of existing) {
    if (seen.has(rowKey(repo.owner, repo.name)) || repo.missingSince) continue;
    repo.missingSince = now;
    await repo.save();
    result.vanished++;
  }
  // Completion stamp: drives the throttle, so it is written last.
  for (const repo of touched) {
    repo.lastObservedAt = now;
    repo.lastSyncedAt = now;
    await repo.save();
  }
  return result;
}
