# Procurement RFQs

Commerce owns the RFQ lifecycle through server-side commands from
`@happyvertical/smrt-commerce`. The host owns the job or purchasing scope,
authentication, supplier grants, attachment access, transport, and any
additional approval policy. Apply the consuming application's generated SMRT
migration before enabling the workflows. The generated manifest includes
`procurement_rfqs`, `procurement_rfq_revisions`,
`procurement_rfq_invitations`, and `procurement_rfq_response_revisions`. Each tenant owns its records. Revisions store
ordered line snapshots and invitations preserve the original recipient and
revocation history. References to those records, Vendors, and linked quotes
restrict deletion. The records expose no generated REST, CLI, or MCP CRUD.

## Buyer actions

After authorizing the authenticated user for the application's purchasing
scope, enter the tenant context with the user's identity and the
`PROCUREMENT_RFQ_MANAGE` permission. Resolve the tenant, user, and permission
from authenticated server state. Validate ownership of the host job and its
evidence before passing data to Commerce. Every RFQ command enforces its tenant
boundary, including reads and retries.

- `createProcurementRfq({ db, requestId, draft })` creates revision 1.
  `updateProcurementRfq({ db, rfqId, expectedRevision, requestId, draft })`
  appends a draft revision. Use `getProcurementRfq({ db, rfqId })` for the
  current state.
- `issueProcurementRfq({ db, rfqId, expectedRevision, requestId, vendorIds,
  expiresAt? })` freezes the exact draft revision and creates one invitation
  per active tenant-owned Vendor. The optional expiry is an ISO UTC timestamp
  with milliseconds. An absent expiry leaves the host's grant lifetime and
  revocation as the access controls.
- `revokeProcurementRfqInvitation({ db, invitationId, expectedRevision })`
  closes supplier reads and submissions and retains any response.
- `compareProcurementRfq({ db, rfqId })` gives buyers per-supplier and per-line
  cells. `awardProcurementRfq({ db, rfqId, expectedRevision, responseId,
  requestId, expectedResponseRevision? })` accepts exactly one eligible current response.

A draft has a shared title, ISO 4217 currency, optional shared notes, and
ordered lines with stable opaque `lineId` values, descriptions, quantities,
and exact case-sensitive units. Quantities are positive decimal strings.
Insignificant trailing zeros are normalized, so `2.00` and `2` agree. Create
and edit retries with identical normalized content and the same actor return
current state. An issue retry with the same request, actor, revision, expiry,
and recipient set returns the original invitation identities with their
current access status. Requests with changed inputs conflict and stale
revisions fail. This slice retains an issued revision for its lifetime.

### Issuing with a delivery outbox

When the buyer approves the exact draft revision and recipient list, call
issue on the executor supplied by your application's transaction.

```ts
await withTenant(
  { tenantId, userId, permissions: new Set([PROCUREMENT_RFQ_MANAGE]) },
  () => db.transaction(async (tx) => {
    const issue = await issueProcurementRfq({
      db: tx, rfqId, expectedRevision, requestId, vendorIds, expiresAt,
    });
    // Use the same executor. Persist each intent idempotently by invitation ID.
    await hostDeliveryOutbox.recordIntents(tx, issue.invitations);
    return issue;
  }),
);
```

The outer transaction commits or aborts both writes. Place its error
handler outside the transaction and reuse the same request identity after an
uncertain outcome. Deliver only after commit, using the persisted intent and
current recipient access state. Commerce performs no delivery or asset I/O.

## Supplier access and response

For an authenticated supplier account, the host resolves its buyer-side
Vendor. For a share, the host verifies the grant and its invitation, authorized
action, expiry and revocation before mapping that Vendor. In both cases the
host builds `ProcurementRfqSupplierScope` server-side with the authorized
`tenantId`, `vendorId`, `invitationId`, authenticated `subject`, and action
(`read` or `submit`). Use the same tenant and subject as the current
`withTenant` principal. Never take scope fields from the submitted form.

Call `getProcurementRfqInvitation({ db, scope })` before opening private
attachment evidence on each access request. A read scope sees only its own
current invitation, its lifecycle timestamps, response revision, and shared draft. It receives no competing responses,
private buyer evidence, delivery details, or evidence references. The host
still authorizes the specific attachment. It should serve it through that
check rather than distribute a persistent unrestricted URL. Revoked, expired,
foreign, or stale invitation access fails. A read grant cannot submit.

To explicitly acknowledge that the supplier viewed the invitation, call
`markProcurementRfqInvitationViewed({ db, scope })` with a read scope. Repeated
acknowledgments preserve the original viewed timestamp. GET never records a
view or initializes response history. Use `declineProcurementRfqInvitation({
db, scope, reason? })` with a submit scope to terminally decline while the RFQ
is issued. A reason, when supplied, is trimmed nonempty text up to 500
characters. The same actor and reason can safely retry. A declined invitation
retains any previous quote, but cannot submit, revise, or be awarded. Revocation
continues to close supplier access, including retries.

