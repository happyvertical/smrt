# Mount durable Attention

## Configure the server

The product owner configures one trusted public OAuth client and its exact
HTTPS callback, the product's canonical HTTPS origin, a private OAuth signing
key, a dedicated random consent secret of at least 32 bytes, and a grant
lifetime between 1 second and 30 days. Configure the origin without a path or
trailing slash and the callback without a query or fragment. Use the same
configuration and persistent Users database across replicas. Run the host's
usual Users schema migrations before enabling the producer. Load the signing
key as an SDK `OAuthSigningKey` and pass the secret as a string or
`Uint8Array`. Keep both in server configuration.

Set up the authority generation before taking consent. The producer supplies
`{ subject, tenantId, membershipId }` to `resolveAuthorityVersion`. Return an
opaque persisted generation for that exact binding, or `null` when it cannot
be verified. Update the generation in the same database transaction as a
change to the authority it represents. Cover user, company and membership
disablement, deletion and recreation, password recovery and other account
security resets, and changes to roles, permissions or other records that
determine the binding's access. Use a counter or a fresh opaque value whose
previous values are never reused, including when the old permissions are
restored. Constant values, current permission hashes and `updatedAt`
timestamps cannot provide that lifecycle guarantee. Logout or switching the
browser's active company does not change the granted authority.

On PostgreSQL, use the helpers from
`@happyvertical/smrt-users/postgres-policies`. Add the SQL from
`buildPostgresOAuthAuthorityEpochMigration({ schemaName, sources })` to a
migration run by the schema owner after the authority tables exist. Describe
each authority kind's primary table as an entity and its related tables as
dependents. Use the actual schema and columns that govern the host's access.
Call `readPostgresOAuthAuthorityVersion(tx, { schemaName, dimensions })` in a
short host-owned transaction with the binding's complete set of authority
kinds and IDs. Release its locks when that read transaction ends. The OAuth
service performs fresh checks on token exchange and access, so an authority
change that races consent invalidates the stored older generation. For
security actions that the watched columns do not capture, call
`bumpPostgresOAuthAuthorityEpoch(tx, { schemaName, dimension })` inside the
authority writer's transaction. Give the application role only the sidecar
and sequence access its read and write paths require. PostgreSQL requires
sidecar `SELECT` and `UPDATE` on at least one of its columns for the locking read.
The explicit bump also needs `UPDATE` of `epoch` and `USAGE` on its sequence.
On other databases, implement the same generation semantics in the host.

Construct the producer once in a server-only module. This example uses a
generic pending-review source. Replace the host imports with your own
persistence and authorization functions.

```ts
import { createDurableAttentionProducer } from '@happyvertical/smrt-product-kit/attention';
import {
  db,
  attentionConfig,
  resolveAuthorityVersion,
  verifiedInteractiveSession,
  findCompanyName,
  listAuthorizedPendingReviews,
} from './host.server';

export const attention = await createDurableAttentionProducer({
  db,
  origin: attentionConfig.origin, // e.g. https://product.example.test
  callbackUrl: attentionConfig.callbackUrl, // e.g. https://client.example.test/attention/callback
  clientId: attentionConfig.clientId,
  clientName: attentionConfig.clientName, // display label, e.g. Example Workspace
  signingKey: attentionConfig.signingKey,
  consentSecret: attentionConfig.consentSecret,
  lifetimeSeconds: attentionConfig.lifetimeSeconds,
  resolveAuthorityVersion,
  scopePermissions: { 'attention.read': ['reviews.read'] },
  authenticate: async (request) => {
    const session = await verifiedInteractiveSession(request);
    return session?.activeCompanyId
      ? {
          sessionId: session.id,
          subject: session.personId,
          tenantId: session.activeCompanyId,
        }
      : null;
  },
  companyName: findCompanyName,
  sources: [
    {
      id: 'pending-reviews',
      list: async ({ tenantId, subject, permissions }) => {
        const reviews = await listAuthorizedPendingReviews({
          tenantId,
          subject,
          permissions,
        });
        if (reviews === null) return null; // Native ACL denied.
        return reviews.map((review) => ({
          id: review.id,
          tenantId: review.companyId,
          subject: review.reviewerId,
          projectId: review.projectId,
          projectName: review.projectName,
          title: review.title,
        }));
      },
    },
  ],
});
```

