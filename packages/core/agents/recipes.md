# SmrtRecipe: declared units of app functionality (#3590)

A **recipe** is a small, named, user-facing unit ("Sales", "Customers"),
smaller than a package. An app or agent adds a recipe and gets that section:
navigation, list and create/edit views, and its prerequisites, without every
model in the owning package. Source: `src/recipe.ts` (authoring base class),
`packages/scanner/src/recipes.ts` (matcher and validation), types in
`@happyvertical/smrt-types` (`RecipeDefinition`).

## Authoring

`SmrtRecipe` is an abstract, **non-persisted, non-`@smrt()`** base class
exported from both core entries (`index.ts` and `browser.ts`). A recipe is a
subclass with static properties, in the package that owns its models:

```ts
export class SalesRecipe extends SmrtRecipe {
  static id = 'commerce.sales';          // dotted lowercase, unique
  static label = 'Sales';
  static summary = 'Take customer orders and track them.';
  static synonyms = ['sales orders', 'orders'];
  static models = [Order];               // class references
  static nav = [{ label: 'Sales Orders', model: Order }];
  static requires = ['commerce.customers']; // recipe ids, any package
  static options = { Order: { fields: { status: { default: 'draft' } } } };
}
```

Statics are read **structurally** (nothing is evaluated), so each must be
spelled literally; `models` and `nav[].model` take identifiers. Write
`static options = { ... } as const` so `visibility` stays a literal type.
The emitted `options` are keyed by qualified model name.

## Host metadata: group, section, nav detail, alternatives (#3604)

Everything a catalog host (an app shell, an agent, a CLI) needs
to present a recipe lives on the recipe, so it reads the manifest or knowledge
artifact instead of importing runtime code. All are optional and additive:

| Static | Shape | Meaning |
| --- | --- | --- |
| `group` | `{ id, label, summary? }` | Recipes with the same `group.id` share one card; the first declaration of an id supplies `label` and `summary`. Declaration order is the sub-switch order. |
| `section` | `{ id, label, icon?, description? }` | Navigation section the recipe suggests for its `nav` entries. The host owns sections and the user may rename them, so keep `id` stable; the same `id` shares a section. |
| `keeps` | model classes | Lists kept to the package's operations while this recipe is on: a host takes no generic create, update or delete on them. Models of the declaring package; they may be another recipe's (`commerce.market-stock` keeps the `Order` that `commerce.sales` brings). Name the model, not its collection; a host keeps the lists of its parent classes with it. Emitted qualified as `keeps`; omitted when none. |
| `requiresAny` | `string[][]` | At least one id of each inner list must be on (`[['products.simple', 'products.clothing']]`); adding the recipe with none on adds the first. |
| `nav[].icon` / `description` | string | Shell icon name and one friendly line for a business owner. The icon must be a key of `SHELL_ICON_PATHS` (smrt-svelte `admin-shell/shell-icons.ts`, camelCase such as `fileText` or `shoppingBag`); the same holds for `section.icon`. `packages/scanner/src/__tests__/workspace-recipes.test.ts` fails on any other name. |
| `nav[].noun` | string | What "New" creates when the label is not countable ("Stock levels" -> `stock entry`). |
| `nav[].key` | slug | Fixed key for the layout id `item:<pkg>:<Model>:<key>`. Required for a second entry over the same model and for a `filter`. |
| `nav[].filter` | `{ field, value }` | Narrows the entry to rows where `field` equals `value` (Ingredients over Products: `productType` = `material`). Needs a `key`. |
| `options.<Model>.fields.<f>.required` | boolean | The form refuses to save without a value. |

Across recipes of one package the scanner also rejects a repeated nav `key`
over the same model (it names one layout id) and one `group`/`section` id with
two different labels. `packages/scanner/src/__tests__/workspace-recipes.test.ts`
scans every recipe in the workspace and checks ids, `requires`/`requiresAny`
targets (which a single package cannot see) and shared labels.

Child models (line items) are simply listed in `models` without a `nav` entry.
Validation: `group`/`section` take only their keys, slug ids, non-empty
strings; `requiresAny` ids follow the recipe-id format and cannot name the
recipe itself; each (model, key) pair appears once in `nav`; a `filter.field`
must be a field the model declares (checked in core on the merged manifest,
`assertRecipeOptions`).

Not part of the recipe declaration (still host-local): a host's
cross-package `forms` and `extends` (form records spanning profiles, variants
and SKUs).

