# Local tenant context (#6658)

Tenancy owns the tenant and actor context and the collection interceptor. Core
owns async context, collection registration and database executors. The local
profile host verifies the persisted dataset, tenant and active signed-in user before
entering a trusted operation. Host authorization and transactions still belong
to their existing owners. This change introduces no persisted state or alternate
writer.

## Test design

| Invariant | Allow | Deny | Boundary |
| --- | --- | --- | --- |
| Browser profile authority | Enabled tenancy admits the pinned actor and tenant across an await | Reject overlapping entry, malformed identity, a changed dataset, actor or tenant, and entry before tenancy is enabled | Local context runner and real browser package import |
| Context cleanup | A failed operation releases the active slot for the same identity | An escaped continuation cannot pick up a different identity or stored permissions | Local context runner; no database state |
| No browser elevation | Collections retain their tenant predicate | System, bypass, request context, tenant/global, and out-of-tenant hierarchy modes reject before callbacks | Public package APIs and interceptor |
| Local catalog | Bounded list reads for selected collections within the current tenant | Foreign/global predicates, writes, raw queries and nested/overlapping read scopes reject | Existing hierarchy guard and SQL predicate |
| Node compatibility | Independent async chains retain their actor and existing elevated context | A concurrent chain without elevation observes its own tenant and cannot see bypass state | Existing Node tenancy tests and context regressions |

Verify the package build, typecheck, Node test suite and browser evaluation
against the built public root with `pnpm --filter @happyvertical/smrt-tenancy test:browser`. Browser tests use the core browser export with
no Node polyfills. SQLite executor affinity and recovery are tested by the local
profile host. The browser test does not qualify physical devices.
