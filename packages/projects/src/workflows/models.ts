import { AsyncLocalStorage } from 'node:async_hooks';
import {
  field,
  foreignKey,
  SmrtCollection,
  type SmrtCreateInput,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';

const internal = { api: false, cli: false, mcp: false } as const;
const writer = new AsyncLocalStorage<SmrtObject>();
const commandWriteContract = {
  owner: 'WorkItemWorkflowService',
  refusal: 'Use WorkItemWorkflowService to change workflow records.',
} as const;

function assertWorkflowWrite(record: SmrtObject): void {
  if (writer.getStore() !== record)
    throw new Error(commandWriteContract.refusal);
}

/** Internal persistence, imported only by the authorized service. */
export function saveWorkflowRecord<T extends SmrtObject>(record: T) {
  return writer.run(record, () => record.save());
}

export function deleteWorkflowRecord(record: SmrtObject) {
  return writer.run(record, () => record.delete());
}

@TenantScoped({ mode: 'required' })
@smrt({ tableName: 'work_item_workflows', ...internal })
export class Workflow extends SmrtObject {
  static readonly commandWriteContract = commandWriteContract;

  @tenantId() tenantId = '';
  @field({ required: true, requiredFor: 'identity' }) name = '';
  override async save(
    options?: Parameters<SmrtObject['save']>[0],
  ): Promise<this> {
    assertWorkflowWrite(this);
    return super.save(options);
  }

  override async delete(options?: Parameters<SmrtObject['delete']>[0]) {
    assertWorkflowWrite(this);
    return super.delete(options);
  }
}

@TenantScoped({ mode: 'required' })
@smrt({ tableName: 'work_item_workflow_lanes', ...internal })
export class Lane extends SmrtObject {
  static readonly commandWriteContract = commandWriteContract;

  @tenantId() tenantId = '';
  @foreignKey(Workflow, {
    required: true,
    requiredFor: 'identity',
    onUpdate: 'NO ACTION',
    onDelete: 'NO ACTION',
  })
  workflowId = '';
  @field({ required: true, requiredFor: 'identity' }) name = '';
  claimable = false;
  terminal = false;
  @field({ type: 'integer', nullable: true }) wipLimit: number | null = null;
  @field({ default: '[]' }) allowedTransitions = '[]';
  isDefault = false;
  isOngoing = false;
  everUsed = false;
  override async save(
    options?: Parameters<SmrtObject['save']>[0],
  ): Promise<this> {
    assertWorkflowWrite(this);
    return super.save(options);
  }

  override async delete(options?: Parameters<SmrtObject['delete']>[0]) {
    assertWorkflowWrite(this);
    return super.delete(options);
  }
}

@TenantScoped({ mode: 'required' })
@smrt({ tableName: 'work_item_types', ...internal })
export class WorkItemType extends SmrtObject {
  static readonly commandWriteContract = commandWriteContract;

  @tenantId() tenantId = '';
  @field({ required: true, requiredFor: 'identity' }) name = '';
  override async save(
    options?: Parameters<SmrtObject['save']>[0],
  ): Promise<this> {
    assertWorkflowWrite(this);
    return super.save(options);
  }

  override async delete(options?: Parameters<SmrtObject['delete']>[0]) {
    assertWorkflowWrite(this);
    return super.delete(options);
  }
}

@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'work_item_workflow_defaults',
  conflictColumns: ['tenant_id', 'scope_key'],
  ...internal,
})
export class WorkItemWorkflowDefault extends SmrtObject {
  static readonly commandWriteContract = commandWriteContract;

  @tenantId() tenantId = '';
  @field({ required: true, requiredFor: 'identity' }) scopeKey = '';
  @foreignKey(Workflow, {
    required: true,
    requiredFor: 'integrity',
    onUpdate: 'NO ACTION',
    onDelete: 'NO ACTION',
  })
  workflowId = '';
  @foreignKey(WorkItemType, {
    required: true,
    requiredFor: 'integrity',
    onUpdate: 'NO ACTION',
    onDelete: 'NO ACTION',
  })
  workItemTypeId = '';
  override async save(
    options?: Parameters<SmrtObject['save']>[0],
  ): Promise<this> {
    assertWorkflowWrite(this);
    return super.save(options);
  }

  override async delete(options?: Parameters<SmrtObject['delete']>[0]) {
    assertWorkflowWrite(this);
    return super.delete(options);
  }
}

@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'work_item_workflow_placements',
  conflictColumns: ['tenant_id', 'work_item_id'],
  indexes: [
    {
      name: 'work_item_workflow_placement_occupancy_idx',
      columns: ['tenantId', 'workflowId', 'laneId'],
    },
  ],
  ...internal,
})
export class WorkItemWorkflowPlacement extends SmrtObject {
  static readonly commandWriteContract = commandWriteContract;

  @tenantId() tenantId = '';
  @foreignKey('WorkItem', {
    required: true,
    requiredFor: 'identity',
    onUpdate: 'NO ACTION',
    onDelete: 'NO ACTION',
  })
  workItemId = '';
  @foreignKey(Workflow, {
    required: true,
    requiredFor: 'integrity',
    onUpdate: 'NO ACTION',
    onDelete: 'NO ACTION',
  })
  workflowId = '';
  @foreignKey(Lane, {
    required: true,
    requiredFor: 'integrity',
    onUpdate: 'NO ACTION',
    onDelete: 'NO ACTION',
  })
  laneId = '';
  @foreignKey(WorkItemType, {
    required: true,
    requiredFor: 'integrity',
    onUpdate: 'NO ACTION',
    onDelete: 'NO ACTION',
  })
  workItemTypeId = '';
  override async save(
    options?: Parameters<SmrtObject['save']>[0],
  ): Promise<this> {
    assertWorkflowWrite(this);
    return super.save(options);
  }

  override async delete(options?: Parameters<SmrtObject['delete']>[0]) {
    assertWorkflowWrite(this);
    return super.delete(options);
  }
}

export class WorkflowCollection extends SmrtCollection<Workflow> {
  static readonly _itemClass = Workflow;
  prepareInsert(options: SmrtCreateInput<Workflow>) {
    return this.createUnsaved({ ...options, _insertOnly: true });
  }
}
export class LaneCollection extends SmrtCollection<Lane> {
  static readonly _itemClass = Lane;
  prepareInsert(options: SmrtCreateInput<Lane>) {
    return this.createUnsaved({ ...options, _insertOnly: true });
  }
}
export class WorkItemTypeCollection extends SmrtCollection<WorkItemType> {
  static readonly _itemClass = WorkItemType;
  prepareInsert(options: SmrtCreateInput<WorkItemType>) {
    return this.createUnsaved({ ...options, _insertOnly: true });
  }
}
export class WorkItemWorkflowDefaultCollection extends SmrtCollection<WorkItemWorkflowDefault> {
  static readonly _itemClass = WorkItemWorkflowDefault;
  prepareInsert(options: SmrtCreateInput<WorkItemWorkflowDefault>) {
    return this.createUnsaved({ ...options, _insertOnly: true });
  }
}
export class WorkItemWorkflowPlacementCollection extends SmrtCollection<WorkItemWorkflowPlacement> {
  static readonly _itemClass = WorkItemWorkflowPlacement;
  prepareInsert(options: SmrtCreateInput<WorkItemWorkflowPlacement>) {
    return this.createUnsaved({ ...options, _insertOnly: true });
  }
}
