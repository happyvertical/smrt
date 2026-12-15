import { SmrtCollection } from '@happyvertical/smrt-core';
import { isSystemContext } from '@happyvertical/smrt-tenancy';
import { ProjectBoard } from '../models/ProjectBoard.js';
import { assertProjectTenant } from '../project-scope.js';
import type { ProjectProviderType } from '../types.js';

export class ProjectBoardAmbiguityError extends Error {}

/** Board data access for trusted server callers. */
export class ProjectBoardCollection extends SmrtCollection<ProjectBoard> {
  static readonly _itemClass = ProjectBoard;

  /** Select the sole board or the single explicit default for a project. */
  async resolve(
    projectId: string,
    tenantId: string | null,
  ): Promise<ProjectBoard | null> {
    assertProjectTenant(tenantId);
    const boards = await this.list({ where: { projectId, tenantId } });
    if (boards.length <= 1) return boards[0] ?? null;
    const defaults = boards.filter((board) => board.isDefault);
    if (defaults.length === 1) return defaults[0];
    throw new ProjectBoardAmbiguityError(
      'Project has multiple boards and no unique default. Select a board explicitly.',
    );
  }

  /** Find a provider board within exactly one scope. */
  async findByProviderProjectId(
    providerProjectId: string,
    tenantId: string | null,
    providerType?: ProjectProviderType,
  ): Promise<ProjectBoard | null> {
    assertProjectTenant(tenantId);
    return this.findUniqueProviderBoard(
      providerProjectId,
      { tenantId },
      providerType,
    );
  }

  /** Resolve a provider selector across all tenants in explicit system context. */
  async findByProviderProjectIdInSystem(
    providerProjectId: string,
    providerType?: ProjectProviderType,
  ): Promise<ProjectBoard | null> {
    if (!isSystemContext()) {
      throw new Error('Cross-tenant board lookup requires system context.');
    }
    return this.findUniqueProviderBoard(providerProjectId, {}, providerType);
  }

  private async findUniqueProviderBoard(
    providerProjectId: string,
    scope: { tenantId?: string | null },
    providerType?: ProjectProviderType,
  ): Promise<ProjectBoard | null> {
    if (!providerProjectId.trim()) return null;
    const boards = await this.list({
      where: {
        ...scope,
        providerProjectId,
        ...(providerType ? { providerType } : {}),
      },
      limit: 2,
    });
    return uniqueProviderBoard(boards);
  }

  /** Compatibility fallback for a capability-checked managed integration. */
  async findGlobalByProviderProjectId(
    providerProjectId: string,
  ): Promise<ProjectBoard | null> {
    if (!providerProjectId.trim()) return null;
    const globals = await this.query(
      'SELECT * FROM project_boards WHERE tenant_id IS NULL AND provider_project_id = ? LIMIT 2',
      [providerProjectId],
      { allowRawOnTenantScoped: true },
    );
    return uniqueProviderBoard(globals);
  }
}

function uniqueProviderBoard(
  boards: readonly ProjectBoard[],
): ProjectBoard | null {
  if (boards.length > 1) {
    throw new ProjectBoardAmbiguityError(
      'Provider project ID matches multiple boards in this scope. Select a board explicitly.',
    );
  }
  return boards[0] ?? null;
}
