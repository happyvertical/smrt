---
type: Capability
title: "Declarative SMRT package mounting with smrt add, remove, and doctor --packages"
description: "Use smrt add, smrt remove, and smrt doctor --packages to declaratively mount, unwire, and verify @happyvertical/smrt-* packages in downstream apps."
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
    resource: https://github.com/happyvertical/smrt/blob/4ef80ca31edcb58ee935ccdba37a992e9efd0fe8/packages/cli/agents/package-management.md
    path: packages/cli/agents/package-management.md
    source_revision: 4ef80ca31edcb58ee935ccdba37a992e9efd0fe8
    title: "packages/cli/agents/package-management.md (smrt add, smrt remove, smrt doctor --packages)"
---

# Declarative SMRT package mounting with smrt add, remove, and doctor --packages

# Entry point

Run `smrt add @happyvertical/smrt-<pkg>` (plan by default; `--apply` to install and wire `consumer.packages` in `smrt.config.ts`), `smrt remove @happyvertical/smrt-<pkg> --apply` (plan by default without `--apply`) to unwire cleanly without leaving stale `.smrt/manifest.json` entries, and `smrt doctor --packages` to audit mounted SMRT dependencies.

# Why not hand-roll it

Manual package wiring across `package.json`, `smrt.config.ts`, SvelteKit routes, and `.smrt/` manifests is error-prone and leaves stale manifest objects behind on removal; `smrt add` and `smrt remove` keep dependency and manifest state synchronized.[^s1]

# Component pages

- [smrt-cli](/components/smrt-cli.md)
- [smrt-config](/components/smrt-config.md)
- [smrt-core](/components/smrt-core.md)


[^s1]: `packages/cli/agents/package-management.md` at `4ef80ca31e`: packages/cli/agents/package-management.md (smrt add, smrt remove, smrt doctor --packages).
