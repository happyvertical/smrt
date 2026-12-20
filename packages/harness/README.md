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

## Configuration-defined remote CLI workers

Register a plain noninteractive CLI with `createConfiguredWorker(config, remoteHost)`.
The orchestrator uses the same worker, independent checker and privileged
publisher lifecycle for remote and local adapters. The host loads the config
from an operator-controlled source and supplies a sandbox backend structurally
compatible with the SDK `SandboxBackend`. The orchestrator process needs no
vendor CLI installation or platform-specific confinement. The approved image
and remote sandbox must enforce confinement and contain the CLI.

For example, these JSON profiles can be passed directly to
`createConfiguredWorker` after the host has registered the corresponding
approved images and credential grants. The model names are examples of
operator selection. These are live CLI configurations, so a deployment must
provide the images, credentials and any provider-side model entitlement.

```json
{
  "id": "codex-remote",
  "imageRef": "approved/codex",
  "executable": "codex",
  "argv": ["exec", "--json", "--model", "gpt-5.4", "-"],
  "promptMode": "stdin",
  "workspaceMode": "read-write",
  "credentialRef": "login/codex",
  "timeoutMs": 900000,
  "maxOutputBytes": 1048576,
  "cwd": "."
}
```

```json
{
  "id": "claude-remote",
  "imageRef": "approved/claude",
  "executable": "claude",
  "argv": ["--print", "--model", "sonnet", "--"],
  "promptMode": "argument",
  "workspaceMode": "read-write",
  "credentialRef": "login/claude",
  "timeoutMs": 900000,
  "maxOutputBytes": 1048576,
  "cwd": "."
}
```

```ts
import { createConfiguredWorkers } from '@happyvertical/smrt-harness';

// Load this array from the operator's JSON profile file.
const profiles = [codexProfile, claudeProfile];
for (const worker of createConfiguredWorkers(profiles, remoteHost)) {
  registry.workers.register(worker);
}
```

Select the desired worker IDs in the job kind's `workers` array. Change
`argv`, including model selection, and register the new configuration at
host startup. The generic adapter performs no automatic model or provider
fallback. To make another worker available after failure, explicitly
register it and include it in the job kind. A CLI that supports a single
positional prompt must honor `--` as the end of options. The adapter appends
the complete prompt as one argument after this delimiter. Alternatively use
`stdin` with the CLI's documented prompt-from-stdin arguments. Arguments and
prompt text are passed directly without shell expansion. CLIs that require an
interactive terminal need a separate terminal/protocol adapter. A host may
register an optional trusted `resultParser` ID if a CLI reports failure in
zero-exit output. It can veto completion but cannot supply workspace artifacts
or override a nonzero exit result.

`RemoteSandboxHost.authorize` verifies the exact current attempt, claim,
operator-selected executable/arguments/image, requested workspace mode and
login grant. `prepare` returns `scopeId: remoteScopeId(input)`, the identical
approved image/credential selectors and an opaque workspace reference scoped
to this attempt. The host must enforce workspace mode, resolve approved content
and keep forge and Work credentials outside the sandbox. The SDK receives only
references. The backend must enforce handle scope, path confinement, bounded
operations, idempotent start reconciliation and successful stop confirmation.
A start response without a matching scoped handle requires backend-side
reconciliation. The worker cannot safely clean up an unidentified allocation.

The worker checks live authority and running status before invoking the CLI.
`ConfiguredWorkerHost.recordResult` stores bounded stdout, stderr, exit code
and duration privately and returns an authorized log reference. It is the
host's responsibility to sanitize logs, apply retention and restrict access.
For exit-zero output, `collect` independently inspects the actual workspace
while its allocation is still active and returns checked artifact references.
A completed worker must return at least one inspected artifact. The trusted
checker still verifies the results, and only the host publisher can publish.
Cancellation, expiry, worker error and denied authority stop the allocation.
If the backend cannot confirm cleanup, the attempt fails. An uncertain start
or stop requires the backend/host's reconciliation before resource reuse.
Host callbacks must obey the supplied, profile-bounded attempt signal. The
profile timeout bounds the entire attempt, including authority checks,
preparation, dispatch and execution. The SDK's separate lifecycle timeout
limits allocation start and stop operations, while the execution timeout uses
the remaining attempt budget. Cleanup may finish after the attempt deadline,
and is awaited before the worker returns. The backend must authorize cleanup
against durable scoped allocation ownership even if the live claim was revoked.

`src/configured-worker.test.ts` exercises real offline subprocess fixtures
with both CLI argument formats and independently selected models, including
literal hostile prompt characters. No provider credentials or model calls
are needed. The scoped test backend checks handles and records lifecycle
ordering. Run `pnpm --filter @happyvertical/smrt-harness test` to execute
these fixtures alongside the owning run-store tests. The application package
owns claims and workspace materialization, the SDK owns sandbox resources,
and `smrt-agents` retains authoritative session and attempt persistence.
There is no new schema or migration. Live provider login, cluster execution
and deployment-specific workspace grants require separate integration evidence.
The Work host must compose the released SDK's sandbox backend with its own
claim authorizer, workspace/materialization service, log and artifact store,
checker and publisher. Until the compatible SDK version and Work host are
released, the profiles can be exercised with a trusted compatible backend in
an application host, and no prerelease file dependency is required.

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
