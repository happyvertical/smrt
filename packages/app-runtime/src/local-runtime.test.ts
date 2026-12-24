import { execFile, spawn } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { once } from 'node:events';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  rmdir,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { homedir, platform, tmpdir, userInfo } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import {
  JobHandle,
  registerJobHandler,
  SmrtJobCollection,
} from '@happyvertical/smrt-jobs';
import { Person, ProfileTypeCollection } from '@happyvertical/smrt-profiles';
import { withSystemContext, withTenant } from '@happyvertical/smrt-tenancy';
import {
  MembershipCollection,
  MembershipStatus,
  PasswordCredentialService,
  RoleCollection,
  SessionCollection,
  TenantCollection,
  UserCollection,
  UserStatus,
} from '@happyvertical/smrt-users';
import * as sql from '@happyvertical/sql';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as localRuntimeApi from './index.js';
import {
  encodeApplicationId,
  initializeLocalApplicationRuntime,
  LocalRuntimeError,
  MIGRATION_FAILED_MESSAGE,
  prepareApplicationStateRoot,
  prepareLocalDatabaseStorage,
  resolveLocalRuntimePaths,
  validateApplicationId,
  validateLocalDatabaseStorage,
} from './index.js';
import { deriveLocalInstallationIdentity } from './local-installation-identity.js';

// Concurrent test processes must never clean up each other's synthetic UID root.
const outsideUid = 4_000_000 + process.pid;
const temporaryRoots: string[] = [];
const initializationLockPaths = new Set<string>();
const execFileAsync = promisify(execFile);

const filesystemInterleave = vi.hoisted(() => ({
  beforeLink: undefined as undefined | (() => Promise<void>),
  afterReaddir: undefined as
    | undefined
    | ((
        path: Parameters<typeof import('node:fs/promises').readdir>[0],
      ) => Promise<void>),
  beforeUnlink: undefined as
    | undefined
    | ((
        path: Parameters<typeof import('node:fs/promises').unlink>[0],
      ) => Promise<void>),
  lstatOwner: undefined as undefined | ((path: string) => number | undefined),
  lstatSymlink: undefined as undefined | ((path: string) => boolean),
  uidMap: undefined as undefined | string,
}));

const initializationLockWorkerInterleave = vi.hoisted(() => ({
  releaseFailure: undefined as Error | undefined,
  lockPaths: [] as string[],
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    link: async (existingPath: string, newPath: string) => {
      if (newPath.endsWith('/application.secret')) {
        await filesystemInterleave.beforeLink?.();
      }
      return actual.link(existingPath, newPath);
    },
    readdir: async (...args: unknown[]) => {
      const entries = await Reflect.apply(actual.readdir, actual, args);
      await filesystemInterleave.afterReaddir?.(
        args[0] as Parameters<typeof actual.readdir>[0],
      );
      return entries;
    },
    unlink: async (path: Parameters<typeof actual.unlink>[0]) => {
      await filesystemInterleave.beforeUnlink?.(path);
      return actual.unlink(path);
    },
    readFile: async (...args: unknown[]) => {
      if (
        args[0] === '/proc/self/uid_map' &&
        filesystemInterleave.uidMap !== undefined
      ) {
        return filesystemInterleave.uidMap;
      }
      return Reflect.apply(actual.readFile, actual, args);
    },
    lstat: async (...args: unknown[]) => {
      const details = await Reflect.apply(actual.lstat, actual, args);
      const uid = filesystemInterleave.lstatOwner?.(String(args[0]));
      const symlink = filesystemInterleave.lstatSymlink?.(String(args[0]));
      if (uid === undefined && !symlink) return details;
      return Object.assign(Object.create(Object.getPrototypeOf(details)), {
        ...details,
        ...(uid === undefined ? {} : { uid }),
        // S_IFLNK in place of the file-type bits.
        ...(symlink ? { mode: (details.mode & 0o7777) | 0o120000 } : {}),
      });
    },
  };
});

vi.mock('node:worker_threads', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:worker_threads')>();
  return {
    ...actual,
    Worker: class extends actual.Worker {
      constructor(...args: ConstructorParameters<typeof actual.Worker>) {
        super(...args);
        const path = (args[1]?.workerData as { path?: unknown } | undefined)
          ?.path;
        if (typeof path === 'string') {
          initializationLockWorkerInterleave.lockPaths.push(path);
        }
      }
      override postMessage(value: unknown): void {
        const releaseFailure =
          initializationLockWorkerInterleave.releaseFailure;
        if (
          releaseFailure &&
          typeof value === 'object' &&
          value !== null &&
          'type' in value &&
          value.type === 'release'
        ) {
          initializationLockWorkerInterleave.releaseFailure = undefined;
          queueMicrotask(() => {
            this.emit('error', releaseFailure);
            this.emit('exit', 1);
          });
          return;
        }
        super.postMessage(value);
      }
    },
  };
});

