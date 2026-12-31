---
type: Capability
title: "Bookings, appointments, and operator-managed reservations"
description: "Reach for smrt-bookings for operator-managed service reservations, booking window resolution, and conflict-checked scheduling."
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
    resource: https://github.com/happyvertical/smrt/blob/4ef80ca31edcb58ee935ccdba37a992e9efd0fe8/packages/bookings/src/index.ts
    path: packages/bookings/src/index.ts
    source_revision: 4ef80ca31edcb58ee935ccdba37a992e9efd0fe8
    title: "packages/bookings/src/index.ts (BookingService, resolveBookingWindow, BookingError)"
---

# Bookings, appointments, and operator-managed reservations

# Entry point

Use `BookingService` and `resolveBookingWindow()` from `@happyvertical/smrt-bookings` for operator-managed service reservations, slot availability checks, and booking lifecycle transitions, integrating with [smrt-events](/components/smrt-events.md) and [smrt-profiles](/components/smrt-profiles.md).

# Why not hand-roll it

`BookingService` centralizes reservation window validation, timezone-safe boundary checks, overlapping reservation detection, and tracked booking schema migrations (`migrateBookingsV1`, `migrateBookingsV2`).[^s1]

# Component pages

- [smrt-bookings](/components/smrt-bookings.md)
- [smrt-events](/components/smrt-events.md)
- [smrt-profiles](/components/smrt-profiles.md)

# Detection signals

- `regex:CREATE TABLE\s+\w*(bookings?|reservations?|appointment_slots?)\b`

[^s1]: `packages/bookings/src/index.ts` at `4ef80ca31e`: packages/bookings/src/index.ts (BookingService, resolveBookingWindow, BookingError).
