# @happyvertical/smrt-app-shell

A smrt app that builds and runs a person's own smrt app from definitions. One
person (the owner) signs in, changes the app (models, fields, code methods,
recipes) through builder operations or the assistant, risky changes wait for the
owner's approval, and every change is versioned and can be undone.

```
smrt-app-shell (SvelteKit + adapter-node, app-runtime local profile)
├── shell.db (the app-runtime database)  users, sessions, App, AppVersion, Approval
├── src/engine                    Shared AppHost: worker thread, migrations, sandbox
└── <data root>/user-app/                app.db, snapshots (plain files; the newest 20 `method-*` are kept, clean up prunes old migration ones)
```

## Shared assistant pieces (Tricia)

The saved data-shell product keeps its own assistant panel, routes, thread
history, builder and draft policy. Engines use smrt-inference; human tool
labels use smrt-chat; approval decisions/consumption use app-runtime's
`OwnerApprovalAuthority` and chat's observation-only hold bridge; connection
onboarding/settings use smrt-svelte's `ConnectAi` and `mountConnectAiRoutes`.

Existing approvals **stay in `approvals`**: no data copy, migration or new
approval ids. `Approval` is a compatibility model/endpoint facade and
`approval-store.ts` adapts those rows to the shared authority. Pending requests
retain their original indefinite lifetime, preview and requester. Decided
history retains its timestamps/results. Atomic conditional updates decide and
consume once across authorities; execution is recorded before live effects.
Interrupted approvals never replay automatically. An old approved row without a
result remains an unknown execution outcome and needs manual reconciliation.
The adapter refuses storage with more than one installation tenant because the
old rows do not encode tenancy; it cannot safely infer another ownership model.

Opt-in shared compatibility options preserve generic record chips, compact
connection wording/grouping, the settings-only ChatGPT model preference, API
selection without a configured key, and remote sign-out confirmation. The
shell keeps its existing sign-out fallback to the API preference, Fresh/Skip
steps, detailed builder/code previews and draft-review link. Other applications
keep the shared defaults. See [adapter contracts and validation](agents/shared-pieces.md).

## Run it

Build once, then set up the data folder and the owner link, then start the
server. Use the same `PORT` for setup and start, because the one-time link
carries it. Keep the data folder outside the checkout.

```sh
pnpm --filter @happyvertical/smrt-app-shell build
cd packages/app-shell
export SMRT_DATA_DIR=<a new folder outside the checkout> PORT=4796 HOST=127.0.0.1 ORIGIN=http://127.0.0.1:4796

node ../cli/bin/smrt.js app setup   # or `smrt app setup`: creates the data folder and issues the one-time owner link
node build                          # start the server with the same exports
smrt app open                       # opens the one-time /setup?token=... link; create the owner there
```

`node build` alone never prints a setup link, but a first start on a fresh data
folder (no owner yet) now saves the one-time link itself, so `smrt app start`
then `smrt app open` lands on Create owner without `smrt app setup` (the server
writes it to the app's state folder, 0600, only when none is saved or the saved
one is older than the token's 10-minute life (a running server checks every minute and renews an expired, unclaimed link); the token is never logged and the claim removes it). The link is not
in the data folder. If the link is lost, stop the
server and run `smrt app recover` for a new one. For a signed-out owner the same
command shows a single-use sign-in link on the terminal; start the server and
open it. Setup is loopback only and
single use. Health: `GET /api/_runtime/health`.

From the registry package (no checkout): `npx smrt-app-shell`; SIGTERM/SIGINT drain open apps and exit within `SMRT_APP_SHELL_SHUTDOWN_MS`. A host that owns its own listener imports `@happyvertical/smrt-app-shell/embed` (`handler`, `drain`) instead. See [deploy](agents/deploy.md), which also states the supported Node version.

Desktop: the shell also mounts `GET /api/_runtime/owner-link`
(`createOwnerLinkHandler`), the route the desktop wrapper opens its window on.
It is loopback-only and answers 403 without the wrapper's per-launch secret, so
it does nothing outside the wrapper. With that secret it uses `autoClaim`: the
first launch creates the local owner (named after the OS account, no email) and
signs them in, a later launch with a lost session cookie signs the sole owner
back in, and the window lands on `/`. No owner form is shown. Under the wrapper
the signed-out and `/setup` pages say to quit and reopen the app instead of
naming terminal commands. Tricia, the packaged desktop product, is
[`smrt-desktop/examples/tricia`](../smrt-desktop/examples/tricia/README.md).

## Dictate into a record

In a supported browser on the standalone loopback App Shell, open a new record
or edit an existing one. Expand **On-device dictation** and choose the plain-text
fields where you want to use it. If the browser offers a language pack, use the
explicit download button first. The browser processes speech on the device.

Hold a selected field and release to insert the transcript at the cursor or
replace the selection. You can also focus the microphone button and activate it
once to start and again to finish. Escape or leaving the field during capture
discards it. Review the text in the form and use the usual Save or Create button.

Selections are stored in the browser for the signed-in owner, model and current
schema version. Update the selection in the same disclosure. The setting is
available on standalone loopback browser forms while native desktop dictation
is qualified separately.

## Builder operations (MCP tools and `POST /api/apps/<operation>`)

The same names and parameters on both surfaces. A wrong-shaped argument is a
400 that says what to send (never a 500); a risky operation answers 202
`pending_approval` (REST) or returns it as the tool result (MCP).

| Operation (tool) | Parameters |
|---|---|
| `defineModel` (`app_definemodel`) | `name`, `fields?` (`{ fieldName: FieldDef }`), `label?` |
| `addField` (`app_addfield`) | `model`, `field`, `definition` (a FieldDef) |
| `changeFieldType` (`app_changefieldtype`) | `model`, `field`, `definition` (a FieldDef; REST also accepts the older `to`) |
| `hideField`, `removeField` | `model`, `field` |
| `renameField` | `model`, `from`, `to` |
| `removeModel` | `model` |
| `addMethod` | `model`, `name`, `method` (`{ description, code, params? }`) |
| `enableRecipe` | `recipe` |
| `cleanUp` | `keep?` |
| `importTemplate`, `exportTemplate` | `data`, `includeRecords?` |
| `undoTo` (`app_undoto`) | `version` |

A FieldDef is `{ type, label?, required?, choices?, ref?, calculated? }`; `type` is one of
text, number, integer, boolean, date, money, choice, reference, json. Field names
are camelCase (`dueDate`).

## Contracts for the UI and the assistant

Every route needs the owner's session cookie (401 signed out, 403 not the
owner). Writes must be same-origin `application/json`. Errors are
`{ error, code? }`. Live updates: `GET /api/events` (below).

