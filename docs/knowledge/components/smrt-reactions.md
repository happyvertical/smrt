---
type: "Component"
title: "@happyvertical/smrt-reactions"
description: "Tenant-scoped reactions and lightweight polls with shared participation enforcement"
status: "stable"
generated:
  by: "smrt/scripts/generate-knowledge-okf.ts"
  at: "2026-12-06T07:20:15Z"
audience: "internal"
evidence_level: "source-inspected"
source_revision: "sha256:414d8e96123afa43b371627648e23ed4332c9b37fd3e016a95713675b5d78f08"
sources:
  - id: "manifest"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/reactions/package.json"
    title: "@happyvertical/smrt-reactions package manifest"
  - id: "agents"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/reactions/AGENTS.md"
    title: "@happyvertical/smrt-reactions packages/reactions/AGENTS.md"
---

# @happyvertical/smrt-reactions

## Package

- Directory: `packages/reactions`
- Private: no
- Object source: `domain-artifact`
- Evidence level: `source-inspected`

## Documentation

- `packages/reactions/AGENTS.md`

## Framework dependencies

- [smrt-comments](/components/smrt-comments.md)
- [smrt-core](/components/smrt-core.md)
- [smrt-tenancy](/components/smrt-tenancy.md)
- [smrt-ui](/components/smrt-ui.md)
- [smrt-vitest](/components/smrt-vitest.md)

## SDK dependencies

- `@happyvertical/sql`

## Exports

- `.`
- `./i18n/catalog`
- `./i18n/catalogs`
- `./manifest`
- `./manifest.json`
- `./server`
- `./svelte`

## Models

- `Poll` (collection `polls`, extends `SmrtPolymorphicAssociation`)
- `PollCollection` (collection `polls`, extends `SmrtCollection`)
- `PollVote` (collection `pollvotes`, extends `SmrtObject`)
- `PollVoteCollection` (collection `pollvotes`, extends `SmrtCollection`)
- `Reaction` (collection `reactions`, extends `SmrtPolymorphicAssociation`)
- `ReactionCollection` (collection `reactions`, extends `SmrtCollection`)
