import {
  type DatabaseInterface,
  isTransactionHandle,
} from '@happyvertical/sql';
/**
 * WorkItemCollection - Collection manager for Issue objects
 *
 * Provides querying and discovery operations for Issue entities.
 */

import { isAudited, SmrtCollection } from '@happyvertical/smrt-core';
import {
  requireTenantId,
  TenantIsolationError,
} from '@happyvertical/smrt-tenancy';
import {
  prepareTenantRepositoryClient,
  type Repository,
  runWithPersistenceSaveGuard,
} from '../models/Repository';
import { WorkItem } from '../models/WorkItem';
import {
  WorkItemOriginCollection,
  type WorkItemOriginKey,
} from '../models/WorkItemOrigin';
import { callRepositoryProvider } from '../repository-client-scope';
import type { SearchFilters } from '../types';

export class WorkItemCollection extends SmrtCollection<WorkItem> {
  static readonly _itemClass = WorkItem;

  /**
   * Discover issues from a repository and sync to database
   *
   * This method:
   * 1. Fetches issues from the provider via SDK
   * 2. Creates/updates SMRT Issue records in the database
   * 3. Returns the synced Issue objects
   *
   * @param options - Discovery options
   * @returns Array of Issue objects
   */
  async discover(options: {
    repository: Repository;
    filters?: SearchFilters;
  }): Promise<WorkItem[]> {
    const { repository, filters } = options;
    const repositoryId = repository.id ?? undefined;

    if (!repositoryId) {
      throw new Error('Repository must be saved before discovering issues');
    }

    const { tenantId, providerType, client, assertTarget } =
      await prepareTenantRepositoryClient(this.db, repository, repositoryId);
    const remoteItems = await callRepositoryProvider(providerType, () =>
      client.searchIssues(providerType === 'github' ? 'is:issue' : '', filters),
    );
    assertTarget();

    const issues: WorkItem[] = [];

    for (const remote of remoteItems) {
      assertTarget();
      // Find existing issue by repository + number
      const existing = await this.get(
        { tenantId, repositoryId, number: remote.number },
        { cache: false },
      );

      assertTarget();
      const attributes = {
        nodeId: remote.id,
        title: remote.title,
        body: remote.body,
        state: remote.state,
        author: remote.author.login,
        labels: remote.labels.map((label) => label.name),
        assignees: remote.assignees.map((assignee) => assignee.login),
        commentsCount: remote.commentsCount,
        lastSyncedAt: new Date(),
      };

      const save = (discussion: WorkItem) =>
        runWithPersistenceSaveGuard(
          discussion,
          (data) => {
            assertTarget();
            if (
              discussion.repositoryId !== repositoryId ||
              data.repository_id !== repositoryId ||
              discussion.number !== remote.number ||
              data.number !== remote.number
            ) {
              throw new Error(
                'Discussion target changed while discovery was in progress.',
              );
            }
          },
          () => discussion.save(),
        );

      if (!existing) {
        const created = await this.createUnsaved({
          tenantId,
          repositoryId,
          number: remote.number,
          ...attributes,
        });
        if (!created.isPersisted && isAudited(created)) {
          created.requireInsertOnSave();
          await this.withAuditMutation(created, 'created', () => save(created));
        } else {
          await save(created);
        }
        issues.push(created);
        continue;
      }

      const id = existing.id;
      if (!id) throw new Error('Discovered work item has no stored ID.');
      const refresh = async (tx: DatabaseInterface): Promise<WorkItem> => {
        const items = await WorkItemCollection.create({ db: tx });
        const current = await items.getForMutation({
          tenantId,
          id,
          expectedVersion: existing.version,
        });
        if (!current) {
          throw new Error('Work item changed while discovery was in progress.');
        }
        Object.assign(current, attributes);
        return save(current);
      };

      if (isTransactionHandle(this.db)) {
        issues.push(await refresh(this.db));
        continue;
      }
      if (!this.db.transaction) {
        throw new TypeError('Work item discovery requires transactions.');
      }
      await this.db.transaction(refresh);
      // Return an instance bound to the caller's executor after commit.
      const refreshed = await this.get({ tenantId, id }, { cache: false });
      if (!refreshed) {
        throw new Error('Refreshed work item is no longer available.');
      }
      issues.push(refreshed);
    }

    return issues;
  }

  /**
   * Find issues belonging to a project (repository-backed or project-native)
   *
   * @param projectId - Project ID
   */
  async findByProject(projectId: string): Promise<WorkItem[]> {
    return await this.list({ where: { projectId } });
  }

  /**
   * Find issues by repository
   *
   * @param repositoryId - Repository ID
   * @returns Array of issues
   */
  async findByRepository(repositoryId: string): Promise<WorkItem[]> {
    return await this.list({
      where: { repositoryId },
    });
  }

  /**
   * Find open issues
   *
   * @param repositoryId - Optional repository filter
   * @returns Array of open issues
   */
  async findOpen(repositoryId?: string): Promise<WorkItem[]> {
    const where: Record<string, unknown> = { state: 'open' };
    if (repositoryId) {
      where.repositoryId = repositoryId;
    }
    return await this.list({ where });
  }

  /**
   * Find issues by label
   *
   * @param label - Label name
   * @param repositoryId - Optional repository filter
   * @returns Array of issues with the label
   */
  async findByLabel(label: string, repositoryId?: string): Promise<WorkItem[]> {
    const issues = await this.list({
      where: repositoryId ? { repositoryId } : {},
    });

    // Filter by label (JSON array search)
    return issues.filter((issue) => issue.labels.includes(label));
  }

