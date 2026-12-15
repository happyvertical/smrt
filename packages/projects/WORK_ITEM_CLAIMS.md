# Work item assignments and claims

Hosts call `WorkItemClaimsService` with the authenticated actor's tenant and
user IDs. The host authorizer must return `true` for each verb, including
assignment, recovery, and the advisory queue check. It receives the same
executor that the service uses for a mutation. The package resolves the
current active tenant, direct membership, user, and same-tenant profile.
Group membership joins on the authenticated user's ID. Credential custody and
runtime scheduling live in the host.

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
