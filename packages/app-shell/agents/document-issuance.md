# Official document history

`src/engine/db/document-issuance.ts` owns the app database ledgers for draft
origins, recovered draft attempts, official number reservations, issued line
membership and series counters. It also installs an app-level lock table.
These tables live beside the generated app tables in the SQLite file or the
hosted app's PostgreSQL schema.
The host installs the schema in its boot lane. Generated models and workbook
mappings do not own ledger writes.

The host supplies a verified tenant and a stable logical app identity. Copies
of an app keep that logical identity across changes to their physical path or
schema. A number is unique within an app, business and document kind. The
counter belongs to that series independently of its display pattern. Raising
the start value can advance future allocations. Changing the prefix, padding
or year display leaves past numbers intact and the counter continues across
calendar years. Issue time uses the server's UTC calendar date.

An issue call takes the app lock before checking authority, reading the
current rows or reserving a number. Its comparison of current draft and
settings revisions, official reservation, immutable snapshot and line
membership take place in one transaction. Repeating the action for an already
issued record returns the stored snapshot after authorization. User-entered
draft references and ordinary workbook references remain source facts.
Assigning an official number manually requires explicit authority. A reviewed
import can reserve a number in the official series after confirming its source
and pattern. Both paths use canonical spelling and the same uniqueness
constraint as automatic issue.

The snapshot carries the parties, addresses, line identities and amounts,
currency, issue date, source reference, stated adjustments and total. The
issue transaction does not post payment, update stock or send the document.
The live record writer acquires the same lock before an affected document
write. Include the existing and proposed line parent when checking line
mutations. For bulk or structural operations, refuse writes to protected models
when they cannot be proved to preserve the issued records.

The app's own SQLite and PostgreSQL copies carry the ledger tables and their
constraints. Before publishing or restoring a replacement, the lifecycle
must keep the same issuance history under its existing app fence. Where it
cannot compare or preserve that history, it must refuse the replacement.
Blank pre-feature databases have no ledger tables. Partial ledgers are invalid.
Ordinary portable import cannot grant authority over an existing live series.

`src/engine/document-issuance.test.ts` exercises the SQLite and PGlite adapters
in the ordinary suite and two independent PostgreSQL connections in the
registered PostgreSQL lane. PGlite exercises PostgreSQL SQL semantics through
one connection. Two independent SQLite adapters can contend on their writer
lock, where the SDK invalidates the losing connection after `SQLITE_BUSY`.
A separate process retry must reopen its connection and rerun the whole
transaction. Requests on one live SQLite app host share the worker's
transaction queue.

Record lists display issued counterparties from the saved snapshot and unlinked
draft buyers from the verified origin. The data worker batches at most 500
visible header IDs and applies the header read grant. Issued names also require
the line model read grant, as on the document detail page. Linked drafts show
the authorized current Customer or Supplier name. An unresolved counterparty
cell stays empty apart from its placeholder, with the document number in the
separate Number column.

A reviewed legacy reservation keeps its original record and status. The
reservation also protects that source record from writes, deletion and
structural changes that would detach it from the series. Only a saved issue
snapshot marks a document as issued.

The app database stores a stable identity seed and copies carry it through
publish or relocation. If settings are rebuilt after undo or from an older app
copy, the one official business identity in the scoped ledger takes precedence
over the seed. Multiple official identities require reconciliation before any
further settings or allocation changes.

Generated REST and MCP writes dispatch with the document lock held on their
write transaction. Core supplies the normalized object for the guard. Drafts
remain editable after another document is issued. A line can only move if
both its old and new document remain editable. A changed draft reference
cannot claim the canonical spelling of a number reserved for the same document
kind. Unchanged historical references remain readable and editable through
their other fields when their record is otherwise writable.

A sale-to-invoice save attempt records its destination under the same app lock,
including when the attempt opens a previously saved invoice. The recovered
receipt carries the request digest and generation in the existing journal
without changing the source's draft creation order. A retry uses that receipt
subject to current source and destination read permissions. An explicit
additional draft has its own attempt. If the recovered destination was deleted,
the owner must review before saving a replacement.

On issue, a bound text or choice status records Issued in the live header, so
ordinary API reads, search and reports see it. Writable boot reconciles older
ledger-backed Draft headers in the same app and tenant. Legacy number
reservations and statuses such as Sent or Paid retain their existing values.
Only the Issue action sets the official status through record writes. Older
choice definitions support filtering Issued without adding it to record forms.

Ordinary transaction line writes resolve the stored and proposed parent under
the same lock and transaction as the write. A caller needs the action grant
for the line and read access to the exact parent. Issued and adopted number
reservations are immutable. For invoice and purchase-order parents, an
explicit non-draft status also closes ordinary line edits. Stock-backed sales
use their persisted posted total. Legacy drafts without a mapped status
continue to use the applicable ledger or posting check.

Use the parent-specific entry for a new transaction line. Delete proposals
check that a known transaction record is editable before asking for approval.
The approved write repeats the check against the current parent.
