# Application permissions

`LocalApplicationRuntime.hasApplicationPermission(sessionId, permission)` and
`SmrtSvelteKitRuntime.hasApplicationPermission(sessionId, permission)` are the
server boundary for installation-wide settings. Tenant permissions alone do not
authorize application-wide changes. Never derive this authority from request
payloads, selected tenants, or a system owner/admin role in an ordinary tenant.

Local authorization restores the persisted session, checks its active user
against the private installation identity, and requires that identity's exact
active membership in the canonical system owner role. It resolves the permission
through the users public resolver in that membership's actual tenant (including
configured or adopted owner tenants), intersected with the stored session ceiling.
The selected tenant does not change this installation authority.

Hosted profiles deny by default. Applications may configure the trusted server
`applicationPermissionAuthorizer(session, permission)` option. The callback sees
a validated session and runs only when its stored permission ceiling permits the
requested slug. It must explicitly return `true`. It defines application policy;
ordinary tenant roles do not become application authority automatically.

## Behavior-to-test matrix (#5817)

All rows use public collection/service executors on the runtime database; reads
restore session activity but do not mutate settings. Rollback/atomic settings
writes are N/A: this API only answers authorization. External provider calls are
N/A: the hosted authorizer is trusted injected server policy. SQLite executes the
shared authorization composition for local and hosted profile tests; SQL dialect
behavior is delegated unchanged to the users public APIs.

| Behavior / reachable trigger | Positive | Negative / actor-context | Level / command |
| --- | --- | --- | --- |
| Local application permission check | Exact installation owner; default, configured and adopted owner tenant | Ordinary tenant owner and admin, forged app scope, unknown permission/session | Integration: local-runtime.test.ts |
| Live owner graph | Active exact canonical owner membership | Revoked membership, changed role | Integration: local-runtime.test.ts |
| Session validation and ceiling | Valid owner session including tenantless session | Expired, empty ceiling, malformed ceiling | Integration: local-runtime.test.ts |
| Hosted explicit policy | Trusted true callback on validated session, both hosted profiles | Default deny; expired/unknown session; empty/malformed ceiling; policy false | Integration: sveltekit.test.ts |
| Adapter delegation | Local SvelteKit runtime returns local owner grant | Local deny cases execute underlying boundary above | Integration: sveltekit.test.ts |

Commands: `pnpm --filter @happyvertical/smrt-app-runtime exec vitest run
src/local-runtime.test.ts src/sveltekit.test.ts -t 'installation authority|hosted
application authority'`; package `build` and `typecheck`. New API regression
against base is structurally unavailable (the method does not exist); tests
exercise the authority matrix on real persisted sessions and membership records.
