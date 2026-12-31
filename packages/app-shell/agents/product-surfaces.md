# Attention, Help, backup, phone access and product accent

Four product-facing surfaces of the shell. Their user-facing contracts are in the
README ("Needs your attention", "Help and `manual_search`", "Phone access", "Product accent").

## Attention (`@happyvertical/smrt-attention`)

- `src/lib/server/attention.ts`: sources are approvals waiting for a decision and
  changes waiting to apply. The scope (tenant, `human` recipient) is built from
  the verified owner principal only (`ownerOf` in `GET /api/shell/attention`).
- Every source calls `assertOwner()` inside `runAs(owner)` and compares the
  scope with that owner before returning a row. A recipient match alone never
  authorizes a record. A new source must do the same.
- Any failing source rejects the whole read. The layout turns that into
  `attention: { ok: false }`: the page says "unavailable", the header link and
  menu badge show no count. Never render a failed read as an empty queue.
- Owner only: staff and signed-out visitors get `attention: null` from the layout.

## Help (`@happyvertical/smrt-manual`)

- `src/lib/server/manual.ts`: chapters come from `SMRT_APP_SHELL_MANUAL_DIR`
  (regular `.md` files only, at most 64, 256 KiB each). No chapters means no
  `/help`, no menu entry and no `manual_search`: do not register anything from
  an empty manual.
- `manual_search` is added in `catalog.ts` only with a manual and the owner is
  re-checked on every execution (`isOwner` bound to the calling principal). The
  assistant instruction is appended by `composeSystemPrompt`.
- The full manual, including model-free lexical search, calls `ownerOf` before
  reading the bundled chapter or its index.
- `GET /api/shell/help/context` accepts one allowlisted view and, where needed,
  one exact model or report name. It uses `callerOf` without guest admission.
  `context-help.ts` projects one live definition and rechecks staff model
  grants on each read. A staff report uses the existing readability gate and
  omits report configuration. Hidden fields and references to unreadable
  models are excluded. Rendered labels are plain text.
- Only the in-app model loop sets the `contextualHelp` call scope. Its optional
  `manual_search` context returns the same generated chapter as the panel,
  marks raw results transient and stores a neutral lookup note for replay.
  Static keyword search and the local Ask Help contract keep their existing
  scopes.
- `local-help-provider.ts` publishes the host selection through a process-local
  registry slot. Trusted product code registers the default and any alternate providers before importing
  `./start` or `./embed`. Browser code calls the JSON Help route.
- `local-help.ts` owns the explicit question operation shared by that route and
  the ordinary owner MCP endpoint. Target discovery only reads process-local
  registration. Each request resolves an explicit target or the default. A
  qualification block refuses the selected provider before a status probe, and
  an unavailable target never causes another provider to run. The service
  checks the owner and local profile before
  looking up Help evidence. It only invokes the selected local provider after
  the lexical evidence check. The model selects passage numbers. The server
  builds all excerpts and links from actual retrieved sections. The ordinary
  assistant and workbook planning catalogs have no access to this operation.

## Product theme and owner look

- `src/lib/ui/theme.ts`: `SMRT_APP_SHELL_THEME` parsing (unknown -> `smrt` + warning),
  and `resolveAppearance` (saved owner choice over product default). Layout load
  returns `appearance`; the layout passes the saved choice to both `AppShell`
  and `themeScript`. The browser cache is optional. Do not edit preset token
  values here.
- `src/lib/server/appearance.ts`: owner-only `GET`/`PUT /api/shell/appearance`
  and `app_getappearance` / `app_setappearance` MCP tools share validation
  and persistence of `theme`, `colorScheme`, `palette` and `density` in the
  assistant preference. Bearer clients need `assistant.customize` and live
  ownership. The assistant and workbook-planning tool catalogs omit these
  tools. Layout passes a saved density ahead of localStorage in both
  `themeScript` and `AppShell`; legacy rows retain the browser fallback.

## Backup (`@happyvertical/smrt-cli/app`, #6445)

- The code is shared: `@happyvertical/smrt-cli/local-services`
  (`packages/cli/agents/local-services.md`). The files here bind it to the shell,
  and the screens are smrt-svelte `settings`. Names below are the shared files.
- `backup.ts` owns the owner's choice, the schedule, the code
  step and the operations the routes and MCP tools share. Snapshot format,
  targets, retention and every restore refusal are the CLI's: never copy or
  relax one here. Contracts: README "Backup".
