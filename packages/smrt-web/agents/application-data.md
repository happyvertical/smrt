# Application data

Use `createApplicationData(scope)` from `@happyvertical/smrt-web` at the app
boundary. Create a separate owner for each SSR request. Supply opaque values
for app, server, tenant, principal, authorization, contract and, where
applicable, learner. The authorization handle identifies the complete
execution context. Keep credentials in the host transport. Each scope value
is a nonblank string of at most 512 characters.

On logout, authority change or teardown, call `dispose()` and unmount the
consumers. Disposal clears view state synchronously and returns a promise for
collection cleanup. Await it before creating a replacement owner and remounting
consumers. Keep the owner across route transitions.

Read `data.status` for the active, denied or disposed lifetime. Pass
`{ onDenied }` as the second argument to `createApplicationData` to notify the
host once when the owner revokes itself. Clear the host's session-bound UI and
obtain fresh authorization before replacing the owner. Collection subscribers
receive a final empty change notification and can read the empty snapshot
before teardown. A route mounting under a denied owner shows denied state.

## Reads and writes

- Create each `data.collection(definition, options)` handle once at the app
  boundary and reuse it for authorized CRUD. Bind the transport to the current
  session. Keep service projections separate from collection rows.
- Declare one stable `ApplicationView<P, T>` per qualified name in the owner.
  Set a version of at most 128 characters and 1–32 static dependencies,
  such as collection or service names.
  Use names of up to 128 characters with letters, digits and underscores,
  separated by single dots, colons or hyphens. Start with a letter or
  underscore. Keep identities and request values out of these labels.
- Validate parameters and results in `parseParams` and `parseResult`. Equivalent
  JSON parameters share a pending read. Object key order is immaterial and
  array order is significant. Each `data.open(view, params)` returns a handle
  with independent state. Subscribe to updates and dispose the handle when the
  screen leaves. Disposing the last handle cancels its pending read.
- A protected view calls `load` on activation, including revisits and seeded
  reads. The loader receives a scope for context and an abort signal. The
  service must check the live session, actor, tenant, learner, target and
  relationships on every request. Return `unchanged` only after admission and
  exact comparison with the supplied nonempty revision of the full projected
  representation. Otherwise return the current body or `denied`. A failed
  admission clears the visible value. Explicit denial or HTTP 401/403 revokes
  the owner and starts collection teardown.
- Use `data.seed(view, params, seed)` for a validated server result with the
  exact scope, name, version and parameters. The owner ignores seeds for
  existing entries and all seeds after its first invalidation. Public views
  can reuse fresh values.
  `handle.refresh()` requests a new check regardless of freshness.
- Successful owned writes invalidate dependent views. Call
  `data.invalidate(sources)` after external changes and `data.resume()` on
  reconnect or app resume. Omitted or unknown sources invalidate all views.
  Invalidation drops retained bodies and revisions, refreshes active matches
  and defers parked reads until activation. The host supplies lifecycle and
  change notifications. Call `data.suspend()` to hide all views and cancel
  flights until `resume()`. Suspend collection use at the host boundary.
  On authority change, dispose the entire owner and remount consumers.

## Authorized first render

At the server request boundary, authenticate and authorize the actor,
tenant, learner and target before reading either representation. Use
the actual service's result and exact revision. Bind each initial response
to its own contract. Keep the transport credential on the server or in
the host's authenticated transport. Use opaque handles in the scope.

```ts
const initial = createApplicationViewSeed(scope, summary, params, {
  value: result.value,
  revision: result.revision,
});
const list = createApplicationCollectionSeed(
  scope, notes, authorizedRows, listRevision,
);
```

Serialize only these bounded JSON values in the request's escaped hydration
payload. Use a private response with no shared caching for protected markup.
Create a new owner per SSR request and a separate client owner with the
current authenticated scope. Supply the same static view declaration and
expected route parameters. Never accept a scope or operation from an
untrusted seed as proof of admission.

```svelte
<script lang="ts">
  import {
    provideApplicationData, useApplicationView, preloadApplicationViews,
  } from '@happyvertical/smrt-svelte/web';

  const { data, params, initial } = $props();
  provideApplicationData(data);
  const screen = useApplicationView(summary, params, initial);
  preloadApplicationViews((owner) => [
    owner.preload(detail, { id: params.id }),
  ]);
</script>
```

