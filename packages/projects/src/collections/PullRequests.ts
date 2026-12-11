/**
 * PullRequestCollection - Collection manager for PullRequest objects
 *
 * Provides querying and discovery operations for PullRequest entities.
 */

import { createLogger } from '@happyvertical/logger';
import { SmrtCollection } from '@happyvertical/smrt-core';
import { queryGlobal, queryWithGlobals } from '@happyvertical/smrt-tenancy';
import { withIssueSaveGuard } from '../models/Issue';
import { PullRequest } from '../models/PullRequest';
import {
  assertLiveRepositoryClientTarget,
  buildRepositoryClientCacheKey,
  type Repository,
} from '../models/Repository';
import { callRepositoryProvider } from '../repository-client-scope';
import type { SDKPullRequest, SearchFilters } from '../types';

const logger = createLogger({ level: 'info' });

export class PullRequestCollection extends SmrtCollection<PullRequest> {
  static readonly _itemClass = PullRequest;

  /**
   * Discover pull requests from a repository and sync to database
   *
   * @param options - Discovery options
   * @returns Array of PullRequest objects
   */
  async discover(options: {
    repository: Repository;
    filters?: SearchFilters;
  }): Promise<PullRequest[]> {
    const { repository, filters } = options;
    const repositoryId = repository.id ?? undefined;

    if (!repositoryId) {
      throw new Error(
        'Repository must be saved before discovering pull requests',
      );
    }

    const expectedRepoKey = buildRepositoryClientCacheKey(repository);
    const repoClient = await repository.getClient();
    assertLiveRepositoryClientTarget(repository, expectedRepoKey, repoClient);

    // Note: searchIssues with type filter would get PRs in GitHub
    // For now, we'll search for all and filter
    const remoteItems = await callRepositoryProvider(
      repository.providerType,
      () => repoClient.searchIssues('is:pr', filters),
    );
    assertLiveRepositoryClientTarget(repository, expectedRepoKey, repoClient);

    const pullRequests: PullRequest[] = [];

    for (const remote of remoteItems) {
      // Get full PR data
      let prData: SDKPullRequest;
      assertLiveRepositoryClientTarget(repository, expectedRepoKey, repoClient);
      try {
        prData = await callRepositoryProvider(repository.providerType, () =>
          repoClient.getPullRequest(remote.number),
        );
      } catch (error) {
        // Log error and skip PR - could be rate limiting, auth, or access issues
        logger.warn(
          `Failed to fetch PR #${remote.number} from ${repository.owner}/${repository.name}`,
          { error: error instanceof Error ? error.message : error },
        );
        continue;
      }
      assertLiveRepositoryClientTarget(repository, expectedRepoKey, repoClient);

      // Find existing PR by repository + number
      let pr = await this.findOne({
        where: {
          repositoryId,
          number: remote.number,
        },
      });
      assertLiveRepositoryClientTarget(repository, expectedRepoKey, repoClient);

      if (!pr) {
        // Create new PR
        pr = await this.create({
          repositoryId,
          number: prData.number,
          nodeId: prData.id,
          title: prData.title,
          body: prData.body,
          state: prData.state,
          author: prData.author.login,
          labels: prData.labels.map((l) => l.name),
          assignees: prData.assignees.map((a) => a.login),
          commentsCount: prData.commentsCount,
          headRef: prData.headRef,
          baseRef: prData.baseRef,
          merged: prData.merged,
          mergedAt: prData.mergedAt || null,
          mergeable: prData.mergeable,
          draft: prData.draft,
          lastSyncedAt: new Date(),
        });
      } else {
        // Update existing PR
        pr.nodeId = prData.id;
        pr.title = prData.title;
        pr.body = prData.body;
        pr.state = prData.state;
        pr.author = prData.author.login;
        pr.labels = prData.labels.map((l) => l.name);
        pr.assignees = prData.assignees.map((a) => a.login);
        pr.commentsCount = prData.commentsCount;
        pr.headRef = prData.headRef;
        pr.baseRef = prData.baseRef;
        pr.merged = prData.merged;
        pr.mergedAt = prData.mergedAt || null;
        pr.mergeable = prData.mergeable;
        pr.draft = prData.draft;
        pr.lastSyncedAt = new Date();
      }

      const currentPr = pr;
      await withIssueSaveGuard(
        currentPr,
        (rowData) => {
          if (
            (repository.id ?? undefined) !== repositoryId ||
            currentPr.repositoryId !== repositoryId ||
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
        () => currentPr.save(),
      );
      pullRequests.push(pr);
    }

    return pullRequests;
  }

  /**
   * Find PRs by repository
   *
   * @param repositoryId - Repository ID
   * @returns Array of PRs
   */
  async findByRepository(repositoryId: string): Promise<PullRequest[]> {
    return await this.list({
      where: { repositoryId },
    });
  }

  /**
   * Find open PRs
   *
   * @param repositoryId - Optional repository filter
   * @returns Array of open PRs
   */
  async findOpen(repositoryId?: string): Promise<PullRequest[]> {
    const where: Record<string, unknown> = { state: 'open' };
    if (repositoryId) {
      where.repositoryId = repositoryId;
    }
    return await this.list({ where });
  }

  /**
   * Find draft PRs
   *
   * @param repositoryId - Optional repository filter
   * @returns Array of draft PRs
   */
  async findDrafts(repositoryId?: string): Promise<PullRequest[]> {
    const openPRs = await this.findOpen(repositoryId);
    return openPRs.filter((pr) => pr.draft);
  }

  /**
   * Find PRs ready to merge
   *
   * @param repositoryId - Optional repository filter
   * @returns Array of mergeable PRs
   */
  async findReadyToMerge(repositoryId?: string): Promise<PullRequest[]> {
    const openPRs = await this.findOpen(repositoryId);
    return openPRs.filter((pr) => !pr.draft && pr.mergeable);
  }

  /**
   * Find PRs by branch
   *
   * @param branch - Branch name (head or base)
   * @param repositoryId - Optional repository filter
   * @returns Array of PRs
   */
  async findByBranch(
    branch: string,
    repositoryId?: string,
  ): Promise<PullRequest[]> {
    const prs = await this.list({
      where: repositoryId ? { repositoryId } : {},
    });

    return prs.filter((pr) => pr.headRef === branch || pr.baseRef === branch);
  }

  /**
   * Find PR by number in a repository
   *
   * @param repositoryId - Repository ID
   * @param number - PR number
   * @returns PullRequest or null
   */
  async findByNumber(
    repositoryId: string,
    number: number,
  ): Promise<PullRequest | null> {
    const results = await this.list({
      where: { repositoryId, number },
      limit: 1,
    });
    return results[0] || null;
  }

  /**
   * Find PRs ready to merge (AI-powered)
   *
   * @param repositoryId - Optional repository filter
   * @returns Array of PRs that are ready
   */
  async findAIReadyToMerge(repositoryId?: string): Promise<PullRequest[]> {
    const openPRs = await this.findOpen(repositoryId);
    const ready: PullRequest[] = [];

    for (const pr of openPRs) {
      if (await pr.isReadyToMerge()) {
        ready.push(pr);
      }
    }

    return ready;
  }

  /**
   * Get PRs by change size
   *
   * @param size - Size classification
   * @param repositoryId - Optional repository filter
   * @returns Array of PRs
   */
  async findBySize(
    size: 'xs' | 's' | 'm' | 'l' | 'xl',
    repositoryId?: string,
  ): Promise<PullRequest[]> {
    const prs = await this.findOpen(repositoryId);
    return prs.filter((pr) => pr.getChangeSize() === size);
  }

  /**
   * Batch sync PRs from repository
   *
   * @param repository - Repository to sync from
   * @param options - Sync options
   * @returns Array of synced PRs
   */
  async batchSync(
    repository: Repository,
    options: { force?: boolean } = {},
  ): Promise<PullRequest[]> {
    const prs = await this.findByRepository(repository.id as string);
    const synced: PullRequest[] = [];

    for (const pr of prs) {
      await pr.sync(options);
      synced.push(pr);
    }

    return synced;
  }

  /**
   * Find pull requests by tenant ID
   *
   * @param tenantId - Tenant ID to filter by
   * @returns Array of pull requests for the tenant
   */
  async findByTenant(tenantId: string): Promise<PullRequest[]> {
    return this.list({ where: { tenantId } });
  }

  /**
   * Find all global pull requests (no tenant association).
   *
   * Routes through the shared tenant-global helper so it does not throw under
   * an active tenant context (an explicit `tenant_id IS NULL` filter would be
   * flagged as an isolation violation). (#1600)
   *
   * @returns Array of global pull requests
   */
  async findGlobal(): Promise<PullRequest[]> {
    return queryGlobal<PullRequest>(this);
  }

  /**
   * Find pull requests for a tenant plus all global pull requests.
   *
   * Fails closed if an active tenant context requests a different tenant's
   * rows; the admin/system path keeps the cross-tenant capability. (#1600)
   *
   * @param tenantId - Tenant ID to filter by
   * @returns Array of tenant and global pull requests
   */
  async findWithGlobals(tenantId: string): Promise<PullRequest[]> {
    return queryWithGlobals<PullRequest>(
      this,
      tenantId,
      'PullRequest.findWithGlobals',
    );
  }
}
