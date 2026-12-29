# smrt Vault Relay

> **Status: `Experimental`** — server-side blind snapshot relay infrastructure. It is published so that a hosted service in another repository can install it; it is not meant as a general-purpose library.

`@happyvertical/smrt-vault-relay` is the server side of the vault tier: a blind
snapshot relay. It stores encrypted snapshots per account, in a monotonic
sequence, and can never read or validate their content. Devices encrypt with a
user-held key before upload (see the encrypted snapshot format in
`smrt app backup --encrypted`). It holds no key material, but observes public
framing, sizes, sequences, account/device identifiers and traffic activity.
The complete [metadata visibility contract](../cli/agents/encrypted-snapshots.md#relay-visible-metadata)
distinguishes this from content encryption; the relay's SHA-256 digests cover
ciphertext.

Every device route is authenticated by an Ed25519 device signature and then
gated by the `backup.vault` feature (`requireFeature` from
`@happyvertical/smrt-features`), resolved server-side from the account's plan
grants and overrides. A client cannot claim the entitlement. When the
entitlement lapses, writes stop at once but restores stay open for a
retention window; see [Lapsed subscriptions](#lapsed-subscriptions).

This package deploys as a container. It is not deployed by this repository:
hosting is configured in `happyvertical/iac` from the inputs listed under
[Required configuration](#required-configuration).

## Device API

All `/v1` routes need the signature headers below. Bodies are JSON or raw
ciphertext; responses are JSON unless noted.

| Route | Purpose |
| --- | --- |
| `GET /v1/lease` | Primary-writer lease state: `{ holder, expiresAt, headSequence, latestCommittedSequence, headIsHole }`. Never the token. |
| `POST /v1/lease/acquire` | `{ baseSequence, ttlSeconds? }`. Grants `{ fencingToken, expiresAt, ttlMs, headSequence }`, or `409 must_restore_first`, `lease_held`, `publish_in_progress`. |
| `POST /v1/lease/renew` | `{ fencingToken, ttlSeconds? }`. Extends an unexpired lease; `409 lease_lost` otherwise. |
| `POST /v1/lease/release` | `{ fencingToken }`. `204`; a wrong token changes nothing. |
| `POST /v1/uploads` | Begin an upload: `{ fencingToken, sequence, byteSize, chunkSize, sha256 }`. Needs the lease. Reserves quota. Returns `201` with `uploadId`, `sequence`, `byteSize`, `chunkSize`, `chunkCount`, `expiresAt`. Safe to retry: see [Retrying a begin](#retrying-a-begin). |
| `PUT /v1/uploads/:uploadId/chunks/:index` | Upload one chunk. Every chunk except the last is exactly `chunkSize` bytes; the request must carry that exact `Content-Length`. A stored chunk is never replaced: an identical retry answers 200, different bytes `409 chunk_exists`. |
| `POST /v1/uploads/:uploadId/commit` | Publish. The relay checks every chunk is present and the SHA-256 of the whole ciphertext matches the declared digest, then atomically makes it the newest snapshot. |
| `DELETE /v1/uploads/:uploadId` | Abort a pending upload and release its quota. |
| `GET /v1/snapshots` | `{ snapshots, highWaterSequence }`: committed snapshots, newest first. |
| `GET /v1/snapshots/latest` | The newest committed snapshot plus `highWaterSequence`. With none, `404 no_snapshot` carries `highWaterSequence` too. |
| `GET /v1/snapshots/:sequence` | Metadata of one committed snapshot. |
| `GET /v1/snapshots/:sequence/chunks/:index` | Chunk bytes (`application/octet-stream`, `x-vault-chunk-sha256`). |
| `DELETE /v1/snapshots/:sequence` | Delete a committed snapshot. The sequence stays used. The account's last committed snapshot is refused with `409 last_snapshot`; delete only while another committed snapshot remains. The head (an in-flight or latest publish position) is refused with `409 head_snapshot`; delete only below both. |
| `GET /healthz`, `GET /readyz` | Liveness, and readiness (schema present, object store reachable). No authentication; a readiness result is reused for 5 seconds and shared by concurrent probes. |

Rules the relay enforces:

- **Sequences are monotonic.** A new upload must use a sequence above every
  sequence ever published for the account, including deleted ones. A commit
  fails with `409 stale_sequence` if a higher sequence was published first, and
  that upload is discarded. Two uploads cannot share a sequence.
- **Sequences cannot jump far.** The device picks its sequence and a commit
  raises the high-water mark for good, so a begin or commit more than
  `maxSequenceJump` above the current mark (default **1000**, a safe default
  chosen here, not an owner input; set `VAULT_RELAY_MAX_SEQUENCE_JUMP`) is
  `400 sequence_too_far` with `highWaterSequence` and `maxSequenceJump`. A
  brand-new account starts from a mark of 0, so its first sequence is at most
  the cap. One commit at the largest safe integer can therefore no longer
  make every later upload `stale_sequence`.
- **One primary writer per account** (#4805). Publishing needs the lease,
  and the lease is granted only to a device whose `baseSequence` is the
  account's head, so a device that is behind must restore first; there is no
  merge. See [Primary-writer lease](#primary-writer-lease).
- **Publish is atomic.** Pending uploads are never listed, never `latest`, and
  never downloadable. Abandoned uploads expire after the upload TTL.
- **Quotas count pending uploads.** Bytes and snapshot count are reserved when
  an upload begins (`413 quota_exceeded`) and released on abort, expiry,
  deletion, and retention.
- **A large snapshot still fits** (#4819). The byte check at begin credits the
  committed snapshots retention will prune once the new one is published (those
  outside the newest `keepLast - 1` and older than the age window); nothing is
  removed before the publish. An account can hold up to about twice `maxBytes`
  during an upload, so size the bucket for that. Retention is never cut short
  for quota: snapshots larger than `maxBytes / keepLast` can still fill the
  account, so size `maxBytes` for `keepLast` full snapshots, or keep one.
- **`highWaterSequence` shows a rollback.** It is the highest sequence ever
  published. A `latest` below it means that snapshot is gone (removed by an
  operator), or that a publish is in flight or was abandoned. An operator
  high-water reset lowers it.
- **Request limits** (#4819), counted per process: see
  [Request limits](#request-limits).
- **The last snapshot stays.** A device cannot delete the only committed
  snapshot of its account (`409 last_snapshot`), so a compromised or mistaken
  device cannot erase the one restorable copy. Both the refusal
  (`snapshot_delete_refused`) and every successful device delete
  (`snapshot_deleted`) are logged with the hashed account handle, the device id
  and the sequence. The operator can still remove snapshots through the admin
  high-water reset. The newest committed snapshot is never device-deletable
  (`409 head_snapshot`), so two devices deleting at the same instant cannot
  empty an account.
- **Retention** runs after each commit: the newest `keepLast` committed
  snapshots are kept, plus any committed within the age window. Snapshots
  inside the window count against the snapshot quota, so choose
  `maxSnapshots` above the number of backups an account makes per window plus
  one, or new uploads are refused until older snapshots age out.
- **Bounded requests.** Chunk size is capped (default 8 MiB plus 64 KiB, hard
  ceiling 64 MiB), JSON bodies at 4 KiB. A body without `Content-Length`, or
  with the wrong one, is refused before it is buffered.

### Retrying a begin

A `begin` whose answer was lost is simply sent again (the device re-acquires
the lease first if it has to, which succeeds even when its own upload is
pending at the head):

- the same device, `sequence`, `byteSize`, `chunkSize` and `sha256` answer
  `201` with the same `uploadId` and `expiresAt`, under the caller's current
  fencing token. Chunks already stored count: re-sending the same bytes
  answers `200`;
- anything else from that device (for example a re-sealed snapshot with a new
  digest) removes its earlier pending upload and starts a new one;
- another device's pending upload, which can no longer publish once the caller
  holds the lease, is removed only when its quota is needed. Until then, a
  begin at its sequence answers `409 sequence_exists`.

A removed upload answers `404 no_upload` to later chunk and commit requests.

### Request limits

| Limit | Default | Variable | Refusal |
| --- | --- | --- | --- |
| Device API requests in progress | 64 | `VAULT_RELAY_MAX_CONCURRENT_REQUESTS` | `503 server_busy` |
| Requests in progress per account | 8 | `VAULT_RELAY_MAX_CONCURRENT_REQUESTS_PER_ACCOUNT` | `429 too_many_requests` |
| Requests per account in any 60 seconds | 1200 | `VAULT_RELAY_REQUESTS_PER_MINUTE_PER_ACCOUNT` | `429 rate_limited` |
| TCP connections per listener | 256 | `VAULT_RELAY_MAX_CONNECTIONS` | connection dropped |
| PostgreSQL pool per database | 10 | `VAULT_RELAY_DATABASE_MAX_CONNECTIONS` | requests queue |
| Readiness result reuse, seconds (0 for none) | 5 | `VAULT_RELAY_READINESS_CACHE_SECONDS` | |

Refusals carry a `Retry-After` header and `retryAfterSeconds`. Per-account
limits apply only after the signature verifies, so nobody can spend another
account's budget. `/healthz` and `/readyz` are never refused by them. The
counts are per process: with several replicas the effective bound is
proportionally higher, and unauthenticated flood protection by source address
belongs to the ingress.

### Primary-writer lease

One lease row per account names the holder device, a fencing token, an
expiry on the relay clock, and `headSequence`, the sequence the account's
data line is at. Every decision is one conditional statement on that row.

- **Acquire** succeeds when the lease is free, expired, or already the
  caller's, and `baseSequence` is the head with no upload pending at the head, or, when the head's upload was abandoned (a *hole*), the
  latest committed sequence. The caller's own pending upload at the head (the
  relay or the device failed between the head advance and the publish) is
  treated as a hole for that device only (#4826), so it does not wait for the
  upload TTL. Its next begin resumes or replaces the upload (at the head's
  sequence) or publishes above it; a commit under the earlier token is
  refused. If the relay had already raised the sequence high-water mark, a
  begin at that sequence is `409 stale_sequence` and only a higher one
  publishes. Every
  grant, including a re-acquire by the same device,
  increments the fencing token, which fences an earlier process of that
  device too. Refusals: `must_restore_first { headSequence, latestSequence }`,
  `lease_held { holder, expiresAt }`, `publish_in_progress { headSequence }`.
- **Renew** needs the holder, the current token, and an unexpired lease.
  **Release** needs the holder and the current token. Revoking a device clears
  any lease it holds and bumps the token.
- **Publish.** Begin records the caller's token with the upload and refuses
  (`must_restore_first`) a caller that is not the unexpired holder with that
  token or whose sequence is not above the head (or at a head that is the
  caller's own pending upload). That begin check is
  advisory; commit enforces: after the digest check it advances the head
  only for the holder with the recorded token, while the upload is still
  pending, forward under an unexpired lease (or, for a retried commit, a head
  already at that sequence). A refused commit discards the upload and answers
  `409 must_restore_first`.
- **Deletes** never remove the head or the latest committed snapshot, so a
  head without a row is always an abandoned upload, never deleted data.

The lifetime is `VAULT_RELAY_LEASE_TTL_SECONDS` (default 300, 30 to 3600); a
client may ask for less with `ttlSeconds`. Clients judge expiry from `ttlMs`
on their own monotonic clock, never by comparing `expiresAt` with local time.

### Account supersession

After a family restarts its vault because the recovery secret is lost
(`@happyvertical/smrt-app-runtime`, vault key lifecycle `restartAccount`), the
account layer creates a new account and replaces the old one. The relay
records only the replacement; it still cannot read anything.

A replaced account answers `409 account_superseded` (no other detail, and
never the new account's id: a client does not follow the relay to another
account) to every device route that writes or offers a snapshot: lease
acquire and renew, begin, chunk upload, commit, snapshot delete, list,
latest and lease status (the refusal on lease status is how a device proves,
before it follows the new account, that the old one was replaced). Lease
release, aborting an upload, and a snapshot's metadata and chunks by explicit
sequence stay available, so state can be cleaned up and a snapshot rescued by
hand. A stale device on the old account
therefore stops publishing into a line nobody follows, and restore-latest is
never handed the old vault. The new account is unaffected.

Only the admin listener sets or clears it, so a stolen device key cannot
silence or redirect an account. The account layer must re-authenticate the
human owner first. The `DELETE` is for an operator mistake or a restart that
never reached the working device; it does not undo a device that already ran
`restartAccount`, which has no local undo. The replacement must already hold an active
device and must not be replaced itself, so there are no chains or loops; the
check and the write run in one transaction with both accounts locked, so
concurrent calls cannot form one. Each set and clear appends a
`supersession_set` or `supersession_cleared` record to `vault_relay_audit`
(operator, account handle, the replacement's handle, and the original
`supersededAt`), which clearing does not remove.
Existing snapshots stay until an operator deletes them.

### Request signing

Each request carries `x-vault-account`, `x-vault-device`, `x-vault-timestamp`
(unix milliseconds), `x-vault-nonce` (16 to 64 base64url characters, single
use), `x-vault-content-sha256` (hex SHA-256 of the exact body; the empty-body
digest for bodiless requests), and `x-vault-signature`: the base64url Ed25519
signature over

```text
smrt-vault-relay-v1
<METHOD>
<path and query, as the server parses it>
<account id>
<device id>
<timestamp>
<nonce>
<body sha256>
```

`signRelayRequest()` builds these headers. Requests are rejected with one
uniform `401 unauthorized` when a header is missing or malformed, the
timestamp is outside the clock-skew window (default 5 minutes), the device is
unknown, revoked, or registered to another account, the signature does not
verify, or the nonce was used before. A body whose digest differs from the
signed digest is rejected with `400 content_digest_mismatch`. Account and
device ids match `[A-Za-z0-9][A-Za-z0-9_-]{0,127}`.

Entitlement denials answer `403` with the structured body from
`smrt-features` (`feature_upgrade_required` naming the granting plan, or
`feature_disabled`). If the entitlement lookup itself fails, the relay answers
`503 entitlement_unavailable`: it fails closed. An account that never held the
entitlement, or whose entitlement an operator disabled, is refused on every
route. An account that held it and stored snapshots is *lapsed*:

### Lapsed subscriptions

Owner decision #4819. When `backup.vault` lapses for an account that holds
committed snapshots:

- The relay records the lapse time the first time it observes it (a device
  request, or the operator sweep's discovery pass). The time is kept, never
  moved, and cleared when the entitlement is active again.
- **Writes are refused** (`begin`, chunk upload, commit, device snapshot
  delete) with `402 entitlement_lapsed` and `{ lapsedAt, restoreAvailableUntil }`.
  This code differs from the `403` upgrade/disabled denials and from the `401`
  authentication failure.
- **Reads stay open** for authenticated devices of the account: list,
  `latest`, snapshot metadata and chunk download, aborting an upload, and the
  lease routes (restore-latest holds the lease while it downloads).
- After `lapseRetentionDays` (default **90**, `VAULT_RELAY_LAPSE_RETENTION_DAYS`,
  1 to 3650) reads answer `410 retention_expired` and the account is eligible
  for the sweep. Writes keep answering `402 entitlement_lapsed`.
- **The sweep is an operator action, not a device action.**
  `POST /admin/v1/lapse-sweep` (admin token) with `{ dryRun?, limit?, cursor? }`
  and an optional `x-vault-operator` label header. Per run it handles at most
  `limit` accounts (default 10, at most 100) in two phases: a discovery pass
  over accounts with snapshots (resume with the returned `nextCursor`), which
  starts the window for lapses no device reported (`discovered`) and clears a
  recorded lapse of an account that is entitled again (`cleared`); and a
  deletion pass over lapses whose window has elapsed.
- **A renewal during the sweep keeps the data.** The entitlement is asked
  before the deletion and once more immediately before it, and the rows are
  removed in one transaction that needs the same lapse record to be there
  still. An account that is entitled again is `skipped` (`entitled`,
  `lapse_cleared`) with everything it had. A host that learns of a renewal
  should call `store.clearLapse(accountId)` at once: it either comes first and
  keeps the data, or waits until the removal is complete. The point of no
  return is the commit of that transaction. The window that remains is a
  renewal the relay is not told of (no `clearLapse`, no device request) between
  the second answer of the entitlement lookup and that commit: a few database
  statements, no object store call. A renewal after the commit finds an empty
  account, never a snapshot with missing chunks.
- **An account is swept only when its objects are gone.** An object the store
  refuses to delete keeps its chunk row (no device can reach it), the
  account is reported in `failed` (`{ account, objects }`) and not marked
  swept, and every later sweep tries again. `snapshots` and `bytes` count what
  that run removed, so the run that finishes such an account reports 0. In a
  dry run `failed` lists what is still waiting.
- **Audit.** Every deleted account writes a `lapse_sweep_started` record, then
  `lapse_sweep_completed`, `lapse_sweep_incomplete` (objects remain) or
  `lapse_sweep_cancelled` (nothing removed), to the append-only
  `vault_relay_audit` table: time, operator (label plus a fingerprint of the
  admin token, never the token), hashed account handle, snapshot count and bytes. Re-running is
  idempotent; a run that crashed mid-account is finished by the next one. A
  dry run reports the same result and changes and audits nothing, so it does
  not start a window: run a real sweep for that, or call `store.recordLapse`.
  A sweep leaves the account's high-water mark and lease head as they were.

## Admin API (account layer and operator)

Served on a separate listener, which must stay cluster-internal, and only when
`VAULT_RELAY_ADMIN_TOKEN` is set. Requests use `Authorization: Bearer <token>`.

| Route | Purpose |
| --- | --- |
| `PUT /admin/v1/accounts/:account/devices/:device` | Register a device key: `{ publicKey }` (raw 32-byte Ed25519 key, base64url). Idempotent for the same key. A revoked id, or a different key under an existing id, is `409`. |
| `DELETE /admin/v1/accounts/:account/devices/:device` | Revoke a device. Effective on its next request. |
| `GET /admin/v1/accounts/:account` | Usage, snapshot sizes and dates, device states, and the `accountHandle` used in logs and audit records. Never content. |
| `POST /admin/v1/accounts/:account/high-water` | Reset the sequence high-water mark of an account whose mark was pushed out of reach: `{ highWaterSequence, removeSnapshotsAbove? }`. The new mark may not exceed the current one. A snapshot or pending upload above it is refused (`409 snapshots_above_high_water`, sequences listed) unless `removeSnapshotsAbove` is `true`, which deletes those rows and their objects first. Logged as `high_water_reset`. Audited in `vault_relay_audit`: when anything is removed, `high_water_reset_started` (hashed account handle, previous and new mark, sequences, bytes) is written before the first delete; then `high_water_reset`, or `high_water_reset_refused` if the mark could not move. |
| `PUT /admin/v1/accounts/:account/superseded-by` | Replace an account (#4817): `{ supersededBy }`. For the account layer at the start of a vault restart, as soon as the new account exists with an active device (before the first backup into it): from then on a stale device cannot publish into the old line. `201` set, `200` repeated, `404 no_account`, `409 target_not_ready` (no active device), `409 target_superseded` or `409 account_is_target` (no chains or loops), `409 already_superseded` (another target). See [Account supersession](#account-supersession). |
| `DELETE /admin/v1/accounts/:account/superseded-by` | Undo it, for an operator mistake. `204`, or `404 no_supersession`. |
| `POST /admin/v1/accounts/:account/reconcile` | Recompute quota counters from snapshot rows. Run it while the account is quiet: a reconcile racing an upload can under-count until the next reconcile. |
| `POST /admin/v1/sweep` | Expire abandoned uploads and old nonces (also runs every minute). |
| `POST /admin/v1/lapse-sweep` | Audited deletion of lapsed accounts' snapshots after the retention window (#4819). `{ dryRun?, limit?, cursor? }`; see [Lapsed subscriptions](#lapsed-subscriptions). |

The audit operator is the optional `x-vault-operator` header plus a
fingerprint of the admin token.

The same hooks are available in-process: `relay.registerDevice()`,
`relay.revokeDevice()`, `relay.operatorView()`.

### Hosts that are not a generated smrt app

The relay's own tables are plain SQL, and nothing here checks them against a
smrt build. The plan lookup usually does: reading smrt collections (such as the
subscriptions behind `SubscriptionFeatureSource`) runs core's start-up check,
`assertDatabaseMigratedForBuild`. In a process that has no build manifest the
check cannot tell which build it is and refuses the first query, unless
`NODE_ENV` is unset, `development` or `test`. Such a host therefore works in
development and answers `503 entitlement_unavailable` in production.

If the host creates and versions that database's schema itself, declare it once,
where the handle is opened and before the first query:

```ts
import { declareRuntimeManagedDatabase } from '@happyvertical/smrt-core/migrations';

declareRuntimeManagedDatabase(db, {
  owner: '@example/vault-host',
  reason: 'This service creates and versions the schema in its own migration step.',
});
```

It covers this handle and its transactions, not another handle on the same
database, and is logged once. Collections still check that their tables exist.
If `smrt db:migrate` does migrate the database, do not declare it: point
`SMRT_BUILD_MANIFEST` at the build's `.smrt/manifest.json` instead.

## Storage

Chunk bytes live in an object store under relay-derived keys,
`v1/<account handle>/<upload uuid>/<index>.<random object id>`; no
client string becomes part of a key. The account handle, also used in logs and
audit records, is HMAC-SHA-256 of the account id keyed by
`VAULT_RELAY_HANDLE_SECRET`. The relay never stores, logs or returns the secret.
Give every replica the same value and keep it backed up with the database:
**changing or losing it orphans every stored object**, because the relay can no
longer derive the keys they are under. Each write attempt gets its own object,
and a chunk row is recorded only while its upload is still pending, so a write
that lands after an abort, expiry, or publish is deleted instead of counted. `FilesystemObjectStore` (atomic temp-and-rename writes) serves
tests and single-node development. `createS3ObjectStore()` uses the
`@happyvertical/files` S3 provider with path-style addressing for Garage.

Metadata lives in the service database (PostgreSQL, or SQLite) in ten
`vault_relay_*` tables. `migrateVaultRelayV1(db)` and
`migrateVaultRelayLeasesV1(db)` create them idempotently.
Run it as the deployment's migration step (`node dist/cli.js migrate`); the
server checks the tables exist at readiness and never creates schema while
serving.

**Upgrading to account supersession (#4817).** `migrateVaultRelayV1` now also
creates `vault_relay_supersessions`. Re-run the migration job (it is
idempotent) **before** deploying this version: until the table exists,
`/readyz` reports `schema_missing` and the relay is not ready, and every
device route that checks supersession (backup, restore, lease acquire and
renew) fails.

**Upgrading to the lapse window (#4819).** `migrateVaultRelayV1` also creates
`vault_relay_lapses` and `vault_relay_audit` (plain `CREATE TABLE IF NOT
EXISTS`, no change to existing tables). Re-run the migration job before
deploying this version; until then `/readyz` reports `schema_missing`.

**Upgrading to the keyed account handle and limits (#4819).** Set
`VAULT_RELAY_HANDLE_SECRET` before deploying; the server does not start without
it (the migration job does not need it). Object keys written by earlier versions
used a different handle and are not readable afterwards (no deployment held
data; a pre-release build keeps its objects only if the secret is set to its
stored `account_handle_salt` value). A `vault_relay_settings` table left by a pre-release build is unused and
may be dropped by the operator. A SQLite URL now needs
`VAULT_RELAY_ALLOW_SQLITE=true`, and the admin listener needs
`VAULT_RELAY_ADMIN_HOST` to be reachable from another host.

## Required configuration

These are owner inputs. The relay has no defaults for them and refuses to start
without them (except the admin token, see its row). Values are not chosen here.

| Variable | Meaning |
| --- | --- |
| `VAULT_RELAY_DATABASE_URL` | Relay metadata database (`postgres://…`; a SQLite path only with `VAULT_RELAY_ALLOW_SQLITE=true`). Secret. |
| `VAULT_RELAY_ENTITLEMENTS_DATABASE_URL` | Database holding the platform's feature and subscription tables, read for `backup.vault`. May equal the relay database. Secret; read-only access suffices. |
| `VAULT_RELAY_STORAGE` | `s3` in deployment (`filesystem` for development). |
| `VAULT_RELAY_S3_BUCKET` | Garage bucket for ciphertext. |
| `VAULT_RELAY_S3_ENDPOINT` | Garage S3 endpoint URL. |
| `VAULT_RELAY_S3_REGION` | Region name the Garage cluster is configured with. |
| `VAULT_RELAY_S3_ACCESS_KEY_ID`, `VAULT_RELAY_S3_SECRET_ACCESS_KEY` | Bucket-scoped Garage key. Secret. |
| `VAULT_RELAY_QUOTA_MAX_BYTES` | Per-account byte quota (committed plus pending). |
| `VAULT_RELAY_QUOTA_MAX_SNAPSHOTS` | Per-account snapshot quota (committed plus pending). Must exceed `KEEP_LAST`. |
| `VAULT_RELAY_RETENTION_KEEP_LAST` | Newest committed snapshots always kept (at least 1). |
| `VAULT_RELAY_RETENTION_KEEP_WITHIN_DAYS` | Also keep snapshots committed within this many days (0 for none). |
| `VAULT_RELAY_HANDLE_SECRET` | Key of the account handle. At least 32 bytes with at least 8 distinct characters, surrounding whitespace ignored; generate with `openssl rand -hex 32`. The same value on every replica; changing it orphans stored objects. Secret. |
| `VAULT_RELAY_ADMIN_TOKEN` | Admin bearer token, at least 32 characters. Secret. Optional to the process: without it the admin listener does not start, so the account layer cannot register devices. |

Optional technical settings: `VAULT_RELAY_PORT` (8080), `VAULT_RELAY_ADMIN_PORT`
(8081), `VAULT_RELAY_MAX_CHUNK_BYTES` (8454144), `VAULT_RELAY_UPLOAD_TTL_SECONDS`
(86400), `VAULT_RELAY_MAX_CLOCK_SKEW_SECONDS` (300), `VAULT_RELAY_MAX_SEQUENCE_JUMP` (1000),
`VAULT_RELAY_LEASE_TTL_SECONDS` (300), `VAULT_RELAY_LAPSE_RETENTION_DAYS` (90, 1 to
3650). With `VAULT_RELAY_STORAGE=filesystem`,
`VAULT_RELAY_STORAGE_PATH` is required. The limits above are optional too.

`VAULT_RELAY_ADMIN_HOST` is the address the admin listener binds, **loopback
(`127.0.0.1`) by default**. Set it to `0.0.0.0` in a container whose admin port
is reached through a cluster-internal Service. `VAULT_RELAY_ALLOW_SQLITE=true`
accepts a SQLite path as a database URL (development and single-node only);
without it any URL that is not `postgres://` stops startup.

The deployment also needs, from the owner: the namespace, the public domain and
TLS for the device API, the image registry and digest, and network policy that
keeps the admin port private. The device Ingress must accept request bodies of
at least the maximum chunk size plus headroom: with the default 8 MiB + 64 KiB
chunks, set the ingress body limit to at least `9m` (`10m` in the `smrt-app`
chart's allowed set; ingress-nginx defaults to `1m`). Keep
`VAULT_RELAY_MAX_CHUNK_BYTES` below the ingress limit the chart permits.

## Deployment

`packages/vault-relay/Dockerfile` builds the image from the repository root:

```sh
docker build -f packages/vault-relay/Dockerfile -t <registry>/smrt-vault-relay:<version> .
```

The image runs as `node`, listens on 8080 (device API) and 8081 (admin API),
and takes `serve` (default) or `migrate` as its command. For the `smrt-app`
chart (see the [deployment guide](../../docs/content/deployment.md)), model it
as:

- one `web` workload, `writer: true`, command `["node", "dist/cli.js", "serve"]`,
  port 8080, `VAULT_RELAY_ADMIN_HOST=0.0.0.0`, `readinessProbe` `GET /readyz`, `livenessProbe` `GET /healthz`,
  every variable above from named, immutable Secret keys, and a pod and
  container security context that is non-root with a read-only root
  filesystem (the relay writes nothing locally with S3 storage);
- the migration job with command `["node", "dist/cli.js", "migrate"]` and only
  `VAULT_RELAY_DATABASE_URL`. The DDL is idempotent; the chart's
  `smrt-release-v1` wrapper requirements still apply and are an adoption task;
- the admin port exposed only through a cluster-internal Service, never the
  Ingress.

The relay keeps no state on local disk with S3 storage, so replicas can scale
horizontally: every security check is a conditional database statement. All of
them need the same `VAULT_RELAY_HANDLE_SECRET`; rotating it is not supported,
since stored objects would be orphaned.

## Security model

| Threat | Control | Test |
| --- | --- | --- |
| Unauthenticated or replayed request | Ed25519 signature over method, path, account, device, timestamp, nonce, body digest; skew window; primary-key nonce table | `relay.test.ts` authentication |
| Revoked device, or another account's device | Device lookup by (account, device), active only; ids never reused | `relay.test.ts` authentication |
| Cross-account access | Every query scoped by the authenticated account; uploads looked up by (account, upload) | `relay.test.ts` cross-account isolation |
| Request floods | Global, per-account concurrency and per-account rate limits; connection and pool bounds; cached readiness | `hardening.test.ts` |
| Quota or size abuse | Atomic conditional reservation; declared length checked before buffering; chunk cap | `relay.test.ts` quotas and request bounds |
| A device erasing the only restorable snapshot | Conditional delete only below the head and below the newest committed snapshot; refusal and removals audited by device and sequence | `relay.test.ts` device deletes |
| Partial upload becoming latest | Pending status; commit verifies every chunk and the whole digest | `relay.test.ts` atomic publish |
| Sequence rollback or overwrite | Account high-water mark advanced conditionally; unique (account, sequence) | `relay.test.ts` atomic publish |
| One commit pins the high-water mark out of reach, so every later upload is stale | Step cap at begin and inside the advance statement; operator reset on the admin listener, audited | `relay.test.ts` sequence step cap and high-water reset |
| Entitlement bypass, off plan | `requireFeature('backup.vault')` per request from server-side grants; fails closed | `entitlements.test.ts` |
| Writing after the plan lapsed; data lingering forever, or a family locked out of its own data (#4819) | Writes `402 entitlement_lapsed`; reads open for `lapseRetentionDays` from the first observed lapse, then `410`; audited operator sweep deletes, tied to the lapse still standing, and retries refused objects | `lapse.test.ts` |
| Leakage through logs, listings, or storage | Logs carry route, status, and a hashed account handle only; operator view is sizes and dates | `blind-operator.test.ts` |
| Two devices publishing divergent lines | Lease row: one holder, base must be the head, head advanced at commit only by the holder's recorded fencing token | `lease.test.ts` |
| Lease theft or reuse after expiry; stale fencing token | Holder and token must both match; relay-clock expiry; token bumped on every grant and on revocation | `lease.test.ts` expiry and takeover, re-acquire fencing |
| Replayed acquire | Signed nonce and timestamp | `lease.test.ts` replay |
| A stale device keeps publishing into a replaced account, or restore-latest is offered the old vault (#4817) | Admin-set supersession; writes, list and latest refuse with `409 account_superseded` | `supersession.test.ts`, `restore-e2e.test.ts` restarted account |
| A stolen device silences or redirects an account | Supersession exists only on the admin listener; the refusal names no other account | `supersession.test.ts` set by the account layer only |
| Supersession chains or loops | Target must have an active device and must not be replaced; checked and written in one locking transaction | `supersession.test.ts`, `supersession-audit.test.ts`, `postgres.optional.test.ts` |
| Untraceable supersession or reset | Append-only audit records that survive clearing | `supersession-audit.test.ts` |
| Path traversal in object keys | Keys derived from hash, server UUID, and index; regex and containment checks | `storage-and-config.test.ts` |

Residual risks: a publish whose head advanced but whose commit was never
retried or replaced by its own device blocks other devices' acquire
(`publish_in_progress`) until the upload TTL expires; the relay is trusted to name the latest snapshot to a
device with no local history (a device with history refuses anything below
the highest sequence it has seen). An operator can see ciphertext sizes, timing, and device ids
(an HVSF snapshot also carries its producing device id, key id, generation, and
length in a clear file header that the relay stores but never parses);
quota counters can over-count after a crash between steps (`reconcile`
repairs it); a crash between storing a chunk object and recording it can leave
one unreferenced ciphertext object.

## Development

```sh
pnpm --filter @happyvertical/smrt-vault-relay test
pnpm --filter @happyvertical/smrt-vault-relay typecheck
pnpm --filter @happyvertical/smrt-vault-relay test:postgres   # needs a CI PostgreSQL URL
```
