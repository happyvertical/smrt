import { getProject } from '@happyvertical/projects';
import { getModuleConfig } from '@happyvertical/smrt-config';
import {
  field,
  foreignKey,
  SmrtObject,
  type SmrtObjectOptions,
  type SmrtSaveOptions,
  smrt,
} from '@happyvertical/smrt-core';
import {
  getCurrentTenant,
  isSystemContext,
  TenantScoped,
  tenantId,
} from '@happyvertical/smrt-tenancy';
import { SYNC_THROTTLE_MS } from '../constants';
import { assertProjectTenant } from '../project-scope.js';
import { assertProviderTenantContext } from '../repository-client-scope';
import type {
  IProject,
  ItemFilters,
  ProjectConfig,
  ProjectField,
  ProjectItem,
  ProjectProviderType,
  ProjectStatus,
  SDKProject,
  SyncOptions,
} from '../types';
import type { Issue } from './Issue';
import type { PullRequest } from './PullRequest';
import {
  buildRepositoryClientCacheKey,
  type Repository,
  runActivePersistenceSaveGuards,
  runSerializedProviderSync,
  runWithPersistenceSaveGuard,
} from './Repository';

const SDK_PROJECT_CLIENT_PROVIDERS: ReadonlySet<ProjectConfig['type']> =
  new Set(['github', 'jira', 'linear', 'zenhub']);

const cachedBoardClientKeys = new WeakMap<ProjectBoard, string>();

export function isSdkProjectClientProvider(
  provider: ProjectProviderType,
): provider is ProjectConfig['type'] {
  return SDK_PROJECT_CLIENT_PROVIDERS.has(provider as ProjectConfig['type']);
}

function buildBoardClientCacheKey(board: ProjectBoard): string {
  return JSON.stringify([
    board.providerType,
    board.tenantId,
    board.projectId,
    board.providerProjectId,
    board.tokenConfigKey,
    board.statusFieldId,
    board.statusOptions,
  ]);
}

function assertLiveBoardClientTarget(
  board: ProjectBoard,
  expectedKey: string,
  expectedClient?: IProject,
): void {
  assertProviderTenantContext(board.tenantId);
  if (!isSdkProjectClientProvider(board.providerType)) {
    board.clearClient();
    throw new Error(
      `Project board client operations are not supported for provider '${board.providerType}'.`,
    );
  }

  if (
    buildBoardClientCacheKey(board) !== expectedKey ||
    (expectedClient !== undefined &&
      cachedBoardClientKeys.get(board) !== expectedKey)
  ) {
    board.clearClient();
    throw new Error(
      'Project provider or identity changed while operation was in progress.',
    );
  }
}

async function runWithLiveBoardClient<T, R = T>(
  board: ProjectBoard,
  operation: (client: IProject) => Promise<T>,
  onSuccess?: (result: T) => R | Promise<R>,
): Promise<R> {
  const priorId = board.id;
  const priorSlug = board.slug;
  const expectedExistingId = board.id || undefined;
  const expectedProviderType = board.providerType;
  const expectedProjectId = board.projectId;
  const expectedProviderProjectId = board.providerProjectId;
  const expectedTokenConfigKey = board.tokenConfigKey;
  const expectedTenantId = board.tenantId ?? null;
  const expectedKey = buildBoardClientCacheKey(board);
  const client = await board.getClient();
  if ((board.id || undefined) !== expectedExistingId) {
    throw new Error(
      'Project provider or identity changed while operation was in progress.',
    );
  }
  assertLiveBoardClientTarget(board, expectedKey, client);
  const result = await operation(client);
  if ((board.id || undefined) !== expectedExistingId) {
    throw new Error(
      'Project provider or identity changed while operation was in progress.',
    );
  }
  assertLiveBoardClientTarget(board, expectedKey, client);
  if (onSuccess) {
    try {
      return await runWithPersistenceSaveGuard(
        board,
        (rowData) => {
          if (expectedExistingId !== undefined) {
            if (
              board.id !== expectedExistingId ||
              rowData.id !== expectedExistingId
            ) {
              throw new Error(
                'Project provider or identity changed while operation was in progress.',
              );
            }
          } else if (
            typeof board.id !== 'string' ||
            board.id.length === 0 ||
            rowData.id !== board.id
          ) {
            throw new Error(
              'Project provider or identity changed while operation was in progress.',
            );
          }
          assertLiveBoardClientTarget(board, expectedKey, client);
          if (
            rowData.provider_type !== expectedProviderType ||
            rowData.project_id !== expectedProjectId ||
            rowData.provider_project_id !== expectedProviderProjectId ||
            rowData.token_config_key !== expectedTokenConfigKey ||
            (rowData.tenant_id ?? null) !== expectedTenantId
          ) {
            throw new Error(
              'Project provider or identity changed while operation was in progress.',
            );
          }
        },
        async () => onSuccess(result),
      );
    } catch (error) {
      if (expectedExistingId === undefined && !board.isPersisted) {
        board.id = priorId;
        board.slug = priorSlug;
      }
      throw error;
    }
  }
  return result as unknown as R;
}

