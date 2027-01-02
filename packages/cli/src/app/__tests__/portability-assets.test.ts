/**
 * Ported from packages/template-sveltekit/__tests__/runtimePortabilityAssets.test.ts
 * (#3371): the same cases against the CLI's port of the template's
 * portability scripts, so the template can delete its copies.
 */
import { createHash, randomBytes } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { getDatabase } from '@happyvertical/sql';
import { afterEach, describe, expect, it } from 'vitest';
import {
  exportApplication,
  importApplication,
  type PortabilityContext,
} from '../portability.js';
import {
  bundleContentDigest,
  collectFilesystemAssets,
  MAX_ASSET_COUNT,
  publishFilesystemAssets,
  readSensitiveBundle,
  rollbackFilesystemAssets,
  stageFilesystemAssets,
  verifyFilesystemAssets,
} from '../portability-assets.js';

const APP_ID = 'runtime-profile-reference';
const ASSET_ID = 'asset-reference-1';
const ASSET_BYTES = Buffer.from('{"fixture":"runtime-profile-reference"}\n');
const SESSION_CREDENTIAL = 'must-never-enter-the-portability-bundle';
const ENCRYPTED_PRIVATE_KEY =
  'must-never-export-encrypted-private-key-material';
const DEVICE_CODE_HASH = 'must-never-export-terminal-auth-bootstrap-state';

const tableDefinitions = [
  {
    className: 'Session',
    tableName: 'sessions',
    columns: { id: { primaryKey: true }, credential_token: {} },
  },
  {
    className: 'NostrIdentity',
    tableName: 'nostr_identities',
    columns: {
      id: { primaryKey: true },
      encrypted_privkey: {},
      encryption_iv: {},
      encryption_tag: {},
    },
  },
  {
    className: 'UsersCliAuthRequest',
    tableName: 'users_cli_auth_requests',
    columns: {
      id: { primaryKey: true },
      user_code: {},
      device_code_hash: {},
      session_id: { foreignKey: { table: 'sessions' } },
    },
  },
  {
    className: 'Profile',
    tableName: 'profiles',
    columns: { id: { primaryKey: true }, name: {} },
  },
  {
    className: 'Tenant',
    tableName: 'tenants',
    columns: { id: { primaryKey: true }, slug: {} },
  },
  {
    className: 'Membership',
    tableName: 'tenant_memberships',
    columns: {
      id: { primaryKey: true },
      profile_id: { foreignKey: { table: 'profiles' } },
      tenant_id: { foreignKey: { table: 'tenants' } },
      role: {},
    },
  },
  {
    className: 'ReferenceWorkItem',
    tableName: 'reference_work_items',
    columns: {
      id: { primaryKey: true },
      tenant_id: { foreignKey: { table: 'tenants' } },
      title: {},
      status: {},
    },
  },
  {
    className: 'Asset',
    tableName: 'assets',
    columns: {
      id: { primaryKey: true },
      tenant_id: { foreignKey: { table: 'tenants' } },
      owner_profile_id: { foreignKey: { table: 'profiles' } },
      access_mode: {},
      source_uri: {},
      name: {},
    },
  },
  {
    className: 'ReferenceWorkItemAsset',
    tableName: 'reference_work_item_assets',
    columns: {
      id: { primaryKey: true },
      reference_work_item_id: {
        foreignKey: { table: 'reference_work_items' },
      },
      asset_id: { foreignKey: { table: 'assets' } },
      role: {},
    },
  },
];

const createStatements = [
  'CREATE TABLE profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL)',
  'CREATE TABLE sessions (id TEXT PRIMARY KEY, credential_token TEXT NOT NULL)',
  'CREATE TABLE nostr_identities (id TEXT PRIMARY KEY, encrypted_privkey TEXT NOT NULL, encryption_iv TEXT NOT NULL, encryption_tag TEXT NOT NULL)',
  'CREATE TABLE users_cli_auth_requests (id TEXT PRIMARY KEY, user_code TEXT NOT NULL, device_code_hash TEXT NOT NULL, session_id TEXT REFERENCES sessions(id))',
  'CREATE TABLE tenants (id TEXT PRIMARY KEY, slug TEXT NOT NULL)',
  'CREATE TABLE tenant_memberships (id TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES profiles(id), tenant_id TEXT NOT NULL REFERENCES tenants(id), role TEXT NOT NULL)',
  'CREATE TABLE reference_work_items (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id), title TEXT NOT NULL, status TEXT NOT NULL)',
  "CREATE TABLE assets (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id), owner_profile_id TEXT NOT NULL REFERENCES profiles(id), source_uri TEXT NOT NULL, name TEXT NOT NULL, access_mode TEXT NOT NULL DEFAULT 'public')",
  'CREATE TABLE reference_work_item_assets (id TEXT PRIMARY KEY, reference_work_item_id TEXT NOT NULL REFERENCES reference_work_items(id), asset_id TEXT NOT NULL REFERENCES assets(id), role TEXT NOT NULL)',
];

interface FixtureContext {
  directory: string;
  sourceRoot: string;
  sourceDataRoot: string;
  sourceAssetRoot: string;
  stateRoot: string;
  bundlePath: string;
}

const temporaryDirectories: string[] = [];

function makePrivateDirectory(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  chmodSync(path, 0o700);
}

function fixtureContext(): FixtureContext {
  const directory = realpathSync(
    mkdtempSync(join(realpathSync(tmpdir()), 'smrt-portability-assets-')),
  );
  temporaryDirectories.push(directory);
  const sourceRoot = join(directory, 'app');
  const sourceDataRoot = join(directory, 'source-data');
  const sourceAssetRoot = join(sourceDataRoot, 'assets');
  const stateRoot = join(directory, 'source-state');
  makePrivateDirectory(join(sourceRoot, '.smrt'));
  makePrivateDirectory(sourceDataRoot);
  makePrivateDirectory(sourceAssetRoot);
  makePrivateDirectory(stateRoot);
  writeFileSync(
    join(sourceRoot, '.smrt', 'manifest.json'),
    `${JSON.stringify({
      objects: Object.fromEntries(
        tableDefinitions.map((definition) => [
          `fixture:${definition.className}`,
          {
            className: definition.className,
            schema: {
              tableName: definition.tableName,
              columns: definition.columns,
            },
          },
        ]),
      ),
    })}\n`,
  );
  return {
    directory,
    sourceRoot,
    sourceDataRoot,
    sourceAssetRoot,
    stateRoot,
    bundlePath: join(directory, 'exports', 'reference.smrt-portable.json'),
  };
}

