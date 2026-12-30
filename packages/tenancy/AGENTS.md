# @happyvertical/smrt-tenancy

Multi-tenancy with automatic query filtering and tenant ID population.

## Context Propagation

```typescript
import { withTenant, getTenantId, withSystemContext } from '@happyvertical/smrt-tenancy';

await withTenant({ tenantId: 'tenant-123' }, async () => {
  // All SmrtCollection queries auto-filtered by tenantId
  // All creates auto-populate tenantId
  const docs = await collection.list({}); // WHERE tenant_id = 'tenant-123'
});

await withSystemContext(async () => { /* bypasses all tenant checks */ });
```

**Critical distinction**: `withSystemContext()` sets a SYSTEM_CONTEXT_MARKER sentinel — different from "no context" (undefined). Interceptor can distinguish intentional bypass from missing context.

**Duplication-safe storage**: the underlying `AsyncLocalStorage` is a `Symbol.for`-keyed singleton on `globalThis`, so context survives Vite/vitest/SvelteKit pipelines that evaluate the module more than once — context entered through one module instance is visible to guards in another (#2077).

On browsers, `runInLocalTenant()` pins one trusted dataset, tenant and user per
realm and refuses overlapping operations. Browser request runners, system
context and super-admin bypass throw. Browser hierarchy read scopes may
narrow an active local operation to select models in its own tenant. See
[local tenant context](agents/local-tenant-context.md) for ownership and test design.

## Billing relationships (#3058)

`src/billing-relationship.ts` owns a separate reseller parent graph. It never
updates `smrt-users` `Tenant.parentTenantId` or tenant-scoped records. One row
per child stores the reseller and `self`/`reseller` owner mode; owner queries
derive one tenant ID. Mutations go through `BillingRelationshipService`, which
serializes graph writes and rejects cycles. The host supplies tenant existence
and optional authorization; no generated write surface is exposed. The model
stays a root export because generated consumer registration imports every
public non-collection manifest object from the root; withholding it breaks
every dependent's `register.js` (publish dry run, smrt#3074). The collection
stays unexported, as in smrt-chat. See the README for setup, access rules, and
migration guidance.

## Interceptor System

Hooks into SmrtCollection via `GlobalInterceptors.register()` (priority 100, runs first):

| Hook | Behavior |
|------|----------|
| `beforeList` | Injects `tenantId` into WHERE clause; validates existing filters match context |
| `beforeGet` | Same — resolves string lookups via core's `resolveGetStringFilter()` (UUID → `{ id }`, else `{ slug, context: '' }`) and adds the tenant predicate (#2365) |
| `beforeSave` | Auto-populates tenantId if empty + `autoPopulate: true`; validates if already set |
| `beforeDelete` | Validates instance.tenantId matches context |
| `beforeQuery` | Enforces raw SQL policy on tenant-scoped classes (`throw`/`warn`/`allow`) |
| `afterSave` | Emits `directory.<class>.created`/`updated` via `dispatchBus` for configured `directoryClasses` |
| `afterDelete` | Emits `directory.<class>.deleted` via `dispatchBus` for configured `directoryClasses` |

Mismatches throw `TenantIsolationError`. Missing required context throws `TenantContextError`.

The tenant filter is recognised by the column a key resolves to, not by the
literal `tenantId` key. Filter keys are caller spelling (`tenant_id`,
`TenantId`, `tenantId =` all resolve to the tenant column), so every hook that
reads a filter (list in object and DNF form, get, the hierarchy read scope)
finds direct tenant filters with core's `resolveWhereKey()` and validates every
one present. Keys with an explicit non-equality operator are not direct
filters; the tenant predicate is added beside them. Core then refuses a record
with two keys for one column and operator, so the predicate this interceptor
adds is never replaced. Any new code here that asks "is the tenant already
filtered?" must go through `directTenantFilterValues()`.

With a hierarchy read scope active, `beforeList` allows only its qualified model
allowlist and bounds list-family reads to its tenant IDs (plus explicit NULL
rows for catalogs). `beforeGet` retains the active-tenant predicate; neither hook
honors super-admin bypass inside the scope. Actor changes fail closed. `beforeSave`,
`beforeDelete` and `beforeQuery` reject tenant-scoped operations, including raw
query opt-ins. The exported `runTenantHierarchyReadScope` is trusted owning-package
plumbing, not an authorizer; hosts use the `smrt-users` `TenantCollection` wrappers.
It requires `enableTenancy()` and refuses nesting. See README "Authorized hierarchy
read scopes" for bootstrap, RLS composition and the direct-database boundary.


**Optional-mode reads with no context pass through UNFILTERED at the interceptor**, outside a request. That is intentional for trusted/admin call paths. Request paths (runtime REST, emitted routes, both sync apply paths, both MCP surfaces) resolve the request's tenancy in core (`src/request-tenancy.ts`, #5375) and bind it (runtime REST also refuses a caller with no tenant every custom collection action of a tenant-scoped model): core's `smrt-request-tenancy` interceptor (priority 110, before this one) holds every collection call of the request to rows without an owner (`{ <ownership field>: null }`, the configured `field`, never a literal `tenantId`) for a caller with no tenant, refuses a write by a caller with no tenant (rows without an owner included) or under a cross-tenant read grant, restricts the STI family table to the admitted types, decides every save and delete under the policy of the row's stored type and instance `_meta_type` (another policy than the class written through is refused, since this interceptor stamps and checks the owner under that class's policy) and, in an STI family with members, against the stored owner as well as the one the instance carries, and refuses a member whose policy changed after admission. A model the request did not resolve is held to the same rules under its live policy. Code that enters `withSystemContext()` inside a request acts as the system (and code that enters `withTenant()` in a request with no tenant acts in that tenant), except in a request admitted under a cross-tenant read grant, which writes no tenant-scoped row whatever context its code enters. This interceptor reads the bound policy for every member (`boundMemberTenancy`) instead of a fresh lookup, the member's `autoPopulate` included, and treats a bound member that is not `scoped` with a mode and field (a failed lookup) as an isolation error, never as unscoped.

