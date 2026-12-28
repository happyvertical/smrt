# Nullable framework conflict identities

`SmrtObject.save()` and the SDK upsert already treat NULL conflict values as
identical. On PostgreSQL 15+, a matching full `UNIQUE NULLS NOT DISTINCT` index
allows a warm nullable upsert to execute one native statement. This statement
bound excludes the first server/index capability probes and object lifecycle
work. PostgreSQL version alone does not establish readiness.

SMRT marks only its generated **runtime conflict identity** indexes with
`nullsNotDistinct: true`, and only when a key column is nullable. This includes
CTI/STI defaults and explicitly configured conflict columns. Primary-key targets
need no additional index. Optional business-field and declared composite unique
indexes remain ordinary NULLS DISTINCT; multiple NULL business values continue
to be legal. The marker survives manifest, registry and migration schema paths.

Fresh PostgreSQL DDL uses a version-gated dynamic `DO` block: PostgreSQL 15+
executes NND, while older servers execute ordinary UNIQUE without parsing the
unsupported syntax. SQLite/DuckDB DDL and their existing upsert paths do not
change. The PostgreSQL statement planner preserves the complete block and
**rejects `--postgres-safe`** when such a block is present, before executing the
plan when the index targets an existing or unproven relation. Schedule an
atomic maintenance window and retry ordinary `db:migrate` without that flag.

For a structured table the differ found absent, PostgreSQL safe migration
creates the table and its full framework conflict indexes in one regular-phase
statement. The statement qualifies the relation in the transaction's current
schema and uses strict creation for both the table and the index. A relation
created after planning or an unrelated object occupying the index name aborts
the migration. Re-run the differ before retrying. The block cannot follow
deferred constraint validation. Cached SQL and partial indexes still use the
maintenance guard. PostgreSQL below 15 creates the ordinary unique index in
the same statement.

The new-table block starts with the SQL `DO` keyword so callers that remove
leading line-comment advisory entries still execute the complete statement.

## Existing deployment procedure

1. Generate current manifests and run ordinary schema migration to establish
   the current tables/conflict column shapes. Ordinary parity does not replace
   an existing index merely because its NULL semantics differ.
2. Run `smrt db:migrate-null-equal-indexes --dry-run` against the database containing
   the app in `public`. The command discovers framework schema markers, checks server
   version and exact public-schema index catalogs, and prints readiness and
   replacement SQL. It performs no DDL or data writes in dry-run mode.
3. Resolve blocked findings explicitly. Duplicate NULL-equal groups are counted
   without printing their values; the report supplies a quoted detector SELECT.
   Decide correct identities with the data owner. This command never deletes or
   merges rows. Missing/drifted indexes require explicit schema repair first. PostgreSQL's
   physical truncation of a generated name is recognized using its server
   `name` type, including multibyte names. A differently renamed equivalent is
   never adopted automatically: ordinary `db:migrate` may already consider it
   satisfied and emit no repair. Inspect `pg_indexes`, verify framework ownership,
   exact ordered keys, uniqueness and dependencies, then in a separate maintenance
   transaction rename that verified owned index with `ALTER INDEX ... RENAME TO`
   the expected name, or create the expected index from generated schema. Never
   rename an unrelated business index. Repeat preflight after the repair.
4. Schedule a maintenance window and run `smrt db:migrate-null-equal-indexes`.
   It acquires ACCESS EXCLUSIVE table locks in deterministic order, repeats
   catalog and duplicate checks under those locks, and replaces pending indexes
   in one transaction. Writers wait while the locks are held. Lock/statement
   timeouts use `migrations.postgres` settings (30s/60s defaults, 0 disables).
5. Refresh database connections in **every application process**, or restart
   them. The SDK caches negative capability probes per adapter. Use the public
   `getDatabase({ ...sameOptions, clearCache: true })` API and replace consumer
   references to the old adapter; merely refreshing the CLI process cannot
   refresh running applications. Until refresh, the existing fallback remains
   correct, but retains its additional statements.
6. Repeat dry-run to verify current indexes. A repeated apply skips current
   indexes. PostgreSQL <15 and other engines report unsupported and change
   nothing; upgrading PostgreSQL does not itself replace an ordinary index.

The migration refuses constraint-owned indexes, reverse dependencies (including
foreign keys), extension/internal ownership, partitioned tables, predicates,
expressions, INCLUDE columns, nondefault ordering/operator classes/collation or
storage, and changed key order. These require a separate dependency-aware
migration. It never uses CASCADE or drops foreign keys. A failed locked recheck,
DDL statement or timeout rolls back every replacement and retains the original
indexes; resolve the reported cause and retry. Catalog state supplies the
idempotency/readiness record, rather than an audit marker that could falsely
claim readiness after later DDL drift. Keep the command output in the operator's
change record. No runtime object operation creates or upgrades application DDL.

Implementation: `schema/conflict-target.ts`, `schema/ddl/null-equal-index.ts`,
`migrations/null-equal-indexes.ts`, and CLI `db-migrate-null-equal-indexes.ts`.

Checked-in `src/manifest/manifest.json` files are supported source-only fallbacks,
including packages imported before their first build. Regenerate them through
`ManifestBuilder.generate({ outputDir: 'src/manifest', outputName: 'manifest.json',
loadViteConfig: false, include: ['src/**/*.ts'], exclude: ['**/*.test.ts',
'**/*.spec.ts', '**/__tests__/**'], discoverExternalPackages: true,
injectPackageInfo: true })` from each package directory when schema generation
changes. This is the canonical source and build writer, not a marker-only JSON
patch. Same-name collected indexes must have compatible ordered columns,
uniqueness, predicates and expressions; otherwise collection fails with a
regeneration diagnostic. A compatible optional ownership marker survives either
contributor order; explicitly contradictory markers also fail closed.

Collection access classes retain schema metadata copied from their resolved item
model after model generation completes. They never generate an independent
conflict identity; indirect collection subclasses inherit the same item schema.
