# @happyvertical/smrt-profiles

Central identity system with multi-auth, relationships, controlled metadata, and audit logging.

## Models

- **Profile** (STI base → Bot, Organization, Person): email (optional; identity uniqueness is arbitrated by `oidc_profile_email_reservations.email_key`, not a DB constraint — legacy duplicates are tolerated and fail closed, #2359), readonly indexed `emailKey` derived with `normalizeIdentityEmail()` for adapter-independent identity lookup, `typeId` FK to ProfileType, plus a `metadata` `@oneToMany('ProfileMetadata')` relationship for controlled per-profile values.
- **ProfileAsset**: dedicated owned-asset join in `profile_assets` with `relationship` and `sortOrder`.
- **ProfileLink**: ordered web links in `profile_links` (`platform` from `PROFILE_LINK_PLATFORMS`, validated http(s) `url`, optional `label`, `sortOrder`). `profileId` FK is `onDelete: 'CASCADE'`. Slug is the id (never url/label, so a new link cannot adopt another row through the natural key). Write through `ProfileLinkCollection.replaceForProfile()` / `reorder()` (one transaction each; resolve the profile in the current tenant context and stamp its tenant) or `Profile.setLinks()` / `getLinks()`.
- **Profile.isPublic**: optional public-figure flag (boolean, default false). Records the fact only; consumers decide visibility.
- **ProfileRelationship**: bidirectional — creating one auto-creates reciprocal inverse. `contextProfileId` for tertiary relationships. `ProfileRelationshipTerm` tracks start/end dates.
- **ProfileMetafield**: controlled vocabulary with `validationSchema`. **ProfileMetadata**: per-profile values linked to metafields. `addMetadata()` stamps new rows with the profile's `tenantId` (never rely on auto-population, which super-admin/system context skips, #3235) and resolves the metafield as profile-tenant first, then global, never another tenant's.
- **AuditLog**: sensitive audit persistence with actor, action, reason, before/after `changes`, indexed `occurredAt`, resourceType/Id, source, and delegated identity, and `actorKind` (`user` default, `guest` with null `profileId` for the core guest marker; both columns are nullable/defaulted, so existing databases take a normal schema migration; the guest entry is a plain INSERT with no upsert/`RETURNING` and no `initialize()`, inside the guest create's savepoint, and guest creates need the audit table protected and migrated (`actor_kind`, nullable `profile_id`; run `smrt doctor --db`) as in [users guest creates](../users/agents/permissions.md#guest-creates-a-contact-form)). No generated read routes. `createAuditWriter`, consumer-authorized `readAuditTrail`, and bounded `pruneAuditTrail` live in `src/audit-trail.ts`; see [audit contract](../../docs/content/audit-trail.md).

The `./identity` entry exposes canonical Person and relationship operations without
loading external authentication providers. Profile API-key and Nostr methods load
`./server-auth`; its browser export refuses these server-only operations. Node
behavior remains unchanged. `./identity-normalization` is a pure helper entry.

## Auth Methods

| Model | Pattern |
|-------|---------|
| NostrIdentity | Encrypted keypair (AES-256-GCM). Requires `SERVER_MASTER_SECRET` env var for decryption. NIP-05 address generation. |
| OidcIdentity | Multiple issuers (Keycloak/Google/GitHub). Lookup by `issuer + subject` pair. Transactional provisioning derives the readonly nullable unique `identityKey` and backfills legacy rows. |
| ApiKey | SHA-256 hashed. **Plaintext returned once only** on `generate()`. `keyPrefix` for identification. Scope-based with expiry. |
| MagicLinkToken | One-time token with expiry for passwordless auth. |

## Identity Resolution

Auth helpers in `src/auth/` build profiles from external identity claims:

- `resolveIdentity()` — top-level dispatcher that returns/creates a Profile from Nostr signatures, OIDC claims, magic link tokens, or API keys.
- `createProfileFromOidc(claims, provider, options)` — creates `Profile` + `OidcIdentity` for first-time OIDC sign-in using a transaction-capable root database in `options.db`.
- `ProfileCollection.findUniqueGlobalPersonByEmail(email)` — supported
  verified-identity lookup; fails closed on tenant-scoped, non-Person, or
  duplicate case-insensitive matches.
- `ProfileCollection.requireCanonicalGlobalPerson(profileId, email?)` —
  validates an application-selected Profile against the same canonical global
  Person invariant.
- `ProfileCollection.reserveCanonicalIdentityEmail(profileId, email?)` —
  validates and synchronizes the private unique
  `oidc_profile_email_reservations.email_key` used as the database arbiter for
  concurrent external-identity provisioning. Omitting `email` uses the
  Profile's stored address, moving or removing an existing reservation as the
  canonical Profile changes.
- `createProfileFromNostr(email, nostrData)` — creates `Profile` + `NostrIdentity` for Nostr-authenticated users.

## Agent (bot) profiles (#2995)

An automated agent is an author, and every authoring seam in the framework
(`ChatMessage.senderProfileId`, `ChatParticipant.profileId`, a persona's
`actsAsProfileId`) is a `crossPackageRef` to `Profile` — a native uuid column on
PostgreSQL/DuckDB. A slug-style agent id is therefore not a representable author
(`22P02`). `src/agent-profile.ts` is the owning-package API that turns one into
a real Profile so no consumer mints bot profiles itself and no uuid column is
weakened to text:

- `resolveAgentProfile(profiles, { agentId, tenantId, name? })` /
  `resolveAgentProfileId(...)` — resolve, creating on first use, the `bot`
  Profile an agent authors as. Idempotent and tenant-bound: identity is keyed on
  `(tenantId, slug = agentId, context = AGENT_PROFILE_CONTEXT)`, matching the
  model's `(tenant_id, slug, context, _meta_type)` unique key, so an agent id
  resolves to a distinct profile per tenant and never collides with a
  person/organization sharing the slug. Classification is the `bot` ProfileType
  (`AGENT_PROFILE_TYPE_SLUG`), created on demand. Parallel first use converges
  on the natural key rather than on whoever's INSERT won (each attempt re-reads
  before and after writing), which matters because NULLs are distinct in the
  `(tenant_id, slug, context)` unique index, so an untenanted agent is not
  arbitrated by the database (smrt#2360). Pinned against real PostgreSQL by
  `src/__tests__/agent-profile-postgres.test.ts`
  (`pnpm --filter @happyvertical/smrt-profiles test:postgres`).

First consumer: `@happyvertical/smrt-chat`'s `ChatService`.

## Key Methods

- `Profile.getAssets()` / `addAsset()` / `removeAsset()` and the matching `ProfileCollection` wrappers — canonical owned asset helpers backed by `profile_assets`.
- `Profile.addMetadata(metafieldSlug, value)` / `Profile.getMetadata()` — validates against metafield schema. `ProfileCollection.batchGetMetadata()` / `batchUpdateMetadata()` for bulk reads/writes.
- `Profile.getRelationships({ direction: 'from'|'to'|'all' })` — direction matters.
- `Profile.getRelationshipsFrom()` / `getRelationshipsTo()` — R10-generated `@oneToMany` accessors. ProfileRelationship has two FKs back to Profile, so each `@oneToMany` annotates its inverse explicitly (`{ foreignKey: 'fromProfileId' }` / `'toProfileId'`). Return raw `ProfileRelationship[]`; use `getRelationships()` for slug/direction filtering.
- AI: `generateBio()` (uses `smrtProfiles.profile.generateBio` prompt via `@happyvertical/smrt-prompts`), `matches(criteria)` (delegates to `is()`).

## Prompt Registry

`generateBio()` is registered with `@happyvertical/smrt-prompts` so tenants can override template/model/params at runtime:

```typescript
import { smrtProfilesGenerateBioPrompt } from '@happyvertical/smrt-profiles';
// key: 'smrtProfiles.profile.generateBio'
```

Tier (#4755 rule, `../prompts/AGENTS.md`): `good` (a description). The call binds it through `prepareAiOperation()`.

## Gotchas

- **SERVER_MASTER_SECRET required** for Nostr private key decryption — centralized key management
- **API key never returned again**: `ApiKey.generate()` returns plaintext once; only `keyPrefix` visible later
- **OIDC unique per issuer+subject**: same subject from different issuers =
  different identities. Both claims are opaque and case-sensitive; preserve
  exact whitespace after using trim only to reject blank values.
- **OIDC identity mutations are trusted-only**: generated REST, MCP, and CLI
  surfaces are read-only. Link or update identities through transactional
  provisioning APIs so callers cannot rebind issuer/subject authority to an
  arbitrary Profile. Deprecated `OidcIdentity.findOrCreate()` preserves only
  transaction-safe exact-link reuse and refuses to create new links;
  `OidcIdentityCollection.linkToProfile()` and `Profile.linkOidcIdentity()`
  delegate to that same non-creating compatibility path.
- **Apply schema migrations for identity race keys**: run `smrt db:status`,
  `smrt db:migrate`, then `smrt db:status` before deploying. Transactional OIDC
  provisioning populates `OidcIdentity.identityKey` and
  `oidc_profile_email_reservations`; legacy rows reserve an address only after
  safe validation. Stop/upgrade old Profile writers, then run the public,
  transactional and idempotent `backfillProfileEmailKeys(db)` from one deploy
  process. Verified-email provisioning and public email-key lookup require the
  standard `_smrt_backfills` readiness marker and fail closed immediately when
  it is absent. This keeps table scans in the explicit deploy step; runtime
  reads use the indexed key and validate only returned candidates.
- **Public OIDC provisioning requires transactions**:
  `createProfileFromOidc()` owns a root transaction or uses a savepoint on an
  already-bound handle. Root adapters must expose `beginTransaction`;
  transaction-only handles are ambiguous and fail closed. Pass the root
  database for adapters without nested savepoints, including DuckDB;
  provisioning fails before durable writes if neither path is safe. Trusted
  framework packages use the private
  `@happyvertical/smrt-profiles/internal/oidc-provisioning` subpath instead of
  duplicating adapter probing, locking, or retry policy, and supply both exact
  issuer/subject and normalized-email lock keys in deterministic order. The
  coordinator additionally serializes every root-handle statement it owns per
  database URL on SQLite/DuckDB — shared `_smrt_backfills` initialization, the
  provisioning transaction, and the post-commit rebind — because those adapters
  multiplex one native connection and cannot overlap unrelated root
  transactions safely. **Never overlap two statements on one such handle,
  transaction-bound or not** — no `Promise.all` over reads, not even
  primary-key rebinds — because DuckDB fails the losing prepared statement or
  aborts the process outright. It retries
  bounded PostgreSQL deadlock/serialization failures. New OIDC Profiles use per-profile,
  non-semantic slugs so duplicate display names never invoke natural-key upsert.
  Caller-owned transactions never execute `_smrt_backfills` DDL; paths that
  perform canonical email lookup or reservation require the table to already
  exist or the caller must retry with the root database. Exact issuer/subject
  reuse skips the email-key readiness-marker lookup, but root coordination still
  initializes the shared tracker table. Caller-owned exact reuse does not
  consult the tracker and therefore does not require that table.
- **Profile-only OIDC linking fails closed on existing email matches**:
  the typed canonical scenario contract is
  `src/testing/oidcProvisioningDecisionMatrix.ts`, executed by both Profiles
  and Users tests; keep public docs pointed at it instead of adding a second
  behavioral table.
  `createProfileFromOidc()` preserves exact issuer/subject reuse, including
  legacy tenant-scoped and non-Person links, but profiles cannot prove whether a
  User owns a same-email Profile. New identities therefore never attach to an
  existing email match through this helper; User/session provisioning still
  rejects unsafe linked Profiles before creating authentication state. Use
  `UserCollection.getOrCreateFromOidc()` for owner-aware verified-email reuse and
  its supported transaction-bound hooks. A pre-provisioned owned Person remains
  fail-closed unless the application explicitly uses `authorizeProfileOwner`
  to select both the canonical Profile and its existing approved sole owner;
  the users package revalidates those IDs, emails, and identity authority in
  the provisioning transaction.
- **Email storage and identity matching differ**: `Profile.email` has an
  exact-value DB constraint. Identity boundaries query readonly indexed
  `Profile.emailKey`, derived by the shared TypeScript
  `normalizeIdentityEmail()` helper rather than adapter-specific SQL casing or
  trimming, and deliberately fail closed on duplicate normalized keys.
- **Manifest objects must remain root-importable**: the non-API
  `OidcProfileEmailReservation` model and collection are public root exports
  because generated consumer registration imports every advertised manifest
  symbol from `@happyvertical/smrt-profiles`. Release-pack validation imports
  the actual generated register file from the packed tarball.
- **Optional tenancy** on Profile; AuditLog allows super-admin bypass