**`enableTenancy()` installs the policy source core decides with** (`setTenantPolicySource`): `policyOf(key)` is `getTenantScopedConfig()` by qualified key, reported as absent, resolved, or failed (an ambiguous or stale selector is `failed`, never "not scoped"; a failure always carries a reason), plus the system, bypass and hierarchy probes (`hierarchyReadScopeKey` keys read validators on the active hierarchy scope) and the context runners (a refreshed context keeps its other fields). For a principal the REST host resolves (#5195) it also lends `runForPrincipal(context | null, fn)` (`runInPrincipalContext`, internal: a frozen projection of the principal on this package's storage, its read-only permissions, never the bypass flag; `null` runs with no tenant and no system context) and `generation()`, a process-wide counter (`Symbol.for('smrt:tenant-policy-generation')`) bumped by every registration, removal, `clearTenantScopedRegistry()`, enable and disable. The request tenant context hooks (`setRequestTenantContextHooks`: enter, current, run, and the super-admin bypass, which answers only while tenancy is enabled) are installed when this package is loaded, enabled or not, so a route carrying a complete principal (`api.principalContext`) enters it for a model with no tenancy and an active context of another tenant refuses the request. `disableTenancy()` removes the policy source and keeps the context hooks. Enabled tenancy without a policy source refuses every scoped request. `runTenantScopedEntryPoint()` remains for direct callers; no generated surface uses it. Tests: `src/__tests__/effective-tenancy-*.test.ts`, `src/__tests__/rest-write-tenant-gate.test.ts`, `src/__tests__/rest-request-tenant.test.ts`.

## Read-Path Coverage (#2365)

Tenant scoping is a whole-path property — every read path is interceptor-aware,
not only collection list/get:

- **Get-by-slug**: `collection.get('<slug>')` works under a tenant context. The
  interceptor resolves string filters with core's `resolveGetStringFilter()`
  instead of assuming they are ids. Any custom `beforeGet` interceptor that
  rewrites a string filter must do the same.
- **Hydration and identity**: `new Model({ id | slug }).initialize()`,
  `loadFromId()`, `loadFromSlug()`, `getSavedId()` and `getId()` run their
  filters through the `beforeGet` pipeline, so constructor hydration cannot
  read another tenant's row and `getId()` can never adopt another tenant's
  same-slug row id (which would steer a later `save()` onto the foreign row).
  Required-mode classes fail closed (`TenantContextError`) when hydrated
  outside a tenant context; `withSystemContext()` / super-admin bypass (opted-in
  classes only) remain the explicit cross-tenant paths.
- **Vector search**: `semanticSearch()` / `findSimilarToEmbedding()` restrict
  candidates to the tenant's rows BEFORE top-K ranking (the tenant predicate is
  resolved through the `beforeList` pipeline), so results are never starved by
  — and similarity ranks never leak — other tenants' content.
