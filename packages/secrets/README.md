# @happyvertical/smrt-secrets

Per-tenant secret management with envelope encryption for the smrt framework. Uses a three-layer encryption chain: Application Master Key (AMK) wraps per-tenant Data Encryption Keys (TDEK), which encrypt individual secret values.

## Installation

```bash
pnpm add @happyvertical/smrt-secrets
```

Requires the `SMRT_SECRET_MASTER_KEY` environment variable (64 hex characters) as the AMK, or a `masterKeyProvider` (below) where the process has no environment to read it from.

## Usage

```typescript
import { SecretService } from '@happyvertical/smrt-secrets';
import { withTenant } from '@happyvertical/smrt-tenancy';

// Create the service (reads AMK from env by default)
const service = await SecretService.create({ db });

await withTenant({ tenantId: 'tenant-123' }, async () => {
  // Store a secret (upserts if name already exists)
  await service.store('stripe-api-key', 'sk_live_xxx', {
    category: 'api-keys',
    description: 'Stripe production key',
    expiresAt: new Date('2027-01-01'),
  });

  // Retrieve and decrypt
  const { value, accessCount } = await service.retrieve('stripe-api-key');

  // List secret names (values never included)
  const secrets = await service.list({ category: 'api-keys' });

  // Disable/enable without deleting
  await service.disable('stripe-api-key');
  await service.enable('stripe-api-key');

  // Rotate the tenant's encryption key
  await service.rotateKey();
  // Re-encrypt all secrets with the new key (separate step)
  await service.reencryptAll();

  // Query audit logs
  const logs = await service.getAuditLogs({ secretName: 'stripe-api-key' });

  // Diagnose tenant secret/key drift without exposing values
  const drift = await service.diagnoseTenantSecretKeyDrift('tenant-123');

  // Preview and then explicitly repair unrecoverable drifted rows
  await service.repairTenantSecretKeyDrift('tenant-123', { dryRun: true });
  await service.repairTenantSecretKeyDrift('tenant-123', {
    confirmDeleteUnrecoverableData: true,
  });

  // Hard delete
  await service.delete('stripe-api-key');
});
```

### Encryption chain

```
AMK (env var, 256-bit)
  └─ wraps TDEK (per-tenant, auto-generated)
       └─ encrypts secret value (stored as JSON envelope)
```

The AMK is loaded from `SMRT_SECRET_MASTER_KEY` (configurable via `amkEnvVar` option). The environment variable always wins. Each tenant gets its own TDEK on first secret storage. TDEKs are stored in wrapped form -- they can only be unwrapped using the AMK. Secret values are encrypted by the unwrapped TDEK and persisted as `EncryptedEnvelope` JSON.

### Master key from a provider

