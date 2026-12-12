/**
 * Repository model - SMRT wrapper for repository operations
 *
 * Provides persistent repository tracking with provider-agnostic operations.
 * Uses @happyvertical/repos SDK for actual API calls.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { getRepository } from '@happyvertical/repos';
import {
  ObjectRegistry,
  SmrtObject,
  type SmrtObjectOptions,
  smrt,
  toSnakeCase,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import { SYNC_THROTTLE_MS } from '../constants';
import {
  assertProviderTenantContext,
  callRepositoryProvider,
  getScopedRepositoryClient,
} from '../repository-client-scope';
import { resolveRepositoryToken } from '../repository-token';
import type {
  CreateIssueInput,
  CreatePRInput,
  IRepository,
  RepositoryCiState,
  RepositoryConfig,
  RepositoryProviderType,
  SDKRepository,
  SearchFilters,
  SyncOptions,
} from '../types';
import type { Issue } from './Issue';
import type { PullRequest } from './PullRequest';

const SDK_REPOSITORY_CLIENT_PROVIDERS: ReadonlySet<RepositoryConfig['type']> =
  new Set(['github', 'gitlab', 'bitbucket', 'azure']);

const cachedRepositoryClientKeys = new WeakMap<Repository, string>();
const providerSyncs = new WeakMap<object, Promise<void>>();

interface ActivePersistenceSaveGuardContext {
  readonly target: object;
  readonly guard: (data: Readonly<Record<string, unknown>>) => void;
  readonly parent: ActivePersistenceSaveGuardContext | undefined;
  active: boolean;
}

const persistenceSaveGuardStorage =
  new AsyncLocalStorage<ActivePersistenceSaveGuardContext>();

export async function runWithPersistenceSaveGuard<T>(
  target: object,
  guard: (data: Readonly<Record<string, unknown>>) => void,
  action: () => Promise<T>,
): Promise<T> {
  let guardFailure: unknown;
  const context: ActivePersistenceSaveGuardContext = {
    target,
    active: true,
    guard: (data) => {
      try {
        guard(data);
      } catch (error) {
        guardFailure = error;
        throw error;
      }
    },
    parent: persistenceSaveGuardStorage.getStore(),
  };
  try {
    return await persistenceSaveGuardStorage.run(context, action);
  } catch (error) {
    if (guardFailure !== undefined) {
      throw guardFailure;
    }
    throw error;
  } finally {
    context.active = false;
  }
}

export function runActivePersistenceSaveGuards(
  target: object,
  data: Readonly<Record<string, unknown>>,
): void {
  for (
    let current = persistenceSaveGuardStorage.getStore();
    current !== undefined;
    current = current.parent
  ) {
    if (current.active && current.target === target) {
      current.guard(data);
    }
  }
}

/** Serialize provider syncs that apply updates to the same mutable model. */
export async function runSerializedProviderSync<T>(
  target: object,
  action: () => Promise<T>,
): Promise<T> {
  for (
    let current = persistenceSaveGuardStorage.getStore();
    current;
    current = current.parent
  ) {
    if (current.active && current.target === target) {
      throw new Error('Cannot sync a model from its own provider save hook.');
    }
  }

  const previous = providerSyncs.get(target);
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  providerSyncs.set(target, promise);

  try {
    if (previous) await previous;
    return await action();
  } finally {
    release();
    if (providerSyncs.get(target) === promise) providerSyncs.delete(target);
  }
}

export function buildRepositoryClientCacheKey(repository: Repository): string {
  return JSON.stringify([
    repository.providerType,
    repository.tenantId,
    repository.owner,
    repository.name,
    repository.baseUrl,
    repository.tokenConfigKey,
  ]);
}

export function assertLiveRepositoryClientTarget(
  repository: Repository,
  expectedKey: string,
  client: IRepository,
): void {
  const scopedClient = getScopedRepositoryClient(repository);
  if (scopedClient) {
    if (
      scopedClient !== client ||
      buildRepositoryClientCacheKey(repository) !== expectedKey
    ) {
      throw new Error(
        'Repository provider or identity changed while operation was in progress.',
      );
    }
    return;
  }

  assertProviderTenantContext(repository.tenantId);
  if (!isSdkRepositoryClientProvider(repository.providerType)) {
    repository.clearClient();
    throw new Error(
      `Repository client operations are not supported for provider '${repository.providerType}'.`,
    );
  }

  if (buildRepositoryClientCacheKey(repository) !== expectedKey) {
    repository.clearClient();
    throw new Error(
      'Repository provider or identity changed while operation was in progress.',
    );
  }
}

