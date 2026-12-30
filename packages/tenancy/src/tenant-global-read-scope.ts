import { TenantContextError } from './context.js';
import { sharedAsyncContext } from './shared-async-context.js';

// Separate from actor context: only the built-in list interceptor consumes it.
const storage = sharedAsyncContext<string>('smrt:tenant-global-read-context');

export function getTenantGlobalReadScope(): string | undefined {
  return storage.getStore();
}

export async function runTenantGlobalReadScope<T>(
  tenantId: string,
  callback: () => Promise<T>,
): Promise<T> {
  if (!storage.propagatesAcrossAwait) {
    throw new TenantContextError(
      'Tenant/global list reads require async-local storage.',
    );
  }
  return storage.run(tenantId, callback);
}
