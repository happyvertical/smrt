# Work Item sources, retries, and Attention

Construct service callers from authenticated server credentials or a verified
Attention grant. The source's tenant always comes from that caller. An
external identity consists of the tenant, the local connection identifier, the
source record type, and the source's opaque identifier. These coordinates are
case-sensitive. The service sends only those coordinates to `resolveSource`.
See `WorkItemExternalSourceOptions` for the connector and native-item permission
checks.

`resolveSource` authorizes the requested operation against the configured
connection and retrieves a trustworthy snapshot. Treat a missing grant or
record as `null`. The connector supplies its own direct HTTPS link and, for
locally owned records, a positive, monotonically increasing source revision.
The same revision must always describe the same content. Missing body text is
equivalent to an empty body. Hosts should configure trusted destination origins
on the connection. A remote owner yields a direct link when the origin has no
local Work Item binding. If a native item is already bound, both reads and
syncs fail with `WorkItemSourceConflict` after checking the native item's
permissions. A source tombstone with a retained Work Item UUID still blocks
handoff. A remote link provides no revision or authority to change native
workflow, release claims, or remove the original record from Attention.
Restore the connector's local-owner declaration if the deployment still owns
the work. For a planned transfer, use the host's native workflow and claim
commands to retire local work and handle its history through the host's
ownership migration before the target advertises a remote owner. Keep the
existing binding and conflict visible until the host has reconciled it.

`WorkItemExternalSourceService.sync` persists the first authorized local
snapshot and uses that same Work Item UUID for later revisions. A deletion
records an origin tombstone even if the first delivery is a deletion. An older
snapshot cannot revive it. A newer active revision resolves to the same UUID
if one was allocated before deletion. A source tombstone describes upstream
provenance. Native workflow, assignments, and lifecycle remain under their
own commands. The service appends an event for each applied revision that has
a local Work Item. The service calls the resolver before opening its database
transaction.

`WorkItemCreateService.create` accepts an authenticated caller and a stable
request key for a native create. Use the same key when retrying after a lost
response. `sync` uses the same contract for retrying a source operation. A
receipt scopes keys to the tenant, caller, and operation. Native creates replay
the original UUID. A sync replay returns the current authorized origin without
applying new upstream state. Supply a fresh key to apply a new source revision.
Reusing a key with different normalized input throws `WorkItemRequestConflict`.
Callers that supply their own transaction own its final commit or rollback.

`WorkItemClaimableService.list` applies the host read policy and the native
claim service's eligibility predicate. Use `projectId: null` to list work
outside a project. Omit `projectId` to include both. `minimumPriority` and
`dueBy` add inclusive filters. Priority sorts highest first, then the earliest
due date, undated items at the end of their priority, then UUID. The list is a
read view. The claim command makes the final decision with current state and
permissions.

Register `createWorkItemAttentionSource` with the host's existing Durable
Attention producer. The source uses the verified tenant and subject, the
host's Attention authorization, and the same claimable view. Its project
resolver must return matching native tenant and project coordinates. It can
also provide the native project's previously verified external project
reference for grouping. The producer generates its normal same-origin action URL. Host action handlers
must recheck native record access, including any projectless item.

Apply the published projects manifest with `smrt db:migrate` before deploying
callers. It creates `work_item_requests` alongside the other Work Item tables.
