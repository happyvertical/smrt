# Cookbook v1 contract (#3747, #3748)

Use a cookbook in the planner or to seed a project. Production applications own
navigation, routes and their explicit hosted model list.
[Start here for SMRT app work](https://github.com/happyvertical/smrt/blob/main/agents/start-app.md) covers the scaffold and shell choices. See [Cookbook graduation](../../cli/agents/cookbook-apply.md#graduate-an-existing-bundled-host) for the transition.

A cookbook is the portable JSON document that says what an app is made of.
Defined once here so the CLI (`smrt cookbook validate|apply`) and the cookbook
app shell read the same thing.

| Piece | Where |
|---|---|
| Types (type-only) | `@happyvertical/smrt-types`: `Cookbook`, `CookbookPolicyRow`, `CookbookLayout`, `CookbookTheme`, `CookbookOverviewOverride`, `CookbookExposureSurface` |
| Parse / validate / migrate (browser-safe) | `@happyvertical/smrt-core/cookbook`: `validateCookbook(doc, options)`, `parseCookbookText`, `CookbookDiagnostic`, `COOKBOOK_SCHEMA_URL`, `COOKBOOK_LEGACY_SCHEMA_URL`, `COOKBOOK_VERSION` |
| JSON Schema | `@happyvertical/smrt-core/cookbook/v1.schema.json` (`$id` is the `$schema` URL, published at smrt.happyvertical.com) |
| App shell | `@happyvertical/smrt-svelte/cookbook` renders a cookbook; `loadCookbookApp` in `/cookbook/server` loads and validates it ([cookbook-shell.md](../../smrt-svelte/agents/cookbook-shell.md)) |
| Fixtures | `src/cookbook/__fixtures__/` (the planner's bakery, mechanic, welder, yoga-studio documents) |

Fields: `$schema`, `version: 1`, optional `name`/`description`, `recipes`,
`features` (absent reads as `[]`), `policies` (app-scope smrt-fields rows),
`exposure`, `layout` (smrt-svelte `ShellLayout`), `theme`, `overviews`
(smrt-svelte `OverviewOverride` per overview id). Sample data is not part of
the document; the planner's library wrapper (id, icon, keywords, settings) is
planner-side.

`theme.customCss` is optional source text (at most 65,536 characters). It is
portable through validation and engine import/export, but no cookbook consumer
injects it into a page automatically. An app may use it when generating its own
stylesheet after review.

`theme.fontFamily` is an optional host font key independent of the preset and
brand colour. A host that knows the key applies it; unknown keys are retained
in the portable document. Older `theme.custom.fontFamily` values still read.

`theme.borderRadius` (`none|sm|md|lg|xl|full`), `theme.density`
(`comfortable|compact|touch`) and `theme.contrast` (`auto|standard|more`) are optional
and mirror the `ThemeProvider` props of the same names. Absent means the
preset's own value (`contrast` absent is `auto`, which follows the OS). They are
additive: a document without them validates and reads unchanged, so there is no
version bump. Anything outside the enums is an `invalid_value` diagnostic at
`theme.<field>`.

`theme.palette` is an optional colour palette id (`blue|violet|teal|green|orange|rose`,
or one the host registered), mirroring `ThemeProvider`'s `palette`. It is independent of
`preset`, a brand colour and `colorScheme`; setting a preset does not clear it. Absent means
the app's default palette. The document check is the shape (a non-empty string, else
`invalid_type` at `theme.palette`); membership is the catalog's: `themePalettes` (default the
shipped ids) makes an id outside it `unknown_theme_palette` (`unknown_palette` in engine
diagnostics), exactly as `themePresets` does for presets, so a host that registers custom
palettes lists them there. Additive within `version: 1`, so no version bump.

