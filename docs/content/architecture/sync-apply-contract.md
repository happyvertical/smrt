# Sync-Apply Batch Write Contract

The idempotent batch write endpoint (#1759) is the **single shared write
contract** for durable client mutation queues. It has exactly two intended
consumers, and this page is written for both:

- the **web offline outbox** in `@happyvertical/smrt-web`
  ([#1762](https://github.com/happyvertical/smrt/issues/1762)) — TanStack-based
  durable browser outbox with FIFO replay, and
- the **KMP mobile write queue**
  ([#1739](https://github.com/happyvertical/smrt/issues/1739), ADR
  [0001 KMP Mobile Foundation](../adr/0001-kmp-mobile-foundation.md)) — the
  SQLDelight-backed queue with the
  `pending → uploading → synced → failed` state machine.

One contract, two client runtimes: replay semantics are designed once here so
web and mobile cannot drift (parent PRD:
[#1755](https://github.com/happyvertical/smrt/issues/1755)).

## Endpoint

| Generator | Route | Notes |
|---|---|---|
| Runtime REST generator (`APIGenerator`) | `POST {basePath}/sync/apply` (default `POST /api/v1/sync/apply`) | Always available; `sync` is a **reserved** path segment under the base path. |
| SvelteKit generator (vite plugin) | `POST {routesDir}/sync/apply` (default `POST /api/sync/apply`) | Generated as `sync/apply/+server.ts` when at least one model is syncable. A hand-written `+server.ts` or `+server.js` at that path is never overwritten and gets no generated sibling (a warning naming it is logged instead). Generation fails instead when the `+server.ts` there is empty, holds only part of the generated header, or has lines above the generated header (`ApplicationRouteConflictError`), and when a model route resolves to the same path (`Conflicting SvelteKit route`). |

Both transports delegate to the same engine —
`processSyncApplyBatch()` in `@happyvertical/smrt-core` (`src/sync/apply.ts`)
— so behavior is identical by construction.

A model is **syncable** when its `@smrt({ api })` config is enabled and
exposes at least one of `create` / `update` / `delete`. Ops excluded from the
API config are rejected per-item (`op_not_allowed`) exactly as the CRUD routes
would 405 them.

## Request

```jsonc
POST /api/v1/sync/apply
{
  "items": [
    {
      "itemId": "0d5e6f3a-…",          // client idempotency/correlation handle
      "object": "products",            // collection route segment
      "op": "create",                  // "create" | "update" | "delete"
      "id": "3f0d8a4e-…",              // client-generated row UUID (validated)
      "payload": { "name": "Widget" }, // field data (create/update)
      "baseUpdatedAt": "2026-07-02T10:00:00.000Z" // optional conflict guard
    }
  ]
}
```

Per-item fields:

| Field | Required | Semantics |
|---|---|---|
| `itemId` | yes | The client's handle for this mutation — use the durable queue row id. Echoed back verbatim; **results are also positional** (`results[i]` ↔ `items[i]`). Not interpreted by the server. |
| `object` | yes | The **collection route segment** the model's generated CRUD routes use (e.g. `products`) — the same string as in `GET /api/v1/products`. |
| `op` | yes | `create`, `update`, or `delete`. |
| `id` | yes | The client-generated row UUID. Must be a well-formed UUID (`8-4-4-4-12` hex); malformed ids are rejected per-item (`invalid_id`). This envelope field is the **only** channel for a client-supplied id — see [Mass-assignment guard](#mass-assignment-guard-1540) below. |
| `payload` | create/update | Plain object of field values, exactly like a CRUD create/update body. Ignored for `delete`. |
| `baseUpdatedAt` | no | ISO-8601 timestamp: the server `updated_at` the client last saw for this row. Drives the [conflict guard](#conflict-policy-v1-server-authoritative-lww) on `update`/`delete`. Omit to opt out of conflict detection (blind last-write). |

When several models share one segment (an STI family, or unrelated models with the same `collection`), the generated SvelteKit route maps the segment to exactly **one** model, independent of manifest scan order (#2807). Among models exposing a mutating op, the STI base model beats its children (an API-enabled STI base that exposes no mutating op leaves the segment with no sync target), and otherwise the first model in qualified-identity order wins. That model's registry key, ops allowlist, readonly fields, writable policy and public-access setting apply to every item for the segment. With unrelated models sharing a segment this owner may differ from the model whose generated CRUD route file serves the same segment (route files are last-writer in the same order, #2754) or from the `@smrt/web` definition owner (which requires `list`); hosting with `rejectRouteCollisions` rejects such shared CRUD segments outright.

Batch-level constraints (violations return **HTTP 400** with
`{ "error": { "code", "message" } }`; nothing is applied):

- body must be an object with an `items` array (`invalid_batch`),
- at most **1000 items** per batch (`batch_too_large`),
- body must be valid JSON.

Everything else — including authorization failures — is reported **per item**
in an HTTP 200 response, because authorization is per-object and one item's
failure must never fail the batch.

## Response

```jsonc
HTTP 200
{
  "results": [
    {
      "itemId": "0d5e6f3a-…",
      "id": "3f0d8a4e-…",
      "status": "applied",                          // "applied" | "conflict" | "rejected"
      "reason": "stale_write",                      // machine-readable; present for conflict/rejected
      "updatedAt": "2026-07-02T10:00:01.234Z"       // server updated_at; see below
    }
  ]
}
```

- `results[i]` always corresponds to `items[i]`. `itemId` is echoed as a
  convenience (`null` when the item was too malformed to carry one).
- `updatedAt` is the server row's `updated_at` **after** processing. It is
  present on applied creates/updates and on conflicts (so the client can
  rebase), and absent on deletes and rejections. Clients should persist it as
  the new `baseUpdatedAt` for future edits of that row. It is also absent for
  a caller who may not read the row (see
  [Callers who may write but not read](#callers-who-may-write-but-not-read)).

### Status and reason reference

| Status | Reason | Meaning |
|---|---|---|
| `applied` | — | The mutation's effect is present (freshly written, or already present from an earlier delivery — a no-op re-apply). Deletes of rows that are already gone are `applied`. |
| `conflict` | `stale_write` | `baseUpdatedAt` is older than the server row's `updated_at`. The write was **skipped** (server state wins); `updatedAt` carries the server's current value. |
| `conflict` | `create_conflict` | A create targeted an existing row whose content differs from the payload. The create was **skipped** (server state wins). |
| `rejected` | `invalid_item` | Malformed envelope (missing/invalid `itemId`, `op`, `object`, or unparseable `baseUpdatedAt`). |
| `rejected` | `invalid_id` | The row id is not a well-formed UUID. |
| `rejected` | `invalid_payload` | `payload` missing or not an object on create/update, or a create or update payload names a key that is not a declared field or a settable accessor of the model, or sets a field the caller may not write to a value other than the stored one (any non-null value on a create). The latter carries `details: { code: 'VALIDATION_FIELD_NOT_WRITABLE', field }`. Checked before a replay or a conflict is reported. |
| `rejected` | `unknown_object` | No model matches the `object` segment. |
| `rejected` | `op_not_allowed` | The model's API config does not expose this op. |
| `rejected` | `auth_required` | No authenticated principal (and the model is not `public: true`), or the auth middleware answered 401. Also an anonymous write to a tenant-scoped model with no tenant. |
| `rejected` | `forbidden` | The auth middleware refused with a non-401 status, or (generated SvelteKit route) the principal lacks the `<collection>.<op>` permission. Also a signed-in caller with no tenant writing a tenant-scoped model, a tenant that does not match the active context, or an incomplete principal for an `api.principalContext` model. Also a create or update that would create a linked record (`writeThrough`) of a model the caller may not create. |
| `rejected` | `not_found` | Update target does not exist — or is not visible in the caller's tenant. |
| `rejected` | `id_conflict` | A create collides with an existing row: its id belongs to a row the caller cannot see (e.g. another tenant's, a row of an STI subtype the route does not serve, or a row the caller may write but not read, their own included), a natural-key unique constraint (e.g. slug) matches a different row, or a concurrent writer won the race. Sync creates are strict inserts — the existing row is never adopted or overwritten. Also a create or update that would change a stored linked record (`writeThrough`) the caller may not update. |
| `rejected` | `write_failed` | Unexpected error applying this item; the batch continued. Safe to retry. |
| `rejected` | `rate_limited` | The host throttled this item (runtime REST: an `APIConfig.onRequest` answer of 429 for the item, before any of it was applied); the batch continued. Safe to retry later. A per-item `Retry-After` is not carried. |

## Ordering

Items are applied **FIFO, strictly in request order**, one at a time. Later
items may depend on earlier items in the same batch (create a parent, then a
child). Clients replay their queues oldest-first; per-client ordering is the
client's responsibility (both target consumers are single-replayer by design —
multi-tab leader election on web, single-flight coalesced flush on mobile).

## Idempotency

**Replaying a batch is always safe.** Blind retries after ambiguous failures
(request sent, response lost) can never duplicate rows, resurrect deletes, or
double-apply effects. This is by construction, not by ledger:

1. **Row identity is the client UUID — and only the UUID.** Sync creates
   persist via a strict INSERT (`_insertOnly`): the natural-key dedup that
   `create()` performs elsewhere (#1472's ingestion-style upsert on
   slug/context or configured `conflictColumns`) does **not** apply, so a
   create can never adopt or rewrite a different row whose natural key
   happens to collide — it rejects with `id_conflict` instead. A re-delivered
   create finds its own row by id and reports `applied` as a no-op.
2. **No-op detection.** Before writing, each create/update whose fields the
   caller may all read (see
   [Payloads with a field the caller may not read](#payloads-with-a-field-the-caller-may-not-read))
   is compared with the current row; if the row already reflects every payload field, nothing
   is written and the item reports `applied` with the row's existing
   `updatedAt`. Replays therefore cause **zero write amplification**: no
   `updated_at` churn, no phantom change-feed entries, no cache invalidation.
3. **Deletes are idempotent.** Deleting a row that is already gone reports
   `applied`, consistently, on every replay.

Guarantees, precisely:

- **State**: after any replay of an identical batch, database state is
  byte-identical to the state after the first application (given no
  interleaved foreign writes — an interleaved newer write is exactly what the
  conflict guard then reports).
- **Results**: per-item results (including `updatedAt` echoes) are identical
  across replays for **row-coherent batches** — at most one surviving
  mutation per row id, which is the shape both consumers emit after local
  coalescing. One documented edge: a batch that *creates and later deletes
  the same row* re-creates it transiently on replay, so that create's
  `updatedAt` echo is fresh each run (statuses, reasons, and final state
  remain identical). A batch that *creates then updates the same row* reports
  the replayed create as `conflict`/`create_conflict` from the second run
  (the row has moved past the create payload); the update itself replays as
  an `applied` no-op and state is unchanged. Coalescing clients never emit
  either shape; treat `applied` and `create_conflict` on a create replay both
  as "the row exists — mark the item synced".
- **Rejections precede replay detection.** A create whose payload names a key
  that is not a declared field or settable accessor is `invalid_payload`
  even when its row already exists, and a create naming a row the route does
  not serve (an STI subtype outside it), or a row of a subtype the caller
  may not read (the host's read gate for that subtype refuses it, checked
  with `SyncApplyTarget.admitRow(row, 'create')`), is `id_conflict`, never
  `applied` or `create_conflict`. Both are terminal: a client must not read
  them as "the row exists". Before this contract, such a replay could answer `applied` or
  `create_conflict`.

### Callers who may write but not read

A result never tells a caller something about a row they may not read. Reading
it takes `<collection>.read` of the segment's model and, for an STI subtype's
row, the subtype's own. Without it:

- a create whose id names an existing row is `id_conflict`, whether or not the
  payload matches the row. That includes a replay of the caller's own create,
  so a client that loses a response cannot tell its row was written;
- an update is not compared with the row: a replay writes again (one more
  `updated_at` change), and a stale one is `stale_write` even when its values
  are already stored;
- no result carries `updatedAt`.

Database state is still safe to replay. Grant a role that syncs `.read` as well
as its writes to get the replay guarantees above. A custom host opts in with
`SyncApplyTarget.mayRead`; both built-in hosts supply it.

### Payloads with a field the caller may not read

A caller may write a field their own responses leave out: one that is
`sensitive`, or has a `readPermission` they do not hold. A payload naming such a
field is never compared with the row, since the answer would confirm its value.
A replay is then answered like any other write to an existing row, whatever the
payload holds:

- a create whose id names an existing row is `conflict`/`create_conflict`;
- an update with a `baseUpdatedAt` older than the row is
  `conflict`/`stale_write`. That includes a replay of the caller's own update,
  because the first delivery moved `updated_at`;
- an update without `baseUpdatedAt` writes the same values again (one more
  `updated_at` change).

No replay loses the first write. A client handles these as any conflict: the
row exists, refetch it. A custom host passes the caller's permissions as
`SyncApplyTarget.read`; both built-in hosts do. Without it no permission is
held, so a field with a `readPermission` counts as unreadable.

### Linked records

An item that writes a linked record (`writeThrough`) needs what a request on the
linked model needs: its `create` for a new record, its `update` for a stored one
it matches or already links. A refused item writes nothing. A custom host decides
with `SyncApplyTarget.mayReplaceRow` for a create and with `writeForRequest()`
inside `mutate` for an update; both built-in hosts do.

## Conflict policy v1 (server-authoritative LWW)

Detection uses the **updated-at guard**: an `update`/`delete` carrying
`baseUpdatedAt` older than the server row's `updated_at` is a **stale write**
— the server row has changed since the client last saw it.

Resolution: **a losing (stale) write is skipped — the newer server state wins
— and the item reports `conflict`** with the server's current `updatedAt`.
The same policy applies to a create that lands on an existing, diverged row
(`create_conflict`).

The guard fires only when the mutation would actually change server state —
two idempotency rules deliberately take precedence over "stale ⇒ conflict":

- **No-op detection runs first.** A stale update whose payload already
  matches the row, and names only fields the caller may read, is a replay of a write that already landed (typically this
  very item, delivered earlier with the response lost) and reports `applied`.
  Clients must not assume a stale `baseUpdatedAt` unconditionally yields
  `conflict`.
- **Deletes of missing rows are no-ops.** A delete whose target is already
  gone reports `applied` regardless of `baseUpdatedAt`.

Why skip rather than apply the stale write:

1. *"Server-authoritative last-write-wins"* — by updated-at ordering, the
   server row **is** the last write; applying the older client write would be
   first-write-wins with data destruction.
2. **Nothing newer is ever silently destroyed.** A device that was offline
   for a week cannot clobber a week of newer edits by replaying blindly. The
   client is told (`conflict` + server `updatedAt`) and can re-fetch, rebase,
   and resubmit — or surface the conflict to the user.
3. **Replay stability.** A skipped conflict leaves state untouched, so
   replaying the same losing item reports the same `conflict` against the
   same state, keeping queue retries deterministic.

Omitting `baseUpdatedAt` opts the item out of conflict detection (the write
applies as a blind last-write). Field-level merge is explicitly out of scope
for v1 (see #1755).

## Authentication (fail-closed)

Every sync op is a mutation, so the fail-closed #1540 posture applies:

- **REST generator**: with an `authMiddleware` configured, it runs **per
  item** with the target's object name and the op's verb semantics
  (`create→post`, `update→put`, `delete→delete`); a 401 response rejects the
  item with `auth_required`, any other refusal with `forbidden`. Without
  middleware, only `@smrt({ api: { public: true } })` models apply —
  everything else rejects `auth_required` (`public: 'read'` does **not**
  unlock sync, mirroring CRUD).
- **SvelteKit route**: requires an authenticated principal on `locals`
  (`user` / `session` / `smrtAuth === true`, same resolution as generated
  CRUD routes); anonymous callers can only target `public: true` models.
  An authenticated principal additionally needs the same
  `<collection>.<op>` operation permission the mirrored generated write
  route enforces (#2977, #3011), decided **per item** by the shared
  `authorize` (`generators/route-authz.ts`, #5195), the decision runtime REST
  makes. The grants come from one source, the first defined of
  `locals.permissions`, `permissionSet`, `smrtPermissions`, or
  `tenantContext.permissions` (an empty list is defined and grants nothing;
  sources are not combined). A verified `tenantContext.superAdminBypass`
  skips the permission only on a model that opts in with
  `tenantScoped: { allowSuperAdminBypass: true }`. A missing snapshot or
  permission, or an item payload naming another tenant than the caller's,
  rejects that item with `forbidden`.
- **Subtype rows**: an update or delete of an STI subtype's row through its
  base's segment also needs the subtype's own `<collection>.<op>` permission,
  on both hosts (`admitSyncRow`). A row whose model cannot be resolved is
  refused.

## Tenant isolation

Every item flows through the standard collection stack, so the tenancy
interceptors guard sync exactly like CRUD:

- Rows outside the caller's tenant are invisible: cross-tenant updates reject
  with `not_found`, cross-tenant deletes are no-ops, and a create colliding
  with a foreign row's id rejects with `id_conflict` without touching it.
- Creates are stamped with the context tenant; a forged `tenantId` in the
  payload is stripped by the writable policy before it ever reaches the model.
  On runtime REST with a host-resolved principal, a payload naming a tenant
  other than the principal's rejects the item (`forbidden`) instead, and each
  item needs its `<collection>.<op>` permission.
- Each item runs inside the request tenancy of its target model (#5375),
  resolved per item at request time whatever the manifest declares: the actor
  from `locals` on the generated route (with the complete-principal
  requirement of an `api.principalContext` model) or from the principal the
  runtime REST server's host resolved once for the request
  (`APIConfig.resolvePrincipal`, else `resolveTenant`), the target's policy,
  and the STI members its segment serves. The item's lookup and write see
  only rows of admitted types: an update of a row whose type the segment does
  not serve (a subtype whose tenancy differs from the base's) is rejected
  `not_found`, a create naming such a row collides as an opaque
  `id_conflict` whatever the payload, and a delete of it is the idempotent
  no-op of a missing row (`applied`, row untouched). Give such a subtype its
  own segment, or align its tenancy. A create's replay lookup reads only the
  types the segment reads; the types a create may write are a separate set.
- A sync create writes its target's own type. The payload's type selector
  (`createType`, or the `_meta_type` alias) is read before the writable
  policy drops it; on an STI target, one naming any other type rejects the
  item `invalid_payload` and writes nothing (hosts implement
  `SyncApplyTarget.acceptsCreateType`). A selector naming the target's own
  type is consumed before field validation and replay comparison, so it is
  applied like a create that names no type. A target that is not STI drops
  the selector with the other framework keys.
- A write needs a tenant. With tenancy enabled, an item for a tenant-scoped
  model from a caller with no tenant is rejected (`forbidden`, or
  `auth_required` for an anonymous caller), global rows included, unless the
  principal is explicitly cross-tenant or the host already entered a tenant
  context.

## Mass-assignment guard (#1540)

Plain CRUD routes **still strip client-supplied ids** — nothing about that
changed (regression-tested). The sync contract is a *dedicated* path, not a
relaxation:

- Item payloads pass through the exact same write-input rule as CRUD bodies
  (`prepareWriteInput`, #5195): server-managed fields (`id`, `tenantId`,
  timestamps, `_meta_type`, `_meta_data`) are ignored. A protected field
  (`@field({ readonly: true })`, outside a configured `api.writable`
  allowlist, or `_`-prefixed) is accepted on an update when it equals the
  stored value and otherwise rejects the item `invalid_payload` with
  `details: { code: 'VALIDATION_FIELD_NOT_WRITABLE', field }`; on a create
  any non-null protected field rejects the item. A protected field the
  caller cannot read (`sensitive`, a `readPermission` they do not hold) is
  never compared with the stored value: it rejects the item whatever its
  value, so a batch of guesses confirms nothing. Other items in the batch
  proceed.
- The row UUID is taken **only** from the validated envelope `id` field and
  injected after the policy runs. A payload `id` is dead on arrival.

## Consumer notes

**Web outbox (#1762)** — map per-item results onto TanStack offline
transaction completion: `applied` → transaction confirmed;
`conflict` → confirmed-with-notice (persist the returned `updatedAt`, refetch
the row, surface the conflict to app code); `rejected` with
`auth_required`/`forbidden` → pause the queue and re-authenticate; other
rejections → mark failed for app-level handling. `write_failed` and
`rate_limited` are retryable. A client with an exhaustive switch over rejection
reasons must handle `rate_limited`; a reason a client does not know is
terminal for that item.

**Mobile queue (#1739 / ADR 0001)** — mapping onto the
`pending → uploading → synced → failed` state machine:

| Apply result | Queue transition |
|---|---|
| HTTP 200, item `applied` or `conflict` | `uploading → synced` (conflicts additionally surface to the app with the server `updatedAt`) |
| HTTP 200, item `rejected` (`write_failed` or `rate_limited`) | `uploading → pending` (retry; counts an attempt toward `maxAttempts`) |
| HTTP 200, item `rejected` (any other reason) | `uploading → failed` (terminal — retrying an `invalid_id` or `forbidden` item cannot succeed) |
| HTTP 400 / network failure / response lost | whole batch `uploading → pending`; blind replay is safe by construction |

The item's queue-row UUID is the natural `itemId`; the entity UUID minted at
capture time is `id`. Crash recovery (`uploading → pending` on load) plus
this endpoint's idempotency yields exactly-once *effects* over at-least-once
delivery.

## Implementation map

| Piece | Location |
|---|---|
| Batch engine, envelope types, validation, conflict/no-op logic | `packages/core/src/sync/apply.ts` |
| REST route + host adapter | `packages/core/src/generators/rest.ts` (`handleSyncApply`) |
| Generated SvelteKit route | `packages/core/src/vite-plugin/sync-apply-route.ts` |
| Contract tests (replay, authz, UUIDs, conflicts, CRUD regression) | `packages/core/src/generators/sync-apply.spec.ts`, `packages/core/src/sync/apply.test.ts` |
| Tenant isolation tests | `packages/tenancy/src/__tests__/sync-apply-tenant-isolation.spec.ts` |
