# @happyvertical/smrt-roadmaps

Flat per-subject roadmaps (#6005): `RoadmapItem`, `RoadmapGroup`,
`RoadmapBlocker`, `RoadmapWorkLink`, append-only `RoadmapChange`, and
`RoadmapService`, the only write path. Lists, never trees. Not a work tracker:
work items link by `(externalType, externalId)` and are not modelled.

## Invariants

- Every rule lives in `src/service.ts` and the pure graph rules in
  `src/graph.ts`. Generic create/update/delete are closed on every model;
  `RoadmapItemCollection` hosts one `@method` per operation on REST, MCP and
  CLI. Add an operation there and in both include lists (item model and
  collection repeat the same surface; `surface.test.ts` holds this).
- Derived state (done, ready, blocked, waiting) is computed on read, never
  stored. Do not add a stored "blocked" flag.
- Links stay inside one subject and are cycle-checked (self, direct,
  transitive), for template links too.
- An item with `needsOwnerSignOff` is closed only by a person. Agents request
  sign-off and attach evidence. Every write path that can close, reopen or
  unflag an item must keep that: `setStatus`, `updateItem`, `addItem`,
  `confirmSignOff`, `reportLinkCompleted`, `applyTemplate`.
- Actor kind comes from the ambient context (`src/actor.ts`) and fails closed
  to `agent`; never read it from a request body. A `person` is an
  authenticated human user (person user row, non-bot profile; same rule as
  `smrt-budgets` `principal.ts`) on REST, MCP and CLI; no human principal means
  `agent`. In-process callers pass the actor and must do so truthfully.
- Default groups seed once per subject (ledger marker); removed defaults stay
  removed, `seedDefaultGroups: false` opts out. Every group add, remove and
  rename writes a `RoadmapChange`. Removing a sign-off item takes a person.
- Every change appends a `RoadmapChange` row naming actor kind and id.
- Templates are idempotent by `(templateKey, templateItemKey)`; re-apply never
  resets existing state. Template cycles are refused at definition.
- Sort order is an integer (`= 0`). No Node built-ins in `src/`.
- No dependency on `smrt-projects`; the Work scorecard mapping is plain strings.
- Items and groups extend `SmrtPolymorphicAssociation`; set `role` in the
  constructor and do not redeclare `sortOrder`.

## Validation

```bash
pnpm --filter @happyvertical/smrt-roadmaps test
pnpm --filter @happyvertical/smrt-roadmaps typecheck
```

Tests run in-process on SQLite; `service-suite.ts` also runs on PostgreSQL
(`test:postgres`, `service.optional.test.ts`). Details and decisions: [README.md](README.md).
