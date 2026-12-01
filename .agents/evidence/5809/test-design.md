# #5809 behavior-to-test contract

Risk: high — authorization, tenant isolation, durable human-edit/reset precedence.

| Behavior | Trigger / positive | Negative / failure | Actor/context | Executor | Runtimes/dialects | Edge | Level / command |
|---|---|---|---|---|---|---|---|
| Preview exact gaps | Selected locale / fallback eligible | Human/exact excluded, invalid key/locale rejected | Authorized app/tenant admin; denied reader/wrong tenant | Scoped settings reads, no mutation | Node; SQLite, DuckDB, PGlite | malformed selection | integration / languages vitest |
| Enqueue/retry/progress | scoped eligible selection | disabled AI, unsupported locale, unauthorized scope, duplicate concurrent enqueue, cross-scope job ID | actor × app/tenant scope allow/deny | jobs transaction/durable dedup | same | feature resolver failure; queue failure | integration / languages vitest |
| Worker writeback | scoped glossary + generated pending review | placeholder mismatch, provider failure, exact human, concurrent save/reset, repeated execute | trusted worker immutable job scope | revision CAS + override in same transaction | same | mocked AI only | integration / languages vitest |
| Partial progress/review | success and failure mixed; retry failed selection | errors expose no other tenant payload; review auth via settings | app/tenant admin | scoped job lookup / settings review | same | queued job result status | integration / languages vitest |
| Fill subpanel | preview then enqueue; poll, error, review/retry | loading/disabled controls | browser admin callback API | N/A: no direct persistence | Svelte compile | callbacks reject | package typecheck/build |

New feature: base regression comparison N/A. Node-only server code; browser subpanel is callback-only. No external AI/network tests.

Drive-by: actual bound-model provenance — tenant inference binding must persist `clientConfig.model`, not a missing/default prompt model. Existing integration binding case covers the routing decision and persisted metadata in SQLite; dialect-specific mutation/CAS/storage behavior is unchanged and covered by the three-dialect scoped-write rows above. Base `07d5ea4fb571253b3c04f4ae17bf04b18388a20b` fails the new assertion (`null` vs `tenant/model`); exact-head validation repeats it after the six-line code/test fix.

Round 1 accepted UI blockers: deferred previews must not confirm a changed locale, selected-key subset or scope; out-of-order completions must retain only the newest immutable rendered snapshot and its enqueue payload. Accepted job IDs must survive a failed initial progress request, with refresh recovery before any rows exist. Real DOM regressions cover all three context changes, out-of-order results, frozen payloads, and progress failure followed by refresh without re-enqueue.
