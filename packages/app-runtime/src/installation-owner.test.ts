/**
 * Who owns a local installation: a person holding the named permission
 * `installation.owner` in the main tenant, read live. Never a head count, a
 * role in some other tenant, or whoever is left. Everything here runs on the
 * real local runtime and SQLite.
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  rmdir,
  writeFile,
} from 'node:fs/promises';
import { platform, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { resolveApplicationRuntime } from '@happyvertical/smrt-config';
import { disableTenancy } from '@happyvertical/smrt-tenancy';
import {
  DEFAULT_ROLE_SLUGS,
  INSTALLATION_OWNER_PERMISSION,
  MembershipCollection,
  MembershipOverrideCollection,
  MembershipStatus,
  PermissionCollection,
  RoleCollection,
  RolePermissionCollection,
  registerPermissionDefinitions,
  SessionCollection,
  TenantCollection,
  UserCollection,
  UserStatus,
} from '@happyvertical/smrt-users';
import { grantInstallationOwner } from '@happyvertical/smrt-users/operator';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import {
  type LocalApplicationRuntime,
  type LocalOwnerTenantOptions,
  openLocalMcpTokenStore,
} from './index.js';
import {
  createSmrtSvelteKitRuntime,
  type SmrtSvelteKitRuntime,
} from './sveltekit.js';

const SCOPE = 'ownership.use';
registerPermissionDefinitions([
  { slug: SCOPE, category: 'ownership', name: SCOPE, description: SCOPE },
]);

const roots: string[] = [];
const locks = new Set<string>();
const running: SmrtSvelteKitRuntime[] = [];

afterEach(async () => {
  for (const runtime of running.splice(0)) {
    const local = await runtime.localRuntime().catch(() => null);
    if (!local) continue;
    const users = await UserCollection.create(runtime.classOptions('User'));
    await users.db.close?.();
    await local.db.close?.();
  }
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
  for (const lock of locks) {
    for (const suffix of ['', '-journal', '-shm', '-wal'])
      await rm(`${lock}${suffix}`, { force: true });
    await rmdir(dirname(lock)).catch(() => undefined);
  }
  locks.clear();
});
afterAll(() => {
  disableTenancy();
});

async function localDirectories() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'smrt-owner-')));
  roots.push(root);
  const sourceRoot = join(root, 'source');
  const dataDirectory = join(root, 'data');
  await mkdir(sourceRoot);
  await writeFile(join(sourceRoot, 'package.json'), '{"name":"@acme/owner"}');
  const identity =
    platform() === 'darwin' ? dataDirectory.toLowerCase() : dataDirectory;
  const key = createHash('sha256').update(identity).digest('hex').slice(0, 32);
  locks.add(
    join(
      await realpath('/tmp'),
      `.smrt-${process.getuid?.()}`,
      key,
      'initialization.sqlite',
    ),
  );
  return { sourceRoot, dataDirectory };
}

type Directories = Awaited<ReturnType<typeof localDirectories>>;

async function start(
  directories: Directories,
  ownerTenant?: LocalOwnerTenantOptions,
) {
  const runtime = createSmrtSvelteKitRuntime({
    ...directories,
    ...(ownerTenant ? { ownerTenant } : {}),
    runtime: resolveApplicationRuntime({ profile: 'local' }),
    env: { NODE_ENV: 'development' },
  });
  running.push(runtime);
  await runtime.init();
  return { runtime, local: await runtime.localRuntime() };
}

/** A started installation whose owner has just set it up. */
async function installed(ownerTenant?: LocalOwnerTenantOptions) {
  const directories = await localDirectories();
  const app = await start(directories, ownerTenant);
  const claimed = await app.local.claimOwner({
    token: (await app.local.rotateBootstrapInvitation()).token,
    name: 'Owner',
    email: 'owner@example.test',
  });
  const owner = { userId: claimed.userId, tenantId: claimed.tenantId };
  return { ...app, directories, claimed, owner };
}

interface Person {
  readonly userId: string;
  readonly tenantId: string;
}

