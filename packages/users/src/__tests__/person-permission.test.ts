/**
 * `can()`, `isInstallationOwner()` and the operator grant (#6470). In-memory
 * SQLite by default; `pnpm test:pglite` runs the same cases on PGlite.
 */
import { randomUUID } from 'node:crypto';
import { clearCache, setConfig } from '@happyvertical/smrt-config';
import { getTestDatabase } from '@happyvertical/smrt-core';
import { withTenant } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { MembershipOverrideCollection } from '../collections/MembershipOverrideCollection.js';
import { PermissionCollection } from '../collections/PermissionCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import { RolePermissionCollection } from '../collections/RolePermissionCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { TenantPermissionOverrideCollection } from '../collections/TenantPermissionOverrideCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import {
  INSTALLATION_OWNER_PERMISSION,
  INSTALLATION_OWNER_PERMISSION_DEFINITION,
} from '../installation-owner-permission.js';
import type { Membership } from '../models/Membership.js';
import type { User } from '../models/User.js';
import {
  grantInstallationOwner,
  InstallationOwnerGrantError,
} from '../operator.js';
import { registerPermissionDefinitions } from '../permission-registry.js';
import {
  can,
  isInstallationOwner,
} from '../services/PersonPermissionService.js';
import { withPrincipalPermissionContext } from '../services/SessionPermissionContext.js';
import { MembershipStatus, TenantStatus, UserStatus } from '../types/index.js';

// Only core's REST server can enter a principal scope, so stand in for it.
const request = vi.hoisted(() => ({ principal: undefined as unknown }));
vi.mock('@happyvertical/smrt-core', async (original) => ({
  ...(await original<typeof import('@happyvertical/smrt-core')>()),
  getRequestPrincipal: () => request.principal,
}));

const APPROVE = 'invoices.approve';

