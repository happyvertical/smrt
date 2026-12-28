import { SmrtCollection } from '@happyvertical/smrt-core';
import {
  assertTenantReadAllowed,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import { ProjectTaskOutcome } from '../models/ProjectTaskOutcome.js';

export class ProjectTaskOutcomeCollection extends SmrtCollection<ProjectTaskOutcome> {
  static readonly _itemClass = ProjectTaskOutcome;

  async findByProjectAndTask(
    tenantId: string,
    projectId: string,
    taskId: string,
  ): Promise<ProjectTaskOutcome | null> {
    assertTenantReadAllowed(tenantId, 'ProjectTaskOutcomeCollection');
    return withTenant({ tenantId }, () =>
      this.findOne({
        where: {
          tenantId,
          projectId,
          taskId,
        },
      }),
    );
  }

  async listActiveForProject(
    tenantId: string,
    projectId: string,
  ): Promise<ProjectTaskOutcome[]> {
    assertTenantReadAllowed(tenantId, 'ProjectTaskOutcomeCollection');
    return withTenant({ tenantId }, () =>
      this.list({
        where: {
          tenantId,
          projectId,
          'taskState in': ['open', 'in_progress', 'blocked', 'reopened'],
        },
        orderBy: 'updatedAt DESC',
      }),
    );
  }

  async listReopenedForProject(
    tenantId: string,
    projectId: string,
  ): Promise<ProjectTaskOutcome[]> {
    assertTenantReadAllowed(tenantId, 'ProjectTaskOutcomeCollection');
    return withTenant({ tenantId }, () =>
      this.list({
        where: {
          tenantId,
          projectId,
          taskState: 'reopened',
        },
        orderBy: 'updatedAt DESC',
      }),
    );
  }

  /**
   * Targeted fetch of specific task outcomes by `taskId` (e.g., closed tasks
   * directly depended on by an active task). Never scans unrelated closed tasks.
   */
  async listByTaskIds(
    tenantId: string,
    projectId: string,
    taskIds: readonly string[],
  ): Promise<ProjectTaskOutcome[]> {
    assertTenantReadAllowed(tenantId, 'ProjectTaskOutcomeCollection');
    const uniqueIds = [
      ...new Set(taskIds.map((id) => id.trim()).filter(Boolean)),
    ];
    if (uniqueIds.length === 0) return [];
    return withTenant({ tenantId }, () =>
      this.list({
        where: {
          tenantId,
          projectId,
          'taskId in': uniqueIds,
        },
        limit: uniqueIds.length,
      }),
    );
  }

  /**
   * Bounded SQL match for closed tasks explicitly mentioned in a user request,
   * avoiding any `O(closed_tasks)` hydration of unrelated project history.
   */
  async searchClosedMatchingRequest(
    tenantId: string,
    projectId: string,
    terms: readonly string[],
    limit = 5,
  ): Promise<ProjectTaskOutcome[]> {
    assertTenantReadAllowed(tenantId, 'ProjectTaskOutcomeCollection');
    const normalizedTerms = [
      ...new Set(
        terms
          .map((term) => term.trim().toLowerCase())
          .filter((term) => term.length >= 3)
          .slice(0, 8),
      ),
    ];
    if (normalizedTerms.length === 0) return [];

    const cappedLimit = Math.min(Math.max(1, Math.floor(limit)), 25);
    const termClauses: string[] = [];
    const termParams: string[] = [];
    for (const term of normalizedTerms) {
      const escaped = term.replace(/[\\%_]/g, '\\$&');
      const pattern = `%${escaped}%`;
      termClauses.push(
        "(LOWER(task_id) LIKE ? ESCAPE '\\' OR LOWER(title) LIKE ? ESCAPE '\\' OR LOWER(summary) LIKE ? ESCAPE '\\' OR LOWER(governing_outcome) LIKE ? ESCAPE '\\')",
      );
      termParams.push(pattern, pattern, pattern, pattern);
    }

    const ids = await withTenant({ tenantId }, async () => {
      const result = await this.db.query(
        `SELECT id FROM "${this.tableName}"
          WHERE tenant_id = ?
            AND project_id = ?
            AND task_state = 'closed'
            AND (${termClauses.join(' OR ')})
          ORDER BY updated_at DESC, id DESC
          LIMIT ${cappedLimit}`,
        tenantId,
        projectId,
        ...termParams,
      );
      const rows = Array.isArray(result)
        ? result
        : Array.isArray((result as { rows?: unknown[] })?.rows)
          ? (result as { rows: Record<string, unknown>[] }).rows
          : [];
      return rows
        .map((row) => String((row as Record<string, unknown>).id ?? ''))
        .filter(Boolean);
    });

    if (ids.length === 0) return [];
    return withTenant({ tenantId }, () =>
      this.list({
        where: {
          tenantId,
          projectId,
          'id in': ids,
        },
        limit: ids.length,
      }),
    );
  }
}
