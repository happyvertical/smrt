# Shared app engine (`src/engine/`)

Runs a person's own smrt app from a versioned JSON definition. The host
(`AppHost`) owns the version history (through a `VersionStore`) and the data
directory; the app itself runs in a worker thread with its own registry and
`app.db`. Every definition change starts a fresh worker (the registry only
adds) and swaps it in once it is ready. The engine must not import SvelteKit,
`#lib`, or anything under `src/lib`.

## Rules

- **Approval gate.** `RISKY_COMMANDS`, `isRiskyCommand` and `isRiskyTool` live
  in `commands.ts`. `execute` throws `ApprovalRequiredError` for a risky
  command without `approved: true`; `callAppTool` does the same for
  `<model>_delete`, and `rest` for `DELETE`. Approval carries reviewed mutation counts: the plan is recomputed inside the
  execute queue and growing load/extract/merge, calculation, field-removal or type-conversion counts require a fresh decision before writes.
- **SQLite on Windows ARM64.** The engine opens the same `app.db` through
  the SQL SDK's secure built-in SQLite driver. App Runtime prepares private
  NTFS directories and checks their ACLs, database files and SQLite sidecars.
  The rule applies to live, draft, rehearsal, report and portable-restore
  connections, and to snapshot and backup copies. Windows x64 uses LibSQL.
  Android uses built-in SQLite with its existing app-private root. The worker
  inherits only the Runtime custody allowlist for Windows OS inputs, matched
  case-insensitively.
- **Queue.** Work inside the change queue must call `callApp`, never `onApp`
  (which awaits the queue): the old `clean_up` deadlock.
- **Migrations** (`app-runtime.ts`) run in one transaction in the new worker,
  reading through the transaction handle. Destructive ones retire the old worker
  first and restart the old definition if the new one fails. They hold no SQL
  that names a database: column types, storage families and the few differing
  statements come from the dialect (see "Database" below). Copies, snapshots and
  publish differ per database (see "PostgreSQL copies, snapshots and publish").
- **app.db is runtime-managed.** The engine builds app.db's schema itself
  (`_app_meta.version` is its record); core's migrate never runs on it. So
  `AppRuntime.boot` declares the handle with core's
  `declareRuntimeManagedDatabase` right after its one `getDatabase` call, and
  core's production startup check does not ask app.db for a migrate record.
  Tables are still checked. Every app.db the engine touches is opened there:
  live, draft copies, publish rehearsal and the read-only report worker. Open
  app.db nowhere else; `scripts/check-runtime-managed-databases.mjs` allows the
  call only in `app-runtime.ts`; that check runs only inside this repository, so
  outside it the declaration is the app author's explicit, logged choice (core
  logs each handle's declaration once at `info`, and exports the function from
  `@happyvertical/smrt-core/migrations` only). `production-start.test.ts` boots the engine
  with `NODE_ENV=production`.
- **Column storage.** No column-type history: re-adding a field checks the real
  column's storage family. Text defaults can be `''`, so counts and archives use
  `IS NOT NULL AND <> ''`. Renames do not rewrite method code; the plan lists
  `affectedMethods`.
- **App subclass rule.** `enableRecipe('profiles')` adds the app model
  `Profile` (`extends` the shipped class). Its fields are nullable columns on
  the shipped `profiles` table (STI). Never subclass `ProfileType` (its
  subclass would get its own table). Creating a Profile find-or-creates the real
  `person` `ProfileType`.
- **Package recipes (#6516).** Besides `profiles` (written into
  `recipe-catalog.ts`), an app may turn on the recipes of the SMRT packages its
  host offers: `HostOptions.packages` (package names, resolved from
  `packagesFrom`). See "Package recipes" below. The engine names no package.
