# Object and collection runtime

`constructor(options)` → `initialize()` → ready for `save()`/`delete()`/`loadFromId()`

Models declaring `audit: true` use transactional collection CRUD with trusted
`SmrtCollectionOptions.auditTrail` identity and writer. `collection.update()` checks
registered mutable fields; audited creates refuse natural-key overwrites.
Direct object writes and custom overrides need explicit service recording.
Cascade reuse of a no-savepoint transaction requires an active framework-owned
transaction handle; raw caller transactions retain the ordinary delete limitation.
Guest actor: `{ callerKind: 'guest' }` (`AuditContext`) resolves to the reserved
`GUEST_AUDIT_ACTOR` with no user row or per-tenant identity. `requireAuditOptions`
accepts it only through that typed variant; a string `actorId` equal to the constant
is rejected and blank actors still throw. Entries carry `callerKind`; absent means user.

See [audit contract](../../../docs/content/audit-trail.md).

- `@smrt()` applies supplied options to declared fields after the outermost
  constructor finishes. If a constructor copies an option and normalizes it
  (for example, `this.tags = clean(this.tags)`), the normalized value survives
  both `new` and `initialize()`, even when it equals the field default. A child
  initializer alone cannot erase an option copied by its STI parent. Untouched
  nullable fields retain explicit `null`. Authoritative database hydration still
  applies stored values, including SQL `NULL`.
- `initialize()` loads from the database if an id or slug is provided.
- `save()`: upsert with STI validation, interceptor execution, auto-embeddings. Persisted objects (`isPersisted` — set by DB hydration and successful saves) upsert on `['id']` so natural-key edits (e.g. slug renames) update in place; new objects upsert on the natural-key conflict columns for ingestion-style dedup (#1472)
- Persisted `save()` uses loaded `updated_at` in its `UPDATE`; zero rows throws
  `RUNTIME_REVISION_CONFLICT`. Explicit `expectedUpdatedAt` binds a save or
  delete to an earlier snapshot. Remote guarded deletes bind the same predicate
  into the final `DELETE`; embedded adapters compare inside the shared write queue
  before cascading. That queue serializes same-process saves, deletes, and full
  `SmrtObject.withTransaction()` callbacks. Custom writes must preserve this
  public CAS ordering contract. PostgreSQL predicate:
  [revision-guard.md](revision-guard.md).
- Native DuckDB UUID columns are hydrated as canonical strings before model
  initialization, natural-key lookup, and embedded revision claims. Exact
  natural-key probes retain the interceptor-authorized filter when
  canonicalizing a wrapped identity. Custom embedded-CAS paths that consume
  persisted rows must use `getCanonicalPersistedRow()` so UUID identities are
  cast in the same coherent read before reuse.
- `is(criteria)` / `do(instructions)` / `describe()`: AI operations via function calling. They inject the object's own `toPublicJSON()` (sensitive fields stripped) as a "content body" so the model reasons over the instance. Options: `includeData: false` skips injection (for callers that already curate the relevant fields into the instruction); `maxDataLength` overrides the truncation budget. Neither key is forwarded to `ai.message()`. (#1567) `tier` / `latency` pick an inference tier client and tag usage; see [inference](inference.md) (#4750).
- `normalizePersistenceData(data)` is the synchronous final derived-column hook:
  shared save preparation passes read-only snake-case row data after the complete polymorphic
  `toJSON()` / `transformJSON()` chain and UUID coercion, then merges the returned
  columns before every insert/update/upsert branch. Declare permitted snake-case
  columns with `getPersistenceDerivedColumns()`, preserving super declarations.
  Declarations must name registered schema fields; framework identity, tenant,
  revision, STI metadata and natural conflict columns are always rejected.
  Undeclared return keys reject before persistence. The hook receives a frozen
  shallow row copy. Derive only the declared columns; do not perform I/O.
  Preserve `super` results. It does not alter plain/public serialization;
  use `transformJSON()` for that existing contract. Ordinary saves and eligible
  junction batches share this preparation. A custom normalization override makes
  a junction ineligible for batching, preserving its virtual per-row save path.
  Junction batches write new rows in one statement. Known collisions take
  the per-row path. A late untracked collision updates the existing row in
  place: the instance adopts the stored id before completion, so hooks,
  interceptors and the change feed see that row and an `update`, never a
  phantom id. The stored row is matched by conflict key exactly as the database
  stores it (case-sensitive text, integers; only a native UUID's letter case is
  folded), and only when every input matches one returned row; a group whose
  conflict key holds another type (a date, a boolean, a decimal) takes the
  per-row path before anything is written. A tracked collision rolls back all additions. Callers still
  own the transaction for an atomic remove-and-add replacement.
- `SmrtCollection.createMany(inputs)` is the bulk create: all-or-nothing, in
  input order, joined to the caller's transaction. An eligible batch (the
  framework's own create/save lifecycle, so no overridden create or model
  lifecycle, no audit trail, embeddings, write-through or `hooks` config, only
  `bulkMutation`-compatible interceptors, one table) shares `prepareSave()`
  with `save()` (validation, `beforeSave`, id, slug, timestamps, STI
  discriminator, derived columns), then probes once for stored ids and natural
  keys, sync tombstones and in-batch duplicates, writes multi-row INSERTs, reads
  generated/calculated values back once, and completes through
  `executeBulkAfter('afterSave')` (one change-feed append). Any ineligibility,
  preparation failure or collision returns the whole batch to `create()` per
  input inside one transaction, so adoption, derived-slug renumbering and the
  exact per-record errors are unchanged; the interceptors that ran during
  preparation run again there. A database error from a batch statement names the
  table, not the input. Read-back, `afterSave` interceptors and the change feed
  run inside the insert's transaction, so a failure there rolls the batch back.
  Two concurrent PostgreSQL loaders inserting the same caller-supplied natural
  key can both pass the probe. The multi-row INSERTs therefore run in a
  savepoint: a unique violation rolls the savepoint back and the batch takes the
  per-record path, which adopts the winner's row as `create()` does (the
  transaction stays one unit, all-or-nothing). Handles without savepoints (DuckDB
  native) keep the typed unique-violation error; their writers are serialized.
  Insert-only, STI and referenced models are batchable (unlike junction batches).
