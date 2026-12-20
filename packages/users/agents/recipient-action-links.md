# Existing-user recipient action links (#6377)

Authority remains with Users for canonical recipient identity and the host for the exact resource and live share. `ResourceGrantService` and `TenantGuestGrantService` continue to own ordinary grants. `MagicLinkService` continues to own sign-in proof. A recipient action link has a different lifecycle: bounded delivery, individual revocation, and at most one committed mutation receipt. Its dedicated sensitive ledger is additive; it creates no grants, users, memberships or sessions.

## Test design

All rows use real persisted identities and a host share/resource fixture with the same SQL executor. The focused suite runs via `pnpm --filter @happyvertical/smrt-users exec vitest run src/__tests__/recipient-action-links.test.ts` (SQLite) and the same suite against the explicit isolated PostgreSQL URL (`TEST_DB_ADAPTER=postgres`).

| Invariant | Trigger / allowed | Denial/failure | Actor/context | Executor / level |
| --- | --- | --- | --- | --- |
| Issue and verify exact binding | permitted issuer, canonical active recipient, exact scope and action | denied issuer, foreign tenant, wrong resource, version, action or recipient; malformed token | issuer and delivered recipient | caller write transaction / integration |
| No credentials or generated operations | inspect delivered link | invalid/forged, expired, revoked or previously used link; no user, session, member or share writes | recipient | read-only inspect / integration |
| Live authority | same active tenant/identity and valid live share | disabled/changed identity, inactive tenant, removed or changed share | recipient | same executor / integration |
| Atomic change | deliberate mutation | host callback writes then fails, outer rollback, concurrent claim | exact request and recipient | nested transaction (savepoint) / integration |
| Recover recorded outcome | same request and action after commit/lost response | different request, action or live share; no callback twice | recipient | read-only receipt / integration |
| Deletion lifecycle | delete tenant or recipient | tenant or user deletion rolls back with ledger; other tenant unaffected | owner/deleted identity | caller transaction / integration |
| Additive compatibility | new ledger and existing user schema | no legacy proof accepted | host / migration + manifest |

## Host integration

The public service is exported from `@happyvertical/smrt-users`. The host
supplies the database executor and both authorization callbacks. Construct
`scope` independently from a specific host resource and its share record; never
allow a requester to choose the identity, tenant, context or actions on a grant.
Each scope has the exact `tenantId`, `userId`, `profileId`, canonical `email`,
`resourceType`, `resourceId`, `contextKey` (share/assignment identity) and
`version` (revision at which the authorized action applies). The recipient must
remain the active canonical owned Person; an active host membership may be
required by the host but the service never creates one. The host must check any
existing authenticated browser principal against the recipient before using a
link. The issuer `actorId` must come from independently authorized server-side
identity. The following pseudocode shows the adapter boundary; the host
repository supplies the named resource and share operations.

