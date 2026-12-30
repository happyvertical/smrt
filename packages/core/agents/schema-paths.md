# smrt-core/schema paths

Module semantics for `src/schema/` — which `SchemaGenerator` entry point reaches
a real database, what each one emits, and the rules that keep them in step.
Package orientation, the cross-module invariants, and the traps that apply
before editing anything live in [../AGENTS.md](../AGENTS.md) — read that first;
it links the relevant runtime and generation contracts.

The data shape rules these paths implement (required only with a reason, harden
by subclass, migrate all or nothing) and how each is kept are in
[data-shape-rules.md](data-shape-rules.md).

## Four entry points, two of which ship

`src/schema/generator.ts` exposes four index-emitting entry points. Their columns and indexes must agree for the same class.

| Entry point | Selected by | Status |
|---|---|---|
| `generateSTISchemaFromManifest` | `src/scanner/manifest-generator.ts` | **production** |
| `generateCTISchemaFromManifest` | `src/scanner/manifest-generator.ts` | **production** |
| `generateSTISchemaFromRegistry` | `src/testing/database.ts` (`getTestDatabase()`), `src/schema/utils.ts` (`generateSchema`; `ensureSchema` only as a fallback) | tests + runtime helpers |
| `generateSchemaFromRegistry` | the same two callers | tests + runtime helpers |

The migration differ and CREATE TABLE planner share adapter-aware engine
selection. A native in-memory DuckDB handle can report `:memory:` and expose
`exportTable`, so use the native and JSON adapter discriminators before URL
inference. For native DuckDB the differ reads inline UNIQUE constraints from
`duckdb_constraints()` because the adapter index list omits them.

Production DDL takes the manifest route:

```
@smrt() class ─▶ scanner ─▶ manifest.json ─▶ generate{STI,CTI}SchemaFromManifest
              ─▶ registered `schema` ─▶ ObjectRegistry.getAllSchemasAsDefinitions()
                 ├─▶ smrt db:migrate | db:diff | db:status
                 │     (the CLI drives SchemaComparer + MigrationTracker directly)
                 └─▶ migrateSmrtSchemas() / getPendingSchemaStatements()
                       (src/migrations/orchestrate.ts — exported for programmatic
                        use; no in-repo caller outside its own tests)
```

