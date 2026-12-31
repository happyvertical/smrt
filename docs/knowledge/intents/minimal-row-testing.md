---
type: Capability
title: "Cross-package Vitest manifest setup and minimal-row persistence testing"
description: "Use smrtVitestPlugin() in vitest.config.ts for worker-safe cross-package manifest loading and test every model and service against minimal valid rows in isolated SQLite databases."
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
    resource: https://github.com/happyvertical/smrt/blob/4ef80ca31edcb58ee935ccdba37a992e9efd0fe8/packages/vitest/src/index.ts
    path: packages/vitest/src/index.ts
    source_revision: 4ef80ca31edcb58ee935ccdba37a992e9efd0fe8
    title: "packages/vitest/src/index.ts & TESTING_STANDARD.md (smrtVitestPlugin, minimal-row testing)"
---

# Cross-package Vitest manifest setup and minimal-row persistence testing

# Entry point

Configure `plugins: [smrtVitestPlugin()]` from `@happyvertical/smrt-vitest` in `vitest.config.ts` (keeping `hookTimeout === testTimeout`), use isolated in-process SQLite databases (`getTestDatabase()`), and verify both `collection.create(minimalRow)` and domain service methods succeed when optional fields are omitted or null.

# Why not hand-roll it

`smrtVitestPlugin()` propagates manifest registration across Vitest pool workers (`forks` and `threads`) so cross-package relationships resolve reliably, while minimal-row proofs catch hidden non-null assumptions that break generated forms and MCP tools.[^s1]

# Component pages

- [smrt-vitest](/components/smrt-vitest.md)
- [smrt-core](/components/smrt-core.md)


[^s1]: `packages/vitest/src/index.ts` at `4ef80ca31e`: packages/vitest/src/index.ts & TESTING_STANDARD.md (smrtVitestPlugin, minimal-row testing).
