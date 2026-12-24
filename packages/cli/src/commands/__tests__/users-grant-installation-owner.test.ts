import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clearCache, setConfig } from '@happyvertical/smrt-config';
import { getTestDatabase } from '@happyvertical/smrt-core';
import {
  isInstallationOwner,
  MembershipCollection,
  RoleCollection,
  TenantCollection,
  UserCollection,
} from '@happyvertical/smrt-users';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { requireCommandHandler } from '../../__tests__/command-handler.js';
import { usersGrantInstallationOwnerCommand } from '../users-grant-installation-owner.js';

const run = requireCommandHandler(usersGrantInstallationOwnerCommand);

describe('users:grant-installation-owner (#6470)', () => {
  let directory: string | undefined;
  afterEach(() => {
    vi.restoreAllMocks();
    clearCache();
    process.exitCode = undefined;
    if (directory) rmSync(directory, { recursive: true, force: true });
    directory = undefined;
  });

  it('grants the first owner through the configured database', async () => {
    directory = mkdtempSync(join(tmpdir(), 'smrt-installation-owner-'));
    const url = join(directory, 'app.db');
    const db = await getTestDatabase({ type: 'sqlite', url });
    const roles = await RoleCollection.create({ db });
    await roles.seedSystemRoles({ seedPermissions: false });
    const tenant = await (await TenantCollection.create({ db })).create({
      name: 'Main',
      slug: 'main',
    });
    const user = await (await UserCollection.create({ db })).create({
      email: 'first@example.com',
      slug: 'first',
    });
    await (await MembershipCollection.create({ db })).create({
      userId: user.id as string,
      tenantId: tenant.id as string,
      roleId: (await roles.findSystemRoleBySlug('viewer'))?.id as string,
    });
    setConfig({ packages: { cli: { database: { type: 'sqlite', url } } } });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const mainTenant = tenant.id as string;

    expect(await isInstallationOwner(user, { db, mainTenant })).toBe(false);
    const options = { 'user-id': user.id, 'main-tenant-id': mainTenant };
    await run([], options);
    expect(error).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('Installation owner granted.');
    expect(await isInstallationOwner(user, { db, mainTenant })).toBe(true);

    await run([], { ...options, 'user-id': randomUUID() });
    expect(process.exitCode).toBe(1);
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/active person/));
    await db.close?.();
  }, 60_000);

  it('refuses unknown input and hides driver errors', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await run([], { email: 'someone@example.com' });
    expect(error).toHaveBeenLastCalledWith(expect.stringMatching(/^Usage/));

    setConfig({
      packages: {
        cli: { database: { type: 'sqlite', url: '/no-such-dir/s3cret.db' } },
      },
    });
    await run([], { 'user-id': randomUUID(), 'main-tenant-id': randomUUID() });
    expect(process.exitCode).toBe(1);
    expect(error.mock.calls.flat().join(' ')).not.toContain('s3cret');
  });
});
