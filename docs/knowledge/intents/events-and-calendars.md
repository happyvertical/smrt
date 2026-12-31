---
type: Capability
title: "Calendar events, series, participants, and venues"
description: "Reach for smrt-events and smrt-places for hierarchical calendar events, recurring series, participant rosters, and venue links."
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
    resource: https://github.com/happyvertical/smrt/blob/4ef80ca31edcb58ee935ccdba37a992e9efd0fe8/packages/events/package.json
    path: packages/events/package.json
    source_revision: 4ef80ca31edcb58ee935ccdba37a992e9efd0fe8
    title: "packages/events/package.json & Event models"
---

# Calendar events, series, participants, and venues

# Entry point

Use `@happyvertical/smrt-events` (`Event`, `EventSeries`, `EventParticipant`, `EventType`, `EventAsset`, recipe `events.calendar`) together with `@happyvertical/smrt-places` (`Place`) and `@happyvertical/smrt-profiles` (`Profile`). Note: for in-process domain pub/sub or outbound HTTP webhooks, use [webhooks-and-events](/intents/webhooks-and-events.md) instead.

# Why not hand-roll it

`Event` handles hierarchical parent/child events, `EventSeries` recurrence groupings, noun-specific `EventAsset` ownership joins, and tenant-scoped `EventParticipant` + `Place` relationships out of the box.[^s1]

# Component pages

- [smrt-events](/components/smrt-events.md)
- [smrt-places](/components/smrt-places.md)
- [smrt-profiles](/components/smrt-profiles.md)

# Detection signals

- `regex:CREATE TABLE\s+\w*(event_series|event_participants)\b`
- `import:ical-generator`

[^s1]: `packages/events/package.json` at `4ef80ca31e`: packages/events/package.json & Event models.
