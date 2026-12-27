---
id: index
title: Start & overview
sidebar_label: Overview
sidebar_position: 1
slug: /overview
---

# smrt overview

smrt is an agentic TypeScript framework built so people, your in-app assistant, and external AI agents can work on the same software safely. You define each domain object once as a class extending `SmrtObject` with `@smrt()`, and smrt derives database migrations, allowlist-scoped REST routes, CLI commands, server MCP tools, browser WebMCP tools, and Svelte forms under one set of permissions.

## Why smrt exists

- **Agent permissions without guesswork**: External agents and in-app assistants run as authenticated human or bot principals inside `@happyvertical/smrt-users` (`Stable`) and `@happyvertical/smrt-tenancy` (`Stable`), checked per tool scope and optionally gated by `@happyvertical/smrt-approvals` (`Preview`).
- **Built-in assistant and orchestration harness**: Embed `<AssistantDock>` (`@happyvertical/smrt-chat/svelte`, `Stable`) inside your app shell, schedule domain actors with `@happyvertical/smrt-agents` (`Stable`), and supervise multi-step background work with `@happyvertical/smrt-harness` (`Preview`).
- **Human-supervised UI changes**: Browser agents propose edits into `ControlInteractionRegistry` through `<Form webmcp>`, and people accept or undo them through `<StagedControlReview>`.
- **Observable, improvable AI**: Every LLM call writes structured usage rows in `_smrt_ai_usage`, links prompt overrides (`@happyvertical/smrt-prompts`, `Stable`) and evaluations (`@happyvertical/smrt-inference`, `Preview`), and feeds human-approved persona reflection (`@happyvertical/smrt-personas`, `Preview`).

## How agent permissions & human review work

1. **Identity & tenant boundary (`Stable`)**: `@happyvertical/smrt-users` authenticates human and bot (`agent`) principals and enforces RBAC plus PostgreSQL RLS. Browser headers or request bodies never grant tenant or user identity.
2. **Per-tool scopes & approval ledgers (`Preview`)**: `@happyvertical/smrt-app-mcp` maps tools with `toolScopes`, enforces `confirmTools`, and integrates `createApprovalMcpGate()` from `@happyvertical/smrt-approvals` so high-impact actions pause until an authorized person approves the exact revision.
3. **Browser form staging (`Stable` / `Preview`)**: `@happyvertical/smrt-svelte/forms` (`<Form webmcp>`) and `@happyvertical/smrt-ui/forms` (`<StagedControlReview>`) keep browser agents from mutating form state silently—every agent proposal is staged with `source: 'agent'` until the user clicks **Apply** or **Undo**.

## Built-in agent & harness

- **In-app assistant (`Stable`)**: `<AssistantDock>` (`@happyvertical/smrt-chat/svelte`), hosted via `ShellDockTool` (`@happyvertical/smrt-svelte/workspace`) or `OnboardingAssistant` (`@happyvertical/smrt-svelte/onboarding`), reads mounted `DataSurfaceRegistry` descriptors (`registry`) and offered WebMCP `pageTools`.
- **Scoped job harness (`Preview`)**: `@happyvertical/smrt-harness` provides `HarnessRegistry`, `HarnessOrchestrator`, `HeadlessForeman`, `FixedWorkerForeman`, and CLI worker adapters (`createCliWorker`, `createConfiguredWorker`) so autonomous jobs run inside verified workspaces and pass independent checks before publication.
- **Autonomous agents & personas (`Stable` / `Preview`)**: `@happyvertical/smrt-agents` handles interest-based discovery, scheduling, and `executeAsPrincipal()`, while `@happyvertical/smrt-personas` layers tenant/context instructions and reflection proposals (`DirectiveReviewQueue`).

## Evaluate by domain

- [Platform domains](./domains/index.md) — start with the 7 capability domains and their readiness badges (`Stable`, `Preview`, `Experimental`, `Deprecated`, `Roadmap / External`).
- [Core models, tenancy, fields and storage](./domains/core-data.md) — SQLite/DuckDB/PGlite to PostgreSQL parity, STI, `@crossPackageRef`, and tenant isolation.
- [AI calls, prompts, inference, telemetry and learning](./domains/ai-inference.md) — `_smrt_ai_*` ledgers, tier fallbacks, fusions, spend gates, and governed reflection.
- [Agent integration: assistants, harness, permissions, MCP & WebMCP](./domains/agent-integration.md) — built-in assistant, scoped job harness, agent permissions, human review, and three separate trust boundaries.

## Quick start

Scaffold a starter app with the CLI:

```bash
npx -y @happyvertical/smrt-cli kitchen my-app
```

Or install the core package directly in an existing workspace (requires Node.js 26 or newer and pnpm 11.13.1 or newer):

```bash
pnpm add @happyvertical/smrt-core
```

Follow the repository's validated [quick start](https://github.com/happyvertical/smrt#quick-start) for the complete `Product` example, `vite.config.ts` scanner setup, `smrt.config.ts`, and `smrt db:migrate` steps.

## Next steps

- Deep-dive into [Agent integration](./domains/agent-integration.md) for the permission model, built-in assistant, and harness architecture.
- Working with a coding agent? Read [agent tooling](./agent-tooling.md).
- Understand the runtime and schema model in [core architecture](./architecture/core-architecture.md).
- Check [data shape rules](./data-shape-rules.md) and [package standards](./standards.md).
- Review the [brand and Design Pack](./brand.md) for logos, colours, fonts, and copy rules.
