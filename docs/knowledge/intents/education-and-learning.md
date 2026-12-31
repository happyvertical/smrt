---
type: Capability
title: "Learning catalogs, courses, lessons, and learner work"
description: "Reach for smrt-education for tenant-aware learning catalogs, course bundle imports, learner assignments, and assessment question models."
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
    resource: https://github.com/happyvertical/smrt/blob/4ef80ca31edcb58ee935ccdba37a992e9efd0fe8/packages/education/package.json
    path: packages/education/package.json
    source_revision: 4ef80ca31edcb58ee935ccdba37a992e9efd0fe8
    title: "packages/education/package.json (CatalogResource, recipes education.*)"
---

# Learning catalogs, courses, lessons, and learner work

# Entry point

Use `@happyvertical/smrt-education` (`CatalogProvider`, `CatalogResource`, `CatalogSelection`, `CatalogAcquisition`, question models, and lesson-work services; recipes `education.catalog`, `education.learner`, `education.supervisor`). Keep single-customer or brand-specific curriculum adapters in downstream `src/lib/modules/<domain>/`.

# Why not hand-roll it

`smrt-education` provides tenant-isolated catalog sync, group sharing, course bundle ingestion, and graded/ungraded learner submission workflows with role-gated supervisor review.[^s1]

# Component pages

- [smrt-education](/components/smrt-education.md)
- [smrt-content](/components/smrt-content.md)
- [smrt-profiles](/components/smrt-profiles.md)

# Detection signals

- `regex:CREATE TABLE\s+\w*(course_enrollments|lesson_submissions)\b`

[^s1]: `packages/education/package.json` at `4ef80ca31e`: packages/education/package.json (CatalogResource, recipes education.*).
