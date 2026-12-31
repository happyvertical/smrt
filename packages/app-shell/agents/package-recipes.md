# Package recipes (#6516)

How an app turns on a recipe a SMRT package declares and runs the package's
own operations. Rules that hold for the whole engine are in
[shared engine](engine.md); several operations as one transaction are in
[package operations](package-operations.md).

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
