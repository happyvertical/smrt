import {
  isEmbeddedDatabase,
  withEmbeddedWriteTransaction,
} from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { ProjectCollection } from '../collections/Projects.js';
import { WorkItemCollection } from '../collections/WorkItems.js';
import { WorkItemEventCollection } from '../models/WorkItemEvent.js';
import {
  validateDefinition,
  type WorkflowDefinition,
  type WorkflowView,
  workflowText,
  workflowUuid,
  workflowView,
} from './definition.js';
import {
  assertWorkflowTenant,
  assertWorkItemWorkflowCurrent,
  type LockedWorkItemWorkflow,
  laneView,
  lockWorkflow,
  lockWorkItemWorkflow,
  placementView,
  readWorkItemWorkflow,
  WorkItemWorkflowError,
  workflowTransactionActive,
} from './locking.js';
import {
  deleteWorkflowRecord,
  type Lane,
  LaneCollection,
  saveWorkflowRecord,
  WorkflowCollection,
  WorkItemTypeCollection,
  WorkItemWorkflowDefaultCollection,
  WorkItemWorkflowPlacementCollection,
} from './models.js';

export interface WorkItemWorkflowActor {
  tenantId: string;
  actorId: string;
}

export type WorkItemWorkflowAction =
  | 'read'
  | 'configure'
  | 'place'
  | 'move'
  | 'recover';

export interface WorkItemWorkflowTarget {
  workflowId?: string;
  workItemTypeId?: string;
  projectTypeKey?: string | null;
  workItemId?: string;
  laneId?: string;
}

export type AuthorizeWorkItemWorkflow = (
  actor: Readonly<WorkItemWorkflowActor>,
  action: WorkItemWorkflowAction,
  target: Readonly<WorkItemWorkflowTarget>,
  db: DatabaseInterface,
) => boolean | Promise<boolean>;

export interface WorkItemWorkflowDefaults {
  projectTypeKey: string | null;
  workflowId: string;
  workItemTypeId: string;
}

interface PlacementMutation {
  workItemId: string;
  expectedVersion: number;
}

export interface WorkItemWorkflowClaimFence {
  claimGeneration?: number;
  claimVersion?: number;
}

/** Trusted host composition should bind the claims service's transaction fence. */
export type WorkItemWorkflowMoveGuard = (
  tx: DatabaseInterface,
  input: WorkItemWorkflowClaimFence & {
    tenantId: string;
    workItemId: string;
    actorId: string;
  },
) => Promise<void>;

export interface PlaceWorkItem extends PlacementMutation {
  workflowId?: string;
  workItemTypeId?: string;
  laneId?: string;
}

export interface MoveWorkItem
  extends PlacementMutation,
    WorkItemWorkflowClaimFence {
  laneId: string;
}

function defaultScope(projectTypeKey: string | null) {
  return projectTypeKey === null
    ? 'standalone'
    : `project:${workflowText(projectTypeKey)}`;
}

function missing(resource: string): never {
  throw new WorkItemWorkflowError('missing', `${resource} is unavailable.`);
}

function stale(): never {
  throw new WorkItemWorkflowError(
    'stale',
    'Work item changed. Retry with its current version.',
  );
}

/** Service entry point for every workflow configuration and placement write. */
export class WorkItemWorkflowService {
  constructor(
    private readonly db: DatabaseInterface,
    private readonly authorize: AuthorizeWorkItemWorkflow,
    private readonly guardMove?: WorkItemWorkflowMoveGuard,
  ) {}

  private async run<T>(
    actor: WorkItemWorkflowActor,
    action: WorkItemWorkflowAction,
    target: WorkItemWorkflowTarget,
    work: (
      db: DatabaseInterface,
      tenantId: string,
      actorId: string,
    ) => Promise<T>,
  ): Promise<T> {
    assertWorkflowTenant(actor?.tenantId);
    if (typeof actor.actorId !== 'string' || !actor.actorId.trim())
      throw new WorkItemWorkflowError(
        'denied',
        'An authenticated workflow actor is required.',
      );
    const identity = Object.freeze({
      tenantId: actor.tenantId,
      actorId: actor.actorId,
    });
    const operate = async (db: DatabaseInterface) => {
      assertWorkflowTenant(identity.tenantId);
      if (
        (await this.authorize?.(
          identity,
          action,
          Object.freeze({ ...target }),
          db,
        )) !== true
      )
        throw new WorkItemWorkflowError('denied', 'Workflow operation denied.');
      return work(db, identity.tenantId, identity.actorId);
    };
    if (action === 'read' || workflowTransactionActive(this.db))
      return operate(this.db);
    return withEmbeddedWriteTransaction(
      this.db,
      isEmbeddedDatabase(this.db),
      operate,
    );
  }

