// The real local runtime on SQLite: the shell's assistant permission reaches
// the owner on a fresh install AND on an install whose owner predates it, and
// a minted agent token works only because the owner holds it.
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createSmrtSvelteKitRuntime,
  type SmrtSvelteKitRuntime,
} from '@happyvertical/smrt-app-runtime/sveltekit';
import { resolveApplicationRuntime } from '@happyvertical/smrt-config';
import {
  INSTALLATION_OWNER_PERMISSION,
  MembershipCollection,
  PermissionCollection,
  RoleCollection,
  RolePermissionCollection,
  UserCollection,
} from '@happyvertical/smrt-users';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, describe, expect, it } from 'vitest';
import { tokenCredentials } from './agent-cli/credentials.ts';
import { ASSISTANT_USE_PERMISSION } from './agent-cli/settings.ts';
import { runAs } from './owner.ts';
import './registry.ts';

const roots: string[] = [];
const open: SmrtSvelteKitRuntime[] = [];

afterEach(async () => {
  for (const runtime of open.splice(0)) {
    try {
      await (await runtime.localRuntime()).db.close?.();
    } catch {
      // never started
    }
  }
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function directories() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'shell-perm-seed-')));
  roots.push(root);
  const sourceRoot = join(root, 'source');
  mkdirSync(sourceRoot);
  writeFileSync(
    join(sourceRoot, 'package.json'),
    JSON.stringify({ name: '@acme/shell-perm-seed' }),
  );
  return { sourceRoot, dataDirectory: join(root, 'data') };
}

type Local = Awaited<ReturnType<typeof start>>['local'];

async function start(dirs: ReturnType<typeof directories>) {
  const runtime = createSmrtSvelteKitRuntime({
    ...dirs,
    runtime: resolveApplicationRuntime({ profile: 'local' }),
    env: { NODE_ENV: 'development' },
  });
  open.push(runtime);
  await runtime.init();
  return { runtime, local: await runtime.localRuntime() };
}

async function claim(local: Local) {
  const invitation = await local.rotateBootstrapInvitation();
  const { userId, tenantId } = await local.claimOwner({
    token: invitation.token,
    name: 'Owner',
    email: 'owner@example.test',
  });
  return { id: userId, tenantId };
}

type Owner = Awaited<ReturnType<typeof claim>>;

const mint = (local: Local, owner: Owner) =>
  tokenCredentials(async () => local.mcpTokens, owner).mint();

/** Rewind to a database from before the assistant permissions existed. */
async function forgetAssistantPermissions(db: DatabaseInterface) {
  await db.query(
    `DELETE FROM role_permissions WHERE permission_id IN
       (SELECT id FROM permissions WHERE slug LIKE 'assistant.%')`,
  );
  await db.query(`DELETE FROM permissions WHERE slug LIKE 'assistant.%'`);
}

async function holds(db: DatabaseInterface, role: string) {
  const roles = await RoleCollection.create({ db });
  const found = await roles.findSystemRoleBySlug(role);
  const permission = await (
    await PermissionCollection.create({ db })
  ).findBySlug(ASSISTANT_USE_PERMISSION);
  if (!found?.id || !permission?.id) return false;
  const ids = await (
    await RolePermissionCollection.create({ db })
  ).getPermissionIds(found.id);
  return ids.includes(permission.id);
}

