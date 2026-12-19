# Work item assignments and claims

Hosts call `WorkItemClaimsService` with the authenticated actor's tenant and
user IDs. The host authorizer must return `true` for each verb, including
assignment, recovery, and the advisory queue check. It receives the same
executor that the service uses for a mutation. The package resolves the
current active tenant, direct membership, user, and the user's profile.
A person's profile may be global (no tenant) or belong to another workspace,
because the one active membership in the item tenant is what admits them; the
same user without that membership is refused, as is a retired or inactive user.
A person assignment also requires the profile to resolve to exactly the acting user.
A service principal still needs a profile in the item tenant. Group membership joins on the authenticated user's ID. Credential custody and
runtime scheduling live in the host. For an `acquire` or `heartbeat` that
requests a lease, the authorizer also receives `leaseMs`, already checked to be
1 ms to 24 hours, so a host can refuse a lease longer than the credential
allows. Other calls, and the advisory queue check, carry no `leaseMs`.

An assignment can target one active person profile, one same-tenant group, or
nobody. The latter permits any eligible tenant principal whose host authorizer
allows acquisition. A person can hold a durable claim without a deadline. A
tenant-bound service principal holds a lease from one millisecond to 24 hours.
Only claimable workflow lanes admit new claims. An eligible holder can renew a
live agent lease after moving into any nonterminal lane. Terminal or missing
lanes stop renewal. Moving into a terminal lane leaves the claim in effect
until release, administrative revocation, or lease expiry. Workflow moves use
the transaction-aware claim guard after taking the workflow and canonical item
locks. A live claim requires the eligible holder plus its current generation
and claim version. Agents must always present that fence on workflow moves.

An acquisition returns the generation and claim version. Heartbeat keeps the
generation and returns a fresh version. Release, heartbeat, expiry, and
recovery compare both values. An expired lease cannot be renewed or released.
An authorized actor can record expiry, and eligible acquisition can replace an
expired lease in one transaction. Administrative revocation recovers a live
claim, including a durable claim left by an inactive holder. A live claim
blocks reassignment until release or revocation. The event type distinguishes
holder release, administrative revocation, and lease expiry.

## Reading and replaying a claim

`current(actor, workItemId)` returns the actor's own live claim, or `null` when
the item has no live claim or another principal holds it. The host authorizer
sees it as the `current` operation. `acquire` takes an optional `requestKey`;
the receipt is a `WorkItemRequest` row scoped to the tenant, the acting user
and the key. A repeat with the same input returns the current row of the claim
it acquired while that claim is live and held by the actor, without advancing
the item version. `readLiveWorkItemClaim(tx, tenantId, workItemId)` gives host
code the same liveness test (active and unexpired under the executor clock).

## Composing with a caller transaction

Construct the service with a transaction handle (`{ db: tx }`) to run a claim
verb inside a larger write, as `WorkItemCreateService` and
`WorkItemWorkflowService` do. The service then reuses that transaction instead
of opening its own, so the caller owns commit and rollback and must propagate
service errors for its transaction to roll back. A host can, for example, move
an item into a terminal lane with the claim fence and release the same claim in
one transaction; a later failure rolls back both. Never construct a service on
the root database while holding a transaction: on PostgreSQL that uses a
second connection that cannot see the uncommitted rows and can wait on the
caller's own locks.

## Attribution

`acquire`, `heartbeat`, `release`, `expire` and `revoke` take an optional
`attribution` object: `runtime`, `session`, `branch`, `worktree`, `reason` and `handoff`.
Each is a non-empty string of at most 128, 256, 256, 1024, 1024 and 8192
characters. Identifiers may not contain control characters; `reason` and
`handoff` may span lines. `handoff` is conventionally JSON text. A value that is
not a string, is empty or is too long fails with `invalid_input` before anything
is written. Only the explicit `attribution` object is recorded: loose fields on the
input, such as those of a claim row passed back as a fence, are ignored. `null` counts as not
supplied.

The values are saved on the claim row and added to the `attribution` key of the
transition's `WorkItemEvent` data (omitted when none was supplied). A new
acquisition starts from its own values and clears the previous holder's. Later
transitions replace only the fields they supply, so the runtime and branch of
the acquisition survive a release that adds a `reason` and `handoff`. The claim,
heartbeat and release operations on the REST, MCP and CLI surface take the same
fields flat on the input and return the row's values as `attribution` on the receipt. Fence rules
are unchanged.

## Reading events in tenant order

Every `WorkItemEvent` is saved through the framework, so it lands in the
`_smrt_changes` feed with a per-database `seq`, its tenant and row id. A consumer
polls `getChangesSince(db, { since: cursor, tables: ['work_item_events'],
tenantId })` and reads the rows it names; the cursor never skips or repeats a
committed change. The generated `_changes` route serves the same read and
honours `authorizeChangeFeed` and `isChangeFeedEntryVisible`.

The claim service supports SQLite, PostgreSQL, and PGlite. SQLite uses its
statement-time clock. PostgreSQL and PGlite use
`clock_timestamp()`, sampled after the relevant locks and rounded down to
epoch milliseconds. The deadline is inclusive. Workers share the database
clock and do not send their own wall time. A versioned canonical item event
records every accepted change. Assignment or acquisition that also expires the
previous lease includes its expired snapshot in the same event. Rejected
operations leave the canonical version and claim history unchanged.

DuckDB cannot mount this identity-backed claims service. The upstream
`smrt-users` group membership schema requires `ON UPDATE CASCADE`, which the
SMRT DuckDB migration planner rejects. Hosts using DuckDB can supply their
own trusted claim guard to the workflow service.