async function createSchema(
  url: string,
  type: 'sqlite' | 'postgres' = 'sqlite',
) {
  const db = await getDatabase({ type, url });
  for (const statement of createStatements) await db.query(statement);
  return db;
}

async function seedSource(
  fixture: FixtureContext,
  assetPath?: string,
  assetSourceUri?: string,
) {
  const blobPath = assetPath || join(fixture.sourceAssetRoot, 'reference.json');
  if (!assetPath) writeFileSync(blobPath, ASSET_BYTES, { mode: 0o600 });
  const databasePath = join(fixture.sourceDataRoot, 'app.sqlite');
  const db = await createSchema(databasePath);
  await db.query('PRAGMA foreign_keys = ON');
  await db.query(
    'INSERT INTO profiles (id, name) VALUES (?, ?)',
    'profile-1',
    'Reference Owner',
  );
  await db.query(
    'INSERT INTO sessions (id, credential_token) VALUES (?, ?)',
    'session-1',
    SESSION_CREDENTIAL,
  );
  await db.query(
    'INSERT INTO nostr_identities (id, encrypted_privkey, encryption_iv, encryption_tag) VALUES (?, ?, ?, ?)',
    'nostr-identity-1',
    ENCRYPTED_PRIVATE_KEY,
    'private-iv',
    'private-tag',
  );
  await db.query(
    'INSERT INTO users_cli_auth_requests (id, user_code, device_code_hash, session_id) VALUES (?, ?, ?, ?)',
    'cli-auth-request-1',
    'ABCD-EFGH',
    DEVICE_CODE_HASH,
    'session-1',
  );
  await db.query(
    'INSERT INTO tenants (id, slug) VALUES (?, ?)',
    'tenant-1',
    'default-tenant',
  );
  await db.query(
    'INSERT INTO tenant_memberships (id, profile_id, tenant_id, role) VALUES (?, ?, ?, ?)',
    'membership-1',
    'profile-1',
    'tenant-1',
    'owner',
  );
  await db.query(
    'INSERT INTO reference_work_items (id, tenant_id, title, status) VALUES (?, ?, ?, ?)',
    'work-item-1',
    'tenant-1',
    'Reference workload',
    'draft',
  );
  await db.query(
    'INSERT INTO assets (id, tenant_id, owner_profile_id, source_uri, name) VALUES (?, ?, ?, ?, ?)',
    ASSET_ID,
    'tenant-1',
    'profile-1',
    assetSourceUri ?? pathToFileURL(blobPath).href,
    'Reference asset',
  );
  await db.query(
    'INSERT INTO reference_work_item_assets (id, reference_work_item_id, asset_id, role) VALUES (?, ?, ?, ?)',
    'association-1',
    'work-item-1',
    ASSET_ID,
    'reference-attachment',
  );
  await db.close?.();
  return databasePath;
}

function runtime(
  profile: 'local' | 'self-hosted',
  engine: 'sqlite' | 'postgres',
) {
  return {
    profile,
    providers: {
      database: { engine },
      assets: { provider: 'local-files' },
    },
  };
}

function portabilityContext(
  fixture: FixtureContext,
  databasePath: string,
  assetRoot: string,
  stateRoot: string,
  profile: 'local' | 'self-hosted' = 'local',
  engine: 'sqlite' | 'postgres' = 'sqlite',
) {
  return {
    appId: APP_ID,
    sourceRoot: fixture.sourceRoot,
    stateRoot,
    assetRoot,
    paths: { root: dirname(databasePath), assets: assetRoot },
    runtime: runtime(profile, engine),
    env: { DATABASE_URL: databasePath },
  };
}

async function exportFixture(fixture: FixtureContext, assetSourceUri?: string) {
  const databasePath = await seedSource(fixture, undefined, assetSourceUri);
  const result = await exportApplication({
    ...portabilityContext(
      fixture,
      databasePath,
      fixture.sourceAssetRoot,
      fixture.stateRoot,
    ),
    path: fixture.bundlePath,
  });
  return { databasePath, result };
}

async function emptyTarget(fixture: FixtureContext, name = 'target') {
  const root = join(fixture.directory, name);
  const databaseRoot = join(root, 'data');
  const assetRoot = join(databaseRoot, 'assets');
  const stateRoot = join(root, 'state');
  makePrivateDirectory(databaseRoot);
  makePrivateDirectory(assetRoot);
  makePrivateDirectory(stateRoot);
  const databasePath = join(databaseRoot, 'app.sqlite');
  const db = await createSchema(databasePath);
  await db.close?.();
  return {
    databasePath,
    assetRoot,
    stateRoot,
    context: portabilityContext(fixture, databasePath, assetRoot, stateRoot),
  };
}

const PRIVATE_URI = 'asset-private:/tenant-1/profile-1/file/private-id.bin';
const PRIVATE_BYTES = Buffer.from([0, 255, 42, 9]);
const PRIVATE_TABLE =
  'CREATE TABLE _smrt_test_attachments (locator TEXT PRIMARY KEY, data BLOB NOT NULL)';

