# #5856 shipped translation queue dispatch

HIGH: ordinary deployed queue availability. Active-Ship Resolve, local-only worker; outer caller owns epic7319078681 round3 review/publication. Base e10eac2448be1fcff65a172e243ff39ca8c7ba20.

| Invariant | Positive/trigger | Negative | Actor/context | Executor/runtime/dialect | Evidence |
|---|---|---|---|---|---|
| Shipped defaults select language jobs | Real initializeDeployedApplicationRuntime.createTaskWorker without queue override claims APP and tenant enqueued language jobs, dispatches registered public task and writes correct scoped results | Unrelated custom queue remains pending; no wildcard selection | Authorized producer, native null/tenantA/tenantB ownership | Actual TaskRunner/SQL through deployed API; PGlite PostgreSQL readiness; Node26; mocked AI only | New translation-worker.test.ts and owning runtime default-list test; base production comparison |
| Custom queues remain explicit | Existing default+agents retained; explicit reports list exactly reports | Explicit queues exclude languages | Owning runtime caller | Same owning TaskRunner | deployed-runtime.test.ts; no queue-selection mocks in dispatch proof |
| Public task registration | Template consumes languages manifest; manifest points task to /jobs; public jobs export registers actual task | No private registry replacement | Shipped generated composition | Actual ObjectRegistry and produced manifest | Runtime dispatch + registration assertions |

No UI/API/MCP operation changes, database schema, dependency or lock edits. No containers/external AI. Complete receipts and source hashes outside code under /tmp/smrt-5856-5857-evidence.
