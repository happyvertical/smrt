# Workbook import (#5034)

`/import` uploads raw `.xlsx` bytes to owner-only `POST /api/shell/import`.
`GET` polls; `POST /api/shell/import/stop|resume|retry|cancel|discard` controls the
current owner's import. All routes use `ownerOf` (same-origin for writes).
`POST /api/shell/import/revise` accepts JSON `{ id, revision, note }` from the
owner's design review or a failed v2 import with `canRequestRevision: true`.
The `id` is the displayed workflow run, `revision` is its workbook candidate
identity, and `note` is 1–2,000 characters after trimming. A v2 response with
`canKeepHistoryRows: true` also permits the exact body
`{ id, revision, choice: 'keep-history-rows' }`. The choice is available for an
accepted receipt design at owner review or after a recoverable planning failure.
An eligible v2 review or recoverable binding failure may also return
`operationChoices` with an opaque `id`, a `kind` of `sale` or `related`, and
the source and target workbook labels. Submit exactly
`{ id, revision, choice: operationId }` to select one of those choices.
The response is `{ ok: true }` when planning has been queued or a 409 with
`reason: 'changed'` when that review has since changed.
`GET /api/shell/import/preview?table=<plan key>&limit=` reads only its review draft,
ordered by workbook row (NULLs last, id tie-break), with record-page labels resolved by id.
The streamed byte ceiling is `IMPORT_MAX_BYTES` (25 MiB). The adapter-node
startup wrapper sets its default `BODY_SIZE_LIMIT` before importing the server,
including `node build` in the desktop sidecar. A lower operator setting remains
an explicit ceiling. The separate provisional cell ceiling defaults to the
spreadsheet package's 250,000; `/settings/import` saves an integer in
1,000..2,000,000 through smrt-preferences. JSON route limits do not apply to bytes.

Workbook planning uses the selected assistant connection. Before a remote
call, upload and model-backed revision requests return 428 with the recipient,
a description of the workbook metadata to be sent, and a short-lived consent
token. Confirming resubmits the same action with `X-Workbook-Consent`.
Consent binds the owner and workspace, workbook bytes or reviewed revision,
and selected connection. Each model stage compares its route to the grant.
Owner-approved retries can reuse a grant while the connection and revision
match. If credentials fail or the route changes, planning stops and preserves
the workbook for retry. Previously queued work without consent also stops
before making a model call. A verified local server needs no remote consent.
Workbook design requires a tool-free transport. Choose ChatGPT, an API key,
or an approved local model. Claude Code and Codex remain available for chat.

An eligible packaged desktop owner can explicitly select an installed model
through the managed-model controls. Those controls restore the current owner
session and use the pinned target and revision. Another connection remains
available through explicit selection, with its saved settings preserved.
Workbook calls use the same private local text transport as chat. The runtime
limits requests to 16 KiB of text and 1,024 output tokens. Requests larger than
that need a smaller workbook or another explicitly chosen connection.

Prompts carry workbook structure such as names, columns, types, counts, and
verified relationship hints, plus the prior accepted design and the owner's
instructions when revising. The file and raw rows stay in the local app.
Workbook review uses its own revision action. Automatic change review and
per-card AI comments do not process workbook imports.

- New uploads use the `app-shell.import.v2` workflow. Its registered `best`
  prompts are `app-shell.import.design` (Design the app) and
  `app-shell.import.bindings` (Bind and load). The first stage accepts the
  closed `WorkbookIntent` over a bounded workbook catalog. The owner's
  explicit revision note and prior accepted intent are passed separately.
  Activities distinguish workbook observations from inferred uses.
  A create task on a region the design marked as related uses its single
  verified parent region. If the evidence supports multiple parent regions,
  the design must choose the parent explicitly.
  The separate Bind and load stage resolves exact bindings supported by the
  accepted intent and catalog. It calls the configured model when the workbook
  still requires a binding choice. Both paths validate the same catalog-specific
  `WorkbookBindings` contract and lower the selected IDs into the existing plan
  and design. The workflow records both stage checks and still requires workbook
  checks, read-back proof and owner Apply. If the exact bindings fail checks, the
  run stops with findings. A refused stage keeps the workbook and offers Try
  again or an owner clarification.
