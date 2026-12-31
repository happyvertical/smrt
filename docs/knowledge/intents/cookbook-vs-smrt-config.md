---
type: Capability
title: "Cookbook initial scaffolding versus smrt.config.ts ongoing app definition"
description: "Use *.cookbook.json strictly for initial project scaffolding (or opt-in mutable cookbookHostVite apps), and use smrt.config.ts + TypeScript source as the ongoing definition of code-first apps."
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
    resource: https://github.com/happyvertical/smrt/blob/4ef80ca31edcb58ee935ccdba37a992e9efd0fe8/CONTEXT.md
    path: CONTEXT.md
    source_revision: 4ef80ca31edcb58ee935ccdba37a992e9efd0fe8
    title: "CONTEXT.md & docs/content/standards.md (Cookbook lifecycle boundary)"
---

# Cookbook initial scaffolding versus smrt.config.ts ongoing app definition

# Entry point

Reserve `*.cookbook.json` for initial scaffolding (`smrt kitchen`, `smrt cookbook validate`, `smrt cookbook apply`). Once scaffolded, a code-first SMRT application is defined ongoing by `smrt.config.ts` (`defineConfig()` from `@happyvertical/smrt-config`), `vite.config.ts` (`smrt({ expose })` from `@happyvertical/smrt-core/vite`), and authored TypeScript under `src/lib/objects/` and `src/lib/modules/<domain>/`. Only opt-in mutable no-code hosts mount `cookbookHostVite()` / `createCookbookApplication()` and reconcile journal drift via `smrt cookbook status` and `smrt cookbook export`.

# Why not hand-roll it

Treating `smrt.cookbook.json` as both a starter blueprint and an implicit ongoing REST exposure override creates split-brain drift between `smrt.config.ts`, authored TypeScript models, and live `_smrt_app_model_changes` journals.[^s1]

# Component pages

- [smrt-cli](/components/smrt-cli.md)
- [smrt-config](/components/smrt-config.md)
- [smrt-core](/components/smrt-core.md)
- [smrt-template-sveltekit](/components/smrt-template-sveltekit.md)


[^s1]: `CONTEXT.md` at `4ef80ca31e`: CONTEXT.md & docs/content/standards.md (Cookbook lifecycle boundary).
