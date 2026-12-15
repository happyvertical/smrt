import type { SmrtClassOptions } from '@happyvertical/smrt-core';
import { withSystemContext, withTenant } from '@happyvertical/smrt-tenancy';
import { ProjectBoardCollection } from '../collections/ProjectBoards.js';
import { ProjectIntegrationCollection } from '../collections/ProjectIntegrations.js';
import { ProjectCollection } from '../collections/Projects.js';
import type { ProjectBoard } from '../models/ProjectBoard.js';
import { ProjectIntegration } from '../models/ProjectIntegration.js';
import type { ProjectBoardMoveIntent } from '../project-board-types.js';
import { requireActiveIntegrationCapability } from './delivery-service.js';

export type { ProjectBoardMoveIntent } from '../project-board-types.js';

/** Pure data returned after a provider-backed project board move. */
export interface ProjectBoardMoveResult {
  projectId: string;
  itemId: string;
  previousStatus: string | null;
  status: string;
}

/**
 * Capability-checked server boundary for project-board mutations.
 *
 * This service intentionally exposes neither provider credentials nor the
 * provider client. It reloads the supplied server-derived integration before
 * every mutation, verifies its project binding and capability, validates the
 * requested item and status against the selected provider board.
 */
export class ProjectBoardService {
  constructor(
    private readonly integrations: ProjectIntegrationCollection,
    private readonly projects: ProjectCollection,
  ) {}

  static async create(
    options: SmrtClassOptions = {},
  ): Promise<ProjectBoardService> {
    const integrations = await ProjectIntegrationCollection.create(options);
    const projects = await ProjectCollection.create({
      ...options,
      db: integrations.db,
    });
    return new ProjectBoardService(integrations, projects);
  }

  async moveItem(
    integration: ProjectIntegration,
    input: ProjectBoardMoveIntent,
  ): Promise<ProjectBoardMoveResult> {
    const projectId = requiredInput(input.projectId, 'Project ID');
    const itemId = requiredInput(input.itemId, 'Project item ID');
    const status = requiredInput(input.status, 'Project status');
    const authorized = await this.requireAuthorizedIntegration(
      integration,
      projectId,
    );
    const boards = await ProjectBoardCollection.create({
      db: this.projects.db,
    });
    const tenant = { tenantId: authorized.tenantId };
    const tenantBoard = await withTenant(tenant, () =>
      boards.findByProviderProjectId(projectId, tenant.tenantId),
    );
    const board =
      tenantBoard ?? (await boards.findGlobalByProviderProjectId(projectId));
    if (!board) throw new Error('Project not found for this integration.');

    // Retain the pre-existing global fallback. Scope the bypass to the global
    // board selected for this authenticated integration's exact provider ID.
    const read = () => this.validateItem(board, itemId, status);
    const previousStatus = tenantBoard
      ? await withTenant(tenant, read)
      : await withSystemContext(read);

    // Provider reads can outlast a grant. Revalidate before the write.
    await this.requireAuthorizedIntegration(integration, projectId);
    if (tenantBoard) {
      await withTenant(tenant, () => board.updateItemStatus(itemId, status));
    } else {
      await withSystemContext(() => board.updateItemStatus(itemId, status));
    }
    return {
      projectId,
      itemId,
      previousStatus,
      status,
    };
  }

  private async requireAuthorizedIntegration(
    integration: ProjectIntegration,
    projectId: string,
  ): Promise<ProjectIntegration> {
    if (!(integration instanceof ProjectIntegration)) {
      throw new Error(
        'Project board moves require an authenticated Project Integration.',
      );
    }
    const active = await requireActiveIntegrationCapability(
      this.integrations,
      integration,
      'projects:write',
    );
    if (active.projectId !== projectId) {
      throw new Error('Project is outside this Project Integration.');
    }
    return active;
  }

  private async validateItem(
    board: ProjectBoard,
    itemId: string,
    status: string,
  ): Promise<string | null> {
    if (
      !(await board.getStatuses()).some(
        (candidate) => candidate.name === status,
      )
    ) {
      throw new Error(`Project status '${status}' is not available.`);
    }
    const item = (await board.listItems()).find(
      (candidate) => candidate.id === itemId,
    );
    if (!item) throw new Error('Project item not found.');
    return item.status ?? null;
  }
}

function requiredInput(value: string, label: string): string {
  if (!value?.trim()) throw new Error(`${label} is required.`);
  return value;
}
