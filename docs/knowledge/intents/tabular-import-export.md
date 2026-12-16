---
type: Capability
title: "Import or export tabular data (CSV, spreadsheets)"
description: "Use the SMRT collection CSV flow, the SDK workbook reader, or SMRT workbook import and proof."
tags:
  - smrt
  - intent
status: draft
generated:
  by: codex/smrt-4914
  at: 2026-12-15T12:00:00Z
stale_after: 2027-03-15T12:00:00Z
audience: internal
evidence_level: source-inspected
sources:
  - id: s1
    resource: https://github.com/happyvertical/smrt/blob/b8f0570eedd0a959fbb9f224b988c9557049dc1f/packages/smrt-svelte/agents/import-export.md
    path: packages/smrt-svelte/agents/import-export.md
    source_revision: b8f0570eedd0a959fbb9f224b988c9557049dc1f
    title: "SMRT Svelte import/export module"
---

# Import or export tabular data

For CSV in a collection UI, use `ImportExport` from
`@happyvertical/smrt-svelte/import-export`. It maps columns, validates rows
against field policy before writing, reports row failures, and exports
spreadsheet-safe CSV. For CSV parsing and formatting outside the component,
use the same package's headless `@happyvertical/smrt-svelte/import-export/csv`
entry point. See [smrt-svelte](/components/smrt-svelte.md).

For reading an XLSX workbook, use `getSpreadsheets` from
`@happyvertical/spreadsheets`. The reader call is
`(await getSpreadsheets({ type: 'xlsx' })).read(input)`.
Query SDK discovery for the current catalog, local package version, and tested
example. For applying an approved workbook plan and proving the resulting
application writes, see
[Workbook import and proof](/intents/workbook-import.md).

An import of `xlsx`, `exceljs`, `papaparse` or `csv-parse` prompts a reuse
review. Compare exact operation and format requirements before replacing it.
