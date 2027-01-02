---
type: "Component"
title: "@happyvertical/smrt-expenses"
description: "Expense records for the smrt framework - reviewed costs against a cost object, deduplicated receipts, and commitment drawdown"
status: "stable"
generated:
  by: "smrt/scripts/generate-knowledge-okf.ts"
  at: "2026-12-31T01:36:48Z"
audience: "internal"
evidence_level: "source-inspected"
source_revision: "sha256:95175d5826883051bbe5e5a8c348a2d7e432db98203e4e16e340536d3dbea439"
sources:
  - id: "manifest"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/expenses/package.json"
    title: "@happyvertical/smrt-expenses package manifest"
  - id: "agents"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/expenses/AGENTS.md"
    title: "@happyvertical/smrt-expenses packages/expenses/AGENTS.md"
  - id: "agents-2"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/expenses/agents/allocation-test-matrix.md"
    title: "@happyvertical/smrt-expenses packages/expenses/agents/allocation-test-matrix.md"
  - id: "agents-3"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/expenses/agents/expense-ui.md"
    title: "@happyvertical/smrt-expenses packages/expenses/agents/expense-ui.md"
  - id: "agents-4"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/expenses/agents/financial-facts-test-matrix.md"
    title: "@happyvertical/smrt-expenses packages/expenses/agents/financial-facts-test-matrix.md"
  - id: "agents-5"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/expenses/agents/reviewed-allocations.md"
    title: "@happyvertical/smrt-expenses packages/expenses/agents/reviewed-allocations.md"
---

# @happyvertical/smrt-expenses

## Package

- Directory: `packages/expenses`
- Private: no
- Object source: `domain-artifact`
- Evidence level: `source-inspected`

## Documentation

- `packages/expenses/AGENTS.md`
- `packages/expenses/agents/allocation-test-matrix.md`
- `packages/expenses/agents/expense-ui.md`
- `packages/expenses/agents/financial-facts-test-matrix.md`
- `packages/expenses/agents/reviewed-allocations.md`

## Framework dependencies

- [smrt-assets](/components/smrt-assets.md)
- [smrt-commerce](/components/smrt-commerce.md)
- [smrt-core](/components/smrt-core.md)
- [smrt-tenancy](/components/smrt-tenancy.md)
- [smrt-types](/components/smrt-types.md)
- [smrt-ui](/components/smrt-ui.md)
- [smrt-users](/components/smrt-users.md)
- [smrt-vitest](/components/smrt-vitest.md)

## Exports

- `.`
- `./i18n/catalog`
- `./i18n/catalogs`
- `./manifest`
- `./manifest.json`
- `./playground`
- `./smrt-knowledge.json`
- `./svelte`
- `./ui`

## Models

- `Billings` (collection `expenseallocationbillings`, extends `SmrtCollection`)
- `Expense` (collection `expenses`, extends `SmrtObject`)
- `ExpenseAllocationBilling` (collection `expenseallocationbillings`, extends `SmrtObject`)
- `ExpenseAllocationPortion` (collection `expenseallocationportions`, extends `SmrtObject`)
- `ExpenseAllocationRevision` (collection `expenseallocationrevisions`, extends `SmrtObject`)
- `ExpenseCollection` (collection `expenses`, extends `SmrtCollection`)
- `ExpenseReceipt` (collection `expensereceipts`, extends `SmrtObject`)
- `ExpenseReceiptCollection` (collection `expensereceipts`, extends `SmrtJunction`)
- `Portions` (collection `expenseallocationportions`, extends `SmrtCollection`)
- `Revisions` (collection `expenseallocationrevisions`, extends `SmrtCollection`)
