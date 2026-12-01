# Interface message authoring

`@happyvertical/smrt-ui/i18n/catalog` is a pure-data entry point. It imports no
Svelte runtime, components, browser globals, languages registry, database or AI.
`ApplicationMessageCatalog` contains `packageName` and `messages`, an array of
`{ key, locale, template }`. The UI package and smrt-svelte publish `messageCatalog`
on their `/i18n/catalog` subpaths. Other packages adopt the same contract as their
workflows are translated; an absent package catalog is not proof of coverage.

## Explicit application inventory

An app owns one static catalog module. Import package catalogs and app-owned
catalogs for **all shipped routes**, including routes loaded dynamically, then
call `assembleApplicationCatalog([uiCatalog, shellCatalog, usersCatalog,
routeCatalog, appCatalog])`. Never discover inventory by loading components or
reading the process-global `defineMessages` registry. The assembler canonicalizes
BCP-47 locale tags, copies and sorts entries, deduplicates identical definitions,
and rejects conflicting defaults or translated placeholder mismatches. Add the
same key and locale twice only when templates match. The `packageName` on each
input catalog identifies the owning package for inventory filtering; retain the
original package array alongside the assembled catalog for that provenance.

Pass the assembled catalog to `buildI18nSnapshot({ locale, catalog, tenantId,
db })` from `@happyvertical/smrt-svelte/i18n/server`. The explicit path uses
request-local code defaults and never registers them globally or queues AI jobs.
Database and file overrides remain higher precedence than shipped defaults.
Catalog browsing and package upgrades do not create database rows. New shipped
keys appear immediately; administrator overrides remain intact. Pass a fresh
request snapshot through Provider/AppShell and avoid caching it across tenants.
The old `defineMessages` snapshot path remains for compatibility.

## Stable keys and complete messages

Use `<package>.<component_or_workflow>.<meaning>` keys. Keys describe meaning,
not English spelling, row IDs or tenant names. Keep keys stable when correcting
wording. Include visible text, accessible names, hints, placeholders, validation,
errors, loading, empty states, tooltips and success announcements. Translate a
whole sentence, never concatenate translated fragments around a variable.

Use named placeholders (`Saved {count} records for {name}`), not positional
values. Reordering and repetition are allowed; changing the placeholder set is
not. `getMessagePlaceholders` and `validateMessagePlaceholders` enforce that
contract. Source and translated templates must have the same names. The existing
renderer substitutes `{name}`; it does **not** implement ICU MessageFormat.

For plurals, define a complete message for each applicable CLDR category using
`_zero`, `_one`, `_two`, `_few`, `_many`, `_other`. `_other` is mandatory.
`pluralMessageKey('app.items', count, locale)` selects the category through
`Intl.PluralRules`. If a category has no distinct message in the locale, resolve
the `_other` key explicitly. Every variant must contain the same placeholders
as its own translated counterpart. For selects, define complete messages for an
explicit finite set plus `_other`, and call `selectMessageKey(base, value,
choices)`. Unknown external values select `_other`. Do not interpolate raw enum
values as localized labels.

`<Trans>` and `t` produce plain text. Never render translations with `{@html}`.
For rich content keep trusted links/components in Svelte snippets and select
whole localized snippet variants owned by the app; do not put HTML, URLs or
executable snippets in an administrator-editable template. Where plain text is
adequate, use a complete template with named text placeholders. Rich translation
markup parsing is not supported by the current renderer.

## Locale formatting and accessibility

Format dates and numbers with `Intl.DateTimeFormat(activeLocale, options)` and
`Intl.NumberFormat(activeLocale, options)`. Supply explicit user formatting
settings, currency and time zone as options; they override locale defaults.
Money remains integer minor units until formatting; use the currency's minor
unit exponent instead of assuming two digits. Do not derive time zones or
currencies from a language. Pass the formatted result as a named placeholder;
`Date` interpolation itself emits ISO and is not a localized date formatter.

Use `t` for `aria-label`, `title`, placeholders and validation text as well as
visible copy. A visible localized label should remain the accessible name when
possible. Test Spanish text expansion and an RTL locale without fixed widths or
left/right-only assumptions; `lang`/`dir` belong to the request document and must
match the active snapshot on hydration. Never translate identifiers or data
that the user needs to copy literally.

## Package extraction and freshness

Keep existing client `defineMessages` catalogs as the English source of truth.
Run `node scripts/generate-message-catalogs.mjs` to update the UI and smrt-svelte
inventories, or supply package directory names (for example `users fields`).
The extractor reads TypeScript syntax without executing modules; it accepts
static string-literal keys and templates passed directly to an imported
`defineMessages` (including an aliased import). Dynamic expressions fail loudly.
It scans all source directories, so a route catalog is included even when its
component has not loaded. Test/spec files are excluded.

For a new package, export the generated `messageCatalog` from
`src/i18n/catalog.ts`, optionally assemble separately authored locale data, then
add a `/i18n/catalog` export pointing at the built JS/declarations. Keep the
catalog entry independent of component barrels. Domain packages using Vite must
also include this pure entry in their build configuration. Run the generator
with `--check` in validation to reject stale snapshots. The UI catalog unit test
checks both foundation manifests. Never edit `catalog.generated.ts` manually.

Shipped Spanish coverage here includes the stock table, pagination and modal
accessible controls. It does not claim Spanish coverage for the entire library.
App starter and domain packages declare their own supported-locale coverage.
