---
type: "Component"
title: "@happyvertical/smrt-playbooks"
description: "Layered playbook registry, app/tenant overrides, and plan resolution for smrt agents"
status: "stable"
generated:
  by: "smrt/scripts/generate-knowledge-okf.ts"
  at: "2026-12-31T01:36:48Z"
audience: "internal"
evidence_level: "source-inspected"
source_revision: "sha256:b1db6efb8e9831dda24df518d3411b593295d378c7a7cf2ad4c73a1725a99fe8"
sources:
  - id: "manifest"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/playbooks/package.json"
    title: "@happyvertical/smrt-playbooks package manifest"
  - id: "agents"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/playbooks/AGENTS.md"
    title: "@happyvertical/smrt-playbooks packages/playbooks/AGENTS.md"
---

# @happyvertical/smrt-playbooks

## Package

- Directory: `packages/playbooks`
- Private: no
- Object source: `domain-artifact`
- Evidence level: `source-inspected`

## Documentation

- `packages/playbooks/AGENTS.md`

## Framework dependencies

- [smrt-config](/components/smrt-config.md)
- [smrt-core](/components/smrt-core.md)
- [smrt-tenancy](/components/smrt-tenancy.md)
- [smrt-types](/components/smrt-types.md)
- [smrt-vitest](/components/smrt-vitest.md)

## SDK dependencies

- `@happyvertical/sql`

## Exports

- `.`
- `./i18n/catalog`
- `./i18n/catalogs`
- `./manifest`
- `./manifest.json`
- `./smrt-knowledge.json`

## Models

- `PlaybookOverride` (collection `playbookoverrides`, extends `SmrtObject`)
- `PlaybookOverrideCollection` (collection `playbookoverrides`, extends `SmrtCollection`)
