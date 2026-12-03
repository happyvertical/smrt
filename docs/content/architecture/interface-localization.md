# Authoring and administering interface translations

The interface catalog contains application chrome, controls and messages. Names,
role descriptions and other user-authored records remain content; translating
editorial records and publishing them is a separate workflow.

## Authors

Define stable namespaced keys with `defineMessages` from
`@happyvertical/smrt-ui/i18n/registry` for plain message modules. Component
context APIs remain available from `/i18n`. The registry leaf loads no components
or catalog data. Translate complete sentences with named placeholders:
`'users.management.save_failed': 'Unable to save this user. Please try again.'`.
Use `t(M[key], { tenantName })` for both visible text and accessible names.
Do not concatenate translated sentence fragments, expose raw server exceptions,
or put HTML in templates. Render rich content with trusted Svelte snippets and
translated text; translations must never enter `{@html}`.

Compose generated and authored defaults together through
`assembleApplicationCatalog`; appending records after assembly bypasses owner
metadata, duplicate validation and canonical ordering. Pure catalog, aggregate
and helper exports retain their distinct purposes in `surface-ledger.json`.
Workspace source tests resolve only declared public exports to existing source;
installed package and browser checks verify the built public entry separately.
Generated production inventories remain closure candidates. An empty CLI test
manifest is recognized only when its paired test-purpose metadata, package
identity and complete generated source match. Nonempty, edited or unrecognized
artifacts still require a disposition.

Keep the `useI18n()` store intact when reading `locale`; a destructured primitive
locale is a snapshot. Derived option lists must use `$derived` so replacing the
request snapshot also updates select options and status labels. Keep persistence
enum values stable and translate their labels. Package-owned generated field labels/help use explicit metadata hints or guarded
qualified package/model/field identities with known catalog membership. Use
`fieldPolicyLabel` and `fieldPolicyHelp` for the resolved policy. A tenant or
application literal override clears the code-owned hint, including an override
whose spelling equals the original English. Unknown custom schemas preserve
humanized field names and supplied help. Explicit nullable hints suppress
inference; never infer ownership by comparing displayed text.

Use `pluralMessageKey(base, count, locale)` from
`@happyvertical/smrt-ui/i18n/catalog-tools` with separate complete `_one`/`_other`
messages. Locales with additional categories need the corresponding catalog
entries. Use `selectMessageKey` with an explicit finite choice list for select
messages. Never translate enum values used in requests.

Use `formatLocalizedNumber`, `formatLocalizedDate` and `formatLocalizedMoney`
from `@happyvertical/smrt-ui/i18n/format` (also re-exported from `/i18n`). Pass the
active `locale`, and optional explicit `formatLocale`, `currency` and `timeZone`.
The explicit formatting locale wins; currency is required for money and is never
inferred from language. Date formatting takes an instant; bare calendar dates
should specify UTC as DateDisplay does. Supply the application/user time zone
when formatting instants for consistent SSR. Invalid values/settings return the
selected fallback (default `–`). Money takes safe integer ISO minor units and
uses exact decimal formatting, including zero- and three-decimal currencies.

`CurrencyDisplay` and `DateDisplay` follow the active interface locale unless an
explicit `locale` prop overrides it. Currency and time zone props remain explicit.
DateDisplay relative wording uses Intl.RelativeTimeFormat (for example English
`now`); missing dates use the neutral `–` fallback. Native `type="number"` and
`datetime-local` controls retain browser input semantics and wire values; locale
formatting belongs to display text, not ISO payloads or number-input `value`.

Generate catalogs with
`node scripts/generate-message-catalogs.mjs users fields` and
verify them with `--check`. Each package exports `./i18n/catalog`, a server-safe
inventory containing literal keys/templates, without importing components.
Assemble all shipped packages and application catalogs before serving requests,
including lazy routes. The package's `./i18n/catalogs` export contains its own
catalog and the defaults of required production dependencies. Generated app-shell
and SvelteKit inventories import only their declared direct dependency groups;
diamond dependencies deduplicate by package identity and reject conflicting
defaults. Development, peer and optional dependencies are not auto-adopted.
Compose an optional capability's pure catalog explicitly before exposing its
lazy UI. Low-level catalogs contain only data and pure helpers, without Svelte,
SQL, AI or executable CLI imports.