- **Collection memory**: `remember()`/`recall()`/`recallAll()`/`forget()` on a
  tenant-scoped collection key `_smrt_contexts.owner_id` per tenant
  (`__collection__:<tenantId>`) under an active tenant context. Isolation is
  strict: tenant-keyed memory never falls back to the shared `__collection__`
  key, and memory learned outside a tenant context is invisible inside one.
  Two edge semantics to know: under `withSuperAdminBypass()` reads of an
  opted-in class skip filtering but memory still keys to the active tenant
  (scoped tighter, not a leak), and an empty-string tenant id resolves to the shared key (an
  empty-string tenant is a misconfiguration — real tenant ids are uuids).

## Registration — Two Patterns

```typescript
// Pattern 1: Tenancy decorator
@TenantScoped({ mode: 'optional' })
class Doc extends SmrtObject { @tenantId({ nullable: true }) tenantId: string | null = null; }

// Pattern 2: Core decorator (tenancy package reads this too)
@smrt({ tenantScoped: { mode: 'optional' } })
class Doc extends SmrtObject { tenantId: string | null = null; }
```

The exported `registerTenantScopedClass()` also accepts a simple or qualified
string selector for third-party classes and test doubles. A simple selector is
bound to the one exact core constructor when that name is uniquely resolvable;
it may be registered before core. Once bound, a later same-name package peer
does not inherit its policy. If two core classes exist before the simple
selector can bind, operations fail closed until the caller registers an exact
qualified name (for example, `@package/name:Doc`). No lookup strips a namespace
to guess an owner. If core clears a bound constructor and reuses its qualified
name, unregister and register the selector again; it will not silently transfer
policy to the replacement constructor.

Modes: `'required'` (default — throws without context) or `'optional'` (passes through if no context).

## Adapters

- **Express**: `createExpressMiddleware()` — uses `enterTenantContext()` (not withTenant, because middleware returns before handlers run)
- **SvelteKit**: `createSvelteKitHandle()` — stores context in `event.locals`
- `excludePaths` (Express, SvelteKit): only `*` (any run, including `/`) and `?` (one character) are special; never regex (`adapters/match-path.ts`)
- **CLI**: `createCliContext()` — `run()`, `runWithTenant()`, `runAsSystem()`, `runAsSuperAdmin()`

## Super Admin Bypass

`withSuperAdminBypass()` keeps tenant context and lifts tenant enforcement (list/get filtering, raw-SQL policy, save/delete validation) **only for classes that opt in with `allowSuperAdminBypass: true`** (`@TenantScoped({ allowSuperAdminBypass: true })` or `@smrt({ tenantScoped: { allowSuperAdminBypass: true } })`). Every other tenant-scoped class — the flag defaults to `false` — stays scoped to the caller's tenant under bypass; unresolved config fails closed (#2973). Different from `withSystemContext()`, which removes context entirely and skips all checks. An active hierarchy read scope takes precedence: list/get remain bounded and tenant-scoped writes/raw queries reject.

## Gotchas

