---
type: Capability
title: "Double-entry accounting ledgers, journals, and account postings"
description: "Reach for smrt-ledgers for balanced double-entry accounting ledgers, chart of accounts, journals, and immutable journal entries."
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
    resource: https://github.com/happyvertical/smrt/blob/4ef80ca31edcb58ee935ccdba37a992e9efd0fe8/packages/ledgers/package.json
    path: packages/ledgers/package.json
    source_revision: 4ef80ca31edcb58ee935ccdba37a992e9efd0fe8
    title: "packages/ledgers/package.json (Ledger, Account, Journal, JournalEntry)"
---

# Double-entry accounting ledgers, journals, and account postings

# Entry point

Use `@happyvertical/smrt-ledgers` (`Ledger`, `Account`, `Journal`, `JournalEntry`; recipe `ledgers.bookkeeping`) for double-entry bookkeeping and revenue/payment journal postings from [smrt-commerce](/components/smrt-commerce.md).

# Why not hand-roll it

`smrt-ledgers` enforces balanced debit/credit `JournalEntry` postings in integer minor units, isolated from messaging `Account` tables and tenant-scoped across accounts and journals.[^s1]

# Component pages

- [smrt-ledgers](/components/smrt-ledgers.md)
- [smrt-commerce](/components/smrt-commerce.md)

# Detection signals

- `regex:CREATE TABLE\s+\w*(journal_entries|ledger_accounts)\b`

[^s1]: `packages/ledgers/package.json` at `4ef80ca31e`: packages/ledgers/package.json (Ledger, Account, Journal, JournalEntry).