- New failures expose allowlisted host categories for the failed Design or Bind
  stage. Model/provider text is kept out of the projection. A direct write into
  the historical sales sheet is omitted when a fresh design already admits a
  dedicated stock-backed sale task. Fresh unified Sales imports preserve every
  verified source line in protected Sale and Sale Item records with its lineage.
  Verified receipt grouping takes precedence when identifiers and header
  evidence support it. Otherwise, the safe default is to preserve separate rows.
  When workbook data supports customer-and-date grouping, the owner can choose
  exact saved buyer labels and preview the effect on sales counts. Unselected
  labels and uncertain rows stay separate. This can keep channels and possible
  split orders as individual sales. A grouping choice proposes associations; it
  never identifies duplicate source rows.
  If only an offered history grouping cannot be validated for a supported Sales
  pair, the design can be checked once more with separate rows. All other
  validation, source reconciliation and owner Apply still run. Historical
  records contribute to Sales revenue and leave opening stock unchanged.
- **Set up sales** is offered for a recoverable failure or a browsable staged
  workbook when the catalog can support a stock-backed sales setup. The owner
  selects the opening balance field and confirms an ISO currency on the saved
  workbook. The revision keeps sales history as individual source lines and
  reconstructs the exact binding without a model call. For a sales binding
  awaiting only the source currency, the wizard asks the owner to confirm it
  while retaining the workbook. Explicit source currency stays authoritative
  and conflicting evidence still blocks approval. The binding preserves the
  exact amounts. Owner decisions are scoped to the exact run, revision, retained
  source digest and validated fields. Each revision rechecks the complete proof
  and replaces the superseded Changes batch. The new proof still needs Apply.
  The approved import receipt retains a versioned executable plan, bound intent,
  owner choices and source prefix fingerprints for eligible fresh imports.
- The import row stores the accepted intent before the workflow records its
  call checkpoint. The private envelope pins its format, owner, tenant, import,
  run, revision, origin, XLSX SHA-256 and catalog SHA-256. Each stage revalidates
  this identity and the recovered intent before using it. The first checkpoint
  carries only an acceptance marker. Restart after a committed design reuses it,
  including when the call checkpoint still points to Design the app. A retry
  can carry the completed design forward under the new run ID. An owner
  revision retires that candidate and runs both stages again. With the explicit
  **Keep historical rows separate** choice, the server checks the current
  accepted intent against the exact workbook and catalog in the Changes queue.
  It saves a private intent for the new revision with that history region set
  to original rows. Design revalidates and accepts it without contacting a
  model. Bind and load uses the usual resolver and requests model help only if
  an actual binding is unresolved. The new proof still requires owner Apply.
  Polling omits the private envelope, workbook catalog and owner notes.
- Workbook operation choices come from bounded catalog evidence and the
  accepted design. The server saves their public labels and run-scoped IDs
  alongside that design. Before admitting one, it checks the owner, tenant,
  run, revision, workflow checkpoint and waiting Changes batch. It reloads
  the retained XLSX and re-derives the exact choice under the Changes queue.
  The new revision saves the complete selected design and the verified binding
  fingerprint privately. Design and binding for that choice use host checks
  without another model call. If replay cannot verify the bindings, the
  workbook remains available for retry or an owner note. The selected
  operation still needs load, read-back proof, and a fresh owner Apply.
- Legacy rows keep `app-shell.import`, its registered `best` prompt
  `app-shell.import.plan`, and its single Plan and load step even when revised.
  Both definitions are registered and recovered at startup. No checkpoints
  move between definitions and already approved receipts retain their format.