- PostgreSQL nullable natural-key upserts recheck an initial miss on the
  bound transaction under a per-key advisory lock. A late same-owner match
  keeps its original ID and creation time. An unloaded write to a tracked
  match fails without committing.
- `save()` error contract (#2366): unique/PK violation → `ValidationError` `VALIDATION_UNIQUE_CONSTRAINT`, NOT NULL → `VALIDATION_REQUIRED_FIELD`, both on the first attempt on every adapter; any other database failure → `DatabaseError` with the driver error on `cause`
- `getSlug()`: auto-generates from name → title → label → id; a candidate that
  slugifies to nothing (no ASCII letters or digits) is skipped, so the next
  candidate or finally the id supplies the slug
- A registered field named `options` collides with the instance's service
  options (`src/reserved-field-names.ts`): it is skipped on save, never applied
  onto `this.options` by the constructor or row hydration, has no value in
  `getFields()`, and is never assigned by `collection.update()` or
  `getOrUpsert()`. `collection.update()` validates the submitted keys first, so
  an `options` key on a model that does not declare it as an assignable field
  (undeclared or `readonly`) is refused with `VALIDATION_UNKNOWN_FIELD` before
  any write, like any other such key; only a declared assignable one is
  dropped. Each model class that declares it is warned once (keyed by
  constructor, naming the qualified model); an undeclared `options` key never
  warns. Registration still accepts the name; rename such a field.
- `loadRelated(fieldName)`: lazy-loads relationships (cached in `_loadedRelationships` Map). A cached single-target entry is tied to the key field's value it was loaded for: once the field names another row (or is cleared) the entry is dropped and the next `loadRelated`/`getRelated` resolves the current target, and a load whose key changes while it is in flight is discarded and the current key loaded instead (the key is rechecked after the single-table subtype read too, so a stale row never decides a `validateSubtype` refusal, and the reload goes through the same subtype and tenant checks); `isRelatedLoaded` agrees. Collection (one-to-many / many-to-many) entries carry no key.

On native DuckDB, `withTransaction(operation, { joinCallerDuckDbTransaction: true })`
can join a caller-owned transaction when the adapter refuses to nest. A
failure aborts the enclosing transaction and restores the object's
persistence metadata. Use the default when the operation must have
an independently owned transaction.


Relationship I/O resolves canonical source and target identities, not the public
display names. `relationship-loader.ts` owns target manifest hydration and inverse
selection for lazy, eager, junction and latest-related reads. An unresolved exact
constructor or ambiguous target fails before querying or caching a foreign peer;
legacy external string targets retain manifest discovery. Junction column naming
conventions still use display names. Cached reads retain their tenant rechecks.


## Model hydration

Initialization reuses the ordered field names for each exact model constructor
within a stable registry generation. The first resolution still loads manifests
and merges inherited fields. The cache holds only frozen name arrays. A registry
change sends the next instance through field resolution again, and public field
metadata reads keep returning their normal per-call descriptors.

The constructor wrapper resolves registered ancestors only when the current
class field maps have no match. The write-tracking and option-application passes
resolve them independently so a custom constructor can change registration in
between. Collection initialization still runs each model's hook in row order.

To measure a warmed SQLite list of 250 STI rows, run:

```sh
SMRT_BENCH_HYDRATION=1 pnpm --filter @happyvertical/smrt-core test issue-3047-hydration-registry-work.test.ts -t 'reports warmed STI list timings'
```

The suite prints the median of nine lists and checks the number of hydrated rows.
The ordinary test run checks repeated registry work deterministically.

## Plain-object serialization

`toPlainObject()` materializes the `toJSON()` / `transformJSON()` result directly,
without an intermediate JSON string for ordinary payloads. Native `JSON.rawJSON()`
literals are decoded once with `JSON.parse()`. Nested hooks and JSON omission/coercion
rules still apply. The active ancestor stack rejects cycles while allowing
shared siblings, which become independent plain copies. Arrays skip boxed-value
brand checks; other objects use intrinsic brand checks without reading user
`Symbol.toStringTag` getters. Customize the payload through `transformJSON()`.
The focused `to-plain-object.test.ts` suite compares legacy output and reports
warmed, interleaved per-row timings without a flaky timing assertion.

`pnpm --filter @happyvertical/smrt-core test:browser` bundles the production
`src/plain-json.ts` helper and executes it in Chromium with `process` and
`JSON.isRawJSON` unavailable. It is an opt-in local/browser release gate rather
than part of the default core suite: it requires the repository's
`playwright-core` dependency and an installed Chromium binary. Set
`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/path/to/chromium` to use an installed
executable; otherwise Playwright's managed Chromium is used. The normal test
suite covers the same helper through `toPlainObject()` on Node.

## Services never come from data

A model is constructed from one options bag that holds service configuration
beside field values. `SMRT_SERVICE_OPTION_KEYS` (`src/service-options.ts`:
`db`, `persistence`, `fs`, `ai`, `decisions`, `inference`, `usage`, `logging`,
`metrics`, `pubsub`, `sanitization`, `signals`) names the service keys once. It
is derived from `SmrtClassOptions`: a new option without a `service`/`internal`
decision in `SMRT_CLASS_OPTION_KINDS` is a type error.

- Every path where a collection builds a model goes through one builder
  (`SmrtCollection.buildItemOptions()` over `buildItemOptions()`): `create()`,
  `createMany()`, STI creation by `_meta_type`/`createType`, and row hydration
  (`hydrateResultRow()`, `createPolymorphic()`), including keys merged from a
  stored `_meta_data` blob. Data goes in first, the service keys are taken out
  of it, and every service the collection binds is applied last: always its
  `db`, `ai` and `decisions`, and any other service key it was created with
  (`Collection.create({ db, fs })` gives its objects that `fs`, on create and
  on every load). A service the collection does not bind resolves from
  configuration.
- Control keys in create data keep their meaning: `id`, `_meta_type`,
  `_skipLoad`, `_insertOnly`, `_adoptNaturalKey`, `_skipAutoEmbeddings` and
  symbol-keyed options a model defines. Only the service keys are taken out.
- To create through another database handle or AI client, bind a collection
  to it (`await Collection.create({ db: transaction })`). A service key in
  create data that is not a declared field is ignored and logged once per
  model and key.
- A model may declare a real field named like a service option (a `metrics`
  column). Its value travels beside the options under a symbol key no JSON can
  carry, and `initializePropertiesFromOptions()` reads service-named fields
  from there, so the field keeps its row value and `options.metrics` stays
  service configuration. `new Model({ ... })` called directly has no such
  split and reads its options bag as before.
- Request-facing write paths drop a body key when
  `ObjectRegistry.isServiceOptionInput(model, key)` is true: a service key the
  model (or an ancestor) does not declare as a field, and always `options`,
  the instance property that holds the service options. See
  [generators.md](generators.md) ("Write bodies set fields only").

Tests: `src/service-options.test.ts`,
`src/__tests__/create-data-service-options.test.ts`,
`src/__tests__/create-control-flags.cases.ts` (SQLite and PostgreSQL).

**A `get()` / `delete()` filter names a row.** `collection.get(filter)` and
`collection.delete(id)` take an id or slug string, or a plain object with at
least one condition. A number, a boolean, an array, `null`, `{}` or a class
instance carries no condition and would select whichever row the engine
returns first, so `assertGetFilter()` (`src/where-keys.ts`) refuses it before
`beforeGet` runs: `WhereClauseError`, code `INVALID_GET_FILTER`, a typed 400.
`update()`, `findById()` and `findOne()` reach the same guard through `get()`.

**`collection.update(id, values)` assigns declared fields only.** A key must
be an own entry of the model's field map or write-through map; `constructor`,
`toString` and other names a plain object inherits are refused like any
undeclared key (`WriteInputError`, `VALIDATION_UNKNOWN_FIELD`, a typed 400).
Request-facing update paths use the wider `applyUpdateInput()` rule, which also
accepts settable accessors; see [generators.md](generators.md) ("An update
sets declared fields and settable accessors").

## SmrtCollection Query

Projection, latest-related, facets, counts, and bounded read plans are
documented in [collection-reads.md](collection-reads.md).

`list()` and `query()` hydrate model instances serially in result order because
an `initialize()` hook may query through the same transaction-bound PostgreSQL
client. Keep this serialization invariant; use `select` when callers need plain
rows without model hydration.

Native DuckDB model hydration casts declared UUID columns to `VARCHAR` in the
read query because its JavaScript binding otherwise returns lossy HUGEINT
wrapper objects. Explicit projections apply the same cast for selected UUID
fields so bounded query envelopes preserve canonical row and relationship ids.
For STI child columns, raw `query()` SELECTs, and latest-related projections,
the read path describes the output types without evaluating the query, then
performs one data-bearing SELECT with UUID result columns cast to `VARCHAR`;
mutation statements are never reinterpreted or replayed.

**WHERE operators**: `=`, `>`, `<`, `>=`, `<=`, `!=`, `in`, `not in`, `like`.
Arrays auto-detect `IN`. NULL is a value, not an operator: `{ deletedAt: null }`
renders `IS NULL` and `{ 'deletedAt !=': null }` renders `IS NOT NULL`.

`convertWhereKeys` must accept only operators executable by the SQL builder.
`contains` and dot-notation JSON paths reject at the boundary; use `like` with
explicit wildcards. Adding operators requires SQL support first.
`src/__tests__/issue-2276-where-contract.test.ts` executes the accepted set.

**WHERE keys are caller spelling, not column names.** `ownerId`, `owner_id`,
`OwnerId` and `ownerId =` all resolve to the column `owner_id`
(`resolveWhereKey()` in `src/where-keys.ts`, the one definition of that
mapping). `convertWhereKeys` runs last, after interceptors and the collection's
own predicates are merged, and refuses a record in which two keys resolve to
the same column and operator (`WhereClauseError`, code `INVALID_WHERE_CLAUSE`,
a typed 400). A predicate an interceptor or the collection added is therefore
in the query or the query does not run; no other spelling replaces it. Two
operators on one column are a range and stay legal. An array under the default
operator is an `in`, so `{ ownerId: [a], 'owner_id in': [b] }` is refused too.
In the DNF form each condition record is checked alone; records of one branch
are ANDed by the SQL layer. Hydration filters (`loadFromId`, `loadFromSlug`,
`getId`) apply the same rule after `beforeGet`.

Anything that inspects a filter before the collection resolves it compares
`resolveWhereKey(key).column`, never a literal key: a `beforeList`/`beforeGet`
interceptor deciding whether a column is already filtered, or a route forcing a
scope. Collection-owned predicates (`mergeOwnedWhere`, used for the STI
discriminator) win over a caller key for the same column and operator under any
spelling; a caller key with another operator stays as its own condition even
when written exactly like the owned key (`_meta_type: [a, b]` beside an owned
`_meta_type: x` becomes `'_meta_type in'`; equality moves between `field =` and
the bare `field`), so both spellings filter alike. A forced scope
(`applyWhereScope`) drops every caller filter on its columns, any operator.
Reads that can return before `list()` (semantic search with an empty ranking)
check the caller filter first, so a refused filter is refused whatever the
stored data; their ranked ids are ANDed with the caller filter as a separate
condition, so a caller filter on `id` narrows the ranking under any spelling. Tests: `src/__tests__/where-key-collisions.test.ts`,
`packages/tenancy/src/__tests__/tenant-filter-key-spellings.test.ts`.

STI child collections auto-filter by `_meta_type`. Query bounds — `LIMIT 1` on `get()`, the `limit`/`offset` parser, the `orderBy` whitelist and sensitive/permission refusals, and the deterministic generated-list ordering (#2367) — are in [query-bounds.md](query-bounds.md).


## Junction reads and compatible writes

`byLeft(id, { relationship: 'attachment', limit: 20, offset: 40 })` and
`byRight()` forward `limit`/`offset` to the collection's existing bounds parser;
other options remain field filters. Pagination is read-only: `detach()` still
requires field filters and never deletes a page. Cursor pagination is not part
of this API; callers can use deterministic limit/offset pages.

`setLinks()` preserves replacement semantics: even retained right IDs get new
junction IDs/timestamps and delete/create change entries. `detach()` and
`setLinks()` batch compatible models automatically. Within 100 removed + added
rows and 900 inserted bind values, a warm SQLite/DuckDB/PostgreSQL operation uses
constant framework SQL: one snapshot, grouped owned-memory cleanup and delete,
one multi-row natural-key upsert, and one feed append per nonempty mutation
phase. Bootstrap, retries, and caller-defined work are excluded. The read
snapshot and in-memory work remain proportional to link count.

Eligibility is deliberately conservative and rechecked each call: base runtime
methods/accessors and collection create/attach behavior, one non-STI table,
compiler-owned declarative validators, no validated cross-package references,
no embedding generation, no incoming typed references, non-NULL unique
conflict values with no duplicate input conflict keys, and explicit consent
from every mutation interceptor. Otherwise the original virtual per-row path
runs. Larger sets retain that fallback; there is no truncated replacement.
Polymorphic association cleanup remains grouped through the owning cascade API
and invalidates every affected table. JSON export adapters retain their ordinary
lifecycle; unrecognized transaction-only DuckDB handles also fall back.
The tenancy interceptor consents only without directory dispatch/custom error
callbacks. Tenant checks and auto-population still run per row. The change-feed
interceptor appends every row and preserves tenant IDs and tombstones.

Bulk lifecycle preparation and completion are owned by `SmrtObject`; collection
initialization shares `createUnsaved()` with `create()`. Additional interceptors
may supply `bulkMutation.compatible()` only if grouped before/persist/after
phases preserve their behavior and before hooks have no side effects beyond
instance/context mutation. Preparation can discover an unsupported shape and
fall back; before hooks must tolerate that rehearsal. Unknown interceptors never
opt in implicitly.
The compiler marks its own callback-free validators by function identity.

The whole replacement remains nontransactional unless the caller supplies a
transaction. A delete group is atomic with its owned-memory cleanup and each
multi-row insert is atomic, so database failure can leave the deletion phase
committed without new links. No per-row prefix is promised for a failed batch.
The batch delete reuses an existing DuckDB transaction when the SDK explicitly
refuses savepoint nesting before running any work; it never replays a callback.
The legacy fallback retains its existing detectable nested-transaction refusal
for ordinary deletes inside caller-owned DuckDB transactions
([#2824](https://github.com/happyvertical/smrt/issues/2824)).
Public ordinary `save()` still owns revision CAS; batches only create new
instances and never use this path to overwrite a loaded revision.


## DispatchBus

- `emit(signalType, payload, metadata)` → creates persistent Dispatch record
- `on(pattern, handler)` → in-memory handler (immediate)
- `subscribe({ signalType, subscriber })` → persistent subscription (survives restarts)
- `process(subscriberName, handler)` → process pending dispatches
- Wildcards: `campaign.*` matches `campaign.completed` (single segment only)
- Tables: `_smrt_dispatch`, `_smrt_dispatch_subscriptions`
- Status: `pending → processing → completed` (or `failed`)
- Tenancy (`dispatch/tenant-resolver.ts`): `emit` stamps the server-derived
  tenant; no context stores `tenant_id` NULL (global). Under an active tenant,
  processing (`process`/`retry`/`cleanup`) matches that tenant plus global rows,
  but inspection reads (`list`/`get`) match that tenant only — global rows are
  system-only because their payload may belong to another tenant (#3301). Emit
  tenant-owned deliveries inside the tenant context so the owner can see them.

## Single Table Inheritance (STI)

- Base: `@smrt({ tableStrategy: 'sti' })` — children inherit, share one table
- Discriminator: `_meta_type` column with qualified names (`@happyvertical/smrt-content:Article`)
- Child fields: `@meta()` decorator → stored in `_meta_data` JSONB (not as columns)
- Columns win over `_meta_data` (#3238): `formatDataJs` never lets a meta key
  shadow a column the row carries, except a field the class declares
  `@meta()` (a same-named column then belongs to an STI sibling). `id`, tenant-ownership and `_`-prefixed
  keys (`isReservedMetaDataKey`, inherited tenant fields included) are dropped
  from the blob on hydration and save, object or JSON text (`sanitizeMetaData`).
- Explicit create discriminators must resolve to the collection's own model or a
  registered descendant. `createPolymorphic()` checks this before constructing
  the selected model; unknown classes and unrelated/sibling branches fail before
  persistence. It reuses the collection's existing qualified subtree resolver.
- Polymorphic queries: collection loads `_meta_type`, creates correct subclass dynamically
- Validation: fail-fast on save if `_meta_type` missing or mismatched
- Multi-level STI collections read their own discriminator and every registered descendant, never sibling branches. Decorate every intermediate with `@smrt()`; registration rejects an undecorated intermediate beneath an STI root.
- `ObjectRegistry.getDescendants()` memoizes descendant names per canonical
  class and registry generation, including empty lists for registered classes.
  Simple names, qualified aliases, and replacement identities resolve before
  lookup. Each call returns its own array in registry order. Registration,
  replacement, late manifest discovery, and reset invalidate the index through
  `registry/generation.ts`. Query permissions and tenant filters are evaluated
  on each read.
- `@smrt({ abstract: true })` makes a registered STI type readable but prevents saving an instance with its own discriminator. A base collection can still create a concrete descendant by passing that descendant's `_meta_type`. Generated surfaces expose only `list` and `get` for abstract models, including when custom actions were explicitly included.
- Set `validateSubtype: true` on a foreign key or cross-package reference targeting an STI child when it must reject sibling rows. Save checks through the child's collection, and `loadRelated()` rejects a stored sibling row. The physical FK targets the shared root table, so the collection's discriminator and tenant read scope provide the subtype check. Saves fail when the subtype target cannot be loaded, even if ordinary cross-package validation is disabled.

## Late parents

An inheritance chain read while a parent is unregistered (or whose `extends`
resolved to the class itself) is partial. `registry/partial-chain.ts` marks it
on the registration under a registered symbol, so every loaded copy of core
sees the mark and none caches it as complete. A partial chain holds for one
registry generation. Every `register()` / `registerFromManifest()` ends by
re-deriving partial chains, and re-merging `inheritedFields` already derived
from them, so synchronous readers (`restFieldReadPermissions()`, query access,
request input, generators) see a parent as soon as it registers. A table name
an object or collection derived from a partial chain is derived again after the
registry changes. A parent that never registers costs one chain walk per
partial class per registration. Complete chains rely on the targeted
invalidation in `class-registration.ts`.

## Same-named subclass replaces its parent (#4921)

This is rule 3 of the [data shape rules](data-shape-rules.md): an app hardens a
smrt class by overriding fields on a subclass, and the name decides the reach.

An app class that extends a smrt class, declares the SAME simple name and
declares `replaceParent: true` takes over the registry entry
(`same-name-subclass-replaces-parent`, `registry/collision-policy.ts`;
`replaceParent: false` and an undeclared same-named subclass are refused, see
[app-subclasses.md](app-subclasses.md)) and
records the old key in `replacedQualifiedNames`. smrt's own collections follow
it: `create()` and non-STI hydration build the app's class (`get()`/`list()` on
a shared table already resolved by `_meta_type`), and the STI discriminator is
the replacing class's qualified name (`@scope/pkg:Class`), so rows written
through either collection agree. A subclass with a DIFFERENT name is a new kind
and is not substituted; neither is an unrelated same-named class of another
package or a class that was never replaced.

- Lookup: `ObjectRegistry.getEffectiveClassByConstructor(ctor)` = live
  `getClassByConstructor(ctor)`, else the entry whose `replacedQualifiedNames`
  holds the key `ctor` registered under and whose constructor extends `ctor`
  (index memoized per registry generation, #3047). Never resolve by simple name.
- `SmrtCollection.resolveItemConstructor()` is the single place a collection
  picks the constructor to build; `getRegisteredItemClass()` uses the same lookup.
  A junction collection is created against the effective class too, and
  `setLinks()` judges batch eligibility on the constructor it will build, so an
  app subclass that overrides the lifecycle takes the sequential path at once.
- A direct `new Model(...)` in a service bypasses the collection and builds the
  class it imported, so an app subclass never applies. Package sources build
  registered models through the collection's `create()`, or where no collection
  fits through `ObjectRegistry.resolveEffectiveConstructor(Model)` (same rule as
  `resolveItemConstructor()`). `pnpm check:direct-model-construction`
  (`scripts/check-direct-model-construction.mjs`) fails on a new direct call; its
  baseline `scripts/direct-model-construction-baseline.json` may only shrink and
  each entry states why the call must stay (#4931).

## Child Accessors (R10)

`src/child-accessors.ts` installs a consistent `get<FieldName>()` instance method for every `@oneToMany` field at `@smrt()` registration time (e.g. `@oneToMany('OrderItem') items` → `order.getItems()`), delegating to `loadRelatedMany`. Two invariants:

- **Additive** — never overwrites a hand-rolled method of the same name (checks the whole prototype chain). `Profile.getMetadata()` (key-value) and `ProfileRelationship.getTerms()` are preserved.
- **Runtime-only** — attached to the prototype, invisible to the build-time manifest, so it never leaks into the REST/CLI/MCP surface.

When the target declares multiple FKs back to the parent, annotate `@oneToMany(Target, { foreignKey: '<inverseField>' })`; `loadRelatedMany` and the eager `include:` loader both honor it (else first-match).

## Mandatory persisted write predicates

`CollectionInterceptor.writeGuard` supplies trusted column predicates that callers
cannot override through patches or save options. Core conjoins these with CAS
conditions at the final mutation. Guarded new rows insert without unconditional
upsert fallback; existing natural-key targets update conditionally, with zero rows
failing closed. Embedded adapter checks execute inside the shared write queue;
PostgreSQL uses the final SQL predicate. Guarded policies disable bulk shortcuts
unless explicitly compatible. Preserve this enforcement in save, claimRevision,
delete and natural-key adoption paths, including transaction-bound executors.

Mandatory write guards preserve natural-key identity: only the row found and
owner-checked by the natural-key lookup can be adopted for a conditional update.
An unmatched natural key uses INSERT, even if its explicit primary key names an
existing row. Duplicate IDs therefore fail without changing foreign/global rows,
including NULL-bearing natural keys on PostgreSQL.

`requireInsertOnSave({ preserveDerivedSlug: true })` opts a model into new-identity
writes while retaining generated-name slug disambiguation. Explicit natural-key
collisions fail with the ordinary unique-constraint error; the create path of
`getOrUpsert` cannot override this policy. Loaded objects still update by ID and
run their model guards. The default without options remains strict INSERT for
every initial save, including generated slugs. Once requested, that stricter
policy cannot be relaxed by a later opt-in call from the model.

Same-name app subclasses replace the effective I/O identity while retaining
provider declarations for inheritance. See [app-subclasses.md](app-subclasses.md).

### Default signal logger reuse

`SmrtClass.registerAdapters()` keeps one SDK default console logger per module,
keyed by the SDK's documented `HAVE_LOGGER_LEVEL` input. Replacing that one cache
entry preserves existing instances' levels when the environment changes. Buses
and adapter instances remain per object; explicit logger configurations are
created independently. The shared logger exposes only stateless logging methods,
not tenant/user state or a public level setter. No SDK provider-selection or
configuration parser is copied.

Reuse inspection used MCP core review, the intent index, logging/default-adapter
searches and the installed SDK's public `Logger`/`ConsoleLogger` contracts. The
signal integration regression was red before the cache: two default instances
rescanned the environment twice. It now verifies no second scan, separate buses,
old/new levels across an environment change and independent custom configurations.
The cleanup/bus/sanitizer suites remain unchanged. This is runtime-neutral and
has no database executor, persistence or transaction changes.

### Identifier minification and lazy root

- Runtime registration, STI `_meta_type`, hooks, tools, embeddings, and
  collection query interceptors resolve class identity through
  `resolveDeclaredConstructorName()` (`src/registry/minified-name.ts`) and
  `getConstructorIndex()` rather than raw `ctor.name` / `this.constructor.name`.
  Classes with `@smrt({ name })`, `_manifestKey`, constructor-indexed manifest
  entries, or stamped package manifests (`__smrtPackage__` + `tableName` or
  decorator field/method signature) survive identifier minification (`esbuild
  --minify`, Vite/Rollup mangling) without colliding on identity or table
  claims. Two distinct unannotated classes that mangle to the same runtime
  identifier fail fast with `ConfigurationError`
  (`CONFIG_MINIFIED_CLASS_NAME_COLLISION`) naming `keepNames: true` and
  `@smrt({ name: '...' })`.
- Optional heavy subsystems re-exported from `src/index.ts` and `src/browser.ts`
  (`migrations/differ`, `generators/mcp`, `generators/rest`, `manifest/generator`,
  `schema/live-parity`, `schema/foreign-key-orphan-report`,
  `postgres-permissions`, `system/{diagnostics,retention,ai-prompt-compare,ai-usage-observability}`)
  keep synchronous public shells in the shared module and load `*-impl.ts` via
  dynamic `import()` so `nodeEntry[k] === browserEntry[k]` holds while boot and
  CRUD avoid loading unused subsystems (`issue-5216-import-footprint.test.ts`).
