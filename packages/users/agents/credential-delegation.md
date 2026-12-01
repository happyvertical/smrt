# Credential delegation (#5788)

`CredentialDelegationService` owns bounded issuer appointments and immutable child
authority lineage. It creates no secret, token, login session, custody ledger or
permission context. SDK custody still owns signed receipts, finalization,
recovery and rotation. Its rotation parent is **not** this authority parent.

## Host contract

Construct once per initialized caller transaction with
`create({db: tx, transaction: 'caller', policy})`. Every callback receives exactly
`tx`; no nested transaction is opened. Let every service, database, authentication
or audit error escape the transaction. Insert the application credential row in
that same transaction before `bindChild`; a failed binding must roll it back.

The construction-time policy is trusted code, never request JSON. Its functions
and finite vocabularies are captured when the service is created. EVERY policy
callback (including authentication, owner/custody lookup and audit) runs under
`withTenant` for the exact operation tenant, with system context cleared and
super-admin bypass false. Only internal persistence uses system context. The
same database executor and actual caller permission/principal context are retained.
Each invocation captures the actual caller before internal system scope; existing
SessionPermissionContext is authoritative, otherwise the traditional Tenancy
user/permissions are preserved only for that exact tenant. Foreign identities and
bypass flags are never copied. Concurrent and nested invocations remain isolated;
no approving-human identity or session is installed. Nested ambient tenancy is
restored even when a callback throws. Normal tenancy-aware collections/permission
gates therefore remain active inside host resource and authorization callbacks:

- `authenticate(db)` resolves the real authenticated request actor. Method actor
  arguments are assertions checked against this result, never authentication.
  Do not infer identity from an ambient system context or an audit session label.
- `isHumanOwner({db,actor})` verifies current owner eligibility in the exact tenant,
  including membership/role changes. Preserve database locks/version preconditions
  on the host's owner-eligibility records through commit. Users and tenant rows are
  already reserved by this service. Service actors can never appoint or revoke.
- `resolveCredential({db,credentialId,lock:true})` verifies the server-owned app
  credential, custody state, kind, service user/profile and bounds. It must lock
  against **all** host credential/custody lifecycle writers until commit; a cache
  or unverified receipt/request object does not satisfy it. Lock/reload failures
  must throw, never return an optimistic snapshot. Opaque host credential IDs are
  text, not foreign keys to a consumer package.
- `resolveIssuerBounds({db,issuer})` freshly derives live principal permissions
  and resource ceilings. Preserve the host's required role/resource locks or
  revision preconditions through commit. Never union approving-human permissions.
- `validateResources` verifies actual tenant ownership and relationships for all
  finite resource IDs. `authorizeContext` verifies current contextual ACL and
  approval constraints. Both are called at issuance and every child validation;
  downstream semantic action gates still run inside the actual mutation.
- `audit` persists the immutable event using `db` and is awaited. It records the
  actual actor separately from approving-human provenance. An external transport
  cannot provide atomic rollback; write its outbox/event in this transaction.

`delegableCapabilities` lists only ordinary, child-safe capabilities. Never include
issuer appointment/issuance, owner identity, ownership mutation, workspace deletion
or financial commitment authority. This vocabulary is application-specific; no
generic policy language is interpreted here. `resourceDimensions` is likewise an
explicit finite allowlist. Unknown request keys/capabilities/dimensions deny.

## Operations and lifetime

- `appoint` requires an authenticated active human owner and active exact-tenant
  service principal. Bounds/custody policy/provenance are immutable; changes revoke
  and replace. `revokeAppointment` is terminal, human-owner-only and idempotent.
- `validateIssuer({appointmentId,authenticatedIssuer,parentCredentialId})` returns
  fresh ROOT proof without creating a child. `parentBounds` and `issuerBounds`
  describe the separately approved root credential and live service authority;
  `appointment.bounds` remains the distinct CHILD-issuance ceiling. The host
  intersects root/live bounds for ordinary actions under its explicit root
  approval, never approving-human permissions. A workspace-wide root may have a
  project-bounded child ceiling. A bound child cannot validate as a root issuer.
- `bindChild` requires the authenticated issuer's exact presenting parent credential,
  active appointment, live approver and issuer. The host-inserted child must be a
  different service principal, never owner-kind or another issuer. A bound child
  can never become an authority parent, even if a host row is mislabelled issuer.
- `validateBinding` freshly rechecks every ancestor, custody and child lifecycle,
  live owner/issuer, tenant, policy version, bounds and contextual constraints.
  Call on every authentication and meaningful action; never cache across requests.
  `now` can only advance effective time, so stale supplied time cannot revive access.

Capabilities and every dimension attenuate appointment, current issuer authority
and presenting parent simultaneously. All dimensions must be explicit: `null`
means workspace-wide only if all ceilings are unbounded; `[]` means no resources.
Child/appointment expiry is mandatory; only host parent/live ceilings can have
`expiresAt:null`. Lease is a positive safe integer bounded by every ceiling and
the child's usable lifetime at issuance. Stored lease ceilings do not extend
expiry: downstream leases must still expire by the credential's absolute expiry.

Tenant no-op writes serialize appointment/revocation/issuance before reads and
version repeatable-read snapshots; user no-op writes reserve lifecycle rows.
Busy/serialization failures require whole-transaction rollback and retry. An
identical still-live request/key replays without duplicate audit after fresh
lineage/context checks. Creation-only lease-versus-remaining-lifetime validation
applies only to new bindings, not to the original stored lease on a retry; changed actor, parent,
child, bounds, custody policy or revision denies. Parent rotation does not reparent
children; revoke/expiry/orphaning/retirement/owner loss denies next use without
waiting for cleanup. Trusted lifecycle cleanup may mark a binding revoked; there
is no agent privilege to repair or expand its lineage.

## Storage and validation

Both models have closed generated API/MCP/CLI surfaces and native UUID relations
to users/tenants; approving profiles use the canonical cross-package reference.
The normal users build generates schema and migration artifacts from these models.
Consumers must run their generated `smrt db:migrate` before enabling the service;
runtime does not create schema. Existing credentials/grants are never appointed
or broadened by this additive migration.

`credential-delegation.test.ts` runs SQLite by default, DuckDB with
`SMRT_DELEGATION_DIALECT=duckdb`, PGlite with `SMRT_TEST_PGLITE=1`, and isolated
server Postgres with `TEST_DB_ADAPTER=postgres` plus explicit `DATABASE_URL`.
`pnpm test:credential-delegation:postgres` uses the existing CI fixture launcher.
The server concurrency run is required release evidence; a skipped environment
does not count. Agent workers never provision containers; integration owns it.
