# @happyvertical/smrt-languages

Code-first language strings with config + tenant overrides and AI-driven
auto-translation for smrt applications.

`smrt-languages` mirrors the architecture of `@happyvertical/smrt-prompts`:
packages declare their user-facing strings as code, applications and tenants
override them through file config or DB rows, and the resolver merges every
layer at runtime. v1 adds an automatic AI-translation step backed by
`@happyvertical/smrt-jobs`: the first time a string is requested in a locale
that has neither a code default nor an override, the resolver returns a
fallback locale immediately and enqueues a background translation. Subsequent
requests hit the new app-level row.

This package is a Phase 2 prerequisite of the broader package adoption epic —
issue [#1200](https://github.com/happyvertical/smrt/issues/1200).

## Why

- Today, packages hard-code labels like `'Member'`, `'Article'`, or
  `'Payment due by {dueDate}'`. There is no way for a tenant to use
  `'Subscriber'` instead of `'Member'` without forking, and no way for a
  tenant to operate in their own language.
- `smrt-prompts` already proved the layered-override pattern for AI prompts.
  `smrt-languages` applies the same pattern to display strings, plus an
  AI-driven gap-filler that closes the loop on missing locales without
  blocking on the first request.

## Quick start

```typescript
import {
  defineLanguageString,
  resolveLanguageString,
} from '@happyvertical/smrt-languages';

// Define defaults at startup, typically in your package's
// __smrt-register__.ts so the registry is populated before resolves run.
defineLanguageString({
  key: 'users.role.member',
  locale: 'en',
  template: 'Member',
});

defineLanguageString({
  key: 'commerce.invoice.dueText',
  locale: 'en',
  template: 'Payment due by {dueDate}',
});

// Resolve at runtime. Tenant context is read from AsyncLocalStorage by default.
const text = await resolveLanguageString('users.role.member', {
  db,
  locale: 'es',
  vars: { dueDate: '2026-06-01' },
  // strict: false → return the English fallback and enqueue an AI translation.
  // strict: true  → throw when no resolution exists.
});
```

## Resolution layers

In ascending priority:

1. **Code default** — `defineLanguageString({ key, locale, template })`
2. **File/config override** — `getPackageConfig('languages').overrides[key][locale]`
3. **App-level stored override** — `LanguageOverride` row with `tenantId = null`
4. **Tenant-level stored override** — `LanguageOverride` row with `tenantId = <current>`
5. **Runtime override** — `resolveLanguageString(key, { overrides: { template: '...' } })`

When the requested `(key, locale)` doesn't exist anywhere, the resolver walks
a fallback chain — `fr-CA` → `fr` → registered default-locale (`en`) — and
returns the first hit. Whenever the hit is at a different locale than what
was requested, an AI translation job is enqueued for the original target.

## Storage

Overrides live in `_smrt_language_overrides`:

| Column | Notes |
|--------|-------|
| `key` | Namespaced string key (`users.role.member`) |
| `locale` | BCP-47 tag (`en`, `fr-CA`) |
| `tenantId` | `null` for app-level, tenantId for tenant-level |
| `template` | The override string with `{var}` placeholders |
| `auto_generated` | `true` when produced by the AI translation job |
| `source_hash` | sha256 of the source template at translation time |
| `ai_model` | Model identifier; `null` for human-edited rows |
| `reviewed_at` / `reviewed_by` | Set when an admin approves an auto row |

Source-hash gating means re-translation only happens when the source actually
changes — auto-generated rows whose `source_hash` matches are left alone.
Human-edited rows (`auto_generated: false`) are **never** overwritten.

## AI auto-translation

When a `(key, targetLocale)` is missed, the resolver enqueues a
`LanguageTranslationTask` job into the `languages` queue with a deterministic
dedup ID — `smrt-languages.translate:<key>:<targetLocale>` — so concurrent
misses collapse into a single job. The job:

1. Reads the tenant's existing language overrides as a glossary (no-op when
   no tenant context).
2. Calls `@happyvertical/ai` with a low-temperature translation prompt that
   itself is registered via `smrt-prompts` under
   `smrt-languages.translation` — operators can tune the wording without
   redeploying.
3. Validates the response (non-empty, no obvious markup leaks).
4. Upserts an app-level `LanguageOverride` row with `auto_generated: true`,
   `source_hash`, and `ai_model`.
