import { AsyncLocalStorage } from 'node:async_hooks';
import {
  getCurrentTenant,
  TenantIsolationError,
} from '@happyvertical/smrt-tenancy';
import type { ProjectTypeRegistry } from './project-types.js';

interface RegistryBinding {
  readonly tenantId: string | null;
  readonly registry: ProjectTypeRegistry;
}

const REGISTRY_STORAGE = Symbol.for('smrt:projects:project-type-registry');
const root = globalThis as typeof globalThis & {
  [REGISTRY_STORAGE]?: AsyncLocalStorage<RegistryBinding>;
};
root[REGISTRY_STORAGE] ??= new AsyncLocalStorage<RegistryBinding>();
const registryStorage = root[REGISTRY_STORAGE];

function requireActiveTenant(tenantId: string | null): void {
  if ((getCurrentTenant()?.tenantId ?? null) !== tenantId)
    throw new TenantIsolationError(
      'The project type registry does not match the active tenant.',
    );
}

/**
 * Authorize configuration writes with the host's catalog after the caller
 * passes the host's project configuration permission in the active tenant.
 * Pass null for a host operating on global projects without a tenant.
 */
export function withProjectTypeRegistry<T>(
  tenantId: string | null,
  registry: ProjectTypeRegistry,
  run: () => T,
): T {
  requireActiveTenant(tenantId);
  return registryStorage.run({ tenantId, registry }, run);
}

/** Resolve the catalog for a write after the model's tenant has been checked. */
export function getProjectTypeWriteRegistry(
  projectTenant: string | null,
): ProjectTypeRegistry | undefined {
  const binding = registryStorage.getStore();
  if (!binding) return undefined;
  requireActiveTenant(binding.tenantId);
  if (projectTenant !== binding.tenantId)
    throw new TenantIsolationError(
      'The project type registry does not match the project tenant.',
    );
  return binding.registry;
}
