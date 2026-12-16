import type { DatabaseInterface } from '@happyvertical/sql';
import { ProjectCollection } from '../collections/Projects.js';
import { WorkItemCollection } from '../collections/WorkItems.js';
import { WorkItemEventCollection } from '../models/WorkItemEvent.js';
import {
  applyWorkItemRequest,
  boundedString,
  inWorkItemTenant,
  uuid,
  WorkItemAccessDenied,
  type WorkItemCaller,
} from './requests.js';

export interface CreateWorkItemInput {
  readonly requestKey: string;
  readonly title: string;
  readonly body?: string;
  readonly projectId?: string | null;
  readonly priority?: number;
  /** Canonical UTC ISO timestamp, or null for no deadline. */
  readonly neededBy?: string | null;
}

export interface WorkItemCreateOptions {
  readonly db: DatabaseInterface;
  /** Grant the caller permission with the proposed project or to replay the existing row. */
  authorize(input: {
    caller: WorkItemCaller;
    projectId: string | null;
    workItemId: string | null;
    db: DatabaseInterface;
  }): boolean | Promise<boolean>;
}

export function validWorkItemDueDate(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== 24) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value;
}

export function validWorkItemPriority(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** Idempotent creation of a native item. Workflow placement is a separate command. */
export class WorkItemCreateService {
  constructor(private readonly options: WorkItemCreateOptions) {}

  async create(
    caller: WorkItemCaller,
    input: CreateWorkItemInput,
  ): Promise<{ workItemId: string }> {
    const {
      requestKey,
      title,
      body = '',
      projectId = null,
      priority = 0,
      neededBy = null,
    } = input;
    if (
      !boundedString(title, 1024) ||
      typeof body !== 'string' ||
      body.length > 32768 ||
      body.includes('\0') ||
      (projectId !== null && !uuid(projectId)) ||
      !validWorkItemPriority(priority) ||
      (neededBy !== null && !validWorkItemDueDate(neededBy))
    )
      throw new TypeError('Invalid work item content.');
    const db = this.options.db;
    const permit = async (
      tx: DatabaseInterface,
      workItemId: string | null,
      projectId: string | null,
    ) => {
      if (
        (await this.options.authorize({
          caller,
          projectId,
          workItemId,
          db: tx,
        })) !== true
      )
        throw new WorkItemAccessDenied();
      if (projectId) {
        const projects = await ProjectCollection.create({ db: tx });
        if (!(await projects.get({ tenantId: caller.tenantId, id: projectId })))
          throw new WorkItemAccessDenied();
      }
    };
    return inWorkItemTenant(caller, () =>
      applyWorkItemRequest(
        db,
        caller,
        'create',
        requestKey,
        { title, body, projectId, priority, neededBy },
        async (tx) => {
          await permit(tx, null, projectId);
          const items = await WorkItemCollection.create({ db: tx });
          const item = await items.create({
            tenantId: caller.tenantId,
            title,
            body,
            ...(projectId && { projectId }),
            priority,
            neededBy: neededBy ? new Date(neededBy) : null,
          });
          if (!item.id) throw new Error('The new work item was not saved.');
          const events = await WorkItemEventCollection.create({ db: tx });
          await events.create({
            tenantId: caller.tenantId,
            workItemId: item.id,
            version: item.version,
            type: 'created',
            actorId: caller.callerId,
          });
          return { workItemId: item.id };
        },
        async (tx, result) => {
          const items = await WorkItemCollection.create({ db: tx });
          const item = await items.get(
            { tenantId: caller.tenantId, id: result.workItemId },
            { cache: false },
          );
          if (!item) throw new WorkItemAccessDenied();
          await permit(tx, result.workItemId, item.projectId ?? null);
          return result;
        },
      ),
    );
  }
}
