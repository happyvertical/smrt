---
type: Capability
title: "Timesheets, attendance punches, breaks, and reimbursable expenses"
description: "Reach for smrt-timesheets and smrt-expenses for attendance punches, breaks, approvals, corrections, and immutable charge/compensation snapshots."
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
    resource: https://github.com/happyvertical/smrt/blob/4ef80ca31edcb58ee935ccdba37a992e9efd0fe8/packages/timesheets/package.json
    path: packages/timesheets/package.json
    source_revision: 4ef80ca31edcb58ee935ccdba37a992e9efd0fe8
    title: "packages/timesheets/package.json (AttendancePunch, AttendanceCorrection, timesheets.time-entries)"
---

# Timesheets, attendance punches, breaks, and reimbursable expenses

# Entry point

Use `@happyvertical/smrt-timesheets` (`AttendancePunch`, `AttendanceBreak`, `AttendanceSegment`, `AttendanceCorrection`, `AttendanceReplay`; recipe `timesheets.time-entries`) and `@happyvertical/smrt-expenses` for reimbursable expense tracking.

# Why not hand-roll it

`smrt-timesheets` records append-only punches and corrections with replayable segment derivation and immutable labour valuation snapshots so historical payroll or billing rates never drift when employment terms change.[^s1]

# Component pages

- [smrt-timesheets](/components/smrt-timesheets.md)
- [smrt-expenses](/components/smrt-expenses.md)
- [smrt-projects](/components/smrt-projects.md)

# Detection signals

- `regex:CREATE TABLE\s+\w*(timesheets?|time_entries|attendance_punches)\b`

[^s1]: `packages/timesheets/package.json` at `4ef80ca31e`: packages/timesheets/package.json (AttendancePunch, AttendanceCorrection, timesheets.time-entries).
