# smrt Monorepo Package Standards

See the [MCP Apps integration standard](architecture/mcp-apps-integration.md) for portable embedded UI, optional OpenAI extensions, ownership and staged release gates.

This document defines the standards every package in `packages/*` must follow. It exists to:

- Make every package look the same so contributors can move between packages without surprise
- Catch drift early via a checkable list rather than ad-hoc review
- Provide a single canonical reference the audit epic and per-package issues link to

The standard is prescriptive. Where a package needs to deviate, it must document why in its own `AGENTS.md`.

The companion document [`PROJECT_REQUIREMENTS.md`](./PROJECT_REQUIREMENTS.md) defines requirements for smrt *consumer* projects. This document defines requirements for *packages inside this monorepo*, upstream graduation criteria, and shared cross-boundary contracts.

## Table of contents

1. [Repository layout](#1-repository-layout)
2. [package.json](#2-packagejson)
3. [Build configuration](#3-build-configuration)
4. [TypeScript configuration](#4-typescript-configuration)
5. [Testing](#5-testing)
6. [Documentation](#6-documentation)
7. [Code conventions](#7-code-conventions)
8. [UI packaging (Svelte)](#8-ui-packaging-svelte)
9. [Triple-consumption packages](#9-triple-consumption-packages)
10. [Templates](#10-templates)
11. [Forbidden artifacts](#11-forbidden-artifacts)
    - [New-surface ledger](#new-surface-ledger)
12. [Upstream package graduation standard](#12-upstream-package-graduation-standard)
13. [Downstream application module organization & extraction](#13-downstream-application-module-organization--extraction)
14. [Monorepo (A), downstream (B), and shared (C) contracts](#14-monorepo-a-downstream-b-and-shared-c-contracts)
15. [Appendix A: monorepo baseline snapshot](#appendix-a-monorepo-baseline-snapshot)
16. [Appendix B: rationale for changes](#appendix-b-rationale-for-changes)

---

## 1. Repository layout

### Required files

```
packages/<name>/
├── src/
│   ├── index.ts              # public API root
│   └── __tests__/            # unit + integration tests
├── package.json
├── tsconfig.json
├── vite.config.ts            # uses createPackageConfig(name, opts?)
├── vitest.config.ts          # uses smrtVitestPlugin()
├── README.md
├── AGENTS.md                 # canonical package expert guidance
├── CLAUDE.md                 # one-line Claude Code shim: @AGENTS.md
└── CHANGELOG.md              # changesets-managed
```

### Conditional files

| File | When required |
|---|---|
| `src/__smrt-register__.ts` | Package defines `@smrt()` classes (issue #1132 self-registration pattern) |
| `src/svelte/` and `ambient.d.ts` and `tsconfig.svelte.json` | Package ships Svelte UI components |
| `src/manifest/` | Package participates in build-time manifest generation |
| `tsconfig.build.json` | declaration emission needs different inclusions than `tsc --noEmit` |
| `tsconfig.typecheck.json` | Workspace TypeScript checks need a source-based program |
| `tsconfig.svelte-typecheck.json` | Svelte checks need their own source-based program alongside the packaging config |
| `bin/` | Package exposes a CLI binary |
| `e2e/` and `playwright.config.ts` | Package has Playwright end-to-end tests |

### Non-TypeScript packages

`packages/smrt-mobile` (Kotlin Multiplatform), `packages/smrt-android`
(Android/Compose), `packages/smrt-ios` (SwiftUI/XcodeGen), and
`packages/smrt-ios-cloud-session` (SwiftPM) are the monorepo's private native
non-TypeScript packages (ADR 0001). They keep the workspace wrapper surface
(`package.json`, `AGENTS.md`, `CLAUDE.md` shim, `README.md`) but are exempt —
via the `NON_TYPESCRIPT_PACKAGES` set in `scripts/check-standards.mjs` — from
the TypeScript-specific requirements: no `vitest.config.ts` and no vitest
`test`/`test:watch` scripts (their tests are Gradle/kotlin.test and Swift
XCTest, run by the `.github/workflows/mobile.yml` lane), no `typecheck` script
(the Kotlin/Swift compilers typecheck), and no `dist` in `files` (nothing
publishes to npm: `private: true`, Maven/SPM publishing deferred per the ADR
0001 Phase 0 decision record; because they are `private: true`, they are
excluded from `.changeset/config.json`'s npm fixed release group as enforced by
`scripts/check-standards.mjs`). Their always-on structural gates are
`validate:shell` / `validate:android` / `validate:ios`, wired as each package's
`build` script.

`packages/smrt-android-host` and `packages/smrt-capacitor-session` are also in
`NON_TYPESCRIPT_PACKAGES`: they publish native/ESM host tooling (`private: false`,
coordinated in `.changeset/config.json`) while their Kotlin/Java builds run in
`mobile.yml` and `validate-plugin.mjs`.

### Forbidden at any package root or src

See [§11](#11-forbidden-artifacts) for the full list.

---

## 2. package.json

### Skeleton

```json
{
  "name": "@happyvertical/smrt-<name>",
  "version": "0.X.Y",
  "type": "module",
  "description": "<one sentence>",
  "author": "HappyVertical",
  "license": "MIT",
  "repository": {
    "type": "git",
    "url": "https://github.com/happyvertical/smrt.git",
    "directory": "packages/<name>"
  },
  "files": ["dist", "AGENTS.md", "CLAUDE.md"],
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.js"
    }
  },
  "scripts": {
    "build": "vite build",
    "build:watch": "vite build --watch",
    "dev": "vite build --watch",
    "clean": "rm -rf dist .turbo",
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "tsc --noEmit -p tsconfig.typecheck.json",
    "prepack": "node ../../scripts/prepack-package.js",
    "verify:pack": "node ../../scripts/verify-pack.js"
  },
  "dependencies": {
    "@happyvertical/smrt-core": "workspace:*",
    "@happyvertical/ai": "catalog:"
  },
  "publishConfig": {
    "registry": "https://registry.npmjs.org",
    "access": "public"
  }
}
```

### Rules

- `type: "module"` — always
- `author: "HappyVertical"` — uniform; replace `"HAVE Team"`, `"Will Griffin <willgriffin@gmail.com>"`, and missing fields
- `repository.directory` — required
- `files` — `["dist", "AGENTS.md", "CLAUDE.md"]`. Add `"bin"` if package has a CLI. Do not add `README.md` (it is published automatically). Do not add directories that don't exist.
- **Exports map condition order**: `{types, import}` — `types` must come first (Node resolves the first matching condition; if `import` is first, types resolution silently fails). Bare-string targets are forbidden — every entry must be a conditional object.
- **Dependencies**:
  - All `@happyvertical/smrt-*` references use `workspace:*`
  - All `@happyvertical/sdk` references (`ai`, `sql`, `files`, `utils`, `cache`, `documents`, `email`, `encryption`, `geo`, `images`, `jobs`, `json`, `logger`, `messages`, `ocr`, `pdf`, `projects`, `repos`, `secrets`, `spider`) use `catalog:`
  - `@types/node` always `catalog:`
  - `vite`, `vitest`, `typescript` come from root devDependencies — do not redeclare per-package unless overriding
  - Pinning style: prefer caret (`^X.Y.Z`) for third-party deps; exact pins (`X.Y.Z`) only for tools where minor bumps cause breakage (document why)
- **Coordinated releases**: every publishable `@happyvertical/smrt-*` package
  belongs to the fixed release group in `.changeset/config.json` and carries
  the same version as that group. `scripts/check-standards.mjs` enforces both
  invariants before publish validation.
- **Scripts**: every package has `build`, `build:watch`, `dev`, `clean`, `test`, `test:watch`, `typecheck`, `prepack`, `verify:pack`. **No `lint` or `format` scripts** — those are root-level Biome tasks only (`pnpm lint` / `biome ci` / `pnpm format-check`), which already gate every package on PRs; `scripts/check-standards.mjs` **forbids** per-package `lint`/`lint:fix`/`format`/`format-check` scripts so drift back to them is caught (S2, #1374). The presence of `typecheck` is likewise enforced by `scripts/check-standards.mjs`; the only carve-outs are the plain-JS template wrappers (`template-sveltekit`, `template-site-static-json`), whose typecheck obligation lives in their scaffolded `template/package.json` (see §10).
- **PostgreSQL integration tests**: when a workspace package contains a
  `*-postgres.test.ts` or `*.postgres.test.ts` file, define a nonblank
  `test:postgres` script that runs the suite through
  `scripts/run-with-ci-postgres.mjs`. The standards check in CI and pre-push
  enforces registration so the PostgreSQL shard runner includes the package.
- **`peerDependencies`**:
  - Svelte peer is one uniform floor (currently `svelte: ^5.57.0`) for packages shipping UI. It is a consumer compatibility floor, not the dev version: Renovate widens it on a new major only (`renovate.json`), and it is raised by hand only when smrt needs a newer Svelte feature or fix
  - Optional peers explicitly marked in `peerDependenciesMeta`
  - Required peers (e.g. `users` requires `profiles`) documented in `AGENTS.md`
- **`publishConfig.registry`** always `https://registry.npmjs.org` for published packages, with `access: "public"`

### Copied resource exports

The packed-export verifier distinguishes executable exports from authored files
copied by a scaffold. A package may explicitly declare copied directory exports:

```json
{
  "exports": { ".": "./index.js", "./template/*": "./template/*" },
  "smrt": { "resourceExports": ["./template/*"] }
}
```

Each declaration must be a unique non-root directory pattern with one terminal
`*` and an identical, unconditioned export target. Directory segments start with
an ASCII letter, digit, `_` or `-`, followed by those characters or `.`.
Root/global patterns, traversal, conditional targets and unknown export keys
are rejected. The declared directory must contain files in the actual tarball;
a directory entry alone is insufficient. Metadata is read from packed
`package.json`, never inferred from package names or file extensions.

Resource exports retain packaged-presence checks but do not enter the runtime
JavaScript/Svelte analysis merely because a copied file has a code extension.
This allows unrendered scaffold placeholders without parsing or executing
template configuration. Runtime roots, other exports (including wildcards),
and runtime imports into resource directories retain all normal checks. A
runtime entry reaching Svelte still requires an effective `svelte` condition.
The declaration does not change Node's exports map or scaffold copy behavior.

`node --test scripts/verify-template-packed-exports.test.mjs` creates both real
template tarballs with normal `pnpm pack` hooks and verifies them through the
root wrapper. Complete publish validation uses
`node scripts/validate-publish-packages.js` for every shard, then
`node scripts/verify-publish-artifacts.mjs <output-directory>` to check exact
publish membership, versions and digests. This covers all publishable packages,
including those without a convenience `verify:pack` script.

The validator also runs both manifest guards for every package it packs
(`scripts/release-manifest-guards.mjs`, #2853), so coverage does not depend on
a package defining `prepack`. Completeness (#1483) re-scans `src/` in
`--release` mode: the scanner must load, and a package that declares `@smrt()`
objects without a `./manifest` export fails. The packed manifest must match the
verified workspace manifest byte for byte. The exports guard (#2845) runs
against the tarball installed into a scratch consumer with only its declared
dependencies linked. Exemptions stay those of the verifiers: framework
infrastructure packages, collection companions and bundler-only root barrels.
A closed API/CLI/MCP surface does not exempt a public model export. `prepack`
still runs the same verifiers in their lenient workspace mode (an unbuilt
scanner or a missing `./manifest` export skips, and exports are checked against
workspace `dist/`); only the release validator is fail-closed and bound to the
tarball. A local `changeset publish` therefore gets the weaker check.

---

## 3. Build configuration

### Standard config

```typescript
// vite.config.ts
import { createPackageConfig } from '../../vite.config.base';

export default createPackageConfig('<package-name>', {
  // optional
  entries: ['ui', 'playground'],
  svelte: 'svelte',
});
```

### Rules

- **Always use `createPackageConfig`** from `vite.config.base.ts`. Hand-written `vite.config.ts` files require an explicit comment stating why and a tracking issue.
- **Runtime & bundler baseline**: Node `>=26.0.0`, pnpm `>=11.13.1`, Vite 8 with `oxc: { decorator: { legacy: true, emitDecoratorMetadata: true } }`.
- **Build target**: `es2022` for browser-safe libraries; Node server/CLI bundles target the supported `node >=26.0.0` runtime floor.
- **Declarations**: `scripts/declarations.ts` runs the pinned `tsc --emitDeclarationOnly` compiler through the shared and custom Vite builds. Declarations remain separate modules; no API Extractor or declaration bundler is used. Compiler errors fail every library build.
- **Declaration layout**: all packages emit separate declaration modules. Keep component declarations in the existing `svelte-package` step.
- **Output format**: ESM only (`formats: ['es']`)
- **Sourcemaps**: on
- **`vitest` package** is exempt — it must build with `tsc` because it provides the vite plugin to others. The empty `vite.config.ts` should be removed.

---

## 4. TypeScript configuration

### Base configs at repo root

| Base | Purpose |
|---|---|
| `tsconfig.json` | Default for libraries — strict, ES2022, ESNext modules, bundler resolution |
| `tsconfig.package-build.json` | Shared declaration build settings |
| `tsconfig.package-svelte.json` | Settings for packages with `.svelte` source |
| `tsconfig.package-typecheck.json` | No-emit, non-composite workspace source typechecks |
| `tsconfig.workspace-source-paths.json` | Source paths for public workspace package exports |
| `tsconfig.ui-package.json` | Shared UI compiler settings with DOM libraries and Svelte types |

### Per-package rules

- Always have `tsconfig.json` extending the appropriate base
- Add `tsconfig.svelte.json` only if `.svelte` source is present
- Run `tsc --noEmit -p tsconfig.typecheck.json` for workspace typechecks. Extend `tsconfig.package-typecheck.json` and preserve the package’s intended source and declaration inputs.
- Use a separate check config when a Svelte or test pass needs different files or compiler options.
- Keep declaration emission, project references, and packaging options in the build configs. Add `tsconfig.build.json` when declaration emission needs different inclusions.
- Do not extend `tsconfig.kit.json` unless the package ships a SvelteKit app (templates only)

---

## 5. Testing

### vitest.config.ts

```typescript
import { defineConfig } from 'vitest/config';
import { smrtVitestPlugin } from '../vitest/src/index.ts';

export default defineConfig({
  plugins: [smrtVitestPlugin({ verbose: true })],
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

> **Note**: `fileParallelism: false` already pins the pool to a single worker —
> Vitest overrides any user-supplied `maxWorkers` in that case, so do not add
> `maxWorkers`. The `poolOptions.forks.singleFork` option was removed in
> Vitest 4, and a flat `test.singleFork` was never valid at any version; a
> stray `singleFork` key is silently ignored rather than rejected.
>
> Vitest also reads `VITEST_MAX_WORKERS` natively, and it is applied after the
> `fileParallelism: false` pin, so it overrides the one-worker cap. Never export
> it globally (shell profile, CI-wide env); set it for a single run only. A
> package whose suite is too slow serially (for example `packages/cli`, ~125
> files) may use `maxWorkers: 4` without `fileParallelism: false` instead.

#### `isolate: false` is an opt-in exception, not the default

Files still run one at a time under `fileParallelism: false`, but `isolate`
defaults to `true`, so each test file gets a fresh fork that reloads the whole
smrt manifest and base-class graph. Setting `isolate: false` reuses one fork and
loads that graph once, which is worth it for the heaviest packages —
`packages/video` uses it and drops from four worker forks to one.

**Do not apply it by default.** It shares one module registry across test files,
which makes execution order significant, and Vitest reorders files between runs
from its cached durations. Measured on this repo, 3 of 14 packages broke under
it: `agents` and `assets` raised `Class '...' is not registered` because the
`ObjectRegistry` `globalThis` singleton carried mutated state across files, and
`content` leaked module-level Svelte mocks. Before enabling it for a package,
run that suite under randomized file order
(`vitest run --sequence.shuffle.files --sequence.seed=N`) across several seeds
and keep per-file isolation if any of them fail.

If a package needs the memory relief but its suite depends on per-file
isolation, keep `isolate: true` and raise the per-fork heap instead
(`NODE_OPTIONS=--max-old-space-size=...` on that package's `test` script).
Correctness beats uniformity: never disable isolation to make a package match
its siblings.

> **Note**: Inside this monorepo, packages import `smrtVitestPlugin` directly from the workspace source (`../vitest/src/index.ts`) rather than from the published `@happyvertical/smrt-vitest`. This avoids a circular workspace build dependency. Consumer projects (outside the monorepo) should import from the package name.

### Rules

- **`smrtVitestPlugin()` is mandatory.** This is non-negotiable; it is the framework's own dogfooding requirement.
- **Test naming** (per [`TESTING_STANDARD.md`](https://github.com/happyvertical/smrt/blob/main/TESTING_STANDARD.md)):
  - `*.test.ts` — unit and component tests
  - `*.spec.ts` — in-process integration tests (default `vitest.config.ts` should include both `src/**/*.test.ts` and `src/**/*.spec.ts` while excluding `*.integration.test.ts` process-level suites)
  - `*.integration.test.ts` — process-level integration suites run via `vitest.integration.config.ts` (`test:integration`)
  - `*.optional.test.ts` — requires external APIs, skipped in CI
- **Build output is not a test input**: `smrtVitestPlugin()` excludes `**/dist/**` and `**/.svelte-kit/**` in the root and inline test projects, retaining Vitest defaults and consumer exclusions. Independent projects keep their own custom filters; root filters follow Vitest's explicit `extends` inheritance.
- **Test location**: tests live under `src/__tests__/`. Colocated tests are deprecated; do not introduce new ones.
- **Minimum**: every published package has at least one unit test. Stub packages (e.g. `gnode`) document why they don't and link to the implementation issue.
- **Templates**: at least one Playwright e2e verifying `pnpm scaffold` works end-to-end.
- **`testTimeout`**: 30s default; raise per-test if a specific case needs longer; raise the package default only with documented reason (`users` is at 60s for legitimate reasons).

---

## 6. Documentation

### Required

- **`README.md`** — ≥80 lines. Purpose, install, basic usage, link to `AGENTS.md`, links to other relevant package READMEs.
- **`AGENTS.md`** — ≥30 lines. Package-specific patterns, gotchas, integration points. Included in `files:` allowlist.
- **`CLAUDE.md`** — exactly one line: `@AGENTS.md`. Included in `files:` allowlist for Claude Code compatibility.
- **`CHANGELOG.md`** — managed by changesets. Don't hand-edit.

### Discouraged

These create a "every package has its own snowflake docs" problem:

- `ARCHITECTURE.md`
- `SPEC.md`
- `MIGRATION.md`
- `BRAINSTORM.md`
- `AUTO_POPULATE_GUIDE.md`
- `SECRETS_MIGRATION.md`
- `TEMPLATE_README.md`

If you have content that would go into one of those files, the right home is:

- Architectural reasoning → [`docs/content/architecture/`](https://github.com/happyvertical/smrt/tree/main/docs/content/architecture) (`docs/content/architecture/<topic>.md`)
- Migration instructions for a specific change → ephemeral migration note in the changeset or package `README.md#migration`
- Specs and brainstorms → [`docs/content/rfcs/`](https://github.com/happyvertical/smrt/tree/main/docs/content/rfcs) (`docs/content/rfcs/`)
- Detailed how-tos → `AGENTS.md` (or `agents/<module>.md` linked from `AGENTS.md`)

Existing files of these types should be migrated and the per-package files removed.

---

## 7. Code conventions

These are already documented in the root `AGENTS.md`. They are reproduced here for completeness:

- `@smrt()` decorator on every persisted `SmrtObject` class (`@smrt()` wraps model constructors so defined `options` survive ES2022 class field initializers automatically without manual `if (options.x !== undefined)` / `adopt()` boilerplate). `SmrtCollection` subclasses do **not** require `@smrt()` for `Collection.create()` or scanner discovery; add `@smrt()` to a collection only when configuring collection-level exposure/actions or eager module-load registration.
- **Never override `toJSON()`.** Use `transformJSON()` instead. The base class handles STI discriminator and meta-field extraction.
  - Exception: `tenancy/interceptor.ts` calls `instance.toJSON()` directly to handle stub instances. This must be documented in the file with a comment.
- Same-package foreign keys: use `@foreignKey(Target)`. Nullable UUID references (`@foreignKey` / `@crossPackageRef` without `required: true`) must default to `null` (`: string | null = null`, never `= ''`).
- Cross-package foreign keys: use `@crossPackageRef('@happyvertical/smrt-package:Class')`; this avoids circular DDL constraints while preserving runtime relationship metadata.
- Single-owner junction collections extend `SmrtJunction` and expose `byLeft()` / `byRight()` plus options-object `attach()` / `detach()`.
- Hierarchical tree models extend `SmrtHierarchical`; chains/DAGs use package-specific fields and methods.
- Polymorphic generic/provenance links extend `SmrtPolymorphicAssociation`.
- `@TenantScoped({ mode: 'optional' })` on tenant-aware models. Tenant-aware packages without the decorator (`secrets`, `prompts`, `features`, `images` for some models) must document the tenant strategy in `AGENTS.md`.
- `__smrt-register__.ts` self-registration imported from `index.ts` (issue #1132 pattern)
- `@meta()` for STI child-specific fields (stored in `_meta_data`, not as columns)
- STI discriminator format: `@happyvertical/smrt-<package>:<ClassName>`
- Numeric defaults: `count: number = 0` → INTEGER (including money in integer minor units, e.g. `priceMinor: number = 0`); `rate: number = 0.0` → DECIMAL (rates, ratios, confidence). Nullable numeric fields (`number | null = null`) must explicitly declare `@field({ type: 'integer' | 'decimal', nullable: true })`.
- Composite-owner junction collections extend `SmrtJunctionBase`, sharing right-side reads, ordering, positioning, and registration guards without inheriting incompatible single-owner methods. `AssetAssociationCollection` keeps its required `metaType, metaId` arguments. For runtime checks covering both kinds, use `instanceof SmrtJunctionBase`; asset associations no longer satisfy `instanceof SmrtJunction`.
- `conflictColumns` set on junction/upsert tables
- System tables prefixed `_smrt_`
- JSON fields stored as text strings use the canonical guarded JSON helpers from `@happyvertical/smrt-core` (`guardedJsonRecord()`, `guardedJsonArray()`, `createGuardedJsonField()`, `parseGuardedJson()`, `serializeGuardedJson()`) for typed fallback defaults, runtime shape validation, and safe serialization.

### Browser-safe model package roots

Every publishable package that declares `@smrt()` objects, plus `smrt-core`, must have a root entry that builds for a browser target (Vite browser resolution conditions, over published-style `dist` exports) without reaching Node-only modules: `node:` built-ins, `pg`, `pg-pool`, `express`, `cosmiconfig`, `jiti`, native addons, and the other modules listed in `FORBIDDEN_NODE_ONLY_MODULES` in `packages/bundle-gate/src/browser-gate/boundary.ts`. Node-only code (servers, workers, filesystem, Node-only crypto, config loaders) lives behind a subpath export or a lazy `await import()` that follows the bundle-boundary optional-dependency pattern (#1977). Static imports of server/worker/config code from a root entry are violations, even when guarded at runtime, because bundlers follow them.

The bundle-gate browser fixture (#3621) enforces this in CI. Known violations are ratcheted in `packages/bundle-gate/src/browser-gate/expected-failures.ts`, each tied to a tracking issue. The gate fails on a package that is not listed and on a listed package that now passes; the PR that fixes a package deletes its own entry. The goal is an empty list. Packages that declare `@smrt()` objects but are intentionally not gated (for example `smrt-cli`) are listed with their reason in `MODEL_PACKAGE_EXCLUSIONS`.

### Logging (S14 / dim 9)

Shipped library code logs through `@happyvertical/logger`, never `console.*`.
`console` is reserved for contexts where stdout/stderr **is** the product, not a
diagnostic side-channel.

**Use the logger** — runtime diagnostics emitted by shipped library code (caught
errors, recoverable warnings, operational traces):

```ts
import { createLogger } from '@happyvertical/logger';
const logger = createLogger({ level: 'info' });

logger.error('Failed to load schema', { error });  // was console.error(error)
logger.warn('Falling back to default', { id });     // was console.warn(...)
logger.debug('resolved relationship', { target });  // was a diagnostic console.log
```

Map by intent: a caught/operational error → `logger.error`; a recoverable
problem → `logger.warn`; developer diagnostics → `logger.debug` (or `info` for
genuinely operational milestones).

**Keep `console` (Biome `noConsole: off`)** where the output IS the contract:

- the `cli` package's user-facing command output (results, tables, prompts,
  help) — its *internal* diagnostics still use the logger;
- standalone / dev / demo entrypoints — `server.ts`, `*-server.ts`, `bin/`,
  `scripts/`, `lib/server/seed-*`, `demo*`;
- build-time & codegen tooling — vite / consumer plugins, scanners, prebuild,
  and the REST / CLI / MCP / manifest **generators** (`vite-plugin/`,
  `consumer-plugin/`, `prebuild/`, `scanner/`, `generators/`,
  `manifest/generator*`, `manifest/discover-*`). Note this is the *generation*
  side only — runtime manifest loading (`manifest/manifest-loader.ts`,
  `store.ts`) is shipped library code and uses the logger;
- test files and `*.config.*` (already exempt).

**Browser / Svelte code keeps `console`.** `@happyvertical/logger` is a
Node/server logger; it has no place in code that runs in the browser. So `.svelte`
components and browser-only modules (e.g. `smrt-svelte`, `browser-ai/` adapters,
client-side state) use `console` — that's the browser's diagnostic channel.
Migrate to the logger only on the Node/server side (collections, services, server
routes/hooks, ORM/runtime libraries).

**Never touch** `console.*` inside comments or JSDoc `@example` blocks — that is
documentation, not code.

**Enforcement.** Global `noConsole: "error"` in `biome.json` (`linter.rules.suspicious.noConsole`).
Only the explicit keep-console contexts above (CLI user output, standalone/dev/demo
servers, build-time codegen/scanners, browser/Svelte modules, and tests/configs)
carry `"off"` overrides in `biome.json`; shipped Node/server runtime library code
must log through `@happyvertical/logger`.

### Secret scanning (S7)

Committed credentials are blocked by [gitleaks](https://github.com/gitleaks/gitleaks),
run deterministically (tool-only, no model-assisted checks) in two places:

- **lefthook pre-commit** — `gitleaks git --staged` scans the staged diff before
  the commit lands. Local-only and best-effort: if gitleaks isn't installed it
  warns and skips (CI is the hard gate). Install with `brew install gitleaks`.
- **CI (`on-pull-request`)** — the `Secret Scan (gitleaks)` job installs a pinned
  gitleaks, retrying transient release downloads and verifying the archive against
  the release checksums before extraction. Download or verification failure stops
  the job. It scans the PR commit range (`merge-base..HEAD`). A finding fails
  the PR.

Both runs pass `--redact`, so a matched secret is never printed to logs (org
secret-handling policy). Real secrets belong in Warden, never in the repo.

**Config + allowlist.** `.gitleaks.toml` at the repo root is the single source of
truth: it extends gitleaks' default rules (`useDefault = true`) and allowlists
justified false positives (build artifacts under `dist/`, the lockfile, `*.test.`
/`*.spec.` fixtures that embed deliberate dummy keys, and the legacy
initial-import commit). Add new exclusions there with a justification comment —
never disable the scan.

### Dependency audit (S8)

`pnpm audit` runs as a CI gate on every PR (`on-pull-request` →
`Dependency Vulnerability Audit`), reading the dependency tree from
`pnpm-lock.yaml` (no install needed).

- **Blocking threshold: high.** The gate runs `pnpm audit --audit-level=high`, so
  any **high or critical** advisory fails the PR. Moderate/low are reported but
  non-blocking.
- **Remediation first.** Prefer fixing over ignoring: most advisories are stale
  transitive deps with a published patch, fixable by a version-range-scoped entry
  in `pnpm-workspace.yaml` under `overrides` (e.g.
  `"undici@>=7.0.0 <7.24.0": "7.24.0"`). Scope the key
  to the vulnerable range so unrelated majors aren't force-bumped.
- **Accept-with-justification.** Only when an advisory can't be remediated without
  breaking a pinned API, or no patched release exists at all (e.g. `braces`,
  #3396), add its GHSA to `auditConfig.ignoreGhsas` in `pnpm-workspace.yaml`
  with a `suppressed: true` record in `audit-policy.json`:
  reachability evidence, the upstream blocker, and a `recheckBy` date.
  `pnpm audit:policy` enforces the records and fails once a record passes its
  `recheckBy` date. `pnpm audit:policy:drift` warns about every live
  `pnpm audit` advisory that has no record, and about unsuppressed records
  whose advisory has left the tree. It cannot do the latter for suppressed
  records: pnpm removes ignored GHSAs from the audit payload, so a suppressed
  record is revisited through its `recheckBy` date instead.
  Revisit baselined advisories when their blocker is removed.

---

## 8. UI packaging (Svelte)

### Exports for packages with module UI

```json
{
  "exports": {
    ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js" },
    "./ui": { "types": "./dist/ui.d.ts", "import": "./dist/ui.js" },
    "./svelte": {
      "types": "./dist/svelte/index.d.ts",
      "svelte": "./dist/svelte/index.js",
      "import": "./dist/svelte/index.js"
    },
    "./playground": { "types": "./dist/playground.d.ts", "import": "./dist/playground.js" },
    "./workbench": { "types": "./dist/workbench.d.ts", "import": "./dist/workbench.js" }
  }
}
```

### Svelte-only packages

Packages that ship only Svelte components or Playground previews may omit
`./manifest`. This `package.json` excerpt uses `svelte-package -i src/svelte
-o dist/svelte` for both entrypoints. Include `./playground` when the package
ships a preview module.

```json
{
  "type": "module",
  "files": ["dist"],
  "exports": {
    "./svelte": {
      "types": "./dist/svelte/index.d.ts",
      "svelte": "./dist/svelte/index.js",
      "import": "./dist/svelte/index.js"
    },
    "./playground": {
      "types": "./dist/svelte/playground.d.ts",
      "svelte": "./dist/svelte/playground.js",
      "import": "./dist/svelte/playground.js"
    }
  }
}
```

A package that publishes `@smrt()` models must export its generated manifest
under `./manifest`. To make recipes discoverable by Cookbook, export a packaged
JSON manifest containing `recipes` under `./manifest`, even if the package
owns no models. For example, `@happyvertical/smrt-inventory` exports
`./dist/manifest.json`, which contains the `inventory.stock` recipe.
Cookbook's installed-package scan covers `@happyvertical/smrt-*`. For an
installed package outside that naming convention, pass the package directory
or its JSON manifest to Cookbook with `--manifests`.

### Rules

- **Directory layout**: `src/svelte/components/` (not flat `src/svelte/`)
- **`svelte/index.ts`**: uses `ModuleUIRegistry.register(...)` pattern. Pure re-exports without registry are deprecated.
- **`./ui` subpath**: exports `MODULE_META` and `UI_SLOTS` constants. The vite config builds a `ui` entry; the package.json must declare the matching export. (`chat` currently has the entry without the export.)
- **Selector slots (#3599)**: a `UI_SLOTS` entry may declare `selects: '@scope/package:Model'` (string literal) to mark its component as the one selector for that model. The scanner reads it from `src/**/ui.ts` into the manifest's `uiSelectors`; generic forms use it for `@foreignKey`/`@crossPackageRef` fields targeting the model. Presentation-only: the caller supplies the data. A model whose record label lives outside its own fields ships a selector instead of declaring `display.label`.
- **`./playground` subpath**: exports the package's playground module for use by `smrt-playground`
- **`./workbench` subpath**: exports package-owned routes and workbench metadata for use by `smrt-workbench`
- **Svelte peer**: one uniform floor (currently `svelte: ^5.57.0`), not bumped with the devDependency. Drop the `^4.0.0 || ^5.0.0` range.
- **Build script**: `vite build && svelte-package -i src/svelte -o dist/svelte --tsconfig tsconfig.svelte.json && node ../../scripts/prune-svelte-package-artifacts.js dist`
- **Typecheck script** uses a workspace source config for both TypeScript and the Svelte a11y wrapper. For example, `tsc --noEmit -p tsconfig.typecheck.json && node ../../scripts/svelte-check-a11y.mjs --config ../../scripts/svelte.config.typecheck.mjs --tsconfig tsconfig.svelte-typecheck.json`. Packages using Vite for CSS preprocessing provide a check config that preserves the transform with runtime config discovery disabled. SvelteKit-backed packages sync Kit’s generated types and preserve Kit-specific aliases alongside workspace source paths.
- **`tsconfig.svelte.json`**: extends `tsconfig.package-svelte.json`, includes `ambient.d.ts` and `*.svelte`

### Accessibility enforcement (S12, #1417)

Svelte's compiler a11y warnings are promoted to **errors** so a regression fails
the existing (required) `typecheck` CI gate — no separate build job and no new
required status check.

- **Mechanism**: `scripts/svelte-check-a11y.mjs` is a drop-in `svelte-check`
  wrapper that appends `--compiler-warnings` with an explicit comma-separated
  list of every `a11y_*` code mapped to `:error` (svelte-check's native
  warning-promotion flag — there is no wildcard syntax, so each code is listed).
  Every UI package's `typecheck` calls the wrapper instead of bare
  `svelte-check`, using each package’s source typecheck config and any required code generation.
- **Single source of truth**: the canonical `a11y_*` code list lives in the
  wrapper. A Svelte upgrade that adds a NEW a11y code surfaces it as a plain
  (non-gating) warning until it is added to that list.
- **Escape hatch**: `SMRT_A11Y_ENFORCE=0` runs plain `svelte-check` without the
  promotion (local debugging only; CI always enforces).
- **Remediation pairs with the gate**: the deterministic gate catches what the
  compiler can see; component-test `axe` assertions (S11 harness) cover the
  rest. As of S12 the repo is a11y-clean repo-wide (0 compiler a11y warnings).
- **Waiver — `products`**: its `typecheck` is `npm run generate && tsc` (no
  `svelte-check`, a pre-existing #1370/#1375 carve-out for its mixed app-mode
  entrypoints), so its `.svelte` files are **not** a11y-gated. They are a11y-clean
  today (verified via standalone `svelte-check`); wiring `svelte-check` into the
  `products` typecheck is tracked with the rest of #1370.

---

### Test artifacts in Svelte packages

Every `svelte-package` build ends with
`node ../../scripts/prune-svelte-package-artifacts.js dist` (or its narrower
Svelte output directory). This removes test/spec files, their declarations and
source maps, `__tests__`, and `test-stubs`, while preserving runtime components
and public test-support helpers. The packaging tool itself does not expose a
file filter. The shared declaration emitter excludes tests and fixture trees
even when a package supplies additional custom exclusions. `scripts/validate-publish-packages.js` checks the actual packed
tarball and rejects test artifacts, including files outside `dist` selected by
a package's `files` allowlist.


## 9. Triple-consumption packages

`products` is the reference template for packages that need to ship as:

1. npm library (consumed via import)
2. Module Federation host
3. Standalone SvelteKit app

This is **opt-in**, not the default. Most packages are library-only. To opt in, the package must:

- Add `src/{lib,app,federation}/`
- Add `federation.config.ts`, `index.html`
- Add scripts `dev:standalone`, `dev:federation`, `build:app`, `build:federation`
- Use a hand-written `vite.config.ts` (not `createPackageConfig`)
- Document in its `AGENTS.md` why it needs all three modes

Don't scaffold federation/standalone for a package unless there's a real consumer. `commerce`, `ads`, `affiliates`, `ledgers`, `analytics` — currently library-only — should stay that way.

---

## 10. Templates

Templates ship a `template/` directory that is copied wholesale by the scaffold tool.

### Rules

- `template/package.json` always `private: true`
- `template/package.json` and `template.config.js` smrt versions match the monorepo's current release line (`^0.81.x`; never leave templates pinned to an older `0.x` line)
- All files referenced in `template/package.json` scripts must actually exist in `template/`
- `template/README.md` ≥100 lines, explaining the scaffolding flow and runtime parameters
- CI verifies that `pnpm install && pnpm build` succeeds in each scaffolded template (would have caught the `template-site-static-json` missing-`caelus.ts` bug)
- Scaffolded SvelteKit templates must ship `typecheck` as a TypeScript pass plus `svelte-check`; otherwise generated projects inherit the `.svelte` ambient typing gap. The repository fixture and host use workspace source configs. The copied template resolves its installed packages through their public exports.

---

## 11. Forbidden artifacts

These never belong in `packages/*` and should be `.gitignore`'d at the repo root:

Local Lefthook checks enforce the highest-signal subset of this list on staged
files. The same hook suite also runs deterministic smrt knowledge freshness
checks:

- pre-commit: `pnpm knowledge:check --changed --strict --format markdown`
- pre-push: `pnpm knowledge:check --strict --format markdown`, plus
  `scripts/check-generated-knowledge-untouched.mjs` against `origin/main`

The generated OKF pages (`docs/knowledge/components/**`, `docs/knowledge/index.md`)
are regenerated after merge to main by the "Regenerate Knowledge Pages"
workflow through one rolling `chore/knowledge-regenerate` PR (#5705), so they
are not committed in PRs: do not run `pnpm knowledge:okf` before pushing, and a
PR that edits them fails CI. `knowledge:check --strict` verifies hand-authored
pages, links and that generation succeeds; add `--generated` to also compare the
generated pages with the generator locally. The per-package
`smrt-knowledge.json` artifacts and the root graph are build outputs and are
unaffected.

Knowledge hooks are deterministic and local. They must not call Codex, Claude,
or any other model provider; model-assisted audits stay manual and must be
followed by the deterministic checker.

### Domain knowledge artifacts

Downstream packages and apps use `smrt-knowledge.json` as the deterministic
agent/developer contract. It is separate from `manifest.json`, which remains
runtime-focused.

- local dev/build artifact: `.smrt/smrt-knowledge.json`
- package build artifact: `dist/smrt-knowledge.json`
- package export, when published: `"./smrt-knowledge.json": "./dist/smrt-knowledge.json"`

Knowledge artifact generation is on by default in the smrt Vite plugin. CLI and
MCP consume these artifacts through deterministic dev tooling; HTTP exposure is
off by default and must be enabled explicitly with `knowledge.api.enabled: true`.
Generated HTTP routes are GET-only and must require dev mode or configured admin
auth.

Use object-level `@smrt({ knowledge: false })` only to exclude an object from
authored agent context while preserving runtime manifest behavior. Use
`@smrt({ knowledge: { tags, summary, risks } })` for package-specific review or
architecture constraints.

If a package exports `./smrt-knowledge.json`, the package `files` allowlist must
publish `dist` or `dist/smrt-knowledge.json`, and the deterministic checker must
be able to find a current artifact.

#### Default `tags`/`risks` derivation (#2863)

When `@smrt({ knowledge: { tags, risks } })` is not set on an object, or
`knowledge.tags`/`knowledge.risks` is not set on the package config passed to
`buildDomainKnowledgeManifest`, package-level `tags`/`risks` are derived from
facts the manifest already carries rather than left empty. This is a floor,
not a substitute for authored review context — a package should still set
`knowledge.tags`/`knowledge.risks` when it has one.

- `tags`: `package.json#keywords` (authored), plus `cross-package` when the
  package declares a `@happyvertical/smrt-*` dependency.
- `risks`: `sensitive-fields-excluded` (generation always strips sensitive
  fields — see `sensitiveFieldsExcluded` above), `cross-package-refs:<n>` when
  `relationshipsV2.crossPackageRefFields > 0`, `sti-inheritance` when any
  object uses `tableStrategy: 'sti'`, and
  `polymorphic-associations:<n>` when `relationshipsV2.polymorphicAssociations
  > 0`.

Object-level `tags`/`risks` are never derived — only what `knowledge: { tags,
risks }` declares on that object, so a fine-grained annotation always traces
to an authored source.

### Cross-package knowledge graph

`.smrt/smrt-knowledge-graph.json` (schema version 1, gitignored like
`.smrt/smrt-knowledge.json`) merges every discoverable per-package
`smrt-knowledge.json` — checked at `packages/<pkg>/dist/smrt-knowledge.json`
first, then `packages/<pkg>/.smrt/smrt-knowledge.json` — into one deterministic
root artifact: `packages` and `objects` nodes, and typed `edges` derived
directly from fields the per-package artifacts already carry (never invented):

| Edge type | Derived from |
|---|---|
| `crossPackageRef` | An object field with `type: 'crossPackageRef'`; `to` resolves to the target object's node id when a scanned package declares it. |
| `sti` | An object with `tableStrategy: 'sti'` and `extends` set; `to` is the parent object. |
| `junction` / `hierarchical` / `polymorphic` | `relationshipFeatures` containing `SmrtJunction` / `SmrtHierarchical` / `SmrtPolymorphicAssociation`. |
| `systemTable` | An object whose `tableName` starts with `_smrt_`. |

Generate it with `pnpm knowledge:graph` (also runs after `pnpm build`, so a
built repo always has a current graph). `pnpm knowledge:check --strict`
additionally treats the graph as stale — the same `sourceHashes` mechanism a
single package's artifact uses — whenever any per-package artifact it was
built from has changed since generation; the check is a no-op until at least
one package has a built `smrt-knowledge.json` to merge. The same check runs
inside the shared freshness function, so the smrt-dev-mcp
`check-knowledge-freshness` / `reflect-*` tools and `smrt dev:knowledge-check`
report a missing, invalid, or stale graph too; a missing graph is only
required where the root `package.json` declares a `knowledge:graph` script,
so consumer apps that never generate one are unaffected. `smrt docs:agents`
exports the graph alongside its per-package snapshot when run inside a
monorepo that has generated one. Implementation:
`packages/core/src/knowledge-graph.ts`, `scripts/generate-knowledge-graph.ts`.

### Artifact and context vocabulary

Use these terms consistently. Do not call every generated file or ambient input
"context":

| Term | Meaning |
|---|---|
| **Source model** | Authored TypeScript classes, decorators, and smrt configuration. This is the source of truth. |
| **Runtime manifest** | The generated intermediate representation written to `.smrt/manifest.json` in development and `dist/manifest.json` in builds, then consumed by registry, schema, route, type, CLI, and MCP tooling. It describes objects; it is not a cross-invocation provenance envelope. |
| **Domain knowledge artifact** | `smrt-knowledge.json`, the deterministic, sanitized agent/developer projection of manifests plus package knowledge. It is not loaded as the runtime manifest. |
| **Merged knowledge graph** | `.smrt/smrt-knowledge-graph.json`, the deterministic root artifact merging every discoverable per-package domain knowledge artifact into one node/edge graph with typed cross-package edges (#2863). Derived from, and only as fresh as, the domain knowledge artifacts it merges. |
| **Review or architecture context** | A temporary prompt bundle assembled from knowledge artifacts and documentation for a specific model-assisted task. It is derived input, not a persisted runtime contract. |
| **Generation snapshot** | The versioned, immutable reuse envelope implemented by `generationSnapshot` in `smrtPlugin()` and `smrtConsumer()`. It carries one merged runtime manifest with portable source paths, source-file digests, and caller-verified provenance; consumers verify its exact bytes and current source contents before selecting the project, dependency, or aggregate view they need. Future schema versions may add more normalized generator inputs or an output inventory without turning runtime/request state into persisted context. |
| **Recipe** | A declared, user-facing unit of app functionality ("Sales"), smaller than a package: a `SmrtRecipe` subclass naming models (class references), navigation entries, prerequisite recipe ids, and curation-only `options`. It is not persisted; the scanner emits it as the top-level `recipes` array of the runtime manifest and the domain knowledge artifact (#3590). See core's `agents/recipes.md`. |
| **Recipe help** | The user-facing Markdown a recipe's `static help` points to (overview and tasks, steps naming fields as `{field:name}` or `{field:Model.name}`), emitted as `help: { markdown, fieldRefs }` on the recipe entry; `fieldRefs` is derived at build time. Field text comes from `@field({ description })`. Hosts render it with core's `renderHelp`, which follows the app's effective field policies and outputs an AST of text nodes, not HTML (#3591). |
| **Runtime or request context** | Live dependencies and authority for an operation, such as database, tenant, principal, AI, CLI, REST, or MCP state. It must not be serialized into a generation snapshot. |
| **Object context** | A `SmrtObject` instance's `context` value, paired with its `slug` as a logical namespace. This is unrelated to prompt or generation context. |
| **Learned context memory** | Values stored through `remember()` / `recall()` in `_smrt_contexts`. This is mutable runtime data and is unrelated to generated artifacts. |

When a design needs to reuse generated state across processes, name the exact
artifact (`runtime manifest`, `domain knowledge artifact`, or `generation
snapshot`) instead of using unqualified `context`. A runtime manifest alone is
not sufficient proof that its source inputs, generator configuration, or
companion outputs match.

### UI metadata vocabulary

The manifest carries three additive, presentation-only facts (#3599). None
changes schema, persistence, or security:

| Term | Meaning |
|---|---|
| **Widget hint** | `@field({ ui: { widget } })`, one of `textarea`, `currency`, `email`, `url`, `phone`; emitted under the field's `_meta.ui` and validated against the field type at build time. `@field({ ui: { widget } })` is the single canonical field UI hint key — legacy `ui: { format }` (such as `ui: { format: 'money' }`) is **deprecated** and must migrate to `ui: { widget: 'currency' }`. |
| **Display label** | `@smrt({ display: { label } })` names the own, non-sensitive field that labels a record (default: first of `name`, `title`, `label`, `code`); emitted as `displayLabelField` and named in generated MCP/WebMCP tool descriptions so assistants can identify records. |
| **Selector slot** | A `ModuleUISlot` with `selects: '<qualified model>'`; emitted as the manifest's `uiSelectors`. Hosts resolve it with `findSelectorFor` from `@happyvertical/smrt-core/ui-metadata`. |

### Diagnostics SOP

`smrt doctor` is the umbrella developer command for project-health diagnostics.
Add focused, composable checks beneath it rather than introducing a generic
`smrt validate` command; noun-scoped validators such as `smrt db:validate` keep
their narrower contracts. `check` and `diagnose` remain aliases for `doctor`.

Diagnostics report contract violations; they are not the enforcement boundary.
Every loader, plugin, or generator that consumes a prepared artifact must call
the same verifier directly, perform no scan or write in prepared mode, and fail
closed on missing, stale, incompatible, or unverifiable inputs. `smrt doctor`
exposes that verifier through its atomic `--generation-snapshot*` option set for
humans and CI, but a passing doctor run must never be required to make an unsafe
consumer reject invalid state.

Keep checks read-only by default, return actionable evidence, and support
machine-readable output when a check is intended for CI. Any future repair mode
must identify its exact mutations and remain separate from verification.

### Model-assisted knowledge workflow

Use models as optional local reviewers, not as freshness gates:

1. Ask `smrt-dev-mcp` for deterministic context with `build-context` (`task: "review"` or `task: "architecture"`; `smrt-review` and `smrt-architecture` are deprecated compatibility aliases).
2. For formal downstream reviews, fetch the portable `smrt-code-review` procedure
   with MCP tool `get-agent-skill` and follow it before writing findings.
3. Send the returned prompt bundle to Codex, Claude, or another model under the
   user's local plan.
4. Apply only reviewed changes to source docs or package expertise.
5. Re-run `pnpm knowledge:check --strict --format markdown` before committing.

When an automation needs to consume checker output, use
`pnpm knowledge:check --strict --format json`. Hooks and CI must stay
token-free; prompt bundles are the boundary between deterministic smrt tooling
and optional model assistance. Bundled agent skills are procedural wrappers
around that boundary; they must not require a specific model provider or harness.

| Pattern | Source | Action |
|---|---|---|
| `vite.config.ts.timestamp-*.mjs` | Vite config write-cache | Add to root `.gitignore`; remove existing from agents, content (×2), tags |
| `vite.config.ts.bak` | Manual backups | Remove (currently in profiles, with legacy HappyVertical namespace refs) |
| `temp-test-manifest-gen-*.ts` | Manifest builder driver scripts | Generate to a gitignored path; remove existing from agents, users, ads, affiliates |
| `*.timestamp-*.mjs` | Vite write-cache | Catch-all for vite |
| `.DS_Store` | macOS finder | Add to root `.gitignore` |
| Empty `test-*.{js,mjs,ts}` files | Dev throwaways | Remove (currently in products) |
| `woohoo.txt`, ASCII-art dumps | Random | Remove |
| Binary assets >100KB in `src/` or package root | Misplaced | Move to top-level `assets/` if needed |
| Generated `.agents/smrt-framework.md` / `.claude/smrt-framework.md` | `smrt docs:agents` / compatibility `smrt docs:claude` output | Generate to consumer projects only; remove from package directories |
| Per-package `.changeset/` | Changesets at sub-package level | Move to repo root (currently in `cli/`) |
| Empty config files | Dead | Remove (currently in `vitest/vite.config.ts`) |

---

## New-surface ledger

`surface-ledger.json` (repo root) records every package, `exports` key, `_smrt_*`
system table and `@smrt()` model, so a second copy of something smrt already has
cannot land unnoticed (#5076). `pnpm check:new-surface` compares the working tree
to the ledger (never to git history; no build needed) and fails for an unrecorded
item, an invalid entry, or a stale one.

| `kind` | `name` | Source |
|---|---|---|
| `package` | package name | `packages/*/package.json` |
| `entry-point` | `<package>#<exports key>` | each key of `exports` |
| `system-table` | table name | `CREATE TABLE _smrt_*` in `packages/core/src/system/schema.ts` |
| `model` | `<package>:<Class>` | classes decorated `@smrt` in `packages/*/src` (tests excluded; aliased imports followed; classes registered without their own `@smrt` are not listed) |

Existing items are `{ "kind", "name", "grandfathered": true }`. That set is
frozen: `scripts/check-new-surface.mjs` fails if the grandfathered count exceeds
`FROZEN_GRANDFATHERED_COUNT`, so anything added later needs a full entry by hand:

- `issue`: positive integer, the tracking issue.
- `summary`: concise one-line description of the surface's purpose and boundary.
- `nearest`: names of existing ledger entries you looked at. An empty list needs a
  non-empty `noneBecause`.
- `reason`: why the nearest surface was not extended.
- `graduation` (**required on new non-grandfathered `kind: "package"` entries**):
  `{ "tier": "T1" | "T2" | "T3" | "WAIVED" | "ALTERNATE", "owners": ["..."], "consumers": ["..."], "consumerExemption"?: "...", "coverageWaiver"?: "..." }`,
  enforced and cross-checked against `scripts/coverage-policy.json` by `scripts/check-new-surface.mjs` per [§12](#12-upstream-package-graduation-standard).

`pnpm surface:ledger` never adds an entry to an existing ledger. It drops entries
for removed items, re-sorts, and prints the full entry to fill in for each
unrecorded item (exit 1). Only when no ledger file exists does it bootstrap
grandfathered entries. Search first with
`node packages/smrt-dev-mcp/dist/index.js review --directory <pkg> --format summary`
and `rg <noun> surface-ledger.json`. Removing an item means deleting its entry.
The `model` scan is shared with `check-direct-model-construction.mjs`
(`scripts/smrt-model-scan.mjs`).

---

## 12. Upstream package graduation standard

Apply [ADR 0007](https://github.com/happyvertical/smrt/blob/main/docs/adr/0007-framework-and-application-boundaries.md) to new packages and extensions of existing ones. Start with the product. A reusable module can remain in the app or its published SDK indefinitely. Consumer count alone never establishes framework ownership.

Only the [six platform packages](https://github.com/happyvertical/smrt/blob/main/docs/adr/0007-framework-and-application-boundaries.md#platform-packages) own platform integration. Reject competing public hosts, new uses of retiring packages and new Capacitor dependencies in platform targets. Keep `smrt-mobile` internal to Android and iOS and `smrt-desktop` internal to Windows, macOS and Linux. Applications target a platform directly. Downstream migration does not gate removal.

Record the independent framework or domain contract and why an application or its SDK cannot own it. For a new package put that evidence in `graduation.frameworkReason`, separate from the reason for declining the nearest existing package. This is required even with a consumer exemption.

| Level | Location | Consumer & Boundary Bar |
|---|---|---|
| **L0 — Downstream App Feature** | Downstream `src/routes/` + app services | Single application; product-specific UX, copy, and workflow rules. |
| **L1 — Reusable App Module** | Downstream `src/lib/modules/<domain>/` | Single application; clean module barrel (`index.ts`), zero `$app/*` or `$env/*` in models/services, covered by isolated Vitest tests. |
| **L2 — Existing Upstream Owner** | Existing `@happyvertical/smrt-*` package | 2+ independent use cases fit an existing domain or capability owner (`core`, `commerce`, `sales`, `projects`, `content`, `smrt-svelte`, etc.). |
| **L3 — New Upstream Package** | New `packages/<name>` (`@happyvertical/smrt-<name>`) | 2+ independent production applications (or 1 production app + 1 non-catalog in-repo package dependency) plus an independent distribution boundary. |
| **L4 — Framework Kernel** | `core`, `scanner`, `types`, `config`, `tenancy`, `vitest`, `cli`, `smrt-ui`, `smrt-web`, `smrt-svelte` | Cross-cutting framework invariant required across all smrt applications. |

### Mandatory 8-gate upstream admission checklist

Every new `packages/<name>` directory requires an approved issue/RFC and a non-grandfathered `kind: "package"` record in `surface-ledger.json` carrying `summary` and `graduation: { frameworkReason, tier, owners, consumers, consumerExemption?, coverageWaiver? }` (enforced and cross-checked against `scripts/coverage-policy.json` in CI by `scripts/check-new-surface.mjs`):

1. **Multi-consumer proven reuse**: Used by at least **2 independent consuming applications** in production (or 1 production app + 1 non-catalog in-repo package dependency; `bundle-gate` and `planner` do **not** count), proven across at least 2 downstream releases (unless an explicit architectural `consumerExemption` is recorded and approved).
2. **Non-duplication & ownership proof**: Intent index (`docs/knowledge/intents/index.md`) and `surface-ledger.json` (`nearest` + `reason`) prove no existing package can own the capability.
3. **Neutral vocabulary & zero app leakage**: Zero customer, brand, or single-tenant product names in models/exports/tests (unless the package itself is a named provider adapter such as `assets-ergot`) and zero `$app/*` or `$env/*` imports in models or services.
4. **Independent distribution boundary**: Concrete reason to publish separately (optional heavy dependency, distinct runtime target, or isolated persistence lifecycle) — never file count or catalog symmetry alone.
5. **DAG, peer, Node-root, & browser hygiene**: Passes `pnpm check:package-dag`, `pnpm check:no-smrt-peers`, `pnpm check:node-roots` (no new allow-list entries), and `bundle-gate` browser reachability.
6. **Data shape & migration discipline**: Every `required: true` field states `requiredFor` (`check-required-reasons.mjs`); ships `src/__tests__/minimal-row.generated.test.ts` and per-service minimal-row coverage with zero new `minimal-row-expected-failures.ts` entries; zero hand-written SQL DDL (`check-hand-written-ddl.mjs`); explicit fail-closed `api`/`mcp`/`cli` exposure.
7. **Complete package contract at admission**: Enters `scripts/coverage-policy.json` (`scripts/check-coverage-policy.mjs` + `scripts/check-coverage.mjs`) and [`PRODUCTION_READINESS.md`](./PRODUCTION_READINESS.md) directly with `status: "enforced"` at **T3 (`>=50%` lines)** or **T2 (`>=70%` lines when handling money, auth, or tenancy)** — cross-checked 1:1 against `graduation.tier` in `surface-ledger.json` (`status: "exempt" | "pending" | "scaffold"` are rejected for new admissions; `"WAIVED"` or `"ALTERNATE"` with a matching `graduation.coverageWaiver` is permitted only when `scripts/coverage-policy.json` records `status: "waived"` or `status: "alternate"` for zero-JS-runtime or native/non-Vitest suites) — with `noExplicitAny: "error"` in `biome.json`, `smrtVitestPlugin()`, `./manifest.json`, `./smrt-knowledge.json`, `AGENTS.md`, `CLAUDE.md`, `README.md`, and packed-consumer verification.
8. **Named maintainer ownership**: Primary and secondary owners recorded in `surface-ledger.json` (`graduation.owners`) and mapped in [`CONTEXT-MAP.md`](https://github.com/happyvertical/smrt/blob/main/CONTEXT-MAP.md).

### Immediate anti-graduation triggers (block or demote)

Do **not** admit (and schedule extraction or deprecation for existing packages that exhibit):
- Single-application or customer branding inside domain models or services;
- Zero real consumers outside `bundle-gate`, `planner`, or workspace test fixtures;
- Deployable end-user applications or standalone servers masquerading as reusable library packages;
- Domain-specific one-off database commands added to `@happyvertical/smrt-cli`;
- Unimplemented `0.1.0`/stub surfaces or deprecated compatibility shims lingering past 2 minor release cycles without a sunset date.

---

## 13. Downstream application module organization & extraction

Applications own their TypeScript and configuration after generation. Cookbooks are design-time inputs only. The following module organization is a suggested convention. Products may publish their own SDKs and choose a different layout.

- **`src/lib/objects/index.ts` (scanned barrel)**: Re-exports all local and module `@smrt()` models and collections so the smrt Vite scanner and `smrtVitestPlugin()` discover one deterministic object graph.
- **`src/lib/objects/overrides/` (same-name app subclasses)**: Downstream tightening of upstream models (e.g., `class AppCustomer extends Customer` re-exported as `Customer`) preserving upstream table identity and `CONFIG_REQUIRED_FIELD_LOOSENED` safety.
- **`src/lib/modules/<domain>/` (graduation-ready domain boundary)**:
  - `models/` — `@smrt()` classes and collections with literal decorator configs, explicit `api`/`mcp`/`cli` allowlists, `@TenantScoped`, and `@crossPackageRef('@happyvertical/smrt-pkg:Class')` for cross-boundary links.
  - `services/` — pure domain services accepting runtime/collections as arguments, with **zero `$app/*` or `$env/*` imports**.
  - `recipes.ts` / `svelte/` — optional `SmrtRecipe` declarations and UI components built on `@happyvertical/smrt-ui` tokens and primitives.
  - `__tests__/` — unit (`*.test.ts`) and integration (`*.spec.ts`) suites backed by `createIsolatedTestDb()`.
  - `index.ts` — the module's sole public barrel (and future package root if extracted).

### Clean extraction protocol (L1 → L2/L3)

After [§12](#12-upstream-package-graduation-standard) ownership and admission review approves extraction:

1. **Freeze behavioral & minimal-row tests** in `src/lib/modules/<domain>/__tests__/`.
2. **Relocate the module intact** into `packages/<domain>/src/` (or merge into an existing upstream owner). Because `models/` and `services/` avoided `$app/*`/`$env/*` and used `@crossPackageRef`, domain logic transfers without rewrite.
3. **Preserve persistence identity**: keep existing physical `tableName` values and declare `previousQualifiedNames` (`packages/core/agents/model-moves.md`) on every moved `@smrt()` class so STI discriminators, polymorphic links, and migration history upgrade seamlessly.
4. **Verify database upgrade before release**: run `smrt db:migrate-qualified-names --dry-run` followed by `smrt doctor --db` (and `smrt db:status --parity`) against a production-shaped snapshot.
5. **Leave product policy downstream**: route layout, navigation, copy, branding, and app-specific authorization remain in the consuming app's `src/routes/` and `src/lib/server/`.

---

## 14. Monorepo (A), downstream (B), and shared (C) contracts

Every standard carries an explicit enforcement posture: **Enforced** (deterministic CI/CLI gate), **Progressive ratchet** (gated against regression with an explicit backlog list), or **Advisory** (reviewed convention).

### A. Monorepo-only package contracts (`packages/*`)

| Rule | Status | Gate / Mechanism |
|---|---|---|
| Package shape (`type: "module"`, `exports` `{types, import}` order, `files` allowlist, `AGENTS.md`, `CLAUDE.md` shim, `typecheck`, `test:postgres`, no per-package `lint`/`format`, fixed release version excluding `private: true`, `vitest.config.ts` `*.test.ts` + `*.spec.ts` globs, single-app branding ban) | **Enforced** | `scripts/check-standards.mjs` (`pnpm check:standards`) |
| Root & package README catalog, local links, lowercase `smrt` prose branding, and Quick Start TypeScript compilation | **Enforced** | `scripts/check-readmes.mjs` (`pnpm check:readmes`) |
| Acyclic package dependency graph & zero `@happyvertical/smrt-*` `peerDependencies` | **Enforced** | `scripts/check-package-dag.mjs`, `scripts/check-no-smrt-peers.mjs` |
| Built model package roots load under plain Node & stay free of Node-only modules in browser bundles | **Enforced** / **Progressive ratchet** | `scripts/survey-node-root-load.mjs` (`pnpm check:node-roots`); `packages/bundle-gate` (`expected-failures.ts`) |
| New packages, exports, `_smrt_*` system tables, and `@smrt()` models recorded with `summary` (+ `graduation` on new packages) | **Enforced** | `scripts/check-new-surface.mjs` (`pnpm check:new-surface`) |
| Agent instruction ancestry `<= 32,768` bytes, untouched generated OKF pages in PRs, & deterministic knowledge freshness | **Enforced** | `scripts/check-agents-chain.mjs`, `scripts/check-generated-knowledge-untouched.mjs`, `pnpm knowledge:check --strict` |
| Advisory range-scoped overrides & non-expired `audit-policy.json` records for `ignoreGhsas` | **Enforced** | `scripts/check-audit-policy.mjs` (`pnpm audit:policy`), CI `pnpm audit --audit-level=high` |
| Shipped server library logging via `@happyvertical/logger` (`noConsole: "error"`) | **Enforced** | `biome.json` (`noConsole: "error"` with explicit keep-console overrides) |
| Complete workspace coverage classification & per-tier touched-package line coverage (**T1 80% / T2 70% / T3 50%**) | **Enforced** (policy) / **Progressive ratchet** (floors) | `scripts/coverage-policy.json`, `scripts/check-coverage-policy.mjs`, `scripts/check-coverage.mjs` |
| `noExplicitAny: "error"` (98/100 packages), `noUnusedVariables: "error"` (79/100 packages), and `useNamingConvention` (32/100 packages) with shrinking legacy exemption lists | **Progressive ratchet (Enforced ceiling)** | `biome.json` + `scripts/check-standards.mjs` ratchet ceiling (new packages admit at `"error"`, exemptions may only shrink) |

### B. Downstream application contracts (`template-sveltekit` & consumer apps)

| Rule | Status | Gate / Mechanism |
|---|---|---|
| Node `>=26.0.0`, pnpm `>=11.13.1`, Vite 8 + `oxc.decorator`, lockstep semver `^0.81.x` (`workspace:*` forbidden) | **Enforced** (templates) / **Advisory** (external) | `scripts/verify-template-packed-exports.test.mjs`, [`PROJECT_REQUIREMENTS.md`](./PROJECT_REQUIREMENTS.md) |
| Application-owned composition, one app per platform shell, design-time cookbooks | **Progressive ratchet** for known dependencies, review for behavior | [ADR 0007](https://github.com/happyvertical/smrt/blob/main/docs/adr/0007-framework-and-application-boundaries.md), `pnpm check:new-surface` |
| `vitest.config.ts` with `smrtVitestPlugin()`, `*.test.ts` + `*.spec.ts`, matching `testTimeout === hookTimeout`, `biome.json`, and `test`/`lint`/`format-check` scripts | **Enforced** (templates) / **Advisory** (external) | [`TESTING_STANDARD.md`](https://github.com/happyvertical/smrt/blob/main/TESTING_STANDARD.md), `packages/template-sveltekit/template/` |
| Local features isolated in `src/lib/modules/<domain>/` with zero `$app/*` / `$env/*` in models/services and `src/lib/objects/index.ts` barrel | **Enforced** (`smrt doctor --check`) | `smrt doctor --check`, `smrt-dev-mcp` `review-smrt-project`, [§13](#13-downstream-application-module-organization--extraction) |

### C. Shared cross-boundary contracts (monorepo & downstream)

| Rule | Status | Gate / Mechanism |
|---|---|---|
| Numeric schema literals (`= 0` integer, `= 0.0` decimal); money in integer minor units; rates as decimals; hydrated integers JS-safe | **Enforced** (rates) / **Progressive ratchet** (money) | `smrt-dev-mcp` `numeric-precision-rate` (`error`) & `numeric-precision-money` (`warn` while legacy fields migrate) |
| Every `required: true` field declares `requiredFor`; minimal-row model & service tests pass | **Enforced** (monorepo) / **Advisory** (downstream) | `scripts/check-required-reasons.mjs`, `@happyvertical/smrt-vitest/minimal-row` |
| No hand-written application SQL DDL; runtime verifies schema + migrate fingerprint and never auto-creates tables | **Enforced** | `scripts/check-hand-written-ddl.mjs`, `verifyPersistenceTable()`, `smrt db:migrate`, `smrt doctor --db` |
| Instantiate models via `collection.create()` / `ObjectRegistry.resolveEffectiveConstructor()`, never direct `new Model()` | **Enforced** (monorepo) | `scripts/check-direct-model-construction.mjs` |
| Extend serialization via `transformJSON()` (never `toJSON()`); `@field({ sensitive: true })`; guarded JSON string helpers | **Enforced** / **Advisory** | `SmrtObject` serialization contract, code review |
| `@foreignKey` intra-package, `@crossPackageRef` cross-package; `SmrtJunction` / `SmrtHierarchical` / `SmrtPolymorphicAssociation`; native UUIDs on PG/DuckDB | **Enforced** | Scanner/schema generator + `smrt-dev-mcp` relationship checks |
| Fail-closed `api`/`mcp`/`cli` allowlists, explicit `@TenantScoped` on concrete classes, `allowCrossTenant` required for cross-tenant loads | **Enforced** | `APIGenerator`, `SmrtObject.assertRelatedTenant()`, `findCliApiCoherenceViolations` |
| Canonical field UI hint `@field({ ui: { widget } })` (`ui: { format }` deprecated) & `@happyvertical/smrt-ui` design tokens | **Enforced** | Scanner UI metadata validator, `check-smrt-token-vocabulary.mjs` |

---

## Appendix A: monorepo baseline snapshot

Current baseline as of the `0.81.x` standards ratification (#6619):

- **Toolchain floor**: Node `>=26.0.0`, pnpm `>=11.13.1` (`pnpm@11.25.0`), TypeScript `6.0.3`, Vite `8.3.x` (`oxc.decorator` with `legacy: true` and `emitDecoratorMetadata: true`), Vitest `4.1.x`, Svelte `5` (uniform UI peer floor `^5.57.0`), SvelteKit `3.x`, Biome `2.5.3`.
- **Workspace inventory**: `100` packages under `packages/*` (`93` public packages published to npm under `@happyvertical/*`, including `4` deployable applications/services `app-shell`, `vault-relay`, `smrt-playground`, and `smrt-workbench`; plus `7` private gate, stub, or native packages excluded from `.changeset/config.json`: `bundle-gate`, `gnode`, `mcp-conformance-fixture`, `smrt-android`, `smrt-ios`, `smrt-ios-cloud-session`, `smrt-mobile`) and `2` internal host workspaces (`packages/smrt-playground/host`, `packages/smrt-workbench/host`) = `102` workspace members (`93` publishable packages coordinated in `.changeset/config.json` at `0.81.x`).
- **Structural gates active on `main`**: `check:standards` (99/99 passing), `check:readmes` (101/101 passing), `check:package-dag`, `check:no-smrt-peers`, `check:new-surface` (`surface-ledger.json` + graduation gate on new packages), `check-coverage-policy.mjs` + `check:coverage` (`scripts/coverage-policy.json`), `check:node-roots`, `check:agents-chain` (32 KiB cap across 102 chains), `audit:policy` (`audit-policy.json`), `svelte-check-a11y.mjs`, token/layer checks, `check-required-reasons.mjs`, `check-hand-written-ddl.mjs`, `check-generated-knowledge-untouched.mjs`, and `knowledge:check --strict`.
- **Tracked progressive ratchets**:
  - Per-tier line-coverage `pending` / `interimFloor` uplift in `scripts/coverage-policy.json` (`scripts/check-coverage-policy.mjs`) and [`PRODUCTION_READINESS.md`](./PRODUCTION_READINESS.md);
  - `biome.json` per-package `noExplicitAny: "error"` expansion (mandatory for all newly admitted packages) and `useNamingConvention` / `noUnusedVariables` ratchets;
  - Browser-bundle Node-import ratchet in `packages/bundle-gate/src/browser-gate/expected-failures.ts`.

---

## Appendix B: rationale for changes

A few of the rules above remove something that's currently in the repo. Justification:

**Why kill per-package `SPEC.md` / `ARCHITECTURE.md`**: They drift. `core/ARCHITECTURE.md` is 970 lines and has not been updated in line with the registry refactor tracked by #1003. `assets/SPEC.md` is 473 lines and predates the `content_assets` ownership migration tracked by #1057. Living architectural documentation belongs in `docs/content/architecture/` where it gets reviewed alongside code changes, not buried in package directories where readers don't think to look.

**Why force `repository.directory`**: GitHub renders package READMEs from this field. Without it, packages on the GitHub registry show no source link and contributors cannot navigate from the registry to the code.

**Why exports condition order matters**: Node's resolution picks the first matching condition. If a consumer imports the package and `import` matches before `types`, TypeScript silently falls back to `dist/index.js` for type info, which provides no types. The bug is invisible until a downstream user complains about losing autocomplete.

**Why mandate `createPackageConfig`**: Hand-written vite configs duplicate ~80 lines of boilerplate per package and drift independently. Build targets, externals, and DTS settings that should be uniform are not. The base config is the only viable lever for a coordinated change (e.g. swapping the bundler).

**Why `smrtVitestPlugin()` is non-negotiable**: It generates the manifest at vitest startup. Without it, tests pass that should fail (because cross-package classes aren't loaded) and tests fail with "No field metadata" for reasons that look like a bug in user code. The framework's own foundation packages currently violate this; they should be the first to fix it.

### Declaration packaging

TypeScript 6.0.3 emits source-shaped `.d.ts` and declaration maps. The build
extends each package's build config (or ordinary tsconfig), disables workspace
source aliases, and resolves dependency types through public built exports.
The shared emitter normalizes relative TypeScript module references to explicit
runtime suffixes (`.js`, `.mjs`, or `.cjs`) and resolves directory imports to
their index files during declaration emit. TypeScript generates declaration maps
from that transformed tree, keeping navigation aligned with the original source.
Explicit runtime suffixes, asset references such as `.svelte` and `.json`, and
bare package imports retain their specifiers. Each package must declare
dependencies used by its published types. The
compiler gets explicit Node types; path mappings use relative `./` targets
without deprecated `baseUrl`.

`createPackageConfig` creates type re-export entry files for named JS entries
whose source path differs. Svelte components still use `svelte-package`;
application-only routes and generated application registration are excluded
from library declaration inputs. Ambient declarations remain compiler inputs;
global augmentations stay in their original modules with the imports they need.

Validate packaging with `node scripts/verify-package-types-exports.js <package>`
and real packed-consumer TypeScript checks with `skipLibCheck: false`. The
emitter regression tests run in `pnpm test:ci-scripts`; packed consumers must
exercise both documented ESNext/Bundler and NodeNext resolution, including
inherited public methods and assertions that reject accidental `any` types.

After `pnpm build`, run `node scripts/verify-packed-declarations.mjs` to compile
real core, profiles, inventory, and their workspace dependency tarballs in both
consumer modes with declaration checking enabled. The fixture installs those
tarballs without links to producer dependencies or undeclared development types.
Packing runs normal lifecycle hooks in a separate temporary producer workspace,
so a prepack rebuild cannot delete live build outputs used by parallel tests.
Selected workspace dependency links resolve to copied producers; installed external tools
are reused without permitting pnpm to relink the live installation. The consumer
remains separate, with no ancestor `node_modules` or producer dependency links.
Set `SMRT_PACKED_EVIDENCE_DIR` to retain prepack logs, install metadata and tarball evidence.

SDK declaration portability requires the repair released in SDK v0.102.1
([SDK #1285](https://github.com/happyvertical/sdk/issues/1285)), which the workspace
now selects. The isolated consumer preserves the project's public registry
routing without copying credentials. `SMRT_PACKED_OVERRIDES` may name a JSON file
of explicit candidate SDK tarball overrides for integration testing; that proof
does not establish support for the default published dependency graph. Passing
emitter fixtures alone is also insufficient.