export type RepositoryRemoteCreateOperation =
  | 'createIssue'
  | 'createPullRequest'
  | 'addComment'
  | 'createLabel';

export class RepositoryRemoteCreateReconciliationError<
  TRemote = unknown,
> extends Error {
  readonly operation: RepositoryRemoteCreateOperation;
  readonly remoteId: string;
  readonly remoteNumber?: number;
  readonly remoteResult: TRemote;

  constructor(options: {
    operation: RepositoryRemoteCreateOperation;
    remoteId: string;
    remoteNumber?: number;
    remoteResult: TRemote;
    cause: unknown;
  }) {
    const label =
      options.operation === 'createIssue'
        ? `issue${options.remoteNumber !== undefined ? ` #${options.remoteNumber}` : ''}`
        : options.operation === 'createPullRequest'
          ? `pull request${options.remoteNumber !== undefined ? ` #${options.remoteNumber}` : ''}`
          : options.operation === 'createLabel'
            ? 'label'
            : 'comment';
    super(
      `Remote ${label} (${options.remoteId}) was created, but local reconciliation failed; reconcile remote resource instead of blindly retrying.`,
      { cause: options.cause },
    );
    this.name = 'RepositoryRemoteCreateReconciliationError';
    this.operation = options.operation;
    this.remoteId = options.remoteId;
    this.remoteNumber = options.remoteNumber;
    this.remoteResult = options.remoteResult;
  }
}

export async function runWithLiveRepositoryClient<T, R = T>(
  repository: Repository,
  operation: (client: IRepository) => Promise<T>,
  onSuccess?: (result: T) => R | Promise<R>,
): Promise<R> {
  const expectedKey = buildRepositoryClientCacheKey(repository);
  const client = await repository.getClient();
  assertLiveRepositoryClientTarget(repository, expectedKey, client);
  const result = await callRepositoryProvider(repository.providerType, () =>
    operation(client),
  );
  assertLiveRepositoryClientTarget(repository, expectedKey, client);
  if (onSuccess) {
    return await onSuccess(result);
  }
  return result as unknown as R;
}

export function isSdkRepositoryClientProvider(
  provider: RepositoryProviderType,
): provider is RepositoryConfig['type'] {
  return SDK_REPOSITORY_CLIENT_PROVIDERS.has(
    provider as RepositoryConfig['type'],
  );
}

