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
  change notifications.

## Retention and diagnostics

The owner keeps view data in memory. Limits per owner are 128 descriptors,
64 active or parked entries and 2 MiB of retained keys, bodies and revisions.
Parameters are limited to 16 KiB, results to 256 KiB, JSON nesting to 16 levels
and revisions to 512 characters. Idle entries expire after five minutes.
Public freshness defaults to 30 seconds and is capped at five minutes.

`data.diagnostics()` reports bounded view status, subscriber and flight
information, static labels, timestamps and refresh sources. Keep labels safe
for inspection. The owner has no durable view cache, offline replay or
cross-tab synchronization.
