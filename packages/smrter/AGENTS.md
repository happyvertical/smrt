# @happyvertical/smrter

Periodic introspection, viewer-scoped daily logs, and governed model tuning for the smrt framework (#6559, #6562, #6563).

## Boundaries and DAG

- Leaf orchestration package above `@happyvertical/smrt-core`, `@happyvertical/smrt-facts`, `@happyvertical/smrt-personas`, `@happyvertical/smrt-projects`, `@happyvertical/smrt-attention`, `@happyvertical/smrt-prompts`, and `@happyvertical/smrt-tenancy`.
- Online chat and context assembly in `@happyvertical/smrt-projects` (`ProjectWorkingContextService`) never depends on `@happyvertical/smrter`.
- The package root (`.`) imports `./__smrt-register__.js` first and stays free of `node:*` built-ins, `.svelte` modules, and provider SDKs (`pnpm check:node-roots`).
- Server orchestration lives under `./server` (`DailyLogService`, `TriageService`, `QuickCheckService`); Svelte 5 presentation lives under `./svelte` (`SmrterDailyLogView`).

## Models

- **SmrterWatermark** (`smrter_watermarks`, `@TenantScoped({ mode: 'optional' })`, `api: false, mcp: false, cli: false`): monotonic per-source cursor (`runs`, `usage`, `outcomes`, `questions`, `jobs`, `feedback`) and durable Quick Check receipts keyed by `(tenant_id, scope_key, source_name)`. Supports tenant-scoped project ops and `tenantId: null` structural mode.
- **SmrterDailyLog** (`smrter_daily_logs`, `@TenantScoped({ mode: 'optional' })`, `api: false, mcp: false, cli: false`): daily introspection window keyed by `(tenant_id, project_id, window_key)`. Stores `ScopedReference[]` pointers, `questionIds`, aggregate run/usage/outcome/triage counts, and `retrievalGaps` — never raw cross-principal prose.
- **SmrterTriageItem** (`smrter_triage_items`, `@TenantScoped({ mode: 'optional' })`, `api: false, mcp: false, cli: false`): fingerprinted 4-rung triage bucket (`bug`, `instruction`, `tier-drift`, `model-gap`) keyed by `(tenant_id, fingerprint)` with bounded `ScopedReference` evidence, signal ID dedup window, and `dismissed` / `snoozed` tombstones.

## Invariants

- **Zero model calls on green windows**: `DailyLogService.runDailyIntrospectionPass()` makes 0 LLM and 0 embedding calls whenever a window is green. Optional anomaly narrative summaries use `createTrackedAiClient` with `smrterDailyLogNarrativePrompt` (`smrter.dailyLog.narrative`).
- **Zero-PII `smrt-internals` boundary**: When `tenantId` is `null`, `TriageService` constructs an allow-listed `StructuralEnvelope` before any model or filing boundary, stripping tenant/user/persona/source IDs, custom prompt keys, and free-text exception messages.
- **Unprivileged Rung-2 proposals & side-effect-free Quick Checks**: Rung-2 instruction triage runs under a principal lacking `personas.activate-directive`, export, training, and promotion permissions. `QuickCheckService` writes `_smrt_ai_evaluations` once per `(tenantId, questionId)` receipt without mutating `Fact`, `ProjectDecision`, `DirectiveProposal`, or routing records.
- **Live viewer authorization**: `DailyLogService.renderDailyLogForViewer()` resolves every `ScopedReference` via `resolveScopedReferencesForViewer()` and checks live read/answer authority for each `ProjectQuestion`, embedding `ProjectQuestionCard` only when inline answering is permitted and projecting a read-only `DurableAttentionItem` link-out otherwise.

## Validation

```bash
pnpm --filter @happyvertical/smrter test
pnpm --filter @happyvertical/smrter typecheck
pnpm --filter @happyvertical/smrter build
pnpm --filter @happyvertical/smrter verify:pack
```