async function newPerson(db: DatabaseInterface, name: string) {
  const users = await UserCollection.create({ db });
  const user = await users.create({
    email: `${name}@example.test`,
    status: UserStatus.ACTIVE,
  });
  return user.id as string;
}

async function addMember(
  db: DatabaseInterface,
  person: Person,
  role: string = DEFAULT_ROLE_SLUGS.OWNER,
) {
  const roles = await RoleCollection.create({ db });
  const memberships = await MembershipCollection.create({ db });
  await memberships.create({
    ...person,
    roleId: (await roles.findSystemRoleBySlug(role))?.id as string,
    status: MembershipStatus.ACTIVE,
  });
  return person;
}

/** A tenant of its own for this person, as a host's own code creates one. */
async function ownTenant(
  db: DatabaseInterface,
  userId: string,
  slug: string,
): Promise<Person> {
  const tenants = await TenantCollection.create({ db });
  const tenant = await tenants.create({ name: slug, slug });
  return addMember(db, { userId, tenantId: tenant.id as string });
}

const suspend = (db: DatabaseInterface, userId: string, status = 'suspended') =>
  db.query('UPDATE users SET status = ? WHERE id = ?', status, userId);

const membershipOf = async (db: DatabaseInterface, person: Person) =>
  (await (
    await MembershipCollection.create({ db })
  ).findByUserAndTenant(person.userId, person.tenantId)) as NonNullable<
    Awaited<ReturnType<MembershipCollection['findByUserAndTenant']>>
  >;

const permissionId = async (db: DatabaseInterface) =>
  (
    await (
      await PermissionCollection.create({ db })
    ).findBySlug(INSTALLATION_OWNER_PERMISSION)
  )?.id as string;

/** Two ways an operator takes ownership away. No role or status changes. */
const removals = {
  'a denial on the membership': async (db: DatabaseInterface, who: Person) => {
    await (await MembershipOverrideCollection.create({ db })).denyPermission(
      (await membershipOf(db, who)).id as string,
      await permissionId(db),
    );
  },
  'the grant removed from the owner role': async (db: DatabaseInterface) => {
    const roles = await RoleCollection.create({ db });
    const role = await roles.findSystemRoleBySlug(DEFAULT_ROLE_SLUGS.OWNER);
    await (await RolePermissionCollection.create({ db })).removePermission(
      role?.id as string,
      await permissionId(db),
    );
  },
};

const codeOf = (call: Promise<unknown> | undefined) =>
  Promise.resolve(call).then(
    () => 'ok',
    (error: unknown) => (error as { code?: string }).code ?? 'unexpected',
  );

const slot = () =>
  ({
    action: 'put',
    id: randomUUID(),
    scopes: [SCOPE],
    expiresInSeconds: 3600,
  }) as const;

/** Every answer the token store gives about one person's session. */
async function access(local: LocalApplicationRuntime, person: Person) {
  const store = local.mcpTokens;
  return {
    owner: await store?.isOwnerSession?.(person),
    main: await store?.isInstallationTenantOwnerSession?.(person),
    key: await codeOf(store?.issue({ scopes: [SCOPE] }, person)),
    desktop: await codeOf(
      store?.manageDesktopCredential?.(
        { ...person, permissions: [SCOPE] },
        slot(),
      ),
    ),
  };
}
const ALL = { owner: true, main: true, key: 'ok', desktop: 'ok' };
const NONE = {
  owner: false,
  main: false,
  key: 'owner_unavailable',
  desktop: 'owner_unavailable',
};

const recover = (local: LocalApplicationRuntime, userId?: string) =>
  local
    .rotateBootstrapInvitation({
      existingOwner: true,
      ...(userId ? { userId } : {}),
    })
    .then(({ token }) => local.signInOwner?.({ recoveryToken: token }));