interface CheckedBoardItemSnapshot {
  nodeId: string;
  itemTenantId: string | null;
  hasRepository: boolean;
  repositoryId: string;
  repository: Repository | null;
  repositoryKey: string | null;
}

function assertBoardItemTenantAccess(
  board: ProjectBoard,
  item: Issue | PullRequest,
  repository: Repository | null,
): void {
  if (isSystemContext()) {
    return;
  }

  const boardTenantId = board.tenantId ?? null;
  const itemTenantId = item.tenantId ?? null;
  const repositoryTenantId = repository?.tenantId ?? null;

  assertProviderTenantContext(boardTenantId);
  assertProviderTenantContext(itemTenantId);
  if (repository) {
    assertProviderTenantContext(repositoryTenantId);
  }

  if (
    (boardTenantId === null &&
      (itemTenantId !== null || repositoryTenantId !== null)) ||
    (boardTenantId !== null &&
      ((itemTenantId !== null && itemTenantId !== boardTenantId) ||
        (repositoryTenantId !== null && repositoryTenantId !== boardTenantId)))
  ) {
    throw new Error(
      'Project item or repository does not match the project tenant.',
    );
  }

  if (
    itemTenantId !== null &&
    repositoryTenantId !== null &&
    itemTenantId !== repositoryTenantId
  ) {
    throw new Error('Project item does not match its repository tenant.');
  }
}

async function captureCompatibleBoardItem(
  board: ProjectBoard,
  item: Issue | PullRequest,
  options: { requireNodeId?: boolean } = {},
): Promise<CheckedBoardItemSnapshot> {
  const nodeId = item.nodeId || '';
  if (options.requireNodeId && !nodeId) {
    throw new Error('Item must have a nodeId (sync the item first)');
  }

  const itemTenantId = item.tenantId ?? null;
  assertBoardItemTenantAccess(board, item, null);

  const hasRepo =
    typeof item.hasRepository === 'function' && item.hasRepository();
  if (!hasRepo) {
    return {
      nodeId,
      itemTenantId,
      hasRepository: false,
      repositoryId: item.repositoryId || '',
      repository: null,
      repositoryKey: null,
    };
  }

  const expectedRepositoryId = item.repositoryId;
  const repository = await item.getRepository();
  if (
    !item.repositoryId ||
    item.repositoryId !== expectedRepositoryId ||
    repository.id !== item.repositoryId ||
    (item.nodeId || '') !== nodeId ||
    (item.tenantId ?? null) !== itemTenantId
  ) {
    throw new Error(
      'Project item repository or identity changed while board operation was in progress.',
    );
  }
  assertBoardItemTenantAccess(board, item, repository);
  if ((repository.providerType as string) !== (board.providerType as string)) {
    throw new Error(
      `Project board provider '${board.providerType}' does not support items from '${repository.providerType}' repositories.`,
    );
  }

  return {
    nodeId,
    itemTenantId,
    hasRepository: true,
    repositoryId: expectedRepositoryId,
    repository,
    repositoryKey: buildRepositoryClientCacheKey(repository),
  };
}