- `backup-copy.ts` makes the private copy a backup reads. Each open database is
  written by the connection that owns it (`VACUUM INTO`, `AppHost.copyDatabase`);
  **never open a live database file with a second SQLite library**.
- `backup-restore.ts`: a running app never replaces its own data.
  `prepareRestore` leaves a checked request without secrets;
  `settlePendingRestore` acts on it in `hooks.server.ts` **before**
  `runtime.ready()`, never rejects, and is skipped for operator commands.
  Nothing slow may be added there: the desktop's health probe gives up after
  60 s, which is why the vault's snapshot is downloaded beforehand.
- Settings and results are `backup-settings.json` (0600) in the **state root**,
  not the data root: a restore must not replace them.
- **Never log, store or return a recovery code** except from
  `POST /api/shell/backup/code`. No MCP tool takes or makes one, and the tools
  are in `ASSISTANT_DENIED_TOOLS`. `app_restorebackup` becomes a
  `restore-backup` Approval; only `decideApproval` and the owner's own route
  call `prepareRestore`.
- No backup runs before the code was confirmed; vault account records are
  published only then.
- `vault-follow.ts` (#4810): the runtime's `vaultWriter` at the start of the
  app, and `followChosenVault` for a vault chosen while it runs (another account
  than the one already followed waits for the next start). The runtime's gate
  covers this process's registry only; the person's app runs in a worker, so
  its engine asks `admitAppWrite` through `HostOptions.admitWrite`, which runs
  the gate's own step (`runtime.admitVaultWrite()`), including its wait of at
  most 3 seconds for the relay's first answer. Only an answer of the relay (or
  joining an account that has data) makes the app read-only, and only while
  the vault is the target: `leaveVault` runs for every other choice, and
  `vaultWriterConnection` answers `null` at the start, so app-runtime forgets
  the refusal (its README, "Leaving the vault"). `BackupState.vault` is set
  whenever writes are refused, whatever the target. Both refuse
  with `VaultWriteRefusedError` (409 `must_restore_first`). Not gated: reads,
  the private draft copy, repairs when the app opens, sign-in, and backup and
  restore settings (files). Screens use `VaultWriterStatus.writable`, never
  `state`.

## Phone access (`@happyvertical/smrt-desktop/lan`, #6447)

- Shared like Backup, above. `phone-access.ts` owns the owner's choice, start and stop, the
  entitlement read, the routes' and the MCP tools' shared operations. The
  listener, identity, tickets and paired phones are the library's. Contracts:
  README "Phone access".
- Only the build's entry has adapter-node's handler: `tools/embed-entry.js`
  passes it to `servePhones` through the embed slot, for `./start` and `./embed`
  alike, unawaited. Every failure becomes `problem`; nothing here may reject
  into startup. `stopWork` in `hooks.server.ts` stops it. Under `vite dev` there
  is no handler and `available` is false.
- State is `<data root>/lan/phone-access.json` (0600, replaced whole) beside the
  library's identity and phone list. It must be readable at start, before any
  sign-in, so it is not a preference.
- The entitlement comes from the registered grant source, not `FeatureResolver`:
  the desktop database has no feature tables. The last answer is saved and
  stands while a lookup fails.
- **Never log, store or return a pairing ticket** except from
  `POST /api/shell/phone-access/ticket`. No MCP tool makes one, and the tools
  are in `ASSISTANT_DENIED_TOOLS`.
- A phone reaches `/api/mobile/` and `PHONE_PAGES` (`phone-access.ts`), nothing
  else. A route added below a listed prefix is reachable by any paired phone:
  `phone-access.test.ts` pins them all, so review it, then pin it. Never list
  setup, settings, AI accounts, backup, phone access, import or MCP. Layout data
  `phonePages` hides their links; `PhonePages` catches the rest.
- A route under `/api/mobile/` must go through `phoneRoute` (`phone-sessions.ts`), which
  is a 404 for a request the phone listener did not pass on. Add it to
  `.gitignore` as authored, and to the pins in `phone-access.test.ts` (walks all
  routes) and `invariants.test.ts`.
- `phone-sessions.ts` maps a paired phone to a session of the person who showed
  its code (`PairedDevice.pairedBy`; `authMethod: 'mobile'`, lifetime
  `'never'`), only while `isLocalInstallationOwner` (`host.ts`) says they own the
  installation. Ask that, never count owners. The token stays in memory;
  sessions an earlier process left are ended before the first use. It is the
  owner's full authority, so `refusePhoneSessionCookie` must stay right after
  `runtime.handle`: without it the token works as a cookie on every route.
