# @happyvertical/smrt-vitest

Vitest plugin for manifest generation and test database utilities. **Required for all SMRT projects.**

## Plugin Setup

```typescript
// vitest.config.ts
import { defineConfig } from 'vitest/config';
import { smrtVitestPlugin } from '@happyvertical/smrt-vitest';
export default defineConfig({
  plugins: [smrtVitestPlugin()],
  test: { setupFiles: ['@happyvertical/smrt-vitest/setup'] } // optional: globalThis isolation
});
```

Without the plugin → "unregistered class" / "No field metadata found" errors.

## What the Plugin Does

1. Scans `src/**/*.ts` for SMRT classes via ManifestBuilder into this run's
   test manifest snapshot (see below)
2. Discovers `@happyvertical/smrt-*` dependencies from package.json
3. Loads external manifests via ManifestManager
4. Registers all classes in ObjectRegistry
5. Watch mode caveat: manifest only generated at startup — restart vitest after adding new classes/fields

## Test manifest snapshot (#4128)

- Test generation is test-inclusive, so it writes only
  `.smrt/test-runs/<pid>-<time>-<rand>/manifest.json` (`outputMode:
  'explicit'`). `.smrt/manifest.json`, `dist/manifest.json` and paired
  knowledge are production outputs; never write test output there, and do not
  regenerate production knowledge from a test scan.