- `import-assistant.ts` binds the owner's `assistant` preference (`api`,
  `chatgpt`, `claude-code`, `codex`) at `best`, using chat's public
  `runWorkflowStepTurn`. Each model attempt opens a tool-free child turn linked
  by a handoff. Calls and usage roll into the workflow budget and retain its fence.
  ChatGPT planning and API planning with a selected target pass the owner's
  connection as a core tracked binding. The planning prompt supplies usage
  tags and budgets. A failed bound call returns to the import's recovery path.
  An unbound API request uses core's prompt-specific tier routing with the
  configured base. ChatGPT planning with no reported token count is uncosted.
  An explicit workflow format request on a bound Ollama API target uses the
  SDK's native JSON Schema mode when the bound client reports `jsonSchema`.
  Clients without that capability get JSON object mode. Both use the step's
  output limit and disable thinking. The workflow validates the complete
  response regardless of format. Other engines and unbound API routes
  receive the workflow's JSON prompt as text.
  External CLI calls record reported tokens or uncosted reserved usage
  through the external turn tracker.
  CLI planning uses `/mcp?scope=import-plan`: empty catalog, all calls rejected
  before dispatch, protected invocation and a distinct expiring token holder
  per attempt. A late worker cannot revoke the next worker's token or run tools.
  Holders use one attempt UUID (48 characters including the prefix), within
  app-runtime's 80-character limit. Job engine tests mint real local credentials.
  The runtime state-root origin file supplies the current desktop address;
  the upload origin is retained privately in the existing import JSON as the
  development fallback across job recovery.
  The mapping schema belongs to spreadsheets, and `validatePlan` is the
  semantic authority for mappings. The shell validates the design companion.
  Legacy checks can request up to three repeats. Each v2 stage allows one
  model repeat and caps output at 2,500 tokens for design or 4,000 for bindings.
  The design model sees a compact response shape and bounded workbook choices.
  Related tasks require an evidenced directed link between distinct regions.
  Sales pairs and receipt IDs are limited to candidates from the catalog, with
  the business choice left to the designer. The binding model gets a JSON
  result example and bounded workbook choices. The typed format request carries
  each stage's schema, and the workflow validates stage replies. A repair gets
  host-authored diagnostics and bounded finding locations from its own stage.
  There is no workflow approval hold.
- Input is `import:<id>` or `import:<id>:<revision>`. The host reads the
  owner/tenant-scoped `AppImport` and private file. Model input for v2 is bounded
  catalog evidence, including source region and column IDs, workbook labels,
  typed coverage, a few examples and evidenced links. The legacy prompt gets the
  SDK profile, names, tables, validations and bounded samples. Neither receives
  workbook bytes.
  An isolated caption outside a proved tabular source is excluded from the
  catalog evidence sent to the model. Review discloses its sheet and address
  after proof. The caption remains in the owner's saved workbook.
- `AppImport` is a new shell model with no generated API/MCP/CLI surface. Its
  JSON detail holds the plan (including currency/scale), findings and proof;
  bytes are private `imports/<id>.xlsx` (directory 0700, files 0600). Cleanup
  runs on cancellation, discard and publish, and reconciles missed draft events
  after restart. Legacy workbook/app failures may drop unusable input; v2
  preserves the upload until it is discarded, replaced or applied. Engine failures retain input for explicit
  retry (a new run; attempt key saved before admission). Recovery reads the
  saved attempt only through the owner's workflow kit (tenant, owner and
  definition scoped), never by bare run id; an attempt id that names anyone
  else's run is refused by core as used. A paused run retains
  input for resume. Polling exposes typed failure reasons and bounded timestamped
  stage history; internal origins and admission keys never enter that projection.
- The draft id is saved before `startDraft` forks. The workflow owns a durable
  hold, restored by `adoptDraft`: no reads/edits or Apply while loading
  or proving. Recovery discards only its recorded copy, then repeats the step.
  Proof failure discards it; successful proof seals hidden provenance, ends
  the workflow, then releases the hold. No live write path is added.
- The proven import stages a SHA-256 digest of its exact XLSX bytes and
  per-table header signatures. Apply writes one private `AppApprovedImport`
  receipt for the source import in the live version transaction, alongside the
  published draft journal. The receipt includes owner and tenant ids, mapping
  format and plan version, source selectors, lookup keys, the resolved model,
  field and report ids, and recipe references backed by published cards. Each
  active import card is pinned to its revision and the versions it became, with
  the batch generation and review/engine digests. Calculations and report
  definitions can be looked up at their recorded app versions. The receipt
  omits source records, literal option values, prompt inputs and credentials.
  A failed commit leaves no receipt. The journal preserves it across a restart
  even when the batch status or workbook cleanup still needs reconciliation.
  Older waiting imports without source descriptors can still publish.
- The design must pass its bounded workbook bindings before the target creates
  an app. Owner revision uses the retained XLSX and owner note in a fresh,
  tracked, tool-free run, with the prior validated design when one exists.
  Revision admission and Apply serialize on the Changes queue. Admission
  records a new revision before retiring its superseded draft and scheduling
  inference. Startup can resume that saved admission. An older run, old
  approval or stale poll cannot revive the superseded draft. A failed revision
  keeps the file and lets the owner retry or submit another note. Apply pins
  the candidate revision and both review digests. The live transaction records
  the source hash, revision and design's enacted card/version alongside its
  resolved experience and history proof summary. Notes stay in the private
  job state and out of the approved mapping.
