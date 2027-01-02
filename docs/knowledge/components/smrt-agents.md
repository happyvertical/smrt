---
type: "Component"
title: "@happyvertical/smrt-agents"
description: "Agent framework for building autonomous actors in the smrt ecosystem"
status: "stable"
generated:
  by: "smrt/scripts/generate-knowledge-okf.ts"
  at: "2026-12-31T01:36:48Z"
audience: "internal"
evidence_level: "source-inspected"
source_revision: "sha256:b40a0d5b2f72eb07e1956f5ee3cb211a91b1c980d871d11ba44ba57387d7bef7"
sources:
  - id: "manifest"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/agents/package.json"
    title: "@happyvertical/smrt-agents package manifest"
  - id: "agents"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/agents/AGENTS.md"
    title: "@happyvertical/smrt-agents packages/agents/AGENTS.md"
  - id: "agents-2"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/agents/agents/data-surface-denials.md"
    title: "@happyvertical/smrt-agents packages/agents/agents/data-surface-denials.md"
  - id: "agents-3"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/agents/agents/data-surface-discovery.md"
    title: "@happyvertical/smrt-agents packages/agents/agents/data-surface-discovery.md"
  - id: "agents-4"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/agents/agents/lazy-config.md"
    title: "@happyvertical/smrt-agents packages/agents/agents/lazy-config.md"
  - id: "agents-5"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/agents/agents/localization.md"
    title: "@happyvertical/smrt-agents packages/agents/agents/localization.md"
  - id: "agents-6"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/agents/agents/principal-binding.md"
    title: "@happyvertical/smrt-agents packages/agents/agents/principal-binding.md"
---

# @happyvertical/smrt-agents

## Package

- Directory: `packages/agents`
- Private: no
- Object source: `domain-artifact`
- Evidence level: `source-inspected`

## Documentation

- `packages/agents/AGENTS.md`
- `packages/agents/agents/data-surface-denials.md`
- `packages/agents/agents/data-surface-discovery.md`
- `packages/agents/agents/lazy-config.md`
- `packages/agents/agents/localization.md`
- `packages/agents/agents/principal-binding.md`

## Framework dependencies

- [smrt-config](/components/smrt-config.md)
- [smrt-core](/components/smrt-core.md)
- [smrt-jobs](/components/smrt-jobs.md)
- [smrt-playbooks](/components/smrt-playbooks.md)
- [smrt-reports](/components/smrt-reports.md)
- [smrt-secrets](/components/smrt-secrets.md)
- [smrt-tenancy](/components/smrt-tenancy.md)
- [smrt-types](/components/smrt-types.md)
- [smrt-ui](/components/smrt-ui.md)
- [smrt-users](/components/smrt-users.md)
- [smrt-vitest](/components/smrt-vitest.md)

## SDK dependencies

- `@happyvertical/ai`
- `@happyvertical/files`
- `@happyvertical/logger`
- `@happyvertical/sql`
- `@happyvertical/utils`

## Exports

- `.`
- `./i18n/catalog`
- `./i18n/catalogs`
- `./manifest`
- `./manifest.json`
- `./playground`
- `./server`
- `./smrt-knowledge.json`
- `./svelte`
- `./svelte/admin`
- `./ui`
- `./vite`

## Models

- `Agent` (collection `agents`, extends `SmrtObject`, STI table)
- `AgentConfig` (collection `agentconfigs`, extends `SmrtObject`)
- `AgentConfigCollection` (collection `agentconfigs`, extends `SmrtCollection`)
- `AgentSchedule` (collection `agentschedules`, extends `SmrtObject`)
- `AgentScheduleCollection` (collection `agentschedules`, extends `SmrtCollection`)
- `DataSurfaceActionIdempotencyState` (collection `datasurfaceactionidempotencystates`, extends `SmrtObject`)
- `DataSurfaceActionTokenState` (collection `datasurfaceactiontokenstates`, extends `SmrtObject`)
- `SmrtDataSurfaceActionTask` (collection `smrtdatasurfaceactiontasks`, extends `SmrtObject`)
- `TenantAgent` (collection `tenantagents`, extends `SmrtObject`)
- `TenantAgentCollection` (collection `tenantagents`, extends `SmrtCollection`)

## MCP tools

- `agentconfig_get`: get on `@happyvertical/smrt-agents:AgentConfig`
- `agentconfig_list`: list on `@happyvertical/smrt-agents:AgentConfig`
- `agentschedule_get`: get on `@happyvertical/smrt-agents:AgentSchedule`
- `agentschedule_list`: list on `@happyvertical/smrt-agents:AgentSchedule`
- `tenantagent_get`: get on `@happyvertical/smrt-agents:TenantAgent`
- `tenantagent_list`: list on `@happyvertical/smrt-agents:TenantAgent`
