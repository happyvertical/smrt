/**
 * IssueCollection - Collection manager for Issue objects
 *
 * Provides querying and discovery operations for Issue entities.
 */

import { SmrtCollection } from '@happyvertical/smrt-core';
import { queryGlobal, queryWithGlobals } from '@happyvertical/smrt-tenancy';
import { Issue, withIssueSaveGuard } from '../models/Issue';
import {
  assertLiveRepositoryClientTarget,
  buildRepositoryClientCacheKey,
  type Repository,
} from '../models/Repository';
import { callRepositoryProvider } from '../repository-client-scope';
import type { SearchFilters } from '../types';

export class IssueCollection extends SmrtCollection<Issue> {
  static readonly _itemClass = Issue;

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
  }): Promise<Issue[]> {
    const { repository, filters } = options;
    const repositoryId = repository.id ?? undefined;

    if (!repositoryId) {
      throw new Error('Repository must be saved before discovering issues');
    }

    const expectedRepoKey = buildRepositoryClientCacheKey(repository);
    const repoClient = await repository.getClient();
    assertLiveRepositoryClientTarget(repository, expectedRepoKey, repoClient);

    // Fetch issues from provider
    const remoteIssues = await callRepositoryProvider(
      repository.providerType,
      () => repoClient.searchIssues('', filters),
    );
    assertLiveRepositoryClientTarget(repository, expectedRepoKey, repoClient);

    const issues: Issue[] = [];

    for (const remote of remoteIssues) {
      assertLiveRepositoryClientTarget(repository, expectedRepoKey, repoClient);
      // Find existing issue by repository + number
      let issue = await this.findOne({
        where: {
          repositoryId,
          number: remote.number,
        },
      });
      assertLiveRepositoryClientTarget(repository, expectedRepoKey, repoClient);

      if (!issue) {
        // Create new issue
        issue = await this.create({
          repositoryId,
          number: remote.number,
          nodeId: remote.id,
          title: remote.title,
          body: remote.body,
          state: remote.state,
          author: remote.author.login,
          labels: remote.labels.map((l) => l.name),
          assignees: remote.assignees.map((a) => a.login),
          commentsCount: remote.commentsCount,
          lastSyncedAt: new Date(),
        });
      } else {
        // Update existing issue
        issue.nodeId = remote.id;
        issue.title = remote.title;
        issue.body = remote.body;
        issue.state = remote.state;
        issue.author = remote.author.login;
        issue.labels = remote.labels.map((l) => l.name);
        issue.assignees = remote.assignees.map((a) => a.login);
        issue.commentsCount = remote.commentsCount;
        issue.lastSyncedAt = new Date();
      }

      const currentIssue = issue;
      await withIssueSaveGuard(
        currentIssue,
        (rowData) => {
          if (
            (repository.id ?? undefined) !== repositoryId ||
            currentIssue.repositoryId !== repositoryId ||
            rowData.repository_id !== repositoryId
          ) {
            throw new Error(
              'Repository provider or identity changed while operation was in progress.',
            );
          }
          assertLiveRepositoryClientTarget(
            repository,
            expectedRepoKey,
            repoClient,
          );
        },
        () => currentIssue.save(),
      );
      issues.push(issue);
    }

    return issues;
  }

  /**
   * Find issues belonging to a project (repository-backed or project-native)
   *
   * @param projectId - Project ID
   */
  async findByProject(projectId: string): Promise<Issue[]> {
    return await this.list({ where: { projectId } });
  }

  /**
   * Find issues by repository
   *
   * @param repositoryId - Repository ID
   * @returns Array of issues
   */
  async findByRepository(repositoryId: string): Promise<Issue[]> {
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
  async findOpen(repositoryId?: string): Promise<Issue[]> {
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
  async findByLabel(label: string, repositoryId?: string): Promise<Issue[]> {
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
  ): Promise<Issue[]> {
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
  async findNeedingReview(repositoryId?: string): Promise<Issue[]> {
    const openIssues = await this.findOpen(repositoryId);
    const needingReview: Issue[] = [];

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
  ): Promise<Issue | null> {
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
  ): Promise<Issue[]> {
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
  ): Promise<Issue[]> {
    const issues = await this.findByRepository(repository.id as string);
    const synced: Issue[] = [];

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
  async findByTenant(tenantId: string): Promise<Issue[]> {
    return this.list({ where: { tenantId } });
  }

  /**
   * Find all global issues (no tenant association).
   *
   * Routes through the shared tenant-global helper so it does not throw under
   * an active tenant context (an explicit `tenant_id IS NULL` filter would be
   * flagged as an isolation violation). (#1600)
   *
   * @returns Array of global issues
   */
  async findGlobal(): Promise<Issue[]> {
    return queryGlobal<Issue>(this);
  }

  /**
   * Find issues for a tenant plus all global issues.
   *
   * Fails closed if an active tenant context requests a different tenant's
   * rows; the admin/system path keeps the cross-tenant capability. (#1600)
   *
   * @param tenantId - Tenant ID to filter by
   * @returns Array of tenant and global issues
   */
  async findWithGlobals(tenantId: string): Promise<Issue[]> {
    return queryWithGlobals<Issue>(this, tenantId, 'Issue.findWithGlobals');
  }
}
