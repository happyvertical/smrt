---
id: ai-inference
title: AI calls, prompts, inference, telemetry and learning
sidebar_label: AI & inference
---

# AI calls, prompts, inference, telemetry and learning

> **Readiness**: **`Stable`** (`smrt-core`, `smrt-prompts`, `smrt-cli`) · **`Preview`** (`smrt-inference`, `smrt-personas`, `smrt-fields`) · **`Experimental`** (`smrter`) · **`Roadmap / External`** (`smrt-training-studio` external GPU workshop)

Every AI call in smrt writes to your application database—recording cost, latency, prompt version, fallback path, and human evaluation labels—so you can route across providers safely, compare prompt changes on real traffic, and govern instruction updates without losing control.

## Problems this domain eliminates

- **Blind AI spend**: Vendor dashboards do not link token spend to your tenant, object, or prompt version. smrt records every tracked call in `_smrt_ai_usage`.
- **Fragile hardcoded model IDs**: Callers request a quality tier (`cheap`, `good`, `great`, `best`, or `auto`), and `@happyvertical/smrt-inference` walks ordered alias fallback chains with classified failure recovery.
- **Unmeasured prompt edits**: `definePrompt()` and `resolvePrompt()` layer overrides in `_smrt_prompt_overrides`, while `recordAiEvaluation()` and `smrt ai:compare` contrast versions against labelled runs.
- **Silent self-modification**: `@happyvertical/smrt-personas` turns `Feedback` signals into pending `DirectiveProposal` rows that wait in `DirectiveReviewQueue` for human approval.

## Architecture & key surfaces

### Call telemetry, multi-call runs & evaluations (`Stable`)

- **Per-call usage ledger (`_smrt_ai_usage`)**: Captures tokens, estimated cost, duration, `prompt_key`, `template_hash`, `tier_requested`, `tier_resolved`, `substitutions`, `tenant_id`, `run_id`, and `entry_call_id`.
- **Multi-call run lifecycle (`_smrt_ai_runs`, `_smrt_ai_run_events`, `_smrt_ai_run_checkpoints`, `_smrt_ai_run_ids`)**: Groups chat turns, workflows, and fusions into a resumable run with step checkpoints and budget reservations.
- **Opt-in transcripts & labels (`_smrt_ai_transcripts`, `_smrt_ai_evaluations`)**: Redacted, tenant-scoped transcripts with audited reads, paired with `recordAiEvaluation()` (`human`, `app`, or `grader:<name>@<version>`).
- **CLI observability (`@happyvertical/smrt-cli`)**: `smrt ai:usage`, `smrt ai:compare`, `smrt ai:transcript <callId>`, `smrt prompts:history <key>`, and `smrt doctor --ai [--probe]`.

### Layered prompts & tenant overrides (`Stable`)

- **`@happyvertical/smrt-prompts`**: Declare typed prompts with `definePrompt()`. At runtime, `resolvePrompt()` merges code defaults, config overrides, app-level overrides, and tenant-scoped overrides (`_smrt_prompt_overrides`).
- **Svelte 5 UI (`@happyvertical/smrt-prompts/svelte`)**: `PromptSettingsPanel` for editing allowed prompt fields and `PromptArenaPanel` for side-by-side A/B prompt comparison inside tracked runs.

### Inference routing, tier fallbacks, fusions & spend gates (`Preview`)

- **`@happyvertical/smrt-inference`**: Maps quality tiers (`INFERENCE_TIERS` + `AUTO_TIER`) onto ordered `{ provider, model }` or `{ preset, model }` candidate chains. `classifyInferenceFailure()` classifies errors (`quota`, `credential`, `missing-model`, `transient`, `refusal`, `missing-capability`) to retry once, advance candidates, or step down tiers when permitted.
- **Fusions**: `defineFusion()` and `runFusion()` track `single`, `pair`, and `handoff` pipelines as a single `_smrt_ai_runs` entry.
- **Hosted spend gate (`@happyvertical/smrt-inference/gate`)**: Fail-closed check enforcing the kill switch (`smrt inference:hosted disable`), tenant presence, subscription entitlement (`@happyvertical/smrt-subscriptions`), and fresh `_smrt_ai_usage` spend caps.
- **UI & local engines**: `InferenceSettingsPanel`, `InferenceUsageTable`, `InferencePromptHistory.svelte`, CLI engines (`claude-code`, `codex`), `createAppleFoundationModelsProvider()` (`./local-apple`), and `createChatGPTModel` (`@happyvertical/smrt-inference/server`).

### Governed instruction & field learning (`Preview`)

- **Evaluation-guided iteration**: `_smrt_ai_usage`, `_smrt_ai_evaluations`, and `_smrt_ai_transcripts` feed `smrt ai:compare` and `PromptArenaPanel` so teams inspect failing transcripts before promoting prompt or binding changes.
- **Persona reflection (`@happyvertical/smrt-personas`)**: `ReflectionRunner` synthesizes `Feedback` signals into pending `DirectiveProposal` rows reviewed by a person in `DirectiveReviewQueue`.
- **Field usage (`@happyvertical/smrt-fields`)**: `FieldUsageCounter` tracks tenant-scoped field activity (`YYYY-MM-DD` buckets).

