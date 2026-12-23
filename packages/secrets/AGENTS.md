# @happyvertical/smrt-secrets

Envelope encryption for per-tenant secret storage with key rotation and audit logging.

## Encryption Architecture

```
Secret value → encrypted with TDEK (per-tenant Data Encryption Key)
  TDEK → wrapped with AMK (Application Master Key, from env SMRT_SECRET_MASTER_KEY,
         or `masterKeyProvider` when the env var is unset; env always wins)
```

The SDK store reads the AMK only from the process environment, so the provider's
key is placed there for one synchronous step (`primeProvidedMasterKey`) that makes
the store cache it, then removed. Never widen that window or log the key. There is
no default key anywhere in this package.

## Models

- **Secret**: `encryptedValue` (JSON envelope), `category`, `status` (active/disabled/expired), `expiresAt`, `accessCount`, `lastAccessedAt`. **No API/MCP exposure** (security). CLI: list-only.
- **TenantKey**: per-tenant TDEK in wrapped form. Status: active/rotating/retired/compromised. **Not tenant-scoped itself** — it tracks keys FOR tenants.
- **SecretAuditLog**: action (create/read/update/delete/rotate_key/disable/enable), result (success/failure/denied), user/IP tracking. CLI: list-only.

## SecretService

| Method | Behavior |
|--------|----------|
| `store(name, value, options)` | Encrypt + save. Upsert if exists. Uses `context=tenantId` for per-tenant uniqueness. |
| `retrieve(name)` | Decrypt + audit + increment accessCount |
| `diagnoseTenantSecretKeyDrift(tenantId)` | Report active secret/key drift without exposing values. Checks `secrets`, SDK `tenant_encryption_keys`, and SMRT `tenant_keys`. |
| `repairTenantSecretKeyDrift(tenantId, opts)` | Explicit repair path for unrecoverable drift. Use `dryRun` first; destructive cleanup requires `confirmDeleteUnrecoverableData: true`. |
| `storeForTenant` / `retrieveForTenant` / `deleteForTenant` | Explicit-tenant forms of `store` / `retrieve` / `delete` for integrations running outside the ambient tenant context. |
| `rotateKey()` | Create new TDEK, mark old as retired |
| `reencryptAll()` | Decrypt with old TDEK, re-encrypt with new — **must call separately after rotateKey()** |
| `disable(name)` / `enable(name)` | Toggle status |

## Replacing the AMK

`replaceApplicationMasterKey()` (`src/maintenance/`) rewraps all tenants' key
rows and envelopes; see README for the operating order (stop writers, dry run,
apply, start with the new key). Keep it a plain function: never a `@smrt()`
method or a REST/MCP/CLI/agent surface, since its arguments are master keys.
This is the deliberate exception to UI/API/MCP parity (there is no UI action).
**Never answer a changed AMK with `repairTenantSecretKeyDrift()`: it deletes
data.** A new table or column holding AMK-wrapped material must be added to
`TABLES` there.

## Credential connect (`@happyvertical/smrt-secrets/connect`)

Provider-neutral kernel shared by smrt-social and smrt-messages: `beginConnect` /
`consumeConnect` (single-use, tenant- and user-bound state; replay, wrong user,
wrong tenant, wrong redirect and expiry all fail with a neutral `ConnectError`),
PKCE helpers, `isSafeReturnPath`, and generic OAuth 2.0 / OIDC mechanics
(`buildOAuth2AuthorizeUrl`, `exchangeOAuth2Code`, `fetchOidcUserInfo`,
`discoverOidcEndpoints` which requires https and an exact issuer match).
`ConnectState` + `ConnectStateCollection.asStore()` are the shipped store
(generated REST/MCP/CLI off); a package may adapt its own table to
`ConnectStateStore` (smrt-social keeps `OAuthState` that way). No account
upsert or role checks here: the owning package does that.

## Gotchas

- **Key rotation doesn't auto-re-encrypt**: call `reencryptAll()` separately after `rotateKey()`
- **retrieve() increments accessCount**: every read is tracked
- **TenantKey NOT tenant-scoped**: it stores keys for tenants but isn't filtered by tenant context
- **Two key tables**: `tenant_encryption_keys` is the lower-level SDK table used by `SecretService` encryption; `tenant_keys` is the SMRT model table. Drift diagnosis reports both so an empty `tenant_keys` view is not confused with missing SDK key material.
- **Repair is destructive only by confirmation**: `repairTenantSecretKeyDrift()` deletes unrecoverable encrypted rows only when `confirmDeleteUnrecoverableData: true` is explicit. Do not silently discard encrypted secrets.
- **Expired secrets filtered by default**: pass `includeExpired: true` to list them
- **TenantKeyCollection.cleanupRetiredKeys()**: hard-deletes after 90 days
- **Audit logging optional but default**: failures logged to console, not thrown. `store(..., { auditDetails })` and `delete(name, { auditDetails })` add caller context (an operation name, a non-secret handle) to the entry's `details`; never a value (#4759)
- **Inference keys live here** (#4756, #4759): smrt-inference stores AI provider keys only as category `inference.provider-config` (`:user:<id>`, `:tenant`) and hosted gateway state as `inference.hosted`, both with `context = tenantId`; see [smrt-inference resolver](../inference/agents/resolver.md). Never add a second key store for them
- **Audit rows outlive secrets**: `SecretAuditLog.secretId` uses the explicit
  same-package app-side-only FK option. It retains relationship metadata and an
  index, but emits no physical constraint because compliance logs are retained
  for 1-7 years while secrets may be deleted or purged during key-drift repair.

## Known exceptions to monorepo standards

Per `docs/content/standards.md §7`, tenant-aware models should normally apply
`@TenantScoped({ mode: 'optional' })` from `@happyvertical/smrt-tenancy`. The three
models in this package deviate intentionally; each `@smrt(...)` block carries an
inline comment pointing back to this section.

- **`Secret` (`src/models/Secret.ts`)** — uses the inline `tenantScoped: true` form
  on `@smrt()` instead of the `@TenantScoped` decorator. `SecretService.store()`
  performs manual scoping by populating `context = tenantId` on each row, so the
  `(slug, context)` upsert key from the base `SmrtObject` is what isolates secret
  names per tenant. Switching to the decorator without rethinking the upsert key
  would surface false-positive name collisions across tenants.
- **`TenantKey` (`src/models/TenantKey.ts`)** — deliberately NOT tenant-scoped at
  all. The row carries a `tenantId` column because each TDEK belongs to a tenant,
  but key-rotation tooling, AMK rewrap jobs, and super-admin audits must query
  across tenants; the tenancy interceptor would silently filter rows those flows
  rely on.
- **`SecretAuditLog` (`src/models/SecretAuditLog.ts`)** — uses the inline
  `tenantScoped: true` form rather than the decorator. Audit reads run in mixed
  contexts (tenant-scoped reports vs. super-admin compliance review). Cross-
  tenant audit queries should be wrapped in `withSuperAdminBypass()` from
  `@happyvertical/smrt-tenancy` at the call site; the bypass applies only to
  classes declaring `allowSuperAdminBypass: true` (smrt#2973), which this
  model does not, so it stays tenant-filtered under bypass; cross-tenant
  compliance reads use `withSystemContext()` (the collection helpers' `null`
  tenant) unless the model is deliberately opted in — there are no such cross-
  tenant call sites in this package today, but consumers building compliance
  tooling should adopt that pattern explicitly rather than relying on
  decorator-implicit filtering. Its `secretId` relationship is also deliberately
  app-side-only so immutable audit history can survive deletion of the secret.
