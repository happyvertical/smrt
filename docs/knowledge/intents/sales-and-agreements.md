---
type: Capability
title: "Sales pipeline, CRM, agreements, referrals, and commissions"
description: "Reach for smrt-sales for modular CRM pipelines, agreement execution, referral intake, and commission calculations (replacing deprecated smrt-affiliates)."
tags:
  - smrt
  - intent
status: draft
generated:
  by: antigravity/smrt-6629
  at: 2026-12-30T00:00:00Z
stale_after: 2027-03-30T00:00:00Z
audience: internal
evidence_level: source-inspected
package_version: 0.81.0
sources:
  - id: s1
    resource: https://github.com/happyvertical/smrt/blob/4ef80ca31edcb58ee935ccdba37a992e9efd0fe8/packages/sales/package.json
    path: packages/sales/package.json
    source_revision: 4ef80ca31edcb58ee935ccdba37a992e9efd0fe8
    title: "packages/sales/package.json (./crm, ./agreements, ./referrals, ./commissions)"
---

# Sales pipeline, CRM, agreements, referrals, and commissions

# Entry point

Use `@happyvertical/smrt-sales` (`./crm`, `./agreements`, `./referrals`, `./commissions`; models `Agreement`, `AgreementExecution`, `AgreementExecutionEvent`, `ExecutedAgreement`; recipe `sales.pipeline`). Never add new imports of deprecated `@happyvertical/smrt-affiliates`.

# Why not hand-roll it

`smrt-sales` separates pre-contract CRM pipeline, auditable agreement execution state machines, and neutral referral/commission ledgers before handing off billing to `smrt-commerce`.[^s1]

# Component pages

- [smrt-sales](/components/smrt-sales.md)
- [smrt-commerce](/components/smrt-commerce.md)
- [smrt-profiles](/components/smrt-profiles.md)

# Detection signals

- `regex:CREATE TABLE\s+\w*(sales_opportunities|commission_payouts)\b`

[^s1]: `packages/sales/package.json` at `4ef80ca31e`: packages/sales/package.json (./crm, ./agreements, ./referrals, ./commissions).
