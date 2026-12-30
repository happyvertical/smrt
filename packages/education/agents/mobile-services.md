# Portable service preparation (#6658)

## Architecture and state ownership

Education retains ownership of catalog, enrollment, progress, submission and grade
records (KEEP). The existing services and closed model decorators remain the only
domain mutation boundary. `./services` exposes those existing services without
recipes, source import or ingestion entry points (EXTEND). This is not a second
implementation or a generated CRUD surface.

Core owns collections and transactional executors; tenancy owns active context;
users owns catalog read scope; assets owns private file persistence (KEEP). A host
must bind trusted actor and tenant identity, install migrations before operations,
and pass authorization callbacks using the current transaction executor. Request
JSON is not an authority source. A local owner record alone does not establish
these capabilities.

Submission bytes become Uint8Array (Buffer remains a compatible subtype), and
incremental SHA-256 retains the existing persisted capture/source digest format.
This avoids allocating a concatenation of up to 100 uploaded pages. No sync,
cryptographic protocol, or alternate authorization is introduced.

## Test design before implementation

- Capture digest compatibility: Unicode metadata, binary subarray pages, multiple
  pages, notes and intake produce the exact historical Node digest; reordering or
  changed bytes changes the digest. Unit tests compare the legacy digest oracle.
- Browser byte contract: Uint8Array is accepted by page validation; empty,
  oversized and non-byte values remain invalid. Existing Node Buffer callers are
  retained. Existing submission service suites verify actual storage and replay.
- Existing SQLite service tests cover guardian/learner allow and deny, exact
  tenant context, rollback, private storage compensation and idempotent capture.
  No authorization or transaction behavior is replaced by portability work.
- Build the service entry in a browser consumer to identify real dependency
  closure failures; a source-level absence of Node imports is not device proof.
- Commands: `pnpm --filter @happyvertical/smrt-education exec vitest run
  src/__tests__/submission-digest.test.ts src/__tests__/submission-service.test.ts`,
  package `typecheck` and `build`. Parent owns broader integration gates.

## Runtime qualification

The services require working browser implementations of core collections,
tenancy execution context, user catalog scope and private asset runtime. The
entry point alone does not qualify Android or iOS, nor prove force-stop durability,
recovery, schema upgrades or execution on physical hardware. Provider imports,
source ingestion and network media remain separate capabilities; offline starter
content must be packaged and licensed by the host. Revalidate current package
exports and the actual bundled dependency closure before claiming WebView support.

## Host composition

Use `CatalogService(..., authorize, { scope: 'local' })`,
`LearnerService(db, authorize, authorizeCatalog, { catalogScope: 'local' })`, or
`SubmissionService(db, authorize, authorizeCatalog, { catalogScope: 'local', storage })`.
`LessonWorkService` extends the submission service with the same options. The
local catalog path calls `TenantCollection.withTenantLocalReadScope` and accepts
only its `local` authorization mode; absence of that capability fails closed.
Server defaults retain hierarchical catalog behavior. All existing active-context
user and tenant checks remain enforced.

For SQLite-owned private bytes use the assets package's `private-bytes` provider.
The Android SQLite driver advertises an 8 MiB per-file ceiling through
`maxAssetBytes`. Check file size in the picker before reading it. Education
checks each page before capture and each extracted PDF before storing it.
The service passes the exact private-access executor capability to asset runtimes
and material collections. It does not retain that executor after the callback.
Private byte writes roll back with metadata; external-file compensation applies
only to the other storage providers. The local host must use the runtime's
transaction and the same database byte provider, including for host-owned
`withExecutor` compositions. Authoritative scope and provider configuration belong
to the trusted host, never an operation payload.

`Uint8Array` accepts camera/File bytes without a Buffer polyfill. Existing Buffer
uploads, capture idempotency digests, source hashes and lesson-work canonical
revision digests remain compatible. Private material delivery must still perform
authorized asset lookup on every read; an asset identifier is not a grant.

Additional test cases: explicit local catalog selection never invokes hierarchy,
rejects mismatched actor tenant/mode and fails closed without the capability.
Existing lesson work pipeline tests verify canonical revisions and guardian
completion after the hashing change.

SQLite regression `submission-private-bytes.test.ts` exercises a database-owned
byte driver, replay without a second write and a provider failure after insertion:
both the byte row and asset metadata must roll back, and no external compensation
may run. This is a service-level transaction test, not native Android durability
or browser-bundle qualification.
