import { parseExternalProjectRef } from '@happyvertical/smrt-attention';
import {
  field,
  foreignKey,
  isDatabaseTransactionActive,
  SmrtHierarchical,
  type SmrtObjectOptions,
  type SmrtSaveOptions,
  smrt,
  usesPostgresDialect,
  ValidationError,
  WriteInputError,
} from '@happyvertical/smrt-core';
import {
  getCurrentTenant,
  TenantScoped,
  tenantId,
} from '@happyvertical/smrt-tenancy';
import type { ExternalProjectRef } from '@happyvertical/smrt-types';
import { isTransactionHandle } from '@happyvertical/sql';
import { hasTrackerEvidence } from '../project-board-evidence.js';
import { assertProjectTenant } from '../project-scope.js';
import { getProjectTypeWriteRegistry } from '../project-type-scope.js';
import type {
  ProjectCapabilityOverrides,
  ProjectTypeSelection,
} from '../project-types.js';
import {
  type IProject,
  type ItemFilters,
  PROJECT_LIFECYCLE_STATES,
  type ProjectField,
  type ProjectItem,
  type ProjectKind,
  type ProjectLifecycleState,
  type ProjectStatus,
  type SyncOptions,
} from '../types.js';
import { lockWorkItemKeySettings } from '../work-items/key-settings-lock.js';
import type { Issue } from './Issue.js';
import type { ProjectBoard, ProjectBoardOptions } from './ProjectBoard.js';
import type { PullRequest } from './PullRequest.js';

export { isSdkProjectClientProvider } from './ProjectBoard.js';

const resolvedBoardsForSync = new WeakMap<Project, ProjectBoard>();

/** @internal Pass an already-resolved board into Project.sync() without a second lookup. */
export async function syncProjectWithResolvedBoard(
  project: Project,
  board: ProjectBoard,
  options: SyncOptions = {},
): Promise<Project> {
  resolvedBoardsForSync.set(project, board);
  try {
    return await project.sync(options);
  } finally {
    resolvedBoardsForSync.delete(project);
  }
}

type LegacyBoardOptions = Pick<
  ProjectBoardOptions,
  | 'projectId'
  | 'projectNumber'
  | 'providerType'
  | 'tokenConfigKey'
  | 'statuses'
  | 'fields'
  | 'statusFieldId'
  | 'statusOptions'
  | 'lastSyncedAt'
>;

class ProjectTypeWriteAuthorityError extends ValidationError {
  readonly status = 403;

  constructor() {
    super(
      'Changing the project type or its overrides requires configuration permission.',
      'VALIDATION_PROJECT_TYPE_AUTHORITY_REQUIRED',
    );
  }
}

export interface ProjectOptions extends SmrtObjectOptions, LegacyBoardOptions {
  title?: string;
  description?: string;
  owner?: string;
  url?: string;
  kind?: ProjectKind | null;
  projectTypeKey?: string | null;
  capabilityOverrides?: string | null;
  externalProjectRef?: ExternalProjectRef | null;
  tenantId?: string | null;
  parentId?: string | null;
  lifecycleState?: ProjectLifecycleState;
  workItemKeyPrefix?: string | null;
  workItemKeySequence?: number;
}

/** Human-readable work item key prefix, such as `WORK` in `WORK-12`. */
export const WORK_ITEM_KEY_PREFIX = /^[A-Z][A-Z0-9]{1,15}$/;

function normalizeExternalProjectRef(
  value: unknown,
): ExternalProjectRef | null {
  if (value === null) return null;
  try {
    return parseExternalProjectRef(value);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new WriteInputError(error.message, 'VALIDATION_EXTERNAL_PROJECT_REF');
  }
}

