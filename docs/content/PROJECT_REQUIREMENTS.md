# smrt Project Requirements

Every downstream smrt application and package consumer must meet these requirements so build-time OXC manifest scanning, runtime `ObjectRegistry` resolution, migrations, and isolated tests behave deterministically.

## Architectural Boundary: Scaffolding vs. Ongoing Project Definition

smrt separates initial project scaffolding from ongoing code-first definition and hosted no-code runtime mode (see [`CONTEXT.md`](https://github.com/happyvertical/smrt/blob/main/CONTEXT.md)):

1. **Cookbook (`*.cookbook.json`) — Initial Scaffolding Only**: Starter blueprints consumed by `@happyvertical/smrt-planner`, `smrt-kitchen`, and `smrt cookbook apply` to scaffold a new project.
2. **`smrt.config.ts` + TypeScript (`src/lib/objects/`, `src/lib/modules/<domain>/`) — Ongoing Project Definition**: Standard code-first smrt applications define runtime profiles, package mounts, route/surface exposure, and domain models in `smrt.config.ts` and TypeScript source. Ordinary apps do not use `smrt.cookbook.json` as an ongoing build authority.
   > **Transitional note (`#6623`)**: Until `#6623` removes the legacy fallback in `@happyvertical/smrt-core/vite`, `smrt()` still falls back to reading `smrt.cookbook.json` on build when `consumer.packages` is set and `smrt({ expose })` is omitted. Always pass an explicit `expose` array of exact dependency model qualified names in `smrt({ expose: ['@happyvertical/smrt-tenancy:Tenant'] })` (or `expose: []` when hosting no dependency routes; wildcards are rejected) before deleting an existing `smrt.cookbook.json`.
3. **`ApplicationDefinition` / `cookbookHost` — Explicit Opt-In Hosted Mode**: Mutable-schema and no-code application hosting (`cookbookHostVite`, `createCookbookApplication`, `_smrt_app_model_changes` revision journal) is an explicit opt-in mode, never the default for code-first apps.

## Toolchain & Package Manager

- **Node.js**: `>=26.0.0`
- **pnpm**: `>=11.13.1` (`11.13.0` is a broken upstream release)
- **Module format**: `"type": "module"` (ESM required)
- **Bundler & compiler**: Vite `^8.3.7` with `oxc.decorator` enabled, Vitest `^4.1.10`, TypeScript `~6.0.3`, Svelte `^5.57.0`, and SvelteKit `^3.4.1` (for UI applications)

## Required Files

### 1. `package.json`

External downstream applications must pin `@happyvertical/smrt-*` packages to lockstep semver ranges (`^0.81.x`, matching the coordinated smrt release train).

> **Important**: `workspace:*` and `catalog:` specifiers appear inside the `happyvertical/smrt` monorepo only. Never copy `workspace:*` or `catalog:` into a standalone downstream project's `package.json`.

```json
{
  "name": "@acme/my-smrt-app",
  "private": true,
  "type": "module",
  "engines": {
    "node": ">=26.0.0",
    "pnpm": ">=11.13.1"
  },
  "scripts": {
    "prepare": "svelte-kit sync",
    "dev": "vite dev",
    "build": "vite build",
    "db:migrate": "smrt db:migrate",
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "svelte-kit sync && tsc --noEmit && svelte-check --tsconfig ./tsconfig.json"
  },
  "dependencies": {
    "@happyvertical/smrt-config": "^0.81.0",
    "@happyvertical/smrt-core": "^0.81.0",
    "@happyvertical/smrt-tenancy": "^0.81.0"
  },
  "devDependencies": {
    "@happyvertical/smrt-cli": "^0.81.0",
    "@happyvertical/smrt-vitest": "^0.81.0",
    "@sveltejs/kit": "^3.4.1",
    "@sveltejs/vite-plugin-svelte": "^7.3.0",
    "@types/node": "^24.13.6",
    "svelte": "^5.57.1",
    "svelte-check": "^4.7.6",
    "typescript": "~6.0.3",
    "vite": "^8.3.7",
    "vitest": "^4.1.10"
  }
}
```

### 2. `vite.config.ts` (Vite 8 + `oxc.decorator`)

Vite 8 uses OXC rather than TypeScript's legacy `tsc` emit pipeline. Configure `oxc.decorator` alongside the smrt Vite preset (`smrt` from `@happyvertical/smrt-core/vite` for SvelteKit apps, or `smrtPlugin` from `@happyvertical/smrt-core/vite-plugin` for standalone Node/library projects):

```typescript
import { smrt } from '@happyvertical/smrt-core/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  oxc: {
    decorator: {
      legacy: true,
      emitDecoratorMetadata: true,
    },
  },
  plugins: [
    sveltekit(),
    smrt({
      include: ['src/lib/objects/**/*.ts', 'src/lib/modules/**/models/**/*.ts'],
      // Exact `<pkg>:<Class>` dependency models from `consumer.packages` to host
      // as generated SvelteKit REST routes (use `[]` when hosting only local
      // `src/lib/objects/` models; wildcards are not accepted, #6623).
      expose: ['@happyvertical/smrt-tenancy:Tenant'],
    }),
  ],
});
```

### 3. `vitest.config.ts` (REQUIRED)

Every smrt project must configure `smrtVitestPlugin()`, include both unit (`*.test.ts`) and integration (`*.spec.ts`) globs, and set matching `testTimeout` and `hookTimeout` values:

```typescript
import { smrtVitestPlugin } from '@happyvertical/smrt-vitest';
import { defineConfig } from 'vitest/config';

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

**Why**:
- `smrtVitestPlugin()` generates `.smrt/manifest.json` at startup and loads manifests from installed `@happyvertical/smrt-*` dependencies. Without it, tests fail with `"Cannot generate schema for unregistered class"` or `"No field metadata found"`.
- **`hookTimeout` must match `testTimeout`**: Vitest hooks (`beforeAll`, `beforeEach`, `afterAll`, `afterEach`) default to `10000` ms independently of `testTimeout`. Raising only `testTimeout` causes database or server setup hooks to time out at 10s and skip entire suites.
- **Do not add `maxWorkers` or `singleFork`**: `fileParallelism: false` already pins execution to one worker, and `singleFork` was removed in Vitest 4. Do not export `VITEST_MAX_WORKERS` globally, because Vitest applies it after `fileParallelism: false`.
- **Keep `isolate: true` (the default)**: Disabling isolation shares `globalThis` `ObjectRegistry` state across test files and makes execution order-dependent.

### 4. `tsconfig.json`

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "experimentalDecorators": true,
    "emitDecoratorMetadata": true,
    "skipLibCheck": true
  },
  "include": ["src/**/*.ts", "src/**/*.d.ts"]
}
```

- `"module": "ESNext"` (or `"NodeNext"`) and `"moduleResolution": "bundler"` (or `"NodeNext"`) are required for ESM exports resolution.
- `"experimentalDecorators": true` keeps `tsc --noEmit` aligned with Vite 8's `oxc.decorator.legacy: true` transform (`"composite": true` is only needed for multi-package TypeScript project references, not standalone apps).
- SvelteKit applications extend `./.svelte-kit/tsconfig.json` and run `svelte-kit sync && tsc --noEmit && svelte-check` for full `.svelte` type and a11y checking.

### 5. `smrt.config.ts` (Ongoing Project Configuration)

`smrt.config.ts` is the canonical ongoing configuration for runtime profiles, consumer package mounts, and CLI database connections:

```typescript
import { defineConfig } from '@happyvertical/smrt-config';

export default defineConfig({
  packages: {
    cli: {
      database: {
        type: 'sqlite',
        url: process.env.DATABASE_URL ?? './data/app.db',
      },
    },
  },
});
```

Note: When `packages.cli.database` is omitted, the CLI database environment loader (`resolveCliDatabaseConfig()`) automatically falls back to `DATABASE_URL` (and optional `DATABASE_TYPE`); an explicit `packages.cli.database` entry always wins.

## Canonical Downstream Project Structure

Organize local business capabilities under `src/lib/modules/<domain>/` and re-export scanned `@smrt()` models through `src/lib/objects/index.ts`:

```text
my-smrt-app/
├── package.json                   # Scoped name (@acme/my-smrt-app), Node >=26, pnpm >=11.13.1, ^0.81.x deps
├── smrt.config.ts                 # Ongoing project config: runtime profile, consumer packages, CLI DB
├── vite.config.ts                 # Vite 8 + oxc.decorator + smrt() preset
├── vitest.config.ts               # REQUIRED: smrtVitestPlugin() + matching testTimeout & hookTimeout
├── tsconfig.json
├── src/
│   ├── hooks.server.ts            # Mounts request-scoped smrt runtime
│   ├── lib/
│   │   ├── objects/
│   │   │   ├── index.ts           # Scanned barrel re-exporting all local & module @smrt() models/collections
│   │   │   └── overrides/         # Same-name app subclasses (e.g. AppCustomer exported as Customer)
│   │   ├── modules/
│   │   │   └── <domain>/
│   │   │       ├── models/        # @smrt() models + collections (explicit api/mcp/cli, @TenantScoped)
│   │   │       ├── services/      # Pure domain services (NO $app/* or $env/* imports)
│   │   │       ├── recipes.ts     # Optional SmrtRecipe declarations
│   │   │       ├── svelte/        # Domain UI consuming @happyvertical/smrt-ui tokens & primitives
│   │   │       ├── __tests__/     # Unit (*.test.ts) & integration (*.spec.ts) with createIsolatedTestDb()
│   │   │       └── index.ts       # Single public module barrel (clean future upstream extraction root)
│   │   └── server/
│   │       └── smrt.ts            # Runtime composition (never cache tenant/request collections globally)
│   └── routes/                    # Thin SvelteKit routes delegating to module services
└── .smrt/                         # Generated manifests, types, register.js (gitignored; never hand-edit)
```

Keeping `src/lib/modules/<domain>/models/` and `services/` free of `$app/*` and `$env/*` imports and using `@crossPackageRef('@happyvertical/smrt-pkg:Class')` across package boundaries allows a module that later proves reuse across 2+ production apps to graduate upstream cleanly without rewriting domain logic.

## Migrations & Runtime Schema Verification

smrt runtime initialization verifies table existence and the build migration fingerprint — **it never auto-creates application schema at runtime**. Always apply schema changes explicitly before booting the app:

```bash
pnpm build
pnpm smrt db:migrate
pnpm smrt doctor --db
```

## Checklist

- [ ] Node `>=26.0.0` and pnpm `>=11.13.1` with `"type": "module"` in `package.json`
- [ ] All `@happyvertical/smrt-*` dependencies use lockstep semver (`^0.81.x`), never `workspace:*`
- [ ] `vite.config.ts` sets `oxc.decorator` (`legacy: true`, `emitDecoratorMetadata: true`)
- [ ] `vitest.config.ts` uses `smrtVitestPlugin()` with `['src/**/*.test.ts', 'src/**/*.spec.ts']` and matching `testTimeout` / `hookTimeout`
- [ ] `smrt.config.ts` defines ongoing project config (`*.cookbook.json` reserved for initial scaffolding or explicit `cookbookHost` mode)
- [ ] Local features live in `src/lib/modules/<domain>/` and re-export models via `src/lib/objects/index.ts`
- [ ] `.smrt/` is listed in `.gitignore`
- [ ] `pnpm smrt db:migrate` runs in local setup and deployment pipelines

## Common Issues

### `"No field metadata found"` or `"Unregistered class"` Error

**Cause**: `smrtVitestPlugin()` is missing from `vitest.config.ts`, the class is missing `@smrt()`, or it is not reachable from the scanned `include` globs (`src/lib/objects/index.ts`).

**Fix**: Ensure `vitest.config.ts` registers `smrtVitestPlugin()`, decorate persisted models with `@smrt()`, re-export module models from `src/lib/objects/index.ts`, and restart Vitest after adding new classes or fields in watch mode.

### Database Isolation in Tests

Use `createIsolatedTestDb()` from `@happyvertical/smrt-vitest` and always call its `cleanup()` handle in `afterEach`:

```typescript
import { createIsolatedTestDb } from '@happyvertical/smrt-vitest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

describe('Order module', () => {
  let cleanup: (() => Promise<void>) | undefined;

  beforeEach(async () => {
    const isolated = await createIsolatedTestDb();
    cleanup = isolated.cleanup;
    // Initialize collections with { persistence: { type: 'sql', db: isolated.db } }
  });

  afterEach(async () => {
    await cleanup?.();
    cleanup = undefined;
  });

  it('persists records cleanly', async () => {
    expect(cleanup).toBeDefined();
  });
});
```

## Related Documentation

- [Monorepo Package & Graduation Standards](./standards.md)
- [Production Readiness & Coverage Tiers](./PRODUCTION_READINESS.md)
- [Testing Standard](https://github.com/happyvertical/smrt/blob/main/TESTING_STANDARD.md)
- [Core Framework Guide](https://github.com/happyvertical/smrt/blob/main/packages/core/AGENTS.md)
- [Vitest Plugin Guide](https://github.com/happyvertical/smrt/blob/main/packages/vitest/AGENTS.md)
