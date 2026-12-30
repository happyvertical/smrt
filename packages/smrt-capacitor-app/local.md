# Standalone profile

`@happyvertical/smrt-capacitor-app/local` owns the on-device dataset identity,
SQLite transaction boundary and recovery envelope. The application owns its
migrations, startup rows, domain authorization, portable row projection and
validation. Android owns private SQLite storage. The application chooses a
fixed native profile ID for standalone mode and uses a separate connection
store for connected mode.

## Open and initialize

```ts
import { openLocalProfile } from '@happyvertical/smrt-capacitor-app/local';

const profile = await openLocalProfile({
  application: 'org.example.learning',
  profileId: 'standalone',
  migrations: bundledMigrations,
  portable: appPortability,
  seed: installBundledStarterContent,
});

const identity = await profile.getIdentity();
if (!identity) await profile.setup(ownerName, createOwnerCredentials);

const record = await profile.transaction(async (context) => {
  // Apply the application's access policy and bind its services and collections
  // to context.executor for this unit of work.
  const key = await context.assets.put(fileBytes);
  return saveAuthorizedRecord(context, key);
});
```

Setup, its seed callback, and its optional per-call initializer commit
atomically. The runtime generates and persists the dataset, actor and tenant
UUIDs. Pass those IDs to app-owned identity models and domain services. The
profile identity describes the dataset owner. The application still authenticates
its user and authorizes each operation before exposing the profile callback.
Keep the profile and its raw executor in trusted bundled code. Never expose
them through generated CRUD or a generic SQL bridge to untrusted content.

Append migrations with stable IDs and bundle them in the installer. An operation
upgrades the profile before calling application code. `upgrade()` checks the same
migration path without running an application operation. A failed upgrade
leaves the previous schema and data available to the previous installer.
Use `close()` before reopening the same profile in the same page. On a
full WebView reload the Android worker rolls back unfinished transactions
and closes the previous page’s handles before the new document opens a
profile. Backgrounding the app alone leaves the handles alive.

## Private attachment storage

`context.assets` stores bytes in SQLite alongside domain writes. The return value
of `put()` is a stable key. For SMRT AssetStore-backed models, bind
`createLocalPrivateAssetDriver(context.identity)` to an AssetStore configured for
private bytes, preserve canonical `asset-private:/` locators, and use the same
transaction executor. Apps using UUID keys should retain them on their scoped
records. Each attachment is limited to 8 MiB. Total profile storage depends on
available device storage. Bytes live in Android's app-private storage and
inherit its access controls.

## Recovery and transfer

`exportBackup(passphrase)` returns a protected portable `Blob`. Save it to an operator-selected
location through the app's file UI, then pass the selected `File` or `Blob` to
`restoreBackup(file, passphrase)` on an empty profile. `exportTransfer(passphrase)` and `importTransfer(file, passphrase)` are the corresponding
one-time handoff operations. A destination accepts one import before it becomes
occupied. The source remains available for retry or explicit retirement.
Switching between standalone and connected mode never invokes either import.

The mobile envelope reuses the portability constraints of SMRT's CLI recovery
workflow (#4668), including explicit empty-target import, bounded asset
payloads, content digests and stable asset references. The mobile envelope
records the standalone identity and SQLite migration history. It has its own
format version. Its portability adapter projects domain rows and validates
shape, authority and asset references before any import writes. Older mobile
artifacts can restore through an unchanged migration prefix. After import, the
runtime upgrades the restored data within the destination transaction. Recovery
uses a bounded manifest followed by raw attachment parts and processes one
attachment at a time in JavaScript. Each artifact can contain up to 512 MiB
of data, a 16 MiB manifest, and 10,000 attachments.

Recovery files use OpenPGP.js passphrase protection with AES-GCM authenticated
encryption and the library's Argon2id key derivation. The whole encrypted file
must authenticate before the runtime parses its data. Applications should get
a separate recovery passphrase from the operator, keep it ephemeral, and share
only the returned encrypted file. The same passphrase is needed at restore. Hosted identity linking, remote vault storage,
account pairing, network integrations and sync are outside this runtime.

## Test design for #6658

| Invariant | Trigger and allowed result | Failure result | Executor and boundary |
| --- | --- | --- | --- |
| Explicit first launch | An empty local profile initializes owner, tenant and starter rows once | Failed seed rolls back every row and table. Repeated setup reports an occupied destination | Framework profile and app seed share the SQLite transaction |
| Transaction affinity | An owner operation uses the saved actor and tenant for work and attachments | An exception rolls back both. A foreign tenant's attachments fail closed | Native SQLite transaction executor, exercised against Node SQLite |
| Upgrade preserves authority | A later installer applies appended migrations and retains identity and assets | Failed migration leaves the previous schema and all rows available to the previous installer | Migration ledger and app DDL share one transaction |
| Recovery is explicit and verified | A backup or transfer restores an empty compatible destination with the original identity and private assets | Tampering, wrong passphrase, app, version, purpose, foreign ownership, occupied destination or partial import write fails without touching either dataset | Validate inputs before writes, then use one destination transaction |

Run `pnpm --filter @happyvertical/smrt-capacitor-app test`. This desktop suite
uses real SQLite for SQL behavior. Physical Android lifecycle, storage pressure,
and iOS qualification are tracked separately.