afterEach(async () => {
  filesystemInterleave.beforeLink = undefined;
  filesystemInterleave.afterReaddir = undefined;
  filesystemInterleave.beforeUnlink = undefined;
  filesystemInterleave.lstatOwner = undefined;
  filesystemInterleave.lstatSymlink = undefined;
  filesystemInterleave.uidMap = undefined;
  initializationLockWorkerInterleave.releaseFailure = undefined;
  vi.restoreAllMocks();
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
  for (const lockPath of initializationLockPaths) {
    await rm(lockPath, { force: true });
    await rm(`${lockPath}-journal`, { force: true });
    await rm(`${lockPath}-shm`, { force: true });
    await rm(`${lockPath}-wal`, { force: true });
    try {
      await rmdir(dirname(lockPath));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  initializationLockPaths.clear();
});

const mockedTempRoot = platform() === 'win32' ? null : await realpath('/tmp');
const isolatedHome =
  (
    await Promise.all([homedir(), tmpdir()].map((parent) => realpath(parent)))
  ).find(
    (parent) =>
      !mockedTempRoot || !`${parent}/`.startsWith(`${mockedTempRoot}/`),
  ) ?? userInfo().homedir;

async function localDirectories(label: string, parent = tmpdir()) {
  const temporaryRoot = await mkdtemp(join(parent, `smrt-local-${label}-`));
  const root = await realpath(temporaryRoot);
  temporaryRoots.push(root);
  const sourceRoot = join(root, 'source');
  const dataDirectory = join(root, 'data');
  await mkdir(sourceRoot);
  await initializationLockPath(dataDirectory);
  return { root, sourceRoot, dataDirectory };
}

async function seedTenant(
  db: Parameters<typeof TenantCollection.create>[0]['db'],
  values: { name: string; slug: string; parentTenantId?: string },
) {
  const tenants = await TenantCollection.create({ db });
  const tenant = await tenants.create(values);
  await tenant.save();
  return tenant.id as string;
}

async function initializationLockPath(dataDirectory: string): Promise<string> {
  const currentUid = process.getuid?.();
  if (currentUid === undefined) throw new Error('Tests require a numeric uid.');
  const lockRoot = join(await realpath('/tmp'), `.smrt-${currentUid}`);
  const lockIdentity =
    platform() === 'darwin' || platform() === 'win32'
      ? dataDirectory.toLowerCase()
      : dataDirectory;
  const lockKey = createHash('sha256')
    .update(lockIdentity)
    .digest('hex')
    .slice(0, 32);
  const lockPath = join(lockRoot, lockKey, 'initialization.sqlite');
  initializationLockPaths.add(lockPath);
  return lockPath;
}

function besideDataLockPath(dataDirectory: string): string {
  const lockIdentity =
    platform() === 'darwin' || platform() === 'win32'
      ? dataDirectory.toLowerCase()
      : dataDirectory;
  const lockKey = createHash('sha256')
    .update(lockIdentity)
    .digest('hex')
    .slice(0, 32);
  return join(
    dirname(dataDirectory),
    `.smrt-lease-${lockKey}`,
    'initialization.sqlite',
  );
}

async function holdInitializationDatabaseUntilKilled(
  lockPath: string,
): Promise<void> {
  await mkdir(join(lockPath, '..'), { recursive: true, mode: 0o700 });
  await rm(lockPath, { force: true });
  await writeFile(lockPath, '', { mode: 0o600 });
  const child = spawn(
    process.execPath,
    [
      '-e',
      "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1]);db.exec('BEGIN EXCLUSIVE');process.stdout.write('ready\\n');setInterval(()=>{},1000);",
      lockPath,
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  await once(child.stdout as NodeJS.ReadableStream, 'data');
  child.kill('SIGKILL');
  await once(child, 'exit');
}

async function countRows(
  db: {
    query: (sql: string, ...params: unknown[]) => Promise<{ rows: unknown[] }>;
  },
  table: string,
): Promise<number> {
  const result = await db.query(`SELECT COUNT(*) AS count FROM ${table}`);
  const value = (result.rows[0] as { count?: unknown } | undefined)?.count;
  return Number(value ?? 0);
}

function expectRuntimeError(error: unknown, code: string): void {
  expect(error).toBeInstanceOf(LocalRuntimeError);
  expect((error as LocalRuntimeError).code).toBe(code);
}

describe('local application runtime', () => {
  it('initializes user-owned storage with restrictive permissions and safe SQLite settings', async () => {
    const directories = await localDirectories('storage');
    const initialized = await initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
    });

    expect(initialized.bootstrap?.token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(initialized.diagnostics.runtime.profile).toBe('local');
    expect(initialized.diagnostics.bind).toEqual({
      host: '127.0.0.1',
      loopback: true,
    });
    expect(initialized.diagnostics.jobs).toEqual({
      topology: 'embedded',
      backgroundEnabled: false,
    });
    expect(initialized.diagnostics.paidCapabilitiesEnabled).toBe(false);
    expect(initialized.runtime.paths.root).toBe(directories.dataDirectory);

    expect((await stat(initialized.runtime.paths.root)).mode & 0o777).toBe(
      0o700,
    );
    expect((await stat(initialized.runtime.paths.assets)).mode & 0o777).toBe(
      0o700,
    );
    expect(
      (await stat(initialized.runtime.paths.applicationSecret)).mode & 0o777,
    ).toBe(0o600);
    expect((await stat(initialized.runtime.paths.database)).mode & 0o777).toBe(
      0o600,
    );

    const journal = await initialized.runtime.db.query('PRAGMA journal_mode');
    const synchronous =
      await initialized.runtime.db.query('PRAGMA synchronous');
    const foreignKeys = await initialized.runtime.db.query(
      'PRAGMA foreign_keys',
    );
    const busyTimeout = await initialized.runtime.db.query(
      'PRAGMA busy_timeout',
    );
    expect(
      String(Object.values(journal.rows[0] as object)[0]).toLowerCase(),
    ).toBe('wal');
    expect(Number(Object.values(synchronous.rows[0] as object)[0])).toBe(2);
    expect(Number(Object.values(foreignKeys.rows[0] as object)[0])).toBe(1);
    expect(Number(Object.values(busyTimeout.rows[0] as object)[0])).toBe(5000);
    const exactInteger = await initialized.runtime.db.query(
      "SELECT CAST('9007199254740993' AS INTEGER) AS value",
    );
    expect((exactInteger.rows[0] as { value: unknown }).value).toBe(
      9007199254740993n,
    );
  });

  it('validates existing app-bound local storage without creating or repairing it', async () => {
    const directories = await localDirectories('operator-validation');
    const initialized = await initializeLocalApplicationRuntime({
      appId: 'operator-proof',
      ...directories,
    });
    await initialized.runtime.db.close?.();

    await expect(
      validateLocalDatabaseStorage({ appId: 'operator-proof', ...directories }),
    ).resolves.toMatchObject({
      root: directories.dataDirectory,
      database: join(directories.dataDirectory, 'application.sqlite'),
    });

    await chmod(join(directories.dataDirectory, 'application.sqlite'), 0o644);
    await expect(
      validateLocalDatabaseStorage({ appId: 'operator-proof', ...directories }),
    ).rejects.toThrow(/mode-0600/);
    expect(
      (await stat(join(directories.dataDirectory, 'application.sqlite'))).mode &
        0o777,
    ).toBe(0o644);
  });

  it('claims one owner and creates normal identity, tenancy, membership, and session records', async () => {
    const directories = await localDirectories('claim');
    const initialized = await initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
    });
    const token = initialized.bootstrap?.token;
    expect(token).toBeTruthy();

    const claim = await initialized.runtime.claimOwner({
      token: token as string,
      name: 'Will Griffin',
      email: 'will@example.com',
      tenantName: 'Will Workspace',
      userAgent: 'test-browser',
      ipAddress: '127.0.0.1',
    });

    const identity = deriveLocalInstallationIdentity(
      await readFile(initialized.runtime.paths.applicationSecret, 'utf8'),
    );
    expect(claim).toMatchObject({
      userId: identity.ownerId,
      tenantId: identity.tenantId,
      profileId: identity.profileId,
      membershipId: identity.membershipId,
    });
    expect(claim.sessionId).toMatch(/^[0-9a-f-]{36}$/);

    const profile = await initialized.runtime.db.query(
      'SELECT _meta_type, tenant_id, name, email FROM profiles WHERE id = ?',
      claim.profileId,
    );
    expect(profile.rows[0]).toMatchObject({
      _meta_type: '@happyvertical/smrt-profiles:Person',
      tenant_id: claim.tenantId,
      name: 'Will Griffin',
      email: 'will@example.com',
    });
    const membership = await initialized.runtime.db.query(
      `SELECT memberships.user_id, memberships.tenant_id, roles.slug
       FROM memberships
       JOIN roles ON roles.id = memberships.role_id
       WHERE memberships.id = ?`,
      claim.membershipId,
    );
    expect(membership.rows[0]).toMatchObject({
      user_id: claim.userId,
      tenant_id: claim.tenantId,
      slug: 'owner',
    });
    // The owner holds concrete catalog grants, so generated write routes
    // (which require `<collection>.<action>`, #2977) accept its session.
    const ownerGrants = await initialized.runtime.db.query(
      `SELECT COUNT(*) AS grants
       FROM role_permissions
       JOIN roles ON roles.id = role_permissions.role_id
       WHERE roles.slug = 'owner'`,
    );
    expect(Number(ownerGrants.rows[0]?.grants)).toBeGreaterThan(0);
    // `owner` maps `*`, so it holds every catalog permission — the full
    // default matrix, not a partial seed (#3323).
    expect(Number(ownerGrants.rows[0]?.grants)).toBe(
      await countRows(initialized.runtime.db, 'permissions'),
    );

    const restored = await initialized.runtime.restoreSession(
      claim.sessionToken,
    );
    expect(restored?.user.id).toBe(claim.userId);
    expect(restored?.tenantId).toBe(claim.tenantId);
    expect(restored?.membership?.id).toBe(claim.membershipId);
    expect((await initialized.runtime.diagnostics()).bootstrap.status).toBe(
      'claimed',
    );
  });

  it.each([
    'default',
    'configured',
    'adopted',
  ])('authorizes only installation authority with %s owner tenant', async (mode) => {
    const initialized = await initializeLocalApplicationRuntime({
      appId: 'application-permission',
      ...(await localDirectories(`application-permission-${mode}`)),
      ...(mode === 'default'
        ? {}
        : {
            ownerTenant: {
              slug: 'workspace',
              adoptExisting: mode === 'adopted',
            },
          }),
    });
    const runtime = initialized.runtime;
    if (mode === 'adopted')
      await seedTenant(runtime.db, { name: 'Workspace', slug: 'workspace' });
    const owner = await runtime.claimOwner({
      token: initialized.bootstrap!.token,
      name: 'Owner',
      email: 'owner@example.com',
    });
    const permission = (await runtime.restoreSession(owner.sessionToken))!
      .permissions[0];
    expect(permission).toBeTruthy();
    expect(
      await runtime.hasApplicationPermission(owner.sessionId, permission),
    ).toBe(true);
    expect(
      await runtime.hasApplicationPermission(
        owner.sessionId,
        'unknown.application_permission',
      ),
    ).toBe(false);
    expect(await runtime.hasApplicationPermission('invalid', permission)).toBe(
      false,
    );
    const sessions = await SessionCollection.create({ db: runtime.db });
    const { session: allowedCeiling } = await sessions.createSession({
      userId: owner.userId,
      tenantId: owner.tenantId,
      data: { permissionCeiling: [permission, 'installation.owner'] },
    });
    expect(
      await runtime.hasApplicationPermission(allowedCeiling.id!, permission),
    ).toBe(true);
    // A ceiling without it is not a session of the installation's owner.
    const { session: withoutOwner } = await sessions.createSession({
      userId: owner.userId,
      tenantId: owner.tenantId,
      data: { permissionCeiling: [permission] },
    });
    expect(
      await runtime.hasApplicationPermission(withoutOwner.id!, permission),
    ).toBe(false);
    const { session: capped } = await sessions.createSession({
      userId: owner.userId,
      tenantId: owner.tenantId,
      data: { permissionCeiling: [] },
    });
    expect(await runtime.hasApplicationPermission(capped.id!, permission)).toBe(
      false,
    );
    const { session: malformed } = await sessions.createSession({
      userId: owner.userId,
      tenantId: owner.tenantId,
      data: { permissionCeiling: '*' },
    });
    expect(
      await runtime.hasApplicationPermission(malformed.id!, permission),
    ).toBe(false);
    const { session: expired } = await sessions.createSession({
      userId: owner.userId,
      tenantId: owner.tenantId,
      ttl: -1,
    });
    expect(
      await runtime.hasApplicationPermission(expired.id!, permission),
    ).toBe(false);

    const users = await UserCollection.create({ db: runtime.db });
    const memberships = await MembershipCollection.create({ db: runtime.db });
    const roles = await RoleCollection.create({ db: runtime.db });
    const otherTenant = await seedTenant(runtime.db, {
      name: 'Other',
      slug: 'other',
    });
    for (const roleSlug of ['owner', 'admin']) {
      const user = await users.create({
        email: `${roleSlug}-other@example.com`,
        status: UserStatus.ACTIVE,
      });
      const role = await roles.findSystemRoleBySlug(roleSlug);
      expect(role?.id).toBeTruthy();
      await memberships.create({
        userId: user.id!,
        tenantId: otherTenant,
        roleId: role!.id!,
        status: MembershipStatus.ACTIVE,
      });
      const { session } = await sessions.createSession({
        userId: user.id!,
        tenantId: otherTenant,
        data: { appScope: true, installationOwner: true },
      });
      expect(
        await runtime.hasApplicationPermission(session.id!, permission),
      ).toBe(false);
    }
    // A selected/ambient tenant is not installation identity. The exact owner
    // row supplies the authoritative tenant even when the session is tenantless.
    expect(
      await withTenant({ tenantId: otherTenant }, () =>
        runtime.hasApplicationPermission(owner.sessionId, permission),
      ),
    ).toBe(true);
    const { session: tenantless } = await sessions.createSession({
      userId: owner.userId,
    });
    expect(
      await runtime.hasApplicationPermission(tenantless.id!, permission),
    ).toBe(true);
    const membership = await memberships.get(owner.membershipId);
    membership!.status = MembershipStatus.INACTIVE;
    await membership!.save();
    expect(
      await runtime.hasApplicationPermission(owner.sessionId, permission),
    ).toBe(false);
    membership!.status = MembershipStatus.ACTIVE;
    const admin = await roles.findSystemRoleBySlug('admin');
    membership!.roleId = admin!.id!;
    await membership!.save();
    expect(
      await runtime.hasApplicationPermission(owner.sessionId, permission),
    ).toBe(false);
    await membership!.delete();
    const canonicalOwner = await roles.findSystemRoleBySlug('owner');
    await memberships.create({
      userId: owner.userId,
      tenantId: owner.tenantId,
      roleId: canonicalOwner!.id!,
      status: MembershipStatus.ACTIVE,
    });
    // The permission counts, not the row's id. A default installation still
    // knows its reserved tenant and a configured one its slug. Leaving the
    // tenant ended the old session.
    const { session: returned } = await sessions.createSession({
      userId: owner.userId,
      tenantId: owner.tenantId,
    });
    expect(
      await runtime.hasApplicationPermission(returned.id!, permission),
    ).toBe(true);
  });

  it('rolls back an invalid initial password and allows retry with the same bootstrap token', async () => {
    const initialized = await initializeLocalApplicationRuntime({
      appId: 'owner-password',
      ...(await localDirectories('owner-password')),
      passwordPolicy: { allowUnpepperedPasswords: true },
    });
    const input = {
      token: initialized.bootstrap?.token as string,
      name: 'Owner',
      email: 'owner@example.com',
    };
    await expect(
      initialized.runtime.claimOwner({ ...input, password: 'short' }),
    ).rejects.toThrow();
    for (const table of [
      'users',
      'profiles',
      'tenants',
      'memberships',
      'sessions',
      'users_password_credentials',
    ]) {
      expect(await countRows(initialized.runtime.db, table)).toBe(0);
    }
    expect((await initialized.runtime.diagnostics()).bootstrap.status).toBe(
      'available',
    );
    const claim = await initialized.runtime.claimOwner({
      ...input,
      password: 'a durable owner password',
    });
    const profile = await initialized.runtime.db.query(
      'SELECT tenant_id FROM profiles WHERE id = ?',
      claim.profileId,
    );
    expect(profile.rows[0]?.tenant_id).toBe(claim.tenantId);
    const passwords = await PasswordCredentialService.create({
      db: initialized.runtime.db,
      password: { allowUnpepperedPasswords: true },
    });
    const result = await passwords.signIn({
      identifier: input.email,
      password: 'a durable owner password',
      tenantId: 'unique-active-membership',
    });
    expect(result).toMatchObject({
      userId: claim.userId,
      tenantId: claim.tenantId,
    });
    expect(
      (await initialized.runtime.restoreSession(result.sessionToken))
        ?.authMethod,
    ).toBe('password');
  });

  it('leaves unrelated records at the reserved owner and Person UUIDs untouched', async () => {
    const initialized = await initializeLocalApplicationRuntime({
      appId: 'user-reserved-id',
      ...(await localDirectories('user-reserved-id')),
    });
    const identity = deriveLocalInstallationIdentity(
      await readFile(initialized.runtime.paths.applicationSecret, 'utf8'),
    );
    const { db } = initialized.runtime;
    const types = await ProfileTypeCollection.create({ db });
    const type = await withSystemContext(() =>
      types.getOrCreateGlobalBySlug('person', { name: 'Person' }),
    );
    const profile = new Person({
      db,
      id: identity.profileId,
      typeId: type.id as string,
      tenantId: null,
      name: 'Unrelated',
      email: 'unrelated@example.com',
    });
    await profile.initialize();
    await profile.save();
    const users = await UserCollection.create({ db });
    const occupied = await users.create({
      id: identity.ownerId,
      profileId: profile.id as string,
      email: 'unrelated@example.com',
      status: UserStatus.ACTIVE,
    });
    const input = {
      token: initialized.bootstrap?.token as string,
      name: 'Owner',
      email: 'owner@example.com',
    };
    await expect(initialized.runtime.claimOwner(input)).rejects.toMatchObject({
      code: 'owner_identity_conflict',
    });
    expect((await users.get(identity.ownerId))?.email).toBe(occupied.email);
    expect(await countRows(db, 'memberships')).toBe(0);
    expect(await countRows(db, 'sessions')).toBe(0);
    await occupied.delete();
    await expect(initialized.runtime.claimOwner(input)).rejects.toThrow();
    expect(
      (
        await db.query(
          'SELECT name FROM profiles WHERE id = ?',
          identity.profileId,
        )
      ).rows,
    ).toEqual([{ name: 'Unrelated' }]);
    expect(await countRows(db, 'users')).toBe(0);
    expect(await countRows(db, 'memberships')).toBe(0);
    await profile.delete();
    await expect(initialized.runtime.claimOwner(input)).resolves.toMatchObject({
      userId: identity.ownerId,
      tenantId: identity.tenantId,
    });
  });

  describe('owner tenant (#3032)', () => {
    it('fails closed instead of replacing an existing default tenant, and stays claimable', async () => {
      const directories = await localDirectories('tenant-conflict');
      const initialized = await initializeLocalApplicationRuntime({
        appId: 'lolaus',
        ...directories,
      });
      const db = initialized.runtime.db;
      const seededId = await seedTenant(db, {
        name: 'Seeded',
        slug: 'default',
      });
      const input = {
        token: initialized.bootstrap?.token as string,
        name: 'Owner',
        email: 'owner@example.com',
      };

      await expect(initialized.runtime.claimOwner(input)).rejects.toMatchObject(
        { code: 'owner_tenant_conflict' },
      );
      const tenants = await db.query('SELECT id, slug, name FROM tenants');
      expect(tenants.rows).toEqual([
        { id: seededId, slug: 'default', name: 'Seeded' },
      ]);
      expect(await countRows(db, 'users')).toBe(0);
      expect(await countRows(db, 'memberships')).toBe(0);
      expect((await initialized.runtime.diagnostics()).bootstrap.status).toBe(
        'available',
      );
      await initialized.runtime.db.close?.();

      const reopened = await initializeLocalApplicationRuntime({
        appId: 'lolaus',
        ...directories,
        ownerTenant: { slug: 'workspace', name: 'Workspace' },
      });
      const claim = await reopened.runtime.claimOwner(input);
      expect(claim.tenantId).not.toBe(seededId);
      const created = await reopened.runtime.db.query(
        'SELECT slug, name FROM tenants WHERE id = ?',
        claim.tenantId,
      );
      expect(created.rows[0]).toEqual({ slug: 'workspace', name: 'Workspace' });
      expect(await countRows(reopened.runtime.db, 'tenants')).toBe(2);
    });

    it('rejects a different tenant using the reserved UUID and permits retry', async () => {
      const initialized = await initializeLocalApplicationRuntime({
        appId: 'tenant-reserved-id',
        ...(await localDirectories('tenant-reserved-id')),
      });
      const identity = deriveLocalInstallationIdentity(
        await readFile(initialized.runtime.paths.applicationSecret, 'utf8'),
      );
      const { db } = initialized.runtime;
      const tenants = await TenantCollection.create({ db });
      const occupied = await tenants.create({
        id: identity.tenantId,
        slug: 'unrelated',
        name: 'Unrelated',
      });
      const input = {
        token: initialized.bootstrap?.token as string,
        name: 'Owner',
        email: 'owner@example.com',
      };
      await expect(initialized.runtime.claimOwner(input)).rejects.toMatchObject(
        {
          code: 'owner_tenant_conflict',
        },
      );
      expect(await countRows(db, 'memberships')).toBe(0);
      expect((await tenants.get(identity.tenantId))?.slug).toBe('unrelated');
      await occupied.delete();
      await expect(
        initialized.runtime.claimOwner(input),
      ).resolves.toMatchObject({
        tenantId: identity.tenantId,
        userId: identity.ownerId,
      });
    });

    it('adopts an application-seeded member-less tenant and keeps its id', async () => {
      const directories = await localDirectories('tenant-adopt');
      const initialized = await initializeLocalApplicationRuntime({
        appId: 'lolaus',
        ...directories,
        ownerTenant: { slug: 'shop', adoptExisting: true },
      });
      const db = initialized.runtime.db;
      const seededId = await seedTenant(db, { name: 'Shop', slug: 'shop' });

      const claim = await initialized.runtime.claimOwner({
        token: initialized.bootstrap?.token as string,
        name: 'Owner',
        email: 'owner@example.com',
        tenantName: 'Ignored For Adoption',
      });

      expect(claim.tenantId).toBe(seededId);
      const profile = await db.query(
        'SELECT tenant_id FROM profiles WHERE id = ?',
        claim.profileId,
      );
      expect(profile.rows[0]?.tenant_id).toBe(seededId);
      const tenants = await db.query('SELECT id, slug, name FROM tenants');
      expect(tenants.rows).toEqual([
        { id: seededId, slug: 'shop', name: 'Shop' },
      ]);
      const membership = await db.query(
        `SELECT memberships.tenant_id, memberships.status, roles.slug
         FROM memberships JOIN roles ON roles.id = memberships.role_id
         WHERE memberships.id = ?`,
        claim.membershipId,
      );
      expect(membership.rows[0]).toMatchObject({
        tenant_id: seededId,
        status: MembershipStatus.ACTIVE,
        slug: 'owner',
      });
      const restored = await initialized.runtime.restoreSession(
        claim.sessionToken,
      );
      expect(restored?.tenantId).toBe(seededId);
    });

    it('refuses to adopt a tenant that already has a membership', async () => {
      const directories = await localDirectories('tenant-adopt-members');
      const initialized = await initializeLocalApplicationRuntime({
        appId: 'lolaus',
        ...directories,
        ownerTenant: { adoptExisting: true },
      });
      const db = initialized.runtime.db;
      const seededId = await seedTenant(db, {
        name: 'Seeded',
        slug: 'default',
      });
      const roles = await RoleCollection.create({ db });
      await roles.seedSystemRoles();
      const viewer = await roles.findSystemRoleBySlug('viewer');
      const users = await UserCollection.create({ db });
      const member = await users.create({
        email: 'member@example.com',
        status: UserStatus.ACTIVE,
      });
      await member.save();
      const memberships = await MembershipCollection.create({ db });
      const invited = await memberships.create({
        userId: member.id as string,
        tenantId: seededId,
        roleId: viewer?.id as string,
        status: MembershipStatus.INVITED,
      });
      await invited.save();

      await expect(
        initialized.runtime.claimOwner({
          token: initialized.bootstrap?.token as string,
          name: 'Owner',
          email: 'owner@example.com',
        }),
      ).rejects.toMatchObject({ code: 'owner_tenant_conflict' });
      expect(await countRows(db, 'memberships')).toBe(1);
      expect(await countRows(db, 'users')).toBe(1);
    });

    it('refuses to adopt a child tenant that can inherit access', async () => {
      const directories = await localDirectories('tenant-adopt-child');
      const initialized = await initializeLocalApplicationRuntime({
        appId: 'lolaus',
        ...directories,
        ownerTenant: { slug: 'branch', adoptExisting: true },
      });
      const db = initialized.runtime.db;
      const parentId = await seedTenant(db, { name: 'Head', slug: 'head' });
      await seedTenant(db, {
        name: 'Branch',
        slug: 'branch',
        parentTenantId: parentId,
      });

      await expect(
        initialized.runtime.claimOwner({
          token: initialized.bootstrap?.token as string,
          name: 'Owner',
          email: 'owner@example.com',
        }),
      ).rejects.toMatchObject({ code: 'owner_tenant_conflict' });
      expect(await countRows(db, 'memberships')).toBe(0);
    });

    it('rejects an invalid owner tenant slug at initialization', async () => {
      const directories = await localDirectories('tenant-slug');
      await expect(
        initializeLocalApplicationRuntime({
          appId: 'lolaus',
          ...directories,
          ownerTenant: { slug: 'Not A Slug' },
        }),
      ).rejects.toMatchObject({ code: 'invalid_configuration' });
    });
  });

  it('keeps same-app bootstrap authority distinct across independent installs', async () => {
    async function install(label: string) {
      const directories = await localDirectories(label);
      const options = { appId: 'lolaus', ...directories };
      const first = await initializeLocalApplicationRuntime(options);
      const expected = deriveLocalInstallationIdentity(
        await readFile(first.runtime.paths.applicationSecret, 'utf8'),
      );
      await first.runtime.db.close?.();
      const restarted = await initializeLocalApplicationRuntime(options);
      const claim = await restarted.runtime.claimOwner({
        token: first.bootstrap?.token as string,
        name: 'Owner',
        email: 'owner@example.com',
      });
      expect(claim).toMatchObject({
        userId: expected.ownerId,
        tenantId: expected.tenantId,
        profileId: expected.profileId,
        membershipId: expected.membershipId,
      });
      const session = await restarted.runtime.restoreSession(
        claim.sessionToken,
      );
      expect(session?.tenantId).toBe(claim.tenantId);
      expect(session?.membership?.id).toBe(claim.membershipId);

      const tenants = await TenantCollection.create({
        db: restarted.runtime.db,
      });
      const tenant = await tenants.get(claim.tenantId);
      if (!tenant) throw new Error('Missing claimed tenant');
      const remoteDeviceId = crypto.randomUUID();
      await tenant.save({
        sync: { originDeviceId: remoteDeviceId, revision: 7 },
      });
      expect(tenant.syncMetadata?.originDeviceId).toBe(remoteDeviceId);

      tenant.name = 'Local edit';
      await tenant.save();
      const reloaded = await tenants.get(claim.tenantId);
      expect(reloaded?.syncMetadata).toMatchObject({
        originDeviceId: expected.deviceId,
        revision: 8,
      });
      return {
        claim,
        roleId: session?.membership?.roleId,
        deviceId: reloaded?.syncMetadata?.originDeviceId,
      };
    }

    const first = await install('install-one');
    const second = await install('install-two');
    for (const key of [
      'userId',
      'tenantId',
      'profileId',
      'membershipId',
    ] as const) {
      expect(first.claim[key]).toMatch(
        /^[0-9a-f-]{14}8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
      expect(second.claim[key]).not.toBe(first.claim[key]);
    }
    expect(first.roleId).toBeTruthy();
    expect(second.roleId).toBe(first.roleId);
    expect(second.deviceId).not.toBe(first.deviceId);
  });

  it('is restart-idempotent and never duplicates an active invitation or owner records', async () => {
    const directories = await localDirectories('restart');
    const first = await initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
    });
    const secondBeforeClaim = await initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
    });
    expect(first.bootstrap?.token).toBeTruthy();
    expect(secondBeforeClaim.bootstrap).toBeNull();

    const claim = await secondBeforeClaim.runtime.claimOwner({
      token: first.bootstrap?.token as string,
      name: 'Owner',
      email: 'owner@example.com',
    });
    const roleCount = await countRows(secondBeforeClaim.runtime.db, 'roles');
    const reopenedDb = await sql.getDatabase({
      type: 'sqlite',
      url: first.runtime.paths.database,
      secureFile: {
        driver: 'node:sqlite',
        custody: 'trusted-parent',
        root: first.runtime.paths.root,
      },
      clearCache: true,
    });
    expect(reopenedDb.url).toBe(first.runtime.paths.database);
    const restarted = await initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
    });
    expect(restarted.bootstrap).toBeNull();
    expect(await countRows(restarted.runtime.db, 'profiles')).toBe(1);
    expect(await countRows(restarted.runtime.db, 'users')).toBe(1);
    expect(await countRows(restarted.runtime.db, 'tenants')).toBe(1);
    expect(await countRows(restarted.runtime.db, 'memberships')).toBe(1);
    expect(await countRows(restarted.runtime.db, 'roles')).toBe(roleCount);
    expect(await countRows(restarted.runtime.db, 'sessions')).toBe(1);
    expect(
      (await restarted.runtime.restoreSession(claim.sessionToken))?.user.id,
    ).toBe(claim.userId);
  });

  it('never reissues a consumed bootstrap slot when the owner membership becomes inactive', async () => {
    const directories = await localDirectories('consumed-bootstrap');
    const initialized = await initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
    });
    const claim = await initialized.runtime.claimOwner({
      token: initialized.bootstrap?.token as string,
      name: 'Owner',
      email: 'owner@example.com',
    });
    await initialized.runtime.db.query(
      'UPDATE memberships SET status = ? WHERE id = ?',
      'inactive',
      claim.membershipId,
    );

    const restarted = await initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
    });
    expect(restarted.bootstrap).toBeNull();
    await expect(
      restarted.runtime.rotateBootstrapInvitation(),
    ).rejects.toMatchObject({ code: 'bootstrap_claimed' });
    expect(await countRows(restarted.runtime.db, 'users')).toBe(1);
  });

  it('serializes concurrent startup so at most one returned invitation is usable', async () => {
    const directories = await localDirectories('startup-race');
    const startups = await Promise.all([
      initializeLocalApplicationRuntime({
        appId: 'startup-race',
        ...directories,
      }),
      initializeLocalApplicationRuntime({
        appId: 'startup-race',
        ...directories,
      }),
    ]);
    const invitations = startups.flatMap((startup) =>
      startup.bootstrap ? [startup.bootstrap] : [],
    );
    expect(invitations).toHaveLength(1);
    await startups[0].runtime.claimOwner({
      token: invitations[0].token,
      name: 'Owner',
      email: 'owner@example.com',
    });
    expect(await countRows(startups[0].runtime.db, 'users')).toBe(1);
  });

  it('atomically publishes one complete secret under a forced concurrent first-start interleaving', async () => {
    const directories = await localDirectories('secret-race');
    let arrivals = 0;
    let releaseFirst: (() => void) | undefined;
    let enterFirst: (() => void) | undefined;
    const firstEntered = new Promise<void>((resolve) => {
      enterFirst = resolve;
    });
    const firstPaused = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    filesystemInterleave.beforeLink = async () => {
      arrivals += 1;
      if (arrivals === 1) {
        enterFirst?.();
        await firstPaused;
      }
    };

    const first = initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
    });
    await firstEntered;
    const second = initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(arrivals).toBe(1);
    releaseFirst?.();
    const startups = await Promise.all([first, second]);
    expect(arrivals).toBe(2);
    const invitations = startups.flatMap((startup) =>
      startup.bootstrap ? [startup.bootstrap] : [],
    );
    expect(invitations).toHaveLength(1);

    const secret = await readFile(
      startups[0].runtime.paths.applicationSecret,
      'utf8',
    );
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}\n$/);
    const stored = await startups[0].runtime.db.query(
      'SELECT token_hash FROM _smrt_local_owner_bootstrap WHERE slot = 1',
    );
    expect((stored.rows[0] as { token_hash: string }).token_hash).toBe(
      createHmac('sha256', secret.trim())
        .update(invitations[0].token)
        .digest('hex'),
    );
  });

  it('serializes concurrent owner claims so exactly one creates records', async () => {
    const directories = await localDirectories('concurrent');
    const initialized = await initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
    });
    const input = {
      token: initialized.bootstrap?.token as string,
      name: 'Owner',
      email: 'owner@example.com',
    };

    const claims = await Promise.allSettled([
      initialized.runtime.claimOwner(input),
      initialized.runtime.claimOwner(input),
    ]);
    expect(claims.filter((claim) => claim.status === 'fulfilled')).toHaveLength(
      1,
    );
    const rejected = claims.find(
      (claim): claim is PromiseRejectedResult => claim.status === 'rejected',
    );
    expectRuntimeError(rejected?.reason, 'bootstrap_claimed');
    expect(await countRows(initialized.runtime.db, 'profiles')).toBe(1);
    expect(await countRows(initialized.runtime.db, 'users')).toBe(1);
    expect(await countRows(initialized.runtime.db, 'tenants')).toBe(1);
    expect(await countRows(initialized.runtime.db, 'memberships')).toBe(1);
    expect(await countRows(initialized.runtime.db, 'sessions')).toBe(1);
  });

  it('rejects replayed, wrong, and expired tokens without consuming a valid claim early', async () => {
    const wrongDirectories = await localDirectories('wrong');
    const wrong = await initializeLocalApplicationRuntime({
      appId: 'wrong-token',
      ...wrongDirectories,
    });
    await expect(
      wrong.runtime.claimOwner({
        token: 'not-the-token',
        name: 'Owner',
        email: 'owner@example.com',
      }),
    ).rejects.toMatchObject({ code: 'bootstrap_invalid' });
    // A rejected token is read-only: it never seeds roles or the permission
    // catalog on the caller's behalf (#3323).
    expect(await countRows(wrong.runtime.db, 'roles')).toBe(0);
    expect(await countRows(wrong.runtime.db, 'permissions')).toBe(0);
    await wrong.runtime.claimOwner({
      token: wrong.bootstrap?.token as string,
      name: 'Owner',
      email: 'owner@example.com',
    });
    await expect(
      wrong.runtime.claimOwner({
        token: wrong.bootstrap?.token as string,
        name: 'Owner',
        email: 'owner@example.com',
      }),
    ).rejects.toMatchObject({ code: 'bootstrap_claimed' });

    const expiredDirectories = await localDirectories('expired');
    let current = new Date('2026-08-29T20:00:00.000Z');
    const expired = await initializeLocalApplicationRuntime({
      appId: 'expired-token',
      ...expiredDirectories,
      bootstrapTtlSeconds: 1,
      now: () => current,
    });
    current = new Date('2026-08-29T20:00:02.000Z');
    await expect(
      expired.runtime.claimOwner({
        token: expired.bootstrap?.token as string,
        name: 'Owner',
        email: 'owner@example.com',
      }),
    ).rejects.toMatchObject({ code: 'bootstrap_expired' });
    expect(await countRows(expired.runtime.db, 'users')).toBe(0);
    expect(await countRows(expired.runtime.db, 'roles')).toBe(0);
    expect(await countRows(expired.runtime.db, 'permissions')).toBe(0);
  });

  it.each([
    '0.0.0.0',
    'localhost',
  ])('refuses ambiguous or public bind host %s before touching the filesystem', async (bindHost) => {
    const directories = await localDirectories('public');
    await expect(
      initializeLocalApplicationRuntime({
        appId: 'lolaus',
        ...directories,
        bindHost,
      }),
    ).rejects.toMatchObject({ code: 'unsafe_public_exposure' });
    await expect(stat(directories.dataDirectory)).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it.each([
    0,
    -1,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.MIN_VALUE,
    0.0001,
    0.0009,
    1.5,
  ])('refuses invalid session TTL %s before filesystem mutation', async (sessionTtlSeconds) => {
    const directories = await localDirectories('session-ttl');
    await expect(
      initializeLocalApplicationRuntime({
        appId: 'lolaus',
        ...directories,
        sessionTtlSeconds,
      }),
    ).rejects.toMatchObject({ code: 'invalid_configuration' });
    await expect(stat(directories.dataDirectory)).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('accepts the one-second session TTL boundary without early expiry', async () => {
    const directories = await localDirectories('session-ttl-minimum');
    const initialized = await initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
      sessionTtlSeconds: 1,
    });
    const beforeClaim = Date.now();
    const claim = await initialized.runtime.claimOwner({
      token: initialized.bootstrap?.token as string,
      name: 'Owner',
      email: 'owner@example.com',
    });

    const stored = await initialized.runtime.db.query(
      'SELECT expires_at FROM sessions WHERE id = ?',
      claim.sessionId,
    );
    const expiresAt = new Date(
      (stored.rows[0] as { expires_at: string }).expires_at,
    ).getTime();
    expect(expiresAt).toBeGreaterThanOrEqual(beforeClaim + 1000);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 1000);
    await expect(
      initialized.runtime.restoreSession(claim.sessionToken),
    ).resolves.toMatchObject({
      user: { id: claim.userId },
    });
  });

  it('refuses symlinked secret material instead of following it', async () => {
    const directories = await localDirectories('secret-symlink');
    const initialized = await initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
    });
    const target = join(directories.root, 'outside-secret');
    const secretPath = initialized.runtime.paths.applicationSecret;
    await rm(secretPath);
    await writeFile(target, 'must-not-be-used\n');
    await symlink(target, secretPath);

    await expect(
      initializeLocalApplicationRuntime({
        appId: 'lolaus',
        ...directories,
      }),
    ).rejects.toThrow(/leaf|symbolic link|unsafe component/i);
    expect(await readFile(target, 'utf8')).toBe('must-not-be-used\n');
  });

  it('rejects an interrupted partial secret without replacing it', async () => {
    const directories = await localDirectories('partial-secret');
    const initialized = await initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
    });
    await writeFile(initialized.runtime.paths.applicationSecret, 'partial');

    await expect(
      initializeLocalApplicationRuntime({
        appId: 'lolaus',
        ...directories,
      }),
    ).rejects.toMatchObject({ code: 'invalid_configuration' });
    expect(
      await readFile(initialized.runtime.paths.applicationSecret, 'utf8'),
    ).toBe('partial');
  });

  it('rejects a complete-looking secret with unsafe permissions', async () => {
    const directories = await localDirectories('permissive-secret');
    const initialized = await initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
    });
    await chmod(initialized.runtime.paths.applicationSecret, 0o644);

    await expect(
      initializeLocalApplicationRuntime({
        appId: 'lolaus',
        ...directories,
      }),
    ).rejects.toMatchObject({ code: 'invalid_configuration' });
    expect(
      (await stat(initialized.runtime.paths.applicationSecret)).mode & 0o777,
    ).toBe(0o644);
  });

  it('recovers from an interrupted first-run temporary secret publication', async () => {
    const directories = await localDirectories('stale-secret-temp');
    // A first run that stopped after claiming the root but before the seed
    // existed: no bootstrap table yet, so this is still a fresh installation.
    await prepareLocalDatabaseStorage({ appId: 'lolaus', ...directories });
    const secrets = join(directories.dataDirectory, 'secrets');
    await mkdir(secrets, { mode: 0o700 });
    const staleTemp = join(secrets, '.application.secret.tmp-interrupted');
    await writeFile(staleTemp, 'partial', { mode: 0o600 });

    const initialized = await initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
    });
    expect(initialized.diagnostics).toMatchObject({
      runtime: { profile: 'local' },
    });
    expect(
      await readFile(initialized.runtime.paths.applicationSecret, 'utf8'),
    ).toMatch(/^[A-Za-z0-9_-]{43}\n$/);
    await expect(stat(staleTemp)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('does not treat a seed that appears while the first seed is published as new', async () => {
    const directories = await localDirectories('seed-race');
    // This location remembers a different installation, as after a deleted
    // data root that was never cleaned up.
    const stateRoot = prepareApplicationStateRoot({
      appId: 'lolaus',
      dataDirectory: directories.dataDirectory,
      sourceRoot: directories.sourceRoot,
    });
    await writeFile(
      join(stateRoot, 'installation.json'),
      `${JSON.stringify({
        schemaVersion: 1,
        installationId: '11111111-1111-8111-8111-111111111111',
        epoch: 1,
        activationId: 'a'.repeat(32),
        previousInstallationId: null,
        status: 'active',
      })}\n`,
      { mode: 0o600 },
    );
    // A sync tool that ignores the lock drops a foreign seed at publish time.
    filesystemInterleave.beforeLink = async () => {
      await writeFile(
        join(directories.dataDirectory, 'secrets', 'application.secret'),
        `${'B'.repeat(43)}\n`,
        { mode: 0o600, flag: 'wx' },
      );
    };

    await expect(
      initializeLocalApplicationRuntime({ appId: 'lolaus', ...directories }),
    ).rejects.toMatchObject({ code: 'installation_unverified' });
  });

  it('refuses a symlinked ancestor that redirects storage into the source tree', async () => {
    const directories = await localDirectories('ancestor-source');
    const redirect = join(directories.root, 'source-link');
    const redirectedData = join(redirect, 'local-data');
    await symlink(directories.sourceRoot, redirect);

    await expect(
      initializeLocalApplicationRuntime({
        appId: 'lolaus',
        sourceRoot: directories.sourceRoot,
        dataDirectory: redirectedData,
      }),
    ).rejects.toMatchObject({ code: 'invalid_configuration' });
    await expect(
      stat(join(directories.sourceRoot, 'local-data')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('refuses a symlinked data root that redirects storage elsewhere', async () => {
    const directories = await localDirectories('root-redirect');
    const external = join(directories.root, 'external');
    const redirectedData = join(directories.root, 'data-link');
    await mkdir(external);
    const externalMode = (await stat(external)).mode & 0o777;
    await symlink(external, redirectedData);
    const lockPath = await initializationLockPath(redirectedData);

    await expect(
      initializeLocalApplicationRuntime({
        appId: 'lolaus',
        sourceRoot: directories.sourceRoot,
        dataDirectory: redirectedData,
      }),
    ).rejects.toMatchObject({ code: 'invalid_configuration' });
    expect((await stat(external)).mode & 0o777).toBe(externalMode);
    await expect(
      stat(join(external, 'application.sqlite')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(stat(lockPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('refuses an existing broad data root without changing its mode or creating artifacts', async () => {
    const directories = await localDirectories('broad-root');
    const broadRoot = join(directories.root, 'shared');
    await mkdir(broadRoot, { mode: 0o755 });
    await chmod(broadRoot, 0o755);
    const originalMode = (await stat(broadRoot)).mode & 0o777;
    const lockPath = await initializationLockPath(broadRoot);

    await expect(
      initializeLocalApplicationRuntime({
        appId: 'lolaus',
        sourceRoot: directories.sourceRoot,
        dataDirectory: broadRoot,
      }),
    ).rejects.toMatchObject({ code: 'invalid_configuration' });

    expect((await stat(broadRoot)).mode & 0o777).toBe(originalMode);
    await expect(
      stat(join(broadRoot, 'application.sqlite')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(stat(join(broadRoot, 'assets'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await expect(stat(join(broadRoot, 'secrets'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await expect(stat(lockPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rejects an unrelated populated private root without changing its contents', async () => {
    const directories = await localDirectories('unmarked-root');
    await mkdir(directories.dataDirectory, { mode: 0o700 });
    await chmod(directories.dataDirectory, 0o700);
    const unrelated = join(directories.dataDirectory, 'personal.txt');
    await writeFile(unrelated, 'keep me\n');
    const lockPath = await initializationLockPath(directories.dataDirectory);

    await expect(
      initializeLocalApplicationRuntime({
        appId: 'lolaus',
        ...directories,
      }),
    ).rejects.toMatchObject({ code: 'invalid_configuration' });

    expect(await readFile(unrelated, 'utf8')).toBe('keep me\n');
    await expect(
      stat(join(directories.dataDirectory, 'application.sqlite')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(
      stat(join(directories.dataDirectory, '.smrt-local-runtime-lolaus')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(stat(lockPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('marks an empty private root and reopens it idempotently', async () => {
    const directories = await localDirectories('marked-root');
    await mkdir(directories.dataDirectory, { mode: 0o700 });
    await chmod(directories.dataDirectory, 0o700);

    await initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
    });
    const marker = join(
      directories.dataDirectory,
      '.smrt-local-runtime-lolaus',
    );
    expect((await stat(marker)).size).toBe(0);
    expect((await stat(marker)).mode & 0o777).toBe(0o600);
    await expect(
      stat(
        join(directories.dataDirectory, '.smrt-local-runtime-lolaus.pending'),
      ),
    ).rejects.toMatchObject({ code: 'ENOENT' });

    await expect(
      initializeLocalApplicationRuntime({ appId: 'lolaus', ...directories }),
    ).resolves.toMatchObject({
      diagnostics: { runtime: { profile: 'local' } },
    });
  });

  it('recovers an atomically pending root claim after an interrupted acquisition', async () => {
    const directories = await localDirectories('pending-root');
    await mkdir(directories.dataDirectory, { mode: 0o700 });
    await chmod(directories.dataDirectory, 0o700);
    const pendingMarker = join(
      directories.dataDirectory,
      '.smrt-local-runtime-lolaus.pending',
    );
    await writeFile(pendingMarker, '', { mode: 0o600 });
    await writeFile(join(directories.dataDirectory, 'application.sqlite'), '', {
      mode: 0o600,
    });

    await expect(
      initializeLocalApplicationRuntime({ appId: 'lolaus', ...directories }),
    ).resolves.toMatchObject({
      diagnostics: { runtime: { profile: 'local' } },
    });
    await expect(stat(pendingMarker)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(
      (
        await stat(
          join(directories.dataDirectory, '.smrt-local-runtime-lolaus'),
        )
      ).size,
    ).toBe(0);
  });

  it('preserves an inherited pending claim when database reacquisition fails', async () => {
    const directories = await localDirectories('pending-reacquisition');
    await mkdir(directories.dataDirectory, { mode: 0o700 });
    await chmod(directories.dataDirectory, 0o700);
    const pendingMarker = join(
      directories.dataDirectory,
      '.smrt-local-runtime-lolaus.pending',
    );
    const database = join(directories.dataDirectory, 'application.sqlite');
    await writeFile(pendingMarker, '', { mode: 0o600 });
    await writeFile(database, '', { mode: 0o600 });
    vi.spyOn(sql, 'getDatabase').mockRejectedValueOnce(
      new Error('injected database reacquisition failure'),
    );

    await expect(
      initializeLocalApplicationRuntime({ appId: 'lolaus', ...directories }),
    ).rejects.toThrow('injected database reacquisition failure');
    expect((await stat(pendingMarker)).isFile()).toBe(true);
    expect((await stat(database)).isFile()).toBe(true);

    await expect(
      initializeLocalApplicationRuntime({ appId: 'lolaus', ...directories }),
    ).resolves.toMatchObject({
      diagnostics: { runtime: { profile: 'local' } },
    });
    await expect(stat(pendingMarker)).rejects.toMatchObject({ code: 'ENOENT' });
    expect((await stat(database)).isFile()).toBe(true);
  });

  it('retries read-only preflight when a concurrent initializer removes its pending marker', async () => {
    const directories = await localDirectories('preflight-marker-race');
    const originalGetDatabase = sql.getDatabase;
    let databaseCalls = 0;
    let enterFirst: (() => void) | undefined;
    let releaseFirst: (() => void) | undefined;
    let captureSecondSnapshot: (() => void) | undefined;
    let resumeSecondPreflight: (() => void) | undefined;
    const firstEntered = new Promise<void>((resolve) => {
      enterFirst = resolve;
    });
    const firstReleased = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const secondSnapshotCaptured = new Promise<void>((resolve) => {
      captureSecondSnapshot = resolve;
    });
    const secondPreflightResumed = new Promise<void>((resolve) => {
      resumeSecondPreflight = resolve;
    });
    vi.spyOn(sql, 'getDatabase').mockImplementation(async (...args) => {
      databaseCalls += 1;
      if (databaseCalls === 1) {
        enterFirst?.();
        await firstReleased;
        throw new Error('injected first acquisition failure');
      }
      return originalGetDatabase(...args);
    });

    const first = initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
    });
    await firstEntered;

    let snapshotPaused = false;
    filesystemInterleave.afterReaddir = async (path) => {
      if (!snapshotPaused && String(path) === directories.dataDirectory) {
        snapshotPaused = true;
        captureSecondSnapshot?.();
        await secondPreflightResumed;
      }
    };
    const second = initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
    });
    await secondSnapshotCaptured;

    releaseFirst?.();
    await expect(first).rejects.toThrow('injected first acquisition failure');
    filesystemInterleave.afterReaddir = undefined;
    resumeSecondPreflight?.();

    await expect(second).resolves.toMatchObject({
      diagnostics: { runtime: { profile: 'local' } },
    });
    expect(databaseCalls).toBe(2);
  });

  it('serializes failed and crashing initializers without losing recovery authority', async () => {
    const directories = await localDirectories('initializer-race');
    const pendingMarker = join(
      directories.dataDirectory,
      '.smrt-local-runtime-lolaus.pending',
    );
    const database = join(directories.dataDirectory, 'application.sqlite');
    const originalGetDatabase = sql.getDatabase;
    let calls = 0;
    let enterFirst: (() => void) | undefined;
    let releaseFirst: (() => void) | undefined;
    let enterSecond: (() => void) | undefined;
    let releaseSecond: (() => void) | undefined;
    const firstEntered = new Promise<void>((resolve) => {
      enterFirst = resolve;
    });
    const firstReleased = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const secondEntered = new Promise<void>((resolve) => {
      enterSecond = resolve;
    });
    const secondReleased = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });
    const databaseSpy = vi
      .spyOn(sql, 'getDatabase')
      .mockImplementation(async (...args) => {
        calls += 1;
        if (calls === 1) {
          enterFirst?.();
          await firstReleased;
          throw new Error('injected first acquisition failure');
        }
        if (calls === 2) {
          enterSecond?.();
          await secondReleased;
        }
        return originalGetDatabase(...args);
      });

    const first = initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
    });
    await firstEntered;
    const second = initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(calls).toBe(1);

    releaseFirst?.();
    await expect(first).rejects.toThrow('injected first acquisition failure');
    await secondEntered;
    let promotionFailureInjected = false;
    filesystemInterleave.beforeUnlink = async (path) => {
      if (!promotionFailureInjected && String(path) === pendingMarker) {
        promotionFailureInjected = true;
        throw new Error('injected second promotion crash');
      }
    };
    releaseSecond?.();
    await expect(second).rejects.toThrow('injected second promotion crash');
    expect(promotionFailureInjected).toBe(true);
    expect((await stat(pendingMarker)).isFile()).toBe(true);
    expect((await stat(database)).isFile()).toBe(true);

    filesystemInterleave.beforeUnlink = undefined;
    databaseSpy.mockRestore();
    await expect(
      initializeLocalApplicationRuntime({ appId: 'lolaus', ...directories }),
    ).resolves.toMatchObject({
      diagnostics: { runtime: { profile: 'local' } },
    });
    await expect(stat(pendingMarker)).rejects.toMatchObject({ code: 'ENOENT' });
    expect((await stat(database)).isFile()).toBe(true);
  });

  it('releases the initialization database lease when its owner crashes', async () => {
    const directories = await localDirectories('stale-initializer');
    const lockPath = await initializationLockPath(directories.dataDirectory);
    await holdInitializationDatabaseUntilKilled(lockPath);
    const lockInode = (await stat(lockPath)).ino;

    await expect(
      initializeLocalApplicationRuntime({ appId: 'lolaus', ...directories }),
    ).resolves.toMatchObject({
      diagnostics: { runtime: { profile: 'local' } },
    });
    expect((await stat(lockPath)).ino).toBe(lockInode);
  });

  it.runIf(platform() === 'darwin')(
    'rejects a permissive ACL on the private lock custody root without acquiring a lease',
    async () => {
      const directories = await localDirectories('lock-root-acl');
      const lockPath = await initializationLockPath(directories.dataDirectory);
      const lockCustodyRoot = dirname(lockPath);
      await mkdir(lockCustodyRoot, { recursive: true, mode: 0o700 });
      await chmod(lockCustodyRoot, 0o700);
      await execFileAsync('/bin/chmod', [
        '+a',
        'everyone allow add_file,add_subdirectory,delete_child',
        lockCustodyRoot,
      ]);
      let prepareDatabaseCalled = false;

      let failure: unknown;
      try {
        await initializeLocalApplicationRuntime({
          appId: 'lolaus',
          ...directories,
          prepareDatabase: async () => {
            prepareDatabaseCalled = true;
          },
        });
      } catch (error) {
        failure = error;
      }

      expectRuntimeError(failure, 'invalid_configuration');
      expect(String((failure as { cause?: unknown }).cause)).toMatch(
        /access control list|custody/i,
      );
      expect(prepareDatabaseCalled).toBe(false);
      await expect(stat(lockPath)).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(stat(directories.dataDirectory)).rejects.toMatchObject({
        code: 'ENOENT',
      });
    },
  );

  it('places the initialization lease beside the data root and keeps the /tmp compatibility lease', async () => {
    const directories = await localDirectories('lease-beside-data');
    const temporaryLockPath = await initializationLockPath(
      directories.dataDirectory,
    );
    const besideLockPath = besideDataLockPath(directories.dataDirectory);

    await initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
    });

    expect((await stat(dirname(besideLockPath))).mode & 0o777).toBe(0o700);
    expect((await stat(besideLockPath)).isFile()).toBe(true);
    expect((await stat(temporaryLockPath)).isFile()).toBe(true);
  });

  it('serializes initialization beside the data when /tmp reads as owned by an unmapped user (#3877)', async () => {
    // Only the legacy lease ancestry is untrusted; application data stays trusted.
    // Worktrees under /tmp need another test parent outside the mocked ancestry.
    const directories = await localDirectories('lease-userns', isolatedHome);
    const temporaryLockPath = await initializationLockPath(
      directories.dataDirectory,
    );
    const canonicalTemporaryRoot = await realpath('/tmp');
    filesystemInterleave.lstatOwner = (path) =>
      path === canonicalTemporaryRoot ? 65534 : undefined;

    let activeMigrations = 0;
    let maximumActiveMigrations = 0;
    const prepareDatabase = async () => {
      activeMigrations += 1;
      maximumActiveMigrations = Math.max(
        maximumActiveMigrations,
        activeMigrations,
      );
      await new Promise((resolve) => setTimeout(resolve, 25));
      activeMigrations -= 1;
    };
    const initialized = await Promise.all([
      initializeLocalApplicationRuntime({
        appId: 'lolaus',
        ...directories,
        prepareDatabase,
      }),
      initializeLocalApplicationRuntime({
        appId: 'lolaus',
        ...directories,
        prepareDatabase,
      }),
    ]);

    expect(initialized).toHaveLength(2);
    expect(maximumActiveMigrations).toBe(1);
    expect(
      (await stat(besideDataLockPath(directories.dataDirectory))).isFile(),
    ).toBe(true);
    // The legacy lease is still taken, lock-only, so older releases on the
    // host stay excluded.
    expect((await stat(temporaryLockPath)).mode & 0o777).toBe(0o600);
  });

  it('waits for a live legacy /tmp lease even when /tmp reads as owned by an unmapped user (#3877)', async () => {
    const directories = await localDirectories(
      'lease-userns-legacy',
      isolatedHome,
    );
    const temporaryLockPath = await initializationLockPath(
      directories.dataDirectory,
    );
    const canonicalTemporaryRoot = await realpath('/tmp');
    filesystemInterleave.lstatOwner = (path) =>
      path === canonicalTemporaryRoot ? 65534 : undefined;
    await mkdir(dirname(temporaryLockPath), { recursive: true, mode: 0o700 });
    await rm(temporaryLockPath, { force: true });
    await writeFile(temporaryLockPath, '', { mode: 0o600 });
    // An older release holds the legacy lease: BEGIN IMMEDIATE, as its
    // secure node:sqlite acquisition does.
    const legacyHolder = spawn(
      process.execPath,
      [
        '-e',
        "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1]);db.exec('BEGIN IMMEDIATE');process.stdout.write('ready\\n');setInterval(()=>{},1000);",
        temporaryLockPath,
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    await once(legacyHolder.stdout as NodeJS.ReadableStream, 'data');

    let prepareDatabaseCalled = false;
    const initializing = initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
      prepareDatabase: async () => {
        prepareDatabaseCalled = true;
      },
    });
    try {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      expect(prepareDatabaseCalled).toBe(false);
    } finally {
      legacyHolder.kill('SIGKILL');
      await once(legacyHolder, 'exit');
    }
    await expect(initializing).resolves.toMatchObject({
      diagnostics: { runtime: { profile: 'local' } },
    });
    expect(prepareDatabaseCalled).toBe(true);
  });

  it('names the legacy lease after the uid outside a remapping user namespace (#3877)', async () => {
    const directories = await localDirectories('lease-uid-map');
    const currentUid = process.getuid?.() as number;
    filesystemInterleave.uidMap = `${currentUid} ${outsideUid} 1\n`;
    const lockKey = createHash('sha256')
      .update(
        platform() === 'darwin'
          ? directories.dataDirectory.toLowerCase()
          : directories.dataDirectory,
      )
      .digest('hex')
      .slice(0, 32);
    const outsideLockRoot = join(await realpath('/tmp'), `.smrt-${outsideUid}`);
    const legacyLockPath = join(
      outsideLockRoot,
      lockKey,
      'initialization.sqlite',
    );
    const inNamespaceLockPath = await initializationLockPath(
      directories.dataDirectory,
    );
    await mkdir(dirname(legacyLockPath), { recursive: true, mode: 0o700 });
    await chmod(outsideLockRoot, 0o700);
    await writeFile(legacyLockPath, '', { mode: 0o600 });
    // The host process (outside uid) holds its legacy lease.
    const legacyHolder = spawn(
      process.execPath,
      [
        '-e',
        "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1]);db.exec('BEGIN IMMEDIATE');process.stdout.write('ready\\n');setInterval(()=>{},1000);",
        legacyLockPath,
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    try {
      await once(legacyHolder.stdout as NodeJS.ReadableStream, 'data');
      let prepareDatabaseCalled = false;
      const initializing = initializeLocalApplicationRuntime({
        appId: 'lolaus',
        ...directories,
        prepareDatabase: async () => {
          prepareDatabaseCalled = true;
        },
      });
      try {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        expect(prepareDatabaseCalled).toBe(false);
      } finally {
        legacyHolder.kill('SIGKILL');
        await once(legacyHolder, 'exit');
      }
      await expect(initializing).resolves.toMatchObject({
        diagnostics: { runtime: { profile: 'local' } },
      });
      expect(prepareDatabaseCalled).toBe(true);
      // The in-namespace candidate is taken too, for older releases running
      // inside the same namespace.
      expect((await stat(inNamespaceLockPath)).isFile()).toBe(true);
    } finally {
      if (legacyHolder.exitCode === null) legacyHolder.kill('SIGKILL');
      await rm(outsideLockRoot, { recursive: true, force: true });
    }
  });

  it('also waits for an older release in the same remapped namespace (#3877)', async () => {
    const directories = await localDirectories('lease-uid-map-inner');
    const currentUid = process.getuid?.() as number;
    filesystemInterleave.uidMap = `${currentUid} ${outsideUid} 1\n`;
    const outsideLockRoot = join(await realpath('/tmp'), `.smrt-${outsideUid}`);
    // An older release in this namespace locks the in-namespace uid's lease.
    const innerLockPath = await initializationLockPath(
      directories.dataDirectory,
    );
    await mkdir(dirname(innerLockPath), { recursive: true, mode: 0o700 });
    await rm(innerLockPath, { force: true });
    await writeFile(innerLockPath, '', { mode: 0o600 });
    const legacyHolder = spawn(
      process.execPath,
      [
        '-e',
        "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1]);db.exec('BEGIN IMMEDIATE');process.stdout.write('ready\\n');setInterval(()=>{},1000);",
        innerLockPath,
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    try {
      await once(legacyHolder.stdout as NodeJS.ReadableStream, 'data');
      let prepareDatabaseCalled = false;
      const initializing = initializeLocalApplicationRuntime({
        appId: 'lolaus',
        ...directories,
        prepareDatabase: async () => {
          prepareDatabaseCalled = true;
        },
      });
      try {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        expect(prepareDatabaseCalled).toBe(false);
      } finally {
        legacyHolder.kill('SIGKILL');
        await once(legacyHolder, 'exit');
      }
      await expect(initializing).resolves.toMatchObject({
        diagnostics: { runtime: { profile: 'local' } },
      });
      expect(prepareDatabaseCalled).toBe(true);
      // Both legacy candidates were taken.
      expect(
        (
          await stat(
            join(
              outsideLockRoot,
              basename(dirname(innerLockPath)),
              'initialization.sqlite',
            ),
          )
        ).isFile(),
      ).toBe(true);
    } finally {
      if (legacyHolder.exitCode === null) legacyHolder.kill('SIGKILL');
      await rm(outsideLockRoot, { recursive: true, force: true });
    }
  });

  it('takes exactly one legacy lease under an identity uid map', async () => {
    const directories = await localDirectories('lease-uid-map-identity');
    filesystemInterleave.uidMap = '         0          0 4294967295\n';
    initializationLockWorkerInterleave.lockPaths.length = 0;
    await initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
    });
    expect(initializationLockWorkerInterleave.lockPaths).toEqual([
      besideDataLockPath(directories.dataDirectory),
      await initializationLockPath(directories.dataDirectory),
    ]);
  });

  it('skips a foreign-owned in-namespace legacy root and takes the mapped lease (#3877)', async () => {
    const directories = await localDirectories('lease-uid-map-foreign');
    const currentUid = process.getuid?.() as number;
    filesystemInterleave.uidMap = `${currentUid} ${outsideUid} 1\n`;
    const canonicalTemporaryRoot = await realpath('/tmp');
    const innerLockRoot = join(canonicalTemporaryRoot, `.smrt-${currentUid}`);
    const outsideLockRoot = join(canonicalTemporaryRoot, `.smrt-${outsideUid}`);
    await mkdir(innerLockRoot, { recursive: true, mode: 0o700 });
    // `unshare -Ur`: the in-namespace `.smrt-0` belongs to host root and
    // reads as the overflow uid.
    filesystemInterleave.lstatOwner = (path) =>
      path === innerLockRoot ? 65534 : undefined;
    const innerLockPath = await initializationLockPath(
      directories.dataDirectory,
    );
    initializationLockWorkerInterleave.lockPaths.length = 0;
    try {
      await expect(
        initializeLocalApplicationRuntime({ appId: 'lolaus', ...directories }),
      ).resolves.toMatchObject({
        diagnostics: { runtime: { profile: 'local' } },
      });
      expect(initializationLockWorkerInterleave.lockPaths).toEqual([
        besideDataLockPath(directories.dataDirectory),
        join(
          outsideLockRoot,
          basename(dirname(innerLockPath)),
          'initialization.sqlite',
        ),
      ]);
    } finally {
      await rm(outsideLockRoot, { recursive: true, force: true });
    }
  });

  it('still fails closed on a symlinked in-namespace legacy root (#3877)', async () => {
    const directories = await localDirectories('lease-uid-map-symlink');
    const currentUid = process.getuid?.() as number;
    filesystemInterleave.uidMap = `${currentUid} ${outsideUid} 1\n`;
    const canonicalTemporaryRoot = await realpath('/tmp');
    const innerLockRoot = join(canonicalTemporaryRoot, `.smrt-${currentUid}`);
    await mkdir(innerLockRoot, { recursive: true, mode: 0o700 });
    filesystemInterleave.lstatOwner = (path) =>
      path === innerLockRoot ? 65534 : undefined;
    filesystemInterleave.lstatSymlink = (path) => path === innerLockRoot;
    let prepareDatabaseCalled = false;
    try {
      await expect(
        initializeLocalApplicationRuntime({
          appId: 'lolaus',
          ...directories,
          prepareDatabase: async () => {
            prepareDatabaseCalled = true;
          },
        }),
      ).rejects.toMatchObject({ code: 'invalid_configuration' });
      expect(prepareDatabaseCalled).toBe(false);
    } finally {
      await rm(join(canonicalTemporaryRoot, `.smrt-${outsideUid}`), {
        recursive: true,
        force: true,
      });
    }
  });

  it.each([
    ['malformed', 'not a uid map\n'],
    ['non-covering', '0 4000000 1\n'],
  ])('fails closed before migrations when the uid map is %s', async (_label, uidMap) => {
    const directories = await localDirectories('lease-uid-map-bad');
    filesystemInterleave.uidMap =
      process.getuid?.() === 0 ? uidMap.replace(/^0 /, '1 ') : uidMap;
    let prepareDatabaseCalled = false;
    await expect(
      initializeLocalApplicationRuntime({
        appId: 'lolaus',
        ...directories,
        prepareDatabase: async () => {
          prepareDatabaseCalled = true;
        },
      }),
    ).rejects.toMatchObject({ code: 'invalid_configuration' });
    expect(prepareDatabaseCalled).toBe(false);
  });

  it.skipIf(process.getuid?.() === 0)(
    'falls back to the /tmp lease when the data parent cannot hold one',
    async () => {
      const directories = await localDirectories('lease-readonly-parent');
      const temporaryLockPath = await initializationLockPath(
        directories.dataDirectory,
      );
      await mkdir(directories.dataDirectory, { mode: 0o700 });
      await chmod(directories.dataDirectory, 0o700);
      await chmod(directories.root, 0o500);
      try {
        await initializeLocalApplicationRuntime({
          appId: 'lolaus',
          ...directories,
        });
      } finally {
        await chmod(directories.root, 0o700);
      }

      await expect(
        stat(dirname(besideDataLockPath(directories.dataDirectory))),
      ).rejects.toMatchObject({ code: 'ENOENT' });
      expect((await stat(temporaryLockPath)).isFile()).toBe(true);
    },
  );

  it('elects one successor without deleting or replacing the lock database', async () => {
    const directories = await localDirectories('stale-successors');
    const lockPath = await initializationLockPath(directories.dataDirectory);
    await holdInitializationDatabaseUntilKilled(lockPath);
    const lockInode = (await stat(lockPath)).ino;
    filesystemInterleave.beforeUnlink = async (path) => {
      if (String(path) === lockPath) {
        throw new Error('lock database pathname must never be unlinked');
      }
    };

    let activeMigrations = 0;
    let maximumActiveMigrations = 0;
    let releaseFirstMigration: (() => void) | undefined;
    const firstMigrationPaused = new Promise<void>((resolve) => {
      releaseFirstMigration = resolve;
    });
    let enterFirstMigration: (() => void) | undefined;
    const firstMigrationEntered = new Promise<void>((resolve) => {
      enterFirstMigration = resolve;
    });
    const prepareDatabase = async () => {
      activeMigrations += 1;
      maximumActiveMigrations = Math.max(
        maximumActiveMigrations,
        activeMigrations,
      );
      if (maximumActiveMigrations === 1 && activeMigrations === 1) {
        enterFirstMigration?.();
        await firstMigrationPaused;
      }
      activeMigrations -= 1;
    };
    const first = initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
      prepareDatabase,
    });
    const second = initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
      prepareDatabase,
    });
    await firstMigrationEntered;
    await new Promise((resolve) => setImmediate(resolve));
    expect(maximumActiveMigrations).toBe(1);
    releaseFirstMigration?.();
    await expect(Promise.all([first, second])).resolves.toHaveLength(2);
    expect(maximumActiveMigrations).toBe(1);
    expect((await stat(lockPath)).ino).toBe(lockInode);
  });

  it('holds the root lease through migrations and releases it after failure', async () => {
    const directories = await localDirectories('migration-lease');
    const originalGetDatabase = sql.getDatabase;
    let databaseCloseCalls = 0;
    vi.spyOn(sql, 'getDatabase').mockImplementation(async (...args) => {
      const db = await originalGetDatabase(...args);
      const originalClose = db.close?.bind(db);
      db.close = async () => {
        databaseCloseCalls += 1;
        await originalClose?.();
      };
      return db;
    });
    let active = 0;
    let maximumActive = 0;
    let calls = 0;
    let enterFirst: (() => void) | undefined;
    let releaseFirst: (() => void) | undefined;
    const firstEntered = new Promise<void>((resolve) => {
      enterFirst = resolve;
    });
    const firstReleased = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const prepareDatabase = async () => {
      calls += 1;
      const call = calls;
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      if (call === 1) {
        enterFirst?.();
        await firstReleased;
      }
      active -= 1;
      if (call === 1) throw new Error('injected migration failure');
    };

    const first = initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
      prepareDatabase,
    });
    await firstEntered;
    const second = initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
      prepareDatabase,
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(calls).toBe(1);
    expect(maximumActive).toBe(1);
    releaseFirst?.();
    await expect(first).rejects.toMatchObject({
      name: 'LocalRuntimeError',
      code: 'migration_failed',
    });
    expect(databaseCloseCalls).toBe(1);
    await expect(second).resolves.toMatchObject({
      diagnostics: { runtime: { profile: 'local' } },
    });
    expect(calls).toBe(2);
    expect(maximumActive).toBe(1);
  });

  it('normalizes a failed migration into a stable, redacted, retryable failure', async () => {
    const directories = await localDirectories('migration-failure-code');
    const secretLike =
      'postgres://operator:s3cr3t-marker@db.internal:5432/app?sslmode=require';
    let failNextMigration = true;
    const prepareDatabase = async () => {
      if (!failNextMigration) return;
      failNextMigration = false;
      throw new Error(`fixture migration failure connecting to ${secretLike}`);
    };

    const failure = await initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
      prepareDatabase,
    }).then(
      () => undefined,
      (error: unknown) => error,
    );

    // Stable, machine-readable code.
    expect(failure).toBeInstanceOf(LocalRuntimeError);
    const localFailure = failure as LocalRuntimeError;
    expect(localFailure.name).toBe('LocalRuntimeError');
    expect(localFailure.code).toBe('migration_failed');
    expect(localFailure.message).toBe(MIGRATION_FAILED_MESSAGE);

    // Recovery instruction consistent with the app:doctor migration findings.
    expect(localFailure.message).toContain('pnpm app:setup');
    expect(localFailure.message).toContain('private migration logs');

    // Redaction: nothing from the underlying driver message survives, in the
    // message, the stack, or any enumerable/serialized projection.
    const surfaced = [
      localFailure.message,
      localFailure.stack ?? '',
      String(localFailure),
      JSON.stringify(localFailure),
      JSON.stringify({ ...localFailure }),
    ].join('\n');
    expect(surfaced).not.toContain('s3cr3t-marker');
    expect(surfaced).not.toContain(secretLike);
    expect(surfaced).not.toMatch(/postgres:\/\//);
    expect(surfaced).not.toContain(directories.dataDirectory);
    expect(surfaced).not.toContain(directories.sourceRoot);

    // The original error is retained privately for logs, not for the surface.
    expect((localFailure.cause as Error).message).toContain('s3cr3t-marker');
    expect(Object.keys(localFailure)).not.toContain('cause');

    // Retryable target: the same root re-initializes once migration succeeds.
    const retried = await initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
      prepareDatabase,
    });
    expect(retried).toMatchObject({
      diagnostics: { runtime: { profile: 'local' } },
    });
  });

  it('closes a completed runtime database when initialization-lock release fails', async () => {
    const directories = await localDirectories('release-failure-success');
    const originalGetDatabase = sql.getDatabase;
    let databaseCloseCalls = 0;
    vi.spyOn(sql, 'getDatabase').mockImplementation(async (...args) => {
      const db = await originalGetDatabase(...args);
      const originalClose = db.close?.bind(db);
      db.close = async () => {
        databaseCloseCalls += 1;
        await originalClose?.();
      };
      return db;
    });
    const releaseFailure = new Error('injected lock release failure');
    initializationLockWorkerInterleave.releaseFailure = releaseFailure;

    let failure: unknown;
    try {
      await initializeLocalApplicationRuntime({
        appId: 'lolaus',
        ...directories,
      });
    } catch (error) {
      failure = error;
    }

    expect(failure).toMatchObject({ cause: releaseFailure });
    expect(databaseCloseCalls).toBe(1);
  });

  it('preserves an initialization failure when lock release also fails', async () => {
    const directories = await localDirectories('release-failure-primary');
    const originalGetDatabase = sql.getDatabase;
    let databaseCloseCalls = 0;
    vi.spyOn(sql, 'getDatabase').mockImplementation(async (...args) => {
      const db = await originalGetDatabase(...args);
      const originalClose = db.close?.bind(db);
      db.close = async () => {
        databaseCloseCalls += 1;
        await originalClose?.();
      };
      return db;
    });
    const primaryFailure = new Error('injected migration failure');
    const releaseFailure = new Error('injected lock release failure');
    initializationLockWorkerInterleave.releaseFailure = releaseFailure;

    let failure: unknown;
    try {
      await initializeLocalApplicationRuntime({
        appId: 'lolaus',
        ...directories,
        prepareDatabase: async () => {
          throw primaryFailure;
        },
      });
    } catch (error) {
      failure = error;
    }

    expect(failure).toMatchObject({
      code: 'migration_failed',
      cause: primaryFailure,
    });
    expect(
      (failure as Error & { initializationLockReleaseError?: unknown })
        .initializationLockReleaseError,
    ).toMatchObject({ cause: releaseFailure });
    expect(databaseCloseCalls).toBe(1);
  });

  it('does not mutate a frozen migration error when lock release also fails', async () => {
    const directories = await localDirectories('release-failure-frozen');
    const primaryFailure = Object.freeze(
      new Error('injected frozen migration failure'),
    );
    initializationLockWorkerInterleave.releaseFailure = new Error(
      'injected lock release failure',
    );

    let failure: unknown;
    try {
      await initializeLocalApplicationRuntime({
        appId: 'lolaus',
        ...directories,
        prepareDatabase: async () => {
          throw primaryFailure;
        },
      });
    } catch (error) {
      failure = error;
    }

    // The caller's frozen error is retained verbatim as the private cause and
    // is never mutated; the coded envelope carries the release context.
    expect(failure).toMatchObject({
      code: 'migration_failed',
      cause: primaryFailure,
    });
    expect(
      (failure as Error & { initializationLockReleaseError?: unknown })
        .initializationLockReleaseError,
    ).toBeDefined();
    expect(Object.isFrozen(primaryFailure)).toBe(true);
    expect(Object.getOwnPropertyNames(primaryFailure)).not.toContain(
      'initializationLockReleaseError',
    );
  });

  it.runIf(platform() === 'darwin')(
    'serializes differently cased aliases of one macOS application root',
    async () => {
      const directories = await localDirectories('case-alias-lease');
      await mkdir(directories.dataDirectory, { mode: 0o700 });
      const aliasDataDirectory = join(
        dirname(directories.dataDirectory),
        'DATA',
      );
      let aliasesShareInode = false;
      try {
        aliasesShareInode =
          (await stat(directories.dataDirectory)).ino ===
          (await stat(aliasDataDirectory)).ino;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      if (!aliasesShareInode) return;

      let active = 0;
      let maximumActive = 0;
      let calls = 0;
      let enterFirst: (() => void) | undefined;
      let releaseFirst: (() => void) | undefined;
      const firstEntered = new Promise<void>((resolve) => {
        enterFirst = resolve;
      });
      const firstReleased = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      const prepareDatabase = async () => {
        calls += 1;
        active += 1;
        maximumActive = Math.max(maximumActive, active);
        if (calls === 1) {
          enterFirst?.();
          await firstReleased;
        }
        active -= 1;
      };

      const first = initializeLocalApplicationRuntime({
        appId: 'lolaus',
        ...directories,
        prepareDatabase,
      });
      await firstEntered;
      const second = initializeLocalApplicationRuntime({
        appId: 'lolaus',
        ...directories,
        dataDirectory: aliasDataDirectory,
        prepareDatabase,
      });
      await new Promise((resolve) => setImmediate(resolve));
      expect(calls).toBe(1);
      expect(maximumActive).toBe(1);
      releaseFirst?.();
      // The alias serialized behind the first run, then was refused: its
      // state root (hashed from the path as spelled) never took custody of
      // the data root, so it is an unverified arrival (#4704).
      const [firstResult, secondResult] = await Promise.allSettled([
        first,
        second,
      ]);
      expect(firstResult.status).toBe('fulfilled');
      expect(secondResult).toMatchObject({
        status: 'rejected',
        reason: { code: 'installation_unverified' },
      });
      expect(calls).toBe(1);
      expect(maximumActive).toBe(1);
    },
  );

  it('rejects an inherited pending claim with unrelated contents', async () => {
    const directories = await localDirectories('pending-unrelated');
    await mkdir(directories.dataDirectory, { mode: 0o700 });
    await chmod(directories.dataDirectory, 0o700);
    const pendingMarker = join(
      directories.dataDirectory,
      '.smrt-local-runtime-lolaus.pending',
    );
    const database = join(directories.dataDirectory, 'application.sqlite');
    const unrelated = join(directories.dataDirectory, 'unrelated.txt');
    const lockPath = await initializationLockPath(directories.dataDirectory);
    await writeFile(pendingMarker, '', { mode: 0o600 });
    await writeFile(database, '', { mode: 0o600 });
    await writeFile(unrelated, 'keep me\n', { mode: 0o600 });

    await expect(
      initializeLocalApplicationRuntime({ appId: 'lolaus', ...directories }),
    ).rejects.toMatchObject({ code: 'invalid_configuration' });
    expect(await readFile(unrelated, 'utf8')).toBe('keep me\n');
    expect((await stat(pendingMarker)).isFile()).toBe(true);
    expect((await stat(database)).isFile()).toBe(true);
    await expect(stat(lockPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rejects a malformed inherited pending marker', async () => {
    const directories = await localDirectories('pending-malformed');
    await mkdir(directories.dataDirectory, { mode: 0o700 });
    await chmod(directories.dataDirectory, 0o700);
    const pendingMarker = join(
      directories.dataDirectory,
      '.smrt-local-runtime-lolaus.pending',
    );
    const database = join(directories.dataDirectory, 'application.sqlite');
    const lockPath = await initializationLockPath(directories.dataDirectory);
    await writeFile(pendingMarker, 'not-empty\n', { mode: 0o600 });
    await writeFile(database, '', { mode: 0o600 });

    await expect(
      initializeLocalApplicationRuntime({ appId: 'lolaus', ...directories }),
    ).rejects.toMatchObject({ code: 'invalid_configuration' });
    expect(await readFile(pendingMarker, 'utf8')).toBe('not-empty\n');
    expect((await stat(database)).isFile()).toBe(true);
    await expect(stat(lockPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('retains a recoverable pending claim when promotion fails after database acquisition', async () => {
    const directories = await localDirectories('pending-promotion');
    const originalGetDatabase = sql.getDatabase;
    let databaseCloseCalls = 0;
    vi.spyOn(sql, 'getDatabase').mockImplementation(async (...args) => {
      const db = await originalGetDatabase(...args);
      const originalClose = db.close?.bind(db);
      db.close = async () => {
        databaseCloseCalls += 1;
        await originalClose?.();
      };
      return db;
    });
    const pendingMarker = join(
      directories.dataDirectory,
      '.smrt-local-runtime-lolaus.pending',
    );
    const finalMarker = join(
      directories.dataDirectory,
      '.smrt-local-runtime-lolaus',
    );
    let injected = false;
    filesystemInterleave.beforeUnlink = async (path) => {
      if (!injected && String(path) === pendingMarker) {
        injected = true;
        const error = new Error('injected pending-marker deletion failure');
        Object.assign(error, { code: 'EIO' });
        throw error;
      }
    };

    await expect(
      initializeLocalApplicationRuntime({ appId: 'lolaus', ...directories }),
    ).rejects.toThrow('injected pending-marker deletion failure');
    expect(databaseCloseCalls).toBe(1);
    expect(injected).toBe(true);
    expect(
      (
        await stat(join(directories.dataDirectory, 'application.sqlite'))
      ).isFile(),
    ).toBe(true);
    expect((await stat(pendingMarker)).isFile()).toBe(true);
    expect((await stat(finalMarker)).isFile()).toBe(true);

    filesystemInterleave.beforeUnlink = undefined;
    await expect(
      initializeLocalApplicationRuntime({ appId: 'lolaus', ...directories }),
    ).resolves.toMatchObject({
      diagnostics: { runtime: { profile: 'local' } },
    });
    await expect(stat(pendingMarker)).rejects.toMatchObject({ code: 'ENOENT' });
    expect((await stat(finalMarker)).size).toBe(0);
  });

  it('delegates unsafe ancestor custody to secure SQLite and leaves zero artifacts', async () => {
    const directories = await localDirectories('unsafe-ancestor');
    const unsafeAncestor = join(directories.root, 'shared');
    const dataDirectory = join(unsafeAncestor, 'lolaus');
    await mkdir(unsafeAncestor, { mode: 0o777 });
    await chmod(unsafeAncestor, 0o777);
    const lockPath = await initializationLockPath(dataDirectory);

    await expect(
      initializeLocalApplicationRuntime({
        appId: 'lolaus',
        sourceRoot: directories.sourceRoot,
        dataDirectory,
      }),
    ).rejects.toThrow(/custody|writable|replacement/i);

    expect((await stat(unsafeAncestor)).mode & 0o777).toBe(0o777);
    await expect(stat(dataDirectory)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(stat(lockPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it.runIf(platform() === 'darwin')(
    'delegates permissive macOS ancestor ACL rejection and leaves zero artifacts',
    async () => {
      const directories = await localDirectories('unsafe-acl');
      const aclAncestor = join(directories.root, 'acl-parent');
      const dataDirectory = join(aclAncestor, 'lolaus');
      await mkdir(aclAncestor, { mode: 0o700 });
      const lockPath = await initializationLockPath(dataDirectory);
      await execFileAsync('/bin/chmod', [
        '+a',
        'everyone allow add_file,add_subdirectory,delete_child',
        aclAncestor,
      ]);

      await expect(
        initializeLocalApplicationRuntime({
          appId: 'lolaus',
          sourceRoot: directories.sourceRoot,
          dataDirectory,
        }),
      ).rejects.toThrow(/access control list|custody/i);
      await expect(stat(dataDirectory)).rejects.toMatchObject({
        code: 'ENOENT',
      });
      await expect(stat(lockPath)).rejects.toMatchObject({ code: 'ENOENT' });
    },
  );

  it('refuses a data root containing the source tree before changing its mode or contents', async () => {
    const directories = await localDirectories('source-ancestor');
    await chmod(directories.root, 0o711);
    const originalMode = (await stat(directories.root)).mode & 0o777;

    await expect(
      initializeLocalApplicationRuntime({
        appId: 'lolaus',
        sourceRoot: directories.sourceRoot,
        dataDirectory: directories.root,
      }),
    ).rejects.toMatchObject({ code: 'invalid_configuration' });

    expect((await stat(directories.root)).mode & 0o777).toBe(originalMode);
    await expect(
      stat(join(directories.root, 'application.sqlite')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(stat(join(directories.root, 'assets'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await expect(stat(join(directories.root, 'secrets'))).rejects.toMatchObject(
      {
        code: 'ENOENT',
      },
    );
  });

  it('refuses the user home itself as a data root even when it is private', async () => {
    const directories = await localDirectories('home-root');
    const homeDirectory = join(directories.root, 'home');
    await mkdir(homeDirectory, { mode: 0o700 });
    await chmod(homeDirectory, 0o700);
    const originalMode = (await stat(homeDirectory)).mode & 0o777;

    await expect(
      initializeLocalApplicationRuntime({
        appId: 'lolaus',
        homeDirectory,
        sourceRoot: directories.sourceRoot,
        dataDirectory: homeDirectory,
      }),
    ).rejects.toMatchObject({ code: 'invalid_configuration' });

    expect((await stat(homeDirectory)).mode & 0o777).toBe(originalMode);
    await expect(
      stat(join(homeDirectory, 'application.sqlite')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('refuses nested symlink ancestors before creating redirected descendants', async () => {
    const directories = await localDirectories('nested-redirect');
    const nested = join(directories.root, 'nested');
    const external = join(directories.root, 'external');
    const redirect = join(nested, 'redirect');
    await mkdir(nested);
    await mkdir(external);
    await symlink(external, redirect);

    await expect(
      initializeLocalApplicationRuntime({
        appId: 'lolaus',
        sourceRoot: directories.sourceRoot,
        dataDirectory: join(redirect, 'deep', 'local-data'),
      }),
    ).rejects.toMatchObject({ code: 'invalid_configuration' });
    await expect(stat(join(external, 'deep'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('refuses an existing symlinked database leaf without touching its target', async () => {
    const directories = await localDirectories('database-symlink');
    const target = join(directories.root, 'outside-database');
    await mkdir(directories.dataDirectory, { mode: 0o700 });
    await chmod(directories.dataDirectory, 0o700);
    await writeFile(
      join(directories.dataDirectory, '.smrt-local-runtime-lolaus'),
      '',
      { mode: 0o600 },
    );
    await writeFile(target, 'must-not-be-opened\n');
    await symlink(
      target,
      join(directories.dataDirectory, 'application.sqlite'),
    );

    await expect(
      initializeLocalApplicationRuntime({
        appId: 'lolaus',
        ...directories,
      }),
    ).rejects.toThrow(/leaf|symbolic link/i);
    expect(await readFile(target, 'utf8')).toBe('must-not-be-opened\n');
  });

  it('keeps diagnostics deterministic and free of secret values and token hashes', async () => {
    const directories = await localDirectories('redaction');
    const initialized = await initializeLocalApplicationRuntime({
      appId: 'lolaus',
      ...directories,
    });
    const secret = (
      await readFile(initialized.runtime.paths.applicationSecret, 'utf8')
    ).trim();
    const stored = await initialized.runtime.db.query(
      'SELECT token_hash FROM _smrt_local_owner_bootstrap WHERE slot = 1',
    );
    const bootstrapColumns = await initialized.runtime.db.query(
      'PRAGMA table_info(_smrt_local_owner_bootstrap)',
    );
    expect(
      bootstrapColumns.rows.map((row) => (row as { name?: unknown }).name),
    ).not.toContain('token');
    const tokenHash = (stored.rows[0] as { token_hash: string }).token_hash;
    const first = JSON.stringify(await initialized.runtime.diagnostics());
    const second = JSON.stringify(await initialized.runtime.diagnostics());

    expect(first).toBe(second);
    expect(first).not.toContain(secret);
    expect(first).not.toContain(initialized.bootstrap?.token as string);
    expect(first).not.toContain(tokenHash);
    expect(first).toContain('"secretValuesIncluded":false');
    expect(first).toContain('"tokenHashesIncluded":false');
  });

  it('defaults paid/background capabilities off and enables only the embedded runner explicitly', async () => {
    const directories = await localDirectories('jobs-off');
    const disabled = await initializeLocalApplicationRuntime({
      appId: 'jobs-off',
      ...directories,
    });
    await expect(
      disabled.runtime.createEmbeddedJobRunner(),
    ).rejects.toMatchObject({ code: 'capability_disabled' });

    const enabledDirectories = await localDirectories('jobs-on');
    const enabled = await initializeLocalApplicationRuntime({
      appId: 'jobs-on',
      ...enabledDirectories,
      backgroundJobs: true,
      paidCapabilities: true,
    });
    await enabled.runtime.claimOwner({
      token: enabled.bootstrap?.token as string,
      name: 'Owner',
      email: 'owner@example.com',
    });
    const handler = '@happyvertical/smrt-app-runtime:embedded-runner-probe';
    registerJobHandler(handler, async () => ({ ran: true }));
    const jobs = await SmrtJobCollection.create({ db: enabled.runtime.db });
    const job = await jobs.enqueueHandlerJob({
      handler,
      payload: {},
      maxAttempts: 1,
    });
    const runner = await enabled.runtime.createEmbeddedJobRunner({
      pollInterval: 25,
    });
    await runner.start();
    expect(runner.isRunning()).toBe(true);
    const completed = await new JobHandle(job.id as string, jobs).wait({
      timeout: 5000,
      pollInterval: 20,
    });
    expect(completed.success).toBe(true);
    await runner.stop();
    expect(runner.isRunning()).toBe(false);
    expect((await enabled.runtime.diagnostics()).jobs.backgroundEnabled).toBe(
      true,
    );
    expect((await enabled.runtime.diagnostics()).paidCapabilitiesEnabled).toBe(
      true,
    );
  });
});

describe('local runtime paths', () => {
  it('claims standalone migration storage before SQLite is populated', async () => {
    const directories = await localDirectories('migration-storage');
    const paths = await prepareLocalDatabaseStorage({
      appId: 'migration-app',
      ...directories,
    });

    expect((await stat(paths.database)).mode & 0o777).toBe(0o600);
    expect(
      (await stat(join(paths.root, '.smrt-local-runtime-migration-app'))).mode &
        0o777,
    ).toBe(0o600);
    await expect(
      prepareLocalDatabaseStorage({
        appId: 'migration-app',
        ...directories,
      }),
    ).resolves.toEqual(paths);
  });

  it('encodes package identities within the runtime identity contract', () => {
    expect(encodeApplicationId('my-app')).toBe('my-app');
    expect(encodeApplicationId('my_app')).toMatch(/^my-app-[a-f0-9]{10}$/);
    expect(encodeApplicationId('@one/my-app')).not.toBe(
      encodeApplicationId('@two/my-app'),
    );
    expect(encodeApplicationId(`@scope/${'a'.repeat(100)}`)).toMatch(
      /^[a-z0-9][a-z0-9.-]{0,62}$/,
    );
    expect(validateApplicationId('A.Valid-ID')).toBe('a.valid-id');
    expect(() => validateApplicationId('my_app')).toThrow(
      'lowercase letters, digits, dots, or hyphens',
    );
  });

  it('does not export a concrete runtime constructor or database injection path', () => {
    expect(localRuntimeApi).not.toHaveProperty('LocalApplicationRuntime');
  });

  it('uses native user application-data roots', () => {
    expect(
      resolveLocalRuntimePaths({
        appId: 'lolaus',
        sourceRoot: '/workspace/lolaus',
        platform: 'darwin',
        homeDirectory: '/Users/test',
      }).root,
    ).toBe('/Users/test/Library/Application Support/lolaus');
    expect(
      resolveLocalRuntimePaths({
        appId: 'lolaus',
        sourceRoot: '/workspace/lolaus',
        platform: 'linux',
        homeDirectory: '/home/test',
        env: { XDG_DATA_HOME: '/data/test' },
      }).root,
    ).toBe('/data/test/lolaus');
  });

  it('rejects local state inside the source tree', () => {
    expect(() =>
      resolveLocalRuntimePaths({
        appId: 'lolaus',
        sourceRoot: '/workspace/lolaus',
        dataDirectory: '/workspace/lolaus/.local-data',
      }),
    ).toThrow('does not overlap the source tree');
  });

  it('rejects a data root that contains the source tree', () => {
    expect(() =>
      resolveLocalRuntimePaths({
        appId: 'lolaus',
        sourceRoot: '/workspace/lolaus',
        dataDirectory: '/workspace',
      }),
    ).toThrow('does not overlap the source tree');
  });

  it('rejects the filesystem root as an application data directory', () => {
    expect(() =>
      resolveLocalRuntimePaths({
        appId: 'lolaus',
        sourceRoot: '/workspace/lolaus',
        dataDirectory: '/',
      }),
    ).toThrow('dedicated directory');
  });

  it.each([
    {
      runtimePlatform: 'win32',
      // The Windows lexical rule needs drive-qualified paths.
      source: 'C:\\workspace\\lolaus',
      home: 'C:\\Users\\Test',
      dedicated: 'c:\\users\\test',
      upperSource: 'C:\\Workspace\\Lolaus',
      nested: 'c:\\workspace\\lolaus\\data',
    },
    {
      runtimePlatform: 'darwin',
      source: '/workspace/lolaus',
      home: '/Users/Test',
      dedicated: '/users/test',
      upperSource: '/Workspace/Lolaus',
      nested: '/workspace/lolaus/data',
    },
  ] as const)('applies the $runtimePlatform platform override to conservative case-insensitive custody guards', ({
    runtimePlatform,
    source,
    home,
    dedicated,
    upperSource,
    nested,
  }) => {
    expect(() =>
      resolveLocalRuntimePaths({
        appId: 'lolaus',
        sourceRoot: source,
        dataDirectory: dedicated,
        homeDirectory: home,
        platform: runtimePlatform,
      }),
    ).toThrow('dedicated directory');
    expect(() =>
      resolveLocalRuntimePaths({
        appId: 'lolaus',
        sourceRoot: upperSource,
        dataDirectory: nested,
        homeDirectory: home,
        platform: runtimePlatform,
      }),
    ).toThrow('does not overlap the source tree');
  });
});
