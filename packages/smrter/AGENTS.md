# @happyvertical/smrter

Periodic introspection, viewer-scoped daily logs, curated evidence harvesting, Training Studio v1 dataset export, and governed multi-track model tuning for the smrt framework (#6559, #6562, #6563, #6564, #6565).

## Boundaries and DAG

- Leaf orchestration package above `@happyvertical/smrt-core`, `@happyvertical/smrt-facts`, `@happyvertical/smrt-personas`, `@happyvertical/smrt-projects`, `@happyvertical/smrt-attention`, `@happyvertical/smrt-prompts`, `@happyvertical/smrt-tenancy`, and `@happyvertical/smrt-users` (`./permission-registry`).
- Online chat and context assembly in `@happyvertical/smrt-projects` (`ProjectWorkingContextService`) and track-aware routing in `@happyvertical/smrt-inference` (`createTrackInferenceResolver`) never depend on `@happyvertical/smrter`.
- The package root (`.`) imports `./__smrt-register__.js` first, registers `smrter.*` permission definitions, and stays free of `node:*` built-ins, `.svelte` modules, and provider SDKs (`pnpm check:node-roots`).
- Server orchestration lives under `./server` (`DailyLogService`, `TriageService`, `QuickCheckService`, `EvidenceEngine`, `TrainingStudioExporter`, `ArtifactVerifier`, `LearningTrackService`, `CanaryMonitor`); Svelte 5 presentation lives under `./svelte` (`SmrterDailyLogView`).

## Models

- **SmrterWatermark** (`smrter_watermarks`, `@TenantScoped({ mode: 'optional' })`, `api: false, mcp: false, cli: false`): monotonic per-source cursor (`runs`, `usage`, `outcomes`, `questions`, `jobs`, `feedback`), Quick Check receipts, and permanent evidence tombstones keyed by `(tenant_id, scope_key, source_name)`.
- **SmrterDailyLog** (`smrter_daily_logs`, `@TenantScoped({ mode: 'optional' })`, `api: false, mcp: false, cli: false`): daily introspection window keyed by `(tenant_id, project_id, window_key)`. Stores `ScopedReference[]` pointers, `questionIds`, aggregate run/usage/outcome/triage/evidence counts, canary alerts, and `retrievalGaps` — never raw cross-principal prose.
- **SmrterTriageItem** (`smrter_triage_items`, `@TenantScoped({ mode: 'optional' })`, `api: false, mcp: false, cli: false`): fingerprinted 4-rung triage bucket (`bug`, `instruction`, `tier-drift`, `model-gap`) keyed by `(tenant_id, fingerprint)` with bounded `ScopedReference` evidence, signal ID dedup window, and `dismissed` / `snoozed` tombstones.
- **SmrterCuratedCase** (`smrter_curated_cases`, `@TenantScoped({ mode: 'optional' })`, `sensitive: true, api: false, mcp: false, cli: false`): curated `(prompt, chosenOutput, rejectedOutput?)` and held-out regression evidence with `@field({ sensitive: true })` payloads (omitted from `_smrt_changes` and `toPublicJSON()`), permanent `sourceGroup -> split` locking, and Studio v1 review/redaction provenance.
- **SmrterDatasetRevision** (`smrter_dataset_revisions`, `@TenantScoped({ mode: 'optional' })`, `api: false, mcp: false, cli: false`): published Training Studio v1 dataset revision metadata (`full` or `training-only`), inner/outer canonical SHA-256 digests, split counts, and `needsCleanRebuild` invalidation state.
- **LearningTrack** (`smrter_learning_tracks`, `@TenantScoped({ mode: 'optional' })`, `api: false, mcp: false, cli: false`): `1 project : N tracks` learning track binding (`prompt-only`, `sft-lora`, `dpo-lora`, `decision-probe`) separating `generation` and `decision` routes, explicit selector predicates, Studio v1 candidate and held-out evaluation evidence, `previousTargetJson` rollback snapshots, `needsCleanRebuild` invalidation, and canary watch thresholds.

## Permissions and Invariants

- **Distinct permission gates**: `smrter.evidence.review`, `smrter.evidence.export`, and `smrter.tracks.manage` are registered via `registerPermissionDefinitions`. Review authority never implies export authority, and neither implies track promotion/rollback authority.
- **Zero model calls on green windows**: `DailyLogService.runDailyIntrospectionPass()` makes 0 LLM and 0 embedding calls whenever a window is green. Optional anomaly narrative summaries use `createTrackedAiClient` with `smrterDailyLogNarrativePrompt` (`smrter.dailyLog.narrative`).
- **Zero-PII `smrt-internals` boundary**: When `tenantId` is `null`, `TriageService` constructs an allow-listed `StructuralEnvelope` before any model or filing boundary, stripping tenant/user/persona/source IDs, custom prompt keys, and free-text exception messages.
- **Unprivileged Rung-2 proposals & side-effect-free Quick Checks**: Rung-2 instruction triage runs under a principal lacking `personas.activate-directive`, export, training, and promotion permissions. `QuickCheckService` writes `_smrt_ai_evaluations` once per `(tenantId, questionId)` receipt without mutating `Fact`, `ProjectDecision`, `DirectiveProposal`, or routing records.
- **Audited transcript harvesting & Studio v1 parity**: `EvidenceEngine` reads transcripts exclusively via audited `listAiTranscripts`, rejects `selfDecision: true`, unverified outputs, raw PII/secrets, undeclared `[REDACTED:<kind>]` markers, and cross-split near-duplicates (exact, `8..40`-char `<= 1` edit, and `>= 4`-word Dice `>= 0.8`), locks `sourceGroup -> split` permanently across all tracks and tombstones, and marks containing `SmrterDatasetRevision`s and descendant `LearningTrack`s `needsCleanRebuild = true` on `tombstoneSource()`. `TrainingStudioExporter` emits byte-for-byte compatible sorted-key compact UTF-8 Studio v1 bundles (`full` and `training-only` with zero `'test'` cases).
- **Artifact-gated multi-track promotion & canary rollback**: `ArtifactVerifier` validates Training Studio `ModelCandidate` v1 (`<= 64 KiB`, safetensors `<= 4 MiB` + optional byte SHA-256 check, immutable commit `model.revision`, `completedStep > resumedFromStep`), requires a separate completed held-out evaluation report (`netWins >= minNetWins`, `pairedRegressions === 0`, `permissionViolations === 0`) plus `smrter.tracks.manage` approval, forbids stacked LoRA adapters, and requires bare-base held-out evaluation evidence on `baseDigest` or `schemaFingerprint` drift. `LearningTrackService` supplies both a structural `TrackBindingLookup` for `@happyvertical/smrt-inference` and a `DecisionTrackResolver` for `@happyvertical/smrt-core`. `CanaryMonitor` compares tag cohorts via `compareAiPromptRuns` and either opens one idempotent urgent rollback `ProjectQuestion` + Daily Log alert (`autoRollback: false`) or executes a revision-guarded atomic revert of only the breaching track (`autoRollback: true`).
- **Live viewer authorization**: `DailyLogService`, `EvidenceEngine.reviewCase()`, and `TrainingStudioExporter` evaluate live viewer access to contributing sources via `resolveScopedReferencesForViewer()`.

## Validation

```bash
pnpm --filter @happyvertical/smrter test
pnpm --filter @happyvertical/smrter typecheck
pnpm --filter @happyvertical/smrter build
pnpm --filter @happyvertical/smrter verify:pack
```
