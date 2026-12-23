# @happyvertical/smrt-agents

Agent framework for building autonomous actors with lifecycle management, inter-agent messaging, interest-based discovery, scheduling, and multi-tenant bindings.

## Installation

```bash
pnpm add @happyvertical/smrt-agents
```

## Usage

```typescript
import { Agent, type AgentOptions } from '@happyvertical/smrt-agents';
import { smrt } from '@happyvertical/smrt-core';
import { getModuleConfig } from '@happyvertical/smrt-config';

@smrt()
class MyAgent extends Agent {
  protected config = getModuleConfig('my-agent', {
    cronSchedule: '0 2 * * *',
    maxRetries: 3,
  });

  itemsProcessed: number = 0;

  constructor(options: AgentOptions = {}) {
    super({
      ...options,
      interests: {
        objects: {
          Meeting: { filter: { status: 'upcoming' } },
          Document: { filter: { 'type in': ['agenda', 'minutes'] } },
        },
      },
    });
  }

  async validate(): Promise<void> {
    if (!this.config.cronSchedule) throw new Error('cronSchedule required');
  }

  async run(): Promise<void> {
    const items = await this.interesting();
    for (const { type, data } of items) {
      this.logger.info(`Processing ${type}: ${data.id}`);
    }
    this.itemsProcessed = items.length;
    await this.save();
  }
}

const agent = new MyAgent({ name: 'my-agent' });
await agent.execute(); // initialize() -> validate() -> run() -> shutdown()
```

If you are running a single-agent CLI or script and want built-in
`SIGTERM`/`SIGINT` handling, pass `manageProcessSignals: true` to the
constructor. Multi-agent hosts should leave that off and coordinate process
shutdown themselves.

## Scheduled Methods Vs Operator Actions

Use scheduled agent methods for the regular, repeatable maintenance path: the
work that should happen automatically every time the schedule fires. Keep those
methods idempotent and safe to rerun.

When operators need a composite catch-up or repair flow, expose that as an
explicit method such as `forage()`, `backfill()`, or `rebuildIndex()` instead of
overloading `run()` with manual-only behavior. Those operator actions can still
be enqueued through `@happyvertical/smrt-jobs`, but they should remain distinct
from the normal scheduled loop so it stays obvious which work is automatic and
which work is an intentional intervention.

Scheduled methods must be background-eligible: `Agent` marks `run()`; mark any
other with `@backgroundEligible()` from `@happyvertical/smrt-jobs`.

## Data query `like` is literal

