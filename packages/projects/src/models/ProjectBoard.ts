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
  TenantScoped,
  tenantId,
} from '@happyvertical/smrt-tenancy';
import { SYNC_THROTTLE_MS } from '../constants';
import { assertProjectTenant } from '../project-scope.js';
import type {
  IProject,
  ItemFilters,
  ProjectField,
  ProjectItem,
  ProjectProviderType,
  ProjectStatus,
  SDKProject,
  SyncOptions,
} from '../types';
import type { Issue } from './Issue';
import type { PullRequest } from './PullRequest';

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
    const tenant = this.tenantId ?? getCurrentTenant()?.tenantId ?? null;
    this.assertBoardTenant(tenant);
    const { rows } = await this.db.query(
      'SELECT CAST(tenant_id AS VARCHAR) AS tenant_id FROM projects WHERE id = ?',
      this.projectId,
    );
    if (!rows.length || (rows[0].tenant_id ?? null) !== tenant) {
      throw new Error(
        'Project board requires an owning project in the same tenant.',
      );
    }
    this.tenantId = tenant;
    if (!this.isPersisted) {
      // An existing board keeps its owner even when a new board uses its key.
      this.requireInsertOnSave({ preserveDerivedSlug: true });
    }
    await super.save(options);
    this.captureBinding();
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
    if (!this.providerProjectId.trim()) {
      throw new Error('Project board has no provider project ID.');
    }
    if (this._client) {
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

    this._client = await getProject({
      type: this.providerType,
      projectId: this.providerProjectId,
      token,
      statusFieldId: this.statusFieldId || undefined,
      statusOptions:
        Object.keys(this.statusOptions ?? {}).length > 0
          ? this.statusOptions
          : undefined,
    });

    return this._client;
  }

  /**
   * Clear the cached client
   */
  clearClient(): void {
    this._client = undefined;
  }

  /**
   * Sync project metadata from the provider
   *
   * @param options - Sync options
   * @returns This project with updated fields
   */
  async sync(options: SyncOptions = {}): Promise<this> {
    this.assertBoardTenant();
    // Check if we recently synced (within 5 minutes)
    if (
      !options.force &&
      this.lastSyncedAt &&
      Date.now() - this.lastSyncedAt.getTime() < SYNC_THROTTLE_MS
    ) {
      return this;
    }

    const client = await this.getClient();
    const projectData: SDKProject = await client.getProject();

    // Update fields from remote
    this.title = projectData.title;
    this.description = projectData.description || '';
    this.owner = projectData.owner;
    this.url = projectData.url;
    this.statuses = projectData.statuses;
    this.fields = projectData.fields;
    this.lastSyncedAt = new Date();

    await this.save();
    return this;
  }

  /**
   * Add an issue or PR to this project
   *
   * @param item - Issue or PullRequest to add
   * @returns Created ProjectItem
   */
  async addItem(item: Issue | PullRequest): Promise<ProjectItem> {
    if (!item.nodeId) {
      throw new Error('Item must have a nodeId (sync the item first)');
    }

    const client = await this.getClient();
    return await client.addItem(item.nodeId);
  }

  /**
   * Remove an item from this project
   *
   * @param itemId - Project item ID to remove
   */
  async removeItem(itemId: string): Promise<void> {
    const client = await this.getClient();
    await client.removeItem(itemId);
  }

  /**
   * Get a specific item from the project
   *
   * @param itemId - Project item ID
   * @returns ProjectItem or null
   */
  async getItem(itemId: string): Promise<ProjectItem | null> {
    const client = await this.getClient();
    return await client.getItem(itemId);
  }

  /**
   * List items in this project
   *
   * @param filters - Optional filters
   * @returns Array of ProjectItems
   */
  async listItems(filters?: ItemFilters): Promise<ProjectItem[]> {
    const client = await this.getClient();
    return await client.listItems(filters);
  }

  /**
   * Update an item's status (column)
   *
   * @param itemId - Project item ID
   * @param status - New status name
   */
  async updateItemStatus(itemId: string, status: string): Promise<void> {
    const client = await this.getClient();
    await client.updateItemStatus(itemId, status);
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
    const client = await this.getClient();
    await client.updateItemField(itemId, fieldId, value);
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

    const client = await this.getClient();
    this.statuses = await client.listStatuses();
    await this.save();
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

    const client = await this.getClient();
    this.fields = await client.listFields();
    await this.save();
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
    // First, find the item in the project
    const items = await this.listItems();
    const projectItem = items.find((i) => i.contentId === item.nodeId);

    if (!projectItem) {
      throw new Error('Item not found in project');
    }

    await this.updateItemStatus(projectItem.id, status);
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
