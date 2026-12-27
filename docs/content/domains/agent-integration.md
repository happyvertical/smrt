---
id: agent-integration
title: "Agent integration: assistants, harness, permissions, MCP and WebMCP"
sidebar_label: Agent integration
---

# Agent integration: assistants, harness, permissions, MCP and WebMCP

> **Readiness**: **`Stable`** (`smrt-core` REST/MCP generators, `smrt-users`, `smrt-agents`, `smrt-chat` `<AssistantDock>`, `smrt-dev-mcp`, `smrt-cli`, `smrt-ui`, `smrt-svelte` progressive forms) · **`Preview`** (`smrt-harness`, `smrt-personas`, `smrt-approvals`, `smrt-web`, `smrt-svelte` WebMCP, `smrt-app-mcp`, `smrt-app-cli`, `smrt-mcp-apps`, `smrt-mcp-openai` — **M8 host acceptance open**) · **`Internal`** (`smrt-mcp-conformance-fixture`)

Instead of bolting a chat widget onto disconnected libraries, smrt refactors the wheel—acting as a brain for your application and turning screens into dashboards people can talk to. People, your built-in in-app assistant, external MCP clients, and coding agents use separate, governed doors into the same application logic—so reading code, calling an authenticated server, running background worker loops, and operating opted-in forms in a user's open browser never collapse into one unsafe privilege level.

## How agent permissions & human review work

1. **Authenticated user and bot (`agent`) principals (`@happyvertical/smrt-users`, `Stable`)**: External and in-app agents resolve to real principals (`human` or `agent` / `bot` profile) with active tenant memberships, RBAC permissions, and PostgreSQL RLS via `runtime.runAsPrincipal`. Request headers and URL params never grant tenant or user identity.
2. **Per-tool scopes and live permission intersection (`@happyvertical/smrt-app-mcp`, `Preview`)**: `mountMcpAppRoute()` pairs `principalKinds` with `toolScopes`, hiding unauthorized tools (JSON-RPC `-32602` on Streamable HTTP `tools/call`, matching unknown tools with no existence oracle) and intersecting token scopes with live membership permissions on every call.
3. **Revision-bound human approvals (`@happyvertical/smrt-approvals`, `Preview`)**: Pass `confirmTools` plus `approvals: createApprovalMcpGate({ service })` to `createMcpAppServer` / `mountMcpAppRoute`. Sensitive tool calls pause with `approval_pending`, write a redacted review summary, wait for an authorized `human` holding `approvals.approve-mcp-tool`, and execute once when retried against the exact canonical SHA-256 argument hash.
4. **Human-reviewed browser staging (`@happyvertical/smrt-svelte` + `@happyvertical/smrt-ui`, `Stable` / `Preview`)**: Adding `webmcp` to `<Form>` exposes `<formId>_stage_changes` so browser agents only write `source: 'agent'` proposals into `ControlInteractionRegistry`, and `<StagedControlReview>` requires an explicit human click on **Apply**, **Clear**, or **Undo**.

## Built-in agent & harness

### In-app assistant (`<AssistantDock>`, `Stable`)

Turn every screen into a dashboard people can talk to without inventing custom page-state plumbing:
- **`<AssistantDock>` (`@happyvertical/smrt-chat/svelte`, `Stable`)**: Route-aware assistant panel hosted inside `AppShell` / `ShellDockTool` (`@happyvertical/smrt-svelte/workspace`) or wrapped by `OnboardingAssistant` (`@happyvertical/smrt-svelte/onboarding`) that knows your application's data and procedures.
- **Live registry and form-operating awareness**: Pass `DataSurfaceRegistry` (`registry`) used by `DataTable` and `mountListDataSurface()` so the assistant inspects mounted tables. To let the assistant operate `<Form webmcp>` routes via staged human review without scraping the DOM, install `const pageTools = installWebMcpPageToolRegistry()` from `@happyvertical/smrt-web/webmcp-page-tools` before tool registration and pass `{pageTools}` to `<AssistantDock {transport} {registry} {pageTools} />`. `<Form webmcp>` supplies a `['read', 'write']` fallback when no `Provider` ancestor sets `effects`, while an explicit `<Provider webmcp={{ effects: [...] }}>` policy overrides that fallback (so it must include `'write'`). On the SvelteKit assistant route (`packages/chat/src/sveltekit.ts`), `clientToolAllowList` defaults to `[]` (admitting no browser tools by default) and requires exact tool names or `prefix*` patterns ending with `*` (for example, `['product-editor_stage_changes']` or `['product-editor_*']`; a bare prefix without `*` matches only literally).

### Scoped job orchestration (`@happyvertical/smrt-harness`, `Preview`)