  /** A complete graph write. Used lanes keep their identity and disposition. */
  async saveWorkflow(
    actor: WorkItemWorkflowActor,
    input: WorkflowDefinition,
  ): Promise<WorkflowView> {
    const definition = validateDefinition(input);
    return this.run(
      actor,
      'configure',
      { workflowId: definition.id },
      async (db, tenantId) => {
        const workflows = await WorkflowCollection.create({ db });
        const where = { id: definition.id, tenantId };
        let workflow = await workflows.findOne({ where });
        const existingWorkflow = !!workflow;
        if (workflow) {
          await lockWorkflow(db, tenantId, definition.id);
          workflow = await workflows.findOne({ where });
          if (!workflow) missing('Workflow');
        } else {
          // An id belongs to one workflow globally. Use a strict insert so a
          // concurrent create or a foreign tenant's id cannot become an update.
          workflow = await workflows.prepareInsert({
            ...where,
            slug: definition.id,
          });
          workflow.name = definition.name;
          await saveWorkflowRecord(workflow);
        }
        const laneRows = await LaneCollection.create({ db });
        const current = await laneRows.list({
          where: { tenantId, workflowId: definition.id },
        });
        const placements = await WorkItemWorkflowPlacementCollection.create({
          db,
        });
        const byId = new Map(current.map((lane) => [String(lane.id), lane]));
        const referenced = new Set(
          current.flatMap((lane) => laneView(lane).allowedTransitionLaneIds),
        );
        for (const lane of current) {
          const next = definition.lanes.get(String(lane.id));
          const occupied = await placements.count({
            where: { tenantId, workflowId: definition.id, laneId: lane.id },
          });
          if (
            !next &&
            (current.length === 1 ||
              lane.isDefault ||
              lane.isOngoing ||
              lane.everUsed ||
              occupied ||
              referenced.has(String(lane.id)))
          )
            throw new WorkItemWorkflowError(
              'in-use',
              'A default, ongoing, last, referenced or used lane cannot be removed.',
            );
          if (
            next &&
            (lane.everUsed || occupied) &&
            (next.terminal !== lane.terminal ||
              next.claimable !== lane.claimable)
          )
            throw new WorkItemWorkflowError(
              'in-use',
              'A used lane cannot change its disposition.',
            );
          if (next?.wipLimit != null && next.wipLimit < occupied)
            throw new WorkItemWorkflowError(
              'capacity',
              'Lane capacity falls below current occupancy.',
            );
        }
        workflow.name = definition.name;
        if (existingWorkflow) await saveWorkflowRecord(workflow);
        const saved: Lane[] = [];
        for (const next of definition.lanes.values()) {
          const existing = byId.get(next.id);
          const lane =
            existing ??
            (await laneRows.prepareInsert({
              id: next.id,
              slug: next.id,
              tenantId,
              workflowId: definition.id,
            }));
          lane.name = next.name;
          lane.claimable = next.claimable;
          lane.terminal = next.terminal;
          lane.wipLimit = next.wipLimit;
          lane.allowedTransitions = JSON.stringify(
            next.allowedTransitionLaneIds,
          );
          lane.isDefault = next.id === definition.defaultLaneId;
          lane.isOngoing = next.id === definition.ongoingLaneId;
          await saveWorkflowRecord(lane);
          saved.push(lane);
        }
        for (const [id, previous] of byId) {
          if (!definition.lanes.has(id)) await deleteWorkflowRecord(previous);
        }
        return workflowView(workflow, saved);
      },
    );
  }

