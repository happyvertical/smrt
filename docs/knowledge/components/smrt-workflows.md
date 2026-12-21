---
type: "Component"
title: "@happyvertical/smrt-workflows"
description: "Durable workflow runs for SMRT: ordered host steps over registered prompts, tracked calls, checkpoints, repair, approval and budgets"
status: "stable"
generated:
  by: "smrt/scripts/generate-knowledge-okf.ts"
  at: "2026-12-06T07:20:15Z"
audience: "internal"
evidence_level: "manifest-described"
source_revision: "sha256:b1cea2dff0c2dffd04a1c7956d4817b41d95b0e17d5527cf1542e7478ae22ad4"
sources:
  - id: "manifest"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/workflows/package.json"
    title: "@happyvertical/smrt-workflows package manifest"
  - id: "agents"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/workflows/AGENTS.md"
    title: "@happyvertical/smrt-workflows packages/workflows/AGENTS.md"
  - id: "agents-2"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/workflows/agents/workflow-runs.md"
    title: "@happyvertical/smrt-workflows packages/workflows/agents/workflow-runs.md"
---

# @happyvertical/smrt-workflows

## Package

- Directory: `packages/workflows`
- Private: no
- Object source: `domain-artifact`
- Evidence level: `manifest-described`

## Documentation

- `packages/workflows/AGENTS.md`
- `packages/workflows/agents/workflow-runs.md`

## Framework dependencies

- [smrt-core](/components/smrt-core.md)
- [smrt-jobs](/components/smrt-jobs.md)
- [smrt-prompts](/components/smrt-prompts.md)
- [smrt-vitest](/components/smrt-vitest.md)

## SDK dependencies

- `@happyvertical/sql`

## Exports

- `.`
- `./i18n/catalogs`
