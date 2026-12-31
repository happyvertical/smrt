---
type: Capability
title: "Human resources, employment terms, and expiring qualifications"
description: "Reach for smrt-human-resources for dated employment records, role/standing changes, and expiring staff qualifications."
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
    resource: https://github.com/happyvertical/smrt/blob/4ef80ca31edcb58ee935ccdba37a992e9efd0fe8/packages/human-resources/package.json
    path: packages/human-resources/package.json
    source_revision: 4ef80ca31edcb58ee935ccdba37a992e9efd0fe8
    title: "packages/human-resources/package.json (Employment, EmploymentTerm, Qualification)"
---

# Human resources, employment terms, and expiring qualifications

# Entry point

Use `@happyvertical/smrt-human-resources` (`Employment`, `EmploymentTerm`, `EmploymentChange`, `Qualification`, `HeldQualification`; recipes `human-resources.people`, `human-resources.qualifications`) linked to [smrt-profiles](/components/smrt-profiles.md).

# Why not hand-roll it

`Employment` separates person identity (`Profile`) from effective-dated `EmploymentTerm` and `EmploymentChange` history plus expiring `HeldQualification` compliance records.[^s1]

# Component pages

- [smrt-human-resources](/components/smrt-human-resources.md)
- [smrt-profiles](/components/smrt-profiles.md)
- [smrt-timesheets](/components/smrt-timesheets.md)

# Detection signals

- `regex:CREATE TABLE\s+\w*(employment_terms|held_qualifications)\b`

[^s1]: `packages/human-resources/package.json` at `4ef80ca31e`: packages/human-resources/package.json (Employment, EmploymentTerm, Qualification).