5. Invalidates the resolver cache for `(key, targetLocale, *)`.

### Cost & abuse controls

- `smrt-features` flag `smrt-languages.auto_translate` — global / per-tenant
  kill switch.
- `translationBudgetPerTenantPerDay` — daily cap per tenant.
- `supportedLocales` — optional allowlist; jobs for other locales are dropped
  before any AI call.
- Source-hash gating prevents re-translation when nothing changed.

### Admin review

```bash
smrt languages translate --locales=es,fr,de   # batch eager pre-population
smrt languages review --locale=es              # list unreviewed auto rows
smrt languages approve <id>                    # mark reviewed
smrt languages edit <id> --template "..."      # edit + flip auto_generated to false
```

CLI surfaces are auto-generated by smrt from the `LanguageOverride` model and
helpers in `src/cli.ts`.

## Configuration

`smrt.config.{js,ts,json}`:

```js
export default {
  packages: {
    languages: {
      defaultLocale: 'en',
      supportedLocales: ['en', 'es', 'fr', 'de', 'ja'],
      translationBudgetPerTenantPerDay: 200,
      overrides: {
        'users.role.member': {
          es: 'Miembro',
        },
      },
    },
  },
};
```

## Subpath exports

The package root (`@happyvertical/smrt-languages`) only exposes the read path:
`defineLanguageString`, `resolveLanguageString`, `LanguageOverride`, the cache
helpers, the glossary helper, and shared types/utilities. Loading the root
does **not** pull `@happyvertical/ai`, smrt-jobs, smrt-features, or
smrt-prompts into the consumer bundle.

The translation-worker stack lives on a subpath:

```typescript
// Background workers + tests that enqueue or run translation jobs.
import {
  enqueueTranslationJob,
  LanguageTranslationTask,
  AUTO_TRANSLATE_FEATURE_KEY,
  TRANSLATION_PROMPT_KEY,
} from '@happyvertical/smrt-languages/jobs';

// Admin / batch CLI helpers.
import {
  translateMissing,
  approveAutoTranslation,
  editLanguageOverride,
  listUnreviewedAutoTranslations,
} from '@happyvertical/smrt-languages/cli';
```

The resolver itself dynamically imports the worker module on a soft-miss, so
calling `resolveLanguageString` still triggers a translation enqueue without
the caller having to pre-import the `/jobs` subpath.

## Out of scope (v1)

Pluralization, ICU MessageFormat, Svelte component i18n, RTL layout, locale
negotiation HTTP middleware, XLIFF/PO TM-tool integration, and richer quality
scoring of AI translations are all v1.1+ concerns. v1 sticks to plain
`{var}` substitution and the resolution chain above so adoption stays a
mechanical refactor across consumer packages.

## Settings → Languages

Import `LanguageSettingsService` from the package root and
`LanguageSettingsPanel` from `@happyvertical/smrt-languages/svelte`. The panel is
presentation only: bind its callbacks to authenticated server endpoints and
refresh `inventory` after each successful mutation. `children` accepts a snippet
for an AI-fill control, receiving `{ keys, search, packageName }` for the currently
visible filtered inventory so the host can preview or enqueue exactly that subset. Never expose the model collection directly over HTTP.

```ts
const settings = await LanguageSettingsService.create({ db }, {
  // Derive this from verified server session context, never a posted tenant ID.
  scope: { type: 'tenant', tenantId: session.tenantId },
  catalogs: applicationCatalogs, // explicit package and lazy-route catalogs
  authorize: ({ operation, scope }) => permissions.allow(session, operation, scope),
  defaults: { defaultLocale: 'en', enabledLocales: ['en', 'es'] },
});
const inventory = await settings.list({ locale: 'es', search: 'invoice' });
await settings.saveOverride('commerce.invoice.dueText', 'es', 'Vence {date}');
await settings.resetOverride('commerce.invoice.dueText', 'es');
```

Every method checks the host's authorizer before accessing scoped data, including
reads, previews and review. Missing, throwing and false authorizers deny access.
Bind a service to exactly one trusted scope per request. An app administrator may
create an app-scoped service; tenant administrators should only receive their
active, verified tenant scope. Public SSR may explicitly authorize `read` for
`getPreferences()`; this does not authorize any mutation. Generated override
HTTP/CLI/MCP CRUD is closed because it cannot enforce these scope decisions.
`LanguageSettingsAuthorizationError.status` is 403; invalid input throws before
writing. The host should map input errors to its 400 response convention.

