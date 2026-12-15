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
  isSystemContext,
  queryGlobal,
  queryWithGlobals,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { Project, syncProjectWithResolvedBoard } from '../models/Project.js';
import {
  isSdkProjectClientProvider,
  type ProjectBoard,
} from '../models/ProjectBoard.js';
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
    const scope = trackerWhere();
    const rows = await boards.list({ where: { ...scope, providerType } });
    const owningProjects = new Set(
      rows.map((board) => ownershipKey(board.projectId, board.tenantId)),
    );
    const ids = [...new Set(rows.map((board) => board.projectId))];
    if (!ids.length) return [];
    const projects = (await this.list({ where: { ...scope, id: ids } })).filter(
      (project) =>
        project.id &&
        owningProjects.has(ownershipKey(project.id, project.tenantId)),
    );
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
    const { tenantId } = trackerWhere();
    if (tenantId === null) {
      const existing = await this.findTrackerProject(
        projectId,
        options.providerType,
      );
      if (existing) return existing;
      throw new Error(
        'Creating a tracker project requires explicit tenant or system context.',
      );
    }

    const ensure = async (db: DatabaseInterface): Promise<Project> => {
      if (usesPostgresDialect(this.db)) {
        await db.query(
          "SELECT pg_advisory_xact_lock(hashtext('smrt-projects:provider-board'), hashtext(?))",
          // A system lookup overlaps each owning tenant's lookup.
          projectId,
        );
      }
      const ctor = this.constructor as typeof ProjectCollection;
      const projects = await ctor.create({ ...this.options, db });
      const existing = await projects.findTrackerProject(
        projectId,
        options.providerType,
      );
      if (existing) return existing;

      const providerType = options.providerType ?? 'github';
      const project = await projects.create({
        ...options,
        providerType,
        tokenConfigKey:
          options.tokenConfigKey ??
          (providerType === 'forgejo' ? 'FORGEJO_TOKEN' : 'GITHUB_TOKEN'),
        projectId,
        tenantId: tenantId ?? null,
      });
      if (isSdkProjectClientProvider(project.providerType)) {
        await project.sync({ force: true });
      }
      return project;
    };
    if (isDatabaseTransactionActive(this.db)) return ensure(this.db);
    const result = await withEmbeddedWriteTransaction(
      this.db,
      isEmbeddedDatabase(this.db),
      ensure,
    );
    // The transaction-bound instance is no longer usable after commit.
    return inTrackerTenant(result.tenantId, async () => {
      const project = await this.get({
        id: result.id,
        tenantId: result.tenantId,
      });
      if (!project) throw new Error('Tracker project was not committed.');
      await this.loadCompatibilityBoard(project);
      return project;
    });
  }

  /** Sync the selected board of each project in the active scope. */
  async syncAll(options: { force?: boolean } = {}): Promise<Project[]> {
    const projects = await this.list({ where: trackerWhere() });
    const synced: Project[] = [];
    for (const project of projects) {
      await inTrackerTenant(project.tenantId, async () => {
        const board = await project.getBoard();
        if (!board || !isSdkProjectClientProvider(board.providerType)) return;
        await syncProjectWithResolvedBoard(project, board, options);
        synced.push(project);
      });
    }
    return synced;
  }

  /** Find projects whose selected board has items in a status. */
  async findWithItemsInStatus(status: string): Promise<Project[]> {
    const projects = await this.list({ where: trackerWhere() });
    const matching: Project[] = [];

    for (const project of projects) {
      try {
        await inTrackerTenant(project.tenantId, async () => {
          if (!(await project.getBoard())) return;
          if ((await project.getItemsByStatus(status)).length)
            matching.push(project);
        });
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
    const board = await findTrackerBoard(this.db, projectId);
    if (!board) throw new Error(`Project ${projectId} not found`);

    const { items, statuses } = await inTrackerTenant(
      board.tenantId,
      async () => ({
        items: await board.listItems(),
        statuses: await board.getStatuses(),
      }),
    );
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

  private async findTrackerProject(
    projectId: string,
    providerType: ProjectProviderType | undefined,
  ): Promise<Project | null> {
    const board = await findTrackerBoard(this.db, projectId, providerType);
    if (!board) return null;
    return inTrackerTenant(board.tenantId, async () => {
      const project = await this.get({
        id: board.projectId,
        tenantId: board.tenantId,
      });
      if (!project)
        throw new Error('Tracker board has no owning project in its scope.');
      await this.loadCompatibilityBoard(project);
      return project;
    });
  }

  private async loadCompatibilityBoard(project: Project): Promise<void> {
    try {
      await inTrackerTenant(project.tenantId, () => project.getBoard());
    } catch (error) {
      if (!(error instanceof ProjectBoardAmbiguityError)) throw error;
      // Canonical project reads still work when a caller must select a board.
    }
  }
}

// In a provider operation, missing context is a global view. Only the
// explicit system marker authorizes enumeration of all owning tenants.
function trackerWhere(): { tenantId?: string | null } {
  return isSystemContext()
    ? {}
    : { tenantId: getCurrentTenant()?.tenantId ?? null };
}

function inTrackerTenant<T>(
  tenantId: string | null,
  operation: () => Promise<T>,
): Promise<T> {
  return tenantId !== null && isSystemContext()
    ? withTenant({ tenantId }, operation)
    : operation();
}

function ownershipKey(projectId: string, tenantId: string | null): string {
  return JSON.stringify([projectId, tenantId]);
}

async function findTrackerBoard(
  db: DatabaseInterface,
  providerProjectId: string,
  providerType?: ProjectProviderType,
): Promise<ProjectBoard | null> {
  const boards = await ProjectBoardCollection.create({ db });
  const { tenantId } = trackerWhere();
  return tenantId === undefined
    ? boards.findByProviderProjectIdInSystem(providerProjectId, providerType)
    : boards.findByProviderProjectId(providerProjectId, tenantId, providerType);
}
