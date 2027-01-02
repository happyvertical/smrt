# @happyvertical/smrt-projects

[Start here for SMRT app work](https://github.com/happyvertical/smrt/blob/main/agents/start-app.md) for starter, Cookbook, and shell orientation.

Provider-agnostic project management plus the managed-application delivery
control plane. Repository and board providers remain canonical; managed apps
only receive scoped Project Integration credentials and provider-neutral
request/delivery projections.

## Managed application delivery (#1949)

- `ProjectIntegration` stores capability grants and a sensitive credential
  hash; the raw credential is returned once by
  `ProjectIntegrationCollection.provision()`/`rotate()` and is never persisted.
  Provisioning, rotation, and revocation are append-only audited.
- The stable requester identity is supplied when authenticating
  `ManagedProjectClient`; request reads are always restricted to that requester
  and integration.
- `DevelopmentRequest` preserves evidence, origin, discussion, visibility, and
  lifecycle history. `ManagedProjectClient` owns managed intake and
  `DevelopmentRequestService` adds internal triage and work projection.
- `DevelopmentRequestWorkLink` connects zero-to-many provider-neutral work
  items. Canonical status stays on the link and drives request lifecycle
  projection without granting the managed app provider credentials.
- `ProjectDeliveryEvent` is idempotent per integration key and sequenced for
  replay. Preview decisions flow through the control-plane adapter, never
  directly to repository providers.
- `AssistanceRequest` preserves conversational intake before lossless routing
  to Support, Development, or both. `smrt-support` supplies the concrete
  `ProjectAssistanceSupportAdapter`.
- `ManagedProjectClient` deliberately exposes no repository or board client;
  delivery and assistance use separate capability-gated service facades.

## Shared Professional Service evidence (#1955, #3288)

`ServiceTimeEntry`, `ServiceChargeSnapshot`, `ServiceCompensationSnapshot`,
their collections, and `ServiceEvidenceService` are owned by
`@happyvertical/smrt-timesheets` (#3288) and **re-exported** here unchanged,
on the unchanged `service_time_entries` / snapshot tables. Do not reintroduce
a projects subclass: a third same-named class on the table breaks the
single-table-family resolution (see `packages/timesheets/AGENTS.md`).
`caseId` / `specialistId` exist only on smrt-support's subtype;
`SubscriptionServiceCommercialResolver` reads them duck-typed when a support
entry is priced. It prices client work through `smrt-subscriptions` (#1925);
provider compensation remains a separate resolver and snapshot. The
time-entry Svelte components are re-exported from smrt-timesheets too. See
`SERVICE_TIME_MIGRATION.md`.

## Questions and waiting (`./questions`, #6017)

`@happyvertical/smrt-projects/questions` registers only `ProjectQuestion`,
`ProjectDecision`, `ProjectGovernanceEvent`, `ProjectWaitingItem` and
`ProjectQuestionEffect`. A host that must not migrate the rest lists
`'@happyvertical/smrt-projects/questions'` in `consumer.packages` and never
imports the package root. After changing one of these models, rebuild and run
`node scripts/questions-manifest.mjs --write`, then rebuild.
The checked-in subset records the model and recipe shape. The build supplies
the release version for the exported manifest and runtime registration.

`ProjectQuestionsService` (ask, get, list, count, answer, retryEffect, dismiss,
reopen, assign, history) is the only operation layer; REST, MCP, CLI and UI
adapters call it and map errors with `projectQuestionErrorCode()`.

`PROJECT_QUESTION_OPERATIONS` (`questions/operations.ts`) is the one registry
for the surfaces; add an operation there. `createProjectQuestionSurface({
service, permit, around? })` gives `rest()`, `mcpTools()` and `toolScopes()`;
`runProjectQuestionCommand()` turns CLI words into a tool call. Hosts mount
them: nothing is registered by default, `permit` must return `true`, tenant and
actor come only from the host, and the host owns cookie origin checks.

- Fails closed: every call needs the host `authorize` to return `true`; `list`
  and `count` also accept a scope object, and no per-item check follows.
- Media is stored only after `resolveAsset` confirms the tenant owns it.
- `onAnswer` runs once, after commit, for an authored option (never free text or
  "other"). A replay never runs it. A failed or unfinished effect runs again
  only through `retryEffect`, so the callback must be idempotent on `effectId`.
  A confirmed answer or replay can return without `effect` if post-commit
  read-back is unavailable; reload the question to confirm the effect state.
- `reopen` cancels unfinished effects, refuses one a runner still holds (even
  past its lease; `retryEffect` finishes it) and does not undo a completed one.
  A late success is still recorded, so `previouslyApplied` stays true.
- A list scope may narrow by `visibility`; `ask` authorization receives the
  visibility, waiting flag and spend. An answer request key replays only while
  the question is still at the revision that answer produced.

`ProjectInterview` and `ProjectQuestionsAndDecisions` let an agent propose values
only when a host sets `webmcp` (`proposal-forms.ts`, #6679). Off must render
exactly as before; nothing may apply, submit or confirm for the person.

Screens (`./svelte/questions`): card, review modal, home stepper and waiting
list. A host calls `setProjectQuestionsHost({ client, resolveMediaUrl })`, with
`createProjectQuestionsRestClient({ basePath })` where `rest()` is mounted.
Imports from the server side are type-only. Every action is a registry
operation; media loads only from a URL the host resolver returned, and `can`
only hides controls (the server authorizes).
Questions and Waiting defer offset paging during a local write, discarding an
in-flight page and resuming with the current matching count after it settles.

Recipe `projects.questions` (`src/recipes.ts`): Questions and Waiting entries
with badge counts, the `question-stepper` widget and `ProjectQuestionList` /
`ProjectWaitingList` route surfaces. Hosts pass `CookbookApp` the badge source
`createProjectQuestionBadgeSource(() => client)` and call its `refresh()` from
the host `onchange`. The planner catalog omits it: its models are closed to
generated CRUD.

Every screen mounts `ProjectQuestionTools`: one WebMCP tool per registry
operation (including `ask`, which has no screen control), registered once per
page. Writes (`confirmation: 'user'`) wait for the person's confirmation.
A Provider's `webmcp.effects` narrows them; `webmcp={false}` does not turn them
off (it covers generated UI tools). Host fields: `agentTools: false` turns tools off; `confirmToolWrite` replaces the
dialog and is only for a runtime that already asks. `./questions/operations` and
`./questions/cli` import nothing that registers a model. A screen action added
without REST, MCP, CLI and WebMCP fails `project-questions-surface.test.ts`.

## Project types (#6252)

`Project.projectTypeKey` selects a host preset; `kind` classifies the project
and governance `projectType` names its SMRT class. Configuration changes
require a host-authorized tenant registry. Header edits preserve the stored
selection, including an unknown selection. See [Project types and capabilities](PROJECT_TYPES.md)
for the pure registry entry point, override storage, and operation permissions.

## Models

| Model | Key Fields | Notes |
|-------|-----------|-------|
| **Repository** | `owner`, `name`, `providerType`, `tokenConfigKey`, `archived`, `lastPushedAt`, `openPullRequestCount`, `ciState`, `latestReleaseTag/Date/Url`, `lastObservedAt`, `missingSince` | `sync()`, `getIssues()`, `getPullRequests()`. Unique per (tenant, provider, owner, name); independent of any project |
| **ProjectRepository** | `projectId` (FK), `repositoryId` (FK), `role` (primary\|shared-library\|infrastructure), `tenantId` | Many-to-many link, one row per (project, repository); table `project_repositories` |
| **WorkItem** | `repositoryId` (optional FK), `projectId` (optional FK), `number`, `title`, `body`, `state`, `labels[]` | `incorporateFeedback()`, `rollback()`, `suggestLabels()` |
| **PullRequest** | `headRef`, `baseRef`, `merged`, `draft` | Separate forge record. `summarize()`, `merge()` |
| **Project** | `title`, `kind`, `tenantId`, `parentId`, `lifecycleState` | Canonical UUID and same-tenant hierarchy. |
| **ProjectBoard** | canonical `projectId` FK, opaque `providerProjectId`, `tenantId`, `isDefault`, provider sync metadata | Configured by trusted server code; Project commands keep their permissions and delegate to a sole or unique default board. |
| **ProjectQuestion** | polymorphic project target, `prompt`, `answer`, owner, `status`, `revision` | Owner question lifecycle; mutate through `ProjectGovernanceService`. |
| **ProjectDecision** | polymorphic project target, options, `outcome`, `rationale`, owner, `status`, `revision` | Project choice lifecycle; mutate through `ProjectGovernanceService`. |
| **ProjectGovernanceEvent** | question/decision target, actor, action, status, revision | Immutable lifecycle history. |
| **ProjectWaitingItem** | `questionId`, `urgency`, `brief`, `recommendation`, `spendAmountMinor` (minor units) | One per waiting question. |
| **ProjectQuestionEffect** | `questionId`, `answerRevision`, `status`, `attempts`, claim | Durable state of an answer's host effect. |
| **Comment** | `workItemId` or `pullRequestId` (FK), `body`, `author` | Tenant-scoped discussion and AI analysis support |
| **Label** | `repositoryId` (optional FK), `projectId` (optional FK), `name`, `color` | Scope: repository, project, or neither |

## Key Patterns

- **Organization sync (#4905)**: `RepositoryCollection.syncOrganization({ owner, tokenConfigKey, tenantId?, force?, throttleMs?, lister? })` lists the owner through `@happyvertical/repos` `listOrganizationRepositories` (needs >= 0.111.11), upserts one `Repository` per listed repo, sets `archived` and the activity snapshot (`lastPushedAt`, `openPullRequestCount`, `ciState` of the default-branch head, `latestRelease*`), and sets `missingSince` on same-owner rows no longer listed (cleared if they return; an empty listing withholds vanish detection). Throttled by the newest `lastObservedAt` (`SYNC_THROTTLE_MS`); `force` bypasses. Opens no transaction, so a failed run leaves earlier rows saved and a rerun converges. Works with a read-only token named by `tokenConfigKey`; run it from a scheduled job. `listActive()` hides archived and missing rows. Repositories outside the org are added with `getOrCreate(owner, name)` and are never touched by another owner's sync. The default `lister` is injectable; tests stub it. Project links (H2) attach by repository id and must not change the unique key. Scope: the ambient tenant (or `tenantId`); with no tenant context only null-tenant rows are touched. `lastObservedAt` is stamped only when a pass completes. Owner/name match case-insensitively. Migration: `db:migrate` adds the columns and a unique index `repositories_tenant_provider_owner_name_key`; databases that already hold duplicate (tenant, provider, owner, name) rows must dedupe them first or the index fails. NULL-tenant rows are not DB-unique (SQL NULL semantics); the service dedupes them.

- **Project kind and repository links (#4906)**: `Project.kind` is `client | product | internal` (`PROJECT_KINDS`), nullable and unset for existing projects; `db:migrate` adds one nullable column and needs no backfill. `ProjectRepositoryCollection` (a `SmrtJunction`, left `projectId`, right `repositoryId`) offers `link(projectId, repositoryId, role?)` (idempotent; relinking changes the role, never duplicates), `unlink()`, `repositoriesOfProject(projectId, repositories, role?)`, `projectsOfRepository(repositoryId, projects, role?)`, and `unassignedRepositories(repositories)` (no link at all). The helpers take the target collection so reads stay in the caller's tenant/db scope. Links attach by id and leave the Repository unique key alone. Migration: `db:migrate` creates `project_repositories` with unique `(project_id, repository_id)`.

- **Work item storage (#6276)**: tenant-required UUID, optional project and
  repository. An item with neither stands alone. `Issue` and its collection
  are aliases. Repository-less actions run locally. Back up, apply the schema,
  and run [the additive migration](WORK_ITEMS_MIGRATION.md) before restarting
  writers. Origins map opaque authority-local IDs. Claim canonical mutations
  with `WorkItemCollection.getForMutation()` inside the transaction that writes
  the operation's effects.

- **Project board upgrade (#6251)**: after `smrt db:migrate`, run `migrateProjectBoards(db)` before restarting writers. See the [migration and rollback instructions](README.md#existing-databases). Keep the tracker metadata in `ProjectBoard` and use the canonical UUID for domain/repository links.

- **Token config reference**: stores env var name (`tokenConfigKey: 'GITHUB_TOKEN'`), not the token itself. Resolved at runtime from `process.env` or `getModuleConfig()`
- **Living spec** (`incorporateFeedback()`): AI synthesizes issue comments into updated body. Supports preview mode and `rollback()`. Prompt `projects.issue.incorporateFeedback` declares tier `great` (persisted synthesis, #4755 rule in `../prompts/AGENTS.md`); `do()` binds it, while a configured same-named profile's provider path runs that profile instead
- **Provider-agnostic**: GitHub primary, GitLab/Bitbucket/Azure planned. Uses `@happyvertical/repos` and `@happyvertical/projects` SDK packages

## Collection Methods

All collections provide: `discover({ repository, filters })`, `findByRepository(repoId)`, `findOpen(repoId?)`, `batchSync(repository)`.

## Gotchas

- **Money is integer minor units** (cents) — `$19.99` is `1999`.
  `ServiceChargeSnapshot.amount` and `ServiceCompensationSnapshot.amount`
  (declared in smrt-timesheets)
  initialize `= 0`, never `= 0.0`: the integer literal is what maps them to
  INTEGER columns (BIGINT on fresh PostgreSQL/DuckDB databases; #2401, #2373). The two convert as a pair — the delivery margin is
  `charge - compensation`, an exact integer subtraction with no tolerance —
  and both are fed verbatim by `CommercialSnapshot.amount`, so a resolver that
  returns major units is wrong on every engine: snapshot `save()` refuses a
  fractional value (`19.99`) on SQLite and PostgreSQL alike, but a whole
  major-unit value (`150` for $150.00) is a valid integer and is stored
  100× too small. `pnpm --filter @happyvertical/smrt-timesheets
  test:postgres` is the lane that holds the line (moved with the snapshots in
  #3288).
- **UI formats by dividing, never by `toFixed`**: `formatCurrency()` and
  `ServiceEvidenceList`'s `money()` scale back to major units using the
  currency's own minor-unit exponent, so zero-decimal currencies (JPY, KRW) are
  not divided.
- **Migrating an existing database**: `preflightProjectsMoneyMinorUnits(db)`
  reports which columns still hold major units and which rows would be rounded
  or exceed JavaScript's safe-integer range; `migrateProjectsMoneyToMinorUnits(db)` converts them
  (idempotent via `_smrt_backfills`). On SQLite the values are rescaled but the
  declared type needs the table-rebuild path (#2370). Fresh PostgreSQL/DuckDB
  INTEGER columns are BIGINT and hydration rejects values outside JavaScript's
  safe-integer range; existing PostgreSQL `int4` columns require #2424.
- **SDK dependency**: requires `@happyvertical/repos` and `@happyvertical/projects` from SDK
- **tokenConfigKey not tokenValue**: never store actual tokens in the database
- **synthesisCount tracks incorporateFeedback calls**: incremented on each apply
