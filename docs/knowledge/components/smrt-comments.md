---
type: "Component"
title: "@happyvertical/smrt-comments"
description: "Record comments and mention hooks for SMRT applications"
status: "stable"
generated:
  by: "smrt/scripts/generate-knowledge-okf.ts"
  at: "2026-12-06T07:20:15Z"
audience: "internal"
evidence_level: "source-inspected"
source_revision: "sha256:d8e10bb74456cfb9150fa76a411884c57a18e0a2da33c11383a9804cd7feb1ff"
sources:
  - id: "manifest"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/comments/package.json"
    title: "@happyvertical/smrt-comments package manifest"
  - id: "agents"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/comments/AGENTS.md"
    title: "@happyvertical/smrt-comments packages/comments/AGENTS.md"
  - id: "agents-2"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/comments/agents/idempotent-create.md"
    title: "@happyvertical/smrt-comments packages/comments/agents/idempotent-create.md"
  - id: "agents-3"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/comments/agents/test-design.md"
    title: "@happyvertical/smrt-comments packages/comments/agents/test-design.md"
---

# @happyvertical/smrt-comments

## Package

- Directory: `packages/comments`
- Private: no
- Object source: `domain-artifact`
- Evidence level: `source-inspected`

## Documentation

- `packages/comments/AGENTS.md`
- `packages/comments/agents/idempotent-create.md`
- `packages/comments/agents/test-design.md`

## Framework dependencies

- [smrt-core](/components/smrt-core.md)
- [smrt-messages](/components/smrt-messages.md)
- [smrt-tenancy](/components/smrt-tenancy.md)
- [smrt-ui](/components/smrt-ui.md)
- [smrt-vitest](/components/smrt-vitest.md)

## Exports

- `.`
- `./i18n/catalog`
- `./i18n/catalogs`
- `./manifest`
- `./manifest.json`
- `./participation`
- `./svelte`

## Models

- `Comment` (collection `comments`, extends `SmrtPolymorphicAssociation`)
- `CommentCollection` (collection `comments`, extends `SmrtCollection`)
- `CommentReport` (collection `commentreports`, extends `SmrtObject`)
- `CommentReportCollection` (collection `commentreports`, extends `SmrtCollection`)
- `CommentRevision` (collection `commentrevisions`, extends `SmrtObject`)
- `CommentRevisionCollection` (collection `commentrevisions`, extends `SmrtCollection`)
- `ParticipationBan` (collection `participationbans`, extends `SmrtObject`)
- `ParticipationBanCollection` (collection `participationbans`, extends `SmrtCollection`)
- `ParticipationPolicy` (collection `participationpolicies`, extends `SmrtObject`)
- `ParticipationPolicyCollection` (collection `participationpolicies`, extends `SmrtCollection`)
- `ParticipationRateBucket` (collection `participationratebuckets`, extends `SmrtObject`)
- `ParticipationRateBucketCollection` (collection `participationratebuckets`, extends `SmrtCollection`)
