---
type: "Component"
title: "@happyvertical/smrt-human-resources"
description: "HR records for the SMRT framework: who works for an organization, as what, and with what standing — employment with dated terms, and qualifications with expiry"
status: "stable"
generated:
  by: "smrt/scripts/generate-knowledge-okf.ts"
  at: "2026-12-06T07:20:15Z"
audience: "internal"
evidence_level: "source-inspected"
source_revision: "sha256:d87c219492947f9c9a9569e12258229adb3593a9a577f3857c6d2b6b1e66144a"
sources:
  - id: "manifest"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/human-resources/package.json"
    title: "@happyvertical/smrt-human-resources package manifest"
  - id: "agents"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/human-resources/AGENTS.md"
    title: "@happyvertical/smrt-human-resources packages/human-resources/AGENTS.md"
---

# @happyvertical/smrt-human-resources

## Package

- Directory: `packages/human-resources`
- Private: no
- Object source: `domain-artifact`
- Evidence level: `source-inspected`

## Documentation

- `packages/human-resources/AGENTS.md`

## Framework dependencies

- [smrt-core](/components/smrt-core.md)
- [smrt-tenancy](/components/smrt-tenancy.md)
- [smrt-types](/components/smrt-types.md)
- [smrt-ui](/components/smrt-ui.md)
- [smrt-vitest](/components/smrt-vitest.md)

## SDK dependencies

- `@happyvertical/logger`
- `@happyvertical/sql`

## Exports

- `.`
- `./i18n/catalog`
- `./i18n/catalogs`
- `./manifest`
- `./manifest.json`
- `./svelte`
- `./ui`

## Models

- `Employment` (collection `employments`, extends `SmrtObject`)
- `EmploymentChange` (collection `employmentchanges`, extends `SmrtObject`)
- `EmploymentChangeCollection` (collection `employmentchanges`, extends `SmrtCollection`)
- `EmploymentCollection` (collection `employments`, extends `SmrtCollection`)
- `EmploymentTerm` (collection `employmentterms`, extends `SmrtObject`)
- `EmploymentTermCollection` (collection `employmentterms`, extends `SmrtCollection`)
- `HeldQualification` (collection `heldqualifications`, extends `SmrtObject`)
- `HeldQualificationChange` (collection `heldqualificationchanges`, extends `SmrtObject`)
- `HeldQualificationChangeCollection` (collection `heldqualificationchanges`, extends `SmrtCollection`)
- `HeldQualificationCollection` (collection `heldqualifications`, extends `SmrtCollection`)
- `Qualification` (collection `qualifications`, extends `SmrtObject`)
- `QualificationCollection` (collection `qualifications`, extends `SmrtCollection`)
