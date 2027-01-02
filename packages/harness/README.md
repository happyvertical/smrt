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

### Host-owned single-attempt runs

An application that already owns an authoritative claim, run session and
attempt can explicitly select `HostRunOptions`. For a configured single-worker
profile, use `FixedWorkerForeman` to forward the admitted instruction without
a model turn. The selected ID still has to be registered in the job kind.
Set `maxRetries: 0` on that kind and use a distinct supervisor ID.

```ts
import {
  FixedWorkerForeman,
  HarnessOrchestrator,
  type HostRunOptions,
} from '@happyvertical/smrt-harness';

const runs: HostRunOptions = {
  mode: 'host',
  supervisorId,
  create: bindCanonicalRun,
};
const orchestrator = new HarnessOrchestrator({
  registry,
  foreman: new FixedWorkerForeman('codex'),
  runs,
  artifacts: artifactStore,
  transport,
  authorize: resolveLiveJobAuthority,
});
```

`bindCanonicalRun(job)` is the application's trusted authority factory. It
returns a `HarnessRunAuthority` bound to the exact admitted scope and workspace.
Its `open()` returns the existing session ID. `start(sessionId, workerId)`
returns the existing attempt ID and current revision. `report(context, report,
reference, revision)` commits the authorized report reference using that revision.
The supervisor's subsequent `start(sessionId, supervisorId)` reserves the logical
terminal report with the same attempt ID and a newer revision. If planning or
dispatch is denied before any worker starts, the supervisor start is the only
start call. `close(sessionId)` confirms the authoritative terminal outcome.
The host must reject stale or foreign claims and mismatched run/attempt IDs,
fence concurrent execution and reconcile uncertain writes before another run.
Authority operations must throw on denial or uncertainty. In particular, a
lost worker report response stops the lifecycle before publication, and a lost
terminal response stops it without another publication or a finished notice.

All existing live principal, artifact, checker and publication gates run in
this configuration. The host owns its run records and supplies the canonical
IDs throughout. The default `ExternalRunOptions` constructor path continues
using `smrt-agents` with separate worker attempts and a terminal attempt.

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
are persisted through the selected authority (`smrt-agents` by default); a
host-owned report is linked from each attempt's outcome. The terminal report distinguishes a failed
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
| External host run owner | Extend orchestration to an application's existing authoritative single-attempt lifecycle | `HostRunOptions`, `HarnessRunAuthority`, `FixedWorkerForeman` |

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
| Bind host-owned run | Factory receives admitted job; canonical IDs and advancing revision reach worker, checker, publisher and reports | Unsupported retries, foreign attempt or stale terminal revision denied | Host-bound supervisor and worker | Host callback fixture; application-owned state and transaction enforcement tested in its own host |
| Fixed single-worker profile | Registered worker receives original instruction without model invocation | Live dispatch/publication denial and failed check remain terminal | Live actor/claim plus configured worker | Host callback fixture with normal artifact and publication lifecycle |
| Uncertain host authority | Successful report followed by close and finished notice | Open, start, report and close uncertainty propagate; publication response loss reports reconciliation; no repeat dispatch | Bound claim and canonical attempt | Host callback failure injection; no local persistence fallback |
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

## Interactive ACP workers

`createAcpWorker(profile, host)` registers a `Worker` that uses the same remote
sandbox backend and profile validator as configured CLI workers. The transport
is a non-TTY, bidirectional `openProcess` with direct executable and argv. Use
an approved image containing an ACP-capable provider and a host-resolved provider
login. No provider is launched via a shell.

```ts
const router = new ActiveSessionRouter();
const worker = createAcpWorker({
  id: 'interactive-acp',
  imageRef: 'approved/acp-image',
  executable: 'acp-agent',
  argv: ['--stdio'],
  workspaceMode: 'read-write',
  timeoutMs: 30 * 60 * 1000,
  maxOutputBytes: 8 * 1024 * 1024,
  credentialRef: 'login/provider',
  cwd: '.',
}, { ...remoteHost, router, send: sendWorkEvent, resolveSession });

registry.workers.register(worker);
// In an already authenticated host transport handler, resolve the exact
// canonical job scope for the permitted owner and route the versioned command.
await router.receive(workCommand, authenticatedJobScope);
```

