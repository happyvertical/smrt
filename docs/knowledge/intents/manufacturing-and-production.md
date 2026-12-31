---
type: Capability
title: "Manufacturing, bills of materials, assemblies, and production runs"
description: "Reach for smrt-manufacturing for industry-neutral bills of materials, assemblies, routing steps, cost rollup, and production runs."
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
    resource: https://github.com/happyvertical/smrt/blob/4ef80ca31edcb58ee935ccdba37a992e9efd0fe8/packages/manufacturing/package.json
    path: packages/manufacturing/package.json
    source_revision: 4ef80ca31edcb58ee935ccdba37a992e9efd0fe8
    title: "packages/manufacturing/package.json (Assembly, BillOfMaterials, ProductionRun)"
---

# Manufacturing, bills of materials, assemblies, and production runs

# Entry point

Use `@happyvertical/smrt-manufacturing` (`Assembly`, `BillOfMaterials`, `BomLine`, `Operation`, `RoutingStep`, `ProductionRun`, `ProductionRunCompletion`) alongside [smrt-products](/components/smrt-products.md) and [smrt-inventory](/components/smrt-inventory.md); recipes `manufacturing.assemblies` and `manufacturing.production`.

# Why not hand-roll it

`Assembly` extends `Product` via STI with inherited exposure and tenancy rules, while `BillOfMaterials` and `ProductionRun` preserve component cost rollups, routing steps, and stock movement integration.[^s1]

# Component pages

- [smrt-manufacturing](/components/smrt-manufacturing.md)
- [smrt-products](/components/smrt-products.md)
- [smrt-inventory](/components/smrt-inventory.md)

# Detection signals

- `regex:CREATE TABLE\s+\w*(bills?_of_materials|bom_lines|production_runs)\b`

[^s1]: `packages/manufacturing/package.json` at `4ef80ca31e`: packages/manufacturing/package.json (Assembly, BillOfMaterials, ProductionRun).