/** A project groups work and can connect to tracker boards. */
@TenantScoped({ mode: 'optional' })
@smrt({
  indexes: [
    {
      name: 'projects_work_item_key_prefix_idx',
      unique: true,
      columns: ['tenantId', 'workItemKeyPrefix'],
    },
  ],
  api: { include: ['list', 'get', 'create', 'update'] },
  mcp: { include: ['list', 'get', 'sync', 'addItem', 'updateItemStatus'] },
  // Preserve the original operator command namespaces and grants.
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
export class Project extends SmrtHierarchical {
  @tenantId({ nullable: true })
  tenantId: string | null = null;

  @foreignKey('Project', {
    nullable: true,
    constraint: { engines: ['postgres', 'sqlite'] },
    description: 'The larger project this project belongs to, if any.',
  })
  override parentId: string | null = null;

  @field({ description: "The project's name." })
  title: string = '';

  @field({ description: 'What the project is about.' })
  description: string = '';

  @field({ description: 'Who owns or runs the project.' })
  owner: string = '';

  @field({ description: 'A link to the project elsewhere.' })
  url: string = '';

  @field({
    type: 'text',
    description: 'Whether this is client, product, or internal work.',
  })
  kind: ProjectKind | null = null;

  @field({
    type: 'text',
    description: 'The project type that sets its default features.',
  })
  projectTypeKey: string | null = null;

  @field({
    type: 'text',
    description: 'Features turned on or off for this project.',
  })
  capabilityOverrides: string | null = null;

  @field({
    type: 'json',
    nullable: true,
    description: 'The matching project in another product, if linked.',
  })
  externalProjectRef: ExternalProjectRef | null = null;

  @field({
    description:
      'Whether the project is a draft, operating, paused, or archived.',
  })
  lifecycleState: ProjectLifecycleState = 'draft';

  @field({
    type: 'text',
    nullable: true,
    description:
      'Prefix for the keys of new work items, such as WORK for WORK-12. Empty means no keys.',
  })
  workItemKeyPrefix: string | null = null;

  @field({
    type: 'integer',
    description:
      'Last number issued for a work item key. Managed when work items are created.',
  })
  workItemKeySequence = 0;

  #board: ProjectBoard | null = null;
  #pendingBoard: ProjectBoardOptions | null = null;
  #storedTenant: string | null | undefined;

  constructor(options: ProjectOptions = {}) {
    super(options);
    this.title = options.title ?? '';
    this.description = options.description ?? '';
    this.owner = options.owner ?? '';
    this.url = options.url ?? '';
    this.kind = options.kind ?? null;
    this.projectTypeKey = options.projectTypeKey ?? null;
    this.capabilityOverrides = options.capabilityOverrides ?? null;
    this.externalProjectRef = normalizeExternalProjectRef(
      options.externalProjectRef ?? null,
    );
    this.tenantId = options.tenantId ?? null;
    this.parentId = options.parentId ?? null;
    this.lifecycleState = options.lifecycleState ?? 'draft';
    this.workItemKeyPrefix = options.workItemKeyPrefix ?? null;
    this.workItemKeySequence = options.workItemKeySequence ?? 0;

    const board = {
      providerProjectId: options.projectId ?? '',
      projectNumber: options.projectNumber,
      title: this.title,
      description: this.description,
      owner: this.owner,
      url: this.url,
      providerType: options.providerType,
      tokenConfigKey:
        options.tokenConfigKey ??
        (options.providerType === 'forgejo' ? 'FORGEJO_TOKEN' : undefined),
      statuses: options.statuses,
      fields: options.fields,
      statusFieldId: options.statusFieldId,
      statusOptions: options.statusOptions,
      lastSyncedAt: options.lastSyncedAt,
      isDefault: true,
    };
    if (hasTrackerEvidence(board)) this.#pendingBoard = board;
  }

  /** @deprecated Opaque provider ID of the resolved board. Use getBoard(). */
  get projectId(): string {
    return (
      this.#board?.providerProjectId ??
      this.#pendingBoard?.providerProjectId ??
      ''
    );
  }

  /** @deprecated Use getBoard(). */
  get projectNumber(): number {
    return this.#board?.projectNumber ?? this.#pendingBoard?.projectNumber ?? 0;
  }

  /** @deprecated Use getBoard(). */
  get providerType() {
    return (
      this.#board?.providerType ?? this.#pendingBoard?.providerType ?? 'github'
    );
  }

  /** @deprecated Use getBoard(). */
  get tokenConfigKey(): string {
    return (
      this.#board?.tokenConfigKey ??
      this.#pendingBoard?.tokenConfigKey ??
      (this.providerType === 'forgejo' ? 'FORGEJO_TOKEN' : 'GITHUB_TOKEN')
    );
  }

  /** @deprecated Use getStatuses() or getBoard(). */
  get statuses(): ProjectStatus[] {
    return this.#board?.statuses ?? this.#pendingBoard?.statuses ?? [];
  }

  /** @deprecated Use getFields() or getBoard(). */
  get fields(): ProjectField[] {
    return this.#board?.fields ?? this.#pendingBoard?.fields ?? [];
  }

  /** @deprecated Use getBoard(). */
  get statusFieldId(): string {
    return (
      this.#board?.statusFieldId ?? this.#pendingBoard?.statusFieldId ?? ''
    );
  }

  /** @deprecated Use getBoard(). */
  get statusOptions(): Record<string, string> {
    return (
      this.#board?.statusOptions ?? this.#pendingBoard?.statusOptions ?? {}
    );
  }

  /** @deprecated Use getBoard(). */
  get lastSyncedAt(): Date | null {
    return (
      this.#board?.lastSyncedAt ?? this.#pendingBoard?.lastSyncedAt ?? null
    );
  }

  override async initialize(): Promise<this> {
    await super.initialize();
    if (this.isPersisted && this.#storedTenant === undefined) {
      this.#storedTenant = this.tenantId;
      this.#pendingBoard = null;
    }
    return this;
  }

  override async loadDataFromDb(data: Record<string, unknown>): Promise<void> {
    await super.loadDataFromDb(data);
    this.externalProjectRef =
      this.externalProjectRef == null
        ? null
        : parseExternalProjectRef(this.externalProjectRef);
    this.#storedTenant = this.tenantId;
    this.#pendingBoard = null;
  }

  override async save(options: SmrtSaveOptions = {}): Promise<this> {
    // The prefix check and the write must share one transaction with the lock.
    if (
      this.workItemKeyPrefix &&
      this.db.transaction &&
      !isDatabaseTransactionActive(this.db) &&
      !isTransactionHandle(this.db)
    ) {
      return this.withTransaction(() => this.save(options));
    }
    const tenant = this.tenantId ?? getCurrentTenant()?.tenantId ?? null;
    assertProjectTenant(tenant);
    if (this.#storedTenant !== undefined && this.#storedTenant !== tenant) {
      throw new Error('A project cannot change tenant.');
    }
    if (!PROJECT_LIFECYCLE_STATES.includes(this.lifecycleState)) {
      throw new Error('Invalid project lifecycle state.');
    }

    this.tenantId = tenant;
    const pending = this.#pendingBoard;
    if (!this.parentId && !pending) {
      await super.save(options);
    } else {
      const persist = async () => {
        await this.validateParent();
        await super.save(options);
        if (pending && this.id) {
          const { ProjectBoardCollection } = await import(
            '../collections/ProjectBoards.js'
          );
          const boards = await ProjectBoardCollection.create({
            ...this.options,
            db: this.db,
          });
          this.#board = await boards.create({
            ...pending,
            projectId: this.id,
            tenantId: tenant,
          });
        }
      };
      if (isDatabaseTransactionActive(this.db)) await persist();
      else await this.withTransaction(persist);
    }
    this.#pendingBoard = null;
    this.#storedTenant = tenant;
    return this;
  }

  /** Return the selection for registry resolution, preserving malformed reads. */
  getProjectTypeSelection(): ProjectTypeSelection {
    const raw = this.capabilityOverrides;
    let capabilityOverrides: unknown = raw;
    if (typeof raw === 'string') {
      try {
        capabilityOverrides = JSON.parse(raw);
      } catch {
        // Leave invalid data distinguishable from an absent override.
      }
    } else if (raw !== null) {
      // Direct JavaScript writes must use the serialized field format.
      capabilityOverrides = false;
    }
    return { projectTypeKey: this.projectTypeKey, capabilityOverrides };
  }

  /** Set override data for validation against the host catalog on save. */
  setCapabilityOverrides(value: ProjectCapabilityOverrides | null): void {
    this.capabilityOverrides = value === null ? null : JSON.stringify(value);
  }

  protected override async validateBeforeSave(): Promise<void> {
    if (!this.isPersisted) {
      // Parent validation uses the new project ID. Strict insertion keeps
      // that ID through persistence and allows a fresh derived slug.
      this.requireInsertOnSave({ preserveDerivedSlug: true });
    }
    this.externalProjectRef = normalizeExternalProjectRef(
      this.externalProjectRef,
    );
    await this.validateWorkItemKeys();
    const registry = getProjectTypeWriteRegistry(this.tenantId);
    let rejection: ValidationError | undefined;
    if (registry) {
      try {
        registry.validateSelection(this.getProjectTypeSelection());
      } catch (error) {
        if (!(error instanceof TypeError)) throw error;
        rejection = new WriteInputError(
          error.message,
          'VALIDATION_PROJECT_TYPE',
        );
      }
    } else if (
      this.isPersisted ||
      this.projectTypeKey !== null ||
      this.capabilityOverrides !== null
    ) {
      rejection = new ProjectTypeWriteAuthorityError();
    }

    if (rejection) {
      // Unbound writers and older hosts may edit a header with unchanged
      // raw configuration. The revision guard still protects the write.
      const previous =
        this.isPersisted && this.id
          ? await this.getCanonicalPersistedRow({
              id: this.id,
              tenant_id: this.tenantId,
            })
          : null;
      if (
        !previous ||
        previous.project_type_key !== this.projectTypeKey ||
        previous.capability_overrides !== this.capabilityOverrides
      )
        throw rejection;
    }
    await super.validateBeforeSave();
  }

  private async validateWorkItemKeys(): Promise<void> {
    // Rows that predate the column read back as null.
    if (this.workItemKeySequence == null) this.workItemKeySequence = 0;
    if (
      !Number.isSafeInteger(this.workItemKeySequence) ||
      this.workItemKeySequence < 0
    ) {
      throw new WriteInputError(
        'The work item key sequence must be a nonnegative integer.',
        'VALIDATION_WORK_ITEM_KEY_SEQUENCE',
      );
    }
    // An empty prefix means no keys, the same as none.
    if (this.workItemKeyPrefix === '') this.workItemKeyPrefix = null;
    if (this.workItemKeyPrefix === null) return;
    if (!WORK_ITEM_KEY_PREFIX.test(this.workItemKeyPrefix)) {
      throw new WriteInputError(
        'The work item key prefix must be 2 to 16 capital letters or digits and start with a letter.',
        'VALIDATION_WORK_ITEM_KEY_PREFIX',
      );
    }
    // Serialize with WorkItemKeySettingsService.setPrefix and other project saves.
    await lockWorkItemKeySettings(this.db, String(this.tenantId));
    const { rows } = await this.db.query(
      'SELECT id FROM projects WHERE tenant_id = ? AND work_item_key_prefix = ? AND id <> ?',
      this.tenantId,
      this.workItemKeyPrefix,
      this.id ?? '',
    );
    if (rows.length > 0) {
      throw new WriteInputError(
        'Another project in this tenant already uses that work item key prefix.',
        'VALIDATION_WORK_ITEM_KEY_PREFIX_TAKEN',
      );
    }
    // The workspace prefix for project-less items must not collide with it.
    const { rows: workspace } = await this.db.query(
      'SELECT id FROM work_item_key_settings WHERE tenant_id = ? AND prefix = ?',
      this.tenantId,
      this.workItemKeyPrefix,
    );
    if (workspace.length > 0) {
      throw new WriteInputError(
        'The workspace already uses that work item key prefix.',
        'VALIDATION_WORK_ITEM_KEY_PREFIX_TAKEN',
      );
    }
  }

  protected override _hierarchyWhere(): Record<string, string | null> {
    assertProjectTenant(this.tenantId);
    return { tenantId: this.tenantId };
  }

  private async validateParent(): Promise<void> {
    if (!this.parentId) return;
    if (usesPostgresDialect(this.db)) {
      // Two writers trying to attach the two roots to each other must not
      // both validate against the state before either move.
      const isolation = await this.db.query('SHOW transaction_isolation');
      if (isolation.rows[0]?.transaction_isolation === 'repeatable read') {
        throw new Error(
          'Project hierarchy writes require read committed or serializable isolation.',
        );
      }
      await this.db.query(
        "SELECT pg_advisory_xact_lock(hashtext('smrt-projects:hierarchy'), hashtext(?))",
        this.tenantId ?? '',
      );
    }
    const visited = new Set<string>();
    if (this.id) visited.add(this.id);
    let ancestor: string | null = this.parentId;
    while (ancestor) {
      if (visited.has(ancestor))
        throw new Error('Project hierarchy would contain a cycle.');
      visited.add(ancestor);
      const { rows } = await this.db.query(
        'SELECT CAST(parent_id AS VARCHAR) AS parent_id, CAST(tenant_id AS VARCHAR) AS tenant_id FROM projects WHERE id = ?',
        ancestor,
      );
      const parent = rows[0];
      if (!parent || (parent.tenant_id ?? null) !== this.tenantId) {
        throw new Error(
          'Parent must be an existing project in the same tenant.',
        );
      }
      ancestor = typeof parent.parent_id === 'string' ? parent.parent_id : null;
    }
  }

  override async moveTo(parent: this | string | null): Promise<void> {
    const previous = this.parentId;
    if (parent && typeof parent !== 'string' && !parent.id) {
      throw new Error('Parent must be a saved project.');
    }
    this.parentId = typeof parent === 'string' ? parent : (parent?.id ?? null);
    try {
      await this.save();
    } catch (error) {
      this.parentId = previous;
      throw error;
    }
  }

  /** Resolve the sole board or the unique default. Returns null for a boardless project. */
  async getBoard(): Promise<ProjectBoard | null> {
    assertProjectTenant(this.tenantId);
    if (!this.id) return null;
    const { ProjectBoardCollection } = await import(
      '../collections/ProjectBoards.js'
    );
    const boards = await ProjectBoardCollection.create({
      ...this.options,
      db: this.db,
    });
    const selected = await boards.resolve(this.id, this.tenantId);
    if (
      selected &&
      this.#board &&
      selected.id === this.#board.id &&
      selected.db === this.#board.db &&
      selected.updated_at?.toISOString() ===
        this.#board.updated_at?.toISOString()
    )
      return this.#board;
    this.#board = selected;
    return selected;
  }

  private async requireBoard(): Promise<ProjectBoard> {
    const board = await this.getBoard();
    if (!board) throw new Error('Project has no tracker board.');
    return board;
  }

  /** Get the resolved board's provider client. */
  async getClient(): Promise<IProject> {
    return (await this.requireBoard()).getClient();
  }

  /** Clear the cached provider client. */
  clearClient(): void {
    this.#board?.clearClient();
  }

  /** Refresh the resolved board and initialize empty canonical header fields. */
  async sync(options: SyncOptions = {}): Promise<this> {
    const preResolved = resolvedBoardsForSync.get(this);
    if (preResolved) resolvedBoardsForSync.delete(this);
    const board = preResolved ?? (await this.requireBoard());
    await board.sync(options);
    const title = this.title || board.title;
    const description = this.description || board.description;
    const owner = this.owner || board.owner;
    const url = this.url || board.url;
    if (
      title !== this.title ||
      description !== this.description ||
      owner !== this.owner ||
      url !== this.url
    ) {
      Object.assign(this, { title, description, owner, url });
      await this.save();
    }
    return this;
  }

  /** Add an issue or pull request to the resolved board. */
  async addItem(item: Issue | PullRequest): Promise<ProjectItem> {
    return (await this.requireBoard()).addItem(item);
  }

  /** Remove a provider item from the resolved board. */
  async removeItem(itemId: string): Promise<void> {
    await (await this.requireBoard()).removeItem(itemId);
  }

  /** Read one provider item from the resolved board. */
  async getItem(itemId: string): Promise<ProjectItem | null> {
    return (await this.requireBoard()).getItem(itemId);
  }

  /** List the items on the resolved board. */
  async listItems(filters?: ItemFilters): Promise<ProjectItem[]> {
    return (await this.requireBoard()).listItems(filters);
  }

  /** Move a provider item into a status on the resolved board. */
  async updateItemStatus(itemId: string, status: string): Promise<void> {
    await (await this.requireBoard()).updateItemStatus(itemId, status);
  }

  /** Update a provider field on the resolved board. */
  async updateItemField(
    itemId: string,
    fieldId: string,
    value: unknown,
  ): Promise<void> {
    await (await this.requireBoard()).updateItemField(itemId, fieldId, value);
  }

  /** Read provider statuses from the resolved board. */
  async getStatuses(): Promise<ProjectStatus[]> {
    return (await this.requireBoard()).getStatuses();
  }

  /** Read provider fields from the resolved board. */
  async getFields(): Promise<ProjectField[]> {
    return (await this.requireBoard()).getFields();
  }

  /** Read provider items in one status on the resolved board. */
  async getItemsByStatus(status: string): Promise<ProjectItem[]> {
    return (await this.requireBoard()).getItemsByStatus(status);
  }

  /** Move an issue or pull request on the resolved board. */
  async moveItem(item: Issue | PullRequest, status: string): Promise<void> {
    await (await this.requireBoard()).moveItem(item, status);
  }

  /** Analyze the resolved board's health. */
  async analyzeHealth(): Promise<string> {
    return (await this.requireBoard()).analyzeHealth();
  }

  /** Get a canonical project by title. */
  static async getByTitle(
    title: string,
    options: SmrtObjectOptions = {},
  ): Promise<Project | null> {
    const { ProjectCollection } = await import('../collections/Projects.js');
    return (await ProjectCollection.create(options)).findByTitle(title);
  }
}
