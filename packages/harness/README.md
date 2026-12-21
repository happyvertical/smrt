# smrt-harness

`@happyvertical/smrt-harness` provides the core for a host that executes one
job with an in-process foreman. The orchestrator runs a bounded sequence of
worker attempts, checks their output independently, and publishes only
after a successful check and a fresh authority decision.

## Configure a host

Import from `@happyvertical/smrt-harness` in a Node 26 or later process. Register a
workspace validator, workers, checker, publisher and job kind in a
`HarnessRegistry`. The kind selects the plugins and sets step, retry, time
and foreman tool-round limits.

```ts
import {
  HarnessRegistry,
  HarnessOrchestrator,
  HeadlessForeman,
  createCliWorker,
} from '@happyvertical/smrt-harness';

const registry = new HarnessRegistry();
registry.workspaces.register(worktreeValidator);
registry.workers.register(createCliWorker('claude-code', cliHost));
registry.workers.register(createCliWorker('codex', cliHost));
registry.checkers.register(repositoryChecker);
registry.publishers.register(pullRequestPublisher);
registry.kinds.register({
  id: 'implement',
  workspaceKind: 'worktree',
  workers: ['claude-code', 'codex'],
  checker: repositoryChecker.id,
  publisher: pullRequestPublisher.id,
  limits: {
    maxSteps: 3,
    maxRetries: 2,
    timeoutMs: 900_000,
    foremanToolSteps: 3,
  },
});

const orchestrator = new HarnessOrchestrator({
  registry,
  foreman: new HeadlessForeman({ ai, db, readOnlyTools }),
  runs: { db, supervisorId, usageTracking: true, authorize: authorizeLocalRun },
  artifacts: artifactStore,
  transport,
  authorize: resolveLiveJobAuthority,
});
const result = await orchestrator.run(job);
```

The dependencies in the example are authenticated host services. A job
binds actor, tenant, project, task, claim, context and job IDs. The
workspace is an identifier and input references. A coding workspace also
names its repository and base SHA. The kind's workspace validator and live
authority resolver must verify the repository and other deployment-specific
permissions. The authorizer returns the exact verified scope and a
smrt principal. It is called before admission, planning, worker dispatch,
checking, publication and message routing.

For each CLI attempt, `cliHost.prepare` supplies the isolated worktree
mode, scoped loopback MCP endpoint, runner dependencies, and transcript
host callbacks. Its worktree confinement binds the task, allocated run
session and acting principal. The CLI adapter rejects mismatches and only
collects host-inspected artifacts after a successful turn. Its host must
issue task-scoped credentials with an appropriately bounded lifetime and
never forward Work or forge credentials through CLI inputs. Model selection, effort and any explicit same-connection model fallback
come from the host.

The foreman receives the task, available worker IDs and small evidence
references. It can use only the explicitly approved read operations
whose slugs are in the principal's live tool grant. Headless tool handlers receive the verified task binding in
`run.bindingMetadata.harnessJobScope` and enforce narrower resource scope.
The model cannot call
the registry, checker or publisher. A failed check returns evidence
references to the next worker. A job kind with different workspace,
worker, checker and publisher plugins, such as a media render, uses the
same lifecycle.

## State, messages and uncertainty

Artifact and report storage belongs to the host. The orchestrator rejects
malformed references and checks their provenance through the artifact
store before accepting them. Each worker attempt and the terminal outcome
are persisted through smrt-agents' run API; a host-owned report is linked
from each attempt's outcome. The terminal report distinguishes a failed
job, a published job and a publication requiring reconciliation. The
session's `done` status means all attempts have been closed and their
outcomes handled. Read the terminal outcome and report for the job result.

A transport sends scoped, sequenced lifecycle notices and receives
authenticated context notices via `orchestrator.receive(message, scope)`.
The inbound session, attempt, job, scope, sequence and artifact authority
must match the active execution. Accepted references are included in
the next foreman decision. Transport adapters authenticate the envelope
independently of its body.

