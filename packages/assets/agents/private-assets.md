# Private asset records

`Asset.accessMode` is `public` by default: the record is available through ordinary
asset APIs subject to the existing tenant/authentication checks. It does not mean
that the underlying bytes are publicly hosted. `private` records are excluded
from ordinary list/get, projection/count and parent STI hydration, even in system
or super-admin contexts. The policy is installed by importing Asset itself.
Generated REST/MCP updates and deletes cannot discover a private record.

A trusted server may use `withPrivateAssetAccess({ tenantId, actorUserId,
ownerProfileId, assetIds }, callback)` after independently authorizing the actor's
relationship to the owning business record. Never expose this capability as a
request option or populate it from arbitrary request JSON. It permits only the
exact private IDs and owner; ordinary public rows are not included within that
scope. The current tenant/user must match at each operation. Nested scopes may
only narrow IDs with the same owner, and scopes close when their callback ends.
Await every operation inside the callback. Node servers use async-local storage
for this form. A trusted standalone host calls
`withPrivateAssetAccessOnDatabase(executor, access, callback)` and constructs
its collections and runtimes on the executor supplied to the callback. Ordinary
calls through the original executor retain their ordinary visibility, including
during the callback. Open the asset scope on the current transaction executor
when writing, and await every read or write before returning. The scoped
executor and records bound to it cannot be reused after the callback ends.


Hosts that only need display metadata call `runtime.getPrivateAssetMetadata({
tenantId, actorUserId, assetId })` after the same host authorization. It resolves
the owner internally, performs a guarded read of exactly that one ID, and returns
an allowlisted projection (never owner, `sourceUri`, description or metadata) or
`null` for missing, public and other-tenant assets. It never exposes the
capability.

Private writes require the same capability. Classification and ownership of an
existing private record are immutable. Core applies a mandatory persisted-write
predicate at the final database mutation, including natural-key adoption, so an
ordinary create/upsert cannot overwrite a private record that committed after its
pre-save probe. Guarded new writes never fall back to an unconditional SDK upsert;
a late insert collision can require a caller retry. The instance transaction
executor is used throughout. Raw `AssetCollection.query()` is rejected because
arbitrary SQL cannot reliably preserve the private-row predicate; use the guarded
list/get APIs. `findGlobal` and `findWithGlobals` retain their behavior through
guarded list reads. Direct database access is trusted infrastructure, not an
untrusted request API.

Private bytes must reside in non-public storage. HTTP(S) source locators are
rejected for private records; hosts must also configure private bucket/filesystem
ACLs. Hiding a locator cannot protect bytes already publicly accessible. Serving
routes must authorize the business relationship, validate their signed claim and
open only that exact asset capability before resolving the record.

## Schema and release

The new `access_mode` column has a `public` default, preserving existing asset
visibility after explicit migration. Generate/apply the normal manifest migration
before running the new runtime; runtime checks never create or alter application
schema. Rebuild assets and downstream manifests. A low-cardinality standalone
index on access mode is not added: exact reads use the primary key and scoped
lists retain their existing tenant predicates/indexes.

Education captures and split worksheet pages are private from their initial
transactional insert. External bytes use the Education service's compensating
cleanup contract.

## Standalone private bytes

Configure `createAssetRuntime({ db, storage: { type: 'private-bytes', driver } })`
with an app-private SQLite byte driver. The driver receives the asset's bound
executor and the canonical `asset-private:/tenant/owner/type/id.ext` locator.
The same executor governs the private record and its bytes. The standalone
host owns byte-table migration, backup and restore. The storage contract lives
in Assets. Use `parsePrivateAssetLocator` from `@happyvertical/smrt-assets/locator`
to inspect a canonical locator for restore validation.

Within an exact private asset scope, create the record, compute its locator
with `store.planFile`, persist the locator, and call `store.preserveFile`
with the same options and a `Uint8Array`. The driver returns `null` only for
absent bytes and inserts without replacing a retained payload. A retry adopts
identical bytes. `store.readBytes` returns `Uint8Array` for the host's authorized
attachments. Read and removal require the exact scope and a matching locator.
The existing filesystem provider retains its Node `Buffer` read API.

### Validation for #6658

| Invariant | Trigger and allowed result | Failure result | Executor and runtime |
| --- | --- | --- | --- |
| Explicit scope | Private get/list/count through a scoped database sees one allowed asset | Concurrent ordinary access sees no private assets, foreign actor and widening fail, closed scope fails | Real SQLite collection with a shared physical database and separate executor identities |
| Exact locator and retained bytes | Authorized worksheet capture plans and preserves a subarray. An equal retry adopts it. | Changed bytes and a locator for another owner fail. A rolled-back capture leaves no record or bytes. | Real SQLite transaction with a test byte driver. The native host provides its driver and exercises it separately. |

Run `pnpm --filter @happyvertical/smrt-assets exec vitest run src/asset-store.test.ts src/__tests__/private-asset-access.test.ts`.