- **Context lost in callbacks**: `setTimeout(() => getTenantId(), 100)` → undefined. Fix: `TenantContext.bind(fn)`
- **Nested contexts override**: inner `withTenant()` overrides outer; restores on exit
- **Auto-populate only if empty**: if tenantId already set, interceptor validates (not overwrites)
- **Isolation checked at query time**: `list({ where: { tenantId: 'other' } })` throws immediately
- **Testing**: `resetTenancy()` + `setupTestTenancy()` in beforeEach; `testTenantIsolation()` helper
- **Natural keys are per tenant (smrt#2360)**: a tenant-scoped class with no explicit `conflictColumns` upserts on, and indexes, `(tenant_id, slug, context[, _meta_type])` — `save()` from tenant B with tenant A's slug is a second row, never an overwrite; within a tenant the natural key still dedups; NULL-tenant (`optional` mode, no context) rows dedup among themselves through the SDK's null-aware upsert but not through the index (NULLs are distinct), so raw SQL `ON CONFLICT (slug, context…)` on such a table no longer binds — use `WHERE NOT EXISTS`, and on PostgreSQL an advisory lock, as `ProfileTypeCollection.getOrCreateGlobalBySlug()` does. Core resolves tenant schema policy in order: explicit `@smrt`, manifest (including an omitted `tenantScoped`), exact-constructor `@TenantScoped()` reconciliation, then marked-field fallback; it never reads the standalone tenancy registry. This keeps schema and upsert behavior aligned before `enableTenancy()` runs. Rollout: deploy the code and `smrt db:migrate` together (neither version's create works against the other's index), and backfill `tenant_id` on legacy NULL-tenant rows first — a tenant-context save no longer adopts a `(NULL, slug)` row, it inserts beside it and that tenant stops seeing the legacy one (details in `packages/core/agents/schema-paths.md`).
- **Runtime-only registration is audited, and ownership keys follow the field**: a class registered with `registerTenantScopedClass()` whose manifest declares no tenancy still gets the tenant-led default key when it has a `tenantId` field (core infers OWNERSHIP from the field, never the read policy). `auditTenantScopedRegistrations()` reports per selector: `missing_tenant_field` (error — neither the model nor a registered ancestor declares the field; an STI child registered before its manifest loads inherits it from the parent, #3623), `natural_key_not_tenant_scoped` (warning — an explicit key omits the tenant column, so a second tenant's same-key save is refused with `TENANT_ISOLATION_VIOLATION`), `undeclared_tenant_scope` (info). Registration (or first use, when it precedes core) logs the error/warning findings once. Core's save guard, not the interceptor, is what stops a tenant-filtered lookup from upserting onto another tenant's row (see core `agents/schema-paths.md`).
- **Manifest/runtime mismatch fails closed (smrt#2763)**: if a cached manifest omits or sets `tenantScoped: false` while the exact runtime constructor carries `@TenantScoped()`, registration is rejected; regenerate the manifest. A rejected late manifest or conflicting promotion preserves a previously valid scoped registration. Applying `@TenantScoped()` to an already-global manifest registration that omits or disables tenancy instead marks that class unavailable to conflict-key, schema, and tenancy interceptor operations until a corrected manifest explicitly declares tenancy. This prevents a global unique key from conflicting with tenant-enforced reads or writes.

## Known exceptions to monorepo standards

- **`serializeInstance()` in `src/interceptor.ts` calls `instance.toJSON()` directly** (standards.md §7 forbids this in favor of `transformJSON()`). The interceptor must serialize arbitrary instances handed to it — including workspace stubs and plain-object test doubles whose classes may not extend `SmrtObject` and therefore have no `transformJSON()` hook. The call is duck-typed and falls back to manual key iteration when `toJSON` is absent. See the inline comment at the call site for the full rationale.

## Portable model annotations (#4765)

Model-only packages may import the original `TenantScoped`, `tenantId`, and
annotation option types from `@happyvertical/smrt-tenancy/decorators`. This public
entry reuses the same functions and registry as the root; it imports no context,
AsyncLocalStorage, query helpers or adapters. It only declares metadata. Existing
server interception, context, filtering and RLS/authorization remain required and
unchanged. Never replace these declarations with consumer-owned decorator stubs.
