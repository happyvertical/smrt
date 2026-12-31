// The generated `_changes` / `_events` routes serve any signed-in principal
// unless a table authorizer is registered. The shell has one person; make
// that explicit: only the owner reads the change feed.
import {
  ObjectRegistry,
  setChangeFeedAuthorizer,
} from '@happyvertical/smrt-core';
import { documentTables } from './documents.ts';
import { shellProfile } from './host.ts';
import { isOwner, principalFromLocals } from './owner.ts';
import { hostedOnlyTables, TENANT_SCOPED_TABLES } from './schema.ts';

export async function authorizeChangeFeedForOwner(request: {
  locals: unknown;
  tables: string[] | undefined;
}): Promise<string[]> {
  const principal = principalFromLocals((request.locals ?? {}) as never);
  if (!(await isOwner(principal))) return [];
  // Hosted: one owner owns one tenant, not the deployment. The registry also
  // holds the deployment-wide tables (accounts, tenants, memberships, every
  // tenant's inference overrides, secrets metadata), which are no tenant's to
  // read; only the shell's own tenant-scoped tables are offered.
  const hosted = (await shellProfile()) === 'cloud';
  const all = hosted
    ? [...TENANT_SCOPED_TABLES]
    : // The desktop has none of the hosted-only tables (plans, subscriptions,
      // feature overrides): never offer them.
      Object.values(ObjectRegistry.getAllSchemasAsDefinitions())
        .map((s) => s.tableName)
        .filter((t) => !hostedOnlyTables().has(t))
        // Documents and their stored originals are read only through the
        // owner's own browser session and the consent each one carries
        // (`documents.ts`); a credential that reads this feed has neither.
        .filter((t) => !documentTables().has(t));
  return request.tables ? all.filter((t) => request.tables?.includes(t)) : all;
}

export function installChangeFeedPolicy(): void {
  setChangeFeedAuthorizer(authorizeChangeFeedForOwner);
}