  /**
   * Find issues by assignee
   *
   * @param assignee - Assignee login
   * @param repositoryId - Optional repository filter
   * @returns Array of issues assigned to the user
   */
  async findByAssignee(
    assignee: string,
    repositoryId?: string,
  ): Promise<WorkItem[]> {
    const issues = await this.list({
      where: repositoryId ? { repositoryId } : {},
    });

    // Filter by assignee (JSON array search)
    return issues.filter((issue) => issue.assignees.includes(assignee));
  }

  /**
   * Find issues needing review (AI-powered)
   *
   * @param repositoryId - Optional repository filter
   * @returns Array of issues that need review
   */
  async findNeedingReview(repositoryId?: string): Promise<WorkItem[]> {
    const openIssues = await this.findOpen(repositoryId);
    const needingReview: WorkItem[] = [];

    for (const issue of openIssues) {
      if (await issue.needsReview()) {
        needingReview.push(issue);
      }
    }

    return needingReview;
  }

  /**
   * Find issue by number in a repository
   *
   * @param repositoryId - Repository ID
   * @param number - Issue number
   * @returns Issue or null
   */
  async findByNumber(
    repositoryId: string,
    number: number,
  ): Promise<WorkItem | null> {
    const results = await this.list({
      where: { repositoryId, number },
      limit: 1,
    });
    return results[0] || null;
  }

  /**
   * Get issues with unincorporated feedback
   *
   * Issues that have comments but haven't had feedback incorporated
   *
   * @param repositoryId - Optional repository filter
   * @returns Array of issues
   */
  async findWithUnincorporatedFeedback(
    repositoryId?: string,
  ): Promise<WorkItem[]> {
    const issues = await this.findOpen(repositoryId);

    return issues.filter(
      (issue) => issue.commentsCount > 0 && issue.synthesisCount === 0,
    );
  }

  /**
   * Batch sync issues from repository
   *
   * @param repository - Repository to sync from
   * @param options - Sync options
   * @returns Array of synced issues
   */
  async batchSync(
    repository: Repository,
    options: { force?: boolean } = {},
  ): Promise<WorkItem[]> {
    const issues = await this.findByRepository(repository.id as string);
    const synced: WorkItem[] = [];

    for (const issue of issues) {
      await issue.sync(options);
      synced.push(issue);
    }

    return synced;
  }

  /**
   * Find issues by tenant ID
   *
   * @param tenantId - Tenant ID to filter by
   * @returns Array of issues for the tenant
   */
  async findByTenant(tenantId: string): Promise<WorkItem[]> {
    return this.list({ where: { tenantId } });
  }

  /** Legacy discovery alias. Canonical rows always have a tenant. */
  async findGlobal(): Promise<WorkItem[]> {
    return [];
  }

  /** Legacy lookup alias; returns the named tenant's canonical work items. */
  async findWithGlobals(tenantId: string): Promise<WorkItem[]> {
    this.assertActiveTenant(tenantId);
    return this.findByTenant(tenantId);
  }

  async findByProviderNodeId(
    repositoryId: string,
    nodeId: string,
  ): Promise<WorkItem | null> {
    if (!nodeId) return null;
    return this.findOne({ where: { repositoryId, nodeId } });
  }

  async findByOrigin(key: WorkItemOriginKey): Promise<WorkItem | null> {
    this.assertActiveTenant(key.tenantId);
    const origins = await WorkItemOriginCollection.create({ db: this.db });
    const origin = await origins.findOne({
      where: { ...key, deletedAt: null },
    });
    return origin?.workItemId ? this.get({ id: origin.workItemId }) : null;
  }

  /**
   * Acquire and advance the canonical mutation version on this collection's
   * executor. Call inside the transaction that writes the verb's effects.
   */
  async getForMutation({
    tenantId,
    id,
    expectedVersion,
  }: {
    tenantId: string;
    id: string;
    expectedVersion?: number;
  }): Promise<WorkItem | null> {
    if (!isTransactionHandle(this.db)) {
      throw new TypeError(
        'Work item mutation requires a transaction-bound collection.',
      );
    }
    if (tenantId !== requireTenantId()) return null;
    if (
      expectedVersion !== undefined &&
      (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0)
    ) {
      throw new TypeError(
        'Expected work item version must be a nonnegative safe integer.',
      );
    }
    const item = await this.get({ id, tenantId }, { cache: false });
    if (
      !item ||
      (expectedVersion !== undefined && item.version !== expectedVersion)
    ) {
      return null;
    }

    const nextVersion = item.version + 1;
    if (!Number.isSafeInteger(nextVersion)) {
      throw new TypeError('The work item version cannot be advanced.');
    }
    const { affected } = await this.db.update(
      'work_items',
      { id, tenant_id: tenantId, version: item.version },
      { version: nextVersion },
    );
    if (affected !== 1) return null;
    item.version = nextVersion;
    if (!item.updated_at) throw new Error('Work item has no stored revision.');
    return item.claimRevision(item.updated_at);
  }

  private assertActiveTenant(tenantId: string): void {
    if (tenantId !== requireTenantId()) {
      throw new TenantIsolationError(
        'Work item tenant does not match the active tenant.',
      );
    }
  }
}
