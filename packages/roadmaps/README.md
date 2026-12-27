# @happyvertical/smrt-roadmaps

> **Package status (`Experimental` — 90-day triage)**: Flat per-subject roadmaps decoupled from `smrt-projects`; under 90-day review (`#6534`) to confirm cross-product adoption before either `Preview` graduation or folding into `@happyvertical/smrt-projects/roadmaps`.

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
| `itemsByGroup` | Groups with counts and items; a subject never seeded shows the defaults as a preview |
| `readyToStart` | Not started, unblocked, not waiting |
| `blockedItems` | Open items with an unsatisfied requirement |
| `waitingOnOwner` | Open items with a recorded owner wait |
| `itemHistory` | The attribution ledger, newest first |
| `availableTemplates` | Registered templates |

## Surface

`RoadmapItemCollection` hosts one `@method` per operation (queries above and
`seedGroups`, `addGroup`, `renameGroup`, `removeGroup`, `addItem`, `updateItem`, `proposeItem`, `acceptItem`,
`setStatus`, `removeItem`, `addBlocker`, `removeBlocker`, `setWaiting`, `clearWaiting`,
`attachEvidence`, `requestSignOff`, `confirmSignOff`, `linkWork`, `unlinkWork`,
`reportLinkCompleted`, `applyTemplate`), exposed on REST, MCP and the CLI.
Generic create, update and delete are closed so no rule can be skipped. The
other models expose `list` and `get` only. Hosts apply the usual
`<collection>.<action>` permissions at the transport.

Each action takes the actor from the ambient request context, never from the
body, and the kind fails closed. A caller is a `person` only when it is an
authenticated human user principal: its user row is a person (no
`principalKind`) and its profile resolves to a non-bot type (the rule the
budget actions use). Per surface:

- **REST**: the request principal (or tenancy / session user) is classified
  from its user and profile rows; a principal whose `callerKind` is set to
  anything but `user` is an agent. `callerKind: 'user'` alone proves nothing,
  so a bot-profile user can never confirm sign-off.
- **MCP**: classified the same way from the session user. A call with no
  human principal (no user, unknown user, service principal, bot profile) is an
  `agent`; a call with no tenant or user is refused (403).
- **CLI**: the same ambient context as MCP; a CLI run with no authenticated
  user is refused, with a bot or service user it is an `agent`.
- **In-process**: `RoadmapService` takes the actor as an argument. Hosts that
  call it directly must pass `kind: 'person'` truthfully, only for a human
  they have authenticated.

The old `metadata.actorKind` marker no longer makes anyone a person.

Default groups are seeded once per subject, on its first write (a ledger
record marks it), so removed defaults stay removed; an explicit `seedGroups`
re-seeds, and `new RoadmapService({ db, seedDefaultGroups: false })` never seeds
automatically for hosts that want user-chosen groups only. Group creation,
removal and `renameGroup` (display name only; key and items stay) each write a
`RoadmapChange`. Removing an item that needs owner sign-off, or holds a recorded
sign-off, takes a person.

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
