import { createLogger } from '@happyvertical/logger';
import {
  isDatabaseTransactionActive,
  isEmbeddedDatabase,
  SmrtCollection,
  usesPostgresDialect,
  withEmbeddedWriteTransaction,
} from '@happyvertical/smrt-core';
import {
  getCurrentTenant,
  queryGlobal,
  queryWithGlobals,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { Project } from '../models/Project.js';
import type { ProjectProviderType } from '../types.js';
import {
  ProjectBoardAmbiguityError,
  ProjectBoardCollection,
} from './ProjectBoards.js';

const logger = createLogger({ level: 'info' });

export class ProjectCollection extends SmrtCollection<Project> {
  static readonly _itemClass = Project;

  /** Find a canonical project by title. */
  async findByTitle(title: string): Promise<Project | null> {
    const [project] = await this.list({ where: { title }, limit: 1 });
    if (project) await this.loadCompatibilityBoard(project);
    return project ?? null;
  }

  /** Find canonical projects by owner. */
  async findByOwner(owner: string): Promise<Project[]> {
    const projects = await this.list({ where: { owner } });
    for (const project of projects) await this.loadCompatibilityBoard(project);
    return projects;
  }

  /** Find projects with a board from this provider in the active scope. */
  async findByProvider(providerType: ProjectProviderType): Promise<Project[]> {
    const boards = await ProjectBoardCollection.create({ db: this.db });
    const tenantId = getCurrentTenant()?.tenantId ?? null;
    const rows = await boards.list({ where: { tenantId, providerType } });
    const ids = [...new Set(rows.map((board) => board.projectId))];
    if (!ids.length) return [];
    const projects = await this.list({ where: { tenantId, id: ids } });
    for (const project of projects) await this.loadCompatibilityBoard(project);
    return projects;
  }

  /** Get or create a project for an opaque provider board ID in the active scope. */
  async getOrCreate(
    projectId: string,
    options: {
      title?: string;
      owner?: string;
      providerType?: ProjectProviderType;
      tokenConfigKey?: string;
      statusFieldId?: string;
      statusOptions?: Record<string, string>;
    } = {},
  ): Promise<Project> {
    if (!projectId.trim()) throw new Error('Provider project ID is required.');
    const tenantId = getCurrentTenant()?.tenantId ?? null;
    const ensure = async (db: DatabaseInterface): Promise<Project> => {
      if (usesPostgresDialect(this.db)) {
        await db.query(
          "SELECT pg_advisory_xact_lock(hashtext('smrt-projects:provider-board'), hashtext(?))",
          JSON.stringify([tenantId, projectId]),
        );
      }
      const boards = await ProjectBoardCollection.create({ db });
      const ctor = this.constructor as typeof ProjectCollection;
      const projects = await ctor.create({ ...this.options, db });
      const board = await boards.findByProviderProjectId(
        projectId,
        tenantId,
        options.providerType,
      );
      if (board) {
        const project = await projects.get(board.projectId);
        if (!project || project.tenantId !== tenantId) {
          throw new Error('Tracker board has no owning project in its scope.');
        }
        await projects.loadCompatibilityBoard(project);
        return project;
      }

      const project = await projects.create({
        ...options,
        projectId,
        tenantId,
      });
      await project.sync({ force: true });
      return project;
    };
    if (isDatabaseTransactionActive(this.db)) return ensure(this.db);
    const result = await withEmbeddedWriteTransaction(
      this.db,
      isEmbeddedDatabase(this.db),
      ensure,
    );
    // The transaction-bound instance is no longer usable after commit.
    const project = await this.get(result.id as string);
    if (!project) throw new Error('Tracker project was not committed.');
    await this.loadCompatibilityBoard(project);
    return project;
  }

  /** Sync the selected board of each project in the active scope. */
  async syncAll(options: { force?: boolean } = {}): Promise<Project[]> {
    const projects = await this.list({
      where: { tenantId: getCurrentTenant()?.tenantId ?? null },
    });
    const synced: Project[] = [];
    for (const project of projects) {
      if (!(await project.getBoard())) continue;
      await project.sync(options);
      synced.push(project);
    }
    return synced;
  }

  /** Find projects whose selected board has items in a status. */
  async findWithItemsInStatus(status: string): Promise<Project[]> {
    const projects = await this.list({
      where: { tenantId: getCurrentTenant()?.tenantId ?? null },
    });
    const matching: Project[] = [];

    for (const project of projects) {
      try {
        if (!(await project.getBoard())) continue;
        if ((await project.getItemsByStatus(status)).length)
          matching.push(project);
      } catch (error) {
        logger.warn(`Error accessing items for project ${project.id}`, {
          error: error instanceof Error ? error.message : error,
        });
      }
    }
    return matching;
  }

  /** Summarize one provider board in the active scope. */
  async getStatistics(projectId: string): Promise<{
    totalItems: number;
    itemsByStatus: Record<string, number>;
    itemsByType: Record<string, number>;
  }> {
    const boards = await ProjectBoardCollection.create({ db: this.db });
    const board = await boards.findByProviderProjectId(
      projectId,
      getCurrentTenant()?.tenantId ?? null,
    );
    if (!board) throw new Error(`Project ${projectId} not found`);

    const items = await board.listItems();
    const statuses = await board.getStatuses();
    const itemsByStatus: Record<string, number> = Object.create(null);
    for (const status of statuses) itemsByStatus[status.name] = 0;

    const itemsByType: Record<string, number> = {
      Issue: 0,
      PullRequest: 0,
      DraftIssue: 0,
    };

    for (const item of items) {
      if (item.status && Object.hasOwn(itemsByStatus, item.status)) {
        itemsByStatus[item.status]++;
      }
      if (Object.hasOwn(itemsByType, item.type)) itemsByType[item.type]++;
    }
    return {
      totalItems: items.length,
      itemsByStatus: { ...itemsByStatus },
      itemsByType,
    };
  }

  /** Find projects owned by a tenant. */
  async findByTenant(tenantId: string): Promise<Project[]> {
    const projects = await this.list({ where: { tenantId } });
    for (const project of projects) await this.loadCompatibilityBoard(project);
    return projects;
  }

  /** Find global canonical projects. */
  async findGlobal(): Promise<Project[]> {
    return queryGlobal<Project>(this);
  }

  /** Find projects for an authorized tenant plus global projects. */
  async findWithGlobals(tenantId: string): Promise<Project[]> {
    return queryWithGlobals<Project>(this, tenantId, 'Project.findWithGlobals');
  }

  private async loadCompatibilityBoard(project: Project): Promise<void> {
    try {
      await project.getBoard();
    } catch (error) {
      if (!(error instanceof ProjectBoardAmbiguityError)) throw error;
      // Canonical project reads still work when a caller must select a board.
    }
  }
}