The third argument renders the authorized markup on the server and hands
the same representation to the client on its first mount. It is consumed
once per entry. `state.initial` identifies the handoff. Use it only for the
already-rendered content. Privileged operations require live checks. A
protected activation calls the service on mount. If the revision matches
after admission, `unchanged` reuses the body. Otherwise the loader returns
current data or a denial. Invalidation, refresh, expiry and teardown clear
initial markup. A second subscriber waits for admission. Supplying the
same seed on a remount cannot renew it. If the SSR response is unavailable
or invalid, the Svelte binding uses ordinary client loading.

For a non-Svelte consumer, `data.hydrate(view, params, initial)` validates
and stages the starting representation. Use the returned state only for
the authorized first render. The actual `data.open` handle publishes the
protected body only after admission. Its `initial` getter identifies that
one handoff while the first check is pending. Bootstrap age is at most
30 seconds, measured from the server timestamp. A future timestamp fails
validation. Synchronize clocks or use a fresh read. Bind version and
canonical parameters exactly. Supply `parseSnapshot` when `parseResult`
transforms the wire response. The projected value must round-trip unchanged.

For a complete list, create the collection once at the client app boundary.
Use the generated definition and the same authorized list transport for
subsequent reads. For protected rows, supply a service callback that
rechecks the entire list's access and exact revision.

```ts
const collection = data.collection(notes, {
  fetchers,
  hydration: {
    policy: 'protected',
    seed: list,
    parseRow: validateNoteRow,
    admit: (revision, signal) => checkCurrentList(revision, signal),
  },
});
await collection.preload();
```

The protected list waits for live admission before publishing engine rows.
Return `{ kind: 'unchanged', revision }` only for the exact supplied revision,
`{ kind: 'data', value: rows }` for a new list or `{ kind: 'denied' }` on
revocation. The owner clears all views and collections on denial. The
callback is only for the first list. Public lists can use `policy: 'public'`
without `admit` to seed the existing collection cache immediately. Keep the
server and client collection definitions and keys identical. Validate all
row fields and unique IDs. The seed must be a complete list for that
definition and scope. A filtered page or projection belongs in a named
view. If hydration rejects a stale or invalid seed, discard it and use the
ordinary list path. Never retry a denial with another transport. Invalidation
retires initial admissions, including pending calls that ignore cancellation.

On first mount, the view loader checks the server revision. The protected
collection checks its own revision on the first list read. If both are
unchanged, neither check downloads a second body. Later navigation reuses
the collection handle and checks protected views again. A destination with
no seed or cached result needs a full read.

## Destination loading

Call `data.preload(view, params)` with a likely destination's exact view and
parameters. The returned handle has `done` and `cancel()`. Completion means
the speculative work settled, and the next `open` determines visible state.
The owner limits speculation to eight pending keys. Excess requests settle
without starting a new read. Preloads share flights and the existing
bounded cache. Cancellation releases a single request. The last consumer
aborts outstanding work unless a screen still needs it.

Use `preloadApplicationViews(plan, 'eager')` for mount-time loading or omit
the timing for the default after-render schedule. Return the handles from
the plan. Mounting the route during a public preload joins the read. For a
protected destination, the owner waits for the pending result, then checks
live access with the revision. If unchanged, the body is downloaded once.
Without an exact revision the service may need to return a full body.
Revisits use the same rule. Successful writes, missed changes, suspension,
or owner teardown retire stale preloads. Keep the plan in an app-level
component if the work should outlive a route. SSR does not start it.

## Retention and diagnostics

The owner keeps view data in memory. Limits per owner are 128 descriptors,
64 active or parked entries and 2 MiB of retained keys, bodies and revisions.
Parameters are limited to 16 KiB, results to 256 KiB, JSON nesting to 16 levels
and revisions to 512 characters. Idle entries expire after five minutes.
Public freshness defaults to 30 seconds and is capped at five minutes.

`data.diagnostics()` reports bounded view status, subscriber and flight
information, static labels, timestamps and refresh sources. Keep labels safe
for inspection. Each entry reports the current subscribers, in-flight state,
source, reason, age, last refresh start and failure category. A miss starts
a load. A hit reuses a seed, a cached body, an admitted unchanged response
or an offline snapshot. A conditional read can count as both. Counts last
for the entry's lifetime.

## Live signals

Pass `{ live: { eventsUrl, changesUrl, tables, recheckMs } }` as the second
argument to `createApplicationData` in the browser. Supply authorized feed
endpoints and a map from each physical table to its static dependency labels,
including every relevant STI child. For example, `{ assets: ['Image', 'Video'] }`
refreshes both types from the shared table. Include collection names for
collection refreshes. One subscriber uses SSE and falls back to polling.
The owner closes the subscriber and cancels the interval on disposal or denial.