`theme.custom.primary` and `ThemeProvider`'s `primaryColor` are different
controls. The cookbook sets `custom.primary`: the shell builds a whole theme
from it (`createThemeFromColor`) that REPLACES the preset, so `preset` is
ignored while it is present. `primaryColor` instead TINTS the current preset by
overriding only the derived primary colours (`derivePrimaryOverrides`). The
cookbook has no `primaryColor` field and the shell never passes one.

## Navigation item icons

`layout.items["item:<package>:<Model>[:<key>]"].icon` optionally overrides
that entry's recipe icon. Use a built-in shell name such as `receipt`, `users`,
`shoppingBag` or `fileText`. Icons are data, never SVG/HTML or URLs: the validator
and JSON Schema require 1–64 ASCII characters, starting with a letter, followed
by letters, digits, `_` or `-`. Unknown safe names remain portable for host icon
renderers; the shell uses its fallback glyph when it cannot resolve one.

```json
{
  "version": 1,
  "items": {
    "item:commerce:Customer": { "label": "Clients", "icon": "users" }
  }
}
```

Put this object under `layout`. Without an override, the recipe icon stays;
entries with no recipe icon use `fileText`. No cookbook version bump is needed.
The command engine includes the resolved icon in `snapshot().sections[].items[]`
and retains overrides through import, export, recovery and item renames.

## Rules

- Versioning: add optional fields within `version: 1`; readers keep and ignore
  unknown keys (`additionalProperties: true`). A breaking change is `version: 2`.
- Layout and overview values are typed structurally so smrt-types and core never
  depend on smrt-svelte. Hosts pass manifest-derived navigation ids and resolved
  shell `placementItems` (dock, slot-content, recipe, and host ids) in `layout`,
  `themePresets`, `themePalettes`, `overviewIds`, and a `validateOverview` callback to the core
  validator for checks that need resolved pages or a widget registry. The
  callback returns canonical plain data; cookbook values are never executed.
  Malformed or host-rejected overview entries are dropped and reported as
  warning diagnostics, while a malformed top-level `overviews` field rejects
  the document. `CookbookLayout`/`CookbookOverviewOverride` are
  identical to the smrt-svelte types; a typechecked assertion in smrt-svelte
  (`cookbook/__tests__/contract-types.ts`) fails when either side adds a field.
- Legacy `.../blueprint/v1.json` and the pre-move `https://s-m-r-t.dev/schemas/cookbook/v1.json` are accepted on read and rewritten to `COOKBOOK_SCHEMA_URL`; never written.
- Recipe existence, `requires`/`requiresAny` and setting targets need manifests:
  `validateCookbook(doc, { recipes })` checks ids when a catalog is passed;
  the rest is the CLI's job.
- Every result includes structured `diagnostics` (`severity`, stable `code`,
  `path`, `message`). The existing `errors` and `warnings` string arrays remain
  for compatibility and are derived from those diagnostics.
- Keep the JSON Schema and `validate.ts` in step; the test validates the same
  fixtures against both.

## External links (#6017)

`links?: [{ id, label, href, icon? }]` (version 1, additive; at most 50) adds a
"Links" group to the navigation, for example to a classic app. `id` is a unique
slug. `href` is an `http(s)` URL without credentials or an in-app path starting
with one `/`; protocol-relative URLs, other schemes, spaces, backslashes and
control characters are rejected. Only a cookbook declares links, not a recipe.

## In-app support entry (#6019)

Support has no models, so it is a cookbook entry added by the host, not a
recipe. Three steps, each inert while `WORK_SUPPORT_*` is unset:

1. Server: `createSupportSurface({ permit, identify })` from
   `@happyvertical/smrt-product-kit/support/surface`; mount `rest` under
   `/api/support`, and its `mcpTools` and `toolScopes` on the MCP server.
2. Navigation: append `supportCookbookLinks(support.enabled)` to
   `data.cookbook.links` after `loadCookbookApp`.
3. Page: `/help` renders `SupportCenter` from
   `@happyvertical/smrt-svelte/support` (report, list, view, reply).

Wiring and identity rules: [smrt-product-kit](../../smrt-product-kit/AGENTS.md).

