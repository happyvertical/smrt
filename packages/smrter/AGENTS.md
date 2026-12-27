# @happyvertical/smrter

Periodic introspection, viewer-scoped daily logs, and governed model tuning for the smrt framework (#6559, #6562).

## Boundaries and DAG

- Leaf orchestration package above `@happyvertical/smrt-core`, `@happyvertical/smrt-facts`, `@happyvertical/smrt-projects`, `@happyvertical/smrt-attention`, `@happyvertical/smrt-prompts`, and `@happyvertical/smrt-tenancy`.
- Online chat and context assembly in `@happyvertical/smrt-projects` (`ProjectWorkingContextService`) never depends on `@happyvertical/smrter`.
- The package root (`.`) imports `./__smrt-register__.js` first and stays free of `node:*` built-ins, `.svelte` modules, and provider SDKs (`pnpm check:node-roots`).
- Server orchestration lives under `./server` (`DailyLogService`); Svelte 5 presentation lives under `./svelte` (`SmrterDailyLogView`).

## Models

- **SmrterWatermark** (`smrter_watermarks`, `@TenantScoped({ mode: 'optional' })`, `api: false, mcp: false, cli: false`): monotonic per-source cursor (`runs`, `usage`, `outcomes`, `questions`, `jobs`, `feedback`) keyed by `(tenant_id, scope_key, source_name)`. Supports tenant-scoped project ops and `tenantId: null` structural mode.
- **SmrterDailyLog** (`smrter_daily_logs`, `@TenantScoped({ mode: 'optional' })`, `api: false, mcp: false, cli: false`): daily introspection window keyed by `(tenant_id, project_id, window_key)`. Stores `ScopedReference[]` pointers, `questionIds`, aggregate run/usage/outcome counts, and `retrievalGaps` — never raw cross-principal prose.

## Invariants

- **Zero model calls on green windows**: `DailyLogService.runDailyIntrospectionPass()` makes 0 LLM and 0 embedding calls whenever a window is green. Optional anomaly narrative summaries use `createTrackedAiClient` with `smrterDailyLogNarrativePrompt` (`smrter.dailyLog.narrative`).
- **Live viewer authorization**: `DailyLogService.renderDailyLogForViewer()` resolves every `ScopedReference` via `resolveScopedReferencesForViewer()` and checks live read/answer authority for each `ProjectQuestion`, embedding `ProjectQuestionCard` only when inline answering is permitted and projecting a read-only `DurableAttentionItem` link-out otherwise.

## Validation

```bash
pnpm --filter @happyvertical/smrter test
pnpm --filter @happyvertical/smrter typecheck
pnpm --filter @happyvertical/smrter build
pnpm --filter @happyvertical/smrter verify:pack
```