Changes trigger fresh reads. Silent losses, filtered frames and schema swaps
can escape the feed. The owner rechecks active views every 30 seconds by
default. Set `recheckMs` between 1000 and 60000. Resync, dropped streams,
reconnects, incomplete pages and uncertain cursor coverage invalidate all
views. If a periodic check finds a collection read or view admission still
pending, it joins that request. The next tick after settlement can refresh
the result. An actual change or explicit invalidation supersedes the pending
read, even if its transport ignores cancellation.

A dropped connection hides views and rechecks access while preserving
eligible public snapshots. Periodic checks retain the last admitted value for
current subscribers while the service checks its revision. New subscribers
wait for admission. A poll returning HTTP 401 or 403 revokes the owner. Feed access and
live admission remain the responsibility of the host and service. A browser
timer can pause in the background. Call `resume()` on return or reconnect.

## Inspection

Call `registerApplicationInspection(data)` to register the read-only
`smrt_application_data_inspect` tool on the browser's model context. Await
the returned disposer’s `ready` promise for registration status. The tool
takes no arguments and reports the same bounded snapshot as
`data.diagnostics()`. Disposal or denial removes it. Keep identity values,
parameters, URLs, errors and secrets out of declaration labels. The
`ApplicationDataInspection` component from `@happyvertical/smrt-svelte/web`
reads the nearest owner and offers manual refresh. Its snapshot clears on
owner disposal.

## Public offline views

Only opt in when the scope, parameters and response are safe to keep on the
device. Supply `{ offline: true }` to the hosted owner, omit `learner`, and
declare a public view with an integer `offlineMaxAgeMs` from 1 to 86400000.
Successful live bodies are validated before storage. The browser stores at
most 64 entries and 2 MiB per scope in IndexedDB. The namespace includes
the app, server, tenant, actor, opaque authorization handle and contract.
The view name, version and canonical parameters distinguish entries.
If `parseResult` transforms the wire response, supply `parseSnapshot` to
validate the stored projection. The validated projection must round-trip
unchanged. Raw response fields removed by the parser stay out of storage.

Return `{ kind: 'offline' }` only when the host has identified offline
operation. The owner validates the saved result again and publishes
`state.offline.savedAt` and `state.offline.expiresAt` in Unix milliseconds.
Show the age and offline provenance alongside the value. Expired data,
malformed snapshots and unavailable storage produce an error state. Denial
revokes the owner and clears snapshots. Ordinary disposal preserves them for
the next launch. On shared-device logout, await disposal and
`wipeViewSnapshots(scope)` even when the original owner has gone away.
Wipe the old scope before replacing it. Resume after reconnect to clear
saved responses and request fresh data. Protected, learner and local views
stay in memory. The existing offline outbox owns write replay.

## Local execution

Use `createLocalApplicationData(identity, service)` for a local service.
Supply opaque `app`, `execution`, `tenant`, `actor`, `authorization`,
`contract` and optional `learner` handles. The execution identity identifies
the installation across launches and storage moves. A loopback port or
sandbox path can change. The local owner dispatches qualified protected view
names, versions, validated parameters, the frozen identity, abort signal and
optional revision through `service.load`. The local service authorizes each
operation and owns its database and writes. Call `invalidate` after local
writes, `suspend` before pausing and `resume` to recheck active reads.

Local views reject seeding, collection access and hosted offline fallback.
Switching execution modes requires disposal and a new owner. The host retains
custody of credentials, grants, storage and pending writes in each mode.

## Shell connections

Use one `createShellConnections()` per installed application. The trusted host
lists the available installation, principal and tenant combinations. Each
choice has a stable opaque `id` and one target (`local`, `cloud` or `paired`).
Keep the ID stable across restarts and upgrades. Never reuse an ID for a
different membership. The host supplies display labels separately. Keep
credentials, callback URLs, paths and transient ports out of all identifiers.

```ts
import {
  createShellConnections, resolveShellCapabilities,
} from '@happyvertical/smrt-web';

const sessions = createShellConnections({
  app: host.appId,
  capabilities: resolveShellCapabilities(
    { preset: 'local-and-cloud', offline: true },
    host.installedCapabilities,
  ),
  connections: await host.listConnections(),
  async authorize(choice, signal) {
    const grant = await host.admit(choice, signal);
    if (!grant) return undefined;
    const { target, scope, expiresAt } = grant;
    return target === 'local'
      ? { target, scope, expiresAt, service: host.localService }
      : { target, scope, expiresAt };
  },
  signOut: (choice) => host.revokeSession(choice),
});

const unsubscribe = sessions.subscribe(({ status, connection }) => {
  // Unmount old consumers whenever the active owner changes.
  render(status, connection, sessions.owner);
});
await sessions.restore(host.savedConnectionId);
```

