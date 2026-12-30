# SMRT Testing Standard

This document outlines testing standards and best practices for the SMRT framework.

## Philosophy

- **Use real resources over mocks**: Prefer in-memory databases and temp files over mock objects
- **Tests as documentation**: Tests should read like documentation and demonstrate usage patterns
- **BDD/TDD for bug fixes**: Write failing tests before fixing bugs
- **README parity**: All README code examples must have corresponding tests

## Release Gate For Touched Packages

The root `pnpm test` command limits Turbo to four concurrent package suites.
Each package keeps its own Vitest worker settings; this cap prevents unrelated
packages from exhausting CPU while short setup hooks run.

When a feature or refactor touches a package, the testing bar applies to the
entire touched package, not just the new tests added for the change.

- **Full touched-package suite must pass**: targeted regression tests are required, but they do not replace the package's full `vitest` suite
- **Fix or remove stale tests as part of the work**: if older tests drift from current behavior, bring them up to date before calling the package release-ready
- **Skipped tests must be intentional**: only skip for explicit environment gates or intentionally expensive cases, and keep the reason obvious in the test source
- **Generated surfaces need tests**: if SMRT-generated REST/CLI/MCP behavior changes, add or update tests that exercise the generated contract
- **Every model gets a minimal-row test**: each package declaring models keeps `src/__tests__/minimal-row.generated.test.ts`. It calls `registerMinimalRowTests()` from `@happyvertical/smrt-vitest/minimal-row` with top-level `await`. The registry supplies the model list. The shared test creates, saves, gets and lists each model on isolated SQLite with only required input. Optional fields must stay empty or at their defaults. Do not add per-model test code or skip a failing model. Known findings name the model, specific field, kind, stable error excerpt and reason in the shared expected-failures ledger. Service-only entries use kind `service-only` and field `(service-only write)`; `needs-domain-value` entries describe the value/context registry metadata cannot express. Report these separately from optional-field defects. A listed model that passes fails the gate until its entry is removed.
- **Every service must handle minimal rows**: when a package is touched, run each of its services at least once against minimal-row seed data from `buildMinimalRow()`. Cover the service's supported operation and assert its result or documented refusal. Keep optional inputs empty/default. Every service-only model in the ledger is covered by its named owning service/command running once against a minimal row and asserting its supported write/result or documented refusal. This per-service evidence is part of the touched-package release gate; the generated model test does not replace it.
- **Coverage must be wired in**: every actively developed package should enable Vitest coverage reporting in `vitest.config.ts`
- **Browser harnesses must be exercised**: if a touched package ships a maintained demo app, dev server, or reference-app harness with Playwright coverage, the touched-package release gate includes the Playwright suite too

## Commercial UI suites

Commerce, Assets and Expenses keep their model suites in `test`, followed by
`test:ui` for the maintained Svelte contracts. Commerce runs parties, quotes,
invoices, pricing and purchasing SSR configs sequentially. Assets runs attachment
contracts; Expenses runs its UI config. Turbo includes the isolated config files
and `test-support/` fixtures in its test cache inputs.

Run each touched package's `test:e2e` separately for the maintained native and
hydrated browser suites. Commerce sequences all five surfaces; individual
`test:e2e:parties`, `:quotes`, `:invoices`, `:pricing` and `:purchasing` commands are
available for focused work. Pricing and purchasing reuse the quote browser host,
so their scripts enter the repository root before loading the extension.

Use the Node and pnpm versions in the root `package.json` and install/build the
workspace first. Set a short, writable scratch directory outside `/tmp` before
running any install, build or test command:

```bash
mkdir -p "$HOME/Work/tmp/smrt-ui"
export TMPDIR="$HOME/Work/tmp/smrt-ui"
export TMP="$TMPDIR" TEMP="$TMPDIR" CI_TEST_TMPDIR="$TMPDIR"
pnpm --filter @happyvertical/smrt-commerce test
pnpm --filter @happyvertical/smrt-commerce test:e2e
pnpm --filter @happyvertical/smrt-assets test
pnpm --filter @happyvertical/smrt-assets test:e2e
pnpm --filter @happyvertical/smrt-expenses test
pnpm --filter @happyvertical/smrt-expenses test:e2e
```