describe('person permission calls (#6470)', () => {
  let db: DatabaseInterface;
  let users: UserCollection;
  let tenants: TenantCollection;
  let memberships: MembershipCollection;
  let overrides: MembershipOverrideCollection;
  let permissions: PermissionCollection;
  let roles: RoleCollection;
  let ownerRoleId: string;
  let adminRoleId: string;
  let main: string;
  let other: string;

  beforeEach(async () => {
    db = await getTestDatabase(
      process.env.SMRT_TEST_PGLITE === '1'
        ? { type: 'pglite', url: ':memory:' }
        : undefined,
    );
    const options = { db };
    users = await UserCollection.create(options);
    tenants = await TenantCollection.create(options);
    memberships = await MembershipCollection.create(options);
    overrides = await MembershipOverrideCollection.create(options);
    permissions = await PermissionCollection.create(options);
    roles = await RoleCollection.create(options);
    await TenantPermissionOverrideCollection.create(options);
    await roles.seedSystemRoles({ seedPermissions: false });
    ownerRoleId = (await roles.findSystemRoleBySlug('owner'))?.id as string;
    adminRoleId = (await roles.findSystemRoleBySlug('admin'))?.id as string;
    main = await tenant();
    other = await tenant();
  });
  afterEach(async () => {
    request.principal = undefined;
    clearCache();
    await db.close?.();
  });

  async function tenant(fields: Record<string, unknown> = {}) {
    const slug = randomUUID();
    return (await tenants.create({ name: slug, slug, ...fields })).id as string;
  }
  async function person(
    tenantId = main,
    roleId = ownerRoleId,
  ): Promise<{ user: User; membership: Membership }> {
    const user = await users.create({
      email: `${randomUUID()}@example.com`,
      slug: randomUUID(),
    });
    const membership = await memberships.create({
      userId: user.id as string,
      tenantId,
      roleId,
    });
    return { user, membership };
  }
  async function permission(slug: string) {
    return (await permissions.findOrCreate(slug)).id as string;
  }
  async function grantRole(roleId: string, slug: string) {
    const grants = await RolePermissionCollection.create({ db });
    await grants.addPermission(roleId, await permission(slug));
  }
  const grant = (user: User, mainTenantId = main) =>
    grantInstallationOwner(db, { userId: user.id as string, mainTenantId });
  const owns = (user: User, mainTenant: string | null | undefined = main) =>
    isInstallationOwner(user, { db, mainTenant });

  describe('can', () => {
    beforeEach(async () => {
      await grantRole(ownerRoleId, APPROVE);
    });

    it('answers for this person, permission and tenant only', async () => {
      const { user } = await person();
      const second = await person();
      expect(await can(user, APPROVE, main, { db })).toBe(true);
      expect(await can(second.user, APPROVE, main, { db })).toBe(true);
      expect(await can(user.id, APPROVE, { id: main }, { db })).toBe(true);
      expect(await can(user, 'invoices.delete', main, { db })).toBe(false);
      expect(await can(user, APPROVE, other, { db })).toBe(false);
    });

    it('answers false for anything missing or unknown', async () => {
      const { user } = await person();
      expect(await can(null, APPROVE, main, { db })).toBe(false);
      expect(await can(undefined, APPROVE, main, { db })).toBe(false);
      expect(await can(user, '', main, { db })).toBe(false);
      expect(await can(user, APPROVE, null, { db })).toBe(false);
      expect(await can(user, APPROVE, ' ', { db })).toBe(false);
      expect(await can(user, APPROVE, 'main', { db })).toBe(false);
      expect(await can(randomUUID(), APPROVE, main, { db })).toBe(false);
      expect(await can(user, APPROVE, randomUUID(), { db })).toBe(false);
    });

    it('honours a denial on the person and on the tenant', async () => {
      const denied = await person();
      await overrides.denyPermission(
        denied.membership.id as string,
        await permission(APPROVE),
      );
      expect(await can(denied.user, APPROVE, main, { db })).toBe(false);

      const { user } = await person();
      const tenantOverrides = await TenantPermissionOverrideCollection.create({
        db,
      });
      await tenantOverrides.denyPermission(main, await permission(APPROVE));
      expect(await can(user, APPROVE, main, { db })).toBe(false);
    });

    it('reads the stored person, not the object it was given', async () => {
      const { user } = await person();
      const stored = (await users.get({ id: user.id as string })) as User;
      stored.status = UserStatus.SUSPENDED;
      await stored.save();
      expect(user.isActive()).toBe(true);
      expect(await can(user, APPROVE, main, { db })).toBe(false);
    });

    it('refuses an ended membership and an inactive tenant', async () => {
      const { user, membership } = await person();
      membership.status = MembershipStatus.INACTIVE;
      await membership.save();
      expect(await can(user, APPROVE, main, { db })).toBe(false);
      await membership.delete();
      expect(await can(user, APPROVE, main, { db })).toBe(false);

      const closed = await tenant({ status: TenantStatus.SUSPENDED });
      const member = await person(closed);
      expect(await can(member.user, APPROVE, closed, { db })).toBe(false);
    });

    it('does not depend on the ambient tenant', async () => {
      const { user } = await person();
      await withTenant({ tenantId: other }, async () => {
        expect(await can(user, APPROVE, main, { db })).toBe(true);
        expect(await can(user, APPROVE, other, { db })).toBe(false);
      });
    });

    it('stays inside a reduced principal, and only for that person', async () => {
      const { user } = await person();
      const second = await person();
      await withPrincipalPermissionContext(
        { db, userId: user.id as string, tenantId: main, permissions: [] },
        async () => {
          expect(await can(user, APPROVE, main, { db })).toBe(false);
          expect(await can(second.user, APPROVE, main, { db })).toBe(true);
        },
      );
    });
  });

  describe('isInstallationOwner', () => {
    it('is true for every person granted it, and removable', async () => {
      const first = await person();
      const second = await person();
      expect(await owns(first.user)).toBe(false);
      expect((await grant(first.user)).status).toBe('granted');
      expect((await grant(second.user)).status).toBe('granted');
      expect((await grant(second.user)).status).toBe('unchanged');
      expect(await owns(first.user)).toBe(true);
      expect(await owns(second.user)).toBe(true);

      await overrides.removeOverride(
        first.membership.id as string,
        await permission(INSTALLATION_OWNER_PERMISSION),
      );
      expect(await owns(first.user)).toBe(false);
      expect(await owns(second.user)).toBe(true);
    });

    it('does not follow from the owner or admin role', async () => {
      const owner = await person();
      const admin = await person(main, adminRoleId);
      await roles.seedSystemRoles({ seedPermissions: true });
      expect(await owns(owner.user)).toBe(false);
      expect(await owns(admin.user)).toBe(false);
    });

    it('is false for the owner of another tenant', async () => {
      const elsewhere = await person(other);
      await grant(elsewhere.user, other);
      expect(await owns(elsewhere.user, other)).toBe(true);
      expect(await owns(elsewhere.user)).toBe(false);
    });

    it('is false when the main tenant is missing or unknown', async () => {
      const { user } = await person();
      await grant(user);
      expect(await isInstallationOwner(user, { db })).toBe(false);
      for (const setting of [null, '', '  ', 'nowhere', randomUUID()]) {
        expect(await owns(user, setting)).toBe(false);
      }
    });

    it('reads the main tenant from the package config', async () => {
      const { user } = await person();
      setConfig({
        packages: { users: { installation: { mainTenantId: main } } },
      });
      await grantInstallationOwner(db, { userId: user.id as string });
      expect(await isInstallationOwner(user, { db })).toBe(true);
      expect(await isInstallationOwner(user, { db, mainTenant: null })).toBe(
        false,
      );
      await expect(grant(user, other)).rejects.toThrow(
        InstallationOwnerGrantError,
      );
    });

    it('does not accept authority inherited from a parent tenant', async () => {
      const inheriting = await roles.create({
        slug: 'group-owner',
        name: 'Group owner',
        tenantId: main,
        inheritsToDescendants: true,
      });
      await grantRole(inheriting.id as string, INSTALLATION_OWNER_PERMISSION);
      const child = await tenant({ parentTenantId: main });
      const above = await person(main, inheriting.id as string);
      expect(
        await can(above.user, INSTALLATION_OWNER_PERMISSION, child, { db }),
      ).toBe(true);
      expect(await owns(above.user, child)).toBe(false);
      const inChild = await person(child, inheriting.id as string);
      expect(await owns(inChild.user, child)).toBe(false);
    });

    it('is false once the person is disabled or denied', async () => {
      const { user, membership } = await person();
      await grant(user);
      await overrides.denyPermission(
        membership.id as string,
        await permission(INSTALLATION_OWNER_PERMISSION),
      );
      expect(await owns(user)).toBe(false);
      await expect(grant(user)).rejects.toThrow(/explicitly denied/);

      const second = await person();
      await grant(second.user);
      second.user.status = UserStatus.SUSPENDED;
      await second.user.save();
      expect(await owns(second.user)).toBe(false);
    });
  });

  describe('inside a REST request', () => {
    const principal = (user: User, tenantId: string, fields = {}) => ({
      userId: user.id,
      tenantId,
      callerKind: 'user',
      permissions: new Set<string>(),
      ...fields,
    });

    it('lets a user in another tenant be the installation owner', async () => {
      const { user } = await person();
      await grant(user);
      request.principal = principal(user, other);
      expect(await owns(user)).toBe(true);
      expect(await can(user, INSTALLATION_OWNER_PERMISSION, main, { db })).toBe(
        true,
      );
    });

    it('keeps an agent, a token or an unstated caller capped', async () => {
      const { user } = await person();
      await grant(user);
      for (const callerKind of ['agent', 'service', null]) {
        request.principal = principal(user, other, { callerKind });
        expect(await owns(user)).toBe(false);
      }
      request.principal = principal(user, main);
      expect(await owns(user)).toBe(false);
      request.principal = principal(user, main, {
        permissions: new Set([INSTALLATION_OWNER_PERMISSION]),
      });
      expect(await owns(user)).toBe(true);
    });

    it('adds nothing, and does not cap a check about somebody else', async () => {
      const owner = await person();
      const caller = await person();
      await grant(owner.user);
      request.principal = principal(caller.user, main, {
        permissions: new Set([INSTALLATION_OWNER_PERMISSION]),
      });
      expect(await owns(caller.user)).toBe(false);
      expect(await owns(owner.user)).toBe(true);
    });
  });

  describe('granting', () => {
    it('refuses everyone who is not an active member of the main tenant', async () => {
      const outsider = await person(other);
      await expect(grant(outsider.user)).rejects.toThrow(/active member/);
      const { user, membership } = await person();
      membership.status = MembershipStatus.PENDING;
      await membership.save();
      await expect(grant(user)).rejects.toThrow(/active member/);
      user.status = UserStatus.SUSPENDED;
      await user.save();
      await expect(grant(user)).rejects.toThrow(/active person/);
      await expect(grant(user, randomUUID())).rejects.toThrow(/main tenant/);
      await expect(
        grantInstallationOwner(db, { userId: user.id as string }),
      ).rejects.toThrow(/No main tenant/);
      expect(
        await permissions.findBySlug(INSTALLATION_OWNER_PERMISSION),
      ).toBeNull();
    });

    it('is not spread to the owner role by a later reseed', async () => {
      const granted = await person();
      const other = await person();
      await grant(granted.user);
      await roles.seedSystemRoles({ seedPermissions: true });
      expect(await owns(other.user)).toBe(false);
      await overrides.removeOverride(
        granted.membership.id as string,
        await permission(INSTALLATION_OWNER_PERMISSION),
      );
      expect(await owns(granted.user)).toBe(false);
    });

    it('locks overrides before reading, so a concurrent denial survives', async () => {
      const { user } = await person();
      const statements: string[] = [];
      const recording = (target: DatabaseInterface): DatabaseInterface =>
        new Proxy(target, {
          get(source, key) {
            const value = Reflect.get(source, key, source);
            if (key === 'transaction') {
              return (run: (tx: DatabaseInterface) => Promise<unknown>) =>
                value.call(source, (tx: DatabaseInterface) =>
                  run(recording(tx)),
                );
            }
            if (typeof value !== 'function') return value;
            return (...args: unknown[]) => {
              if (typeof args[0] === 'string') statements.push(args[0]);
              return value.apply(source, args);
            };
          },
        });
      await grantInstallationOwner(recording(db), {
        userId: user.id as string,
        mainTenantId: main,
      });
      expect(await owns(user)).toBe(true);
      if (process.env.SMRT_TEST_PGLITE === '1') {
        expect(statements[0]).toMatch(/^LOCK TABLE membership_overrides/);
      }
    });

    it('reaches the built-in owner role, never admin or a wildcard role, once registered', async () => {
      const unregister = registerPermissionDefinitions([
        INSTALLATION_OWNER_PERMISSION_DEFINITION,
      ]);
      try {
        const owner = await person();
        const admin = await person(main, adminRoleId);
        await roles.seedSystemRoles({ seedPermissions: true });
        const custom = await roles.create({
          slug: 'owner',
          name: 'Tenant-made owner',
          tenantId: main,
        });
        const grants = await RolePermissionCollection.create({ db });
        await grants.seedRolePermissions(
          { owner: ['*', 'installation.*'] },
          { tenantId: main },
        );
        const minted = await person(main, custom.id as string);
        expect(await owns(owner.user)).toBe(true);
        expect(await owns(admin.user)).toBe(false);
        expect(await owns(minted.user)).toBe(false);
      } finally {
        unregister();
      }
    });
  });
});