`submitProcurementRfqResponse({ db, scope, requestId, response })` requires
a submit scope and verified source evidence. Provide `evidenceRef`, exact
`ReceivedPurchaseMoneyFacts`, and quoted `lineTerms`. A money line's
`sourceKey` equals the requested `lineId`. Every priced line requires its
exact offered quantity and unit. A header-only response or a response omitting
a requested line is retained as evidence, with missing comparison cells.
The first successful response creates one genuine `SupplierQuote`. Its
received facts are sealed immediately while the Contract remains DRAFT.
Only the RFQ award command can accept its sealed quote. Commerce reserves the
`procurement-rfq-invitation:` quote reference prefix for those records. An authorized identical retry
returns the same receipt and a different initial submission conflicts.

`reviseProcurementRfqResponse({ db, scope, requestId, expectedResponseRevision,
response })` accepts a complete replacement response while the RFQ is issued,
the invitation is active and its submission window is open. It appends a new
sealed SupplierQuote and an immutable revision record. The receipt identifies
the new response by quote ID and response revision (starting at 1). Repeating
the same request, expected revision, actor and normalized content returns the
original receipt even if another revision is now current. A stale expected
revision or changed request conflicts. Use `acceptingResponse` for first
submission and `acceptingRevision` for replacement. Legacy submissions have
response revision 1; their first replacement records the original quote's
history atomically without modifying its money. The earlier initial-submit
command and its retry behavior remain available.

### Supplier appendix

A supplier may provide `response.supplementalLines` when submitting or revising
a response. This ordered appendix can contain up to 100 optional work lines.
Each line has a stable supplier-chosen `lineId`, description, positive decimal
quantity, unit, and nonnegative safe-integer `netMinor`, `taxMinor` and
`grossMinor`. Net plus tax must equal gross. These amounts use the response's
`facts.currency`. Use distinct IDs within the appendix and keep them separate
from the issued solicitation IDs.

Commerce seals the appendix in the same response revision. The supplier
invitation and the buyer's invitation views, including the invitation in each
comparison row, include `supplierAppendix` with its currency, ordered lines,
submission time, and server-authorized subject. A response without supplemental
lines omits this read field, including historical responses that predate the
appendix. A revision replaces the entire appendix. Omission and an empty array
both clear it in the new revision. An exact retry returns the original revision;
changing, removing, or reordering its appendix conflicts with the same request
identity.

Supply only requested amounts in `facts` and requested IDs in `lineTerms`. The
appendix remains separately priced supplier evidence. Its amounts stay outside
the canonical SupplierQuote money, requested-line comparison, award, and
PurchaseOrder. An explicit optional-work selection or award needs its own
contract.

Once awarded, the RFQ accepts no new responses. An existing valid invitation may still
view its own draft until access expires or is revoked.

## Comparison and award

Each line compares within the solicitation's currency, exact decimal
quantity, and case-sensitive unit. Commerce reports explicit incompatibility
reasons and never converts currencies or units. A missing line is distinct from
a comparable line with zero price. Buyer award requires a complete comparable
current response from an active supplier whose invitation has not been revoked
or declined. A superseded quote ID is no longer an eligible award. A
valid response can be awarded after the submission deadline.

Comparison also validates the current tenant tax-code/component identities on
the sealed quote. When tax configuration no longer validates, the supplier
row includes `taxValidationError` and is ineligible. A reviewed replacement
response with valid, explicitly supplied tax facts can restore eligibility
while submissions remain open. The award repeats the tax and eligibility
checks under the transaction lock. If the deadline has passed, restore valid
configuration through the tenant's supported tax configuration workflow or
issue a new solicitation.

The award command accepts the source SupplierQuote, records the same money
facts on a separate PurchaseOrder with received-money source relationship
`copy`, accepts the order, and stores the awarded line terms and source IDs,
and response revision, all in one transaction. The PO preserves exact original net, tax, gross, and
unknown tax facts, with no synthetic calculated lines. An identical award
retry returns the same IDs, response revision, and lines. A different award
conflicts. Existing callers may omit `expectedResponseRevision` because the
requested quote ID already uniquely identifies the selected response.

Buyer reads perform separate database queries (see #6220). Refresh after
concurrent issue or award operations; the mutation always validates current
state. A comparison row binds its quote and response version to the same
invitation record.

## Validation

The shared native suite uses the framework SQLite fixture and PostgreSQL
`createIsolatedTestDbFromManifest`. With an isolated PostgreSQL service
configured, run from `packages/commerce`:

```sh
node ../../scripts/run-with-ci-postgres.mjs -- pnpm exec vitest run procurement-rfq received-purchase-money
```

The suite covers scope, revocation and expiry, exact and missing line terms,
request replays, recipient lifecycle, predecessor history, tax configuration drift,
response revision concurrency, caller outbox and response rollback and injected award
rollback after PO creation. DuckDB shares the existing unsupported native
Commerce Contract foreign-key boundary.
