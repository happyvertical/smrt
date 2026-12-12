---
type: "Component"
title: "@happyvertical/smrt-webhooks"
description: "Outbound webhook subscriptions, signed delivery, and durable retries"
status: "stable"
generated:
  by: "smrt/scripts/generate-knowledge-okf.ts"
  at: "2026-12-06T07:20:15Z"
audience: "internal"
evidence_level: "source-inspected"
source_revision: "sha256:1b32f6917f24c6e65daf8fa9aebb53bd909e0b3ea6a14159be4802f7c48087c8"
sources:
  - id: "manifest"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/webhooks/package.json"
    title: "@happyvertical/smrt-webhooks package manifest"
  - id: "agents"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/webhooks/AGENTS.md"
    title: "@happyvertical/smrt-webhooks packages/webhooks/AGENTS.md"
---

# @happyvertical/smrt-webhooks

## Package

- Directory: `packages/webhooks`
- Private: no
- Object source: `domain-artifact`
- Evidence level: `source-inspected`

## Documentation

- `packages/webhooks/AGENTS.md`

## Framework dependencies

- [smrt-core](/components/smrt-core.md)
- [smrt-jobs](/components/smrt-jobs.md)
- [smrt-tenancy](/components/smrt-tenancy.md)
- [smrt-ui](/components/smrt-ui.md)
- [smrt-vitest](/components/smrt-vitest.md)

## SDK dependencies

- `@happyvertical/sql`

## Exports

- `.`
- `./admin`
- `./i18n/catalog`
- `./i18n/catalogs`
- `./manifest`
- `./manifest.json`
- `./svelte`

## Models

- `WebhookCursor` (collection `webhookcursors`, extends `SmrtObject`)
- `WebhookDelivery` (collection `webhookdeliveries`, extends `SmrtObject`)
- `WebhookDeliveryCollection` (collection `webhookdeliveries`, extends `SmrtCollection`)
- `WebhookDeliveryTask` (collection `webhookdeliverytasks`, extends `SmrtObject`)
- `WebhookSubscription` (collection `webhooksubscriptions`, extends `SmrtObject`)
- `WebhookSubscriptionCollection` (collection `webhooksubscriptions`, extends `SmrtCollection`)
