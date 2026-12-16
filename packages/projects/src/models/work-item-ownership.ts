import {
  requireTenantId,
  TenantIsolationError,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';

export async function validateWorkItemOwner(
  db: DatabaseInterface,
  workItemId: string,
  tenantId: string,
  table: 'work_items' | 'pull_requests' = 'work_items',
): Promise<void> {
  const tenant = requireTenantId();
  if (tenantId && tenantId !== tenant) {
    throw new TenantIsolationError(
      'Work item record belongs to another tenant.',
    );
  }
  if (!(await hasTenantOwner(db, table, workItemId, tenant))) {
    throw new TenantIsolationError(
      'Work item record parent does not belong to this tenant.',
    );
  }
}

export async function hasTenantOwner(
  db: DatabaseInterface,
  table: 'projects' | 'repositories' | 'work_items' | 'pull_requests',
  id: string,
  tenant: string,
): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT id FROM ${table} WHERE id = ? AND tenant_id = ?`,
    id,
    tenant,
  );
  return rows.length > 0;
}

export async function loadTenantRepository(db: DatabaseInterface, id: string) {
  const tenant = requireTenantId();
  const { RepositoryCollection } = await import('../collections/Repositories');
  const repositories = await RepositoryCollection.create({ db });
  const repository = await repositories.get(
    { id, tenantId: tenant },
    { cache: false },
  );
  if (!repository) {
    throw new TenantIsolationError(
      'Stored repository does not belong to this tenant.',
    );
  }
  return repository;
}
