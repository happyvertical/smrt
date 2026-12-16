import {
  foreignKey,
  SmrtCollection,
  SmrtObject,
  type SmrtObjectOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import { validateWorkItemOwner } from './work-item-ownership';

export interface WorkItemEventOptions extends SmrtObjectOptions {
  tenantId?: string;
  workItemId?: string;
  version?: number;
  type?: string;
  actorId?: string | null;
  correlationId?: string | null;
  data?: string;
}

@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'work_item_events',
  api: false,
  cli: false,
  mcp: false,
  hooks: { beforeDelete: 'beforeDelete' },
  indexes: [
    {
      name: 'work_item_events_item_version_idx',
      columns: ['tenantId', 'workItemId', 'version'],
    },
  ],
})
export class WorkItemEvent extends SmrtObject {
  @tenantId()
  tenantId = '';

  @foreignKey('WorkItem', { onUpdate: 'NO ACTION' })
  workItemId = '';

  version = 0;
  type = '';
  actorId: string | null = null;
  correlationId: string | null = null;
  data = '{}';

  constructor(options: WorkItemEventOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.workItemId !== undefined) this.workItemId = options.workItemId;
    if (options.version !== undefined) this.version = options.version;
    if (options.type !== undefined) this.type = options.type;
    if (options.actorId !== undefined) this.actorId = options.actorId;
    if (options.correlationId !== undefined)
      this.correlationId = options.correlationId;
    if (options.data !== undefined) this.data = options.data;
  }

  async beforeDelete(): Promise<void> {
    throw new TypeError('Work item events are append-only.');
  }

  protected override async validateBeforeSave(): Promise<void> {
    if (this.isPersisted)
      throw new TypeError('Work item events are append-only.');
    if (
      !this.type.trim() ||
      !Number.isSafeInteger(this.version) ||
      this.version < 0
    ) {
      throw new TypeError(
        'Work item event requires a type and a nonnegative version.',
      );
    }
    const data: unknown = JSON.parse(this.data);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new TypeError('Work item event data must encode a JSON object.');
    }
    await validateWorkItemOwner(this.db, this.workItemId, this.tenantId);
    await super.validateBeforeSave();
    this.requireInsertOnSave();
  }
}

export class WorkItemEventCollection extends SmrtCollection<WorkItemEvent> {
  static readonly _itemClass = WorkItemEvent;
}