Default/enabled locale preferences are a single atomic document in
`_smrt_language_preferences`, inherited app → tenant. `setPreferences()` requires
the default locale to be enabled. `resetPreferences()` removes only the bound
scope's preferences. Disabling a locale never deletes wording. Include the new
model in the application's migration discovery and run normal migrations before
serving the panel; runtime reads never create schema.

Inventory enumerates explicit catalogs without registering strings, resolving
strings, creating overrides, or enqueueing jobs. It includes lazy route keys,
shipped and effective wording, the supplying scope and locale, the value revealed
by reset, exact coverage, and generated text awaiting review. Regional fallback
counts as missing an exact translation. Search matches key, package, shipped and
effective text. Package upgrades replace shipped catalogs while persisted keys
retain administrator wording. Keys are durable identifiers; renaming requires a
migration.

`preview`, `saveOverride`, `resetOverride` and `reviewOverride` operate on only
the bound scope. A tenant reset reveals app wording; an app reset reveals shipped
wording. Saving validates named placeholder parity and marks the value as a human
edit. `reviewOverride` only approves a generated row in that scope; derive its
reviewer ID from the authenticated session. Human changes and reset use a durable
transaction revision shared with AI writeback so a stale job cannot undo them.

The service is tested with in-process SQLite, DuckDB and PostgreSQL through
PGlite. Preferences write both fields in one row and respect the supplied
transaction executor, including rollback. AI/human mutation coordination requires
a transaction-capable database. Pass `codeDefaults` and `suppressAutoTranslate`
to `resolveLanguageString` for request-local explicit snapshots; these do not
mutate the global registry or enqueue jobs.

The Languages panel uses registered `languages.settings.*` messages throughout,
including accessible names, coverage and error states. Compose the pure
`messageCatalog` from `@happyvertical/smrt-languages/i18n/catalog` into the app's
explicit catalog before its first request; it includes reviewed English and
Spanish. Standalone components fall back to registered English. Regenerate the
English snapshot with `node scripts/generate-message-catalogs.mjs languages`
after changing `src/svelte/messages.ts`.

Manual wording and AI results use the shared catalog placeholder validator.
Reordering and repeating names are allowed; the exact set of renderer-recognized
names (including hyphens, dots and spaces) must match the source. Review also
checks this contract before approving older generated wording. Reset remains
available to remove invalid overrides.

### Scoped AI fill

Import `LanguageFillCoordinator` from `@happyvertical/smrt-languages/jobs` on
servers only. Construct it with the authenticated `LanguageSettingsService`, its
DB options and immutable scope, and trusted source-locale catalog definitions.
Never accept a scope or source template from the browser. `preview(selection)`
returns the scope and eligible count; `enqueue(selection)` rechecks authorization
and exact coverage, queues eligible entries, and reports per-entry enqueue
failures. `retry(selection)` uses the same eligibility checks. `progress(ids)`
queries only jobs in the bound scope and returns sanitized errors. Use the
settings service's review action to approve generated overrides.

An APP owner can fill installation-wide strings while a tenant is active. The
coordinator completes authorization in that original request context, then uses
public `withSystemContext` only for APP job persistence; native job ownership
stays `tenantId: null`. Tenant operations and callers without an active tenant
keep their existing context. Preparation, feature checks, revisions and tenant
glossary reads remain outside elevation, and the original context is restored
on success or failure. Progress retains its explicit ownership, queue, task,
method and payload-scope filters.

The enqueuer's optional `runJobPersistence` callback is a trusted in-process
boundary supplied by this already-authorized APP coordinator. It is not a
request/JSON option or a caller-controlled bypass flag, and is never persisted
in job arguments, options or deduplication identity. Direct enqueuer callers keep
the normal Job tenant guards unless their trusted host supplies a context.

