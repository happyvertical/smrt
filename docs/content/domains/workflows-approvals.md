---
id: workflows-approvals
title: Workflows, background jobs, webhooks and approvals
sidebar_label: Workflows & approvals
---

# Workflows, background jobs, webhooks and approvals

> **Readiness**: **`Stable`** (`smrt-jobs`, `smrt-agents`) · **`Preview`** (`smrt-workflows`, `smrt-playbooks`, `smrt-webhooks`, `smrt-harness`, `smrt-approvals`, `smrt-ingestion`, `smrt-attention`) · **`Experimental`** (`smrt-reactions`)

Run scheduled jobs, checkpointed AI workflows with schema repair, signed outbound webhooks, durable intake/approvals, and agent work orchestration on durable database queues—while keeping experimental reactions/polls explicitly badged until cross-adapter support settles.

## Problems this domain eliminates

- **Fragile async scripts**: Background tasks lose state mid-run or duplicate inbound webhook deliveries. `TaskRunner` and `ForgeProjectionRuntime` provide durable retries and idempotent `(tenantId, provider, deliveryId)` tracking.
- **Brittle AI pipelines**: Multi-step workflows in `@happyvertical/smrt-workflows` checkpoint each step on `_smrt_ai_runs`, repair malformed JSON responses within `repairRetries`, and pause cleanly on approval holds or budget stops.
- **Over-promising experimental primitives**: `smrt-reactions` carries an explicit `Experimental` badge while DuckDB support remains blocked upstream (`SDK #1452`); `smrt-approvals`, `smrt-ingestion`, and `smrt-attention` have graduated to `Preview` (`#6534`) for active app-runtime and template adoption.

## Architecture & key surfaces

### Durable background jobs & forge projections (`Stable`)

- **`@happyvertical/smrt-jobs`**: `TaskRunner`, recurring schedules, bounded exponential retries, dead-letter replay, and `ForgeDeliveryCollection` / `ForgeProjectionRuntime` idempotent webhook inbox.

### Checkpointed AI workflows & playbooks (`Preview`)

- **`@happyvertical/smrt-workflows`**: Executes ordered prompt steps through `resolvePrompt` and tracked AI clients on `_smrt_ai_runs` / `_smrt_ai_run_checkpoints`, supporting schema-repair retries, host check callbacks, pause-for-approval holds, and budget stops.
- **`@happyvertical/smrt-playbooks`**: Layered playbook registry, overrides, and plan resolution.

### Agent lifecycle & scoped work orchestration

- **`@happyvertical/smrt-agents` (`Stable`)**: Agent discovery, dispatch, scheduling, and admin Svelte shells (`AgentAdminPanel`, `AgentAdminTabs`, `AgentSettingsShell` in `@happyvertical/smrt-agents/svelte`).
- **`@happyvertical/smrt-harness` (`Preview`)**: Scoped job orchestration, headless foreman, CLI workers, validation, and publication.

### Signed outbound webhooks (`Preview`)

- **`@happyvertical/smrt-webhooks`**: `WebhookDispatcher`, `WebhookChangeFeed`, and `WebhookAdminService` deliver tenant-scoped create, update, delete, and custom events to public HTTPS endpoints with HMAC signatures and durable retries. (Calendar/schedule events live in `@happyvertical/smrt-events`, not here.)

### Approvals, intake & attention (`Preview`)

- **`@happyvertical/smrt-approvals` (`Preview`)**: `ApprovalRequest`, append-only `ApprovalEvent` ledger, and `ApprovalPolicy` quorum/expiry for single-use revision-bound gates (not a general workflow engine).
- **`@happyvertical/smrt-ingestion` (`Preview`)**: Durable intake receipts, evidence revisions, and `IngestionService` (`/server`) cursor-paged inbox (SQLite and PostgreSQL only; generated REST/CLI/MCP disabled).
- **`@happyvertical/smrt-attention` (`Preview`)**: Tenant- and recipient-scoped attention projection and Svelte components.

### Experimental participation (`Experimental`)

:::warning Experimental package in this domain

Evaluate before adopting in production:

- **`@happyvertical/smrt-reactions` (`Experimental`)**: `Reaction`, `Poll`, `PollVote`, and `ParticipationRuntime` (`/server`) — SQLite and PostgreSQL only (DuckDB and PGlite explicitly refused pending `SDK #1452`).

:::

## Package index

| Package | Status | Role |
| --- | --- | --- |
| [`@happyvertical/smrt-jobs`](../packages/jobs.md) | `Stable` | Durable queues, schedules, dead-letter replay, forge delivery inbox |
| [`@happyvertical/smrt-agents`](../packages/agents.md) | `Stable` | Agent lifecycle, discovery, dispatch, admin UI |
| [`@happyvertical/smrt-workflows`](../packages/workflows.md) | `Preview` | Checkpointed prompt pipelines with repair, approvals, and budgets |
| [`@happyvertical/smrt-playbooks`](../packages/playbooks.md) | `Preview` | Layered playbook registry and plan resolution |
| [`@happyvertical/smrt-webhooks`](../packages/webhooks.md) | `Preview` | Signed outbound HTTPS webhooks with job-backed retries |
| [`@happyvertical/smrt-harness`](../packages/harness.md) | `Preview` | Scoped job orchestration, headless foreman, CLI workers |
| [`@happyvertical/smrt-approvals`](../packages/approvals.md) | `Preview` | Revision-bound, single-use approval gates and append-only ledger |
| [`@happyvertical/smrt-ingestion`](../packages/ingestion.md) | `Preview` | Durable intake, evidence revisions, stage recovery |
| [`@happyvertical/smrt-attention`](../packages/attention.md) | `Preview` | Tenant- and recipient-scoped attention projection |
| [`@happyvertical/smrt-reactions`](../packages/reactions.md) | `Experimental` | Guarded reactions and polls (SQLite/PostgreSQL only) |
