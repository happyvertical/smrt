# #5831 APP fill persistence context

High-risk trigger: authorization and tenant isolation. Threat boundary: a trusted server constructs the scope-bound coordinator; APP authority must be checked in the caller's actual tenant context before narrowly elevating native-null job persistence. Generic job guards and external surfaces stay unchanged.

| Behavior/invariant | Reachable trigger / positive | Negative/failure | Actor / active context | Executor/transaction | Supported runtime/dialect | External edge | Level / validation |
|---|---|---|---|---|---|---|---|
| APP enqueue/progress/retry | Authorized owner fills and retries a native-null job while tenant A active | Unauthorized tenant actor denied before any elevation/persistence | Actual TenantContext A, non-system, no super-admin flag; authorizer temporary system lookup restores A | Same DB; public job dedup transaction in scoped system callback only | Node; SQLite/DuckDB/PGlite | Pending duplicate and failed retry | Integration; languages fill-context Vitest |
| Tenant persistence unchanged | Tenant A/B job ownership remains native A/B | Cross-scope IDs and malformed job identity rejected; tenant callback never elevated | Actual A/B context, tenant permissions | Same supplied DB, unchanged job guards | Same three dialects | Queue/type/method/payload mismatch | Integration; languages fill-context Vitest |
| Context confinement | Concurrent APP/A/B operations preserve original actors and scope-local glossary | Failed enqueue/progress restores original context; no provider calls | Actual concurrent async-local scopes | Native queue transactions; no schema changes | Same three dialects | Injected persistence failure and forbidden read | Integration; languages fill-context Vitest |
| Preparation stays outside elevation | Authorizer, feature checks, revisions, glossary retain request context | Only authorized APP job DB callback sees system context | Owner with active A; tenant A/B | Prepare first, native job persistence boundary only | Same three dialects | Disabled AI skips before persistence | Integration; languages fill-context Vitest |

Bug regression must fail on f3943a4e4ed9 and pass on the final committed source. No external AI, containers, dependency/schema changes or generic Job guard edits. Source behavior uses existing public withSystemContext with ALS restoration.

Parity N/A: no new UI action, REST route or MCP tool is introduced; the callback is a trusted server-only persistence boundary, excluded from request input and serialized jobs. Existing generic Job REST/MCP remain disabled.