Adapters must honor the attempt's abort signal; the orchestrator checks
the deadline before each privileged operation. An unknown publication
response produces `reconciliation-required`. The orchestrator will not
start the same job again during its process lifetime, even with a different
claim. Persistence or transport failures propagate to the host. A lost
terminal notification does not undo the durable outcome. Inspect the
authoritative run records and reconcile before retrying.

This package is the in-process milestone. The Work service's claim
acquisition, transport integration, durable restart reconciliation,
question cards, chat, worker fleets and additional sandbox backends are
subsequent integration slices.

## Architecture and validation

| Authority | Disposition | Public contract |
| --- | --- | --- |
| smrt-agents | Keep session and attempt state ownership | `@happyvertical/smrt-agents/server`, `ExternalCodingAgentRuns.openSession/startAttempt/report/readOutcomes/closeSession` |
| smrt-chat | Keep principal-bound model turn and tool authorization | `@happyvertical/smrt-chat/headless`, `runHeadlessToolTurn` |
| smrt-inference | Extend the CLI's trusted workspace input in the sibling slice | `@happyvertical/smrt-inference/server`, `runAgentTurn` |
| Harness host | Own the live claim authorization, scoped workspace/MCP preparation, artifact content and publication | `HarnessRegistry`, `HarnessOrchestrator`, `CliWorkerHost`, `ArtifactStore`, `JobTransport` |

The package creates no new schema or alternate writer. Its run adapter uses
the owning API's transaction and authorization callbacks. Its worker and
publisher reports use the host's scoped artifact store. There is no stored
state migration or legacy entry point to retire.

In `src/harness.test.ts`, the model transport and worker/checker/publisher
plugins are controlled fixtures. The headless turn and run store are the real
owning implementations. Run-state exercises use SQLite and DuckDB; the
principal resolver uses SQLite in both cases because its users schema
requires cascading foreign keys. The database-backed tests inspect the
session, attempt and outcome records from the owning APIs. CLI tests inject
only the runner function and inspect the options reaching it. They do not
launch a signed-in personal CLI; actual confined subprocess execution is
validated by the sibling inference slice.

| Behavior / reachable trigger | Positive case | Failure / deny case | Actor and context | Executor and edge |
| --- | --- | --- | --- | --- |
| Admit registered job and workspace | Non-code kind runs without core edits | Foreign actor, tenant, claim, context or job denied | Host-resolved principal and claim | Run-store admission, integration |
| Plan and dispatch | Actual headless turn selects registered worker | Unknown decision, prohibited editing tool, revoked dispatch grant | Bound actor/tenant, scoped tools | SQLite permission DB, model transport seam |
| Own run evidence | Session, attempts and outcome readback | Authoritative run creation denied | Host supervisor / runner id | SQLite and DuckDB owning API/transactions |
| Independent validation and limits | Failed check repaired and then published | Retry exhaustion, expiry, malformed output, unauthorized input | Current claim, checker and worker | Real run store and controlled plugin seams |
| Artifact boundary | Typed authorized references given to plan, worker, checker and publisher | Inline, foreign or revoked artifact blocked | Job/attempt scope | Host artifact authorization callback |
| Bidirectional messages | Accepted reference reaches next decision | Wrong session/attempt/context, duplicate or reordered delivery, concurrent job rejected | Authenticated envelope, active scope | In-process transport, no Work app |
| Publication | Passing check and live grant yield published artifact | Revoked grant, uncertain response recorded; no duplicate run | Host publisher boundary | Durable terminal attempt and outcome |
| CLI worker selection | Both CLI tools receive trusted task/run/principal worktree, configured model, timeout and scoped MCP | Bad worktree binding or failed CLI turn blocks artifact collection | Host-prepared worker context | Public inference API seam; no subprocess login |

Run the integration and adapter evidence with
`pnpm --filter @happyvertical/smrt-harness test`. Build and typecheck the
workspace package with its documented commands, and use `verify:pack` to
check the packed type and runtime exports. A real Work transport, forked
foremen, deployment-specific permission grants, remote PostgreSQL,
personal CLI login and recovery across process restarts remain integration
evidence for subsequent slices.
