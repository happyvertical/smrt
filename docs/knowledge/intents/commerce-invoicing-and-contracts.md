---
type: Capability
title: "Commerce, contracts, invoicing, payments, and tax"
description: "Reach for smrt-commerce for customers, vendors, contracts, integer minor-unit invoices, fulfillments, tax settings, and payment allocations."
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
    resource: https://github.com/happyvertical/smrt/blob/4ef80ca31edcb58ee935ccdba37a992e9efd0fe8/packages/commerce/package.json
    path: packages/commerce/package.json
    source_revision: 4ef80ca31edcb58ee935ccdba37a992e9efd0fe8
    title: "packages/commerce/package.json & models (Invoice, InvoiceLineItem, Customer, Contract)"
---

# Commerce, contracts, invoicing, payments, and tax

# Entry point

Use `@happyvertical/smrt-commerce` for `Customer`, `Vendor`, `Contract`, `Invoice`, `InvoiceLineItem`, `Fulfillment`, `Payment`, `PaymentAllocation`, `TaxSettings`, and `TaxComponent`, paired with [smrt-profiles](/components/smrt-profiles.md) for contact identity and [smrt-ledgers](/components/smrt-ledgers.md) for journal postings. Recipes include `commerce.customers`, `commerce.vendors`, `commerce.agreements`, `commerce.estimates`, `commerce.invoicing`, `commerce.fulfillment`, and `commerce.sales`.

# Why not hand-roll it

`Invoice` and `InvoiceLineItem` store all monetary totals, unit prices, discounts, and tax components in integer minor units with deterministic tax rounding scopes, write-through `Profile` contact projection on `Customer`/`Vendor`, and payment allocation tracking across partial payments and disputes.[^s1]

# Component pages

- [smrt-commerce](/components/smrt-commerce.md)
- [smrt-profiles](/components/smrt-profiles.md)
- [smrt-ledgers](/components/smrt-ledgers.md)

# Detection signals

- `regex:CREATE TABLE\s+\w*(invoices?|invoice_line_items?)\b`
- `decimal-field:*_subtotal`
- `decimal-field:*_tax_total`

[^s1]: `packages/commerce/package.json` at `4ef80ca31e`: packages/commerce/package.json & models (Invoice, InvoiceLineItem, Customer, Contract).