  listWorkflows(actor: WorkItemWorkflowActor): Promise<WorkflowView[]> {
    return this.run(actor, 'read', {}, async (db, tenantId) => {
      const workflows = await WorkflowCollection.create({ db });
      const lanes = await LaneCollection.create({ db });
      const rows = await workflows.list({
        where: { tenantId },
        orderBy: 'name ASC, id ASC',
      });
      return Promise.all(
        rows.map(async (workflow) =>
          workflowView(
            workflow,
            await lanes.list({
              where: { tenantId, workflowId: workflow.id },
              orderBy: 'name ASC, id ASC',
            }),
          ),
        ),
      );
    });
  }

  async saveWorkItemType(
    actor: WorkItemWorkflowActor,
    input: { id: string; name: string },
  ) {
    const id = workflowUuid(input.id);
    const name = workflowText(input.name);
    return this.run(
      actor,
      'configure',
      { workItemTypeId: id },
      async (db, tenantId) => {
        const types = await WorkItemTypeCollection.create({ db });
        const existing = await types.findOne({ where: { id, tenantId } });
        const type =
          existing ?? (await types.prepareInsert({ id, tenantId, slug: id }));
        type.name = name;
        await saveWorkflowRecord(type);
        return { id, name };
      },
    );
  }

  listWorkItemTypes(actor: WorkItemWorkflowActor) {
    return this.run(actor, 'read', {}, async (db, tenantId) => {
      const types = await WorkItemTypeCollection.create({ db });
      const rows = await types.list({
        where: { tenantId },
        orderBy: 'name ASC, id ASC',
      });
      return rows.map(({ id, name }) => ({ id: String(id), name }));
    });
  }

  async setDefaults(
    actor: WorkItemWorkflowActor,
    input: WorkItemWorkflowDefaults,
  ): Promise<WorkItemWorkflowDefaults> {
    const projectTypeKey =
      input.projectTypeKey === null ? null : workflowText(input.projectTypeKey);
    const scopeKey = defaultScope(projectTypeKey);
    const workflowId = workflowUuid(input.workflowId);
    const workItemTypeId = workflowUuid(input.workItemTypeId);
    return this.run(
      actor,
      'configure',
      { projectTypeKey, workflowId, workItemTypeId },
      async (db, tenantId) => {
        await lockWorkflow(db, tenantId, workflowId);
        await this.requireType(db, tenantId, workItemTypeId);
        const defaults = await WorkItemWorkflowDefaultCollection.create({ db });
        const where = { tenantId, scopeKey };
        const existing = await defaults.findOne({ where });
        const row = existing ?? (await defaults.prepareInsert(where));
        row.workflowId = workflowId;
        row.workItemTypeId = workItemTypeId;
        await saveWorkflowRecord(row);
        return { projectTypeKey, workflowId, workItemTypeId };
      },
    );
  }

  getDefaults(
    actor: WorkItemWorkflowActor,
    projectTypeKey: string | null,
  ): Promise<WorkItemWorkflowDefaults | null> {
    return this.run(actor, 'read', { projectTypeKey }, (db, tenantId) =>
      this.readDefaults(db, tenantId, projectTypeKey),
    );
  }

  async getPlacement(actor: WorkItemWorkflowActor, workItemId: string) {
    const id = workflowUuid(workItemId);
    return this.run(actor, 'read', { workItemId: id }, (db, tenantId) =>
      readWorkItemWorkflow(db, tenantId, id),
    );
  }

