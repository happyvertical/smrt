---
type: "Component"
title: "@happyvertical/smrt-template-sveltekit"
description: "Minimal SvelteKit project template with s-m-r-t framework integration"
status: "stable"
generated:
  by: "smrt/scripts/generate-knowledge-okf.ts"
  at: "2026-12-25T11:22:43Z"
audience: "internal"
evidence_level: "source-inspected"
source_revision: "sha256:6f08b07ed52ccd91b16fc28d87b7aa1b0295e5b5d310b434557b04e0e4c45987"
sources:
  - id: "manifest"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/template-sveltekit/package.json"
    title: "@happyvertical/smrt-template-sveltekit package manifest"
  - id: "agents"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/template-sveltekit/AGENTS.md"
    title: "@happyvertical/smrt-template-sveltekit packages/template-sveltekit/AGENTS.md"
  - id: "agents-2"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/template-sveltekit/agents/cookbook-host.md"
    title: "@happyvertical/smrt-template-sveltekit packages/template-sveltekit/agents/cookbook-host.md"
  - id: "agents-3"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/template-sveltekit/agents/cookbook-workflow-runs.md"
    title: "@happyvertical/smrt-template-sveltekit packages/template-sveltekit/agents/cookbook-workflow-runs.md"
  - id: "agents-4"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/template-sveltekit/agents/m5-browser-gate.md"
    title: "@happyvertical/smrt-template-sveltekit packages/template-sveltekit/agents/m5-browser-gate.md"
  - id: "agents-5"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/template-sveltekit/agents/qa.md"
    title: "@happyvertical/smrt-template-sveltekit packages/template-sveltekit/agents/qa.md"
---

# @happyvertical/smrt-template-sveltekit

## Package

- Directory: `packages/template-sveltekit`
- Private: no
- Object source: `scanner`
- Evidence level: `source-inspected`

## Documentation

- `packages/template-sveltekit/AGENTS.md`
- `packages/template-sveltekit/agents/cookbook-host.md`
- `packages/template-sveltekit/agents/cookbook-workflow-runs.md`
- `packages/template-sveltekit/agents/m5-browser-gate.md`
- `packages/template-sveltekit/agents/qa.md`

## Framework dependencies

- [smrt-agents](/components/smrt-agents.md)
- [smrt-app-cli](/components/smrt-app-cli.md)
- [smrt-app-mcp](/components/smrt-app-mcp.md)
- [smrt-app-runtime](/components/smrt-app-runtime.md)
- [smrt-assets](/components/smrt-assets.md)
- [smrt-attention](/components/smrt-attention.md)
- [smrt-chat](/components/smrt-chat.md)
- [smrt-cli](/components/smrt-cli.md)
- [smrt-commerce](/components/smrt-commerce.md)
- [smrt-config](/components/smrt-config.md)
- [smrt-core](/components/smrt-core.md)
- [smrt-desktop](/components/smrt-desktop.md)
- [smrt-events](/components/smrt-events.md)
- [smrt-inference](/components/smrt-inference.md)
- [smrt-ingestion](/components/smrt-ingestion.md)
- [smrt-inventory](/components/smrt-inventory.md)
- [smrt-jobs](/components/smrt-jobs.md)
- [smrt-languages](/components/smrt-languages.md)
- [smrt-manual](/components/smrt-manual.md)
- [smrt-mcp-openai](/components/smrt-mcp-openai.md)
- [smrt-playbooks](/components/smrt-playbooks.md)
- [smrt-preferences](/components/smrt-preferences.md)
- [smrt-products](/components/smrt-products.md)
- [smrt-profiles](/components/smrt-profiles.md)
- [smrt-projects](/components/smrt-projects.md)
- [smrt-prompts](/components/smrt-prompts.md)
- [smrt-reports](/components/smrt-reports.md)
- [smrt-scanner](/components/smrt-scanner.md)
- [smrt-secrets](/components/smrt-secrets.md)
- [smrt-svelte](/components/smrt-svelte.md)
- [smrt-tags](/components/smrt-tags.md)
- [smrt-tenancy](/components/smrt-tenancy.md)
- [smrt-types](/components/smrt-types.md)
- [smrt-ui](/components/smrt-ui.md)
- [smrt-users](/components/smrt-users.md)
- [smrt-web](/components/smrt-web.md)
- [smrt-workflows](/components/smrt-workflows.md)

## SDK dependencies

- `@happyvertical/spreadsheets`
- `@happyvertical/sql`

## Exports

- `.`
- `./host/CookbookModelPage.svelte`
- `./host/InferenceSettingsPage.svelte`
- `./host/client`
- `./host/generate`
- `./host/i18n`
- `./host/plugin-mode`
- `./host/preferences`
- `./host/server`
- `./host/settings`
- `./host/sveltekit-client`
- `./host/workbook`
- `./i18n/catalog`
- `./i18n/catalogs`
- `./template.config.js`
- `./template/*`

## Models

- `Note` (collection `notes`, extends `SmrtObject`)
- `ReferenceWorkItem` (collection `referenceworkitems`, extends `SmrtObject`)
- `ReferenceWorkItemAsset` (collection `referenceworkitemassets`, extends `SmrtObject`)

## MCP tools

- `archive_referenceworkitems`: archive on `@happyvertical/smrt-template-sveltekit:ReferenceWorkItem`
- `create_referenceworkitems`: create on `@happyvertical/smrt-template-sveltekit:ReferenceWorkItem`
- `delete_referenceworkitems`: delete on `@happyvertical/smrt-template-sveltekit:ReferenceWorkItem`
- `get_notes`: get on `@happyvertical/smrt-template-sveltekit:Note`
- `get_referenceworkitems`: get on `@happyvertical/smrt-template-sveltekit:ReferenceWorkItem`
- `list_notes`: list on `@happyvertical/smrt-template-sveltekit:Note`
- `list_referenceworkitems`: list on `@happyvertical/smrt-template-sveltekit:ReferenceWorkItem`
- `prepareForReview_referenceworkitems`: prepareForReview on `@happyvertical/smrt-template-sveltekit:ReferenceWorkItem`
- `update_referenceworkitems`: update on `@happyvertical/smrt-template-sveltekit:ReferenceWorkItem`
