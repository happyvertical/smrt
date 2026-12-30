# SMRT context map

SMRT is a multi-context monorepo. Use this map to find the package-level contracts and any domain glossaries relevant to a change. Context-specific `CONTEXT.md` files and ADR directories are added lazily as terminology and decisions are resolved.

| Context | Packages | Domain sources |
| --- | --- | --- |
| Framework foundations | `core`, `config`, `cli`, `types`, `scanner`, `tenancy`, `inference`, `vitest` | Package `AGENTS.md` files, [`docs/adr/0003-smrt-add-declarative-package-install.md`](docs/adr/0003-smrt-add-declarative-package-install.md) |
| AI inference | `core` (tiers, seams, usage), `inference` (`@happyvertical/smrt-inference`: chains, fusions, bindings, settings, hosted gate), `prompts`, `secrets`, `features`, `subscriptions` | [Inference guide](docs/content/inference.md), [`packages/inference/AGENTS.md`](packages/inference/AGENTS.md), [`packages/core/agents/inference.md`](packages/core/agents/inference.md) |
| Job orchestration | `harness` (job and workspace contracts, in-process foreman, CLI worker adapters), `agents` (run sessions/attempts), `chat` (principal-bound headless turns), `inference` (CLI runner) | [Harness guide](packages/harness/README.md) |
| Agent runtime, identity, and communications | `agents`, `approvals`, `jobs`, `users`, `profiles`, `personas`, `messages`, `chat`, `secrets`, `vault-relay` | [`packages/messages/CONTEXT.md`](packages/messages/CONTEXT.md), package `AGENTS.md` files, [`docs/adr/0001-persona-scoped-messaging.md`](docs/adr/0001-persona-scoped-messaging.md) |
| Content and media | `content`, `assets`, `images`, `video`, `voice`, `social` | Package `AGENTS.md` files |
| Business capabilities | `bookings`, `commerce`, `expenses`, `budgets` (90-day Experimental triage), `timesheets`, `human-resources`, `products`, `ads`, `affiliates` (Deprecated shim over `sales`, `1.0.0` removal `#6532`), `ledgers`, `analytics` (web analytics connectors), `reports`, `subscriptions` | Package `AGENTS.md` files |
| Domain capabilities | `events`, `places`, `facts`, `sites`, `properties`, `tags`, `roadmaps` (90-day Experimental triage) | Package `AGENTS.md` files |
| Education | `education`, `education-ui` | [Question records](packages/education/agents/question-records.md), [activity views](packages/education-ui/README.md) |
| Mobile | `smrt-mobile`, `smrt-android`, `smrt-ios`, `smrt-mobile-contract`, `smrt-connection-ticket` | Package `AGENTS.md` files |
| Product kit | `smrt-product-kit`, `smrt-support-contract`, `smrt-manual` | Package `AGENTS.md` files |
| Desktop | `smrt-desktop`, `access-relay` (published companion relay for `smrt-desktop`) | [Sidecar manifest, runtime bundler and plugin launcher](packages/smrt-desktop/README.md), [phone relay](packages/access-relay/README.md) |
| Web and application tooling | `smrt-web`, `smrt-svelte`, `attention`, `preferences`, `smrt-ui`, `smrt-app-cli`, `smrt-dev-mcp`, `smrt-app-mcp`, `planner`, templates | Package `AGENTS.md` files, [`docs/adr/0003-smrt-add-declarative-package-install.md`](docs/adr/0003-smrt-add-declarative-package-install.md) |
| Admin Shell | `smrt-svelte` workspace and shell surfaces | Root `CONTEXT.md` |

For cross-context work, read every affected row. System-wide decisions belong in root `docs/adr/`; context-local decisions should live beside the relevant context.

## Web, UI, App Runtime & Host Layer Boundaries (11 Packages)

| Package | Layer | Responsibility & Boundary |
| --- | --- | --- |
| `@happyvertical/smrt-web` | Browser data runtime | Framework-agnostic reactive collections, optimistic mutations, offline IndexedDB outbox, and live query invalidation over generated REST routes; no Svelte components or server runtime. |
| `@happyvertical/smrt-ui` | UI primitives | Domain-neutral Svelte 5 components, `--smrt-*` design tokens, themes, and i18n primitives; renders without a smrt provider or domain model imports. |
| `@happyvertical/smrt-svelte` | Framework UI & shells | Svelte 5 components wired to smrt contracts (`AdminShell`, `AssistantDock`, collection forms/import-export, browser AI/dictation, workspace layout, `/web` bindings); not a server runtime. |
| `@happyvertical/smrt-app-runtime` | Server runtime composition | Validated `local`, `self-hosted`, and `cloud` profile composition, custody/writer-lease startup, owner approvals, vault keys, and SvelteKit hooks/adapters; owns no UI primitives. |
| `@happyvertical/smrt-product-kit` | Configurable product features | Server and surface subpaths configured by environment bindings (such as in-app support proxy/signing in `/support`); opt-in per feature, not an app host or UI library. |
| `@happyvertical/smrt-app-shell` | Dynamic user-defined app builder host | Standalone SvelteKit + `adapter-node` host (`src/engine` worker + sandbox) where an owner defines, versions, approves, and runs their own smrt app dynamically; **not** the generic UI layout shell (use `AdminShell` in `smrt-svelte` for that). |
| `@happyvertical/smrt-template-sveltekit` | App starter template | Minimal SvelteKit 3 + `smrtPlugin` scaffold (`smrt app:create --template=sveltekit`; deprecated alias `smrt gnode create`) for building custom full-stack apps; copied into new projects rather than imported at runtime. |
| `@happyvertical/smrt-template-site-static-json` | Static site template | Standalone SvelteKit `adapter-static` community-site template reading local JSON in `data/` without a running smrt server; copied into new projects. |
| `@happyvertical/smrt-workbench` | Developer inspection host | Read-only CWD-scoped SvelteKit browser host (`pnpm workbench`) inspecting package docs, APIs, routes, previews, and deterministic knowledge; dev tooling, never an app runtime. |
| `@happyvertical/smrt-playground` | Component preview runtime | Discovery and `PlaygroundHost` rendering for package-owned `./playground` preview modules (`smrt playground`); isolated component previews, not app routing. |
| `@happyvertical/smrt-planner` | Static recipe/cookbook planner | Purely static (`adapter-static`) app planner and MCP widget for assembling recipes, field policies, and cookbooks in-browser with sample data; no server persistence. |

Before adding a helper, read the [intent index](docs/knowledge/intents/index.md) and run `smrt-dev-mcp review --directory <pkg> --format summary`. A capability belongs in its owning package or the SDK, never a downstream helper: add it there or file a framework issue.
