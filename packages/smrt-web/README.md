# @happyvertical/smrt-web

Framework-agnostic browser data runtime for generated smrt REST collections. It
turns manifest-generated collection definitions into cached, reactive,
optimistic client collections while keeping the underlying data engine behind a
smrt-owned public contract.

Use it for browser-side collection state, shared request deduplication, offline
writes, persisted read caches, and live invalidation. Svelte bindings live in
[`@happyvertical/smrt-svelte/web`](../smrt-svelte/README.md).

For a shared application owner, use `createApplicationData(scope)`. It binds
collections and named service views to one authority context. The
[application data guide](agents/application-data.md) covers authorized SSR
seeds, live rechecks, destination preload, inspection, public offline snapshots
and local execution. The [Svelte browser fixture](../smrt-svelte/e2e/application-data/README.md)
demonstrates the server-to-client handoff and navigation.

For an installed app, [select the available capabilities](agents/shell-capabilities.md)
with `resolveShellCapabilities()`. Use [`createShellConnections()`](agents/application-data.md#shell-connections)
to manage one authorized installation, user and tenant at a time.
For a user-selected HTTPS API, [verify the saved server](agents/application-data.md#saved-https-servers)
with `createShellServerDiscovery()` before authenticating. Keep
[trusted shell drafts](agents/offline-outbox.md#trusted-shell-drafts) separate
from disposable caches with `createShellOutbox()`. Only the trusted packaged
client may open native attachments or authorize sends.

After building the workspace and installing Playwright Chromium, run
`node scripts/verify-packed-shell.mjs` from the repository root. Set
`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to use an existing Chromium executable.
The smoke test exercises the packed shell API, tenant switching, reload and
a pending submission delivered once after retry.

Query-backed surfaces can use `createSmrtWebQuery(collection, transport)` to
fetch one canonical bounded page. Visible runs update state; `background`,
`prefetch`, and `silent` runs stay out of visible state. The controller keeps
stale rows available while refreshing, cancels superseded visible runs, and can
attach a query-scoped live subscription.

Data-surface actions use `executeSmrtWebDataSurfaceAction(transport, request)`.
Its request carries the server-issued revision and, for apply, an idempotency
key; the browser normalizer rejects malformed, oversized, or mismatched
preview/apply results before they reach UI state. The authenticated server still
derives authority and validates confirmation tokens.

## Installation

```bash
pnpm add @happyvertical/smrt-web
```

## Quick start

smrt's Vite plugin emits collection definitions through the
`@happyvertical/smrt-virt-web` virtual module:

```ts
import {
  createSmrtCollection,
  createSmrtWebClient,
} from '@happyvertical/smrt-web';
import { getCollectionDefinition } from '@happyvertical/smrt-virt-web';

const client = createSmrtWebClient();
const products = createSmrtCollection(
  getCollectionDefinition('products'),
  { basePath: '/api/v1', client },
);

await products.preload();
console.log(products.toArray);

const transaction = products.insert({
  id: crypto.randomUUID(),
  name: 'New product',
});
await transaction.isPersisted.promise;
```

Pass the same `client` to related collections for shared cache identity,
in-flight request deduplication, and relationship-derived invalidation.

## Data behavior

- Reads are stale-while-revalidate; `staleTimeMs` defaults to 30 seconds.
- Concurrent identical reads coalesce into one network request.
- Inserts are optimistic and roll back if persistence fails.
- `initialData` seeds SSR-hydrated rows without a duplicate first-render fetch.
- Public rows are plain DTOs; data-engine types and virtual fields do not cross
  the package boundary.

## Optional capabilities

Capabilities are opt-in per collection and run through a stable lifecycle seam.
A collection without them preserves the basic runtime behavior.

### Durable offline writes

```ts
import { offlineOutbox } from '@happyvertical/smrt-web';

const products = createSmrtCollection(definition, {
  capabilities: [
    offlineOutbox({
      object: definition,
      namespace: {
        apiBase: '/api',
        tenantId,
        identityId: userId,
        manifestHash,
      },
      syncApplyBasePath: '/api',
    }),
  ],
});
```

The IndexedDB outbox replays FIFO through the generated sync-apply contract.
Client UUIDs and idempotent strict inserts reconcile the optimistic row instead
of creating a second server identity. Web Locks elect one replay leader across
tabs when supported.

### Offline writes through your own server operation

When a model's generated write verbs are closed because a permission-gated
service owns its write rules, replay through that operation instead of
`sync/apply`. Pass `transport` to `offlineOutbox()` for a collection, or use
`offlineCommandQueue()` for writes with no collection:

```ts
import {
  dataSurfaceActionCommandTransport,
  offlineCommandQueue,
} from '@happyvertical/smrt-web';

const punches = offlineCommandQueue({
  name: 'clock_in',
  namespace, // the same DurableStoreKey as the app's other outboxes
  transport: dataSurfaceActionCommandTransport({
    transport: actionTransport, // the surface's online action transport
    request: (command) => ({
      identity: descriptor.identity,
      actionId: 'clock-in',
      expectedRevision: currentRevision(), // read at first replay, then pinned
      selection: { scope: 'current-page' },
      payload: command.payload,
    }),
  }),
});

const itemId = await punches.enqueue({ payload: { note } });
if (!itemId) {
  // Not captured durably (no IndexedDB): perform the action online instead.
}
```

Each replay carries the write's durable `idempotencyKey`, which the server
operation must dedupe on. Each route replays FIFO under its own cross-tab
leader, with the same backoff and `pending → uploading → synced | failed` state
machine. A reloaded write waits until a queue with its name attaches; it is
never re-routed to `sync/apply`.

### Sweeping stale data on shared devices

`listDurableNamespaces()` returns the durable-store namespaces this browser
holds (names only, no contents). `pruneDurableNamespace(namespace, { olderThan })`
removes that namespace's queued offline writes enqueued before `olderThan` (a
`Date` or epoch ms) without mounting its queue: nothing replays, no transport
attaches, and only `{ removed, skipped }` counts come back. Items on a route a
live queue (in any tab) is replaying are skipped. Use it to age out another
person's queued work on shared hardware; persisted read snapshots carry no age
and are left to `wipeDurableStore`.

```ts
const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
for (const namespace of await listDurableNamespaces()) {
  await pruneDurableNamespace(namespace, { olderThan: cutoff });
}
```

### Persisted read cache

`persistCollection()` warm-starts from an IndexedDB snapshot, then revalidates
in the background. Its namespace includes API, tenant, identity, and manifest
hash, so user switches and contract changes cannot hydrate another scope's rows.
Sensitive collections should omit this capability.

`persistDataSurface({ namespace, identity })` does the same for a mounted data
surface whose rows come from a principal-scoped query rather than a generated
`list` route: `load()` before the first fetch, `save(rows)` after each refresh.
It shares the namespace, so the same wipe clears it.

### Live invalidation

Create one app-wide `createSmrtWebEventSubscriber()` and register
`liveInvalidation({ subscriber, tableName })` on each collection. It consumes
named `_events` SSE frames and permanently downgrades to `_changes` polling when
SSE is unavailable or fatally closed. Authorization and tenancy stay on the
generated server read path; signals contain no row payload.

### Update awareness

`createUpdateState()` combines bundle-update and manifest-contract signals.
The Svelte adapter `useUpdateAvailable` connects it to SvelteKit's update store.

## Engine boundary

The current implementation uses TanStack DB internally, but no `@tanstack/*`
type may appear in the public API or generated declarations. Applications must
depend on `SmrtWebCollection` and `SmrtWebClient`, which keeps the engine
replaceable and prevents Svelte-only exports from entering the framework-neutral
core.

## Public API groups

| Group | Main exports |
| --- | --- |
| Collections | `createSmrtCollection`, `createSmrtWebClient`, `newLocalId` |
| Remote queries | `createSmrtWebQuery`, `SmrtWebQueryTransport` |
| Data-surface actions | `executeSmrtWebDataSurfaceAction`, `SmrtWebDataSurfaceActionTransport`, `dataSurfaceActionCommandTransport` |
| HTTP | `createDefinitionFetchers`, `unwrapListResult`, `unwrapItemResult` |
| Offline | `offlineOutbox`, `offlineCommandQueue`, `getOutboxHandle`, `listDurableNamespaces`, `pruneDurableNamespace` |
| Persistence | `persistCollection`, `persistDataSurface`, `wipeDurableStore` |
| Live updates | `createSmrtWebEventSubscriber`, `liveInvalidation` |
| Version awareness | `createUpdateState` |
| WebMCP | `registerWebMcpTools`, `registerWebMcpBespokeTool`, `registerViewIntent`, `reserveWebMcpToolNames` |

## WebMCP capability exposure

`registerWebMcpTools()` is secure by default: omitting an exposure policy
registers only `read` tools. CRUD effects are fixed (`list`/`get` are `read`,
`create`/`update` are `write`, and `delete` is `destructive`). A custom action
without declared metadata is treated as destructive, non-idempotent, and open
world. Declare safer custom-action semantics in the route metadata only when
they are true:

```ts
@smrt({
  api: {
    routes: {
      preview: {
        method: 'GET',
        effect: 'read',
        idempotent: true,
        openWorld: false,
      },
    },
  },
})
class Report extends SmrtObject {}
```

Opt into broader capabilities explicitly. `namespace` prevents cross-surface
name collisions, an explicit `maxTools` bounds the selected set, and duplicate
names or stable collection/action identities reject the entire call before the
first browser registration. No implicit budget is applied to whole-manifest
read registration:

```ts
registerWebMcpTools(definitions, {
  effects: ['read', 'write', 'destructive'],
  namespace: 'admin',
  maxTools: 32,
  filter: (collection, tool) => collection.fields.tenantId !== undefined,
  filterTool: (tool) => tool.collection === 'reports',
});
```

The returned disposer also exposes a `ready` promise. Await it when the host
must report browser-side registration rejection; any rejected tool aborts all
sibling registrations from that call before `ready` rejects.

`filter` receives legacy collection metadata; `filterTool` receives canonical
per-tool definitions. Configuring only one filter while registering definitions
for the other filter kind fails closed; canonical tools do not carry complete
collection field metadata, and legacy descriptors do not satisfy the canonical
filter contract. Policy callbacks and fetcher resolvers receive isolated value
snapshots; key host-side maps by stable values such as collection/action or tool
name, not definition object identity.

Do not concatenate complete legacy and canonical definition sets for the same
collections. Their duplicate tool names or collection/action identities reject
the registration atomically. Prefer the canonical set for complete generated
coverage, or compose only disjoint legacy and canonical subsets.

### Bespoke execution cancellation

A bespoke tool's `execute(args, options)` receives the host's optional
`WebMcpToolExecutionOptions` unchanged, including `options.signal`. Pass that
signal to your asynchronous operations and check it before publishing results.
It represents cancellation of that invocation, independently of the registration
signal that unregisters the tool. Existing one-argument callbacks and hosts that
omit options remain supported. Cancellation is cooperative and does not roll
back an operation that has already taken effect.

The same callback type is used by `smrt-svelte`'s `useWebMcpTool`. This forwarding
contract does not add cancellation to generated REST or collection operations.

### Tool names are locked per document

Generated model tools, the six fixed `smrt_ui_*` tools a UI layer registers
under its own prefix, declared view intents, and hand-written bespoke tools all
derive names independently and all end at one `document.modelContext`. None can
see the others at declaration time, because a `namespace` and a UI `prefix` are
runtime values.

Every path reserves its names through a document-global lock before the browser
sees them, so a cross-path collision is refused synchronously with a
`WebMcpToolNameCollisionError` naming the tool and the owner holding it
(`generated`, `ui`, `intent`, or `bespoke`). The browser used to reject the
later registration and the tool was simply absent.

Reservation is all-or-nothing, and disposing a registration releases its names,
so a mount / unmount / remount cycle under one name keeps working. A UI layer
that registers its own fixed tool set reserves through the dependency-free
`@happyvertical/smrt-web/webmcp-tool-names` entry, passing the same `document`
it reads `modelContext` from. A binding that compiles a declared view intent
itself and registers it with `registerWebMcpBespokeTool` — rather than through
`registerViewIntent` — passes `owner: 'intent'` so the diagnostic names the
intent. The owner is a label only; it grants nothing.

WebMCP policy controls which capabilities a page advertises; it is not an
authorization boundary. Execution still uses the page's authenticated REST
transport, whose auth, tenancy, writable-field, and sensitive-field guards must
remain enabled. All application-derived tool results are annotated as untrusted
content, including mutation responses.

Policy only narrows the actions already exposed by the generated API metadata.
Legacy descriptors outside their collection's `actions` set reject the whole
registration, and intrinsic CRUD effects cannot be relabeled by caller data.

Migration note: registrations that previously relied on every descriptor being
exposed must now pass `effects: ['read', 'write', 'destructive']`. Prefer a
narrower allowlist for each browser surface. Integrations that previously keyed
filter or resolver state by definition object identity must migrate to stable
name or collection/action keys. If both legacy and canonical definition arrays
are available, select one complete source or remove overlaps before combining
them. Set `maxTools` explicitly on surfaces that need a hard capability budget;
overflow rejects the complete registration rather than truncating it.

## Development

```bash
pnpm --filter @happyvertical/smrt-web test
pnpm --filter @happyvertical/smrt-web typecheck
pnpm --filter @happyvertical/smrt-web build
```

The build includes a generated-declaration scan that rejects leaked engine
types. See [`AGENTS.md`](./AGENTS.md) for cache, outbox, SSE, persistence, and
engine-boundary invariants.
