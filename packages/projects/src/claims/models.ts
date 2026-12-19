import { AsyncLocalStorage } from 'node:async_hooks';
import {
  crossPackageRef,
  field,
  foreignKey,
  SmrtCollection,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import { WorkItem } from '../models/WorkItem.js';

const writer = new AsyncLocalStorage<SmrtObject>();
const CLAIM_WRITE_CONTRACT = {
  owner: 'WorkItemClaimsService',
  refusal: 'Use WorkItemClaimsService to write work item claims.',
} as const;

function assertClaimWrite(record: SmrtObject): void {
  if (writer.getStore() !== record)
    throw new Error(CLAIM_WRITE_CONTRACT.refusal);
}

/** Internal persistence for a record selected by the authorized service. */
export function saveClaimRecord<T extends SmrtObject>(record: T): Promise<T> {
  return writer.run(record, () => record.save());
}

/** The current assignment. The canonical work item event stream preserves revisions. */
@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'work_item_assignments',
  api: false,
  mcp: false,
  cli: false,
  conflictColumns: ['tenant_id', 'work_item_id'],
})
export class WorkItemAssignment extends SmrtObject {
  static readonly commandWriteContract = CLAIM_WRITE_CONTRACT;

  @tenantId()
  tenantId = '';

  @foreignKey(WorkItem, { required: true, requiredFor: 'idempotency' })
  workItemId = '';

  @crossPackageRef('@happyvertical/smrt-profiles:Profile', { nullable: true })
  profileId: string | null = null;

  @crossPackageRef('@happyvertical/smrt-users:Group', { nullable: true })
  groupId: string | null = null;

  override async save(
    options?: Parameters<SmrtObject['save']>[0],
  ): Promise<this> {
    assertClaimWrite(this);
    return super.save(options);
  }

  override async delete(): Promise<never> {
    throw new Error('Work item claim slots cannot be deleted.');
  }
}

/** One current claim slot per item. Claim generations and their history outlive release. */
@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'work_item_claims',
  api: false,
  mcp: false,
  cli: false,
  conflictColumns: ['tenant_id', 'work_item_id'],
})
export class WorkItemClaim extends SmrtObject {
  static readonly commandWriteContract = CLAIM_WRITE_CONTRACT;

  @tenantId()
  tenantId = '';

  @foreignKey(WorkItem, { required: true, requiredFor: 'idempotency' })
  workItemId = '';

  @crossPackageRef('@happyvertical/smrt-users:User', {
    required: true,
    requiredFor: 'authentication',
  })
  holderUserId = '';

  @crossPackageRef('@happyvertical/smrt-profiles:Profile', {
    required: true,
    requiredFor: 'integrity',
  })
  holderProfileId = '';

  kind: 'human' | 'agent' = 'human';
  state: 'active' | 'released' | 'expired' = 'active';

  /** The canonical item version allocated at acquisition. */
  generation = 1;

  /** The canonical item version allocated at the last mutation of this slot. */
  version = 1;

  @field({ type: 'integer', nullable: true })
  expiresAtMs: number | null = null;

  /** Optional attribution of the latest transitions: who ran the work, where and why. */
  @field({ type: 'text', nullable: true })
  runtime: string | null = null;

  @field({ type: 'text', nullable: true })
  session: string | null = null;

  @field({ type: 'text', nullable: true })
  branch: string | null = null;

  @field({ type: 'text', nullable: true })
  worktree: string | null = null;

  @field({ type: 'text', nullable: true })
  reason: string | null = null;

  /** Structured handoff, conventionally JSON text. */
  @field({ type: 'text', nullable: true })
  handoff: string | null = null;

  override async save(
    options?: Parameters<SmrtObject['save']>[0],
  ): Promise<this> {
    assertClaimWrite(this);
    return super.save(options);
  }

  override async delete(): Promise<never> {
    throw new Error('Work item claim slots cannot be deleted.');
  }
}

export class WorkItemAssignmentCollection extends SmrtCollection<WorkItemAssignment> {
  static readonly _itemClass = WorkItemAssignment;

  prepare(input: Pick<WorkItemAssignment, 'tenantId' | 'workItemId'>) {
    return this.createUnsaved(input);
  }
}

export class WorkItemClaimCollection extends SmrtCollection<WorkItemClaim> {
  static readonly _itemClass = WorkItemClaim;

  prepare(input: Pick<WorkItemClaim, 'tenantId' | 'workItemId'>) {
    return this.createUnsaved(input);
  }
}
