/**
 * RepositoryCollection - Collection manager for Repository objects
 *
 * Provides querying and discovery operations for Repository entities.
 */

import { createLogger } from '@happyvertical/logger';
import { SmrtCollection } from '@happyvertical/smrt-core';
import { queryGlobal, queryWithGlobals } from '@happyvertical/smrt-tenancy';
import { Repository } from '../models/Repository';
import {
  type SyncOrganizationOptions,
  type SyncOrganizationResult,
  syncOrganizationRepositories,
} from '../services/repository-organization-sync';
import type { RepositoryProviderType } from '../types';

const logger = createLogger({ level: 'info' });

export class RepositoryCollection extends SmrtCollection<Repository> {
  static readonly _itemClass = Repository;

  /**
   * Find a repository by owner and name
   *
   * @param owner - Repository owner
   * @param name - Repository name
   * @param providerType - Optional provider filter when multiple forges share owner/name
   * @returns Repository or null
   */
  async findByFullName(
    owner: string,
    name: string,
    providerType?: RepositoryProviderType,
  ): Promise<Repository | null> {
    const results = await this.list({
      where: providerType ? { owner, name, providerType } : { owner, name },
      limit: 1,
    });
    return results[0] || null;
  }

  /**
   * Find repositories by owner
   *
   * @param owner - Repository owner
   * @returns Array of repositories
   */
  async findByOwner(owner: string): Promise<Repository[]> {
    return await this.list({
      where: { owner },
    });
  }

  /**
   * Find repositories by provider type
   *
   * @param providerType - Provider type
   * @returns Array of repositories
   */
  async findByProvider(
    providerType: RepositoryProviderType,
  ): Promise<Repository[]> {
    return await this.list({
      where: { providerType },
    });
  }

  /**
   * Get or create a repository by owner/name
   *
   * @param owner - Repository owner
   * @param name - Repository name
   * @param options - Additional options for creation
   * @returns Repository (existing or newly created)
   */
  async getOrCreate(
    owner: string,
    name: string,
    options: {
      providerType?: RepositoryProviderType;
      tokenConfigKey?: string;
      baseUrl?: string;
    } = {},
  ): Promise<Repository> {
    let repo = await this.findByFullName(owner, name, options.providerType);

    if (!repo) {
      const providerType = options.providerType || 'github';
      repo = await this.create({
        owner,
        name,
        fullName: `${owner}/${name}`,
        providerType,
        tokenConfigKey:
          options.tokenConfigKey ||
          (providerType === 'forgejo' ? 'FORGEJO_TOKEN' : 'GITHUB_TOKEN'),
        baseUrl: options.baseUrl || '',
      });
      await repo.save();
    }

    return repo;
  }

  /**
   * Sync all repositories
   *
   * @param options - Sync options
   * @returns Array of synced repositories
   */
  async syncAll(options: { force?: boolean } = {}): Promise<Repository[]> {
    const repos = await this.list({});
    const synced: Repository[] = [];

    for (const repo of repos) {
      await repo.sync(options);
      synced.push(repo);
    }

    return synced;
  }

  /**
   * Sync every repository of an organization into this collection (see
   * {@link syncOrganizationRepositories}). Idempotent and throttled; callable
   * from a scheduled job with a read-only token named by `tokenConfigKey`.
   *
   * @param options - Owner, token key, and optional tenant/force/throttle
   * @returns Counts of listed, created, updated, archived, vanished rows
   */
  async syncOrganization(
    options: SyncOrganizationOptions,
  ): Promise<SyncOrganizationResult> {
    return syncOrganizationRepositories(this, options);
  }

  /**
   * Repositories for an overview: archived and vanished ones are hidden unless
   * asked for.
   *
   * @param options - `includeArchived`, `includeMissing`, optional `owner`
   * @returns Matching repositories
   */
  async listActive(
    options: {
      includeArchived?: boolean;
      includeMissing?: boolean;
      owner?: string;
    } = {},
  ): Promise<Repository[]> {
    const rows = await this.list(
      options.owner ? { where: { owner: options.owner } } : {},
    );
    return rows.filter(
      (r) =>
        (options.includeArchived || !r.archived) &&
        (options.includeMissing || !r.missingSince),
    );
  }

  /**
   * Find repositories with open issues
   *
   * @returns Array of repositories with at least one open issue
   */
  async findWithOpenIssues(): Promise<Repository[]> {
    const repos = await this.list({});
    const withIssues: Repository[] = [];

    for (const repo of repos) {
      try {
        const issues = await repo.getIssues({ state: 'open', limit: 1 });
        if (issues.length > 0) {
          withIssues.push(repo);
        }
      } catch (error) {
        // Log error and skip repos we can't access
        logger.warn(
          `Error accessing issues for repository ${repo.owner}/${repo.name}`,
          { error: error instanceof Error ? error.message : error },
        );
      }
    }

    return withIssues;
  }

  /**
   * Find repositories by tenant ID
   *
   * @param tenantId - Tenant ID to filter by
   * @returns Array of repositories for the tenant
   */
  async findByTenant(tenantId: string): Promise<Repository[]> {
    return this.list({ where: { tenantId } });
  }

  /**
   * Find all global repositories (no tenant association).
   *
   * Routes through the shared tenant-global helper so it does not throw under
   * an active tenant context (an explicit `tenant_id IS NULL` filter would be
   * flagged as an isolation violation). (#1600)
   *
   * @returns Array of global repositories
   */
  async findGlobal(): Promise<Repository[]> {
    return queryGlobal<Repository>(this);
  }

  /**
   * Find repositories for a tenant plus all global repositories.
   *
   * Fails closed if an active tenant context requests a different tenant's
   * rows; the admin/system path keeps the cross-tenant capability. (#1600)
   *
   * @param tenantId - Tenant ID to filter by
   * @returns Array of tenant and global repositories
   */
  async findWithGlobals(tenantId: string): Promise<Repository[]> {
    return queryWithGlobals<Repository>(
      this,
      tenantId,
      'Repository.findWithGlobals',
    );
  }
}
