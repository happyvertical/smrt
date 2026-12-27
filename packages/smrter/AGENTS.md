# @happyvertical/smrter

Periodic introspection, viewer-scoped daily logs, curated evidence harvesting, Training Studio v1 dataset export, and governed model tuning for the smrt framework (#6559, #6562, #6563, #6564).

## Boundaries and DAG

- Leaf orchestration package above `@happyvertical/smrt-core`, `@happyvertical/smrt-facts`, `@happyvertical/smrt-personas`, `@happyvertical/smrt-projects`, `@happyvertical/smrt-attention`, `@happyvertical/smrt-prompts`, `@happyvertical/smrt-tenancy`, and `@happyvertical/smrt-users` (`./permission-registry`).
- Online chat and context assembly in `@happyvertical/smrt-projects` (`ProjectWorkingContextService`) never depends on `@happyvertical/smrter`.
- The package root (`.`) imports `./__smrt-register__.js` first, registers `smrter.*` permission definitions, and stays free of `node:*` built-ins, `.svelte` modules, and provider SDKs (`pnpm check:node-roots`).
- Server orchestration lives under `./server` (`DailyLogService`, `TriageService`, `QuickCheckService`, `EvidenceEngine`, `TrainingStudioExporter`); Svelte 5 presentation lives under `./svelte` (`SmrterDailyLogView`).

## Models

- **SmrterWatermark** (`smrter_watermarks`, `@TenantScoped({ mode: 'optional' })`, `api: false, mcp: false, cli: false`): monotonic per-source cursor (`runs`, `usage`, `outcomes`, `questions`, `jobs`, `feedback`), Quick Check receipts, and permanent evidence tombstones keyed by `(tenant_id, scope_key, source_name)`.
- **SmrterDailyLog** (`smrter_daily_logs`, `@TenantScoped({ mode: 'optional' })`, `api: false, mcp: false, cli: false`): daily introspection window keyed by `(tenant_id, project_id, window_key)`. Stores `ScopedReference[]` pointers, `questionIds`, aggregate run/usage/outcome/triage/evidence counts, and `retrievalGaps` — never raw cross-principal prose.
- **SmrterTriageItem** (`smrter_triage_items`, `@TenantScoped({ mode: 'optional' })`, `api: false, mcp: false, cli: false`): fingerprinted 4-rung triage bucket (`bug`, `instruction`, `tier-drift`, `model-gap`) keyed by `(tenant_id, fingerprint)` with bounded `ScopedReference` evidence, signal ID dedup window, and `dismissed` / `snoozed` tombstones.
- **SmrterCuratedCase** (`smrter_curated_cases`, `@TenantScoped({ mode: 'optional' })`, `sensitive: true, api: false, mcp: false, cli: false`): curated `(prompt, chosenOutput, rejectedOutput?)` and held-out regression evidence with `@field({ sensitive: true })` payloads (omitted from `_smrt_changes` and `toPublicJSON()`), permanent `sourceGroup -> split` locking, and Studio v1 review/redaction provenance.
- **SmrterDatasetRevision** (`smrter_dataset_revisions`, `@TenantScoped({ mode: 'optional' })`, `api: false, mcp: false, cli: false`): published Training Studio v1 dataset revision metadata (`full` or `training-only`), inner/outer canonical SHA-256 digests, split counts, and `needsCleanRebuild` invalidation state.

## Permissions and Invariants

- **Distinct permission gates**: `smrter.evidence.review`, `smrter.evidence.export`, and `smrter.tracks.manage` are registered via `registerPermissionDefinitions`. Review authority never implies export authority.
- **Zero model calls on green windows**: `DailyLogService.runDailyIntrospectionPass()` makes 0 LLM and 0 embedding calls whenever a window is green. Optional anomaly narrative summaries use `createTrackedAiClient` with `smrterDailyLogNarrativePrompt` (`smrter.dailyLog.narrative`).
- **Zero-PII `smrt-internals` boundary**: When `tenantId` is `null`, `TriageService` constructs an allow-listed `StructuralEnvelope` before any model or filing boundary, stripping tenant/user/persona/source IDs, custom prompt keys, and free-text exception messages.
- **Unprivileged Rung-2 proposals & side-effect-free Quick Checks**: Rung-2 instruction triage runs under a principal lacking `personas.activate-directive`, export, training, and promotion permissions. `QuickCheckService` writes `_smrt_ai_evaluations` once per `(tenantId, questionId)` receipt without mutating `Fact`, `ProjectDecision`, `DirectiveProposal`, or routing records.
- **Audited transcript harvesting & Studio v1 parity**: `EvidenceEngine` reads transcripts exclusively via audited `listAiTranscripts`, rejects `selfDecision: true`, unverified outputs, raw PII/secrets, undeclared `[REDACTED:<kind>]` markers, and cross-split near-duplicates (exact, `8..40`-char `<= 1` edit, and `>= 4`-word Dice `>= 0.8`), locks `sourceGroup -> split` permanently across all tracks and tombstones, and marks containing `SmrterDatasetRevision`s `needsCleanRebuild = true` on `tombstoneSource()`. `TrainingStudioExporter` emits byte-for-byte compatible sorted-key compact UTF-8 Studio v1 bundles (`full` and `training-only` with zero `'test'` cases).
- **Live viewer authorization**: `DailyLogService`, `EvidenceEngine.reviewCase()`, and `TrainingStudioExporter` evaluate live viewer access to contributing sources via `resolveScopedReferencesForViewer()`.

## Validation

```bash
pnpm --filter @happyvertical/smrter test
pnpm --filter @happyvertical/smrter typecheck
pnpm --filter @happyvertical/smrter build
pnpm --filter @happyvertical/smrter verify:pack
```
