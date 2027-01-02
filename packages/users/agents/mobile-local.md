# Local mobile identities

`@happyvertical/smrt-users/mobile-local` exports canonical identity collections,
password and session services, and `provisionLocalPasswordOwner`. It does not
create REST, CLI, or MCP authority mutations. The local runtime owns the database,
migrations, first-install ledger, and serialized transactions. Never expose the
setup function as an unauthenticated HTTP endpoint.

First setup calls `provisionLocalPasswordOwner` in the runtime's caller-owned
transaction under its immutable tenant/user context. The database must have no
users, tenants or memberships. The function validates the ordinary password
policy before writes, seeds the ordinary roles and grants, and creates one
same-tenant Person type, Person, active User and owner Membership. It inserts the
first password credential only. Any failure must roll back the entire caller
transaction. It returns identity references, not a bearer or an impersonation
capability. Retrying after a committed setup fails closed.

First-owner setup opts into `bulkCreates` on ordinary role/catalog seeding.
The same complete catalog and default role matrix are planned before writing;
contiguous new rows are passed to canonical `createMany` in the existing bounded
batches. Updates, removals, transaction ownership and retry behavior are unchanged.
Core retains validation, interceptors, per-row change records, and per-record
fallback for lifecycle overrides or auditing. Other seeding callers retain their
existing default path.

`mobile-local-seeding.test.ts` uses file-backed SQLite through `getTestDatabase`.
It counts public query and data access calls on the caller's transaction and
nested savepoints, excluding transaction control, setup and verification reads.
With 559 permissions and 1,197 grants, ordinary seeding made 5,498 calls, bulk
seeding made 338 (93.9% fewer), and an unchanged retry made 20. These counts
measure work at the database API boundary. They do not predict native bridge
traffic or device latency. The test compares the full stored catalog and role
grants, verifies each change record, and covers caller rollback, retry and
lifecycle fallback.

The owner signs in through `PasswordCredentialService.signIn({ identifier,
password, tenantId })`. Construct both password and session services with the
trusted `localTenantId`. It comes from the opened dataset, never form input.
Use the same explicit password policy on setup and subsequent sign-in. A pepper
must be durable and transferable under the host's backup policy; alternatively
the existing explicit `allowUnpepperedPasswords` policy is supported. No pepper
is generated automatically. Browser scrypt uses the same parameters, framing and
encoded hash as Node; Node retains its native implementation. Session and limiter
hashes retain their existing SHA-256 wire format.

Local permission resolution requires an active root tenant, exact configured
local tenant, and direct active membership. It never enters a system context,
inherits memberships, or enables ancestor-read policy. Role/group grants and
membership DENY retain their ordinary meaning. Session reload reads live
membership; removing membership revokes access. Changing the active person
requires a fresh local runtime realm and genuine sign-in, not an actor override.

`TenantCollection.withTenantLocalReadScope` requires an affirmative authorizer
with `mode: 'local'` and includes only the active tenant. Catalog services must
explicitly select that policy. Global and ancestor content is not available.

## Validation contract

- First setup: real SQLite canonical records, password policy, direct owner
  membership, actual password sign-in and live session readback.
- Refusals: missing trusted context, repeated setup, wrong password, foreign
  configured tenant and revoked membership.
- Primitive parity: Node/browser scrypt bytes for non-ASCII input and pepper
  framing; Node SHA-256 comparison for session/enrollment keys; token shape.
- Scope: exact actor and tenant, no global/ancestor scope, deny authorizer,
  missing tenant/actor, and exception cleanup.

Run `pnpm --filter @happyvertical/smrt-users test --
src/__tests__/mobile-local-identity.test.ts
src/__tests__/mobile-local-seeding.test.ts
src/__tests__/credential-crypto-portable.test.ts
src/__tests__/hierarchical-tenants.test.ts` and package typecheck/build.
Real WebView memory, startup, durability and platform qualification remain host
acceptance work; Node tests do not establish device support.
