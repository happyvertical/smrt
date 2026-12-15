import {
  foreignKey,
  SmrtCollection,
  SmrtObject,
  type SmrtObjectOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import { validateWorkItemOwner } from './work-item-ownership';

export interface WorkItemWatchOptions extends SmrtObjectOptions {
  tenantId?: string;
  workItemId?: string;
  watcherId?: string;
}

@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'work_item_watches',
  api: false,
  cli: false,
  mcp: false,
  indexes: [
    {
      name: 'work_item_watches_watcher_key',
      unique: true,
      columns: ['tenantId', 'workItemId', 'watcherId'],
    },
  ],
})
export class WorkItemWatch extends SmrtObject {
  @tenantId()
  tenantId = '';

  @foreignKey('WorkItem', { onUpdate: 'NO ACTION' })
  workItemId = '';

  watcherId = '';

  constructor(options: WorkItemWatchOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.workItemId !== undefined) this.workItemId = options.workItemId;
    if (options.watcherId !== undefined) this.watcherId = options.watcherId;
  }

  protected override async validateBeforeSave(): Promise<void> {
    if (!this.watcherId.trim()) throw new TypeError('Watcher id is required.');
    await validateWorkItemOwner(this.db, this.workItemId, this.tenantId);
    await super.validateBeforeSave();
  }
}

export class WorkItemWatchCollection extends SmrtCollection<WorkItemWatch> {
  static readonly _itemClass = WorkItemWatch;
}
