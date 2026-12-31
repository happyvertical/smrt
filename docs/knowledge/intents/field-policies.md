---
type: Capability
title: "Tenant field overrides, visibility tiers, defaults, and form customization"
description: "Reach for smrt-fields for layered per-tenant field policies (required, read-only, visibility tiers, defaults, labels, help text) and form customization."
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
    resource: https://github.com/happyvertical/smrt/blob/4ef80ca31edcb58ee935ccdba37a992e9efd0fe8/packages/fields/package.json
    path: packages/fields/package.json
    source_revision: 4ef80ca31edcb58ee935ccdba37a992e9efd0fe8
    title: "packages/fields/package.json (FieldPolicy, FieldPolicyResolver, fields.form-customization)"
---

# Tenant field overrides, visibility tiers, defaults, and form customization

# Entry point

Use `@happyvertical/smrt-fields` (`FieldPolicy`, `FieldPolicyCollection`, `FieldPolicySuggestion`, `FieldUsageCounter`, `FieldPolicyResolver`; recipe `fields.form-customization`) and `@happyvertical/smrt-preferences` for per-user layout deltas.

# Why not hand-roll it

`FieldPolicyResolver` layers tenant overrides over manifest field metadata without weakening framework invariants (`CONFIG_REQUIRED_FIELD_LOOSENED`), while keeping user UI layout preferences separate from tenant schema rules.[^s1]

# Component pages

- [smrt-fields](/components/smrt-fields.md)
- [smrt-preferences](/components/smrt-preferences.md)

# Detection signals

- `regex:CREATE TABLE\s+\w*(field_overrides|custom_field_policies)\b`

[^s1]: `packages/fields/package.json` at `4ef80ca31e`: packages/fields/package.json (FieldPolicy, FieldPolicyResolver, fields.form-customization).