An inherited regional fallback is still an exact-locale gap. Existing exact
translations, including human overrides, are excluded. The translation feature
flag and supported locale allowlist apply at enqueue and execution. Active jobs
share a durable tenant/scope/key/locale dedup slot; a completed or failed job can
be retried. Generated rows stay pending review. The callback-only
`LanguageFillPanel` uses registered `languages.fill.*` messages from the full
`@happyvertical/smrt-languages/i18n/catalog` (English and Spanish). It previews the selected count and scope before enqueueing and
exposes progress refresh, failures, retry preview, and review navigation.
The generated panel sends search/package selectors, omitting explicit keys for
all missing strings. Catalog size does not truncate selection: the server
rechecks every matching gap. Explicit API/MCP key selections remain bounded to
1,000 keys; progress reads use batches of at most 1,000 job IDs and retain all
accepted IDs for refresh if any batch fails.

Resolver jobs now keep tenant glossary, prompt bindings, billing, dedup identity
and output in that tenant. App jobs use app inputs and write app overrides.
Queued work captures a durable mutation revision: administrator save, review,
and RESET (even when there is no override) invalidate that revision. The worker
claims it and inserts the generated override in one transaction. A human change
made during the AI call wins; stale or duplicate work skips persistence. Revision
tombstones must survive RESET. Run migrations for `LanguageMutationRevision`
before enabling language management; the worker never creates application tables.

### Read-only bulk interface resolution

`resolveLanguageStrings(keys, options)` resolves a request's interface dictionary
with one public app-override list read and at most one list read for its supplied
tenant. It uses the caller's database/transaction, builds maps only for that call,
and never queues jobs or shares a catalog/locale/tenant cache. At each locale in
the fallback chain it preserves tenant → app → file config → shipped code order.
Runtime overrides, interpolation, strict misses and empty templates match the
single-key resolver. The existing `resolveLanguageString` worker/enqueue behavior
is unchanged. Pass explicit `codeDefaults` for application/version isolation.

### Authorized management transports

`createLanguageOperationExecutor` and `languageOperationDefinitions` provide the
closed, transport-neutral management contract. The host supplies authorization,
request-bound `LanguageSettingsService`/`LanguageFillCoordinator` factories and
the verified reviewer. Inputs select `scope: 'tenant' | 'app'`; they never carry
tenant IDs, session IDs, source templates, glossaries, or review actors. Unknown
fields (including nested preference fields), invalid locales and oversized
selections are refused before service creation. Progress rejects any unknown or
foreign job ID, including a mixed selection. Importing the root keeps jobs/AI off
the runtime import graph; only the host imports the `/jobs` coordinator.

### Interface locale switching

When the language-switching surface has no stored preference policy or explicit
host defaults, it enables the locales present in the application's catalogs. It
uses English as the default when available, or the first canonical locale tag in
sorted order. An empty catalog keeps the settings service's existing fallback.

Settings and fill panels resolve visible request failures and skipped-job notices
from the current interface snapshot, including after an interface-only language
switch. Request diagnostics remain sanitized; translation drafts and catalog
content stay in their original language. Coverage and eligible-string counts use
the active interface locale's number formatting.

### Persisted pre-scope translation jobs

Pending or retryable jobs emitted by the baseline producer remain executable.
Compatibility accepts only its exact seven-field payload and old deterministic
identity, inside authentic runner dispatch with matching native tenant ownership,
`languages` queue, task and method. A fresh, bounded native-row read also
requires null object ID/dedup key and the exact raw payload, including fields
that dispatch strips. Scoped jobs cannot shed JSON markers to become legacy.
Mixed/new snapshot, scope, model, token or
unknown fields cannot downgrade a job into this compatibility path. New scoped
identities retain their strict checks and may use explicitly configured queues.
Legacy jobs preserve their stored arguments on retry and adopt missing revision
snapshots only when both their own scope and inherited APP history are provably
pristine. Initial captures share a durable pristine marker; human and generated
mutations rotate it to an opaque UUID. Existing unknown UUID history is never
rewritten or guessed from timestamps: snapshotless work skips before the provider
when history cannot be proven. Explicitly queued scoped UUID snapshots remain
valid. The exact adopted pristine token participates in CAS, so resets racing
the check still win. Legacy jobs retain source/exact-gap guards and write tenant
results into that tenant without inventing historical enqueue snapshots. Unknown/malformed jobs fail closed; use
the authorized fill workflow to enqueue a new scoped job instead.
