# Start here for SMRT app work

Read [ADR 0007](../docs/adr/0007-framework-and-application-boundaries.md).
Keep product behavior in the application's repository or its own SDK.
Use the project's existing models, routes and permissions for ordinary edits.

| Need | Start with |
| --- | --- |
| Define an application | Use authored TypeScript, `smrt.config.ts` and application-owned routes. Keep package exposure explicit. |
| Build a UI | Compose [AppShell](../packages/smrt-svelte/src/components/app) and [model-driven screens](../packages/smrt-svelte/agents/screens.md) where useful. The app owns its layout, navigation, pages and platform overrides. |
| Target a platform | Use one platform shell per app. Decide separately whether the app runs locally, connects to a remote server or offers both. |
| Plan a project | Use [SMRT Kitchen](../plugins/smrt-kitchen/README.md) for recipe selection. `smrt cookbook validate <file>` checks a blueprint. |
| Check access | Use `can(person, permission, tenant, { db })` and [installation ownership](../packages/users/README.md#may-this-person-do-this). |

## Current starter limitations

A cookbook is a design-time input only. After generation the app must build
and run without a cookbook or runtime cookbook packages. Today
`smrt cookbook apply` defaults to `bundled:sveltekit`, which still includes a
live host even with `smrt.application.json`. The separate
[smrt-start](https://github.com/happyvertical/smrt-start) reference also has
file-driven paths. Do not extend these dependencies or use the legacy
builder in `packages/app-shell` as a framework starting point.

For package fit, use [architecture discovery](architecture-discovery.md).
