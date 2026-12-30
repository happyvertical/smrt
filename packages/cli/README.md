# @happyvertical/smrt-cli

Developer CLI for the smrt framework. Provides introspection, code generation, database management, and auto-generated CRUD commands for smrt objects.

It is an operator tool: every command runs in process with the database access
of its configuration, has no signed-in caller, and checks no model permission.

## Installation

```bash
pnpm add -D @happyvertical/smrt-cli
```

For package validation, `pnpm --filter @happyvertical/smrt-cli typecheck`
checks both CLI source and all `src/**/*.test.ts` / `src/**/*.spec.ts` fixtures.
The test project uses the repository's test-only TypeScript settings in
`tsconfig.test.json`; production declarations remain under
`tsconfig.typecheck.json`.

## Commands

### Introspection

| Command | Description |
|---------|------------|
| `smrt introspect` | Discover smrt objects in project and node_modules |
| `smrt introspect --verbose` | Include detailed field information |
| `smrt objects` | List all registered smrt objects |
| `smrt schema <object>` | Show detailed schema for an object |
| `smrt status` | Show system status (database, AI, registry) |
| `smrt doctor` | Run the umbrella project-health diagnostics (aliases: `check`, `diagnose`) |
| `smrt doctor --packages [--json]` | Check declarative package mounts, `smrt-package.json` descriptors, `consumer.packages`, and `.smrt/manifest.json` parity (ADR 0003) |
| `smrt add <pkg> [--preset <name>] [--grant <slug>] [--plan \| --apply]` | Plan or apply declarative package installation and `smrt.config.ts` wiring (ADR 0003) |
| `smrt remove <pkg> [--keep-dependency] [--plan \| --apply]` | Plan or apply declarative package removal and prune `.smrt/manifest.json` without dropping database data (ADR 0003) |
| `smrt users:grant-installation-owner --user-id <id> [--main-tenant-id <id>]` | Make an existing member of the main tenant an owner of the installation (see the smrt-users README) |
| `smrt doctor --update-permission-baseline` | Record today's hand-written permission checks in `smrt-permission-baseline.json`, or drop the fixed ones |

`smrt doctor` reports project-health and integration problems. Noun-scoped
validators such as `smrt db:validate` retain their narrower contracts; do not
use a generic `smrt validate` command as a second project-health entry point.
Artifact consumers must still verify their own inputs and fail closed—running
`doctor` is an observability aid, not a prerequisite for safe loading.

To inspect the same generation-snapshot contract used by the Vite plugins:

```bash
smrt doctor \
  --generation-snapshot .ci/smrt-generation-snapshot.json \
  --generation-snapshot-sha256 "$SMRT_GENERATION_SNAPSHOT_SHA256" \
  --generation-snapshot-provenance "$GITHUB_SHA" \
  --generation-snapshot-source-root "$GITHUB_WORKSPACE"
```

The four snapshot options are atomic: supplying any one requires all four.

### Database

