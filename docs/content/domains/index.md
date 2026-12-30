---
id: index
title: Platform domains
sidebar_label: Domains overview
slug: /domains
---

# Platform domains

smrt organizes its capabilities into **7 horizontal domains** grouped into two layers: three core platform layers that every application builds on, and four optional capability domains that you switch on as your product grows.

## Core platform layers

| Domain | Focus | Readiness |
| --- | --- | --- |
| [Core model, tenancy & storage](./core-data.md) | `SmrtObject`, STI (`@scope/pkg:Class`), `@crossPackageRef`, row-level tenancy, secrets, and local-to-Postgres parity | `Stable` · `Preview` |
| [AI calls, prompts & inference](./ai-inference.md) | `_smrt_ai_*` ledgers, `smrt ai:compare`, layered prompt overrides, tier fallback chains, persona reflection, and `smrter` daily logs, 4-rung triage, dataset export & canaries | `Stable` · `Preview` · `Experimental` · `Roadmap / External` |
| [Agent integration](./agent-integration.md) | Read-only dev MCP, principal-bound server MCP & CLI, allowlist REST, and human-supervised browser WebMCP | `Stable` · `Preview` · `Internal` |

## Optional capability domains

| Domain | Focus | Readiness |
| --- | --- | --- |
| [Workflows, jobs & approvals](./workflows-approvals.md) | Durable background jobs, checkpointed AI workflows, signed webhooks, and revision-bound approval/intake gates | `Stable` · `Preview` · `Experimental` |
| [Content, media & communications](./content-comms.md) | Versioned documents, digital assets, video, voice, chat rooms, multi-channel messages, sites, and knowledge facts | `Stable` · `Preview` |
| [Operations modules](./operations-modules.md) | Opt-in commerce, ledgers, sales, subscriptions, projects, support, inventory, manufacturing, events, and places | `Stable` · `Preview` · `Experimental` |
| [Browser, desktop & native mobile UI](./ui-platforms.md) | Svelte 5 UI primitives, reactive browser collections, app runtimes, desktop sidecars, and mobile contracts | `Stable` · `Preview` · `Experimental` · `Internal` |

## Readiness badge contract

Every domain page and package reference uses the same five status labels so teams know what is settled before adopting a package:

- **`Stable`** — Core API and schema are settled for production applications.
- **`Preview`** — Public and usable, with an actively evolving contract.
- **`Experimental`** — Incomplete or exploratory; evaluate before production use.
- **`Deprecated`** — Compatibility shim only; follow its migration guide (`@happyvertical/smrt-affiliates` over `@happyvertical/smrt-sales`).
- **`Roadmap / External`** — Tracked in open issues or separate private repositories (not shipped in this monorepo).
