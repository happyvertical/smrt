import {
  getCurrentTenant,
  TenantIsolationError,
} from '@happyvertical/smrt-tenancy';

/** Project links require the same tenant, including an explicit global scope. */
export function assertProjectTenant(tenant: string | null): void {
  const active = getCurrentTenant()?.tenantId;
  if (active && active !== tenant) {
    throw new TenantIsolationError('Project is outside the active tenant.', {
      tenantId: active,
      attemptedTenantId: tenant ?? undefined,
    });
  }
}
