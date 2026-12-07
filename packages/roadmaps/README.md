# @happyvertical/smrt-roadmaps

Flat, per-subject roadmaps. A roadmap is a list of items for one subject (any
record, by `metaType` and `metaId`), never a tree. Each item sits in exactly
one group, has a status, and may be blocked by other items. Everything a person
can do in a UI is also an operation an agent can call: every action is exposed
on REST, MCP and the CLI.

## Model

| Model | Purpose |
|---|---|
| `RoadmapItem` | One entry: title, summary, one group, status, sort order, evidence, optional milestone and owner sign-off flags, a free-text owner wait, an optional template key, and the last actor |
| `RoadmapGroup` | A per-subject bucket. Seeded defaults plus custom groups |
| `RoadmapBlocker` | One "blocked by" link between two items of the same subject |
| `RoadmapWorkLink` | An opaque `(externalType, externalId)` reference to a Work record |
| `RoadmapChange` | Append-only ledger: who (agent or person) changed what |

Items and groups extend `SmrtPolymorphicAssociation`, like the project
governance records, so the subject is `metaType` and `metaId`. The package does
not depend on `smrt-projects`.

Statuses: `not_started`, `in_progress`, `done`, `not_applicable`. Sort order is
an integer (`= 0` schema).

## Groups

Every subject gets the default set the first time it is written to (or by
`seedGroups`): `product`, `design`, `legal`, `financial`, `support`,
`marketing`, `operations`. A subject may add its own groups and remove empty
ones.

Decision: the default set is the owner's seven. It was aligned against Work's
product scorecard (`SCORECARD_AREAS` in happyvertical.com `packages/work`, 11
areas). Every area lands in exactly one default group, so a scorecard can be
projected onto a roadmap without new groups. The mapping is exported as
`WORK_SCORECARD_AREA_GROUPS` (plain strings, no Work dependency):

| Work area | Group |
|---|---|
| `identity_brand` | `design` |
| `accounts_handles` | `operations` |
| `website` | `marketing` |
| `marketing_assets` | `marketing` |
| `user_documentation` | `support` |
| `support` | `support` |
| `legal_trust` | `legal` |
| `commerce` | `financial` |
| `email` | `operations` |
| `quality_operations` | `operations` |
| `measurement` | `product` |

## Rules

- **Blocked by.** A requirement and a blocker are the same link. Self-links and
  cycles (direct or transitive) are refused on write, also for template links.
  Both ends must be items of the same subject (cross-roadmap links are refused).
- **Proposed.** `proposeItem` adds an item as `proposed` (propose-only
  generation). A proposed item is never `ready`, never `blocked`, never shown as
  waiting, never blocks its dependants, and is not counted as required: it is
  absent from `neededFor` requirements and counts (and so from the go/no-go),
  and the walk does not pass through it. Group counts report it as `proposed`,
  not `open`. `acceptItem` (person or agent) moves it to `not_started`; reject
  it with `removeItem`. It cannot be advanced with `setStatus`, signed off or
  completed by link reports until accepted, and `setStatus` cannot move an item
  back to `proposed`.
- **Satisfied.** A blocker is satisfied when it is `done` or `not_applicable`.
- **Derived state.** `done`, `ready`, `blocked` (with the first blocking item
  and every blocker), and `waitingOnOwner` are computed on every read from the
  items and links, never stored. Reopening a done item therefore re-blocks the
  items that depend on it. Closed items are never shown as blocked or waiting.
- **Milestones** are ordinary items that other items are required for;
  `isMilestone` is a label.
- **Waiting on the owner.** `setWaiting` records a free-text note and an owner
  for something outside the roadmap. It makes an open item `waitingOnOwner` and
  not `ready`.
- **Owner sign-off.** An item with `needsOwnerSignOff` can only be closed
  (`done` or `not_applicable`) by a person. An agent may attach evidence and
  `requestSignOff`; only a person may `confirmSignOff`, close it directly, or
  clear the flag. Reopening resets the sign-off. Enforced in `RoadmapService`
  by actor kind and covered by tests, including the side doors (direct status,
  clearing the flag, link completion, template re-apply).
- **Attribution.** Every change records the actor kind (`agent` or `person`)
  and id in `RoadmapChange`, and the item keeps the last actor.
- **Work links.** `linkWork` attaches `(externalType, externalId)` references.
  The Work side calls `reportLinkCompleted` when a record finishes. An open item
  whose links are all complete becomes `done`, even if a requirement is still
  open, because the work happened. If the item needs owner sign-off it gets a
  sign-off request instead. Reopening a link (`completed: false`) never reopens
  the item. Work items are not modelled here.
- **Templates.** `defineRoadmapTemplate` registers named groups, items and links;
  `applyTemplate` seeds them onto a subject idempotently, keyed by
  `(templateKey, templateItemKey)`. Re-applying creates only what is missing and
  never resets status, evidence or sign-off. `launch-readiness` ships as an
  example.

## Queries (flat lists)

| Operation | Returns |
|---|---|
| `roadmapItems` | All items with derived state |
| `neededFor` | Transitive requirements of one item, each once (a diamond counts once), with counts and a go/no-go |
| `itemsByGroup` | Groups with counts and items; an unseeded subject shows the defaults |
| `readyToStart` | Not started, unblocked, not waiting |
| `blockedItems` | Open items with an unsatisfied requirement |
| `waitingOnOwner` | Open items with a recorded owner wait |
| `itemHistory` | The attribution ledger, newest first |
| `availableTemplates` | Registered templates |

## Surface

`RoadmapItemCollection` hosts one `@method` per operation (queries above and
`seedGroups`, `addGroup`, `removeGroup`, `addItem`, `updateItem`, `proposeItem`, `acceptItem`,
`setStatus`, `removeItem`, `addBlocker`, `removeBlocker`, `setWaiting`, `clearWaiting`,
`attachEvidence`, `requestSignOff`, `confirmSignOff`, `linkWork`, `unlinkWork`,
`reportLinkCompleted`, `applyTemplate`), exposed on REST, MCP and the CLI.
Generic create, update and delete are closed so no rule can be skipped. The
other models expose `list` and `get` only. Hosts apply the usual
`<collection>.<action>` permissions at the transport.

Each action takes the actor from the ambient request context, never from the
body. The kind fails closed: a caller is a `person` only when the REST request
principal's `callerKind` is `user`, or the tenancy context carries
`metadata.actorKind: 'person'`. Everything else, including MCP calls the host
has not marked, is an `agent` and cannot confirm sign-off. Hosts that serve
people through MCP must mark them.

## Service

```ts
import { RoadmapService } from '@happyvertical/smrt-roadmaps';

const roadmaps = new RoadmapService({ db });
const agent = { tenantId, kind: 'agent', id: 'agent-1' } as const;
const subject = { metaType: '@acme/app:Product', metaId: product.id };

await roadmaps.applyTemplate(agent, subject, 'launch-readiness');
const ready = await roadmaps.readyToStart(agent, subject);
```

## Limits

Writes are serialized per database inside one process, so the cycle check and
the insert it guards cannot interleave. Across processes the unique indexes
keep duplicate links out, but two concurrent opposite links could both pass the
check; run roadmap writers for a tenant in one process if that matters.

## Follow-ups (not implemented)

- An `isGating` flag plus a rule that gating items need evidence before close.
- Archive / soft-remove instead of deleting items.
- `expectedVersion` optimistic concurrency on mutations.

## Validation

```bash
pnpm --filter @happyvertical/smrt-roadmaps test
pnpm --filter @happyvertical/smrt-roadmaps typecheck
```
