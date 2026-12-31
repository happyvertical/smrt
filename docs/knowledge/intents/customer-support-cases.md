---
type: Capability
title: "Customer support cases, triage, SLA targets, and service time"
description: "Reach for smrt-support for channel-neutral support cases, lifecycle events, AI triage runs, SLA targets, and billable/non-billable service time."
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
    resource: https://github.com/happyvertical/smrt/blob/4ef80ca31edcb58ee935ccdba37a992e9efd0fe8/packages/support/package.json
    path: packages/support/package.json
    source_revision: 4ef80ca31edcb58ee935ccdba37a992e9efd0fe8
    title: "packages/support/package.json (SupportCase, SupportCaseEvent, ServiceTimeEntry)"
---

# Customer support cases, triage, SLA targets, and service time

# Entry point

Use `@happyvertical/smrt-support` (`SupportCase`, `SupportCaseEvent`, `SupportAiRun`, `ServiceTimeEntry`; recipe `support.tickets`), paired with `@happyvertical/smrt-support-contract` / `@happyvertical/smrt-product-kit` for in-app support proxies and [smrt-messages](/components/smrt-messages.md) for omnichannel replies.

# Why not hand-roll it

`SupportCase` unifies channel-neutral intake, append-only `SupportCaseEvent` audit timelines, tracked `SupportAiRun` triage, SLA target tracking, and `ServiceTimeEntry` accounting.[^s1]

# Component pages

- [smrt-support](/components/smrt-support.md)
- [smrt-messages](/components/smrt-messages.md)
- [smrt-profiles](/components/smrt-profiles.md)

# Detection signals

- `regex:CREATE TABLE\s+\w*(support_cases|support_tickets)\b`

[^s1]: `packages/support/package.json` at `4ef80ca31e`: packages/support/package.json (SupportCase, SupportCaseEvent, ServiceTimeEntry).
