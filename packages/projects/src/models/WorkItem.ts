import { type SmrtSaveOptions, smrt } from '@happyvertical/smrt-core';
import {
  requireTenantId,
  TenantIsolationError,
  TenantScoped,
  tenantId,
} from '@happyvertical/smrt-tenancy';
import {
  RepositoryDiscussion,
  type RepositoryDiscussionOptions,
} from './RepositoryDiscussion';

export interface WorkItemOptions extends RepositoryDiscussionOptions {
  tenantId?: string | null;
  version?: number;
  priority?: number;
  neededBy?: Date | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'work_items',
  collection: 'issues',
  previousQualifiedNames: ['@happyvertical/smrt-projects:Issue'],
  api: { path: 'issues', include: ['list', 'get'] },
  mcp: { include: ['list', 'get', 'sync', 'incorporateFeedback'] },
  cli: {
    include: ['list', 'get', 'sync', 'incorporateFeedback', 'rollback'],
    skipApiCheck: true,
  },
  indexes: [
    {
      name: 'work_items_repository_number_idx',
      columns: ['tenantId', 'repositoryId', 'number'],
    },
    {
      name: 'work_items_repository_node_idx',
      columns: ['tenantId', 'repositoryId', 'nodeId'],
    },
  ],
})
export class WorkItem extends RepositoryDiscussion {
  @tenantId()
  tenantId = '';

  version = 0;
  priority = 0;
  neededBy: Date | null = null;

  constructor(options: WorkItemOptions = {}) {
    super(options);
    if (options.tenantId != null) this.tenantId = options.tenantId;
    if (options.version !== undefined) this.version = options.version;
    if (options.priority !== undefined) this.priority = options.priority;
    if (options.neededBy !== undefined) this.neededBy = options.neededBy;
  }

  override get id(): string | null | undefined {
    return super.id;
  }

  override set id(value: string | null | undefined) {
    if (this.isPersisted && value !== super.id) {
      throw new TypeError('Work item id is immutable.');
    }
    super.id = value;
  }

  override async save(options: SmrtSaveOptions = {}): Promise<this> {
    if (!this.isPersisted || !this.updated_at) return super.save(options);
    return super.save({
      ...options,
      expectedUpdatedAt: options.expectedUpdatedAt ?? this.updated_at,
    });
  }

  protected override async validateBeforeSave(): Promise<void> {
    const tenant = requireTenantId();
    if (this.tenantId && this.tenantId !== tenant) {
      throw new TenantIsolationError('Work item belongs to another tenant.');
    }
    this.tenantId = tenant;
    if (this.id && !UUID.test(this.id)) {
      throw new TypeError('Work item id must be a UUID.');
    }
    if (!Number.isSafeInteger(this.version) || this.version < 0) {
      throw new TypeError(
        'Work item version must be a nonnegative safe integer.',
      );
    }
    if (!Number.isSafeInteger(this.priority) || this.priority < 0) {
      throw new TypeError(
        'Work item priority must be a nonnegative safe integer.',
      );
    }
    await this.validateOwner('projects', this.projectId, tenant);
    await this.validateOwner('repositories', this.repositoryId, tenant);
    await super.validateBeforeSave();
  }

  private async validateOwner(
    table: 'projects' | 'repositories',
    id: string | undefined,
    tenant: string,
  ) {
    if (!id) return;
    const { rows } = await this.db.query(
      `SELECT id FROM ${table} WHERE id = ? AND tenant_id = ?`,
      id,
      tenant,
    );
    if (!rows.length) {
      throw new TenantIsolationError(
        'Work item parent does not belong to this tenant.',
      );
    }
  }
}
