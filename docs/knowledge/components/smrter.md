---
type: "Component"
title: "@happyvertical/smrter"
description: "Periodic introspection, scoped daily logs, and governed model tuning for the smrt framework"
status: "stable"
generated:
  by: "smrt/scripts/generate-knowledge-okf.ts"
  at: "2026-12-31T01:36:48Z"
audience: "internal"
evidence_level: "source-inspected"
source_revision: "sha256:43a5c7191c149582bb70d4471a6de859a71894a386a20c61cd38d742ec2ae509"
sources:
  - id: "manifest"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/smrter/package.json"
    title: "@happyvertical/smrter package manifest"
  - id: "agents"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/smrter/AGENTS.md"
    title: "@happyvertical/smrter packages/smrter/AGENTS.md"
---

# @happyvertical/smrter

## Package

- Directory: `packages/smrter`
- Private: no
- Object source: `domain-artifact`
- Evidence level: `source-inspected`

## Documentation

- `packages/smrter/AGENTS.md`

## Framework dependencies

- [smrt-attention](/components/smrt-attention.md)
- [smrt-core](/components/smrt-core.md)
- [smrt-facts](/components/smrt-facts.md)
- [smrt-jobs](/components/smrt-jobs.md)
- [smrt-personas](/components/smrt-personas.md)
- [smrt-projects](/components/smrt-projects.md)
- [smrt-prompts](/components/smrt-prompts.md)
- [smrt-tenancy](/components/smrt-tenancy.md)
- [smrt-ui](/components/smrt-ui.md)
- [smrt-users](/components/smrt-users.md)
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
- `./smrt-knowledge.json`
- `./svelte`

## Models

- `LearningTrack` (collection `learningtracks`, extends `SmrtObject`)
- `LearningTrackCollection` (collection `learningtracks`, extends `SmrtCollection`)
- `SmrterCuratedCase` (collection `smrtercuratedcases`, extends `SmrtObject`)
- `SmrterCuratedCaseCollection` (collection `smrtercuratedcases`, extends `SmrtCollection`)
- `SmrterDailyLog` (collection `smrterdailylogs`, extends `SmrtObject`)
- `SmrterDailyLogCollection` (collection `smrterdailylogs`, extends `SmrtCollection`)
- `SmrterDatasetRevision` (collection `smrterdatasetrevisions`, extends `SmrtObject`)
- `SmrterDatasetRevisionCollection` (collection `smrterdatasetrevisions`, extends `SmrtCollection`)
- `SmrterTriageItem` (collection `smrtertriageitems`, extends `SmrtObject`)
- `SmrterTriageItemCollection` (collection `smrtertriageitems`, extends `SmrtCollection`)
- `SmrterWatermark` (collection `smrterwatermarks`, extends `SmrtObject`)
- `SmrterWatermarkCollection` (collection `smrterwatermarks`, extends `SmrtCollection`)