`authenticate` reads your verified product session cookie. Use the SMRT Users
session ID and user ID, with the session's verified active tenant as
`tenantId`. `companyName(tenantId)` reads the server-side directory and
returns a name or `null`. The source receives the verified grant's current
`{ tenantId, subject, permissions }`. Apply native project and item access
and filter for pending items addressed to that subject in that tenant.
Return each row's own tenant and recipient IDs so the producer can check
them. Return `[]` for an authorized subject with no pending items, `null`
if the source denies access, or throw if the source is unavailable. Register
stable source IDs. Each native action destination must be unique across the
sources. Prefix item IDs by source when native IDs can overlap, and use the
same ID when resolving the action. The same item ID may appear in distinct
projects or once in the company-level queue.

Return both `projectId` and `projectName` for project-backed records and omit
both for projectless records. Sources can also supply `externalProjectRef`
and the optional `kind`, `raisedAt`, `dueAt`, and `urgency` fields documented
in the [wire contract](../../attention/README.md#durable-attention-v2-feed).
The external reference names a destination company and project. Apply source
access and construct native links using the producer's own company, person,
and records.

## Mount the routes

The issuer is `${origin}/oauth`, and the resource is
`${origin}/api/attention/v2`. Publish
`attention.discovery()` at `DURABLE_ATTENTION_DISCOVERY_PATH`
(`/.well-known/attention`) with
`Cache-Control: no-store`. The public document gives the trusted consumer the
issuer, client ID and display name, redirect URI, authorization, token and
revocation endpoints, resource, scope, S256 challenge method, action path
prefix and wire version. Register that issuer and client explicitly in the
consumer.

| Route | Producer method and host integration |
|---|---|
| `GET /oauth/authorize` | `protocol(request)` dispatches to `prepareConsent(request)` for the pinned client. Render its successful JSON view: `{ clientName, companyName, scope, expiresInSeconds, ticket }`. |
| `POST /oauth/authorize` | `protocol(request)` dispatches to `submitConsent(request)`. Post to the same URL with the original authorization query and a same-origin URL-encoded form containing `ticket` and `decision` (`approve` or `deny`). Forward its response, including the callback redirect. |
| `POST /oauth/token`, `POST /oauth/revoke` | Call `protocol(request)`. The client sends its `client_id` in a URL-encoded form. The token endpoint requires the exact `resource` on code exchange and refresh. Forward the producer response. |
| `GET /api/attention/v2` | Call `feed(request)`. The client sends an access token as `Authorization: Bearer …` for this exact resource and `attention.read` scope. The verified grant determines the company and person. |
| Account settings route, `GET` | Call `listConnections(request)` and render the signed-in person's `{ connections }` view. Entries contain `{ id, companyId, companyName, createdAt, expiresAt, revokedAt }`. |
| Same account settings route, `POST` | Call `revokeConnection(request)` with the same-origin URL-encoded `grantId` form field. Handle the `{ revoked }` result and reload the list. |

Dispatch OAuth requests before existing OAuth handlers. Forward the original
request to a legacy handler only on `null` from `protocol`. The feed is a
separate exact route and can run beside your existing session-bound v1
Attention route. Set `Cache-Control: private, no-store`,
`Referrer-Policy: no-referrer`, and `X-Frame-Options: DENY` when you render
consent and account HTML from successful JSON responses.

```ts
import {
  DURABLE_ATTENTION_DISCOVERY_PATH,
  type DurableAttentionConnectionsView,
  type DurableAttentionConsentView,
} from '@happyvertical/smrt-product-kit/attention';
import { attention } from './attention.server';
import {
  attentionConfig,
  existingHandler,
  renderAttentionConnections,
  renderAttentionConsent,
} from './host.server';

export async function handle(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (request.method === 'GET' && pathname === DURABLE_ATTENTION_DISCOVERY_PATH) {
    return Response.json(attention.discovery(), {
      headers: { 'cache-control': 'no-store' },
    });
  }
  if (pathname === '/api/attention/v2') return attention.feed(request);
  if (pathname === '/account/attention') {
    if (request.method === 'POST') {
      const result = await attention.revokeConnection(request);
      if (!result.ok) return result;
      return new Response(null, {
        status: 303,
        headers: { location: pathname, 'cache-control': 'no-store' },
      });
    }
    if (request.method === 'GET') {
      const result = await attention.listConnections(request);
      if (!result.ok) return result;
      const { connections }: DurableAttentionConnectionsView = await result.json();
      // Apply the account response headers documented above.
      return renderAttentionConnections(request, {
        clientName: attentionConfig.clientName,
        connections,
      });
    }
  }

  const response = await attention.protocol(request);
  if (response === null) return existingHandler(request);
  if (request.method === 'GET' && pathname === '/oauth/authorize' && response.ok) {
    const consent: DurableAttentionConsentView = await response.json();
    // Render at the original URL with the consent response headers above.
    return renderAttentionConsent(request, consent);
  }
  return response;
}
```

For Svelte 5 pages, import the browser-safe components from the `/svelte`
subpath. Pass the successful GET data and the host's localized labels. The
components use standard forms that post back to the current page.

```svelte
<!-- OAuth consent page -->
<script lang="ts">
  import { DurableAttentionConsent } from '@happyvertical/smrt-product-kit/svelte';
  import { consentLabels } from './attention-labels';
  let { data } = $props();
</script>

<DurableAttentionConsent consent={data.consent} labels={consentLabels} />
```

```svelte
<!-- Account connections page -->
<script lang="ts">
  import { DurableAttentionConnections } from '@happyvertical/smrt-product-kit/svelte';
  import { connectionLabels } from './attention-labels';
  let { data } = $props();
</script>

<DurableAttentionConnections
  clientName={data.clientName}
  connections={data.connections}
  labels={connectionLabels}
/>
```

Pass the configured client display name as `data.clientName` on the account
page. Use the exported `DurableAttentionConsentLabels` and
`DurableAttentionConnectionsLabels` types to define the localized strings and
formatters. The consent `duration(expiresInSeconds)` label describes the
absolute lifetime, and `survivesLogoutAndCompanySwitch` explains that sign-out
and company switching leave the connection in place. The account
`formatDate(iso)` callback formats timestamps, and `revoke(companyName)`
labels each company's revoke button.

Consumers can validate the decoded JSON feed with
`parseDurableAttentionFeed(body, { origin, actionPathPrefix })` from
`@happyvertical/smrt-attention`. Use the origin and action prefix from the
trusted registration. The v2 response contains grant authority, company
identity and the pending item list. The producer caps the complete response
at 500 items and 1 MiB. A source denial returns 403. An unavailable source or
invalid row fails the read.

## Roll out the extended feed

The producer defaults to the legacy v2 shape. It validates authorized rows,
then omits projectless rows and strips optional metadata. First upgrade
the pinned consumer to the parser that accepts both shapes. Mount and test
the projectless action route with native authorization and pass
`allowProjectless: true` to that route's action parser. Set
`emitExtendedFeed: true` on the server-side producer to publish projectless
items and optional metadata for that consumer. Discovery and the OAuth
configuration stay the same. To roll back, disable extended emission before
reverting the consumer. Keep already-issued projectless links subject to
native authorization for as long as the host serves them.

## Open native items

The feed builds canonical same-origin links at
`/app/attention/open/<companyId>/<projectId>/<itemId>` for project-backed
items and `/app/attention/open/<companyId>/<itemId>` for projectless items.
If you override `actionPathPrefix`, mount the native landing routes under
that prefix. On every open, the product verifies that the signed-in person
has current native access to the named company and the specific item. For a
project-backed link, verify that the project belongs to the company and
that the item belongs to the project. For a projectless link, require the
item to belong to that company and resolve it as a projectless record.
If the user has switched companies, resolve the explicit company from the
link and apply the host's normal company-switch and authorization rules.

## Check the connection before rollout

1. Confirm the owner supplied the origin, exact callback and client
   registration, signing key, consent secret and lifetime. Load discovery
   from the candidate issuer and verify its values against the consumer's
   trusted registration.
2. Start the consumer's S256 code flow. Verify that consent shows the client,
   active company, read scope, persistence and duration. Deny once and confirm
   the callback reports denial. Approve on a new attempt and exchange the code
   for tokens. Verify the bearer feed exposes only that company's pending
   items for the approving person.
3. Verify a valid action link opens the expected native project and item.
   Try a different company or project in the URL and verify native access
   checks reject the mismatched destination. Verify a token for a different
   resource cannot read the feed. Use a token granted for a different company
   and verify the feed stays within that token's bound company.
4. Sign out or switch active company and refresh the intended connection.
   Verify refresh rotates and the original company remains bound. In account
   settings under another company, revoke that connection and verify both
   feed access and refresh fail. Repeat with a short test lifetime and verify
   expiry, then change and restore a relevant permission to confirm the old
   grant cannot regain access.
5. In the same deployment, complete an existing OAuth flow with an unrelated
   client and verify the v1 Attention route still works.
