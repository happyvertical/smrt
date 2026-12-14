# Draft UI validation

> Retired (#5178). The Live/Draft bar, `DraftBar.svelte`, `draft-bar.ts` and `/draft/review` are gone; the changes waiting UI (README "Changes waiting UI") replaces them. Kept as a record of the old QA.

The content header owns draft controls on home, model, history and review pages; welcome and settings have none. Chat is hidden during onboarding. The publish review is one column: a summary first (loaded tables with counts and a row preview, then only non-empty Added, Removed, Changed and Archived lists and one quiet line for the rest), then Publish, then collapsed ordered changes (importer bookkeeping hidden) and full method code. The review page has no header review link. The saved owner view selects the
layout description; loaders and mutations carry that description's explicit
target. Changing copies remounts forms and returns home. Approvals always name
live. Reports use the same saved copy at `/reports` and `/reports/[name]`; both keep the content-header draft controls. Shell copy uses the existing plain-text
pattern (the package has no message catalog).

| Behavior | Trigger and positive case | Failure case | Context / executor | Runtime / edge | Level / command |
|---|---|---|---|---|---|
| Content controls | Owner starts draft; count, switch, actions, chat badge | Unpublishable draft disables switching/review; discard remains | Owner browser, shell routes | Svelte 5 / draft events | DOM / package test |
| Explicit copy | Switch persists view; description drives reads and writes | Failed switch keeps rendered copy; other-copy record events ignored | Owner, server event.fetch and browser fetch | Node 26 + jsdom / REST and MCP targets | Node + DOM / package test |
| Draft records | Draft delete 200 navigates away | Live delete 202 waits for approval | Owner, existing server gate | SQLite through server (unchanged) | DOM / package test |
| Navigation | Draft-only model has new badge | Live lists only live models | Owner layout | jsdom / describe | DOM / package test |
| Review | Full preview, all code and archive counts; the owner's Publish applies in one step (no second Approve) | Chain change since the review (409) offers review again | Owner gesture on the session route, digest-pinned Approval recorded and decided in one request | jsdom / preview + publish; Node / draft-routes + invariants | DOM + Node / package test |
| History | Publish versions grouped, undo-to uses first parent | Purged/current boundaries disable undo; 202 links to approvals | Owner, existing undo transaction | Node 26 + jsdom / history | Node + DOM / package test |
| Lifecycle | Started/published/discarded/unpublishable refresh dependencies | Unknown events ignored; reconnect refreshes all | Owner SSE subscription | jsdom / EventSource | DOM + Node / package test |
| Live data survives | Define, fork, edit, write live, publish, undo, discard | Draft test rows excluded on publish | Owner HTTP session, real engine | Node 26 + SQLite / production server | Manual / README Run it |

Database/auth contracts and transactions are unchanged; their negative cases
remain covered by the existing server suites. This is a new UI, so a bug-fix
base comparison is not applicable. No containers or external services are needed.

Manual execution (Node 26.12.1, production adapter-node build, port 4821):
`smrt app setup` with a fresh real path under `/private/tmp`, then `node build`.
Created the owner through the setup form. Authenticated curl calls defined Chore,
seeded a live row, converted points and removed obsolete in the draft, added Note
and a code method, and added separate live/draft records after the fork. The
review UI showed full code and archive counts. Changing the chain after review
refused Publish and offered Review again. Publishing through its Approval kept
the new live row (points converted to 8), excluded the draft-only row, and tagged
all five versions. History's Undo this publish raised an Approval; approving
restored the text field and archived obsolete value and retained the live row.
Started another draft and confirmed Discard. At 390×844, the content controls
wrapped without horizontal overflow and retained the warning; the new marker
used the warning token. Stopped the server by PID and removed session cookies
and temporary runtime data. No browser page errors were observed.

## Desktop QA regressions

All rows below use the signed-in owner, Node 26 and in-process SQLite where
persistence is involved; no transaction or schema behavior changes. DOM cases
run with `vitest run -c vitest.dom.config.ts`, server cases with `vitest run`.
The package `test` command runs both. Each regression is checked against its
pre-fix implementation as well as the fixed code.

| Behavior | Reachable trigger / positive | Negative / failure | Executor / edge | Level |
|---|---|---|---|---|
| Assistant readiness | Connect Claude Code or ChatGPT, save key; open composer updates | Sign out disables composer; failed requests preserve known state | Browser connection controls and status route; no credentials in events | DOM |
| Onboarding chat | Welcome or unfinished onboarding hides panel | Finished/skipped onboarding restores saved chat choice; plugin stays hidden | Layout server data and browser layout | DOM |
| Draft bar (shell header) | Every owner page shows it in the header; quiet Start a draft with no draft; switch, count, Discard, Review and publish only while the draft has changes | Welcome, setup and plugin views hide it; empty draft has no Discard or Review (Close draft only); unpublishable draft keeps Discard, no Review | Browser pathname; pure plan in `src/lib/ui/draft-bar.ts` | Node + DOM |
| Per-turn mode | Start draft after existing conversation, change viewed copy, resume CLI | No draft after discard/publish replaces stale draft context | Stub model and Claude Code/Codex subprocesses; same tool scopes | Node |
| Tool summaries | Builder summary and describe/list phrase | No raw JSON, SQL or snapshot paths; unknown tools get generic phrase | API and CLI events, stored thread replay, HTTP responses | Node + DOM |
| Attribution | Owner id resolves to profile name; recorded assistant and engine remain | Unknown identity uses neutral label; spacing survives DOM rendering | Session profile, approval cards and history | DOM |
| Phone navigation | 375px starts on content, drawer can open on demand | Desktop expanded preference never opens phone drawer; title can ellipsize | Shared shell responsive state | DOM + browser |
| Publish review | Added/Removed/Changed/Archived groups, counts, ordered changes, full code | Empty groups show zero; conversions and archives remain visible | Existing preview payload; UI primitives and tokens | DOM |

QA rerun (2026-11-10, Node 26.12.1, production `node build`, fresh data
outside the checkout, port 4822, desktop owner-link auto-sign-in): native Chrome
showed welcome without chat or draft controls. Selecting Claude Code and finishing
Fresh opened an enabled composer saying “Using Claude Code” without a reload.
Settings had no draft controls. Seeded Product and OldModel, started a draft from
the UI, then added Supplier, a notes field and a method, removed a field/model,
and converted money to integer through the authenticated routes. Review showed
Added 3 / Removed 2 / Changed 1 / Archived 3, then six ordered changes and full
method code. Its approval said “Asked just now by” the owner's profile name;
after approval, History showed that name and retained “engine” on version 0.
At Chrome's 375×812 responsive viewport, a fresh page load showed content,
the full app name and bottom tabs with the drawer closed. Menu opened and closed
it; returning to desktop restored the expanded sidebar. The console was empty.
Real paid model turns, ChatGPT OAuth and real key saves were not exercised;
connection transitions and resumed-engine inputs were verified with DOM tests,
the stub model and both stub CLIs. Each numbered fix has failing pre-fix
regression evidence and passing fixed-code evidence. No containers were used.


## Reports UI (#4917)

Reuse check: read the intent index and ran smrt-dev-mcp review on app-shell.
Existing `ReportResult`, `reportCsv`, chart formatters, shell cell/money formatters,
`hostFor`, `runCommand`, and SSE dependencies are reused. No Svelte MCP is
available in this session. Formula wording is display-only, never evaluation.

| Behavior / invariant | Reachable trigger | Positive | Negative / failure | Actor / context | Executor / transaction | Runtime / dialect | External edge | Level / command |
|---|---|---|---|---|---|---|---|---|
| Report navigation | Saved reports in viewed description | Group below models, draft-only new badge | No reports hides group; live has no draft items | Owner / saved copy | Description read; N/A mutation | Svelte 5 / jsdom | smrt-svelte nav children | DOM / app-shell test |
| Report results | Open report, record/definition SSE invalidation | Shared result, chart, record links, empty and truncation | Plain error and back link | Owner / explicit live or draft | Engine read, no result persistence | Node 26 / SQLite; Svelte 5 | reports display callbacks | Node + DOM / app-shell test |
| CSV | Download action | Display labels, money, RFC 4180 and formula-safe text | Anonymous/member/other tenant, missing report/copy, invalid target | Verified owner, explicit copy | Same bounded engine read | Node 26 / SQLite | HTTP attachment | Node / app-shell test |
| Report changes | Rename/remove, define through catalog | runCommand, review/history added/changed/renamed/removed | Live frozen, unknown action/name, cross-origin refused | Verified owner / draft split | Existing builder transaction and approval gate; no new writes | Node 26 / SQLite | Existing command contract | Node + DOM / app-shell test |
| Calculated values | Open new/existing record, save, list fields | Read-only formatted value, formula, sorted column | No value before save; never submitted, even injected form values | Owner / viewed copy | Existing record mutation; generated column remains database-owned | Svelte 5, Node 26 / SQLite | Closed SDK expression grammar | Unit + DOM / app-shell test |
| Assistant reports | Catalog tool result and saved thread replay | Safe summaries, shared result in chat, saved-report link | Failed/malformed payload never rendered; no approval bypass | Owner / one catalog policy | Existing turn/thread store; rows stay transient | Node 26, Svelte 5 | API + CLI event details | Unit + Node + DOM / app-shell test |

UI additions have no prior implementation to compare as a bug-fix base. Existing
engine rollback, replay and approval idempotence suites remain the transaction
evidence. Browser visual QA is delegated to the coordinator, not claimed here.

Report runs preserve `RuntimeReportError` code/path across the read worker.
`invalid_result` is explained as a value too large to show exactly, naming a
sum's source field label and calculated input labels when available. Results,
CSV and failed assistant runs use the same safe wording; compiler/driver text
and stacks are never displayed. Changed-field failures retain their repair
message. Record input limits are unchanged.

Report key renames change the report's link. Draft review, History and tool
summaries say this using the report label; visible renames use labels on both
sides and never display the key.

Draft review rechecks the server's current draft after the parent layout loads,
so layout data fetched during a draft start cannot produce a false no-draft
screen. With no open draft the loader redirects home and the component never
requests a preview. The header draft state keeps review links disabled through the
start request and view refresh.

Failed report tools return an MCP `isError` result tagged `report_failure` with
the already sanitized summary. Both API and local CLI assistants preserve that
summary through the shared text sanitizer; untagged or unsafe failures keep the
generic failure label. Failed reports never become report result projections.

Approval previews distinguish adding, replacing and clearing a calculation. Adding
a calculation names the stored values that will be overwritten only when the
count is nonzero; replacing shows both formulas with field labels; clearing
keeps current values and allows direct edits again. Insert-only loads show no
update warning. Merge counts use “records in Customers”; publish Data steps use
model labels and the publish approval states that it is pinned to reviewed
changes. Saved approval reference labels contain only models used by the card.

Regression evidence includes real SQLite engine plans routed through stored
approvals into card descriptions, plus actual mounted cards fed real engine
previews produced by a Node subprocess. The subprocess is necessary because
the DOM test config selects browser exports, which cannot boot engine models.

## Round 5 review regressions (#4917)

Draft publishing resolves `renameColumn` command steps against their before/after
model definitions. Renames belong in Changed, never Added/Removed; a calculation
operand rewritten by that rename is not an independent formula edit. Genuine
formula edits remain visible. The ordered list uses the same label formatter as
History and Approval headings. When an explicit label survives a rename, the
review names that old label and the requested new field name. Data rehearsal
counts are retained. Load-only undo journals are not archive decisions; when
removal/conversion archives coexist with data commands, the archive description
names the affected fields and explains the data-command undo journals.

The mounted review regression uses real Node/SQLite publish rehearsals from
`test-support/draft-review-engine-previews.ts`, outside the application source.
It covers load + rename with an unchanged calculated total, a second rename with
different display labels, a genuine formula edit, and field removal archives.
The exact rendered decision is “Rename field Quantity to units in Orders.”
F5 narrow validation: 7 unit tests and 9 review DOM tests passed; the DOM fixture
preserves nonzero raw archive journal counts while rendering no archive decision
for load + rename. Full branch validation is the integration owner's gate.

The summary cards use an available-width grid: `auto-fit` with a minimum track
of `min(100%, 18rem)`. A 300px main column fits one track; a narrower column
shrinks that track to its own width. Heading and badge share a no-wrap flex row;
card prose wraps at normal word boundaries. This responds to a narrowed main
column beside chat/sidebar independently of viewport breakpoints. DOM tests
mount the real engine previews in a 300px container and check section/headings;
source CSS assertions provide the layout-rule evidence. jsdom does not measure
browser layout, so these checks do not claim a browser visual pass.

| Fix | Invariant / positive case | Negative or failure case | Evidence / executor |
|---|---|---|---|
| F1 Undo decisions | Read-only preflight reuses conflict guards; operation-kind wording names affected data | Known conflicts refuse before pending storage; legacy cards remain deniable; apply still checks freshness | Real SQLite preview + mounted approval cards; owning worker tests |
| F2 Refusal wording | Classified engine refusals retain plain singular/plural wording | Actual startup failures retain diagnostics | Engine/server refusal regressions; owning worker tests |
| F3 Human summaries | History, Approval, publish list share label-based formatter | Machine paths, storage keys and record IDs do not become headings | Real command/version fixtures + mounted History; owning worker tests |
| F4 Merge scope | Removed record names are bounded with full title; referring models use labels | Markup remains literal; record IDs stay hidden | Real engine merge preview + mounted approval card; owning worker tests |
| F5 Publish decisions | Command-step renames are Changed; genuine formula edits remain; counts preserved | Rename operand rewrites create no false formula/add/remove/archive decision | Real Node/SQLite rehearsals + mounted review; 26 Node and 9 DOM tests passed |
| F6 Narrow column | 300px main column has one summary track; heading words stay intact | No viewport-only column rule or arbitrary word breaking | Mounted real previews, section structure and CSS assertions; review DOM suite |

Round 5 publish sweep: model additions/removals, field fallbacks, data references,
method summaries, full-code headings and their accessibility labels all resolve
friendly owner labels. Legacy preview version headings use the common formatter
rather than raw persisted summaries. Every method shown in the full-code list
has its owner label projected, including unchanged methods; unrelated models
remain absent. The real engine DOM fixture includes added/changed/unchanged
methods, labeled field add/remove/type conversion, and model add/remove. Full
method bodies remain unchanged. Available-column styles use namespaced owned
classes inside `smrt.structure`; scoped cascade and class/layer gates pass.

Merge cards created before scoped reference labels were saved hydrate only missing
labels for the referring models counted by that card. Fresh and reused approvals,
publish counts, and undo merge summaries retain friendly labels without copying
unrelated model metadata. The DOM merge fixture now uses the real stored builder
approval rather than a manually supplied reference-label map.

Known-impossible undo requests now return a typed refusal before requesting an
approval, consistently with other refused builder commands. HTTP returns 409 and
the assistant tool returns the same sentence-case reason without a pending
marker. Existing blocked pending cards retain a Deny action through the normal
decision endpoint. A later edit after a valid preview still fails at apply; the
engine preflight and migration guards remain in place.


## Related records on the record page (#5064)

A fixed reference in the read-only details links to its target profile when
the viewer can read the exact target (#6207). The loader uses the live host
and caller of the record GET for each visible fixed reference and returns
only the link label and local path. This works beyond the edit selector's
first 500 options. A missing, inaccessible or unsupported target keeps the
existing text display.

Reuse check: the intent index was read; `smrt-dev-mcp review` was unavailable
(server down). Reused `cellText`, `indexReferences`, `orderByCreated`,
`loadRecords`, `hostFor` and the shell records route. The route gained an
owner-only `field`/`equals` filter (no raw SQL, no engine change).

Below the record's details, `RelatedRecords.svelte` shows the reverse of link
(`reference`) fields: one tab per model (the field is named in the label only
when two fields of one model link here), with a count pill. Pure rules live in
`src/lib/ui/related.ts`: `reverseRelations` (visible link fields only; one level,
a related record's own relations are never loaded), `arrangeTabs` (at most 4 tabs
ordered by count; empty relations and the overflow go under More),
`relatedColumns` (first four visible non-json fields without the link back),
`parseLinkParam`/`matchLink`. A tab shows up to 8 rows, "Showing X of Y", Add
(`/m/<Model>/new?with=field:id`, prefilled, returning to the record) and "See
all ... for <record>" (`/m/<Model>?where=field:id`, with a banner and Show all).
At 40rem and narrower the relations stack as collapsible sections.

| Behavior | Trigger and positive case | Failure case | Level |
|---|---|---|---|
| Reverse relations, tab order, overflow, link params | Client with Invoice (two links) and Walk | Hidden/other-target links skipped; 0-count under More; bad `field:id` ignored | Node `related.test.ts` |
| Filtered records route | `?field=client&equals=<id>&limit=2` returns 2 of 3 with total | Anonymous 401, member 403, missing/unsafe values 400 | Node `related-records-route.test.ts` |
| Tabs, More menu, stacked sections, prefilled Add | Record page with related rows | The loader carries the viewed copy, so a draft reads draft rows | DOM not run here (jsdom cannot start); CI |

Rows beyond the first 1000 of a related model are not counted (`truncated` is
set and the "Showing" line shows a plus).

### Transaction documents (#6248)

A transaction binding identifies the exact header and line models, their
foreign key, and the fields used for the document. Detail and print share
one server projection. It reads the header, related lines and linked labels
on the active caller's grants. The transaction's line relation uses an exact
bounded foreign-key read. Other relation tabs retain the browse preview.

A protected sale uses its stored total and engine posting state. Historical
workbook data and newly posted sales use the same read path. A stored zero is
a present amount, and absent tax stays absent. An explicitly recorded draft
invoice or purchase order can print with unrecorded header details and total
when its lines are complete. The draft shows a subtotal from those lines
when none was saved. Unavailable lines or parties, overflow and inconsistent
amounts block printing. Ordinary record pages retain their CRUD and
reverse-relation views.