async function privateFixture() {
  const fixture = fixtureContext();
  const source = await seedSource(fixture);
  const path = `${fixture.bundlePath}.hvsnap`;
  const key = randomBytes(32);
  const privateTransfer: NonNullable<PortabilityContext['privateTransfer']> = {
    access: {
      tenantId: 'tenant-1',
      actorUserId: 'actor-1',
      ownerProfileId: 'profile-1',
      assetIds: ['private-id'],
    },
    storageTables: ['_smrt_test_attachments'],
    context: { accountId: 'local-transfer-1' },
    keys: {
      async sealingKey() {
        return {
          accountId: 'local-transfer-1',
          deviceId: 'source-device',
          sequence: 1n,
          generation: 1n,
          keyId: '1'.repeat(32),
          key: Buffer.from(key),
        };
      },
      async openingKey() {
        return Buffer.from(key);
      },
    },
    driver: {
      async read(tx, locator) {
        const row = (
          await tx.query(
            'SELECT data FROM _smrt_test_attachments WHERE locator = ?',
            locator,
          )
        ).rows[0];
        return (row?.data as Uint8Array) ?? null;
      },
      async write(tx, locator, bytes) {
        await tx.query(
          'INSERT INTO _smrt_test_attachments VALUES (?, ?)',
          locator,
          bytes,
        );
      },
      async remove() {
        throw new Error('Unexpected remove');
      },
    },
  };
  const db = await getDatabase({ type: 'sqlite', url: source });
  await db.query(PRIVATE_TABLE);
  await db.query(
    "INSERT INTO assets (id, tenant_id, owner_profile_id, source_uri, name, access_mode) VALUES ('private-id', 'tenant-1', 'profile-1', ?, 'Private capture', 'private')",
    PRIVATE_URI,
  );
  await privateTransfer.driver.write(db, PRIVATE_URI, PRIVATE_BYTES);
  await db.close?.();
  const target = await emptyTarget(fixture);
  const dest = await getDatabase({ type: 'sqlite', url: target.databasePath });
  await dest.query(PRIVATE_TABLE);
  await dest.close?.();
  return {
    source,
    target,
    privateTransfer,
    path,
    from: {
      ...portabilityContext(
        fixture,
        source,
        fixture.sourceAssetRoot,
        fixture.stateRoot,
      ),
      privateTransfer,
      path,
    },
    to: { ...target.context, privateTransfer, path },
  };
}

function readBundle(fixture: FixtureContext) {
  return JSON.parse(readFileSync(fixture.bundlePath, 'utf8'));
}

function writeBundle(path: string, bundle: unknown): void {
  writeFileSync(path, `${JSON.stringify(bundle, null, 2)}\n`, {
    flag: 'w',
    mode: 0o600,
  });
  chmodSync(path, 0o600);
}

