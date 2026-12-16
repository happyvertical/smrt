---
type: Capability
title: "Start an app, build a dashboard, or rebuild a UI shell"
description: "Find the CLI-bundled SvelteKit starter, Cookbook composition, and reusable shell and model-driven screens."
tags:
  - smrt
  - intent
status: draft
generated:
  by: codex/smrt-6015
  at: 2026-12-15T00:00:00Z
  stale_after: 2027-03-15T00:00:00Z
audience: internal
evidence_level: source-inspected
package_version: 0.78.11
sources:
  - id: s1
    resource: https://github.com/happyvertical/smrt/blob/771bc1ac3e06f577e13b1f5d44ba9ef7968e8b6e/packages/cli/src/commands/cookbook/apply.ts
    path: packages/cli/src/commands/cookbook/apply.ts
    source_revision: 771bc1ac3e06f577e13b1f5d44ba9ef7968e8b6e
    title: "Cookbook apply template resolver"
  - id: s2
    resource: https://github.com/happyvertical/smrt/blob/771bc1ac3e06f577e13b1f5d44ba9ef7968e8b6e/packages/smrt-svelte/AGENTS.md
    path: packages/smrt-svelte/AGENTS.md
    source_revision: 771bc1ac3e06f577e13b1f5d44ba9ef7968e8b6e
    title: "Cookbook, shell, and model-driven screens"
---

# Start an app, build a dashboard, or rebuild a UI shell

Start with the [SMRT app guide](https://github.com/happyvertical/smrt/blob/main/agents/start-app.md).

Use `smrt cookbook validate` and `smrt cookbook apply` to scaffold a
recipe-based project. Apply defaults to the CLI-bundled SvelteKit template
(`bundled:sveltekit`). Review [smrt-start](https://github.com/happyvertical/smrt-start)
as a production-shaped reference or explicit template choice.[^s1]

Use `CookbookApp` from `@happyvertical/smrt-svelte/cookbook` for recipe-driven
composition, or use `AppShell` from `@happyvertical/smrt-svelte/app` with
model-driven screens and app-owned routes. Start ordinary edits in the app's
existing guidance and implementation.[^s2]

# Component pages

- [smrt-cli](/components/smrt-cli.md)
- [smrt-svelte](/components/smrt-svelte.md)
- [smrt-app-shell](/components/smrt-app-shell.md)

[^s1]: Cookbook apply template resolver.
[^s2]: Cookbook, shell, and model-driven screens.
