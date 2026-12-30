import type { DatabaseInterface } from '@happyvertical/sql';
import {
  createLocalAssets,
  createLocalAssetTables,
  restoreAsset,
} from './local-assets.js';
import {
  isLocalIdentity,
  type LocalMigration,
  type LocalPortability,
  type LocalProfile,
  type LocalProfileContext,
  LocalProfileError,
  type LocalProfileIdentity,
  type LocalProfileOptions,
  validOwnerName,
} from './local-contract.js';
import {
  assertBackupPassphrase,
  protectRecoveryArtifact,
  unprotectRecoveryArtifact,
} from './local-protection.js';
import {
  encodeRecovery,
  readRecovery,
  readVerifiedAsset,
} from './local-recovery.js';
import { type CapacitorSqliteDatabase, openCapacitorSqlite } from './sqlite.js';

export { createLocalPrivateAssetDriver } from './local-assets.js';
export type {
  LocalMigration,
  LocalPortability,
  LocalPortableScope,
  LocalPortableValue,
  LocalPrivateAssets,
  LocalProfile,
  LocalProfileContext,
  LocalProfileErrorCode,
  LocalProfileIdentity,
  LocalProfileOptions,
} from './local-contract.js';
export { LocalProfileError } from './local-contract.js';

const IDENTIFIER = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/u;
const PROFILE_TABLE = '_smrt_mobile_profile';
const MIGRATION_TABLE = '_smrt_mobile_migrations';
function freezeIdentity(identity: LocalProfileIdentity): LocalProfileIdentity {
  const { datasetId, actorUserId, tenantId, ownerName } = identity;
  return Object.freeze({ datasetId, actorUserId, tenantId, ownerName });
}

/** Open an app-private standalone profile. Setup and restore are explicit. */
export async function openLocalProfile(
  options: LocalProfileOptions,
): Promise<LocalProfile> {
  const { application, profileId, portable, seed, plugin } = options;
  const migrations = options.migrations.map(({ id, apply }) => ({ id, apply }));
  const migrationIds = migrations.map(({ id }) => id);
  if (
    typeof application !== 'string' ||
    !IDENTIFIER.test(application) ||
    migrationIds.some((id) => typeof id !== 'string' || !IDENTIFIER.test(id)) ||
    new Set(migrationIds).size !== migrationIds.length
  ) {
    throw new LocalProfileError('incompatible');
  }
  const database = await openCapacitorSqlite({ profileId, plugin });
  return createProfile(database, application, migrations, portable, seed);
}

async function existingProfile(
  executor: DatabaseInterface,
  application: string,
) {
  const schema = await executor.query(
    'SELECT name, type FROM sqlite_master WHERE name IN (?, ?, ?)',
    PROFILE_TABLE,
    MIGRATION_TABLE,
    '_smrt_mobile_assets',
  );
  if (schema.rows.length === 0) {
    // Android creates its locale table even in a brand new database. Exempt
    // only that system schema, never arbitrary data under the same name.
    const existing = await executor.query(
      `SELECT 1 FROM sqlite_master
       WHERE type IN ('table', 'view') AND substr(name, 1, 7) != 'sqlite_'
       AND NOT (type = 'table' AND name = 'android_metadata'
                AND sql = 'CREATE TABLE android_metadata (locale TEXT)')
       LIMIT 1`,
    );
    if (existing.rows.length) throw new LocalProfileError('occupied');
    return null;
  }
  if (
    schema.rows.length !== 3 ||
    schema.rows.some((row) => row.type !== 'table')
  ) {
    throw new LocalProfileError('corrupt-profile');
  }
  const { rows } = await executor.query(`SELECT * FROM ${PROFILE_TABLE}`);
  const record: unknown = rows[0];
  if (
    rows.length !== 1 ||
    rows[0]?.singleton !== 1 ||
    !isLocalIdentity(record)
  ) {
    throw new LocalProfileError('corrupt-profile');
  }
  if (rows[0]?.application !== application)
    throw new LocalProfileError('incompatible');
  return freezeIdentity(record);
}

async function createProfileTables(
  executor: DatabaseInterface,
  application: string,
  identity: LocalProfileIdentity,
) {
  await executor.query(`CREATE TABLE _smrt_mobile_profile (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1), application TEXT NOT NULL,
    datasetId TEXT NOT NULL, actorUserId TEXT NOT NULL, tenantId TEXT NOT NULL UNIQUE, ownerName TEXT NOT NULL
  )`);
  await executor.query(
    `CREATE TABLE _smrt_mobile_migrations (version INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE)`,
  );
  await createLocalAssetTables(executor);
  await executor.query(
    `INSERT INTO ${PROFILE_TABLE} VALUES (1, ?, ?, ?, ?, ?)`,
    application,
    identity.datasetId,
    identity.actorUserId,
    identity.tenantId,
    identity.ownerName,
  );
}