- Changes waiting (#5207): `createEngineImportTarget`'s `onCommand` hook wraps
  its one `host.execute`; the workflow passes `recordImportCommand` (changes.ts),
  which runs the command on the held copy and records it on ITS TABLE's card
  (define, fields, 500-row loads, provenance hides; a report is its own card),
  all sharing group `import:<id>`; /changes shows them under one collapsible
  header. It refuses unless the import holds the copy and can only record
  (`invariants.test.ts`: callers are changes.ts and import-workflow.ts, no apply
  or live path). A rebuild (Remove, Put back, Quick edit of the table name or
  choices) replays all active cards but moves the provenance `hideField`s after
  the last load, because tables look each other up by a field the hide makes
  invisible; there is no tail fast path (a Remove replays every load, so /changes
  says "Rebuilding your changes"). A rebuilt copy has a new draft id: the import
  row follows it (`setWorkingCopyReplaced`) and reconcile waits for `settled()`.
  A held batch whose copy is gone (failed, repeated, cancelled, discarded import)
  is retired and its cards drop their commands; an import is never "put back".
  Apply is the page's Apply button on `POST /api/shell/changes/apply` (layout
  `changes.digest`; 409 means review again). Another batch waiting refuses a new
  import in plain words ("You have N changes waiting...") instead of joining it.
  Template records: `template-records.ts` turns `importTemplate` with records
  into ONE card (template + `loadRecords` in link order + hides of a temporary
  `templateId` key field), so Apply brings the records.
