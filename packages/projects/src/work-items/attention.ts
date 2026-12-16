import {
  type DurableAttentionItem,
  type ExternalProjectRef,
  isDurableAttentionId,
  parseExternalProjectRef,
} from '@happyvertical/smrt-attention';
import type { WorkItemClaimableService } from './queue.js';

export interface WorkItemAttentionScope {
  readonly tenantId: string;
  readonly subject: string;
  readonly permissions: readonly string[];
}

type WorkItemAttentionRow = Omit<DurableAttentionItem, 'sourceId' | 'href'> & {
  readonly tenantId: string;
  readonly subject: string;
};

export interface WorkItemAttentionProject {
  readonly tenantId: string;
  readonly id: string;
  readonly name: string;
  readonly externalProjectRef?: ExternalProjectRef;
}

export interface WorkItemAttentionOptions {
  readonly queue: Pick<WorkItemClaimableService, 'list'>;
  /** Check the host's permission to use this source with the verified grant. */
  authorize(scope: WorkItemAttentionScope): boolean | Promise<boolean>;
  /** Resolve display coordinates through the native tenant's project ACL. */
  resolveProject(
    scope: WorkItemAttentionScope,
    projectId: string,
  ): WorkItemAttentionProject | null | Promise<WorkItemAttentionProject | null>;
}

export interface WorkItemAttentionSource {
  readonly id: 'work-items';
  list(
    scope: WorkItemAttentionScope,
  ): Promise<readonly WorkItemAttentionRow[] | null>;
}

/** Publishes locally owned claimable work to the authenticated durable Attention subject. */
export function createWorkItemAttentionSource(
  options: WorkItemAttentionOptions,
): WorkItemAttentionSource {
  return {
    id: 'work-items',
    async list(scope) {
      if (
        !isDurableAttentionId(scope?.tenantId) ||
        !isDurableAttentionId(scope.subject) ||
        (await options.authorize(scope)) !== true
      )
        return null;
      const { tenantId, subject } = scope;
      const { items } = await options.queue.list(
        { tenantId, userId: subject },
        { limit: 200 },
      );
      const rows: WorkItemAttentionRow[] = [];
      for (const item of items) {
        const project = item.projectId
          ? await options.resolveProject(scope, item.projectId)
          : null;
        if (
          item.projectId &&
          (project?.id !== item.projectId || project.tenantId !== tenantId)
        )
          continue;
        rows.push({
          id: `work-item-${item.id}`,
          tenantId,
          subject,
          title: item.title.slice(0, 1024),
          kind: 'work-item',
          ...(project && { projectId: project.id, projectName: project.name }),
          ...(project?.externalProjectRef && {
            externalProjectRef: parseExternalProjectRef(
              project.externalProjectRef,
            ),
          }),
          ...(item.neededBy && { dueAt: item.neededBy }),
        });
      }
      return rows;
    },
  };
}
