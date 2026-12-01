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
