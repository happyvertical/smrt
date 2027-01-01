# Start here for SMRT app work

Read [ADR 0007](../docs/adr/0007-framework-and-application-boundaries.md).
Keep product behavior in the application's repository or its own SDK.
Use the project's existing models, routes and permissions for ordinary edits.

| Need | Start with |
| --- | --- |
| Define an application | Use authored TypeScript, `smrt.config.ts` and application-owned routes. Keep package exposure explicit. |
| Build a UI | Compose [AppShell](../packages/smrt-svelte/src/components/app) and [model-driven screens](../packages/smrt-svelte/agents/screens.md) where useful. The app owns its layout, navigation, pages and platform overrides. |
| Target a platform | Use one platform shell per app. Select [capabilities](../packages/smrt-web/agents/shell-capabilities.md) for trusted and remote UI, execution targets and offline work. A single-user app can use a local tenant without a cloud account. |
| Migrate a legacy mobile app | Review the [mobile retirement checklist](mobile-retirement.md) before replacing Capacitor or Kotlin Multiplatform integrations. |
| Plan a project | Use [SMRT Kitchen](../plugins/smrt-kitchen/README.md) for recipe selection. `smrt cookbook validate <file>` checks a blueprint. |
| Check access | Use `can(person, permission, tenant, { db })` and [installation ownership](../packages/users/README.md#may-this-person-do-this). |

## Recipe scaffolding

`smrt cookbook apply <file> <new-directory>` writes the bundled SvelteKit
starter (`bundled:sveltekit`) and its initial application source. Edit `smrt.config.ts` to change
provider packages and API exposure. Edit `src/lib/application.ts` and the app
routes to change the navigation.
The generated app can build and run after the cookbook file is removed.

The [smrt-start reference](https://github.com/happyvertical/smrt-start) shows
a separate code-first application.

For package fit, use [architecture discovery](architecture-discovery.md).