  async place(
    actor: WorkItemWorkflowActor,
    input: PlaceWorkItem,
  ): Promise<LockedWorkItemWorkflow> {
    const workItemId = workflowUuid(input.workItemId);
    const expectedVersion = this.version(input.expectedVersion);
    const explicitWorkflowId =
      input.workflowId === undefined
        ? undefined
        : workflowUuid(input.workflowId);
    const explicitWorkItemTypeId =
      input.workItemTypeId === undefined
        ? undefined
        : workflowUuid(input.workItemTypeId);
    const explicitLaneId =
      input.laneId === undefined ? undefined : workflowUuid(input.laneId);
    return this.run(
      actor,
      'place',
      {
        workItemId,
        workflowId: explicitWorkflowId,
        workItemTypeId: explicitWorkItemTypeId,
        laneId: explicitLaneId,
      },
      async (db, tenantId, actorId) => {
        const workItems = await WorkItemCollection.create({ db });
        const item = await workItems.findOne({
          where: { id: workItemId, tenantId },
        });
        if (!item) missing('Work item');
        const defaults =
          explicitWorkflowId && explicitWorkItemTypeId
            ? null
            : await this.resolveItemDefaults(
                db,
                tenantId,
                item.projectId ?? null,
              );
        const workflowId = explicitWorkflowId ?? defaults?.workflowId;
        const workItemTypeId =
          explicitWorkItemTypeId ?? defaults?.workItemTypeId;
        if (!workflowId || !workItemTypeId) missing('Workflow defaults');
        await lockWorkflow(db, tenantId, workflowId);
        await assertWorkItemWorkflowCurrent(db, tenantId, workItemId, null);
        await this.requireType(db, tenantId, workItemTypeId);
        const lane = await this.targetLane(
          db,
          tenantId,
          workflowId,
          explicitLaneId ? { id: explicitLaneId } : { isDefault: true },
        );
        if (lane.terminal)
          throw new WorkItemWorkflowError(
            'invalid',
            'Initial placement requires a nonterminal lane.',
          );
        await this.requireCapacity(db, lane);
        const current = await workItems.getForMutation({
          tenantId,
          id: workItemId,
          expectedVersion,
        });
        if (!current || current.projectId !== item.projectId) stale();
        await assertWorkItemWorkflowCurrent(db, tenantId, workItemId, null);
        const placements = await WorkItemWorkflowPlacementCollection.create({
          db,
        });
        const placement = await placements.prepareInsert({
          tenantId,
          workItemId,
          workflowId,
          workItemTypeId,
          laneId: String(lane.id),
        });
        await saveWorkflowRecord(placement);
        await this.markLaneUsed(lane);
        await this.appendEvent(
          db,
          tenantId,
          workItemId,
          current.version,
          actorId,
          'workflow.placed',
          {
            ...placementView(placement),
          },
        );
        return { placement: placementView(placement), lane: laneView(lane) };
      },
    );
  }

  async move(actor: WorkItemWorkflowActor, input: MoveWorkItem) {
    return this.changeLane(
      actor,
      input,
      'move',
      workflowUuid(input.laneId),
      null,
    );
  }

  async recover(
    actor: WorkItemWorkflowActor,
    input: PlacementMutation & WorkItemWorkflowClaimFence & { reason: string },
  ) {
    return this.changeLane(
      actor,
      input,
      'recover',
      null,
      workflowText(input.reason),
    );
  }

  private async changeLane(
    actor: WorkItemWorkflowActor,
    input: PlacementMutation & WorkItemWorkflowClaimFence,
    action: 'move' | 'recover',
    laneId: string | null,
    reason: string | null,
  ): Promise<LockedWorkItemWorkflow> {
    const workItemId = workflowUuid(input.workItemId);
    const expectedVersion = this.version(input.expectedVersion);
    const { claimGeneration, claimVersion } = input;
    const guard = this.guardMove;
    if (!guard)
      throw new WorkItemWorkflowError(
        'denied',
        'A transaction claim fence is required to move work items.',
      );
    return this.run(
      actor,
      action,
      { workItemId, laneId: laneId ?? undefined },
      async (db, tenantId, actorId) => {
        const locked = await lockWorkItemWorkflow(db, tenantId, workItemId);
        if (!locked) missing('Work item placement');
        const { workflowId, laneId: previousLaneId } = locked.placement;
        const lane = await this.targetLane(
          db,
          tenantId,
          workflowId,
          laneId ? { id: laneId } : { isOngoing: true },
        );
        const nextLaneId = String(lane.id);
        if (previousLaneId === nextLaneId || (!laneId && lane.terminal))
          throw new WorkItemWorkflowError(
            'invalid',
            'A distinct destination lane is required.',
          );
        if (
          action === 'move' &&
          !locked.lane?.allowedTransitionLaneIds.includes(nextLaneId)
        )
          throw new WorkItemWorkflowError(
            'invalid',
            'The current lane does not allow this transition.',
          );
        await this.requireCapacity(db, lane);
        const items = await WorkItemCollection.create({ db });
        const item = await items.getForMutation({
          tenantId,
          id: workItemId,
          expectedVersion,
        });
        if (!item) stale();
        await assertWorkItemWorkflowCurrent(db, tenantId, workItemId, locked);
        await guard(db, {
          tenantId,
          workItemId,
          actorId,
          claimGeneration,
          claimVersion,
        });
        const placements = await WorkItemWorkflowPlacementCollection.create({
          db,
        });
        const placement = await placements.findOne({
          where: { tenantId, workItemId, workflowId, laneId: previousLaneId },
        });
        if (!placement) stale();
        placement.laneId = nextLaneId;
        await saveWorkflowRecord(placement);
        await this.markLaneUsed(lane);
        await this.appendEvent(
          db,
          tenantId,
          workItemId,
          item.version,
          actorId,
          action === 'move' ? 'workflow.moved' : 'workflow.recovered',
          {
            workflowId,
            previousLaneId,
            laneId: nextLaneId,
            ...(reason === null ? {} : { reason }),
          },
        );
        return { placement: placementView(placement), lane: laneView(lane) };
      },
    );
  }

