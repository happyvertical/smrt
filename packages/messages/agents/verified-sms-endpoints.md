# Verified SMS destinations

`VerifiedSmsEndpointService` is a server-side API for the signed-in recipient's
SMS destination. It uses a closed, tenant-required model. Apply the ordinary
SMRT schema migration before use. Existing persona `MessagingEndpoint` rows,
including any legacy `verifiedAt` values, supply no verified authority here.

The recipient starts in their own active tenant. `begin({ destination })` takes
an E.164 number and returns a short-lived attempt bound to the current canonical
User and Person. It replaces any previous binding. `confirm({ revision, evidence })`
hands opaque evidence to the server-installed verifier for that exact attempt.
A successful conditional write consumes it once. The service stores no evidence,
provider diagnostics or credentials. The host controls how evidence is obtained.
Use an injected synthetic verifier for development and tests.

For a host-installed `externalVerification`, use `beginExternal({ destination })`
and `confirmExternal({ revision, evidence })` in the same recipient context.
The trusted `start` callback must issue a fresh SMS attempt for the server's
exact destination and return only its provider, verification profile and
attempt identifiers. Use opaque, non-secret identifiers of up to 200 ASCII
letters, digits, dots, underscores, colons or hyphens. The service binds
these identifiers to the recipient's current revision and expiry in storage.
The recipient receives only the normal attempt envelope. The local `confirm`
method refuses external attempts.

Pass `refuseIfPending: true` to `beginExternal` to refuse another start while
an external attempt is reserved or bound and unexpired. This includes a start
whose provider result was uncertain. The database write arbitrates competing
starts across server instances. Revocation, expiry, or a verification claim
allows a new start. The default permits replacing a pending attempt.

The `verify` callback receives the server-loaded reference and must
authenticate the provider's result. It returns the exact provider,
verification profile, attempt, channel and canonical destination with status
`verified`, or `null` when verification cannot be established. The service
checks those claims and the live actor and revision before publishing a binding.
Another server instance can confirm a bound attempt. The database reserves one
provider check across all instances and drops the reference before invoking
`verify`. Give the service an SDK-owned root database handle for external
attempts so each reservation and claim commits before the respective callback.
A mismatch, uncertain result or interrupted check requires a fresh
`beginExternal`. Revoking or starting again invalidates earlier results,
including callbacks still running. The service stores no verification codes,
credentials or raw provider responses.

A resolve call runs in the current delivery tenant. The configured
`authorizeResolution` callback must prove the live host resource and exact
recipient relationship. For an external recipient pass their actual authority
tenant, User and Person plus the approved revision. The service rechecks
canonical ownership and active membership in the authority tenant and returns
the address only while that binding is current and valid. Its built-in proof
deadline defaults to five minutes (up to ten) and verification freshness defaults
to seven days (up to thirty).

Beginning again or revoking invalidates the earlier revision and frees its
number claim. A number can be claimed by only one endpoint within a tenant.
Expiry blocks resolution. A new owner must wait for explicit revocation or
replacement of the earlier claim. A host with access to multiple authorized
recipient tenants should additionally refuse any known ambiguity for its
resource. A verification has a freshness window and cannot establish unreported
carrier reassignment.

Keep affirmative consent and opt-out independent. Bind the signed-in recipient's
Users consent to the exact opaque destination revision and host purpose. At
each authorization boundary check the approved consent record and version, live
resource and suppression before using the resolved destination. A changed
revision or renewed consent requires a fresh host approval.