- **Sandbox** (`sandbox.ts`): QuickJS, pure function over a copy of the data.
  Everything crossing the boundary is JSON text. Limits: time, memory, a small
  stack (128 KB), 1000 writes, 1 MB output, 8 MB input. QuickJS's own `Function`
  accepts a body that closes the wrapper, so the sandbox compiles the body
  (compile-only, never run) inside three different nestings and refuses one that
  does not stay inside its function (`bodyShapeProblem`; fuzz-tested in
  `sandbox-shape.test.ts`). The desktop's in-process executor and the public
  `checkSyntax`/`runMethod` also ask V8 to parse the body (`v8BodyProblem`, in
  `method-executor.ts`); the sandbox itself and every hosted path never hand
  user text to V8. What a run returns is hostile input (S1, #5779): the result
  and writes are walked iteratively (depth 64, 200,000 values, finite numbers)
  before anything clones them across a thread, error text is cut to 500
  characters and cleaned, and an app worker's reply the host cannot read
  (`messageerror`) fails every pending call and stops the thread rather than
  leave the call, and the app's changes behind it, waiting for ever.
  Writes are validated and a `VACUUM INTO` snapshot is taken before
  they are applied (#5185; a dump file on PostgreSQL, #5187). Method runs are atomic and serialized per app
  (`AppRuntime.runMethod`): one method at a time; the sandbox reads each
  model (at most 1000 rows; more fails the call naming the model, never
  truncates); the data is then re-read and all writes applied in one
  transaction that rolls back on any failure, so a failed method leaves
  nothing behind and the owner has nothing to recover. If the data changed
  between the read and the write (an edit outside methods) the method re-runs
  (3 retries). The snapshot stays as a pre-write undo point (a `.db` file on SQLite, a
  `.pgdump` file on PostgreSQL; `AppHost.restoreSnapshot` puts a dump back). On a PostgreSQL SERVER the
  write transaction first takes `SHARE ROW EXCLUSIVE` on every model table
  (`dialect.writeLock`, sorted, so other connections' writes wait until it
  ends) and only then re-reads and compares; embedded databases have the one
  connection already. A write that holds another table's row lock while
  waiting on ours can deadlock: the server aborts one, the method reports
  "none applied" and can be run again.
  `setMemoryLimit` does not bound large single allocations in this build, and the
  interrupt handler is polled only every ~10,000 operations, so the WebAssembly
  heap itself is capped (`SANDBOX_HEAP_PAGES`, 128 MB): a memory bomb stops in
  ~0.2 s instead of allocating 2 GB.

## Package recipes (#6516)

An app turns on a recipe a SMRT package declares and runs the package's own
operations. The package declares; the engine mounts it with no code written
for that package.

- **Catalog** (`recipe-catalog.ts`). `installRecipePackages(names, from)` runs
  on the host thread (from `AppHost.open`, for `HostOptions.packages`). It reads
  each package's `manifest.json` through its `./manifest` export and adds one
  `RECIPES` entry per `recipes[]` item. It never imports the package. An entry
  holds: `tables` (every model table of the package and of the offered packages
  it builds on, in link order), `models` (the recipe's models whose `api` is not
  `false`, each with `replaces: true` and `actions` = the package's
  `api.include` less its `api.exclude`; the recipe's own narrowing in
  `options[model].exposure.api` counts too, so a model the recipe closes is a
  kept table and an excluded action is refused), `modules` (file URLs of the modules that register those
  classes, worked out from the package's own `exports`), `requires`,
  `requiresAny`, and `operationSurface` (`[module URL, export name]`, from the
  recipe's `static operationSurface`), and `declared` (the manifest entry's
  id, models, prerequisites and `relationships`, for core's resolver).
- **Only the app that uses it loads it.** The handle passes the entries of the
  recipes a definition has on to its worker (`workerData.recipes`), and
  `AppRuntime.register` imports those modules through `package-import.ts`, the
  one engine file allowed a non-literal import (`entry-graph.test.ts`; it
  refuses a URL that is not in the catalog). `worker-loads.test.ts` proves an
  app with no package recipe loads no package, though the host offers them.
- **What a host offers is its own.** The catalog is the process's; each
  `AppHost` keeps the names it was opened with. Every worker it starts (the
  app, a draft, a preview, a template being read) goes through `newWorker`,
  which refuses a recipe of a package this host does not offer as an unknown
  recipe, whatever a stored version, a template or a backup says is on.
  `importUserApp` takes the same `packages` for the receiving host.
- **Turning one on.** `enableRecipe` adds an empty app model per recipe model
  (`extends` the shipped class). `toRuntimeModel` registers it with core's
  `replaces`, so the app model takes the shipped model's place in the worker's
  registry: one list, one table, written by the package's code and read by the
  app, and the agent can still add fields and methods (the app-subclass rule).
  What a recipe needs first (`requires`, `requiresAny`) is named in the refusal,
  never picked. An app that already has a list of the same name is told to
  rename it. Undoing it removes the app models and keeps the tables and rows,
  so turning it on again finds the same stock and receipts.
- **Tables the package keeps to itself** (a model with `api: false`, the rest
  of a catalogue the app did not turn on) are created but get no app model. On
  PostgreSQL they get a tenant policy that only the owner passes
  (`applyRuntimeModelPolicies` `kept`). A second recipe of the package can give
  such a table a list with no change to a column, so the check that skips
  rewriting policies also reads which side each table's policies are written
  for.
- **Record writes.** A package list allows the record actions its `api.include`
  names. Any other create, update or delete is refused ("kept by its package")
  on every way in: the record calls, method writes, generated tools and REST
  (405), `loadRecords`, `mergeRecords`, `extractModel` and template records
  (`packageWriteProblem`). The fields an app added are the app's: `update` and a
  method may set those. The generated REST routes and tools are the package's
  declared surface and do not change, the added fields included.
  A recipe that is on may also keep a list another recipe brought (manifest
  `keeps`, `keptByRecipe`): market sales with stock keeps Orders and order
  lines, so a posted sale changes only through the sale's operations, which
  move its stock. Then no record action is allowed on that list, whatever its
  own recipe allows; the app's own added fields stay the app's. A list of a
  class the kept one extends shows the same rows (every contract, the orders
  among them), so it is kept with it; a sibling's list (agreements) is not.
  Lists of one table answer on one REST route: the route takes no change
  while any of them refuses it.
- **Operations.** `host.packageOperations(principal)` lists what the caller may
  run; `host.packageOperation(principal, recipe, operation, input, { approved })`
  runs one. `authorize.ts` lets it through only for a recipe the definition has
  on (never a guest); the runtime needs a signed-in user who is the owner or
  holds the operation's `permission`; an unknown operation answers like a
  refused one. The worker imports the recipe's `operationSurface` export, calls
  it with the engine's `RecipeSurfaceFactoryHost` (the acting profile is
  none: the engine keeps users, not a Profile row for each, and a user id is
  never put in a profile field; only a signed-in user gets this far, so none
  means a person with no Profile row; `allowUnattributed: true`, because the
  engine names the person in its own record, "Who ran it" below: without it a
  package refuses a caller with no Profile; `requireTransaction: true`), and
  invokes the operation through core's
  `createOperationSurface` with a `permit` that re-checks tenant, caller and
  permission. Everything it writes is one transaction (`tx`), under the write
  lock and the app's row caps (`checkGrowth`), in the app's tenant. A
  `destructive` operation needs `approved`. It is refused while changes are
  waiting or in a draft (`changes_waiting`), like `postSale`. The package's own
  refusal message is passed on; an unexpected failure under it keeps the
  engine's own error.
  A refusal of the package's keeps its code: the caller gets an `EngineError`
  whose `details.code` is the package's `conflict`, `invalid`, `not_found` or
  `unavailable` (`PackageRefusalError` in the worker). Each listed operation
  also carries `idempotent`, `secretFields` and `form` (the form its package
  wrote for it, from the definition's `forms`, kept only when it names an
  operation of the same recipe).
- **What the host offers.** `host.packageRecipes()` reads the catalog on the
  host thread, with no worker call and no package loaded: every recipe of the
  offered packages with `on`, `requires`, `requiresAny`, whether it publishes
  operations, and for each of its lists the record changes it allows from
  outside its operations (`actions`: none for a list its package keeps, with
  `keptBy` naming the recipe when another recipe that is on keeps it).
- **One operation that needs another's** (`package-door.ts`). A sale takes
  stock: Commerce's `postMarketSale` calls Inventory's `issue`. The engine
  does not join them itself. It hands the source operation SMRT's own
  coordinator (`@happyvertical/smrt-app-runtime/recipe-transactions`, the same
  one the SvelteKit mount uses), on the engine's open `tx`, so both packages'
  writes commit or roll back together. What the source may call is what
  core's `resolveRecipeRelationships` verifies, inside the transaction of
  every call, from three things: the manifests of the recipes that are on
  (`Recipe.declared`: offers, bindings, emits, triggers), the surfaces the
  door mounted, and the owner's approved settings. The door derives the
  resolver's catalog and cookbook from those manifests and the definition's
  recipe list; nothing is stored for it. A recipe that still waits for its own
  approval does not hold another up: when the whole app does not resolve, the
  door resolves the source with the recipes whose own binding is not approved
  yet left out. A recipe being on is the approval of
  which recipes work together (one provider per binding; two resolve to
  nothing and the operation answers unavailable), and the consuming recipe's
  declared `triggers` are all its operation may call. The called operation
  needs its own permission too: a user who may post a sale but not issue
  stock is refused. The engine's record of who ran it names the source
  operation only. `factoryHost.check` asks every recipe that is on and
  publishes operations, not only the one running.
- **Approved binding settings** (`db/package-bindings.ts`, table
  `_app_package_bindings`). What a binding needs before it works (for a sale
  that takes stock: `{ locationId, skuUnits }`) is the business's own data,
  changes as products are added and is read in the operation's transaction,
  so it is rows, not part of the definition. `host.packageBindings(owner)`
  lists the bindings of the recipes that are on with what is saved;
  `host.approvePackageBinding(owner, recipe, binding, settings)` saves what
  the consuming package's own `bindings[id].normalize` and `validate` accept
  (checked on the app's records, in one `tx`), one row per recipe and
  binding. Owner only (`authorize.ts` and the host), refused while changes
  are waiting. The engine never reads inside the settings. Until they are
  saved the operation answers that the owner has to finish setting up. The
  table is made, restored and stamped with the engine's record of package
  operations (same statements list, same presence check, same portable
  call), and travels in a backup.
- **Who ran it** (`db/package-operations.ts`, table `_app_package_operations`).
  A package's records name a Profile and the engine has none for a user
  (#6527), so the person is named here: one row per request that a package
  operation with an `effect` other than `read` accepted, with recipe,
  operation, the request's
  replay key, the signed-in user's id, an empty `profile_id` (for #6527) and
  the time as ISO text. It is written on the operation's own `tx` after the
  package answered: a refused operation, or one the row caps take back,
  leaves none. The replay key is the string `operationId` in the input of an
  operation its package marks `idempotent`, where it has one (core's
  `HostOperationDefinition` says so; an operation idempotent by nature, like
  setting a value, has none); the same user sending it to the same operation again adds no row
  (unique index on recipe, operation, key and user, `ON CONFLICT DO
  NOTHING`), a request without one is a row each time. A row says "this
  user's request ran", not "this request wrote": whether it was a replay is
  the package's knowledge. A second user replaying the first user's key gets
  a row of their own even where the package wrote nothing (Inventory keeps
  one receipt per request; Products one per user, so there the second does
  write). For one key the earliest row is the request that wrote first. The
  table is made at a writable boot of an app with a package on, by the
  statements in `Dialect.packageOperationsDDL`, only when the table or its
  index is missing (`packageOperationsPresent`): making an index needs the
  table's owner even when the index exists, so a boot that found both runs
  no statement (`runtime-rls.postgres.test.ts` boots a role-bound app whose
  tables an earlier login made). An import that finds the table missing (the
  app had no package on at the backup, so the target's boot did not make it)
  makes it with the same statements, never from the backup's column
  descriptors (`PortableDb.createPackageOperations`): the unique index is
  there from the import on, and a later boot with a package on again runs no
  statement. It is the app's data: it travels in a backup like any table (its
  tenant column follows "A backup never names the app's tenant", and a SQLite
  boot puts the app's tenant on its rows with the package's own,
  `adoptUntenantedRows`), is not counted by the row caps, has no screen and
  no worker operation, and grants nothing. On a PostgreSQL server it carries
  no row policy, like the engine's other `_app_*` tables (`_app_meta`, the
  document ledger): one schema holds one app. Tests read it from a backup
  (`package-recipes.test.ts`) and from the file (`package-backup.test.ts`).
- **Tenant on SQLite.** Every operation runs in `tenantScope` on SQLite too:
  package code refuses to post without a tenant and stamps what it writes. An
  app's own SQLite models still carry no tenant column. `adoptUntenantedRows`
  gives the app's tenant, at every boot, to shipped-table rows that carry none
  or another's (nobody else's rows live in the file).
- **Core's own tables are made before the first operation.** Package code
  uses core's framework tables (`runOnce` keeps its claims in
  `_smrt_run_once_claims`). Core makes them the first time a model is used on
  a database and then remembers, per worker, that it did. Made inside an
  operation that is refused they would be rolled back while core still
  counted them as made, and every later operation would fail on a missing
  table. So on SQLite, in an app with a package on, `runOp` makes that first
  use itself (`readyCoreTables`): once per worker, before its first operation
  of any kind and outside any transaction. Not at boot: an import boots the
  engine on an empty database and then restores those tables from the bundle.
  A brokered database gets them at boot, as before; an app with no package on
  is left as it was. The cause is in core (the memo outlives a rollback).
  The path that needs it today is a package operation refused first (tested);
  every other operation uses a model outside a transaction first, so doing it
  before any operation is a guard against a later path changing that order,
  and no test tells the two apart.
- **A backup never names the app's tenant.** The stamp is the engine's, a
  desktop app runs in its installation's tenant (or `desktop`, which is not a
  UUID), and no export caller says which tenant is the app's. So both
  `PortableDb` sides treat a shipped table alike: `tenant_id` stays a column of
  the bundle, always reads as none, and every row written gets the target's
  tenant; nobody else's rows live in an app's file or schema. (An app's own
  `u_*` tables have the column on PostgreSQL only: there it is left out and
  stamped, as before.) Two kinds of table keep their tenant as data
  (`keepsTenantAsData`, `db/portable.ts`): core's own `_smrt_*`, and the
  official-document ledger `_app_document_*`. The ledger's keys start with
  the tenant and each issued document stores the tenant it was issued in, so
  a bundle carries the value and an import puts it back; stamped with
  another tenant, a restored app would not find its series and would hand
  out a number twice (`package-backup.test.ts`). A ledger restored into a
  different tenant is therefore not found there, as before this rule
  existed. An app with people or a package on moves between SQLite
  and PostgreSQL and between tenants (`portable-export-postgres.test.ts`). A
  bundle an earlier version exported from a PostgreSQL app with people on
  carries a tenant in that column and no longer verifies: export it again. A
  package that keys its own records by the tenant (Inventory's receipts) keeps
  them, but in another tenant an operation id from before the move is a new
  one. Every function that reads, writes or checks a bundle
  (`exportUserApp`, `importUserApp`, `verifyUserApp`, `inspectUserApp`,
  `migrateUserAppToPostgres`, `downgradeUserAppToSqlite`) takes the host's
  `packages` and learns their recipes first: a package's tables are read
  through its manifest (which table a list is, which columns are JSON), and
  the catalog is the process's, so a process that has opened no app yet
  knows only what it is told (`package-cold-start.test.ts`). Without them an
  app with a package recipe on is refused by name (an export: "which this
  host does not offer"; an import or a migration: an unknown recipe, the
  migration before a schema is made), never read as something else. No
  caller in the shell or the CLI passes them yet: that comes with the
  product's own list of packages.
- **Row rights.** On a PostgreSQL server with the app's roles, an operation's
  permission is not yet a right to the rows it writes (#6517): only the owner
  can post. `runtime-rls.postgres.test.ts` shows both. On SQLite and the
  role-less PGlite harness nothing enforces rows, so the permission is enough.
- **Packed worker.** The single-file worker carries its own copy of core, so a
  package loaded beside it would register in a second registry. `enableRecipe`
  and `spawn` refuse a package recipe there with a plain message
  (`assertPackageLoadable`). Products that ship the packed worker cannot offer
  packages until the bundle can carry or share them.
- **Backups and templates.** `exportUserApp` carries every table, the package's
  own and the record of who ran its operations included, so a restored app
  replays an old request as a replay and adds no second row for the same
  user. A template
  carries models and their records, never that record. A
  template cannot carry or write the records of a list a package keeps: export
  with records refuses when there are any, import refuses them.
- **Drafts.** A draft is opened with the packages its app's host offers
  (`forkDraft` passes `packages` and `packagesFrom` on), so a draft of an app
  with a package on starts, and a draft can turn another offered recipe on.
- **A write that names no field.** An update of a list a package keeps is the
  app's own only when it names at least one field the app added; one that
  names none would still save the row, so it is refused like any other.
- Tests: `package-recipes.test.ts` (SQLite and brokered PGlite),
  `package-backup.test.ts`, `package-cold-start.test.ts`,
  `runtime-rls.postgres.test.ts`, `worker-loads.test.ts`, `entry-graph.test.ts`.

## Generated transactions

Format 1 definitions can carry an optional `transactions` list. Each binding names
a sale, order, invoice or purchase order header model and its line model.
The line binding declares its exact parent reference, subject, quantity and unit
price. Optional header and line roles use visible fields of the declared type.
Every amount uses an explicit, matching currency and scale. The contract saves
field roles and leaves status, accounting and document issuance to the saved
data and the app's existing operations.

`defineTransaction` is an approval-gated structural command. A transaction
binding is included in templates and survives a field rename with the column.
The owner can approve `removeTransaction { model }` to return that model to its
standard record views and release the binding's schema dependencies. Undo
restores the binding through version history. Saved records and the separate
sale-posting setup are preserved. The app remembers this choice so a legacy
sale-posting setup cannot restore the removed record and print views. Defining
the transaction view again restores both views.
Field changes that invalidate the binding fail validation. The host's
`listRelatedExact` read requires both model grants and a visible reference.
It queries that exact relationship through the normal data lane, orders by
creation time and ID, and reports when the caller's maximum omits saved rows.
Official number allocation, snapshots and runtime table ownership are covered
in [Official document history](document-issuance.md).

## Method executors (#5780, decision on #5597)

`src/engine/method-executor.ts`. The engine never imports QuickJS: `AppHost`
asks a `MethodExecutor` (`HostOptions.methods`) to check method code in a batch
(`check`: `addMethod`, template import) and to run it (`run`: `{code,
inputJson}` in, reply JSON text out, untrusted, no limits on the wire).

| kind | where | default for |
|---|---|---|
| `in-process` | the QuickJS sandbox, loaded on first use, in the app worker thread | SQLite, PGlite (desktop, local, tests) |
| `refused` | nowhere: every check and run is refused with `method_runner_not_configured`, before anything is queued, looked up or parsed | a PostgreSQL SERVER host given no executor; there is NO fallback to in-process |
| `remote` | an executor outside this process; it owns `MethodSlots` | none by default; the cloud profile installs `RemoteMethodExecutor` when a runner is configured ([remote executor](#remote-method-executor-5784)) |

- **Saving code** (a change, an undo that restores code, a draft publish, a
  template import) is refused on a `refused` host by `requireMethodCodeFor`,
  after the entitlement check, whenever the change introduces method code.
- **Replies** are read by `parseMethodReply` (`method-bounds.ts`): exactly
  `{ok:true,result,writes}` or `{ok:false,error}`, 2 MiB cap (or the caller's
  own `maxOutputBytes` when larger, for `runMethod`), bounded as above;
  from a remote executor also no own `__proto__` key (`forbidProto`). Then
  `validateWrites` (`method-writes.ts`, which keeps the definition-dependent
  checks) as before.
- **Where the worker runs it** (`workerData.methods`): `in-process`, `host`
  (a remote executor: the worker posts `{opId, code, inputJson}` on a dedicated
  port and the HOST's `AppWorker` runs it) or `refused`. The host answers a
  request only for an operation holding a method slot (`callLeased`), so a
  worker cannot reach the executor on its own. Rehearsal, report and validation
  workers get no executor: they never run method code.
- **Slots before connections.** In `onApp`, after the entitlement check and
  before the worker call, a `remote` executor's `slots.reserve(tenant)` is
  awaited, so a caller waiting for a slot holds no pooled connection, broker
  transaction or worker queue place. `MethodSlots`: total (default 2), one per
  tenant (live and draft share it), 4 waiting per tenant, round-robin across
  tenants, 2 s wait then `DatabaseBusyError` (a 503). If the change queue moved
  while it waited, the slot is released and the loop starts again. The target
  (`methodCodeTarget`) is computed even with no entitlement gate. Deadlines,
  breaker and signing belong to the remote executor, not here.
- A draft forked from a host inherits its executor.
- `engine/index.ts` loads the sandbox lazily: `checkSyntax` and `runMethod` keep
  their signatures and the desktop's V8 check, and importing the engine loads
  neither QuickJS nor `sandbox.ts` (`method-loads.test.ts` proves it through the
  module graph, and that no `Function` constructor sees a refused method's text).
- **Remote method executor (#5784)** below: the engine's side of the method
  runner's wire ([method runner](method-runner.md)).
- **Worker environment.** An app worker thread gets `workerEnv()`, an allow-list
  of runtime variables (`NODE_ENV`, `TZ`, locale, core's diagnostic switches,
  `SMRT_TEST_PGLITE`; never a `SMRT_TEST_` prefix, which also names database
  URLs), never `process.env`: the thread holds no database login, and a
  copy of the environment would hand an escape the database URL and master key.

## Remote method executor (#5784)

`src/engine/remote-method-executor.ts` (+ `method-breaker.ts`). Method code runs
in a method runner outside the credential-holding process; the executor is the
engine's side of the wire: `method-wire.ts` builds and signs requests (the engine
may import nothing outside `engine/`), `src/runner/wire.ts` verifies them, and
`method-wire.test.ts` signs in one and verifies in the other so they cannot drift. Config and cloud wiring:
[cloud profile](cloud-profile.md) and [deploy](deploy.md); the runner:
[method runner](method-runner.md).

- **Request.** `POST /v1/run` or `/v1/check`, `Connection: close`, one request per
  connection, a fresh 128-bit id and an Ed25519 signature (key id, audience,
  path, id, expiry, length, body digest) every attempt. No tenant, app or
  model name is on the wire. The body is the code and the JSON of `{record,
  params, data}` (`runBody`); limits are the runner's own constants.
- **Reply = hostile.** Only status 200 with `x-runner-protocol`, `x-runner-id`
  (our request id) and `x-runner-digest` (our body digest) echoed, content type
  exactly `application/json`, no content-encoding, no redirect, UTF-8, non-empty.
  It is streamed and cut at 2 MiB (`content-length` ignored) BEFORE any parse.
  The text then goes to `parseMethodReply(..., { forbidProto: true })` in the
  worker, which is also where `validateWrites` and the slug and permission
  checks happen. Anything else is `EngineError('unavailable')`,
  `details.code = 'method_runner_unavailable'` (a 503), thrown before the
  snapshot and before any write; the operation's transaction rolls back and
  the next call is a new request. A reply that is no answer at all (not JSON,
  wrong shape, over 2 MiB: `MalformedReplyError`) is the same `unavailable`.
  What the METHOD can cause is its own failure (an `AppError`, 'invalid'), not
  an outage: its `{ok:false,error}`, bad writes, and a result that breaks the
  value bounds (too deep, too many values, `__proto__`, non-finite), which an
  honest runner passes through unchanged (`remote-method-runner.test.ts`).
- **Only 429 is retried** (nothing ran): capped exponential backoff with jitter (first wait 50-100 ms, doubling to 400-800 ms, so a full runner is asked about 8 times in 4 s), new id and
  signature, inside the call's budget. 429 never counts toward the breaker;
  budget spent on 429s alone is `MethodRunnerBusyError` (a `DatabaseBusyError`,
  a 503 "busy"), not "unavailable".
- **Deadlines.** 1.5 s per request (`callTimeoutMs`), 4 s per call from the
  moment its slot was reserved (`totalMs`), across every run the call makes
  (the host's retry loop runs the method again after a data change). The host
  arms the total from `lease.at` (`AppWorker.callLeased`): at expiry the run in
  flight is aborted (the socket closes) and a later request in that call is
  refused (`unavailable`), so a late worker request after the budget cannot
  reach the runner. A call still QUEUED in the worker behind a slow operation
  at expiry is withdrawn (`cancel` / `cancelAck` on the worker port): if the
  worker had not started it, it fails `unavailable`, its broker registration is
  ended and its slot goes back; if it had begun, only its real reply settles
  it (never `unavailable` once writes may have started). A slow-drip reply is cut by the per-request timer.
- **Breaker** (`CircuitBreaker`): 5 failures in a row open it for 5 s, then ONE
  probe call; a good answer closes it. Counted: connect/reset/timeout, bad
  status (401, 426, 5xx but 502/504), bad echo, content type, size,
  truncation, empty or non-text body. Not counted: 429, our own cancellation or
  budget, and **502/504** (one call's child failed or hit its kill deadline:
  one tenant's code must not open the circuit for the others). When open,
  `preflight()` (called by `onApp` before `slots.reserve`) refuses at once, so
  no slot, connection or transaction is spent.
- **Slots and fairness** are S2's `MethodSlots` (per tenant 1, queue 4, round
  robin, 2 s wait), unchanged; `RemoteMethodExecutor.slots` is that pool
  (default total 2; cloud `..._SLOTS`, clamped to half the shared pool,
  `brokerPoolSlots()`).
  `check` (no tenant) shares a 1-wide, 4-deep gate in the executor, so a burst
  of template imports cannot fill the runner.
- **Keys.** The executor holds Ed25519 PRIVATE keys by id (at most two) and signs
  with the active one; the runner holds up to two PUBLIC keys. Rotation: add the
  new public key to the runner, deploy the new key to the engine, then drop
  the old public key; a call signed with a key the runner no longer holds is
  `unavailable`. See [deploy](deploy.md) "Method runner settings".
- **Drain** (`drain(ms)`): stop taking calls (`preflight` and `run` refuse),
  wait up to `ms` for those in flight, abort the rest, return how many were
  aborted. The shell calls it in `stopWork` of the shutdown, before apps close.
- **Metrics** (`metrics()`; the shell's `methodRunnerMetrics()`): calls,
  answered, unavailable, busy, retries (429s), rejected replies, short-circuited
  calls, breaker state and opens, in flight, a latency histogram
  (<50 ms, <250 ms, <1 s, more). The breaker logs `method_runner_circuit` on
  every change. Runner outage is a metric, never readiness.
- **Never** in-process: nothing here, and no shell setting, falls back to the
  sandbox. The module graph test (`method-loads.test.ts`, mode `remote`) proves
  a host on this executor loads neither `sandbox.ts` nor QuickJS and hands no
  method text to `Function`.
- Tests: `remote-method-executor.test.ts` (fake runner with the real wire
  verification: statuses, echoes, drip, endless stream, fuzz, breaker, drain),
  `remote-method-host.integration.test.ts` (hosts: nothing written or snapshotted, fairness),
  `remote-method-runner.test.ts` (the real supervisor and child in development
  mode), and in the PostgreSQL lane `broker-pool.postgres.test.ts` (ten stalled
  tenants hold at most the slots; an eleventh does records normally).

## Database (#5186)

The host chooses the database; the engine assumes none. `HostOptions.database`
is a `DatabaseConfig` (`engine/db/types.ts`): `{ kind: 'sqlite' }` (the default:
`app.db` in the data directory, as the desktop always did), `{ kind: 'postgres',
schema, connection, admin?, roles? }` (a server; plain data that stays on the host
thread: connections are the broker's, see "The broker" and "The shared pool") or
`{ kind: 'pglite', schema, client }` (an in-process PGlite owned
by the host thread). Everything that differs sits behind `EngineDialect`, one
pure implementation per database (`db/sqlite-dialect.ts`,
`db/postgres-dialect.ts`): column types (the PostgreSQL ones equal what core's
own DDL creates; `db-dialect.test.ts` checks every field type on both),
storage families, the `_archive` DDL, the non-empty test, text/cast forms,
NULL-safe inequality, the safe-integer read, `ddlEngine` for core's
`planRuntimeModelDDL`. Introspection is `tableColumns` (`getTableSchema`) and
`tableExists` from `@happyvertical/sql`; a PostgreSQL transaction that
introspects is opened with `{ introspection: true }` (`AppRuntime.tx`; SQLite's
`transaction` takes an internal lock as its second argument, so it gets none).
No SQL naming SQLite or PostgreSQL exists outside `engine/db/`
(`sqlite.ts` also holds the portable export's reads); `db-boundary.test.ts`
scans for it.

- **PostgreSQL layout.** One schema per app, UNQUALIFIED table names, addressed
  by a transaction-local `search_path`: `scopeDatabase` (`db/postgres.ts`)
  wraps the handle the engine and core receive, so every statement runs after
  `set_config('search_path', '"<schema>", pg_temp', true)` in its transaction
  (`pg_temp` last, so a session's temporary relation never shadows the app's
  tables), with or without one of its own. A brokered handle
  (`openBrokered`) sets no path: the host's broker (`db/broker.ts`) sets it per
  transaction, to the schema alone. On a `data` or `owner` lane an operation's
  pinned handle (`BrokeredDatabase.current()`) runs in the host's open
  transaction, so it carries the SDK transaction marker (copies too) and the
  broker registers a core change-stream context guard while such an operation
  runs: core refuses an `_events` stream built there (#5291). Fail closed: `table()` throws, sessions and schema
  sync are absent. A config with no schema, `public`, a system schema or a
  schema the host did not create refuses to open (`EngineError` `refused`); the
  engine never creates a schema and never falls back to `public`. Core is
  untouched. The role of a hosted deployment is #5188, its policies #5189
  ("Row-level security of run-time models").
- **Statement timeout (#5192).** `HostOptions.workerLimits.statementTimeoutMs`
  (shell: `ShellContext.workerLimits`, set in `smrt.ts` from
  `SMRT_APP_SHELL_STATEMENT_TIMEOUT_MS`, unset means none; #5503) makes `scopeDatabase` also run
  `set_config('statement_timeout', '<n>ms', true)` as the first statement of
  every transaction it opens (`SET LOCAL`'s effect): the server cancels any one
  statement that runs longer (57014), the transaction rolls back, the call
  rejects (its lease and worker are free again) and the pooled connection goes
  back with no setting left, so it never reaches another app. Default: none.
  SQLite has no per-statement cancel the engine could use and ignores it, so
  the desktop is unchanged. PGlite cannot cancel a statement either; only the
  real-server lane (`postgres-server.test.ts`) proves the cancel, and
  `postgres.test.ts` proves where and how it is set (a recording connection).
- **Dump lock timeout (#5415).** The host passes its lock timeout
  (`swapLockTimeoutMs`) to every worker it spawns on a server database as
  `WorkerDatabaseConfig.lockTimeoutMs` (set in `AppWorker`, next to
  `statementTimeoutMs`); `copyAppDatabase` hands it to `dumpSchema`, so a
  snapshot, undo point or `copyTo` waits at most that long per table lock and
  then fails with a lock-timeout error instead of using the default.
- **How the config reaches the worker.** The worker holds no database
  connection and no credentials, for either database: `AppWorker` transfers one
  end of a `MessagePort` and the host thread's broker serves the other
  (`db/broker.ts`, worker side `db/broker-client.ts`; see "The broker").
  `WorkerDatabaseConfig` is `{ kind, schema, port, lockTimeoutMs? }`. The PGlite
  pass is the same worker code path as a server.
- **Still SQLite only** (a clear `not supported on this database yet`
  `EngineError`, `requireSqlite`): the portable export and import
  (`openAppDatabase(dataDir)` opens SQLite; they refuse a host that reports
  another database).

## PostgreSQL copies, snapshots and publish (#5187)

Three operations on one schema, each its own thing; the SQL is in
`db/postgres-copy.ts` and takes explicit schema names, so it runs on a worker's
scoped handle and on a host-side admin connection (`withSchemaAdmin`, opened
for the one operation on the host thread; a PGlite uses the host's client).

- **One description, three uses.** `describeSchema` reads the catalog once
  into statements (schema, sequences, tables, keys, indexes under the source's
  names, checks, foreign keys, policies and row-level-security flags,
  comments, plain functions, owners, grants, default privileges, sequence
  positions) naming `TARGET` for the new schema. A fork runs them and copies
  rows with `INSERT ... SELECT` (identity values with `OVERRIDING SYSTEM
  VALUE`, generated columns left to the database); a dump writes them and the
  rows (every value as text, cast back to the column's type) to a file; a
  restore replays that file. The shortcut (`CREATE TABLE ... LIKE` plus
  `INSERT ... SELECT`) loses foreign keys, policies, ownership and grants,
  leaves serial defaults on the source's sequences, does not advance
  identity sequences and fails on generated columns (#5184); each of those is
  an explicit statement. Privileges are exact: an object whose source has an
  explicit ACL is reset (`REVOKE ALL ... FROM PUBLIC`) before the captured
  grants, because a recreated function is PUBLIC-executable by default; tables,
  columns, sequences, functions, the schema and default privileges are
  compared by effective ACL. Values travel as text under a fixed `DateStyle`,
  `IntervalStyle` and `bytea_output`; dumps are mode 0600. Tested by catalog comparison in
  `postgres-drafts.test.ts`. A schema holding what a copy does not carry
  (views, procedures, types, triggers, inheritance, rules) is refused, never
  copied partly. Copies read with `row_security` off: a role a policy would
  filter fails loudly instead of losing rows, so run them as the owner or a
  role that bypasses the policies.
- **Names and ownership.** A copy is `<first 44 of the app's schema>__<d|r|o|n>
  <8 hex of sha256(full schema)><8 random>` (`sideName`, at most 63 bytes); an
  app's own schema may not look like one (`assertAppSchema`). The name is only
  a filter: each copy carries `COMMENT ON SCHEMA 'smrt-side:<FULL app schema>'`
  (set in the creating transaction, moved to the aside by the swap), and
  `dropSchema` / `swapSchemas` / the sweep verify it before touching anything,
  so two apps sharing a prefix never drop each other's copies.
- **One point in time.** The scoped handle cannot set REPEATABLE READ, so a
  fork (`forkSchema`) and a dump (`dumpSchema`) first `lockForCopy`: every table
  `LOCK TABLE ... IN SHARE MODE`, sorted by name (C collation), BEFORE the first
  read (readers continue, writers wait), so no parent/child skew can reach a
  draft or an undo point. The wait is `swapLockTimeoutMs` for a fork (default 5
  s for a dump); a writer that holds on surfaces as a lock-timeout error, the
  transaction rolls back and the connection is released. The role needs UPDATE,
  DELETE or TRUNCATE on each table. Tested by statement recording (PGlite is
  one connection) plus a held-open writer on a real server.
- **One live host per app (PostgreSQL server).** Start-up recovery
  (`reconcilePgPublish`, which runs FIRST while the journal still says what was
  going on) and then the sweep drop the app's `r`/`o`/`n` schemas, which a second host's
  publish or restore would be using. So a live `AppHost.open` first claims the
  app (`claimApp`): `pg_try_advisory_lock(hashtext('smrt-app-shell'),
  hashtext(<app schema>))` on a connection of its own (`max: 1`, never
  idle-closed, never shared), held until `close()` or process end (a dropped
  connection frees it server-side), and refuses with "another host already runs
  the app" when it is taken, before touching anything. A draft host is claimed by
  its live host; PGlite and SQLite claim nothing. Tested by `app-lock.test.ts`
  (modelled lock semantics and statement recording) and, on a real server, by
  `postgres-server.test.ts`.
- **Ownership fencing (#5190).** Each PostgreSQL/PGlite app has an ownership
  generation stored in its own schema: `_app_meta` key `fence` (created at 1 by
  the first host; copied by forks and dumps, so it swaps with the data). A host
  takes ownership at start by advancing it (`acquireOwnership`, first thing in
  `boot`, before recovery and the sweep) and holds the number
  (`AppHost.fence`); every worker it starts (`WorkerDatabaseConfig.fence`)
  carries it. `scopeDatabase` reads the row `FOR SHARE` as the first statement
  of EVERY transaction (reads and writes, boot DDL included) and throws
  `StaleFenceError` (`EngineError` code `stale_fence`, HTTP 409, details
  `{ schema, expected, actual }` when raised by the host or a swap or drop; the
  copy that crosses the worker boundary carries the message only) unless it
  matches. That share lock gives every fenced transaction a transaction id,
  so on a fenced handle every change-feed append is staged and its drains
  allocate nothing: `_changes` and `_events` frame nothing written through a
  fenced handle until #5570. The share lock lasts to
  commit and `swapSchemas` locks every table exclusively first, so a
  transaction either finishes before a swap or fails after it: no commit
  straddles one. The new number is written only into the new live schema, so a
  session still pointed at the renamed old schema is covered by retiring the
  workers at the swap and by the aside's revoke before its drop, not by the
  fence (residual: a session with a cached plan on an old table could write
  into the aside until the revoke). `swapSchemas` (publish, restore, start-up recovery) checks
  `expectFence` under those locks (a host that lost ownership changes nothing)
  and, in the same transaction as the rename, writes the new live data's
  generation (old + 1); the host adopts it for the workers it starts next. A
  swap that undoes this host's own swap (abort, failed restore) checks too: it
  expects the generation its own swap produced (the held one, or held + 1 when
  the swap committed but its reply was lost: the abort and the restore ask the
  catalog for the aside, not their flag), so it cannot swap over a newer owner.
  Dropping a draft's schema (`discard`, `discardIfEmpty`) passes the draft
  host's generation to `dropSchema`, which compares it under an exclusive lock
  on `_app_meta` in the drop's own transaction (`discardOrphanDraft`, for a
  directory no host holds, has none to pass). After the swap commits, the aside's table, sequence and schema
  privileges are revoked from PUBLIC and the connected role in a transaction of
  its own (`revokeSchema`) before it is dropped, so a stale plan fails with
  permission denied; the revoke runs only on a schema that will never be
  swapped back. The error crosses the worker boundary as a `stale` flag on the
  reply (`AppCallError.stale`, the boot message), and the host rethrows it as
  `StaleFenceError`; a caller must reopen the app, never retry the call.
  Two hosts on one app: on a server the advisory claim refuses the second; where
  nothing claims (PGlite) the later opener owns and the earlier one's every
  call fails stale. The desktop has one process per data directory and keeps
  its writer lease, with no generation: `fence` is `undefined`. Tested in
  `postgres-drafts.test.ts` ("ownership fencing").
- **The store in the swap, on the claim (#5470 part 1; hosted PostgreSQL
  server only).** `claimApp` returns an `AppClaim` (`db/claim.ts`): the
  connection that holds the app's session lock (`max: 1`, never idle-closed,
  `connectionTimeoutMillis: 0`). EVERY `claim.transaction` first sets
  `lock_timeout`/`statement_timeout`/`idle_in_transaction_session_timeout`
  (5 s / 10 s / 10 s, `HostOptions.claimOptions`) and PROVES, inside itself,
  that its own session holds the lock (`pg_locks` row with
  `pid = pg_backend_pid()`); a missing row is a `ClaimLostError`
  (`stale_fence`, `resource: 'claim'`), the claim is lost for good (`onLost`,
  the host retires its worker and every call refuses, the shell must reopen)
  and nothing is written. A lock ends only by unlock or the session ending, and
  a transaction cannot commit after its session ended, so whatever committed
  there ran wholly under the claim and no takeover can have committed in
  between. The pool reconnects silently WITHOUT the lock after a terminated
  session, which is why the proof is per transaction. A heartbeat (every 5 s) is
  one proof-only claim transaction. A nested `claim.transaction` throws.
  Publish and snapshot restore run `swapSchemas` on the claim with a `within`
  callback: `VersionStore.commitIn(tx, records, current, expected)` (the shell's
  `ShellVersionStore`) inserts the versions and moves the `App` row only
  `WHERE current_version = expected`, so a stale store (`StaleStoreError`,
  `resource: 'store'`) rolls the swap back too; a publish's draft `published`
  mark rides in it. A live host with a claim refuses to open if its store has no
  `commitIn`, or if the claim cannot see the store's own `App` row (another
  database); `HostOptions.allowUnfencedStore` is the test opt-out.
  Publish order (G = generation, S = store): journal (`atomic`, `id`, `draftId`,
  `numbers`) -> T (proof, swap, `commitIn(final, expected old)`; G+1, S final)
  -> spawn the new worker -> readiness record (`_app_meta` `published` = journal
  id, an upsert) -> mark the journal, drop the aside. A failed spawn, or a
  refused readiness record with the claim proven, runs T': swap back,
  `commitIn([], old, expected final)` and the draft reopened
  (`UPDATE ... WHERE status='published' AND published_versions = <journal
  numbers>`), in one transaction. The records T wrote stay as never-current
  history so version numbers stay unique. Boot, all on the claim and in this
  order: claim, store guard, ownership bump, reconcile, re-read
  `store.current()` (a boot T' moves it), sweep, spawn. An `atomic` journal is
  recovered from the catalog, never from `committed` or the store's current
  version: aside absent -> drop staging; aside present and readiness record =
  journal id -> forward (drop the aside; this also fixes a published-then-undone
  restart that used to swap the old data back); aside present and no record ->
  the new worker was never served: start the store's current version, and if it
  starts write the record and drop the aside, otherwise run T' (draft reopened
  from the journal) and open the old version. A journal without `atomic`
  (older, or a host without a claim) keeps `publishHappened`. Snapshot restore:
  T_r is the swap plus `commitIn([], v, v)` (a compare-only pointer write); a
  failed spawn swaps back with the same compare. Tested in
  `store-in-swap.test.ts` (registered; PGlite with a stand-in claim, and on a
  server the tests marked [S]: a terminated claim, a delayed commit after a
  takeover, the heartbeat, a claim lost right after it was taken) and
  `claim.test.ts`.
  **Change and undo store writes on the claim (#5486 slice 1; same host
  profile).** A change or an undo step of a claimed host (S = the store's
  current version, D = the data's `_app_meta.version`, g = the host's
  generation) runs in three steps: **P0**, a claim transaction (proof, the
  fence `FOR SHARE` = g, `commitIn(tx, [], p, p)` as a compare, and the
  `change` key `{id, from, to, record, request}` in the live `_app_meta`);
  **M**, the worker's migration, whose boot operation also writes `applied` =
  the change id (`Migration.intent`, steps or not; it is one transaction with
  the steps and D, committed before `ready`); **T_c**, a claim
  transaction (proof, fence, `commitIn(tx, records, v, expected p)`, and
  `change.committed = true`). `applied` stays (the last change's id) until the
  next open removes it.
  Outcome of T_c: *refused* (callback did not finish) or *answered* (the
  server returned a SQLSTATE that is not class 08/57P) with the claim still
  proven, so the migration is reversed under the same claim (a flagged boot of
  the down steps, or a step-less boot of the old definition; it deletes
  `applied` and records `reversed` = the id, so a reverse whose COMMIT reply
  is lost still reopens as "never landed") and the error is
  returned as today; *unknown* (the claim lost, or an error with no SQLSTATE
  after the callback finished, such as the SDK's "rolled back the transaction
  at commit") never reverses and never respawns an old worker: the host stops
  its worker, ends its claim session (so nothing of it can still commit) and
  throws a `ClaimLostError` with `details.outcome = 'unknown'`
  (`isUnknownOutcome`). When the forward `ready` rejects with the claim
  proven and the swap migrates, `notApplied` takes ownership (the bump waits
  for any open migration transaction) and reads `applied` in that same
  transaction: only "no" respawns the old worker, on the new generation. A
  step-less swap never stopped the old worker, so it does not bump: it waits
  for the failed boot's transaction (`awaitFenceHolders`) and reads `applied`;
  anything but a definite "no" is unknown. A
  claim lost while the new worker boots stops it instead of installing it.
  **Boot** then settles what an earlier host left, in one claim transaction
  after the publish reconcile (`reconcileChange`): `committed` -> applied;
  `reversed` = the id -> never landed; `applied` = the id with S = from and D
  = to -> roll the store forward (`commitIn`), emitting `changed` once the host
  is open; no `applied` with D = S = from -> never landed; anything else -> a
  notice. The keys are removed
  either way (a fork or a snapshot copies them), except that a decided change
  that names an approval keeps `change` (marked `decided`) until the shell
  settles the approval and calls `acknowledgeRecovery`, so a failed open or a
  stopped process in between cannot lose the outcome. The shell fails the open
  when settling fails, and a change refuses to start while such a key stands. The first version (seed) is
  also a claim transaction. `host.recoveredChange` names the approval
  (`ExecuteOptions.request`) of a decided change; the shell settles it only
  if it is still `executing` (`settleRecoveredChange`). The claim session sets
  `idle_session_timeout` = max(30 s, 6 x heartbeat) (0 with no heartbeat), so
  a frozen host's session cannot hold a half-answered COMMIT forever.
  Each step of an `undoTo` journals `part` {index, of}; a recovered step
  settles its approval as approved only when it is the last step that landed,
  and otherwise as failed ("part of this undo took effect"). The shell shows
  an `executing` approval as `unknown` ("Outcome unknown", a view status only;
  nothing stores it) unless this process is applying it right now, which still
  reads `approved` as before; `decideApproval` leaves it `executing` on an
  unknown outcome and returns `{status: 'unknown', error}`.
  Residual: a change interrupted before P0 leaves nothing; a part-1 host that
  opens after an interrupted change boots the old version on the new tables
  (drain part-1 hosts before this ships); the `ready`-rejects-after-commit
  arm of `notApplied` is covered by reasoning (the boot operation commits
  before `ready`), not by a test that can force a lost COMMIT reply.
  **Drafts (#5486 slice 2).** A live host with a fenced store lends its claim
  to its drafts (`lendableClaim`; `forkDraft` and the shell's `openDraftHost`
  pass it as `HostOptions.claim`). A draft host never owns or releases it: it
  is only where the draft's change and undo store writes run, through the same
  P0 / M / T_c path with the draft schema's own generation and
  `DraftVersionStore.commitIn` (a compare on `app_drafts.current_version`, and
  the draft must still be `starting` or `open`). The draft stops when the lent
  claim is lost. `forkDraft` clears the journal keys the copy inherited. The
  shell's draft row UPDATES (`adoptDraft`'s discards, a draft's
  starting -> open, a failed start, `discardNow`) run through `withDraftRows`,
  one `claimTransaction` on a host with a fenced claim, so a host that lost
  its claim changes no draft row. The `starting` row's INSERT and `forkDraft`'s
  seeding of the new draft's own first version stay on the shell's connection
  (they create rows nobody else holds).
  **Draft boot and drops (#5486 slice 3).** A draft host's ownership bump
  (`acquireOwnership`) and every schema drop or swap it makes (`admin()`) are
  claim transactions on the lent claim, and `discardOrphanDraft` takes the live
  host's claim too (`discardStaleDraft(dir, live)`), so a host that lost its
  claim bumps and drops nothing.
  **Remaining writes (#5630).** A failed `forkDraft` writes the draft marker
  BEFORE the schema copy and drops the schema through the live claim; when that
  drop is refused (the claim is lost) it keeps the directory and marker, so the
  next start or discard finds the orphan (`discardStaleDraft`, through the new
  host's claim) instead of stranding a `__d` schema nothing lists.
  `cleanUp`'s `markPurged` is one claim transaction (`markPurgedIn`, with the
  generation proof) on a fenced host. Portable import's rows (`populate`, with
  the verify and completion fact) and `discardUnfilledImport`'s drop run on the
  import's own claim (`inDatabase(..., claim)`); the import's claim lifts the
  per-statement and idle-in-transaction bounds, since one import is one long
  transaction.
  **Still unfenced** (hosted PostgreSQL):
  - Fork and restore schema creation on admin connections (at worst a leaked
    side schema, removed by the sweep).
  - The publish journal file (local data directory), snapshots and rehearsal
    files: a claim transaction cannot fence a file; it needs a
    journal-in-database design.
- **Fork** (a draft, a publish rehearsal): a live schema beside the app's, in one transaction (a
  failure leaves none). `forkDraft` writes the name in the draft marker
  (`schema`, `liveSchema`); `AppHost.open` on that directory takes the live app's database
  config and uses the marker's schema. `discard` drops it (a failure keeps
  the marker, so it can be retried); `discardOrphanDraft(dir, database, claim?)` does
  the same for a directory no host holds.
- **Snapshot** (undo points, `.pgdump` in `snapshots/`, same retention as
  `.db`): restore-only, adds no table. `AppHost.restoreSnapshot(principal, name)` builds
  the dump as a side schema, retires the worker, swaps it in and starts a
  new worker; the data it replaces is first kept as its own snapshot
  (`migrate-before-restore`), so a restore can be undone by another. Only a
  snapshot taken at the app's current version restores (the definition and the
  tables must agree); undo to that version first. SQLite's snapshot is a file
  the owner copies back by hand and `restoreSnapshot` refuses it.
- **Publish.** Same stages as SQLite. The rehearsal is a forked schema the
  replay workers run on (`CopyPlace.database`); the swap is ONE transaction
  (`swapSchemas`): every table of both schemas is locked `ACCESS EXCLUSIVE`
  (waiting at most `swapLockTimeoutMs`, default 5 s), live is renamed to an
  aside, the rehearsal to live. The definition version lives in the schema's
  `_app_meta`, so it swaps with the data. A session still using the old tables
  makes the swap fail and change nothing; the worker is retired first, and
  the aside is dropped only after the store has the versions, and only after
  the journal is rewritten with `committed: true` (so a failed drop plus the
  owner's next edit cannot make the next start read "store past the published
  version" as "publish did not happen"). The journal
  carries `pg: { schema, staging, aside }`: at start `reconcilePgPublish`
  swaps the aside back (journal not committed and store behind) or drops it
  (journal committed, or store at or past the published version:
  `publishHappened`, shared with SQLite's `reconcilePublish`), before the app
  opens. A version past `finalVersion` can only be numbered after the
  publish's store commit, so it proves the publish even if the `committed`
  rewrite failed (disk full); that failure is added to `host.notices`, the old
  data stays, and the next start removes it. A failure after the swap (respawn, store)
  swaps back. Leftover side schemas of a crash before the journal are named
  `<schema>__<tag>...` and safe to drop. The unfinished part: the version
  store (the shell's tables) is a different database from the app's, so a
  crash between the swap and the store write is recovered by the journal, not
  by one transaction.
- **Tests.** `pnpm test:pglite` (`vitest.pglite.config.ts`) runs the engine
  suite with `SMRT_APP_SHELL_DB=pglite`: each data directory gets its own
  PGlite in schema `app` (`db/harness.ts`, injected by `pglite-setup.ts`; a
  shipped host is always told its database, default SQLite). Files that read `app.db` with
  `node:sqlite` or exercise snapshots, drafts or publish are excluded there
  (the list is in the config, with the reason); they run on SQLite as before.
  `postgres.test.ts` always runs on PGlite: two apps' schemas stay apart
  through records, REST and tools, an app with no schema fails loudly, and no
  member of the adapter handle reaches the database unscoped.
  `postgres-engine.test.ts` walks migrations, loads (upsert over every field
  type, undo, refused undo), merge, extract, methods and reports on PGlite.
  **Coverage on PostgreSQL is partial**: 25 files, 202 tests, against 41
  files and 383 tests on SQLite; the excluded files are listed with their
  reason in `vitest.pglite.config.ts`.
  `postgres-server.test.ts` and `postgres-drafts.test.ts` are the registered
  `test:postgres` suites (`vitest.postgres.config.ts`; the "Registered
  PostgreSQL Suites" lane, `scripts/run-with-ci-postgres.mjs`); the default and
  PGlite configs exclude them, so each runs once on PGlite. `postgres-drafts`
  covers the copy (keys, identity and serial sequences, generated columns,
  policies, ownership, grants, index names), drafts, publish and a failure at
  every stage, the journal's recovery, snapshot restore, two apps staying
  apart, and (server only) a session holding the old tables stopping the swap.
  `postgres-server.test.ts`:
  open, write, migrate and restart a user app, two apps' isolation, integer,
  money and boolean keys in a data load, and the archive round trip per field
  type (removeField and removeModel, then undo).
  It always runs on PGlite and
  also on a real server when `SMRT_TEST_POSTGRES_URL` is set (a server returns
  BIGINT as digits; PGlite returns numbers). It creates and drops its own
  schemas; run it locally with `pnpm test:postgres` and
  `CI_POSTGRES_BASE_URL` pointing at a server you started.
  `postgres-claim-connection.test.ts` (registered too) checks what #5470 rests
  on, on a connection opened like `claimApp`'s: it reaches the shell's tables
  unqualified as the same role and writes them and an app schema in one
  transaction; the session advisory lock survives a transaction, COMMIT,
  ROLLBACK and a refused COMMIT on it (both on PGlite too); and (server only)
  no other session can take it meanwhile, while a dropped session frees it and
  the pool reconnects on a session without it.
  Whole numbers (integer, money) outside +/-9007199254740991 cannot be read
  back exactly, so they are refused at write time (`coerceValue`: create,
  update, record loads, field conversion, method writes) and, for a value that
  got in some other way, on read (`AppRuntime.unsafeRead`: the error names the
  app, model, field and record ids). Never rounded.
  Core keys state on `db.client` and detects the adapter by its
  `query`/`exec`: the scoped handle shows a stand-in client with those two,
  scoped, never the real one.

## Profile subclass (core gap fixed, #4871)

The app subclass of the shipped `Profile` is registered as
`@local/app:Profile`, the same class name as its parent. Core keeps the two
apart: `registerRuntimeModel` leaves a same-named parent registered (constructor
index, no lineage replacement), and the parent's generated REST and MCP
surfaces are closed with `ObjectRegistry.registerOverride(parent, { api: false,
mcp: false })` in `AppRuntime.register`, so only the subclass's tools exist.
Covered by core's `runtime-model.test.ts` and engine `profile-subclass.test.ts`.

## Safety rules added in review

- **Undo is gated when it overwrites data.** `undo` is not in `RISKY_COMMANDS`;
  the host decides from the *stored* version (`analyseUndo`): a version with a
  `convertColumn` step restores each row's archived original on the way back,
  replacing values written since, so the plan is `risky` with a read-only
  `countOverwrites` preview (`replaced`, `fields[]`). Every other undo stays
  immediate. The shell pins the approval to that version (`undo.version`); the
  host refuses if the app moved on.
- **REST surface.** `restRouteAllowed` (definition.ts) lets only
  `/api/<route>` and `/api/<route>/<id|action>` of the app's own models through,
  in `AppHost.rest` and `AppRuntime.rest`. Core's reserved `sync/apply` (its
  `delete` op deletes records), `_changes`/`_events`/`_inference` and the
  registry fallback to shipped classes (e.g. `ProfileType`) are 404 before the
  DELETE gate. `DELETE` on an allowed route still needs approval.
- **Snapshot retention** (`snapshots.ts`): the worker keeps the newest 20
  `method-*` snapshots after each new one; `cleanUp` removes `migrate-*` and
  `schema-*` snapshots older than the newest change it purges. Only plain files
  matching the engine's own name pattern in `snapshots/` are ever deleted
  (never symlinks, directories or other files).
- **importTemplate preview** lists every method (model, name, description,
  params, code), so what the owner approves is what is shown; a template with
  more than 200,000 characters of method code is refused as unreviewable.

## Drafts (draft then publish)

A draft is a second `AppHost` over a COPY of the live data in its own
directory; publishing replays its changes onto the live data. The engine side
is documented here; the shell's tables, approvals and UI sit on top. The text
below describes the SQLite files; on PostgreSQL the same operations work on
schemas (see "PostgreSQL copies, snapshots and publish"), with the same
stages, refusals, digest and version numbering.

- **Write admission (#4810).** `HostOptions.admitWrite` is awaited before every
  operation that may change the app (record writes, REST other than GET, tools
  other than list/get, every method run, commands, publish) and refuses it by
  throwing. A new worker op counts as a write unless `mayWrite` names it as a
  read. A draft does not inherit it.
- **Frozen host.** `HostOptions.frozen` / `host.setFrozen(bool)`: `plan` and
  `execute` of every command in `STRUCTURAL_COMMANDS` (all but
  `exportTemplate`, incl. `undo`, `cleanUp`, `importTemplate`) throw
  `EngineError('refused')`; an unknown command type counts as structural.
  `STRUCTURAL_COMMANDS` is a total `Record<CommandType, boolean>`, so a new
  command must pick a side. Records, reports, the app's tools and REST keep
  working. The shell freezes the live host while a draft is open.
- **`autoApprove`** (risky commands, `_delete` tools, REST `DELETE`) is read
  once at construction into a `#private` field: no setter. `AppHost.open`
  refuses it unless the directory holds the engine's draft marker
  (`.smrt-draft.json`, written only by `forkDraft`) naming a different live
  directory. A live directory never has a marker.
- **`live.forkDraft(principal, draftDir, { store })`** (queue, calls drained): worker op
  `copyTo(path)` is `VACUUM INTO` (one consistent state, no -wal/-shm needed).
  The call creates `draftDir` (must not exist, must not be/contain/lie inside
  live), copies `app.db`, writes the marker, seeds the EMPTY draft store with
  a copy of live's current record (the draft's BASE, same version number; not
  a draft version) and returns a draft host (`host.draft` is the marker,
  `autoApprove` on). Failure removes only the directory it just created. A
  draft can neither fork nor `undo` below its base. Draft versions are
  numbered `maxVersion + 1` in the draft store. `draft.discard()` closes the
  host and deletes its directory, only if it holds the marker, is not a symlink
  and does not contain the live directory (`discardDraftDirectory(dir)` does the
  same for an orphan). A restart reopens a draft with
  `AppHost.open(dir, { store, autoApprove: true })`.
- **Publish** (`publish.ts` helpers, `host.ts` orchestration). `live.previewPublish(draft)`
  returns a `PublishPreview`: per-version steps and SQL, definition diff, archive
  counts and EVERY method in full, from a rehearsal on a fresh copy of the CURRENT
  live data (live only waits while the copy is taken); `digest` pins the draft's
  chain and every replayed load/extract/merge count; each version exposes
  `dataSteps` from that sequential rehearsal. A changed count at apply requires
  a fresh preview before any live swap. `live.publishDraft(principal, draft, { author, approved: true, expect: digest, draftName? })`
  refuses without `approved`, without the digest, if the chain or the app it
  started from changed, or if a `.prepublish` file is lying around. Inside the
  queue, calls drained: copy live, replay each draft version in order (one short
  worker per version, its stored definition and steps, the number it will get in
  live; so add-then-rename works; a migration runs only at worker boot, so one
  boot per version is inherent, but the previews of a data step (`previewLoad`,
  `previewExtract`, `previewMerge`) run on the PREVIOUS version's worker, which
  already holds that definition and data, not on a second worker, #5222), write the result as ONE file (`VACUUM INTO`),
  copy the old data to `snapshots/<ts>-0-migrate-prepublish.db`, write
  `publish-journal.json`, retire the live worker, rename `app.db` (+ `-wal`,
  `-shm`, `-journal`; main file last) to `<name>.prepublish`, rename the new file
  in, start the worker, write the versions to the store, then remove journal,
  asides and rehearsal. The versions are N ordinary live versions numbered after
  the store's HIGHEST (live may sit on an undone branch), parent-chained,
  summaries tagged `[draft: name] ...`; archives are keyed by those numbers so
  `undo` works. Direct draft record edits are not carried; draft data commands replay on live. Any failure before the store is
  written renames the asides back (live's `app.db` is byte-for-byte what it
  was, same version) and restarts the old app; `onStage` lets tests fail each
  stage. Use a store with the optional atomic `commit(records, current)`; without
  it a failure mid-append leaves unreachable orphan versions. The queue is held
  until then, so nothing writes to the new file before the commit.
- **Boot reconcile** (`reconcilePublish`, every `AppHost.open`, before the app
  starts; result in `host.recovery`): a journal marked `committed` (rewritten
  once the store has the versions, before the aside goes) or whose
  `finalVersion` the store has reached or passed only needs its leftovers removed; any
  other journal is ROLLED
  BACK (asides restored, the new file removed), not forward: nothing could have
  written to the new file, and the draft stays open to publish again. An
  unreadable journal refuses to start rather than guess. Stray
  `publish-rehearsal-*` directories are removed.
- **`undoTo`** is a command (`{ type: 'undoTo', version, from? }`, structural, so
  frozen hosts refuse it): the same step as `undo` repeated newest first for
  every version after `version` on the current path, one plan, one decision.
  It is `risky` (approval) when any of them has a `convertColumn` step, with the
  summed `countOverwrites` preview; a purged version in the span refuses it
  before anything changes. Each step is its own consistent state, so a failure
  part-way leaves the app at the version reached and the error says
  "undid k of n". `from` pins the current version as `undo`'s pin does.
- **Undo over a re-added name.** Undoing an add or a define keeps its column or
  table (data is never dropped by an undo). So when a removal is undone after
  the same field or model was added again, the archived values go back into the
  column that is there, and an EMPTY table of the model's name is dropped so the
  archived table (with its rows) can return; a table holding rows is never
  dropped and the undo stops with the database's own message.
- **Queued calls.** `onApp` (records, tools, REST) waits until the change queue
  is idle and stable, then runs in the same synchronous step; it counts
  in-flight calls so a change can wait for them (needed for consistent copies).

## Portable export (#5193)

`portable-export.ts`: `exportUserApp({ dataDir, versions, database? })`,
`importUserApp`, `verifyUserApp`, `inspectUserApp`, `checkUserAppBundle`,
`digestVersionHistory`. Not `exportTemplate`: every table of the app's database
(including `_archive`, the `_smrt_*` tables and tables archived for undo) travels
with every stored column and row (hidden fields, timestamps), the current
definition and the caller's version history (the shell passes its
`app_versions`), with SHA-256 digests. SQLite (`<dataDir>/app.db`, opened only
through `openAppDatabase`) and PostgreSQL (`database`: the host's own
`DatabaseConfig`, so the schema comes from the host, never from a bundle) share
one bundle (`format: 2`), so a desktop app moves to a hosted one and back.

- **Values, never SQL.** A bundle holds typed column descriptors
  (`family`: integer, real, boolean, date, json, bytes, text) and values; table
  and column names must be plain identifiers; nothing of a bundle is executed.
  The target's tables come from the definition (the engine starts on the empty
  target at the bundle's version, as on any start); a column the engine does not
  build (a hidden field keeps its column and data) and a table the definition no
  longer names (archived for undo) are added from the descriptors with the
  database's own types. Values are read as the database's text and cast back to
  the target column's own type. SQL per database lives in `db/sqlite-portable.ts`
  and `db/postgres-portable.ts` behind `PortableDb` (`db/portable.ts`).
- **Digests do not depend on the database.** A boolean is 0/1, a date is its UTC
  instant, JSON is key-sorted, bytes are base64; an integer past 2^53 is REFUSED
  at export (a server pool returns BIGINT as digits and a digest over a rounded
  value would call different rows equal). The SQLite export and the PostgreSQL
  export of the same app have the same `digest`. Indexes and constraints of an
  archived table are not carried (only its columns and rows), nor are PostgreSQL
  draft side schemas.
- **Import is idempotent and resumable.** SQLite: builds `<dataDir>.import-<digest>`,
  starts the engine on it, fills it, verifies counts and digests, then renames
  `app.db` into place. For local sale posting, the staged row transaction checks
  posted totals against their lines and product references, then reinstalls the
  sale guards before commit. The restored stock counts come from the backup.
  Nonbinding field rewrites on posted sales use a scoped update-guard change
  inside the schema transaction. PostgreSQL: the engine builds the empty tables in the
  host's schema (which the host provisioned, empty or holding only the empty
  tables of an interrupted import), then ONE transaction (holding the app claim)
  inserts every row, advances the `_archive` identity and verifies counts and
  digests BEFORE it commits; a crash leaves nothing to clean up and a rerun fills
  it. A target that matches is `already-imported`; any other data is refused,
  never overwritten.
- **SQLite to PostgreSQL in place** (`sqlite-to-postgres.ts`,
  `migrateUserAppToPostgres`): exports `app.db`, provisions the host's schema and
  `importUserApp`s with a `completion` record: the fact `sqlite-migration` (JSON:
  schema, bundle digest, version, counts) is written ONCE into the schema's own
  `_app_meta` inside the import's transaction, so it exists exactly when every
  row does. `isMigratedToPostgres` = that row exists (immutable: an undo, a
  removed model or a cleanup never changes it; a dropped/recreated/emptied schema
  has none). The cloud host lifts its "still lives in a SQLite file" refusal on
  it alone. `postgres-migration.json` beside `app.db` is written after the
  commit and is only a hint. Rerun: a crash before commit leaves nothing and
  converges; after commit it returns `already-migrated` (the kept file must still
  digest to the fact, else refused). A marker without the fact, a schema that
  matches but was not completed by this migration, other data, or another schema
  are all REFUSED, never re-imported. `app.db` is kept, a snapshot as of the
  migration and not a live fallback, until an operator removes it (never
  automatic); opening it lets the engine add its bookkeeping rows
  (`_smrt_changes`/`_smrt_migrations`), user rows are untouched.
- **Downgrade** (`downgradeUserAppToSqlite`): drops the schema and the marker, only
  when the schema's export and the kept `app.db` both digest to the completion
  fact's digest, checked and dropped under the app's claim (`dropAppSchemaChecked`);
  otherwise `HostedWritesError`, nothing changed.
- **Approvals and drafts in a move.** Not carried: the caller (the CLI) refuses an
  export while changes wait (a working copy open, or a batch with an active card)
  and drops approvals still waiting (`pending`/`accepted`/`executing`), reporting
  the count; decided approvals stay as history. The version history is not
  written by import: it rides in the caller's own tables, and the engine reads it
  from the store when the app starts.
- **Hosted placement.** `importUserApp({ database })` installs into the schema the
  host chose for ONE tenant's app (the engine's own untouched first start counts
  as empty). The shell's receiver (`receive-user-app.ts`, cloud-profile.md
  "Receiving a desktop app") maps a bundle to the verified owner's tenant; the operator command `smrt-app-shell migrate-to-postgres` (cloud-profile.md)
  triggers the in-place SQLite-to-PostgreSQL move. The CLI's use is in
  `packages/cli/agents/app-commands.md`.
- Tests: `portable-export.test.ts` (SQLite) and
  `portable-export-postgres.test.ts` (registered `test:postgres` suite: SQLite to
  PostgreSQL and back with undo, idempotence, interrupted import, tenant
  schema, 2^53 refusal; PGlite always, a server when `SMRT_TEST_POSTGRES_URL`).

## Per-app caps (#5198)

`HostOptions.appLimits` (`src/engine/app-limits.ts`, `AppLimits`) bounds one
app. None injected means no check and no query (desktop unchanged). The host
passes it to every worker it spawns (`workerData.appLimits`). The shell fills it
for the cloud profile only (#5503): `ShellContext.appLimits(tenantId)` is asked
each time a live host opens (and for a draft host reopened after a restart; a
draft forked from live inherits it from the engine), the desktop never asks.
There is no numeric plan entitlement yet (smrt-features flags are on/off), so
`smrt.ts` sets one operator default for every tenant from the environment
(`app-limits-env.ts`): `SMRT_APP_SHELL_MAX_MODELS`, `_MAX_ROWS`,
`_MAX_ROWS_PER_MODEL`, `_MAX_METHOD_RUNS` (needs `_METHOD_RUN_PERIOD_MS`);
none set means uncapped. Values are strict digits (`^\d+$`) and parsed lazily, only once the profile is cloud (`cloudLimitsFromEnv`), so a bad variable never stops the desktop; in cloud it refuses the first host open. A plan that grants
numbers replaces that function. A refusal reaches the owner as a message
naming the cap (`ApiError.code === 'app_limit'`, `isLimitRefusal`): record
forms and the changes/import Apply show it as is, never the stale-digest line.

| Limit | Refuses | Counted by |
|---|---|---|
| `maxModels` | a boot whose definition has more models than the stored one and than the cap (an app already over can still reopen). A downward (undo) migration is exempt: undoing a removal restores models the app already held, even under a lowered cap | `_app_meta` definition vs new definition |
| `maxRows`, `maxRowsPerModel` | create (engine, generated REST POST, `<model>_create` tool), `importRecords`, a method's creates, `loadRecords`/`extractModel`/`mergeRecords` that GROW the app past the cap | `COUNT(*)` per table, cached per worker |
| `maxMethodRuns` + `methodRunPeriodMs` | a method run (engine, REST/tool method) after N runs in the period | in memory, window starts at the first run |

**Route limits (#5198).** `AppLimits.routeLimits` (`{client, tenant?}`, plain
`{maxEvents, windowMs}`) is applied in the worker with core's
`configureRouteLimits` (process-wide; one app per worker), so a caller over its
limit gets core's 429 before any model is reached. From the environment:
`SMRT_APP_SHELL_ROUTE_LIMIT_MAX` per `_WINDOW_MS` per caller (guests get a
quarter, core's default), optional `_TENANT_MAX` for the app's callers together.

**Owner notice (#5198).** `AppHost` emits `'limit'` (`LimitNotice`: `kind`
`cap | route | period`, `cap`, an owner-safe `message`) when a cap refuses a
worker call or a REST create, a route limit answers 429, or the period cap
refuses. The shell (`limit-notices.ts`, wired in `wireHostEvents`, live copy
only) keeps the latest notice per kind per tenant in memory (count, last time,
24 h life, never persisted or shared between replicas: a heads-up, the counts
live in the usage metrics), publishes a `limit` event (reloads `smrt:shell`) and
the layout load returns `limitNotices` for the owner, shown by
`LimitNotices.svelte` with a Dismiss (`DELETE /api/shell/limit-notices`). It
reaches the owner even when the refused caller was someone else.

**Plan request cap per period (#5198, cloud only).** `request-cap.ts`:
`installRequestCapGate` (from `init`, after the method-code gate) builds a gate
over the plan's thresholds; `HostOptions.requestCap` (passed with `onRequest`,
so only for a holder with a tenant) reserves one slot synchronously before
`onApp` and returns an idempotent lease (`commit()` / `release()`).
The cap is a plan threshold on `api.requests` with `enforcement: 'block'`;
its `window` (`day|week|month|year` calendar UTC, `rolling` = 30 days) is the
period, the strictest threshold wins, `observe`/`warn` thresholds and other
metrics are not caps. Counts SERVED requests only (rows with no refusal
reason; a row belongs to the window its batch began in). One plan read and one
usage sum per tenant per 30 s, with concurrent cold or expired callers
coalesced onto one in-flight load per tenant (`inflight` cleared on settle and
invalidated on `reset()`), plus an in-memory count of served and in-flight
reservations: `commit()` keeps the slot once the request is served, while every
downstream refusal or failure (`401`/`403`, route `429`, `AppCaps` `403`,
any `404` including missing records, or thrown `onApp`) calls `release()` so unserved requests
never burn the cap, and TTL or calendar rollover during an in-flight request
neither drops active reservations nor underflows the new window's counter (the
reservation's admission timestamp rides into `RequestMeter`, which buckets per
UTC day and coordinates per-tenant snapshot reads with `flush()` under a short
bounded wait — failing open without caching on a stalled flush — so flushing or
midnight-straddling requests are neither omitted, double-counted, stalled, nor
charged to the next period).
Persisted counts lag the meter's 60 s flush and are per process, so the cap is
approximate (a tenant can pass it by about one replica's requests per read
interval). A refusal is 429 `{code: 'app_limit', cap: 'maxRequests', limit,
current, requested, resetsAt}`, counted as `refused: 'period_cap'`. A failed
lookup admits. The desktop builds no gate and passes no option.

Refusals are `AppLimitError` (an `AppError`): `app limit reached (maxRows):
this app holds 3 records of the 3 allowed; adding 1 would pass the limit`.
A cap refusal crosses the worker boundary typed: `WorkerReply.limit` becomes
`AppCallError.details` and then `EngineError.details`
`{code: 'app_limit', cap, limit, current, requested}` (a boot refusal carries
the same on its `EngineError`); callers read that, not the message.
`appLimitCap(message)` is only the fallback parser of the message prefix. A REST POST answers
403 `{error, code: 'app_limit', cap, limit, current, requested}`; a boot or
migration refusal is an `EngineError` `refused`. A method that would add rows
over the cap is refused with the limit message, not "failed, none applied".

Concurrency: with a row cap set, every capped write (engine create, REST POST
under a model route, `<model>_create` tool, `importRecords`, a method's
transaction) runs inside `AppCaps.withWriteLock`, a promise chain per worker,
so a check and its write are one unit and two creates with one slot left
cannot both pass. Holders never take the lock again (their inner creates are
`capChecked`), so it cannot deadlock; without a row cap it is a no-op.
Every POST under `/api/<route>` or `/api/<route>/<segment>` is treated as a
create (core's handler may route the second form to `handleCreate`). A
method's total check is on the SIGNED net change (creates minus deletes);
each model's own cap is on that model's growth.

Counting is the same `COUNT(*)` on SQLite and PostgreSQL, one per model table,
cached. The engine's own single create and remove (a remove is also under the
lock) move the cache; a REST/tool write, import, method or migration drops it,
so the NEXT capped create after one of those recounts every model table once,
under the lock. That is one `COUNT(*)` per table per such write, not a scan per
engine write; an app that writes mostly over REST pays it each time. Migration
steps are counted before and after inside their transaction, so a refusal
rolls the step back. Undo (`undoTo`, restoring archived rows or a deleted
model) is exempt from the caps: it restores what the app already held. The
model-count check skips a `direction: 'down'` boot; the row caps already gate
only `up` migrations, and method runs and the statement timeout never involve
a migration.
Not enforced: storage
bytes (the cloud profile meters storage separately), requests per period and
the 429 rate limit (core hooks, #5195). The method-run
window lives in the host (`AppLimits.methodRunState`, shared memory each host makes
for itself, a draft's own), so a swap, publish or structural change does not
renew the period; a process restart does.

## Generated model list search

`AppHost.searchRecords` uses the list permission of an app-owned model and
refuses guests. The worker validates the search, linked-record filter and sort
against visible fields of its live definition. It runs public collection
projections in ascending ID batches through the ordinary data lane. Source and
reference projections inherit the collection's tenant, model and field checks
and run under PostgreSQL's caller-bound RLS transaction. SQLite uses its app's
own database, the same worker authorization, and the same projection API.
Reference targets require their own list permission. Only the selected page
is hydrated through the source collection.

Typed predicates and link filters are passed to the collection. Text is folded
and matched literally in the worker. Ranking uses a bounded projection set
with a stable ID tie-breaker and returns its total only on success. A busy
broker, changed page, or exceeded work budget refuses the request. Search
pagination is stable while the searched data and grants stay the same.

## The caller: principals (#5188, slice 1)

Every call into an app worker names who is asking. This is the SQLite half;
the PostgreSQL half is "The broker" below.

- `engine/principal.ts`: `EnginePrincipal` is frozen plain JSON (`kind`
  `user|guest|system`, `tenantId`, `userId`, `authenticated`, `permissions`,
  no cross-tenant flags), with core's bounds. `enginePrincipal()` builds a
  user or guest from a VERIFIED session; `lib/server/owner.ts` `principalFor(owner,
  def)` is the one shell call to it (the owner holds every slug of the app,
  `appPermissionSlugs(def)`: `<table>.<list|get|create|update|delete|method>`,
  the collection core's `operationPermissionOf` reads for a runtime model).
  `kind: 'system'` is minted only by `mintSystemPrincipal`, which `index.ts`
  does not export (`invariants.test.ts` fails if `src/lib` or `src/routes`
  names it). A copy or look-alike is not a principal: `isEnginePrincipal` is a
  WeakSet of minted, frozen objects.
- Host and handle: `HostOptions.tenantId` is the app's tenant (cloud: the
  holder's; desktop: the installation's one tenant, the store pin, else the
  opening request's; default `DESKTOP_TENANT` for tests). The record API
  takes the caller first (`list/get/create/update/remove/runMethod/appTools/
  callAppTool/rest/listByIds/readStoredRows/countRows/runReport`).
  `onApp` and `AppWorker.call(op, principal, ...args)` throw `NoPrincipalError`
  (401) without a valid one and `PermissionDeniedError` (403) for another
  tenant, before anything is queued or posted. Engine work in the change queue
  (`callApp`) runs as the host's own system principal.
- Change-queue entry points (#5609): `execute`, `forkDraft`, `publishDraft` and
  `restoreSnapshot` take the caller first and check it before anything is cloned,
  queued, created or read (`requireOwnerPrincipal`): minted, same tenant, not a
  guest, and holding `OWNER_SLUG` (`_engine.owner`, granted only by
  `principalFor`, held by the system). The slug does not depend on the definition,
  which grows while a change batch replays. `ChangeEngine` (`asCaller`) checks the
  same. What runs inside is unchanged: engine work as the system principal on the
  owner lane, so the caller is gated at the entry, not re-checked per worker op.
  `authorCaller(owner, host)` builds the principal from the verified shell
  `Principal`, so a host of another tenant refuses it. `opts.author` stays a
  History label, not an identity. Tests: `change-principal.test.ts`,
  `author-caller.test.ts`.
- Boot gets the system principal in `workerData.bootPrincipal`; the worker
  refuses to start without it.
- Worker: `app-worker.ts` re-reads the principal off the wire
  (`readPrincipal`: shape, bounds, the app's tenant, a fresh frozen copy),
  then `authorizeOp` (`authorize.ts`) gates the op, then runs it inside an
  `AsyncLocalStorage` scope (`runAsPrincipal`) that `AppRuntime` reads
  (`currentOpPrincipal`). Guests are still refused (the policies below
  gate by slug, not by guest rules; opening them is a later slice). Change-engine ops (previews, value counts, dumps, purges, imports)
  are system only. Reads that core's REST gates only on sign-in
  (`list/get/listByIds/readStoredRows/countRows/columnInfo/tools/callTool`,
  REST `GET`, `runReport`/`compileReport` on the source model and the models
  its reference fields name) need the model's `list`/`get` slug; writes need
  `create/update/delete`/the method's slug.
- Generated surfaces: `AppRuntime.rest` no longer uses a pass-through
  `authMiddleware`; it gives the APIGenerator `resolvePrincipal` (core #5588:
  frozen snapshot, sign-in, `<collection>.<action>` on every write, tenant of
  body and filters). `mcp()` gets the caller's tenant, user and permissions.
- Tests: `principal.test.ts` iterates `WORKER_OPS` and shows every op throws
  with no principal and with a foreign one at the host, the handle and the
  raw worker thread, then two principals on one SQLite app. Other engine
  tests get the owner from `src/test/engine-principal.ts` (`hostOwner(host)`).

## The broker: one transaction per operation (#5188, slice 2)

Trust model: the worker and host are trusted engine code; author code runs only
in QuickJS. The broker is not a SQL sandbox and inspects no statements (`scan`
only gives trusted packages a proper door to a raised read). Its job
is that trusted main-thread code alone writes who is asking into the database.

- **Host thread, `db/broker.ts`.** One `Broker` per worker (`forWorker`),
  over a `BrokerBackend` (`pgliteBackend`: PGlite's own held `transaction()`;
  `postgresBackend`: the SDK's pinned session connection, destroyed on release).
  `AppWorker.call` registers `opId -> { principal, lane }` before posting; boot
  is `BOOT_OP` (0), registered before the thread starts, ended by the `ready`
  message. `OP_LANES` (worker-protocol.ts; `broker-host.test.ts` checks it covers
  `WORKER_OPS`): `data` (user ops), `owner` (`snapshot`, `copyTo`,
  `purgeArchives`, boot), `none` (`pruneSnapshots`).
- **Transaction per op.** The worker opens the op eagerly (before any in-process
  lock, so a connection is always taken first). The broker then: refuses a
  principal of another tenant before `BEGIN`; opens the transaction; writes
  `search_path`, `statement_timeout` and the six `smrt.*` settings
  (`postgresPrincipalSettings` from `@happyvertical/smrt-users/postgres-settings`,
  all `set_config(..., true)`); `SET LOCAL ROLE <schema>_r` (`_o` on the owner
  lane) when the config carries `roles`; then the ownership fence. Nothing is
  re-applied per statement (`scopeDatabase({ brokered: true })`). A reply ends the
  op: `AppWorker.settle` calls `broker.end(opId, ok)`, the call resolves only
  after COMMIT, a failed commit fails the call. Then `DISCARD ALL` as its own
  statement; a failed commit/rollback/discard destroys the connection (PGlite:
  poisons the backend, never closes the host's client).
- **Handles.** `AppRuntime.db` is a getter: the running op's handle
  (`BrokeredDatabase`, AsyncLocalStorage), `OperationEndedError` outside an op or
  after it ended, and a different object per op (collections bound to it are
  per op too). Statements of a nested `transaction` are savepoints. Ops of one
  worker run one at a time (`app-worker.ts` queue), which also gives SQLite its
  one-op-at-a-time. The handle's `url` is a per-worker `postgres:` marker so core
  treats it as a server (not embedded) and creates system tables once, which boot
  does as the owner (`warmCollections`).
- **Raised reads.** `countTable` and `scan` run one read with
  `smrt.system_context` raised, then restore the principal's value (a failed
  restore aborts the op). An op's statements take turns, so none of its others
  runs while it is raised. `openBrokered` offers `scan` to packages as core's
  `declarePermissionIndependentScan` (#6515); it refuses writes and sees the
  op's own uncommitted rows.
- **Death and deadline.** The worker thread exiting or its port closing rolls back
  every open op; `workerLimits.opDeadlineMs` rolls an op back and revokes it
  (`broker.end` then rejects).
- **Roles (`db/roles.ts`).** `provisionAppRoles(db, schema, login, roles?, {
  ownerLogin? })` creates NOLOGIN `<schema>_o`/`_r`, makes the login a member WITH
  INHERIT FALSE (16+; `NOINHERIT` before), grants DML to `_r` (default privileges
  too) and revokes TEMP from PUBLIC. With `ownerLogin` (split credentials, below)
  the owner role goes to the admin login WITH INHERIT TRUE instead and is revoked
  from the runtime login. `DatabaseConfig.roles` is set in production only on the
  hosted split profile (`lib/server/app-database.ts`). Side schemas (draft,
  rehearsal, restore copies, made by the admin connection) need no extra grant
  step: a copy carries the source's schema, table, sequence and column ACLs and
  ownership (`describeSchema`/`aclSql`), which name `<schema>_r`/`_o`.
- **Restore replay.** `restoreDump` checks each dumped column type
  (`assertColumnType`) against the `format_type` shape before it is interpolated
  into `CAST(? AS <type>)`.
- **Tests (in-process).** `broker-scan.test.ts` (raised reads), `broker.test.ts` (roles and settings in the op, threat 3
  kept handle and late message, threat 4 no settings/temp/advisory-lock leak,
  rollback on death and deadline, savepoints, tenant before BEGIN),
  `broker-host.test.ts` (no principal means zero statements, role/settings
  through a real worker, two interleaved principals, formula literal),
  `roles.test.ts`, `broker-invariants.test.ts` (transaction-local only),
  `restore-type-guard.test.ts`. `broker-roles.postgres.test.ts` is the gated
  real-server lane (bare login 42501, role A on B's tables).
- **Caveats.** Ops are serialised per worker on every database (not parallel
  within one app), so the interleaved-principals test proves identity per op, not
  concurrency; concurrency across apps (and an app's live, draft and report
  workers) is what the shared pool bounds. Portable bundles no longer carry
  core's `_smrt_*` tables (see "System tables in portable bundles" below).

## The shared pool, split credentials, the runtime login (#5188, slice 3)

- **One `BrokerPool` per process (`db/pool.ts`).** Replaces the per-worker pool
  (`3 * pool` per app). Every `Broker` of a hosted PostgreSQL app takes its
  connection through `pooledBackend(pool, tenantId)`. Bounds: `max` slots (hard
  cap on connections in use; the owner lane's admin connections count the same),
  `perApp` transactions per tenant, a bounded `maxQueued` wait (the next request is
  refused at once), an `acquireTimeoutMs`, and a `releaseTimeoutMs` after which a
  slot whose connection will not release is freed anyway. Refusals are
  `DatabaseBusyError` (a `CapacityError`, code `unavailable`, HTTP 503); the broker
  keeps it (`OpState.busy`) so `AppWorker.settle` fails the call with it instead of
  the worker's own error. The pool only counts slots; a `PoolDriver` opens
  connections (`postgresPoolDriver`: the SDK's `acquireSession`, which destroys the
  connection on release, so no session state survives; a reusable-connection API in
  the SDK would save the reconnect per op and is a follow-up).
- **Budget (`lib/server/host-lifecycle.ts`).** `HostLifecycle.brokerPool(config)`
  creates the pool on first use per server (`poolKey`) and reserves `slots + 1`
  (the +1 is the cancel connection, `POOL_CANCEL_RESERVE`) with `takeConnections`
  once; `ConnectionBudget.pool()` hands it to `AppWorker`, which then reserves
  nothing per worker (a swap, report or rehearsal worker is free; `take` remains
  only for a budget with no `pool`, the self-hosted per-worker path).
  `appAllowance()` is now `HOST_OVERHEAD.live + .draft`; the derived budget is
  `maxOpenApps * appAllowance() + slots + 1`. Slots: `brokerPoolSize`, else what
  `maxAppConnections` leaves (at least 2), else 10. Env:
  `SMRT_APP_SHELL_BROKER_POOL_SIZE`, `_PER_APP_TRANSACTIONS` (4),
  `_MAX_QUEUED_OPERATIONS` (64), `_POOL_ACQUIRE_TIMEOUT_MS` (5000).
  `hostMetrics().brokerPool` reports `{ inUse, queued, max }`.
- **Operation deadline, with cancel.** `WorkerLimits.opDeadlineMs` (shell:
  `SMRT_APP_SHELL_OP_TIMEOUT_MS`, every lane) now has a caller; hosted PostgreSQL
  also defaults `dataOpDeadlineMs` to 60 s (`DEFAULT_OP_DEADLINE_MS`, data lane
  only: boot, migration, snapshots and copies run long; none on the desktop). On expiry the
  broker first cancels the running statement from outside its connection
  (`BrokerTx.cancel`: `pg_cancel_backend(pid)` on the cancel connection, the pid
  read right after `BEGIN`), then rolls back; a rollback that stalls past 2 s
  destroys the connection instead. The call rejects with the deadline error; a
  late reply is dropped. PGlite cannot cancel (rollback and revoke only).
- **Concurrency per worker is unchanged: one op at a time.** The pool would make
  parallel ops safe from the database's side, but a runtime's caps cache, method
  queue and op handle are per worker, and the shell's busiest app has few
  workers; the pool's per-app cap (4) is above what live + draft + report
  workers can hold. Raising it later is an `app-worker.ts` change, not a pool one.
- **Split credentials.** `DatabaseConfig.admin` (type `PostgresConnection`) are the
  deployment's admin credentials, the role that owns the app schemas and the
  shell's own tables: the ownership claim (`claimApp`), `openAdmin` (copies,
  swaps, drops, `acquireOwnership`) and the owner lane (boot, migration,
  `snapshot`, `copyTo`, `purgeArchives`, run under `SET LOCAL ROLE <schema>_o`) use
  it. `connection` is the lesser runtime login, data lane only (member of
  `<schema>_r` INHERIT FALSE; no access to `_o`). Absent `admin`, one login does
  everything and no roles are set (self-hosted single-owner, unchanged).
  `lib/server/app-database.ts` builds the provider: `DATABASE_URL` is the admin,
  `SMRT_APP_SHELL_RUNTIME_DATABASE_URL` the runtime login. `provision(schema)`
  creates the schema, runs `provisionAppRoles` (owner role to the admin login) and
  `assertRuntimeLogin` as the runtime login before the app serves. Without
  `SMRT_APP_SHELL_RUNTIME_DATABASE_URL` the provider logs one structured
  `app-shell.database.no-role-isolation` warning at construction (behaviour
  unchanged). Call queue: a worker runs calls one at a time (`call-queue.ts`) and
  refuses the 65th waiting call with `DatabaseBusyError` (the pool's `maxQueued`).
  Provisioning over an existing schema moves its tables, views and sequences to
  `<schema>_o` (split credentials only).
- **`assertRuntimeLogin` (`db/runtime-login.ts`).** Refuses (naming every
  problem) a login that is superuser, BYPASSRLS, CREATEROLE or CREATEDB, owns an
  app table, has CREATE on an app schema or on the database, holds TEMP on the
  database, inherits an app role (`pg_has_role(.., 'USAGE')`) or holds any table
  privilege as itself; and app roles that are superuser/BYPASSRLS/CREATEROLE/
  CREATEDB or hold TEMP or database CREATE (the owner role may own tables and
  create in its schema). `runtimeLoginProblems` is the pure rule over catalog facts.
- **Caps advisory lock.** `AppCaps.withWriteLock(fn, h)` on PostgreSQL/PGlite takes
  `pg_advisory_xact_lock(hashtext('smrt-app-caps'), hashtext(<schema>))`
  (`takeCapsLock`) on the op's own handle, after its connection, and keeps it to
  COMMIT/ROLLBACK (the old in-process chain released before the commit). It
  invalidates the count cache after the lock (another connection may have
  written). SQLite keeps the chain.
- **System tables in portable bundles.** `_smrt_*` tables are core's framework
  bookkeeping (migration records, change log, tombstones, AI usage), made by the
  target's own boot (the owner role on PostgreSQL). They are not app data, so
  `db.tables()` skips them on both databases and `compare`/`populate` skip a
  legacy bundle's: carrying a source's rows made an import refuse ("Table
  _smrt_migrations already holds rows"). Intended; `portable-export.test.ts` covers
  the export and an older bundle.
- **Tests.** In-process: `pool.test.ts` (caps, queue, timeout, fairness, release),
  `broker-pool.test.ts` (the broker on a scripted server: 503, cancel before
  rollback, stalled rollback, owner lane), `runtime-login.test.ts` (rules, PGlite
  catalog), `roles.test.ts` (split grants), `app-limits.integration.test.ts` (caps lock),
  `lib/server/app-database.test.ts`, `connection-budget.test.ts`. Real server
  (`*.postgres.test.ts`, registered in `vitest.postgres.config.ts`, so
  `pnpm test:postgres` and CI's "Registered PostgreSQL Suites" lane run them):
  `broker-pool.postgres.test.ts` (42501 for the bare login and its `SET ROLE`,
  data vs owner session users, interleaved principals, the server's connection
  count under load, 503, a real cancel, no leak on a pool of one, the caps lock
  across two connections, an `AppHost` on split credentials),
  `runtime-login.postgres.test.ts` (real logins refused one by one),
  `broker-roles.postgres.test.ts`.

## Row-level security of run-time models (#5189)

- **Tenant-scoped on PostgreSQL only.** `toRuntimeModel(model, md, { tenantScoped })`
  registers `tenantScoped: { mode: 'required' }` when the database is not SQLite
  (`AppRuntime.register`); on SQLite an app's own models have no column and no
  policy (operations still run in the app's tenant there, for the shipped
  models of a package recipe: see "Package recipes"). The tenant column is `tenant_id UUID NOT NULL`, so a PostgreSQL app's
  tenant must be a lower-case UUID: `tenantFor(given, kind)` (`principal.ts`) gives
  the default `LOCAL_TENANT` and refuses anything else, at the host and the handle.
- **Who stamps it.** The worker enables core's tenancy and runs every
  operation (and boot) in `withTenant({ tenantId })` (`AppRuntime.tenantScope`), so
  collections, the generated REST and MCP stamp and filter by it. The engine also
  stamps explicitly where it writes through a collection (`create`, extract, record
  loads: `tenantStamp()`) and scopes reports to it (`compileReport(..., tenantId)`).
- **Policies.** `db/policies.ts` `applyRuntimeModelPolicies` calls
  `@happyvertical/smrt-users/postgres-policies` with a `PostgresPolicyScope`
  (`schemaName` = the app's schema, never `public`; only `@local/app` classes; the
  slugs the engine uses: SELECT = `<table>.list|get`, INSERT/UPDATE/DELETE =
  `create|update|delete`). It enables AND forces row-level security (policies hold
  for the table owner too: the single-login profile owns its tables) and creates
  the `smrt_*` helper functions in the app's schema. Policies call them through the
  transaction's `search_path`, so a copied or swapped schema keeps its own.
  Run in the boot transaction right after the DDL (`bootOn`), and at any boot whose
  catalog check finds a table without flags and four policies (restore, import,
  copy, an app that predates this). A model the generator skipped refuses the boot.
- **Bypass.** `smrt.system_context` (the system principal: boot, owner lane) passes
  every policy. Copies, dumps and portable reads/writes (`readAllRows`,
  `scopeForPortable`) set it themselves instead of `row_security = off` (which
  errors on forced tables) and refuse first when a table's policies would hide
  rows from the role (`row_security_active`). A superuser or BYPASSRLS role
  bypasses row-level security whatever FORCE says: the split-credentials startup
  check (`assertRuntimeLogin`) refuses such a runtime login; the single-login
  profile has no database-level isolation (its startup warning says so).
- **Existing tables.** A table that predates the column gets it before the planner
  would add it NOT NULL (`backfillTenantColumn`: nullable, every row the app's
  tenant, NOT NULL). Portable bundles never carry the column on the app's own
  tables: export leaves it out, import stamps it (`postgresPortable(tx, tenantId)`;
  `ImportUserAppOptions.tenantId`, `MigrateToPostgresOptions.tenantId`).
- **Apps sharing a tenant.** Policies decide by tenant and slug, not by schema.
  Separation between two apps of one tenant is the per-app role (#5188).
- Tests: `runtime-rls.postgres.test.ts` (PGlite and, with `SMRT_TEST_POSTGRES_URL`,
  a real server): another tenant reads, changes and adds nothing; removing the
  policies fails it.

## Lessons

- A worker must not be terminated while `@happyvertical/sql`'s startup HMAC key
  job is pending (Node aborts the process); `app-worker.ts` settles it before
  reporting ready.
- If V8 overflows its own stack inside WebAssembly, QuickJS cannot recover; the
  small QuickJS stack limit keeps its error first, and a host-level failure
  discards the WASM module instance.

## Worker footprint (#5183)

Resident size added per app worker (RSS from `ps`, macOS, Node 26.8.1, SQLite;
ratios, not Linux targets; at 1 worker the host's own share is included), at
1 / 4 / 8 workers: origin/main 153 / 98 / 90 MiB; with items below, unbundled
114 / 68 / 59 (-34% at 8); bundled 81 / 50 / 45 (-50%).

- **Young generation cap (#5212).** `AppWorker` passes `resourceLimits` from
  `HostOptions.workerLimits` (`{ youngMb, oldMb }`; shell:
  `ShellContext.workerLimits`), engine default `DEFAULT_WORKER_LIMITS` = 16 MiB young,
  512 MiB old (the desktop); the cloud profile defaults to `HOSTED_YOUNG_MB` = 4 (#6350),
  resolved once in the shell host (`budgetedLimits`), never in the worker; `youngMb: null` restores V8's own (about 48 MiB committed).
  Young generation precedence: the app's `AppLimits.workerYoungMb` (from
  `ShellContext.appLimits(tenantId)`), then the process-wide value
  (`SMRT_APP_SHELL_WORKER_YOUNG_MB`, cloud only like the other worker env, or
  `workerLimits.youngMb`), then the profile default. Whole MiB, 1 to 64; anything else is
  refused (env at the first host open, `workerYoungMb` when the host opens). It is fixed
  when a worker is built, so a change applies at the app's next open or wake.
  Cost of 4 vs 16 MiB (400 creates then 40 lists of 400 rows, median of 3):
  writes unchanged within noise, reads +16% (about 0.5 ms per list); the
  import-workflow suite (default vitest config) takes the same time; RSS per
  added worker (source mode, 1 / 5 / 10 workers) 45 / 43 / 40 -> 34 / 32 / 30
  MiB. 2 MiB saves 2 MiB more but reads +21% and writes were less steady, so 4.
  A host that values latency over memory may pass 8-16. A bundled worker's heap
  is smaller, so the cap moves it less.
- **Split worker bundle (#5213).** `tools/bundle-worker.mjs` (esbuild, part of
  `pnpm build`, after `tsc`) writes `worker-bundle/app-worker.js` + chunks (package root, gitignored).
  Selection (#6349), one resolver `selectWorker` (`src/engine/worker-select.ts`) for the engine
  host and the shell host: `SMRT_APP_SHELL_WORKER` unset/`source` = source worker (default);
  `bundle` = strict (refused when the bundle is missing or invalid); `auto` = the bundle only
  if it validates, else the source worker with a recorded reason. A configured `workerUrl`
  wins. `tools/bundle-worker.mjs` also writes `worker-bundle/manifest.json`
  (`schema`, `appShellVersion`, `esbuildVersion`, `entry`, `inputDigest`, `outputs`, plus
  `inputs`: sha256 of every `dist/` file bundled, which `inputDigest` covers). Validation
  (`checkWorkerBundle`): manifest parses, `appShellVersion` equals the package's version,
  `inputDigest` equals the digest of the recorded `inputs` map (pure, no I/O), the entry
  output digest matches, and `dist/engine/app-worker.js` still has its recorded input digest
  (a stale bundle). The other `inputs` hashes are informational (a record of what was bundled):
  the bundle is self-contained, so they are not re-hashed at boot. Reasons: `missing | manifest-invalid | version-mismatch |
  digest-mismatch`. It runs ONCE per process at the first selection and is memoized
  (process-wide, so an inlined engine copy shares it). Mode and reason: one stderr line per
  process `app-shell worker mode=<bundle|source> reason=<...>`, `AppHost#workerMode`, and
  `workerMode` in `/api/_runtime/health` (additive; operational diagnostics, no UI action,
  so no API/MCP counterpart is needed; `describe()` is unchanged). The esbuild recipe
  (externals, banner, `keepNames`, `legalComments: 'none'`, manifest writer) is the export
  `@happyvertical/smrt-app-shell/worker-bundle-recipe`, shared by `tools/bundle-worker.mjs`
  and a host that bundles from its own locked tree. `charset: 'ascii'` measured no gain
  (bundle still has non-ASCII comments from dependencies; boot and heap unchanged), so it is
  not used. Compressed bundle dir: about 2.1 MiB gzip (10.3 MiB raw) after the lazy optional
  peers below went external (#6349). Those peers (`bull`, `bullmq`,
  `@google-cloud/tasks`, `@mlc-ai/web-llm`, `msgpackr-extract`) are CommonJS or
  emscripten code that reads `__dirname` (undefined in ESM) and loads sibling files; the
  jobs stores and WebLLM `import()` them lazily in a try/catch, so they resolve from the
  host install exactly like the source worker's and an absent peer gives the stores' own
  "X is required" error. They are not app-shell dependencies. `worker-bundle.test.ts`
  fails on any new bare `__dirname`/`__filename` in the bundle (allowed by content: jiti's
  wrapper parameters and a regex list).
  Desktop products: with `"workerBundle": true` in `smrt-desktop.json`, smrt-desktop's
  `worker_bundle` stage builds this bundle from the installed package's own `dist/` and this
  recipe (the bundler statically refuses a recipe module that imports anything but Node built-ins, so keep it that way; the check limits imports, not behavior), and the sidecar runs
  with `SMRT_APP_SHELL_WORKER=auto`; the launch smoke fails unless health reports
  `mode=bundle` (smrt-desktop README "Worker bundle"). The bundle's own lazy imports of
  packages a desktop product removes are declared in `package.json`
  `smrtDesktop.lazyImports`; add a specifier there when the worker gains another
  intentional on-demand load of an optional package.
  Unbundled stays the default.
  default. The 22 MiB output sits outside `dist/` so it is not in the published
  tarball (a local registry refused it with 413); a host builds it from the
  repo with the package build (`pnpm --filter @happyvertical/smrt-app-shell build`,
  or `node tools/bundle-worker.mjs` after `tsc -p tsconfig.lib.json`).
  `worker-bundle.test.ts` rebuilds it, opens a host in bundle mode, writes and
  reads, and checks the worker thread loaded only bundle files. Rules: NO identifier minification (smrt claims tables by class name;
  `keepNames` also stops the bundler renaming a colliding class); `libsql`
  (native, so a direct dependency here), DuckDB, and `quickjs-emscripten` (its
  `.wasm` sits beside its glue code) stay external and resolve from the
  package, so the bundle must stay inside the package. The whole engine suite runs
  on it: `pnpm test:bundled-worker`. First wake (open, define, create, list):
  about 390 ms unbundled, 237 ms bundled. `NODE_COMPILE_CACHE`: bundled warm
  wake 237 -> 195 ms for +2-5 MiB per worker. Decision: set it for HOSTED
  (replicas wake often; point it at a writable directory kept across restarts,
  shared by the replicas of one build), NEVER for the desktop (one long-lived
  process, the saving is one wake, the memory is paid per worker). The engine
  does not set it; it is the process environment's.
- **Reports load on report paths only (#5214).** The app worker imports
  `@happyvertical/smrt-reports` only to compile a definition's reports at boot
  (an app with none never does), run one, or classify a `runReport` error
  (`reports.ts`, `app-worker.ts`, `worker-handle.ts` import it on demand).
  `definition.ts` loads it for `validate` everywhere except the app worker
  (`workerData.appWorker`), which never validates. `worker-loads.test.ts` runs a
  worker under a module-load recorder (`test-support/load-recorder.mjs`) and
  fails if reads and writes load it. Measured about -10 MiB per worker at 8
  (more than the 3 MiB of source it holds, via what it pulls in); a worker
  serving a first report takes about the same (195 vs 200 ms: the report read
  worker pays the import it used to pay at start). Other rare paths (bulk
  load, extract, merge, sandbox, publish) were measured and left alone: the
  worker loads 13 engine modules of 143 KiB in all, of which those four are
  about 50 KiB of source; publish, import and portable export are not in the
  worker's graph. The remaining weight is core's 290 modules (3.9 MB).
- **Bench (#6349).** `node tools/bench-worker-boot.mjs` (built package, plain
  `node`) reports boot median/p90, per-worker heap, RSS added at 1/5/10
  workers and RSS after close, for `--modes source,bundle`. `--young-mb N`,
  `--old-mb N` override worker limits, `--node <path>` runs it under another
  node binary (pointer compression), `--json` for machine output.

## Calculated fields (#4916)

`FieldDef.calculated` uses core's `GeneratedExpression` (SQL SDK operand data).
`addField` and `setCalculation` validate through `runtimeModelEntry` at plan
time; hidden inputs and generated-to-generated references are rejected by core.
SQLite owns the VIRTUAL column. Writes use the common coercer and generated core
record commands explicitly refuse calculated inputs with typed EngineError (invalid); generated REST/MCP surfaces instead accept an unchanged value and refuse a changed one like readonly inputs, allowing whole-record round trips. `setCalculation` requires approval for conversion, replacement and clearing and replaces the column transactionally;
clearing materializes current calculated values into a writable column. Undoing the clear refuses if writable values differ from that materialized snapshot (including populated rows created later), so it never discards later edits. Converting a writable field archives
its originals and is risky. Undo restores those originals or the old expression. Calculation archives encode JavaScript numbers directly, preserving finite double precision.
Renames rewrite expressions; hide/remove/type change refuse named dependents.
Changing a calculated field's type replaces its generated column directly and
validates the expression against the new type, without archiving derived values.
`titleField` optionally names the record label, with first visible text as fallback.
The expression grammar includes SDK 0.112.3 conditional, numeric, text and
calendar functions and typed date-only literals. All are display-only in
`src/engine/formula.ts`; evaluation stays in the database. Engine `date` fields
map to core datetime. Any expression referencing those fields, or containing a
datetime literal, is temporarily refused at plan time on every dialect
(sdk#1516). Date-only literal calendar expressions remain usable for integer/text results. Date outputs are temporarily refused too: core requires an immutable datetime result, while date-only literals and addDays produce date values. Reference and
lookup/title keys cannot be calculated; bulk upsert keys must remain writable. Reference walks include
all nested function arguments and conditional branches. Regression suites:
`portable-calculations.test.ts` and `keyword-fields.test.ts` (all eight SQL
keyword field names across CRUD, bulk loads, reports and calculations).
Test design and required validation: [engine-4916-tests.md](engine-4916-tests.md).

## Definition reports (#4916)

`reports?: Record<string, { label?, description?, spec: RuntimeReportSpec }>`
is additive format 1 data, never the RuntimeReport table. `defineReport`,
`renameReport`, `removeReport` are structural commands. Defining compiles with
smrt-reports against the app's own visible fields; boot revalidates saved specs.
`removeReport` requires approval; `renameReport` is immediate. Renames rewrite field references; destructive field changes list report dependents.
`host.runReport(nameOrSpec, { maxRows?, timeoutMs? })` works frozen or in drafts.
PostgreSQL date buckets use a transaction-local UTC calendar, matching workbook
dates and the in-memory report runner.
The SQL compiler/runner supplies bounded aggregates on app.db, tenantId null.
Defaults: 1000 rows, 5000 ms; allowed ceilings: 1000 rows, 10000 ms. A dedicated
read worker is terminated on query timeout, without killing the app worker.
Columns preserve the compiler's money/date hints: counts stay unitless, while
sum/min/max/avg keep source units. Choice hints are added from the definition.
Reference dimension columns add
`reference` and `labelColumn`; rows carry that label next to the original id,
resolved in one query per target model, using titleField or first visible text.
The server catalog's engine-tools adapter calls the same owner check and builder
path; app_runreport names the records target, builder commands the structure target.

Assistant `app_runreport` spells filter comparisons the grammar's way before
parsing (`!=`, `<>`, `neq`, `not_equal` become `ne`; the advertised op list comes
from `RUNTIME_REPORT_FILTER_OPS`). A rejected spec keeps its parser reason across
the worker boundary (`reportError.reason`, `invalid_spec` only) so the model can
correct it; the catalog's `report_failure.summary` is the owner's fixed plain
sentence (`reportFailureForOwner`), `error` the model-facing detail (#5172).

## Atomic bulk loads (#4916)

`loadRecords { model, rows, mode: 'insert'|'upsert', key?, references? }`
is structural. Upsert requires visible writable key fields; all modes, including insert and upserts without updates,
require approval outside a draft. Apply re-prepares inside the migration transaction and refuses if updates exceed the reviewed count; callers must plan again. Draft publish prepares fresh bounds in its rehearsal over current live data and pins their counts to the reviewed publish digest. `references[field] = { model, by }`
resolves lookup values with one query per target model. The dry-run preview
returns insert/update/unchanged/rejected counts and up to 100 zero-based row,
field, reason problems, never whole rows. Rejected input refuses the plan with bounded row/field reasons before approval, and refuses the entire load.
All data-command undo journals (load, extract and merge) are capped at 10,000 affected rows and 8 MiB of stored JSON. Preparation refuses oversized source journals; a final check inside the migration transaction includes postimages and rolls back the whole command on overflow. Input fields, upsert keys, lookup keys and merge selectors must name own visible
fields; inherited object keys receive the same typed refusal as unknown fields.
Bounds: 10,000 rows and 8 MiB total JSON command data per call. Calculated input is refused.
Preparation uses the record coercer, then collection writes use bounded
100-record SDK savepoint scopes inside the one migration transaction. Releasing
a savepoint never commits the outer transaction; a later-batch failure rolls
back all earlier batches and archives. Each scope uses core
`withCallerOwnedDatabaseTransaction` so record hooks and validation stay intact.
Load planning reads affected originals and `pragma_table_xinfo` metadata, without
copying a database or writing records, archives, files or SDK defaults. Preparation
and apply share the exact JSON serializer and UTF-8 byte arithmetic: each load
postimage is `{ $load: 1, hashes: { column: SHA256-base64 } }`. Digests have fixed
44-byte values even when SDK slugs, defaults, timestamps, save hooks or generated
columns have unpredictable contents. Inserts protect every stored column; updates
exclude generated columns and restore only columns whose before/after digests
differ. Command inputs retain their independent 8 MiB bound. Apply verifies the
persisted journal byte total agrees with preparation, inside the same transaction.
Planning still builds the existing upsert and reference lookup maps from their
model rows; its read cost is proportional to those models, not the entire database.
Original raw rows (including nulls and timestamps), inserted ids and the versioned
postimages are journaled in `_archive` for undo. Legacy full-value postimages remain
readable. Undo restores only the columns changed by the command, preserving later edits to other fields. Changed command-owned columns, user-deleted rows, edited command-created records, and reused removed ids refuse undo transactionally, even with approval. Older row journals without postimages refuse rather than overwrite data. Every load has a
pre-migration snapshot and stable per-command ids, so draft publish replays the
load against current live keys and lookup data rather than copying draft rows.
Undo of a data migration requires approval; its preview names affected fields, removals and recreations.
Undo plans reuse the down migration’s row/reference/calculation guards in a read-only
preflight against the destination definition. Known conflicts appear as `preview.refusal`;
they never relax the fresh guards inside apply’s transaction. `undoTo` preflights
its first pending step; subsequent steps are checked against the state reached during apply.
Load undo refuses surviving references to its inserted rows (including hidden
references), preserving all rows and the current version on refusal. The shared
load/extraction guard scans each reference field once against the set of created
ids, rather than rescanning its table for every inserted row. Refusals name up to ten surviving referring records with human-readable model, field and record labels.

## Extracting a column (#4916)

`extractModel { model, field, into, titleField?, normalize? }` is structural and
risky: text/choice values become references, originals remain archived for undo.
A new target has a required text title field (`name` by default); an existing
target matches its titleField or first visible text. Exact matching is default;
`normalize: true` trims and compares case-insensitively. The preview reports
rows/distinct/folded/create/matched counts. Empty strings (and whitespace-only strings with normalization) become null references; undo restores their exact original text. Null values remain null. Ambiguous existing labels refuse the command. Undo restores originals
and deletes only created target rows, refusing surviving references (including
hidden references) added since extraction. Source references written after extraction also refuse undo, including references to pre-existing targets, so ids never become text. Publish extracts current live values.

## Merging records (#4916)

`mergeRecords { model, keep, merge: ids[], fields?: { [field]: 'keep' | id } }`
is structural and always risky (1–1000 distinct merged ids). The plan lists
reference counts by app model, including hidden reference fields. Every reference
to a removed id is repointed to keep; chosen writable values survive on keep.
Raw originals and changed-column postimages are archived before updates/removals. Undo
restores only changed columns and merged-away records; later deletions of merge source rows or conflicting edits refuse the whole undo. Referring records deleted later stay deleted and are skipped; undo returns `skipped` and includes that count in its summary (also aggregated by `undoTo`). A removed id reused since the merge also refuses. Draft publish
recomputes affected references on current live data. No arbitrary SQL is accepted.

## Workbook target (#5034)

`createEngineImportTarget(draft)` uses replayable data commands and the shared
spreadsheet contract. Names reverse through the retained plan. Temporary source
row/lookup fields are hidden by `seal()` before the workflow releases its draft
hold; source-row read-back remains bounded through `readStoredRows` (engine-only,
no tool surface). Preflight refuses unsupported calculations before loading.
The 10,000-row fixture rehearses publishing all 500-row command versions under
unchanged journal caps. See [imports](imports.md). `defineModel.titleField`
preserves the workbook's explicit display field.

## ChangeEngine (changes waiting, #5178)

`change-engine.ts`: the interface the shell's batch service talks to, and
`SqliteChangeEngine` (`createSqliteChangeEngine()`) over `forkDraft` /
`previewPublish` / `publishDraft` / `undoTo`. Every method takes a `principal`
(an `EnginePrincipal`, #5188: refused unless it was built by `enginePrincipal()`
for the live host's tenant, never a guest, and holding `OWNER_SLUG`: `asCaller` is
`requireOwnerPrincipal`, so `previewPublish`/`checkBatch` refuse a member too) and an optional `fence` (#5190),
unused on SQLite. Hosts are passed in.

- `rebuild(principal, live, { draftDir, store, commands: {key, command}[], author, signal? })`:
  fresh fork, commands replayed in order. A command that no longer applies gets
  a `depends_on_removed` blocker and the rest still replay. Live is only read;
  an abort or fatal error discards the new copy. The caller discards the old copy.
- `checkBatch(principal, live, draft)`: blockers `base_moved`, `replay_failed`,
  `report_uses_removed_field`, `same_field_twice` (`findChainBlockers`, from
  versions and steps); overwrite counts (`recordsUpdated`, `recordsMerged`,
  archived values) are shown only, never blocking; `engineDigest` is the
  rehearsal's `replayDigest` (what `publishDraft` takes as `expect`);
  `reviewDigest` is what the owner's review pins: the chain plus ONLY the
  overwrite figures (load `update`, merge `removed`), so live rows that
  overwrite nothing do not move it; `batchDigest(reviewDigest, cards)` adds the
  cards. Blockers carry plain-words messages and `versions` (the working copy's
  version numbers) so the caller can name the owning cards.
- `undoBatch(principal, live, { versions, author })`: `undoTo` the parent of the
  first applied version. Never restores the pre-apply snapshot, so records added
  after Apply stay and archived values come back. Live must not be frozen.
