# @happyvertical/smrt-vitest

Vitest plugin for smrt projects -- **required** for all smrt tests. Auto-generates manifests, loads cross-package class metadata, and provides transaction-isolated test database utilities.

## Installation

```bash
pnpm add -D @happyvertical/smrt-vitest
```

## Usage

### Required Plugin Setup

Every smrt project must include `smrtVitestPlugin()` in vitest.config.ts:

```typescript
import { defineConfig } from 'vitest/config';
import { smrtVitestPlugin } from '@happyvertical/smrt-vitest';

export default defineConfig({
  plugins: [smrtVitestPlugin()],
});
```

Without this plugin, tests fail with `"No field metadata found"` or `"unregistered class"` errors.

### Plugin Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `generateManifest` | `boolean` | `true` | Auto-generate manifest at startup |
| `include` | `string[]` | `['src/**/*.ts']` | Source patterns to scan |
| `exclude` | `string[]` | `['**/*.d.ts', ...]` | Patterns to exclude |
| `packages` | `string[]` | `[]` | Additional packages beyond auto-discovered |
| `verbose` | `boolean` | `false` | Emit per-package manifest-registration log lines. Also on with `SMRT_VERBOSE=true` or `DEBUG` containing `smrt`, regardless of this option. A one-line per-process summary (`Loaded manifests from N/M packages`) always logs once even when this is `false`. |
| `root` | `string` | `process.cwd()` | Root directory |
| `setupFile` | `string` | package setup entry | Override the setup file injected into Vitest projects |
| `aliasFilter` | `(entry) => boolean` | keep all | Drop auto-generated workspace alias entries (receives the raw string `find` and `replacement`) |

### Vite 8 (rolldown/oxc) Normalization

