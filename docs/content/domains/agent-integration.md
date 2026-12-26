---
id: agent-integration
title: "Agent integration: WebMCP, MCP, CLI, forms and REST"
sidebar_label: Agent integration
---

# Agent integration: WebMCP, MCP, CLI, forms and REST

> **Readiness**: **`Stable`** (`smrt-core` REST/MCP generators, `smrt-dev-mcp`, `smrt-cli`, `smrt-ui`, `smrt-svelte` progressive forms) · **`Preview`** (`smrt-web`, `smrt-svelte` WebMCP, `smrt-app-mcp`, `smrt-app-cli`, `smrt-mcp-apps`, `smrt-mcp-openai` — **M8 host acceptance open**) · **`Internal`** (`smrt-mcp-conformance-fixture`)

smrt gives coding agents, external MCP clients, and in-browser assistants three separate doors into the same application logic—so reading code, calling an authenticated server, and staging edits in a user's open form never collapse into one unsafe privilege level.

## The three trust boundaries

| Plane | Caller | Packages | Trust & safety boundary |
| --- | --- | --- | --- |
| **1. Dev plane** | Coding agents during development | `@happyvertical/smrt-dev-mcp` | **Read-only** static manifest/code introspection, knowledge graph lookup, and scaffolding. |
| **2. Runtime server plane** | External MCP clients, CLI operators, HTTP callers | `@happyvertical/smrt-app-mcp`, `@happyvertical/smrt-app-cli`, `@happyvertical/smrt-core`, `@happyvertical/smrt-mcp-apps`, `@happyvertical/smrt-mcp-openai` | **Principal- and tenant-bound**. Explicit `models` allowlists, `requiredScopes`, and `runtime.runAsPrincipal`; headers never grant identity. |
| **3. Browser plane** | Browser-hosted agents acting alongside a person | `@happyvertical/smrt-web`, `@happyvertical/smrt-svelte`, `@happyvertical/smrt-ui` | **Read-only by default** (`effects: ['read']`). Document-global tool-name lock; form edits only **stage** proposals for explicit human review. |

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

- **`@happyvertical/smrt-app-mcp` (`Preview`)**: `createMcpAppServer()` and `mountMcpAppRoute({ runtime, models, requiredScopes, effects })` serve a stateless Streamable HTTP MCP endpoint targeting protocol `2026-07-28`, verified in CI by [`@happyvertical/smrt-mcp-conformance-fixture`](https://github.com/happyvertical/smrt/blob/main/packages/mcp-conformance-fixture/README.md) (`Internal`).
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
| [`@happyvertical/smrt-dev-mcp`](../packages/smrt-dev-mcp.md) | `Stable` | Read-only developer MCP server & knowledge tools |
| [`@happyvertical/smrt-cli`](../packages/cli.md) | `Stable` | Developer CLI (`db:*`, `ai:*`, `doctor`, `kitchen`) |
| [`@happyvertical/smrt-ui`](../packages/smrt-ui.md) | `Stable` | Plain `<Form>`, `ControlInteractionRegistry`, `<StagedControlReview>` |
| [`@happyvertical/smrt-svelte`](../packages/smrt-svelte.md) | `Stable` / `Preview` | `<Provider>`, `<Form enhance>`, `<Form webmcp>`, `useViewIntent`, `useWebMcpTool` |
| [`@happyvertical/smrt-web`](../packages/smrt-web.md) | `Preview` | `webMcpToolDefinitions`, `defineIntent`, `#2613` tool-name lock |
| [`@happyvertical/smrt-app-cli`](../packages/app-cli.md) | `Preview` | Branded app CLI, `smrt-app` binary, `--stdio-mcp` bridge |
| [`@happyvertical/smrt-app-mcp`](../packages/smrt-app-mcp.md) | `Preview` | `createMcpAppServer` / `mountMcpAppRoute` (`2026-07-28`) |
| [`@happyvertical/smrt-mcp-apps`](../packages/mcp-apps.md) | `Preview` | Browser `McpAppBridge` (`2026-01-26`) |
| [`@happyvertical/smrt-mcp-openai`](../packages/mcp-openai.md) | `Preview` *(M8 open)* | Optional OpenAI navigation, settings, context, and mentions adapters |
| [`@happyvertical/smrt-mcp-conformance-fixture`](https://github.com/happyvertical/smrt/blob/main/packages/mcp-conformance-fixture/README.md) | `Internal` | CI conformance gate for MCP `2026-07-28` |

## Next steps

- Read [WebMCP integration model](../webmcp-integration.md) and [MCP Apps integration standard](../architecture/mcp-apps-integration.md).
- Read [Application CLI](../app-cli.md) and [Agent tooling](../agent-tooling.md).