### Periodic introspection, 4-rung triage, dataset export & multi-track canaries (`Experimental`)

- **Zero-token-when-green daily logs (`@happyvertical/smrter`)**: `DailyLogService` advances monotonic `SmrterWatermark` cursors across runs, usage, outcomes, questions, jobs, and feedback with **0 LLM and 0 embedding calls** when a window is green. Anomalous windows can generate one tracked narrative summary, rendered with live viewer permission scoping in `SmrterDailyLogView` (`@happyvertical/smrter/svelte`).
- **4-rung triage ladder**: `TriageService` buckets recurring anomalies cheapest-fix-first (`bug` → `instruction` → `tier-drift` → `model-gap`), redacting platform-level `smrt-internals` through a zero-PII `StructuralEnvelope`, drafting unprivileged Rung-2 proposals, and recording side-effect-free `QuickCheckService` evaluation receipts.
- **Audited evidence & Training Studio v1 export**: `EvidenceEngine` reads transcripts exclusively through audited core readers, rejects raw PII/secrets and cross-split near-duplicates, locks `sourceGroup -> split` permanently across tracks and tombstones, and exports deterministic Training Studio v1 UTF-8 bundles (`full` or `training-only`) via `TrainingStudioExporter`.
- **Artifact-gated multi-track promotion & canary rollback**: `ArtifactVerifier`, `LearningTrackService`, and `CanaryMonitor` enforce separate RBAC permissions (`smrter.evidence.review`, `smrter.evidence.export`, `smrter.tracks.manage`), held-out evaluation gates (`pairedRegressions === 0`, `permissionViolations === 0`), separate `generation` and `decision` track bindings, and canary watch alerts (`autoRollback: false` by default, or atomic single-track revert when `autoRollback: true`) via `smrt smrter logs | triage | dataset | tracks`.

## Verified CLI workflow

```bash
# Inspect AI spend and degradation grouped by prompt key
smrt ai:usage --by prompt --runs

# Compare two prompt template hashes using recorded evaluations
smrt prompts:history invoice.summary
smrt ai:compare hash:a1b2c3 hash:d4e5f6 --transcripts 5

# Verify configured inference bindings offline, or probe live
smrt doctor --ai

# Inspect daily introspection windows, 4-rung triage, datasets, and learning tracks
smrt smrter logs --tenant acme --project support-ops --limit 5
smrt smrter triage --tenant acme --project support-ops --status open
```

## Boundaries, caveats & roadmap

:::warning Boundary between `@happyvertical/smrter` (`Experimental`) and external GPU training

- **In-repository orchestration (`@happyvertical/smrter`, `Experimental`)**: Daily introspection, 4-rung triage, audited evidence curation, deterministic Training Studio v1 dataset export, artifact verification, and canary-guarded multi-track promotion/rollback ship in `happyvertical/smrt` today.
- **External GPU tuning workshop**: Actual GPU weight and LoRA adapter training runs externally in the companion `happyvertical/smrt-training-studio` repository consuming `smrter`'s Training Studio v1 bundles.

:::

:::note Local ChatGPT connection preview

`createChatGPTModel` and `createChatGPTPlanConnection` (`@happyvertical/smrt-inference/server`) are supported strictly as a **preview for local OSS apps** (such as `smrt-app-shell` on a developer machine)—never as a production server default or multi-tenant fallback.

:::

## Package index

| Package | Status | Role |
| --- | --- | --- |
| [`@happyvertical/smrt-core`](../packages/core.md) | `Stable` | `_smrt_ai_*` ledgers, runs, checkpoints, `recordAiEvaluation()` |
| [`@happyvertical/smrt-prompts`](../packages/prompts.md) | `Stable` | `definePrompt()`, `resolvePrompt()`, `PromptSettingsPanel`, `PromptArenaPanel` |
| [`@happyvertical/smrt-cli`](../packages/cli.md) | `Stable` | `ai:usage`, `ai:compare`, `ai:transcript`, `prompts:history`, `doctor --ai`, `smrter` |
| [`@happyvertical/smrt-inference`](../packages/inference.md) | `Preview` | Tier chains, 6-class recovery, fusions, `./gate`, `./local-apple`, settings UI |
| [`@happyvertical/smrt-personas`](../packages/personas.md) | `Preview` | `Feedback`, `DirectiveProposal`, `DirectiveReviewQueue`, `ReflectionRunner` |
| [`@happyvertical/smrt-fields`](../packages/fields.md) | `Preview` | `FieldUsageCounter` tenant usage tracking |
| [`@happyvertical/smrter`](../packages/smrter.md) | `Experimental` | `DailyLogService`, `SmrterDailyLogView`, 4-rung `TriageService`, `EvidenceEngine`, `TrainingStudioExporter`, `ArtifactVerifier`, `LearningTrackService`, `CanaryMonitor` |

## Next steps

- Read [AI runs, calls and trajectories](../ai-runs.md).
- Read [Inference tiers, bindings and usage](../inference.md) and [Inference settings](../inference-settings.md).