describe('who owns a local installation', () => {
  it('is never the owner of another tenant, whoever else is left', async () => {
    const { local, owner } = await installed();
    const { db } = local;
    expect(await access(local, owner)).toEqual(ALL);
    const robin = await ownTenant(db, await newPerson(db, 'robin'), 'robins');
    expect(await access(local, robin)).toEqual(NONE);

    for (const [away, back] of [
      [
        () => suspend(db, owner.userId),
        () => suspend(db, owner.userId, 'active'),
      ],
      [
        () =>
          db.query(
            "UPDATE memberships SET status = 'inactive' WHERE user_id = ?",
            owner.userId,
          ),
        () =>
          db.query(
            "UPDATE memberships SET status = 'active' WHERE user_id = ?",
            owner.userId,
          ),
      ],
    ]) {
      await away();
      expect(await access(local, robin)).toEqual(NONE);
      expect(await access(local, owner)).toEqual(NONE);
      expect(await codeOf(local.signInOwner?.({}))).toBe('owner_unavailable');
      expect(
        await codeOf(local.signInOwner?.({ currentUserId: robin.userId })),
      ).toBe('owner_unavailable');
      expect(await codeOf(recover(local))).toBe('owner_unavailable');
      expect(await codeOf(recover(local, robin.userId))).toBe(
        'owner_unavailable',
      );
      expect(await codeOf(local.mcpTokens?.issue({ scopes: [SCOPE] }))).toBe(
        'owner_unavailable',
      );
      // Setup stays closed too.
      expect(await codeOf(local.rotateBootstrapInvitation())).toBe(
        'bootstrap_claimed',
      );
      await back();
    }
    expect(await access(local, owner)).toEqual(ALL);
  });

  it('does not change when more people own tenants of their own', async () => {
    const { local, owner } = await installed();
    for (const name of ['robin', 'kim', 'sam']) {
      await ownTenant(local.db, await newPerson(local.db, name), name);
      expect(await access(local, owner)).toEqual(ALL);
      expect(await local.signInOwner?.({})).toMatchObject(owner);
      expect(await recover(local)).toMatchObject(owner);
    }
  });

  it('ends with the place in the main tenant, also for a side tenant they still own', async () => {
    const { local, owner } = await installed();
    const side = await ownTenant(local.db, owner.userId, 'side');
    expect(await access(local, side)).toEqual({ ...ALL, main: false });
    const membership = await membershipOf(local.db, owner);
    membership.status = MembershipStatus.INACTIVE;
    await membership.save();
    expect(await access(local, side)).toEqual(NONE);
    expect(await codeOf(local.signInOwner?.({}))).toBe('owner_unavailable');
    expect(await codeOf(recover(local))).toBe('owner_unavailable');
    await membership.delete();
    expect(await access(local, side)).toEqual(NONE);
    expect(await codeOf(recover(local))).toBe('owner_unavailable');
  });

  it.each(
    Object.entries(removals),
  )('ends with %s, for keys that already exist too, and stays ended after a restart', async (_, remove) => {
    const app = await installed();
    const { local, owner, directories } = app;
    const session = { ...owner, permissions: [SCOPE] };
    const key = await local.mcpTokens?.issue({ scopes: [SCOPE] }, owner);
    const desktop = await local.mcpTokens?.manageDesktopCredential?.(
      session,
      slot(),
    );
    const keys = [key?.token, (desktop as { token: string }).token];
    for (const token of keys)
      expect(await app.runtime.verifyLocalMcpToken(token)).not.toBeNull();
    const holds = () =>
      local.hasApplicationPermission(
        app.claimed.sessionId,
        INSTALLATION_OWNER_PERMISSION,
      );
    expect(await holds()).toBe(true);

    await remove(local.db, owner);
    expect(await access(local, owner)).toEqual(NONE);
    for (const token of keys)
      expect(await app.runtime.verifyLocalMcpToken(token)).toBeNull();
    expect(await holds()).toBe(false);
    expect(
      await local.hasApplicationPermission(app.claimed.sessionId, SCOPE),
    ).toBe(false);
    expect(await codeOf(recover(local))).toBe('owner_unavailable');
    await local.db.close?.();

    const again = await start(directories);
    expect(await access(again.local, owner)).toEqual(NONE);
    expect(await codeOf(again.local.signInOwner?.({}))).toBe(
      'owner_unavailable',
    );
  });

  it('can be several people, each with keys of their own', async () => {
    const { runtime, local, owner, claimed } = await installed();
    const { db } = local;
    const second = await addMember(db, {
      userId: await newPerson(db, 'second'),
      tenantId: owner.tenantId,
    });
    const member = await addMember(
      db,
      { userId: await newPerson(db, 'member'), tenantId: owner.tenantId },
      DEFAULT_ROLE_SLUGS.MEMBER,
    );
    expect(await access(local, owner)).toEqual(ALL);
    expect(await access(local, second)).toEqual(ALL);
    expect(await access(local, member)).toEqual(NONE);
    const theirs = await local.mcpTokens?.issue({ scopes: [SCOPE] }, second);
    expect(await runtime.verifyLocalMcpToken(theirs?.token)).toMatchObject({
      id: second.userId,
      tenantId: second.tenantId,
    });
    // One owner's desktop slot is not another's to replace or revoke.
    const mine = slot();
    const store = local.mcpTokens;
    await store?.manageDesktopCredential?.(
      { ...owner, permissions: [SCOPE] },
      mine,
    );
    expect(
      await store?.manageDesktopCredential?.(
        { ...second, permissions: [SCOPE] },
        { action: 'revoke', id: mine.id },
      ),
    ).toBe('slot_unavailable');

    // Signing in: whoever is signed in, else the one who set it up.
    expect(await local.signInOwner?.({})).toMatchObject(owner);
    expect(
      await local.signInOwner?.({ currentUserId: second.userId }),
    ).toMatchObject({ outcome: 'session_present', ...second });
    expect(
      await local.signInOwner?.({ currentUserId: member.userId }),
    ).toMatchObject({ outcome: 'session_issued', ...owner });

    // Taking it from the first leaves the second alone.
    await removals['a denial on the membership'](db, owner);
    expect(await access(local, owner)).toEqual(NONE);
    expect(await access(local, second)).toEqual(ALL);
    expect(await recover(local)).toMatchObject(second);
    expect(await local.hasApplicationPermission(claimed.sessionId, SCOPE)).toBe(
      false,
    );
  });

  it('issues a key from work run as the owner, unless that work is capped', async () => {
    const { runtime, local, owner } = await installed();
    const side = await ownTenant(local.db, owner.userId, 'side');
    // A workflow step runs as the owner with all they hold there, and asks for
    // its key inside that scope.
    for (const { userId: id, tenantId } of [owner, side]) {
      const issued = await runtime.runAsPrincipal({ id, tenantId }, () =>
        local.mcpTokens!.issue({ scopes: [SCOPE] }, { userId: id, tenantId }),
      );
      expect(await runtime.verifyLocalMcpToken(issued.token)).toMatchObject({
        id,
        tenantId,
      });
    }
    await expect(
      runtime.runAsPrincipal(
        { id: owner.userId, tenantId: owner.tenantId, scopes: [SCOPE] },
        () => local.mcpTokens!.issue({ scopes: [SCOPE] }, owner),
      ),
    ).rejects.toMatchObject({ code: 'owner_unavailable' });
  });

  it('tells who the person is from inside a key request, when asked to', async () => {
    const { runtime, local, owner } = await installed();
    const side = await ownTenant(
      local.db,
      await newPerson(local.db, 'robin'),
      'side',
    );
    const asked = (person: { userId: string; tenantId: string }) =>
      runtime.runAsPrincipal(
        { id: person.userId, tenantId: person.tenantId, scopes: [SCOPE] },
        async () => [
          await local.mcpTokens?.isOwnerSession?.(person),
          await local.mcpTokens?.isOwnerSession?.(person, {
            ignoreRequestLimits: true,
          }),
        ],
      );
    expect(await asked(owner)).toEqual([false, true]);
    expect(await asked(side)).toEqual([false, false]);
  });

  it('names nobody among several others, until recovery names the person', async () => {
    const { local, owner } = await installed();
    const { db } = local;
    const [second, third] = await Promise.all(
      ['second', 'third'].map(async (name) =>
        addMember(db, {
          userId: await newPerson(db, name),
          tenantId: owner.tenantId,
        }),
      ),
    );
    const robin = await ownTenant(db, await newPerson(db, 'robin'), 'robins');
    await suspend(db, owner.userId);
    expect(await codeOf(local.signInOwner?.({}))).toBe('owner_unavailable');
    await expect(recover(local)).rejects.toMatchObject({
      code: 'owner_unavailable',
      message: expect.stringMatching(/--user-id/),
    });
    await expect(recover(local)).rejects.toMatchObject({
      message: expect.stringContaining(third.userId),
    });
    for (const nobody of [owner.userId, robin.userId, randomUUID()])
      expect(await codeOf(recover(local, nobody))).toBe('owner_unavailable');
    expect(await recover(local, third.userId)).toMatchObject(third);

    // The link stays with the person it was issued for, and asks again.
    const link = await local.rotateBootstrapInvitation({
      existingOwner: true,
      userId: second.userId,
    });
    await removals['a denial on the membership'](db, second);
    expect(
      await codeOf(local.signInOwner?.({ recoveryToken: link.token })),
    ).toBe('owner_unavailable');
    const [random] = link.token.split('.');
    for (const forged of [
      random as string,
      `${random}.${Buffer.from(third.userId).toString('base64url')}`,
    ])
      expect(await codeOf(local.signInOwner?.({ recoveryToken: forged }))).toBe(
        'bootstrap_invalid',
      );
  });

  it('answers hasApplicationPermission the same way for every person', async () => {
    const { local, owner } = await installed();
    const { db } = local;
    const second = await addMember(db, {
      userId: await newPerson(db, 'second'),
      tenantId: owner.tenantId,
    });
    const robin = await ownTenant(db, await newPerson(db, 'robin'), 'robins');
    const side = await ownTenant(db, owner.userId, 'side');
    const member = await addMember(
      db,
      { userId: await newPerson(db, 'member'), tenantId: owner.tenantId },
      DEFAULT_ROLE_SLUGS.MEMBER,
    );
    const sessions = await SessionCollection.create({ db });
    const compare = async () => {
      const answers: boolean[] = [];
      for (const person of [owner, side, second, robin, member]) {
        const { session } = await sessions.createSession(person);
        const answer = await local.hasApplicationPermission(
          session.id as string,
          INSTALLATION_OWNER_PERMISSION,
        );
        expect(answer).toBe(await local.mcpTokens?.isOwnerSession?.(person));
        answers.push(answer);
      }
      return answers;
    };
    expect(await compare()).toEqual([true, true, true, false, false]);
    await removals['a denial on the membership'](db, owner);
    expect(await compare()).toEqual([false, false, true, false, false]);
  });
});

