# Work items and claim queues

A work item has a canonical UUID and an owning tenant. It can belong to a
project or stand alone. The legacy Issue API continues to resolve migrated
issues by their existing UUID and repository number. Pull requests retain their
separate forge URLs and UUIDs.

## Existing installations

Follow the [work item migration and rollback instructions](WORK_ITEMS_MIGRATION.md).
Installations crossing Phase A should apply the [ProjectBoard backfill](README.md#existing-databases)
before starting the work item backfill. The **Work** application's tenant
migration is scheduled for Phase B.

## Mount the claim surface

Create `WorkItemClaimsService` and `WorkItemClaimableService` with your database
and your host's authorization functions. Use the authenticated tenant and user ID
as the actor. The claims service resolves the current tenant profile and group
membership itself. Host permissions can narrow access further.

```ts
const surface = createWorkItemSurface({
  claims,
  claimable,
  permit: (actor, operation) => hasPermission(actor, operation.permission),
  itemHref: (id) => `/work/items/${id}`,
});
```

On the server, call `surface.rest(request, { path, actor })` with a path relative
to the API mount and an actor resolved from the host principal. Own origin and
CSRF checks in the host when the route accepts cookies.

| Operation | HTTP route | CLI verb | MCP and WebMCP tool |
| --- | --- | --- | --- |
| List claimable work | `POST /work-items/list` | `list` | `work_items_list` |
| Find by key | `POST /work-items/get` | `get` | `work_items_get` |
| Claim | `POST /work-items/claim` | `claim` | `work_items_claim` |
| Read own claim | `POST /work-items/current` | `current` | `work_items_current` |
| Renew agent lease | `POST /work-items/heartbeat` | `heartbeat` | `work_items_heartbeat` |
| Release | `POST /work-items/release` | `release` | `work_items_release` |
| Read lanes | `POST /work-items/lanes` | `lanes` | `work_items_lanes` |
| Move lane | `POST /work-items/move` | `move` | `work_items_move` |

The queue sends its displayed item version with a claim. Renewing or releasing
a claim requires the returned generation and current claim version. A human
claim has no lease TTL.

A claimed item leaves the queue, so a holder that loses a response reads its
fence back with `current`: it returns the caller's own live claim (generation,
version, `expiresAtMs` and attribution), or `null` when the caller holds none.
Another holder's claim is never revealed. A claim can also carry a
caller-owned `requestKey` (up to 256 characters). Repeating the claim with the
same key, item, expected version and lease returns the claim it acquired,
without a new version or event, while that claim is live and held by the
caller; once it has ended, the replay fails with `conflict`. Reusing a key for
different input also fails with `conflict`. Hosts grant
`projects.work-items.current` like the other operation permissions.

Register `surface.mcpTools(resolveActor)` using the host's
`toMcpWorkflowTool`, apply `surface.toolScopes()`, and configure the host MCP
write confirmation policy. A CLI can forward the parsed tool call with its
authenticated MCP client using `runWorkItemCommand` from
`@happyvertical/smrt-projects/work-items/cli`. Arguments start after the
`work-items` command, for example `claim --work-item-id <uuid> --expected-version 3`.
The CLI and registry exports are safe to use without loading server models.

### Lanes and moves