- `config()` publishes the path synchronously in
  `__SMRT_TEST_MANIFEST_PATHS__` (keyed by root; core's
  `test-artifacts.ts` owns the read side, parity tested) so forked workers
  inherit it. `LocalManifestReader.loadLocal()`, the runtime manifest loader and
  `createIsolatedTestDbFromManifest()` read it first for the registered root
  only (a dependency's root matches only when its own run registered it).
- Tests inspecting generated metadata use `getTestManifestPath()`, not a
  literal `.smrt/manifest.json`.
- Production consumers refuse `artifactPurpose: 'test'` manifests outside
  their registered run (#2760), and worker bulk registration skips inline
  `.test.`/`.spec.` entries (#2750); both are covered by nested-run regressions
  (`issue-2760-test-then-cli-parity`, `issue-2750` fixture's
  `inline-fixture.spec.ts`). Processes started outside the run — CLIs,
  generated servers with a sanitized env — need a production manifest, never
  the snapshot.
- The run directory is removed on process exit; startup prunes same-host
  directories only once their owner PID is gone (any age), and directories
  with an unprobeable owner (foreign host, missing `owner.json`) once older
  than a day. Regression:
  `src/__tests__/issue-4128-concurrent-build-isolation.test.ts`.

## Pool and isolation (#2897)

Measured on a 333-file, 3,259-test unit suite, 16 cores (follow-up to #2893):

| mode | wall | CPU | result |
|---|---|---|---|
| `pool: 'forks'`, isolated (default) | 22.9 s | 274 s | all pass |
| `pool: 'threads'`, isolated | 19.4 s | 234 s | all pass |
| `pool: 'forks'`, `isolate: false` | 12.1 s | 93 s | 7 fail in 1 file (leaked module mock from another file) |

- `pool: 'threads'` is supported and ran ~15% cheaper here; try it per project
  since native drivers can behave differently under threads vs. forks.
- `isolate: false` is supported by this plugin's own setup: the registration
  guard in `src/setup.ts` is self-healing by design (it re-registers after
  `ObjectRegistry.clear()`, which is why that guard exists — #2750). Turning
  isolation off is a consumer decision: it removes the leak guard between test
  files, so a failing file under it is a real cross-file leak to fix, not a
  plugin bug. Recommend it for unit projects only, never for integration
  projects.
- The per-file fixed cost is process + module-graph bootstrap (roughly half a
  second of CPU per file), not manifest registration (50-90 ms). Precomputing
  registration saves little against that fixed cost; see the #2893
  measurements. Lazy-loading `@happyvertical/ai` in core is the
  isolation-preserving lever, tracked separately.

## Workspace source resolution (#2954)

- `getWorkspaceViteAliases()` aliases every exact JavaScript subpath each
  workspace package exports from `dist/` to the source it is built from,
  derived from that package's own `exports` map (`dist/<p>.js` ←
  `src/<p>.ts`, `src/<p>.svelte.ts`, `src/<p>/index.ts`, or the same under
  `src/lib/`). If build output relocates an entry, the declared public
  subpath is also checked under `src/`, `src/lib/`, and the package root
  (products' `dist/lib/i18n` and the template's `dist/host/i18n`). These are
  test source aliases; published export maps and packed-consumer proof remain
  independent. Hand-written entries in `src/index.ts` win, for layouts the
  rule cannot infer. A new export is covered with no plugin edit;
  `issue-2954-workspace-source-resolution.test.ts` fails if any dist export
  has no derivable source.
- Workspace `setupFiles` specifiers are mapped to source too (Vitest resolves
  them outside `resolve.alias`).
- The plugin is `enforce: 'pre'`, so its `resolveId` runs after Vite's alias
  step but before Vite's own resolver. A workspace specifier the static
  aliases did not rewrite (pattern exports such as smrt-ui `./utils/*`) is
  mapped to its source per import; one whose exports-map target is built
  JavaScript with no source fails the test, whether that dist file is stale
  or missing. Exempt: packages a consumer resolves to published entries on
  purpose (`aliasFilter` drops, or a config alias pointing at a `dist/`
  file). Explicit file-path imports of a dist (runtime loaders under test)
  are not specifier resolution and are left alone.
- Typecheck is separate: `pnpm typecheck` uses no-emit projects with
  `tsconfig.workspace-source-paths.json` to read sibling source. Declaration
  builds and packed-consumer checks use the published exports.

## Vite 8 (rolldown/oxc) normalization (#2017)

The plugin's `config` hook normalizes three vite 8 behaviors so consumers
don't carry per-repo workarounds (evidence: anytown.ai#707,
willgriffin.dev#220):

1. `esbuild.tsconfigRaw` is ignored on vite 8 → injects
   `oxc.decorator = { legacy: true, emitDecoratorMetadata: true }` (+ the
   `oxc.tsconfig.compilerOptions` mirror) so `@smrt()` legacy decorators
   still transform.
2. oxc elides type-position-only imports by default, silently dropping
   side-effect model imports (SMRT object registration) in test files outside
   the tsconfig `include` → injects
   `oxc.typescript = { onlyRemoveTypeImports: true }`.
3. Rolldown prefix-matches string alias `find`s, mangling unaliased subpath
   imports (`@org/pkg/sub` → `src/index.ts/sub`) → workspace aliases are
   anchored exact-match RegExps; unaliased subpaths fall through to the
   exports map. `aliasFilter` drops entries entirely.

Overrides: any `oxc` field the consumer sets is never injected
(`resolveOxcDefaults`); `oxc: false` suppresses everything. Keys are inert on
esbuild-based vite ≤ 7. Build-only vite configs that don't list the plugin
still need their own `oxc.decorator` on vite 8.

## CI retry (flaky-test resilience)

The plugin injects `test.retry` into every consuming package's config: **2 in CI
(`process.env.CI`), 0 locally** (`resolveCiRetry`). Several packages have rare,
CI-environment-specific timing flakes that pass on re-run (none reproducible
locally); retry keeps the shared cross-package "Test Packages" job reliable
without masking real failures — a deterministic failure still fails all attempts,
and vitest flags retried tests as `flaky`. Local runs keep retry at 0 so flakes
surface during development. Override with `SMRT_VITEST_RETRY=<n>`.

Packages that don't use `smrtVitestPlugin` (notably `cli`, plus `core`) set the
same `retry` policy inline in their own `vitest.config.ts`.

Test home/state isolation and the real-state-base guard: [agents/test-home.md](agents/test-home.md).

## Test Database Utilities

PostgreSQL isolated factories provision all canonical framework-owned system
tables on the base connection before opening the per-test transaction. A
missing-table probe aborts the transaction even when optional-table logic
catches the original error.

| Function | Use Case |
|----------|----------|
| `createIsolatedTestDbFromManifest()` | Multi-table tests — auto-creates schema from manifest with FK ordering and STI dedup |
| `createIsolatedTestDb({ schema })` | Single-table tests — pass raw DDL |
| `createTestDb()` | No transaction isolation (legacy) |
| `getTestDbConfig()` | Get DB config for current environment |

**DB adapter auto-detection**: `DATABASE_URL` set → PostgreSQL; otherwise → SQLite temp files.

`createIsolatedTestDbFromManifest()` renders tables **and indexes** from the
manifest's structured `schema.columns` / `schema.indexes` through the engine
DDL strategy (`collectManifestTables` + `renderCollectedManifestTable` from
`@happyvertical/smrt-core/schema/utils`) — the same renderer `db:migrate` uses,
so partial `WHERE` predicates, JSON-path targets and per-engine types match a
migrated database (#2358; parity asserted in
`src/__tests__/manifest-schema-path-parity.test.ts`). The cached `schema.ddl`
string is a CREATE TABLE preview and is merged in only for a table whose
contributors expose no `columns` (hand-authored manifests). Do not add a
private DDL/index renderer here; extend the core strategy instead.

When `includeObjects` names an object that is not in the package-local manifest,
the helper resolves that explicitly requested object from dependency manifests
already registered by `smrtVitestPlugin()`. It does not materialize every
registered dependency implicitly. PostgreSQL serializes schema preparation with
a transaction-scoped advisory lock, executes the core renderer's ordered,
constraint-free `CREATE TABLE IF NOT EXISTS` statements exactly, reconciles
structured missing columns through the core `SchemaManager`, and executes core
index statements directly. This preserves valid delimited identifiers that the
generic SQL synchronizer cannot parse. It then applies every physical foreign
key through `SchemaManager.ensurePostgresForeignKey()` after all tables exist,
so existing rows receive the canonical exact orphan preflight before an absent
constraint is added `NOT VALID` and explicitly validated. Renderer-owned named
constraints and structured manifest DDL must never be fed back through the
generic SQL schema parser.
SQLite keeps its existing schema-template and synchronizer path.

The package's PostgreSQL integration lane reads the built commerce and
marketing manifests as multi-package fixtures. Its package-specific Turbo task
therefore builds both fixture packages explicitly; do not rely on pre-existing
`dist/manifest.json` files in a developer worktree or add dependency cycles to
`@happyvertical/smrt-vitest`.

On PostgreSQL, the isolated factories provision the canonical change-feed
table and `_smrt_append_change` helper on the base connection before opening
the test transaction. Transaction handles are treated as already initialized
by SMRT objects, so moving this provisioning into the transaction would leave
the first interceptor-driven write without its required function (#2427).

The setup file's mocked `getDatabase()` also prechecks a PostgreSQL handle's
live schema before calling `syncSchema` (#2890): two constant-count queries
(`information_schema.columns` joined to `information_schema.tables` on
`table_type = 'BASE TABLE'` + `pg_indexes`, scoped to `current_schema()` —
never a literal `'public'`, since in-repo suites open handles against other
schemas via `search_path` — and batched across every registered table)
replace a per-column `SELECT EXISTS` round trip for every table on every
call, so a handle reopened against an already-provisioned database (a
per-test database name defeats the connection-URL-keyed
`preparedSchemasByConfig` cache) skips `syncSchema` entirely for tables that
already have every declared column and index. The `BASE TABLE` join matters
because `information_schema.columns` alone also lists a VIEW's columns; a
same-named view would otherwise satisfy the precheck (no `pg_indexes` rows
required) but cannot store rows. The precheck never runs on a
transactional handle (it would read un-savepointed, and PostgreSQL silently
no-ops every later statement on an aborted transaction) — `syncSchema` runs
for every table there, same as on any precheck failure on a non-transactional
handle, matching pre-#2890 behavior in both cases. Opt out per call with
`getDatabase({ ..., __smrtSkipVitestSchemaPreparation: true })`, or disable
automatic schema preparation globally with `SMRT_VITEST_AUTO_SCHEMA=0`.

For local file-backed SQLite, identical schemas are prepared once per Vitest
process and cloned from an immutable schema-only template for later databases.
The cache key is the full generated DDL, concurrent first callers share one
build, and every test still receives its own database file and transaction.
Existing non-empty database files are never replaced. PostgreSQL, DuckDB, JSON,
remote libSQL, and in-memory SQLite retain their normal preparation paths.

Local file-backed SQLite test databases also run without durability
(`synchronous=OFF`, `journal_mode=MEMORY`, `temp_store=MEMORY`, #2221): test
databases are throwaway, and SQLite's default 2-3 fsyncs per transaction
turned fsync-heavy suites into 60s-timeout failures on CI runners with slow
disks (9.5 ms/fsync measured on the metal fleet). Applied best-effort, once
per handle, in two places: the setup file's `getDatabase` mock and the
isolated test-db factories (whose internal schema-preparation skip bypasses
the mock). Other engines are untouched. Do not "fix" a durability-shaped
test by removing this — a test that needs real fsync semantics should open
its database with `getDatabase` + `__smrtSkipVitestSchemaPreparation`
directly, which stays fully vanilla.

```typescript
let db, cleanup;
beforeEach(async () => {
  ({ db, cleanup } = await createIsolatedTestDbFromManifest());
});
afterEach(async () => { await cleanup(); }); // rolls back transaction
```

## Minimal rows (#4924)

`@happyvertical/smrt-vitest/minimal-row` is a test-only subpath. It imports
Vitest; the main entry does not import it. Each model package keeps this file
at `src/__tests__/minimal-row.generated.test.ts`:

```typescript
import { registerMinimalRowTests } from '@happyvertical/smrt-vitest/minimal-row';

await registerMinimalRowTests();
```

The active test manifest loads real models and collections. ObjectRegistry
drives one create/save/get/list test per model. Each attempt owns a fresh SQLite
database, including required parent rows. Optional inputs are omitted and
readback must be empty/default. Required tenant fields are populated. Required
parents share the tenant even when their own tenancy is optional. Repeated named
relationship targets share one persisted parent identity within a fixture graph;
distinct roles retain distinct rows.
Framework bases, abstract models, test fixtures and collections are reported
with their skip reasons. Missing constructors fail; metadata stubs are not tests.

`buildMinimalRow(modelName, { db })` returns required input and creates required
parents on that database. Reuse it as service seed data. The touched-package
gate in `TESTING_STANDARD.md` also requires one minimal-row run per service.

`src/minimal-row-expected-failures.ts` records known defects by qualified model,
field, kind, stable error excerpt and reason. Kinds are `optional-field`
(the original default), `service-only`, `needs-domain-value` and
`undeclared-parent`. A field path
can identify a required parent's finding; comma-separated fields identify
combined guards. Entries can only shrink. Service-only entries use
`(service-only write)` and name the owning service/command in the reason.
Each such owner must run once against a minimal row under the per-service
release requirement, asserting its supported write/result or documented refusal.
Domain-value entries describe the concrete registered value or domain context
that field metadata cannot generate. Findings are reported separately by kind.
Parents resolve only inside the package under test and the `@happyvertical/smrt-*`
packages it declares, transitively (dependencies, peer, dev), which is what a
Turbo `^build` shard has built. A required parent elsewhere is refused whether or
not that package happens to be built; when it cannot be declared (a dependency
cycle), record it as `undeclared-parent`, field = the required reference.
Every listed model still runs; a newly passing model fails with “remove this entry”. A changed failure also fails.
`src/__tests__/minimal-row-workspace.test.ts` guards package coverage.

## Singleton Cache Gotcha

Module-level singleton caches (common in SMRT collections) persist across tests, ignoring new mocks.

**Fix**: `vi.resetModules()` in beforeEach + `await import(...)` in each test (not top-level imports).

## Svelte component testing (S11 #1416)

Shared component-test harness so any UI package can render Svelte components, drive
them, and assert a11y — without copying setup or adding Testing Library deps
(smrt-vitest carries `@testing-library/{svelte,jest-dom,user-event}` + `axe-core`).

Wire it into a package's `vitest.config.ts` (keep `environment: 'node'` as default
so DB tests are unaffected — the harness only activates under a DOM):

```typescript
test: {
  environment: 'node',
  setupFiles: [smrtVitestSetupPath, '@happyvertical/smrt-vitest/svelte-setup'],
}
```

`svelte-setup` adds jest-dom matchers, Testing Library auto-cleanup, and a jsdom
`<dialog>` `showModal`/`close` polyfill — guarded behind a `document` check, so it
is inert in node-environment test files.

Component tests opt into the DOM per-file and import the whole surface from one place:

```typescript
// @vitest-environment jsdom
import { render, screen, userEvent, expectNoA11yViolations }
  from '@happyvertical/smrt-vitest/svelte';

const { container } = render(MyComponent, { props });
await userEvent.click(screen.getByRole('button', { name: 'Save' }));
await expectNoA11yViolations(container); // axe; color-contrast off (jsdom can't paint)
```

Exports: `./svelte` (render/screen/fireEvent/within/userEvent + `expectNoA11yViolations`),
`./svelte-setup` (the setupFiles entry), `./a11y` (just the axe helper). The plugin
aliases these subpaths to source for workspace consumers (`getWorkspaceViteAliases`).
Pattern: render → assert role/name/state → drive with user-event → prove axe-clean.

## Key Files

- `src/index.ts` — Vite plugin, manifest generation, workspace aliases, all exports
- `src/setup.ts` — globalThis isolation setup file
- `src/sqlite-schema-template.ts` — process-local immutable SQLite schema templates
- `src/svelte-setup.ts` — Svelte component-test setup (jest-dom, cleanup, dialog polyfill)
- `src/svelte.ts` — component-test surface (Testing Library + a11y, one import)
- `src/a11y.ts` — `expectNoA11yViolations` (axe-core)
- `src/test-db.ts` — createIsolatedTestDb, createIsolatedTestDbFromManifest, createTestDb, getTestManifestPath
