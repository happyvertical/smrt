/**
 * Label model - SMRT wrapper for repository labels
 *
 * Represents a label that can be applied to issues and PRs.
 */

import {
  field,
  foreignKey,
  SmrtObject,
  type SmrtObjectOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { callRepositoryProvider } from '../repository-client-scope';
import {
  runActivePersistenceSaveGuards,
  runWithPersistenceSaveGuard,
} from './Repository';

export interface LabelOptions extends SmrtObjectOptions {
  repositoryId?: string;
  projectId?: string;
  name?: string;
  color?: string;
  description?: string;
}

@smrt({
  api: { include: ['list', 'get', 'create', 'update', 'delete'] },
  mcp: { include: ['list', 'get', 'create'] },
  cli: { include: ['list', 'get', 'create', 'update', 'delete'] },
})
export class Label extends SmrtObject {
  /**
   * Repository this label belongs to (optional; unset for project-scoped labels)
   */
  @foreignKey('Repository')
  repositoryId?: string;

  /**
   * Project this label is scoped to (optional; a label may be scoped to a
   * repository, a project, or neither)
   */
  @field({ description: 'The project this label belongs to.' })
  @foreignKey('Project')
  projectId?: string;

  /**
   * Label name
   */
  @field({ description: "The label's name, for example bug." })
  name: string = '';

  /**
   * Label color (hex without #)
   */
  @field({ description: "The label's colour." })
  color: string = '';

  /**
   * Label description
   */
  @field({ description: 'What the label means.' })
  description: string = '';

  constructor(options: LabelOptions = {}) {
    super(options);
    if (options.repositoryId !== undefined)
      this.repositoryId = options.repositoryId;
    if (options.projectId !== undefined) this.projectId = options.projectId;
    if (options.name !== undefined) this.name = options.name;
    if (options.color !== undefined) this.color = options.color;
    if (options.description !== undefined)
      this.description = options.description;
  }

  /**
   * Check if this is a type label (bug, feature, etc.)
   */
  isTypeLabel(): boolean {
    const typePatterns = [
      /^type:/i,
      /^kind:/i,
      /^bug$/i,
      /^feature$/i,
      /^enhancement$/i,
      /^docs$/i,
      /^chore$/i,
    ];
    return typePatterns.some((p) => p.test(this.name));
  }

  /**
   * Check if this is a priority label
   */
  isPriorityLabel(): boolean {
    const priorityPatterns = [
      /^p[0-4]$/i,
      /^priority:/i,
      /^critical$/i,
      /^high$/i,
      /^medium$/i,
      /^low$/i,
    ];
    return priorityPatterns.some((p) => p.test(this.name));
  }

  /**
   * Check if this is a status label
   */
  isStatusLabel(): boolean {
    const statusPatterns = [
      /^status:/i,
      /^wip$/i,
      /^in.?progress$/i,
      /^blocked$/i,
      /^needs.?review$/i,
      /^ready$/i,
    ];
    return statusPatterns.some((p) => p.test(this.name));
  }

  /**
   * Get the label category
   *
   * @returns Category name
   */
  getCategory(): 'type' | 'priority' | 'status' | 'area' | 'other' {
    if (this.isTypeLabel()) return 'type';
    if (this.isPriorityLabel()) return 'priority';
    if (this.isStatusLabel()) return 'status';
    if (this.name.includes(':')) return 'area';
    return 'other';
  }

  /**
   * Parse priority level from label name
   *
   * @returns Priority level 0-4 or null
   */
  getPriorityLevel(): number | null {
    const match = this.name.match(/p([0-4])/i);
    if (match) {
      return parseInt(match[1], 10);
    }
    if (/critical/i.test(this.name)) return 0;
    if (/high/i.test(this.name)) return 1;
    if (/medium/i.test(this.name)) return 2;
    if (/low/i.test(this.name)) return 3;
    return null;
  }

  /**
   * Get label with # prefix for hex color
   */
  getHexColor(): string {
    return this.color.startsWith('#') ? this.color : `#${this.color}`;
  }

  protected override normalizePersistenceData(
    data: Readonly<Record<string, unknown>>,
  ): Record<string, unknown> | undefined {
    runActivePersistenceSaveGuards(this, data);
    return super.normalizePersistenceData(data);
  }

  /**
   * Create a label in the repository
   */
  async createInRepository(): Promise<void> {
    const requestedRepositoryId = this.repositoryId;
    if (!requestedRepositoryId) {
      throw new Error('Label must have a repositoryId');
    }
    const labelPayload = {
      name: this.name,
      color: this.color,
      description: this.description,
    };

    const { RepositoryCollection } = await import(
      '../collections/Repositories'
    );
    const {
      assertLiveRepositoryClientTarget,
      buildRepositoryClientCacheKey,
      RepositoryRemoteCreateReconciliationError,
    } = await import('./Repository');
    const collection = await RepositoryCollection.create(this.options);
    const repo = await collection.get({ id: requestedRepositoryId });

    if (!repo) {
      throw new Error(`Repository ${requestedRepositoryId} not found`);
    }

    const assertLiveLabelTarget = (
      rowData?: Readonly<Record<string, unknown>>,
    ): void => {
      if (
        !this.repositoryId ||
        this.repositoryId !== requestedRepositoryId ||
        repo.id !== requestedRepositoryId ||
        this.name !== labelPayload.name ||
        this.color !== labelPayload.color ||
        this.description !== labelPayload.description ||
        (rowData !== undefined &&
          rowData.repository_id !== requestedRepositoryId)
      ) {
        throw new Error(
          'Label repository or fields changed while operation was in progress.',
        );
      }
    };

    assertLiveLabelTarget();
    const expectedRepoKey = buildRepositoryClientCacheKey(repo);
    const client = await repo.getClient();
    assertLiveLabelTarget();
    assertLiveRepositoryClientTarget(repo, expectedRepoKey, client);

    await callRepositoryProvider(repo.providerType, () =>
      client.createLabel(labelPayload),
    );

    try {
      assertLiveLabelTarget();
      assertLiveRepositoryClientTarget(repo, expectedRepoKey, client);
      await runWithPersistenceSaveGuard(
        this,
        (rowData) => {
          assertLiveLabelTarget(rowData);
          assertLiveRepositoryClientTarget(repo, expectedRepoKey, client);
        },
        () => this.save(),
      );
    } catch (cause) {
      throw cause instanceof RepositoryRemoteCreateReconciliationError
        ? cause
        : new RepositoryRemoteCreateReconciliationError({
            operation: 'createLabel',
            remoteId: labelPayload.name,
            remoteResult: labelPayload,
            cause,
          });
    }
  }

  /**
   * Update this label in the repository
   */
  async updateInRepository(): Promise<void> {
    const requestedRepositoryId = this.repositoryId;
    if (!requestedRepositoryId) {
      throw new Error('Label must have a repositoryId');
    }
    const labelPayload = {
      name: this.name,
      color: this.color,
      description: this.description,
    };

    const { RepositoryCollection } = await import(
      '../collections/Repositories'
    );
    const { assertLiveRepositoryClientTarget, buildRepositoryClientCacheKey } =
      await import('./Repository');
    const collection = await RepositoryCollection.create(this.options);
    const repo = await collection.get({ id: requestedRepositoryId });

    if (!repo) {
      throw new Error(`Repository ${requestedRepositoryId} not found`);
    }

    const assertLiveLabelTarget = (
      rowData?: Readonly<Record<string, unknown>>,
    ): void => {
      if (
        !this.repositoryId ||
        this.repositoryId !== requestedRepositoryId ||
        repo.id !== requestedRepositoryId ||
        this.name !== labelPayload.name ||
        this.color !== labelPayload.color ||
        this.description !== labelPayload.description ||
        (rowData !== undefined &&
          rowData.repository_id !== requestedRepositoryId)
      ) {
        throw new Error(
          'Label repository or fields changed while operation was in progress.',
        );
      }
    };

    assertLiveLabelTarget();
    const expectedRepoKey = buildRepositoryClientCacheKey(repo);
    const client = await repo.getClient();
    assertLiveLabelTarget();
    assertLiveRepositoryClientTarget(repo, expectedRepoKey, client);

    await callRepositoryProvider(repo.providerType, () =>
      client.updateLabel(labelPayload.name, labelPayload),
    );

    assertLiveLabelTarget();
    assertLiveRepositoryClientTarget(repo, expectedRepoKey, client);
    await runWithPersistenceSaveGuard(
      this,
      (rowData) => {
        assertLiveLabelTarget(rowData);
        assertLiveRepositoryClientTarget(repo, expectedRepoKey, client);
      },
      () => this.save(),
    );
  }
}
