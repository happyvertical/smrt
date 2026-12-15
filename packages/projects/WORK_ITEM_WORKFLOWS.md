# Work item workflows

Apply `smrt db:migrate` before serving workflow commands. The migration adds
workflow definitions, lanes, item types, defaults, and placements. An existing
work item can stay unplaced until a caller explicitly places it. Its UUID and
optional Project stay on the canonical WorkItem.

Use `WorkItemWorkflowService` for configuration and placement. The service takes
the database, a host authorization callback, and a transaction claim guard.
Call it under the active tenant with an actor ID resolved from the authenticated
principal. The host authorizes each configuration, read, placement, move, and
recovery action separately. Bind the work item claims service's
`assertWorkItemClaimAllowsMove` as the third argument. Moves and recovery require
the guard, and a claimed move must carry the current claim generation and claim
version when required by that guard.

- `saveWorkItemType` saves a reusable tenant type by UUID.
- `saveWorkflow` writes a complete graph with a nonterminal default and ongoing
  lane. Lane IDs are stable across edits. A tenant can configure transitions,
  names, and WIP limits. A used lane retains its terminal and claimable
  disposition, including after its last item moves out. To remove an unused
  lane, remove incoming references and change any default or ongoing designation
  in a prior edit. WIP limits can only be reduced to current occupancy or higher.
- `setDefaults` binds a workflow and an item type to either standalone use or a
  Project type. Project work resolves the Project's stored `projectTypeKey` and
  requires a matching binding when defaults are needed. An item without a Project
  uses the standalone binding. Callers can supply explicit same-tenant IDs.
- `place` creates one placement in the default lane or an explicit nonterminal
  lane. Item identity and the optional project link stay on
  the canonical WorkItem. Workflow and item type are fixed by first placement.
- `move` checks the current lane's allowed transitions and destination capacity.
  `recover` takes a reason and sends a stranded item to the configured ongoing
  lane. It bypasses the normal transition map under its own authorization.
  It checks capacity and claims like a regular move.

Placement, move, and recovery check the canonical expected version, advance it
once, and append an actor-attributed event. All occupancy counts and writes use
the service transaction. A caller that supplies an existing transaction must
propagate service errors so its transaction rolls back.

When composing a write, acquire any import identity lock first, followed by
the workflow lock, the canonical item lock/CAS, and then claims, children and
events. The workflow row serializes configuration, lane occupancy, and claim
eligibility decisions. On PostgreSQL the service takes a row lock. On SQLite
and DuckDB it reserves a write on the workflow row. A DuckDB transaction
conflict can be retried from the start.

Trusted host code can import `lockWorkItemWorkflow` and
`assertWorkItemWorkflowCurrent` from `@happyvertical/smrt-projects`. Use the same
transaction and active tenant for both calls. Pass the result of
`lockWorkItemWorkflow` to `assertWorkItemWorkflowCurrent` after acquiring the
canonical item lock, including when the first call returned null. The second
call detects a concurrent first placement. The host must authenticate the
actor and authorize the action before acquiring locks, then enforce claim
policy before writing.

Workflow model registration disables generated API, MCP, and CLI CRUD. Hosts
mount service operations through their authenticated surfaces.
