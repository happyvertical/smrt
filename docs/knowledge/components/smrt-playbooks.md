---
type: "Component"
title: "@happyvertical/smrt-playbooks"
description: "Layered playbook registry, app/tenant overrides, and plan resolution for SMRT agents"
status: "stable"
generated:
  by: "smrt/scripts/generate-knowledge-okf.ts"
  at: "2026-12-06T07:20:15Z"
audience: "internal"
evidence_level: "source-inspected"
source_revision: "sha256:4dccf599845ef03b29bcdb1bcfaa5f5fe6a3aa20d711e575d3c99626c74b0fbd"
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

## Models

- `PlaybookOverride` (collection `playbookoverrides`, extends `SmrtObject`)
- `PlaybookOverrideCollection` (collection `playbookoverrides`, extends `SmrtCollection`)
