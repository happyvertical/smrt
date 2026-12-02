# Authoring and administering interface translations

The interface catalog contains application chrome, controls and messages. Names,
role descriptions and other user-authored records remain content; translating
editorial records and publishing them is a separate workflow.

## Authors

Define stable namespaced keys with `defineMessages` from
`@happyvertical/smrt-ui/i18n`. Translate complete sentences with named placeholders:
`'users.management.save_failed': 'Unable to save this user. Please try again.'`.
Use `t(M[key], { tenantName })` for both visible text and accessible names.
Do not concatenate translated sentence fragments, expose raw server exceptions,
or put HTML in templates. Render rich content with trusted Svelte snippets and
translated text; translations must never enter `{@html}`.

Keep the `useI18n()` store intact when reading `locale`; a destructured primitive
locale is a snapshot. Derived option lists must use `$derived` so replacing the
request snapshot also updates select options and status labels. Keep persistence
enum values stable and translate their labels. Generated field policy labels and
help are host-owned data: resolve them to the requested locale before supplying
the policy. Field names are only an English fallback, not translated metadata.

Use `pluralMessageKey(base, count, locale)` from
`@happyvertical/smrt-ui/i18n/catalog` with separate complete `_one`/`_other`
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
including lazy routes. Locale snapshots and database overrides remain scoped to
the request/tenant. Do not mutate a shared global locale while handling requests.

Run `pnpm check:hardcoded-strings` and
`node --test scripts/check-hardcoded-strings.test.mjs`. The checker includes
SvelteKit routes, single-word actions, Unicode text and static quoted accessible
attributes. JavaScript expressions are outside this markup check, so review
script defaults, option labels and validation branches too. An exact legacy
budget lives in `scripts/hardcoded-strings-baseline.json`; it matches file, kind,
text and occurrence count. New copy, new files and extra occurrences cannot use
that budget. Every shipped package is enforced; no package-wide exemption is used. Remove stale entries when migrating copy. Do not add entries for
new work. Fixtures under `__tests__` and the non-shipped playground are excluded.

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

English defaults are the fallback. This rollout ships Spanish starter/shell copy,
shared UI copy as listed by its catalog, generated-form chrome, and the users
management list/card/create/edit/invite workflow. The users package's Spanish
catalog covers the `users.management.*`, `users.user_form.*`,
`users.user_list.*` and `users.invite_user_modal.*` keys. It does **not** claim
Spanish auth/account-security, user-menu, tenancy, role administration or every
other package UI. The fields Spanish catalog covers `fields.form.*`,
`fields.input.*`, `fields.mode.*`, `fields.advanced_*` and `fields.help.*`; field-policy
administration panels and arbitrary application metadata remain outside it. The
supported `ObjectForm.actions` → `FormHelp` composition includes its accessible
help toggle and empty state in both languages; supplied glossary descriptions
and labels remain host-owned localized metadata.

The users catalog currently includes 64 English defaults and 30 Spanish entries;
the fields catalog includes 17 English defaults and 14 Spanish entries (Spanish
plural categories one, many and other). Other plural categories retain English
fallbacks. These are interface catalogs, not claims of full package translation.

Exact coverage comes from the registered catalogs and Languages inventory, not
the number of packages imported. Regional locale fallback does not count as an
exact translation. Remaining package adoption and legacy budgets are tracked in
[smrt#5813](https://github.com/happyvertical/smrt/issues/5813).