- `runtime.handle` reads sessions from cookies only, and the listener removes a
  phone's cookies. `withPhoneSession` shows it the phone's session during that
  step only, so `ownerOf(event)` works on a phone. Ask `isPhoneRequest(event)`
  where a phone may not decide, as for approving a restore. A new mobile route
  uses the contract's `guard`.
- `src/lib/ui/qr.ts` draws the code; the ticket is never sent anywhere to be drawn.

## Package actions (#6693)

A product offers smrt packages; an app turns their recipes on; the shell shows
what the packages declare. No file here names a package.

- **What a product sets.** `SMRT_APP_SHELL_PACKAGES` (package names, comma
  separated) and, when the packages are installed beside the product and not
  beside the shell, `SMRT_APP_SHELL_PACKAGES_FROM` (an absolute path or
  `file:` URL to resolve them from; a directory means its `package.json`). An
  embedder passes the same as `configureShell({ packages, packagesFrom })`.
  `offered-packages.ts` reads them once and every `AppHost.open`, receive,
  backup and restore path spreads `offeredPackages()`, so a stored app whose
  recipes are on always opens with its packages. A bad name stops the start.
- **One way in.** `package-operations.ts` (`listPackageOperations`,
  `runPackageOperation`) is what the REST routes
  (`GET /api/shell/package-operations`,
  `POST /api/shell/package-operations/<recipe>/<operation>`), the tool catalog
  (`catalog.ts` adds each operation under the package's own tool name, live
  only) and the pages all call, so the three cannot differ. Owner only. The
  engine checks the caller and keeps the write in one transaction; the
  package's refusal ("Insufficient stock…") is passed on word for word.
- **Cannot be undone means approval.** An operation whose `effect` is
  `destructive` is never run by a route or a tool: it becomes an Approval
  (`kind: 'package-operation'`) and only `decideApproval` runs it. Asked while
  changes wait, it is refused before an approval exists.
- **Forms** (`/actions`, `/actions/<recipe>/<operation>`). The form parts are
  smrt-svelte's (`@happyvertical/smrt-svelte/operations`: `OperationForm`,
  `RecordPager`; pure rules in `/operations/forms`), shared with the cookbook
  host. `operation-forms.ts` picks the form: the one the package wrote when
  the operation carries it (`form`), else one made from the input schema
  (needed fields first; `<thing>Id` picks from the app's list of that thing
  when exactly one list fits; `<when>At` is a date). An input a form cannot
  hold (a needed nested object, a secret) has no form and stays an API and
  assistant operation. A picker whose model the app has no list for is a plain
  id box: `operationChoices` is the one place to change when the engine can
  list a package's records.
- **The request key.** An operation that takes `operationId` gets one made by
  the page's load, sent hidden, kept across a failed send and replaced after
  a success, so pressing twice records once. It is never a box.
- **The page sends to the REST route**, not a form action: one caller check,
  one set of error words. `describe` carries `packageActions` (a count) so the
  menu offers Actions only when there are some. A paired phone does not
  reach Actions: `PHONE_PAGES` is as it was, and the menu hides the entry.
