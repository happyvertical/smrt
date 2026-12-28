/**
 * Optional-tenancy execution and isolation guards for `@happyvertical/smrter`
 * models, collections, and services (#6562, #6563, #6564, #6565).
 *
 * Ensures global structural operations (`tenantId: null`) fail closed with
 * `TenantIsolationError` whenever an active non-bypass tenant context is set,
 * and execute inside `withSystemContext()` when `isSuperAdminBypass()` is
 * active so ambient tenant IDs never pollute global rows or block `IS NULL`
 * predicates.
 */

import {
  assertTenantReadAllowed,
  getCurrentTenant,
  isSuperAdminBypass,
  TenantIsolationError,
  withSystemContext,
  withTenant,
} from '@happyvertical/smrt-tenancy';

/**
 * Assert that the active execution context is permitted to read or write
 * records in `tenantId` (including global `tenantId: null`).
 */
export function assertOptionalTenantScope(
  tenantId: string | null,
  label: string,
): void {
  if (tenantId !== null) {
    assertTenantReadAllowed(tenantId, label);
    return;
  }
  const current = getCurrentTenant();
  if (current && !isSuperAdminBypass()) {
    throw new TenantIsolationError(
      `Tenant isolation violation in ${label}: context tenant is '${current.tenantId}' but operation requested global scope (tenantId: null)`,
      {
        tenantId: current.tenantId,
        attemptedTenantId: 'null',
      },
    );
  }
}

/**
 * Execute `work` in the requested optional tenant scope (`tenantId: string | null`),
 * enforcing tenant isolation on both cross-tenant and `tenantId: null` calls.
 */
export async function runInOptionalTenant<T>(
  tenantId: string | null,
  label: string,
  work: () => Promise<T>,
): Promise<T> {
  assertOptionalTenantScope(tenantId, label);
  if (tenantId !== null) {
    const current = getCurrentTenant();
    if (current && current.tenantId === tenantId) {
      return withTenant({ ...current, tenantId }, work);
    }
    return withTenant({ tenantId }, work);
  }
  if (isSuperAdminBypass()) {
    return withSystemContext(work);
  }
  return work();
}