function assertUnchangedBoardItem(
  board: ProjectBoard,
  item: Issue | PullRequest,
  snapshot: CheckedBoardItemSnapshot,
): void {
  const currentHasRepo =
    typeof item.hasRepository === 'function' && item.hasRepository();
  if (
    (item.nodeId || '') !== snapshot.nodeId ||
    (item.tenantId ?? null) !== snapshot.itemTenantId ||
    currentHasRepo !== snapshot.hasRepository ||
    (item.repositoryId || '') !== snapshot.repositoryId
  ) {
    throw new Error(
      'Project item repository or identity changed while board operation was in progress.',
    );
  }

  assertBoardItemTenantAccess(board, item, snapshot.repository);

  if (snapshot.repository) {
    if (
      (snapshot.repository.providerType as string) !==
      (board.providerType as string)
    ) {
      throw new Error(
        `Project board provider '${board.providerType}' does not support items from '${snapshot.repository.providerType}' repositories.`,
      );
    }
    if (
      buildRepositoryClientCacheKey(snapshot.repository) !==
      snapshot.repositoryKey
    ) {
      throw new Error(
        'Project item repository or identity changed while board operation was in progress.',
      );
    }
  }
}

export interface ProjectBoardOptions extends SmrtObjectOptions {
  projectId?: string;
  providerProjectId?: string;
  projectNumber?: number;
  title?: string;
  description?: string;
  owner?: string;
  url?: string;
  providerType?: ProjectProviderType;
  tokenConfigKey?: string;
  statuses?: ProjectStatus[];
  fields?: ProjectField[];
  statusFieldId?: string;
  statusOptions?: Record<string, string>;
  lastSyncedAt?: Date | null;
  tenantId?: string | null;
  isDefault?: boolean;
}

/** A tracker board linked to a project. */
@TenantScoped({ mode: 'optional' })
@smrt({
  tableName: 'project_boards',
  api: false,
  mcp: false,
  cli: false,
})
export class ProjectBoard extends SmrtObject {
  /**
   * Tenant ID for multi-tenant isolation
   */
  @tenantId({ nullable: true })
  tenantId: string | null = null;

  /** Canonical project UUID. */
  @foreignKey('Project', {
    required: true,
    requiredFor: 'identity',
    onDelete: 'CASCADE',
    constraint: { engines: ['postgres', 'sqlite'] },
    description: 'The project this board belongs to.',
  })
  projectId: string = '';

  @field({
    description: 'The identifier assigned to the board by the tracker.',
  })
  providerProjectId: string = '';

  @field({ description: 'Use this board when no specific board is chosen.' })
  isDefault: boolean = false;

  @field({ description: 'The number the tracker displays for this board.' })
  projectNumber: number = 0;

  @field({ description: 'The name the tracker shows for this board.' })
  title: string = '';

  @field({ description: 'What the board is used for.' })
  description: string = '';

  @field({
    description:
      'The person or organization that owns the board in the tracker.',
  })
  owner: string = '';

  @field({ description: 'A link to open the board in the tracker.' })
  url: string = '';

  @field({ description: 'The service that hosts the board.' })
  providerType: ProjectProviderType = 'github';

  @field({
    description:
      'The name of the setting that supplies the board connection credential.',
  })
  tokenConfigKey: string = 'GITHUB_TOKEN';

  @field({ description: 'The stages available for work on this board.' })
  statuses: ProjectStatus[] = [];

  @field({
    description:
      'Extra information the tracker records for items on this board.',
  })
  fields: ProjectField[] = [];

