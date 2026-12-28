# UI Surfaces

SMRT packages can expose UI at three different levels. These surfaces are related, but they are not interchangeable.

## `./svelte`

`./svelte` is for reusable components.

Examples:

- `ContentEditor`
- `ArticleCard`
- `MessageList`
- `UserForm`

Use `./svelte` when a consuming app wants to place package UI inside its own custom pages, layouts, and workflows.

## `./playground`

`./playground` is for preview metadata.

Package-owned playground modules live at `src/svelte/playground.ts` and are consumed by the shared `smrt playground` host. The shared playground uses these modules to discover preview entries, fixtures, and live/mock modes.

`./playground` is the default UI standard for SMRT packages with Svelte components.

## `./routes`

`./routes` would be for package-owned page or workflow surfaces.

This is not the same thing as the generated API surface. SMRT already standardizes backend endpoints through generated `+server.ts` routes. `./routes` is only for page-level UI that a downstream app may want to mount.

Examples:

- content workspace
- content governance
- asset manager
- image studio

Use `./routes` only when a package owns a real reusable app surface that downstream apps would otherwise keep rebuilding.

Do not add `./routes` just because a package:

- has backend models
- has generated API endpoints
- has reusable components
- has a playground module

Many packages should stop at `./svelte` and `./playground`.

## Current Standard

- UI packages may expose `./svelte`.
- UI packages with previews should expose `./playground`.
- Packages that ship only Svelte components or previews may omit `./manifest`.
  Packages that publish `@smrt()` models must export their manifest. To make
  package recipes discoverable by Cookbook, point `./manifest` at the packaged
  JSON manifest containing `recipes`. For installed packages outside
  `@happyvertical/smrt-*`, give Cookbook the package directory or JSON file
  with `--manifests`.
- Packages may keep package-local page shells under `src/svelte/routes` and package-local SvelteKit files under `src/routes`.
- SMRT is not standardizing a public `./routes` package export for this release.

See the [Svelte packaging examples](content/standards.md#8-ui-packaging-svelte).

If downstream apps later need reusable page-surface contracts, we can standardize `./routes` intentionally from that real usage instead of carrying it speculatively.

## Downstream Ownership

Even if we later expose `./routes`, the consuming app would still own:

- physical SvelteKit route files
- URL structure
- layouts
- auth and tenancy
- app-specific route extensions

Package route modules provide the canonical page surface. The consuming app decides where and how to mount it.

## Parity: UI, API and MCP

Anything a user can do in a UI must also be possible through the REST API and MCP. This is a framework imperative, not a preference.

- A UI action with no API and MCP equivalent is a defect.
- New UI work is not done until the API route and MCP tool exist.
- UI code should call the surfaces smrt generates from `@smrt()` objects (generated REST routes, MCP tools, and the collections behind them) rather than private code paths.
- A hand-written UI-only server action or form handler is the exception. It must ship with a matching API route and MCP tool.
- The UI, the API route and the MCP tool apply the same permission checks, for example through `assertOperationPermission()`; a surface must never be more permissive than another.

Agents cannot complete a workflow that only exists behind a signed-in page, so a missing counterpart blocks automation as well as being a gap in the product.