```ts
import { RecipientActionLinkService } from '@happyvertical/smrt-users';

const links = (db) => new RecipientActionLinkService({
  db,
  authorizeIssuer: async ({ db, actorId, scope, action, purpose }) => {
    // In this transaction, lock/check the actual issuer authority, share and
    // resource revision. Check each action independently.
    return invitations.canManageShare(db, actorId, scope, action, purpose);
  },
  authorizeRecipient: async ({ db, scope, action, purpose, requestId }) => {
    // Check exact current active share, resource ownership, membership if
    // required and action policy. For redeem, lock the underlying rows (or use
    // a versioned CAS). For receipt, verify the request's committed transition
    // from scope.version to the new resource version and continuing visibility.
    // Inspect and receipt callbacks are strictly read-only.
    return invitations.canAccessShare(db, scope, action, purpose, requestId);
  },
});

const issued = await db.transaction(async (tx) => links(tx).issue({
  actorId: verifiedIssuer.userId,
  scope: await invitations.getExactScope(tx, invitationId, recipientId),
  actions: [
    { action: 'view', mode: 'read' },
    { action: 'respond', mode: 'mutation' },
  ],
  expiresInSeconds: 24 * 60 * 60,
}));
// Commit precedes email delivery; retain only issued.linkId on the host.
await deliverToRecipient(issued.token);

// Preview/GET: independently locate the exact invitation/share, authorize and
// read within the appropriate consistent snapshot. No domain/ledger mutation.
await db.transaction(async (tx) => {
  const scope = await invitations.getExactScope(tx, invitationId, recipientId);
  await links(tx).inspect({ token, scope, action: 'view' });
  // Read exact scoped resource; enforce live visibility as part of the read.
  return invitations.readPreview(tx, scope);
});

// Explicit POST: derive stable requestId from a canonical request/operation
// fingerprint. Reject invalid payload and existing foreign session first.
const acknowledgment = await db.transaction(async (tx) => {
  const scope = await invitations.getExactScope(tx, invitationId, recipientId);
  return links(tx).redeem({ token, scope, action: 'respond', requestId },
    async ({ db: executor, scope, requestId }) => {
      // Every local database side effect belongs on this exact executor. Fail
      // by throwing; never use another root connection or perform an external
      // irreversible side effect in this callback. Use a transactional outbox
      // if a subsequent delivery is needed.
      await invitations.respond(executor, scope, requestId, validatedResponse);
    });
});

// If the response was lost, verify the original scope/version and operation
// from trusted host state. The receipt path never calls respond again.
const recovered = await links(db).receipt({ token, scope: originalScope,
  action: 'respond', requestId });

await db.transaction(tx => links(tx).revoke({ actorId: verifiedIssuer.userId,
  linkId, scope: originalScope }));
```

`issue`, `redeem` and `revoke` require a caller transaction handle backed by
SQLite (`node-sqlite` or `libsql`) or native PostgreSQL. They use a nested
transaction/savepoint so a callback throw rolls back the capability and host
writes even if the caller catches the error. The outer transaction can still
roll back everything. Host predicates must enforce their live permissions on
that executor and serialize authority changes against mutation; the SDK does
not know the host resource schema. Do not send emails or acknowledge success
before the outer transaction commits. A concurrent claim may fail with a
transaction contention error; recover by reauthorizing the exact receipt after
the losing transaction has rolled back. Never retry external side effects.

`inspect` and `receipt` read only and take the caller's executor (or root for an
independent check). A preview can inspect an allowed mutation action without
claiming it. A link grants at most one mutation across its action list. The
receipt is available while the original capability is unexpired and unrevoked
and the host authorizes access to that specific committed operation. The host
retains any domain-specific response/result in its own resource table. Bind a
request ID to the canonical payload and action; do not reuse arbitrary caller
IDs for distinct requests. `RecipientActionLinkError` is a generic 403; return
the same response for malformed, missing, changed, expired, revoked or replayed
links. Database and unexpected host failures propagate as server failures.

Before deployment run standard manifest migrations and the preexisting
User/Profile canonical email-key backfills. The table is additive, starts empty
and accepts only new random recipient-action credentials. It has all generated
transport surfaces closed and is excluded from the change feed. Store only the
link ID for subsequent management; the canonical ledger retains only the
SHA-256 bearer digest and request ID digest. Deliver the bearer to the canonical
mailbox after commit through a secure direct channel. Prefer URL fragments with
a POST body for submission, `Referrer-Policy: no-referrer`, no third-party
content and no analytics or access-log capture for credentials. Keep bearer
values out of audit payloads, logs, operator previews and persistence. The host
should expire/remove old ledger rows using its established retention policy
once expired receipts are no longer needed. Deleting a tenant through
`TenantService.deleteTenant()` removes its links and receipts atomically with
the tenant. Deleting the recipient User or owned Profile cascades dependent
ledger rows with the authoritative identity deletion. These opaque credentials have no
meaning at the magic-link, session or tenant-invitation authentication paths.
