---
type: "Component"
title: "@happyvertical/smrt-languages"
description: "Code-first language strings with config + tenant overrides and AI auto-translation for SMRT"
status: "stable"
generated:
  by: "smrt/scripts/generate-knowledge-okf.ts"
  at: "2026-12-13T10:19:59Z"
audience: "internal"
evidence_level: "source-inspected"
source_revision: "sha256:0a5cc7c1fb00be380808edcc594bfbbd7988542c80cda57ba0b88306d50797d9"
sources:
  - id: "manifest"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/languages/package.json"
    title: "@happyvertical/smrt-languages package manifest"
  - id: "agents"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/languages/AGENTS.md"
    title: "@happyvertical/smrt-languages packages/languages/AGENTS.md"
---

# @happyvertical/smrt-languages

## Package

- Directory: `packages/languages`
- Private: no
- Object source: `domain-artifact`
- Evidence level: `source-inspected`

## Documentation

- `packages/languages/AGENTS.md`

## Framework dependencies

- [smrt-cli](/components/smrt-cli.md)
- [smrt-config](/components/smrt-config.md)
- [smrt-core](/components/smrt-core.md)
- [smrt-features](/components/smrt-features.md)
- [smrt-jobs](/components/smrt-jobs.md)
- [smrt-prompts](/components/smrt-prompts.md)
- [smrt-tenancy](/components/smrt-tenancy.md)
- [smrt-ui](/components/smrt-ui.md)
- [smrt-vitest](/components/smrt-vitest.md)

## SDK dependencies

- `@happyvertical/ai`
- `@happyvertical/logger`
- `@happyvertical/sql`

## Exports

- `.`
- `./cli`
- `./fill-catalog`
- `./i18n/catalog`
- `./i18n/catalogs`
- `./jobs`
- `./manifest`
- `./manifest.json`
- `./svelte`
- `./switching`
- `./switching/operations`

## Models

- `LanguageMutationRevision` (collection `languagemutationrevisions`, extends `SmrtObject`)
- `LanguageMutationRevisionCollection` (collection `languagemutationrevisions`, extends `SmrtCollection`)
- `LanguageOverride` (collection `languageoverrides`, extends `SmrtObject`)
- `LanguageOverrideCollection` (collection `languageoverrides`, extends `SmrtCollection`)
- `LanguagePreferences` (collection `languagepreferenceses`, extends `SmrtObject`)
- `LanguageTranslationTask` (collection `languagetranslationtasks`, extends `SmrtObject`)