| Route | Body | Response |
|---|---|---|
| `GET`/`PUT /api/shell/access` | owner only | `{ models, guestHosted, allowedOrigins }`; PUT accepts staff `{ model, action: 'read'\|'create'\|'update', allowed }`, guest `{ audience: 'guest', model, action: 'read'\|'create', allowed, allowedFields? }` (`TenantGuestGrantService` + `GuestModelConfig`), or `{ allowedOrigins: string[] }` (`TenantAllowedOrigin`) |
| `GET`/`PUT /api/shell/backup` | owner only, desktop only; PUT `{ target?, folder?, schedule? }` | `{ target, folder, schedule, vaultOffered, code, running, nextRunAt, last, problem, vault, restore }`; see [Backup](#backup) |
| `POST /api/shell/backup/run` | none | the backup state at once; `running` turns false when the backup is done |
| `POST /api/shell/backup/code` | none | `{ code }`: the recovery code, a secret shown this once; 409 `code_exists` once one was confirmed |
| `PUT /api/shell/backup/code` | `{ code }` | the backup state; the typed code proves that it was kept, or joins the vault account it belongs to; 400 `code_wrong` |
| `POST /api/shell/backup/restore/find` | `{ folder }` | `{ sets: { id, needsCode, snapshots: { id, at, byteSize }[] }[] }` |
| `POST /api/shell/backup/restore` | `{ source, folder?, set?, snapshot?, code?, originRetired?, expectHead?, acceptUnverifiedHead? }` | the backup state; the restore is checked now and put in place at the next start |
| `DELETE /api/shell/backup/restore` | | the backup state, without the waiting restore |
| `GET`/`PUT /api/shell/phone-access` | owner only, desktop only; PUT `{ enabled?, tailnetHost?, relayEnabled? }` | `{ available, enabled, running, problem, port, lan, tailnet, tailnetHost, relay, phones }`; see [Phone access](#phone-access) |
| `POST /api/shell/phone-access/ticket` | none | `{ ticket, endpoints, expiresAt }`: a single-use pairing secret, valid 5 minutes; 409 `phone_access_off` or `no_endpoint` |
| `POST /api/shell/phone-access/retry` | none | the phone access state, after starting it or trying the relay again |
| `DELETE /api/shell/phone-access/phones/<id>` | | the phone access state; the phone is unpaired at once; 404 `phone_not_found` |
| `GET /api/shell/describe` | | `{ mode: 'live'\|'draft', draft: DraftInfo \| null, frozen, name, version, recipes, models: { [Model]: { kind: 'app'\|'shipped-subclass', label, table, className, extends, fields: { [name]: FieldDef }, ownFields: string[], methods: { [name]: { description, params } } } }, pendingApprovals }` (see [Changes waiting](#changes-waiting-the-shell)) |
| `GET /api/shell/history` | | `{ mode, versions: { version, parent, author, summary, createdAt, purged, current, publish: { draftId, name } \| null }[] }` oldest first |
| `POST /api/shell/undo` | none | change result `{ version, summary, statements, appRestartMs, ... }`; 409 if purged; **202** `PendingApproval` (with `preview.replaced`, the rows that would be overwritten) when the change being undone converted a field's type |
| `GET /api/shell/approvals?status=` | | `{ approvals: ApprovalView[], pending }`; `status` is `pending`, `approved`, `denied` or `failed` |
| `POST /api/shell/approvals/<id>` | `{ approve: boolean }` | `{ id, status: 'approved'\|'denied'\|'failed', result?, error? }`; 404 unknown, 409 already decided |
| `GET /api/shell/records/<Model>?limit=` | | `{ records: object[] }` |
| `GET /api/shell/records/<Model>?search=1&q=<value>` | | Exact search page `{ rows, references, total, page }` with at most 25 rows. Optional `searchField`, one-based `page`, `sort=field:asc\|desc`, `where=field:id`, and `locale`. |
| `GET /api/shell/records/<Model>?field=&equals=&limit=` | | The related records of one record: `{ records, total, truncated }` for the rows whose link field equals the id (`records` newest first by the model's main date field, else creation time, capped at `limit`; `total` counts matches among the first 1000 rows, `truncated` when that scan hit its limit). Owner only, one named copy; no new SQL |
| `POST /api/shell/records/<Model>` | the record's fields | 201 the record |
| `GET /PUT /api/shell/records/<Model>/<id>` | PUT: changed fields | the record |
| `DELETE /api/shell/records/<Model>/<id>` | | live: **202** `PendingApproval`, nothing is deleted until approved; draft: **200** `{ deleted: id }` |
| `POST /api/shell/sales/<id>/post` | Empty | `{ id, gross, alreadyPosted }` for a saved local sale and its lines |
| `POST /api/shell/sales` | `{ id, data, lines: [{ product, quantity, unitPrice }] }` | `{ id, gross, alreadyPosted }` for a new local sale posted in one transaction |
| `GET /m/<Model>?searchField=<field>&q=<value>&page=<n>&sort=<field>:<direction>` | | Search readable records of an app-owned model, using a visible own text, choice, or integer field. Page and sort are optional. The list shows the exact total and up to 25 results per page. An existing `where` link filter also applies. |
| `GET /m/<Model>?where=<field>:<id>` and `/m/<Model>/new?with=<field>:<id>` | | Pages: the table filtered to the records linked to one record, and a new-record form with that link field set (saving returns to the linked record). Only a visible link field and a plain id are honored |
| `GET /m/<Model>/<id>/print?paper=a4\|letter` | | Authenticated print preview of a transaction record. The caller needs access to the record and its complete set of items. |
| `/api/app/<route>` (any method; copy in the `x-shell-target` header) | as the app's REST | the app's generated REST (`/api/app/chores` is the app's `/api/chores`); `DELETE` answers **202** `PendingApproval`; only the app's own collection routes are served (`sync/apply`, `_changes`, `_events` and unknown collections are 404) |
| `GET /reports`, `GET /reports/<name>` | | Saved report list and live result in the owner's saved copy; sidebar group appears when reports exist |
| `GET /api/shell/reports/<name>` | | Bounded engine result; labels and reference destinations remain separate from raw ids |
| `GET /api/shell/reports/<name>/csv` | | Server-generated RFC 4180 CSV, screen formatting, labels instead of ids, formula-safe text |
| `POST /api/shell/reports/<name>` | `{ action: 'rename', label }` (display label) or `{ action: 'rename', to }` (definition key) or `{ action: 'remove' }` | Existing builder result or pending approval; live structure is frozen during a draft |
| `GET /api/events` | | server-sent events |
| `POST /mcp` | MCP Streamable HTTP | shell tools plus app tools, one policy; [what a key may do](#what-a-key-may-do-on-mcp) |

Both sale routes return HTTP 409 with `code: "changes_waiting"` when an
open change batch prevents posting. The sale composer keeps the entered
items while the owner reviews, applies or discards the batch. Posting
still requires a separate click and an unchanged retry uses the same
submission ID.

On a generated record list, **Fields** controls which eligible columns appear.
The first five are shown by default. Changes are saved in this browser per
account and model, and **Reset fields** restores the defaults. Search still
runs across the readable records for the selected search field, including
fields hidden from the current table view.

Record search accepts a literal substring for text, matched after NFC normalization
and lowercasing. Accents remain significant, and `%` and `_` are ordinary
characters. Choices match the selected value exactly, including whitespace and
values longer than 400 characters when declared in the field. Integer queries
match a signed JavaScript-safe whole number. Text and integer queries may
contain up to 400 characters.
Sort applies to the full result, with the model's main date and creation time
as tie-breakers, followed by record ID. Reference columns sort by labels the
caller can read and use the ID when there is no readable target. When search
exceeds its runtime or ranking limits, the page shows an error and leaves the
search available to retry.

The two sale routes are for the owner of a local app with a published sale
posting setup. Apply or discard waiting changes before posting. MCP exposes the same operations as `app_postsale` and
`app_createpostedsale`. A sale accepts up to 200 lines, with positive whole
quantities and positive prices in integer minor units. The total uses the
same minor units. Reuse the sale UUID v4 and the same fields and lines for
every retry of a one-submit sale. Posted headers and lines are read-only.
Export the complete app backup to move posted sales and their stock together.

The print preview accepts A4 or Letter and uses the browser’s print dialog to
print or save a PDF. It can show a sale summary, an order, a draft invoice, or a
draft purchase order where the app has a transaction binding and the record has
the required details and reconciled amounts. The preview never issues a document,
takes payment, or updates stock. An owner can prepare a draft invoice from a
printable sale using the same preview. Draft edits stay on the page until the
owner chooses a separate save action, if one is available.

For REST search, use `search=1` with the search parameters above. The MCP
catalog lists `<model>_search` for each app-owned model the caller can search.
If a custom tool already uses that name, the search tool uses
`<model>_search_records`. MCP accepts `query`, optional `field`, `page`, `locale`,
`sort: { field, direction }`, and `where: { field, id }`. Both default to the
visible label/text field when available, page 1, the model's default sort,
and English collation. Both restrict search to the owner's or staff caller's
readable records. Guests can still browse under their existing grants.

The model page keeps its capped browse list and uses the shared DataTable for
explicit searches. When updating the browse table under #6168, preserve the
search table's manual paging and sorting, exact matching count, and stable
record IDs.

`PendingApproval = { status: 'pending_approval', approvalId, summary, preview }`.
`ApprovalView = { id, status, summary, preview, action, requestedBy, decidedBy, decidedAt, result, createdAt }`
where `action` is `{ kind: 'command', command } | { kind: 'tool', name, args } | { kind: 'rest', method, url } | { kind: 'record-delete', model, id }`.

`GET /api/events` sends `event: ready`, then `event: shell` with JSON
`{ type: 'changed', target, version, summary }` (definition changed: reload
`describe`, the menu and the tool catalog), `{ type: 'records', target, model }`
(`model` may be null: reload lists) and `{ type: 'approval', id, status, summary }`
(`pending`, `approved`, `denied`, `failed`). A `: ping` comment every 25 s.

Builder operations are static methods on `App` and also appear as generated
REST (`POST /api/apps/<op>`) and MCP tools (`app_definemodel`, `app_addfield`,
`app_hidefield`, `app_renamefield`, `app_removefield`, `app_changefieldtype`,
`app_removemodel`, `app_addmethod`, `app_enablerecipe`, `app_undo`,
`app_cleanup`, `app_exporttemplate`, `app_importtemplate`, `app_describe`,
`app_history`, `app_undoto`, `app_startdraft`, `app_previewpublish`,
`app_publishdraft`, `app_discarddraft`), plus `approval_pending`. There is no tool to decide an approval: only the
owner, signed in, decides in the UI, so no model-driven client (the assistant
or an outside MCP client) can approve its own call. The risky ones
(`addMethod`, `removeField`, `removeModel`, `changeFieldType`, `cleanUp`, an
`importTemplate` carrying code) return `PendingApproval` instead of applying.

### Policy module for the assistant

`src/lib/server/policy.ts`:

- `toolsFor(principal): Promise<CatalogTool[]>`: the merged catalog (`{ name, description, inputSchema, annotations?, side: 'shell'|'app', risky }`); empty unless `principal` is the owner.
- `authorizeCall(principal, name): Promise<CatalogTool>`: throws `PolicyError` (`status` 401 no principal, 403 not the owner, unknown tool or a tool the key does not cover).
- `callTool(principal, name, args, scope?)`: authorize and run on the copies `scope` names (default: live). A risky call returns a `PendingApproval`.
- `Principal = { id, tenantId, scopes?, kind?, identity? }`; get one from the request with `principalFromLocals(locals)` (`owner.ts`). `identity` marks a request made with a key; keep it when you rebuild a principal.

### What a key may do on `/mcp`

A signed-in owner's browser may use every tool. A key (`smrt app token`) may use
only the tools its permissions cover. `tools/list` leaves the others out and a
call to one is refused:

| Tools | Permission on the key |
| --- | --- |
| Appearance | `assistant.customize` |
| On-device model | `inference.customize` |
| Phone access | `phone-access.customize` |
| Backup | `backup.customize` |
| Everything else: builder, approvals, transcripts, model review, Help, the app's records and search | `assistant.use` |

```bash
smrt app token --scopes assistant.use --label "Claude Desktop"
```

List several separated by commas. The app's own record permissions cannot be put
on a key.

## Workbook-designed Home

A designed workbook can install a Home title, task links and navigation as part
of the same versioned definition as its records. Home shows the app title
once and presents its tasks in the saved order. Primary models without a
browse task have their own links. Create and browse tasks open the existing
new-record and searchable record-list pages. A related task
opens a searchable parent picker and starts the same prefilled form as Add
on the parent record. Secondary models are available under **Other records**.
This placement does not change what a caller can access. Staff see only tasks
supported by their record grants.

Home settings survive restart and portable backup and restore. An edit that
would invalidate a saved task or navigation entry is refused with the affected
task or model named.

To remove a transaction view, ask the assistant to remove it from the header
table. The tool `app_removetransaction` uses the exact model name. Review and
apply the change to return to the standard record views. The app keeps its
records, fields and existing sale posting. History can restore the binding.

## Draft invoices and purchase orders

Open Templates and add **Customers and invoices (CAD)**, **Customers and
invoices (USD)**, or **Supplier purchase orders (CAD)**. Review and apply the
change to add the document, counterparty and line models. Pick the currency
that matches the amounts you enter. An app can use one of the two shipped
invoice templates because they create the same models.

From Home, choose **Draft invoice** or **Draft purchase order**. Save the
header to open its detail, then add each item through the linked line editor.
The header and items remain editable records. The printable document
calculates line amounts and the subtotal from the saved quantities and unit
prices. Enter the document total and any applicable tax or discount on the
header.

Owners can choose **Prepare invoice** on a complete saved sale. Review the
buyer, confirmed business defaults, and any dates, terms, or adjustments that
apply. **Save draft invoice** copies the sale’s exact quantities, units, item
prices, and source links into a compatible invoice and opens the saved record.
If a save response is lost, reopen Prepare invoice and choose **Open existing
invoice**. Choose **Create another draft** before saving a separate invoice
from the same sale.
To link a customer, choose the record explicitly or use the sale’s existing
relationship when it points to the same customer table. Enter a billing
address when needed. A blank tax or discount stays unknown, and zero records
that an adjustment does not apply. **Preview draft invoice** uses the current
form for printing. With no compatible invoice template installed, the preview
still fills the confirmed seller details and links to the matching template
for review before any app changes are made.

For a purchase order, choose a supplier in the draft form or start from the
supplier’s linked purchase orders. Confirmed organization details fill the
matching editable fields. Enter the dates and the purchase items for this
order.

Use **Issue invoice** or **Issue purchase order** to review a saved draft.
The issue step requires complete printable details and an explicit tax amount
or an applicable confirmed tax rule. Issuing saves a fixed copy of the document
and assigns its official number in the same operation. Invoice and purchase
order numbering run separately. The default numbers start at `INV-0001` and
`PO-0001`. Business settings can change the prefix, digit padding, starting
number, optional year and whether the owner may enter an official number.
An older document with a manually recorded reference offers a review before
that reference can be reserved. Printing uses the issued copy when available
and leaves payment, stock and delivery state alone.

## Settings

`/settings` is the section menu (`ShellSettingsPage`): Appearance, Account,
Layout and Shortcuts, plus **Assistant** (`/settings/assistant`: the engine,
see Onboarding) and **Inference** (`/settings/inference`), the
`InferenceSettingsPanel` from smrt-inference. Owner only: every load and action
runs as the verified owner (a member or a stranger gets 403 before any body is
read). Saving a provider key (`saveKey`) binds it to its endpoint, stores it in
smrt-secrets (sealed under the app-runtime master key, created once into the
vault key store; `SMRT_SECRET_MASTER_KEY` wins), and `keySet` is read back from
the resolver's redacted view; the key itself never returns to the browser. The
shell registers smrt-inference's user resolver at startup, which is what the
assistant resolves through. The inference, preferences and secrets tables are
created by `prepareShellSchema` on first start (`consumer.packages` in
`smrt.config.ts` lists their packages). The load and writes are smrt-inference's
`createInferenceSettingsController`, shared with the template.

### Backup

**Settings → Backup** (desktop only; the hosted app has no page, route or tool
for it) keeps an encrypted copy of the whole data root somewhere else and
restores it. The person chooses a folder, or the vault where the product offers
it, creates a recovery code and types it back. From then on backups run by
themselves: daily by default, weekly, or only when asked. The schedule is kept
across restarts and catches up once after a sleep. A failed backup is a line on
the page; it is tried again after 5 minutes, then less often, up to every 6
hours. Nothing here expires, signs the person out or stops the app.

A backup holds no paired phones, app tokens or sign-in sessions. After a restore
phone access is off until the person turns it on. Phones paired with this
computer then work again without pairing if the person who paired them owns the
app on this computer; a revoked phone stays revoked, and a new computer has no
phones yet. App tokens and sessions stay as they are on this
computer: what works before the restore works after it, what was revoked or
signed out stays so, and a new computer issues its own. App tokens of a person
who no longer owns the app here stay unusable. After a backup of another app, no
phone, token or session is kept: the owner signs in again.

- **Folder**: any folder only this user can write to, on another drive or one a
  sync program (Google Drive, iCloud) uploads. No account and no service. Each
  backup account has its own `smrt-backup-…` directory in it, with the newest 14
  snapshots. A direct Google Drive target is not offered: the shell has no
  Google sign-in.
- **Vault**: offered only when `SMRT_APP_SHELL_VAULT_URL` names the product's
  relay, the product installed its account host, and the account includes the
  `backup.vault` feature. An unreachable relay or a lapsed plan is a line on the
  page; the app stays writable. Only when the relay said that another device
  writes, or that this one must restore first, are the person's app and the
  shell read-only: writes answer 409 `must_restore_first` with the reason.
  Settings then always shows both ways out, whatever the plan includes: restore
  from the vault, or stop using it by choosing a folder or nowhere. The second
  works at once and keeps this computer's data; its changes count as not in the
  vault, and choosing the vault again is like joining it. A computer that
  belongs to the account can restore from the vault also when it backs up
  elsewhere or the plan ended (the relay keeps restores open for a while):
  `restore.vault` is then not null, and `needsCode` says whether the recovery
  code must be typed.

A product with a hosted service names it in `smrt-desktop.json`
(`serviceAccount`, see the smrt-desktop README) and installs nothing: the page
then has a **Backup service** part, where the owner connects this computer with a
one-time code, and nothing is sent before that. A product without that field may
bring its own account host: its server code installs it before the shell starts. It
signs relay requests as this device and keeps the account's public records (they
open nothing without the recovery code):

```ts
import { installVaultBackupHost } from '@happyvertical/smrt-app-shell/vault-backup';

installVaultBackupHost({
  signer: async () => account.deviceSigner(), // undefined while signed out
  readRecords: (accountId) => account.readRecords(accountId),
  publishRecords: (accountId, records) =>
    account.publishRecords(accountId, records),
});
```

A restore is fetched, decrypted and checked while the app runs, and put in place
at the next start, before anything opens the data. The desktop app starts again
by itself; elsewhere the page asks to close and open the app. The replaced data
is kept beside the data root. On a new computer, choose **Restore from a
backup** on the first step of the welcome page. Vault restores run the CLI's
`restore-latest` with all its refusals; a backup that cannot be proven to be the
latest needs the person's explicit consent.

Saved API keys are sealed with a key outside the data root: after a restore on
another computer, enter them again.

`problem.code` and the refusal codes are `BackupRefusalCode` in
`@happyvertical/smrt-types`. MCP tools with the same effect: `app_getbackup`,
`app_setbackup`, `app_runbackup`, `app_findbackups`, `app_restorebackup` and
`app_cancelrestore`. `app_restorebackup` only asks: it answers
`pending_approval`, and the restore is prepared when the owner approves it under
**Approvals** (on a computer that is read-only because it must restore first,
restore in Settings). A bearer client needs the `backup.customize` permission; the
assistant has none of them. No tool connects to the backup service, or creates,
shows, confirms or takes a recovery code: it opens every backup, and tool arguments and results are kept in
transcripts and sent to a model provider.

### Phone access

**Settings → Phone access** (desktop only; the hosted app has no page, route or
tool for it) lets the owner's phone reach the app on this computer over the home
network, their own tailnet or a relay. It is off by default: nothing then
listens beyond loopback and nothing connects out. Turned on, the shell serves
phones from its own process and does so again at every start, so a product's
sidecar needs no code for it. A phone is paired by scanning the code on the page
and stays paired until it is revoked there. A failure is a line on the page with
**Try again**; it never stops the app from opening.

A paired phone opens the pages in `PHONE_PAGES` (`src/lib/server/phone-access.ts`):
home, lists and records, attention, approvals, changes, history, reports, Help
and what they call. Every other path is a 404 before any handler runs: setup,
settings, AI accounts, backup, phone access, import, MCP. A link to one says to
use the computer. Before the first setup is done the phone gets a 503 that says
where to finish it. A restore is never approved from a phone. Pages on a phone
load no images from other sites.

Under `/api/mobile/` the shell serves the session of the
mobile contract (smrt-users `createMobileAuthHandlers`), and answers it to
a paired phone only, 404 to anyone else:

| Route | Answer |
|---|---|
| `GET /api/mobile/session` | who the phone acts as: `{ user, activeTenant, tenants }` |
| `DELETE /api/mobile/session` | ends the phone's session; the phone stays paired and gets a new one with its next request |

A paired phone acts as the person who showed the code, who must own this
installation: hold `installation.owner` in its main workspace, as everybody with
the owner role there does. Several people can, each with their own phone; anybody
else gets a 403 for a code. That is checked again for each request. Once they no
longer own it, their phone gets 503 `app_not_ready` and its session ends; it
never passes to another owner. A phone paired by a
version that did not record the person gets the same 503: revoke it and pair it
again.

Its session does not expire, ends when the phone is revoked, and is never sent
to the phone. It opens nothing without the phone listener: taken from this
computer, it is a 401 as a cookie and as a bearer token. With the relay on, this
computer is registered with the product's hosted service before a pairing ticket
is made. There is no `/api/mobile/auth/*`: scanning the code is the sign-in.

| Setting | Meaning |
|---|---|
| `SMRT_APP_SHELL_RELAY_URL` | The product's relay (`wss://…/`). Unset: no relay is mentioned or used |
| `SMRT_APP_SHELL_RELAY_CA_FILE` | PEM file with an extra certificate authority for that relay |
| `SMRT_APP_SHELL_PHONE_PORT` | The first port tried, default 47110. The one in use is saved, because paired phones return to it |

The relay is offered only when it is configured and the account includes the
`remote.access` feature, which the shell reads from the feature grant source the
product registers (for example `registerDeviceEntitlementGrantSource()` from
smrt-app-runtime). The home network and a tailnet need neither, and no account.
For the tailnet steps see [Reach the desktop over your own
tailnet](../smrt-desktop/README.md#reach-the-desktop-over-your-own-tailnet).

`problem` is null or `settings_damaged`, `phones_damaged`, `identity_damaged`,
`port_in_use` or `start_failed`. `relay` is null, or `{ enabled, desktopId,
state, reason?, retryAt? }`; a product registers `desktopId` with the service
that grants relay access.

MCP tools with the same effect: `app_getphoneaccess`, `app_setphoneaccess`,
`app_retryphoneaccess` and `app_revokephone`. A bearer client needs the
`phone-access.customize` permission; the assistant has none of them. No tool
makes a pairing ticket: it is a secret, and tool results are kept in transcripts
and sent to a model provider.

Recipes declare which business facts they use. Before applying a workbook
proposal, the owner can confirm the relevant facts or defer optional details.
When a new workbook has an unambiguous `Business setup` or `Company details`
sheet, explicit seller name and address cells can appear as suggestions with
their worksheet and cell addresses. Selecting a suggestion fills the editable
field. The owner confirms it separately. Existing confirmed values take
precedence, and other workbook fields cannot establish the seller’s identity.
The workbook mapping and business settings are saved separately, so importing
new rows uses the approved mapping and preserves confirmed business defaults.
Use **Settings → Business settings** to review and change these defaults or
ask the assistant to propose a change through the app’s normal review.
Templates copied to a different app exclude the original business profile.

## The assistant

The chat column (`src/lib/assistant/AssistantPanel.svelte`, the `panel` of
smrt-svelte's `AppShell` in `src/routes/+layout.svelte`, mounted for the owner)
talks to `mountAssistantRoutes` (`src/lib/server/assistant/`). The layout is
left sidebar, content, chat (the chat sits at the right of the page, 400px by default); the voice and assistant toggles and the user menu
sit in the sidebar footer. Each model gets its own sidebar icon, picked from its name and fields (`src/lib/ui/model-icon.ts`) and stable across reloads. The sidebar collapses to an icon rail (nav icons with
tooltips, the footer controls as icons) from the chevron above the footer; the
choice is remembered per owner, and the footer has no divider line. The boundary between chat and content is a draggable
separator (arrow keys, double-click resets); its width and the open state are
remembered per owner. As a plugin view (iframe, or `?embed=plugin`) there is no
chat and no toggles: the host app is the chat. The sidebar microphone
dictates into the editable draft when the browser confirms on-device speech
recognition for an already installed language. **Speak replies** is a separate,
per-owner, opt-in preference on the current device. Playback uses a verified
on-device voice for new, completed assistant replies. Opening the app or
restoring the conversation stays silent. Each voice control explains when its
local capability is unavailable.
Owner session required on all assistant routes (401/403); the POST is same-origin.

| Route | Body | Response |
|---|---|---|
| `GET /api/assistant/status` | | `{ configured: boolean, engine?, engineLabel?, code?, message?, action?, setupPending? }`; never a key, provider, endpoint or path. `engine` is `api`, `claude-code`, `codex` or `chatgpt`. `code` is `assistant_not_configured` (no API key), `assistant_provider_refused` (subscription provider configured), `ai_unavailable` (inference off), `agent_cli_missing` or `agent_cli_signed_out` (a local CLI engine that is not ready), `chatgpt_signed_out` (Sign in with ChatGPT not done); `action` is the link that fixes it |
| `GET /api/assistant/threads` | | `{ threads: { id, title, updatedAt }[] }` newest first |
| `GET /api/assistant/threads/<id>` | | `{ thread, messages: ThreadMessage[] }`; 404 for a missing or foreign thread |
| `POST /api/assistant/turn` | `{ message, threadId? }` | `text/event-stream`, `event: turn`, JSON `TurnEvent` (below). **503** `{ type: 'unavailable', configured: false, code, error }` when the assistant cannot run; 409 while another turn is running |
| `POST /api/assistant/turn` | `{ setup: 'blank' }` | `{ thread, messages }` for the owner's Start blank greeting, **204** if an existing app or conversation takes precedence, or **409** before the owner completes Start blank |

Start blank saves a single **App setup** greeting in a new conversation and
asks what the owner wants to build. It is available with the assistant
offline. Setup requests repeated after a reload return the same conversation.
The transcript marks the greeting with `source: 'blank-setup'`, and the
owner's first typed message carries setup context to the engine. Earlier
stored messages retain their existing attribution.

`TurnEvent` (`src/lib/assistant/events.ts`): `thread {threadId}`, `text {delta}`,
`tool_call {id,name,args}`, `tool_result {id,name,ok,summary}`, `no_app_tools`,
`approval_required {id,name,approvalId,summary,preview}`,
`approval_decided {id,approvalId,status}`, `error {code,message,action?}`,
`done {stop}` (`complete | max_steps | max_tokens | timeout | aborted | waiting | error`).
Closing the request (the dock's Stop button, a closed tab) aborts the model
call, the running tool and any wait.

- **Tools.** The model is offered `toolsFor(owner)` (builder tools plus the
  app's generated tools); each call is checked against
  a fresh list and then goes through `callTool` (the same policy as `/mcp`).
  Non-owners get no tools and no assistant. Calls run one at a time, in order.
  The dock uses a unique ID for each dispatch. Model history keeps provider
  tool IDs with the results from the same call.
- **Replies.** In-app model answers are checked before display or storage.
  Reasoning fields stay out of the conversation. The display and replay
  paths also check older assistant messages. Record confirmations come
  from tool results and remain available if the model cannot finish the
  turn. Turns without app tools are marked in the conversation.
- **Desktop model review.** In the local desktop wrapper's API assistant,
  ask which model is active or ask to switch to a model already configured in
  another tier for the same provider. The assistant reports the current tier,
  provider, model and source without connection details. For a simple stored
  tier binding, **Review model change** opens Settings with the current and
  proposed values. Confirm saves that tier through Inference settings.
  Cancel leaves it as it is. Reviews are bound to the owner and expire after
  ten minutes, after a competing settings save, or when the desktop restarts.
  Saved API and local connections take precedence over tier settings. The
  assistant shows their source and links to the existing Inference settings.
- **Risky calls.** A risky call returns a `PendingApproval`; the turn emits
  `approval_required` and is held (`holdForUser`) until the owner decides it
  (the dock's card POSTs `/api/shell/approvals/<id>`, so it goes through
  `Approval.decide`). The model is then told approved, denied or failed. If the
  wait times out or the client leaves, the model is told it is waiting, the
  turn ends as `waiting`/`aborted`, and the Approval stays pending, unapplied.
  The assistant has no way to set the engine's `approved` flag.
- **Engines.** Three, chosen by the owner (the non-secret `assistant`
  preference, `engine` = `api` | `claude-code` | `codex` | `chatgpt`; default
  `api`):
  - **API key** (`api`): `@happyvertical/ai` through core's inference tiers
    (`resolveInferenceTarget`, tier `good`, override
    `SMRT_APP_SHELL_ASSISTANT_TIER`). The key is the owner's, pasted once in
    **Settings > Inference** (`/settings/inference`, see below), or the
    deployment's: the `ai` block of `smrt.config.ts`, `SMRT_AI_*` or the
    provider's own variable (`ANTHROPIC_API_KEY`). The saved key wins, then the
    stored tier bindings, then config/env, so a desktop app launched from
    Finder works with no environment. The key is read only server side, never
    logged or sent to the browser. Subscription providers (`claude-cli`,
    `chatgpt-plan` from configuration) are refused here, as is any in-app
    Claude subscription login.
  - **Local agent CLI** (`claude-code`, `codex`): the turn runs through the
    person's own, already installed and signed-in Claude Code or Codex
    (`src/lib/server/agent-cli/`, `assistant/agent-turn.ts`). See below.
  - **ChatGPT** (`chatgpt`): the owner's own ChatGPT plan through OpenAI's
    official Sign in with ChatGPT flow (see below).
  With no usable engine, status/turn answer the typed not-configured state, the
  dock shows it with a link to fix it, and it checks again each time it is
  opened, so a saved key or a finished sign-in needs no restart.
- **Bounds** (`DEFAULT_LIMITS` in `turn.ts`): 8 model rounds, 2048 output
  tokens per call, 60 000 tokens per turn, 4 calls per round, 60 s per model
  call, 180 s of model/tool time per turn, 15 min per approval wait.
- **Guidance.** `src/lib/assistant/guidance/system.md` (bundled with `?raw`).
- **Threads** persist in shell.db (`assistant_threads`, `assistant_messages`).
- **Tests** inject a stub model (`modelFactory` option, `test-helpers.ts`).

The reusable CLI engine, ChatGPT model adapter and connection diagnostics live in
[smrt-inference/server](../inference/agents/engines.md). The shell supplies its
owner token scope, MCP route, thread persistence, draft guidance and approval
presentation through thin host adapters; its policy remains the authority.

### Sign in with ChatGPT (a preview for open source apps)

OpenAI's official flow for local open source apps, a **preview**: the
authorization basis and its limits are in OpenAI's
[preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations).
Claude has no equivalent here: its subscription stays on the Claude Code
engine below, and `claude-cli` and any in-app Claude subscription login stay
refused.

- **Sign-in** (`lib/server/chatgpt.ts`, smrt-inference's
  `createChatGPTPlanConnection`): "Sign in with ChatGPT" on `/welcome` and in
  Settings > Assistant. Under the desktop wrapper this process opens the system
  browser (`open` / `xdg-open` / `cmd /c start`) after checking the address is
  https on `auth.openai.com`; in a plain browser session the page shows a normal
  link. The SDK's loopback listener (127.0.0.1, PKCE, dynamic client
  registration, OIDC validation) receives the callback, the page polls until it
  is signed in and then selects the engine.
- **Credentials** live only in the SDK's own owner-only file,
  `<data root>/chatgpt/chatgpt.json` (directory `0700`, file `0600`, outside any
  source tree; the encrypted backup that seals the data root seals it too).
  This app never reads it and never logs, returns or copies a token: the
  provider gets a `{ accessToken(clientId) }` handle, the browser sees
  signed in / signing in / an account label. Sign out clears it and asks OpenAI
  to revoke. `SMRT_APP_SHELL_NAME` sets the app name OpenAI's page shows and, while the app still has its placeholder name, the name in the header, Home and page title (smrt-desktop sets it from the product `displayName`).
- **The turn** (`assistant/model.ts`): the `chatgpt` engine asks the resolver
  smrt-inference composed (`installShellInference`) with its own request name,
  and runs ONLY on the `chatgpt-plan` target that sign-in produced; with nobody
  signed in it is unavailable ("Sign in with ChatGPT"), never an API key, never
  another provider. The loop uses `chat()` with `onProgress` (the provider's
  `stream()` rejects tools) and a tool namespace (`shell_tools`); it sends no
  `maxTokens`, sampling, `user`, response format, reasoning option or forced
  tool choice, which the preview refuses. The model is the owner's pick in
  Settings > Assistant, else the first model in the account's catalog.
  Approvals, the offer gate and the deny list are unchanged.
- **Failures** become dock messages: usage limit, revoked session and workspace
  refusals (the last two with "Sign in again", linking to
  Settings > Assistant), "unavailable, still signed in", and the preview's
  unsupported-capability refusal. Only the error class and code are logged.
- **Tests** stub the provider (`assistant/chatgpt-engine.test.ts`), the
  connection (`routes/onboarding-chatgpt.test.ts`) and the opener
  (`lib/server/chatgpt.test.ts`); nothing signs in.

### The local agent CLI engine

**Rule (two lines).** No in-app Claude subscription login: this app never
offers Claude.ai sign-in and never collects, stores or passes on those
credentials. The local-CLI engine only runs the person's own, unmodified Claude
Code or Codex, signed in through the vendor's own flow and billed to them
([Claude Code legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)).
Product names appear as plain text, no logos.

- **Detection** (`agent-cli/locate.ts`, `detect.ts`): the executable on PATH,
  then the usual install places (`~/.local/bin`, `~/.claude/local`, Homebrew,
  `/usr/local/bin`, npm/pnpm/volta/bun/nvm bins, Windows equivalents), then the
  person's login shell (`command -v`), so an app started from Finder finds it.
  Version and sign-in come only from the tool's own commands (`--version`,
  `claude auth status`, `codex login status`); no credential file or keychain
  item is read, and the browser sees only installed / version / signed in. Not
  installed: a link to the vendor's install page, nothing is installed for them.
  Windows runs a real `.exe` (a `.cmd` shim is not started, there is no shell).
- **Connect** (`agent-cli/login.ts`): signed out, it starts the tool's own
  sign-in (`claude auth login`, `codex login`), which opens the vendor's page
  in the system browser; the app only watches the process end, then asks the
  status command again.
- **A turn** (`agent-cli/session.ts`, `assistant/agent-turn.ts`):
  `claude -p --output-format stream-json --verbose --include-partial-messages`
  or `codex exec --json`, the prompt on stdin, streamed JSON mapped onto the
  same `TurnEvent`s (the dock has no engine-specific code). Locked down:
  - Tools: only the shell's, from `/mcp`, with the same owner policy and
    Approval gate. Every built-in tool that touches the machine is off (Claude:
    `--tools ""` plus a strict MCP config; Codex: shell, exec, apps, plugins,
    hooks, sub-agents, code mode and more disabled, read-only sandbox, approvals
    never, no web search). The stream is also checked: any other tool, or an
    unknown Codex item kind, stops the turn.
  - Token: a short-lived (15 min), owner-bound, `assistant.use`-scoped
    app-runtime local MCP token, issued under one holder (each turn rotates the
    last) and revoked when the turn ends. It is in the child's environment only:
    never argv, a file or a log, and only ever sent to a loopback URL. Claude
    reads it through `${VAR}` in its MCP header config; Codex through
    `bearer_token_env_var`.
  - Environment: an allow-list (`agent-cli/env.ts`); `ANTHROPIC_*`, `OPENAI_*`,
    `CODEX_*`, `CLAUDE_CODE_*` and `SMRT_*` never reach the child, so the tool
    uses the person's own login. Working directory: an empty private folder
    `<data root>/agent-cli/work`. Claude loads none of the person's settings,
    hooks, skills or plugins; Codex ignores their `config.toml` and rules.
  - Approvals: a risky call returns `pending_approval` from `/mcp`; the turn
    shows the card (`approval_required`) and ends `waiting`. Only the owner's
    decision applies it (`Approval.decide`). The tool is told not to retry.
  - Bounds: 10 minutes per turn; cancel (the Stop button) and timeout kill the
    whole process tree. A later turn resumes the tool's own session (stored on
    the thread's last assistant message), else starts a new one.
  - Known gaps: Codex still offers its own code-mode `exec` and `apply_patch`
    tools to the model (no flag removes them; the read-only sandbox and the
    stream guard are what stop them), and it still reads the person's own global
    Codex instructions file (its home folder AGENTS.md). Codex 0.162.1 needs `--enable mcp_2026_07_28` to
    reach `/mcp`. The tool keeps its own session transcript in its own folder.
- **Tests:** stub CLIs (shared `smrt-inference/test-support`) over the real
  `/mcp` route (`assistant/agent-turn.test.ts`); fake binaries on a temp PATH
  (`agent-cli/detect.test.ts`). An opt-in run against a real installed CLI:
  `REAL_AGENT_CLI=claude-code|codex npx vitest run
  src/lib/server/assistant/agent-cli.manual.test.ts` (spends the person's own
  subscription, one short turn).

## Onboarding

`/welcome` is owner-only. Desktop owners with an empty app go there until they
finish or skip it. Choose a look, connect AI, then start from blank, a template,
or an Excel workbook. Hosted owners can open Welcome explicitly. They use the
hosted API connection and can start from blank or a template.

A template starts one waiting card. Welcome compares the checked card and
generation before using the ordinary owner Apply route. When other changes
already wait, adding a template leaves those changes and onboarding intact.
Back returns to the Start choices. The Changes waiting link opens the owner's
review page, where the owner can apply or discard waiting work before returning
to Welcome. Picking Blank or Skip in another tab cancels Welcome's automatic
Apply and leaves the card available for manual review. After a template is
queued, the wizard can reopen that choice from the saved attempt. It finishes
only after the server verifies the corresponding publish. A retry after Apply or
a failed completion write recognizes that same publish, even if the template was
removed from the catalog, and leaves later waiting changes in place.

The outcome is stored as `onboarding` in the `assistant` preference
(`agent-cli/settings.ts`, the smrt-preferences store smrt-inference also uses).
Settings > Assistant switches the engine and reopens Welcome. JSON routes are
owner-only with same-origin writes. `GET /api/shell/onboarding[?fresh=1]`
reports state, `POST /api/shell/onboarding/{connect,engine,complete,skip}`
accepts choices, and `GET`/`POST /api/shell/onboarding/chatgpt` manages sign-in
and the model. Welcome uses `POST /api/shell/templates` with the catalog id and
`surface: 'welcome'`. It completes with `start: 'template'` and the
server-issued attempt after Apply.

## Changes waiting (the shell)

Structural changes (models, fields, reports, loads, merges, methods, removals)
made by the assistant, an import or any API caller do not reach the live app.
Each becomes a **card** in the owner's changes waiting and runs only on a
private working copy; the owner reviews them and applies them. Records are
always live. Live **structure** is frozen while any card is active (also after
a restart). All routes are owner-session, same-origin; there is no ``,
`x-shell-target` or `/mcp` any more (400 on `/mcp`).

- `GET /api/shell/changes` -> `{ batchId, status: 'none'|'open'|'held', count,
  generation, digest, checkState: 'none'|'ok'|'blocked'|'stale'|'checking', canApply,
  blockers[], overwrites: { recordsUpdated, recordsMerged, archivedValues,
  archivedTables } | null, held, liveVersion, baseVersion, cards[], discarded:
  { batchId, count } | null, lastApplied: { batchId, appliedAt, versions,
  undone, undoDigest, count } | null }`. A card is `{ id, position, group,
  source: 'assistant'|'import'|'api'|'quick', summary, status:
  'active'|'removed', revision, opaque, commands[], checks[{code,message,cause?}],
  questions[], threadId, messageId, editable }`. `count` is the one number to
  show. Overwrite counts are shown and pinned by `digest`; they never block.
  **Checks** run in the background: every change restarts a ~2 s debounce, then
  the exact checks (`checkBatch`) run on the working copy, serialised with the
  other changes work, and are stored only if `generation` is still the one
  scheduled (an older result is dropped). `checkState` is `stale` (queued) then
  `checking` then `ok`/`blocked`; the `changes` event follows. `digest` is empty
  until a check finishes; Apply always re-runs the exact checks fresh. Cards
  carry what blocks them (`checks`, with the removed change's id as `cause` for
  `depends_on_removed`); a blocker that names no card stays in `blockers`
  (`base_moved`). Blocker copy is plain words (never "draft" or "publish").
  The digest pins the chain, each card's `revision` and the overwrite counts
  only (rows a load would update, rows a merge removes): a record added to live
  while changes wait that overwrites nothing does not move it, one that turns an
  insert into an update does (409, review again; never a block on its own).
  Slice 5's assistant review chains on `setAfterChecks(hook)` in
  `lib/server/changes.ts`: the hook gets `{ batchId, generation, owner, ok,
  isCurrent() }` after each stored check, outside the changes queue, errors
  swallowed; it can read, never apply.
- `POST /changes/cards/:id/remove|restore` `{ generation? }`; `PATCH
  /changes/cards/:id` `{ label?, choices?, field? , generation? }` (quick edit;
  a default cannot be set). All return the new state.
- `POST /changes/apply` `{ expect: digest, generation? }` -> `{ id, status:
  'approved', result }`; 409 when blocked, changed since review, or stale
  `generation`. The owner's click; it records and decides an `apply-batch`
  Approval. No tool, `/mcp` or assistant path can apply. A refusal body is
  `{ error, code: 'refused', reason: 'blocked', blockers: [{code, message,
  cardId?}] }` ("Can't apply yet": the server refuses however the client
  behaves) or `{ ..., reason: 'changed' }`.
- `POST /changes/cards/:id/remove-dependents` `{ generation? }` ("Remove those
  too"): `:id` is a card flagged `depends_on_removed`; it and every card that
  needs the same removed change go, then any the rebuild newly flags. "Put it
  back" is `POST .../restore` of the flag's `cause`.
- `POST /changes/discard`, `POST /changes/restore` ("Put them back"),
  `GET /changes/preview` -> `{ changes, preview }` (SQL, methods, diff).
- `POST /changes/undo` `{ batchId, expect: lastApplied.undoDigest }`: takes an
  applied batch back; records added since Apply stay; 409 while changes wait.
- Structural builder calls answer `{ status: 'change_waiting', waiting: true,
  cardId, count, ...the engine result }`. History's undo and clean up are the
  owner's (409 "Apply or discard your N waiting changes first" while changes
  wait).
- SSE (`/api/events`): `{ type: 'changes', status: 'changed'|'applied'|
  'discarded'|'undone', batchId, count, generation }` (the older `draft` event
  is still emitted for the import workflow).

### Changes waiting UI (#5204)

- The layout loads `GET /api/shell/changes` once (`data.changes`, depends key
  `smrt:changes`, refreshed by the SSE `changes` event); the header pill,
  `/changes` and History read that one count. The pill (`ChangesPill`) sits in
  the header's end slot next to the Assistant button, links to `/changes`, reads
  "N changes waiting" (below 480px "N waiting"), and is absent when nothing
  waits. An applied event clears the matching pill while the layout refreshes.
  It shows a spinner while checking and "needs a look" when blocked.
- `/changes`: one card per active change in workbook order, with Remove (x),
  Quick edit (name, choice options; no default) and, on the right, what will
  change, Apply and Discard all. Apply sends the reviewed `digest` as `expect`;
  a 409 refreshes the state and asks the owner to review again. A successful
  Apply refreshes Home before showing "Applied. Your app is live". Discard is
  instant with "Put them back". Removed cards list with Put back.
- `ChangeCard` shows Comment (`oncomment`, editable cards only) and a `more`
  snippet that `ChangeCardExtras` fills: the comment thread ("Changing this…"
  while the assistant works), the comment box, and the assistant's review
  questions with click-to-answer choices (plain text only). Blockers arrive in
  `state.blockers` (`cardId` marks the card).
- History: one entry per applied batch ("Applied N changes"); only the newest,
  not yet undone one has Undo (`POST /changes/undo` with `undoDigest`). While
  changes wait every Undo is disabled with "Apply or discard your N waiting
  changes first."
- The Apply button uses a button-only shade (`--smrt-app-shell-action`, #c2470a
  in light, 5:1 with white); the global primary token is unchanged.

An open draft from before changes waiting is adopted as opaque cards: no
commands, not removable or editable one by one. A workbook import (#5207) is
cards by table under one group on `/changes` (collapsed, with a count); each
table card can be removed or its name/choices edited (a rebuild replays the
loads, so it says "Rebuilding your changes"), and the import page's Apply is
the same digest-pinned `POST /api/shell/changes/apply`. A template with records
(`importTemplate`) is one card that carries them. The assistant
gets no undo, apply or draft tool; its turn input says changes are collected.

### The assistant and changes waiting (#5206)

- **Reply block.** A turn that made changes ends in a `changes_block` event
  (stored as an empty assistant message with `block: 'changes'`, never shown to
  the model). The dock draws it from the layout's live `changes` state: "N
  changes waiting", the first few changes, "N questions" while any is open, and
  Review (link to `/changes`) / Apply. Review leads while a question is open or
  Apply is not ready; Apply leads once nothing is open. Only the newest block in
  a thread is live; nothing shows once nothing waits. Apply is the owner's own
  click on the same `POST /changes/apply` (digest-pinned).
- **Apply now.** `applyNowEligible` (`lib/server/apply-now.ts`, pure): exactly
  one active card, made by the assistant, only `defineModel`/`addField`/
  `defineReport`, and the exact check found no record updated, merged or set
  aside. `ChangesState.applyNow` carries it (the main button reads "Apply now").
  `POST /changes/apply` with `source: 'chat'` makes the server recompute it
  from the batch and its fresh check and ignore the client: otherwise 409
  `reason: 'review_first'`. It runs the exact checks only; the assistant review
  is never part of Apply.
- **Comment to revise.** `POST /changes/cards/:id/comment {text}` runs an
  assistant turn scoped to that one card (the same engines as chat; its own
  per-card thread, never the dock's latest) and answers the new state once it
  ends; the thread is `card.comments`. The turn is offered `change_revise
  (cardId, command)` and read tools only: no structural builder tool and no
  record writes. `change_revise` replaces that card's commands in an open batch
  (revision +1, rebuilt, re-checked; if it does not fit, the card is put back
  and the engine's reason returned), only for the card the turn was scoped to,
  and it never applies. Scoped by a per-owner slot (`withRevision`) so the CLI
  engines' separate `/mcp` requests see it. 409 while another assistant turn
  runs; 503 without a connected assistant.
- **Review questions.** After the exact checks pass (`setAfterChecks`, installed
  at startup by `hooks.server.ts` through `installChangeReview`), one tool-free
  model call (`change-review.ts`) reads the changes, the overwrite counts and a
  few sample records as untrusted `<data>`, and may return `{questions:
  [{cardId, text, choices: [{label, command?}]}]}`. Output is parsed strictly
  and capped (6 questions, 2 per card, 4 choices, 300/60 characters); each
  choice command must be a known structural, non-History command that the
  working copy's `plan` accepts, else the choice is dropped. Results are
  discarded when the batch generation moved on; the review is skipped (exact
  checks unaffected) when no assistant is connected; it runs on the owner's API
  or ChatGPT engine as one tracked call, and on the local agent CLI engines
  (`claude-code`, `codex`) as one parentless tool-free tracked turn through the
  same no-tools MCP scope workbook planning uses (`createToollessCliDriver`),
  billed like other assistant use on whatever engine is connected. Stored in
  `ChangeCard.questions` (commands stay server-side); the comment thread has
  its own `ChangeCard.comments` column (v0.62.14 kept comments inside
  `questions`; those rows are still read and move on the next write). Answered
  questions are kept so they are not asked again. `POST
  /changes/questions/:id/answer {choice, generation?}` takes only a choice
  INDEX: a choice with a command becomes a NEW card (source `api`, so never
  Apply now), one without just closes the question. Questions never block
  Apply, are not in the digest, and nothing here applies, approves or undoes
  (`invariants.test.ts`).

## Needs your attention

`/attention` is the owner's queue of what is waiting for them, with a count in
the header link and the user menu (`@happyvertical/smrt-attention`). Sources are
what the shell already holds: approvals waiting for a decision (`/approvals`)
and changes waiting to apply (`/changes`). `GET /api/shell/attention` returns
`{ items, count }` for the verified owner only. The tenant and recipient come
from the owner session, never from a request field; each source re-checks the
owner in its tenant and compares the scope before returning a row, and a failing
source fails the whole read (the page and menu say it is unavailable, they
never show an empty queue or a guessed count). Staff and signed-out visitors
have no queue. Implementation: `src/lib/server/attention.ts`.

## Help and `manual_search`

A product ships its own Help as Markdown chapters (`@happyvertical/smrt-manual`).
`SMRT_APP_SHELL_MANUAL_DIR` names a directory of `.md` files (smrt-desktop sets
it from `manual` in `smrt-desktop.json`). One file is a chapter: the id is the
file name without `.md` and without a leading `01-` ordering prefix, the title
is its first `# ` heading, and files list in name order (at most 64, 256 KiB
each, regular files only). With chapters the shell has a Help entry in the user
menu, `/help/<chapter>` pages (owner only) and registers the assistant's
`manual_search` tool and its instruction; the tool checks the owner again on
every call. Search the full manual by keyword without an AI model. A product
with no bundled chapters has no full manual, Help menu item or manual tool.

Home, record lists, record details, new-record forms and reports offer page
Help through the **?** button, F1 or Cmd/Ctrl+?. The panel leaves the page
available and returns focus when closed. Its generated chapter uses the current
published definition and the caller's permissions. It can show visible fields,
links to available tasks and a report's source. Owners can also see report
grouping and measures and follow links into the full manual. Page Help reads
definition metadata only. It never reads records, pending changes, field
choices, formulas, report filter values or imported cell contents.

The in-app assistant can request one current chapter using
`manual_search({ context: { view: 'list', name: 'Sale' } })`. The raw chapter is
available in that turn alone. The CLI and ordinary MCP scopes use the bundled
manual's keyword mode. See [product surfaces](agents/product-surfaces.md).

## Product theme and the owner's look

A product sets its default preset with `SMRT_APP_SHELL_THEME` (`smrt`,
`material`, `studio`, `glass`, `native` or `happyvertical`). It can also set
`SMRT_APP_SHELL_THEME_PALETTE`, `SMRT_APP_SHELL_THEME_SCHEME` and
`SMRT_APP_SHELL_THEME_DENSITY` (`comfortable` or `compact`). Desktop
bundles derive these variables from `theme` in `smrt-desktop.json`. Unset
values default to the smrt preset, the preset's colours and the computer's
colour scheme, with Comfortable density. The layout resolves the owner's saved choice on the server
and applies it in an inline script before first paint.

The first welcome step ("Choose a look") and Settings > Appearance show the
same four groups in order. Theme chooses a preset, Colour chooses a palette,
Density offers Comfortable or Compact, and Mode offers Light, Dark, or Match
my computer. Default
clears the palette pick and restores the product or preset colours, including
Native’s system accent when there is no product tint. The choice applies to the whole page and is saved per owner through
`GET`/`PUT /api/shell/appearance` or the matching MCP tools
`app_getappearance` and `app_setappearance`. Both update surfaces accept a
partial object with `theme`, `colorScheme`, `palette` and `density` fields.
A bearer token needs `assistant.customize` and current ownership to use either
tool. On the next open, including a desktop
relaunch on a different port, the owner preference takes priority over the
product default and the browser cache, even if browser storage is unavailable.
The browser cache can supply density for older preferences with no saved density.
Appearance saves are sent one at a time so the latest change survives reopening.

### Ask Help on desktop

Ask Help is an explicit action in the existing Help pages in the local
profile. Trusted product startup code chooses one on-device provider before
starting or embedding the server:

```ts
import { installLocalHelpProvider } from '@happyvertical/smrt-app-shell/local-help';

installLocalHelpProvider(provider);
await import('@happyvertical/smrt-app-shell/start');
```

The provider implements `LocalTextProvider` from
`@happyvertical/smrt-desktop/local-inference`. Its status must report the
selected target ready. To offer a choice, call
`installLocalHelpProviders([defaultProvider, otherProvider])` from the same
startup entry. The first provider is the default. For a target pending
physical qualification, pass `{ blockedTargets: { [targetId]: 'qualification-required' } }`
as the second argument. That target is visible and unavailable until the
trusted host changes its registration.

The shell accepts a single-line question of up to 512
characters, retrieves at most three matching passages using the product
manual’s lexical index, then makes one cancellable text completion with a
30-second deadline for system providers or a four-minute deadline for managed providers that may need a cold start. The provider receives the question and bounded excerpts
from the manual, and no app data or assistant context. The answer displays
verbatim excerpts selected by passage number, with links built
from the manual's own chapters and section anchors. The shell stores no
questions or answers and makes no cloud inference calls for this operation.

UI and API use the same owner-checked `POST /api/shell/help/ask` with a JSON
body of `{ "question": "..." }` and the existing same-origin protection.
An optional `targetId` selects one registered provider for this question.
Missing `targetId` selects the configured default. The owner endpoint
`GET /api/shell/help/targets` lists the installed choices and any qualification
blocks without probing or starting a provider. On Ask, the shell checks the
selected provider's live readiness and returns a fallback state if that
provider cannot answer. The ordinary owner MCP endpoint exposes the same
read-only `ask_help` and `local_help_targets` tools.
Results report `answer` with `excerpts`, `no-coverage`, `unavailable`
with a suggested `action`, `incomplete`, `failed`, `cancelled` or
`timeout`. A missing provider, insufficient coverage or a generation
failure leaves the chapters browsable. The general assistant retains
`manual_search` for browsing the manual.

## Package actions

A product can offer smrt packages (stock, products, sales) to its apps. Set
`SMRT_APP_SHELL_PACKAGES` to their names, comma separated, and
`SMRT_APP_SHELL_PACKAGES_FROM` to where they are installed when that is not
beside the shell (an absolute path or `file:` URL), or pass
`configureShell({ packages, packagesFrom })`. Once an app has one of their
recipes on, its lists appear in the menu like any other list, and **Actions**
lists what the package lets a person do ("Receive stock"), each as a form made
from what the package declares. The same operations are
`GET /api/shell/package-operations` and
`POST /api/shell/package-operations/<recipe>/<operation>` (body: the
operation's input; 200 `{ status: 'done', result }`, or 202 with a pending
approval for one that cannot be undone) and tools for the assistant under the
package's own tool names. All three are the owner's. See
[product surfaces](agents/product-surfaces.md).

## Starters

A product can hand the shell a starter: a template that turns package recipes
on. Put a `*.template.json` file in `SMRT_APP_SHELL_TEMPLATES_DIR`:

```json
{
  "id": "stock",
  "name": "Stock",
  "description": "Products, stock on hand and what moved.",
  "icon": "box",
  "template": {
    "format": 1,
    "definition": {
      "format": 1,
      "name": "Stock",
      "recipes": ["products.simple", "inventory.stock"],
      "models": {}
    }
  }
}
```

The packages are the ones named in `SMRT_APP_SHELL_PACKAGES`. A starter whose
package is not offered is left out of the picker. Picking it on Welcome or the
Templates page adds one change; applying it turns the recipes on in the order
they build on each other, and History can undo it.

## Documents

A product can let the owner keep PDF documents in the app. Set
`SMRT_APP_SHELL_DOCUMENTS=1`, or pass `configureShell({ documents: true })`.
It is off by default and works in the local profile only: files are kept in
the profile folder (`<data>/assets`), and the hosted app has no such folder.
With it on, the menu has **Documents**: the owner adds a PDF (up to 50 MB),
its text is read on this computer by `@happyvertical/smrt-ingestion`, and the
document waits under "Needs your attention" until the owner closes it. No AI
reads a document until the owner allows it on that document's page; every
assistant is treated as online. The routes are under
`/api/shell/documents` and are for the owner's own browser session: a key, an
agent session and a paired phone are refused. The assistant's two tools,
`documents_find` and `documents_read`, reach only documents the owner
allowed. See [product surfaces](agents/product-surfaces.md).


## Product accent

A product can set `SMRT_APP_SHELL_ACCENT` (`#rgb`/`#rrggbb`) and an optional
`SMRT_APP_SHELL_ACCENT_DARK`. Desktop bundles set these from `accent` and
`accentDark`. The accent applies to primary buttons, links, focus rings, the
selected nav item and the attention count until the owner picks a palette.
With no product accent, these controls use the active theme. The layout adds
CSS for the primary colour (buttons, links, focus rings, the attention count) and the selected navigation item's faint fill, for light and dark modes; every other container token (chat bubbles, chips, pills, labels) is pinned to the neutral palette. A colour that cannot
reach WCAG AA text contrast (4.5:1) on the shell's surfaces in its mode is not
used: light mode then keeps the shell default, dark mode uses a lighter shade of
the same hue. Implementation: `src/lib/ui/accent.ts`.

## Draft then publish (engine API)

The engine can run a second host, a draft, over a copy of the live data and
later replay the draft's changes onto live. Rules and failure behaviour are in
[agents/engine.md](agents/engine.md); the API on `AppHost` (exported from
`@happyvertical/smrt-app-shell/engine`):

```ts
const live = await AppHost.open(dir, { store });
// `owner`: enginePrincipal({ kind: 'user', tenantId: live.tenantId, userId,
//   permissions: [OWNER_SLUG, ...appPermissionSlugs(live.def)] }); execute/forkDraft/publishDraft/restoreSnapshot refuse anyone else
const draft = await live.forkDraft(owner, draftDir, { store: emptyDraftStore }); // autoApprove on
live.setFrozen(true); // live keeps serving records; structural commands are refused
// ...build in `draft` (draft.execute(owner, ...) / draft.create ...)...
const preview = await live.previewPublish(draft); // diff, archives, all method code, digest
await live.publishDraft(owner, draft, {
  author, approved: true, expect: preview.digest, draftName: 'Spring cleanup',
}); // N ordinary live versions; any failure leaves live's app.db untouched
live.setFrozen(false);
await draft.discard(); // closes it and deletes only the directory fork made
await live.execute(owner, { type: 'undoTo', version: base, from: live.version }, { author });
```

`AppHost.open(dir, { store, autoApprove: true })` only works on a directory the
engine marked as a draft. A host start reconciles an interrupted publish
(`host.recovery`). A `VersionStore` may implement the optional atomic
`commit(records, current)`.

## First-run schema

`prepareShellSchema(db)` (`src/lib/server/schema.ts`) creates the tables of every
registered shell model (and the smrt-users, tenancy and profiles tables the
runtime needs) when missing, so an empty data directory boots without
`DB_SCHEMA_MISSING`. It is passed to app-runtime's existing `prepareDatabase`
option. Dependency: the first-run schema hook of smrt#4835 is pending; the
shell will switch to it in `smrt.ts` when it lands.

## Migrating the hosted schema (embedding service)

A service that embeds the hosted shell and is built with `tsc` has no project manifest for `smrt db:migrate`, which also cannot see the shell's transitive packages. Run the shell's own command as a pre-release job, as the admin/owner login on a direct connection:

```sh
SMRT_RUNTIME_PROFILE=cloud DATABASE_URL=postgres://<admin login>@<host>/<db> \
  npx smrt-app-shell migrate-schema
```

It migrates every package the shell uses (users, tenancy, profiles, features, subscriptions, secrets, preferences, prompts, inference, jobs, the shell's own tables and the framework's system tables) with smrt's one migration engine, records this build's schema stamp so the server's startup check passes, and exits 0 (migrated or already current), 1 (refused or failed) or 2 (usage). It is idempotent, needs production dependencies only, writes no files and never prints the connection string. It grants no table rights; see [deploy](agents/deploy.md) "Migrating the hosted schema" for the role requirements.

## Develop

```
pnpm --filter @happyvertical/smrt-app-shell test
pnpm --filter @happyvertical/smrt-app-shell build
pnpm --filter @happyvertical/smrt-app-shell typecheck
```

See [AGENTS.md](AGENTS.md) for the invariants and [agents/engine.md](agents/engine.md) for the engine.

### Draft UI (removed)

The Live/Draft bar and `/draft/review` are gone (#5178): owners see changes waiting instead (see [Changes waiting](#changes-waiting-the-shell); the UI is described under "Changes waiting UI" above). `agents/draft-ui.md` describes the retired bar.

### Engine calculated fields

Definitions remain format 1. `addField.definition.calculated` and
`setCalculation { model, field, calculated }` use core's `GeneratedExpression`
(the SQL SDK's operand nodes). Pass `null` to clear a calculation. Generated
values are database-owned and read-only on all write surfaces. Plan validates
same-model visible inputs and result types. Renames rewrite expressions; hide,
remove and type changes refuse dependents. Changes and undo run transactionally;
undo restores the prior expression. A writable-to-calculated change archives
originals and requires approval. Clearing an expression starts an empty writable
column. See [engine contracts](agents/engine.md).

Calculated fields are read-only in record forms, with their formula in field
labels. New forms show no guessed value; saved records show the engine's value.
Save payloads omit calculated fields. Model pages list every field and its
formula, and table headers sort the loaded records, including calculated values.
Publish review uses the same display-only formula renderer.

The assistant uses reports for aggregate answers, calculated fields for values
from the same record, and asks before saving a one-time answer. Run results use
the same shared report component in chat. Reopened threads keep the summary and
saved-report link; results run again on the report page.

A deterministic QA import body is [agents/reports-ui-seed.json](agents/reports-ui-seed.json).
It needs an empty app and can be posted by the signed-in owner to
`/api/apps/importTemplate?target=live`. It seeds customer links, dates, choices,
money and calculated totals, bar/line/table reports, empty and capped results.

### Engine reports

`AppDefinition.reports[name] = { label?, description?, spec }` stores a
smrt-reports `RuntimeReportSpec`. `source` is an app model name. Commands are
`defineReport { name, definition }`, `renameReport { from, to }`, and
`removeReport { name }`. Reports participate in history, undo, and draft publish.
`AppHost.runReport(nameOrSpec, { maxRows?, timeoutMs? })` runs a live aggregate;
it works on frozen and draft hosts. Only visible app fields are nameable.
No SQL is accepted. Bounds are 1–1000 rows and 1–10000 ms (defaults 1000/5000).
Reference dimensions retain ids and add labels in each column's `labelColumn`;
columns also carry `format`, `choices`, and `reference` hints where applicable.
The server catalog exposes `app_setcalculation`, `app_definereport`,
`app_renamereport`, `app_removereport`, `app_runreport` through the owner policy.

### Engine bulk load

`loadRecords { model, rows, mode: 'insert' | 'upsert', key?: string[],
references?: { [field]: { model, by } } }` loads at most 10,000 rows / 8 MiB.
Plan returns counts and up to 100 row problems (zero-based row, field, reason).
Any rejected row aborts execute. Key upsert counts insert/update/unchanged;
updates require live approval. Reference lookups are batched per target model.
Values use single-record coercion; calculated input is refused. Loads are
versioned, atomic, snapshotted, undone from exact originals, and replayed when
publishing a draft. Catalog tool: `app_loadrecords`.

### Engine extraction

`extractModel { model, field, into, titleField?, normalize? }` turns a writable
text/choice field into a reference. Distinct nonempty values create target rows
or match an existing target's title field. Exact matching is default;
`normalize: true` trims and compares without case. Plan counts folded values.
The new model uses `titleField` or `name`; existing models use their title field
or first visible text. Undo restores exact text and removes created targets only
when no surviving app reference points to them. Catalog: `app_extractmodel`.

### Engine merge

`mergeRecords { model, keep, merge: ids[], fields?: { [field]: 'keep' | id } }`
repoints all app references to `keep`, archives and removes merged rows, and
optionally selects surviving field values from one of those records. Always
requires live approval. Plan lists reference counts per model. Undo restores
exact rows and references, refusing reused deleted ids. Bounds: 1–1000 merged
ids. Draft publish recomputes against current live references. Catalog:
`app_mergerecords`. Calculated fields cannot be selected as writable values.

## Import a workbook

Choose **Import workbook** in the user menu or **Import a workbook** on an empty
Home, or **From a spreadsheet** on Welcome. Drop an `.xlsx` file (up to 25 MB),
or use the file picker. Connect your chosen assistant engine in Settings and
keep AI usage persistence enabled first.
The provisional 250,000-cell ceiling can be changed in **Settings → Import**
(1,000 to 2,000,000 cells). Larger or complex workbooks should be split up.

Planning uses the engine chosen in **Settings → Assistant**: API key, Sign in
with ChatGPT, Claude Code or Codex. It runs as a private child turn with no app
tools; reported usage counts toward the import budget, and calls without usage
are recorded as uncosted. The model returns a plan; only the workflow's checked
load can change the draft.

The background workflow for new uploads first designs an app from bounded
workbook evidence. A separate mapping stage binds the accepted design to
workbook regions and columns. The workflow checks the mapping, loads a fresh
draft, and proves row counts, source-column sums, and calculated fields against
cached workbook values. Review shows what the assistant observed, what it
inferred, the proposed tasks, and open questions. The progress display shows
elapsed time during design and mapping. Stop saves resumable work, Cancel ends
it, and interrupted work resumes on startup. A budget stop offers a bounded
Resume.
An engine failure names the engine and links to Assistant settings. **Try again**
reuses the private upload with a new workflow run, including after a restart.
A refused plan explains where the assistant stumbled and offers the same saved-file
retry, without sending you to settings. Workbook problems show their findings
instead. Cancel/discard removes the file.

The same page shows each table's rows read/skipped/loaded, typed fields and
source columns, links, choices, calculations, reports, findings with sheet/cell
examples and totals proof. **Formulas not translated** lists source formulas
kept as saved values; those fields do not recalculate. Use **Ask for a revision**
to give the assistant feedback and rebuild the staged app from the saved
workbook. Any previous approval is stale once a revision is accepted. Review the
new app and its proof before applying. Only the owner's Apply can change live
data. When a new import cannot produce a supported design or mapping, you can
clarify what you need using the saved workbook. Review lists the coordinates of
isolated worksheet headings that sit outside the data tables. **Discard import**
removes the draft and stored workbook. Failed proof also removes its draft.
When a proposal groups historical receipts, **Keep historical rows separate**
rebuilds it with each source row on its own. Review and apply the new proposal
when the checks succeed.
When **Tasks you can add** appears, you can choose a task supported by the
current proposal's workbook data. This rebuilds the proposal for review before
you separately apply it.
Models keep readable names such as `Customers` and `Orders`; plan fields become
camelCase (`orderNo`, `unitPrice`, `qty`). Name collisions use numeric suffixes,
with the resolved names retained in `plan.engineNames`. Hidden `workbookRow` and
`workbookLookup` fields support proof and links. Calculations use field labels in
review and History. Year and identifier checks remain in the proof without being
presented as useful totals.
Only one import may run, and none starts while other changes wait (apply or
discard them first). Importing into existing tables, mapping management,
re-import and export are not included.

For a supported local workbook that links historical sales rows to product
stock by a stable key, a new proposal can include Inventory, Sales and Sale
items. Each historical source line becomes a protected sale with one item by
default. The app groups items under one sale when the workbook supplies reliable
receipt identifiers and consistent header values. Review shows the proposed
history and opening balances before Apply. Apply retains the source evidence
and a private, versioned copy of the reviewed mapping. Imported sales leave
the workbook's on-hand values as supplied.

Open **Sales → New** to add several items and **Post sale** together, or select **Add items later** to save the sale and enter items from
its related list. Posting writes the sale total and deducts stock in one
operation. When posting from the new-sale form, it also creates the sale and
its line items together. If an item would
take stock below zero, the sale is refused and you can edit it. If the result
could not be confirmed, try again in the same form to check and finish that same
sale. Posted sales and their line items are read-only. Sales details show the
product on each item. The Sales revenue report includes imported and newly
posted sales once each. Existing saved apps and imports keep their prior
layout. Workbooks without the required sales and stock evidence use the
standard table-based import.

The API accepts a raw binary workbook at `POST /api/shell/import`, returning
`202 { id: <workflow run id> }`. `GET` returns `{ import: <current state> | null }`;
The state includes a machine-readable `reason` (`engine`, `plan`, `workbook`, `budget`,
`paused`, `app`, or null) and timestamped `progress` stages.
`POST /api/shell/import/stop|resume|retry|cancel|discard` controls it. All are owner-only;
`POST /api/shell/import/revise` accepts `{ id, revision, note }` for the current
reviewed proposal or a recoverable failed revision. `id` and `revision` come
from the state returned by `GET`. Writes check the same origin. The adapter-node build's entry wrapper defaults
`BODY_SIZE_LIMIT` to 25 MiB before loading its handler (also for desktop starts).
Operators may supply a lower ceiling. No listening service is added.
See [import invariants](agents/imports.md) for ownership, recovery and validation.

Interface defaults ship in the server-safe `/i18n/catalog` export, including lazy
shell routes. Page loads choose enabled URL `lang`, then `smrt-locale` cookie,
then weighted browser preferences, then English. English and Spanish are enabled.
Each request builds its own snapshot; data navigation updates the mounted context
and document language/direction. Date display uses an explicit UTC default;
format helpers accept a caller-supplied locale and time zone. Domain labels,
record values, method code and canonical persisted command grammar stay literal.
Approval/undo status messages translate only their fixed interface fragments;
returned human summaries remain literal. Assistant counts use canonical finite
nouns, and batch-undo confirmation uses one complete plural-aware sentence.

Assistant engine summaries carry explicit parser provenance in presentation helpers;
unrecognized summaries stay literal, including text resembling fallback messages.
Import finding nulls use a localized blank sentinel; supplied values and omitted
undefined values retain their original meaning.

### Native SSR browser regression

After the normal package build, run this opt-in scenario from the repository
root (Chrome/Chromium is required; it is not added to ordinary Vitest runs):

```sh
CHROME_PATH=/path/to/chrome hv-heavy -- node --test packages/app-shell/tests/native-ssr-hydration.browser.mjs
```

It starts the built native server with its normal local SQLite runtime and
loopback owner bootstrap, then seeds a record through the public MCP/record
surfaces. EN/ES root attributes, literal marker values in server-rendered cells
and serialized hydration data, and post-hydration cells are checked independently.
Arabic requests currently fall back to EN; this is not a native RTL-locale test.
Set `SMRT_NATIVE_SSR_EVIDENCE_DIR` to a private directory to retain table-only
screenshots, credential-free SSR/hydration excerpts, and source/asset hashes.

### Read-only transaction views

Ask the App Shell assistant to configure a transaction view and provide the
exact header and line fields. An authenticated owner can also submit those
fields to `app_definetransaction` through the shell's `/mcp` endpoint. For
example, a purchase order binding can name these fields:

```json
{
  "definition": {
    "kind": "purchase-order",
    "model": "Purchase",
    "header": {
      "reference": "orderNumber",
      "date": "orderedOn",
      "organization": "buyerName",
      "counterparty": "supplierName",
      "total": "agreedTotal"
    },
    "lines": {
      "model": "PurchaseLine",
      "parentField": "purchase",
      "subject": "description",
      "quantity": "quantity",
      "unitPrice": "unitPrice"
    }
  }
}
```

Open **Changes waiting**, review the binding card, and select **Apply**. Supported kinds are `sale`,
`order`, `invoice`, and `purchase-order`. The line model must have a visible
reference back to the header, and all bound money fields must declare the same
currency and decimal scale. Existing definitions without a binding open in
the standard record view. Bound records retain their editable fields under
**Record fields**. The transaction view links to the filtered line list and
offers a parent-prefilled Add action when the signed-in person can create lines.

To restore the standard record view or change a field that the binding uses,
ask the assistant to remove the transaction view for that header model, or call
`app_removetransaction` with `{ "model": "Purchase" }` through the owner MCP
endpoint. Review the card in **Changes waiting** and select **Apply**. Removing
the view leaves the header and line records in place.

**Print preview** reads the live header and exact matching lines using the
caller's existing grants. Use the A4 or Letter control, then print or save a
PDF through the browser. Preview reports incomplete documents, preserves
stored totals, and shows absent adjustments as unrecorded. A missing line
amount can be shown when quantity times price is exactly representable in
stored minor units. Viewing or printing leaves the records untouched.