/**
 * Turn a current database into one a v0.80.6 application left behind: the
 * permission is unknown. With `legacyIds`, also one claimed at v0.60.9 or
 * earlier, whose owner, membership and tenant ids were random and so are not
 * the ids this installation derives.
 */
async function rewind(
  db: DatabaseInterface,
  claimed: { userId: string; tenantId: string; membershipId: string },
  legacyIds: boolean,
): Promise<Person> {
  await db.query(
    `DELETE FROM role_permissions WHERE permission_id IN
       (SELECT id FROM permissions WHERE slug = ?)`,
    INSTALLATION_OWNER_PERMISSION,
  );
  await db.query(
    'DELETE FROM permissions WHERE slug = ?',
    INSTALLATION_OWNER_PERMISSION,
  );
  if (!legacyIds) return { userId: claimed.userId, tenantId: claimed.tenantId };
  await db.query('PRAGMA foreign_keys = OFF');
  const next = { userId: randomUUID(), tenantId: randomUUID() };
  const tables = (
    await db.query("SELECT name FROM sqlite_master WHERE type = 'table'")
  ).rows as { name: string }[];
  for (const { name } of tables) {
    const columns = (await db.query(`PRAGMA table_info("${name}")`)).rows as {
      name: string;
    }[];
    for (const [column, from, to] of [
      ['user_id', claimed.userId, next.userId],
      ['tenant_id', claimed.tenantId, next.tenantId],
    ] as const)
      if (columns.some((row) => row.name === column))
        await db.query(
          `UPDATE "${name}" SET ${column} = ? WHERE ${column} = ?`,
          to,
          from,
        );
  }
  for (const [table, from, to] of [
    ['users', claimed.userId, next.userId],
    ['tenants', claimed.tenantId, next.tenantId],
    ['memberships', claimed.membershipId, randomUUID()],
  ] as const)
    await db.query(`UPDATE ${table} SET id = ? WHERE id = ?`, to, from);
  await db.query('PRAGMA foreign_keys = ON');
  return next;
}