When background jobs need an agentic loop rather than a single stateless tool call, `@happyvertical/smrt-harness` provides a supervisor architecture:
- **`HarnessRegistry` & `HarnessOrchestrator`**: Register workspace validators, CLI or remote workers (`createCliWorker`, `createConfiguredWorker`), independent `checker` validators, and privileged `publisher` adapters per job kind.
- **`HeadlessForeman` & `FixedWorkerForeman`**: Bound foreman tool rounds and allowed read slugs (`harnessJobScope`) via live authority resolution; failed checks route compact evidence to the next worker retry without handing registry or publisher control to the model.
- **Domain actors & personas**: Pair with `@happyvertical/smrt-agents` (`Stable`, `executeAsPrincipal`, interest discovery, cron schedules) and `@happyvertical/smrt-personas` (`Preview`, context-scoped instructions and `DirectiveReviewQueue` human approval for self-improvement proposals).

## The three trust boundaries

| Plane | Caller | Packages | Trust & safety boundary |
| --- | --- | --- | --- |
| **1. Dev plane** | Coding agents during development | `@happyvertical/smrt-dev-mcp` | **Read-only** static manifest/code introspection, knowledge graph lookup, and scaffolding. |
| **2. Runtime server & worker plane** | External MCP clients, CLI operators, HTTP callers, background harnesses | `@happyvertical/smrt-app-mcp`, `@happyvertical/smrt-app-cli`, `@happyvertical/smrt-core`, `@happyvertical/smrt-users`, `@happyvertical/smrt-approvals`, `@happyvertical/smrt-harness`, `@happyvertical/smrt-agents`, `@happyvertical/smrt-mcp-apps`, `@happyvertical/smrt-mcp-openai` | **Principal- and tenant-bound**. Explicit `models` allowlists, `toolScopes`, revision-bound `approvals`, `runtime.runAsPrincipal`, and independent harness checkers. |
| **3. Browser plane** | Built-in `<AssistantDock>` & browser-hosted WebMCP agents | `@happyvertical/smrt-web`, `@happyvertical/smrt-svelte`, `@happyvertical/smrt-chat`, `@happyvertical/smrt-ui` | **Read-only by default** (`effects: ['read']`). Document-global tool-name lock; form edits only **stage** proposals for explicit human review. |

## Architecture & key surfaces

### Browser WebMCP & collision lock (`Preview`)

Four tool sources compose onto `document.modelContext`:
1. **Generated model tools**: `<Provider webmcp={{ definitions, basePath: '/api', effects: ['read'] }}>` or `registerWebMcpTools()` from `@happyvertical/smrt-web`. Mutating effects require explicit opt-in and hit authenticated REST routes server-side.
2. **Mounted UI tools**: `<Provider webmcp={{ ui: { dataSurfaceRegistry } }}>` exposes six fixed `smrt_ui_*` tools over mounted `Form` and `DataSurface` registries without scraping the DOM.
3. **Declared view intents (preferred)**: Declare static intents with `defineIntent()` (`@happyvertical/smrt-web/intents`) and bind them with `useViewIntent()` (`@happyvertical/smrt-svelte`) so the scanner indexes them into the manifest.
4. **Bespoke component tools**: `useWebMcpTool(() => spec)` for dynamic tool sets derived from fetched data.

`@happyvertical/smrt-web/webmcp-tool-names` claims every tool name synchronously before registration so sources cannot silently overwrite each other.

### Forms & human-supervised staging (`Stable` forms / `Preview` WebMCP)

Do not confuse the two `<Form>` exports:
- **`@happyvertical/smrt-ui/forms` (`Form`)**: Domain-agnostic, Provider-free plain `<form>` wrapper.
- **`@happyvertical/smrt-svelte/forms` (`Form` & `FormScope`)**: Provider-backed surface supporting SvelteKit progressive `<Form enhance>` and `<Form webmcp>`.

Adding `webmcp` registers one `<formId>_stage_changes` tool. Agent calls write `source: 'agent'` proposals into `ControlInteractionRegistry` (`@happyvertical/smrt-ui/forms`), and `<StagedControlReview>` requires a person to click **Apply**, **Clear**, or **Undo**.

### Server MCP, branded CLI & allowlist REST

