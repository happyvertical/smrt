import {
  foreignKey,
  SmrtCollection,
  SmrtObject,
  type SmrtObjectOptions,
  smrt,
} from '@happyvertical/smrt-core';
import {
  requireTenantId,
  TenantIsolationError,
  TenantScoped,
  tenantId,
} from '@happyvertical/smrt-tenancy';
import { validateWorkItemOwner } from './work-item-ownership';

export interface WorkItemOriginKey {
  tenantId: string;
  connectionId: string;
  sourceType: string;
  externalId: string;
}

export interface WorkItemOriginOptions
  extends SmrtObjectOptions,
    Partial<WorkItemOriginKey> {
  workItemId?: string | null;
  href?: string | null;
  deletedAt?: Date | null;
  sourceRevision?: number;
  sourceDigest?: string | null;
}

@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'work_item_origins',
  api: false,
  mcp: false,
  cli: false,
  indexes: [
    {
      name: 'work_item_origins_identity_key',
      unique: true,
      columns: ['tenantId', 'connectionId', 'sourceType', 'externalId'],
    },
    { name: 'work_item_origins_item_idx', columns: ['workItemId'] },
  ],
})
export class WorkItemOrigin extends SmrtObject implements WorkItemOriginKey {
  @tenantId()
  tenantId = '';

  @foreignKey('WorkItem', { nullable: true, onUpdate: 'NO ACTION' })
  workItemId: string | null = null;

  connectionId = '';
  sourceType = '';
  externalId = '';
  href: string | null = null;
  deletedAt: Date | null = null;
  sourceRevision = 0;
  sourceDigest: string | null = null;

  constructor(options: WorkItemOriginOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.workItemId !== undefined) this.workItemId = options.workItemId;
    if (options.connectionId !== undefined)
      this.connectionId = options.connectionId;
    if (options.sourceType !== undefined) this.sourceType = options.sourceType;
    if (options.externalId !== undefined) this.externalId = options.externalId;
    if (options.href !== undefined) this.href = options.href;
    if (options.deletedAt !== undefined) this.deletedAt = options.deletedAt;
    if (options.sourceRevision !== undefined)
      this.sourceRevision = options.sourceRevision;
    if (options.sourceDigest !== undefined)
      this.sourceDigest = options.sourceDigest;
  }

  protected override async validateBeforeSave(): Promise<void> {
    if (
      ![this.connectionId, this.sourceType, this.externalId].every(
        (part) => typeof part === 'string' && part.trim().length > 0,
      )
    ) {
      throw new TypeError(
        'Work item origin requires a connection, source type, and external id.',
      );
    }
    if (!Number.isSafeInteger(this.sourceRevision) || this.sourceRevision < 0) {
      throw new TypeError(
        'Work item origin source revision must be a nonnegative safe integer.',
      );
    }
    if (this.workItemId) {
      await validateWorkItemOwner(this.db, this.workItemId, this.tenantId);
    } else if (!this.deletedAt) {
      throw new TypeError('An active work item origin requires a work item.');
    } else if (this.tenantId && this.tenantId !== requireTenantId()) {
      throw new TenantIsolationError(
        'Work item origin belongs to another tenant.',
      );
    }
    await super.validateBeforeSave();
  }
}

export class WorkItemOriginCollection extends SmrtCollection<WorkItemOrigin> {
  static readonly _itemClass = WorkItemOrigin;
}
