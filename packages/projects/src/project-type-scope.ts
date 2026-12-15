import { AsyncLocalStorage } from 'node:async_hooks';
import {
  getCurrentTenant,
  TenantIsolationError,
} from '@happyvertical/smrt-tenancy';
import {
  createDefaultProjectTypeRegistry,
  type ProjectTypeRegistry,
} from './project-types.js';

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
const defaultRegistry = createDefaultProjectTypeRegistry();

function requireActiveTenant(tenantId: string | null): void {
  if ((getCurrentTenant()?.tenantId ?? null) !== tenantId)
    throw new TenantIsolationError(
      'The project type registry does not match the active tenant.',
    );
}

/**
 * Bind the host's catalog inside the already established tenant context.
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
export function getProjectTypeRegistry(
  projectTenant: string | null,
): ProjectTypeRegistry {
  const binding = registryStorage.getStore();
  if (!binding) return defaultRegistry;
  requireActiveTenant(binding.tenantId);
  if (projectTenant !== binding.tenantId)
    throw new TenantIsolationError(
      'The project type registry does not match the project tenant.',
    );
  return binding.registry;
}
