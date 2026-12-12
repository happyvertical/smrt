---
type: "Component"
title: "@happyvertical/smrt-languages"
description: "Code-first language strings with config + tenant overrides and AI auto-translation for SMRT"
status: "stable"
generated:
  by: "smrt/scripts/generate-knowledge-okf.ts"
  at: "2026-12-06T07:20:15Z"
audience: "internal"
evidence_level: "source-inspected"
source_revision: "sha256:338d6e506c753b80b0d238ba21cf3c5ba4eb29e41713137cd75fcdcb3148c0c3"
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

## Models

- `LanguageMutationRevision` (collection `languagemutationrevisions`, extends `SmrtObject`)
- `LanguageMutationRevisionCollection` (collection `languagemutationrevisions`, extends `SmrtCollection`)
- `LanguageOverride` (collection `languageoverrides`, extends `SmrtObject`)
- `LanguageOverrideCollection` (collection `languageoverrides`, extends `SmrtCollection`)
- `LanguagePreferences` (collection `languagepreferenceses`, extends `SmrtObject`)
- `LanguageTranslationTask` (collection `languagetranslationtasks`, extends `SmrtObject`)
