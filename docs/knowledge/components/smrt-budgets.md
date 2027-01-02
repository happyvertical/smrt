---
type: "Component"
title: "@happyvertical/smrt-budgets"
description: "Planned-money budgets for the smrt framework: approval-bound revisions, a deny-by-default spend check, and committed/spent/remaining positions"
status: "stable"
generated:
  by: "smrt/scripts/generate-knowledge-okf.ts"
  at: "2026-12-31T01:36:48Z"
audience: "internal"
evidence_level: "source-inspected"
source_revision: "sha256:76911a57dd674f5a915e0850c73f974d48ea52c526c7cd4a67f5ba02ca5b8a59"
sources:
  - id: "manifest"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/budgets/package.json"
    title: "@happyvertical/smrt-budgets package manifest"
  - id: "agents"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/budgets/AGENTS.md"
    title: "@happyvertical/smrt-budgets packages/budgets/AGENTS.md"
  - id: "agents-2"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/budgets/README.md"
    title: "@happyvertical/smrt-budgets packages/budgets/README.md"
---

# @happyvertical/smrt-budgets

## Package

- Directory: `packages/budgets`
- Private: no
- Object source: `domain-artifact`
- Evidence level: `source-inspected`

## Documentation

- `packages/budgets/AGENTS.md`
- `packages/budgets/README.md`

## Framework dependencies

- [smrt-approvals](/components/smrt-approvals.md)
- [smrt-commerce](/components/smrt-commerce.md)
- [smrt-core](/components/smrt-core.md)
- [smrt-expenses](/components/smrt-expenses.md)
- [smrt-profiles](/components/smrt-profiles.md)
- [smrt-scanner](/components/smrt-scanner.md)
- [smrt-tenancy](/components/smrt-tenancy.md)
- [smrt-types](/components/smrt-types.md)
- [smrt-users](/components/smrt-users.md)
- [smrt-vitest](/components/smrt-vitest.md)

## Exports

- `.`
- `./i18n/catalog`
- `./i18n/catalogs`
- `./manifest`
- `./manifest.json`
- `./smrt-knowledge.json`

## Models

- `Budget` (collection `budgets`, extends `SmrtPolymorphicAssociation`)
- `BudgetCollection` (collection `budgets`, extends `SmrtCollection`)
- `BudgetCommitment` (collection `budgetcommitments`, extends `SmrtObject`)
- `BudgetCommitmentCollection` (collection `budgetcommitments`, extends `SmrtCollection`)

## MCP tools

- `budget_get`: get on `@happyvertical/smrt-budgets:Budget`
- `budget_list`: list on `@happyvertical/smrt-budgets:Budget`
- `budgetcollection_budgetposition`: budgetPosition on `@happyvertical/smrt-budgets:BudgetCollection`
- `budgetcollection_closebudget`: closeBudget on `@happyvertical/smrt-budgets:BudgetCollection`
- `budgetcollection_createbudget`: createBudget on `@happyvertical/smrt-budgets:BudgetCollection`
- `budgetcollection_decidebudget`: decideBudget on `@happyvertical/smrt-budgets:BudgetCollection`
- `budgetcollection_linkcommitment`: linkCommitment on `@happyvertical/smrt-budgets:BudgetCollection`
- `budgetcollection_mayspend`: maySpend on `@happyvertical/smrt-budgets:BudgetCollection`
- `budgetcollection_requestbudgetapproval`: requestBudgetApproval on `@happyvertical/smrt-budgets:BudgetCollection`
- `budgetcollection_revisebudget`: reviseBudget on `@happyvertical/smrt-budgets:BudgetCollection`
- `budgetcollection_unlinkcommitment`: unlinkCommitment on `@happyvertical/smrt-budgets:BudgetCollection`
- `budgetcommitment_get`: get on `@happyvertical/smrt-budgets:BudgetCommitment`
- `budgetcommitment_list`: list on `@happyvertical/smrt-budgets:BudgetCommitment`
