# @happyvertical/smrt-tenancy

Multi-tenancy for smrt with async context propagation on Node, a browser local-profile scope, automatic query filtering, and tenant ID population.

## Installation

```bash
pnpm install @happyvertical/smrt-tenancy
```

## Usage

```typescript
import { enableTenancy, TenantScoped, tenantId, withTenant } from '@happyvertical/smrt-tenancy';
import { smrt, SmrtObject } from '@happyvertical/smrt-core';

// 1. Enable tenancy globally (once at app startup)
enableTenancy();

// 2. Mark classes as tenant-scoped
@smrt()
@TenantScoped({ mode: 'optional' })
class Document extends SmrtObject {
  @tenantId({ nullable: true })
  tenantId: string | null = null;

  title: string = '';
}

// 3. Wrap operations in tenant context
await withTenant({ tenantId: 'tenant-123' }, async () => {
  const docs = await collection.list({ where: { status: 'active' } });
  // Executes: WHERE tenant_id = 'tenant-123' AND status = 'active'
});
```

## API

### Billing relationships

Billing parentage is separate from the `@happyvertical/smrt-users` tenant
hierarchy. Reassigning a reseller or changing who pays does not reparent the
tenant for permissions and does not move its records. A tenant with no billing
relationship is self-billed. Each child has at most one relationship; its
`billingOwnerMode` is `self` or `reseller`, and the owner is derived from that
single row. Tenant UUIDs are normalized to lowercase before storage and lookup.
A reseller can therefore manage a child that pays for itself.

```typescript
import {
  BillingRelationshipService,
  withSystemContext,
} from '@happyvertical/smrt-tenancy';

const billing = await BillingRelationshipService.create({
  db,
  // Resolve IDs against the application's tenant directory (for example,
  // smrt-users TenantCollection). The tenancy package does not own Tenant.
  tenantExists: async (id) => Boolean(await tenants.get({ id })),
});

await withSystemContext(() =>
  billing.setRelationship({
    childTenantId: childId,
    resellerTenantId: resellerId,
    billingOwnerMode: 'reseller',
  }),
);

const ownerId = await withSystemContext(() =>
  billing.resolveBillingOwner(childId),
);
const billedChildren = await withSystemContext(() =>
  billing.listChildrenBilledTo(ownerId),
);
```

`setRelationship()` changes parentage and the default owner together in a
transaction. Setting `billingOwnerMode: 'self'` keeps reseller parentage while
making the child pay for itself. `clearRelationship()` removes parentage and
returns the child to self-billing. Cycles and self-parenting are rejected.
Relationship changes are serialized on supported SQL adapters; PostgreSQL
uses an advisory transaction lock. Local SQLite, DuckDB, and PostgreSQL are
supported; remote LibSQL is rejected because its writers cannot share the
in-process graph lock. The new `_smrt_billing_relationships` table
must be applied through the normal `smrt db:migrate` deployment flow.

Generated API, MCP, and CLI mutation surfaces for these rows are disabled.
`BillingRelationship` is a root export only because smrt consumer registration
imports every published manifest model from the package root; saving it
directly bypasses the service's tenant, cycle, and authorization checks.
`BillingRelationshipCollection` is not exported. Callers use the service.
Without an `authorize` callback, mutations require explicit system context.
Reads are limited to the child, its reseller, or system context; a host may
provide `authorize` for additional permission-checked access. Supply a tenant
resolver that does not depend on the caller's current tenant scope when the
operation intentionally crosses tenants, and enforce actor permissions in the
host callback before allowing relationship changes.

### Decorators

| Export | Description |
|--------|-------------|
| `TenantScoped(options?)` | Class decorator. Modes: `'required'` (default) or `'optional'` |
| `tenantId(options?)` | Property decorator for the tenant ID field |

### Context Runners

| Export | Description |
|--------|-------------|
| `withTenant(ctx, fn)` | Run code scoped to a tenant on Node |
| `runInLocalTenant(identity, fn)` | Run a trusted local profile operation |
| `withTenantSync(ctx, fn)` | Synchronous variant |
| `withSystemContext(fn)` | Bypass all tenant checks (admin/migrations) |
| `withSuperAdminBypass(fn)` | Keep tenant context; skip tenant enforcement only for classes with `allowSuperAdminBypass: true` |
| `enterTenantContext(ctx)` | Enter context without callback (for middleware) |

### Browser local profile

Call `enableTenancy()` before executing local operations. Resolve the dataset,
tenant and authenticated user from the local profile and pass those verified
identifiers to `runInLocalTenant({ datasetId, tenantId, userId }, operation)`.
Pass the current transaction executor to the services used by the operation
and await all work before the callback returns.

A browser realm binds to the first verified dataset, tenant and user for its
lifetime. Use a fresh realm when changing profiles or signed-in users. In a
browser the runner rejects overlapping calls and clears the active context
after each success or error. A failed operation keeps the identity binding,
so startup retries need the same proposed identity or a fresh realm.

Use a realm dedicated to this actor. The active identity is visible to code
running in that realm while the operation runs. The browser requires an active
local operation for tenant-scoped collection access, even in optional mode.
Request-context runners, system and bypass contexts, and tenant/global list
scopes require Node's async-local storage. The browser supports an
owning-package read scope restricted to the active user and tenant's rows.

### Context Accessors