English generation preserves hand-authored `catalog.es.ts` and manual pure
catalogs. Planner's canonical source root is `src/lib/i18n`; other packages use
`src/i18n`, including packages with components in `src/lib`. Pure field/model
maps are composed by their owning catalog, not duplicated in component-generated
snapshots. Locale snapshots and database overrides remain scoped to
the request/tenant. Do not mutate a shared global locale while handling requests.

Run `pnpm check:hardcoded-strings` and
`node --test scripts/check-hardcoded-strings.test.mjs`. The checker includes
SvelteKit routes, single-word actions, Unicode text and static quoted accessible
attributes. JavaScript expressions are outside this markup check, so review
script defaults, option labels and validation branches too. The exact legacy budget in `scripts/hardcoded-strings-baseline.json` is empty:
all original 2,024 signatures / 2,111 occurrences were removed without adding
allowances. Every shipped package is enforced, including the published
`smrt-playground/src/svelte/PlaygroundHost.svelte`. The static starter WeatherHeader and root layout/page chrome are also enforced;
its about/contact sample editorial pages retain individual semantic dispositions.
Standalone development
playground routes and editable example content have explicit per-file
classifications. Fixtures under `__tests__` do not define shipped defaults.

Run `pnpm check:interface-localization` after the owning normal builds. It checks
static source inventory, exact built en/es templates/placeholders, plain Node
imports, production aggregation, all-package classification, semantic source
hashes/new files, equal-template contextual evidence, live stock fields and
exposed stock model captions. The finite generic-field union is pinned in
`scripts/interface-field-surface-union.json`: actual Settings metadata eligibility,
actual published Planner `hasScreen`/non-system fields, and actual public generated
web view fields must cover every ordinary owning field ID in both directions.
This is metadata visibility and locale projection evidence, not an exhaustive DOM,
database or authorization test. The capability-only Settings fixture uses the
public collection seam and does not initialize storage. Its exact registry alias
ambiguities are independently covered by qualified published Planner metadata;
do not describe those cases as qualified-registry ownership proof. Settings
`Display label` and web `Name` are separate existing synthetic caption contexts.

`scripts/interface-model-caption-projections.json` likewise pins public generated
model titles, actual Planner models, child context pairs and package captions.
Explicit singular/plural translations use owning IDs; never inflect Spanish or
infer provenance by comparing English text. The compressed MCP inventory retains
the complete bilingual owner payload, including duplicate multiplicity. Its
public decoder/codec roundtrip and the unchanged compiled widget byte budget are
separate checks; a smaller helper-only bundle is not widget acceptance.

Missing Spanish entries fail even when an English
fallback would render. Equal templates require a per-key locale-neutral,
valid-same-word or domain-data rationale; parity alone does not certify Spanish.
The semantic ledger records script/generated/metadata dispositions as well as
markup, and rejects missing, duplicate, unknown or changed source rows.

Verify both languages, locale switching, missing-translation fallback, loading,
empty, validation and failed mutation states, accessible names and keyboard
operation. Include longer text and a right-to-left host. Prefer logical CSS
properties such as `text-align: start`, allow wrapping, and avoid fixed heights
for translated controls. DOM direction/expansion checks are not a substitute for
visual browser QA at narrow widths.

## Administrators

Open Settings → Languages to inspect the application's registered inventory.
Choose the default and enabled interface locales. Disabling a locale preserves
its wording for later use. Search by key, text, package or locale; a string from a
lazy route should be visible before anyone visits that route.

Compare shipped and effective text and inspect the source and fallback locale.
An English fallback is usable wording, but is not an exact Spanish translation.
Preview an override in the intended app or tenant scope before saving. Keep all
named placeholders; the server refuses mismatches. Resetting a tenant override
reveals app wording; resetting the app override reveals shipped defaults. Package
upgrades add defaults without replacing administrator edits.

For AI fill, select a target locale and review the eligible missing entries and
scope before enqueueing. An inherited value is still an exact-locale gap. Human
translations are protected, duplicate runs are deduplicated, and generated text
needs review. Inspect failed entries, retry eligible gaps and review results;
a disabled AI setting prevents generation. Your account must have the language
administration permission for the selected scope.