## Lifecycle operations (`scaffold`, `import`, `update-project`, `apply-runtime-revision`)

Keep the four cookbook operations distinct (`CONTEXT.md`, #6623):

- **`scaffold` (`create`)**: `smrt cookbook apply <file|url> <dir>` creates a new project from a template and initial cookbook (`smrt.application.json` by default on `bundled:sveltekit`, or `smrt.cookbook.json` with `--runtime-composition` / custom templates).
- **`import`**: `import_cookbook` in `@happyvertical/smrt-core/cookbook/engine` loads or replaces a Cookbook JSON document in the planner or command engine.
- **`update-project`**: `smrt cookbook apply <file|url> [dir] --into` additively merges missing packages into `package.json` and fills unconfigured field policies while preserving app-owned `models` and existing policy rows.
- **`apply-runtime-revision`**: the server `cookbook.apply` tool / `AppModelEditor` commits an owner-approved live recipe or model revision into the `_smrt_app_model_changes` / `_smrt_cookbook_host` journal.

`policies` is required by the validator (use `[]`). The cookbook carries no package
versions, so `scaffold` and `update-project` use the project's smrt line.

## Hosting package models

Code-first applications using `smrt()` (`@happyvertical/smrt-core/vite`) declare
their hosted dependency REST routes explicitly via `smrt({ expose: [...] })` (or
`smrt.config.ts` `consumer.routes`), never implicitly from a leftover
`smrt.cookbook.json` (#6623). Only explicit hosted cookbook mode
(`cookbookHostVite()` or `smrt({ cookbookExposure: true })`) derives the REST
allowlist from `smrt.cookbook.json`, so the Orders of a `commerce.sales` recipe
get `/api/orders` routes and an `@smrt/web` definition (see
[build-knowledge.md](build-knowledge.md), "Package models over REST"). `exposure` listing `api` for a model withdraws its route. Models that share an
STI table (the bakery's `Order`, `WholesaleOrder`, `PurchaseOrder` and
`ProductionOrder`; `Product` and `Material`) each get their own route and
definition, at `/<class collection>` (`/orders`, `/productionorders`), listing
only their own rows; the build-knowledge section explains why.

Permissions do not follow the route. The permission catalog grants one namespace
per STI table, the base's (`contracts.create`; there is no `orders.create`), so a
hosted subclass moved to its own route collection keeps authorizing against the
base's slugs: the hosting rewrite records the original collection as
`permissionCollection`, which the generated route guard and `sync/apply` read
before the (rewritten) route collection. It matches the fail-closed `api`
inheritance and the CLI/MCP operation guards, which already derive the base's
slug. No role is widened: a caller needs exactly the grants the base requires.
Reads need no operation slug. A subclass that declares its own `collection` has
its own namespace and is untouched.

## Editing a cookbook

The command engine (`@happyvertical/smrt-core/cookbook/engine`) is the one place
that changes a cookbook: see [cookbook-engine.md](cookbook-engine.md).

## App-owned models

Optional `models: { version: 1, packageName, lists, fields }` carries portable
app model definitions. Existing cookbooks remain unchanged. Lists declare
label, icon, displayField and fields; `fields` maps qualified provider identities
to app-subclass additions. Labels/hidden fields stay in `policies`.
The validator, JSON Schema, canonical import/export and engine catalogs share
this contract. See [app model editor](app-models.md) for activation and history.

## Record read-only metadata and export references

`CookbookPolicyRow.readOnly?: boolean | null` prevents editing the record value;
`locked` continues to govern policy customization. The v1 validator/JSON Schema
retain true/false/null and reject other values. The command engine's `set_policy`
sets or clears readOnly without affecting other row keys. smrt-fields owns
resolution of these raw rows, including defaults and required-field safety.
`parseRecipeExportRef` is browser-safe under `./cookbook`; it is the parser
shared by the manifest-driven web emitter and smrt-svelte recipe widgets.
