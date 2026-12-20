import type { DatabaseInterface } from '@happyvertical/sql';
import type {
  WorkItemClaimActor,
  WorkItemClaimsService,
} from '../claims/service.js';
import { WorkItemCollection } from '../collections/WorkItems.js';
import type { WorkItem } from '../models/WorkItem.js';
import { WORK_ITEM_KEY } from '../models/WorkItem.js';
import { validWorkItemDueDate, validWorkItemPriority } from './create.js';
import { inWorkItemTenant, uuid } from './requests.js';

export interface WorkItemClaimableFilters {
  readonly projectId?: string | null;
  readonly minimumPriority?: number;
  readonly dueBy?: string;
  readonly limit?: number;
}

export interface WorkItemClaimableRow {
  readonly id: string;
  readonly projectId: string | null;
  readonly key: string | null;
  readonly title: string;
  readonly version: number;
  readonly priority: number;
  readonly neededBy: string | null;
}

export interface WorkItemClaimableOptions {
  readonly db: DatabaseInterface;
  readonly claims: Pick<WorkItemClaimsService, 'isClaimable'>;
  /** Check the native read permission for each candidate before testing claim eligibility. */
  authorizeRead(
    actor: WorkItemClaimActor,
    item: WorkItem,
  ): boolean | Promise<boolean>;
}

/** A read-only view of items the actor may both read and claim. */
export class WorkItemClaimableService {
  constructor(private readonly options: WorkItemClaimableOptions) {}

  async list(
    actor: WorkItemClaimActor,
    filters: WorkItemClaimableFilters = {},
  ): Promise<{ items: WorkItemClaimableRow[] }> {
    const { projectId, minimumPriority, dueBy, limit = 50 } = filters;
    if (
      (projectId !== undefined && projectId !== null && !uuid(projectId)) ||
      (minimumPriority !== undefined &&
        !validWorkItemPriority(minimumPriority)) ||
      (dueBy !== undefined && !validWorkItemDueDate(dueBy)) ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 200
    ) {
      throw new TypeError('Invalid claimable work item filter.');
    }
    return inWorkItemTenant(
      { tenantId: actor.tenantId, callerId: actor.userId },
      async () => {
        const collection = await WorkItemCollection.create({
          db: this.options.db,
        });
        const where = {
          tenantId: actor.tenantId,
          ...(projectId !== undefined && { projectId }),
          ...(minimumPriority !== undefined && {
            'priority >=': minimumPriority,
          }),
          ...(dueBy !== undefined && { 'neededBy <=': new Date(dueBy) }),
        };
        const items: WorkItemClaimableRow[] = [];
        const seen = new Set<string>();
        const pageSize = Math.max(50, limit);
        for (let offset = 0; ; offset += pageSize) {
          const page = await collection.list({
            where,
            orderBy: ['priority DESC', 'neededBy ASC NULLS LAST', 'id ASC'],
            limit: pageSize,
            offset,
          });
          for (const item of page) {
            if (
              !item.id ||
              seen.has(item.id) ||
              (await this.options.authorizeRead(actor, item)) !== true ||
              (await this.options.claims.isClaimable(actor, item.id)) !== true
            )
              continue;
            seen.add(item.id);
            items.push({
              id: item.id,
              projectId: item.projectId ?? null,
              key: item.key ?? null,
              title: item.title,
              version: item.version,
              priority: item.priority,
              neededBy: item.neededBy?.toISOString() ?? null,
            });
            if (items.length === limit) return { items };
          }
          if (page.length < pageSize) return { items };
        }
      },
    );
  }

  /** Look up one item by its human-readable key, when the actor may read it. */
  async getByKey(
    actor: WorkItemClaimActor,
    key: string,
  ): Promise<WorkItemClaimableRow | null> {
    if (typeof key !== 'string' || !WORK_ITEM_KEY.test(key)) {
      throw new TypeError('Invalid work item key.');
    }
    return inWorkItemTenant(
      { tenantId: actor.tenantId, callerId: actor.userId },
      async () => {
        const collection = await WorkItemCollection.create({
          db: this.options.db,
        });
        const item = await collection.get(
          { tenantId: actor.tenantId, key },
          { cache: false },
        );
        if (
          !item?.id ||
          (await this.options.authorizeRead(actor, item)) !== true
        )
          return null;
        return {
          id: item.id,
          projectId: item.projectId ?? null,
          key: item.key ?? null,
          title: item.title,
          version: item.version,
          priority: item.priority,
          neededBy: item.neededBy?.toISOString() ?? null,
        };
      },
    );
  }

  /** Look up one item by its canonical ID, when the actor may read it. */
  async getById(
    actor: WorkItemClaimActor,
    workItemId: string,
  ): Promise<WorkItemClaimableRow | null> {
    if (!uuid(workItemId)) throw new TypeError('Invalid work item ID.');
    return inWorkItemTenant(
      { tenantId: actor.tenantId, callerId: actor.userId },
      async () => {
        const collection = await WorkItemCollection.create({
          db: this.options.db,
        });
        const item = await collection.get(
          { tenantId: actor.tenantId, id: workItemId },
          { cache: false },
        );
        if (
          !item?.id ||
          (await this.options.authorizeRead(actor, item)) !== true
        )
          return null;
        return {
          id: item.id,
          projectId: item.projectId ?? null,
          key: item.key ?? null,
          title: item.title,
          version: item.version,
          priority: item.priority,
          neededBy: item.neededBy?.toISOString() ?? null,
        };
      },
    );
  }
}
