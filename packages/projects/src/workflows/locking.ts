import {
  isDatabaseTransactionActive,
  usesPostgresDialect,
} from '@happyvertical/smrt-core';
import { getCurrentTenant } from '@happyvertical/smrt-tenancy';
import {
  type DatabaseInterface,
  isTransactionHandle,
} from '@happyvertical/sql';
import {
  type Lane,
  LaneCollection,
  type WorkItemWorkflowPlacement,
  WorkItemWorkflowPlacementCollection,
} from './models.js';

export class WorkItemWorkflowError extends Error {
  constructor(
    readonly code:
      | 'denied'
      | 'missing'
      | 'invalid'
      | 'stale'
      | 'in-use'
      | 'capacity',
    message: string,
  ) {
    super(message);
    this.name = 'WorkItemWorkflowError';
  }
}

export interface WorkItemLane {
  id: string;
  workflowId: string;
  name: string;
  claimable: boolean;
  terminal: boolean;
  wipLimit: number | null;
  allowedTransitionLaneIds: readonly string[];
}

export type WorkItemPlacement = Pick<
  WorkItemWorkflowPlacement,
  'workItemId' | 'workflowId' | 'laneId' | 'workItemTypeId'
>;

export interface LockedWorkItemWorkflow {
  placement: WorkItemPlacement;
  /** Missing only when stored data needs explicit recovery. */
  lane: WorkItemLane | null;
}

export function assertWorkflowTenant(tenantId: string): void {
  if (!tenantId || getCurrentTenant()?.tenantId !== tenantId)
    throw new WorkItemWorkflowError(
      'denied',
      'An active matching tenant is required.',
    );
}

export function workflowTransactionActive(tx: DatabaseInterface): boolean {
  return isDatabaseTransactionActive(tx) || isTransactionHandle(tx);
}

function assertWorkflowTransaction(tx: DatabaseInterface, tenantId: string) {
  assertWorkflowTenant(tenantId);
  if (!workflowTransactionActive(tx))
    throw new WorkItemWorkflowError(
      'invalid',
      'Workflow locks require a transaction.',
    );
}

/** Every writer affecting lane semantics, capacity or placement takes this
 * lock before taking any canonical WorkItem lock. */
export async function lockWorkflow(
  tx: DatabaseInterface,
  tenantId: string,
  workflowId: string,
): Promise<void> {
  assertWorkflowTransaction(tx, tenantId);
  const selector = 'WHERE tenant_id = ? AND id = ?';
  // DuckDB's write conflict aborts a competing transaction on the same row.
  // A real SQLite write also enforces lock acquisition on caller-owned handles.
  const postgres =
    tx.engine === 'postgres' ||
    tx.engine === 'pglite' ||
    usesPostgresDialect(tx);
  if (
    !postgres &&
    tx.engine !== 'duckdb' &&
    tx.engine !== 'node-sqlite' &&
    tx.engine !== 'libsql'
  )
    throw new WorkItemWorkflowError(
      'invalid',
      'This database cannot lock workflows.',
    );
  if (!postgres) {
    await tx.query(
      `UPDATE work_item_workflows SET updated_at = updated_at ${selector}`,
      tenantId,
      workflowId,
    );
  }
  const lockClause = postgres ? ' FOR UPDATE' : '';
  const result = await tx.query(
    `SELECT id FROM work_item_workflows ${selector}${lockClause}`,
    tenantId,
    workflowId,
  );
  if (!result.rows.length)
    throw new WorkItemWorkflowError('missing', 'Workflow is unavailable.');
}

export function laneView(lane: Lane): WorkItemLane {
  let allowedTransitionLaneIds: unknown;
  try {
    allowedTransitionLaneIds = JSON.parse(lane.allowedTransitions);
  } catch {
    throw new WorkItemWorkflowError(
      'invalid',
      'Stored transition configuration is invalid.',
    );
  }
  if (
    !Array.isArray(allowedTransitionLaneIds) ||
    allowedTransitionLaneIds.some((id) => typeof id !== 'string')
  )
    throw new WorkItemWorkflowError(
      'invalid',
      'Stored transition configuration is invalid.',
    );
  return {
    id: String(lane.id),
    workflowId: lane.workflowId,
    name: lane.name,
    claimable: lane.claimable,
    terminal: lane.terminal,
    wipLimit: lane.wipLimit,
    allowedTransitionLaneIds,
  };
}

export function placementView(
  row: WorkItemWorkflowPlacement,
): WorkItemPlacement {
  return {
    workItemId: row.workItemId,
    workflowId: row.workflowId,
    laneId: row.laneId,
    workItemTypeId: row.workItemTypeId,
  };
}

/** The first read is only a lock hint. Read the authoritative lane after
 * acquiring its immutable workflow's lock. */
export async function lockWorkItemWorkflow(
  tx: DatabaseInterface,
  tenantId: string,
  workItemId: string,
): Promise<LockedWorkItemWorkflow | null> {
  assertWorkflowTransaction(tx, tenantId);
  const placements = await WorkItemWorkflowPlacementCollection.create({
    db: tx,
  });
  const where = { tenantId, workItemId };
  const hint = await placements.findOne({ where });
  if (!hint) return null;
  await lockWorkflow(tx, tenantId, hint.workflowId);
  const locked = await readWorkItemWorkflow(tx, tenantId, workItemId);
  if (!locked || locked.placement.workflowId !== hint.workflowId)
    throw new WorkItemWorkflowError(
      'stale',
      'Work item placement changed. Retry.',
    );
  return locked;
}

/** Advisory inspection. Acquire the workflow lock for any dependent write. */
export async function readWorkItemWorkflow(
  db: DatabaseInterface,
  tenantId: string,
  workItemId: string,
): Promise<LockedWorkItemWorkflow | null> {
  assertWorkflowTenant(tenantId);
  const placements = await WorkItemWorkflowPlacementCollection.create({ db });
  const row = await placements.findOne({ where: { tenantId, workItemId } });
  if (!row) return null;
  const lanes = await LaneCollection.create({ db });
  const lane = await lanes.findOne({
    where: { id: row.laneId, workflowId: row.workflowId, tenantId },
  });
  return { placement: placementView(row), lane: lane ? laneView(lane) : null };
}

/** Call after the canonical item lock to fence concurrent first placement. */
export async function assertWorkItemWorkflowCurrent(
  tx: DatabaseInterface,
  tenantId: string,
  workItemId: string,
  locked: LockedWorkItemWorkflow | null,
): Promise<void> {
  assertWorkflowTransaction(tx, tenantId);
  const placements = await WorkItemWorkflowPlacementCollection.create({
    db: tx,
  });
  const row = await placements.findOne({ where: { workItemId, tenantId } });
  if (
    (row?.workflowId ?? null) !== (locked?.placement.workflowId ?? null) ||
    (row?.laneId ?? null) !== (locked?.placement.laneId ?? null)
  )
    throw new WorkItemWorkflowError(
      'stale',
      'Work item placement changed. Retry.',
    );
}