- **`@happyvertical/smrt-app-mcp` (`Preview`)**: `createMcpAppServer()` and `mountMcpAppRoute({ runtime, models, requiredScopes, toolScopes, confirmTools, approvals, effects })` serve a stateless Streamable HTTP MCP endpoint targeting protocol `2026-07-28`, verified in CI by [`@happyvertical/smrt-mcp-conformance-fixture`](https://github.com/happyvertical/smrt/blob/main/packages/mcp-conformance-fixture/README.md) (`Internal`).
- **`@happyvertical/smrt-dev-mcp` (`Stable`)**: Read-only developer MCP server and Agent Plugins bundle for static introspection and knowledge lookup.
- **`@happyvertical/smrt-app-cli` (`Preview`) & `@happyvertical/smrt-cli` (`Stable`)**: `smrt` provides framework ops (`db:*`, `ai:*`, `doctor`, `kitchen`), while `smrt-app-cli` exposes branded `<app>` commands and a `--stdio-mcp` bridge authenticated over device-code grant.
- **Allowlist REST (`@happyvertical/smrt-core/generators/rest`, `Stable`)**: Default-deny REST routes sharing the exact model allowlists, principal checks, and field policies used by MCP.

### Embedded MCP Apps & OpenAI adapters (`Preview`)

- **`@happyvertical/smrt-mcp-apps` (`Preview`)**: Browser view-side `McpAppBridge` (`2026-01-26`) with strict parent-origin pinning, HTTPS/loopback enforcement, and bounded host messaging.
- **`@happyvertical/smrt-mcp-openai` (`Preview`)**: Optional server (`withOpenAiEntrypoints`, `bindOpenAiSettings`, `openAiDisplayMetadata`, `openAiOnboardingDeclaration`) and browser (`./client`) adapters layered over `smrt-app-mcp` and `smrt-mcp-apps`.

## Mandatory readiness caveats

:::warning OpenAI / ChatGPT host compatibility caveat (`@happyvertical/smrt-mcp-openai`)

As documented in `@happyvertical/smrt-mcp-openai`: **no actual OpenAI host compatibility is claimed, and actual host acceptance remains open for M8.** Automated tests currently run against a synthetic host and loopback JWKS/MCP sockets; files and forms remain planned M6 children.

:::

:::note Local ChatGPT connection preview (`createChatGPTModel`)

`createChatGPTModel` and `createChatGPTPlanConnection` (`@happyvertical/smrt-inference/server`, wired with `ConnectAi` in `@happyvertical/smrt-app-shell`) are supported strictly as a **preview for local OSS apps**—never as a production server default or multi-tenant fallback.

:::

## Package index

| Package | Status | Role |
| --- | --- | --- |
| [`@happyvertical/smrt-core`](../packages/core.md) | `Stable` | Allowlist REST and MCP generators |
| [`@happyvertical/smrt-users`](../packages/users.md) | `Stable` | Users, bot/agent principals, RBAC, permissions, and RLS |
| [`@happyvertical/smrt-agents`](../packages/agents.md) | `Stable` | Agent lifecycle, `executeAsPrincipal`, interest discovery, schedules |
| [`@happyvertical/smrt-chat`](../packages/chat.md) | `Stable` | Rooms, threads, agent conversations, and `<AssistantDock>` (`./svelte`) |
| [`@happyvertical/smrt-dev-mcp`](../packages/smrt-dev-mcp.md) | `Stable` | Read-only developer MCP server & knowledge tools |
| [`@happyvertical/smrt-cli`](../packages/cli.md) | `Stable` | Developer CLI (`db:*`, `ai:*`, `doctor`, `kitchen`) |
| [`@happyvertical/smrt-ui`](../packages/smrt-ui.md) | `Stable` | Plain `<Form>`, `ControlInteractionRegistry`, `<StagedControlReview>` |
| [`@happyvertical/smrt-svelte`](../packages/smrt-svelte.md) | `Stable` / `Preview` | `<Provider>`, `<Form enhance>`, `<Form webmcp>`, `ShellDockTool`, `useViewIntent`, `useWebMcpTool` |
| [`@happyvertical/smrt-harness`](../packages/harness.md) | `Preview` | `HarnessRegistry`, `HarnessOrchestrator`, `HeadlessForeman`, CLI workers |
| [`@happyvertical/smrt-personas`](../packages/personas.md) | `Preview` | Context-scoped instructions & governed `DirectiveReviewQueue` |
| [`@happyvertical/smrt-approvals`](../packages/approvals.md) | `Preview` | Revision-bound approval ledger & `createApprovalMcpGate()` |
| [`@happyvertical/smrt-web`](../packages/smrt-web.md) | `Preview` | `webMcpToolDefinitions`, `defineIntent`, `#2613` tool-name lock |
| [`@happyvertical/smrt-app-cli`](../packages/app-cli.md) | `Preview` | Branded app CLI, `smrt-app` binary, `--stdio-mcp` bridge |
| [`@happyvertical/smrt-app-mcp`](../packages/smrt-app-mcp.md) | `Preview` | `createMcpAppServer` / `mountMcpAppRoute` (`2026-07-28`), `toolScopes`, `confirmTools`, audit sink |
| [`@happyvertical/smrt-mcp-apps`](../packages/mcp-apps.md) | `Preview` | Browser `McpAppBridge` (`2026-01-26`) |
| [`@happyvertical/smrt-mcp-openai`](../packages/mcp-openai.md) | `Preview` *(M8 open)* | Optional OpenAI navigation, settings, context, and mentions adapters |
| [`@happyvertical/smrt-mcp-conformance-fixture`](https://github.com/happyvertical/smrt/blob/main/packages/mcp-conformance-fixture/README.md) | `Internal` | CI conformance gate for MCP `2026-07-28` |

## Next steps

- Read [WebMCP integration model](../webmcp-integration.md) and [MCP Apps integration standard](../architecture/mcp-apps-integration.md).
- Read [Application CLI](../app-cli.md) and [Agent tooling](../agent-tooling.md).
