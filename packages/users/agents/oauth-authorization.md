# Hosted OAuth authorization

`SmrtOAuthAuthorizationStorage` implements the protocol-neutral storage contract
from `@happyvertical/auth/server`. Apply normal SMRT migrations before starting
the server. The six `users_oauth_*` models are sensitive and have no generated
REST, MCP or CLI operations. Keep their tables on the private application
connection; public catalog roles must not read them.

`SmrtOAuthAuthorizationService.create({ db, scopePermissions })` supplies the
session boundary. `approve(server, parsedRequest, sessionId)` loads the existing
session again, checks its active user and tenant membership, and records
consent for the requested scopes whose configured permissions the session holds
(requested ∩ held, #5110). The stored grant, the SDK code, the token response
`scope` (RFC 6749 section 3.3) and both tokens carry only that subset, passed by
approving `{ ...request, scopes: granted }`; the SDK refresh path refuses any
scope beyond the grant (`invalid_scope`); a role that lost a mapped permission
gets the whole refresh refused (no partial clamp), so refresh never widens. A
request with no `scope` parameter now yields `access_denied` (it used to store
an empty grant). No held scope: `access_denied`. `refuseUnheldScopes: true`
restores all-or-nothing consent. `consentScopes()` and the `authorize` handler
report the narrowed `scopes` (and `requestedScopes` when different). Existing magic-link,
password and OIDC sessions work without a separate identity mapping. Parent
session validity and session permission ceilings are enforced by SessionService.
Unmapped scopes are never granted. An empty permission mapping explicitly permits a
scope for any valid session. OAuth does not grant super-admin bypass.

Pass `service.identity` to the SDK server. It revalidates the stored consent on
both code exchange and refresh. A permission loss denies the grant rather than
silently expanding or partially authorizing it. The consent-time permission
snapshot is an upper bound even if the host later changes its scope mapping.

After `server.verifyAccessToken(token, resource)`, always call
`service.validateAccessTokenClaims(payload)`. A non-null result is a server-only
SessionContext whose permissions and permissionCeiling are limited to the
verified token's mapped scopes. Do not serialize that context: it contains the
session credential. The JWT carries only a non-secret `smrt_grant_id`, subject,
client, tenant and scopes. JWT signature verification alone does not check live
session, user, tenant or consent revocation.

`listGrants(sessionId)` returns safe account-settings projections.
`revokeGrant(sessionId, grantId)` checks ownership and atomically revokes the
consent, outstanding codes, and all refresh descendants. Revoking or replaying a
managed refresh token also revokes its consent, so existing access tokens fail
the live grant check. Repeating revocation is safe. A foreign grant returns false.

The `/sveltekit` export `createOAuthHandlers({ server, authorization,
getSessionId })` provides Fetch-compatible `authorize`, `consent`, `grants` and
`protocol` handlers. The host renders consent, supplies its existing cookie
lookup, and preserves a validated local return path through magic-link login.
Consent POST requires an exact same-origin Origin header. Keep the original
OAuth parameters on the authorization URL so the SDK can revalidate them.
`decision=approve` issues a session-bound grant after live authority checks.
Grant revocation POST has the same origin check and takes `grantId`. Account
and consent responses use private, no-store.

Set `redirectOnExplicitDenial: true` on `createOAuthHandlers` to let the client
finish linking after the user declines. A live session and a single
`decision=deny` yield a 303 to the exact registered callback from the
SDK-validated request. The callback carries `error=access_denied`, the
request's `state` if present, and the authorization server's advertised `iss`.
See [RFC 6749 §4.1.2.1](https://www.rfc-editor.org/rfc/rfc6749#section-4.1.2.1)
and [RFC 9207 §2](https://www.rfc-editor.org/rfc/rfc9207#section-2).
Denial leaves consent and authorization-code storage untouched. Invalid or
ambiguous requests, including callbacks that already carry OAuth code-response
fields, receive local errors. By default, an explicit denial receives a local
403. A host with a custom durable consent handler can send verified explicit
denials through this adapter and continue to use its own approval handler.

## Durable tenant consent (#6182)

Set `durableConsent` when constructing the authorization service. Call
`approveDurable(server, parsedRequest, sessionId, expected)` only from a trusted
host consent handler. The handler must verify browser session ownership and
same-origin/CSRF protection, parse the OAuth request through the SDK, and require a
separate, explicit approval for continued access to the named tenant and scopes.
The host must explain the absolute expiry, how to revoke the grant, and that
switching tenants and ordinary browser logout leave this grant active.
`previewDurableConsent(parsedRequest, sessionId)` verifies the current browser
session, direct tenant membership, exact configured resource and scopes, and
current authority. It returns only the subject, tenant, membership, authority
version and lifetime in seconds. Keep that binding server-owned and associate it
with the exact parsed request and browser session. Pass it as `expected` at
approval so changes to the binding or displayed lifetime fail closed. Include a
fresh server-generated version 4 UUID as `expected.approvalId` to issue at most one code
per decision, including concurrent submissions and retries after issuance failure.
The generic SvelteKit handler continues to issue session-bound grants for other
clients.

Configure `allowedGrants` with entries of `{ clientId, resource, scopes }`.
Each entry permits one exact pinned client and audience and one exact set of
scopes. A client ID listed in this policy is reserved for durable consent across
all resources. The standard consent preview, approval, code exchange, refresh,
and live access check refuse its session-bound grants, including grants issued
before the client was listed. Use a different client ID for session-bound
consent. All requested scopes must be currently held. A refresh can narrow
scopes but cannot add them. Set `lifetimeSeconds` from 1 through 2,592,000
(30 days). The expiry is fixed at approval, and refresh never extends it.
Existing consent rows keep their session-bound behavior after migration.

Approval requires an active canonical person in an unlayered, unrestricted
password, passkey, magic-link or OIDC session with an active direct membership
in the current tenant. The stored grant carries immutable subject, tenant and
membership identifiers and a consent-time permission snapshot for each mapped
scope. The grant carries no browser session credential.

Supply a trusted, live `resolveAuthorityVersion({ subject, tenantId, membershipId })`
that reads a durable generation for that exact authority binding. Missing,
blank, or unavailable versions deny. The host must change the generation
before or atomically with membership removal, suspension and reinstatement
(including use of the same membership row), tenant or user disablement and
reactivation, password recovery, and other security-wide revocations.
Generations must never be reused, and routine record `updatedAt` values must
not serve as generations.
A host without these lifecycle guarantees should leave durable consent disabled.

Use `service.identity` in the SDK server, including its code exchange and
refresh paths. On a dedicated issuer sharing OAuth storage with other clients,
set the storage option `refreshRevocationBinding: { clientId, resource }` to
restrict opaque refresh-token revocation to that exact client and resource.
After verifying signature, audience, expiry and token revocation
with `server.verifyAccessToken(token, resource)`, call
`service.validateDurableAccessTokenClaims(payload)` for this flow. It returns
`{ grantId, subject, tenantId, clientId, resource, scopes, permissions, expiresAt }`
or null. Use only its tenant and permissions when authorizing resource
operations. The existing session validator rejects durable claims. Durable
validation checks the live user, tenant, exact active direct membership, host
generation, resource and scope policy, current RBAC and consent revocation.
It returns a scoped authorization and carries no session or login authority.

Call `listGrants` and `revokeGrant` from the same person's account settings,
including after they switch to another company. Durable grant summaries include
`durableExpiresAt`. Owner revocation, SDK refresh revocation and refresh
replay invalidate the entire grant, including its existing access tokens at
live validation.

## Client ID Metadata Documents (#5081)

Opt-in, off by default, like `dynamicClientRegistration`. The SDK server
resolves clients only through `storage.getClient`, so
`createCimdAuthorizationServer({ ...sdkOptions, clientIdMetadataDocuments })`
(`src/services/oauth-cimd.ts`) wraps the storage and subclasses the server to
add `client_id_metadata_document_supported: true` to RFC 8414 metadata. Without
the option it returns the plain SDK server: https client_ids stay unknown,
nothing is fetched, nothing is advertised. `withClientIdMetadataDocuments`
composes the same decorator onto a storage directly.

- `allowClientOrigin(origin, clientId)` is REQUIRED; construction throws
  without it (there is no implicit allow-all; pass `() => true` explicitly).
  It runs on every request before the cache, so a policy change is immediate;
  a throw or non-`true` result denies.
- client_id must be the canonical `https://` URL with a path, default port, no
  credentials/fragment/query/dot segments, and a public DNS-style host (literal IPs,
  single-label and `.local/.internal/.localhost`-style names are refused before
  any network I/O).
- Fetch (`oauth-cimd-fetch.ts`): DNS resolved once, every address must be
  public (non-global-unicast IPv6, private/loopback/link-local/CGNAT/metadata
  IPv4 refused), connection pinned to the vetted address, redirects never
  followed, 5 s deadline covering DNS and the request (also enforced around any injected fetcher), 16 KiB cap, at most 8 concurrent cache-miss fetches (`maxConcurrentFetches`; excess is refused as unknown client, not failure-cached), `application/json` or `+json` only,
  identity encoding. content's `safe-remote-url` is not reused: users cannot
  depend on content (heavy graph, content dev-depends on users).
- Document: `client_id` equals the URL; `redirect_uris` 1-10 https (loopback
  http only with `allowLoopbackRedirects`); the authorization request's
  `redirect_uri` must equal one entry exactly; `token_endpoint_auth_method`
  absent or `none`; any `client_secret*` rejects; grant/response types limited
  to `authorization_code`/`refresh_token`/`code`. Allowed scopes are the
  document's `scope` intersected with the server's (all server scopes if
  absent).
- Cache: in-memory, honours `s-maxage`/`max-age`/`Age`, clamped to 60 s..24 h
  (so `no-store` still gets the floor, bounding outbound fetches), 1 h default,
  30 s negative cache, 1000 entries, concurrent lookups share one fetch. It is
  per-process; replicas fetch independently.
- Every failure is "unknown client" to the requester; `onRejected(clientId,
  reason)` is for operator logs only. Tests: `src/__tests__/oauth-cimd.test.ts`.

## Transaction invariants

Code consume uses a conditional write. Refresh rotation and revocation lock a
stable family row before reading token state; locking the token being replaced
alone would allow a concurrent revocation to miss an inserted descendant.
Managed operations lock the consent row first, then the family. Replacement
insertion, old-token consume and replay revocation share one database executor.
A failed insert rolls back consume. Revalidated scopes and claims are persisted
atomically before the SDK exposes the replacement. Undefined claims clear prior
claims. Narrowing cannot expand scopes, revive or modify a consumed token.

Embedded transactions share the model write queue so code issuance and strict
grant inserts acquire the queue and connection in the same order.

Retry only transaction failures classified as SQLite contention or PostgreSQL
serialization/deadlock, after adapter rollback, at most six retries. Never retry
protocol callbacks or other external effects. The database adapter must clean up
failed statements and support independent connections; a process-local mutex is
not a replica-safety mechanism.

## Behavior-to-test contract (#3659)

Every row runs in `src/__tests__/oauth-authorization.test.ts` on Node >=26 with
SQLite and real PostgreSQL. Commands:

```sh
pnpm --filter @happyvertical/smrt-users exec vitest run src/__tests__/oauth-authorization.test.ts
DATABASE_URL=postgres://postgres@127.0.0.1:55597/smrt_oauth pnpm --filter @happyvertical/smrt-users exec vitest run src/__tests__/oauth-authorization.test.ts
pnpm --filter @happyvertical/smrt-users typecheck
```

| Invariant / trigger | Positive | Negative / failure | Actor / context | Executor / external edge | Level |
| --- | --- | --- | --- | --- | --- |
| Register and consume code | Metadata survives new adapter; one concurrent winner | Wrong client, redirect, resource; expiry and replay | Registered client / subject | Independent DB connections; SDK code contract | Integration |
| Rotate / replay refresh | One replacement | Reuse revokes every descendant | Same family across replicas | Stable family lock, same transaction | Integration |
| Rotation rollback / revoke race | Retry after insertion failure works | Duplicate replacement aborts consume; revoke cannot miss descendant | Same family, simultaneous operations | Real rollback and independent executors | Integration |
| Narrow replacement | Subset and replacement claims persist through subsequent rotation; undefined claims clear old claims | Expansion, hash mismatch, consumed/revoked token | Authenticated client / original family | SDK fail-closed narrowing contract, atomic locked update | Integration |
| Explicit recovery factory | Recreates configured connection after invalidation | Instance-only fails closed; ordinary storage failure propagates | Storage owner / configured database | Injected failure boundary plus real independent-connection races | Unit + integration |
| Access revocation | Another adapter sees it; repeats safe | Expired revocation no longer effective | Possessor of verified access token | Unique insert with conflict handling | Integration |
| Consent/grant ownership | Own grant can list/revoke | Other subject, tenant, scope deny; no session bearer in projection | Owner A/B × grant A/B | Live session + consent reads; atomic cascade | Integration |
| Live identity and ceiling | Current permission allows | Inactive user/membership, changed session ceiling, destroyed session | Active vs revoked context | SessionService and current RBAC | Integration |
| Code/live revoke cascade | Valid code exchanges | Membership loss before exchange; refresh revoke kills access | Original subject/tenant | SDK revalidateConsent callback | Integration |
| Scope narrowing (#5110) | Held subset in grant, token `scope`, consent data; full holder gets all; strict option refuses | Nothing held `access_denied`; refresh expansion `invalid_scope`; revoked grant | Role holding fewer permissions than requested | SDK `approve` with narrowed request | Integration |
| Consent snapshot / tenant | Original mapped scope | Later permission mapping expansion; inactive tenant | Owner × current tenant | Stored upper bound plus live permission checks | Integration |
| Layered session / expiry | Parent and child valid | Parent destroyed or child expired | Person session on device parent | Existing session controls | Integration |
| Explicit durable consent (#6182) | Active person in first-class browser session and exact allowlist grants current direct company authority | Missing policy/epoch, wrong client/resource/scope, ambient or layered session, or wrong company/person deny | Named client and browser subject in two companies | SDK code and refresh plus canonical RBAC and host live authority version | Integration |
| Preview and explicit durable decision (#6225) | Preview reads current authority and a bound approval issues one code | Changed authority, tenant switch, replay, or failure issuing the code denies a stale approval | Valid actor with two company memberships and one approval ID | Consent row, SDK code exchange and live revocation | Integration |
| Durable lifecycle (#6182) | Tenant switch and ordinary logout preserve original company authority; refresh preserves expiry | Permission loss, authority replacement or generation change, expiry, owner revoke and refresh replay deny | Original subject, foreign subject, and two company memberships | Active row checks and SQLite/PostgreSQL grant persistence | Integration |
| Consent route | Same-origin explicit approval | Missing/foreign Origin, denial, revoked session | Browser session / untrusted POST | Fetch request and SDK parsing | Route + DB |

This is new functionality, so a base-regression comparison is N/A: base has no
OAuth authorization storage or session grant API. Positive/negative contract
cases exercise real persistence rather than mocked SQL. Remote-provider outage
is N/A: the service has no external identity/provider call. SDK owns malformed
OAuth protocol, signature, PKCE and redirect parsing tests; hosts own their
consent UI, login return path and application-specific workspace policy.

### Recoverable local SQLite connections

Local libsql connections may be invalidated by the SQL adapter after a native
`SQLITE_BUSY` failure. An instance-only storage adapter fails closed in this
case; it does not silently reconnect and discard connection settings.
For recoverable local multi-replica operation, supply `recoverDatabase`:

```typescript
const storage = await SmrtOAuthAuthorizationStorage.create({
  db,
  recoverDatabase: async () => {
    const connection = await getDatabase({
      type: 'sqlite', url: configuredFileUrl, dbid: randomUUID(),
    });
    await connection.query('PRAGMA foreign_keys = ON');
    // Reapply any other application-required connection settings here.
    return connection;
  },
});
```

The factory is also used for the initial dedicated storage connection, keeping
storage recovery independent of a shared application/session connection. It
must return a migrated connection to the same database and restore every
required PRAGMA, attachment, temporary table or other per-connection setting.
It must not create application schema. Known invalidated failures may be retried
at most six times; ordinary storage failures propagate. PostgreSQL does not
need this factory. Connection ownership/disposal remains with the host factory.