## Shipped coverage

The package denominator is all 89 workspace packages. The current exact built
counts and per-package English/Spanish totals are recorded in
[`interface-localization-summary.json`](../../../scripts/interface-localization-summary.json);
no package count or regional fallback substitutes for exact key coverage.
The summary gate rejects stale catalog, aggregate and exact-key totals when a
package adds or removes defaults. The final release evidence binds this summary
to the committed producer source and its actual public Node exports.

The source field ledger records 4,642 concrete visible identities, including
inherited properties. Twenty belong to the explicitly private CI-only MCP conformance fixture. The
registry, Planner and generated-web ledgers additionally record the actual
imported/inherited and screen-only fields that an isolated source scan misses.
The corresponding executable gates reconcile the qualified identity union in
both directions; their counts are not added together as a coverage claim. Model,
plural, parent-child and package captions have separate finite producer scopes.
Published manifests, current known-message membership and actual presentation
functions verify those paths. System, hidden, sensitive and non-addressable
cases retain explicit source-filter evidence.

The semantic closure starts with the original 1,625 interface files plus 341
metadata candidates and adds reachable model sources and newly shipped code.
Its current exact per-file hash/disposition ledger is
[`interface-localization-closure.json`](../../../scripts/interface-localization-closure.json).
Canonical enum IDs, report queries, schemas, uploaded content, records and custom
labels remain data. Library-created presentation captions use supported owning
hints; caller overrides remain literal.

Metadata renderers consume optional `labelKey`, `descriptionKey`, `titleKey` and
related presentation hints while preserving legacy fallbacks and machine IDs.
`localizeRecipeDefinition` from `@happyvertical/smrt-core/cookbook/engine` returns
a copied presentation projection; it preserves unknown future metadata. Public
playground factories and the shipped host react to the scoped translator.
Review-only ingestion handler/candidate hints do not alter canonical schemas or
generation digests. Workflow and cookbook receipt hints likewise preserve the
original canonical payload.

Display-label fallback translation requires explicit provenance, never equality
with a fallback string. Stock fetchers opt into
`smrt[presentation]=displayLabel`, preserving legacy response behavior. The
presentation envelope remains separate from raw records, and consumers accept
only the strict own boolean fallback flag. A user's equal-looking label remains
unchanged. Runtime locale changes are request-scoped; nested providers inherit
unless explicitly given a child snapshot.


The shipped Planner standalone entry composes its own chrome with a deterministic
snapshot of canonical stock and required-provider catalogs. Foreign defaults
retain their owning package identity. The MCP iframe uses the same complete
bilingual data through a pooled, prefix-encoded gzip payload, decoded with native
`DecompressionStream` before mounting. The decoder validates trusted data hashes,
record and byte bounds, cancellation, timeout and runtime capability. This is a
transport representation, not a reduced message inventory; the normal public
aggregate remains available without compression. The unchanged widget size gate
and actual browser startup are release checks.

## Native pages and copied applications

Native page errors and action feedback resolve the verified request or parent
locale at the owning presentation boundary. Known policy denials carry factory
provenance; custom exceptions remain literal. Owner setup supplies localized
messages through the existing constructor options, preserving SDK defaults,
authorization, status codes, initialization and callbacks. JSON/MCP diagnostics
retain their legacy contracts. Native HTTP, rendered status/alert and packed
browser checks cover these paths separately from catalog equality.

The workspace public-catalog summary excludes the copied application's own
`app.*` catalog. The starter keeps its exact English/Spanish defaults in
`template/src/lib/i18n/messages.catalog.ts` and composes them with declared
production package catalogs. Those application messages keep their application
ownership. Planner's compressed inventory is a separate, explicitly selected
owner set; its equality proof does not claim every workspace or copied-app key.
Example and cookbook overlays use owner-named private message modules so copying
an overlay preserves the base application's helpers. Validate the actual copied
tree and published archive, including caller resolution and configured names.

Executable demo command samples preserve the actual matcher's canonical text
inside Spanish guidance. The equal-template ledger records whole functional
commands with matcher and regression evidence. Embedded command spans have
separate provenance; this does not exempt untranslated explanatory prose.
