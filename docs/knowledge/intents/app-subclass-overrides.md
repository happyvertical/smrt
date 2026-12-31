---
type: Capability
title: "Same-name application subclass overrides"
description: "Specialize or harden an upstream @smrt() model in a downstream app using a same-name replaceParent subclass instead of copying or forking the package."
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
    resource: https://github.com/happyvertical/smrt/blob/4ef80ca31edcb58ee935ccdba37a992e9efd0fe8/packages/core/agents/app-subclasses.md
    path: packages/core/agents/app-subclasses.md
    source_revision: 4ef80ca31edcb58ee935ccdba37a992e9efd0fe8
    title: "packages/core/agents/app-subclasses.md (replaceParent same-name subclasses)"
---

# Same-name application subclass overrides

# Entry point

Declare a same-name subclass with `@smrt({ replaceParent: true })` under `src/lib/objects/overrides/` (re-exported from `src/lib/objects/index.ts`), or scaffold it via the `harden-smrt-class` tool in `@happyvertical/smrt-dev-mcp`, then apply constraints with `smrt db:migrate`.

# Why not hand-roll it

`replaceParent: true` keeps the upstream physical table, collection APIs, relationships, and STI lineage intact while enforcing `CONFIG_REQUIRED_FIELD_LOOSENED` so an app can tighten constraints (`required: true`) without breaking upstream services.[^s1]

# Component pages

- [smrt-core](/components/smrt-core.md)
- [smrt-dev-mcp](/components/smrt-dev-mcp.md)


[^s1]: `packages/core/agents/app-subclasses.md` at `4ef80ca31e`: packages/core/agents/app-subclasses.md (replaceParent same-name subclasses).