- An import reuses an open draft only when `discardIfUnused` proves it empty:
  the host's `discardIfEmpty` checks the chain and closes on the change queue
  edits use, so a racing edit keeps the draft or is refused, never lost (#5122).
- `src/engine/import-target.ts` implements `ImportTarget`. Names are PascalCase table keys and camelCase field keys, capped at 40
  characters. Plan order breaks ties with suffixes 2, 3, … (inside that cap),
  including engine reserved names, recipe models, existing models and shared
  singular/plural storage routes. App/Approval become App2/Approval2 so their
  generated tools never enter shell prefixes. Digit-leading names get Table/field;
  single-letter camel segments get “value” to satisfy the engine grammar.
  `plan.engineNames` durably records all table/field/report mappings before the
  first command; the canonical spreadsheet plan and proof remain unchanged.
  `workbookRow`/`workbookLookup` are reserved for hidden provenance; source fields
  with those names receive a numeric suffix. No hashes enter the app’s names.
  It preflights expressions and reports, creates structure in `loadOrder`, and
  uses atomic insert `loadRecords` commands (default 500 rows). Composite lookup
  keys use a JSON tuple in a temporary engine field. Source row and lookup
  metadata are hidden after loading/proof, before releasing the draft hold.
  `readStoredRows` is a bounded engine-only read-back, including hidden values
  and exact unsafe integers; it is never exposed in REST/MCP/UI. Engine journal
  caps remain per-version, unchanged; publish replays each load before hiding
  metadata. A 10,000-row contract test rehearses the whole chain.
- `import-runtime.ts` registers `createWorkflowRunJobs` before starting the local
  `createEmbeddedJobRunner` with claim fencing. Each engine effect calls workflow `assertActive()` to
  check its current job claim and run status. Shell startup enables background
  jobs, uses the supported local schema migration/system bootstrap, and resumes
  interrupted/stale dispatches. Shutdown stops jobs, disposes handlers, then
  closes hosts. No runtime-managed shell database or handwritten DDL.
- The initial budget is 400,000 tokens, four steps, two schema repair retries,
  30 active minutes. Resume adds bounded token/time allowance, capped at
  1.2 million tokens/90 minutes; cancel is final. Usage off and a disconnected
  assistant engine refuse before consuming the upload. Provider error text is
  never displayed or logged by the import service. The saved failure state keeps
  an allowlisted category for an evidenced network error, timeout, rejected
  credentials, usage limit or missing setup. Provider failures whose structured
  cause is unavailable, including generic adapter failures, mixed inference
  chain failures and older connection notices, show generic planning recovery.
  A missing reply stays generic. Invalid plans can name the safe formula or
  mapping distinction without quoting the model's proposed labels. Repair
  feedback stays private, and a retry uses the existing uploaded workbook.

Tests: `src/engine/import-target.integration.test.ts` runs tiny and realistic (42 orders,
eight customers, title block, text order numbers/year) generated business workbooks
against both the SQLite reference and engine targets, batch rollback, formula
refusal, hidden provenance, and 10,000-row load/publish rehearsal.
`src/lib/server/import-workflow.integration.test.ts` covers bound ChatGPT and API planning
through the real background worker, scripted tracked calls, repeat,
proof failure, held publishing, stop/resume, restart, cancellation, admission,
owner/tenant/origin route checks, operation choice replay and stale Apply, and
settings. `routes/import/import.dom.test.ts`
covers picker/refusals, progress/controls, label-only proof review and settings.
`src/lib/server/approved-import.test.ts` checks the local publication
transaction, card selection, ownership, rollback, retry and schema signatures.
Welcome acknowledges the selected filename while onboarding and upload run.
An accepted upload goes to `/import`, where the running planning step names
the AI work. If navigation from Welcome fails, its recovery link opens the
accepted import. Welcome's DOM test covers this handoff and retry after a
rejected upload.
All run under package `test` on Node 26/in-process SQLite or Svelte 5/jsdom.
New capability: no bug-fix base comparison; browser visual QA belongs to integration.

Legacy planning guidance and recursive expression schema come from
smrt-spreadsheets. Legacy repairs include bounded validator messages, paths,
fragments and rules. Check events keep only code/path/message. A refused plan is distinct from an
unavailable engine and retries the retained upload without a settings detour.
Unrepresentable formulas map as plain cached-value columns; review lists them
under “Formulas not translated”. A proposed translation still must pass proof.
Whole results (#5168): the engine types a product with a decimal operand
(Hours × Rate) as decimal, which an integer/money column refuses, so
`createEngineImportTarget` stores `floor(x + 0.5)` (the proof's own rounding;
`round(x, 0)` is not doubled) and a plain `=A*B` imports as planned. A calculation
that cannot be built or fails proof falls back to its saved values (`savedValueFallback`:
the field becomes a plain column on its `cachedColumn`, listed under “Formulas not
translated”) and the load repeats; only when no calculation is left to fall back
is the import discarded, with a message naming the failing finding or calculation.
Regression: `src/engine/import-hours-rate.test.ts`.

For stock linked to sale posting, saved formula values are labelled as
workbook values. The bounded workbook planner adds a separate calculated
field when every source row proves the same Excel `IF` comparison between
the selected on-hand field and a whole-number threshold in that row, with
matching saved outputs. The calculated field follows changes to on-hand
stock or the threshold. Previously published workbooks retain their
approved mapping and show a note about saved workbook values.

Shell host event wiring formats every changed summary through the same label-based
formatter as History, with both the before and after definitions (including removed
fields). Calculations show label-based expressions in import review and History.
The totals view omits integer checksums except quantity/count/units/qty; the exact
proof still checks every numeric column. Review points owners to the changes waiting
view (`/changes`).

The engine report tool advertises a count/sum/filter example validated by
`parseRuntimeReportSpec`, and specifies exact model/field names for ad-hoc queries.
The realistic target contract executes that advertised spec against imported data.
Report output aliases use lowercase_snake_case (or are omitted for defaults),
while source fields keep engine camelCase. Typed alias refusals explain the rule
without forwarding compiler paths or messages; the real Codex verification covers
an owner-approved publish followed by an ad-hoc count/sum/filter query.

Imported money retains `FieldDef.money { currency, scale }` in the versioned
engine definition. Record display/forms and report cells/CSV use these units;
report figures and chart readouts use the same host formatter. Missing metadata
on older definitions keeps the existing USD/scale-2 default. No stored amount
or proof total is converted to another currency or scale. The staged workbook
binder requires one explicit source ISO currency code for sales prices and
amounts and the currency’s standard precision. A bare currency symbol cannot
establish the code. If source currency cannot be verified, preserve the upload
and ask the owner to label or format the original amount columns and upload a
corrected workbook. In the unified Sales projection, grouped receipts also
require explicit ISO codes in saved receipt currency columns to match the
proved sales amount currency.

Stop/resume status is saved only after the workflow transition succeeds.
A done run with successful proof reconciles to review even from a stale paused
row and releases its draft hold after restart. A late Cancel preserves that
completed draft; only Discard explicitly removes a completed import.

Retry persists its identity before dispatch, but marks running only after admission.
An ordinary admission failure cancels the abandoned attempt and rolls back to the
failed source run with retained bytes and plain retry/discard wording. Each load
command also checks the import's durable run identity. Crash tests seed a pending
intent before/after admission rather than treating a rejected promise as a crash.
Recovery isolates every row (including missing runs/drafts), marks failures locally,
and logs only constant wording. Import initialization cannot fail shell startup;
the runtime migration/readiness guard remains fail-closed and routes retry lazily.

## Sales and stock workbook proposal

The v2 designer can select stock-backed sales in `WorkbookIntent` and bind
stock and history columns in `WorkbookBindings`. The host lowers them into a
`salesAndStock` proposal with explicit table and field bindings. The older
planning envelope can supply that proposal directly. The shell projects the
supported parts of the products, inventory stock and commerce sales recipes
as editable models, reports and a Post action. The spreadsheet plan owns source
selectors, coercion and key matching for every import.

The proposed stock table imports the opening balance by product key.
Historical lines link to those same products by the declared lookup key.
New v2 Sales proposals populate the same Sales and Sale Items used for future
posting. The default is one sale and one item for each source row. Grouped
sales require a verified receipt identity and consistent header evidence.
The original source rows remain available as technical evidence, including
unpromoted source fields. The app preserves the original row coordinate on
each canonical item.

The import checks the source workbook, seeds canonical sales inside the held
draft, and verifies the resulting totals and product links before owner
Apply. The historical records are already finalized when the posting guard
becomes active, so they never update opening stock. Only a new sale posts
stock using the existing transaction and duplicate protections. The unified
Sales revenue report summarizes finalized canonical sales in the workbook's
currency and scale. The protected review exposes canonical Sales and Sale
Items alongside the source proof. Previously published apps and older
proposal formats keep their existing layout.

The proven proposal stores the supported recipe references by projection
version, the digest of the exact XLSX bytes, the final canonical mapping and
selected header schema signatures for publication. The review projection
contains the workbook and engine role keys, counts and independently checked
historical total. The owner still applies all chosen cards through Changes.

## Business setup for document recipes

New workbook reviews use the proven recipe fragments to decide which business
details to ask for. The sales recipe asks for the business name and address if
these have not been confirmed in the app. A workbook that only imports contacts
has no document setup step. Previously started workbook reviews keep their
existing contract.

A visible worksheet named **Business setup** or **Company details** can
supply suggestions. Put **Seller business name** or **Seller business
address** in column A and the saved text value in the adjacent column B cell.
The review identifies the sheet and value cell. Owners can copy a suggestion
into the editable field before confirming it. A dedicated sheet with only
these settings stays outside the imported data; mixed sheets and conflicting
labels follow ordinary workbook review. Refresh retains the original source
mapping when an approved setup sheet changes its literal values or is removed.

Confirmed details are app settings. They are staged as a Changes card for the
current workbook revision, saved in the same approved publish as the import,
and omitted from reusable templates and workbook refresh mappings. Start a new
review after changing the mapping. The owner can propose later updates from
**Settings → Business settings** or via the assistant, then review and apply the
Changes card. Optional values can remain blank. An explicit no-tax policy differs
from an unset policy.

## Refresh approved workbook sales

On desktop, the owner can open **Settings → Import → Refresh workbook sales**,
select an approved workbook with a saved ETL, and upload its updated XLSX. The
server checks the published mapping, original cell values and formula caches,
column layout, currency, and the saved grouping decisions. Add new rows below
each original sales range. A new line for an already imported receipt or
customer-and-date group requires fresh review. Editing, removing or reordering
rows, changing stock source data, or changing mapped columns requires a new
import review. A compatible workbook with the same rows is already current.

The refresh stages only new protected Sales and Sale Items. Its preview shows
the added revenue and counts. The owner applies it through Changes. Live
stock and manually recorded sales are preserved. The workbook prefix
checkpoint follows the app's published history, including undo. Refresh does
not need an assistant or retain the uploaded file.

`GET /api/shell/import/refresh` lists eligible owner-specific sources.
`POST /api/shell/import/refresh?source=<approved import id>` takes raw XLSX
bytes, bounded by the existing import limits. It either returns
`{ status: 'unchanged' }` or stages a draft and returns
`{ status: 'review', draftId, sales, items, revenue, currency, scale }`.
`revenue` is in integer minor units.

## Hosted workbook import

The App Shell remote MCP host can stage a checked XLSX in an existing, empty
PostgreSQL workspace after verifying the owner's remote grant. The deployment
must migrate the `cloud_workbook_imports` store and install the version 6
forced row-level security policies. Hosted import plans locally using the
existing workbook catalog, import checker, engine draft target and Changes
workflow.

The hosted limit is 5 MiB and 250,000 cells. The workbook must have identifiable
table headers. Hidden sheets are excluded. Verified subtotal rows are excluded
from both source loading and the evidence for relationships. Cached formula
values are imported as saved values. For Sales and Products sheets with a
verified Product Code relationship, a Product Name column and an integer
quantity column, import builds a product reference and a Sales by product
report. The report groups by month when the Sales sheet has a Date column.

Each app has one private import slot. Uploading the same bytes repeats the
current import or resumes its interrupted proof. Review lookup reads existing
state. Its bounded proof includes examined and loaded counts, excluded subtotal
rows and hidden sheets, verified quantity totals and the exact selectable source
headings. It also reports the current Changes check result. A revision accepts a bounded instruction such as
`Rename column: Sales / Qty / Units sold` using the exact source sheet and
heading. A successful revision keeps other accepted renames, stages a new copy
and requires fresh review.

The workbook source is eligible for revision and approval for 24 hours.
Publication clears it in the same transaction as the version and draft
journal. Browser discard or reconciliation clears an unpublished source and
its waiting changes. When a saved upload has no usable draft, the owner's
Changes page offers Discard import for that exact upload revision. Inactive workspaces reconcile expiration on a subsequent owner visit to
Changes or import admission. A source with no working copy is reconciled at
import admission. The 24-hour deadline blocks all review and publication of an
expired candidate. The blob can remain in the database indefinitely if the
deployment leaves cleanup to owner visits. Only the signed-in owner's browser Apply can publish a cloud workbook.
It checks the exact app, owner, tenant, draft, source revision, generation and
live base version.

A hosted deployment with a fixed source-retention deadline needs a scheduled
cleanup over its own provisioned tenant/app registry. The embedded shell cleanup
takes the known tenant, current verified owner and app IDs. It locks the exact
expired source in an RLS-enforced transaction, clears the workbook bytes and
private note, and keeps the reconciliation record. It verifies the active owner
through the shell's membership store and works independently of OAuth grants
and an open app worker. The cleanup returns `cleared` after erasing the source,
`absent` when the exact scope contains no source, or `unexpired` when the blob
still has an active deadline. Schedule source cleanup
before retiring owner memberships or removing app identities. Apply
PostgreSQL's vacuum and backup retention policies to the cleared data. The
deployment owns enumeration and the cleanup schedule.

## Filling package models from a workbook

An app with package recipes on (see `agents/engine.md`, Package recipes) keeps
some lists in the packages' own models, and those take no plain record write.
A workbook fills them through the operations the recipes declare
(`host.packageOperations()`), never by naming a package in the import's code:
`src/engine/workbook-package-plan.ts`, `workbook-package-apply.ts` and
`workbook-tables.ts` name no package, recipe or operation, and a test holds
them to that.

- **Mapping** (`WorkbookPackageMapping`, version 1): data the person reviews.
  Each table names a sheet, its heading row and the columns it reads, and a
  list of steps. A step is one declared operation and where each input comes
  from: a column, a fixed value, or what an earlier step answered. `each`
  runs a step once per distinct thing (a product named on many rows), `[]`
  once per table (the place the stock is at), and no `each` once per row.
  `validateWorkbookPackageMapping` refuses a step the caller is not offered,
  one that only reads, one with no replay key, and one that leaves a required
  input unbound.
- **Plan and review** (`planWorkbookPackageImport`,
  `reviewWorkbookPackageImport`): pure. It says how many rows it read, which
  rows it left out and why, the column total it checked, and how many times
  each step runs. The plan has a fingerprint.
- **No row is left out by a guess** (`workbook-tables.ts`). A blank row does
  not end the table. A row below the headings is left out only on complete
  evidence: it says every heading again, each in its own column (compared the
  way the headings were found); a formula in its counted cell adds up rows
  above it, at least one row was added, its figures agree with them, and it
  is not named in full like a thing (a total); it has nothing in the columns
  the table reads; it is below `lastRow`, at or below the headings of the
  next mapped table that reads any of the same columns, or listed in
  `leaveOut`. A table beside another, lower down, ends nothing. Every other
  row is data, or is refused with its worksheet and row number: a row that
  could be a total or a row of its own (called Total with a typed figure or
  none, or counted by a formula over the rows above), one that says only some
  of the headings, a note or a section name typed in the table's columns, a
  count typed as text. The person ends the table above it (`lastRow`), names
  it (`leaveOut`) or fixes it.
- **A value is sent as the sheet shows it.** A number is taken as text only
  when its format shows what is kept: the general format up to ten digits, a
  whole number under `0`, a whole number with leading zeros, or text format.
  An error in a cell a step reads, or in the column of its `unless`, refuses
  the row. `unless` matches text in its own letters (the spaces around it
  aside, as all text is read). A cell with no format is held to the general one.
- **Nothing twice.** Each run's replay key comes from what the request is
  about and where it goes, never from the file, its place in it, or how the
  mapping came by a value: the operation, the inputs filled by the columns
  that name the thing (`each`, or the table's `unique` for a row), every
  input read from an earlier step's answer, and every fixed value of an
  input the operation requires; for one thing for the whole table
  (`each: []`), every required input. So a place typed into the mapping and
  the same place read from a column are one request, two places are two, and
  a changed count is the same request, which the package refuses rather than
  adds. A fixed value of an optional input (a note) is not part of the key.
  A key is steady for one mapping: a count moved out of a column into the
  mapping as a fixed value becomes part of it.
  Text in a key is read as a person reads it (case and spacing aside), so a
  later workbook that spells a known code another way asks for the same
  request and the package refuses the other spelling: never a second
  product. Two spellings are never merged into one thing either: in one
  import they are refused by their rows. A row without `unique` is everything
  it says, with two rows alike counted as two. One thing for the whole table
  that its rows name two ways is refused. Two tables may not read the rows
  under one row of headings. The review says `repeat: 'same_person'`: a
  replay is as wide as the package makes it and nothing a package declares
  says how wide, and Products keeps one per user, so the same catalogue
  sheet imported by a second user is that package's to refuse (it does when
  the rows carry codes).
- **Apply** (`importWorkbookPackages`): takes the fingerprint the person
  reviewed and runs nothing when the workbook, the mapping or what the app
  offers now gives another plan. The runs go as one
  `host.packageOperationBatch`: a row a package refuses is reported as
  `WorkbookPackageRefusal` with its worksheet, row and the package's own
  reason, and nothing from the workbook is saved. A plan of more than
  `MAX_PACKAGE_BATCH` runs is refused at review.
- **Undo.** Before Apply nothing is written, so discarding the review is the
  undo. After Apply the packages' records are not undone automatically (a
  posted stock movement is corrected by another movement); the review must say
  so before the person applies.

Not here yet: a product already in the catalogue under another spelling of
its code is refused, not linked (it needs a declared read of the catalogue's
stock units); past sales.

### From the import screens

`src/lib/server/package-import.ts` and `POST /api/shell/import/packages/{propose,review,apply}` (multipart: `workbook`, then `note`, or `mapping` and `reviewed`), owner only. `GET /api/shell/import/packages` says whether the owner is offered any writing operation; the import page shows `PackageImport.svelte` only then.

- **Propose** (`package-import-proposal.ts`): one tool-free tracked call on the owner's connected assistant (the changes review's runner). It is given `workbookShape` (worksheet names, heading rows, what kind of thing each column holds, row counts; never a row) and the writing operations offered. Its answer is checked like any mapping; one the checks refuse goes back with the reason, three times at most. Rows the workbook has wrong come back with the mapping, for the person.
- **Review** answers the plan's review and fingerprint, `undo: 'none'` and `repeat: 'same_person'`; the screen says before Save that the records are not undone automatically, and that a second import adds nothing only for the same person and the same reading.
- **Apply** needs the reviewed fingerprint and runs `importWorkbookPackages`. Nothing is kept on the server between the steps: the browser holds the workbook and the mapping.
- **Past a refused row**: the person ends the table above the row (`lastRow`) or names the row (`leaveOut`), in `src/lib/ui/package-import.ts`, and the review runs again. The refusal carries the `table` it is about, and only that table is changed: two tables side by side both lie over the row.
- A workbook that holds plain lists and package tables together is not handled here yet: this path fills the packages and the workbook workflow above designs lists.
- Tests: `src/lib/server/package-import.test.ts` (real packages through the routes), `src/lib/components/package-import.dom.test.ts`.