Vite 8 replaced esbuild with rolldown/oxc, which changed three behaviors that
break smrt projects. The plugin normalizes all three so consuming apps don't
need per-repo workarounds (evidence: anytown.ai#707, willgriffin.dev#220):

1. **`esbuild.tsconfigRaw` is ignored** — legacy `@smrt()` decorators reach
   the bundle untransformed. The plugin injects
   `oxc.decorator = { legacy: true, emitDecoratorMetadata: true }` (plus the
   matching `oxc.tsconfig.compilerOptions` mirror).
2. **oxc elides type-position side-effect imports by default** — test files
   usually sit outside the tsconfig `include`, so a repo-wide
   `verbatimModuleSyntax` never reaches them and side-effect model imports
   (smrt object registration) are silently dropped. The plugin injects
   `oxc.typescript = { onlyRemoveTypeImports: true }`.
3. **Rolldown prefix-matches string alias `find`s** — a bare workspace alias
   like `@org/pkg` → `src/index.ts` mangles unaliased subpath imports
   (`@org/pkg/sub` → `src/index.ts/sub`). Workspace aliases are emitted as
   anchored exact-match RegExps, so unaliased subpaths fall through to the
   package exports map; use `aliasFilter` to drop entries entirely.

   > **Breaking change for direct `getWorkspaceViteAliases()` consumers:**
   > each entry's `find` is now an anchored `RegExp`, not a `string` (the
   > returned array is still ordered most-specific first, and the new second
   > `options` parameter is optional). Code that used `find` as a string —
   > e.g. a `Map` key or an equality filter — should match with
   > `entry.find.test('<specifier>')` instead. Filters passed via
   > `aliasFilter` (or the helper's `options.filter`) are unaffected: they
   > receive the raw string `find` before anchoring. Plugin-only consumers
   > need no changes.

All defaults are override-able: any `oxc` field you set in your own config is
never injected (explicit consumer values always win, and sibling fields still
deep-merge), and `oxc: false` suppresses injection entirely. The `oxc` keys
are inert on esbuild-based vite ≤ 7.

Note: the plugin only reaches configs that include it (vitest configs and any
vite config listing it in `plugins`). An app's separate build-only
`vite.config.ts` without the plugin still needs its own `oxc.decorator`
settings on vite 8.

### Watch Mode Note

The manifest is generated once at vitest startup. Restart vitest after adding new `@smrt()` classes or fields.

### Test Manifest Snapshot

Test startup scans test-inclusive sources (inline `*.test.ts` fixture classes
need manifest metadata) and writes the result to a per-run snapshot,
`.smrt/test-runs/<run>/manifest.json`, never to `.smrt/manifest.json`,
`dist/manifest.json`, or their paired `smrt-knowledge.json` (#4128). Those
belong to production builds, so a build or typecheck running alongside a test
suite can neither replace the suite's manifest nor be replaced by it. Every
manifest read inside the run — worker registration, the runtime manifest
loader, `createIsolatedTestDbFromManifest()` — resolves the snapshot first;
tests that inspect generated metadata read `getTestManifestPath()`. The
snapshot directory is removed when the run exits, and directories left by
ended runs are pruned at the next startup.

Worker manifest registration has a 30-second minimum setup-hook budget to allow
module loading on shared runners. Only that asynchronous hook receives this
budget; global hook and test timeouts stay as configured. Larger consumer
`hookTimeout` values (including CLI overrides) and `hookTimeout: 0` (unlimited)
are preserved through the plugin's global setup.

The shared global setup also isolates home/state for Playwright and standalone
callers, including calls without an argument. Hook-budget forwarding runs only
when the caller supplies Vitest's public `config`/`provide` context; other
callers keep the same home creation and returned cleanup behavior.

### Pool and Isolation

Measured on a 333-file, 3,259-test unit suite, 16 cores (#2897, follow-up to #2893):

| mode | wall | CPU | result |
|---|---|---|---|
| `pool: 'forks'`, isolated (default) | 22.9 s | 274 s | all pass |
| `pool: 'threads'`, isolated | 19.4 s | 234 s | all pass |
| `pool: 'forks'`, `isolate: false` | 12.1 s | 93 s | 7 fail in 1 file (leaked module mock from another file) |

- **`pool: 'threads'` is supported** and came in ~15% cheaper on this suite. Try it per
  project -- native drivers can behave differently under threads vs. forks.
- **`isolate: false` is supported** by this plugin's own setup: the registration guard
  in `src/setup.ts` is self-healing by design (it re-registers after
  `ObjectRegistry.clear()`, which is why that guard exists -- #2750). Turning isolation
  off is a consumer decision, though: it removes the leak guard *between* test files, so
  a failing file under it is signaling a real cross-file leak to fix, not a plugin bug.
  Recommended for unit projects only, never for integration projects.
- The per-file fixed cost this plugin pays is process + module-graph bootstrap
  (roughly half a second of CPU per file), not manifest registration itself
  (50-90 ms). Precomputing registration would save little against that fixed cost; see
  the measurements in #2893. Lazy-loading `@happyvertical/ai` in core (a separate,
  isolation-preserving change) is the bigger lever for consumers with the ai package on
  their dependency graph.

## API

### Minimal-row contracts

Every package declaring models keeps this generated test in
`src/__tests__/minimal-row.generated.test.ts`:

```typescript
import { registerMinimalRowTests } from '@happyvertical/smrt-vitest/minimal-row';

await registerMinimalRowTests();
```

For ownership conditions that the model metadata cannot express, a package can
export a `minimalRowFixtures` map from `src/test-support/minimal-row-fixtures.ts`.
Use the tested model's qualified name as its key. The fixture receives the
database and a `probe` callback. It may enter a tenant context, create required
domain parents, and pass their identifiers to the callback. The probe uses
supplied IDs without creating replacement parents. Each fixture must call the
callback exactly once. Ordinary rows still run the create, get, list, and
optional-default assertions. For a model that declares a command write
contract, the probe checks that the direct create attempt returns the exact
refusal. Keep successful command writes covered by the owning service tests.

The shared test loads real models and collections from the active test manifest.
ObjectRegistry supplies the model list. Each model gets its own SQLite database
and a create/save/get/list round trip. Required parents are created first.
Optional inputs stay empty or at their defaults. Failures identify the model
and optional field when the error or a single-field probe can identify it.
Framework bases, abstract models, test fixtures and collection classes report
their skip reasons. Known findings stay in a shared shrinking ledger by model,
field, stable error excerpt and kind: optional-field, service-only or
needs-domain-value. Service-only tests assert the owning service's exact direct
write refusal; domain-value entries describe the value/context metadata cannot
supply. A changed error fails. A listed model that passes fails with an
instruction to remove its entry.

The same subpath exports `buildMinimalRow(modelName, { db })` for service seed
data. It returns required input only and saves required parents on `db`.
Required tenant fields are filled; optional tenant fields on the model under
test are omitted. Required parents inherit the same tenant, including optionally
scoped parents. Repeated named relationships reuse the same ancestor identity;
different roles retain different rows. The `TESTING_STANDARD.md` release gate
requires each touched package's services to run once against these minimal rows,
including the named owner of every service-only model.

This subpath imports Vitest and belongs in test code. The main package entry
does not import Vitest globals.

### Plugin

| Export | Description |
|--------|-------------|
| `smrtVitestPlugin(options?)` | Vite plugin -- generates manifest and loads cross-package classes |
| `setupSmrtManifests(options?)` | Imperative alternative for non-Vite setups (e.g., globalSetup files) |

### Test Database Utilities

| Export | Description |
|--------|-------------|
| `createIsolatedTestDbFromManifest(options?)` | Create DB from local + explicitly requested registered dependency manifest objects, with FK ordering and STI dedup (recommended) |
| `createIsolatedTestDb(options?)` | Create DB with raw DDL schema and transaction isolation |
| `createTestDb(prefix?)` | Create DB with cleanup function (no transaction isolation) |
| `getTestDbConfig(prefix?)` | Get DB config for current environment |
| `getInMemoryDbConfig()` | Get in-memory SQLite config |
| `getTestAdapter()` | Detect adapter: `'postgres'` or `'sqlite'` |
| `getAdapterDisplayName()` | Human-readable adapter name for test labels |
| `isPostgresAvailable()` | Check if `DATABASE_URL` is set |

DB adapter auto-detection: `DATABASE_URL` set -> PostgreSQL; otherwise -> SQLite temp files.

### Transaction Isolation Example

```typescript
import { createIsolatedTestDb } from '@happyvertical/smrt-vitest';

let db, cleanup;

beforeEach(async () => {
  ({ db, cleanup } = await createIsolatedTestDb({
    schema: `CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL)`
  }));
});

afterEach(async () => {
  await cleanup(); // Rolls back transaction
});

it('should insert and query', async () => {
  await db.insert('users', { id: '1', name: 'Alice' });
  const user = await db.get('users', { id: '1' });
  expect(user?.name).toBe('Alice');
});
```

### Types

`IsolatedTestDbOptions`, `IsolatedTestDbResult`, `ManifestTestDbOptions`, `TestDbAdapter`, `TestDbConfig`, `TransactionHandle`

## Dependencies

- `@happyvertical/smrt-core` -- manifest builder, object registry
- `@happyvertical/sql` -- database connections and transactions
- `vitest` (peer) -- Vite test framework

Workspace source fallbacks keep their TypeScript loader active until manifest
generation completes, including lazy implementation imports. The loader is
unregistered after the operation; published core entries remain the first choice.

## License

MIT
