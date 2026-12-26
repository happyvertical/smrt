---
id: ui-platforms
title: UI, app shells, desktop and mobile platforms
sidebar_label: Browser, desktop & mobile UI
---

# Browser, desktop and native mobile UI

> **Readiness**: **`Stable`** (`smrt-ui`, `smrt-svelte`, `smrt-template-sveltekit`, `smrt-template-site-static-json`) · **`Preview`** (`smrt-web`, `smrt-app-runtime`, `smrt-app-shell`, `smrt-planner`, `smrt-playground`, `smrt-workbench`, `smrt-desktop`, `smrt-preferences`, `smrt-product-kit`, `smrt-connection-ticket`, `smrt-manual`, `smrt-support-contract`, `smrt-mobile-contract`, `smrt-mobile`, `smrt-capacitor-session`, `smrt-ios-cloud-session`) · **`Experimental`** (`smrt-vault-relay`, `smrt-access-relay`, `smrt-android-host`) · **`Internal`** (`smrt-android`, `smrt-ios`, `smrt-workbench-host`, `smrt-playground-host`)

Build Svelte 5 interfaces on domain-neutral `--smrt-*` primitives, wire reactive collections, deploy across local/self-hosted/cloud runtime profiles, and package for desktop or native mobile without duplicating contracts.

## Problems this domain eliminates

- **Confusion over UI package boundaries**: Each layer has one job—domain-neutral primitives (`smrt-ui`), provider-backed app shells (`smrt-svelte`), and reactive browser stores (`smrt-web`).
- **Mobile DTO and desktop sidecar drift**: `@happyvertical/smrt-mobile-contract` generates Kotlin/Swift models from the manifest, and `@happyvertical/smrt-desktop` bundles versioned sidecar manifests.

## Architecture & key surfaces

### Layered web UI stack