`lanes` takes `{ workItemId }` and returns `{ version, lane, moves }`: the
item's version, its current placement lane (`null` when it has none) and the
lanes its lane's `allowedTransitionLaneIds` permit, each as `{ id, name,
claimable, terminal }`. An actor who may read the item but may not list
workflows gets `moves: []`. `move` takes `{ workItemId, expectedVersion,
laneId, claimGeneration?, claimVersion? }` and returns
`{ item: { id, version, lane } }` with the item's new version. It calls
`WorkItemWorkflowService.move`, so the claim fence applies: a live-claimed item
moves only for its holder, who presents the claim's `claimGeneration` and
`claimVersion`.

Both operations need the host to pass
`workflows: new WorkItemWorkflowService(db, authorize, assertWorkItemClaimAllowsMove)`
to `createWorkItemSurface`; without it they answer `not_found`, so existing
hosts keep working. Workflow errors map to operation errors: `denied` to
`forbidden`, `missing` to `not_found`, `invalid` to `invalid`, and `stale`,
`in-use` and `capacity` to `conflict`. Hosts grant
`projects.work-items.lanes` and `projects.work-items.move` like the other
permissions. `WorkItemClaimableService.getById` supplies the read-checked item
version.

## Change a native item

`WorkItemCommandService` owns the versioned verbs on a native item. Construct it
with the database and a host `authorize({ caller, operation, workItem, db })`
callback, where `operation` is `update`, `comment`, `assign`, `close` or
`reopen`, and call it under the authenticated tenant with a `WorkItemCaller`.

| Verb | Input beyond `workItemId` | Event |
| --- | --- | --- |
| `update` | `expectedVersion`; any of `title`, `body`, `priority`, `neededBy` (or `null`), `addLabels`, `removeLabels` | `updated`, with the changed fields (a body change is flagged, not copied) |
| `comment` | `body`; optional `expectedVersion` | `commented`, with the comment ID |
| `assign` | `expectedVersion`, `target` (person, group or `null`) | `assignment_changed`, written by `WorkItemClaimsService.assign` |
| `close`, `reopen` | `expectedVersion`; claim fence and `reason` optional | `closed` or `reopened` |

Each verb checks `expectedVersion` with `WorkItemCollection.getForMutation`,
advances the version once, calls the host authorizer on the same transaction
after the item lock, and appends one event. A stale version or missing item
fails with `WorkItemCommandError` code `conflict`, a refusal with
`WorkItemAccessDenied`, and malformed input with `TypeError`, before anything
is written. An optional `requestKey` makes a verb idempotent like `create`: a
repeat with the same input returns the first result without writing, and the
key reused for other input fails with `WorkItemRequestConflict`. A
repository-backed item fails with code `unavailable`, because its provider owns
its content. `assign` needs the caller ID to be the acting user's UUID and,
like the claims service, refuses while a claim is live; its version conflicts,
refusals and invalid targets are that service's `WorkItemClaimError`
(`conflict`, `forbidden`, `invalid_input`).

`close` and `reopen` set `state` only; they do not move the workflow lane or end
a claim. While a claim is live, only its holder can close with the current
`claimGeneration` and `claimVersion`. An ended or expired claim needs no fence,
so an agent can release and then close. To finish an item atomically, run the
steps on one transaction, constructing every service on that transaction
handle. The holder runs `WorkItemWorkflowService.move` to a terminal lane with
the fence, then `close` with the same fence, then
`WorkItemClaimsService.release` with it. The fence stays valid across those
steps because they change the item version, not the claim. An administrator
who does not hold the claim cannot present the fence, so it runs
`WorkItemClaimsService.revoke` first and then moves and closes without one.
Pass each step the version the previous one returned. The services reuse the caller's
transaction, so any failure rolls back all three when the caller propagates
the error.

The service mounts no REST, MCP or CLI routes, like the create and workflow
services. Hosts expose the verbs through their authenticated surfaces.

## Human-readable keys

Give a project a `workItemKeyPrefix` such as `WORK` (2 to 16 capitals or
digits, starting with a letter, unique within the tenant by a unique index; an empty value means none) and every item created
in it through `WorkItemCreateService` gets the next key, `WORK-1`, `WORK-2` and
so on, whether or not the item has a repository. The number is issued in the
creating transaction, so concurrent creates get distinct consecutive numbers,
a rolled-back create gives its number to the next create, and an idempotent replay
returns the original key. A project without a prefix issues no keys.

Items that belong to no project take their key from a workspace sequence. Set
the tenant's prefix with `WorkItemKeySettingsService.setPrefix(caller, 'WORK')`
(read it with `getPrefix`; `null` stops new keys, numbers already issued stay).
Each project-less create then gets `WORK-1`, `WORK-2` and so on, under the same
guarantees as a project sequence. With no workspace prefix, project-less items
have no key, as before. The settings row is `work_item_key_settings`, one per
tenant (`prefix`, `sequence`). The workspace prefix and the project prefixes of a
tenant must all differ: setting either one to a value the other uses is refused,
and the unique `(tenant_id, key)` index backstops any race. Setting a project or workspace prefix is serialized on the tenant's settings
row, so two concurrent saves cannot both take the same prefix. A host must
migrate the new `work_item_key_settings` table (the release upgrade gate creates
it for existing tenants) before saving a project with a prefix, because that
save reads the table; releases are generated from commits, so this note is the
upgrade record. An explicit key
passed by a trusted caller wins and does not consume the sequence; allocation
continues after the highest number already issued.

A host can carry over an existing key by passing `key` to `create` and giving
the service an `authorizeExplicitKey` callback. Without the callback an explicit
key is refused. Keys are unique per tenant; a duplicate fails with
`WorkItemKeyConflict`. Allocation continues after the highest number already
issued for the project and skips numbers held by carried-over keys.

`WorkItemClaimableService.getByKey` and the `get` operation resolve a key to the
item the actor may read. Queue entries include `key`, which is `null` for an
unkeyed item. Key columns are `key` and `key_number` on `work_items`, and
`work_item_key_prefix` and `work_item_key_sequence` on `projects`; all are
optional, so existing rows need no backfill.

## Optional Svelte components

```svelte
<script lang="ts">
  import {
    createWorkItemRestClient,
    WorkItemQueue,
  } from '@happyvertical/smrt-projects/svelte/work-items';

  const client = createWorkItemRestClient({ basePath: '/api' });
