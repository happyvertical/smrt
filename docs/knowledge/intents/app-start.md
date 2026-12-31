---
type: Capability
title: "Start an app, build a dashboard, or rebuild a UI shell"
description: "Build application-owned screens, choose a platform shell and use Cookbooks at design time."
tags:
  - smrt
  - intent
status: draft
generated:
  by: codex/smrt-6015
  at: 2026-12-15T00:00:00Z
stale_after: 2027-03-30T00:00:00Z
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

Keep product policy, navigation and reusable product SDKs downstream.
Use one platform shell per app and choose local or remote execution separately.
[ADR 0007](https://github.com/happyvertical/smrt/blob/main/docs/adr/0007-framework-and-application-boundaries.md)
defines ownership.

Use Cookbooks for planning and generation only. The current bundled
`smrt cookbook apply` starter still includes a legacy host.[^s1]
Compose `AppShell` from `@happyvertical/smrt-svelte/app` and model-driven
screens with app-owned routes.[^s2]

# Component pages

- [smrt-cli](/components/smrt-cli.md)
- [smrt-svelte](/components/smrt-svelte.md)

[^s1]: Cookbook apply template resolver.
[^s2]: Cookbook, shell, and model-driven screens.