- **`@happyvertical/smrt-ui` (`Stable`)**: Domain-neutral Svelte 5 primitives, `--smrt-*` theme presets (separate from smrt's `charcoal-gold` marketing brand), i18n client, module UI registry, and Provider-free plain `<Form>` (`./forms`).
- **`@happyvertical/smrt-svelte` (`Stable`)**: App `<Provider>`, auth/AI hooks, `<Board>`, `<AssistantDock>` (route-aware assistant), `<Form enhance>` / `<Form webmcp>`, `SectionPage` / `SectionBar`, and `<OwnerSetupForm>`.
- **`@happyvertical/smrt-web` (`Preview`)**: TanStack DB-backed `SmrtWebCollection` with stale-while-revalidate reads, relationship-derived cache invalidation, SSR hydration seeding, and bounded `DataQuery` transport.

### App runtimes, templates, planners & product kits

- **`@happyvertical/smrt-app-runtime` (`Preview`)**: Validated local, self-hosted, and cloud composition, safe bootstrap, provider diagnostics, and profile-selected workers. Targets SvelteKit 3—see the [SvelteKit 3 migration guide](../sveltekit-3-migration.md).
- **`@happyvertical/smrt-template-sveltekit` & `@happyvertical/smrt-template-site-static-json` (`Stable`)**: Starter application templates.
- **`@happyvertical/smrt-app-shell` (`Preview`)**: Self-hosted app builder/runner with versioned schema changes, undo, owner approvals, sandboxed methods, and `ConnectAi`.
- **Discovery & composition tools (`Preview`)**: `@happyvertical/smrt-planner`, `@happyvertical/smrt-playground`, `@happyvertical/smrt-workbench`, and `@happyvertical/smrt-preferences`.
- **Product delivery & support kits (`Preview`)**: `@happyvertical/smrt-product-kit` (support proxy & guest session), `@happyvertical/smrt-support-contract` (signed intake wire contract), `@happyvertical/smrt-manual` (help chapters & `createManualSearchTool`), and `@happyvertical/smrt-connection-ticket` (Ed25519 signed pairing tickets).

### Desktop, mobile & experimental relays

- **Desktop (`@happyvertical/smrt-desktop`, `Preview`)**: Versioned sidecar manifest, runtime bundler, assistant-plugin launcher, and Tauri wrapper (`wrapper/`).
- **Mobile (`Preview` / `Internal`)**: `@happyvertical/smrt-mobile-contract` (`Preview`), [`@happyvertical/smrt-mobile`](https://github.com/happyvertical/smrt/blob/main/packages/smrt-mobile/README.md) (`Preview`), `@happyvertical/smrt-capacitor-session` (`Preview`), and [`smrt-ios-cloud-session`](https://github.com/happyvertical/smrt/tree/main/packages/smrt-ios-cloud-session) (`Preview`, SwiftPM iOS persistent WKWebView session). [`smrt-android`](https://github.com/happyvertical/smrt/blob/main/packages/smrt-android/README.md) and [`smrt-ios`](https://github.com/happyvertical/smrt/blob/main/packages/smrt-ios/README.md) are `Internal` foundations.

:::warning Experimental relays & test Android host

- **`@happyvertical/smrt-vault-relay` (`Experimental`)**: Blind Ed25519-authenticated encrypted snapshot relay gated by `backup.vault`.
- **`@happyvertical/smrt-access-relay` (`Experimental`)**: Blind TLS-pinned phone-to-desktop relay for remote access without port forwarding.
- **`@happyvertical/smrt-android-host` (`Experimental`)**: Test debug APK wrapper around `smrt-desktop` only (no release signing, Play Store packaging, or iOS support).

:::

## Package index

| Package | Status | Role |
| --- | --- | --- |
| [`@happyvertical/smrt-ui`](../packages/smrt-ui.md) | `Stable` | Domain-neutral Svelte 5 primitives, themes, i18n, plain `<Form>` |
| [`@happyvertical/smrt-svelte`](../packages/smrt-svelte.md) | `Stable` | `<Provider>`, `<Board>`, `<AssistantDock>`, `<Form enhance\|webmcp>` |
| [`@happyvertical/smrt-template-sveltekit`](../packages/template-sveltekit.md) | `Stable` | Minimal SvelteKit application template |
| [`@happyvertical/smrt-template-site-static-json`](../packages/template-site-static-json.md) | `Stable` | Static JSON community-site template |
| [`@happyvertical/smrt-web`](../packages/smrt-web.md) | `Preview` | Reactive browser collections, offline outbox, live invalidation |
| [`@happyvertical/smrt-app-runtime`](../packages/app-runtime.md) | `Preview` | Validated local, self-hosted, and cloud runtime composition |
| [`@happyvertical/smrt-app-shell`](../packages/app-shell.md) | `Preview` | Self-hosted app builder/runner with undo and owner approvals |
| [`@happyvertical/smrt-planner`](../packages/planner.md) | `Preview` | Recipe picker and cookbook export |
| [`@happyvertical/smrt-playground`](../packages/smrt-playground.md) | `Preview` | Component and view playground runtime |
| [`@happyvertical/smrt-workbench`](../packages/smrt-workbench.md) | `Preview` | CWD-scoped dev workbench for docs, APIs, and previews |
| [`@happyvertical/smrt-preferences`](../packages/preferences.md) | `Preview` | Organization defaults and personal UI layout preferences |
| [`@happyvertical/smrt-product-kit`](../packages/smrt-product-kit.md) | `Preview` | In-app `/support` proxy routes and guest sessions |
| [`@happyvertical/smrt-support-contract`](../packages/smrt-support-contract.md) | `Preview` | Signed support intake wire contract |
| [`@happyvertical/smrt-manual`](../packages/smrt-manual.md) | `Preview` | Product help chapters and manual search |
| [`@happyvertical/smrt-connection-ticket`](../packages/smrt-connection-ticket.md) | `Preview` | Ed25519 signed pairing tickets |
| [`@happyvertical/smrt-desktop`](../packages/smrt-desktop.md) | `Preview` | Sidecar manifest, runtime bundler, Tauri wrapper |
| [`@happyvertical/smrt-mobile-contract`](../packages/smrt-mobile-contract.md) | `Preview` | Manifest-to-Kotlin/Swift codegen |
| [`@happyvertical/smrt-mobile`](https://github.com/happyvertical/smrt/blob/main/packages/smrt-mobile/README.md) | `Preview` | KMP offline, sync, auth, and platform seams |
| [`@happyvertical/smrt-capacitor-session`](../packages/smrt-capacitor-session.md) | `Preview` | Durable Capacitor Android WebView cookie session |
| [`smrt-ios-cloud-session`](https://github.com/happyvertical/smrt/tree/main/packages/smrt-ios-cloud-session) | `Preview` | SwiftPM iOS persistent WKWebView session |
| [`@happyvertical/smrt-vault-relay`](../packages/vault-relay.md) | `Experimental` | Encrypted snapshot relay gated by `backup.vault` |
| [`@happyvertical/smrt-access-relay`](../packages/access-relay.md) | `Experimental` | Blind TLS-pinned phone-to-desktop relay |
| [`@happyvertical/smrt-android-host`](../packages/smrt-android-host.md) | `Experimental` | Test debug APK wrapper for `smrt-desktop` |