function parseHttpOrigin(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (
      (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
      parsed.username ||
      parsed.password
    ) {
      return null;
    }
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

function isGitHubHostUrl(raw: string): boolean {
  try {
    const host = new URL(raw).hostname.toLowerCase().replace(/\.+$/, '');
    return host === 'github.com' || host.endsWith('.github.com');
  } catch {
    return false;
  }
}

/**
 * Resolve a web root URL for a repository without fabricating a GitHub URL for
 * non-GitHub providers.
 */
export function resolveRepositoryWebUrl(repository: {
  providerType: RepositoryProviderType;
  owner: string;
  name: string;
  url: string;
  baseUrl: string;
}): string {
  const explicitUrl = repository.url.trim().replace(/\/+$/, '');
  const base = repository.baseUrl.trim().replace(/\/+$/, '');

  if (repository.providerType === 'github') {
    if (explicitUrl) {
      return explicitUrl;
    }
    const origin = base
      ? base.replace(/\/api\/v3$/i, '')
      : 'https://github.com';
    return `${origin}/${repository.owner}/${repository.name}`;
  }

  if (repository.providerType === 'forgejo') {
    const forgejoRoot = base ? base.replace(/\/api\/v1$/i, '') : '';
    const forgejoOrigin =
      forgejoRoot && !isGitHubHostUrl(forgejoRoot)
        ? parseHttpOrigin(forgejoRoot)
        : null;
    if (explicitUrl && !isGitHubHostUrl(explicitUrl)) {
      const explicitOrigin = parseHttpOrigin(explicitUrl);
      if (
        explicitOrigin &&
        (!forgejoOrigin || explicitOrigin === forgejoOrigin)
      ) {
        return explicitUrl;
      }
    }
    if (!forgejoRoot || !forgejoOrigin) {
      return '';
    }
    return `${forgejoRoot}/${repository.owner}/${repository.name}`;
  }

  if (explicitUrl && !isGitHubHostUrl(explicitUrl)) {
    return explicitUrl;
  }
  return '';
}

export interface RepositoryLookupOptions extends SmrtObjectOptions {
  providerType?: RepositoryProviderType;
}

export interface RepositoryOptions extends SmrtObjectOptions {
  owner?: string;
  name?: string;
  fullName?: string;
  description?: string;
  defaultBranch?: string;
  isPrivate?: boolean;
  providerType?: RepositoryProviderType;
  baseUrl?: string;
  tokenConfigKey?: string;
  tenantId?: string | null;
  url?: string;
  archived?: boolean;
  lastPushedAt?: Date | null;
  openPullRequestCount?: number;
  ciState?: RepositoryCiState;
  latestReleaseTag?: string;
  latestReleaseDate?: Date | null;
  latestReleaseUrl?: string;
  lastObservedAt?: Date | null;
  missingSince?: Date | null;
}

@TenantScoped({ mode: 'optional' })
@smrt({
  api: { include: ['list', 'get', 'create', 'update'] },
  mcp: { include: ['list', 'get', 'sync'] },
  // sync is an operator command invoked in-process via the CLI;
  // it intentionally isn't exposed over HTTP today.
  cli: { include: ['list', 'get', 'sync', 'create'], skipApiCheck: true },
  // One record per (tenant, provider, owner, name). Independent of any
  // project: project links (smrt#4906) attach by id without touching this key.
  indexes: [
    {
      name: 'repositories_tenant_provider_owner_name_key',
      columns: ['tenantId', 'providerType', 'owner', 'name'],
      unique: true,
    },
  ],
})
export class Repository extends SmrtObject {
  /**
   * Tenant ID for multi-tenant isolation
   */
  @tenantId({ nullable: true })
  tenantId: string | null = null;

  /**
   * Repository owner (organization or user)
   */
  owner: string = '';

  /**
   * Repository name
   */
  name: string = '';

  /**
   * Full name in owner/repo format
   */
  fullName: string = '';

  /**
   * Repository description
   */
  description: string = '';

  /**
   * Default branch name
   */
  defaultBranch: string = 'main';

  /**
   * Whether repository is private
   */
  isPrivate: boolean = false;

  /**
   * Repository provider type
   */
  providerType: RepositoryProviderType = 'github';

  /**
   * Base URL for self-hosted instances (GitHub Enterprise, GitLab self-hosted, etc.)
   */
  baseUrl: string = '';

  /**
   * Environment variable name or config key for token resolution
   * The token is NOT stored - only the key name is persisted
   */
  tokenConfigKey: string = 'GITHUB_TOKEN';

  /**
   * Last sync timestamp
   */
  lastSyncedAt: Date | null = null;

  /**
   * Web URL of the repository on the provider (set by organization sync)
   */
  url: string = '';

  /**
   * Whether the provider reports the repository as archived. Consumers hide
   * archived repositories by default.
   */
  archived: boolean = false;

  /**
   * Time of the last push, or null when never pushed / not yet observed
   */
  lastPushedAt: Date | null = null;

  /**
   * Open pull request count at the last observation
   */
  openPullRequestCount: number = 0;

  /**
   * Rolled-up CI state of the default-branch head commit. 'unknown' until
   * the first organization sync observes the repository.
   */
  ciState: RepositoryCiState = 'unknown';

  /**
   * Tag of the latest release, or empty when the repository has none
   */
  latestReleaseTag: string = '';

  /**
   * Publication time of the latest release
   */
  latestReleaseDate: Date | null = null;

  /**
   * Web URL of the latest release, or empty
   */
  latestReleaseUrl: string = '';

  /**
   * Last time an organization sync saw this repository in the provider
   * listing. Drives the organization-sync throttle.
   */
  lastObservedAt: Date | null = null;

  /**
   * Set when an organization sync no longer lists the repository (deleted,
   * transferred, or access lost); cleared when it reappears. Rows are kept so
   * links and history survive.
   */
  missingSince: Date | null = null;

  /**
   * Transient: Cached repository client (not persisted)
   */
  private _client?: IRepository;

  constructor(options: RepositoryOptions = {}) {
    super(options);
    if (options.owner !== undefined) this.owner = options.owner;
    if (options.name !== undefined) this.name = options.name;
    if (options.fullName !== undefined) this.fullName = options.fullName;
    if (options.description !== undefined)
      this.description = options.description;
    if (options.defaultBranch !== undefined)
      this.defaultBranch = options.defaultBranch;
    if (options.isPrivate !== undefined) this.isPrivate = options.isPrivate;
    if (options.providerType !== undefined)
      this.providerType = options.providerType;
    if (options.baseUrl !== undefined) this.baseUrl = options.baseUrl;
    if (options.tokenConfigKey !== undefined)
      this.tokenConfigKey = options.tokenConfigKey;
    else if (this.providerType === 'forgejo')
      this.tokenConfigKey = 'FORGEJO_TOKEN';
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.url !== undefined) this.url = options.url;
    if (options.archived !== undefined) this.archived = options.archived;
    if (options.lastPushedAt !== undefined)
      this.lastPushedAt = options.lastPushedAt;
    if (options.openPullRequestCount !== undefined)
      this.openPullRequestCount = options.openPullRequestCount;
    if (options.ciState !== undefined) this.ciState = options.ciState;
    if (options.latestReleaseTag !== undefined)
      this.latestReleaseTag = options.latestReleaseTag;
    if (options.latestReleaseDate !== undefined)
      this.latestReleaseDate = options.latestReleaseDate;
    if (options.latestReleaseUrl !== undefined)
      this.latestReleaseUrl = options.latestReleaseUrl;
    if (options.lastObservedAt !== undefined)
      this.lastObservedAt = options.lastObservedAt;
    if (options.missingSince !== undefined)
      this.missingSince = options.missingSince;
  }

  /**
   * Get the repository client, resolving token from config
   *
   * Token resolution order:
   * 1. Environment variable matching tokenConfigKey
   * 2. Module config value matching tokenConfigKey
   *
   * @returns Repository client for API operations
   * @throws Error if token cannot be resolved
   */
  async getClient(): Promise<IRepository> {
    const scopedClient = getScopedRepositoryClient(this);
    if (scopedClient) {
      return scopedClient;
    }

    assertProviderTenantContext(this.tenantId);
    if (!isSdkRepositoryClientProvider(this.providerType)) {
      this.clearClient();
      throw new Error(
        `Repository client operations are not supported for provider '${this.providerType}'.`,
      );
    }

    const clientKey = buildRepositoryClientCacheKey(this);
    if (this._client && cachedRepositoryClientKeys.get(this) === clientKey) {
      return this._client;
    }

    const token = resolveRepositoryToken(this.tokenConfigKey);

    const resolvedClient = await getRepository({
      type: this.providerType,
      owner: this.owner,
      repo: this.name,
      token,
      baseUrl: this.baseUrl || undefined,
    });

    const postAwaitScopedClient = getScopedRepositoryClient(this);
    if (postAwaitScopedClient) {
      return postAwaitScopedClient;
    }

    assertProviderTenantContext(this.tenantId);
    if (!isSdkRepositoryClientProvider(this.providerType)) {
      this.clearClient();
      throw new Error(
        `Repository client operations are not supported for provider '${this.providerType}'.`,
      );
    }

    if (buildRepositoryClientCacheKey(this) !== clientKey) {
      this.clearClient();
      return this.getClient();
    }

    this._client = resolvedClient;
    cachedRepositoryClientKeys.set(this, clientKey);

    return this._client;
  }

  /**
   * Clear the cached client (useful after token refresh)
   */
  clearClient(): void {
    this._client = undefined;
    cachedRepositoryClientKeys.delete(this);
  }

  protected override normalizePersistenceData(
    data: Readonly<Record<string, unknown>>,
  ): Record<string, unknown> | undefined {
    runActivePersistenceSaveGuards(this, data);
    return super.normalizePersistenceData(data);
  }

  /**
   * Sync repository metadata from the provider
   *
   * @param options - Sync options
   * @returns This repository with updated fields
   */
  async sync(options: SyncOptions = {}): Promise<this> {
    const expectedKey = buildRepositoryClientCacheKey(this);
    return runSerializedProviderSync(this, () => {
      if (buildRepositoryClientCacheKey(this) !== expectedKey) {
        throw new Error(
          'Repository provider or identity changed while operation was in progress.',
        );
      }
      return this.syncProviderMetadata(options);
    });
  }

  private async syncProviderMetadata(options: SyncOptions): Promise<this> {
    if (this.providerType === 'forgejo' && !getScopedRepositoryClient(this)) {
      throw new Error(
        "Repository client operations are not supported for provider 'forgejo'.",
      );
    }
    // Check if we recently synced (within 5 minutes)
    if (
      !options.force &&
      this.lastSyncedAt &&
      Date.now() - this.lastSyncedAt.getTime() < SYNC_THROTTLE_MS
    ) {
      return this;
    }

    const priorId = this.id;
    const priorSlug = this.slug;
    const priorRevision = this.updated_at;
    const expectedExistingId = this.id || undefined;
    const expectedProviderType = this.providerType;
    const expectedTenantId = this.tenantId ?? null;
    const expectedBaseUrl = this.baseUrl;
    const expectedTokenConfigKey = this.tokenConfigKey;
    const authorizedOwner = this.owner;
    const authorizedName = this.name;
    const expectedPreReadKey = buildRepositoryClientCacheKey(this);
    const client = await this.getClient();
    if ((this.id || undefined) !== expectedExistingId) {
      throw new Error(
        'Repository provider or identity changed while operation was in progress.',
      );
    }
    assertLiveRepositoryClientTarget(this, expectedPreReadKey, client);

    const repoData: SDKRepository = await callRepositoryProvider(
      expectedProviderType,
      () => client.getRepository(),
    );
    if ((this.id || undefined) !== expectedExistingId) {
      throw new Error(
        'Repository provider or identity changed while operation was in progress.',
      );
    }
    assertLiveRepositoryClientTarget(this, expectedPreReadKey, client);
    const usedScopedClient = getScopedRepositoryClient(this) === client;
    if (
      expectedProviderType === 'forgejo' &&
      (typeof repoData?.owner !== 'string' ||
        repoData.owner.toLowerCase() !== authorizedOwner.toLowerCase() ||
        typeof repoData.name !== 'string' ||
        repoData.name.toLowerCase() !== authorizedName.toLowerCase() ||
        typeof repoData.isPrivate !== 'boolean' ||
        (repoData.description != null &&
          typeof repoData.description !== 'string') ||
        (repoData.defaultBranch != null &&
          typeof repoData.defaultBranch !== 'string'))
    ) {
      throw new Error('Invalid Forgejo repository metadata.');
    }

    const priorSnapshot = {
      owner: this.owner,
      name: this.name,
      fullName: this.fullName,
      description: this.description,
      defaultBranch: this.defaultBranch,
      isPrivate: this.isPrivate,
      lastSyncedAt: this.lastSyncedAt,
    };
    const nextFullName = `${repoData.owner}/${repoData.name}`;
    const nextSyncedAt = new Date();

    this.owner = repoData.owner;
    this.name = repoData.name;
    this.fullName = nextFullName;
    const description =
      expectedProviderType === 'forgejo'
        ? (repoData.description ?? '')
        : repoData.description;
    const defaultBranch =
      expectedProviderType === 'forgejo'
        ? (repoData.defaultBranch ?? this.defaultBranch)
        : repoData.defaultBranch;
    this.description = description;
    this.defaultBranch = defaultBranch;
    this.isPrivate = repoData.isPrivate;
    this.lastSyncedAt = nextSyncedAt;

    try {
      await runWithPersistenceSaveGuard(
        this,
        (rowData) => {
          if (expectedExistingId !== undefined) {
            if (
              this.id !== expectedExistingId ||
              rowData.id !== expectedExistingId
            ) {
              throw new Error(
                'Repository provider or identity changed while operation was in progress.',
              );
            }
          } else if (
            typeof this.id !== 'string' ||
            this.id.length === 0 ||
            rowData.id !== this.id
          ) {
            throw new Error(
              'Repository provider or identity changed while operation was in progress.',
            );
          }

          // Re-verify the client against the original authorized owner/name paired
          // with live provider/tenant/baseUrl so canonical casing returned by the
          // provider is permitted while provider/tenant/baseUrl drift still rejects.
          const activeScopedClient = getScopedRepositoryClient({
            providerType: this.providerType,
            owner: authorizedOwner,
            name: authorizedName,
            tenantId: this.tenantId,
            baseUrl: this.baseUrl,
          });
          if (activeScopedClient) {
            if (
              activeScopedClient !== client ||
              this.providerType !== expectedProviderType ||
              this.baseUrl !== expectedBaseUrl ||
              this.tokenConfigKey !== expectedTokenConfigKey ||
              (this.tenantId ?? null) !== expectedTenantId
            ) {
              throw new Error(
                'Repository provider or identity changed while operation was in progress.',
              );
            }
          } else {
            if (!isSdkRepositoryClientProvider(this.providerType)) {
              this.clearClient();
              throw new Error(
                `Repository client operations are not supported for provider '${this.providerType}'.`,
              );
            }
            if (
              usedScopedClient ||
              this.providerType !== expectedProviderType ||
              this.baseUrl !== expectedBaseUrl ||
              this.tokenConfigKey !== expectedTokenConfigKey ||
              (this.tenantId ?? null) !== expectedTenantId
            ) {
              this.clearClient();
              throw new Error(
                'Repository provider or identity changed while operation was in progress.',
              );
            }
          }

          if (
            this.owner !== repoData.owner ||
            this.name !== repoData.name ||
            this.fullName !== nextFullName ||
            rowData.provider_type !== expectedProviderType ||
            rowData.owner !== repoData.owner ||
            rowData.name !== repoData.name ||
            rowData.full_name !== nextFullName ||
            rowData.base_url !== expectedBaseUrl ||
            rowData.token_config_key !== expectedTokenConfigKey ||
            (rowData.tenant_id ?? null) !== expectedTenantId
          ) {
            throw new Error(
              'Repository provider or identity changed while operation was in progress.',
            );
          }
        },
        () => this.save(),
      );
    } catch (error) {
      if (this.isPersisted && this.updated_at !== priorRevision) throw error;
      if (expectedExistingId === undefined && !this.isPersisted) {
        this.id = priorId;
        this.slug = priorSlug;
      }
      if (this.owner === repoData.owner) this.owner = priorSnapshot.owner;
      if (this.name === repoData.name) this.name = priorSnapshot.name;
      if (this.fullName === nextFullName)
        this.fullName = priorSnapshot.fullName;
      if (this.description === description)
        this.description = priorSnapshot.description;
      if (this.defaultBranch === defaultBranch)
        this.defaultBranch = priorSnapshot.defaultBranch;
      if (this.isPrivate === repoData.isPrivate)
        this.isPrivate = priorSnapshot.isPrivate;
      if (this.lastSyncedAt === nextSyncedAt)
        this.lastSyncedAt = priorSnapshot.lastSyncedAt;
      throw error;
    }
    return this;
  }

  /**
   * Get issues from this repository
   *
   * @param filters - Optional search filters
   * @returns Array of Issue objects (SMRT models)
   */
  async getIssues(filters?: SearchFilters): Promise<Issue[]> {
    const { IssueCollection } = await import('../collections/Issues');
    const collection = await IssueCollection.create(this.options);
    return await collection.discover({ repository: this, filters });
  }

  /**
   * Get pull requests from this repository
   *
   * @param filters - Optional search filters
   * @returns Array of PullRequest objects (SMRT models)
   */
  async getPullRequests(filters?: SearchFilters): Promise<PullRequest[]> {
    const { PullRequestCollection } = await import(
      '../collections/PullRequests'
    );
    const collection = await PullRequestCollection.create(this.options);
    return await collection.discover({ repository: this, filters });
  }

  /**
   * Options for an issue or pull request created from this repository: the
   * database connection and tenant context, without any of this repository's
   * own columns (identity, timestamps, data). A repository loaded from the database holds its row's
   * `id`/`slug` in `this.options`; spread into a new issue they would give
   * every issue the repository's primary key and slug, so each save would
   * overwrite the previous issue.
   */
  private childOptions(): Record<string, unknown> {
    const rest = { ...(this.options as Record<string, unknown>) };
    // Every column of the repository's own row goes, not just a known few: a
    // loaded repository's `created_at` (or any other field) would otherwise
    // be copied onto each new issue.
    const ownKeys = new Set([
      'id',
      'slug',
      'context',
      '_skipLoad',
      'created_at',
      'updated_at',
      'createdAt',
      'updatedAt',
    ]);
    for (const fieldName of ObjectRegistry.getFields(
      this.getResolvedQualifiedName(),
    ).keys()) {
      ownKeys.add(fieldName);
      ownKeys.add(toSnakeCase(fieldName));
    }
    // The tenant is context, not identity: issues belong to the
    // repository's tenant.
    ownKeys.delete('tenantId');
    ownKeys.delete('tenant_id');
    for (const key of ownKeys) delete rest[key];
    return rest;
  }

  /**
   * Create a new issue in this repository
   *
   * @param data - Issue creation data
   * @returns Created Issue (SMRT model)
   */
  async createIssue(data: CreateIssueInput): Promise<Issue> {
    const repositoryId = this.id ?? undefined;
    if (!repositoryId) {
      throw new Error('Repository must be saved before creating issues');
    }

    const expectedKey = buildRepositoryClientCacheKey(this);
    const client = await this.getClient();
    if ((this.id ?? undefined) !== repositoryId) {
      throw new Error(
        'Repository provider or identity changed while operation was in progress.',
      );
    }
    assertLiveRepositoryClientTarget(this, expectedKey, client);

    const { Issue, withIssueSaveGuard } = await import('./Issue');
    if ((this.id ?? undefined) !== repositoryId) {
      throw new Error(
        'Repository provider or identity changed while operation was in progress.',
      );
    }
    assertLiveRepositoryClientTarget(this, expectedKey, client);

    const created = await callRepositoryProvider(this.providerType, () =>
      client.createIssue(data),
    );

    try {
      if ((this.id ?? undefined) !== repositoryId) {
        throw new Error(
          'Repository provider or identity changed while operation was in progress.',
        );
      }
      assertLiveRepositoryClientTarget(this, expectedKey, client);

      const issue = new (ObjectRegistry.resolveEffectiveConstructor(Issue))({
        ...this.childOptions(),
        repositoryId,
        number: created.number,
        nodeId: created.id,
        title: created.title,
        body: created.body,
        state: created.state,
        author: created.author.login,
        labels: created.labels.map((l) => l.name),
        assignees: created.assignees.map((a) => a.login),
        commentsCount: created.commentsCount,
        lastSyncedAt: new Date(),
      });

      // Directly-constructed models must be initialized before save() can access
      // the database connection (SmrtCollection.create() does this internally).
      await issue.initialize();
      if ((this.id ?? undefined) !== repositoryId) {
        throw new Error(
          'Repository provider or identity changed while operation was in progress.',
        );
      }
      assertLiveRepositoryClientTarget(this, expectedKey, client);

      await withIssueSaveGuard(
        issue,
        (rowData) => {
          if (
            (this.id ?? undefined) !== repositoryId ||
            issue.repositoryId !== repositoryId ||
            rowData.repository_id !== repositoryId
          ) {
            throw new Error(
              'Repository provider or identity changed while operation was in progress.',
            );
          }
          assertLiveRepositoryClientTarget(this, expectedKey, client);
        },
        () => issue.save(),
      );
      return issue;
    } catch (cause) {
      throw cause instanceof RepositoryRemoteCreateReconciliationError
        ? cause
        : new RepositoryRemoteCreateReconciliationError({
            operation: 'createIssue',
            remoteId: created.id,
            remoteNumber: created.number,
            remoteResult: created,
            cause,
          });
    }
  }

  /**
   * Create a new pull request in this repository
   *
   * @param data - PR creation data
   * @returns Created PullRequest (SMRT model)
   */
  async createPullRequest(data: CreatePRInput): Promise<PullRequest> {
    const repositoryId = this.id ?? undefined;
    if (!repositoryId) {
      throw new Error('Repository must be saved before creating pull requests');
    }

    const expectedKey = buildRepositoryClientCacheKey(this);
    const client = await this.getClient();
    if ((this.id ?? undefined) !== repositoryId) {
      throw new Error(
        'Repository provider or identity changed while operation was in progress.',
      );
    }
    assertLiveRepositoryClientTarget(this, expectedKey, client);

    const { withIssueSaveGuard } = await import('./Issue');
    const { PullRequest } = await import('./PullRequest');
    if ((this.id ?? undefined) !== repositoryId) {
      throw new Error(
        'Repository provider or identity changed while operation was in progress.',
      );
    }
    assertLiveRepositoryClientTarget(this, expectedKey, client);

    const created = await callRepositoryProvider(this.providerType, () =>
      client.createPullRequest(data),
    );

    try {
      if ((this.id ?? undefined) !== repositoryId) {
        throw new Error(
          'Repository provider or identity changed while operation was in progress.',
        );
      }
      assertLiveRepositoryClientTarget(this, expectedKey, client);

      const pr = new (ObjectRegistry.resolveEffectiveConstructor(PullRequest))({
        ...this.childOptions(),
        repositoryId,
        number: created.number,
        nodeId: created.id,
        title: created.title,
        body: created.body,
        state: created.state,
        author: created.author.login,
        labels: created.labels.map((l) => l.name),
        assignees: created.assignees.map((a) => a.login),
        commentsCount: created.commentsCount,
        headRef: created.headRef,
        baseRef: created.baseRef,
        merged: created.merged,
        draft: created.draft,
        lastSyncedAt: new Date(),
      });

      // Directly-constructed models must be initialized before save() can access
      // the database connection (SmrtCollection.create() does this internally).
      await pr.initialize();
      if ((this.id ?? undefined) !== repositoryId) {
        throw new Error(
          'Repository provider or identity changed while operation was in progress.',
        );
      }
      assertLiveRepositoryClientTarget(this, expectedKey, client);

      await withIssueSaveGuard(
        pr,
        (rowData) => {
          if (
            (this.id ?? undefined) !== repositoryId ||
            pr.repositoryId !== repositoryId ||
            rowData.repository_id !== repositoryId
          ) {
            throw new Error(
              'Repository provider or identity changed while operation was in progress.',
            );
          }
          assertLiveRepositoryClientTarget(this, expectedKey, client);
        },
        () => pr.save(),
      );
      return pr;
    } catch (cause) {
      throw cause instanceof RepositoryRemoteCreateReconciliationError
        ? cause
        : new RepositoryRemoteCreateReconciliationError({
            operation: 'createPullRequest',
            remoteId: created.id,
            remoteNumber: created.number,
            remoteResult: created,
            cause,
          });
    }
  }

  /**
   * Check if this repository has any open issues matching criteria
   *
   * @param criteria - Natural language description of what to check
   * @returns True if matching issues exist
   */
  async hasOpenIssuesMatching(criteria: string): Promise<boolean> {
    const issues = await this.getIssues({ state: 'open' });
    if (issues.length === 0) return false;

    return await this.is(
      `This repository has open issues matching: ${criteria}. ` +
        `Current open issues: ${issues.map((i) => `#${i.number}: ${i.title}`).join(', ')}`,
    );
  }

  /**
   * Generate a summary of repository activity
   *
   * @returns AI-generated summary
   */
  async summarizeActivity(): Promise<string> {
    const issues = await this.getIssues({ state: 'open', limit: 10 });
    const prs = await this.getPullRequests({ state: 'open', limit: 10 });

    return await this.do(
      `Summarize the current activity in this repository. ` +
        `Open issues: ${issues.map((i) => `#${i.number}: ${i.title}`).join(', ')}. ` +
        `Open PRs: ${prs.map((p) => `#${p.number}: ${p.title}`).join(', ')}.`,
    );
  }

  /**
   * Get repository by owner and name
   *
   * @param owner - Repository owner
   * @param name - Repository name
   * @param options - Additional options
   * @returns Repository or null if not found
   */
  static async getByFullName(
    owner: string,
    name: string,
    options: RepositoryLookupOptions = {},
  ): Promise<Repository | null> {
    const { providerType, ...collectionOptions } = options;
    const { RepositoryCollection } = await import(
      '../collections/Repositories'
    );
    const collection = await RepositoryCollection.create(collectionOptions);
    return await collection.findByFullName(owner, name, providerType);
  }
}