Keep `TMPDIR` short enough for Chromium's UNIX socket path limit. On hosts with a
supported system Chromium, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to its absolute
path (for example `/run/current-system/sw/bin/chromium` on NixOS); otherwise install
the browser using `pnpm exec playwright install chromium`. `CI_TEST_TMPDIR` directs
supported test artifacts; the quote host also accepts `QUOTE_EVIDENCE_DIR`.
Run the package browser commands sequentially to avoid shared fixture ports and
artifact directories. These mock submission fixtures establish UI/native-form
behavior, not application authorization or financial transaction correctness.

### Resource cleanup acceptance

Use `pnpm test:resource-cleanup -- <command>` as an audit and release-acceptance
command once the relevant suite is expected to leave no resources. It creates a
fresh `smrt-run-*` child directory and passes it as `TMPDIR`, `TMP`, `TEMP`, and
`CI_TEST_TMPDIR` through its owned `tmp` fixture directory. It gives
`NODE_COMPILE_CACHE` a separate owned cache directory. Jiti's enabled default writes
to the exact `tmp/jiti` directory and tsx has no cache-directory setting, so the
guard pre-creates and manages only those exact paths plus `tmp/tsx-<uid>`. It reports
every other remaining fixture file, including hidden paths and similarly named
`jiti-*` or `tsx-*` directories, before deleting all owned directories. Compiler
cache output is managed by ownership, not exempted by a prefix or name.
Before inspection and cleanup it terminates any surviving members of its owned
POSIX process group, including workers left after a normal runner exit, and
escalates to SIGKILL after a short grace period. A surviving group makes the
resource-acceptance command fail after it is stopped. A SIGKILL of the guard
itself cannot run cleanup; inspect the fresh prefixed directory after a machine
or CI-worker crash.

```bash
pnpm test:resource-cleanup -- pnpm --filter @happyvertical/smrt-commerce test
```

## Testing Pyramid For SMRT Packages

Every actively developed SMRT package should aim for a balanced test pyramid.
The exact mix varies by package, but releases should not rely on a single test
layer.

### 1. Unit Tests

Use unit tests for pure logic and narrow contracts:

- Serializers and JSON helpers
- Policy and governance resolution
- Versioning and state transforms
- Utility helpers and derived values
- Error handling for small isolated functions

### 2. Component Tests

Use component tests when a package exports user-facing UI components.
Component tests should run in a lightweight DOM environment such as `jsdom` or
`happy-dom`, and should exercise the real component rather than a mock.

Component tests are the right place to verify:

- Rendering from public props
- User interactions, events, and callback contracts
- Slots and conditional UI states
- Accessibility-critical states and labels
- Editor/admin workflows that can be proven without full browser automation

If a touched package exports Svelte components, the release is not complete
until the touched public UI surface has meaningful component coverage.

### 3. Integration Tests

Use integration tests for real runtime seams and package wiring:

- Generated REST/CLI/MCP contracts
- SvelteKit load/action/SSR boundaries
- Persistence with real in-memory or temp-file resources
- Cross-package wiring and registration
- End-to-end object workflows inside a package boundary

Integration tests should prefer real resources over mocks unless the dependency
is external, expensive, or nondeterministic.

### 4. End-to-End Tests

Use browser or reference-app e2e tests sparingly for a small number of
critical workflows:

- Authoring and publish flows
- Authentication or permission-sensitive user journeys
- Cross-page editorial workflows
- Regression-prone consuming-app behavior

E2E tests are strongly recommended when a maintained reference app or demo app
exists, but they are not a substitute for unit, component, and integration
coverage in the package itself.

When browser e2e tests exist in SMRT, prefer Playwright and keep the setup
package-local and deterministic:

- Run against the real package dev server or reference-app harness
- Use isolated databases, temp files, or reset scripts so runs are repeatable
- Capture screenshots or video on failure for debugging
- Cover only the highest-value user journeys, not every component permutation
- Treat browser e2e as a release gate for that package once the harness exists

### Test Naming Conventions

