<!-- Module doc for packages/core/AGENTS.md. Linked from the Modules table there. -->

# Collection reads

This module covers bounded collection reads beyond the basic query contract in
`packages/core/AGENTS.md`.

## Projections and related rows

`list({ select })` uses SMRT field names, maps them to database columns, and
returns plain rows without hydrating objects. It composes with `where`,
`orderBy`, `limit`, and `offset`, runs normal `beforeList`/tenant interceptors,
and is limited to column-backed fields; it cannot combine with `include`.
Declared text fields preserve their stored strings, including date-like values
in date-named fields. Other values retain the projection's existing formatting.

## Metadata search

[`queryMetadata()`](../README.md#query-metadata-across-collections) selects
a bounded page of distinct root IDs and the total before paging. Order is
ascending ID. A zero limit returns only the total. An offset past the end
still returns the total. The default is 50 and the maximum is 1,000, subject
to the collection's configured limits. The DataQuery expression budget counts
the root, each relation, each equality in `where` and each condition. Related
rows use correlated `EXISTS` and the DataQuery nesting limit.

- This is a server-side composition API. Never deserialize a caller-supplied
  graph. The host selects the collections, exact tenant, public columns,
  relation keys, JSON keys and fixed equality filters. Every node uses
  `buildProjectionQuery()` on the same database handle. This applies public
  column policy, STI and `beforeList` on each owner. A trusted restriction
  must be expressible at that stage. Hydration, `afterList` and download
  permissions do not participate. Obtaining an ID never grants file access.
- Every owner must project `tenantId`. An explicit null selects shared records
  only where the current context allows them. All rows must match that same
  scope. Use matching storage types for the local and foreign columns, and
  a root whose public `id` is unique within scope.
- Conditions are ANDed. Each `field` names an entry in its local `fields`
  map. Use `eq` and `isNotNull` on strings, booleans and numbers, plus
  `gt`, `gte`, `lt` and `lte` on numbers. Supply values in the fixed storage
  unit. A `key` selects one simple top-level JSON property. Missing, null,
  malformed or differently typed JSON does not match. A JSON string
  containing digits stays a string. Without a key, use a text column
  holding a literal string, an exact lowercase boolean or a JSON number.
  Numbers compare at double precision within the safe integer range.
- Search current, owner-approved values. Resolve corrections, time bounds,
  conflicting observations and evidence through the owner and
  [single-subject reader](../README.md#typed-metadata-reads) before treating
  a value as authoritative. This search does not scan history or add
  arbitrary dotted paths to `list()`.
- Tested on SQLite, DuckDB, PGlite and PostgreSQL. PostgreSQL uses
  `pg_input_is_valid` (16+). The query adds no schema. Index tenant and join
  keys on the owning models. Runtime JSON keys have no fixed index target,
  so extraction can scan scoped rows. Promote hot fields to indexed
  projections at the owner before relying on index-backed range search.

## Linked display names

A model can name its records through one `foreignKey` or qualified
`crossPackageRef`, without maintaining a second copy of the name:

```typescript
@smrt({ display: { label: {
  via: 'profileId', field: 'name', fallback: 'Unnamed customer',
} } })
```

`via` is the local persisted reference field, `field` is a persisted scalar on
its target, and `fallback` is a required non-empty human-readable string.
Dotted paths and extra options are rejected. The build validates the owning
package's target manifest (declare the target package as a dependency). Both
ends must be public: sensitive, transient, relationship-valued and
`readPermission`-gated label fields are refused. Runtime repeats these checks
against the effective target, so an app replacement cannot weaken them.
`displayLabel` / `display_label` is reserved on models with this declaration.

The manifest carries `displayLabelProjection` and
`displayLabelField: 'displayLabel'`; web collection definitions add a read-only
text field. Display projection is lazy: `list({ displayLabel: true })` and
`get(filter, { displayLabel: true })` include it on hydrated JSON/public DTOs;
`list({ select: ['id', 'displayLabel'] })` returns plain selected values.
Filtering on `displayLabel`/`display_label` or sorting by it also requests the
projection. `count()` resolves it only when its effective filter needs it.
Filtering, ordering and pagination happen in SQL, with one data SELECT per list
page, independent of row count. Target lookup uses its existing primary-key index.

Plain list/get/count and persisted-field select calls retain their existing
contract: they do not construct, verify, query or join the display target. They
work when only the source schema is migrated. Generated/runtime REST list/get
routes explicitly request the projection for models whose web definitions
publish it, so record headings and reference sources retain human names.
A default read serving the opt-in `smrt[presentation]=displayLabel`
representation identifies the projection envelope with the HTTP response header
`SMRT-Presentation: display-label-v1`. The response retains the header on
304 and the representation's ETag covers the projection capability along with
the body. Custom route serializers retain their own DTO contract and send no
projection header.

The join resolves the effective qualified target (including same-name app
subclasses), runs the target collection's `onCollectionReady` hook (so a policy knows
the target's database on a fresh process) and then its `beforeList` authorization/tenant
scope and STI branch predicate, and never hydrates target records. Like other
plain projections, target `afterList` hooks do not run; row authorization must
be expressed in `beforeList`. Source/target tenant owners must match exactly,
including global-to-global links; a global source cannot reveal a tenant-owned
name. Missing, invisible, cross-owner, null or blank targets return the declared
fallback. A genuinely unmigrated target table also returns the declared fallback
through a constant SQL projection, preserving filter/sort/count semantics without
creating schema. Only the target verifier's typed `DB_SCHEMA_MISSING` is handled;
authorization, connection, malformed-schema and other failures propagate. Absence
is not cached, so a later ordinary migration makes names readable immediately.
There is no cross-tenant option on the projection. Explicit reviewed
cross-tenant workflows continue to use `loadRelated('profileId', { allowCrossTenant: true })`.

The label is a snapshot of the read, never a writeable model field. Saving a
hydrated object excludes it from persistence, and REST strips label input.
Fresh, unqueried instances do not have a projected label; reload through the
collection after a write. Requested display projections bypass the row cache and
REST uses a body-hash ETag so target renames cannot leave stale names behind.
Generated SvelteKit list routes share `parseRestListWhere()` with runtime REST
(its grammar, repeated-parameter refusal and boolean/datetime decoding are in
[build-knowledge](build-knowledge.md)), honor explicit `orderBy` with the existing stable default, and count the filtered
rows. Their tenant predicate still applies to client-supplied filters: both
transports force the `{ <ownership field>: null }` scope of a caller with no
tenant with `applyWhereScope()`, which drops every query filter on the
ownership column under any spelling or operator, on list, count and point
reads. Every dispatch site of a custom GET action (runtime REST collection
actions, emitted collection and item actions) passes its options through
`scopeActionOptions()`, which drops every ownership key the caller sent
(`tenantId`, and each ownership field under its property or column name) and
sets the request's scope under the ownership property (the actor's tenant, or
`null` without one; untouched for a system actor or a super-admin bypass on a
class that allows it). Named GET action arguments are read from the same
scoped options. All of it is decided by the request's tenancy, resolved once
per request from the live registry and the tenancy policy source
(`src/request-tenancy.ts`, see `agents/generators.md` "Request tenancy"), so a
model whose tenancy is registered at runtime is covered like one declared in
its manifest, and the bound collection interceptor holds every collection call
of the request to the same scope whatever an action does with its options.
The
ownership keys are the field the tenancy configuration names
(`tenantScoped: { field }`, default `tenantId`) and every runtime ownership
column (`ObjectRegistry.getRuntimeOwnershipColumns`). On a model owned through
another field, a column named `tenantId` is ordinary data and is never the
scope. Both answer a refused query (any typed 4xx from the route or the
collection: `INVALID_WHERE_CLAUSE`, `QUERY_FIELD_NOT_ALLOWED`,
`INVALID_ORDER_BY*`) with its status. Generated
list/get routes use the same body-hash rule and strip computed label writes.

### Request filters: fields the caller may read

`collection.list({ where })` is the framework's own read primitive: server
code filters on any column, including `readPermission` fields and the
`_meta_data` column, and the collection refuses only `sensitive` fields (a
plain `Error`). A request is different. Before a caller's filter or ordering
reaches the collection, every request-facing list and count calls
`assertQueryAccess(model, { where, orderBy }, { permissions })`
(`src/query-access.ts`) with the options it projects rows with:

| Key names | Answer |
|---|---|
| A `readPermission` field | Allowed when the caller's permissions include the slug |
| A `sensitive` field | Refused for every caller |
| The whole `_meta_data` / `meta_data` column, as a filter or a sort key | Refused for every caller; `_meta_type` stays |
| Nothing the model declares | Refused |
| A `where` that is not a record or the DNF array form | `INVALID_WHERE_CLAUSE` |

Keys are read by resolved column (`resolveWhereKey`), DNF branches are walked,
and for a shared table the policies of every family member apply. A refused
filter key is `QueryFieldError`: code `QUERY_FIELD_NOT_ALLOWED`, a typed 400
whose text (`Invalid filter field: '<key>'.`) is the same for an unknown and
an unreadable field. A refused sort term has one answer too: an ordering by
the `_meta_data` column, a `sensitive` field, a `readPermission` field (the
collection refuses those for every caller, [query-bounds.md](query-bounds.md))
or a field the model does not have is `QueryOrderByError`, code
`INVALID_ORDER_BY_UNKNOWN_FIELD`, text `Invalid orderBy field: '<field>'.`,
on every transport, so the answer never says which of these it was. An
ordering that is not a string or a list of strings is refused
(`INVALID_ORDER_BY`): what is checked is exactly what runs.

Where each transport takes the caller's permissions, which is where it takes
them for projection: runtime REST `APIContext.permissions`; in-process MCP
`MCPContext.permissions`; emitted SvelteKit routes the principal's one permission source
(`apiPrincipalFromLocals`: the first defined of `locals.permissions`,
`permissionSet`, `smrtPermissions`, `tenantContext.permissions`); emitted MCP servers the
`SMRT_MCP_PERMISSIONS` environment list (they have no per-call principal;
when it is set, each tool also needs its own permission in it, and when it is
unset the server warns once on stderr);
the assistant tool loop `run.permissions`. The CLI `list --where` is an
operator surface that prints unredacted rows and does not apply the check.
A new request-facing list must call `assertQueryAccess` too. Tests:
`src/__tests__/request-query-fields.test.ts` executes every transport.

### B1b test design

All tests use in-process SQLite and one database handle per fixture. No
projection writes exist, so rollback/idempotency cases are N/A; the save case
proves computed values never enter persistence. PostgreSQL/DuckDB execution of
the new join remains unverified.

| Behavior / reachable trigger | Positive | Negative / failure | Actor and executor | Contract / level | Command |
| --- | --- | --- | --- | --- | --- |
| Build a display declaration | One cross-package hop survives manifest/web generation | Missing/gated/sensitive/transient target, malformed hop, unknown option, reserved field rejected | Build author / scanner | Metadata / integration | core `pnpm test` |
| List/get/search/sort/count | Names filtered and ordered before a page; one SELECT for differently sized pages | Missing/blank link gets declared fallback; save never writes name | Collection caller / shared SQLite handle | DTO, pagination, query count / integration | core `pnpm test` |
| Target authorization | Visible owner A/B names match active scope | Other-owner/global links and hidden rows yield fallback; policy errors propagate | Tenant A, B, no active tenant / scoped SQL | Information boundary / integration | core `pnpm test` |
| Replacement target and source | App Customer projects app Profile title and custom field | Provider-only and existing ancestry/CRUD controls remain passing | App / public fixture migrations | Qualified relationship identity / integration | core `pnpm test` |
| REST freshness / input | Profile rename changes response and ETag | Caller label cannot become persisted input | REST caller / same SQLite executor | HTTP representation / integration | core `pnpm test` |
| Commerce canary | Customer's REST list/get/search source reads Profile name | Missing Profile displays Unnamed customer | Signed-in tenant owner / shared SQLite handle | REST → screens source / integration | commerce `pnpm test` |

## Bounded STI discriminator scopes

An STI child collection reads its own qualified `_meta_type` and all registered descendants by default. A migration that must read registered sibling types may opt into an
explicit allowlist:

```typescript
await impressionEvents.list({
  stiScope: {
    types: [
      '@anytown/advertising:AdImpression',
      '@anytown/advertising:LegacyAdImpression',
    ],
  },
  orderBy: 'created_at ASC',
  limit: 100,
});
```

`stiScope.types` accepts 1–50 unique, qualified, registered types, all sharing
the child collection's STI root. Empty, simple-name, unknown, duplicate,
unrelated, and non-child scopes fail at the collection boundary. The option is
supported by `list()`, `count()`, `counts()`, `facets()`, and
`listWithLatestRelated()`. These methods retain their normal field validation,
projection or polymorphic hydration, pagination and cache-key construction;
normal read and tenant interceptors still run and are ANDed with the allowlist.
Point reads through `get()` remain within the child branch; use a bounded
`list({ where, limit: 1, stiScope })` migration read when sibling hydration is
required.

Raw SQL helpers can use `getStiChildMetaTypes()` to obtain the same branch
discriminator set. The older `getStiChildMetaType()` returns only the class's
own discriminator for callers that intentionally require an exact subtype.

For one child per parent, use
[`latest-related.md`](latest-related.md). It uses a portable ranked CTE,
declared primary keys, adapter-specific offset-only syntax, explicit aliases,
and hydrates only the visible parent page.

## Facets, counts, and read plans

`collection.facets({ fields, where })` runs one bounded `GROUP BY` per requested
field and returns `{ field, values: [{ value, count }] }`. It accepts at most 20
fields, clamps value limits to 1,000 and the collection ceiling, never hydrates
objects, and applies the same read/tenant/sensitive-field rails as `select`.
Stored array/string-list values are grouped as stored; they are not unnested.
`collection.counts({ where })` returns `{ total, filtered }` through two scoped
`COUNT(*)` queries. Local coverage is SQLite/DuckDB; optional scalar PostgreSQL
coverage requires `SMRT_TEST_POSTGRES_URL`.

`executeCollectionReadPlan()` bounds concurrent reads across independent
collections while preserving the normal registry and collection options. The
caller supplies a positive `maxConcurrency`; the executor does not compose SQL,
cache, or alter pool defaults, and drains already-started work before returning
the first error.

`where` operators must remain aligned with `@happyvertical/sql`'s `buildWhere`:
`=`, `>`, `<`, `>=`, `<=`, `!=`, `in`, `not in`, and `like`. Arrays imply `IN`,
and null values render `IS NULL`/`IS NOT NULL`. `contains` and dot-notation JSON
paths are intentionally rejected until the SQL layer supports them. Two keys
that resolve to the same column and operator are refused; see "WHERE keys" in
[object-runtime.md](object-runtime.md).

For subclass-owned bounded SQL, `resolveListReadPredicate()` provides SQL scope
plus `finish(instances)`. Call `finish` exactly once on the final hydrated page
(including empty pages), after raw-query hooks and annotations, outside provider
fallback catches. It invokes normal `afterList` using the original `beforeList`
context and model identity. It does not fetch replacement rows after filtering.
ID-only consumers have no hydrated page and do not call this completion step.

`semanticSearchIdsWithAvailability()` is the protected fallback-aware boundary:
only absent embedding configuration or a failed `provider.embed()` returns
`available: false`. Invalid options, authorization, ranking, query, and caller
override failures propagate regardless of their error class. Public
`semanticSearchIds()` keeps its array/throw contract by throwing the returned
provider error. Consumers must branch on availability, never classify thrown
`EmbeddingUnavailableError` values from an entire search as provider failures.

Semantic ID eligibility binds its complete beforeList/STI/where predicate once
in a CTE per candidate chunk. Only the scalar eligibility mask leaves the
application database. Candidate chunks use the remaining conservative 999-bind
budget (minimum 1); a predicate already larger than that budget retains the
adapter’s existing capacity instead of being rejected by a new API limit.


### B1b reuse check and integration boundary

No production component, model, route, tool or file was added. Before extending
these APIs, the configured smrt-dev-mcp `review-smrt-project` ran on core,
commerce, smrt-svelte and smrt-web, and `build-context` architecture searched
for displayLabelField, display.label, one-hop names, relationship projections
and reference sources. The server offers context/introspection rather than a
separate component-search tool. Read `docs/knowledge/intents/index.md` and used
`rg` by name and purpose in core, commerce, profiles, smrt-ui, smrt-svelte and
chat, plus workspace-wide displayLabel searches. Planner's preview name lookup
is not a bounded, authorized collection query and was not reused.

| Addition in existing module | Existing capability reused / reason for extension |
| --- | --- |
| `DisplayLabelProjection`, `resolveDisplayLabelProjection` in ui-metadata | Extends the owning display-label contract; the existing resolver only accepted own fields |
| `resolveDisplayLabelSource` in collection | Reuses latest-related's target `beforeList`/STI pattern, public projection and ordering validation, primary-key resolution, and qualified relationship resolver |
| SmrtObject serialization / `_setDisplayLabel` | Uses the existing hydration and framework serialization seams; computed labels never enter registered/persisted fields |
| `parseRestListWhere` (now in query-access) | Extracts the existing REST bracket decoder for generated SvelteKit list/count queries; MCP architecture and `rg` parser/operator searches across core, smrt-web, smrt-svelte, smrt-ui and chat found no existing server decoder outside REST |
| Test-schema dependency expansion | Extends `getTestDatabase`'s existing physical-FK closure to the declared display read dependency |
| `display-label-projection.test.ts` | Test-only Display* models and fixtures reuse `getTestDatabase`, real SQLite, `GlobalInterceptors`, and generated REST; existing tests covered projections and relationships separately |
| commerce `customer-display-projection.test.ts` | Test-only setup reuses actual Customer, Profile, generated REST/web definitions and existing screens `createRecipeScreenReferences`/`screenRecordLabel`; no duplicate screen adapter |

The reference source and label resolver consume the generated computed field.
Screen derivation honors readonly metadata and cookbook policies; field-policy
enumeration for virtual labels is owned by smrt-fields.


Regression evidence: the same metadata assertion was executed against the
original `ManifestGenerator` from base `5368f3bada` and this implementation.
Base exited 1 with “display.label must be the name of an own field”; head exited
0 and emitted `displayLabelField: 'displayLabel'`. Temporary proof files were
removed. The executable scanner and SQLite suites retain the regression cases.

### Integration rebase: live exposure and effective STI identities

Projected names compose with the live exposure gate at the existing REST entry
boundary: disabled list/get requests return 404 before collection access, SQL or
conditional ETag evaluation. The collection projection does not change tool
approval policy or saved approval summaries; it is a read representation, while
owner decisions keep using the existing live tool gate and original principal.
No chat/approval implementation was changed.

`display-label-projection.test.ts` tests a retained ETag after enable → disable
and asserts zero SQL; `sveltekit-generator.runtime.test.ts` executes an emitted
projected list route, passes name search/order to its source, and verifies closed
exposure prevents list/count. The scanned same-name fixture also creates through
REST at the effective app STI root (private client discriminators stay ignored) and creates
a provider subtype through the collection API, then projects that related
subtype's name; provider cookbook identity enables the app Customer projection. Existing scoped SQL, sensitive-field and target
beforeList checks still apply. All persistence is in-process SQLite.


### Collection compatibility regressions (integration pass)

`86d148894b` made the collection field cache generation-sensitive. On refresh,
its synchronous registry fallback omitted the injected system fields returned by
`getAllFields()`, rejecting previously valid `select: ['id']`. Refresh now reuses
`prependSmrtSystemFields()` and retains generation invalidation for app edits.
The fallback remains a pure read, including on immutable collection views used
by semantic-ID adapters; it never writes into a caller-supplied cache.
`2b3e262839` made every read resolve the linked display source; Customer's
`607b20685c` declaration exposed that dependency to ads and other consumers.
Lazy opt-in above restores plain programmatic reads without removing names from
REST/web reads. Existing Content/ads expectations remain unchanged; projection
fixtures explicitly opt in where they assert a computed name.

| Invariant / trigger | Positive case | Failure control | Actor / executor / contract | Level and validation |
| --- | --- | --- | --- | --- |
| Registry generation changes after collection creation | Existing id/slug/context selections still work | Custom-primary-key synthetic id remains refused; sensitive/permission tests retained | Existing caller, same DB handle; SQLite memory/file, native DuckDB and JSON adapter | core collection-select suite; root turbo test/typecheck |
| Optional target is not migrated | Plain list/get/count and persisted select read only the source | Spies forbid target verification or join | Existing caller, in-process SQLite, collection compatibility | core display-label-projection suite; unchanged ads consumer test |
| Label is explicitly requested | Hydrated flag, plain select, filter, sort and count use fallback for missing table; later migration recovers | Target policy and storage failures propagate | Tenant A/B/global controls retained; same SQLite executor, no projection DDL/writes | core display-label-projection suite; generated route and commerce canaries |
| Generated web read | REST and emitted list/get request displayLabel; fresh linked names stay visible | Live gate still returns 404 before SQL; writable input excluded | Authenticated REST caller and public fixture / existing collection executor | core generated route suites; root turbo test |

Regression evidence: the new core cases failed on integration base `e6617a1e2e`
with the same invalid-id and missing-target-table errors. The identity-only fix
passes all 31 collection-select cases, including models with no declared fields. Caller audit found Customer is the sole
production model declaring a linked label; all Customer collection helpers and
consumers retain plain reads unless they request the name. Repository-wide tests
exercise the remaining callers. MCP review/context and name/purpose searches in
core, commerce, profiles, smrt-svelte, smrt-ui and chat found the existing system
field and table-verifier APIs; no new production helper or file was added.


## Inline contact columns (Q1 follow-up)

The existing linked display projection also reads the `writeThrough` fields on
its declared `via` link. Explicit display reads, or filtering/ordering/selecting
an inline field, share the same authorized target join. `name`, `email` and
`phone` are projected snapshots, never dirty inputs or source-table columns.
One list page still issues one data SELECT; sorting, filtering, counting and
pagination happen in SQL. Plain source reads remain independent of the target.

For non-column inline values, the owning model implements
`static resolveWriteThroughVirtualProjection(via, options)`: each named plan
returns bound SQL yielding `id` (linked target id), `tenantId`, `value`. Core
correlates it only to the authorized joined target with exact owner equality.
Use `collection.buildProjectionQuery({ select, where })` to compose those plans:
it reuses public scalar selection checks, normal beforeList policy and STI/tenant
scope without fetching or hydrating rows. It does not run afterList, like plain
`select`. SQL text is framework-authored; caller values remain bind parameters.
Commerce composes ProfileMetadata and ProfileMetafield public projections for
phone, retaining metadata ownership and the existing phone write/removal APIs.
No additional screen lookup, cache or duplicated contact storage exists.

Tests retain the original exact-one-SELECT REST canary. Additional cases compare
query counts across page sizes; filter/order/count email and phone before a
page; preserve later target edits when a read snapshot is saved; clear optional
values; refuse sensitive/gated projection fields; and apply target row scope.
Fresh owner onboarding applies each of the four bundled templates under lazy
activation before generated REST create(name only), detail, edit and clear,
plus assistant create. Execution is in-process SQLite; PostgreSQL execution of
the virtual scalar subquery remains unverified.

Reuse check: no new production file. Configured smrt-dev-mcp
`review-smrt-project` ran for core, commerce, smrt-svelte and template-sveltekit;
`build-context` searched projection composition, buildProjectionQuery,
resolveProjectionSource and readWriteThroughVirtualProjection. Read the intent
index and searched core, commerce, profiles, smrt-ui, smrt-svelte and chat by
name and purpose (displayLabel, metadata, list projections, writeThrough,
reference sources). The new methods extend the existing display/select builders
and snapshot setter seams; Profile's existing metadata writes remain canonical.

### Opt-in display presentation provenance (#5879)

Linked display declarations may carry a nonempty `fallbackKey`. This is shipped
presentation metadata; the authoritative `fallback` and every real target name
remain unchanged. Requested hydrated reads remember whether SQL used the fallback
in a per-instance WeakMap. The marker uses the exact same scoped join and blank
normalization as the label; missing target storage also marks fallback. It is
never hydrated into a field, saved, or injected into `toJSON()`.

`toPublicJSONProjection(value, options?)` (root and browser exports) returns
`{ data, presentation?: { displayLabel: { isFallback: boolean } } }`. `data` is
exactly `toPublicJSONValue()`; raw JSON and unprojected models have no trusted
provenance, even if their fields imitate metadata. A real target name equal to the
fallback has `isFallback: false`. UI translates `fallbackKey` only with explicit
`true`; absent/malformed/unknown hints retain the literal value. The internal SQL
alias `_smrt_display_label_is_fallback` is reserved on projected models and never
enters domain JSON.

Runtime and generated REST GET opt in with `?smrt[presentation]=displayLabel`; unknown
or absent modes retain the legacy response. A detail read returns one projection
envelope; a runtime list is an array of envelopes; a generated list retains its
`{ items, count, limit, offset }` wrapper with envelope items. No domain field is
reserved for the sidecar. `smrt[presentation]` is an explicit protocol query option; raw `presentation=x`
retains its ordinary domain-filter meaning. The namespaced bracket form was
previously an unsupported operator and never a valid domain filter. Explicit custom route
serializers keep their existing output contract. Stock default loaders request
this mode and hold presentation outside their record data.

Test matrix (all reads, no new transaction/write algorithm):

| Behavior / trigger | Positive | Negative / invariant | Context / executor | Runtime/dialect / level | Evidence |
| --- | --- | --- | --- | --- | --- |
| Hydrated label projection | Missing/blank target reports true | Identical real name reports false; canonical JSON unchanged | Source owner / existing scoped join, one database handle | Node SQLite, DuckDB, PostgreSQL via PGlite / integration | `display-label-projection.test.ts` |
| Projection envelope | Trusted hydrated instance includes sidecar | Raw JSON cannot forge provenance; collision-looking domain keys preserved; legacy model no metadata | Public projection / same instance | Node / integration | same |
| REST opt in | Detail and list supply sidecar | Missing/unknown mode byte-equivalent domain body; original permissions/tenant cases pass | Anonymous global owner + existing tenant fixtures / shared SQL handle | SQLite/PGlite; focused DuckDB / integration | same |
| Emitted REST | Explicit requested mode returns envelope | Legacy records remain identical; existing scopes/ETags pass | Generated route / authorized fixture receiver | Node / generated runtime | `sveltekit-generator.runtime.test.ts`, conditional GET suite |
| Open declaration | Optional key retained | Empty/nonstring key and unknown options rejected | Package author / no database | Node / unit | display projection suite |

No equality-based localization is permitted. Locale switching, custom title
clearing and malformed sidecar rendering are covered by the consuming screen
owner. Rollback/idempotency are N/A: this provenance is read-only and ephemeral.

## Repeated reads in one page

After session admission, wrap an audited, read-only page load in
`withPageReadScope(async () => ...)`. A collection `get` or `list` with
`pageRead: true` then shares raw results for matching executor, tenant, user,
SQL, and scalar bindings. Each caller gets its own copy and follows the usual
interceptor and hydration path. A process cache is unnecessary. Without the
scope, normal cache options apply.

Use `hasPageReadScope()` when a service requires an active page to opt into
derived work. Recheck after asynchronous work before using or retaining it.
A suspended or finished scope returns false. The predicate grants no access,
and transaction eligibility still requires a check against the executor.

Declare a private `createPageRead<T>()` once per operation for immutable facts
outside collections. Include all actor, tenant and read inputs in its key.
Never share a mutable model, an authorization decision, or a database handle.
Failed reads are retried. The scope ends when its callback settles. Transactions
bypass sharing. Keep actions, endpoints, jobs and mutations outside the scope,
including any check that must observe writes. Use `withoutPageReadScope` at
fresh authorization boundaries. This optimization provides no database snapshot
or write invalidation.

Use `pageTableExists(db, table)` for optional storage in a read-only loader.
It delegates to the adapter and shares positive and negative results for the
same table, executor and principal only within that page. An error is retried.
A new request, a transaction or a call outside the scope probes live.
Keep schema changes and write preconditions on the adapter's live API.

## Package-owned named projections

`defineNamedQuery` from core declares `packageName`, `name`, default `select`,
`allowedSelect`, `requiredSelect`, `batchSize` and `maxBatchSize`. It snapshots
its definition. `resolve()` reads current `getPackageConfig(packageName)` on
every call, including runtime changes. For example, this app extends the
Education package’s lesson projection.

```typescript
packages: {
  education: { queries: { planLessons: {
    select: { mode: 'extend', fields: ['estimatedMinutes'] },
    batchSize: 200,
  } } },
}
```

The owning descriptor must allow each field. `extend` adds fields. `restrict`
selects a subset of defaults. `replace` selects any allowed subset. Each result
must retain required fields. Unknown options, fields, malformed selections and
out-of-range batch sizes throw. No predicates, actor, tenant or scope options
can come from named-query configuration.

`query.list(collection, { where, orderBy, limit, offset })` executes one plain
projection page through normal collection policies, defaulting `limit` to the
resolved batch size and rejecting a greater limit. Zero remains zero. Collection
maximums still apply. Only required columns are statically guaranteed. Other
allowed columns are optional because app overrides may remove them. This API is for
server composition. Request-facing hosts still
validate caller filters and ordering with `assertQueryAccess`.

Services can use `resolve()` directly to bound batches of parent IDs while
calling `collection.list({ select, where })` themselves. Do not use a row limit
when all children are needed. The service owns trusted predicates and exact
scope, and must account for configured collection limits without truncation.
No descriptor retains collections, results, principals or authorization state.