On generic smrt collection and content surfaces a `like` filter matches its value as a
substring; `%`, `_` and `\` are ordinary characters.

[Upgrade note](../../docs/content/access-hardening-migration.md#search-text):
callers that sent wildcards (`%council%`) must send the text alone (`council`). Prefix and suffix patterns are no longer expressible here. The
generated REST `[like]` operator is unchanged, as are surfaces that run their
own query. The report surface is one: its `like` still takes SQL wildcards,
because stored report saved views and export snapshots depend on them.

## Schema-driven settings

Agent packages can declare portable, non-secret settings without shipping a
custom admin component. The manifest preserves the versioned schema and the
agent admin shell renders `AgentSettingsForm` as a fallback.

```typescript
static override uiSlots = {
  notifications: {
    id: 'notifications',
    label: 'Notifications',
    scope: 'persona',
    settingsSchema: {
      version: 1,
      fields: [
        {
          id: 'minimumSeverity',
          label: 'Minimum severity',
          type: 'select',
          options: [
            { value: 'info', label: 'Info' },
            { value: 'urgent', label: 'Urgent only' },
          ],
        },
      ],
    },
  },
} satisfies AgentUISlots;
```

`scope: 'persona'` persists under `AgentOptions.personaId`; `scope: 'agent'`
uses a saved Agent row id. An omitted scope chooses the persona when present and
otherwise preserves legacy Agent-row behavior. Credentials should not
be modeled as settings fields—use a package-specific write-only server boundary
such as `MessagingSettingsService`.

## API

### Main Export (`@happyvertical/smrt-agents`)

| Export | Description |
|--------|------------|
| `Agent` | Base agent class with lifecycle and interests |
| `AgentOptions` | Constructor options type |
| `AgentStatusType` | Status enum: idle/initializing/running/error/shutdown |
| `AgentConfig` | DB-persisted agent configuration model |
| `AgentConfigCollection` | Collection for AgentConfig |
| `AgentSchedule` | Cron-based schedule model (`_smrt_agent_schedules`) |
| `AgentScheduleCollection` | Collection for AgentSchedule |
| `ScheduleStatus` | Schedule status type |
| `TenantAgent` | Agent-to-tenant junction with hierarchy resolution |
| `TenantAgentCollection` | Collection for TenantAgent |
| `TenantAgentStatus` | Tenant agent status type |
| `ResolvedAgentAvailability` | Resolved availability after hierarchy walk |
| `mergeFilters` | Combine interest filters |
| `normalizeSort` | Normalize sort expressions |
| `InterestOptions` | Interest configuration type |
| `InterestFilter` | Filter definition type |
| `InterestResult` | Discovery result type |
| `ObjectInterestConfig` | Per-object interest config type |
| `ObjectFilter` | Object filter type |
| `InterestHandlerFn` | Interest handler function type |
| `AsyncQualifierFn` | Async post-filter qualifier type |
| `QueryFn` | Query function type |
| `AgentWithInterestsOptions` | Agent options with interests |
| `createReportDataSurfaceTools` | Principal-bound report discovery, query, lifecycle, drilldown, and export tools |
| `ReportDataSurfaceToolsOptions` | Server-owned report catalog and application-host seams |
| `createSmrtCollectionDataSurfaceDefinition` | Generic registry-driven `SmrtObject` collection → `DataSurfaceDefinition` adapter, with field-policy redaction and offset/cursor paging |
| `buildDataQuerySchemaForClass` | Memoized `DataQuerySchema` derived from `ObjectRegistry` field metadata for an arbitrary registered class |
| `executeSmrtCollectionQuery` | Bounded `DataQueryRequest` execution against any `list`/`count`/`facets`-shaped collection |
| `CreateSmrtCollectionDataSurfaceOptions` | Options for `createSmrtCollectionDataSurfaceDefinition` |
| `SmrtCollectionQueryCollection` | Structural collection interface the generic adapter executes against |
| `SmrtCollectionQueryScope` | Trusted, server-derived scope conditions for the generic adapter |
| `SmrtCollectionDataSurfaceAction` | Declarative row/bulk action catalog entry surfaced via `metadata.actionCatalog` |
| `PrincipalBinding` / `PrincipalRun` | `executeAsPrincipal` binding and run handle. Optional server-set `sessionId`, `credentialKind` (`PrincipalCredentialKind`), and `bindingMetadata` pass through to the run (`run.context.sessionId`, `run.credentialKind`, frozen `run.bindingMetadata`). Set them from verified server auth state, never browser input; they never affect `allowedTools` or permissions |

### Summary Discovery

`createDataSurfaceTools({ surfaces, discoverDetail: 'summary' })` makes
`data.discover` return one small entry per readable surface — `id`, `label`
(its first non-empty line, falling back to the id), the first non-empty line of
`description` bounded to 160 characters with an ellipsis, and an optional
`rowCountHint` — instead of the full field, metadata, `supports`, and `limits`
descriptor. The model then calls `data.inspect` for one surface's fields and
operators, so **summary mode assumes the principal's allow-list includes
`data.inspect`**; a host that grants `data.discover` and `data.query` without
it should keep full mode. The default, `discoverDetail: 'full'`, is unchanged
(byte-identical when no `rowCountHint` is set); catalog filtering,
permissions, the `discover` audit entry, failures, and `data.query` behave the
same in both modes, and `data.inspect` always returns the full descriptor.

`DataSurfaceDefinition.rowCountHint` (also accepted by
`createSmrtCollectionDataSurfaceDefinition()`, report definitions, and
`@happyvertical/smrt-content`'s `createContentListDataSurfaceDefinition()`) is
a host-supplied size hint: a non-negative safe integer or a single-line label
of at most 32 characters such as `"~2k"`. It is never computed by querying.
Invalid values are omitted (see `normalizeDataSurfaceRowCountHint()`) without
failing discovery: labels with control, format (bidi, zero-width, BOM, soft
hyphen, tag), or line/paragraph-separator characters, or with nothing
visible. Valid hints also appear in full descriptors.

The same hint is shown to **every principal who can read the surface**, so it
must not encode a tenant- or principal-specific count. Use a coarse, static
label (`"thousands"`, `"~2k"`), never a live per-tenant total. Likewise, the
first non-empty line of `description` is model-facing text in every summary:
keep it free of secrets, internal identifiers, and instructions to the model.
For the summary `label` and `description`, CR, LF, VT, FF, NEL, U+2028, and
U+2029 are line breaks, format characters are removed, and other control
characters become spaces. Full descriptors keep the host's text unchanged.

### Report Data-Surface Tools

`createReportDataSurfaceTools()` combines the generic read-only data-surface
tools with `reports.query`, `reports.refresh`, `reports.drilldown`, and
`reports.export`. Configure report constructors and all transport/action seams
on the server. Queries inherit authority exclusively from the live
`PrincipalRun`; visible commands require an exact browser acknowledgement, and
refresh/export retain application-owned authorization and audit hosts.
Discovery preserves each visible report field's kind, WHERE/HAVING filter
scope, and capabilities, plus the currently available report actions. When an
authenticated database is present, silent and visible reads return the
tenant-safe lifecycle-derived freshness state (including stale or
lock-skipped materializations). Advertised actions are filtered by the live
principal's tool allow-list and effective permissions; action hosts still
reauthorize before mutation.

### Generic SmrtObject Collection Data-Surface

`createSmrtCollectionDataSurfaceDefinition()` builds a `DataSurfaceDefinition`
for an arbitrary registered `SmrtObject` collection (events, ad zones,
schedules, social accounts, meetings, tasks, …), not just `Content`:

```typescript
const definition = await createSmrtCollectionDataSurfaceDefinition({
  qualifiedName: '@myapp/events:Event',
  collectionName: 'events', // permission-catalog collection
  collection: async ({ principal }) => getEventsCollection(principal.tenantId),
  scope: ({ principal }) => ({ tenantId: principal.tenantId }),
  actions: [{ id: 'cancel', label: 'Cancel', requiresConfirmation: true }],
});
```

The schema is derived from `ObjectRegistry.getAllFields()`: `sensitive` and
`readPermission`-gated fields, transient/non-column-backed fields, the
class's configured tenant field (from `@TenantScoped()`; unscoped classes get
no tenant field exclusion or scoping at all), and internal `_`-prefixed
fields are never declared — the same field-policy boundary
`@happyvertical/smrt-content`'s ContentList adapter enforces. A host-supplied
`schema` override is intersected with this same registry-derived exclusion
set, so it can only narrow, never widen, what is advertised. Execution ANDs
the tenant read scope and the application `scope` into every branch of the
caller's filter (`all`/`any`/`not`/condition, lowered to bounded
disjunctive-normal-form `where` conditions), supports both offset and
opaque-cursor paging, and never hydrates the full collection. An explicit,
normalized-empty application `scope` denies all rows and short-circuits
without calling the collection.

A field with a scanner-declared closed set — a TypeScript `enum` or
string/number literal-union type, carried as the registry field's `enum` —
gets those members as its data-query `values` (#4381), so `data.inspect` and
`data.discover` show them. Because the ORM does not validate enums on save,
stored rows may predate or escape the declaration, so derived values are
advisory by default (`valuesEnforced: false` in the descriptor) and filters on
other values keep working. Set `enforceDerivedValues: true` once the stored
data is known to match; `data.query` then rejects a filter value outside the
set and the descriptor reports `valuesEnforced: true`. Values come only from
the declaration, never from rows. A declaration outside the core bounds (more
than 100 members, an over-long or unsafe member, a type mismatch) yields no
values at all, since a partial list would read as complete: advisory surfaces
log a `@happyvertical/logger` warning naming the class and field, and with
`enforceDerivedValues: true` the schema build throws. Id fields never carry
values. A `schema` override declares its own `values` (enforced unless it sets
`valuesEnforced: false`).

Cursors are opaque and bound to the exact query: they encode `{ binding,
offset }`, where `binding` fingerprints the normalized request (filter, sort,
projection) plus the merged tenant/application scope, so a cursor from a
different query, filter, sort, or tenant is rejected rather than silently
misapplied. `facets` support defaults from the collection's shape
(`typeof collection.facets === 'function'` for a static collection; `true`
for a resolver-backed one, which must set `facets: false` if its resolved
collection lacks `facets()`). Because `SmrtCollectionQueryCollection` is
structural, the adapter cannot read a host collection's own row-limit cap —
set `maxPageLimit` at or below that cap, or a clamped page is detected and
reported via a result warning rather than corrected. See
`src/smrt-collection-data-surface.ts` for the full contract and
`docs/data-surface-conformance.md` for the integration checklist.

### Server Export (`@happyvertical/smrt-agents/server`)

`createDataSurfaceActionAdapter()` provides server-only preview and confirmed
apply orchestration for the `smrt-ui` data-surface action contract. Browser
selections and action payloads are hints, never authority: each action declares
its input validator, confirmation policy, principal tool/RBAC operation, fresh
authorization and row-eligibility checks, and foreground or injected-background
execution.

Preview issues a short-lived opaque token bound to the principal, tenant,
surface/action, selection, query fingerprint, and revision. Apply verifies that
binding for confirmation-required actions and repeats its principal-bound checks
before returning accepted, skipped, and failed row outcomes. Actions declared
with `confirmation: 'none'` may apply directly with an idempotency key; every
other apply must include its current preview token. Callers must supply a durable
shared `DataSurfaceActionStateStore` with atomic token and idempotency operations.
`createSqlDataSurfaceActionStateStore()` uses the application's migrated smrt
database; token consumption and apply reservation commit together, while
preview tokens and reservation owner nonces are stored as hashes. An
orphaned reservation is never expired or retried automatically because its
external effects may be unknown. A host may only reconcile it to a terminal
result through `reconcileIdempotency()` after the configured live-authority
callback accepts evidence for the exact request fingerprint and reservation
timestamp. `InMemoryDataSurfaceActionStateStore` is for single-process test
harnesses only.

An action may declare an optional `visibleTo({ run, descriptor, action })`
seam (sync or async) for a per-principal gate the RBAC catalog does not express.
The adapter evaluates it before the descriptor/map consistency check: a false,
non-`true`, throwing, or rejecting result refuses `denied` (fail closed), while an
action id the surface does not define still refuses `unsupported`. The
distinction is deliberate and truthful: `denied` tells the caller the action
exists but is not theirs, so hosts that must not reveal existence should keep
the action out of the surface instead. A describe-style read should return
`visibleDataSurfaceDescriptor(run, surface)`, which drops hidden actions from the
descriptor. Without the seam behaviour is unchanged.

`createJobsDataSurfaceBackgroundQueue()` persists a versioned envelope in
`@happyvertical/smrt-jobs`. The envelope contains the request and a non-secret
principal reference, never permission snapshots or confirmation-token secrets.
Register the same stable handler ID in every worker process and configure the
adapter with that `backgroundHandlerId` and a server-only
`deferredEnvelopeSigningKey` of at least 32 bytes. The key authenticates every
persisted envelope field and is never added to the job payload. Worker delivery calls
`adapter.executeDeferred()`, which resolves current principal authority again
before mutation. The original `job.run()` callback remains available for
in-process queue adapters.

`createDataSurfaceActionRouteHandlers()` wires a SvelteKit (or any Web
`Request`/`Response`) route to the adapter: it resolves the principal per
request, parses the body, and maps every refusal reason to an HTTP status.
`resolveBulkExplicitIds()` expands a browser-supplied anchor row id into a
full bulk selection server-side (e.g. "every reference photo for this
performer") so one idempotency key covers the whole set. See
[`docs/data-surface-sveltekit-wiring.md`](../../docs/data-surface-sveltekit-wiring.md)
for the full route → principal → action → queue wiring guide, including the
refusal-to-status table.

### UI Export (`@happyvertical/smrt-agents/ui`)

| Export | Description |
|--------|------------|
| `AgentUIRegistry` | Singleton registry for agent admin panels |
| `createUIRegistry` | Factory for UI registries |
| `AgentUISlot` | UI slot definition type |
| `AgentUISlots` | Map of UI slots |
| `AgentSettingsSchema` | Versioned fallback settings form contract |
| `AgentAdminRoute` | Admin route metadata (path, component, load) |
| `AgentAdminExport` | Agent admin module export shape |
| `AgentAdminNavItem` | Navigation item for admin sidebar |
| `AgentAdminRootProps` | Props for admin root component |
| `AdminPanelBaseProps` | Props for admin panel components |
| `AgentManifestInfo` | Agent manifest metadata |
| `AgentRouteLoadContext` | Normalized SvelteKit load context |
| `AgentRouteLoadFn` | Server load function type |
| `AgentUIComponentRegistry` | Component registry type |
| `ComponentType` | Generic component type |

### Vite Export (`@happyvertical/smrt-agents/vite`)

| Export | Description |
|--------|------------|
| `vitePluginAgentRoutes` | Vite plugin for `virtual:smrt-agent-registrations` |
| `AgentRoutesPluginOptions` | Plugin options type |

## Dependencies

- `@happyvertical/smrt-core` -- ORM base classes
- `@happyvertical/smrt-config` -- Configuration management
- `@happyvertical/smrt-tenancy` -- Multi-tenant context
- `@happyvertical/ai` -- AI client (SDK)
- `@happyvertical/files` -- Filesystem utilities (SDK)
- `@happyvertical/utils` -- Shared utilities (SDK)
- `@happyvertical/smrt-ui` -- UI runtime (i18n client, primitives, module registry) for the optional `./svelte` components, including the agent-admin shells (`AgentAdminPanel`, `AgentAdminTabs`, `AgentSettingsShell`) that moved here from smrt-svelte in #1589
- Peer (optional): `svelte`