describe('shell assistant permission seeding', () => {
  it('fresh install: the owner holds assistant.use and mint() works', async () => {
    const { local } = await start(directories());
    const owner = await claim(local);
    expect(await holds(local.db, 'owner')).toBe(true);
    await expect(mint(local, owner)).resolves.toMatch(/^smrt_mcp_/);
  });

  it('upgrade: an owner whose database predates assistant.use gains it on the next start', async () => {
    const dirs = directories();
    const first = await start(dirs);
    const owner = await claim(first.local);
    await forgetAssistantPermissions(first.local.db);
    await expect(mint(first.local, owner)).rejects.toMatchObject({
      code: 'invalid_scope',
    });
    await first.local.db.close?.();

    const second = await start(dirs);
    expect(await holds(second.local.db, 'owner')).toBe(true);
    await expect(mint(second.local, owner)).resolves.toMatch(/^smrt_mcp_/);
  });

  it('only the owner role gains it on upgrade, so no other role can mint', async () => {
    const dirs = directories();
    const first = await start(dirs);
    await claim(first.local);
    await forgetAssistantPermissions(first.local.db);
    await first.local.db.close?.();

    const second = await start(dirs);
    for (const role of ['admin', 'member', 'viewer'])
      expect(await holds(second.local.db, role)).toBe(false);
  });

  it("a turn acts as the owner it runs for, and leaves another owner's turn alone", async () => {
    const { runtime, local } = await start(directories());
    const owner = await claim(local);
    const users = await UserCollection.create({ db: local.db });
    const user = await users.create({ email: 'second@example.test' });
    const second = { id: user.id as string, tenantId: owner.tenantId };
    const roles = await RoleCollection.create({ db: local.db });
    const memberships = await MembershipCollection.create({ db: local.db });
    const membership = await memberships.create({
      userId: second.id,
      tenantId: second.tenantId,
      roleId: (await roles.findSystemRoleBySlug('owner'))?.id as string,
    });
    // As the routes do: inside the verified person's own scope.
    const [first, theirs] = [
      await runAs(owner, () => mint(local, owner)),
      await runAs(second, () => mint(local, second)),
    ];
    expect(await runtime.verifyLocalMcpToken(first)).toMatchObject(owner);
    expect(await runtime.verifyLocalMcpToken(theirs)).toMatchObject(second);

    membership.roleId = (await roles.findSystemRoleBySlug('member'))
      ?.id as string;
    await membership.save();
    expect(await runtime.verifyLocalMcpToken(theirs)).toBeNull();
    await expect(mint(local, second)).rejects.toMatchObject({
      code: 'owner_unavailable',
    });
    expect(await runtime.verifyLocalMcpToken(first)).toMatchObject(owner);
  });

  it('owning the installation never brings assistant.use, whatever role carries it', async () => {
    const { runtime, local } = await start(directories());
    const owner = await claim(local);
    const { db } = local;
    const before = await mint(local, owner);
    expect(await runtime.verifyLocalMcpToken(before)).toMatchObject({
      ...owner,
      scopes: [ASSISTANT_USE_PERMISSION],
    });

    // The owner now has a role with installation.owner and no assistant.use.
    const roles = await RoleCollection.create({ db });
    const member = (await roles.findSystemRoleBySlug('member'))?.id as string;
    const permissions = await PermissionCollection.create({ db });
    const rolePermissions = await RolePermissionCollection.create({ db });
    const give = async (slug: string) =>
      rolePermissions.addPermission(
        member,
        (await permissions.findBySlug(slug))?.id as string,
      );
    await give(INSTALLATION_OWNER_PERMISSION);
    const memberships = await MembershipCollection.create({ db });
    const [membership] = await memberships.list({
      where: { userId: owner.id },
    });
    membership.roleId = member;
    await membership.save();

    // They own the installation still, and may make a key without it.
    const issue = (scope: string) =>
      runAs(owner, async () =>
        local.mcpTokens?.issue({ holder: 'test:pin', scopes: [scope] }),
      );
    await expect(issue(INSTALLATION_OWNER_PERMISSION)).resolves.toBeTruthy();
    await expect(mint(local, owner)).rejects.toMatchObject({
      code: 'invalid_scope',
    });
    // The key made before loses it, and gets it back with the role's own.
    const now = await runtime.verifyLocalMcpToken(before);
    expect(now?.scopes ?? []).not.toContain(ASSISTANT_USE_PERMISSION);
    await give(ASSISTANT_USE_PERMISSION);
    expect(await runtime.verifyLocalMcpToken(before)).toMatchObject({
      scopes: [ASSISTANT_USE_PERMISSION],
    });
    await expect(mint(local, owner)).resolves.toMatch(/^smrt_mcp_/);
  });
});