- **A list a package keeps.** `describe` carries `packageKept` (per list, the
  record actions the engine's `packageWriteProblem` refuses), and `can()`
  (`lib/ui/access.ts`) answers no for them, so a stock level list shows no
  Add, Edit or Delete. The engine refuses those writes whatever the page shows.
- **Not here yet** (needs the engine, smrt#6516 follow-ups): the form a
  package wrote reaching the shell, a list's label from its recipe, and
  choices for a package model the app has no list for (a stock-keeping unit
  under `products.simple`).

## Starters (#6694)

A starter is a catalog template whose `template.definition.recipes` names
package recipes. It is the product's data (a `*.template.json` file in
`SMRT_APP_SHELL_TEMPLATES_DIR`); `lib/templates/shipped.ts` names no package.

- **One format.** The engine's `Template`, as every other catalog entry. The
  lists a recipe brings are the package's: a starter does not spell them out
  (a model with `extends` is ignored), and may add plain lists of its own.
- **Loads without packages.** `entryProblem` checks the recipe ids' form and
  the template's own lists only. Whether the recipes are offered is asked when
  the catalog is listed (`listTemplateSummaries` leaves out a starter whose
  package this shell does not have) and when one is added (409, in words).
- **Applied as any template**: one change waiting, then Apply, undone from
  History. `templateCommands(entry, { on, needs })` puts `enableRecipe` first,
  each recipe after what it builds on (`requires`, and the alternative of
  `requiresAny` the starter itself names), skipping what is already on.
- **Against the copy it is added to.** What is already on is read from the
  working copy while changes wait (`structureHost()`), from live on Welcome,
  which stages only while nothing waits. Welcome asks for the commands only
  when it stages a new card, never on a retry of a saved one. A starter with
  nothing left to add is a 409, not an empty change.
- **Limits.** A starter's own list cannot link to a recipe's list (the
  catalog checks own lists with no package loaded, so the file is skipped
  with a warning); add the link afterwards. A recipe the engine cannot turn
  on in this build is refused by the engine when the starter is added.
- **Not here:** a starter chosen for the person without a pick. The product
  hides the shipped templates with `SMRT_APP_SHELL_TEMPLATES_HIDE` and the
  person picks its starter on Welcome or the Templates page.

## Documents (#6711)

Document intake is `@happyvertical/smrt-ingestion`'s; the shell mounts it.
The shared host code is `@happyvertical/smrt-ingestion/local-intake` (server)
and the two page components in `@happyvertical/smrt-ingestion/svelte`
(`LocalIntakeList`, `LocalIntakeDocument`); the cookbook host uses the same.

- **What a product sets.** `SMRT_APP_SHELL_DOCUMENTS=1` or
  `configureShell({ documents: true })`. Off by default. It is a switch, not
  an engine recipe: the intake tables are the shell's (`shell.db`), not an
  app's. `documentsAvailable()` is the one question every surface asks: the
  switch, and the local profile. Hosted has no intake (files are kept in the
  profile folder); `db:migrate` still creates the registered tables there and
  nothing writes them.
- **One module.** `lib/server/documents.ts` builds `createLocalIntake` over
  the shell database, `<data>/assets` and the shell's owner check, and is
  what the routes, the pages, the attention list and the tool catalog call.
- **Who gets in** (`documentSession`). The installation owner, on a browser
  session (`locals.principalKind === 'human'`), from this server's origin. A
  request with an `Authorization` header, an agent session, a paired phone
  (`isPhoneRequest`) and a change without this server's `Origin` are refused.
  `PHONE_PAGES` does not list the pages or routes.
- **Routes.** `/api/shell/documents/[...path]` hands every path to the
  package's `createIntakeApi` (`base` set), except `items/<id>/share`, the
  owner's choice to let an AI read that document.
- **AI reads.** `documents_find` and `documents_read` are in the catalog
  (`catalog.ts`) only when documents are available, owner only, and reach
  only documents the owner allowed. Every call counts as online
  (`offDevice: true`) until the shell can tell a turn that stays on this
  computer. The allowed ids are one preference row
  (`documents-online-ai`, user tier), not a table.
- **Nothing else reaches them.** `documentTables()` (the tables of the
  ingestion, assets and tags packages) are left out of the change feed; the
  record routes and `describe` only know an app's models. The attention list
  shows "Document to look at", never a file name.
- **Jobs.** Intake has its own runner on the `ingestion` queue.
  `hooks.server.ts` registers its handler before the import runner starts
  (smrt-jobs closes registration once a runner runs) and starts it after;
  the import runner claims `default` only. Shutdown stops it with the rest.
- **Upload size.** `lib/document-limits.ts` (50 MiB, equal to the package's
  limit, pinned by a test); `tools/kit-config.ts` takes the larger of the
  import and document limits as the server's body limit, for every profile.


## Product accent

- `src/lib/ui/accent.ts`: one colour plus an optional dark variant, read from
  `SMRT_APP_SHELL_ACCENT[_DARK]`. Output is CSS under
  `:root[data-color-scheme=...]`: `--smrt-color-primary`, `-on-primary` and
  `--smrt-app-shell-action`; the global container pair is pinned to neutral shell
  tokens and only `.smrt-tenant-nav` (the selected item) and Help's chapter list
  read the accent fill (`--smrt-app-shell-accent-container`). Do not tint backgrounds, surfaces, text or
  borders, and add no second colour or palette.
- A colour that cannot reach 4.5:1 on the shell's light surfaces is dropped in
  light mode; dark mode derives a lighter shade. Only validated hex reaches the
  `<style>` the layout writes.