  @field({
    description: 'The tracker field that determines which stage an item is in.',
  })
  statusFieldId: string = '';

  @field({
    description:
      'Pairs each displayed stage with its corresponding tracker option.',
  })
  statusOptions: Record<string, string> = {};

  @field({
    description:
      'When the board information was last refreshed from the tracker.',
  })
  lastSyncedAt: Date | null = null;

  /**
   * Transient: Cached project client (not persisted)
   */
  private _client?: IProject;
  #binding?: { projectId: string; tenantId: string | null };
  #activeSaveOwners: Array<{
    projectId: string;
    tenantId: string | null;
    installed?: { projectId: string; tenantId: string | null };
  }> = [];

  constructor(options: ProjectBoardOptions = {}) {
    super(options);
    if (options.projectId !== undefined) this.projectId = options.projectId;
    if (options.projectNumber !== undefined)
      this.projectNumber = options.projectNumber;
    if (options.title !== undefined) this.title = options.title;
    if (options.description !== undefined)
      this.description = options.description;
    if (options.owner !== undefined) this.owner = options.owner;
    if (options.url !== undefined) this.url = options.url;
    if (options.providerType !== undefined)
      this.providerType = options.providerType;
    if (options.tokenConfigKey !== undefined)
      this.tokenConfigKey = options.tokenConfigKey;
    else if (this.providerType === 'forgejo')
      this.tokenConfigKey = 'FORGEJO_TOKEN';
    if (options.statuses !== undefined) this.statuses = options.statuses;
    if (options.fields !== undefined) this.fields = options.fields;
    if (options.statusFieldId !== undefined)
      this.statusFieldId = options.statusFieldId;
    if (options.statusOptions !== undefined)
      this.statusOptions = options.statusOptions;
    if (options.providerProjectId !== undefined)
      this.providerProjectId = options.providerProjectId;
    if (options.isDefault !== undefined) this.isDefault = options.isDefault;
    if (options.lastSyncedAt !== undefined)
      this.lastSyncedAt = options.lastSyncedAt;
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
  }

  override async initialize(): Promise<this> {
    await super.initialize();
    if (this.isPersisted && !this.#binding) this.captureBinding();
    return this;
  }

  override async loadDataFromDb(data: Record<string, unknown>): Promise<void> {
    await super.loadDataFromDb(data);
    this.captureBinding();
  }

  private captureBinding(): void {
    this.#binding = { projectId: this.projectId, tenantId: this.tenantId };
  }

  private assertBoardTenant(tenant: string | null = this.tenantId): void {
    assertProjectTenant(tenant);
    if (
      this.#binding &&
      (this.#binding.tenantId !== tenant ||
        this.#binding.projectId !== this.projectId)
    ) {
      throw new Error('A project board cannot change project or tenant.');
    }
  }

  /** Persist board metadata only under the owning project's tenant. */
  override async save(options: SmrtSaveOptions = {}): Promise<this> {
    const expectedProjectId = this.projectId;
    const tenant = this.tenantId ?? getCurrentTenant()?.tenantId ?? null;
    this.assertBoardTenant(tenant);
    const { rows } = await this.db.query(
      'SELECT CAST(tenant_id AS VARCHAR) AS tenant_id FROM projects WHERE id = ?',
      expectedProjectId,
    );
    if (!rows.length || (rows[0].tenant_id ?? null) !== tenant) {
      throw new Error(
        'Project board requires an owning project in the same tenant.',
      );
    }
    if (this.projectId !== expectedProjectId) {
      throw new Error('A project board cannot change project or tenant.');
    }
    this.tenantId = tenant;
    if (!this.isPersisted) {
      // An existing board keeps its owner even when a new board uses its key.
      this.requireInsertOnSave({ preserveDerivedSlug: true });
    }
    const attempt: {
      projectId: string;
      tenantId: string | null;
      installed?: { projectId: string; tenantId: string | null };
    } = {
      projectId: expectedProjectId,
      tenantId: tenant,
    };
    this.#activeSaveOwners.push(attempt);
    try {
      await super.save(options);
    } catch (error) {
      if (
        !this.isPersisted &&
        attempt.installed &&
        this.#binding === attempt.installed
      ) {
        this.#binding = undefined;
      }
      if (
        error instanceof Error &&
        error.cause instanceof Error &&
        error.cause.message ===
          'A project board cannot change project or tenant.'
      ) {
        throw error.cause;
      }
      throw error;
    } finally {
      const idx = this.#activeSaveOwners.lastIndexOf(attempt);
      if (idx !== -1) this.#activeSaveOwners.splice(idx, 1);
    }
    if (this.isPersisted && !this.#binding) {
      this.#binding = {
        projectId: expectedProjectId,
        tenantId: tenant,
      };
    }
    return this;
  }

  /**
   * Get the project client, resolving token from config
   *
   * @returns Project client for API operations
   * @throws Error if token cannot be resolved
   */
  async getClient(): Promise<IProject> {
    this.assertBoardTenant();
    assertProviderTenantContext(this.tenantId);
    if (!isSdkProjectClientProvider(this.providerType)) {
      this.clearClient();
      throw new Error(
        `Project board client operations are not supported for provider '${this.providerType}'.`,
      );
    }
    if (!this.providerProjectId.trim()) {
      throw new Error('Project board has no provider project ID.');
    }

    const cacheKey = buildBoardClientCacheKey(this);
    if (this._client && cachedBoardClientKeys.get(this) === cacheKey) {
      return this._client;
    }
    this.clearClient();

    // Resolve token from environment or config
    const token =
      process.env[this.tokenConfigKey] ||
      (getModuleConfig<Record<string, string>>('smrt-projects', {})[
        this.tokenConfigKey
      ] as string);

    if (!token) {
      throw new Error(
        `Token not found for key '${this.tokenConfigKey}'. ` +
          `Set the ${this.tokenConfigKey} environment variable or configure it in smrt.config.`,
      );
    }

    const client = await getProject({
      type: this.providerType,
      projectId: this.providerProjectId,
      token,
      statusFieldId: this.statusFieldId || undefined,
      statusOptions:
        Object.keys(this.statusOptions ?? {}).length > 0
          ? this.statusOptions
          : undefined,
    });

    assertLiveBoardClientTarget(this, cacheKey);
    this._client = client;
    cachedBoardClientKeys.set(this, cacheKey);

    return client;
  }

  /**
   * Clear the cached client
   */
  clearClient(): void {
    this._client = undefined;
    cachedBoardClientKeys.delete(this);
  }

  protected override normalizePersistenceData(
    data: Readonly<Record<string, unknown>>,
  ): Record<string, unknown> | undefined {
    const rowProjectId = data.project_id;
    const rowTenantId = (data.tenant_id ?? null) as string | null;
    if (
      this.#binding &&
      (rowProjectId !== this.#binding.projectId ||
        rowTenantId !== this.#binding.tenantId)
    ) {
      throw new Error('A project board cannot change project or tenant.');
    }
    const activeAttempt =
      this.#activeSaveOwners[this.#activeSaveOwners.length - 1];
    if (activeAttempt) {
      if (
        rowProjectId !== activeAttempt.projectId ||
        rowTenantId !== activeAttempt.tenantId
      ) {
        throw new Error('A project board cannot change project or tenant.');
      }
      if (!this.#binding) {
        const installed = {
          projectId: activeAttempt.projectId,
          tenantId: activeAttempt.tenantId,
        };
        this.#binding = installed;
        activeAttempt.installed = installed;
      }
    }
    runActivePersistenceSaveGuards(this, data);
    return super.normalizePersistenceData(data);
  }

  /**
   * Sync project metadata from the provider
   *
   * @param options - Sync options
   * @returns This project with updated fields
   */
  async sync(options: SyncOptions = {}): Promise<this> {
    this.assertBoardTenant();
    const expectedKey = buildBoardClientCacheKey(this);
    return runSerializedProviderSync(this, () => {
      if (buildBoardClientCacheKey(this) !== expectedKey) {
        throw new Error(
          'Project provider or identity changed while operation was in progress.',
        );
      }
      return this.syncProviderMetadata(options);
    });
  }

  private async syncProviderMetadata(options: SyncOptions): Promise<this> {
    if (!isSdkProjectClientProvider(this.providerType)) {
      throw new Error(
        `Project board client operations are not supported for provider '${this.providerType}'.`,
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

    await runWithLiveBoardClient(
      this,
      (client) => client.getProject(),
      async (projectData: SDKProject) => {
        const priorRevision = this.updated_at;
        const priorSnapshot = {
          title: this.title,
          description: this.description,
          owner: this.owner,
          url: this.url,
          statuses: this.statuses,
          fields: this.fields,
          lastSyncedAt: this.lastSyncedAt,
        };
        const nextDescription = projectData.description || '';
        const nextSyncedAt = new Date();
        this.title = projectData.title;
        this.description = nextDescription;
        this.owner = projectData.owner;
        this.url = projectData.url;
        this.statuses = projectData.statuses;
        this.fields = projectData.fields;
        this.lastSyncedAt = nextSyncedAt;
        try {
          await this.save();
        } catch (error) {
          if (this.isPersisted && this.updated_at !== priorRevision)
            throw error;
          if (this.title === projectData.title)
            this.title = priorSnapshot.title;
          if (this.description === nextDescription)
            this.description = priorSnapshot.description;
          if (this.owner === projectData.owner)
            this.owner = priorSnapshot.owner;
          if (this.url === projectData.url) this.url = priorSnapshot.url;
          if (this.statuses === projectData.statuses)
            this.statuses = priorSnapshot.statuses;
          if (this.fields === projectData.fields)
            this.fields = priorSnapshot.fields;
          if (this.lastSyncedAt === nextSyncedAt)
            this.lastSyncedAt = priorSnapshot.lastSyncedAt;
          throw error;
        }
      },
    );
    return this;
  }

  /**
   * Add an issue or PR to this project
   *
   * @param item - Issue or PullRequest to add
   * @returns Created ProjectItem
   */
  async addItem(item: Issue | PullRequest): Promise<ProjectItem> {
    const checkedItem = await captureCompatibleBoardItem(this, item, {
      requireNodeId: true,
    });
    assertUnchangedBoardItem(this, item, checkedItem);
    return await runWithLiveBoardClient(this, (client) => {
      assertUnchangedBoardItem(this, item, checkedItem);
      return client.addItem(checkedItem.nodeId);
    });
  }

  /**
   * Remove an item from this project
   *
   * @param itemId - Project item ID to remove
   */
  async removeItem(itemId: string): Promise<void> {
    await runWithLiveBoardClient(this, (client) => client.removeItem(itemId));
  }

  /**
   * Get a specific item from the project
   *
   * @param itemId - Project item ID
   * @returns ProjectItem or null
   */
  async getItem(itemId: string): Promise<ProjectItem | null> {
    return await runWithLiveBoardClient(this, (client) =>
      client.getItem(itemId),
    );
  }

  /**
   * List items in this project
   *
   * @param filters - Optional filters
   * @returns Array of ProjectItems
   */
  async listItems(filters?: ItemFilters): Promise<ProjectItem[]> {
    return await runWithLiveBoardClient(this, (client) =>
      client.listItems(filters),
    );
  }

  /**
   * Update an item's status (column)
   *
   * @param itemId - Project item ID
   * @param status - New status name
   */
  async updateItemStatus(itemId: string, status: string): Promise<void> {
    await runWithLiveBoardClient(this, (client) =>
      client.updateItemStatus(itemId, status),
    );
  }

  /**
   * Update an item's custom field
   *
   * @param itemId - Project item ID
   * @param fieldId - Field ID
   * @param value - New value
   */
  async updateItemField(
    itemId: string,
    fieldId: string,
    value: unknown,
  ): Promise<void> {
    await runWithLiveBoardClient(this, (client) =>
      client.updateItemField(itemId, fieldId, value),
    );
  }

  /**
   * Get available statuses
   *
   * @returns Array of status definitions
   */
  async getStatuses(): Promise<ProjectStatus[]> {
    this.assertBoardTenant();
    if (this.statuses?.length > 0) {
      return this.statuses;
    }

    await runWithLiveBoardClient(
      this,
      (client) => client.listStatuses(),
      (statuses) => {
        this.statuses = statuses;
        return this.save();
      },
    );
    return this.statuses;
  }

  /**
   * Get available fields
   *
   * @returns Array of field definitions
   */
  async getFields(): Promise<ProjectField[]> {
    this.assertBoardTenant();
    if (this.fields?.length > 0) {
      return this.fields;
    }

    await runWithLiveBoardClient(
      this,
      (client) => client.listFields(),
      (fields) => {
        this.fields = fields;
        return this.save();
      },
    );
    return this.fields;
  }

  /**
   * Get items in a specific status/column
   *
   * @param status - Status name
   * @returns Array of ProjectItems in that status
   */
  async getItemsByStatus(status: string): Promise<ProjectItem[]> {
    return await this.listItems({ status });
  }

  /**
   * Move an item to a new status
   *
   * @param item - Issue or PullRequest
   * @param status - Target status name
   */
  async moveItem(item: Issue | PullRequest, status: string): Promise<void> {
    const expectedBoardId = this.id || undefined;
    const expectedBoardKey = buildBoardClientCacheKey(this);
    const checkedItem = await captureCompatibleBoardItem(this, item);
    if ((this.id || undefined) !== expectedBoardId) {
      throw new Error(
        'Project provider or identity changed while operation was in progress.',
      );
    }
    assertLiveBoardClientTarget(this, expectedBoardKey);
    assertUnchangedBoardItem(this, item, checkedItem);

    const client = await this.getClient();
    if ((this.id || undefined) !== expectedBoardId) {
      throw new Error(
        'Project provider or identity changed while operation was in progress.',
      );
    }
    assertLiveBoardClientTarget(this, expectedBoardKey, client);
    assertUnchangedBoardItem(this, item, checkedItem);

    const items = await client.listItems();
    if ((this.id || undefined) !== expectedBoardId) {
      throw new Error(
        'Project provider or identity changed while operation was in progress.',
      );
    }
    assertLiveBoardClientTarget(this, expectedBoardKey, client);
    assertUnchangedBoardItem(this, item, checkedItem);

    const projectItem = items.find((i) => i.contentId === checkedItem.nodeId);

    if (!projectItem) {
      throw new Error('Item not found in project');
    }

    await client.updateItemStatus(projectItem.id, status);
  }

  /**
   * AI-powered: Analyze project health and suggest improvements
   *
   * @returns Analysis of project status
   */
  async analyzeHealth(): Promise<string> {
    const items = await this.listItems();
    const statuses = await this.getStatuses();

    // Count items by status
    const statusCounts: Record<string, number> = {};
    for (const status of statuses) {
      statusCounts[status.name] = items.filter(
        (i) => i.status === status.name,
      ).length;
    }

    return await this.do(
      `Analyze the health of this project board and suggest improvements.

      Project: ${this.title}
      Description: ${this.description}

      Item distribution by status:
      ${Object.entries(statusCounts)
        .map(([status, count]) => `- ${status}: ${count} items`)
        .join('\n')}

      Total items: ${items.length}

      Provide:
      1. Overall health assessment
      2. Potential bottlenecks
      3. Suggestions for improvement`,
      // Title/description/status counts hand-rolled above; skip do()'s
      // object-data injection so the board context is not duplicated.
      { includeData: false },
    );
  }
}