  private version(expectedVersion: number) {
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0)
      throw new WorkItemWorkflowError(
        'invalid',
        'A valid work item version is required.',
      );
    return expectedVersion;
  }

  private async readDefaults(
    db: DatabaseInterface,
    tenantId: string,
    projectTypeKey: string | null,
  ) {
    const defaults = await WorkItemWorkflowDefaultCollection.create({ db });
    const row = await defaults.findOne({
      where: { tenantId, scopeKey: defaultScope(projectTypeKey) },
    });
    return row
      ? {
          projectTypeKey,
          workflowId: row.workflowId,
          workItemTypeId: row.workItemTypeId,
        }
      : null;
  }

  private async resolveItemDefaults(
    db: DatabaseInterface,
    tenantId: string,
    projectId: string | null,
  ) {
    if (!projectId) return this.readDefaults(db, tenantId, null);
    const projects = await ProjectCollection.create({ db });
    const project = await projects.findOne({
      where: { id: projectId, tenantId },
    });
    if (!project) missing('Work item project');
    return project.projectTypeKey
      ? this.readDefaults(db, tenantId, project.projectTypeKey)
      : null;
  }

  private async requireType(
    db: DatabaseInterface,
    tenantId: string,
    id: string,
  ) {
    const types = await WorkItemTypeCollection.create({ db });
    if (!(await types.findOne({ where: { id, tenantId } })))
      missing('Work item type');
  }

  private async targetLane(
    db: DatabaseInterface,
    tenantId: string,
    workflowId: string,
    filter: { id: string } | { isDefault: true } | { isOngoing: true },
  ) {
    const lanes = await LaneCollection.create({ db });
    const rows = await lanes.list({
      where: { tenantId, workflowId, ...filter },
      limit: 2,
    });
    if (rows.length !== 1) missing('Destination lane');
    return rows[0];
  }

  private async requireCapacity(db: DatabaseInterface, lane: Lane) {
    if (lane.wipLimit === null) return;
    const placements = await WorkItemWorkflowPlacementCollection.create({ db });
    const occupied = await placements.count({
      where: {
        tenantId: lane.tenantId,
        workflowId: lane.workflowId,
        laneId: lane.id,
      },
    });
    if (occupied >= lane.wipLimit)
      throw new WorkItemWorkflowError(
        'capacity',
        'The destination lane is at capacity.',
      );
  }

  private async markLaneUsed(lane: Lane) {
    if (lane.everUsed) return;
    lane.everUsed = true;
    await saveWorkflowRecord(lane);
  }

  private async appendEvent(
    db: DatabaseInterface,
    tenantId: string,
    workItemId: string,
    version: number,
    actorId: string,
    type: string,
    data: object,
  ) {
    const events = await WorkItemEventCollection.create({ db });
    await events.create({
      tenantId,
      workItemId,
      version,
      actorId,
      type,
      data: JSON.stringify(data),
    });
  }
}