A local or desktop app has no environment to carry the AMK. Pass
`masterKeyProvider` (an async function returning 64 hex characters or the 32
raw bytes) and the service asks it only when the environment variable is
unset. There is no default key: with neither source, creation fails with the
usual `Application Master Key not found` error, and a provider that returns
`null` does the same. The provided key is never logged and never appears in
an error. In an app on `@happyvertical/smrt-app-runtime`'s local profile, pass
`runtime.secretMasterKey()` (see that package's README); the runtime creates
and keeps the key so the user never sees it.

```ts
const secrets = await SecretService.create({
  db,
  masterKeyProvider: () => runtime.secretMasterKey(),
});
```


### Key rotation

`rotateKey()` creates a new TDEK version and retires the old one. Existing secrets remain readable because retired keys are kept for decryption. Call `reencryptAll()` separately after rotation to re-encrypt all secrets with the new key. The method returns `{ success, failed }` counts.

TenantKey statuses: `active` (current encryption key), `rotating` (transitional), `retired` (kept for decryption), `compromised` (should not be used).

### Drift diagnosis and repair

`diagnoseTenantSecretKeyDrift(tenantId)` reports tenant secret/key drift without
returning secret values. It checks active `secrets` rows, lower-level
`tenant_encryption_keys` rows used by `@happyvertical/secrets`, and smrt-visible
`tenant_keys` rows so operators can distinguish missing secrets from stale or
unusable key material.

`repairTenantSecretKeyDrift(tenantId, { dryRun: true })` previews rows that would
be deleted. A destructive repair requires
`confirmDeleteUnrecoverableData: true`; it deletes only encrypted secret/key rows
identified as unrecoverable with the currently configured AMK. After repair,
store fresh secret values with `storeForTenant()` or `store()`. It is not the
answer to a changed AMK: see below.

### Replacing the application master key

Changing `SMRT_SECRET_MASTER_KEY` alone makes every stored secret unreadable.
`replaceApplicationMasterKey()` rewraps the data keys from the old key to the
new one. Secret values are never decrypted, only their wrapping changes. It
covers every tenant: all `tenant_encryption_keys` rows (any status), every
`secrets` envelope and any `tenant_keys` row holding a wrapped key.

> **Do not use `repairTenantSecretKeyDrift()` for a changed AMK.** It treats
> everything the configured key cannot open as unrecoverable and **deletes it**.
> Your secrets are not lost as long as you still have the old key: use this
> operation instead.

Operating order:

1. Back up the database and keep the old key until step 5 has succeeded.
2. Stop every writer (web, workers, jobs).
3. Dry run (the default). Resolve everything listed in `unopenable`.
4. Apply with `apply: true`.
5. Dry run again: every table should report `openedByOldKey: 0`.
6. Start the processes with the new key. A running process caches the key.

```ts
import { replaceApplicationMasterKey } from '@happyvertical/smrt-secrets';

// A one-off maintenance script. Read both keys from your secret manager into
// variables of your own; never put them on a command line or in a log.
const report = await replaceApplicationMasterKey({ db, oldKey, newKey });
console.log(report.tables, report.tenants, report.unopenable);

await replaceApplicationMasterKey({ db, oldKey, newKey, apply: true });
```

- Keys are 64 hex characters or 32 bytes. The function never reads the
  environment.
- An apply is one transaction. PostgreSQL blocks writes to the three tables
  until it ends; each rewritten row is re-read and opened with the new key
  before commit. If any row opens with neither key it throws
  `AmkReplacementError` (with the report) and writes nothing.
- Running it again after success changes nothing. Swapping `oldKey` and
  `newKey` reverses it.
- A process left running with the old key can still save an envelope **after**
  the commit: the lock cannot stop that. Run it again to find and repair it.
- On PostgreSQL, the role needs `USAGE` on the schema and `SELECT` and `UPDATE`
  on every one of these tables, all reachable through its `search_path`. A table
  that exists but cannot be processed is refused, never skipped. A `tenant_keys`
  table in a schema outside `search_path` is taken to be another application's
  and ignored, so the path must include this application's schemas.
- Connect as a role that row-level security does not restrict on
  these tables; otherwise it refuses, because hidden rows would be left behind.
- `newAmkKeyId` also records a new AMK key id; pass it only if you also change
  `SecretServiceOptions.amkKeyId`.
- It writes no `SecretAuditLog` entries; record the change in your own
  operations log.

It is a maintenance operation only: no REST route, MCP tool, CLI command or
agent tool exposes it, because its arguments are the master keys themselves.

### Audit logging

Every secret operation (create, read, update, delete, rotate_key, disable, enable) is logged to `SecretAuditLog` with user ID, action, result (success/failure/denied), and optional IP/user-agent. Audit logging is enabled by default; failures are logged to console rather than thrown so they do not block secret operations.

### Security model

The `Secret` and `TenantKey` models have no API or MCP exposure to prevent accidental leakage. CLI access is limited to listing names. The `TenantKey` model is deliberately not tenant-scoped -- it tracks keys FOR tenants rather than being owned BY them.

## API

### Models

| Export | Description |
|--------|------------|
| `Secret` | Encrypted secret record with status, expiration, and access tracking |
| `SecretAuditLog` | Immutable audit trail for all secret operations |
| `TenantKey` | Per-tenant data encryption key in wrapped form |

### Collections

| Export | Description |
|--------|------------|
| `SecretCollection` | Secret queries with tenant filtering and category support |
| `SecretAuditLogCollection` | Audit log queries with filtering and pagination |
| `TenantKeyCollection` | Key management including retired key cleanup |

### Services

| Export | Description |
|--------|------------|
| `SecretService` | High-level API: store, retrieve, rotate, delete, audit, diagnose and repair key drift |

### Functions

| Export | Description |
|--------|------------|
| `createAuditEntry` | Build an audit log entry for a secret operation |
| `replaceApplicationMasterKey` | Maintenance: rewrap all stored keys and envelopes under a new AMK |

### Error Classes (re-exported from `@happyvertical/secrets`)

`AmkReplacementError` (own), and `SecretError`, `AMKUnavailableError`, `DecryptionError`, `EncryptionError`, `InvalidKeyFormatError`, `KeyNotFoundError`, `KeyRotationError`, `StoreNotInitializedError`, `TenantKeyMissingError`

### Key Types

`SecretServiceOptions`, `SecretMasterKeyProvider`, `StoreSecretOptions`, `RetrievedSecret`, `DiagnoseTenantSecretKeyDriftOptions`, `SecretKeyDriftReport`, `SecretKeyDriftIssue`, `RepairTenantSecretKeyDriftOptions`, `SecretKeyDriftRepairResult`, `ListSecretsOptions`, `ListAuditLogsOptions`, `SecretStatus`, `SecretAuditAction`, `SecretAuditResult`, `TenantKeyStatus`, `ApplicationMasterKey`, `EncryptedEnvelope`, `TenantDataEncryptionKey`, `SecretStore`

## Dependencies

- `@happyvertical/smrt-core` -- ORM and code generation
- `@happyvertical/smrt-tenancy` -- tenant context for scoped operations
- `@happyvertical/secrets` -- envelope encryption primitives
- `@happyvertical/sql` -- database interface
- `@happyvertical/utils` -- shared utilities