User-facing field text for the recipes comes from `@field({ description })` on
the models (the glossary seed), so a package that declares a recipe carries the
descriptions of every field the recipe shows. A field the package does not
declare itself (`parentId` from `SmrtHierarchical`) is described by the recipe's
`options.<Model>.fields.<f>.help`, which wins over the description in the
glossary. Write all of it in plain words: no API, JSON, REST, MCP, SQL or UUID
outside help that is about connecting other tools.

### Nav badges (#6017)

`nav[].badge = { count, label, labelKey? }` declares an unread-style count.
`count` is a dotted lowercase id (`projects.questions.pending`), `label` is what
the number means; any other key is a scan error. A recipe only names the count:
the host answers it with a `CookbookBadgeSource` (see smrt-svelte
`agents/cookbook-shell.md`). Without a source no badge renders.

## Non-model surfaces, providers, runtime, demo seed (#3708)

Many features are not a list of models: a shell widget (assistant dock,
notification bell), a component, a route, a settings panel. All four statics are
optional and additive; a recipe that declares none emits none of the keys. They
are emitted on the recipe entry in `manifest.json` and `smrt-knowledge.json`.
Components are named by `'<package specifier>#<ExportName>'` and never imported
at scan time; a host resolves them. Relative or absolute specifiers are rejected.