All four entry points share `SchemaGenerator.completeIndexes()` (#4946), the
single ordered tail after conflict/discriminator/unique indexes: slug lookup,
opt-in fields (including STI JSON paths), declared indexes (then STI descendant
declarations), default list ordering, polymorphic owner lookup, reference
columns **last**, then identifier limits. The registry schema builder calls the
same sequence after merging every contributor and conflict index whenever it
adds runtime columns absent from a manifest, or a class has no manifest schema.
It supplies the missing fields for opt-in indexing and preserves supplied
manifest indexes; reference suppression sees the complete table's indexes.
Current manifests that already supply every column retain their index sets.

Since #2359 the two families share one set of index helpers and
`src/schema/schema-path-parity.test.ts` runs the same fixture manifest through
the manifest paths, through `ObjectRegistry.registerFromManifest()` + the
registry paths, and through `getAllSchemasAsDefinitions()`, asserting identical
column and index sets. Extend that fixture with every generator change; a
divergence is a bug in the generator, not an exception to add to the test.

### Physical FK targets through STI (#5622)

Build-time FK reconciliation resolves the declared model identity in the local
and dependency manifests before choosing a physical table. An STI descendant,
including a multilevel or external descendant with no schema of its own, targets
the oldest STI ancestor's schema. Qualified references select only the named
package; simple names prefer the declaring package and reject ambiguous peers.
Qualified ancestors outside that view load through their owning manifests,
including transitive packages hidden by pnpm. The public manifest loader's
`fromManifest` option uses recorded load provenance; it does not substitute the
app's cached installation. Qualified ancestors prefer that owning installation
even when the app directly aggregates another installation of the same package; a
missing contextual ancestor never borrows the app's aggregate. Current caller-supplied local definitions outrank prior own-package manifests
before any owning-manifest lookup. Initial app target references retain app
resolution. Unknown load provenance refuses. Ancestry is bounded
by qualified identity and owning
manifests are memoized during traversal. Missing manifests do not authorize a
guessed table or constraint. Optional `Model.column` suffixes are parsed after the package qualifier, so dotted package
names retain their identity. Target id types, explicit SQL type overrides,
constraint engine restrictions and delete/update actions retain their meaning.

The static manifest, runtime generator and registry aggregation must yield the
same FK metadata and schema fingerprint. The built-core regression migrates and
queries in separate production processes using the same immutable artifact;
repair belongs in schema generation, never in stamp rewriting or startup bypasses.

### Field inheritance: one rule, one module (#4922, #4940, #4942)

"What fields does a class have, counting what it inherits" is decided in ONE
place: `resolveInheritedFields()` in `src/schema/field-inheritance.ts`, a pure
module (no registry or scanner imports, generic over any field shape with
`type` / `required` / `enum` / `description` / `related` / `_meta`). Callers:
`ManifestGenerator.mergeInheritedFields()` (build; manifest representation),
`getAllFields()` and `getOwnTableFieldsSync()` in
`registry/inheritance-resolver.ts` (registry representation; the latter feeds
`getAllSchemasAsDefinitions()` and `runtimeModelEntry()`). Do not write a
second merge loop; extend the module and the differential test.

Ancestors apply base to child, then the class's own fields last:

- **A redeclared field inherits parent options as defaults.** Only options the
  child states override them. Nearest wins per option, in either direction,
  for own-table and shared-table (STI) classes. A bare redeclaration keeps all
  options. To loosen, say so: `required: false`, `unique: false`, a lower `min`
  or a wider `max`. Scanner-inferred `required` and `default` apply to new
  fields. A same-type redeclaration keeps the parent value or its absence. A type change may use
  fresh inferred defaults for the new type. `_meta.__statedOptions` records the
  written decorator options, plus enum and relationship declarations, before
  registry normalization can mix inferred values into `_meta`. The decorator
  path writes the same list from the options the author passed. **An entry
  with no list** (a manifest built before the list existed, or one written by
  hand) uses the options it carries, as before this release, when it replaced
  its parent's field whole: its `default`, `description`, `enum` and the like
  win. The one exception is `required` and `nullable` over a parent that smrt
  needs (`requiredFor`): an older scanner inferred `required: false` for fields
  the author never touched, so they are not taken as stated. The field keeps
  the parent's `required` and `requiredFor`, and nothing is refused at run time
  (`CONFIG_REQUIRED_FIELD_LOOSENED` needs a stated `required: false`; an empty
  list also states nothing). Rebuild the manifest to get the list. The check
  reads `required` from the field or from `_meta`, since a registry field
  loaded from a manifest keeps the flag only under `_meta`.
- A type change drops inherited `sqlType`, `min`, `max`, `enum`, `default`,
  `backfill`, `minLength`, `maxLength` and `pattern`. Other options still
  inherit. Type means the field type (`text`, `integer`, etc.); changing it
  drops these type-bound options even between numeric types. A type the
  scanner could not resolve (an enum or class imported from a file it cannot
  read) is not a stated type: the build types it `json` and marks it
  `_meta.__typeUnresolved`, and the redeclaration keeps the parent's type and
  options (#4942).
- `null` clears an inherited option. Leaving it out inherits it. The effective
  field has no value for a cleared option, at either the top level or in
  `_meta`. The stated name remains so the clear survives later merges.
  This applies to `sqlType`, `default`, `backfill`, bounds, `pattern`,
  `description` and `readPermission`. Registry fields also keep tenancy
  markers, combine validators and fill a missing runtime `value`.
- A concrete declaration replaces a framework abstract base's default whole.
- `SmrtHierarchical.parentId` becomes a nullable self-referencing
  `foreignKey` bound to the class's own table: the class itself (own-table),
  the family root, i.e. the first concrete class in the chain (shared-table).
  A concrete ancestor's own `parentId` never replaces an own-table class's
  binding. The registry table of a hierarchical class gains `parent_id` even
  when its registration declares no `parentId` (decorated classes, an
  unmerged manifest); the schema builder's FK pass binds that field to the
  class's own table without a relationship lookup.
- Methods merge by a different rule (`mergeInheritedFields()` methods loop)
  and are not part of this.

An own-table class carries the ancestors' fields in its table definition: a
differently named subclass (`VipCustomer extends Customer` gets `name`/`phone`
in `vip_customers`) and a same-named one (an app `Customer` extending a package
`Customer` keeps the parent's columns on `customers`; the parent comes from the
dependency manifest through `extendsQualified`). Existing databases only gain
columns: a required inherited column with no default on a populated table is
the usual "required column not added" report. How a shared table unions its
family's columns is the schema builder's job and is unchanged.

`src/schema/field-inheritance-parity.test.ts` runs 144 declaration shapes
(table strategy x chain depth/placement x `SmrtHierarchical` base x the
nearer class's behaviour) through the manifest path (real scanner, manifest
generation, `registerFromManifest`) and two registry routes (decorated classes;
an unmerged manifest) and requires identical effective fields and columns. Its
known-disagreement list is empty and stays empty.

`packages/scanner/src/inheritance-resolver.ts` (`mergeFieldsForSTI`) still
pre-merges shared-table fields at the raw AST level, nearest declaration
winning, before types are converted. It works on `RawFieldDefinition`s (type
annotations and decorators), not converted fields, so it does not use this
module; the two agree because core's rule is nearest-wins as well.

### An app hardens a smrt object by overriding a field (#4932)

The nearest declaration wins, tighter or looser. The one limit: a field that is
required **and** carries `requiredFor` (`_meta.requiredFor`, #4923) may not be
made optional by a subclass. `resolveInheritedFields` reports it through
`onRequiredLoosened`; `ManifestGenerator.mergeInheritedFields()` throws
`CONFIG_REQUIRED_FIELD_LOOSENED` naming the class and field. The registry does
not pass the callback: the build is the gate. A required `@tenantId()` carries
`requiredFor: 'tenant-scope'` (scanner and `smrt-tenancy`), so it is covered by
the same fact.

What the database does with a stricter subclass field:

- Own-table class: the column is `NOT NULL`.
- Shared-table (STI) class: every column stays nullable, so `sti-hardening.ts`
  adds a table `CHECK` on PostgreSQL that is true for every other class:
  `_meta_type NOT IN ('<class>', ...) OR "col" IS NOT NULL`. One constraint per
  column lists the requiring classes, descendants included; its name is
  `smrt_ck_<hash of table, column, rule>`. It is carried as `schema.checks` in
  the manifest and `SchemaDefinition.checks`.
- It covers a field the subclass requires and the **base leaves optional**. A
  field the base itself requires keeps today's nullable column.
- The differ (`compareTableChecks`) adds a missing constraint (`alter_column`,
  alteration `set_check`), reports instead when live rows already break the
  rule, and drops a `smrt_ck_` constraint the manifest no longer declares
  (`drop_check`). Other constraints are never touched.
- SQLite and DuckDB get no constraint. SQLite cannot add one in place and
  DuckDB has no per-class form. There the rule is smrt's save-time check
  (`VALIDATION_REQUIRED_FIELD`).

### Index rules (#2359)

- **Reference columns are always indexed.** `ensureReferenceColumnIndexes()`
  runs last on every path and gives each `@foreignKey`, `@crossPackageRef` and
  tenant column `<table>_<column>_idx` unless an UNQUALIFIED index (no `WHERE`,
  no JSON path) already leads with it — the `conflictColumns` unique index or an
  `indexed: true` opt-in, or the column's own inline UNIQUE. A partial
  `WHERE _meta_type = …` index does not count: base-class polymorphic queries
  carry no discriminator predicate. `indexed: true` on a reference column is
  redundant. Roll the index wave out to production with
  `smrt db:migrate --postgres-safe` (concurrent-index mode, #2362): a plain
  atomic batch takes SHARE/ACCESS EXCLUSIVE locks for ~230 index builds. STI FK indexes are plain, one per
  column, not per-class partial.
- **No index on the primary key.** `<table>_id_idx` is gone from every path,
  and `conflictColumns` equal to the PK column set emit no conflict index
  (`ON CONFLICT (id)` binds to the PK constraint). `SchemaComparer` drops the
  legacy non-unique single-column PK index from existing databases without
  `--drop-indexes` when the live table reports that column as its sole primary
  key (never a UNIQUE one — on PostgreSQL that may back a custom-named PRIMARY
  KEY constraint, and `DROP INDEX` on it would fail the atomic batch).
- **Slug loading keeps its index.** Custom `conflictColumns` replace the
  `(slug, context)` unique index; `loadFromSlug()`/`getId()`/`getSavedId()`
  still filter on slug/context, so a plain `<table>_slug_context_idx` is kept
  (additive; routing those lookups through the conflict key would change which
  row a slug resolves to). The tenant-led default key below counts as serving
  it (`servesSlugLookup()`): a tenant-scoped slug lookup carries the tenant
  predicate (#2365) and is served by the prefix, so no second index.
- **Tenant default keys** are `(tenant_id, slug, context)`, plus `_meta_type`
  for STI. `ManifestGenerator.normalizeConflictColumns()` and
  `ObjectRegistry.getConflictColumns()` share `src/schema/conflict-target.ts`:
  resolve tenant fields through the schema owner/STI root, report group/bucket
  columns through the report, and custom PKs through their key. Explicit
  `conflictColumns` remain unchanged. The manifest, schema, knowledge, and
  runtime must carry the same value.
  Names remain `<table>_slug_context_idx` / `_slug_context_meta_type_idx`, so
  migration replaces a same-name global unique with tenant-led columns. That
  prefix serves tenant and tenant-scoped slug reads; a legacy standalone tenant
  index is dropped only with `--drop-indexes`.
- **Widening an explicit key** (e.g. `['key']` → `['tenant_id', 'key']`,
  #3126) renames its index, so migration adds the new unique and
  `SchemaComparer` drops the superseded one without `--drop-indexes`: a UNIQUE
  index named `conflictIndexName()` for its own columns, with no predicate,
  whose columns are a strict subset of a declared UNIQUE index. It is a pure
  relaxation (every row satisfies the wider key) and otherwise would keep
  rejecting rows the model allows. The maintenance-window rule below applies.
  DuckDB has no partial indexes, so its indexes count as predicate-free, and
  its quoted index columns (`"key"`) are unquoted before comparison (#3305 M1).
- **Optional NULL tenants** retain the SDK's NULL-equal upsert identity. Generated
  framework conflict indexes with nullable keys carry `nullsNotDistinct: true`;
  PostgreSQL 15+ creates `UNIQUE NULLS NOT DISTINCT`, enabling warm single-statement
  native upserts. Earlier PostgreSQL, SQLite and DuckDB retain adapter fallback
  semantics. Existing ordinary indexes are upgraded only through the explicit
  [NULL-equal maintenance migration](null-equal-indexes.md). Optional business
  unique fields remain NULLS DISTINCT; this marker is not inferred from them.
- **Tenant-key rollout requires a maintenance window.** Old code/new indexes
  and new code/old indexes both fail new-object saves because conflict column
  sets must match exactly; persisted ID-based saves still work. Backfill legacy
  NULL tenants first or scoped ingestion creates separate rows and cannot see
  the old global ones. Cross-tenant natural-key dedup now creates one row per
  tenant. Deploy code and migrate together in atomic mode: each table drops
  and recreates its same-name unique index, holding ACCESS EXCLUSIVE locks
  (including against reads) until commit. Size `statementTimeout` for the
  largest table. A valid old subset unique guarantees the superset build;
  missing/nonunique old indexes may contain duplicates and need dedup first.
  Include the reference-index wave in that atomic window. `--postgres-safe` is
  suitable for an additive reference-index-only wave, but a key replacement
  leaves a per-table gap between drop/build and a failed build leaves no arbiter
  until rerun. There is no automatic DOWN; reverting code requires deliberately
  recreating its old indexes.

- **STI `@field({ unique: true })` is enforced through indexes** (the differ can
  add an index to an existing table, never a column constraint): a full
  `<table>_<col>_unique_idx` when the STI base declares it, one
  `<table>_<col>_<class>_unique_idx WHERE _meta_type = '<qualified>'` per class
  when only descendants do — uniqueness per concrete class, not across the
  subtree. DuckDB/JSON have no partial indexes, so the descendant-scoped shape
  (`isStiSubtypeUniqueIndex`) is not emitted there — degrading it to a full
  UNIQUE would constrain every subtype; the DDL strategy and the differ both
  skip it, while other partial indexes keep degrading to full ones as before. Remember the
  framework serializes an unset text field as `''`, so a unique optional text
  field must be `nullable: true` with a `null` initializer or every unset row
  collides.
- **Every class in an STI hierarchy carries the schema of the one shared
  table**, generated from the root base (`ManifestGenerator.generateSchemas()`
  resolves the root through `findSTIBaseInfo`), so a child never treats its own
  descendant-only unique field as base-declared.

`src/schema/utils.ts` sits in between, and the two exports differ:

- `generateSchema()` (reached from `SmrtCollection.generateSchema()`) always
  rebuilds from the registry and writes the result back into the registry,
  replacing whatever the manifest registered for that class.
- `ensureSchema()` (reached from the deprecated `smrt db:setup`) is
  manifest-first: it takes `ObjectRegistry.getSchema()` plus the merged
  `getAllSchemasAsDefinitions()` table definition, and only falls back to
  `generateSchema()` when no schema is registered at all.

## Verification

Extend `src/schema/schema-path-parity.test.ts` for every generator change;
manifest, registry, and merged migration schemas must agree. Inspect regenerated
`dist/manifest.json` and schemas across affected packages, not only decorators.
Runtime `verifyPersistenceTable()` checks the migrate record and table existence.
Database drift checks compare with generated artifacts; they cannot detect an omission shared
by those artifacts. Use `smrt doctor --db` / `db:status --parity` for live parity.

Every new query predicate needs its index or an explicit reason none is needed.
Run `pnpm --filter @happyvertical/smrt-core test:postgres` for numeric types,
UUID casts, conflict targets, timestamps, or migrations. Schema-affecting options
must reach `SchemaGeneratorConfig` and both config rebuild sites:
`src/schema/utils.ts` and `src/testing/database.ts`.

Tenant uniqueness and conflict targets must include the tenant column; explicit
`conflictColumns` are author-owned and never rewritten. All reads, including
hydration, slug lookup, vector search, and memory, remain interceptor-aware.
Retry only transient errors classified through the cause chain; never retry an
aborted PostgreSQL transaction (`25P02`).

### Composite indexes are declared, not inferred (#2357)

The generated set only covers foreign keys, unique/conflict columns, the STI
discriminator, reference columns (#2359), default list ordering, and single columns opted in with `@field({ indexed: true })`. A list
workload's access path is composite, so declare it:

```ts
@smrt({
  indexes: [
    { name: 'contents_tenant_id_publish_date_idx',
      columns: ['tenantId', 'publish_date'] },
  ],
})
```

`columns` takes field names or column names in access-path order — filter
columns first, sort column last. Declare columns, not a direction: PostgreSQL
scans a btree either way, so an ascending index also serves the matching
`ORDER BY ... DESC` as an ordered scan with no Sort node. `unique` and `where`
(partial index) are honoured.

`appendDeclaredIndexes()` runs first on all four entry points, ahead of
`ensureDefaultListOrderingIndex()` (default ordering below) and `ensureReferenceColumnIndexes()`,
so a declared composite leading with the tenant column (or any reference column)
replaces the automatic standalone index rather than duplicating it.
Unknown columns, malformed entries, and a name collision with a different index
all fail generation — a silently dropped index only surfaces later as a
production slowdown. Keep both config rebuild sites aligned.

### STI subclasses declare indexes on the shared table (#3299)

`@smrt({ indexes })` on an STI **descendant** is emitted on the shared table
by `appendStiSubclassDeclaredIndexes()` (both STI entry points, after the
base's declarations; `getAllSchemasAsDefinitions()` and `getTestDatabase()`
inherit it). It goes through the same validation as a base declaration: known
columns, the 63-byte name limit, and errors on a collision. A UNIQUE
declaration is scoped to the declaring subtype with
`WHERE _meta_type = '<qualified class>'`, so siblings sharing the column are
not constrained. As with `@field({ unique })` on a descendant, each class in
the declaring class's own subtree gets a partial copy
(`<declared name, cut to 52>_<10-hex digest>`), so uniqueness holds per
concrete class there too, not across the subtree. DuckDB/JSON skip these
rather than widen them. A subclass UNIQUE with its own `where` is refused; declare a
combined predicate on the base. A plain subclass index stays unqualified, so
polymorphic reads can use it. Columns are emitted exactly as declared and are
never tenant-prefixed, as with explicit `conflictColumns`: put `tenant_id`
first for a tenant-local key (`['tenantId', 'rampEventId']`). Leave it out
only for a reviewed global identity (#3305 dispositions).

Migration: `db:migrate` adds the new index by name. A UNIQUE index fails
closed (the migration rolls back) when existing rows already duplicate the
key. Find and repair those rows first, scoped to the subtype
(`_meta_type = '<qualified class>'`), and never by deleting history to make
the index fit. With `db:migrate --postgres-safe` it is built `CONCURRENTLY`.
A failed concurrent build leaves an INVALID index, which the next run drops
and rebuilds after the data is repaired.

### Relationship targets resolve to a class name on both paths

`@foreignKey`/`@oneToMany`/`@manyToMany` accept a class, a name string, or a
`() => Target` thunk. The decorator invokes the thunk and throws when the target
cannot be resolved (never `related: ''`); the scanner unwraps the same thunk
from raw source (never `related: '() => Target'`). An unresolved target silently
costs the relationship edge, `loadRelated()`, and the FK-derived index (#2379).
A thunk resolves at decoration time, so a target declared later in the same
module is still in its temporal dead zone — use the string form there.
Runtime decorators retain the resolved constructor alongside the display name.
Inverse lookup and cascade planning resolve that constructor when queried, so
the target may register after its child without binding to a same-name class
in another package. String targets prefer the declaring package; ambiguous
unqualified targets never match an unrelated package's inverse edge.
Registry schema generation and the merged migration schema resolve the same
canonical target before selecting both its table and identifier type. The
manifest generator resolves unqualified targets in the declaring package.
Keep the merged schema in parity tests: `getTestDatabase()` preserves its
authoritative FK metadata over the generated columns, so testing only the
standalone generator cannot prove the constraint that reaches the database.
With an explicit `classes` list, `getTestDatabase()` builds that authoritative
schema with `getAllSchemasAsDefinitions({ tables })`: only the requested tables
and their foreign-key closure are merged and ownership-checked
(`CONFIG_TABLE_NAME_COLLISION` still fires for any of them), so an unrelated
collision elsewhere in the registry cannot abort the setup. The implicit list
checks every registered table (#3956).

Field decorator registration retains constructor ownership separately from the
simple-name inspection view. Custom decorators should pass the callback's
constructor as `registerFieldDecorator`'s fourth argument. Omit it only for
intentional legacy string-only metadata; that legacy metadata still composes
with constructor-owned options, but mirrored public decorator fields do not.

### Decorator-only field types agree on both paths (#4295)

A compiled model registered without a manifest entry sees only `@field()`
options, never the initializer or annotation the scanner reads. Without an
explicit `type`, a boolean `default` infers `boolean` on both paths
(`inferDecoratorOnlyFieldType` in `src/registry/class-registration.ts`, step
3.7 of the scanner's `ManifestAdapter.inferFieldType`); anything else falls
back to `text`. Numbers are never inferred at runtime (`0` and `0.0` are the
same value), so a runtime-only numeric field must declare
`type: 'integer' | 'decimal'`. Loading the manifest later still replaces the
decorator-only type. A database whose column was built from the old TEXT
expectation is not auto-cast; parity reports the drift for an explicit
migration.

### Schema change decisions (#4925)

Migrate makes the database match the code without asking whenever that is safe.
It stops only when it would lose or invent data.

`src/migrations/change-kinds.ts` owns `SCHEMA_CHANGE_KINDS`, the single table of
stable kinds and decisions for PostgreSQL, SQLite, and DuckDB (JSON uses DuckDB's
policy). `classifySchemaChange()` identifies the shape; `decideSchemaChange()`
returns apply, stop, or report and a message naming the table and column or
constraint. Producer `kindHint` values distinguish refusal shapes that share
SQL and flags; consumers never parse the human diagnosis.

Apply kinds carry executable SQL. Report kinds retain data: orphan columns
(including NOT NULL orphans that can break inserts), orphan indexes/unique
constraints, stale defaults, unrequested relaxations, possible rename notes,
and conversions already handled by another rebuild. Reports never set
`unactionableChanges` or `hasManualDrift`; these now contain exactly stop
decisions, even when a report has warning severity. Read `diff.changes` to
show all reports. The differ's executable-DDL helper and the CLI partition use
the same classification; a data-blocked advisory-only UUID conversion is a
stop, not a report.

Every data stop says `loses-data` or `invents-data` and explains why.
`UNRESOLVED_NON_DATA_STOPS` records existing refusals whose engine or adapter
support is incomplete: column alterations/rebuilds, unfinished JSON/UUID preservation
probes, live constraints that prevent UUID conversion, foreign-key additions/replacements/removals, and a missing referenced
parent column. These are explicit exceptions awaiting implementation, not extra
data rules. Unknown shapes stop as `unlisted`; source-coverage and real-comparer
tests guard against real differ output reaching that fallback.

### The three engines apply the same kinds (#4937)

Every kind that applies on PostgreSQL applies on SQLite and DuckDB too. The
table records, per engine, what is still different and why. This is the whole
list:

| Difference | Engines | Why |
|---|---|---|
| Shared-table `CHECK` (`check.*`) | PostgreSQL only | SQLite and DuckDB keep the rule in smrt's save-time check (#4932). DuckDB cannot add a constraint to a table and gives a `CHECK` no name. |
| Removing a foreign key (`foreign-key.drop-unavailable`) | PostgreSQL stops | The SQL adapter does not give the live PostgreSQL constraint name. SQLite and DuckDB rebuild the table instead. |
| Table declared `AUTOINCREMENT` | SQLite stops (`column.rebuild-unavailable`) | The rebuild would lose the sequence. |
| Table that references itself | DuckDB stops, when the change needs a rebuild | DuckDB cannot copy rows into a table whose key points at itself in one statement. A plain `ALTER` still works there. |
| A constraint on a dropped column | DuckDB stops | The rebuild cannot keep a table constraint that names a dropped column. |
| Two tables that would reference each other | DuckDB stops (the rebuild's kind, "overlap and cannot be combined") | DuckDB can create neither table first, and has no `ADD CONSTRAINT`. |
| A new table that references a table the migration alters or rebuilds | DuckDB stops (the rebuild's kind, "new table") | The new table is created first, and DuckDB then refuses to alter or drop the table it references. Adding a plain column still works. |
| Any rebuild | JSON adapter stops | It is DuckDB-backed but has no rebuild. |
| Calculated column (#4915) added or changed on an existing table (`column.add`, `column.generated-replace`, `column.generated-readd`) | DuckDB refuses before planning (`VALIDATION_GENERATED_DIALECT`) | Its driver cannot add a generated column to an existing table. |
| Calculated column made ordinary (`column.generated-to-ordinary`) | SQLite and DuckDB stop (loses data) | PostgreSQL `DROP EXPRESSION` keeps the stored values; a VIRTUAL column stores none, so its values would become the default or NULL. |
| `NOT NULL` dropped from a calculated column | SQLite stops (`column.rebuild-unavailable`) | The rebuild does not rewrite a generated column definition. |

Calculated columns otherwise: a changed expression is applied (recalculated,
not additive, so never by a table-limited run on a build table); making an
ordinary column calculated applies while no stored value would change
(`column.generated-from-ordinary`) and stops when one would
(`column.generated-from-ordinary-differs`, below); a rebuild
for another column copies only ordinary columns and keeps the calculated one
calculated. PostgreSQL compares expression renderings with EXPLAIN on the live
table and sends no probe for an expression that reads a column the same run
adds. A changed expression is `DROP COLUMN` plus `ADD COLUMN`, and on
PostgreSQL the drop takes everything tied to the column with it (read from
`pg_depend`, each row class decided in `postgresColumnDependents`): the
re-added column brings back its own expression, NOT NULL (a `pg_constraint`
row from PostgreSQL 18), UNIQUE and CHECK; the replacement re-creates the
declared indexes over it or whose predicate reads it; and `compareTableChecks`
adds back every declared shared-table `CHECK` it dropped in the same atomic
run, judged against the new values. A live NOT NULL the code no longer
declares is planned as its own `column.drop-not-null`. Anything else (an
index, constraint, view, trigger, extended statistics, policy or publication
column list smrt did not declare, a column comment, column grants) stops the
plan as `column.generated-replace-dependents`, naming each object. SQLite's
`DROP COLUMN` refuses such a column itself; the planner asks it first (below)
so the refusal is a named stop. Tests: `migrations/__tests__/calculated-column-kinds.test.ts`
and, on a real server, `calculated-column-swap-postgres.optional.test.ts`.

Planning rules for the swap (#5008). Each fails by name at planning, never as
a raw database error in the run:

- **Statement order (PostgreSQL).** The swap is two changes. The drop half
  (`column.generated-replace`, with its index drops) is hoisted before every
  other column change of the table; the re-add half (`column.generated-readd`)
  is appended after all of them, and the recreated indexes follow every re-add,
  each once (a declared index may name several calculated columns). PostgreSQL refuses
  to convert a column a calculated column reads (`0A000`), and a new expression
  may read a column the same run adds, so the old column is gone before any
  conversion and the new one arrives after every column exists, whatever the
  declaration order. SQLite plans the swap as one change (its rebuild carries
  the other changes); DuckDB refuses the swap before planning. UUID convergence
  conversions (run before all column changes) are not reordered: a calculated
  column cannot read a key or id column, so none is expected to depend on one.
- **Ordinary column made calculated (#5018; `column.generated-from-ordinary`,
  `column.generated-from-ordinary-differs`,
  `column.generated-from-ordinary-unprojectable`).** The conversion changes no
  stored value exactly when every row already holds the expression's value, so
  the planner counts the rows that differ (`judgeOrdinaryConversions`):
  PostgreSQL on the `checkProbeSource` rows (as the run leaves them), both sides
  cast to the declared type with `IS DISTINCT FROM` (a non-text live type must
  also survive the round trip back to itself, so a double 6.4 is not "equal" to
  the integer 6); SQLite on the live rows
  with `IS NOT`, numbers by value, timestamps as instants, other types as text,
  and an unprojectable stop when the run also changes a column the comparison
  reads. None differ: apply, with guard statements first in the change (on
  PostgreSQL `LOCK TABLE ... IN SHARE ROW EXCLUSIVE MODE`, so writers wait and
  readers do not) that count again inside the atomic run and abort it if a row
  now differs. Some
  differ: a stop with the count and three example rows in its message and in
  `change.recompute`; `smrt doctor --db` prints the same. `confirmRecompute:
  ['table.column']` (CLI `--confirm-recompute`) replaces the values on purpose:
  no guard, `change.recompute.confirmed`, and the run's record
  (`_smrt_migrate_runs.recomputes`, `ConfirmedRecompute`) names it. On
  PostgreSQL the conversion is planned after every other column change of the
  table, where the probe reads, and `postgresColumnDependents` / SQLite's drop
  dry run stop on anything the column drop would take with it. Table-limited
  runs refuse it (not additive); DuckDB refuses at planning. Tests:
  `calculated-column-recompute.test.ts` and, on a real server,
  `calculated-column-swap-postgres.optional.test.ts`.
- **Required column, NULL result (`column.generated-required-null`,
  `column.generated-required-unprojectable`).** A required (NOT NULL)
  calculated column that the run adds or replaces is checked at planning for a
  stored row whose new expression is NULL. PostgreSQL asks the `checkProbeSource`
  projection (the rows as the run leaves them: fills, conversions, added
  columns). SQLite evaluates the compiled expression on the live rows, and
  stops as unprojectable when another change of the run adds, converts or fills
  a column the expression reads. SQLite checks nothing itself when a VIRTUAL
  column is added, so without this a row breaking the declaration was left in
  place silently. Each is its own stop next to the executable swap.
- **Fill deferred by a type change (`check.deferred-fill`).** Constraint drift
  of a column (NOT NULL, its fill, its default) is judged only once its type is
  settled, so a release that converts and requires a column needs two
  migrations. This is deliberate, not folded into one run: NOT NULL, defaults
  and the NULL count are planned against the live column, and the conversion
  rewrites exactly those. What changes is the signal: a shared-table rule that
  rests on the deferred fill stops as `check.deferred-fill`, naming the column,
  instead of an unexplained `check.violated`. Migrate the type change first.
- **SQLite `DROP COLUMN` refused by a dependent.** Only SQLite's schema
  re-parse knows every dependent, so the planner runs the drop half in a
  savepoint and rolls it back (`sqliteDropColumnRefusal`; the table definition
  is compared before and after, and a rollback that did not restore it throws).
  A refusal (an undeclared index over the column; views and triggers do not
  block it, they read the re-added column again) is a
  `column.generated-replace-dependents` stop carrying SQLite's message. A
  read-only or busy database says nothing, so the run meets SQLite's own error.
  The dry run rewrites the whole table inside the rolled-back savepoint, so on a
  large table it costs write-lock time at planning, including `db:status`,
  `db:diff` and `smrt doctor --db`, not only `db:migrate`.
- **Triggers (known limit).** User triggers that fire on a fill's `UPDATE` are
  not replayed by the CHECK probe, which projects the run's statements without
  firing them, so on a table with such triggers the probe's view of the rows
  can differ from the real ones. No trigger replay is built; the `check.add`
  note in `smrt doctor --db` says so.

The shared-table `CHECK` probe reads the rows as the run leaves them: it
replays the run's own statements for the table, in run order, as projection
layers (fills of NULLs from a backfill or default, added columns, type
conversions, `DROP EXPRESSION`, replaced calculated columns, each calculated
column recomputed after every layer). A table that gains `_meta_type` in the
same run is never probed for a missing column
(`issue-4932-check-probe-pglite.test.ts`). A table lock (the #5018 conversion guard's
`LOCK TABLE`) changes no value and is skipped. A statement the projection does not
recognize is never guessed at: the rule stops as `check.unprojectable`.

How each engine gets there:

- **SQLite** rebuilds the table (below) for a type, `NOT NULL`, default,
  foreign key add, replace or remove, and a required column with a backfill.
  One rebuild carries every change of a table: the plan is built from the live
  definition, so a second plan would undo the first. `MigrationTracker` turns
  foreign keys off around it and checks them again before the commit, so a table
  other tables reference no longer stops the run. Dropping a column drops the
  indexes that cover it first, as PostgreSQL does.
- **DuckDB** (`src/migrations/duckdb-rebuild.ts`) refuses `ALTER` when the table
  has an index, when another table has a key onto it, and after an `UPDATE` in
  the same transaction. It also has no `ADD CONSTRAINT`. A change that works
  with `ALTER` once the indexes are out of the way is wrapped in `DROP INDEX`
  and `CREATE INDEX`. Any other change rebuilds the table, and every table that
  references it, in the migration's transaction: copy to staging tables, drop,
  create again from the live definitions, copy back, replay the indexes. DuckDB
  DDL is transactional, so a failure rolls every table back.
- **One DuckDB rebuild per connected group** (`combineDuckDbRebuilds`). Rebuilds
  whose groups share a table, counting keys a rebuild adds, become one plan:
  each table is created once in its final shape and filled once from its old
  rows, backfills included. Every other change to a table of the group runs
  after it; a table the rebuild starts to reference takes its changes before
  it. The diff order does not change the result. Planned one table at a time,
  a parent's rebuild created a changed child again from its old definition and
  lost the change while the migrate succeeded (rv4,
  `issue-4937-overlapping-rebuilds.test.ts`). Rebuilds that cannot be combined
  stop the whole migration before anything runs.
- **Combined DuckDB rebuilds read every table once.** When two rebuilds of
  one migration read the same table and it changed between the readings (a
  column added and filled by another connection), combining them would build
  the earlier definition and check it against the later catalog; planning
  stops with `TableChangedSincePlanError` instead, and a rerun plans from one
  reading.
- **The DuckDB rebuild checks its tables before it starts.** Its first
  statements (`planGuardStatements`) compare the live `duckdb_tables()` and
  `duckdb_indexes()` text of every table of the group with the text read when
  the rebuild was planned, and raise on a difference, for the reason given
  under "A SQLite type change is a table rebuild": a column or index added
  after planning is not in the plan and would be dropped with the table. The
  tracker reports it as `TableChangedSincePlanError`.
- **The DuckDB rebuild checks itself** before its staging tables are dropped:
  for every table of the group it compares the columns, indexes, foreign keys
  and row count with what the plan meant to build, and fails the transaction
  with the differences. SQLite has no such check: its rebuild touches one table,
  copies every column in one `INSERT ... SELECT`, and has no `error()` function
  to fail a transaction from SQL; `MigrationTracker` checks its foreign keys.
- **Atomic.** A rebuild that fails part-way leaves every table, row, index and
  foreign-key setting as it was. `sqlite-parity` and `duckdb-parity` tests fail
  a rebuild mid-way and compare the database before and after.
- Dropping `NOT NULL` from a manifest-nullable column applies by default on all
  three engines. A stale default and an orphan `NOT NULL` still need
  `relaxColumns`.

`packages/cli/src/commands/__tests__/db-migrate-engine-parity.test.ts` runs one
scenario table on SQLite, DuckDB and PostgreSQL (PGlite). Each scenario gives
its outcome per engine, and a test fails if a scenario differs by engine without
an entry in its `DIFFERENCES` list.

### Retiring a table (#5005)

Migrate never drops a table it was not told to drop. The policy was "migrate
never drops a table"; it is now "migrate drops only a table its owning package
has declared retired, with a reason, in a whole-schema run". Orphan detection
plays no part: the differ still skips `_smrt_` orphans and still only reports
the others (`includeDroppedTables` stays opt-in and separate).

**The declaration** is in the owning package's `package.json`, so the package
ships it and every install sees it:

```json
{
  "name": "@acme/orders",
  "smrt": {
    "retiredTables": [
      {
        "table": "acme_order_drafts",
        "lastOwner": "@acme/orders:OrderDraft",
        "since": "1.4.0",
        "reason": "Drafts are kept on the order itself.",
        "rows": "discard",
        "definitions": [
          {
            "release": "1.3.2",
            "columns": {
              "id": { "type": "UUID", "referenceKind": "id" },
              "title": { "type": "TEXT" }
            }
          }
        ]
      }
    ]
  }
}
```

`table` is the physical table, lower case only (SQLite and DuckDB compare
table names without case). `lastOwner` is the qualified class that last
declared it, and must be a class of the declaring package: a package may retire
only a table its own models declared. Only smrt's own packages
(`@happyvertical/smrt-*`) may retire a `_smrt_` table, and a smrt system table
(`SYSTEM_TABLE_NAMES`) can never be retired. `since` is the release that
retires it. `reason` is the sentence `smrt doctor --db` and the migrate output
show. `rows: 'discard'` is the only value; it is written out because dropping
rows is the owner's decision. Without it a retired table that holds rows stops
the migrate. The model class is removed in the same release that declares the
retirement.

`definitions` prove the table, not just its name: the table's columns and
types as the owning model declared them, one entry per published release, each
naming its release. A table can change shape between releases, and a database
may be at any supported release, so the declaration carries one definition for
each shape a supported database may still hold; migrate drops the live table
when it matches any one of them. Each is generated, never typed:

```sh
node scripts/retired-table-facts.mjs definition \
  --package @acme/orders --table acme_order_drafts --release 1.3.2
```

reads that release's published package manifests (from npm, or `--from` an
install), projects them through the registry, checks that `lastOwner`
declared the table there, and writes that release's entry of `definitions`
(replacing only that release's entry; the list stays in release order). Run it
for each supported release whose shape differs. A declaration without
`definitions` (or with the old single `definition`) fails the build and names
the command. `node scripts/retired-table-facts.mjs check` regenerates every
definition and every owners file from the published manifests and fails on any
difference, so a hand edit is caught (it fetches from npm, so it is not part of
the offline gate).

**Saving a snapshot writes its overlay.** `pnpm release:snapshot`
(`node scripts/release-upgrade-gate.mjs save [--root <built checkout>]`)
writes the new snapshot's `owners/<release>.json` from the same built checkout
the snapshot is captured from: that checkout's `packages/*/dist/manifest.json`
for every publishable package at the release's version (a package at another
version was not published at it), projected through this script's core as
`refresh` and `check` project the published ones. No registry is needed, so it
works offline. When npm answers, `save` then runs the `check` below for that
release, so the files are verified when they are created; offline, or before
the release is on npm, it says the check was skipped and names the command to
run later. A difference fails the save after the files are written. `prune`
removes an overlay with its snapshot.

**One command keeps them current.** The owners overlays and the definitions
both follow the snapshot set, so a change to `release-upgrade/snapshots/`
that `save` did not make (a base merge that adds a snapshot, a rebase) makes
them stale. Run

```sh
pnpm release-upgrade:refresh-owners   # node scripts/retired-table-facts.mjs refresh
```

after any such change, in particular after a base merge that adds a snapshot
(it reads npm, so it needs network). It is the backfill and repair tool for
overlays and definitions; it is idempotent:
it writes `owners/<release>.json` for each snapshot lacking one and rewrites
the others from the published manifests, deletes an overlay whose snapshot is
gone, and for every retired-table declaration in a package.json sets
`definitions` to one entry per snapshot release whose snapshot holds the table.
The gate fails on a snapshot with no overlay and on an overlay with no
snapshot, and names this command. `pnpm check:release-upgrade:owners`
(`release-upgrade-gate.mjs check --verify-owners`) also regenerates the
supported snapshots' overlays and definitions from npm and fails on a
difference, or when npm cannot answer. It is opt-in: the gate does not run it
by default, and PR CI does not pass it.

The projection runs through the current build's core, not the release's: a
base column or reference kind core gained after the release would show in a
definition and not in the release's tables. The upgrade gate compares each
definition with the release snapshots' physical columns (below), so that drift
fails the build. Between 0.61.0 and the time of writing no such drift
exists: every model table of the 0.61.0 and 0.61.1 snapshots has exactly the
columns the projection gives.

**How it travels** (`migrations/retired-tables.ts`): the manifest generator
(`applyRetiredTables`, run before the schemas so the stamp covers it) reads
`smrt.retiredTables` into the package manifest's `retiredTables`, each entry
carrying its `packageName`. A malformed declaration fails the build naming the
table. Every way in checks each entry again (`parseCarriedRetiredTable`,
`readManifestRetiredTables`) and keeps the entry's own `packageName`:

- `ObjectRegistry.registerPackageManifest()` validates every entry (declared
  same-name choices, coexistence, replacement tables) and the package's
  retirements against the registry before it registers the first or caches the
  manifest, so a refused package changes nothing. A refusal only registering can
  show (a sibling an earlier entry discovers, a relation between two entries of
  the package) throws part-way and leaves the manifest uncached; there is no
  rollback of the entries already registered.
  It registers a manifest's entries:
  its own package's, and, for a package built as an app (app-shell, whose
  `dist/manifest.json` merges its dependencies'), those of the packages in its
  `smrtDependencies`. An entry of any other package is refused, never
  relabelled. The own list replaces what the package registered before; a
  carried entry registers once per (package, table) and never replaces or
  shrinks the package's own list, so the same entry arriving through several
  manifests registers once in either load order.
- The CLI's manifest loader uses `ObjectRegistry.registerManifestRetiredTables()`
  with the same rule, except that an entry of a package the app no longer
  depends on drops out (stale) instead of failing. The release upgrade gate
  loads each built manifest through `registerPackageManifest`.
- The consumer plugin rebuilds the merged manifest's list from the current
  dependencies on every build: only the app's own entries stay from the file.
  A consumed manifest's entries are read by the `registerPackageManifest` rule;
  a malformed entry, or one of a package outside that manifest's
  dependencies, fails the build. A carried entry of a package the app reaches
  only through another package (not in its own `smrtDependencies`) is left
  out, because the build description and stamp would not honour it.
- The bundled build description (`BuildSchema.retired`) and the build stamp
  both read `honouredRetiredTables()` of the manifest, the same set.

`resolveRetiredTables()` is what a run honours, and what the migrate record's
stamp covers: with a build, the build's own list (a declaration only a package
loaded at run time carries is not honoured); without one, the registry's.

**Public and internal.** Public: the declaration types,
`readRetiredTablesFromPackageJson`, `readManifestRetiredTables`,
`honouredRetiredTables`, `parseCarriedRetiredTable`, `mergeRetiredTables`,
`ObjectRegistry.getRetiredTables()` and `registerManifestRetiredTables()`, the
in-batch stop `RetiredTableRowsAppearedError`, the comparer flags
`DiffOptions.retireDeclaredTables` and `DiffOptions.confirmRetireTables`,
`confirmRetireTables` on `migrateSmrtSchemas` / `getPendingSchemaStatements`,
and `readConfirmedRetirements` / `confirmedRetirementsOf`. Internal: `registerRetiredTables`,
`planTableRetirements` and `resolveRetirementContext`. A run plans retirements
only with `retireDeclaredTables` (`getPendingSchemaStatements` without
`tables`, `db:migrate` and `db:diff` set it). The comparer then resolves the
declarations and every declarer itself (registered classes, the compared
schemas, the build's tables, run-time lists stored in `_smrt_app_model_changes`
and smrt's own tables), so no caller can hand it a list or leave a declarer
out.

**What migrate does** (`migrations/retire-plan.ts`): change type
`retire_table`, kinds in `SCHEMA_CHANGE_KINDS`, checked in this order:

| Kind | Decision | When |
|---|---|---|
| `table.retire-owner` | stop (loses data) | An entry fails its checks (a `lastOwner` outside the package, a `_smrt_` table of a package outside smrt, no definition). The loaders refuse these already; the plan checks again, since a build description can be registered directly. |
| `table.retire-declared` | stop (loses data) | A model, a run-time list stored in the app model journal (even one this process never registered), or smrt itself still declares the table. A journal that cannot be read stops every retirement. |
| `table.retire-mismatch` | stop (loses data; the operator may confirm it, below) | The live table is not the one the declaration describes in any release it lists. Each definition is compared with the live table by the differ (`compareTable` on a fresh comparer, with the run's `postgresTimestampMigration`, `emptyTextAsNull` and `relaxColumns`), and its columns with the catalog's (generated and hidden columns included). A missing or extra column stops it. A type difference counts as the same table when the ordinary migrate would converge it without losing data or only report it (`decideSchemaChange` is not `stop`: a live PostgreSQL `int4` declared INTEGER, `varchar(n)` declared TEXT, a uuid held as text, a PostgreSQL `timestamp` declared TIMESTAMP under `postgresTimestampMigration`), and stops it when the ordinary migrate would stop (an incompatible type; that `timestamp` without the opt-in). On SQLite a column declared `INT2`, `INT4`, `INT8` or `MEDIUMINT` (SQLite reports the spelling; its affinity is INTEGER) also matches INTEGER, through `retireTypeEquivalence`, which only this comparison applies (`DiffOptions.retireComparison`); the ordinary migrate still stops on such a column (#5016). The check proves identity, not convergence. Constraints, defaults and indexes are not part of the definition. It needs no recorded owner, so it works for a database upgrading straight from 0.61.x. |
| `table.retire-rows` | stop (loses data) | The table holds rows and a declaration does not say `rows: 'discard'` (or the rows could not be counted). |
| `table.retire-dependent` | stop (loses data) | Something undeclared depends on it, one stop per dependent (see below). |
| `table.retire-unsupported` | stop (loses data) | The JSON adapter: it never drops, so a live retired table stops the run and no migrate record says it is gone. |
| `table.retire` | apply | None of the above. `DROP TABLE IF EXISTS`, last in the atomic batch, referencing retired tables first. Never `CASCADE`. |

**Confirming a mismatch (M3).** When the live table is the retired table at a
shape no supported release made (a hand edit, a release whose shape was never
declared), the operator confirms it by exact table name:
`smrt db:migrate --confirm-retire-table <table>` (repeatable), or in code
`confirmRetireTables: ['<table>']` on `migrateSmrtSchemas` and
`getPendingSchemaStatements` (`DiffOptions.confirmRetireTables`, with how it
was confirmed). Names are exact, never patterns, and match as live tables do
(without case on SQLite and DuckDB, exactly on PostgreSQL). The confirmation
lifts `table.retire-mismatch` alone, and only when the differences were read
(a catalog that could not be read or a comparison that threw still stops). The
table then goes through the rows, dependents and cycle checks like any other;
the owner, still-declared and JSON-adapter stops come first and are never
lifted. The stop message names, per release tried, every difference and the
rerun line (flag and code form), so the operator confirms what they can see;
`smrt doctor --db` (**Next migrate**) shows the same message. The drop carries
`retirement.confirmed` (`by: 'flag' | 'code'`, the differences); its note and
the CLI's drop list print them, and the successful run writes them, with the
table, package, last owner and release, to the migrate record
(`_smrt_migrate_runs.confirmed_retirements`, read by
`readConfirmedRetirements`; a run with a confirmation always writes a record).
A name that lifted nothing is a notice ("Ignoring ...").

**The code form's hazard.** In code the confirmation applies to every
installation of the app, including one where the mismatch means the live table
really is a different table under the retired name: the accident the
definition match exists to catch, and with `rows: 'discard'` its rows go with
it. It is meant for a local or desktop app where no operator can answer the
stop, after the differences were checked; anywhere an operator runs migrate,
use the flag. `confirmRemovedPackages` is the precedent. `smrt doctor --db`
cannot see an app's code options, so it still shows the stop.

These are named stops in the ordinary decision (`stops`, `heldBack`), never a
thrown error. An absent table is nothing to do, so the step is idempotent. Two
packages retiring one table drop it once, and only when both say
`rows: 'discard'`. Two whole-schema migrate runs at once may both plan the
drop; the one that finds the table gone (its row count, its lock or its
in-batch count) has nothing to do for it and ends cleanly.

**Rows written after the plan.** The plan counts rows outside any transaction.
A retirement without `rows: 'discard'` therefore carries a second count right
before its `DROP TABLE`, in the same atomic batch (`retire-guard.ts`, run by
the tracker). On PostgreSQL the batch first takes `LOCK TABLE ... IN ACCESS
EXCLUSIVE MODE` (in a `DO` block that tolerates a table another run dropped
meanwhile), so no writer gets a row in between. DuckDB has no table locks and
its batch reads one snapshot: a row another connection commits after the batch
began is invisible to the count and would be dropped with the table, with no
conflict raised (proven on DuckDB 1.4.3 with two connections). So the DuckDB
count also compares the table's storage row count (`duckdb_tables()
.estimated_size`, which counts every committed row whatever the snapshot) with
the one the plan read: any growth counts as rows. A write still uncommitted
when the drop commits fails at its own commit. SQLite has one writer at a
time. Rows found there roll the whole batch back, and `migrateSmrtSchemas`
returns the named stop `table.retire-rows` (the CLI fails with it). The lock,
count and drop stay in the atomic part in PostgreSQL concurrent-index mode.

**Dependents.** SQLite: `PRAGMA foreign_key_list` (whether foreign keys are
enforced or not) and views and triggers whose SQL names the table as a whole
word. DuckDB: `duckdb_constraints().referenced_table` (verified on DuckDB
1.4.3), views and macros whose text names the table. PostgreSQL: foreign keys
from any schema, every object `pg_depend` records on the table, its row type or
a sequence it owns (views and materialized views, policies, another table's
default on its sequence, row-type columns, inheriting tables, functions on its
row type), and functions whose body names the table as a whole word (a trigger
on another table is named by its trigger; one used only by the table's own
triggers goes unused with it). A model the build declares with a foreign key to
the table is a dependent too. The table's own indexes, constraints, triggers
and policies go with it. Retired tables that reference each other drop in one
run, the referencing table first; a cycle among them is a stop.

**Schema.** On PostgreSQL the differ looks for application tables in the active
schema. Implicit retirement remains limited to an app in `public`
(`RETIRE_POSTGRES_SCHEMA`), and its reads, locks and drops use that explicit
schema. A live retired-name table in another active schema stops the migrate
with `table.retire-unsupported`. An identically named table later on
`search_path` is outside the app and is left alone.

**Table-limited runs.** A run limited to named tables (`tables`: lazy
activation, the run-time model editor, `requireComplete`) neither plans nor
reports retirements: retiring waits for the next whole-schema migrate. A
limited run writes no migrate record, so the build stamp still forces that
migrate before production starts, except for a lazily activated local database
(below, "Migrate before runtime starts"). It stops only when it would create or add to
a table on the retired list (reason `retired-table`). `planRuntimeModelDDL`
throws `RetiredTableInUseError` for a run-time table under a retired name; its
`stop` is that same named stop (`reason: 'retired-table'`, kind `table.add` or
`column.add`). The deprecated dev/test `ensureSchema` (`SchemaManager
.ensureTables`) refuses a retired name too. Nothing else creates a table at run
time: `generateDDLFromColumns` (registry/schema-builder.ts) and
`SchemaGenerator.generateSQL` only render preview text.

**Run-time lists.** The app model editor journals every list in
`_smrt_app_model_changes`; a whole-schema migrate in any process reads it
(in the active schema, `public` for implicit PostgreSQL retirements) and counts each list's table,
its snake-cased plural, as declared. `createAppModelEditor` therefore refuses a
custom `store` that does not append through a store `createAppModelHistory`
made (`MODEL_HISTORY_JOURNAL_REQUIRED`); a wrapper that delegates to one is
fine. A run-time model app code registers directly with `registerRuntimeModel`
is not in the journal: only the process that registered it knows it, so in any
other process only the retirement's definition match protects its table. The
template host's own tables (`template-sveltekit/host/state.ts`,
`onboarding.ts`) are created with raw `CREATE TABLE`, are not models and are
unknown to the retire step; that matters only if a retirement ever names one.

**Build stamp.** `retiredTablesStampInput()` (table, whether rows may be
discarded, and the columns of each definition, not their releases) is part of
`computeSchemaFingerprint()`; the key is left out when nothing is retired, so
no existing build's stamp moves. The plan and the stamp read one set
(`resolveRetiredTables`). Parity tests: `issue-5005-retired-stamp.test.ts` (a
build whose only change is a retirement is refused at startup until migrate has
run, migrate records the stamp the build made, and with several packages and a
run-time-only declaration the plan and the record's stamp cover the same set).

**Coverage.** `table-retire.test.ts` runs the step on SQLite with foreign keys
ON (and OFF for the foreign-key stop), DuckDB, and on PGlite under
`pnpm test:pglite` (dependents, a non-public `search_path`);
`table-retire-postgres.optional.test.ts` runs it on a real server (a failed
DROP rolls back its batch, materialized-view and PL/pgSQL trigger dependents,
a concurrent writer held off by the lock, concurrent-index mode, a non-public
`search_path`). It also covers the type equivalences per engine (an `int4`,
a `varchar(n)`, a uuid held as text, a PostgreSQL `timestamp` with and without
the opt-in, `emptyTextAsNull`), a definition with only some of the columns, a
live table without a declared column, a generated column, a database at an
older shape, a missing and an unreadable journal, the JSON adapter end to end,
two concurrent runs, and the DuckDB race with a second connection.
`retired-tables.test.ts` and `consumer-plugin/retired-tables.test.ts` cover
the declaration and every way into the registry and the build.

**Upgrade gate.** For each snapshot that holds a retired table the gate
restores that table in the shape the release created (and fails if it was not
restored, since a missing table would prove nothing), seeds it as for any model
table, migrates, and asserts the table was dropped by its retirement and the
schema converges (a `table.retire-mismatch` there means no definition matches
the table that release made; the gate test runs this against a real 0.61.1
model table). `checkRetiredDeclarations()` fails a declaration whose table is
in no supported snapshot (stale, so the list shrinks), whose `lastOwner` did
not declare the table in a supported release, whose `lastOwner` is not a class
of the declaring package, or none of whose definitions has exactly the columns
a supported snapshot holding the table has (projection drift, or a release
shape not declared; the failure names the command). Who declared
what comes from `release-upgrade/owners/<release>.json`, written by
`node scripts/retired-table-facts.mjs owners --release <release>` from that
release's published manifests, never by editing the snapshot. An owners file is
pruned with its snapshot, fails as stale without it, and fails when it names a
table its snapshot does not hold as a model table. A snapshot without one
cannot vouch for `lastOwner`, and the gate names the command.

**A declaration that goes stale.** Once no supported snapshot holds the table
the gate fails the declaration until it is removed. A database still on the
first-hop release (`upgradeFirstTo`) that upgrades after that keeps the table
as an orphan: nothing is retired, and nothing is lost.

### A SQLite type change is a table rebuild (#2370)

SQLite has no `ALTER TABLE ... ALTER COLUMN ... TYPE`, so
`src/migrations/sqlite-rebuild.ts` answers a `type_upgrade` on SQLite with the
statement list SQLite's own docs prescribe: stage a new table under
`_smrt_rebuild_<table>`, copy, drop, rename, replay the indexes and triggers.
`SchemaComparer.compareTable` swaps that plan in for the differ's
"requires table recreation" placeholder, so `db:migrate` applies it inside the
normal atomic batch instead of exiting 1 forever.

These properties of that module are load-bearing; keep them if you touch it:

- **The plan starts by checking that the table is still the one it was planned
  from.** The staging DDL, the copy list and the replayed indexes and triggers
  are all read at diff time, and SQLite holds nothing between planning and
  applying. A column, index or trigger another connection adds in that window
  is in none of them: it was not copied and went with the dropped table, with
  everything written to it, while the migrate reported success. So the first
  statements of every plan (`sqliteUnchangedTableGuardStatements`) compare the
  live `sqlite_master` text of the table and of each of its indexes and
  triggers with what was planned, inside the rebuild's transaction, and fail
  it on any difference. The failure is a CHECK on a temporary table whose
  constraint name is the reason
  (`smrt table rebuild refused: the table changed after the migration was
  planned`), so it holds for the tracker, the CLI and a caller that runs the
  statements itself. `MigrationTracker` reports it as
  `TableChangedSincePlanError` (`rebuild-plan-guard.ts`; internal, not
  exported); nothing was changed, and a rerun plans from the table as it now
  is. The plan's foreign-key guard asks the live catalog too
  (`sqliteReferencedTableGuardStatements`): it fails where foreign keys are on
  and any table references the target when the rebuild runs, so a child with
  `ON DELETE CASCADE` created after planning (or given its key by an earlier
  statement of the batch) cannot lose rows to a caller that runs the plan with
  foreign keys on. The tracker turns them off, so the guard passes there; a
  stale referencing set is no stop, since nothing cascades. Every rebuild plan
  runs the same live check again right before its `DROP TABLE`, after the
  staging table exists: a plan that adds a self-reference makes the staging
  table a child of the table it is about to drop. That pre-drop check is in
  every plan, the public `buildSqliteRebuildStatements` included (the messages
  maintenance uses it). The guard at the start, and the plan guard above, come
  from the differ's planner only, so a caller building its own plan holds the
  database for the whole of its read-plan-apply. Both checks read each table's
  keys in `main`, where the table was listed (`pragma_foreign_key_list(name,
  'main')`), so a temporary table of the same name cannot answer for a real
  child, and read the setting from `main.pragma_foreign_keys`; a missing
  answer counts as "on" (`CHECK ("safe" = 1)` would accept NULL).
  `rebuild-plan-guard.test.ts` covers both engines. Catalog reads skip
  SQLite's reserved `sqlite_` names by a literal prefix
  (`sqliteUserObjectName`, `schema/sqlite-internal-names.ts`): in `LIKE`, `_`
  matches any character, so `NOT LIKE 'sqlite_%'` also hid user objects such
  as `sqliteX_unique` from the rebuild's capture and its guard, and the
  rebuild dropped them.

- **The target shape comes from the live `sqlite_master` DDL**, retyping only
  the drifted columns. It is not regenerated from the manifest, so the rebuild
  never becomes an implicit `DROP COLUMN`, and it preserves table constraints,
  `CHECK`s, and `WITHOUT ROWID`/`STRICT`.
- **The rebuild is hoisted ahead of the table's other column changes.** Its
  staging DDL and copy list are captured at diff time, and the differ emits
  changes in manifest field order, so a new field declared above the retyped
  one would otherwise run `ALTER TABLE ... ADD COLUMN` first and have the
  rebuild silently drop it — both statements succeed and the batch commits.
  Rebuild first, then add columns to the rebuilt table.
- **The copy carries no `CAST`.** SQLite applies the destination column's
  affinity on insert — the same conversion a fresh table performs. An explicit
  cast is worse: non-numeric TEXT cast to REAL/INTEGER silently becomes `0`,
  and an ISO timestamp cast to NUMERIC-affinity `DATETIME` becomes its year.
- **Called on its own, it refuses when any table has a foreign key onto the
  target and `PRAGMA foreign_keys` is ON** (the SMRT adapter's default). The
  differ passes `foreignKeysSuspended` (#4937), because it runs the plan in
  `MigrationTracker`, which turns foreign keys off and checks them before the
  commit. Only a caller that runs the plan some other way meets the refusal. `DROP TABLE`
  performs an implicit `DELETE FROM` that fires `ON DELETE CASCADE` on
  children, and `defer_foreign_keys` defers constraint *checks*, not FK
  *actions* — verified: the child rows go. The target's own self-reference
  counts, because the staging table copies that clause and becomes a child of
  the table being dropped (verified: a two-row self-referencing table finishes
  the rebuild holding one row). Under the tracker (#4937) the rows are kept.
- **`PRAGMA legacy_alter_table` brackets the rename**, because SQLite ≥ 3.25
  re-parses the schema on `ALTER TABLE ... RENAME` and a view still pointing at
  the just-dropped table makes it fail outright. It is restored immediately
  after; a rolled-back batch leaves it set on that connection, which is inert
  here only because nothing else in SMRT renames a table.

All the drifted columns of one table share a single rebuild: the first change
carries the plan and the rest become `no change needed` comments that the CLI
classifies as no-ops.

### Explicit SQLite NOT NULL relaxation (#4413)

Removing an ordinary inline `NOT NULL` clause from a manifest-nullable column
applies by default on SQLite, as on PostgreSQL (#4937); it used to need
`relaxColumns: true` / `smrt db:migrate --relax-columns`. The flag still
controls a stale default and an orphan `NOT NULL` column. The local application
entry point forwards `smrt app migrate --relax-columns` under its existing
operation lock and refuses a live application writer.

The rebuild preserves live DDL, indexes/triggers and assigned rowids. Named
NOT NULL constraints, `ON CONFLICT`, AUTOINCREMENT tables, primary/generated target columns, missing
clauses and tables shadowing every rowid alias refuse rather than guessing.
Every rebuild the differ plans emits `PRAGMA foreign_keys = OFF` as a tracker
handoff (#4937; at first only the nullable relaxation did): `MigrationTracker` suspends FK enforcement **before** opening its
transaction, verifies suspension on both the base and transaction connection,
and checks `PRAGMA foreign_key_check` before commit. This avoids inbound FK
`ON DELETE` actions and preserves referencing rows. An active borrowed transaction
that cannot suspend enforcement, a mismatched transaction connection or an
adapter without transactions refuses. FK and legacy rename settings are restored
in `finally`, including after rollback. Run this maintenance operation with
exclusive access to the SQLite connection.

A caller that runs the returned statements itself (`getPendingSchemaStatements().statements`,
`getSQLFromDiff`, `planSqliteTableRebuilds`, `buildSqliteRebuildStatements`) in
its own transaction cannot suspend enforcement: `PRAGMA foreign_keys = OFF` does
nothing inside a transaction, so `DROP TABLE` would delete the rows of children
that cascade (verified by `issue-4937-rebuild-caller-executes.test.ts`, which
failed before the guard: the child rows went). Every plan for a table that other
tables reference therefore starts with the guard from
`sqliteForeignKeyGuardStatements()`: an INSERT into a temporary table whose
CHECK fails, with the reason as the constraint name, when `pragma_foreign_keys`
is 1. It runs ahead of every statement that changes data, passes under the
tracker (enforcement is off by then), and the caller's transaction rolls back.
The planner reads the references whether or not enforcement is on for the
planning connection. `buildSqliteRebuildStatements` takes `inboundReferences`;
leaving it out means "not checked" and adds the guard; pass `[]` only after
checking that nothing references the table. A caller outside any transaction
runs the marker, which turns enforcement off on that connection until it sets it
back. The data-loss change kinds (`column.rebuild-data-loss`,
`type.rebuild-data-loss`) are still produced by a direct planner call without
`foreignKeysSuspended`; the differ never produces them.

## What the differ compares (#2369)

`SchemaComparer` (`src/migrations/differ.ts`) compares each manifest column's
type, then — unless the type itself is drifting — its nullability and default,
and always reports what it will not touch:

- **Strengthening** (`SET NOT NULL`, `SET DEFAULT`) is executable on all three
  engines (SQLite by table rebuild, DuckDB by rebuild or index wrap, #4937).
  `SET NOT NULL` is preceded by an `UPDATE … WHERE c IS NULL`
  backfill of the manifest default (a DuckDB rebuild copies with `COALESCE`
  instead, because DuckDB refuses an `ALTER` after an `UPDATE`); without a default the live data is probed
  and, if NULLs exist, the change is reported (comment SQL + `advisory`) instead
  of emitting an ALTER that would abort the atomic batch.
- **Relaxing.** On every engine the migrator drops `NOT NULL` from a column the
  manifest declares nullable by default, with no flag and no opt-out (#4897,
  #4937). It
  loses no data and rejects no row, and the manifest is already trusted to
  tighten columns (`SET NOT NULL`), so a package release that relaxes a column
  must not strand consumers on `manual_migration_required`. The owner's
  direction is that the migrator makes the database match the code without
  asking, whenever that is safe (happyvertical/smrt#4920). Every such change is
  visible: `db:migrate` lists it under "Columns to alter" and logs
  `Altered column <table>.<column> (drop_not_null)`, and `migrateSmrtSchemas` /
  `getPendingSchemaStatements` return it in `relaxedColumns` (the former also
  logs one `Relaxed <table>.<column>` line each). This covers nullability only.
  `DROP DEFAULT` and orphan `DROP NOT NULL` remain report-only advisories until
  the caller passes `relaxColumns` (`db:migrate --relax-columns`); any other
  kind of drift is never changed silently.
- **Orphans** — DB columns absent from the manifest, DB tables no manifest
  declares (`SchemaDiff.orphan_tables`), and unclaimed `*_key` unique constraint
  indexes — are always reported. A NOT NULL orphan without a default is a
  `warning` advisory (every ORM insert fails on it); `includeDroppedColumns`
  (`--drop-columns`) drops it, `relaxColumns` relaxes it. Advisory-only changes
  carry no SQL, never reach the tracker, and do not fail `db:migrate`.
- **ADD COLUMN** is planned per engine: DuckDB rejects every inline constraint
  (add with `DEFAULT`, then `SET NOT NULL`, `CREATE UNIQUE INDEX`); SQLite
  rejects inline `UNIQUE` (separate `CREATE UNIQUE INDEX <table>_<col>_key`, the
  PostgreSQL constraint-index name, so the orphan sweep leaves it alone) and
  `NOT NULL` without a default on a populated table; PostgreSQL keeps constraints
  inline. DuckDB has no `ADD CONSTRAINT`, so the separate index is the only
  way to add uniqueness there; the bundled DuckDB 1.4.x resolves
  `ON CONFLICT (col)` through that index (the old #12684 limitation the DuckDB
  strategy's `requiresInlineUnique()` note describes no longer reproduces —
  the #2369 DuckDB test pins the upsert), older DuckDB builds may not. A required column with no default is enforced inline only on an empty
  table. On a populated one it needs a per-row `backfill` (#3008,
  `ColumnDefinition.backfill` from `@field({ backfill })`): PostgreSQL/DuckDB
  run `ADD COLUMN` (nullable) → `UPDATE … SET col = (backfill) WHERE col IS
  NULL` → `SET DEFAULT` (deferred, if declared) → `SET NOT NULL` → the unique
  index; SQLite adds it through the table rebuild (`sqliteBackfillPlaceholderSql`
  → `planSqliteTableRebuilds` appends `"col" TYPE NOT NULL` and copies
  `(backfill)`), one rebuild per table for every such column. The differ first
  probes `WHERE (backfill) IS NULL` on the live rows. With no default and no
  backfill, or with a backfill that yields NULL or will not evaluate, the
  column is **not added**: a manual `alter_column` (`mismatch.actual ===
  REQUIRED_COLUMN_NOT_ADDED`) names table and column, and `compareTable`
  withholds `add_index`/`add_foreign_key` changes on it. The same backfill
  repairs nullability drift (an existing nullable column holding NULLs).
  A backfill for a single-column unique target is also probed for duplicate
  values and refused by name. Partial unique indexes are exempt from that
  probe only where `supportsPartialIndexes()` holds (SQLite/PostgreSQL);
  DuckDB/JSON build them as full indexes, so they are probed there (#3015).
  DuckDB refuses `ALTER COLUMN` while any index depends on the table, so its
  `SET NOT NULL` is bracketed by `DROP INDEX`/recreate from `duckdb_indexes().sql`.
- **SQLite** has no `ALTER COLUMN`: a nullability or default alteration is a
  table rebuild (#4937, see "The three engines apply the same kinds"). A NOT NULL
  tightening with a declared `backfill` is performed by the same rebuild
  (`COALESCE(col, backfill)` in the copy), which also consumes `type_upgrade`
  placeholders.
- Defaults compare through `canonicalizeDefault()`, which folds engine
  renderings (`'x'::text`, `CAST('t' AS BOOLEAN)`, `CURRENT_TIMESTAMP` vs
  `now()`) by manifest type; an unclassifiable rendering skips the comparison
  rather than risking a false positive that would churn every run. The
  round-trip test (create from each DDL strategy → compare → zero changes) in
  `src/migrations/__tests__/issue-2369-*.test.ts` guards this.

### An existing table is compared or the run stops

Table names come from a catalog query that works on any handle. A table's
shape comes from the adapter's `getTableSchema()`, which a handle may lack.
`inspectTableSchema()` (`src/schema/inspection.ts`) therefore reads
PostgreSQL and SQLite from their catalogs through the handle itself when the
adapter has no inspector, so such a handle is compared like the database and
sees its own uncommitted DDL. On any other engine the adapter must provide
`getTableSchema()`. The SQLite reader reads the catalog the SQL adapter's
inspector reads and confirms the engine first (`SELECT sqlite_version()`; an
in-memory DuckDB handle can read as SQLite by its URL). For ordinary columns
the two return the same description except that the adapter's inspector hides indexes named like
`sqliteX_…` (it treats `_` as a wildcard) and marks only the first column of
a composite primary key, while the reader describes both. The reader names the
`main` schema in every pragma, so a temporary table of the same name never
answers for the permanent one, and matches names exactly;
`unreadable-table.test.ts` holds them side by side, so change them together.
Column names, including `__proto__`, are defined as own properties rather than
invoking object prototype setters. The query-only reader uses `table_xinfo`:
generated columns (hidden 2/3) remain visible, module implementation columns
(hidden 1) stay excluded. A generated column whose expression the owning
reader cannot describe is unreadable by name, never an ordinary or missing
column. All reads stay on the supplied handle, including caller-owned DDL.

A table the catalog lists that still cannot be described throws
`TableSchemaUnreadableError` from `compare()` and `compareTable()`, before
anything is planned, applied or recorded: a handle without an inspector on an
engine core does not read itself (DuckDB, say), an inspector that returns
nothing for the table, an inspector that throws (retained as the error cause),
an empty column description on SQLite or DuckDB, or a PostgreSQL view standing where the table should be
when read through a handle without an inspector. Such a table used to compare
as "no changes", so the rest of the plan applied and the run was recorded as a
migrate of a schema it never read. `getLiveSchema()` returning `undefined`
means "not there" only for a table the catalog does not list.

Table names are matched exactly everywhere in the plan, but two cases make the
engine and the plan disagree about which table a declared name means, so
`compare()` and `compareTable()` stop before planning with a named error and
change nothing:

- `TableSpellingMismatchError` (SQLite, DuckDB): a declared `items` and a
  catalog table spelled `Items`. The engine resolves identifiers without regard
  to ASCII case, so the two are one table to it and two to the plan (an orphan
  drop, an index predicate lookup or a rebuild would each address the wrong
  one). Only ASCII letters fold; `é` and `É` are different tables.
- `TemporaryTableShadowError` (SQLite): a `temp` table with the name of a
  declared table. Unqualified DDL resolves to the temporary table first, so a
  migrate would change it and record success while the permanent table stayed as
  it was. The reader's `main`-qualified pragmas keep inspection on the
  permanent table; the refusal keeps the DDL there too.

Name resolution is checked afresh on every comparison, including direct
`compareTable()` calls; an unreadable SQLite temporary catalog fails closed.
An exact-name match is unaffected. Rename the table (or the declaration) or drop
the temporary table.

The one exemption is the JSON adapter: its tables take their shape from the
data they hold, it exposes no inspector, and `smrt db:migrate` does not run
there, so its existing tables are still not compared. It is exempt only when
positively identified (`isJsonAdapterHandle`) or named by an explicit
`engineHint: 'json'`; `json` inferred from `exportTable` alone is not enough,
so a legacy wrapper that only forwards `exportTable` must pass the hint. Tests:
`unreadable-table.test.ts` (SQLite, DuckDB) and
`unreadable-table-postgres.optional.test.ts`.

### `schema.ddl` is a preview, not the table

`SchemaDefinition.ddl` / `manifest.json` `schema.ddl` is the engine-neutral
CREATE TABLE string from `SchemaGenerator.generateSQL()` with no engine: no
indexes, no triggers, abstract `REAL`/`JSON`/`UUID`/`TIMESTAMP`. It is kept for
backward compatibility only. Everything that needs an executable table renders
`columns` + `indexes` through `getDDLStrategy(engine)` — `db:migrate`
(`migrations/orchestrate.ts`), `MigrationGenerator` (default
`materializeStructuredSchema: true`; `false` is a deprecated opt-out),
`SchemaAggregator`, and `createIsolatedTestDbFromManifest` in smrt-vitest, the
last two via `src/schema/manifest-schema.ts` (`collectManifestTables` /
`renderCollectedManifestTable`). The cached string is merged in only for a
table whose contributors expose no structured columns (hand-authored
manifests); table constraints that exist only in the string are dropped with a
warning, as `db:migrate` drops them. Do not add a new consumer of the
string, and do not write a private CREATE INDEX renderer — the retired ones
dropped `where` and `jsonPath` (#2358). Every DDL strategy also spells out
`PRIMARY KEY NOT NULL`: SQLite lets a bare non-INTEGER PRIMARY KEY hold NULL.

### The merged table shape is registration-order independent (#2372)

`getAllSchemas()` and `getAllSchemasAsDefinitions()` fold every class that
shares a physical table — the whole STI hierarchy — into one shape. Both route
through `buildMergedTableSchemas()`, which groups contributors by table and
then merges them in a **deterministic** order: the STI base first, then
ancestors before descendants, then by qualified name.

The first contributor supplies fallback columns, `idType`, conflict columns,
cached DDL, and wins column conflicts. Keep base-first ordering even when a
child without manifest schema registers first.

Two invariants keep the two assembly paths agreeing:

- `createBaseColumns()` mirrors what `generateSchemaFromManifest` /
  `generateSTISchemaFromManifest` emit for the same table, so a table built
  from runtime field metadata alone has the same NOT NULL/DEFAULT shape as one
  built from a manifest. Note `_meta_type` is `TEXT NOT NULL` with **no**
  default, matching the generator.
- `fieldsToColumns()` reads `required`, `default`, and `description` from the
  top level *or* `_meta`. Registry fields normalize them into `_meta`
  (`manifest-field-merge.ts`), so reading only the top level silently dropped
  NOT NULL and DEFAULT for every registry-sourced field.

STI columns stay nullable regardless of the field's `required` flag
(`fieldsToColumns(fields, { stiUnionColumns: true })`): the table holds the
union of all subtypes' fields, so a column only one subtype declares is never
populated on a sibling's row. Declared defaults are still emitted. This matches
`generateSTISchemaFromManifest`, which sets `notNull: false` on every non-system
STI column.

When adding a class-level input to the merged shape, take it from the seeding
contributor rather than "whichever class arrives first", and cover it with a
child-first/base-first equality test.

### Default list ordering indexes

All four generators index `DEFAULT_LIST_ORDER_BY` (`created_at DESC, <pk> ASC`):
`ensureDefaultListOrderingIndex()` emits `(tenant column, created_at)` when
scoped, otherwise `(created_at)`. Resolve tenant columns by `referenceKind ===
'tenantId'`, not spelling. The tenant-leading pair also serves the reference
index requirement.

Only an unqualified, non-JSON-path index with the same leading columns suppresses
it. Append declared composites first, then default ordering, then reference
indexes. `(tenant_id, created_at, status)` replaces the default pair;
`(tenant_id, publish_date)` does not. Emit one plain index per STI table, since
base polymorphic reads lack `_meta_type` predicates.

Do not add direction or PK columns by inference: `IndexDefinition` has no
per-column directions, backward B-tree scans serve descending timestamps, and
the mixed-direction PK tie-break still needs incremental sorting within equal
timestamps.

### One conflict-target rule, applied on every producer

`save()` upserts on `ObjectRegistry.getConflictColumns()`; the schema must
carry exactly one unique index over those columns (or they must be the
primary key). Keep the derivation in `src/schema/conflict-target.ts` and let
every producer call it — the three manifest pipelines share
`ManifestGenerator.applyGenerationPasses()` since #2360 because
`ManifestBuilder` had silently skipped the report passes for months. When you
add a way for the key to vary (a new decorator option, a new class kind),
thread it through `getConflictColumns()`, `normalizeConflictColumns()` and the
generator's `resolveConflictTarget()` together, and extend the parity test's
"unique index == conflict target" assertion; a key the runtime uses and the
schema does not index is a hard PostgreSQL error (42P10) on the first save,
and a key the schema indexes without the tenant column is the silent
cross-tenant overwrite this rule exists for.

### Tenant OWNERSHIP, not tenant scope, leads the default key

A class with a `tenantId` field is tenant-owned even when it declares no
tenancy — consumers register such classes with the tenancy interceptor at
runtime (Anytown's Ludis `League`/`Team`, smrt-users `Group`/`Role`/…), which
core never reads. `resolveOwnershipTenantColumn()` (declared tenant column,
else `tenant_id`) leads the default natural key on every producer:
`ObjectRegistry.getOwnershipTenantColumn()` / `getConflictColumns()`,
`normalizeConflictColumns()`, the generator's `resolveConflictTarget()` and the
registry schema-builder. The tenancy read policy is still never inferred
(`getTenantScopedConfig()` stays undefined). Explicit `conflictColumns` are
never rewritten. Old code's `ON CONFLICT (slug, context)` and new code's
`ON CONFLICT (tenant_id, slug, context)` each need their own unique index, so
the inferred tenant-led key is named by the custom-key rule
(`<table>_tenant_id_slug_idx`; only a DECLARED tenant column keeps
`<table>_slug_context_idx`) and `smrt db:migrate` builds it BESIDE the legacy
global unique (expand). The differ keeps the legacy index
(`isLegacyNaturalKeyIndex()`, exempt from the #3126 superseded-index sweep and
from `--drop-indexes`) until `--drop-legacy-natural-key` /
`DiffOptions.dropLegacyNaturalKey` (contract). `db:status` exits 1 while the
tenant-led unique is missing and warns while the legacy one survives
(`cli/src/commands/tenant-natural-keys.ts`). Deploy order and locking:
`docs/content/core.md` ("Upgrading an existing database"). The implicit
`tenant_id` column never makes a foreign key identifying
(`resolveForeignKeyDeleteAction({ columnName })`): a tenant FK stays
`NO ACTION`, so deleting a tenant does not cascade through tenant-owned tables.

The save path backs this up where the key still omits the owner (an explicit
key, or a live table not yet migrated) — `SmrtObject.writeNaturalKeyRow()`. The
row a NEW object's conflict target matches is read directly, bypassing read
interceptors. A different owner on any ownership column
(`ObjectRegistry.getOwnershipColumns()`: `tenant_id`, the declared tenant
column, `@tenantId` fields and runtime registrations reported through
`ObjectRegistry.registerOwnershipColumnSource()` — the tenancy package reports
`registerTenantScopedClass(…, { field })` columns) raises
`TenantIsolationError.naturalKeyOwnedElsewhere()` (`TENANT_ISOLATION_VIOLATION`,
never retried, never naming the other owner), also under `withSystemContext()`;
NULL — or an ownership column the save leaves unset — counts as an owner. A
same-owner row is adopted by id (keeping its `created_at`, applied to the
instance only after the write succeeds), so `DO UPDATE SET` never rewrites a
primary key (no `ON UPDATE CASCADE` churn). The same owner rule covers a new
object saved with an explicit id on an `['id']` conflict target: it updates the
stored row with that id only when the owners match (the embedded path reads the
row first; PostgreSQL's `ON CONFLICT (id) DO UPDATE` carries the owner
comparison in its `WHERE`), and otherwise raises the same
`TENANT_ISOLATION_VIOLATION` with the row unchanged
(`id-conflict-owner*.test.ts`). Adoption needs an explicit natural
key: when the match is only through a slug `getSlug()` derived from
`name`/`title`/`label` (a human value, not an identity), the new object keeps
its id, moves to the first free `<base>-2` … `<base>-9` (one `slug IN (…)`
probe; then `<base>-<8 id chars>`) and INSERTs — whoever owns the taken row, so
it is never refused. `getOrUpsert()`'s create path opts back into adoption
(`_adoptNaturalKey`): a miss on a non-key field updates the row the derived
slug names instead of adding `<slug>-2`. On PostgreSQL with no NULL conflict
value the write is `INSERT … ON CONFLICT (…) DO NOTHING RETURNING id` first, so
a new key costs one statement and no pre-read, and concurrent first creates
never collapse: the loser re-reads and adopts (explicit key) or moves (derived
slug, then straight to the id suffix), bounded retries. Embedded engines
(serialized by the in-process write queue) and NULL-bearing keys read first.
The junction batch path falls back to per-item saves when
its conflict target omits an ownership column present in the row (`tenant_id`,
the declared tenant column, or any `@tenantId`-marked field), and when any new
item's natural key already names a row the batch is not removing; its
`DO UPDATE SET` never lists `id`, `created_at` or an ownership column. Strict
inserts (`_insertOnly`) check NULL-bearing keys the same way, because NULLs
are distinct in the unique index on SQLite, DuckDB and PostgreSQL < 15.

A save with no owner (`tenantId: null`, typically under `withSystemContext()`)
is deliberately NOT refused when a tenant row shares its slug under the
tenant-led key: it lands as a separate global row, the global-default /
tenant-override shape #2360 keeps. Refusing it would need a cross-owner read on
every global save and would break that pattern. A model that needs a slug
unique across every owner declares explicit `conflictColumns` without the
tenant column; then the guard refuses the colliding save instead.

### Every generated index name is length-guarded before it leaves a path (#2374)

PostgreSQL truncates identifiers beyond 63 bytes; two generated names sharing
that prefix can make `CREATE INDEX IF NOT EXISTS` silently skip an index.

`schema/index-utils.ts` owns the guard, and it splits by who owns the name:

- **Generated index, trigger and PL/pgSQL function names** →
  `shortenIdentifier()`. Deterministic `<head>_<digest><suffix>`, digest taken
  over the **full** original so a shared prefix still yields distinct names, and
  a recognised suffix (`_idx`, `_unique_idx`, `_key`, `_pkey`) preserved.
- **Hand-declared `@smrt({ indexes: [{ name }] })`** → `assertIdentifierFits()`,
  a hard error in `validateDeclaredIndex()`. Renaming what a developer wrote is
  worse than refusing it, and `SchemaComparer` matches indexes **by name**
  first, so a 70-byte declaration could never match the 63-byte index
  PostgreSQL stored and `db:migrate` would emit `add_index` forever.
- **Table and column names** are not guarded: PostgreSQL truncates their
  declarations and references consistently. `smrt-users` tests intentionally
  long table names; collision risk remains with the author.

`enforceIdentifierLimits()` is the single call site per path, placed **after**
`ensureReferenceColumnIndexes()` — nothing may lengthen a name after it. Doing
the shortening at the end rather than at each `indexes.push()` is safe because
the digest covers the whole original name, so entries distinct before shortening
stay distinct after; the helper still throws if two ever collide. The migrate
leg's `withConflictIndex()` (`registry/schema-builder.ts`) and the PostgreSQL
trigger-function name call `shortenIdentifier()` directly, because they compose
a name outside the generator's index list. Note that an over-long *table* name
still yields in-limit, distinct *index* names, because the shortening runs over
the whole composed name.

The digest is FNV-1a, not `node:crypto`: `index-utils.ts` is re-exported from
`schema/utils.ts`, which exists to keep Node built-ins out of browser bundles.
It only has to be *stable* — a shortened name that changed between releases
would make every deployment drop and recreate the index — so the parity and
unit tests pin the literal output rather than recomputing it. Unpaired
surrogates are folded to U+FFFD before both counting and hashing, so the digest
is taken over exactly the bytes the driver transmits.

Existing databases migrate **by name swap, without a rebuild**: the live index
still carries the name PostgreSQL truncated it to, the manifest now carries the
shortened one, and the differ claims it by signature (columns + uniqueness +
predicate), emitting nothing — including under `includeDroppedIndexes`. See
`migrations/__tests__/index-drift.test.ts` and the PostgreSQL lane test
`schema/issue-2374-identifier-length-postgres.optional.test.ts`.

Out of scope, deliberately: constraint names PostgreSQL invents for itself. A
CTI table's inline `UNIQUE` produces an implicit `<table>_<column>_key`, which
can exceed 63 bytes even when the table and column each fit. SMRT never names
it, and PostgreSQL disambiguates its own truncations by appending a counter
rather than collapsing them, so there is no silent-collision hazard there.

### The `_smrt_` prefix does not mean "system table" (#2376)

`SmrtClass` coalesces concurrent system-table initialization through completion
of bootstrap, deferred compatibility, and vector setup (#3944). In-flight work
is shared only by the same database handle. Distinct handles at the same URL
retain database-level coordination: a caller-owned transaction may finish its
initialization statements before its tables become visible to another handle.
All same-handle waiters observe failure; the pending entry is removed so a fresh
instance can retry. An embedded transaction can reuse a committed bootstrap
cached by file URL without issuing a catalog read. Its own bootstrap success
is cached only on the transaction handle so a rollback leaves other handles
free to retry.
Provision PostgreSQL system tables on a base connection before caller-owned transactions;
constructor initialization still preserves PostgreSQL's transaction lock lifetime.

A standalone SQLite installer can call the browser-safe
`ensureSystemTables(executor, 'sqlite')` exported by `@happyvertical/smrt-core`
from an explicit bundled migration. Pass the migration's transaction executor
so the system version stamp commits with the application schema. Compatibility
uses catalog presence checks on a fresh database because querying an absent
relation can abort that transaction.

`bootstrapSystemTables()` owns nine hand-written tables; ~25 more `_smrt_*`
tables belong to `@smrt()` models and are created by `db:migrate` (feature
flags, prompt overrides, subscription plans, report schedules, field policies,
jobs). Never classify by prefix — use `SYSTEM_TABLE_NAMES`
(`schema/system-table-shapes.ts`, derived from the DDL parse) plus
`FRAMEWORK_OPERATIONAL_TABLES` / `RETIRED_SYSTEM_TABLES` in `system/schema.ts`.
The change-feed writer skipped by prefix, so clients syncing those domain
tables through `_changes` never saw an update.

Editing `ALL_SYSTEM_TABLES` requires bumping `SMRT_SCHEMA_VERSION` *and*
appending to `SMRT_SCHEMA_DDL_CHECKSUMS` — the version gates the DDL replay, so
without a bump no existing database ever applies the change. A new **column**
additionally needs an `addColumnIfMissing()` entry in `system/compatibility.ts`
(`CREATE TABLE IF NOT EXISTS` is a no-op on an existing table).
`system-schema-evolution.test.ts` enforces both, and asserts a legacy database
upgrades to exactly the shape a fresh install gets.
Bootstrap-table columns go in `ensureBootstrapSystemTableCompatibility()`,
which runs before the replay so its indexes find them: `_smrt_ai_usage`'s
#4751 columns are the model (`agents/ai-usage.md`). A table whose columns must
stop being NOT NULL or be renamed is rebuilt instead, once and only while the
old shape is present (`_smrt_ai_runs`, 1.17.0, #5005: `ensureAiRunsSystemTableCompatibility()`);
a table that is replaced by another is copied and dropped the same way
(`_smrt_ai_usage_outcomes` into `_smrt_ai_evaluations`).

`_smrt_jobs` / `_smrt_job_events` are dual-owned: `db:migrate` creates them,
the compatibility pass reshapes them. On a fresh install bootstrap runs first,
so their pass is deferred — `ensureDeferredSystemTableCompatibility()` re-runs
until the tables exist, then stamps a `<version>+deferred-compat` marker. It
runs OUTSIDE the bootstrap lock and swallows its own failures: those statements
target tables the framework does not own, and inside the PostgreSQL transaction
one failure would roll back system-table creation with it. Only
`ensureBootstrapSystemTableCompatibility()` (the tables the DDL itself creates)
belongs inside the lock.

Reconciling `_smrt_jobs.task_id` uniqueness reads the live index catalog, which
is implemented for PostgreSQL and SQLite only; DuckDB and the JSON adapter keep
the redundant compat index rather than risk dropping the one that enforces the
upsert conflict target. When reading a PostgreSQL catalog array, cast it
(`attname::text`) and parse both shapes — a driver with no parser registered for
the array OID returns the raw `{a,b}` literal, and reading that as "no columns"
silently inverts an index-existence decision.

## Same-package referential integrity uses two matching rails

`@foreignKey(Target)` emits a physical database constraint when the target is
in the same package and applies the same action through `SmrtObject.delete()`
in `src/cascade.ts`. A shared delete-action resolver keeps both paths aligned;
the established generated `ON UPDATE CASCADE` default remains unchanged:

| Reference | Default when `onDelete` is absent |
|---|---|
| Column is part of the referencing class's `conflictColumns`, and is not a `@tenantId()` field | `CASCADE` |
| Polymorphic `(metaType, metaId)` association row | `CASCADE` |
| Ordinary same-package reference | `NO ACTION` — deletion is refused while references remain |
| Every `@tenantId()` field | Excluded from physical constraints and delete cascades |

The natural-key rule is what cleans junction rows up without any per-package
annotation: a junction declares
`@smrt({ conflictColumns: ['content_id', 'asset_id', 'relationship'] })`, so the
row is *identified* by the content and cannot outlive it. An ordinary child
(`Order.customerId`) is keyed by `(slug, context)` and therefore defaults to
immediate `NO ACTION` unless it opts in explicitly.

**`@tenantId()` is excluded even though it lands in `conflictColumns`.**
#2360 leads every tenant-scoped class's *default* natural key with the
tenant column, so without this exclusion, deleting one `Tenant` row would
recursively CASCADE through every tenant-scoped table in the schema that has
not declared its own `conflictColumns` — the overwhelming majority. The
tenant column scopes ownership; it does not identify the row the way a
junction's foreign key does. Detected via the `__tenancy.isTenantIdField`
marker on `FieldMeta` (`smrt-core` reads it structurally so it never depends
on `smrt-tenancy`). `@tenantId()` exposes no `onDelete` option today, so
this cannot currently be overridden per field.

On PostgreSQL `db:migrate` converges a live SMRT-owned constraint whose only
drift is its action (#3023, `SchemaComparer.findReplaceableForeignKey()`):
build-then-swap via `renderForeignKeyReplaceStatements()` — staged
`<name>_smrt_new` added `NOT VALID` and validated before the old constraint is
dropped and the staged one renamed; `--postgres-safe` runs the VALIDATE and the
swap outside the batch transaction. A change toward `CASCADE` / `SET NULL` /
`SET DEFAULT` still applies (the manifest declares it) but carries a
`warning` advisory that `db:diff`, `db:status` and `db:migrate` print as
DESTRUCTIVE.

### Deletes inside a caller-owned transaction

`runCascadeDelete()` owns the cascade's atomic scope through
`runInOwningCascadeTransaction()` in `src/cascade.ts` (#2824). A root handle opens
its own transaction. A transaction handle on an engine with savepoints nests.
When the engine refuses to nest (`NestedTransactionError`, raised by the SDK before
the callback runs), the cascade joins the enclosing transaction. This happens for
framework-owned handles, for caller-owned **native DuckDB** transactions
(`db.transaction()` scopes and `beginTransaction()` handles passed to
`withDatabase()`), and for the bulk junction path (#2818). A transaction handle
counts as native DuckDB only after core has seen its root, through
`initialize()`, `withDatabase()` or a framework transaction. Otherwise the
handle is never treated as native by guesswork, and the delete keeps the
`NestedTransactionError` refusal. The caller's commit or
rollback then decides the outcome of the cascade, the owned `_smrt_contexts` and
`_smrt_embeddings` cleanup, and the target row.

There is no savepoint, so a cascade that fails part-way cannot be undone on its
own. On native DuckDB the framework therefore aborts the joined transaction
(`SELECT error(...)`) before rethrowing, but only if the cascade has already
issued a write. The SDK's DuckDB `delete()` reports a constant affected count,
and the owned-row cleanup always runs. In practice, then, any failure after the
depth-0 RESTRICT / NO ACTION preflight aborts the transaction. That includes a
revision or write-guard conflict on the row itself, even one that changed no
rows. DuckDB then rejects every later statement with "transaction
is aborted", and its `COMMIT` persists nothing. A caller that swallows the error
therefore cannot commit a half-applied cascade, and the callback is never
replayed. By contrast, a refusal raised before the first write, such as the
RESTRICT / NO ACTION preflight, leaves the caller's transaction usable.
JSON-adapter caller transactions keep the detectable
`NestedTransactionError` refusal, because nothing can poison them.

`@crossPackageRef()` remains runtime-only: it registers relationship loading
and indexes but deliberately emits no physical constraint, avoiding circular
package DDL. Tenant markers follow the same non-constraint rule because a
tenant is a scope, not an ownership edge.

Same-package archival identifiers may explicitly use `@foreignKey(Target, {
constraint: false })`: preserve relationship loading and indexing, but omit
physical constraints, schema dependencies, and application cascade/preflight
so the identifier survives parent deletion. Document the retention reason at
the field; ordinary references remain constrained.

For a same-package relationship whose semantics are portable but whose physical
constraint shape is not, `@foreignKey(Target, { constraint: { engines: [...] } })`
is the public exception. The allowlist scopes physical DDL and dependency
planning only. Relationship metadata, UUID representation, derived indexes, and
the application delete rail remain canonical on every engine. Empty or unknown
engine lists fail closed; unannotated unsupported DuckDB cycles and actions keep
their actionable refusal.

Every schema creation entry point uses the same deterministic dependency
planner. Parents are created before children. SQLite keeps cycle constraints
inline because it can create them safely. PostgreSQL creates mutually dependent
tables first and adds their named constraints afterward. DuckDB refuses cycles,
self-references, `CASCADE`, and `SET NULL` with an actionable error because its
current ALTER/constraint support cannot enforce those shapes safely.

Rollback drops children before parents, removes deferred PostgreSQL cycle
constraints first, and defers SQLite checks while dropping populated cycles.
Aggregation that filters a parent also removes a retained child's physical FK.
PostgreSQL deferred constraint adds are idempotent. Generated `ON UPDATE
CASCADE` remains the default; DuckDB/JSON must refuse unsupported actions
rather than silently stripping them.

For existing tables, PostgreSQL checks the exact child table/column against the
exact referenced table/column before adding a constraint as `NOT VALID` and
then validating it. The probe uses distinct child/parent aliases and, when both
manifest columns are UUIDs, bases its guarded casts on both live column types:
matching live types compare directly, while a legacy text side is shape-checked
before casting. This keeps a self-reference or malformed legacy value from
invalidating the query. An orphan stops migration with detector SQL and an
executable repair suggestion: nullable FKs are cleared, while required FKs
require an explicit operator decision to reassign the reference or deliberately
remove a child row after preserving its required data. A probe failure is
surfaced as a database/framework error, never misreported as orphan data.
When the referenced parent is absent but scheduled for creation by the same
`compare()` batch (#3240), PostgreSQL first proves the entire existing child
table empty instead of querying the absent parent. Nonempty children are blocked
without executable repair SQL: create and populate the parent deliberately,
then rerun the ordinary orphan preflight. The exception never applies to a
standalone `compareTable()` or an undeclared missing parent, and incompatible
column types, missing target columns, and existing conflicting constraints stay
blocked. Planned-parent and newly added child-column types are compared using
the PostgreSQL DDL mapping (for example, `TIMESTAMP` becomes `TIMESTAMPTZ`,
`INTEGER` becomes `BIGINT`); existing columns retain their live physical types. `NOT VALID` plus `VALIDATE CONSTRAINT` remains the authoritative check;
a writer racing the preflight causes the atomic migration to roll back.
SQLite emits inline `REFERENCES` when adding a new nullable column with no
non-NULL default or backfill (#3795): existing rows receive NULL and the database
enforces subsequent writes. An existing-column constraint or another column
shape still requires a deliberate table rebuild. DuckDB reports the unsupported ALTER
path. Neither engine treats an unsupported constraint addition as a successful
no-op.

**Counting orphans is a separate, read-only concern (#2753).**
`renderForeignKeyOrphanDetector({ limitOne: true })` makes the probe a gate;
`schema/foreign-key-orphan-report.ts`'s `collectForeignKeyOrphanCounts()` runs
the identical predicate as `COUNT(*)` (via the same function's `countOnly`
option, so the FROM/JOIN/WHERE clause is never duplicated) for every
manifest-declared foreign key, and reports child/parent table and column, the
live count, and child-column nullability. A relationship whose child or parent
table does not exist live is skipped and reported separately rather than
failing the whole run. It never repairs anything — the CLI surface is
`smrt db:orphans` (`packages/cli/src/commands/db-orphans.ts`), and `db:status`
prints a compact per-foreign-key summary when any count is nonzero.

**Diagnostics are latency-bound, not query-bound.** Each `getTableSchema()` is
five catalog round trips, so `compare()` and the orphan report read each table
at most once per run, with bounded concurrency on PostgreSQL
(`schema/bounded-concurrency.ts`: 8 introspections, 4 data-scanning probes; 1
elsewhere). `compare()` reads partial-index predicates in one `pg_indexes`
query, and `db:status` seeds the orphan report with
`SchemaComparer.getLiveSchemaSnapshot()`. Never add a per-table or
per-relationship query to these paths without batching or bounding it.

**All-or-nothing migrate (#4927).** `decideMigrationRun()` in
`migrations/migration-run-decision.ts` is the shared run gate. Pass `changes`,
`addedTables`, and `engine`. It returns `proceed`, `stops` (original change,
kind, reason, message), and `heldBack` (plain description, table, optional
column). Schema stops and unconfirmed missing packages refuse a run. Reports
never do. Package checks add `packageStops` and `notices` (see below).
Every new table and apply change is held back if any stop remains. The CLI and
`migrateSmrtSchemas()` both call this gate; Work-style wrappers need no local
policy. `getPendingSchemaStatements().decision` exposes the schema-only plan.
A refused core run returns `applied:false`, `refused:true`, `stops`, and
`heldBack`, with `packageStops` and `notices`. `unactionableChanges` and
`hasManualDrift` still describe schema stops only.
It does not initialize the tracker or stamp a successful migrate record.
Proceeding/in-sync runs return `refused:false` and empty stops/heldBack.
Ordinary execution uses `tracker.applyAll(..., {atomic:true})`. A later failure
rolls back the whole batch. PostgreSQL concurrent-index mode is the declared
exception: non-index changes commit first and a rerun completes the indexes.
The batched PostgreSQL index read includes `pg_index.indisvalid`; an INVALID
index cannot satisfy a declaration by name or signature and is planned again.
A stop still refuses that mode before any writes. The CLI also defers tracker
bootstrap and system timestamp conversion until after the decision. Its lock
uses session advisory locks on PostgreSQL and writes no table rows; other
engines need no lock. Removed `--apply-unblocked` fails before connecting.
See [CLI contract](../../cli/agents/db-migrate-all-or-nothing.md).

The FK-orphan advisory branch in `compareForeignKeys()` (`migrations/
differ.ts`) tags its `SchemaChange` with `orphanBlocked: true` and
`orphanNullable` (mirroring `renderForeignKeyOrphanRepair()`'s own
nullable/not-nullable branch) so a caller can identify this specific
manual-intervention reason without parsing `advisory.message`. `db:migrate
--null-orphans` reads that tag: for a nullable child column it runs the
differ's own suggested `UPDATE ... SET <column> = NULL` (from
`advisory.suggestedSql[1]`, the exact statement the differ already
rendered — never re-derived), then rebuilds the `ADD CONSTRAINT NOT VALID` +
`VALIDATE CONSTRAINT` pair via the shared `renderForeignKeyAddStatements()`
helper (`schema/foreign-key-ddl.ts`, also used by the differ's own safe-add
branch) and adds it through the normal atomic tracker batch. The exact original
change is included in `resolvedStops` for the shared gate. Any other stop
holds back both this UPDATE and the FK. A NOT NULL child column
keeps the unconditional "Manual repair required" refusal — nulling isn't an
option and the flag never deletes rows. `planOrphanDispositions()` fails
closed (routes to "not nullable"/no-op) if an orphan-blocked change is
missing its `foreignKey` definition or its `advisory.suggestedSql` pair, on
the same "report and withhold rather than guess" principle as the rest of
this gate.

`getForeignKeyOrphanOptions()`'s `nullable` reads BOTH sides: the manifest
AND the live column (`dbSchema.columns[...].notNull`), never the manifest
alone (review, #2748). A manifest relaxed to nullable while the live column
has not converged yet — the same drift `--relax-columns` handles for plain
columns — would otherwise report `nullable: true` from the manifest side
only, and `--null-orphans` would attempt an `UPDATE` PostgreSQL rejects
outright (`23502`). The whole run now refuses before writes. Nullable only
when both sides agree; a real NOT NULL on either side keeps the unconditional refusal.

### Pre-R11 `text` ids converge to `uuid` before any FK statement (#2608)

PostgreSQL FK columns must have matching physical types. Legacy text IDs may
meet newer native UUID references; neither SQLite (text UUID by design) nor
DuckDB (no in-place type rewrite) emits this convergence.

**The runtime guard fails closed.** `SchemaManager.ensurePostgresForeignKey()`
reads both live column types and refuses to emit `ADD CONSTRAINT` when they
disagree, naming both columns, both live types, and the repair. It deliberately
skips the orphan probe in that case: across mismatched types the probe answers
a question about casted values, not about the constraint being refused, and it
has to run again after the columns converge anyway.

**The differ converges the columns.** `planUuidConvergence()`
(`src/schema/uuid-convergence.ts`) groups every manifest relationship that
declares UUID on both sides into connected components and converges a component
only when the live database already proves the target shape — at least one
member is native `uuid`. A component that is `text` on *every* side is the
tolerated pre-R11 deployment and is left alone; its foreign keys are
type-compatible today, and the R11 uuid/text equivalence in
`migrations/differ.ts` keeps it out of the column diff.

Converge entire relationship components, including siblings and self-references;
an unreferenced legacy text ID retains its UUID/text equivalence tolerance.

The planner never coerces data. Before emitting anything it probes each column
it would rewrite for values that are not uuid-shaped (the same `~*` canonical
pattern the orphan probe uses) and refuses the whole component — with the count
and a sample value — if any exist, if the probe cannot run, if a member carries
some third physical type, or if a live foreign key still constrains a column
that must change. `@happyvertical/sql` introspection does not expose live
PostgreSQL constraint names, so SMRT cannot drop and re-add those constraints
for you: drop them deliberately, rerun the migration to converge, and let SMRT
re-add the manifest constraints.

Refusals are reported, not silent. Each one becomes a warning advisory with no
executable SQL, so it reaches `unactionableChanges` / `hasManualDrift` and
`db:status` shows **blocked: incompatible column types** instead of *pending*.
The same check runs per relationship in `compareForeignKeys`, so a foreign key
whose live types will still disagree after this run's conversions is reported
blocked rather than emitted as pending DDL that cannot succeed.

The planner also inspects tables the manifest no longer declares. A live
foreign key from an orphan table onto a column that must convert still blocks
`ALTER COLUMN … TYPE`, so the differ introspects every existing table — not
only the manifest ones — whenever there is at least one conversion candidate,
and reports the dependency instead of emitting DDL PostgreSQL would reject. An
already-converged database has no candidates and pays nothing.

Ordering is a contract. Conversions carry `SchemaChange.phase =
'pre_foreign_key'`, and the orchestrator emits them **before every CREATE TABLE
and every foreign-key statement in the batch**. Both halves matter:
`planForeignKeyCreation()` only defers the constraints inside a mutual cycle,
so an acyclic new child table keeps its foreign key *inline in `CREATE TABLE`*
— a brand-new `uuid` child pointing at a legacy `text` parent fails exactly
like an existing one, before the parent could be converted. Conversions only
ever rewrite columns that already exist, so leading the batch is always safe. A
live `DEFAULT` on a converting column is dropped first (PostgreSQL refuses
`ALTER COLUMN … TYPE` when the default cannot be cast); the ordinary default
comparison re-establishes the manifest default on the next run.

There are **two** batch builders and both order on that marker:
`collectStatementsFromDiff()` in `migrations/orchestrate.ts` (used by
`getPendingSchemaStatements` / `migrateSmrtSchemas`) and the tracker batch
`db:migrate` assembles by hand in `@happyvertical/smrt-cli`
(`commands/utilities.ts`). `partitionSchemaChanges()` carries
`SchemaChange.phase` onto `MigrationAction.phase` so the CLI can partition the
same way, in both the applied batch and the `--dry-run` preview. If you add a
third consumer, order it the same way.

Convergence entries carry the manifest column definition. Every `type_upgrade`
consumer reads `SchemaChange.column` — `partitionSchemaChanges()` in
`@happyvertical/smrt-cli` skips an entry without one — so a conversion missing
it would drop out of the `db:migrate` batch while `compareForeignKeys()` still
assumed the converged type. Refused convergences carry the same column plus an
advisory and no SQL. The CLI routes them to manual interventions with the
table's data-loss reason; they never become executable tracker migrations.

The uuid wording is gated on the manifest. Both the runtime guard and the
status planner reach their incompatible-type branch for *any* mismatched pair,
not only uuid/text. A `USING …::uuid` repair is suggested only when the
manifest declares UUID on both sides **and** a live side is actually `text`;
otherwise the diagnostic names the two live types and asks the operator to
align them deliberately.

The conversion is one-time and idempotent: once the column is native `uuid`,
the component is uniformly UUID and the planner emits nothing.

### Application cascade invariants (`src/cascade.ts`)

- Rebuild the registry-derived plan on every delete; manifests register lazily.
  Caching requires invalidation across every registration path.
- Plan from `getResolvedQualifiedName()`. Every registered polymorphic
  association class participates, since its runtime target can be any class;
  `CascadePlan.isEmpty` requires no such class anywhere and no typed references.
  Only an empty plan skips the transaction.
- Cascades are set-based: child hooks/interceptors and change-feed tombstones do
  not run. Only the explicitly deleted object runs its lifecycle. RESTRICT
  checks precede mutations; the parent DELETE and cascades share one transaction
  where supported, so deeper refusals roll back.
- A CASCADE child DELETE keeps the parent predicate (`id IN (...) AND <fk> IN
  (<parents the rows were selected under>)`, at most two lists of 450, so a
  statement stays under 900 binds) and takes no row lock: a child moved to
  another parent is never deleted by the old parent's cascade. Descendants go
  before their child, so on PostgreSQL each reference runs under a savepoint
  and, when a selected child is found under another parent afterwards (a plain
  SELECT, so no UPDATE privilege or policy is needed), rolls back and re-runs
  from a fresh select, at most three times; the last run keeps the moved row
  and never throws. Engines without a savepoint serialize writers: a move there
  needs a trigger, and the moved row survives but its descendants do not.
  Tests: `cascade-child-moved*.test.ts`.
- Derived `_smrt_embeddings` / `_smrt_contexts` cleanup matches IDs AND
  `ownerClassCandidates()` (qualified and simple STI member names), never IDs
  alone: unrelated text-ID classes can collide.
- `tolerateMissingTable()` treats a referencing or system table this database
  never created as empty (logged, not raised) and nothing else: a missing
  column in an existing table, or any other failure, fails the delete. On
  PostgreSQL each tolerated statement runs under a savepoint (a nested
  transaction through `withEmbeddedWriteTransaction()`), so a missing table
  never aborts the delete's transaction (`cascade-missing-table.test.ts`).
- Never cascade append-only `_smrt_changes`, `_smrt_ai_usage`, `_smrt_signals`,
  or dispatch logs; deleting change tombstones would break sync.

### Retention (`src/system/retention.ts`)

`runRetentionSweep(db, policy)` runs five built-ins in fixed order (`changes`,
`ai-usage`, `contexts`, `dispatch`, `run-once-claims`), then
`registerRetentionTask()` contributions. A failed task records its result and
continues; a missing table is `unavailable`. The `globalThis` registry avoids
split registrations under duplicate core resolution; package tasks exist only
after importing the package. CLI prune optionally imports jobs/users.

Defaults are opt-out: changes 30 days, AI usage 90 days, completed dispatch 30
days/failed dispatch 90 days, contexts by `expires_at`, run-once claims 30
days on `completed_at` (#3080; `in_progress` rows never match — the window is
a replay deadline for `runOnce()`, not just disk hygiene, see
`agents/run-once.md`). `smrt.configure({ retention })` tunes built-ins;
contributed tasks own their defaults/options.
Jobs defaults are 7 days terminal, 30 failed, 30 events via
`registerJobRetentionTasks()` or runner `retention.jobs`; expired credentials
have no extra window. Disable a table/task with `false` or the whole policy with
`enabled: false`; CLI `--skip` and runner configuration expose these controls.
Task names use package prefixes (`jobs-records`, `users-sessions`).

Core does not schedule sweeps. TaskRunner runs every six hours, first one
interval after start; `retention: false` opts out. `smrt db:prune` supports cron.
Every prune counts then deletes using the same predicate; `rowCount` is not
portable. The two statements deliberately are not transactional, so counts are
approximate under concurrency. Overlapping change/AI-usage bounds exclude rows
already counted, including dry runs.

Retention indexes belong in system DDL and its versioned replay:
`_smrt_contexts(expires_at)`, `_smrt_ai_usage(tenant_id, created_at)`, dispatch
`(status, processed_at)` / `(status, updated_at)`, and
`_smrt_run_once_claims(status, completed_at)`. Jobs `(status, completed_at)`
belongs in `ensureJobsSystemTableCompatibility()` on each collection initialize,
since decorated jobs tables do not exist at bootstrap.

Expiry remains prune-side for object/collection `recall()`/`recallAll()`;
`LearningMemory` separately filters it at read time.

## Supported generation surfaces

The four entry points above are the supported generator paths. The unused AST
`generateSchema(objectDef)`, `smrt:schema` / `@happyvertical/smrt-virt-schema`
virtual modules, and project-specific `SchemaOverrideSystem` were removed.

Keep published `SchemaDefinition.triggers`, `TriggerDefinition`, and the DDL
strategies' trigger renderers: they support hand-authored new-table schemas.
Generated `@smrt()` schemas always emit `triggers: []`; no decorator populates
it, `save()` maintains `updated_at`, and the differ never retrofits triggers.
Adding live trigger generation requires a migration rollout design.
`_smrt_signals` and database-persisted registry APIs are retired; see
`RETIRED_SYSTEM_TABLES` in `src/system/schema.ts`.

## Successful migrate record (#4926)

`migrations/migrate-record.ts` owns `_smrt_migrate_runs`, provisioned by
`ensureSystemTables` (system schema 1.16.0; 1.16.1 adds its `recomputes` column).
A successful whole-schema migrate,
including an already-current database, records the core release, the build's
packages and fingerprint (below). Failed, stopped, and dry runs never stamp
it. Identical release/packages/fingerprint skip the insert; changed values append
and preserve history. A run that dropped a retired table over a confirmed
definition mismatch always appends, with `confirmed_retirements` (system schema
1.18.0; JSON, one entry per table: table, package, last owner, release, `by`
flag or code, the differences confirmed); other rows leave it NULL. This permanent ledger has no retention/prune task.
`readLastMigrateRecord` is SELECT-only and returns `state: 'none'` for an absent
or empty table: no record, not a schema mismatch (the release floor then warns
from the database's system tables, see "Release upgrade gate"). The latest
row orders by `created_at`, then `id`. Call the writer on the caller's database
handle while its migration lock is held; it also works without a tracker.

### The build's schema (rv1)

`migrations/build-schema.ts`. The build is the app's project manifest: the
first of `PROJECT_MANIFEST_PATHS` (`.smrt/manifest.json`, `dist/manifest.json`,
`src/manifest/manifest.json`), the file `smrt db:migrate` already requires.
`.smrt/manifest.json` is first because the app's bundled description
(`.smrt/build-schema.js`) is written from it in the same publish, so migrate and
the bundled app agree by construction. A `dist/manifest.json` is a published
library manifest (the shell's lists only its own objects); it is the build only
when nothing else exists. When two project manifests describe different
schemas, `noteAlternativeManifests` sets `BuildSchema.notice`, which migrate
prints and doctor shows: it names the one used and why. A tool that filters or
copies a manifest must recompute `schemaFingerprint` for the objects it writes
or leave it out; `scripts/check-manifest-stamps.mjs` (part of `pnpm build`)
fails on a built manifest whose stamp does not match its own objects.
`describeManifestSchema(manifest)` gives its stamp (`schemaFingerprint`), its
tables with their owning packages, and the packages that contribute tables
(framework base classes and collections own none). `resolveBuildSchema()` finds
it: a registered build, else the file in `SMRT_BUILD_MANIFEST`, else the project
manifest under the working directory. Under `NODE_ENV=test` only the first two
count. A build is registered by `registerBuildSchema(manifest)` (CLI discovery
registers the project manifest it found) or by the app's generated
`.smrt/build-schema.js`: both manifest writers publish it with
`.smrt/manifest.json` from the same merged manifest
(`generateBuildSchemaModule`), and it sets the `BUILD_SCHEMA_GLOBAL` slot without
importing anything. The generated `smrt-register.ts` (so the server bundle and
`.smrt/runtime/register.js`) and the consumer's `.smrt/register.js` import it
first, so a deployed app knows its build with no file and no variable. Library
`dist` output carries no build module; its stamp, when it has one, describes
only its own objects and is read only when that file is the project manifest.

**Hosting the build outside the Vite app (workers, scripts, a second image).**
The guard only knows a build that was registered before the first query. The
app's server bundle does that itself; any other entrypoint of the same
deployment (a job worker, a migration script, a CLI) must do it too, or the
guard fails with "no build schema found":

- Import the app's `.smrt/build-schema.js` first. It is small and imports
  nothing; ship it into the entrypoint's image next to its code. The worker is
  checked against the schema its database was migrated for, so it takes the
  web build's file, not one of its own.
- Or set `SMRT_BUILD_MANIFEST` to the build's `.smrt/manifest.json`. Slower
  (the manifest is large) but needs no code.
- A migration script must import `.smrt/register.js` before it imports models.
  Package-root imports alone register some models without their embedded field
  metadata, so the plan it records differs from the build's stamp and the guard
  never passes.

**Every package that adds columns must be in the build, and be listed.** The
stamp covers the packages the app consumes (`smrtConsumer({ packages })`, or
the discovered set). A package reached only through another one (smrt-content
loads smrt-images, which adds columns to the shared `assets` table) is loaded
at runtime but absent from a build that does not list it, so the plan has
columns the stamp lacks. Declare such packages explicitly, as direct
dependencies of the app and in its package list: that stays the portable
advice, and works with every tool that resolves names from the app root.

What discovery does on its own (#5027): `discoverSmrtPackageLocations()`
(`manifest/discover-smrt-packages.ts`) returns `name -> { packageDir,
manifestPath, via? }`. It follows `dependencies` and `optionalDependencies`
(never peers, which the host provides) of every smrt package it finds, resolving
each from the declaring package's own directory, so pnpm's hidden transitive
packages are found; `via` names the package that pulled one in. The generator's
external base-class scan, `discoverBaseClasses[Sync]()` and
`SchemaAggregator.aggregate({ baseDir })` read manifests from those stored
paths instead of re-resolving names from the app root. Scope: **only** those
schema-level readers see a package that is reached only transitively.
`discoverSmrtPackages()` (names), `manifest.smrtDependencies`, generated routes,
`register.js` and the consumer plugin's package list still hold just what the
app itself reaches, so an app never gains routes or tables for a package it did
not consume. The consumer plugin's own list still decides which packages enter
the build stamp; list a transitive package there explicitly. The discovery
cache stores the resolved manifest paths and hashes each manifest's and package
`package.json`'s mtime, so a rebuilt hidden manifest invalidates it.

A model built without the smrt vite plugin (plain `tsc`) has no embedded
metadata: class-field initializer defaults (`kind = 'manual'`) reach the
manifest by static analysis but not the runtime registry. Build model packages
with `smrtPlugin` and register their manifest from `src/__smrt-register__.ts`.

`collectMigrateRecordInput(build = resolveBuildSchema())` is the one input for
both writers (CLI and `migrateSmrtSchemas`): `fingerprint` is
`computeSchemaFingerprint` over the planned schema restricted to the build's
tables (equal to the stamp when declarations agree), `packages` is the build's
list. So the CLI, the app's own migrate, a dev install and a production install
all record the same values. A build table the run has not planned is an
unconfirmable package stop ("part of this build, but this run has not loaded
its tables"). All tables planned but a different shape (installed packages
newer than the build) proceeds with a notice that the build will be refused
until rebuilt. With no build, the whole planned schema and every registered
class's package are recorded, as before.

`migrateSmrtSchemas()` and the CLI pass `packagesSeenInput(current, last,
confirmed)` to `decideMigrationRun()` before tracker bootstrap or apply.
Unconfirmed missing packages refuse the whole run. `packageStops` names them
and explains that a missing declaration could loosen required columns;
`heldBack` lists the apply changes. Pass `confirmRemovedPackages: string[]`
with exact recorded names to confirm intentional removals. Added packages are
fine. A successful run writes the same package list used for this comparison,
so confirmed removals leave the next record, including on an in-sync run.

`checkPackagesSeen({ recorded, current, confirmedRemoved })` is the pure check
in `migration-run-decision.ts`. `recorded: null` means no earlier record.
`decideMigrationRun({ packagesSeen, ... })` folds it into the all-or-nothing
gate. Package stops are not schema change kinds. `notices` reports ignored
confirmations for non-missing names and a skipped comparison when no record
exists. The core migrator logs those notices and returns them to wrappers.
`getPendingSchemaStatements().decision` covers schema changes only.

The fingerprint hashes canonical sorted JSON of abstract tables, columns,
defaults, column CHECKs, calculated-column expressions with their input types
(left out for ordinary columns, #4915), table-level CHECKs (shared-table rules, by name and
whitespace-normalized expression, left out of the JSON when a table has none),
physical foreign keys, indexes (including predicates and JSON paths), and
triggers. It is computed from declarations, never read back from a catalog, so
how PostgreSQL rewrites a stored expression cannot change it. Defaults use the
shared DDL formatter; nested JSON keys are canonicalized. Presentation
metadata, source paths, version hashes, timestamps and registration order do
not participate. What is left out and why: `referenceKind`, `backfill`,
column/index/trigger `description`, a check's `columns`, `ddl` (unless the
table has no columns), `version`, `dependencies`, `packageName`, `baseClass`;
none is a statement migrate runs. `migrations/__tests__/schema-fingerprint.test.ts`
lists every attribute of the schema definition as a `Record` over its keys, so
a new attribute does not compile until someone decides, and checks each
decision. A new shared-table rule changes the stamp (#4929, #4932): the build
is refused until migrate has installed the rule. The stamp is computed by the
same function in the manifest writers, the generated build module, the migrate
record and startup, so all move together. Release-upgrade snapshots hold no
stamps. A stamp is never compared across smrt versions except through a fresh
migrate: after upgrading smrt, rebuild and run migrate before starting. Manifest writers stamp it
as `schemaFingerprint` after merging local and consumed declarations; the
schema-path parity test compares the stamp with the registry for the same
declarations. Only a project manifest's stamp is read. Registered copies leave
it out: per-class manifests in generated `smrt-register.ts`, the consumer's
`.smrt/register.js`, and library inline register shims. A manifest whose
contributors disagree on a shared index has no stamp (generation warns).

## PostgreSQL migration execution

A migration failure (any statement phase, the index check probes and catalog
reads, the transaction's `COMMIT` such as a deferred constraint, a rollback's
`down`, `MigrationTracker.initialize()`, the tracker's own bookkeeping, session
and connection setup and cleanup, and the migrate-run ledger write
`recordSuccessfulMigrate`) is returned, thrown, logged and persisted to `error_message` as a
closed `MigrationStatementFailure` from `migrations/migration-failure.ts`:
migration id, statement ordinal (1-based position in the authored `up` list,
or in `down` for a rollback, also for statements planned into another phase;
a synthesised unique-index swap statement says `generated swap close` at the
drop it replaced; an INVALID-index repair reports the CREATE that needed it),
fixed kind, phase (`regular`, `concurrent-index`, `index-check`,
`catalog-read`, `commit`, `ledger-record`, `unknown`), SQLSTATE (`unavailable`
on SQLite/DuckDB) and an optional fixed `explanation` (index checks, catalog
reads; a failed ledger write says the run's schema changes are committed and
its unrecorded confirmations must be recorded or audited by the operator). `.code` is the SQLSTATE or `null`. Closing is the
default at every public executor entry (`apply`, `applyAll`, `rollback`,
`initialize`): every error the executor did not raise itself is closed,
including non-database errors thrown inside them (a caller's `onProgress`,
a range check), which then read `failed in the unknown phase`; a closed
failure keeps no reference to the original error (no `cause`). When cleanup
(session release, SQLite PRAGMA restore) also fails, the first failure is
kept and the cleanup failure, closed, is attached as `cleanupFailure` with a
`(cleanup also failed: …)` suffix. If a failed SQLite rebuild cannot restore
`PRAGMA foreign_keys`, that tracker refuses further migration work until the
setting reads back as restored (restore it or reopen the connection). The
`db:migrate` CLI prints no driver context for a closed failure. Authored SQL and database message text are
withheld (they can echo a literal). Identifiers (index, table, migration
names) may appear in messages; they are not secrets. Index refusals name the
statement as `Statement N kind: K`, not its text. The persist-failure and
INVALID-index repair log lines carry `(SQLSTATE …; database message
withheld)`. A retry refusal of a `failed` migration does not repeat the
stored `error_message`.

A guard keeps a fixed message only when the framework generated it in this
process (`frameworkGuardStatement`, provenance by exact text, never by shape)
and it failed for its own reason: PostgreSQL guards raise with SQLSTATE
`P0S01` (a `P0001` from an authored function inside a guard is closed),
SQLite's CHECK named exactly by the reason, DuckDB's `error()` findings. The
report is always a fresh plain `Error` built only from the registered
reasons it matched (`.code` `P0S01` on PostgreSQL; DuckDB findings without
their values); the driver's error is dropped. A guard loaded from a migration
file written by another process, or evicted from the bounded registry, is
closed like authored SQL. The `USING ERRCODE` clause changes the text, and
so the checksum, of generated PostgreSQL guard statements; `db:migrate` names
guard-bearing repairs with a fingerprint of their SQL (`type_upgrade_…`,
`alter_column_…`) and `orchestrate` with a timestamp, so a regenerated guard
gets a new migration id and never collides with a completed one. A caller
that re-applies its own completed migration under the same id with
regenerated SQL sees the usual checksum refusal. Rows written before this
change may still hold driver text. `db:history` and `db:status` withhold all
nonempty stored failure details, including text that resembles a current closed
reason, because stored messages have no trusted provenance. Reporting leaves
the historical rows intact.

PostgreSQL tracking-table bootstrap runs its table and three indexes in one
`DO` statement, taking `pg_advisory_xact_lock(hashtext('smrt'),
hashtext('system-tables'))` before any history DDL (#5895).
This stable key is shared with every system-table initializer, separate from
the CLI migration lock, so cross-entry acquisition cannot invert two keys. The
statement
pins standalone pooled initialization; in a caller-owned transaction the lock
lasts until commit or rollback, including explicit `initialize()` before
`applyAll()`. Taking it before index `ShareLock` avoids competing history
writes upgrading those locks in opposite order. Timestamp compatibility stays
a read-only, closed validation after bootstrap; SQLite and DuckDB are unchanged.

`MigrationTracker.applyAll({ atomic: true })` sets local lock/statement timeouts
before any DDL. `postgresSafe: true` commits non-index DDL atomically, then runs
indexes CONCURRENTLY on `db.acquireSession()` so settings and DDL share a
connection. This mode is not atomic. Unfinished indexes are `failed`, not
`running`; `[smrt: concurrent-index phase 1 committed]` in `error_message`
allows reruns to resume index work without replaying committed DDL. Known
limit: the statements deferred to the concurrent phase (a foreign-key
`VALIDATE CONSTRAINT` and every statement after it) commit as they run, and a
retry runs all of them again. One that committed before the failure and
cannot run twice (`ADD COLUMN` without `IF NOT EXISTS`, a plain `DROP INDEX`
or rename) makes every retry fail loudly (the closed reason's SQLSTATE: 42701
or 42P07 for "already exists", 42704 or 42703 for "does not exist"; match on
`.code`, not message text) and the row stays `failed`. To recover, check which deferred
statements committed, revert them by hand (for example drop the column the
failed attempt added, while it holds no data), then rerun. Inspect
`pg_index.indisvalid` and drop INVALID indexes before rebuild (`pg_indexes`
alone cannot detect them). Operational commands: `packages/cli/AGENTS.md`.

**The repair drops one exact index.** Before a pending `CREATE INDEX`, the
tracker drops the INVALID index an interrupted `CREATE INDEX CONCURRENTLY`
left under that name, and only that one: the index in the schema of the table
the pending statement indexes. It resolves the statement's table on the pinned
session (`to_regclass`, so exactly as the create will), and the drop is
schema-qualified. An index of the same name in another schema is never
touched, healthy or not, whatever the search path makes an unqualified name
mean. The index must also be on that table (`pg_index.indrelid` is the
statement's resolved target).

**Index statements are read by a lexer, never guessed or matched by
regular expressions** (`migrations/postgres-create-index.ts`, internal). Its
whitespace is PostgreSQL's (space, tab, LF, CR, VT, FF): any other character,
U+00A0 included, belongs to a bare identifier, as it does for the server. `--`
comments end at LF or CR; `/* */` comments nest; single-quoted, `E''`,
`B''`/`X''` and dollar-quoted strings and double-quoted identifiers are read
whole. Names are stored as PostgreSQL stores them: unquoted names folded to
lower case (ASCII), every name truncated to 63 bytes. `CREATE INDEX ON t (…)`
is an unnamed index. `U&"…"`, a three-part name, or any token it does not
expect makes a statement unreadable; a statement whose leading `CREATE
[UNIQUE] INDEX` or `DROP INDEX` was read before the unreadable token (say a
`U&"…"` index name) is still index DDL, never routed as anything else. A
partial index's predicate runs from its first token to the end of its last
(no string trimming). The statement planner routes index DDL by
these tokens (so `CREATE /* … */ UNIQUE INDEX` is index DDL), inserts
`CONCURRENTLY` after the `INDEX` token, and the unique-index swap pairs a drop
and a create by their stored names and writes the swap under those names.

**Under `--postgres-safe`, index DDL that cannot be checked is refused before
anything runs.** The planner (`planPostgresStatements`, and so
`buildConcurrentIndexPlan` for an atomic batch) throws, with nothing run, for
index DDL it cannot read that would leave the transaction, and for any
`CREATE INDEX` bound for the concurrent phase that is unreadable or unnamed (a
retry could not find an unnamed index an interrupted run built, and would
build another). Only definitions that will run are planned and checked: an
atomic `applyAll` skips a definition already recorded `completed` with its
checksum, so its statements neither are refused nor refuse the batch. Then,
before the concurrent phase runs any statement, every
pending create's expressions and predicate are explained against its table,
in order across the batch's migrations; a failure refuses the phase (the
migration fails retryable, the others are not attempted), so a refusal never
follows a drop that already committed. The one exception is a create preceded
in the phase by statements that may make what it names (a column added after
a deferred foreign-key validation) and by no drop of its own index name: it is
checked again where it runs. A drop of another index does not remove the
exception. A non-atomic `postgresSafe` `applyAll`, whose definitions commit
one by one, plans and checks the whole batch the same way before any
definition runs (in run order: each definition's transactional statements,
then its concurrent ones); a refusal rejects `applyAll` with nothing run and
nothing recorded.

**Each pending `CREATE INDEX` is checked before and after it runs.** Before:
the statement must be readable, and its key expressions and predicate must be
explainable against its table (`EXPLAIN (VERBOSE, COSTS OFF)`); otherwise
nothing runs and the migration fails retryable. A valid index of the name
already on the table is the resumed case: when it is the index the statement
describes the create is not replayed (a plain `CREATE INDEX` would fail with
"already exists"), otherwise the run stops. After: the index of the name must
be on the statement's table, valid, and the index the statement describes.
"Describes" is read from the catalog without creating anything (no `TEMP`
privilege needed, as `postgres-permissions.md` asks): the index's own
`pg_get_indexdef` is read with the same reader and compared on uniqueness,
access method, `NULLS NOT DISTINCT`, included columns, and each key's column
or expression (both normalized by `EXPLAIN` against the table), ordering, and
collation and operator class; the predicate is compared through `EXPLAIN`
too. A key written as an expression that PostgreSQL stores as a plain column
(`((status))`, `((status COLLATE "C"))`, a cast that changes nothing) is
compared as that column, and must carry the expression's own collation
(`pg_collation_for` over a row of typed NULLs; no table row is read), or none
(OID 0) for a type without collations such as integer, boolean, timestamp or
uuid (its type is read first: `pg_collation_for` raises on such a value). A
collation or operator class the statement names is resolved on the session as
the create resolves it (`to_regcollation`; `pg_opclass` for the access method,
by schema or `pg_opclass_is_visible`) and compared by OID with `indcollation`
/ `indclass`: a same-named object in another schema is not it. One the
statement does not name must be the default (`pg_get_indexdef` prints none).
Predicates are explained as an output column (`SELECT (<predicate>) FROM ONLY
<table>`), not as a `WHERE`: row-level security adds its policies to the
scan's filter, and a policy that hides every row from the migrating role turns
every `WHERE` plan into the same constant-false plan, while the output column
still shows the predicate. So the check works for a role subject to forced
row-level security (as `PostgresPermissionPolicies` tables are), without
`row_security = off` (which would make every such check fail). An unreadable
catalog, an index of the name on another table, an INVALID index, or a
different index (say, not unique, or another collation) fails the run, which
stays retryable. Known limit: `EXPLAIN` shows that a larger key expression
holds a `COLLATE` (`lower(status COLLATE "x")`) but not which collation;
only a key's top-level collation is compared by OID.

**A unique-index swap closes in its table's schema.** The planner marks the
drop and rename it generates for a swap with a leading
`/* smrt:unique-index-swap */` comment, and only marked statements right after
their temporary build are closed this way; an authored create, drop and rename
of the same shape run as written, where PostgreSQL resolves them. The drop and
rename that end a build-then-swap (`swapUniqueIndexRecreates`) run as
`DROP INDEX CONCURRENTLY IF EXISTS "<schema>"."<name>"` and
`ALTER INDEX IF EXISTS "<schema>"."<temporary>" RENAME TO …`, with the schema
of the table the temporary index was built on, resolved on the session. The
old name is dropped only when it is on that table; held by another table it
stops the run.
Tests: `postgres-create-index.test.ts`,
`issue-2362-migrate-timeouts-concurrent.test.ts` and, on a real server with
two schemas on the search path,
`concurrent-index-recovery-postgres.optional.test.ts`; on PGlite
(`pnpm test:pglite`), `concurrent-index-check-pglite.test.ts`.

### The money rescale runs once (`migrations/minor-units.ts`)

`rescaleMoneyColumnsToMinorUnits` (and the `migrate*MoneyToMinorUnits`
wrappers of commerce, subscriptions, projects and support) is not safe to
repeat: it multiplies. Reading which columns still need converting, every
statement and its `_smrt_backfills` marker are one transaction on every
engine (`runBackfillOnceInTransaction`, `migrations/backfill-once.ts`,
internal to core). The transaction first claims the marker name
(PostgreSQL: `pg_advisory_xact_lock` on it; SQLite: the write lock, taken by
a statement that changes no row), then looks for the marker again, so a
runner that waited returns `ran: false`. DuckDB has neither lock; run-once
holds there through DuckDB's transaction conflict (two transactions that both
change the same table cannot both commit, so the second runner's transaction
fails and rolls back; the marker insert itself is `ON CONFLICT DO NOTHING`),
and a DuckDB file is open in one process at a time. On PostgreSQL each table is locked
(`ACCESS EXCLUSIVE`) before its column types are read, because
`ALTER ... TYPE BIGINT USING round(col * scale)` scales whatever the column
holds when it runs, and column types are read for the table the statements
resolve to (`to_regclass`), never for a same-named table in another schema.

On a caller's transaction handle, that transaction is the unit, and the
conversion and the marker also run in a nested scope of it, opened with the
handle's own `transaction()` (a savepoint on SQLite and PostgreSQL; raw
`SAVEPOINT` SQL is refused on remote LibSQL and secure-file SQLite
transaction handles): a failure rolls the scope back before the error is
returned, so a caller that catches the error and commits commits nothing of
the conversion. The work's own error is the one returned, even when SQLite
already rolled back the whole transaction and the scope's rollback fails.
A SQLite or PostgreSQL transaction handle without `transaction()` is refused
before anything is written. DuckDB has no nested scope: a failure after the
conversion has written puts the caller's transaction in DuckDB's aborted state
(`abortJoinedDuckDbTransaction`), so it can only end by discarding the
conversion, even when the failure never reached the engine. The abort counts
only when the engine reports it: a rejection that did not come from DuckDB is
retried on the handle's own connection, and an abort no path confirms is thrown
(it must not be committed) rather than assumed. A refusal before
any write (the preflight) leaves the caller's transaction as it was. A column
catalog read that fails fails the whole rescale (nothing written, no marker);
only a table the catalog reports as absent is `missing`. A handle backed by JSON export is refused before any read or write, by the
public rescale and by the preflight: engine `json`, the JSON adapter's
capabilities, or a DuckDB handle whose `exportTable` is not proven inert. A
native DuckDB handle exposes `exportTable` for every write strategy; the
rescale calls it on a table name that does not exist, and only the answer
"write strategy is set to none" (nothing exported, nothing written) lets the
handle through, so `manual` and `immediate` handles are refused and the
handle of a DuckDB transaction (which has none) works. Its conversion and
marker would otherwise live in memory while a later ordinary write exports the
converted table to disk alone. A `json` engine hint, in any case, is refused
the same way, including `preflight.engine` fed back as the hint. The engine is the caller's `engineHint`, then a DuckDB handle's
own `engine` (an in-memory DuckDB transaction's URL reads as SQLite), then the
URL.

A run that fails or is killed part-way changes nothing. This matters most on
SQLite, where a rescaled column still declares a floating-point type and only
the marker says it was converted. `BackfillTracker.runIfPending` is unchanged:
its callback runs before the marker with no transaction around the two, so it
must be safe to repeat. Known limit, unchanged: the bundled DuckDB handle is
rescaled in place like SQLite (values move, the declared type stays), because
the helper reads it as the JSON adapter. Tests: `minor-units.test.ts` (SQLite,
DuckDB), `minor-units-postgres.optional.test.ts`, `backfill-once.test.ts`,
`backfill-once-postgres.optional.test.ts`.

### Migration checksums

`migrations/checksum.ts`. `MigrationTracker` records, for a new migration, a
checksum of the form `v2:<sha256>` (`computeQuotedTextChecksum`): the SHA-256
of the earlier form's digest (`computeChecksum`, 64 hex characters) followed
directly by the statements after one quote-aware scan (`normalizeSQLKeepingQuotedText`) that drops comments, collapses whitespace outside quotes, and keeps quoted
text exactly as written, line endings included. Quoted text is `'...'` (`''`
is a quote), `E'...'` (a backslash escapes the next character), `"..."` and
`` `...` `` (a doubled delimiter is a quote), a bracket identifier `[...]`
(SQLite) up to the first `]`, and a dollar-quoted body `$$...$$` or
`$tag$...$tag$` up to the same tag (a tag of any length), so a function body
is data too. A `[` is a bracket identifier only when it does not follow an
identifier character, `]` or `)` directly and its text up to the first `]`
holds no quote, `$`, comment marker or line break; otherwise it is array syntax
(PostgreSQL, DuckDB: `ARRAY[...]`, `col[1]`, `int[]`) and is scanned as code,
so a `]` inside a string never ends a span and a multi-line array may be laid
out freely. Comments are `-- ...` to the end of the line and `/* ... */`. A
block comment ends at its first `*/` on every engine and does not nest, so a
`/*` inside one is text (SQLite's rule and the earlier digest form's rule) and
the code after the first `*/` is always hashed as code. On PostgreSQL, which
nests, the tail of a nested comment is therefore hashed as code, and an edit
there reads as modified. The `v2:` digest is the SHA-256 of the earlier form's
fixed-width digest, then the quote-aware text (no separator is needed, so no
character in the SQL can make the input ambiguous), so it never detects less than the earlier form. Remaining
limits, where both halves miss an edit, tracked in #5548: a bracket identifier
containing a quote, escape-string continuation across PostgreSQL's
adjacent-literal form, and an edit in the tail of a nested comment that holds
a `--` marker. The
scan reads comments and quotes together, so a comment marker inside
quoted text is text and a quote inside a comment opens nothing. It emits
quoted spans directly; there is no placeholder to run out of. A reused
migration id whose statement differs inside a string, an identifier or a
dollar body, in either direction, is a checksum mismatch.

The prefix is what tells the two forms apart. A record without it was written
by an earlier release from `computeChecksum`, which normalizes quoted text
too, and is compared with `computeChecksum` only; a `v2:` record is compared
with `computeQuotedTextChecksum` only (`checksumMatchesRecorded`). So the
earlier form's blind spot (an edit to a comment marker or repeated whitespace
inside a string) is confined to records an earlier release wrote, and no
recorded migration reads as modified. A re-run of an earlier record (reconcile
or force) stays in its own form: the same checksum when the statements still
match it, and `computeChecksum` of the new statements when a forced edit
changed them, with its `applied_checksum` following; the `v2:` form is written
for new records only (`checksumToRecord`). A build that predates the form
therefore keeps reading every record it knew, including one a forced edit
rewrote. The reverse is not true: a build that predates the form
reads a `v2:` record, which only this release or a later one writes, as
modified (`checksum mismatch`). Sharing a database between this release and an
older one is one-way for migrations first applied by this release. Run a build
that reads the form (this release or later). `--force-migration <id>` on the
older build is not a recovery: force runs the migration's `up` again, which
changes data twice for a statement that is not idempotent (`SET balance =
balance + 1`); use it only after checking independently that the SQL is safe to
repeat.

`MigrationGenerator` advertises the checksum the tracker will record
(`computeQuotedTextChecksum`), so a generated migration's `checksum` equals the
applied row's. `shortChecksum(checksum, length = 8)` drops the `v2:` prefix for
display (`db:status` and `db:history` use it).

The exported `computeChecksum` and `normalizeSQL` are unchanged. This is a
breaking change for a consumer that verifies a record by
`verifyChecksum(computeChecksum(up), recorded, applied)` or by comparing
`computeChecksum(up)` with `record.checksum`: against a record this release
writes (`v2:...`) it reports `file_modified`. Use
`verifyRecordedChecksum(statements, recordChecksum, appliedChecksum)`, which
takes the statements and both stored values, reads either record form, and
reports `file_modified` and `db_modified` as `verifyChecksum` did;
`checksumMatchesRecorded(statements, recorded)` answers only whether the
statements match the record, and says nothing of `applied_checksum`.

Tests: `checksum.test.ts` (the public call against earlier and new records,
every quoting form in both edit directions, comments, the full private-use
range, earlier records of every core-generated statement and saved release
schema), `tracker.test.ts` (apply, the batch pre-check, drift, reconcile and
force on an earlier record, a forced edit of an earlier record, generate-and-apply),
`issue-2362-migrate-timeouts-concurrent.test.ts` (the concurrent-index retry
of an earlier record). The source guard in `checksum.test.ts` is a tripwire
for direct comparisons in `tracker.ts`, not proof; the behaviour tests hold
the rule.

### Subclass conflict identities (#3456)

An STI child's explicit `conflictColumns` owns a partial unique index restricted
to its qualified discriminator. The root conflict index excludes these children;
registry and manifest paths emit the same predicates. Natural-key lookups include
that scope, PostgreSQL atomic inserts include the index predicate, and adopted
rows update by id. Bulk writes use per-item guards for these targets. Normal
migrations replace the root index by name and add the child index; repair any
existing duplicate child natural keys before migrating. Stop old writers for this
index migration and load the complete consumer manifest on every shared-table
writer before resuming: a provider-only manifest lacks the child predicates.
DuckDB/JSON reject
these schemas because partial unique conflict identities cannot be enforced.

## Consumer physical table bindings (#3660)

`smrt.tableNames` maps exact qualified model identities to deployment-local
physical tables. `registry/table-mappings.ts` projects schemas for both runtime
`getSchema()` reads and merged migration planning, including index names and
relationship targets. Never remap by a raw old table name: two unrelated models
may own that name in their respective packages. Bind STI roots only; sensitive
models are refused. Well-formed bindings may precede model registration;
partial registries never need unrelated models merely to satisfy configuration.
Runtime object/collection getters recheck ownership even for cached table
names; validation is memoized by registry generation and binding configuration.
Configuration must load before first database use and stay
fixed for that process. This is not an implicit data migration; see
[consumer table bindings](../../../docs/content/table-bindings.md).

## Migrate before runtime starts (#4929)

`assertDatabaseMigratedForBuild(db, { engineHint })` is exported from core.
It compares the build's stamp (`resolveBuildSchema()`, above) with the last
migrate record. It never reads the live registry, so lazy imports, a worker
loading a subset of packages, installed packages the app never imports and
run-time models (`planRuntimeModelDDL`, `migrateSmrtSchemas({ tables })`) do
not affect it. It never
creates schema or runs migrations. Collection queries and object persistence call
it beside their table check in `verifyPersistenceTable()`. TaskRunner and
ScheduleRunner call it before starting their loops. Successful starts share one
record read per database key per process, including concurrent first uses.
Refusals are not cached as successes.
System bootstrap, migrate, doctor and db:status do not call this guard.
The SvelteKit app runtime's `ready()` (its `init` gate) runs the check at
start. A process that loads no generated registration (a plain script, a Vite
app without SvelteKit route generation) finds its build only by
`SMRT_BUILD_MANIFEST` or the working directory's project manifest. A cached
start remembers the registered build; a later registration checks again, so a
query that ran before the registration never fixes the answer. A build with no
stamp, or no build at all, refuses in production (warns in development):
migrate refuses the same index conflict, so no database can be migrated for it.

Production refuses a missing record or a different fingerprint and names
`smrt db:migrate`. The error shows short expected/found fingerprints. An old
copy of the app that restarts after a migrate will not come back up. Rolling
code back without the database will not start either. Stop old copies before
migrating and start the matching build after the migrate succeeds.

`NODE_ENV=development` (also the unset default used by the CLI) warns once per
database and starts. `NODE_ENV=test` is a quiet exemption, to keep existing
log assertions and test fixtures stable. Handles successfully prepared by
`getTestDatabase()` are marked in a module-owned WeakSet and exempt even in
production mode. The mark belongs to that handle, not every database at its URL.

A database whose schema core's migrate never builds is declared by the code
that opens it: `declareRuntimeManagedDatabase(db, { owner, reason })`
(`src/migrations/runtime-managed-database.ts`). The check then skips the
migrate-record and build-stamp comparison for that handle, and for the
transactions opened on its connection; another handle opened on the same file
is not covered. Nothing else changes: collections still verify that each table
exists, and nothing is written to the database. It is not a test exemption and
has no environment switch. Today the only caller is the app-shell engine,
which opens each app's `app.db` and builds its schema from the app definition.
`scripts/check-runtime-managed-databases.mjs` (in `pnpm lint`) fails when any
other file uses it; a new caller is added to its allow-list on purpose, with
its reason. That allow-list is enforced only inside this repository. Outside
it, the declaration is the app author's explicit choice: the function is
exported from `@happyvertical/smrt-core/migrations` only (not the root or
browser entry), and each handle's first declaration is logged once at `info`
with the owner, reason and database (credentials and query string removed).

A handle can also carry how its host runs a scan that must not depend on the
caller's row permissions: `declarePermissionIndependentScan(db, run)`
(`src/migrations/permission-independent-scan.ts`, #6515; the contract is in its
doc comment). Both declarations share `handle-registry.ts`. A package asks with
`permissionIndependentScanFor(db)` instead of opening a second connection from
`db.url`, which an app-shell worker cannot do.

A lazily activated local app has no whole-schema step at all: its user cannot
run `smrt db:migrate`, and activation's runs are limited to tables (#5732).
`createActivationCoordinator({ provisionsDatabase: true })` says so; the template
host's `createCookbookApplication` sets it. After a `boot()` that migrated every
enabled table, the check accepts that handle and its transactions for the build
registered at that moment (the app's generated registration; a build found only
by file is not accepted; it must be registered before the coordinator is
created, and each `boot()` withdraws the previous acceptance first, also from
transactions already open; concurrent `boot()` calls run one at a time), in this
process only. Nothing is written, so each
start boots again. It is refused, as before: before `boot()` or after a failed
one (including a change a limited run may not make), for another handle on the
same file or another process, for a different or unstamped build, and without
the opt-in. SQLite only; the coordinator throws for PostgreSQL, so a deployed
database still needs `smrt db:migrate`. Tables of models not yet enabled are not
covered by the acceptance; activation migrates them before publishing them.

What such a database gives up, because no whole-schema run ever happens on it:
declared retirements are not applied, the removed-package comparison is not made,
and a change on a build table that does more than add is never applied (boot
fails with the stop, and this app has no other step that would apply it).

Wait mode is opt-in (#5530) and the default stays fail-fast. For a workload
that starts while another workload's init container migrates, pass
`assertDatabaseMigratedForBuild(db, { wait: { timeoutMs, initialDelayMs?, maxDelayMs? } })`
or set `SMRT_MIGRATION_WAIT_TIMEOUT_MS` (a positive integer; unset, invalid or
`0` means fail fast; an explicit `wait` option wins). Only `DB_MIGRATION_REQUIRED`
is retried, with doubling backoff (default 2s start, 15s cap). Each retry logs a
`warn` (attempt, retryInMs, waitedMs, timeoutMs, reason); landing logs an `info`.
When the next delay would pass the timeout, the guard's original error is
rethrown unchanged, so a real mismatch is still a hard failure. Other errors fail
at once. Every retry re-reads the record: failed starts are not cached.

For an emergency, `SMRT_ALLOW_UNMIGRATED_START=1` starts anyway. It logs once
per database per process, including when fingerprints match. The warning names
the override and the expected/found values. Other values do not override.

Whole-schema provisioning is `db:migrate` or `migrateSmrtSchemas`; both record
success, including an in-sync run. A run limited to `tables` (lazy activation,
run-time model edits) is not a whole-schema migrate: it skips the package
comparison and records nothing (`provisionsDatabase` above accepts a handle
without making it one), and on a build table it may only add (a
change whose SQL does more than add is a `build-table` stop; see the CLI's
`db-migrate-all-or-nothing.md`). `smrt app install/setup/migrate` use the CLI
migrate path. The local app-runtime's first-run `createSchema` hook and its
`migrateSchemas()` callback use the core migrator, so they also record success.
The app-shell's additive `prepareShellSchema` and content's `bootstrapSchema`
hook are local/development bootstraps, not production migration entry points.
The deprecated `db:setup`, `ensureSchema`, and `SchemaManager.ensureTable(s)`
fill in missing tables and columns. They do not reconcile all existing
constraints or prove the whole registry matches. They must not provision
production databases or stamp that claim.
Jobs' `ensureSchema` call prepares terminal-event compatibility storage only;
it does not replace a whole-schema production migrate. The smrt-vitest schema
builders are test-only. Direct SQL/adapter `createTable` calls are low-level DDL;
production applications must finish with a successful whole-schema migrate.

## Release upgrade gate

Repository files in `packages/core/release-upgrade/` record the upgrade promise.
`snapshots/<release>.json` saves every smrt-owned PostgreSQL table as it was
created by that release's own migrator. It includes columns, constraints,
indexes, and system bookkeeping rows. `modelTables` records which tables the
old release declared as models. This includes models named `_smrt_*`; the
prefix alone does not make a table bookkeeping. `oldest-supported.json` names the oldest
release we support. The first saved schema is the first supported release.
Capture normalises bookkeeping timestamps, generated UUIDs, execution times,
and the migration actor;
these values must not make two captures of the same build differ.

The release maintainer runs `pnpm release:snapshot` after publishing, on the
built release checkout, and commits the resulting snapshot. To capture a built
older checkout, run `node scripts/release-upgrade-gate.mjs save --root <checkout>`.
Keep the oldest snapshot and the two newest others. A first-hop snapshot named
by a floor move is also kept while that decision needs it.
Each release saves its snapshot with `pnpm release:snapshot`; the 0.60.18 snapshot was saved after the fact because 0.60.18 was published before the gate existed.

Run `pnpm build` and `pnpm check:release-upgrade` locally. The full-mode knowledge
PR job runs the gate after the build. It rehearses the newest saved release at
or before this build's version, and the oldest supported release. When these
are the same file it runs once. Each rehearsal restores the old physical schema
in PGlite and seeds one minimal row per model table. Only old required columns
without defaults are filled, with deterministic primary keys. Foreign keys and
enum checks guide seed values. Every model table must get its row (rule 6: a
rehearsal on an empty table proves nothing). A table that does not, a seeded
reference that cannot be aligned or points at no row, and a stale plan entry all
fail the gate, each naming the table and the database error. There is no warning
path. `seed/<release>.json` holds, per snapshot, the two checked-in escapes:
`suppliedRows` (`table`, a real minimal `row` of column values, `reason`) for a
table the generic row cannot satisfy, and `emptyByDesign` (`table`, `reason`) for
a table that must stay empty. Both start empty. An entry is stale, and fails, when
its table is not a model table of that release, a supplied column is not in the
snapshot, or the generic seeder now fills the table. A seed file with no snapshot
fails too. `save` writes an empty file for a new snapshot; pruning a snapshot
removes its file.

Any migration stop fails the gate. The output names the table and column,
the reason, and the work held back. Errors and a second diff that still needs
work also fail. An old column that the build no longer declares fails if it
holds data. A NOT NULL orphan without a default fails even if empty, because
new code cannot insert. Ship a needed data step with the schema change. A field that was optional in the oldest supported release becomes required only together with the data step for rows that lack it.
`leftover-columns.json` can record intended leftovers. Every entry names
`table`, `column`, `since` and a non-empty `reason`. Review that reason as a data
decision. Entries that match no leftover in either rehearsal fail as stale.

A table a package declares retired (see "Retiring a table (#5005)") is the one
way a model table leaves a release. For each rehearsed snapshot that holds it,
the gate seeds the table like any model table, migrates, and asserts the table
is gone and the schema converges. It also fails a declaration whose table is in
no supported snapshot (stale), whose `lastOwner` did not declare it in a
supported release (`owners/<release>.json`, written by
`scripts/retired-table-facts.mjs owners` from that release's published
manifests, pruned with its snapshot), or whose `lastOwner` is not in the
declaring package. A table the code simply stopped declaring, with no
declaration, still fails as an old column that holds data.

Migrate refuses a database whose last migrate record is older than the floor.
It names the supported release and the first upgrade to run.

**A database without a record is checked against its system tables, with a
warning only.** Migrate records start at 0.61.4, later than the floor, so the
databases the floor exists for never have one. Releases stamp their
`SMRT_SCHEMA_VERSION` in `_smrt_migrations` when they prepare system tables
(`smrt db:migrate`, the first model use), but not when an app migrates through
`migrateSmrtSchemas`. `oldest-supported.json` names the floor release's value
(`systemSchema`; 1.15.0 for 0.60.17, first shipped in 0.60.16), and
`readRecordedSystemSchema()` reads the highest stamp, SELECT-only and before
the run prepares anything. With no record and a highest stamp below the
floor's, `checkUnrecordedDatabaseAge()` returns a warning, and
`migrateSmrtSchemas` (logger), `smrt db:migrate` (stderr) and
`smrt doctor --db` ("Database release") print it; the run proceeds. No record
and no stamp, or a stamp at or above the floor's, is silent.

**What the warning can decide, and what it cannot.** A stamp is evidence that
some release at that system schema prepared the system tables. It is never
evidence about the application tables, and never proof that an older release
did not run later. The warning fires only when every stamp is below the
floor's, so:

| History | Highest stamp | Warns? | Supported? |
|---|---|---|---|
| Last prepared and migrated by 0.60.15 or earlier | below 1.15.0 | Yes | No |
| Prepared by 0.60.15 or earlier, application tables last migrated by 0.60.16 through `migrateSmrtSchemas` only | below 1.15.0 | Yes | No (still below the floor) |
| Prepared by 0.60.15 or earlier, application tables migrated by 0.60.17 to 0.61.3 through `migrateSmrtSchemas` only | below 1.15.0 | Yes (a false alarm) | Yes |
| Last migrated by 0.60.16 | 1.15.0 | No (a miss) | No |
| Older database that model code of a newer build started before its migrate | that build's | No (a miss) | Not proven |
| Older database that this build's `smrt db:migrate` prepared, with no record written (the run ended with manual interventions or table errors) | this build's | No from then on (a miss) | Not proven |
| No `_smrt_migrations` table, or no complete stamp | none | No | Not proven |

The cutoff for the first upgrade hop is the last application migration, not
the stamp: if the application tables were last migrated by a release below
0.60.17, upgrade with smrt 0.60.17 first.

Nothing in the database tells these apart, so the check is a warning and the
run proceeds; it can raise a false alarm on the third row and misses the
fourth to seventh. `smrt doctor --db` says "age not proven" when there is no
record and the stamp does not warn, never a pass. The tracker table `_smrt_schema_migrations` has the
same shape from 0.60.0 to 0.61.3, its rows carry the app's version rather than
smrt's, and the core system schema did not change between 0.60.16 and 0.60.17,
so neither tells these apart. Refusing on the stamp refused a supported
database (the third row); admitting with a warning is the chosen trade. The
warning's closing sentence ("an app on smrt 0.60.17 to 0.61.3 ... is safe to
continue") is derived from the floor: it names the supported releases up to
0.61.3, the last release without migrate records, and is left out once the
floor is past it. Only
a migrate record, which exists from 0.61.4, can refuse a run:
`checkOldestSupportedRelease()` is unchanged and decides only from one. Once a
run has written its record the stamp is never read again.

`readRecordedSystemSchema` reads a stamp only when the whole stored value is
`major.minor.patch` or that with `+deferred-compat`; any other value
(`9.0.0garbage`, `9.1.0-beta`) is not a stamp and never outranks one.

Tests (`oldest-supported.test.ts`, SQLite and DuckDB; the PostgreSQL file
also asserts the logged warning): the seeded-stamp cases
stand in for the releases that cannot run here (0.60.15 and earlier, 0.60.16,
0.60.17 to 0.61.3). The entry points of this build are exercised directly:
`ensureSystemTables` stamps this build's schema before migrate and leaves the
run silent (fifth row); `migrateSmrtSchemas` reads the stamp before its own
run stamps, warns once, and writes the record that ends the check.

Each snapshot records its release's `systemSchema` (`capture` reads
`SMRT_SCHEMA_VERSION` of the built checkout); `move-oldest` copies the new
floor's into `oldest-supported.json`, and the gate fails when the two differ
or the value is missing or not `major.minor.patch`. The same check runs when a
release is captured (`capture` refuses a build with no `SMRT_SCHEMA_VERSION`),
on every snapshot in `check` (with the table-count rule), and in `save` on the
`systemSchema` of every snapshot already saved, before it writes the new one or
prunes (the release being saved again is skipped, so saving that release again
repairs a non-floor snapshot; an undated floor snapshot must be corrected by
hand, follow-up #5544), and
before `move-oldest` writes the floor. To move the floor, run
`node scripts/release-upgrade-gate.mjs move-oldest --to <release>
--upgrade-first-to <release> --reason "<why old upgrade code can be removed>"`
on one shell line. Both releases must have saved snapshots. The command appends
the previous record to `history` and records the release older databases must
upgrade to first. Move it when old upgrade code must be deleted, never because
time passed. Review and commit that decision with the code deletion.

P8: the release workflow is not wired to this gate yet. A release job cannot be
verified without publishing. This change supplies a tested command and a PR
job; a later verified release change must wire the publishing path. Wiring the
gate and `retired-table-facts.mjs check` (or `check:release-upgrade:owners`) into the
release workflow is a follow-up for the release owner. Until then the manual
step after publishing is `pnpm release:snapshot` on the built release checkout
(which writes and, online, checks the overlay), then commit the snapshot, its
seed plan and its owners file.

Fallback registry aggregation includes `_sync_origin_device_id` and
`_sync_revision` even without a generated manifest schema. Migration-created
source-only models must support the same tracked delete path as compiled models.
The fallback id-type regression also asserts these columns; the plugin fixture
exercises delete after owner approval against a fresh runtime database.


## Release snapshot owners overlay (#5005)

`release:snapshot` (`release-upgrade-gate.mjs save`) writes the new
  snapshot's `owners/<release>.json` from the same built checkout's manifests
  (no registry needed) and, when npm answers, checks it and that release's
  definitions against the published manifests (skipped with a message
  offline); `prune` removes an overlay with its snapshot. After a base merge or
  a rebase that adds or changes a snapshot, run
  `pnpm release-upgrade:refresh-owners` (needs npm), the backfill and repair
  tool: it writes an `owners/<release>.json` for every snapshot, deletes one
  whose snapshot is gone, and regenerates every retired-table declaration's
  `definitions` for the snapshot set (#5005). The gate fails on a missing or
  stale overlay; `pnpm check:release-upgrade:owners` (`check --verify-owners`)
  adds the npm comparison (opt-in, not in PR CI).