- **Unit and component tests**: `*.test.ts` (under `src/__tests__/`)
- **Integration tests**: `*.spec.ts` (under `src/__tests__/`)
- **Vitest `include` requirement**: Package and consumer `vitest.config.ts` files MUST include **both** `'src/**/*.test.ts'` and `'src/**/*.spec.ts'` (or `'src/**/*.{test,spec}.ts'`, excluding spawned child-runner fixtures and `*.integration.test.ts` process-level suites) so in-process integration specs are never silently skipped during `vitest run` (all packages currently shipping `src/**/*.spec.ts` suites execute them; automated `check-standards.mjs` enforcement across remaining `.test.ts`-only configs is tracked as Progressive ratchet `#6633`)
- **Process-level integration tests**: `*.integration.test.ts`. Use this suffix
  for a test that boots a real worker, server or dev server, runs a real
  `pnpm install` or build, or replays a whole pipeline, and so takes seconds
  rather than milliseconds (#6348). The package's default `vitest.config.ts`
  excludes the suffix, so `test`/`test:unit` stays unit-only; a
  `vitest.integration.config.ts` includes only the suffix, behind a
  `test:integration` script (core: `test:integration:boot`, because
  `test:integration` there is the cross-package registry suite) that CI runs as
  its own job or shard unit. A package's `pnpm test` therefore no longer runs
  them (app-shell's aggregate still does); run `pnpm test:integration` locally
  when touching what they cover. In-process tests that are merely slow stay unit
  tests and get sped up in place (fake timers, shared setup).
- **Browser e2e tests**: Playwright suites under `e2e/**/*.spec.ts` or `*.e2e.ts`
- **Example tests**: `*.examples.test.ts`
- **Optional or expensive tests**: `*.optional.test.ts`

For module-level singleton caches, use `vi.resetModules()` followed by a dynamic
import so each test obtains fresh module state.

## Running Tests

### ⚠️ CRITICAL: Use the Vitest Plugin

**The vitest plugin is required for all SMRT projects.** It automatically generates manifests at startup.

```bash
# ✅ CORRECT - vitest plugin auto-generates manifest
npx vitest
npx vitest run
npm test

# ⚠️ DEPRECATED - still works but not needed
smrt test
```

**Your vitest.config.ts MUST include the plugin:**

```typescript
// vitest.config.ts
import { defineConfig } from 'vitest/config';
import { smrtVitestPlugin } from '@happyvertical/smrt-vitest';

export default defineConfig({
  plugins: [smrtVitestPlugin()],
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.spec.ts'],
    testTimeout: 30000,
    hookTimeout: 30000,
    fileParallelism: false,
    pool: 'forks',
  },
});
```

Without the plugin, tests fail with errors like:
```
Cannot generate schema for unregistered class 'Council'.
No field metadata found for 'Document'.
```

**Note on watch mode**: The manifest is generated once at vitest startup. If you add new classes or fields while vitest is running in watch mode, restart vitest to pick up the changes.

### ⚠️ Never raise `testTimeout` without raising `hookTimeout`

`testTimeout` and `hookTimeout` are independent. Raising only `testTimeout`
leaves every `beforeAll`/`beforeEach`/`afterAll`/`afterEach` on vitest's **10s
default**, so a slow hook fails the whole file while the test bodies report as
*skipped* — a failure mode that looks nothing like a timeout in the test you
were budgeting for.

```typescript
test: {
  testTimeout: 30000,
  hookTimeout: 30000, // match testTimeout; hooks do not inherit it
}
```

This has bitten the repo repeatedly: smrt-svelte's teardown hook (#1426), and
`mcp-conformance-fixture`, whose `beforeAll` generates a server and spawns two
`tsx` children — it measured 10,022ms against the 10,000ms default and ejected
a PR from the merge queue (#2238). Packages run in shared CI shards, so a hook
that overruns takes unrelated PRs down with it.

Budget by **where the work happens**, not by where the assertions are: if setup
does the expensive work (spawning processes, generating code, building
bundles), `hookTimeout` is the limit that matters.

### Watch Mode

```bash
npm run test:watch
# or
npx vitest --watch
```

### Individual Test Files

```bash
# With the plugin, just run the specific test directly
npx vitest run src/specific-test.test.ts
```

### Browser E2E Suites

If a package maintains a browser harness, expose it with package scripts and
run it from the package root:

```bash
pnpm run test:e2e
pnpm run test:e2e:headed
```

Recommended conventions for browser suites:

- Keep Playwright config in `playwright.config.ts` at the package root
- Put browser specs in `e2e/`
- Start the real dev server from Playwright `webServer`
- Point the server at an isolated database or temp state
- Fail the release gate if the maintained browser suite is red

## Test File Structure

### Standard Test Template

```typescript
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createIsolatedTestDb } from '@happyvertical/smrt-vitest';
import { MyObject, MyCollection } from './my-object.js';

describe('MyObject', () => {
  let collection: MyCollection;
  let cleanup: (() => Promise<void>) | undefined;

  beforeEach(async () => {
    // Creates an isolated temporary SQLite database by default.
    const isolated = await createIsolatedTestDb();
    const { db } = isolated;
    cleanup = isolated.cleanup;
    collection = await MyCollection.create({
      persistence: { type: 'sql', db }
    });
  });

  afterEach(async () => {
    await cleanup?.();
    cleanup = undefined;
  });

  describe('basic CRUD operations', () => {
    it('should create and save object', async () => {
      const obj = await collection.create({
        name: 'Test',
        value: 42
      });
      await obj.save();

      const loaded = await collection.get({ id: obj.id });
      expect(loaded?.name).toBe('Test');
      expect(loaded?.value).toBe(42);
    });

    it('should update object', async () => {
      const obj = await collection.create({ name: 'Initial' });
      await obj.save();

      obj.name = 'Updated';
      await obj.save();

      const loaded = await collection.get({ id: obj.id });
      expect(loaded?.name).toBe('Updated');
    });

    it('should delete object', async () => {
      const obj = await collection.create({ name: 'Delete Me' });
      await obj.save();

      await obj.delete();

      const loaded = await collection.get({ id: obj.id });
      expect(loaded).toBeUndefined();
    });
  });

  describe('querying', () => {
    it('should filter by field', async () => {
      await collection.create({ name: 'Active', status: 'active' }).then(o => o.save());
      await collection.create({ name: 'Inactive', status: 'inactive' }).then(o => o.save());

      const active = await collection.list({ where: { status: 'active' } });
      expect(active).toHaveLength(1);
      expect(active[0].name).toBe('Active');
    });

    it('should support comparison operators', async () => {
      await collection.create({ price: 50 }).then(o => o.save());
      await collection.create({ price: 150 }).then(o => o.save());
      await collection.create({ price: 250 }).then(o => o.save());

      const expensive = await collection.list({ where: { 'price >': 100 } });
      expect(expensive).toHaveLength(2);
    });

    it('should support IN operator', async () => {
      await collection.create({ category: 'A' }).then(o => o.save());
      await collection.create({ category: 'B' }).then(o => o.save());
      await collection.create({ category: 'C' }).then(o => o.save());

      const selected = await collection.list({
        where: { category: ['A', 'B'] }
      });
      expect(selected).toHaveLength(2);
    });
  });
});
```

## Isolated Test Databases

### Using `createIsolatedTestDb()`

The `@happyvertical/smrt-vitest` package provides `createIsolatedTestDb()` for an
isolated temporary SQLite database by default, or a PostgreSQL database when the
test environment selects PostgreSQL:

```typescript
import { createIsolatedTestDb } from '@happyvertical/smrt-vitest';

let cleanup: (() => Promise<void>) | undefined;

beforeEach(async () => {
  const isolated = await createIsolatedTestDb();
  const { db } = isolated;
  cleanup = isolated.cleanup;
  collection = await MyCollection.create({
    persistence: { type: 'sql', db }
  });
});

afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});
```

**Benefits**:
- **Isolation**: Each test suite gets its own database
- **Speed**: Temporary SQLite is fast for local tests
- **Cleanup**: The helper returns a cleanup handle. Call it from `afterEach` or
  `afterAll`; creating an isolated database does not arrange automatic teardown.
- **No mocking**: Use real database operations

### Alternative: Temp Files

For testing file operations or when you need a file-based database:

```typescript
import { describe, it, beforeEach, afterEach } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { getDatabase } from '@happyvertical/sql';

describe('File-based tests', () => {
  let tempDir: string;
  let database: Awaited<ReturnType<typeof getDatabase>>;

  beforeEach(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'smrt-test-'));
    database = await getDatabase({
      type: 'sqlite',
      url: join(tempDir, 'test.db'),
    });
  });

  afterEach(async () => {
    await database.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('should work with temp files', async () => {
    const collection = await MyCollection.create({
      persistence: { type: 'sql', db: database }
    });
    // Test operations...
  });
});
```

## Testing Relationships

### Foreign Keys

```typescript
describe('relationships', () => {
  let authorCollection: AuthorCollection;
  let bookCollection: BookCollection;
  let cleanup: (() => Promise<void>) | undefined;

  beforeEach(async () => {
    const isolated = await createIsolatedTestDb();
    const { db } = isolated;
    cleanup = isolated.cleanup;
    authorCollection = await AuthorCollection.create({
      persistence: { type: 'sql', db }
    });
    bookCollection = await BookCollection.create({
      persistence: { type: 'sql', db }
    });
  });

  afterEach(async () => {
    await cleanup?.();
    cleanup = undefined;
  });

  it('should load related objects', async () => {
    const author = await authorCollection.create({ name: 'Author' });
    await author.save();

    const book = await bookCollection.create({
      title: 'Book',
      authorId: author.id
    });
    await book.save();

    await book.loadRelated('authorId');
    const loadedAuthor = book.getRelated('authorId');
    expect(loadedAuthor?.name).toBe('Author');
  });

  it('should support eager loading', async () => {
    const author = await authorCollection.create({ name: 'Author' });
    await author.save();

    await bookCollection.create({ title: 'Book 1', authorId: author.id }).then(b => b.save());
    await bookCollection.create({ title: 'Book 2', authorId: author.id }).then(b => b.save());

    const books = await bookCollection.list({
      include: ['authorId']
    });

    expect(books).toHaveLength(2);
    for (const book of books) {
      const author = book.getRelated('authorId');
      expect(author).toBeDefined();
      expect(author?.name).toBe('Author');
    }
  });
});
```

## Testing STI (Single Table Inheritance)

```typescript
describe('STI polymorphism', () => {
  let eventCollection: EventCollection;
  let cleanup: (() => Promise<void>) | undefined;

  beforeEach(async () => {
    const isolated = await createIsolatedTestDb();
    const { db } = isolated;
    cleanup = isolated.cleanup;
    eventCollection = await EventCollection.create({
      persistence: { type: 'sql', db }
    });
  });

  afterEach(async () => {
    await cleanup?.();
    cleanup = undefined;
  });

  it('should save and load correct subclass', async () => {
    const meeting = await eventCollection.create({
      _meta_type: '@my-package:Meeting',
      title: 'Team Standup',
      location: 'Room A'
    });
    await meeting.save();

    const loaded = await eventCollection.get({ id: meeting.id });
    expect(loaded).toBeInstanceOf(Meeting);
    expect(loaded?.title).toBe('Team Standup');
    expect(loaded?.location).toBe('Room A');
  });

  it('should filter by _meta_type', async () => {
    await eventCollection.create({
      _meta_type: '@my-package:Meeting',
      title: 'Meeting 1'
    }).then(e => e.save());

    await eventCollection.create({
      _meta_type: '@my-package:Conference',
      title: 'Conference 1'
    }).then(e => e.save());

    const meetings = await eventCollection.list({
      where: { _meta_type: '@my-package:Meeting' }
    });

    expect(meetings).toHaveLength(1);
    expect(meetings[0]).toBeInstanceOf(Meeting);
  });
});
```

## Testing AI-Powered Methods

When testing AI-powered methods (`is()`, `do()`), use test mode to avoid API calls:

```typescript
describe('AI operations', () => {
  it('should validate with is()', async () => {
    const doc = await collection.create({
      title: 'Test Doc',
      content: 'This is a test document with enough words to be quality content.'
    });

    // In tests, you may want to mock AI responses
    // Or use a test AI provider that returns deterministic results
    const isQuality = await doc.is('This document is high quality');
    expect(typeof isQuality).toBe('boolean');
  });

  it('should transform with do()', async () => {
    const doc = await collection.create({
      title: 'Test',
      content: 'Test content'
    });

    const summary = await doc.do('Create a summary');
    expect(typeof summary).toBe('string');
  });
});
```

**Note**: Consider adding a test mode flag or mock AI provider to avoid making real API calls during tests.

## Testing Error Conditions

```typescript
describe('error handling', () => {
  it('should throw on invalid data', async () => {
    await expect(async () => {
      await collection.create({ invalid: 'field' });
    }).rejects.toThrow();
  });

  it('should validate required fields', async () => {
    await expect(async () => {
      const obj = await collection.create({});
      await obj.save();
    }).rejects.toThrow();
  });

  it('should handle duplicate IDs', async () => {
    const obj1 = await collection.create({ id: 'duplicate' });
    await obj1.save();

    await expect(async () => {
      const obj2 = await collection.create({ id: 'duplicate' });
      await obj2.save();
    }).rejects.toThrow();
  });
});
```

## Testing Code Generation

### Testing CLI Commands

`@happyvertical/smrt-core/generators/cli` (the in-process `CLIGenerator`
this example used to exercise) was retired as unused public API (#2664).
CLI command coverage now lives against the live local transport,
`packages/cli/src/cli-generator.ts`'s `CLIGenerator` — see that package's
own test suite for the current pattern.

### Testing API Generation

```typescript
import { describe, it, expect } from 'vitest';
import { createIsolatedTestDb } from '@happyvertical/smrt-vitest';
import { APIGenerator } from '@happyvertical/smrt-core/generators/rest';
import { MyObject, MyCollection } from './my-object.js';

describe('API generation', () => {
  it('should require authentication for a non-public object', async () => {
    const isolated = await createIsolatedTestDb();
    const { db } = isolated;
    try {
      const collection = await MyCollection.create({
        persistence: { type: 'sql', db },
      });

      const generator = new APIGenerator({ basePath: '/api/v1' });
      generator.registerCollection('my-objects', collection);
      const handler = generator.generateHandler();

      // No authMiddleware is configured and MyObject isn't marked
      // `api: { public }`, so generated routes fail closed (#1540) instead
      // of serving open.
      const response = await handler(
        new Request('http://localhost/api/v1/my-objects'),
      );
      expect(response.status).toBe(401);
    } finally {
      await isolated.cleanup();
    }
  });
});
```

## BDD/TDD for Bug Fixes

When fixing a bug, follow Test-Driven Development:

1. **Write a failing test** that reproduces the bug
2. **Run the test** to confirm it fails
3. **Fix the bug** in the implementation
4. **Run the test** to confirm it passes
5. **Refactor** if needed, keeping tests passing

**Example**:

```typescript
describe('Bug #123: WHERE clause with null', () => {
  it('should handle null equality checks', async () => {
    // Reproduce the bug with a test
    await collection.create({ name: 'Active', deleted_at: null }).then(o => o.save());
    await collection.create({ name: 'Deleted', deleted_at: new Date() }).then(o => o.save());

    const active = await collection.list({
      where: { deleted_at: null }
    });

    expect(active).toHaveLength(1);
    expect(active[0].name).toBe('Active');
  });
});
```

## README Example Parity

**Every code example in a README must have a corresponding test.**

This ensures:
- Examples are always accurate
- Breaking changes are caught
- Documentation stays in sync with code

**Template**:

```typescript
describe('README examples', () => {
  it('should match Quick Start example', async () => {
    // Copy-paste README example here and add assertions
    const collection = await MyCollection.create({
      persistence: { type: 'sql', url: ':memory:' }
    });

    const obj = await collection.create({ name: 'Test' });
    await obj.save();

    expect(obj.name).toBe('Test');
    expect(obj.id).toBeDefined();
  });
});
```

## Coverage Requirements

- **Coverage is required for active packages**: package `vitest.config.ts` files should enable coverage reporting so feature work can produce a report without extra setup
- **Ratified per-tier line-coverage floors (`pnpm check:coverage`)**: `scripts/coverage-policy.json` (validated by `scripts/check-coverage-policy.mjs` and enforced on touched packages by `scripts/check-coverage.mjs`, mirrored in [`docs/content/PRODUCTION_READINESS.md`](./docs/content/PRODUCTION_READINESS.md)) defines the hard per-tier line-coverage floors:
  - **T1 Foundation (`80%` lines)**: `core`, `cli`, `config`, `scanner`, `tenancy`, `vitest`
  - **T2 Mature domain (`70%` lines)**: shared multi-consumer domain packages, plus any new package handling money, authentication, or tenancy
  - **T3 Light domain & adapters (`50%` lines)**: admission floor for new domain and adapter packages
  - Zero-runtime packages (`status: "waived"`, e.g. `types`), native/non-Vitest verification lanes (`status: "alternate"`), explicit measurement carve-outs (`status: "exempt"`), pending uplifts (`status: "pending"`), and temporary `interimFloor` ratchets are governed exclusively by `scripts/coverage-policy.json`
- **Critical paths**: target near-100% coverage for core ORM invariants, tenant boundaries, and financial mutations
- **Error paths**: Test both success and failure cases
- **Edge cases**: Empty inputs, null values, boundary conditions
- **Document exclusions**: exclude generated files or non-product test harnesses deliberately, not by accident

## Running Coverage Reports

```bash
npm run test:coverage

# Or run coverage for a specific touched package
pnpm --filter @happyvertical/smrt-<package> exec vitest run --coverage

# Run the per-tier coverage gate across touched packages (or --packages a,b)
pnpm check:coverage
```

## Additional Resources

- [Vitest Documentation](https://vitest.dev/)
- [Repository Validation & Invariants](./AGENTS.md#validation)
- [Production Readiness & Coverage Tiers](./docs/content/PRODUCTION_READINESS.md)
- [packages/core/AGENTS.md](./packages/core/AGENTS.md) - Framework internals
- [WORKFLOW.md](./WORKFLOW.md) - Development workflows
