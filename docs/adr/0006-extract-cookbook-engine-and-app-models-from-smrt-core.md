# ADR 0006: Extract `cookbook/engine` and `app-models` from `smrt-core`, declarative domain migration hooks, and deterministic plain-Node worker registration

- Status: accepted (phase-1 module boundaries, transition metadata, and plain-Node TypeScript-source worker compilation implemented in [#6628](https://github.com/happyvertical/smrt/issues/6628))
- Date: 2026-12-30
- Issue: [#6628](https://github.com/happyvertical/smrt/issues/6628) (parent [#6618](https://github.com/happyvertical/smrt/issues/6618))
- Related ADRs: [ADR 0003 (`smrt add` & `smrt-package.json`)](0003-smrt-add-declarative-package-install.md)

## Amendment of 2026-12-31

[ADR 0007](0007-framework-and-application-boundaries.md) supersedes the proposal
to publish the mutable editor as `smrt-app-models`. The existing boundary
contains legacy code until removal. Design-time cookbook commands remain
eligible for framework ownership under the normal admission rules. The
worker registration and migration hook decisions still apply.

## Context

`@happyvertical/smrt-core` has grown to 44 `package.json#exports` subpaths spanning three distinct architectural responsibilities:

1. **ORM & Transport Kernel**: `SmrtObject`, `SmrtCollection`, `ObjectRegistry`, field/class decorators, schema/migration planners, and REST/MCP/CLI transport primitives.
2. **Headless Cookbook Command Engine (`./cookbook/engine`)**: A pure, deterministic command state machine (`createCookbookEngine`, 20 commands, atomic batches, undo journal, localized receipt projections, and JSON-Schema tool descriptors) used by `smrt-planner`, `smrt kitchen mcp`, and opt-in host tooling. It executes zero SQL, touches zero `ObjectRegistry` state, and depends only on `@happyvertical/smrt-types`, browser-safe `./cookbook` validation, and pure presentation convention helpers (`ui-metadata`).
3. **Mutable Runtime App-Model Editor (`./app-models`)**: A Node-only runtime customization subsystem (`createAppModelEditor`, `migrateAppModelStorage`, `_smrt_app_model_changes` durable CAS history, live DDL migration orchestration, and runtime subtype replacement) used only by multi-step customizable application hosts, never by standard AOT-compiled SMRT packages or plain workers (`./app-engine`).

Two adjacent boundary problems surfaced alongside the `smrt-core` surface audit:

- **TypeScript-source provider gap in plain-Node workers (`.smrt/runtime/register.js`)**: Under `#3092`, `.smrt/register.js` guards workspace packages whose ESM `import` condition resolves to `.ts`/`.mts`/`.cts`/`.tsx` behind `const SMRT_VITE_RUNTIME = Boolean(import.meta.env)` so plain-Node CLIs (`smrt db:migrate`) keep manifest schemas without crashing on undecorated TypeScript inside `node_modules`. However, `buildWorkerRegistration()` (`packages/core/src/vite-plugin/worker-registration.ts`) compiles `.smrt/runtime/register.js` *using Vite* (folding `Boolean(import.meta.env)` to `true`) while `createWorkerRegistrationExternal()` externalized every bare package specifier. Consequently, `.smrt/runtime/register.js` emitted raw `import("@scope/ts-provider")` calls that crashed when executed by a deployed plain-Node task/schedule worker.
- **Hardcoded domain migration commands in `@happyvertical/smrt-cli`**: `packages/cli/src/commands/` owns three domain-specific maintenance migrations — `db-migrate-ledger-accounts.ts` (`@happyvertical/smrt-ledgers`), `db-upgrade-commerce-money.ts` (`@happyvertical/smrt-commerce`, plus `checkCommerceMoneyPreconditions()` invoked directly by `db:status`), and `db-migrate-agent-schedule-slugs.ts` (`@happyvertical/smrt-agents`) — forcing `@happyvertical/smrt-cli` to carry domain-specific knowledge and direct workspace dependencies (`smrt-ledgers`, `smrt-agents`) in the framework CLI.

## Decision

### 1. Phased extraction of `@happyvertical/smrt-cookbook-engine` and `@happyvertical/smrt-app-models`

We split the two non-ORM composition subsystems out of `@happyvertical/smrt-core` along strict acyclic DAG boundaries while preserving backwards-compatible transition re-exports in `@happyvertical/smrt-core` across the `0.x` minor line:

```mermaid
flowchart LR
  types["@happyvertical/smrt-types"]
  engine["@happyvertical/smrt-cookbook-engine"]
  core["@happyvertical/smrt-core (ORM & Transport Kernel)"]
  appModels["@happyvertical/smrt-app-models"]

  types --> engine
  types --> core
  engine --> core
  core --> appModels
  engine --> appModels
```

#### Boundary rules enforced immediately (`#6628`)

1. **`src/cookbook/engine/**` (`SMRT_COOKBOOK_ENGINE_BOUNDARY` -> `@happyvertical/smrt-cookbook-engine`)**:
   - Browser- and Node-safe pure module boundary.
   - Must **never** import `ObjectRegistry`, `SmrtObject`, `SmrtCollection`, `node:*` built-ins, `@happyvertical/sql`, `@happyvertical/ai`, or `src/generators/**`.
   - Permitted imports are restricted to relative `./*` engine modules, pure `./cookbook` document validators (`../validate.js`, `../naming.js`), pure string-convention helpers (`../../ui-metadata.js`), and `@happyvertical/smrt-types`.
2. **`src/app-models.ts` & `src/cookbook/model-{editor,history,models}.ts` (`SMRT_APP_MODELS_BOUNDARY` -> `@happyvertical/smrt-app-models`)**:
   - Node-only mutable runtime schema editor layered *above* `@happyvertical/smrt-core` and `@happyvertical/smrt-cookbook-engine`.
   - Consumes public `smrt-core` seams (`registerRuntimeModel`, `migrateSmrtSchemas`, `ObjectRegistry`, `runtime-exposure`) rather than private ORM internals.
   - Must **never** be imported by `@happyvertical/smrt-core` root (`.`), `./browser`, or the worker leaf `./app-engine`.
3. **Semver-safe transition schedule**:
   - **Phase A (landed in `#6628`)**: Codify `SMRT_COOKBOOK_ENGINE_BOUNDARY` and `SMRT_APP_MODELS_BOUNDARY` metadata, transition JSDoc annotations, and CI static import-boundary tests (`issue-6628-core-subsystem-boundaries.test.ts`) so no new ORM coupling can enter either subsystem.
   - **Phase B (dedicated package publication)**: Publish `@happyvertical/smrt-cookbook-engine` and `@happyvertical/smrt-app-models` (with `surface-ledger.json` graduation entries and consumer migrations in `smrt-planner`, `smrt-cli`, and `app-runtime`), turning `@happyvertical/smrt-core/cookbook/engine` and `@happyvertical/smrt-core/app-models` into thin `@deprecated` re-export shims (note: `@happyvertical/smrt-core` can re-export `@happyvertical/smrt-cookbook-engine` directly; `@happyvertical/smrt-core/app-models` delegates via lazy dynamic/CJS bridge or moves callers first so `core -> app-models` never creates a workspace build cycle).
   - **Phase C (next major release)**: Retire the deprecated `@happyvertical/smrt-core/cookbook/engine` and `@happyvertical/smrt-core/app-models` subpaths once all internal and downstream consumers import the dedicated packages.

### 2. Deterministic plain-Node worker loading for TypeScript-source providers

Plain-Node background workers import `.smrt/runtime/register.js` produced by `buildWorkerRegistration()`. We establish a deterministic two-case rule matching `generation-snapshot.ts` and `consumer-plugin`:

1. **Direct / project-resolvable TypeScript-source providers**:
   - In `createWorkerRegistrationExternal(aliases, projectRoot)` (`packages/core/src/vite-plugin/worker-registration.ts`), bare package specifiers that resolve under ESM `import` conditions to TypeScript source (`resolvesToTypeScriptSource(id, importerDir || projectRoot)`) return `external = false`.
   - Vite/Rollup compiles those TypeScript modules (including relative `.js` -> `.ts` resolution and Oxc legacy `@smrt()` decorator lowering) directly into `.smrt/runtime/register.js` (and `.smrt/runtime/chunks/*`), while keeping `@happyvertical/smrt-core` and all compiled JavaScript packages external so the worker process shares a single live `ObjectRegistry`.
2. **Un-hoisted transitive-only TypeScript-source providers (`importSmrtDependency`)**:
   - Transitive providers not resolvable from `projectRoot` are loaded via `importSmrtDependency(specifier, providerPackageName)` using runtime `node:module` `registerHooks` and `import(/* @vite-ignore */ ...)`, which Rollup cannot bundle and plain Node cannot execute when `specifier` points to `.ts` source with `@smrt()` decorators.
   - `buildWorkerRegistration()` inspects `.smrt/register.js` before bundling and **fails the build deterministically** with an actionable error naming both `specifier` and `providerPackageName`, instructing the author to either publish compiled JavaScript exports or declare `specifier` as a direct dependency so the worker compiler can bundle its constructors.
3. **`generation-snapshot.ts` compatibility**:
   - When `smrtConsumer` runs against a verified `SmrtGenerationSnapshotOptions` bundle, `loadVerifiedSmrtGenerationSnapshot()` supplies the dependency manifest while `generateRegistrationFile()` and `buildWorkerRegistration()` resolve installed provider targets against `projectRoot`, preserving identical fail-closed worker semantics.

### 3. Evaluation of domain-specific migration commands in `@happyvertical/smrt-cli`

#### Current state audit

| CLI Command (`packages/cli/src/commands/`) | Owning Domain Package | CLI Coupling Today | Retirement Window |
| --- | --- | --- | --- |
| `db:migrate-ledger-accounts` (`db-migrate-ledger-accounts.ts`) | `@happyvertical/smrt-ledgers` (`planLedgerAccountsTableMove`, `migrateLedgerAccountsTable`) | Forces `@happyvertical/smrt-ledgers` into `packages/cli/package.json` `dependencies` | Until `OLDEST_SUPPORTED_RELEASE` passes `#3098` shared-`accounts` split |
| `db:upgrade-commerce-money` (`db-upgrade-commerce-money.ts`) | `@happyvertical/smrt-commerce` (`findCommerceMoneyUpgradeNeeds`, `upgradeCommerceMoney`) | Dynamic `importConsumerPackage('@happyvertical/smrt-commerce')`, **plus** `checkCommerceMoneyPreconditions()` hardcoded inside `db:status` | Until `OLDEST_SUPPORTED_RELEASE` passes `#4021` money-v2 cutover |
| `db:migrate-agent-schedule-slugs` (`db-migrate-agent-schedule-slugs.ts`) | `@happyvertical/smrt-agents` (`planAgentScheduleSlugMigration`, `migrateAgentScheduleSlugs`) | Forces `@happyvertical/smrt-agents` into `packages/cli/package.json` `dependencies` (also used by dispatch/agent commands) | Until `OLDEST_SUPPORTED_RELEASE` passes canonical schedule-slug backfill |

#### Why not delete them blindly in P2.3

- Existing runbooks, operator error messages (e.g., `COMMERCE_DATA_NEEDS_UPGRADE` explicitly instructs operators to run `smrt db:upgrade-commerce-money`), and `smrt db:status` preconditions depend on these exact command names and exit codes.
- Moving them without a declarative discovery contract would either break `db:status` precondition checks or require eagerly importing every installed SMRT package on every CLI invocation.

#### Ratified target contract (extending ADR 0003 `smrt-package.json`)

Rather than adding ad-hoc plugin code loaders, domain maintenance migrations and `db:status` preconditions belong in an optional `migrations` block on `smrt-package.json` (ADR 0003), discovered without executing package code until invoked:

```json
{
  "migrations": {
    "commands": [
      {
        "name": "db:upgrade-commerce-money",
        "export": "./migrations",
        "plan": "findCommerceMoneyUpgradeNeeds",
        "run": "upgradeCommerceMoney",
        "engines": ["postgres", "sqlite"],
        "description": "Upgrade pre-v2 commerce money documents once (#4021)."
      }
    ],
    "preconditions": [
      {
        "id": "commerce-money-upgrade",
        "export": "./migrations",
        "check": "checkCommerceMoneyPreconditions",
        "whenTableExists": "invoices"
      }
    ]
  }
}
```

**Execution sequence**:
1. Add optional `migrations.commands` and `migrations.preconditions` to `0003-smrt-package.schema.json` and `SmrtPackageDescriptor` (`@happyvertical/smrt-types`).
2. Have `smrt db:status` and `CLIGenerator` discover `migrations` descriptors from installed `consumer.packages` (via `./smrt-package.json`), invoking `check` only when `whenTableExists` matches.
3. Migrate `smrt-commerce`, `smrt-ledgers`, and `smrt-agents` to declare their descriptors (dropping `@happyvertical/smrt-ledgers` from `packages/cli/package.json` direct dependencies while keeping thin deprecated fallback aliases for one minor cycle).

## Consequences

- **Positive**:
  - `src/cookbook/engine` and `src/app-models` have CI-enforced import boundaries today, preventing new ORM coupling ahead of physical package extraction.
  - Plain-Node background workers (`.smrt/runtime/register.js`) now execute `@smrt()` constructors from direct TypeScript-source workspace providers out of the box and fail fast at build time on un-hoisted transitive TypeScript-source providers.
  - Domain maintenance migrations have a clear, non-breaking path out of `@happyvertical/smrt-cli` via ADR 0003's `smrt-package.json` descriptor without risking operator regressions on `COMMERCE_DATA_NEEDS_UPGRADE` or `db:status`.
- **Trade-offs**:
  - Bundling direct TypeScript-source providers into `.smrt/runtime/register.js` embeds those provider classes in the application's worker bundle (whereas compiled JavaScript packages remain external in `node_modules`). Because `@happyvertical/smrt-core` itself remains external, all bundled and external classes still share the single `globalThis` `ObjectRegistry` instance.
