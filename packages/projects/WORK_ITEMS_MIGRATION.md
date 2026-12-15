# Consolidate issues into work items

`WorkItem` is the tenant-owned record for actionable work. It may belong to a
canonical `Project` or stand alone. Its UUID is separate from the repository
issue number, provider node ID, and external origin IDs. The `Issue` and
`IssueCollection` imports and the `issues` generated read route resolve to
the same canonical records. Run their reads and writes with the active tenant
context. Use the work item service for workflow and claim mutations.
`labels` retains the issue's existing label names and provider behavior.

Pull requests have their own table. Their UUIDs and provider IDs remain
available through `PullRequestCollection`. Comments on both records retain
their UUIDs and provider identifiers. Use the comment's `workItemId` or
`pullRequestId` for the owner. The `issueId` accessor and
`loadRelated('issueId')` resolve the legacy owner.

## Upgrade an existing database

1. Back up the database and stop the legacy issue, pull-request, and comment
   writers. Review the generated schema plan. Apply the additive schema with
   `smrt db:migrate`, leaving the legacy `issues` and `comments` tables in place.
2. Call the exported `migrateWorkItems(db)` from deployment code with the
   same database handle. The function copies known issue and pull-request
   discriminators exactly, preserving UUIDs, provider data, timestamps, and
   links. A tenant on the row, canonical project, or repository supplies
   ownership evidence. Every linked parent must supply consistent evidence.
   A comment follows a copied owner when its own tenant agrees or is unset.
3. Record the counts of copied and archived discussions and comments from
   the result. Verify representative UUIDs in both collections, along with the
   provider lookup and comment links, under authorized tenant contexts before
   starting writers.

The legacy tables are an operator-only archive. The migration leaves every
source row intact. Unknown types, invalid UUIDs, missing ownership evidence,
conflicting tenant evidence, and comments without a copied owner stay in the
archive. Investigate these records using deployment credentials and authoritative
ownership evidence. A successful run cannot be rerun with the same marker.
Repairing archived rows after success requires a separate, reviewed backfill.

The migration is transactional. A target key collision or other write failure
rolls back the copy and marker. Resolve the failure and retry with the writers
still stopped. Before canonical writers restart, rollback can restore the
previous application against the unchanged source. After canonical writes
begin, stop writers and reconcile those writes before an application rollback.