The host methods in the example stand for platform and authentication
adapters. Each `authorize` call must independently check the live session
and membership and return the verified scope. Never echo the selection as
proof of access. Use the token returned by a successful server-side
`SessionService.switchTenant()` in the host transport. Keep the rotating
credential out of `scope.authorization`, which is an opaque context handle.
For local access, use the installation's existing owner bootstrap and tenant.
No cloud account is required. A local service still checks permission on every
operation. Use the stable installation handle as `scope.server`, the authenticated
actor as `scope.principal`, and `mode: 'local'` for local execution. Both remote
targets use `mode: 'hosted'` and must not supply a local service.

Use `select(id)` after a user choice. `restore()` without an ID selects only
a sole local connection. An unknown saved ID never falls back to a different
connection. Both operations return true only on successful activation. A
valid new selection immediately retires the previous owner. Admissions run
in order to avoid racing host-side session rotation. Honor the abort signal
and settle cancelled operations promptly. Superseded results are ignored.
A failed authorization leaves no owner. Replace the controller after
`await sessions.dispose()` when the host inventory changes.

Call `suspend()` before leaving the trusted surface. On wake, reconnect or
reauthentication, `await sessions.resume()` to check the current selection
again and mount a fresh owner. Pass `expiresAt` in Unix milliseconds when
available. On native revocation call `sessions.expire(owner)` with the affected
owner, so a late event cannot revoke its replacement. Timers cannot guarantee
freshness while an app is asleep. Never skip live checks for protected
operations. On logout, `await sessions.signOut()` and clear any saved selection.
If host revocation fails, the owner remains closed and sign-out can be retried.
At teardown, call `unsubscribe()` and `await sessions.dispose()`.

When mounting a [trusted outbox](offline-outbox.md#trusted-shell-drafts),
capture the active owner and verify `sessions.owner === owner` and
`sessions.matches(scope)` in addition to the host's live grant for the exact
destination. The match checks the application, connection, contract and
learner. It cannot authorize a destination or a native operation. Register
`owner.onDispose(() => outbox.dispose())` so a switch aborts pending work
and waits for the old queue registration to close before remount. Return the
cleanup promise from the listener. Do not await another session transition
inside cleanup. Closing a registration preserves unpublished work.

### Saved HTTPS servers

A packaged client can offer a user-selected API as a `cloud` connection.
Use `createShellServerDiscovery()` for the shared, credential-free check.
The app chooses the product, compatible version and required operations.
Serve `GET /api/mobile/connection` publicly over HTTPS with status 200,
a JSON content type and a body of at most 64 KiB. For example,

```json
{
  "product": "journal",
  "apiVersion": 1,
  "serverId": "persistent-installation-id",
  "capabilities": ["entries"]
}
```

Give each installation a unique stable `serverId`. The server should allow
the exact packaged client origin through CORS. Discovery omits cookies,
referrers and authorization, bypasses the cache and rejects redirects.
If supplying `fetchFn`, use a plain transport that honors these settings
and the abort signal. A bearer wrapper would expose credentials too early.

```ts
import { createShellServerDiscovery } from '@happyvertical/smrt-web';

const servers = createShellServerDiscovery({
  product: 'journal', apiVersion: 1, requiredCapabilities: ['entries'],
});

const pin = await servers.probe(userEnteredOrigin);
if (await host.confirmServer(pin)) await host.saveServer(pin);
```

Show the canonical HTTPS origin and installation as text. Keep the UI
installed locally. Discovery never loads a page or saves a choice. Store
the confirmed pair in trusted host storage and bind credentials to the
same pair and account. Use `pin.installation` for the connection's
`installation`. In the [selector](#shell-connections) use this pattern for
each cloud admission, including restore and resume.

```ts
async function authorize(choice, signal) {
  if (choice.target !== 'cloud') return host.admit(choice, signal);
  const pin = await host.savedServer(choice.id);
  if (!pin || pin.installation !== choice.installation) return undefined;
  const origin = await servers.verify(pin, signal);
  return host.authenticateAt(origin, choice, signal);
}
```

Use the verified origin for the credential exchange and refuse redirects
on authenticated requests too. Recheck before a separate credentialed
reconnect or remote revocation. A failed check must leave access closed.
Require fresh confirmation and sign-in to replace a server, keeping the
old installation's drafts and credentials isolated. The public ID detects
a changed installation under normal HTTPS trust. It cannot prove ownership
of a host that deliberately copies an ID. The host still authenticates
the user and verifies tenant membership and permissions independently.
Paired desktops keep their own device authentication and transport.
