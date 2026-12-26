---
id: index
title: Start & overview
sidebar_label: Overview
sidebar_position: 1
slug: /overview
---

# smrt overview

smrt is a TypeScript framework for agentic software. You define an application object once as a class extending `SmrtObject` with `@smrt()`, and smrt derives the database schema, allowlist-scoped REST routes, branded CLI commands, MCP tools, browser WebMCP tools, and Svelte clients under one set of permissions.

## Evaluate by domain

- [Platform domains](./domains/index.md) — start with the 7 capability domains and their readiness badges (`Stable`, `Preview`, `Experimental`, `Deprecated`, `Roadmap / External`).
- [Core models, tenancy, fields and storage](./domains/core-data.md) — SQLite/DuckDB/PGlite to PostgreSQL parity, STI, `@crossPackageRef`, and tenant isolation.
- [AI calls, prompts, inference, telemetry and learning](./domains/ai-inference.md) — `_smrt_ai_*` ledgers, tier fallbacks, fusions, spend gates, and governed reflection.
- [Agent integration: WebMCP, MCP, CLI, forms and REST](./domains/agent-integration.md) — dev MCP, server MCP, and human-supervised browser staging.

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

## Core principles

- **One model, deliberate exposure**: `@smrt()` controls which REST, CLI, MCP, AI, and tenancy surfaces a class exposes—nothing becomes publicly writable by default.
- **Explicit schema preparation**: Runtime checks table existence and the migration fingerprint without creating application schema; use `smrt db:generate` and `smrt db:migrate`.
- **Tenant isolation and package boundaries**: `@happyvertical/smrt-tenancy` and `@crossPackageRef` keep multi-tenant and cross-module relationships explicit.
- **Package docs live close to code**: Package reference pages under **Package Reference** are copied from each package's README during `predev` and `prebuild`.

## Next steps

- Working with a coding agent? Read [agent tooling](./agent-tooling.md).
- Understand the runtime and schema model in [core architecture](./architecture/core-architecture.md).
- Check [data shape rules](./data-shape-rules.md) and [package standards](./standards.md).
- Review the [brand and Design Pack](./brand.md) for logos, colours, fonts, and copy rules.