| Export | Description |
|--------|-------------|
| `getCurrentTenant()` | Get current tenant context (may be undefined) |
| `getTenantId()` | Get tenant ID string (may be undefined) |
| `requireTenant()` | Get tenant context or throw |
| `requireTenantId()` | Get tenant ID or throw |
| `hasTenantContext()` | Check if in tenant context |
| `isSystemContext()` | Check if in system context |
| `isSuperAdminBypass()` | Check if super admin bypass is active |
| `TenantContext` | Context utilities (e.g. bind callbacks on Node) |

### Errors

`TenantContextError` (missing required context), `TenantIsolationError` (tenant mismatch).

### Interceptor

| Export | Description |
|--------|-------------|
| `enableTenancy()` | Register tenant interceptor globally |
| `disableTenancy()` | Remove tenant interceptor |
| `isTenancyEnabled()` | Check if tenancy is active |
| `createTenantInterceptor(options?)` | Create interceptor manually |

### Framework Adapters

| Export | Description |
|--------|-------------|
| `createSvelteKitHandle(options)` | SvelteKit hooks.server.ts handler |
| `createExpressMiddleware(options)` | Express middleware |
| `createCliContext(options)` | CLI context with `run()`, `runWithTenant()`, `runAsSystem()` |

In `excludePaths`, `*` matches any run of characters (including `/`) and `?`
matches exactly one. Every other character is literal; regular-expression syntax
is not supported.

### Registry (Advanced)

| Export | Description |
|--------|-------------|
| `isTenantScopedClass(name)` | Check if a class is tenant-scoped |
| `getTenantScopedConfig(name)` | Get tenant config for a class |
| `getAllTenantScopedClasses()` | List all registered tenant-scoped classes |
| `registerTenantScopedClass()` | Register a class programmatically |
| `unregisterTenantScopedClass()` | Remove a class from registry |
| `clearTenantScopedRegistry()` | Clear all registrations |

### Testing

| Export | Description |
|--------|-------------|
| `setupTestTenancy(options?)` | Enable tenancy for tests |
| `resetTenancy()` | Clean up tenancy state between tests |
| `createTestTenantContext(ctx, fn)` | Run test code in tenant context |
| `testTenantIsolation(tenantIds, fn)` | Verify isolation between tenants |
| `assertTenantContextRequired(fn)` | Assert operation requires context |
| `assertTenantIsolationViolation(fn)` | Assert operation violates isolation |

## Dependencies

- `@happyvertical/smrt-core` -- SmrtObject, SmrtCollection, GlobalInterceptors
- `@happyvertical/sql` -- database operations
- `@happyvertical/utils` -- utility functions

Optional peers: `svelte`, `@happyvertical/smrt-users`, `@happyvertical/smrt-svelte`

## License

MIT

### Authorized tenant/global list reads

`withTenantGlobalRead(tenantId, callback)` permits list-family reads of the named
tenant plus global rows after validating the caller's tenant. It preserves the
original actor, permissions, and system status for business interceptors; it does
not turn ordinary callers into system callers. The built-in tenancy `beforeList`
hook ANDs this scope into every existing predicate branch, and rechecks identity
if nested code changes tenants. Point reads, raw queries, and writes retain their
normal guards. The capability is async-local, restores after exceptions, and does
not affect concurrent requests. Real system/super-admin callers retain their
existing bypass behavior. Use bounded collection reads inside the callback.

### Authorized hierarchy read scopes

Hosts use the owning `TenantCollection.withTenantCatalogReadScope()` or
`withTenantHierarchyContext()` APIs in `@happyvertical/smrt-users`, with active
`enableTenancy()` enforcement and an affirmative server-side authorizer. Catalog
scopes allow self, ancestors and global rows; subtree scopes allow only the
approved root and descendants. See the users package's hierarchical-tenants docs.

`runTenantHierarchyReadScope()` and `getTenantHierarchyReadScope()` are trusted
plumbing for that owning package, not host authorization entry points. The runner
checks enforcement is enabled but does not authorize the actor or derive the
hierarchy. Do not construct a scope from request input.

Inside a scope, only allowlisted tenant-scoped list-family reads widen; caller
filters still narrow them. Point `get()` reads retain the active tenant predicate,
including under nested super-admin bypass. Tenant-scoped saves, deletes and raw
queries are rejected, including explicit raw-query opt-ins. Actor switches and
nested scopes fail closed. The callback does not alter actor/session authority,
and PostgreSQL RLS remains an additional restriction. These collection hooks do
not sandbox direct database access or models without tenancy. Outside the scope,
normal opted-in super-admin bypass behavior is unchanged.

A consumer can strengthen an already tenant-scoped package model at startup with
`ObjectRegistry.registerOverride(qualifiedName, { tenancy: { mode: 'required' } })`.
This policy survives manifest/decorator re-registration and takes precedence over
optional direct tenant registrations, including when a descendant inherits that
registration. It preserves the declared tenant field and
filter/population settings; it cannot introduce tenancy or change schema. Continue
to enable the tenancy interceptor. Explicit system/super-admin context keeps its
existing bypass semantics. See smrt-core's consumer runtime restrictions contract.

### Interface language catalogs

Import `messageCatalog` from `@happyvertical/smrt-tenancy/i18n/catalog` when assembling the request's language snapshot. This server-safe entry includes exact English and Spanish for every shipped interface key without importing components. Components react to snapshot changes after mount; user, provider, role and organization names remain caller-owned text.
Member counts use the active locale's number and plural rules. Unknown statuses use a translated fallback, without changing their stored values.
