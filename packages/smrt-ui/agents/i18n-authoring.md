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
same key and locale twice only when templates match. The assembler preserves the owning package on each entry as optional
`message.packageName` for inventory filtering across nested app composition.
Raw catalog entries inherit their source catalog packageName.

Server adapters consume the assembled inventory as request-local shipped defaults,
then apply configured, application and tenant overrides. Catalog browsing and
package upgrades must not create database rows or queue translations. New shipped
keys appear immediately; administrator overrides remain intact. Pass a fresh
request snapshot through Provider/AppShell and avoid caching it across tenants.
The request-local snapshot adapter is integrated by the bilingual scaffold work
(#5807); the existing `defineMessages` snapshot path remains compatible.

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

The UI catalog ships matching English and Spanish defaults for every owned
primitive and lazy foundation preview, including accessible names and interface
metadata. `getLocalizedPlayground(t)` returns translated manifest metadata while
preserving preview identifiers and loaders. Hosts must derive it from the active
translator when rendering the foundation manifest. App starter and domain
packages declare their own supported-locale coverage.

`Form` localizes built-in native constraint reasons through its active snapshot,
and refreshes already visible errors on a locale change without clearing touched
state. Custom `setCustomValidity` messages remain caller-owned plain text. Direct
users of `validateBeforeSubmit` can pass `{ translate, locale }` and call the
returned handle's `update()` when those settings change; without a translator the
action retains registered English defaults.


## Nested request contexts

`createI18nContext(snapshot, inheritedStore)` creates an independent child store.
When its snapshot is omitted, locale and translations follow the supplied parent
reactively. Assigning a child snapshot overrides that child only; assigning
`undefined` restores inheritance. Capture the parent before installing the child
context. Keep parent stores request-local and never reuse a mutable request store
across tenants. An explicit child snapshot resolves missing keys through shipped
English defaults, without borrowing the parent's message dictionary.

`I18nStore.hasMessage(key)` checks exact own-string or registered-default
membership and follows the same scoped inheritance as `t`. Use it before
resolving an explicitly keyed metadata fallback; never identify user text by
comparing it with a translated/default string. Explicit child snapshots do not
probe their parent's dictionary. Non-string and inherited object properties are
not messages.

Toasts may carry `titleKey`/`titleVariables`, `messageKey`/`messageVariables`, and
action `labelKey`/`labelVariables`. The viewport resolves those explicit hints
reactively while keeping the canonical fallback strings and ordinary caller
messages unchanged. Unknown keys retain their supplied fallback text.

## Helper-only consumers

Import `assembleApplicationCatalog`, placeholder validation and plural/select
helpers (and their inventory types) from
`@happyvertical/smrt-ui/i18n/catalog-tools` when shipped UI defaults are not
needed. This public leaf has no default-message, registry or component imports.
`./i18n/catalog` keeps its existing helper exports and complete bilingual
`messageCatalog` for compatibility and consumers that need the UI inventory.

After `pnpm --filter @happyvertical/smrt-ui build`, run
`pnpm --filter @happyvertical/smrt-ui test:catalog-tools` to exercise the installed
Node/browser export and declaration contracts. The test bundles public imports
without aliases, records the actual browser/SSR module graphs, and uses the old
catalog import as a positive control for default-data retention. This small
consumer proof does not replace the application's widget size gate.

Registry-only producers can import `defineMessages`, `getRegisteredDefault`,
`getRegisteredDefaults`, and `MessageCatalog` from
`@happyvertical/smrt-ui/i18n/registry`. This is the same registry used by the
existing i18n and server entries, without importing components, rune contexts,
or shipped catalog data. The registry holds English code defaults; request and
tenant translations belong in scoped snapshots. Its existing
`clearRegisteredMessages` test API remains available.

After the normal package build, run
`pnpm --filter @happyvertical/smrt-ui test:i18n-registry` for plain Node identity,
namespace/conflict/snapshot tests, public declarations, and actual alias-free
browser/SSR dependency graphs. Application backend and widget builds remain
separate integration gates.
