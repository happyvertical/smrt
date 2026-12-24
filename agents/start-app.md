# Start here for SMRT app work

For a new app, a dashboard, or a UI rebuild, inspect the project's existing
models, routes and permissions, then choose the pieces that fit the job.

| Need | Start with |
| --- | --- |
| Scaffold a recipe-based app | Run `smrt cookbook validate <file>`, then `smrt cookbook apply <file> <dir>`. Apply defaults to the CLI-bundled SvelteKit template, `bundled:sveltekit`, built from [template-sveltekit](../packages/template-sveltekit) and its [Cookbook overlay](../packages/template-sveltekit/cookbook-template). |
| Review a production app template | See [smrt-start](https://github.com/happyvertical/smrt-start) for a production-shaped application reference and an explicit git-template option. |
| Plan a Cookbook with an agent | Use [SMRT Kitchen](../plugins/smrt-kitchen/README.md) to choose recipes, edit and validate a Cookbook and apply it in a confirmed folder. The [Cookbook contract](../packages/core/agents/cookbook.md) and [engine](../packages/core/agents/cookbook-engine.md) also support direct use. |
| Render a Cookbook | Use `CookbookApp` from `@happyvertical/smrt-svelte/cookbook` for recipe-driven navigation, routes and screens. See [Cookbook shell integration](../packages/smrt-svelte/agents/cookbook-shell.md). |
| Inspect a dynamic shell example | See [smrt-app-shell](../packages/app-shell) for an installed application host that builds owner-defined sections from a versioned definition. |
| Build or update an app-owned UI | Reuse `AppShell` from `@happyvertical/smrt-svelte/app` and the [model-driven screens](../packages/smrt-svelte/agents/screens.md) for list, detail and edit views. Keep the existing app's routes, session setup, preferences and authorized model exposure as the source of truth. |
| Decide who may do something | `can(person, permission, tenant, { db })` and, for the whole installation, `isInstallationOwner(person, { db })`. See [May this person do this?](../packages/users/README.md#may-this-person-do-this). |

A cookbook seeds the bundled starter. Add production navigation and features
in the app's SvelteKit layout and routes, and declare hosted package models
in `smrt.application.json`. Pass `--runtime-composition` when the app should use
`smrt.cookbook.json` for recipe composition and onboarding. Existing bundled
hosts can adopt the app-owned configuration through [Cookbook graduation](../packages/cli/agents/cookbook-apply.md#graduate-an-existing-bundled-host).

For unrelated architecture and package-fit questions, use
[architecture discovery](architecture-discovery.md). For an ordinary edit in an
existing app, start with its own guidance and the model, page or flow under
change.
