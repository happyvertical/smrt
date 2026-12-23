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