</script>

<WorkItemQueue {client} />
```

Pass a `projectId` to narrow the queue, or mount `WorkItemClaimButton` with an
authorized work item UUID and current version on another screen. The touch
controls have a 44px minimum target and announce claim failure. Pass `labels`
for localized copy. Serve item links on the same origin.

Mount `WorkItemLaneControl` on an item's own page with `client` (the REST client
needs `lanes` and `move`) and `workItemId`. It loads the allowed lanes and
renders nothing when there are none. By default it shows one large button,
"Move to <lane>", for the best next lane (a lane named `ready`, else the first
claimable lane, else the first nonterminal lane; never a terminal lane), and
puts the other lanes in an "Other lanes" disclosure. Set `emphasize={false}` to
list every lane equally, `fence={{ generation, version }}` to move an item the
caller has claimed, `expectedVersion` to use the page's version instead of the
one it loads, `onmoved(laneId)` to refresh the page, and `labels` (`moveTo` with
a `{lane}` placeholder, `moving`, `others`, `another`, `denied`) to localize.

A host can mount `WorkItemTools` once on a page with the same REST client. It
registers reads immediately when WebMCP is available and offers writes when
given a `confirmWrite` callback that asks the person to approve the exact
request. Use its `onchange` callback to increment the queue's `revision` prop
after a tool changes work.

## PostgreSQL rehearsal

Build each clean baseline using its own lockfile with `pnpm install
--frozen-lockfile`. Build the Projects, Sites, Users and CLI package graphs
using `pnpm exec turbo build --filter=@happyvertical/smrt-projects...
--filter=@happyvertical/smrt-sites... --filter=@happyvertical/smrt-users...
--filter=@happyvertical/smrt-cli...`. Use published `v0.78.11`
(`fb8e99f1ef939372aac6f00ef4b4d0c71e753625`) and exact Phase A
(`b8f0570eedd0a959fbb9f224b988c9557049dc1f`).
Build the same graphs in the candidate. Use only a disposable PostgreSQL test
server with a role allowed to create databases.

```sh
SMRT_PROJECTS_PRIOR_ROOT="$built_published_root" \
SMRT_PROJECTS_PHASE_A_ROOT="$built_phase_a_root" \
SMRT_TEST_POSTGRES_URL="$test_admin_url" \
  hv-heavy -- node --import ./packages/vitest/src/test-home-register.ts \
    --test scripts/built-core/work-items-release-upgrade.test.mjs

SMRT_TEST_POSTGRES_URL="$test_admin_url" \
  hv-heavy -- pnpm --filter @happyvertical/smrt-projects exec vitest run \
    work-item-native-postgres.test.ts
```

Each proof creates and removes its own uniquely named database. The upgrade
starts with populated published tables and applies Phase A. The candidate
refuses known-tenant legacy types without an explicit mapping or archive
disposition. The test also injects a backfill failure, retries, and runs the
candidate upgrade again. The Projects package runs the native claim and
workflow races through its standard `test:postgres` script. Those tests use
independent connections to check that group revocation, the last WIP slot,
and a lane deletion racing its first placement serialize correctly.