| Static | Shape | Meaning |
| --- | --- | --- |
| `surfaces` | `RecipeSurface[]` | `{ kind: 'shell-widget', slot, export, label, icon? }`, `{ kind: 'route', path, export, label }`, `{ kind: 'settings-panel', export, label }`, `{ kind: 'record-panel', model, export, label }` (`model` is the class name of one of the recipe's `models`; `RecipeScreens` draws the component on that model's record page with `record`, `source`, `locale` and `onchanged`), `{ kind: 'playground', export, label? }`, `{ kind: 'widget', type, export, label, ... }` (see below). `slot` is a smrt-svelte `ShellSlot`; `path` starts with `/` and has no whitespace, `?`, `#` or `..`. |
| `providers` | `RecipeProvider[]` | `{ id, kind, options, required, secrets?, browserOptions? }`: lowercase slugs, `options` non-empty and distinct, `required` always written, `secrets` distinct `UPPER_SNAKE` names (never values), `browserOptions` a non-empty subset of `options` that run in a browser with none of the secrets (#3709). Ids are unique per recipe. |
| `runtime` | `'browser' \| 'server' \| 'both'` | Where the recipe's runtime pieces can run. Omitted means `both`; the value is emitted as authored. The build refines it into `demo` (below). |
| `exposure` | `'ui-only'` | The recipe's models are closed to the generated API, MCP and CLI on purpose (employment records). A host still offers the recipe and builds its screens, and the planner's Features card says agents cannot read it. The scanner rejects it unless every model sets `api`, `mcp` and `cli` to `false` or `{ include: [] }`, so the flag cannot drift (#4440). Omit it for every other recipe. |
| `demoSeed` | `{ export } \| { data }` | A fixture export reference, or inline JSON of at most 8 KB, for demo hosts. Exactly one key. |

Write `surfaces` with `as const` (like `options`) so `kind` and `slot` stay
literal types. The slot union is `RecipeShellSlot` in smrt-types (types only) and the
scanner's `RECIPE_SHELL_SLOTS` list copies smrt-svelte's `SHELL_SLOTS`; a
type-level test in smrt-svelte and a scanner test keep them equal, so there is
no runtime dependency on smrt-svelte. Inline `demoSeed.data` must be finite JSON. Every violation (unknown
kind or slot, extra key, duplicate route path or provider id, malformed
reference) is a scan error. Example: `events.calendar` in
`packages/events/src/recipes.ts`.

## Widget surfaces (#3727)

`{ kind: 'widget', ... }` contributes a widget to customizable overviews
(smrt-svelte `./overview`). The manifest carries everything a host needs to
register it; the helper `registerRecipeWidgets` in smrt-svelte does that with an
injected module resolver, so nothing is imported at scan time.

```ts
static surfaces = [
  {
    kind: 'widget',
    type: 'sales-total',                       // registry type, unique per package
    export: '@acme/shop/svelte#SalesTotal',    // the component
    label: 'Sales total',                      // text or an i18n key
    description: 'Order totals for the period.',
    icon: 'chart',
    version: 2,                                // option-schema version (default 1)
    migrate: '@acme/shop/server#migrateSalesTotal', // needs version above 1
    optionsEditor: '@acme/shop/svelte#SalesOptions', // optional dependent-choice editor
    options: [
      { key: 'model', type: 'model', label: 'Model', required: true },
      { key: 'style', type: 'enum', label: 'Style', default: 'bar',
        choices: [{ value: 'bar', label: 'Bar' }, { value: 'line', label: 'Line' }] },
    ],
    data: { load: '@acme/shop/server#loadSalesTotal', models: ['@acme/shop:Order'] },
    allowedIn: ['shop.home'],                  // overview ids; omit for any
    sectionDefault: true,                      // optional: this widget IS the section page
    defaultSpan: 2, minSpan: 1, maxSpan: 3,
  },
] as const;
```

Emitted keys, in this order: `kind`, `type`, `export`, `label`, `description`,
`icon`, `version`, `migrate`, `optionsEditor`, `options`, `data`, `allowedIn`,
`sectionDefault`, `defaultSpan`, `minSpan`, `maxSpan`; absent ones are omitted. Rules (each violation is a scan
error, same strictness as the other kinds):

- `type` is a lowercase kebab id (`[a-z][a-z0-9-]{0,31}`), unique among a
  recipe's surfaces and across the package's recipes. `export`, `data.load`,
  `migrate`, and `optionsEditor` are `'<package specifier>#<ExportName>'`;
  relative specifiers are rejected. `label` is required. A UI host resolves an
  `optionsEditor` lazily for dependent or remote choices; the server registry
  never imports it, and every saved value still passes the ordinary option schema.
- `options` is a non-empty list of plain-JSON fields limited to the overview
  option types: `text`, `markdown`, `identifier`, `model`, `integer`, `number`,
  `boolean`, closed `enum` (non-empty distinct `choices`). There is no free-form
  query, expression, URL or SQL type. Keys are camelCase (`[A-Za-z][A-Za-z0-9]{0,31}`)
  and unique; `default` must pass its field's own rule; `min`/`max` only on
  numbers, `maxLength` only on text. Only `key`, `type`, `label`, `help`,
  `required`, `default`, `min`, `max`, `maxLength`, `choices` are accepted.
- `sectionDefault: true` makes the widget the section page of the recipe's
  section: when the recipe leads a navigation section (the first recipe
  suggesting it), a host rendering data widgets defaults that section's
  overview to this widget alone, full width, instead of the generic shortcuts,
  count and latest records (smrt-svelte `sectionDefaultWidget`). At most one per
  recipe, and every required option needs a `default`, since it is placed with
  no options. The person can still edit the page.
- `data` takes `load` and/or `models` (qualified class names, distinct). The
  scanner cannot see other packages, so a model is checked for format only.
- `allowedIn` is a non-empty list of distinct overview ids
  (`[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}`); spans are integers 1 to 4 with
  `minSpan <= defaultSpan <= maxSpan`.

The scanner's copies of these rules live in `packages/scanner/src/recipe-widgets.ts`
and a scanner test compares them to the smrt-svelte source. See
[overview-surfaces.md](../../smrt-svelte/agents/overview-surfaces.md#recipe-widgets-recipe-widgetsts)
for how a host registers them.

## Browser-demo mode: Live, Mock, Sample, Server (#3709)

A catalog host (smrt-planner) labels each feature by how far it runs in a
browser-only demo. The label is **derived at build time**, never authored: the
manifest build combines what the bundle-gate measured for the recipe's package
with the recipe's own `runtime`, `providers` and `demoSeed`, and emits it as
`demo` on the recipe entry and `browser` on the package. A recipe that declares
none of those keeps its shape except for `demo`, which every recipe of a
measured package gets.

```jsonc
// manifest.json and smrt-knowledge.json, top level
"browser": {
  "status": "browser-safe" | "server-only",
  "issues": ["#3624"],            // tracking issues; omitted when browser-safe
  "reason": "node:crypto",        // the package's own blocker; omitted when only inherited
  "via": ["@happyvertical/smrt-tenancy"]  // inherited from these; omitted when none
}
// on each entry of "recipes"
"demo": {
  "mode": "live" | "mock" | "sample" | "server",
  "reasons": ["Needs a server because ..."],  // plain sentences, in rule order
  "mocked": ["smtp"]                          // providers a demo fakes; omitted when none
}
```

| Mode | Meaning |
| --- | --- |
| `live` | Real browser data layer (PGlite); nothing faked. |
| `mock` | Runs in the browser, but a provider (sending mail, OAuth) is faked. |
| `sample` | Runs in the browser on `demoSeed` fixtures only. |
| `server` | Needs a server; a browser-only host cannot offer it. |

**Package capability.** The browser gate (`packages/bundle-gate`) fails any
model package that is not in its expected-failures list and does not build for
a browser, and any listed package that now builds. So a package is `server-only`
exactly when it is listed. The ratchet attributes a defect to the package that
owns the fix, so a dependent passes while still dragging the failure into a
browser bundle; the derivation therefore also marks a package `server-only`
when a workspace package it depends on (transitively, through `dependencies`)
is, and records them in `via`. `smrt-core` is the platform baseline and does not
propagate. The table lives in `src/manifest/browser-capability.generated.ts`
(generated, never edited) and a bundle-gate spec fails when it is stale; see
that package's AGENTS.md for the regenerate command. A package the gate does
not measure (an app's own, a UI package) emits no `browser`, and its recipes get
a `demo` only when they declare `runtime`, `providers` or `demoSeed`.

**Rules** (`src/recipe-demo.ts`, pure and browser-safe; the worst mode wins,
`live` < `mock` < `sample` < `server`):

1. `runtime: 'server'` is `server`. `runtime: 'both'` or omitted makes no claim:
   the package capability refines it, so `both` on a `server-only` package is
   `server`.
2. A `server-only` package is `server`.
3. A **server provider** is one that lists `secrets` (credentials a browser
   cannot hold). One with a `browserOptions` entry (an in-browser model such as
   `webllm`) is satisfied in a browser and changes nothing. Otherwise it is
   **mockable** when its `options` include `mock`. A *required* server provider
   that is neither is `sample` when the recipe has a `demoSeed` (the fixtures
   stand in for what the provider would feed), else `server`. An optional one
   that is neither leaves the mode alone and adds a reason.
4. Any mockable server provider makes the recipe `mock` and lands in `mocked`.
5. Otherwise `live`.

**Contradictions fail the build** (like `assertRecipeOptions`), naming the
recipe: `runtime: 'browser'` on a `server-only` package, or beside a required
server provider with no in-browser and no `mock` option. Fix by giving the
provider a `browserOptions` entry or a `mock` option, making it optional, or
declaring `both`/`server`. An explicit `both` or
`server` on a `server-only` package is not a contradiction.

**Dependencies between recipes.** `demo` is the recipe's own answer. A host that
wants the answer including what the recipe needs calls
`effectiveRecipeDemo(id, recipes)` (exported from both core entries): the worst
of its own mode and every `requires` (transitively), counting the best known
alternative of each `requiresAny` list; unknown ids are ignored.

**Importing it in a browser page.** Use the subpath
`@happyvertical/smrt-core/recipe-demo` (`deriveRecipeDemo`,
`effectiveRecipeDemo`, `RECIPE_DEMO_MODES` and the demo types). Its module graph
is `src/recipe-demo.ts` alone, with type-only imports, so it carries no `node:`
import. The root entry and `/browser` both also export these names, but both
reach `manifest/manifest-loader.ts` through the registry, and that module calls
`createRequire` from `node:module` as it loads, which a browser page cannot
satisfy. `src/__tests__/recipe-demo-entry.test.ts` walks the module graph and
fails if the subpath gains a `node:` or package import.

The classification runs in `ManifestGenerator.applyGenerationPasses` (the one
pass sequence the Vite plugin, `ManifestBuilder` and `generateManifest()` share)
through `applyRecipeDemo` in `src/scanner/recipe-demo-pass.ts`, after the
merged-manifest recipe assertions. It needs the package name, so it cannot run
in the scanner, which resolves recipes before it knows the package.

## How the scanner collects it

The scanner class pass finds classes by decorator, which a recipe lacks, so
`recipes.ts` is a second matcher in the style of the agent-surface one: a class
whose `extends` resolves to the `SmrtRecipe` import binding from
`@happyvertical/smrt-core` (named, aliased `SmrtRecipe as R`, or namespace
`Core.SmrtRecipe`; any core subpath such as `/browser`). A same-named local
class or an import from another library is not a recipe. A recipe must extend
`SmrtRecipe` **directly**. Within one file, extending another recipe or declaring
one as a class expression or inside a block is a scan error rather than a silent
drop. Across files it is not detected: a module that never names `SmrtRecipe`
is not read, so a recipe extending a recipe or intermediate base imported from
another module is unsupported and would be missing from the artifacts.

Class references resolve to qualified names (`@scope/pkg:Class`) through the
import binding: a relative specifier picks the scanned class by file, then by
class name (barrel re-exports keep the name); an aliased import follows the
*imported* name; `Ns.Class` namespace members and same-file classes work; a
bare package specifier is rejected (models must belong to this package). When
the imported file declares no such class, the barrel fallback binds a same-named
scanned class, so keep model class names unique within a package. This
was chosen over qualified-name strings because it type-checks and survives
renames; strings were not needed.

Recipe discovery is independent of the model `include` glob (like intents; it is
not gated by the `agentSurface` option), and
`ScanResults.recipes` is populated by `resolve()`. Every error is a scan error,
so every producer that reads `scanAndResolve()` (`smrtPlugin`, `ManifestBuilder`)
fails the build. (The legacy `ManifestGenerator.generateManifest()` path takes
pre-scanned results and never sees recipes.) The adapter qualifies names and emits a top-level `recipes` array in
`manifest.json`; `buildDomainKnowledgeManifest` projects the same array into
`smrt-knowledge.json`. A package with no recipe emits no key.

## Build-time validation

Ids are dotted lowercase and unique (the first segment is usually a package short
name and may be hyphenated: `human-resources.people`); `models` is non-empty, resolvable, and
duplicate-free; every `nav` model is in `models`; `requires` are well-formed,
not self-referential or duplicated, and acyclic within the package (ids in other
packages cannot be checked at scan time); `options` name only listed models and
and only the keys below. Field names are checked in core
(`ManifestGenerator.assertRecipeOptions`, after inherited fields merge) against
the merged manifest, so STI-merged, tenant, and framework-base fields such as
`parentId` are accepted along with the universal `id`, `slug`, `context`,
`created_at`, `updated_at`; anything else fails the build.
A package-local test that runs `applyGenerationPasses` on a single package's
manifest must first set `manifest.smrtDependencies` to the packages whose
models it inherits from (`['@happyvertical/smrt-core']` for `SmrtHierarchical`'s
`parentId`, plus `@happyvertical/smrt-content` for a `Content` subclass), or
every inherited field name in `options` is rejected; the real build reads them
from the dependency tree (`packages/places/src/__tests__/recipes.test.ts`).

## options: curation hints, never a second schema

Keyed by model class name. `fields.<name>` accepts the smrt-fields policy
vocabulary: `default`, `label`, `help`, `order`, `visibility`
(`basic | advanced | hidden`), `locked`; applying a recipe produces
field-policy rows. `exposure.<api|mcp|cli>` accepts only `false` or
non-empty `{ exclude: [...] }` naming a CRUD verb (`list`, `get`, `create`,
`update`, `delete`) or a public instance method the model declares or inherits: `true` and `include` are
rejected because they can widen what the model already declares. Custom fields are out of scope.

## User-facing help (#3591)

Help is documentation for the people using the app, not developers. It lives
beside the recipe as Markdown and is pointed to by `static help`:

```ts
export class SalesRecipe extends SmrtRecipe {
  // ...
  static help = './sales.recipe.md'; // relative to the recipe file, .md only
}
```

The file holds an **Overview** and **Tasks** (short how-tos). A step names a
field as `{field:<fieldName>}` or `{field:<Model>.<fieldName>}`; the Markdown
block (heading, paragraph, or list item) containing a reference is **tied to
that field**. Keep prose in the separate file rather than the recipe class.
Field text itself comes from `@field({ description })`, the user-facing seed
smrt-fields uses for form help; every field a recipe shows should carry one.

**Emission.** The scanner reads the file (a missing, empty, non-`.md`, absolute
or `..`-climbing path is a scan error) and emits
`help: { markdown, fieldRefs }` on the recipe entry in `manifest.json` and
`smrt-knowledge.json`, so a static host needs no further request.
`fieldRefs` (distinct references as written, sorted) is **derived**, never
authored. Knowledge fields also carry `description` (sensitive fields stay
excluded). `ManifestGenerator.assertRecipeHelp` fails the build on a reference
to a field the recipe's models do not declare, and on a `fieldRefs` list that
disagrees with the Markdown. The scanner has its own copy of the reference
grammar (`deriveHelpFieldRefs`; it cannot import core), so that comparison also
keeps the two from drifting. A reference to a **sensitive** or universal (`id`,
`slug`, ...) field also fails the build: neither reaches the knowledge artifact,
so a host building its field list from it would silently drop the step naming
one; describe such a field in prose without a reference.

Known limitation: the help file is a generator input, but editing only it does
not trigger a dev-server rescan (the watch matches source globs) and generation
snapshots do not digest it, so rebuild (or touch a `.ts` source) after editing.

**Rendering.** `src/recipe-help.ts` is pure and browser-safe (exported from
both core entries). `renderHelp(help, models, options?)` takes the recipe's
help plus the app's effective field policies (`HelpModel[]`; label, help,
visibility, disabled in smrt-fields vocabulary, with `@field` descriptions) and
returns `{ blocks, glossary, connect? }`:

- `{field:x}` becomes the effective label;
- a block tied to a hidden, disabled, undeclared, or **advanced** field (unless
  `showAdvanced`) is dropped; a list item drops alone; a heading whose section
  had content that was all dropped is pruned (a heading that never had content
  stays);
- the glossary lists each shown field with its effective help, else its
  description. A shown field with neither is **skipped**, not listed blank;
- `connect` is the collapsed "Connect other tools" section: the recipe's
  generated REST routes, MCP tools and CLI commands (`options.surfaces`, from
  the knowledge artifact), minus the recipe's `exposure` narrowing
  (`options.exposure`). Hosts render it last.

The result is an AST of text nodes (`text`, `code`, `strong`, `em`), never HTML,
so authored markup stays inert text and nothing needs sanitizing. Only
`##`-`####` headings, paragraphs, flat lists and bold/italic/code are
understood. `helpToMarkdown(rendered)` flattens it for hosts with their own
renderer; render that with raw HTML disabled. `validateHelp(help, models)`
returns the build-failure problems for hand-built entries.


## Interface presentation keys

Recipe authors may preserve plain fallback text alongside optional `labelKey` /
`summaryKey` statics. Group entries accept `labelKey` / `summaryKey`; sections
accept `labelKey` / `descriptionKey`; nav entries accept `labelKey`,
`descriptionKey` and `nounKey`; field hints accept `labelKey` / `helpKey`;
non-model surfaces accept `labelKey`. These are static namespaced message keys,
never recipe IDs, model names, filter values or stored defaults. Ship exact
locale entries in the owning package's pure interface catalog.

Browser hosts call `localizeRecipeDefinition(recipe, t)` from
`@happyvertical/smrt-core/cookbook/engine` reactively before projecting labels or
field policy. The helper copies presentation fields and preserves defaults,
filters and identity. Missing keys keep authored fallback text. Persist the
original cookbook and user-provided custom labels, never the localized recipe
projection. The scanner retains the optional keys in manifests and knowledge.

## Operation surfaces for hand-written operations (#6018)

`@happyvertical/smrt-core/operation-surface` (pure, browser-safe) turns one
list of `HostOperationDefinition`s into REST, MCP, CLI and WebMCP adapters, all
through one `invoke`. The host supplies identity and `permit`; without a
`permit` that returns `true` every call is refused. `secretFields` are
write-only: redacted for audit and confirmation, read from env or stdin by the
CLI. `validate` runs before the audit hook. Used by `languages.settings` and
`inference.settings`.

### A recipe's operations export (`static operationSurface`)

A recipe whose package ships hand-written operations names the export that
mounts them: `static operationSurface = '<module specifier>#<ExportName>'`, the
same form as `surfaces[].export`. The scanner checks the form and writes it to
the manifest's `recipes[]` entry; it never imports it. It is not a `surfaces`
item: those are browser components a client loads, this is server code.

The export is a `RecipeSurfaceFactory`: `(host: RecipeSurfaceFactoryHost) =>
RecipeSurfaceDefinition`. Every package's factory takes that one argument, so a
host mounts any package the same way, with no code written for it. The host
supplies what only it knows: `resolveActorProfileId(context, database)` (the
trusted caller's Profile id, from the host's own records, never the request;
`null` when the host has no Profile for that caller, never another kind of id),
`allowUnattributed` (true when the host keeps its own record of who ran each
operation: only then does a package write with no Profile on a `null` answer;
left out, the caller is refused) and `requireTransaction` (true when the host
hands each operation its own open transaction). The definition carries the rest: `recipeId`, `operations`, and
`create(host, hooks)`. A host reads the name from the manifest, imports the
module on the server, calls the factory, and invokes operations through the
surface with its own `permit`. The application explicitly selects the packages
it offers. Inventory, Products and Commerce declare these factories.

The scanner holds an export of the recipe's own package to that shape
(`packages/scanner/src/recipe-operation-surface.ts`): it must be declared
`export const X: RecipeSurfaceFactory = …`, or be a function with at most one
parameter and no rest parameter. Anything else fails the build. A factory
that needs more asks the host for it:

- **A question for another package** (is this stock location active, may
  this SKU code change) goes through `host.check({ name, subject, context,
  database })`. The name is `'<package>:<question>'`. A definition answers
  the questions it knows in `checks` (a reason against, or nothing; it reads
  and never writes), and a host runs every mounted definition's answer with
  `runRecipeSurfaceChecks`. `answered: false` means no recipe that is on
  knows the question: a package that needs a yes treats that as a no.
- **The settings an owner approved for a binding** (which location, which
  unit per product) come from `host.bindingSettings({ recipeId, bindingId,
  context, database })`, read on the call's own handle. The definition's
  `bindings[bindingId]` says how to read them (`normalize`) and whether they
  still name real things (`validate`), so a host can store and approve them
  without knowing the package.
- **How a person fills in an operation** is the definition's `forms`
  (`OperationFormSpec`: title, consequence, success, a label and widget per
  field). Presentation only; `inputSchema` decides what is valid.
- **A write in another package's records** is neither: that is an operation,
  called through `transaction.invoke` under a declared relationship (below).

## Executable recipe relationships

Applications resolve their active recipe definitions with
`resolveActiveRecipeRelationships` from `@happyvertical/smrt-core/operation-surface`.
Pass the installed registrations, tenant scope, active recipes and approved
selections. The resolver checks prerequisites and executable declarations
before matching providers, bindings and effects. The planning engine's
`resolveRecipeRelationships` validates the cookbook and selects its recipes
before calling the same resolver.

Declare literal `static relationships` on a package recipe. The scanner retains
it in the manifest and knowledge catalog, with `relationshipPackage` derived
from the source file's package. Existing data-only recipes omit these fields.
Use `requires` and `requiresAny` for recipe prerequisites.

- An offer has a recipe-local `id`, a package-qualified `interface` such as
  `@example/documents:journal`, a positive integer `version`, and an
  `operations` map from interface names to the mounted operation surface's
  actual names. Version the signatures and semantics together. Compatible
  patches can update the npm artifact under the same interface version.
- A binding has a recipe-local `id`, a qualified `interface`, a list of
  accepted `versions`, an explicit `required` flag, and the interface
  `operations` it uses.
- An `emits` entry names a source `event` qualified by the declaring package
  and the `phase` it supports. A source recipe may emit events without
  offering or binding operations. Each active event has one declaring recipe
  and one installed registration for that exact phase.
- A trigger names a declared, registered `event` and a package-qualified
  `effect`, its
  `phase` (`transaction` or `after-commit`), the target `binding` and
  `operation`, and a recipe-local `implementation` registration id. The
  declaring package owns the implementation. The phase is a requirement for
  the eventual executor, must match the source's declared phase, and has no
  effect on package dispatch by itself.

Before activation, call `resolveRecipeRelationships` from
`@happyvertical/smrt-core/cookbook/engine` with the active cookbook, its
manifest-backed catalog, mounted package registrations and a trusted host
scope. The host verifies settings, storage, tenant and operation grants through
the scope check. Return the resolver's compatible provider choices to the owner
when selection is ambiguous and recompile with the approved choices. Publish
executable capabilities only after a successful plan
and owner approval. The plan exposes verified offers for direct mounting when
no other recipe consumes them. The host grants each direct operation separately.
Save the plan's provider choices with the approved host
definition, including explicit standalone choices for optional slots. Supply
those choices to revalidate on reopen. Keep the current npm version in runtime
receipts and enforce the already approved grants for each invocation.

The resolver verifies qualified model provenance, exact installed recipe
metadata, compatible operation registrations, explicit choices where providers
are ambiguous, and single ownership of each event and effect within the scope.
Include enabled legacy effects in that check. Use the mounted operation
surface for invocation and live authorization. Attaching handlers, opening
transactions and persisting idempotent effect receipts are responsibilities of
the runtime and package implementations.
