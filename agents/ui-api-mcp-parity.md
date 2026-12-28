# UI, API and MCP parity

Anything a user can do in a UI must also be possible through the REST API and
MCP. A UI action with no API and MCP equivalent is a defect (#5811).

- New UI work is not done until the API route and MCP tool exist.
- UI code calls the surfaces smrt generates from `@smrt()` objects.
- A hand-written UI-only server action or form handler is the exception and
  needs a matching API route and MCP tool.
- UI, API and MCP apply the same permission checks
  (`assertOperationPermission()`).

Reference: [docs/ui-surfaces.md](../docs/ui-surfaces.md). The automated check is
tracked in #5812.

## Deliberate UI-only actions

Some UI actions are intentionally not on MCP. Each needs a human decision that
a model-driven caller must never make for the owner.

- **Managed local model** (app-shell Settings, Assistant): `managed_model_status`
  (read-only: model, download size, readiness, selection, reason code) and
  `managed_model_propose` (points the owner to the chooser, changes nothing) are
  the MCP surface. Downloading, accepting the model license and using/switching
  the engine are UI-only: they run through the same-origin REST POST with a
  one-time offer bound to what the owner was shown, and `invariants.test.ts`
  pins that no MCP tool, `/mcp` route or assistant tool reaches `install`,
  `acknowledgeLicense`, `activate`, `cancel`, `reserveDownload` or
  `select`. Cancel is also left out: it needs that offer, and a caller could abort the owner's download.
  Same rule as `approval_decide` (`NON_TOOL_METHODS`). `invariants.test.ts`
  derives its file set by scanning which `lib/server/` files import the desktop
  control (or the wrapper around it), so a new importer is checked without
  being listed; only the REST route and the wrapper that builds its owner
  binding are exempt, and bracket access (`control['install']`) fails too.
  `managed_model_status` is intentionally listed for assistant-scoped turns: it
  is read-only and exposes coarse reason codes only (beyond the download size,
  no memory or disk figures), so the assistant
  can explain why a model is unavailable.

- **Credentials of Backup and Phone access** (app-shell,
  `@happyvertical/smrt-cli/local-services`): creating, confirming or typing the
  recovery code, connecting to or disconnecting from the hosted service, and the
  phone's pairing ticket are UI-only, through the owner's same-origin routes.
  Tool arguments and results are kept in transcripts and sent to a model
  provider. Everything else on both screens has a tool; `app_restorebackup` only
  asks, and the owner approves.

- **Cookbook owner approvals** (`template-sveltekit` `/approvals`, #6405):
  resolving an owner approval is UI-only. The decision goes through the one
  existing same-origin route `POST /api/assistant/approvals/:id/decide`
  (owner session, origin checked, single-use: the status compare-and-set
  refuses a replay). The `/approvals` page also sends the `expectedRevision` it
  rendered; the host answers `409 stale_revision` and changes nothing when the
  approval no longer matches. No MCP tool or assistant tool approves, rejects
  or resolves. The one MCP read is `attention_summary`: coarse kind and count
  only, for the owner's own MCP client, never inside an assistant-bound turn.
  Titles, tools, arguments and workbook file names stay in the owner UI.
  `cookbookAttentionApprovals.test.ts` pins the tool list, the canary and the
  absence of a second `decide` caller.

- **Cookbook lists, past sales and setup writes** (`template-sveltekit`,
  #6405): `records_find` and `records_report` read every list a caller's pages
  show, imported past sales included, through the pages' own permission,
  hidden-field and tenant checks (`host/record-sources.ts`). They are offered to
  every AI and on `/mcp`, need no permission of their own, and never write. A
  list too long to read whole is refused, not totalled in part. Generic CRUD on
  the recipes' protected models stays closed. Adding a product or supplier is
  offered as the setup operation itself, always held: `POST /api/recipes/setup`
  stays the owner's page, and an assistant or MCP call runs only from an
  approved record. `recordTools.test.ts`, `recordSources.test.ts` and
  `cookbookApply.nativeStockAssistant.integration.test.ts` pin this.

- **Cookbook owner questions** (`template-sveltekit` `/attention`, #6405): the
  assistant (and an owner-token MCP client) can RAISE a decision and read the
  outcome; only the owner's browser session resolves it. Mounted on MCP and the
  assistant: `waiting_raise`, `waiting_list`, `waiting_read`, nothing else. The
  stock `project_questions_*` tools (generated for every verb, answer and
  dismiss included) and the stock REST surface are never mounted: an MCP call
  runs as the owner's own user id, so actor type cannot tell the assistant from
  the owner, and the question service marks any authorized actor a manager.
  Answer, dismiss, reopen, assign, supersede and retry are therefore
  deliberately UI-only: they live on a second service whose authorizer accepts
  only the human owner, reachable only through `host.waiting` (verified session
  principal, never a bearer token; a resolving call needs `Origin` equal to the
  server's, a missing one is refused) from `routes/attention` form actions. The
  tool-side authorizer allows raise/list/read for an `agent` actor only, and
  `raise` forces the owner to the human owner whatever the caller passes.
  On every surface list/read are coarse (id, status, urgency, the caller's own
  items only); question text, recommendation, link and spend are never returned
  to a tool. The one exception: the owner's answer goes back to the item's
  raiser through `waiting_read`, so blocked work can continue; nothing is done
  on the owner's behalf. A plugin-delegated client needs the explicit
  `app.waiting` scope (owners seeded before it existed do not hold it).
  `cookbookWaiting.test.ts` pins the tool list, the actor x action matrix with
  database readback, the canary and an allowlist scan of every file that may
  name a resolving call.

- **Invoice lines, sent and payments** (`smrt-commerce`, #6497): the record
  page of an invoice sets its lines, marks it as sent and records a payment.
  Estimates and wholesale orders set their lines the same way. The page calls
  generated REST actions (`documentLines`, `setDocumentLines`, `recordSent`,
  `recordPayment`), each with its own `<collection>.<action>` permission. They
  are not on MCP: the person saying "this money arrived" or "this went to the
  customer" is stating a fact only they know, and `Invoice` keeps every money
  write off generated MCP (#1390). `document-actions.test.ts` pins this. The
  build still emits in-page WebMCP descriptors for them; the cookbook app
  registers none, and a host that registers them must hold these for a person.

- **Cookbook dictation** (`template-sveltekit` `/api/dictation`, #6404):
  writing down speech and downloading macOS's speech files are UI-only. The
  route serves the owner's own desktop session on the same origin; a bearer
  token gets 403. A tool has no microphone, and only the owner decides on a
  download. `dictation.test.ts` pins the files that may name the control.

- **Seller details** (commerce `TaxSettings`, #6340): changing the business name,
  tax numbers or payment instructions is on the UI and REST surfaces only. MCP
  can read them. Every later invoice prints them, so a changed payment
  instruction could send customers' money elsewhere.

- **Reversing a recorded payment** (commerce `reverseRecordedPayment`, #6512):
  a backend command the host calls after its own permission check, like recording
  a payment. No generated REST, MCP or CLI surface can run it or write its
  fields; they can read them. It changes the books and needs a person's reason.
