import {
  getLocalTenantReadScope,
  runInLocalTenantReadScope,
} from './context.js';
import { isTenancyEnabled } from './enabled-state.js';
import { sharedAsyncContext } from './shared-async-context.js';

/** A trusted, list-only scope issued by an owning authorization package. */
export interface TenantHierarchyReadScope {
  actorTenantId: string;
  actorUserId: string;
  collections: readonly string[];
  includeGlobal: boolean;
  tenantIds: readonly string[];
}

const storage = sharedAsyncContext<TenantHierarchyReadScope>(
  'smrt:tenant-hierarchy-read-context',
);

export function getTenantHierarchyReadScope():
  | TenantHierarchyReadScope
  | undefined {
  return storage.propagatesAcrossAwait
    ? storage.getStore()
    : getLocalTenantReadScope();
}

/**
 * Run a scope already authorized by its owning package. This capability is
 * intentionally list-only: the tenancy interceptor rejects mutations and raw
 * SQL while it is active. It is not an entry-point or generated-surface API.
 */
export async function runTenantHierarchyReadScope<T>(
  scope: TenantHierarchyReadScope,
  callback: () => Promise<T>,
): Promise<T> {
  if (!isTenancyEnabled()) {
    throw new Error('Tenant hierarchy read scope requires enableTenancy()');
  }
  if (
    !scope.actorTenantId ||
    !scope.actorUserId ||
    scope.collections.length === 0 ||
    scope.tenantIds.length === 0 ||
    scope.collections.some((collection) => !collection) ||
    scope.tenantIds.some((tenantId) => !tenantId) ||
    getTenantHierarchyReadScope()
  ) {
    throw new Error('Invalid or nested tenant hierarchy read scope');
  }
  const context = {
    ...scope,
    collections: [...new Set(scope.collections)],
    tenantIds: [...new Set(scope.tenantIds)],
  };
  if (!storage.propagatesAcrossAwait) {
    return runInLocalTenantReadScope(context, callback);
  }
  return storage.run(context, callback);
}