function hash(value: Buffer | string): string {
  return createHash('sha256').update(value).digest('hex');
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('asset-aware runtime portability', () => {
  it('refuses legacy builder data before opening the logical export or import database', async () => {
    const fixture = fixtureContext();
    await exportFixture(fixture);
    const bundle = readBundle(fixture);
    const openDatabase = async () => {
      throw new Error('the logical database must not be opened');
    };
    const source = portabilityContext(
      fixture,
      join(fixture.sourceDataRoot, 'app.sqlite'),
      fixture.sourceAssetRoot,
      fixture.stateRoot,
    );
    const productData = join(fixture.sourceDataRoot, 'user-app');
    makePrivateDirectory(productData);
    const builderDb = join(productData, 'app.db');
    writeFileSync(builderDb, 'product data', { mode: 0o600 });
    const destination = join(fixture.directory, 'partial-export.json');
    await expect(
      exportApplication({ ...source, openDatabase, path: destination }),
    ).rejects.toThrow(/contains builder data/);
    expect(existsSync(destination)).toBe(false);
    expect(readFileSync(builderDb, 'utf8')).toBe('product data');

    const target = await emptyTarget(fixture);
    writeBundle(fixture.bundlePath, { ...bundle, userApp: { format: 2 } });
    await expect(
      importApplication({
        ...target.context,
        openDatabase,
        path: fixture.bundlePath,
      }),
    ).rejects.toThrow(/contains builder data/);
    expect(readdirSync(target.assetRoot)).toEqual([]);

    writeBundle(fixture.bundlePath, bundle);
    const existingProduct = join(target.context.paths.root, 'user-app');
    makePrivateDirectory(existingProduct);
    writeFileSync(join(existingProduct, 'app.db'), 'existing data', {
      mode: 0o600,
    });
    await expect(
      importApplication({
        ...target.context,
        openDatabase,
        path: fixture.bundlePath,
      }),
    ).rejects.toThrow(/contains builder data/);
  });

  it('round-trips the owner, tenant, record, association, bytes, and digest through a mode-0600 bundle', async () => {
    const fixture = fixtureContext();
    const { result } = await exportFixture(fixture);
    const serialized = readFileSync(fixture.bundlePath, 'utf8');
    const bundle = JSON.parse(serialized);

    expect(result).toMatchObject({ assetsIncluded: true, assetCount: 1 });
    expect(lstatSync(fixture.bundlePath).mode & 0o777).toBe(0o600);
    expect(bundle).toMatchObject({
      schemaVersion: 3,
      application: APP_ID,
      assets: {
        schemaVersion: 1,
        adapter: 'filesystem',
        entries: [
          {
            key: ASSET_ID,
            byteLength: ASSET_BYTES.byteLength,
            contentDigest: `sha256:${hash(ASSET_BYTES)}`,
            payloadPath: expect.stringMatching(/^payloads\/[a-f0-9]{64}$/),
          },
        ],
      },
    });
    expect(serialized).not.toContain(fixture.sourceAssetRoot);
    expect(serialized).not.toContain(SESSION_CREDENTIAL);
    expect(serialized).not.toContain(ENCRYPTED_PRIVATE_KEY);
    expect(serialized).not.toContain(DEVICE_CODE_HASH);
    await expect(
      exportApplication({
        ...portabilityContext(
          fixture,
          join(fixture.sourceDataRoot, 'app.sqlite'),
          fixture.sourceAssetRoot,
          fixture.stateRoot,
        ),
        path: fixture.bundlePath,
      }),
    ).rejects.toThrow(/already exists/);
    expect(readFileSync(fixture.bundlePath, 'utf8')).toBe(serialized);

    const target = await emptyTarget(fixture);
    await expect(
      importApplication({ ...target.context, path: fixture.bundlePath }),
    ).resolves.toMatchObject({ assetsIncluded: true, assetCount: 1 });

    const db = await getDatabase({ type: 'sqlite', url: target.databasePath });
    expect(
      (await db.query('SELECT role FROM tenant_memberships')).rows,
    ).toEqual([{ role: 'owner' }]);
    expect(
      Number(
        (await db.query('SELECT COUNT(*) AS count FROM sessions')).rows[0]
          .count,
      ),
    ).toBe(0);
    expect(
      Number(
        (await db.query('SELECT COUNT(*) AS count FROM nostr_identities'))
          .rows[0].count,
      ),
    ).toBe(0);
    expect(
      Number(
        (
          await db.query(
            'SELECT COUNT(*) AS count FROM users_cli_auth_requests',
          )
        ).rows[0].count,
      ),
    ).toBe(0);
    expect((await db.query('SELECT slug FROM tenants')).rows).toEqual([
      { slug: 'default-tenant' },
    ]);
    expect(
      (await db.query('SELECT title, status FROM reference_work_items')).rows,
    ).toEqual([{ title: 'Reference workload', status: 'draft' }]);
    expect(
      (await db.query('SELECT asset_id, role FROM reference_work_item_assets'))
        .rows,
    ).toEqual([{ asset_id: ASSET_ID, role: 'reference-attachment' }]);
    const asset = (await db.query('SELECT source_uri FROM assets')).rows[0];
    await db.close?.();
    const restored = readFileSync(new URL(asset.source_uri));
    expect(restored).toEqual(ASSET_BYTES);
    expect(hash(restored)).toBe(hash(ASSET_BYTES));
    expect(lstatSync(new URL(asset.source_uri)).mode & 0o777).toBe(0o600);

    const backupRoot = join(fixture.directory, 'local-backup');
    cpSync(join(target.databasePath, '..'), backupRoot, {
      recursive: true,
      force: false,
      errorOnExist: true,
    });
    expect(
      readFileSync(join(backupRoot, 'assets', 'portable', hash(ASSET_ID))),
    ).toEqual(ASSET_BYTES);
  });

  it('fails closed on digest, size, path, duplicate, missing payload, and bounded-count tampering', async () => {
    const fixture = fixtureContext();
    await exportFixture(fixture);
    const baseline = readBundle(fixture);
    const cases: Array<[string, (bundle: any) => void, RegExp]> = [
      [
        'digest',
        (bundle) => {
          bundle.assets.entries[0].contentDigest = `sha256:${'0'.repeat(64)}`;
        },
        /asset-digest-mismatch/,
      ],
      [
        'size',
        (bundle) => {
          bundle.assets.entries[0].byteLength += 1;
        },
        /asset-size-mismatch/,
      ],
      [
        'traversal',
        (bundle) => {
          bundle.assets.entries[0].payloadPath = '../secret';
        },
        /unsafe-payload-path/,
      ],
      [
        'locator',
        (bundle) => {
          bundle.assets.entries[0].locator = 'unknown';
        },
        /invalid-asset-locator/,
      ],
      [
        'duplicate',
        (bundle) => {
          const path = `payloads/${'f'.repeat(64)}`;
          bundle.assets.entries.push({
            ...bundle.assets.entries[0],
            payloadPath: path,
          });
          bundle.assets.payloads.push({
            ...bundle.assets.payloads[0],
            path,
          });
        },
        /duplicate-asset-key/,
      ],
      [
        'missing',
        (bundle) => {
          bundle.assets.payloads = [];
        },
        /asset-payload-count-mismatch/,
      ],
      [
        'count',
        (bundle) => {
          bundle.assets.entries = Array.from(
            { length: MAX_ASSET_COUNT + 1 },
            () => ({
              ...bundle.assets.entries[0],
            }),
          );
        },
        /too-many-assets/,
      ],
    ];
    for (const [name, mutate, expected] of cases) {
      const bundle = structuredClone(baseline);
      mutate(bundle);
      const path = join(fixture.directory, `${name}.json`);
      writeBundle(path, bundle);
      const target = await emptyTarget(fixture, `target-${name}`);
      await expect(
        importApplication({ ...target.context, path }),
      ).rejects.toThrow(expected);
      expect(readdirSync(target.assetRoot)).toEqual([]);
      const db = await getDatabase({
        type: 'sqlite',
        url: target.databasePath,
      });
      expect(
        Number(
          (await db.query('SELECT COUNT(*) AS count FROM profiles')).rows[0]
            .count,
        ),
      ).toBe(0);
      await db.close?.();
    }
  });

  it('transfers private bytes and files atomically, with explicit retry into an empty target', async () => {
    const { source, target, path, from, to, privateTransfer } =
      await privateFixture();
    await expect(exportApplication(from)).resolves.toMatchObject({
      encrypted: true,
      assetCount: 2,
    });
    expect(readFileSync(path).includes(PRIVATE_URI)).toBe(false);
    expect(readdirSync(dirname(path))).toEqual([basename(path)]);
    await expect(
      importApplication({
        ...to,
        onImportPhase(phase) {
          if (phase === 'database-staged') throw new Error('power loss');
        },
      }),
    ).rejects.toThrow('power loss');
    const db = await getDatabase({ type: 'sqlite', url: target.databasePath });
    expect((await db.query('SELECT id FROM assets')).rows).toEqual([]);
    expect(await privateTransfer.driver.read(db, PRIVATE_URI)).toBeNull();
    await db.close?.();
    expect(readdirSync(target.assetRoot)).toEqual([]);
    expect(readdirSync(target.stateRoot)).toEqual([]);
    await expect(importApplication(to)).resolves.toMatchObject({
      assetCount: 2,
    });
    await expect(importApplication(to)).rejects.toThrow(/not empty/);
    for (const url of [source, target.databasePath]) {
      const check = await getDatabase({ type: 'sqlite', url });
      const row = (
        await check.query(
          "SELECT source_uri, access_mode FROM assets WHERE id = 'private-id'",
        )
      ).rows[0];
      expect(row).toEqual({ source_uri: PRIVATE_URI, access_mode: 'private' });
      expect(
        Buffer.from(
          (await privateTransfer.driver.read(check, PRIVATE_URI)) ?? [],
        ),
      ).toEqual(PRIVATE_BYTES);
      await check.close?.();
    }
    expect(readdirSync(join(target.assetRoot, 'portable'))).toHaveLength(1);
  });

  it('keeps backing storage, missing bytes and private filesystem paths out of logical bundles', async () => {
    const { from, source, path, privateTransfer } = await privateFixture();
    await expect(
      exportApplication({
        ...from,
        privateTransfer: { ...privateTransfer, storageTables: ['assets'] },
      }),
    ).rejects.toThrow('private-transfer-denied');
    const db = await getDatabase({ type: 'sqlite', url: source });
    await db.query('DELETE FROM _smrt_test_attachments');
    await db.close?.();
    await expect(exportApplication(from)).rejects.toThrow(
      'private-transfer-denied',
    );
    const change = await getDatabase({ type: 'sqlite', url: source });
    await change.query(
      "UPDATE assets SET source_uri = (SELECT source_uri FROM assets WHERE access_mode = 'public') WHERE access_mode = 'private'",
    );
    await change.close?.();
    await expect(
      exportApplication({ ...from, privateTransfer: undefined }),
    ).rejects.toThrow('private-transfer-required');
    await expect(exportApplication(from)).rejects.toThrow(
      /private asset storage locator/,
    );
    expect(existsSync(path)).toBe(false);
  });

  it('never exports a second tenant alongside the authorized private owner', async () => {
    const { source, from, path } = await privateFixture();
    const db = await getDatabase({ type: 'sqlite', url: source });
    await db.query(
      "INSERT INTO tenants (id,slug) VALUES ('other','another-family')",
    );
    await db.query("UPDATE reference_work_items SET tenant_id='other'");
    await db.close?.();
    await expect(exportApplication(from)).rejects.toThrow(
      'private-transfer-denied',
    );
    expect(existsSync(path)).toBe(false);
  });

  it('refuses another owner, tenant, actor, unauthorized IDs and damaged ciphertext before publication', async () => {
    const { from, to, path, target, privateTransfer } = await privateFixture();
    const access = privateTransfer.access;
    for (const change of [
      { ownerProfileId: 'foreign' },
      { tenantId: 'foreign' },
      { assetIds: [] },
    ]) {
      await expect(
        exportApplication({
          ...from,
          privateTransfer: {
            ...privateTransfer,
            access: { ...access, ...change },
          },
        }),
      ).rejects.toThrow('private-transfer-denied');
      expect(existsSync(path)).toBe(false);
    }
    await exportApplication(from);
    const openDatabase = async () => {
      throw new Error('unexpected database open');
    };
    for (const change of [
      { ownerProfileId: 'foreign' },
      { tenantId: 'foreign' },
      { actorUserId: 'foreign' },
      { assetIds: [] },
    ]) {
      await expect(
        importApplication({
          ...to,
          openDatabase,
          privateTransfer: {
            ...privateTransfer,
            access: { ...access, ...change },
          },
        }),
      ).rejects.toThrow(/authorized owner|private-transfer-denied/);
    }
    await expect(
      importApplication({
        ...to,
        openDatabase,
        runtime: runtime('self-hosted', 'postgres'),
      }),
    ).rejects.toThrow(/local SQLite/);
    const damaged = readFileSync(path);
    damaged[damaged.length - 1] ^= 1;
    writeFileSync(path, damaged);
    await expect(importApplication({ ...to, openDatabase })).rejects.toThrow(
      /snapshot/i,
    );
    expect(readdirSync(target.assetRoot)).toEqual([]);
    expect(readdirSync(target.stateRoot)).toEqual([]);
  });

  it('refuses an occupied private byte slot and leaves the earlier bytes intact', async () => {
    const { from, to, target, privateTransfer } = await privateFixture();
    await exportApplication(from);
    const db = await getDatabase({ type: 'sqlite', url: target.databasePath });
    await privateTransfer.driver.write(db, PRIVATE_URI, ASSET_BYTES);
    await db.close?.();
    await expect(importApplication(to)).rejects.toThrow(/not empty/);
    const check = await getDatabase({
      type: 'sqlite',
      url: target.databasePath,
    });
    expect(
      Buffer.from(
        (await privateTransfer.driver.read(check, PRIVATE_URI)) ?? [],
      ),
    ).toEqual(ASSET_BYTES);
    expect((await check.query('SELECT id FROM profiles')).rows).toEqual([]);
    await check.close?.();
    expect(readdirSync(target.assetRoot)).toEqual([]);
  });

  it('preserves a relative locator through logical export, import, and a move', async () => {
    const fixture = fixtureContext();
    const databasePath = await seedSource(fixture);
    const context = portabilityContext(
      fixture,
      databasePath,
      fixture.sourceAssetRoot,
      fixture.stateRoot,
    );
    const source = await getDatabase({ type: 'sqlite', url: databasePath });
    await source.query(
      'UPDATE assets SET source_uri = ? WHERE id = ?',
      'asset-local:../reference.json',
      ASSET_ID,
    );
    await expect(
      exportApplication({ ...context, path: fixture.bundlePath }),
    ).rejects.toThrow(/unsupported-asset-source/);
    const outsidePath = join(fixture.directory, 'outside.json');
    writeFileSync(outsidePath, 'outside bytes', { mode: 0o600 });
    linkSync(outsidePath, join(fixture.sourceAssetRoot, 'linked.json'));
    await source.query(
      'UPDATE assets SET source_uri = ? WHERE id = ?',
      'asset-local:linked.json',
      ASSET_ID,
    );
    await expect(
      exportApplication({ ...context, path: fixture.bundlePath }),
    ).rejects.toThrow(/asset-not-regular/);
    await source.query(
      'UPDATE assets SET source_uri = ? WHERE id = ?',
      'asset-local:reference.json',
      ASSET_ID,
    );
    await source.close?.();
    await exportApplication({ ...context, path: fixture.bundlePath });
    expect(readBundle(fixture).assets.entries[0].locator).toBe('relative');

    const target = await emptyTarget(fixture);
    await importApplication({ ...target.context, path: fixture.bundlePath });
    const movedRoot = join(fixture.directory, 'moved');
    renameSync(dirname(target.databasePath), movedRoot);
    const restored = await getDatabase({
      type: 'sqlite',
      url: join(movedRoot, 'app.sqlite'),
    });
    const asset = (await restored.query('SELECT source_uri FROM assets'))
      .rows[0];
    await restored.close?.();
    const assetKey = `portable/${hash(ASSET_ID)}`;
    expect(asset.source_uri).toBe(`asset-local:${assetKey}`);
    expect(readFileSync(join(movedRoot, 'assets', assetKey))).toEqual(
      ASSET_BYTES,
    );
  });

  it('rejects source and bundle symlinks before following them', async () => {
    const fixture = fixtureContext();
    const realBlob = join(fixture.sourceAssetRoot, 'real.json');
    const linkedBlob = join(fixture.sourceAssetRoot, 'linked.json');
    writeFileSync(realBlob, ASSET_BYTES, { mode: 0o600 });
    symlinkSync(realBlob, linkedBlob);
    const databasePath = await seedSource(fixture, linkedBlob);
    await expect(
      exportApplication({
        ...portabilityContext(
          fixture,
          databasePath,
          fixture.sourceAssetRoot,
          fixture.stateRoot,
        ),
        path: fixture.bundlePath,
      }),
    ).rejects.toThrow(/asset-not-regular/);

    rmSync(linkedBlob);
    const db = await getDatabase({ type: 'sqlite', url: databasePath });
    await db.query(
      'UPDATE assets SET source_uri = ? WHERE id = ?',
      pathToFileURL(realBlob).href,
      ASSET_ID,
    );
    await db.close?.();
    await exportApplication({
      ...portabilityContext(
        fixture,
        databasePath,
        fixture.sourceAssetRoot,
        fixture.stateRoot,
      ),
      path: fixture.bundlePath,
    });
    const linkedBundle = join(fixture.directory, 'linked-bundle.json');
    symlinkSync(fixture.bundlePath, linkedBundle);
    const target = await emptyTarget(fixture);
    await expect(
      importApplication({ ...target.context, path: linkedBundle }),
    ).rejects.toThrow(/unsafe-bundle-file/);
  });

  it('fails closed when a source ancestor is replaced after the file is opened', async () => {
    const fixture = fixtureContext();
    const blobPath = join(fixture.sourceAssetRoot, 'reference.json');
    writeFileSync(blobPath, ASSET_BYTES, { mode: 0o600 });
    const movedRoot = join(fixture.sourceDataRoot, 'assets-opened');
    const outsideRoot = join(fixture.directory, 'outside-assets');
    makePrivateDirectory(outsideRoot);
    writeFileSync(join(outsideRoot, 'reference.json'), Buffer.from('outside'), {
      mode: 0o600,
    });
    const tables = [
      {
        name: 'assets',
        columns: ['id', 'source_uri'],
        rows: [{ id: ASSET_ID, source_uri: pathToFileURL(blobPath).href }],
      },
    ];
    expect(() =>
      collectFilesystemAssets({
        tables,
        sourceRoot: fixture.sourceRoot,
        assetRoot: fixture.sourceAssetRoot,
        onSourceOpened() {
          renameSync(fixture.sourceAssetRoot, movedRoot);
          symlinkSync(outsideRoot, fixture.sourceAssetRoot);
        },
      }),
    ).toThrow(/asset-changed-during-read/);
  });

  it('bounds descriptor reads when an opened asset or bundle grows', async () => {
    const fixture = fixtureContext();
    const blobPath = join(fixture.sourceAssetRoot, 'reference.json');
    writeFileSync(blobPath, ASSET_BYTES, { mode: 0o600 });
    const tables = [
      {
        name: 'assets',
        columns: ['id', 'source_uri'],
        rows: [{ id: ASSET_ID, source_uri: pathToFileURL(blobPath).href }],
      },
    ];
    expect(() =>
      collectFilesystemAssets({
        tables,
        sourceRoot: fixture.sourceRoot,
        assetRoot: fixture.sourceAssetRoot,
        onSourceOpened() {
          appendFileSync(blobPath, 'growth');
        },
      }),
    ).toThrow(/asset-changed-during-read/);

    makePrivateDirectory(dirname(fixture.bundlePath));
    writeFileSync(fixture.bundlePath, '{"schemaVersion":2}\n', { mode: 0o600 });
    expect(() =>
      readSensitiveBundle(fixture.bundlePath, {
        onOpened() {
          appendFileSync(fixture.bundlePath, 'growth');
        },
      }),
    ).toThrow(/bundle-changed-during-read/);
  });

  it('sanitizes filesystem race and missing-path failures', async () => {
    const fixture = fixtureContext();
    let missingBundleError: unknown;
    try {
      readSensitiveBundle(join(fixture.directory, 'missing-bundle.json'));
    } catch (error) {
      missingBundleError = error;
    }
    expect((missingBundleError as NodeJS.ErrnoException).code).toBe(
      'unsafe-bundle-file',
    );
    expect(String(missingBundleError)).not.toMatch(/ENOENT|lstat|realpath/);

    makePrivateDirectory(dirname(fixture.bundlePath));
    writeFileSync(fixture.bundlePath, '{"schemaVersion":2}\n', { mode: 0o600 });
    let replacementError: unknown;
    try {
      readSensitiveBundle(fixture.bundlePath, {
        onOpened() {
          rmSync(fixture.bundlePath);
        },
      });
    } catch (error) {
      replacementError = error;
    }
    expect((replacementError as NodeJS.ErrnoException).code).toBe(
      'bundle-changed-during-read',
    );
    expect(String(replacementError)).not.toMatch(/ENOENT|stat|realpath/);

    const tables = [
      {
        name: 'assets',
        columns: ['id', 'source_uri'],
        rows: [
          {
            id: ASSET_ID,
            source_uri: `smrt-bundle://asset/${ASSET_ID}`,
          },
        ],
      },
    ];
    const bytes = Buffer.from('asset');
    expect(() =>
      verifyFilesystemAssets({
        assetBundle: {
          schemaVersion: 1,
          adapter: 'filesystem',
          entries: [
            {
              key: ASSET_ID,
              byteLength: bytes.byteLength,
              contentDigest: `sha256:${hash(bytes)}`,
              payloadPath: 'payloads/asset',
            },
          ],
          payloads: [
            {
              path: 'payloads/asset',
              encoding: 'base64',
              data: bytes.toString('base64'),
            },
          ],
        },
        tables,
        sourceRoot: fixture.sourceRoot,
        assetRoot: join(fixture.directory, 'missing-parent', 'assets'),
      }),
    ).toThrow(/unsafe-asset-root/);
  });

  it('never follows a destination symlink inserted at the publication boundary', async () => {
    const fixture = fixtureContext();
    await exportFixture(fixture);
    const target = await emptyTarget(fixture);
    const outsideRoot = join(fixture.directory, 'outside-destination');
    makePrivateDirectory(outsideRoot);
    const sentinel = join(outsideRoot, 'sentinel');
    writeFileSync(sentinel, 'unchanged', { mode: 0o600 });
    const serialized = readFileSync(fixture.bundlePath, 'utf8');
    const bundle = JSON.parse(serialized);
    const verified = verifyFilesystemAssets({
      assetBundle: bundle.assets,
      tables: bundle.tables,
      sourceRoot: fixture.sourceRoot,
      assetRoot: target.assetRoot,
    });
    const staged = stageFilesystemAssets({
      verified,
      stateRoot: target.stateRoot,
      appId: APP_ID,
      bundleDigest: bundleContentDigest(serialized),
    });
    let publicationError: unknown;
    try {
      publishFilesystemAssets(staged, {
        beforeRename() {
          symlinkSync(outsideRoot, target.assetRoot);
        },
      });
    } catch (error) {
      publicationError = error;
    }
    expect(readFileSync(sentinel, 'utf8')).toBe('unchanged');
    expect(existsSync(join(outsideRoot, 'portable'))).toBe(false);
    if (!publicationError) {
      expect(lstatSync(target.assetRoot).isSymbolicLink()).toBe(false);
    }
    rollbackFilesystemAssets(staged);
  });

  it('rejects non-empty and unsafe destinations without publishing an asset', async () => {
    const fixture = fixtureContext();
    await exportFixture(fixture);
    const wrongApplication = await emptyTarget(fixture, 'wrong-application');
    await expect(
      importApplication({
        ...wrongApplication.context,
        appId: 'different-application',
        path: fixture.bundlePath,
      }),
    ).rejects.toThrow(/different application/);
    expect(readdirSync(wrongApplication.assetRoot)).toEqual([]);

    const target = await emptyTarget(fixture, 'non-empty');
    const db = await getDatabase({ type: 'sqlite', url: target.databasePath });
    await db.query(
      'INSERT INTO profiles (id, name) VALUES (?, ?)',
      'existing',
      'Existing',
    );
    await db.close?.();
    await expect(
      importApplication({ ...target.context, path: fixture.bundlePath }),
    ).rejects.toThrow(/not empty/);
    expect(readdirSync(target.assetRoot)).toEqual([]);

    const unsafe = await emptyTarget(fixture, 'unsafe');
    rmSync(unsafe.assetRoot, { recursive: true });
    symlinkSync(fixture.sourceAssetRoot, unsafe.assetRoot);
    await expect(
      importApplication({ ...unsafe.context, path: fixture.bundlePath }),
    ).rejects.toThrow(/unsafe-asset-root/);
  });

  it('rolls back interruptions before and after publication and remains retryable', async () => {
    const fixture = fixtureContext();
    await exportFixture(fixture);
    for (const phase of ['assets-staged', 'assets-published']) {
      const target = await emptyTarget(fixture, `interrupt-${phase}`);
      await expect(
        importApplication({
          ...target.context,
          path: fixture.bundlePath,
          onImportPhase(current: string) {
            if (current === phase) throw new Error(`interrupted-${phase}`);
          },
        }),
      ).rejects.toThrow(`interrupted-${phase}`);
      expect(readdirSync(target.assetRoot)).toEqual([]);
      expect(readdirSync(target.stateRoot)).toEqual([]);
      await expect(
        importApplication({ ...target.context, path: fixture.bundlePath }),
      ).resolves.toMatchObject({ assetCount: 1 });
    }
  });

  it('verifies published bytes before commit and rolls back tampering for retry', async () => {
    const fixture = fixtureContext();
    await exportFixture(fixture);
    const target = await emptyTarget(fixture, 'precommit-tamper');
    await expect(
      importApplication({
        ...target.context,
        path: fixture.bundlePath,
        onImportPhase(current: string) {
          if (current === 'database-staged') {
            writeFileSync(
              join(target.assetRoot, 'portable', hash(ASSET_ID)),
              'tampered-after-publication',
              { mode: 0o600 },
            );
          }
        },
      }),
    ).rejects.toThrow(/published-asset-digest-mismatch/);
    expect(readdirSync(target.assetRoot)).toEqual([]);
    const db = await getDatabase({ type: 'sqlite', url: target.databasePath });
    expect(
      Number(
        (await db.query('SELECT COUNT(*) AS count FROM profiles')).rows[0]
          .count,
      ),
    ).toBe(0);
    await db.close?.();
    await expect(
      importApplication({ ...target.context, path: fixture.bundlePath }),
    ).resolves.toMatchObject({ assetCount: 1 });
  });

  it('detaches an untrusted published-tree replacement without following it', async () => {
    const fixture = fixtureContext();
    await exportFixture(fixture);
    const target = await emptyTarget(fixture, 'precommit-tree-replacement');
    const outsideRoot = join(fixture.directory, 'outside-published-tree');
    makePrivateDirectory(outsideRoot);
    const sentinel = join(outsideRoot, 'sentinel');
    writeFileSync(sentinel, 'unchanged', { mode: 0o600 });
    await expect(
      importApplication({
        ...target.context,
        path: fixture.bundlePath,
        onImportPhase(current: string) {
          if (current === 'database-staged') {
            rmSync(target.assetRoot, { recursive: true });
            symlinkSync(outsideRoot, target.assetRoot);
          }
        },
      }),
    ).rejects.toThrow(/unsafe-published-asset/);
    expect(readFileSync(sentinel, 'utf8')).toBe('unchanged');
    expect(lstatSync(target.assetRoot).isDirectory()).toBe(true);
    expect(readdirSync(target.assetRoot)).toEqual([]);
    const quarantines = readdirSync(dirname(target.assetRoot)).filter((entry) =>
      entry.includes('.rollback-'),
    );
    expect(quarantines).toHaveLength(1);
    expect(
      lstatSync(
        join(dirname(target.assetRoot), quarantines[0]),
      ).isSymbolicLink(),
    ).toBe(true);
    const db = await getDatabase({ type: 'sqlite', url: target.databasePath });
    expect(
      Number(
        (await db.query('SELECT COUNT(*) AS count FROM profiles')).rows[0]
          .count,
      ),
    ).toBe(0);
    await db.close?.();
    await expect(
      importApplication({ ...target.context, path: fixture.bundlePath }),
    ).resolves.toMatchObject({ assetCount: 1 });
    expect(readFileSync(sentinel, 'utf8')).toBe('unchanged');
  });

  it('recovers an interrupted partial publication journal before retrying', async () => {
    const fixture = fixtureContext();
    await exportFixture(fixture);
    const target = await emptyTarget(fixture);
    const serialized = readFileSync(fixture.bundlePath, 'utf8');
    const bundle = JSON.parse(serialized);
    const verified = verifyFilesystemAssets({
      assetBundle: bundle.assets,
      tables: bundle.tables,
      sourceRoot: fixture.sourceRoot,
      assetRoot: target.assetRoot,
    });
    const staged = stageFilesystemAssets({
      verified,
      stateRoot: target.stateRoot,
      appId: APP_ID,
      bundleDigest: bundleContentDigest(serialized),
    });
    publishFilesystemAssets(staged);
    expect(readdirSync(target.assetRoot)).toEqual(['portable']);

    await expect(
      importApplication({ ...target.context, path: fixture.bundlePath }),
    ).resolves.toMatchObject({ assetCount: 1 });
    expect(readdirSync(target.stateRoot)).toEqual([]);
  });

  it('makes the DB-only compatibility decision explicit', async () => {
    const fixture = fixtureContext();
    const target = await emptyTarget(fixture);
    const legacy = join(fixture.directory, 'legacy.json');
    writeBundle(legacy, { schemaVersion: 1, application: APP_ID, tables: [] });
    await expect(
      importApplication({ ...target.context, path: legacy }),
    ).rejects.toThrow(
      /Database-only logical export bundles are not importable/,
    );
  });
});

const postgresUrl = process.env.SMRT_TEST_POSTGRES_URL;
describe.skipIf(!postgresUrl)(
  'asset-aware SQLite to PostgreSQL portability',
  () => {
    // The M5 reference gate identifies the absolute case by its test title.
    it.each([
      [
        'imports the same record, authorization links, association, and verified blob',
        false,
      ],
      [
        'imports a verified relative asset and preserves the owner relationship',
        true,
      ],
    ] as const)('%s', async (_title, relative) => {
      const fixture = fixtureContext();
      await exportFixture(
        fixture,
        relative ? 'asset-local:reference.json' : undefined,
      );
      const assetRoot = join(fixture.directory, 'postgres-assets');
      const stateRoot = join(fixture.directory, 'postgres-state');
      makePrivateDirectory(assetRoot);
      makePrivateDirectory(stateRoot);
      const db = await getDatabase({
        type: 'postgres',
        url: postgresUrl as string,
      });
      for (const table of [...tableDefinitions].reverse()) {
        await db.query(`DROP TABLE IF EXISTS "${table.tableName}" CASCADE`);
      }
      for (const statement of createStatements) await db.query(statement);
      await db.close?.();
      const context = portabilityContext(
        fixture,
        postgresUrl as string,
        assetRoot,
        stateRoot,
        'self-hosted',
        'postgres',
      );
      try {
        await importApplication({ ...context, path: fixture.bundlePath });
        const verification = await getDatabase({
          type: 'postgres',
          url: postgresUrl as string,
        });
        expect(
          (await verification.query('SELECT role FROM tenant_memberships'))
            .rows,
        ).toEqual([{ role: 'owner' }]);
        const asset = (
          await verification.query('SELECT source_uri FROM assets')
        ).rows[0];
        await verification.close?.();
        const assetKey = `portable/${hash(ASSET_ID)}`;
        const path = join(assetRoot, assetKey);
        expect(asset.source_uri).toBe(
          relative ? `asset-local:${assetKey}` : pathToFileURL(path).href,
        );
        expect(readFileSync(path)).toEqual(ASSET_BYTES);
      } finally {
        const cleanup = await getDatabase({
          type: 'postgres',
          url: postgresUrl as string,
        });
        for (const table of [...tableDefinitions].reverse()) {
          await cleanup.query(
            `DROP TABLE IF EXISTS "${table.tableName}" CASCADE`,
          );
        }
        await cleanup.close?.();
      }
    });
  },
);
