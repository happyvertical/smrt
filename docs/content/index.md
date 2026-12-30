---
id: index
title: Start & overview
sidebar_label: Overview
sidebar_position: 1
slug: /overview
---

# smrt overview

smrt is a TypeScript framework for agentic software — a brain for your application, and dashboards people can talk to. Instead of bolting a chat widget onto half a dozen disconnected libraries, smrt refactors the wheel: logins, permissions, commerce, content, messaging, workflows, and UI across web, desktop, and mobile already fit together—so your built-in assistant knows your data and procedures, operates opted-in forms, and plays by the same rules as people and outside agents.

## Six headaches smrt takes off your plate

1. **[Months of plumbing before you start the part that's yours](./domains/index.md)**: Accounts, roles, workspaces, orders, invoices, pages, media, email, chat, background jobs, and web, desktop, or mobile apps are already built to fit together—instead of gluing half a dozen separate libraries, services, and schemas together.
2. **[Building everything twice — once for screens, once for agents](./domains/core-data.md)**: Describe a feature once. smrt turns it into your database table, the screens and forms people use, terminal commands, and the tools agents call—and every form comes with real actions so nothing drifts apart.
3. **["How do we control what an agent is allowed to do?"](./domains/agent-integration.md)**: An agent never gets free rein. Requests require sign-in by default, you choose which actions are exposed, every agent works as a real user or scoped bot account inside one workspace, and private fields stay hidden from AI prompts.
4. **[Agents changing data behind a person's back](./domains/workflows-approvals.md)**: On a web page, an agent fills in the actual form on screen and stops so a person can look it over, click Apply, or Undo. On the server, sensitive actions can wait for someone to say yes—and every answer leaves a record.
5. **[Building your own assistant and agent runner from scratch](./domains/agent-integration.md)**: smrt includes a built-in assistant that knows your data and procedures, turns screens into dashboards people can talk to, and operates opted-in forms, paired with a supervised background runner—while Claude, ChatGPT, browser agents, and CLIs connect through the same doors.
6. **[AI calls vanishing into logs you can't learn from](./domains/ai-inference.md)**: Structured call, prompt, run, cost, and evaluation data is stored in your database—so your software gets smarter over time with `@happyvertical/smrter` (`Experimental`: zero-token-when-green daily checks, 4-rung triage, Training Studio v1 dataset export, and canary-guarded model tracks, paired with external GPU weight training in `smrt-training-studio`).

## What's in the box — and the shared wiring every part inherits

Compose only the building blocks your software needs, and every part inherits the same shared wiring:

1. **SQLite, DuckDB & Postgres** — Start locally on embedded databases and deploy to PostgreSQL with explicit migrations and schema parity.
2. **Forms with staged human review** — Progressive forms where browser agents propose edits in place until a person clicks Apply, Clear, or Undo.
3. **Built-in assistant & agent runner** — A docked assistant that knows your data and procedures and operates opted-in forms, plus a supervised runner for multi-step background work.
4. **Opt-in API, CLI, MCP & WebMCP** — Allowlist-driven HTTP endpoints, operator commands, and external or browser agent tools generated from one definition.
5. **One permission check & AI run history** — Real user or scoped bot principals, workspace isolation, approval gates, and full AI usage and evaluation records.

## Explore by domain

Each domain guide below lists the exact packages, architecture details, and readiness badges (`Stable`, `Preview`, `Experimental`, `Deprecated`, `Roadmap / External`):

- [Platform domains overview](./domains/index.md) — all seven capability domains and the readiness badge contract.
- [Core data, accounts & storage](./domains/core-data.md) — data modeling, workspace isolation, secrets, and local-to-PostgreSQL parity.
- [AI calls, prompts & inference](./domains/ai-inference.md) — usage ledgers, prompt versioning, provider routing, spend limits, and persona reflection.
- [Agent integration](./domains/agent-integration.md) — built-in assistant, background runner, unified permissions, staged form review, and trust boundaries.
- [Workflows, jobs & approvals](./domains/workflows-approvals.md) — durable background queues, multi-step workflows, webhooks, and human approval ledgers.
- [Content, media & communications](./domains/content-comms.md) — pages, digital assets, video, voice, chat rooms, messaging, and knowledge facts.
- [Operations modules](./domains/operations-modules.md) — opt-in modules for commerce, ledgers, sales, subscriptions, projects, bookings, support, inventory, and events.
- [Web, desktop & mobile UI](./domains/ui-platforms.md) — UI primitives, reactive browser data, desktop wrappers, and mobile shells.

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