The example executable and selector are operator placeholders. `resolveSession`
returns the absolute workspace directory **inside the allocated image** and may
return a provider `loadSessionId` from an authoritative record for that attempt.
The host must verify that the directory, attempt, image and any resume identifier
belong to its scoped allocation. `send` delivers the normalized event to Work's
canonical, authorized run transcript. The Work sender/worker credential is
verified at the host transport boundary. The actor in the envelope is the
permitted job-owner principal, obtained from that authenticated authority, and
is never treated as proof of authentication. Do not expose `router.receive`
directly to unauthenticated clients.

The host begins the foreman's initial prompt, keeps the single allocation and
provider session alive across Work follow-ups and checks the live claim on every
command, outbound event and a 500 ms poll that continues through graceful
shutdown. A revoked or timed-out claim loses access immediately on the next
check and triggers allocation cleanup.
Only explicit owner `finish` while idle ends the worker normally. It closes
stdin, waits for a clean provider exit, inspects the workspace with the host's
artifact collector and returns references to the normal harness checker. The
publisher remains the separate orchestrator boundary. A provider that does not
exit on stdin EOF within the attempt deadline fails closed. An unexpected
provider exit, transport disconnect, failed turn that nobody cancelled, or a
cancelled turn the provider never answers fails the attempt and stops the
allocation. The `failed` or `disconnected` event `message`, and the attempt
report `detail`, then carry one fixed code: `agent-disconnected`,
`cancel-timeout`, `event-delivery-failed` or `prompt-failed`. A later
orchestrator retry is a distinct attempt with a new worker-session binding. Plain configured CLI workers do not
register an interactive session.

### Work session wire v1

Every command and event is a flat JSON object with these required common fields:

| Field | Value |
| --- | --- |
| `version` | `1` |
| `tenantId`, `projectId`, `taskId`, `claimId`, `jobId` | The immutable canonical claim binding |
| `runSessionId`, `attemptId` | The harness run/attempt IDs |
| `workerSessionId` | A host worker-generated UUID distinct from the provider session ID |
| `actorId` | The authenticated, permitted job-owner principal |
| `sequence` | Positive safe integer, contiguous starting at one independently for each direction |
| `kind` | One of the command or event values below |

The host additionally supplies the full authenticated `JobScope`, including
`contextId`, to `ActiveSessionRouter.receive`. The router validates that scope
alongside every common wire field, rejects unknown keys, cross-scope IDs and
stale sequences, and unregisters the binding at session end. A duplicate prompt
or finish turn ID is rejected even with a fresh sequence. Use the active turn ID
for cancellation. Accepted busy commands consume their sequence and ID. A
`cancel` for a turn that already ended, or that is already being cancelled, is
accepted and does nothing, because the owner can send it before seeing the
turn end; an unknown turn ID is rejected. Invalid or duplicate commands do not
consume a sequence. A connection never silently
rebinds to a different provider session.

| Command `kind` | Additional fields | Meaning |
| --- | --- | --- |
| `prompt` | `turnId`, `text` (1–16,384 chars) | Run another turn in the bound provider session |
| `cancel` | `turnId` | Cancel that turn if it is still active. No automatic retry |
| `finish` | `turnId` (a fresh ID) | Close an idle session and initiate artifact checking |

| Event `kind` | Additional fields | Meaning |
| --- | --- | --- |
| `opened` | `turnId` | Session ready with initial foreground turn reserved |
| `update` | `turnId`, `text` (at most 16,384 chars) | Visible agent text chunk |
| `completed` | `turnId`, `stopReason` | ACP prompt response; idle for further turns or finish |
| `cancelled` | `turnId` | ACP prompt response with `cancelled`, or an error answering a cancelled turn |
| `busy` | `turnId`, optional `message` | Another foreground turn owns the session |
| `failed`, `disconnected` | optional `turnId`, optional `message` | Terminal failure after opening |
| `closed` | finish `turnId` | Clean provider exit and artifact collection complete |

Foreground commands are rejected with `busy` rather than queued. The host uses
run/attempt status for failures before `opened`, and for revocation that prevents
further outbound event authorization. `closed` marks the interactive session
terminal; authoritative check and publication outcomes follow in the existing
harness run lifecycle. Work owns durable transcript storage and authorized
history replay, including reconnecting Work clients. The Harness router lives
only for the active worker process.

### ACP negotiations and limits