| Command | Description |
|---------|------------|
| `smrt db:status` | Show pending schema changes and classify failed migration history |
| `smrt db:migrate` | Apply pending migrations and record the build schema fingerprint. All or nothing: if any change would lose or invent data, or a package seen last time is not loaded, it applies none and says what it held back ([guide](agents/db-migrate-all-or-nothing.md)) |
| `smrt db:migrate --confirm-recompute <table>.<column>` | Make one ordinary column calculated although stored values differ from the expression; they are replaced and the run records it. Without it the conversion applies only when no stored value changes, and otherwise stops naming the count and example rows. Repeat for each column |
| `smrt db:migrate --confirm-removed-package <name>` | Confirm that a package seen by the last migrate was removed on purpose. Repeat for each package. `--apply-unblocked` no longer exists |
| `smrt db:migrate --confirm-retire-table <table>` | Retire a table its package declares retired although the live table matches none of the declaration's definitions (`table.retire-mismatch`). Exact table name, no patterns; repeat for each table. Rows, dependents and declarations still stop; the confirmed differences are recorded in the migrate record |
| `smrt db:migrate --force-migration <exact-id> [--force-migration <exact-id>...]` | Force one or more exact generated migrations in one atomic batch while preserving every other guard |
| `smrt db:migrate-uuid` | Convert schema-declared UUID text columns to native PostgreSQL uuid after data has been remapped |
| `smrt db:migrate-int8` | Widen legacy pre-#2373 int4 columns to BIGINT after reviewing the maintenance-window preflight |
| `smrt db:migrate-ledger-accounts [--dry-run]` | Move smrt-ledgers accounts out of the pre-#3098 shared `accounts` table into `ledger_accounts` (PostgreSQL; run before `db:migrate`, which it leaves to add the foreign keys — see the smrt-ledgers README) |
| `smrt db:migrate-qualified-names [--dry-run] [--tenant <id>] [--force]` | Rewrite stored deprecated qualified names (`@smrt({ previousQualifiedNames })`) to current names. Opt-in, idempotent, tracked in `_smrt_backfills`; `smrt doctor --db` counts what remains (#3338) |
| `smrt db:drop-framework-base-tables` | One-time removal of the five framework-base tables (`smrt_objects`, `smrt_classes`, `smrt_collections`, `smrt_hierarchicals`, `smrt_polymorphic_associations`) orphaned by #2644; refuses if any target table has rows, an unexpected shape, or an inbound foreign key |
| `smrt db:drop-framework-base-tables --dry-run` | Print the drop plan (tables and companion indexes) without executing |
| `smrt db:diff` | Show schema differences without generating migration files |
| `smrt db:rollback` | Roll back the last migration by executing its recorded DOWN script; refuses when no DOWN script exists |
| `smrt db:rollback --mark-only` | Record-only: mark migrations rolled back without running any DOWN script (schema untouched) |
| `smrt db:history` | Show migration history with active-vs-superseded failure classification |
| `smrt db:permissions --dry-run` | Plan the declared PostgreSQL role permission contract |
| `smrt db:permissions --apply --expected-fingerprint <hash>` | Explicitly apply a reviewed permission plan |
| `smrt db:validate` | Validate configured PostgreSQL permissions or JSON database integrity |

For separate migration-owner, runtime, and monitoring roles, see the
[PostgreSQL permissions guide](../../docs/content/postgres-permissions.md).
`doctor --db` includes read-only permission diagnostics when configured.
It also lists roles that lack a catalogued `<collection>.read`, which generated
reads require: a warning for the built-in roles, information for custom ones. It
warns of grants and denials on an earlier permission name (`work_orders.update`)
that were not repeated on the one the routes check (`workorders.update`).

File-backed SQL/TypeScript migration generation is not supported. smrt schema
migrations are manifest-driven; model schema with smrt objects and apply changes
with `smrt db:migrate`.

Use `--force-migration <exact-id>` for a known checksum, failed, or interrupted
migration that is safe to retry. Repeat the flag to recover multiple verified
IDs in the same atomic invocation:

```bash
smrt db:migrate \
  --force-migration create_table_commissions \
  --force-migration create_table_referral_links
```

Each selector must be one exact generated migration ID. Comma-separated lists,
wildcards, empty values, and combining exact selectors with global `--force`
are rejected, as are IDs absent from the current generated migration batch.
Duplicate exact IDs are normalized to one selection. Unrelated checksum,
failed, and running records remain fail-closed even when the atomic batch
reconciles live schema drift. Global `--force` remains available by itself for
backward compatibility but intentionally overrides guards for the whole pending
batch.

### Audited PostgreSQL timestamp conversion

`timestamp without time zone` values do not carry enough information for smrt
to infer their original instant. After auditing every historical writer,
database default, trigger, and raw SQL path, an operator may confirm that the
legacy values are UTC wall times and include the exact opt-in:

```bash
smrt db:migrate --postgres-timestamp-legacy-timezone UTC
```

The option has no default and rejects every value other than `UTC`. On
PostgreSQL, `db:migrate` first converts framework-owned `_smrt_*` timestamp
columns before migration-tracker bootstrap, then converts manifest-owned
columns to `timestamptz` with `USING column AT TIME ZONE 'UTC'`. This preserves
the proven UTC instants. It is not safe for a database with any local-time
writer; use an application-owned, provenance-aware migration in that case.
Rehearse against a restored clone and keep a verified backup because type
upgrades have no automatic down migration. `smrt db:diff
--postgres-timestamp-legacy-timezone UTC` previews manifest-owned changes;
`smrt db:migrate --dry-run --postgres-timestamp-legacy-timezone UTC` also
queries and prints the read-only `_smrt_*` conversion plan without initializing
the tracker or writing to the database.

Empty text blocks those conversions too: `''` (or whitespace) is not a
timestamp, JSON document, or integer. When the manifest and live columns are
both nullable, opt in to storing it as NULL:

```bash
smrt db:diff --empty-text-as-null      # preview; notes how many values become NULL
smrt db:migrate --empty-text-as-null
```

It covers `text` -> `timestamptz`, `jsonb` and integer conversions. Any other
value that does not convert still blocks, and NOT NULL columns are never
changed. For `timestamptz` and `jsonb` the diff probes the column first: without
the flag the blocking advisory names the empty-text count. `text` -> integer is
not probed at diff time: the conversion is listed as executable (with the note
"empty-text value(s), if any, become NULL" under the flag), and a value that is
not an integer only fails when `db:migrate` applies it, rolling the batch back.
`db:status` and `db:history` take the same flag, so they assess the same
convergence. Separately, `--postgres-timestamp-legacy-timezone=UTC` converts a
legacy `text` timestamp with `NULLIF(…, '')` / `'null'` → NULL even without
`--empty-text-as-null` (a NOT NULL column still fails at ALTER time).

### Code Generation

| Command | Description |
|---------|------------|
| `smrt generate-mcp` | Generate MCP server from registered objects (aliases: `generate-mcp-server`, `mcp`) |
| `smrt generate-types` | Generate TypeScript declarations from manifest (alias: `generate-declarations`) |
| `smrt generate-routes` | Generate SvelteKit API routes (aliases: `routes`, `generate:routes`) |
| `smrt generate-register` | Generate `.smrt/register.js` from discovered packages (aliases: `register`, `generate:register`) |

Generation commands are hyphenated. `generate-routes` and `generate-register`
also answer to a colon alias for backward compatibility; `generate-mcp` and
`generate-types` do not.

`smrt generate-mcp` writes `.smrt/mcp-server/index.js` by default and emits
JavaScript for a `.js` target, so `node .smrt/mcp-server/index.js` runs it
directly. Ask for a `.ts` target to keep the annotated TypeScript for `tsx` or
Node's type stripping:

```bash
smrt generate-mcp --output-path .smrt/mcp-server/index.ts
```

The generated server is always an ES module, so a `.cjs`/`.cts` output path is
rejected. It imports `@modelcontextprotocol/server`, `@happyvertical/smrt-core`,
and `@happyvertical/smrt-config` at runtime (plus `@happyvertical/smrt-jobs` for
task actions and `@happyvertical/smrt-tenancy` for tenant-scoped objects), so
those have to be resolvable from the project you run it in — under pnpm's strict
layout that means declaring them, not relying on the CLI's own dependencies.

The server speaks stdio and knows no caller: it acts for whoever starts it, with
the database access of its environment. `SMRT_MCP_PERMISSIONS` (comma-separated
slugs) states what the caller holds: `<collection>.read` to read,
`<collection>.create`, `.update`, `.delete` or `.<action>` to write, and the
permissions of any protected fields it may return. An empty value grants none.
Unset, it runs as a trusted operator, checks no permission, and prints one
warning to stderr at startup.

### Agent onboarding and discovery

```bash
smrt onboard
smrt onboard --format json
smrt catalog:browse --category recipe
smrt catalog:search "background work"
smrt catalog:suggest "read rows from an XLSX workbook" --format json
```

`smrt onboard` gives a short, versioned overview of smrt concepts, project layout,
starter workflows, and package guidance. The catalog commands take `--format
markdown|json`, `--layer smrt|sdk|workspace`, `--category
package|recipe|cookbook|component|surface|intent|capability`, and `--limit` per
category. Components are domain models, and surfaces are declared interfaces.
Use `smrt catalog:suggest` with no idea to see suggestions from the current
catalog.

The project index supplies installed package versions, guides, recipes, and
surfaces. The catalog fills in other smrt packages from the running CLI's
shipped release. The SDK and smrt intent matches use Dev MCP's shared lookup.
These commands work offline. Update the CLI to update its shipped smrt catalog.
Catalog output identifies project evidence and release provenance separately and
reports missing catalog data. Declared surfaces and public bindings require
runtime authorization before use. Run `smrt docs:agents` to refresh the project's
long-form guidance.

### Documentation

| Command | Description |
|---------|------------|
| `smrt docs:agents` | Generate `.agents/smrt-framework.md` for consumer projects |
| `smrt docs:claude` | Deprecated compatibility alias for `.claude/smrt-framework.md` |
| `smrt dev:knowledge-index --format markdown\|json` | Print the deterministic smrt + SDK knowledge index |
| `smrt dev:knowledge-check --format markdown\|json` | Check agent knowledge freshness |
| `smrt dev:knowledge-diff --format markdown\|json` | Show changed files and affected package experts |
| `smrt knowledge:review-context --scope project\|local\|package\|sdk\|installed --package <name> --format markdown\|json` | Build a model-ready domain review prompt bundle |
| `smrt knowledge:architecture-context --scope project\|local\|package\|sdk\|installed --package <name> --format markdown\|json` | Build a model-ready domain architecture prompt bundle |

`docs:agents` includes package AGENTS guidance and lists linked module files by
source path; it does not read or embed their bodies. Use
`smrt docs:agents --complete` for a complete authored reference. The deprecated `docs:claude`
alias supports the same flag and retains its historical output path.
Regenerate snapshots after moving the project or updating dependencies so the
local source paths remain current.

`docs:agents` also installs the `smrt-catalog` agent skill into
`.claude/skills/` and `.agents/skills/` so an agent consults the knowledge
catalog before hand-rolling infrastructure. Pass `--no-install-skills` to skip
it. A copy you edited (the generated marker removed) is never overwritten.

In a pnpm monorepo, run `smrt docs:agents` at the workspace root (or from any
member): packages are collected from every member's `node_modules`, and the
framework file, knowledge bundle and skills are written at the root. A package
installed at different versions is listed once with each version. Pass `--here`
to document only the current directory.

`docs:agents` also keeps a short block between `<!-- smrt:agents:begin -->` and
`<!-- smrt:agents:end -->` in the root `AGENTS.md` (created when absent, with a
`CLAUDE.md` importing it only when that is absent too), pointing agents at the
intent index and the framework reference. Only the text between the markers is
ever rewritten; a damaged marker pair is refused with a warning. Pass
`--no-agents-block` to skip it; `--dry-run` prints it on stderr.

The export stays current without anyone remembering it: `smrt app install`
refreshes it, `smrt app dev` refreshes a missing or stale bundle (skipped when
`CI` is set or `SMRT_AGENT_DOCS=off`), `smrt app build` only prints a warning
and writes nothing, and `smrt doctor` has an "Agent knowledge" section. Agent
docs never fail or change the exit status of those commands.

Review and architecture prompt bundles include package guidance and modules
matched by file or focus hints. Add `--complete` to either context command to
include every module for the selected packages. These commands still build the
knowledge index; documentation snapshots use lightweight package discovery.

### Configuration

| Command | Description |
|---------|------------|
| `smrt config:export` | Export agent config for SSG |
| `smrt export` | Export data in various formats |
| `smrt deploy:check [file]` | Check the Compose file as a deployment declaration (`x-happyvertical` contract). `--image service=ref@sha256:…` (repeatable) or `--deploy` checks a release; `--json` for tooling |
| `smrt deploy:chart-values [file] --inputs <json>` | Render the declaration and image digests as `smrt-app` chart values on stdout |
| `smrt init` | Initialize smrt in an existing SvelteKit project |
| `smrt cookbook validate <file\|url>` | Check a cookbook against cookbook/v1 and the recipe manifests |
| `smrt cookbook apply <file\|url> [dir]` | Seed an app with the CLI-bundled SvelteKit template, app-owned model allowlist, and smrt packages pinned to the CLI release (`--into`, `--template`, `--dry-run`, `--no-install`, `--runtime-composition`) |
| `smrt kitchen [dir]` | Serve the planner on localhost, chat to a cookbook, **Send to kitchen** applies it into `dir` (`--planner`, `--template`, `--no-open`, `--no-install`) |
| `smrt cookbook graduate` | Stage explicit app composition from an existing bundled host build. See the [graduation guide](agents/cookbook-apply.md#graduate-an-existing-bundled-host). |
| `smrt kitchen apply <url\|file> [dir]` | same as `cookbook apply`: takes a cookbook file or cookbook URL |
| `smrt desktop bundle --out <dir>` | Bundle a built app with its pinned Node sidecar for a desktop target: `--app`, `--target`, `--bridge`, `--features`, `--max-size`, `--measure`, `--offline`, `--json`. Exit codes: 0 ok, 2 usage, 3 invalid input, 4 provenance, 5 verification, 6 size budget, 7 child failed, 8 io. See the `@happyvertical/smrt-desktop` README |
| `smrt desktop build --bundle <dir> --out <dir>` | Build an UNSIGNED installer from a `smrt desktop bundle` output with the Tauri wrapper shipped in `@happyvertical/smrt-desktop`: `--app`, `--target`, `--smoke`, `--json`. Needs the pinned Tauri CLI and Rust. Exit codes: 0 ok, 2 usage, 3 invalid input, 5 verification, 7 child failed, 8 io. See "Building an installer" in the `@happyvertical/smrt-desktop` README |

`smrt export` reads the `export` section of `smrt.config.js`. A listed type that
is not registered fails the command (non-zero exit, naming the type) instead of
skipping the file. A file listing several types that share one table (STI)
exports the union of their columns (absent columns are NULL; `_meta_type`
distinguishes rows); set `fields: 'common'` on the file to keep only the
columns every type has. A column marked `exported: false` for any listed type is
never emitted for that type's rows, even when another listed type exports it:
the value is NULLed per row from the `_meta_type` discriminator (the export
selects it even when `_meta_type` is not an output column). If a row's type
cannot be matched to a listed type, or an excluding type has no discriminator,
the export fails naming the field and types rather than publishing the column.
`include` whitelists cannot re-enable an `exported: false` field.

`smrt init` updates an existing SvelteKit application's `package.json` with the
direct dependencies its generated source and default MCP server require:
`@happyvertical/smrt-core`, `@happyvertical/smrt-config`, and
`@modelcontextprotocol/server`. It also adds `@happyvertical/smrt-cli` as a
development dependency so the generated project can run `smrt generate-mcp`.
Run the project's package-manager install command after initialization. Existing
versions are preserved; smrt workspace projects receive `workspace:*` ranges and
consumer projects receive the CLI's published release line.

The generated `src/lib/server/smrt.ts` exports only `runtime` (`classOptions()`
and `getCollection()` over `DATABASE_URL`/`DATABASE_TYPE`), which generated API
routes call per request; it no longer exports the deprecated
`getCollection`/`getSmrtConfig` accessors. To adopt the full application
runtime, replace that object with `createSmrtSvelteKitRuntime()` from
`@happyvertical/smrt-app-runtime/sveltekit` and mount its `handle`/`init`.

### Dispatch

| Command | Description |
|---------|------------|
| `smrt dispatch:list` | List dispatch messages |
| `smrt dispatch:process` | Process pending dispatches |
| `smrt dispatch:retry` | Retry failed dispatches |
| `smrt dispatch:cleanup` | Clean up old dispatch records |

### Git Integration

| Command | Description |
|---------|------------|
| `smrt git:init` | Configure JSON-aware merge driver for data files |
| `smrt merge-json <base> <ours> <theirs>` | Manual JSON merge (called by git automatically) |

### Scaffolding

| Command | Description |
|---------|------------|
| `smrt app:create <name>` | Create a new smrt application from a template (requires an installed template package such as `@happyvertical/smrt-template-sveltekit`, a `github:` repo, or a local path when outside the monorepo) |
| `smrt app:list-templates` | Show available application templates |
| `smrt gnode create <name>` | *(Deprecated alias for `smrt app:create`)* |
| `smrt gnode list-templates` | *(Deprecated alias for `smrt app:list-templates`)* |
| `smrt playground init` | Scaffold package or app playground modules |
| `smrt playground dev` | Run the shared or local playground host |
| `smrt playground list` | List discovered playground entries and modes |

### Playground

| Command | Description |
|---------|------------|
| `smrt playground init` | Scaffold package or app playground files |
| `smrt playground dev` | Run the shared workspace host or local app playground |
| `smrt playground list` | Show discovered playground modules and preview entries |

### MCP Apps packaging

`smrt mcp-apps validate` accepts fixed-URL OpenAI authentication metadata under
`mcpServers.<name>.extensions["com.openai"].auth` in `mcp.json`. For a server
using Client ID Metadata Documents, set `type` to `oauth`, declare HTTPS
`authorizationUrl` and `tokenUrl` endpoints, and set `client` to
`{ "mode": "cimd" }`. Keep credentials out of the package. See the
[OpenAI OAuth configuration reference](https://developers.openai.com/plugins/build/plugins#oauth-configuration-reference).

### Application operations (`smrt app`)

Operational commands for a generated smrt application, run from the
application root. They replace the template's copied `scripts/*.mjs`, so an
app's `package.json` scripts are one-liners:

```json
{
  "dev": "smrt app dev",
  "build": "smrt app build",
  "preview": "smrt app start",
  "db:migrate": "vite build && smrt app migrate",
  "app:setup": "smrt app setup",
  "app:doctor": "smrt app doctor",
  "worker": "smrt app worker task",
  "worker:schedule": "smrt app worker schedule"
}
```

| Command | Description |
|---------|------------|
| `smrt app install [--local-password-policy]` | Local: setup, start, and open owner onboarding under one operation lock |
| `smrt app setup [--local-password-policy]` | Build, run `smrt db:migrate` explicitly, and prepare the private owner-onboarding handoff |
| `smrt app recover [--user-id <id>] [--owner-tenant <slug>]` | Local: issue a single-use link for the owner: setup while unclaimed, sign-in once an owner exists. `--user-id` names one of several owners |
| `smrt app start` / `stop` | Local: run the production build on loopback; readiness is proven by app id, process instance, and configuration fingerprint |
| `smrt app doctor` | Secret-free findings (`invalid-runtime-profile`, `unsafe-local-bind`, `runtime-path-unavailable`, `migration-required`, …); exits 1 on any error (default operation) |
| `smrt app open` | Open the app, or the pending onboarding launch file |
| `smrt app backup [--encrypted] [destination]` | Local: copy the validated data root to a new private directory outside the checkout; `--encrypted` writes one encrypted snapshot file instead and needs a vault key provider, which the stock binary does not yet supply ([format](agents/encrypted-snapshots.md)); any other `-`/`--` option is refused rather than taken as a path. Refused on Windows for the local profile (`WindowsOperatorCopyUnsupportedError`) until the destination has custody |
| `smrt app backup --encrypted --target <name>` / `smrt app backups targets\|list\|prune\|status` | Local: store the encrypted snapshot on a configured local directory, your own Google Drive, or the vault relay (needs the `backup.vault` entitlement); retention per target; configuration holds no secrets and credentials come from an injected credential store ([targets](agents/backup-targets.md)). `status` shows the vault head's fingerprint, to compare on two devices, and checks the relay's history against this device's; it exits 1 when that needs attention |
| `smrt app export [--encrypted] [path]` / `import <path>` | Logical, asset-aware bundle (carries the app shell's user app when present; refuses while a draft is open), optionally as an encrypted snapshot; import takes a plaintext bundle and requires an empty target (deployed: `SMRT_MAINTENANCE_MODE=true`). Local `export`/`import` are refused on Windows like `backup`; deployed ones are not |
| `smrt app restore-latest [--discard-local] [--replace-installation] [--origin-retired] [--expect-head <fingerprint>] [--accept-unverified-head] [--recover]` | Local: replace the data root with the vault account's latest snapshot; the replaced root is kept beside it. `--discard-local` is needed when this device wrote after its last backup, for example offline while another device took over ([recovering](agents/backup-targets.md)). A follower cannot restore while the primary holds a live lease (`lease_held`). A head that does not extend the history this device has seen is refused. On a new device pass the fingerprint another device shows as `--expect-head`; `--accept-unverified-head` continues although a newer snapshot is missing ([history checks](agents/encrypted-snapshots.md)) |
| `smrt app vault-adopt --yes [--expect-head <fingerprint>] [--accept-unverified-head]` | Local: record the vault position of an install that has an account but no `vault-sync.json`, after authenticating the latest snapshot. Replaces nothing; local data counts as unpublished |
| `smrt app prune [--keep <n>] [--older-than-days <d>] [--yes]` | Local: delete data roots that restores replaced. Without `--yes` it only lists them |
| `smrt app migrate` | Establish local storage custody, then `smrt db:migrate`, under the operation lock |
| `smrt app worker [task\|schedule]` | Deployed: imports `.smrt/runtime/register.js`, then runs the jobs runner until SIGTERM. The kind defaults to `task`; any other value is a usage error before anything starts |
| `smrt app dev\|build\|vite [args]` | Run the app's installed Vite with `.env` loaded (shell wins); `build` validates `./mcp-apps` first |

Production persistence and task/schedule workers require the last migrate record
to match the build's stamp, bundled with the app's generated registration
(`.smrt/build-schema.js`); a process without it reads the project manifest in
its working directory or `SMRT_BUILD_MANIFEST`. Finish `smrt db:migrate` before starting new code.
An old copy that restarts after migrate will not start, and rolling code back
without the database also refuses startup. `SMRT_ALLOW_UNMIGRATED_START=1` is a
logged emergency override. Development warns once. `NODE_ENV=test` and databases
made by `getTestDatabase()` are exempt. Deprecated `db:setup` is only for
development/test fixtures; it does not stamp a whole-build record.

**Windows (smrt#4837).** The local runtime opens its SQLite database on
Windows through `@happyvertical/sql`'s `windowsCustody.verify` (the runtime's
own Windows custody rule), so `install`, `setup`, `recover`, `start`, `stop`,
`open`, `migrate`, `token` and `doctor` are no longer refused for the local
profile. `backup`, `export` and `import` still are
(`WindowsOperatorCopyUnsupportedError`), for a different reason: their
destination relies on POSIX modes that Windows ignores, so a copy would inherit
the destination folder's ACL. Deployed profiles are not refused: a deployed
`export`/`import` writes to the operator's chosen path with no mode guarantee,
and deployed `backup` is delegated to the operator. Unverified on a real
Windows host until one green `windows-latest` run is recorded on smrt#4837.

**Replaced data roots.** Each restore keeps the previous root as
`.<name>.previous-*` beside the live one. It is a full plaintext copy, including
the installation seed and local secrets, so treat it like the live data root.
Nothing expires on its own; `prune` keeps the newest one and removes others set
aside more than 30 days ago.

Success output is JSON on stdout; a failure is one JSON envelope on stderr,
never containing secret values, with exit code 1 unless it is a vault condition
below. Vault failures carry the condition in `runtimeCode` (generated object
commands print `{ "ok": false, "code": "must_restore_first" }`).

| Exit | Code | Exit | Code |
|---|---|---|---|
| 20 | `must_restore_first` | 34 | `candidate_invalid` |
| 21 | `lease_held` | 35 | `installation_mismatch` |
| 22 | `publish_in_progress` | 36 | `location_retired` |
| 23 | `lease_lost` | 37 | `custody_unusable` |
| 24 | `vault_lease_lost` | 38 | `writer_lost` |
| 25 | `account_superseded` | 39 | `revoked_device` |
| 26 | `relay_error` | 40 | `rotation_pending` |
| 30 | `vault_not_configured` | 41 | `generation_too_old` |
| 31 | `local_writes_pending` | 42 | `account_state_unavailable` |
| 32 | `no_snapshot` | 43 | `relay_inconsistent` |
| 33 | `downgrade_refused` | 44 | `position_exists` |
| 45 | `newer_snapshot_missing` | 48 | `chain_unverified` |
| 46 | `chain_missing` | 49 | `head_mismatch` |
| 47 | `chain_forked` | | |
| 50 | `subscription_lapsed` | 53 | `account_mismatch` |
| 51 | `retention_expired` | 54 | `position_unrecorded` |
| 52 | `stale_sequence` | | |

The same values are exported as `VAULT_EXIT_CODES`. The same primitives (operation
lock, writer lease, state root, artifact-path custody, portability) are
importable without side effects from `@happyvertical/smrt-cli/app`. Contract
details: [agents/app-commands.md](agents/app-commands.md).

On macOS, `/tmp` commonly links to `/private/tmp`. Local setup rejects symbolic
links in state/data path components and reports the rejected component. For an
isolated trial home, first inspect and trust the intended directory, then select
its canonical spelling explicitly, for example
`HOME=/private/tmp/my-owned-trial-home pnpm app:setup`. Use that same home for
later app commands and the running app. Select a canonical `SMRT_DATA_DIR` too
if overriding data storage. The directories must still meet ownership,
permissions, and source-tree separation checks; resolving a link is not proof
that its target is trusted. The runtime never automatically trusts symlinks.

Apps with the runtime's [installation password policy](../app-runtime/README.md#password-policy-for-a-new-local-installation)
should add `--local-password-policy` to their existing `app:setup` and
`app:install` scripts. This establishes custody during CLI-first installation.
The flag takes no password material. Running it against an existing root
whose password key is unavailable does not generate a replacement.

### Auto-Generated Object Commands

For each registered smrt object, the CLI generates:

| Pattern | Description |
|---------|------------|
| `<object>:list` | List objects with filtering and pagination |
| `<object>:get <id>` | Get object by ID or slug |
| `<object>:create` | Create new object (interactive) |
| `<object>:update <id>` | Update existing object |
| `<object>:delete <id>` | Delete object |
| `<object>:<method> <id>` | Custom methods exposed via `cli: { include: [...] }` |

`create` and `update` apply the same write policy as the generated REST routes
and MCP tools in every input mode (`--from-file`, interactive, flags): fields
outside `api.writable`, `readonly` fields and server-managed keys (`id`,
`tenantId`, timestamps) are dropped.

Custom methods on smrt objects are auto-discovered from manifests. Method parameters become CLI options (camelCase to kebab-case).

## Usage

```bash
# Discover what s-m-r-t objects are available
smrt introspect

# Generate an MCP server
smrt generate-mcp

# Scaffold a package playground definition
smrt playground init

# Inspect discovered playground entries
smrt playground list

# Run a custom method on an object
smrt agent:research abc123 --query "AI safety"

# Generate agent context for downstream projects
smrt docs:agents

# Deprecated compatibility alias for Claude Code output
smrt docs:claude

# Check deterministic agent knowledge freshness
smrt dev:knowledge-check --changed --strict --format markdown
smrt dev:knowledge-check --strict --format json

# Build downstream domain context for local/manual model review
smrt knowledge:review-context --scope package --package content --format markdown
smrt knowledge:architecture-context "tenant-aware publishing workflow" --format json

# Inspect discovered package playground modules
smrt playground list
```

## UI Surfaces

The CLI treats UI surfaces as three separate contracts:

- `./svelte` for reusable components
- `./playground` for preview metadata consumed by `smrt playground`
- package-local page shells when a package needs its own dev pages

For this release, packages only need `./svelte` and `./playground` as public UI contracts. Package-local page shells can exist for dev workflows without becoming a published package standard.

See [docs/ui-surfaces.md](../../docs/ui-surfaces.md) for the full convention.

## Configuration

The CLI uses `@happyvertical/smrt-config` (cosmiconfig). Configuration is optional -- sensible defaults apply.

```javascript
// smrt.config.js
export default {
  packages: {
    cli: {
      entryPoint: './dist/index.js',  // default: auto-detect from package.json
      database: {
        type: 'sqlite',               // 'sqlite' | 'postgres'
        url: './data.db'              // default: ':memory:'
      },
      format: 'table',                // 'table' | 'json' | 'yaml' | 'plain'
    }
  }
};
```

### Database precedence

Every `db:*` command resolves its database once, at startup:

1. `packages.cli.database.url` from any config layer — an explicit project
   setting always wins, so a stray shell `DATABASE_URL` never retargets it.
2. `DATABASE_URL`, with the engine from the config's `database.type`, else
   `DATABASE_TYPE` (`sqlite` | `postgres`), else the URL scheme
   (`postgres://` / `postgresql://` → postgres, anything else sqlite). An
   unsupported `DATABASE_TYPE` disables this step with a warning.
3. The `:memory:` default, which schema commands refuse.

`smrt app setup` and `smrt app migrate` hand `smrt db:migrate` the profile's
database through step 2, so an application does not forward
`DATABASE_URL` in its own config. The rule is smrt-config's
`resolveCliDatabaseConfig()`, which `smrt-dev-mcp` uses too.

### Entry Point Discovery

The CLI loads smrt objects from your project entry point:
1. Explicit `entryPoint` in config
2. `package.json` exports `['.'].import` or `['.']`
3. `package.json` `main` field
4. Fallback: `./dist/index.js`

### Manifest Discovery

The CLI auto-discovers smrt manifests from:
- **Project root**: `dist/manifest.json`, `dist/static-manifest.js`, `.smrt/manifest.json`, and other standard locations
- **Installed packages**: scans `node_modules/@happyvertical/smrt-*` for manifest files

If compiled classes cannot be loaded, the CLI falls back to manifest-only mode (introspection and code generation work, but CRUD and custom methods do not).

## Dependencies

- `@happyvertical/smrt-core` -- ORM, manifest, code generation
- `@happyvertical/smrt-config` -- configuration loading
- `@happyvertical/smrt-app-runtime` -- local storage custody and runtime composition for `smrt app`
- `@happyvertical/smrt-scanner` -- AST scanning for metadata extraction

Runtime cookbook gating is opt-in through
[smrt-core runtime exposure](../core/agents/runtime-exposure.md). Generated
manifest operations keep their AOT declarations, but live offerings and calls
must also pass the current tenant's cookbook and host preference gate.
