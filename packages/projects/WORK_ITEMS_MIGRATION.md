# Consolidate issues into work items

`WorkItem` is the tenant-owned record for actionable work. It may belong to a
canonical `Project` or stand alone. Its UUID is separate from the repository
issue number, provider node ID, and external origin IDs. The `Issue` and
`IssueCollection` imports and the `issues` generated read route resolve to
the same canonical records. Run their reads and writes with the active tenant
context. Use the work item service for workflow and claim mutations.
`labels` retains the issue's existing label names and provider behavior.

Pull requests have their own table. Their UUIDs and provider IDs remain
available through `PullRequestCollection`. Update generated API calls and
links for pull requests from `/issues` to `/pullrequests`, including the
same UUID for a specific pull request. Use `POST /pullrequests` without a
legacy subtype selector to create a pull request and
`PUT /pullrequests/:id` to update one. The standalone REST handler also
accepts `PATCH`. Existing `issues.create` and
`issues.update` grants continue to govern these writes. The generated
`/issues` route serves WorkItem reads.

Comments on both records retain their UUIDs and provider identifiers. Use the
comment's `workItemId` or
`pullRequestId` for the owner. The `issueId` accessor and
`loadRelated('issueId')` resolve the legacy owner.

The package manifest registers `RepositoryDiscussion` so both concrete
classes inherit its fields and methods. The internal abstract class owns no
table and offers no generated REST, CLI, or MCP operations.

Work item events are append-only. An append with an existing key fails and
leaves the recorded event unchanged.

## Upgrade an existing database

1. Back up the database and stop the legacy issue, pull-request, and comment
   writers. Review the generated schema plan. Apply the additive schema with
   `smrt db:migrate`, leaving the legacy `issues` and `comments` tables in place.
2. Call the exported `migrateWorkItems(db)` from deployment code with the
   same database handle. The function copies known issue and pull-request
   discriminators exactly, preserving UUIDs, provider data, timestamps, and
   links. For a host that used #4931 replacement classes, supply the exact
   persisted discriminators from the deployed app's former registry, for example
   `migrateWorkItems(db, { legacyReplacements: { '@app/tracker:Issue': 'Issue', '@app/tracker:PullRequest': 'PullRequest' } })`.
   Pass this map from trusted deployment code. A tenant on the row, canonical
   project, or repository supplies
   ownership evidence. Every linked parent must supply consistent evidence.
   A comment follows a copied owner when its own tenant agrees or is unset.
3. Record the counts of copied and archived discussions and comments from
   the result. Verify representative UUIDs in both collections, along with the
   provider lookup and comment links, under authorized tenant contexts before
   starting writers.

The legacy tables are an operator-only archive. The migration leaves every
source row intact. Invalid UUIDs, missing or conflicting tenant evidence, and
comments without a copied owner stay in the archive. An unclassified
discriminator with usable tenant evidence stops the copy before the marker.
Verify the old deployment registry, then pass its exact name in
`legacyReplacements`. For a deliberately retired foreign type, explicitly
list its exact stored text in `archiveDiscriminators`, including any empty or
padded value, and retry with writers still
stopped. A successful run cannot be rerun with the same marker.
Repairing archived rows after success requires a separate, reviewed backfill.

The migration is transactional. A target key collision or other write failure
rolls back the copy and marker. Resolve the failure and retry with the writers
still stopped. Before canonical writers restart, rollback can restore the
previous application against the unchanged source. After canonical writes
begin, stop writers and reconcile those writes before an application rollback.

## Recover an interrupted forge update

A discussion command checks the stored target and revision before choosing
local or forge behavior. A pending in-memory repository edit does not change
that target. The command captures it before authorization and rechecks it
before saving provider results. Forge commands keep their database transaction open until the
local write finishes. A timeout or interruption can leave the forge updated while the
database transaction rolls back. Reload the work item and inspect the forge
before retrying. Use `sync({ force: true })` to reconcile issue state, body,
labels, assignees, and comment count. Check the provider comment by its
content and author before reposting. For a synthesis or rollback failure,
inspect the prior body and history before applying another change.

If a pull request merge was interrupted, inspect the forge for its merged
state and merge commit before retrying. Reload the pull request and run
`sync({ force: true })` to reconcile its local state. Check the forge for
draft status and existing review requests before repeating those commands.

A forge command can join its caller's transaction on native DuckDB. A failed
operation aborts that enclosing transaction, even if the caller catches the
error. After rollback, reload the discussion before attempting another update.

For interrupted issue or pull request creation, inspect the stored repository
on the forge before retrying. If an earlier command detached a mirrored issue,
restore its verified repository link and reconcile its forge state. When a
legacy-addressed comment rolls back, retry with the original legacy ID or
with an owner that the caller has explicitly resolved.

A standalone discussion has no forge to sync. Calling sync returns the same
instance without writing a local revision. Reload after a rejected provider
command so a pending edit does not survive in the caller's object.

To correct the owner of a committed legacy comment, set the explicit
`workItemId` or `pullRequestId` on its current revision. Clear the prior owner
field when switching types. The replacement must belong to the same tenant.

An omitted repository field leaves the stored association in place. A detach
takes effect for sync after its transaction commits. Reload a mirror after an
unsaved or rolled-back relationship edit before syncing it again. If you
supply a UUID when creating a discussion, a collision is an error. To update
an existing mirror, load it by ID or use the supported natural-key upsert
without supplying an ID.

A newly assigned legacy comment ID must agree with any explicit owner on the
instance. If the alias or owner changes during a pending save, retry with
the intended alias and owner.
