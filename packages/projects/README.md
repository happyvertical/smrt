# @happyvertical/smrt-projects

Provider-agnostic project management models for the smrt framework. Manages repositories, issues, pull requests, and project boards with sync support for external providers (GitHub, GitLab, etc.).

## Installation

```bash
pnpm add @happyvertical/smrt-projects @happyvertical/smrt-timesheets
```

Time entries and their commercial snapshots live in
[`smrt-timesheets`](../timesheets/README.md) (#3288); smrt-projects re-exports
them. Under pnpm, declare `@happyvertical/smrt-timesheets` directly: the CLI's
manifest discovery reads only top-level packages, so without it `smrt
db:migrate` / `db:status` stop planning `service_time_entries`,
`service_charge_snapshots`, and `service_compensation_snapshots`. Their old
`@happyvertical/smrt-projects:*` class names keep resolving as deprecated
aliases; move source references to `@happyvertical/smrt-timesheets:*` (for
`ServiceTimeEntry` in an app with smrt-support installed, to
`@happyvertical/smrt-support:ServiceTimeEntry`). See
[SERVICE_TIME_MIGRATION.md](./SERVICE_TIME_MIGRATION.md).

## Usage

```typescript
import {
  Repository, RepositoryCollection,
  Issue, IssueCollection,
  PullRequest, PullRequestCollection,
  Project, ProjectCollection
} from '@happyvertical/smrt-projects';

// Track a repository (token resolved from env var at runtime)
const repos = await RepositoryCollection.create({ db });
const repo = await repos.create({
  owner: 'org',
  name: 'my-app',
  providerType: 'github',
  tokenConfigKey: 'GITHUB_TOKEN',
});
await repo.save();

// Sync repository metadata from GitHub
await repo.sync();

// Discover and sync issues
const issues = await repo.getIssues({ state: 'open' });

// Living Spec: AI-synthesize comments into updated issue body
const result = await issue.incorporateFeedback({ apply: true });

// Rollback to original body
await issue.rollback();
```

## API

### Forgejo repositories

Set `providerType: 'forgejo'` and the self-hosted `baseUrl`. Pass the provider to
coordinate lookups when more than one forge has the same owner/name. The
ambient SDK repository client and project-board client return an unsupported
error for Forgejo. Hosts which provide an `IRepository` can bind it with
`withRepositoryClient()` for exactly one provider, owner, repository, base URL,
and tenant. The SDK's `ForgejoForgeProvider` exposes a separate forge interface.

For organization sync, supply a Forgejo API base URL and a `lister` that returns
all pages as one snapshot or rejects if any page fails. The token config key
defaults to `FORGEJO_TOKEN`. One tenant can map a Forgejo owner to one host
under the existing repository uniqueness key. Rows from other tenants and
providers retain their own sync state.

Metadata syncs on the same `Repository` or `ProjectBoard` instance run in sequence.
If an `afterSave` hook fails after the row is written, the sync still surfaces
the hook error and retains the committed row identity for a retry.

### Models

| Export | Description |
|--------|------------|
| `Repository` | Git repository with provider integration. Methods: `sync()`, `getIssues()`, `getPullRequests()`, `createIssue()`, `createPullRequest()`, `summarizeActivity()` |
| `ProjectRepository` | Link between a `Project` and a `Repository` with a `role` (`primary`, `shared-library`, `infrastructure`); many-to-many |
| `Issue` | Compatibility import for `WorkItem`. Methods: `sync()`, `incorporateFeedback()`, `rollback()`, `suggestLabels()`, `close()`, `addLabels()`, `addComment()` |
| `PullRequest` | Forge pull request stored separately from work items. Methods: `sync()`, `summarize()`, `merge()`, `markReady()`, `convertToDraft()`, `requestReviewers()`, `findLinkedIssue()` |
| `Project` | Canonical project identity, tenant, title, kind, parent and lifecycle. |
| `ProjectBoard` | Tracker configuration, provider metadata and item operations for a project. |
| `ProjectQuestion` | A requested fact whose lifecycle is `open`, `answered`, `deferred`, or `superseded`. |
| `ProjectDecision` | An owner choice with options, outcome, and rationale whose lifecycle is `open`, `decided`, `deferred`, or `superseded`. |
| `ProjectGovernanceEvent` | Immutable question/decision history with actor, action, status transition, and revision. |
| `Comment` | Comment on an issue or PR. AI methods: `isQuestion()`, `isApproval()`, `requestsChanges()`, `extractActionItems()`, `summarize()`, `getSentiment()` |
| `Label` | Label/tag for issues; optionally scoped to a repository or a `Project`. Methods: `isTypeLabel()`, `isPriorityLabel()`, `getCategory()`, `createInRepository()` |

### Collections

| Export | Key Methods |
|--------|------------|
| `RepositoryCollection` | Standard CRUD |
| `ProjectRepositoryCollection` | `link()`, `unlink()`, `repositoriesOfProject()`, `projectsOfRepository()`, `unassignedRepositories()` |
| `CommentCollection` | Standard CRUD (project-native issue comments) |
| `IssueCollection` | `discover()`, `findByProject()`, `findByRepository()`, `findOpen()`, `findByLabel()`, `findByAssignee()`, `findNeedingReview()`, `findWithUnincorporatedFeedback()`, `batchSync()` |
| `PullRequestCollection` | `discover()`, `findByRepository()`, `findOpen()`, `batchSync()` |
| `ProjectCollection` | Standard CRUD, `findByTitle()`, provider compatibility helpers. |
| `ProjectBoardCollection` | `resolve(projectId, tenantId)`, `findByProviderProjectId(providerProjectId, tenantId, providerType?)`. |
| `ProjectQuestionCollection` | Tenant-safe project listing and lookup. |
| `ProjectDecisionCollection` | Tenant-safe project listing and lookup. |
| `ProjectGovernanceEventCollection` | Ordered history for a question or decision. |

### Canonical projects and tracker boards

`Project.id` is the existing UUID used by project questions, issues, repository
links and domains. The project owns its title and lifecycle. It starts in
`draft` and can be `operating`, `paused` or `archived`. Its optional
`parentId` must identify an existing project in the same tenant. Global projects
can have global parents. Cyclic parent assignments are rejected. A new project
with a duplicate explicit slug and context in the same tenant raises a
uniqueness error. When two titles produce the same slug, the second project
gets a distinct derived slug. To edit an existing project, load it by ID or
use `getOrUpsert` with its ID or exact slug and context.

A project may have any number of `ProjectBoard` rows. A board's `projectId`
references its canonical project, while `providerProjectId` is the provider's
opaque board identifier. Use `project.getBoard()` for the only board or the unique
board with `isDefault: true`. A boardless project returns null. Multiple boards
without a unique default require an explicit choice. Use the board UUID or a
provider-qualified lookup scoped to the owning tenant. A provider ID collision
within the requested scope raises an error. A new board with an explicit
slug and context already used by a board in that tenant raises a uniqueness
error. Load the existing board by ID in its owning tenant to edit its metadata.

Existing Project SDK item methods and generated Project CLI/MCP commands resolve
their board using the same rule and keep their existing permission names. A
server-side `ProjectCollection.create({ projectId: providerId, ... })` creates a
project and its legacy default board together. For new code, create the header
and pass its ID when creating a board via the board collection. Use board fields
for provider metadata, including in queries. Sync records the provider's title
on the board. The Project compatibility command fills empty canonical header
values and preserves established values. Managed integrations keep their
provider-ID binding and select a same-tenant match first, then a global match
when the tenant has no match. Ambiguity fails before any provider call.

Trusted maintenance jobs that use `syncAll`, `findWithItemsInStatus`,
`findByProvider`, `getStatistics` or `getOrCreate` across tenants must run
inside `withSystemContext(() => ...)` from `@happyvertical/smrt-tenancy`.
Batch jobs use each selected project's owning tenant for provider operations.
When a system lookup by provider ID matches boards in different scopes, choose
an explicit tenant with `withTenant({ tenantId }, () => ...)` or load the board
by UUID in its owning scope. A call with no context searches only global
boards. If `getOrCreate` cannot find a global match in that mode, it requires
an explicit context before creating anything. Use `withSystemContext` to
create a global project for an unused provider ID, or `withTenant` to create
one in a specific tenant.

#### Existing databases

For the issue and pull-request split, see the [work item migration](WORK_ITEMS_MIGRATION.md).
For reusable lane definitions and placement commands, see [work item workflows](WORK_ITEM_WORKFLOWS.md).
For external identity, native create retries, claimable views, and Attention, see [Work Item sources](WORK_ITEMS_SOURCES.md).

Stop old tracker writers and run the host's normal `smrt db:migrate`. Then call
`await migrateProjectBoards(db)` from `@happyvertical/smrt-projects` in the
deployment's migration step before switching over application processes.
The generated schema adds the board table and the canonical parent and lifecycle
columns. The data migration copies rows with explicit tracker evidence, including
incomplete configurations, and preserves separate rows when provider IDs
collide. A migrated board with a missing provider ID needs configuration before
calling the provider. Projects with only legacy defaults remain boardless.

The copy and its migration marker commit together. If the copy fails, correct
the reported problem and rerun it. Legacy columns remain in place for inspection
and recovery and retain their values from before cutover. Changes after cutover
write to the board table. Roll back before resuming writes using the host's
pre-upgrade database backup and previous app build. After new writes, preserve
the board data and reconcile it explicitly before restoring an older version,
whose schema represents only one board per project.

### Work item queue and claims

See [Work items and claim queues](WORK_ITEMS.md) to mount the REST and MCP
operations, connect a CLI, use the optional Svelte screens and run the
populated PostgreSQL rollout rehearsal.

### Project questions and decisions

`ProjectGovernanceService` is the write boundary for owner questions and
decisions. Host applications pass a qualified project record type and id, so
the same contract can attach to the provider-backed `Project` in this package
or to an application-owned project model. The service requires a tenant scope,
a trusted actor projection, and an `expectedRevision` for every mutation. Only
the assigned owner or a host-authorized manager may answer or decide;
assignment, deferral, reopening, and supersession require manager authority.

Records default to `visibility: 'internal'`; explicitly choose `client` for
client-facing records and pass `{ visibility: 'client' }` to `listForProject`.
Hosts authorize project access and strip private context references before
projecting client views. Lifecycle history rejects updates and deletion. Assignment events retain the
previous and next owner identities, including explicit owner clearing.

Questions and decisions retain typed references to the spec, cookbook,
conversation, asset, or URL that raised them. They do not replace facts: an
extracted `open_question` fact may seed a `ProjectQuestion`, but fact provenance
and question answer state remain separate lifecycles.

`ProjectQuestionsAndDecisions` from `@happyvertical/smrt-projects/svelte`
renders authorized projections and emits typed answer/decision callbacks. It
does not fetch records or decide application permissions.

Both `ProjectQuestionsAndDecisions` and `ProjectInterview` take an optional
`webmcp` prop that lets a browser agent propose values for an open record the
person can resolve. It is off by default, per kind of form:

```svelte
<ProjectQuestionsAndDecisions
  {questions}
  {decisions}
  webmcp={{
    answer: { name: 'answer_question', description: 'Propose an answer to a project question.' },
    decide: (decision) =>
      decision.ownerLabel
        ? { name: `decide_${decision.id}`, description: 'Propose an outcome.' }
        : undefined,
  }}
/>
```

An object is shared by every record, so the record's id is added to its `name`
and `formId`. A function names each record itself, or returns nothing for a
record no agent may fill in. Names and form ids that would be shared get the
record's kind and id, and so does one shaped like another record's
(`reply_question-7`); a record that still has none of its own gets no form.
In a `name`, a character other than a letter, digit or `-` in an id is written
as its code (`a.b` becomes `a_2e_b`). `subject` defaults to the question or decision.
Choices are proposed by option id. Keep prompts and answers out of
`description`. The agent only proposes: the person applies each value in the
review and submits the form.

`ProjectInterview` (registry slot `project-interview`) is the guided,
one-record-at-a-time surface over the same `ProjectQuestionView` /
`ProjectDecisionView` projections and `onanswer` / `ondecide` callbacks. It
also does not fetch. Props: `questions`, `decisions` (asked after the
questions, each in the host's order), `busy`, `framing` (keyed by record id:
`why`, `unblocks` labels, `recommendedOptionId`), `startIndex` (read once on
mount; defaults to the first open record) and `onadvance`, which receives a
`ProjectInterviewAdvanceDetail` (`index`, `total`, `id`, `kind`, `reason`) on
every move so hosts can persist resume position. The recommended option
(`framing.recommendedOptionId`, else the option's `recommended` flag) is listed
first but never preselected, and question choices keep the Other text box. The
interview only advances after the host re-renders the submitted record with a
non-`open` status (or withdraws it), so a failed save leaves the person on that
question. Skip moves on without calling a callback; Back revisits earlier
records, showing recorded answers read-only. Progress shows the position and
answered count; when no record remains open it shows a completion state,
otherwise a summary that returns to skipped records. Focus moves to each new
record's heading. The entry animation runs only when the browser reports no
reduced-motion preference.

### Canonical project specification

`ProjectSpecificationService` persists one canonical specification per tenant
and qualified project target. Its `cookbook` is validated and canonicalized by
`@happyvertical/smrt-core/cookbook`; `getCookbook()` returns the portable
`Cookbook` from `@happyvertical/smrt-types`, including its `specs` requirements.
`saveForProject({ ...scope, title, summary, cookbook, expectedRevision, actor })`
requires a trusted manager actor. `expectedRevision: null` means create-only;
updates require the currently observed revision. Validation rejects with
`ProjectSpecificationValidationError` (`status: 400`); stale revisions reject
with `ProjectGovernanceConflictError`.

When project creation already owns a transaction, use
`ProjectSpecificationService.create({ db: tx, transaction: 'caller' })` so the
specification rolls back with the project. The default mode owns its transaction.
An active caller tenant must match the target; hosts creating a child project
enter that authorized child tenant context before saving.

### Participant development requests

`ParticipantDevelopmentRequestService.create({ db }).submit()` accepts a trusted
server-authorized participant identity, tenant/project, `requestKey`, type and
description, plus an optional title. Titles are trimmed, limited to 240
characters and stored as `null` when absent or blank. The same optional title
is available through authenticated managed intake.

- `submit` records participant provenance and the initial history in one
  transaction. Replaying the original actor/project/key and payload returns the
  current request, including later edits or withdrawal. Reusing the key with a
  different payload raises `ParticipantDevelopmentRequestConflictError`.
- `update({ tenantId, projectId, requesterId, requestId, type, description, title? })`
  replaces the owner's submitted details and records an edit in history. An
  omitted or blank title clears it.
- `withdraw({ tenantId, projectId, requesterId, requestId })` records a terminal
  `withdrawn` transition and keeps the request and its history.

Both mutations require a direct participant-origin request that is still
submitted and has no linked work, merge or split. A missing request or a scope
mismatch raises `ParticipantDevelopmentRequestUnavailableError`. An owned
request that is ineligible raises `ParticipantDevelopmentRequestStateError`.
Hosts must authorize project participation and supply the verified requester
identity on each call, then return a safe DTO.

Trusted triagers can supply a replacement title through
`DevelopmentRequestService.triage(request, { title, … })`. An omitted or
blank title preserves the current title. The work adapter receives the saved
title and latest request details. Once work is linked, later triage decisions
preserve the request title. Triage serializes against participant
mutations, rejects a withdrawn source or merge target, and keeps withdrawn
requests terminal during work status projection. When binding either service to
a caller-owned transaction, roll it back on a mutation error. A work adapter
that writes to the same database should use that transaction as well. Work
adapters must honor the stable idempotency key for effects outside the
transaction. To accept titled requests, an adapter sets
`verifiesRequestTitle: true` and returns `requestTitle` from the original
creation on every call, including `null` for work created from an untitled
request. Preserve this binding independently of the work item's display
title. If a replay proposes a different title, triage rejects the mismatch
before saving a link. Keep title verification and the original title binding
available for every outstanding work creation in the idempotency namespace.
Existing opaque adapters can still accept untitled requests. Bringing an
outstanding title-aware namespace to an opaque adapter requires reconciling
its external work and local links before switching.

Existing databases must apply the generated migration that relaxes
`development_requests.integration_id` to nullable and adds the specification,
question, decision and history tables before enabling these surfaces. The
title and participant lifecycle migration adds nullable `title` and
`intake_fingerprint` columns. Existing requests remain readable with no title
and retain replay compatibility. Participant split retries also recognize
historical mixed-case UUIDs in split origins and keep the original child and
its history when the occurrence is verifiable. If an existing identical split
has an opaque historical identity, or a sparse occurrence falls outside the
verifiable range, an unverified insertion raises
`ParticipantDevelopmentRequestStateError` and retains the original child and
history. For PostgreSQL and PGlite, an authorized caller supplying the
original spelling of the same tenant UUID can replay an exact historical
identity. New writes use the persisted tenant scope.
Use the existing child to continue the work. If the intended split
requires another identical occurrence, have a project operator reconcile the
existing child's lineage and history before retrying.
Run the normal manifest-based `db:migrate`
and verify schema parity before enabling the updated services. Run
`pnpm --filter @happyvertical/smrt-projects test:postgres` to exercise the
participant lifecycle with the repository's disposable PostgreSQL database
wrapper.

#### Observe committed participant submissions

Trusted server consumers can authorize a tenant/project, then capture a
future-only boundary with
`captureCommittedParticipantSubmissionHead(db, scope)`. Persist that
checkpoint before polling
`readCommittedParticipantSubmissions(db, { scope, checkpoint, limit })`.
The reader emits only history ID, request ID, tenant/project references, and
the initial submission timestamp. Request updates, withdrawals, managed
integration intake, and participant split requests create no submission event
on this surface. The optional `scope.types` narrows by current request type at
observation. Leave it unspecified to observe all direct participant types.

After consuming a full page, persist its `checkpoint`. If a consumer
acknowledges individual rows, use each row's `checkpoint` so a restart resumes
after that row. Use the immutable history ID to deduplicate repeated delivery.
Store checkpoint state on the trusted server, or encrypt and authenticate it
before external transport and bind the exact tenant, project, type selection,
and consumer authority. The reader rejects invalid or incompatible checkpoints.
Retain the last checkpoint on transient failures. Starting from a new head
discards previously unacknowledged history and requires a deliberate decision.

The reader uses PostgreSQL snapshots and the existing append-only history
with no additional schema. Use a separate read-only executor for capture and
polling. Ordinary pooled reads and a transaction with no assigned transaction
ID qualify. Once an executor has an assigned transaction ID, both operations
reject it because its snapshot can include its own uncommitted writes.
The native PostgreSQL guarantee covers the canonical
participant writer's own top-level transaction and a top-level caller-owned
transaction. Savepoint writes fall outside that guarantee because the snapshot
identifies top-level transaction IDs. Keep source history and checkpoints within the transaction ID
epochs that PostgreSQL's 32-bit row `xmin` can distinguish, and keep a checkpoint
on the same database lineage as its source. The reader refuses a checkpoint
whose snapshot is ahead of the current database or spans half an XID epoch.
PGlite also supports the read queries for single-connection tests.

An unchanged database snapshot requires no history query. When the snapshot
changes, the query narrows by tenant, project and request history indexes.
Snapshot visibility is evaluated on candidate history rows. The page limit
bounds returned rows. A changed snapshot can inspect all matching history
after unrelated database writes. Consumers should pace idle polling. A source-level indexed
commit marker would be needed to bound that scan independently of project history.

### Generated work item and pull request routes

`WorkItem` reads use the `/issues` collection route. Pull requests use
`/pullrequests` with their existing UUIDs. Pull request creation and updates
still use the `issues.create` and `issues.update` grants. See the
[work item migration guide](./WORK_ITEMS_MIGRATION.md) for caller updates.

### Constants

`PROJECTS_MODULE_META`, `PROJECTS_UI_SLOTS`

### Key Types

`RepositoryProviderType` (`github | gitlab | bitbucket | azure | forgejo`), `ProjectProviderType` (`github | jira | linear | zenhub | forgejo`), `ProjectStatus`, `SyncStatus`, `SyncOptions`, `SearchFilters`, `CreateIssueInput`, `CreatePRInput`, `MergeMethod`, `IncorporateFeedbackOptions`, `IncorporateFeedbackResult`, `ProjectItem`, `ItemFilters`

### Options Types

`RepositoryOptions`, `IssueOptions`, `PullRequestOptions`, `ProjectOptions`, `CommentOptions`, `LabelOptions`

### Request-scoped repository clients

`withRepositoryClient(scope, client, callback)` binds an `IRepository` SDK
client to one async request. Its `RepositoryClientScope` must exactly match the
repository's provider, owner, name, tenant, and self-hosted `baseUrl`; a
mismatch throws before environment token resolution. The client is not stored
on models or persisted, and the previous scope is restored when the callback
settles. Scoped clients require the repository's tenant context. A global
binding requires the global context. Explicit `withSystemContext()`
authorization can use either binding. Configured repository clients
support context-free services, and an active tenant can use its own
repositories and global repositories. Project boards enforce exact tenant
matching (`assertProjectTenant`): an active tenant may access only its own
boards (not global boards), while context-free services and explicit
`withSystemContext()` calls can access global boards.

```typescript
await withRepositoryClient(
  { provider: 'github', owner: 'org', repo: 'my-app', tenantId },
  installationClient,
  () => repository.sync(),
);
```

## Key Patterns

- **Token config reference**: stores env var name (`tokenConfigKey: 'GITHUB_TOKEN'`), not the token itself. Resolved at runtime from `process.env` or `getModuleConfig()`
- **Living Spec** (`incorporateFeedback()`): AI synthesizes issue comments into updated body. Supports preview mode and `rollback()`
- **Sync throttle**: sync operations skip if called within 5 minutes (override with `{ force: true }`)
- **Provider-agnostic**: GitHub primary, GitLab/Bitbucket/Azure types defined. Uses `@happyvertical/repos` and `@happyvertical/projects` SDK packages
- **Optional label vocabulary**: `issue.suggestLabels(vocabulary)` keeps its free-label generation when no vocabulary or typed decision client is configured. With both, provide a readonly array of `{ name, description? }` or a resolver; each offered label is independently evaluated and only offered labels above 0.5 are returned. An explicit empty vocabulary returns `[]` without a provider call. Names are exact and case-sensitive; vocabulary entries are limited to 64 labels, 128-character names, and 512-character descriptions. Resolver and configured-provider errors propagate.
- **Optional sentiment decisions**: `Comment.getSentiment()` keeps its existing generative behavior until typed decisions are configured. With no registered tools, it sends a bounded comment value to a three-choice decision request. A selected choice must be a unique probability maximum above 0.5; tied or low-probability responses, invalid configured responses, and provider failures reject instead of being silently treated as neutral. This is a routing certainty rule, not a calibrated quality claim.

## Dependencies

- `@happyvertical/smrt-core` -- ORM and code generation
- `@happyvertical/smrt-config` -- configuration loading
- `@happyvertical/smrt-tenancy` -- multi-tenant scoping
- `@happyvertical/smrt-types` -- shared type definitions
- `@happyvertical/repos` -- repository provider SDK
- `@happyvertical/projects` -- project board provider SDK
- Peer: `@happyvertical/smrt-svelte`

## Contributor guide

See [`AGENTS.md`](./AGENTS.md) for package architecture, invariants, validation,
and contributor guidance.

### Structured project questions

`ProjectGovernanceService.createQuestion({ ..., options })` accepts optional
single-choice suggestions (`ProjectQuestionOption`: stable `id`, `label`, optional
`description`, optional boolean `recommended`). Recommendations are presentation
only: creation leaves the question open, with no answer or selection. IDs must be
unique and nonempty; `other` (case insensitive) is reserved and cannot be authored.
`question.getOptions()` appends `{ id: 'other', label: 'Other' }` to structured
questions. Omitting options, or supplying an empty array, keeps the existing
free-text question flow.

`answerQuestion` continues to require a nonempty string `answer`. It additionally
accepts optional `selectedOptionId` and `idempotencyKey`. An explicit selection
must match an offered ID, including `other`; an Other answer requires text. Hosts
should send the chosen label as `answer` for ordinary choices and the person's
text for Other. The generic `ProjectQuestionsAndDecisions` component supplies
these values, uses an unselected radio group, marks recommendations, and always
shows the Other text box. Only explicit form submission invokes `onanswer`.

Existing free-text API clients remain compatible, including when answering a
structured question without a selection: the service stores their answer and
leaves `selectedOptionId` empty. It never guesses an option from text. Existing
questions and immutable history are not rewritten or backfilled. New answer
history has a `getAnswerSelection()` snapshot with answer text, observed revision,
and explicit option ID/label when supplied; older events return `null`.

The optional idempotency key is scoped to a question. After tenant/project and
current owner/manager authorization, an identical actor, answer, selection,
expected revision, and note replays without a new revision or history event.
Reusing the key with different input conflicts. Without a key, the existing
expected-revision conflict behavior applies. Transaction rollback covers both
question and history writes. Hosts retain responsibility for affected-task
reconciliation after persistence and replay.

This additive contract adds `question_options` and `selected_option_id` columns
to `project_questions`, and `answer_selection` to `project_governance_events`.
Consumers must run their normal manifest-driven database migration before using
the new released surface. It introduces no new model or table.

### Project correlation and Durable Attention

Canonical projects can store the same optional `externalProjectRef` on create
or update through the host's normal Project authorization. Set it to `null`
to clear the link. A remote type key is independent of the local project type
registry. Run the normal manifest-driven migration to add the nullable column
to `projects`.

Pass an optional `externalProjectRef` to `ProjectQuestionsService.ask`. The
reference contains `product`, `tenantId`, `projectId`, and an optional
`projectTypeKey` in the destination deployment. It is stored with the question
and returned on reads. The ask authorizer receives the reference alongside the
native target. A request-key retry must provide the same reference, including
omission for an older unlinked question. Run the host's normal manifest-driven
migration to add the nullable column to `project_questions`.

For a system or agent raiser, use `askForAttempt` with a stable `cause` and a
new `attempt` whenever the same cause starts a fresh execution or enters a
new blocking state. Retries reuse both values. Call `supersede` with the
question ID and observed revision when the cause stops blocking. The host
authorizer must allow the distinct `supersede` action. Only open or deferred
questions can be retired by automation, so a human answer can complete its
effect. An identical authorized retry does not produce another history event.

Mount `createProjectQuestionsAttentionSource({ service, resolveProject })` from
`@happyvertical/smrt-projects/questions` in an opted-in durable producer. The
source uses the verified grant's tenant and human subject, then checks the
question's current assignment, pending state, and read permission. For grouped
items, have `resolveProject` check local project access for that subject and
return the matching-tenant project identity. Return `true` for an authorized
projectless question or `null` to omit a question. If the resolver is omitted,
items are projectless. Hosts route IDs prefixed with `project-question-` to
their question handlers and reauthorize the native action for the user who
opens it. A remote reference is a grouping hint which consumers verify against
their own tenant and project permissions.

For a Work and Ergot deployment, upgrade Work's consumer first. Verify that
it can read both v2 feed shapes. Before grouping an item, Work checks the
reference's product and tenant against the active destination and verifies the
viewer's local project access. In Ergot, mount and verify the authorized native
routes for project-backed and projectless questions before setting
`emitExtendedFeed: true`. Keep extended emission disabled while a legacy
consumer still reads that feed. To roll back, disable Ergot's extended emission
before reverting the Work consumer.

## Localization

The pure `@happyvertical/smrt-projects/i18n/catalog` export provides `messageCatalog` with exact English (`en`) and Spanish (`es`) defaults, including package-authored recipe and discovery labels where present. Assemble the catalog into the host's request-local snapshot before rendering or loading lazy components. Importing the catalog does not load Svelte, access a database, change global locale state, or enqueue translations. Host-authored labels, descriptions, and record content remain host-owned.

Date-bearing components use the active locale and accept a `timeZone` display override, defaulting to UTC for stable server/client output. Wire dates and monetary minor units are unchanged.

The catalog also exports pure `fieldEnglishMessages` and `fieldSpanishMessages` for code-owned generated model labels and declared help. Keys use the owning npm identity and exact concrete class/field case (`projects.fields.ClassName.fieldName.label` and `.description`). This display metadata does not change model values, schema defaults, or stored content; explicit/custom presentation keys retain priority in the generated-field renderer.