async function readLedger(
  executor: DatabaseInterface,
  migrations: readonly LocalMigration[],
): Promise<number> {
  const { rows } = await executor.query(
    `SELECT version, id FROM ${MIGRATION_TABLE} ORDER BY version`,
  );
  if (
    rows.some(
      (row, index) =>
        row.version !== index + 1 || row.id !== migrations[index]?.id,
    )
  ) {
    throw new LocalProfileError('incompatible');
  }
  return rows.length;
}

async function migrate(
  executor: DatabaseInterface,
  migrations: readonly LocalMigration[],
  from: number,
  to: number,
) {
  for (const [offset, migration] of migrations.slice(from, to).entries()) {
    await migration.apply(executor);
    await executor.query(
      `INSERT INTO ${MIGRATION_TABLE} VALUES (?, ?)`,
      from + offset + 1,
      migration.id,
    );
  }
}

function context(
  executor: DatabaseInterface,
  identity: LocalProfileIdentity,
): LocalProfileContext {
  return Object.freeze({
    executor,
    identity,
    assets: createLocalAssets(executor, identity.tenantId),
  });
}

async function checkReferences(executor: DatabaseInterface): Promise<void> {
  const { rows } = await executor.query('PRAGMA foreign_key_check');
  if (rows.length !== 0) throw new LocalProfileError('corrupt-profile');
}

function createProfile(
  database: CapacitorSqliteDatabase,
  application: string,
  migrations: readonly LocalMigration[],
  portable: LocalPortability,
  seed: LocalProfileOptions['seed'],
): LocalProfile {
  const migrationIds = migrations.map(({ id }) => id);
  // An app may pin its execution realm to these IDs during initialization.
  // Keep them stable if initialization rolls back and the owner retries.
  let pendingIds: Omit<LocalProfileIdentity, 'ownerName'> | undefined;

  const readIdentity = (executor: DatabaseInterface) =>
    existingProfile(executor, application);
  const transaction: LocalProfile['transaction'] = (operation) =>
    database.transaction(async (executor) => {
      const identity = await readIdentity(executor);
      if (!identity) throw new LocalProfileError('not-initialized');
      const version = await readLedger(executor, migrations);
      await migrate(executor, migrations, version, migrations.length);
      return operation(context(executor, identity));
    });

  async function createRecovery(
    purpose: 'backup' | 'transfer',
    passphrase: string,
  ) {
    assertBackupPassphrase(passphrase);
    const artifact = await transaction((scope) =>
      encodeRecovery(purpose, application, migrationIds, portable, scope),
    );
    return protectRecoveryArtifact(artifact, passphrase);
  }

  async function recover(
    artifact: Blob,
    purpose: 'backup' | 'transfer',
    passphrase: string,
  ) {
    const plaintext = await unprotectRecoveryArtifact(artifact, passphrase);
    const snapshot = await readRecovery(
      plaintext,
      purpose,
      application,
      migrationIds,
      portable,
    );
    return database.transaction(async (executor) => {
      if (await readIdentity(executor)) throw new LocalProfileError('occupied');
      const identity = freezeIdentity(snapshot.identity);
      await createProfileTables(executor, application, identity);
      await migrate(executor, migrations, 0, snapshot.migrations.length);
      for (const asset of snapshot.assets) {
        await restoreAsset(
          executor,
          identity.tenantId,
          asset.key,
          await readVerifiedAsset(asset),
        );
      }
      await portable.import(context(executor, identity), snapshot.data);
      await migrate(
        executor,
        migrations,
        snapshot.migrations.length,
        migrations.length,
      );
      await checkReferences(executor);
      return identity;
    });
  }

  return {
    getIdentity: () => database.transaction(readIdentity),
    setup(ownerName, initialize) {
      if (typeof ownerName !== 'string' || !validOwnerName(ownerName.trim())) {
        return Promise.reject(new LocalProfileError('invalid-owner'));
      }
      const name = ownerName.trim();
      return database.transaction(async (executor) => {
        if (await readIdentity(executor))
          throw new LocalProfileError('occupied');
        pendingIds ??= {
          datasetId: crypto.randomUUID(),
          actorUserId: crypto.randomUUID(),
          tenantId: crypto.randomUUID(),
        };
        const identity = freezeIdentity({ ...pendingIds, ownerName: name });
        await createProfileTables(executor, application, identity);
        await migrate(executor, migrations, 0, migrations.length);
        const scope = context(executor, identity);
        if (seed) await seed(scope);
        if (initialize) await initialize(scope);
        await checkReferences(executor);
        return identity;
      });
    },
    upgrade: () =>
      transaction(async ({ executor }) => checkReferences(executor)),
    transaction,
    exportBackup: (passphrase) => createRecovery('backup', passphrase),
    restoreBackup: (artifact, passphrase) =>
      recover(artifact, 'backup', passphrase),
    exportTransfer: (passphrase) => createRecovery('transfer', passphrase),
    importTransfer: (artifact, passphrase) =>
      recover(artifact, 'transfer', passphrase),
    close: () => database.close(),
  };
}