describe('an installation upgraded from v0.80.6', () => {
  it.each([
    ['derived ids', false, undefined],
    ['ids from v0.60.9 or earlier', true, undefined],
    ['those ids and its own tenant slug', true, { slug: 'workspace' }],
  ] as const)('keeps its owner, with %s', async (_, legacyIds, ownerTenant) => {
    const { local: old, claimed, directories } = await installed(ownerTenant);
    const owner = await rewind(old.db, claimed, legacyIds);
    if (legacyIds) expect(owner.userId).not.toBe(claimed.userId);
    // Unrelated owners must not matter.
    for (const name of ['robin', 'kim'])
      await ownTenant(old.db, await newPerson(old.db, name), name);
    await old.db.query('DELETE FROM sessions');
    await old.db.close?.();

    const { runtime, local } = await start(directories, ownerTenant);
    expect(await access(local, owner)).toEqual(ALL);
    const signedIn = await local.signInOwner?.({});
    expect(signedIn).toMatchObject({ outcome: 'session_issued', ...owner });
    expect(await recover(local)).toMatchObject(owner);
    expect(
      await local.hasApplicationPermission(
        signedIn?.sessionId as string,
        SCOPE,
      ),
    ).toBe(true);
    const operator = await openLocalMcpTokenStore({
      appId: runtime.applicationId(),
      ...directories,
      ...(ownerTenant ? { ownerTenant } : {}),
    });
    try {
      expect(await codeOf(operator.issue({ scopes: [SCOPE] }))).toBe('ok');
    } finally {
      await operator.close();
    }

    // Suspended after the upgrade: nobody steps in and setup stays closed.
    await suspend(local.db, owner.userId);
    expect(await codeOf(local.signInOwner?.({}))).toBe('owner_unavailable');
    expect(await codeOf(local.rotateBootstrapInvitation())).toBe(
      'bootstrap_claimed',
    );
  });

  it('keeps an owner who was suspended during the upgrade, once active again', async () => {
    const { local: old, claimed, directories } = await installed();
    const owner = await rewind(old.db, claimed, false);
    await old.db.query("UPDATE memberships SET status = 'inactive'");
    await old.db.close?.();
    const { local } = await start(directories);
    expect(await codeOf(recover(local))).toBe('owner_unavailable');
    await local.db.query("UPDATE memberships SET status = 'active'");
    expect(await recover(local)).toMatchObject(owner);
  });

  it('has no owner while the main tenant cannot be named, and never guesses', async () => {
    const {
      local: old,
      claimed,
      directories,
    } = await installed({
      slug: 'workspace',
    });
    const owner = await rewind(old.db, claimed, true);
    await old.db.close?.();
    // The application no longer says which tenant is its own.
    const { local } = await start(directories);
    expect(await access(local, owner)).toEqual(NONE);
    await expect(recover(local)).rejects.toMatchObject({
      code: 'owner_unavailable',
      message: expect.stringMatching(/ownerTenant\.slug/),
    });
  });

  it('gets an owner back through the operator grant', async () => {
    const { local, owner } = await installed();
    await removals['the grant removed from the owner role'](local.db, owner);
    await expect(recover(local)).rejects.toMatchObject({
      message: expect.stringMatching(
        new RegExp(
          `users:grant-installation-owner.*--main-tenant-id ${owner.tenantId}`,
          's',
        ),
      ),
    });
    await expect(
      grantInstallationOwner(local.db, {
        userId: owner.userId,
        mainTenantId: owner.tenantId,
      }),
    ).resolves.toMatchObject({ status: 'granted' });
    expect(await access(local, owner)).toEqual(ALL);
    expect(await recover(local)).toMatchObject(owner);
  });
});
