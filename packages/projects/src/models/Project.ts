/**
 * Project model - SMRT wrapper for project board operations
 *
 * Provides persistent project tracking with provider-agnostic operations.
 * Uses @happyvertical/projects SDK for actual API calls.
 */

import { getProject } from '@happyvertical/projects';
import { getModuleConfig } from '@happyvertical/smrt-config';
import {
  field,
  SmrtObject,
  type SmrtObjectOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import { SYNC_THROTTLE_MS } from '../constants';
import { assertProviderTenantContext } from '../repository-client-scope';
import type {
  IProject,
  ItemFilters,
  ProjectConfig,
  ProjectField,
  ProjectItem,
  ProjectKind,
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

const cachedProjectClientKeys = new WeakMap<Project, string>();

function buildProjectClientCacheKey(project: Project): string {
  return JSON.stringify([
    project.providerType,
    project.tenantId,
    project.projectId,
    project.tokenConfigKey,
    project.statusFieldId,
    project.statusOptions,
  ]);
}

function assertLiveProjectClientTarget(
  project: Project,
  expectedKey: string,
  expectedClient?: IProject,
): void {
  assertProviderTenantContext(project.tenantId);
  if (!isSdkProjectClientProvider(project.providerType)) {
    project.clearClient();
    throw new Error(
      `Project board client operations are not supported for provider '${project.providerType}'.`,
    );
  }

  if (
    buildProjectClientCacheKey(project) !== expectedKey ||
    (expectedClient !== undefined &&
      cachedProjectClientKeys.get(project) !== expectedKey)
  ) {
    project.clearClient();
    throw new Error(
      'Project provider or identity changed while operation was in progress.',
    );
  }
}

async function runWithLiveProjectClient<T, R = T>(
  project: Project,
  operation: (client: IProject) => Promise<T>,
  onSuccess?: (result: T) => R | Promise<R>,
): Promise<R> {
  const priorId = project.id;
  const priorSlug = project.slug;
  const expectedExistingId = project.id || undefined;
  const expectedProviderType = project.providerType;
  const expectedProjectId = project.projectId;
  const expectedTokenConfigKey = project.tokenConfigKey;
  const expectedTenantId = project.tenantId ?? null;
  const expectedKey = buildProjectClientCacheKey(project);
  const client = await project.getClient();
  if ((project.id || undefined) !== expectedExistingId) {
    throw new Error(
      'Project provider or identity changed while operation was in progress.',
    );
  }
  assertLiveProjectClientTarget(project, expectedKey, client);
  const result = await operation(client);
  if ((project.id || undefined) !== expectedExistingId) {
    throw new Error(
      'Project provider or identity changed while operation was in progress.',
    );
  }
  assertLiveProjectClientTarget(project, expectedKey, client);
  if (onSuccess) {
    try {
      return await runWithPersistenceSaveGuard(
        project,
        (rowData) => {
          if (expectedExistingId !== undefined) {
            if (
              project.id !== expectedExistingId ||
              rowData.id !== expectedExistingId
            ) {
              throw new Error(
                'Project provider or identity changed while operation was in progress.',
              );
            }
          } else if (
            typeof project.id !== 'string' ||
            project.id.length === 0 ||
            rowData.id !== project.id
          ) {
            throw new Error(
              'Project provider or identity changed while operation was in progress.',
            );
          }
          assertLiveProjectClientTarget(project, expectedKey, client);
          if (
            rowData.provider_type !== expectedProviderType ||
            rowData.project_id !== expectedProjectId ||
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
      if (expectedExistingId === undefined && !project.isPersisted) {
        project.id = priorId;
        project.slug = priorSlug;
      }
      throw error;
    }
  }
  return result as unknown as R;
}

interface CheckedProjectItemSnapshot {
  nodeId: string;
  hasRepository: boolean;
  repositoryId: string;
  repository: Repository | null;
  repositoryKey: string | null;
}

async function captureCompatibleProjectItem(
  project: Project,
  item: Issue | PullRequest,
  options: { requireNodeId?: boolean } = {},
): Promise<CheckedProjectItemSnapshot> {
  const nodeId = item.nodeId || '';
  if (options.requireNodeId && !nodeId) {
    throw new Error('Item must have a nodeId (sync the item first)');
  }

  const hasRepo =
    typeof item.hasRepository === 'function' && item.hasRepository();
  if (!hasRepo) {
    return {
      nodeId,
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
    (item.nodeId || '') !== nodeId
  ) {
    throw new Error(
      'Project item repository or identity changed while board operation was in progress.',
    );
  }
  if (
    (repository.providerType as string) !== (project.providerType as string)
  ) {
    throw new Error(
      `Project board provider '${project.providerType}' does not support items from '${repository.providerType}' repositories.`,
    );
  }

  return {
    nodeId,
    hasRepository: true,
    repositoryId: expectedRepositoryId,
    repository,
    repositoryKey: buildRepositoryClientCacheKey(repository),
  };
}

function assertUnchangedProjectItem(
  project: Project,
  item: Issue | PullRequest,
  snapshot: CheckedProjectItemSnapshot,
): void {
  const currentHasRepo =
    typeof item.hasRepository === 'function' && item.hasRepository();
  if (
    (item.nodeId || '') !== snapshot.nodeId ||
    currentHasRepo !== snapshot.hasRepository ||
    (item.repositoryId || '') !== snapshot.repositoryId
  ) {
    throw new Error(
      'Project item repository or identity changed while board operation was in progress.',
    );
  }

  if (snapshot.repository) {
    if (
      (snapshot.repository.providerType as string) !==
      (project.providerType as string)
    ) {
      throw new Error(
        `Project board provider '${project.providerType}' does not support items from '${snapshot.repository.providerType}' repositories.`,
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

export function isSdkProjectClientProvider(
  provider: ProjectProviderType,
): provider is ProjectConfig['type'] {
  return SDK_PROJECT_CLIENT_PROVIDERS.has(provider as ProjectConfig['type']);
}

export interface ProjectOptions extends SmrtObjectOptions {
  projectId?: string;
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
  kind?: ProjectKind | null;
  tenantId?: string | null;
}

@TenantScoped({ mode: 'optional' })
@smrt({
  api: { include: ['list', 'get', 'create', 'update'] },
  mcp: { include: ['list', 'get', 'sync', 'addItem', 'updateItemStatus'] },
  // sync/addItem/updateItemStatus/listItems are operator commands invoked
  // in-process via the CLI; they intentionally aren't exposed over HTTP today.
  cli: {
    include: [
      'list',
      'get',
      'sync',
      'addItem',
      'updateItemStatus',
      'listItems',
    ],
    skipApiCheck: true,
  },
})
export class Project extends SmrtObject {
  /**
   * Tenant ID for multi-tenant isolation
   */
  @tenantId({ nullable: true })
  tenantId: string | null = null;

  /**
   * Provider-specific project ID (e.g., GitHub GraphQL node ID)
   */
  projectId: string = '';

  /**
   * Human-readable project number
   */
  projectNumber: number = 0;

  /**
   * Project title
   */
  @field({ description: "The project's name." })
  title: string = '';

  /**
   * Project description
   */
  @field({ description: 'What the project is about.' })
  description: string = '';

  /**
   * Project owner (organization or user)
   */
  @field({ description: 'Who owns or runs the project.' })
  owner: string = '';

  /**
   * Project URL
   */
  @field({ description: 'A link to the project elsewhere.' })
  url: string = '';

  /**
   * What the project is for (client, product, internal). Unset until assigned;
   * internal projects belong to the owning organization (#4906).
   */
  @field({
    type: 'text',
    description: 'Whether this is client, product, or internal work.',
  })
  kind: ProjectKind | null = null;

  /**
   * Project provider type
   */
  providerType: ProjectProviderType = 'github';

  /**
   * Environment variable name or config key for token resolution
   */
  tokenConfigKey: string = 'GITHUB_TOKEN';

  /**
   * Available statuses (columns) in the project
   */
  statuses: ProjectStatus[] = [];

  /**
   * Custom fields defined in the project
   */
  fields: ProjectField[] = [];

  /**
   * Status field ID for GitHub Projects V2
   */
  statusFieldId: string = '';

  /**
   * Maps status name to option ID (for GitHub Projects V2)
   */
  statusOptions: Record<string, string> = {};

  /**
   * Last sync timestamp
   */
  lastSyncedAt: Date | null = null;

  /**
   * Transient: Cached project client (not persisted)
   */
  private _client?: IProject;

  constructor(options: ProjectOptions = {}) {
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
    if (options.kind !== undefined) this.kind = options.kind;
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
  }

  /**
   * Get the project client, resolving token from config
   *
   * @returns Project client for API operations
   * @throws Error if token cannot be resolved
   */
  async getClient(): Promise<IProject> {
    assertProviderTenantContext(this.tenantId);
    if (!isSdkProjectClientProvider(this.providerType)) {
      this.clearClient();
      throw new Error(
        `Project board client operations are not supported for provider '${this.providerType}'.`,
      );
    }

    const clientKey = buildProjectClientCacheKey(this);
    if (this._client && cachedProjectClientKeys.get(this) === clientKey) {
      return this._client;
    }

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

    const resolvedClient = await getProject({
      type: this.providerType,
      projectId: this.projectId,
      token,
      statusFieldId: this.statusFieldId || undefined,
      statusOptions:
        Object.keys(this.statusOptions).length > 0
          ? this.statusOptions
          : undefined,
    });

    assertProviderTenantContext(this.tenantId);
    if (!isSdkProjectClientProvider(this.providerType)) {
      this.clearClient();
      throw new Error(
        `Project board client operations are not supported for provider '${this.providerType}'.`,
      );
    }

    if (buildProjectClientCacheKey(this) !== clientKey) {
      this.clearClient();
      return this.getClient();
    }

    this._client = resolvedClient;
    cachedProjectClientKeys.set(this, clientKey);

    return this._client;
  }

  /**
   * Clear the cached client
   */
  clearClient(): void {
    this._client = undefined;
    cachedProjectClientKeys.delete(this);
  }

  protected override normalizePersistenceData(
    data: Readonly<Record<string, unknown>>,
  ): Record<string, unknown> | undefined {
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
    const expectedKey = buildProjectClientCacheKey(this);
    return runSerializedProviderSync(this, () => {
      if (buildProjectClientCacheKey(this) !== expectedKey) {
        throw new Error(
          'Project provider or identity changed while operation was in progress.',
        );
      }
      return this.syncProviderMetadata(options);
    });
  }

  private async syncProviderMetadata(options: SyncOptions): Promise<this> {
    if (this.providerType === 'forgejo') {
      throw new Error(
        "Project board client operations are not supported for provider 'forgejo'.",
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

    await runWithLiveProjectClient(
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
    const checkedItem = await captureCompatibleProjectItem(this, item, {
      requireNodeId: true,
    });
    assertUnchangedProjectItem(this, item, checkedItem);
    return await runWithLiveProjectClient(this, (client) => {
      assertUnchangedProjectItem(this, item, checkedItem);
      return client.addItem(checkedItem.nodeId);
    });
  }

  /**
   * Remove an item from this project
   *
   * @param itemId - Project item ID to remove
   */
  async removeItem(itemId: string): Promise<void> {
    await runWithLiveProjectClient(this, (client) => client.removeItem(itemId));
  }

  /**
   * Get a specific item from the project
   *
   * @param itemId - Project item ID
   * @returns ProjectItem or null
   */
  async getItem(itemId: string): Promise<ProjectItem | null> {
    return await runWithLiveProjectClient(this, (client) =>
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
    return await runWithLiveProjectClient(this, (client) =>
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
    await runWithLiveProjectClient(this, (client) =>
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
    await runWithLiveProjectClient(this, (client) =>
      client.updateItemField(itemId, fieldId, value),
    );
  }

  /**
   * Get available statuses
   *
   * @returns Array of status definitions
   */
  async getStatuses(): Promise<ProjectStatus[]> {
    if (this.statuses.length > 0) {
      return this.statuses;
    }

    await runWithLiveProjectClient(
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
    if (this.fields.length > 0) {
      return this.fields;
    }

    await runWithLiveProjectClient(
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
    const expectedBoardKey = buildProjectClientCacheKey(this);
    const checkedItem = await captureCompatibleProjectItem(this, item);
    if ((this.id || undefined) !== expectedBoardId) {
      throw new Error(
        'Project provider or identity changed while operation was in progress.',
      );
    }
    assertLiveProjectClientTarget(this, expectedBoardKey);
    assertUnchangedProjectItem(this, item, checkedItem);

    const client = await this.getClient();
    if ((this.id || undefined) !== expectedBoardId) {
      throw new Error(
        'Project provider or identity changed while operation was in progress.',
      );
    }
    assertLiveProjectClientTarget(this, expectedBoardKey, client);
    assertUnchangedProjectItem(this, item, checkedItem);

    const items = await client.listItems();
    if ((this.id || undefined) !== expectedBoardId) {
      throw new Error(
        'Project provider or identity changed while operation was in progress.',
      );
    }
    assertLiveProjectClientTarget(this, expectedBoardKey, client);
    assertUnchangedProjectItem(this, item, checkedItem);

    const projectItem = items.find((i) => i.contentId === checkedItem.nodeId);

    if (!projectItem) {
      throw new Error('Item not found in project');
    }

    await client.updateItemStatus(projectItem.id, status);
    if ((this.id || undefined) !== expectedBoardId) {
      throw new Error(
        'Project provider or identity changed while operation was in progress.',
      );
    }
    assertLiveProjectClientTarget(this, expectedBoardKey, client);
    assertUnchangedProjectItem(this, item, checkedItem);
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

  /**
   * Get project by title
   *
   * @param title - Project title
   * @param options - Additional options
   * @returns Project or null
   */
  static async getByTitle(
    title: string,
    options: SmrtObjectOptions = {},
  ): Promise<Project | null> {
    const { ProjectCollection } = await import('../collections/Projects');
    const collection = await ProjectCollection.create(options);
    return await collection.findByTitle(title);
  }
}
