import { field, type SmrtSaveOptions, smrt } from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import {
  RepositoryDiscussion,
  type RepositoryDiscussionOptions,
} from './RepositoryDiscussion';

export interface WorkItemOptions extends RepositoryDiscussionOptions {
  tenantId?: string | null;
  version?: number;
  priority?: number;
  neededBy?: Date | null;
  key?: string | null;
  keyNumber?: number | null;
}

/** A human-readable key such as `WORK-12`. */
export const WORK_ITEM_KEY = /^([A-Z][A-Z0-9]{1,15})-([1-9][0-9]{0,15})$/;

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
  widenParentExposure: {
    api: ['list', 'get'],
    mcp: ['list', 'get', 'sync', 'incorporateFeedback'],
    cli: ['list', 'get', 'sync', 'incorporateFeedback', 'rollback'],
  },
  indexes: [
    {
      name: 'work_items_key_idx',
      unique: true,
      columns: ['tenantId', 'key'],
    },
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

  /** Human-readable key such as WORK-12, unique per tenant. Empty when none was assigned. */
  @field({ type: 'text', nullable: true })
  key: string | null = null;

  /** The number part of a key issued under the project's prefix. */
  @field({ type: 'integer', nullable: true })
  keyNumber: number | null = null;

  constructor(options: WorkItemOptions = {}) {
    super(options);
    if (options.tenantId != null) this.tenantId = options.tenantId;
    if (options.version !== undefined) this.version = options.version;
    if (options.priority !== undefined) this.priority = options.priority;
    if (options.neededBy !== undefined) this.neededBy = options.neededBy;
    if (options.key !== undefined) this.key = options.key;
    if (options.keyNumber !== undefined) this.keyNumber = options.keyNumber;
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

  protected override async claimProviderMutation(
    revision: Date | string,
  ): Promise<() => void> {
    await super.claimProviderMutation(revision);
    const version = this.version;
    if (!Number.isSafeInteger(version + 1)) {
      throw new TypeError('The work item version cannot be advanced.');
    }
    this.version++;
    return () => {
      this.version = version;
    };
  }

  protected override async validateBeforeSave(): Promise<void> {
    this.tenantId = await this.requireDiscussionTenant();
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
    if (
      this.key !== null &&
      (typeof this.key !== 'string' || !WORK_ITEM_KEY.test(this.key))
    ) {
      throw new TypeError('Work item key must look like WORK-12.');
    }
    if (
      this.keyNumber !== null &&
      (this.key === null ||
        !Number.isSafeInteger(this.keyNumber) ||
        this.keyNumber < 1)
    ) {
      throw new TypeError('Work item key number requires a key.');
    }
    await super.validateBeforeSave();
  }
}