The client uses the official stable ACP protocol v1 SDK
`@agentclientprotocol/sdk@2.15.0` and its newline-delimited JSON-RPC transport.
It exchanges `initialize` with protocol version 1, advertises no client file,
terminal or other optional capabilities, sends `session/new` with the scoped
absolute cwd and no MCP servers, and only sends `session/load` when a host
supplied a scoped resume ID and the peer advertised `loadSession`. Provider
history replay during load is not imported into Work. Protocol versions other
than 1 and unsupported load fail closed. Provider auth is configured in the
image/host login boundary; interactive ACP authentication, client FS/terminal,
MCP forwarding, agent config/mode changes, subagents and non-text updates are
outside this pilot. Permission requests select a one-time rejection when
available, otherwise return a cancelled outcome. Unknown requests receive
JSON-RPC method-not-found. Only visible text updates are normalized; stderr,
reasoning chunks, tool call payloads and raw JSON-RPC messages are not emitted.

Frames sent to the agent are capped at 64 KiB and frames from it at 4 MiB (a
tool-call update carries a command's whole output), total output is bounded by the profile's byte
limit, and the session accepts up to 512 owner commands. Adjacent text chunks
for the same turn can share one event while waiting for delivery. Host delivery
is serialized with up to 32 pending events, and overflow fails the attempt.
Turn cancellation is cooperative: the session stays usable once the provider
answers, and only a provider silent for 60 seconds is torn down. Artifact collection
stops on authority revocation and finish requires at least one artifact. The real stdio test peer covers protocol negotiation,
load capability and same-session affinity, permission denial, unsupported file
requests, direct follow-up, busy and duplicate rejection, cancellation, graceful
EOF before collection, disconnect, oversized/foreign frames and idle revocation.
It makes no provider or live cluster calls.

- [ACP v1 overview](https://agentclientprotocol.com/protocol/v1/overview)
- [ACP v1 session setup](https://agentclientprotocol.com/protocol/v1/session-setup)
- [ACP v1 prompt turn](https://agentclientprotocol.com/protocol/v1/prompt-turn)
- [Official TypeScript SDK](https://www.npmjs.com/package/@agentclientprotocol/sdk/v/2.15.0)

## First-party four-tool sandbox worker

`createFirstPartyWorker(profile, host)` composes `@happyvertical/smrt-chat`'s
`runHeadlessToolTurn` outside the container while executing `bash`, `read`,
`write`, and `edit` inside any `RemoteSandboxBackend` (`SandboxBackend`):

- Zero model, Work, or forge credentials enter the sandbox (`credentialRef` is
  forbidden on `FirstPartyWorkerProfile`).
- Foreground command timeouts stop only the foreground command; background
  services stay alive across subsequent `bash` calls.
- Output exceeding `maxToolOutputChars` keeps ~1/3 head and ~2/3 tail, collapses
  `\r` progress/spinner noise, and writes the full untruncated output inside
  the sandbox.
- `edit` returns a unified diff; `read` returns 1-indexed numbered line slices;
  invalid arguments return actionable `invalid_request` errors listing expected
  arguments and accept common aliases (`file_path`, `old_string`, `new_string`,
  `cmd`).
- The compact system prompt explicitly declares `allowQuestions` (`false` by
  default so unattended runs never emit blocking questions).

## Non-code jobs, read-only review/investigation, and parked decisions

- `HarnessRegistry.artifactTypes` registers typed `ArtifactDescriptor`s, and
  `JobKind.artifactPublishers` maps artifact kinds to per-artifact-type
  publishers without editing orchestrator or foreman core.
- `createReviewJobKind` and `createInvestigationJobKind` enforce
  `workspaceMode: 'read-only'` on workers, emit structured `findings` / `report`
  artifacts published at the foreman boundary (`createReportChecker`,
  `createFindingsPublisher`), and enforce the writer-cannot-review guard
  (`assertReviewerNotAuthor`, `selectIndependentReviewer`) preferring a distinct
  harness/model.
- When a worker returns `needs-input`, the foreman evaluates policy/context to
  auto-answer or park the attempt (`status: 'waiting-input'`) while stopping the
  sandbox allocation. `HarnessOrchestrator.submitAnswer` consumes answers
  exactly once via `ExternalCodingAgentRuns.answer`, supports `chatReference`
  and `draftAnswerFromChat` / `confirmDraftedAnswer`, and either resumes the
  worker or replans on scope-changing `"Other"` answers.
- `AcpSession` / `createAcpWorker` expose optional usage extraction (keeping
  unknown counts `null` and attributing `scope: 'exclusive'` per run),
  `onPermissionRequest` with fail-closed safe denial, and `onSessionOpened` for
  `loadSession` reconnects.
