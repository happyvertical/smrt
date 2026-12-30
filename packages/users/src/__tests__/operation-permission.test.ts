import { randomUUID } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SmrtCollection, SmrtObject, smrt } from '@happyvertical/smrt-core';
import { withSystemContext, withTenant } from '@happyvertical/smrt-tenancy';
import { getDatabase } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../models/index.js';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { PermissionCollection } from '../collections/PermissionCollection.js';
import { ResourceGrantCollection } from '../collections/ResourceGrantCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import {
  DEFAULT_ROLE_PERMISSION_PATTERNS,
  RolePermissionCollection,
} from '../collections/RolePermissionCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import type { Tenant } from '../models/Tenant.js';
import type { User } from '../models/User.js';
import { registerPermissionDefinitions as registerPortableMetadata } from '../permission-registry.js';
import {
  assertOperationPermission,
  checkResourceOperationPermission,
  checkResourceOperationPermissions,
  deriveOperationPermissionSlug,
  hasOperationPermission,
  OperationPermissionError,
  PermissionCatalogService,
  ResourceGrantService,
  registerPermissionDefinitions,
  syncPermissionCatalog,
} from '../services/index.js';
import { MembershipStatus } from '../types/index.js';

@smrt({
  api: { include: ['list', 'create', 'update'] },
  collection: 'operation_permission_records',
})
class OperationPermissionRecord extends SmrtObject {
  title: string = '';
}

class OperationPermissionRecordCollection extends SmrtCollection<OperationPermissionRecord> {
  static readonly _itemClass = OperationPermissionRecord;
}

interface ActorFixture {
  tenant: Tenant;
  user: User;
}

describe('operation permission guards', () => {
  let dbPath: string;
  let options: { db: { type: 'sqlite'; url: string } };
  let users: UserCollection;
  let tenants: TenantCollection;
  let roles: RoleCollection;
  let memberships: MembershipCollection;
  let permissions: PermissionCollection;
  let rolePermissions: RolePermissionCollection;
  const cleanupFns: Array<() => void> = [];

  async function createActor(permissionSlugs: string[]): Promise<ActorFixture> {
    await syncPermissionCatalog(options);

    const user = await users.create({
      email: `operation-${randomUUID()}@example.com`,
    });
    await user.save();

    const tenant = await tenants.create({ name: `Tenant ${randomUUID()}` });
    await tenant.save();

    const role = await roles.create({
      name: `Role ${randomUUID()}`,
      slug: `role-${randomUUID()}`,
    });
    await role.save();

    if (!role.id || !user.id || !tenant.id) {
      throw new Error('Expected persisted test records to have ids.');
    }

    for (const slug of permissionSlugs) {
      const permission = await permissions.findBySlug(slug);
      if (!permission?.id) {
        throw new Error(`Expected synced permission '${slug}'.`);
      }
      await rolePermissions.addPermission(role.id, permission.id);
    }

    const membership = await memberships.create({
      roleId: role.id,
      tenantId: tenant.id,
      userId: user.id,
    });
    await membership.save();

    return { tenant, user };
  }

  async function slugsForRole(roleSlug: string): Promise<string[]> {
    const role = await roles.findBySlug(roleSlug);
    if (!role?.id) {
      throw new Error(`Expected role '${roleSlug}' to exist.`);
    }

    const permissionIds = await rolePermissions.getPermissionIds(role.id);
    const permissionMap = await permissions.findByIds(permissionIds);
    return Array.from(permissionMap.values())
      .map((permission) => permission.slug ?? '')
      .filter(Boolean)
      .sort();
  }

  const authorityCreateSlugs = [
    'groupmembers.create',
    'grouproles.create',
    'groups.create',
    'membershipoverrides.create',
    'memberships.create',
    'permissions.create',
    'rolepermissions.create',
    'roles.create',
    'sessions.create',
    'tenantguestgrants.create',
    'tenantpermissionoverrides.create',
    'tenants.create',
    'users.create',
    'usersmagiclinktokens.create',
  ];

  beforeEach(async () => {
    dbPath = join(tmpdir(), `smrt-operation-permission-${randomUUID()}.db`);
    options = { db: { type: 'sqlite', url: dbPath } };
    users = await UserCollection.create(options);
    tenants = await TenantCollection.create(options);
    roles = await RoleCollection.create(options);
    memberships = await MembershipCollection.create(options);
    permissions = await PermissionCollection.create(options);
    rolePermissions = await RolePermissionCollection.create(options);
  });

  afterEach(() => {
    while (cleanupFns.length > 0) {
      cleanupFns.pop()?.();
    }

    if (existsSync(dbPath)) {
      rmSync(dbPath, { force: true });
    }
  });

  it('does not grant an actual member authority by registering portable metadata or syncing its catalog', async () => {
    cleanupFns.push(
      registerPortableMetadata([
        {
          slug: 'portable_registry_records.read',
          name: 'Portable registry record read',
        },
      ]),
    );
    const actor = await createActor([]);
    expect(
      await permissions.findBySlug('portable_registry_records.read'),
    ).toBeDefined();
    await expect(
      assertOperationPermission({
        ...options,
        collection: 'portable_registry_records',
        action: 'get',
        tenantId: actor.tenant.id,
        userId: actor.user.id,
        allowSystemContextBypass: false,
        allowSuperAdminBypass: false,
      }),
    ).rejects.toMatchObject({
      decision: {
        allowed: false,
        reason: 'permission_denied',
        permission: 'portable_registry_records.read',
      },
    });
  });

  it('derives operation slugs from strings, classes, instances, and collections', async () => {
    const collection =
      await OperationPermissionRecordCollection.create(options);
    const record = new OperationPermissionRecord();
    const catalog = PermissionCatalogService.create().getCatalog();

    expect(
      deriveOperationPermissionSlug('operation_permission_records', 'update'),
    ).toBe('operation_permission_records.update');
    expect(
      deriveOperationPermissionSlug(OperationPermissionRecord, 'list'),
    ).toBe('operation_permission_records.read');
    expect(deriveOperationPermissionSlug(record, 'get')).toBe(
      'operation_permission_records.read',
    );
    expect(deriveOperationPermissionSlug(collection, 'create')).toBe(
      'operation_permission_records.create',
    );
    expect(catalog.permissions.map((permission) => permission.slug)).toContain(
      'operation_permission_records.read',
    );
  });

  it('authorizes against an explicit permissionSet instead of re-resolving live RBAC', async () => {
    // Live RBAC grants update for this actor.
    const holder = await createActor(['operation_permission_records.update']);

    // In-set → allowed (no live resolve needed).
    const allowed = await assertOperationPermission({
      ...options,
      action: 'update',
      collection: 'operation_permission_records',
      tenantId: holder.tenant.id,
      userId: holder.user.id,
      permissionSet: new Set(['operation_permission_records.update']),
    });
    expect(allowed).toMatchObject({
      allowed: true,
      reason: 'permission_granted',
    });

    // Not in the (empty) published set → DENIED, even though live RBAC grants
    // it. The published snapshot is authoritative, so an RLS-off gate matches
    // what the RLS session would enforce for the same context.
    await expect(
      assertOperationPermission({
        ...options,
        action: 'update',
        collection: 'operation_permission_records',
        tenantId: holder.tenant.id,
        userId: holder.user.id,
        permissionSet: new Set<string>(),
      }),
    ).rejects.toThrow(OperationPermissionError);

    // A readonly array is accepted too.
    await expect(
      assertOperationPermission({
        ...options,
        action: 'update',
        collection: 'operation_permission_records',
        tenantId: holder.tenant.id,
        userId: holder.user.id,
        permissionSet: [] as readonly string[],
      }),
    ).rejects.toThrow(OperationPermissionError);
  });

  it('requires an exact live resource grant after tenant permission (#3018)', async () => {
    const actor = await createActor(['operation_permission_records.update']);
    const tenantId = actor.tenant.id;
    const userId = actor.user.id;
    if (!tenantId || !userId) throw new Error('Expected persisted actor ids.');
    const resourceType = 'construction-project';
    const grants = await ResourceGrantCollection.create(options);
    const grant = await grants.create({
      tenantId,
      userId,
      resourceType,
      resourceId: 'project-a',
      permission: 'operation_permission_records.update',
    });
    await grant.save();
    const base = {
      ...options,
      collection: 'operation_permission_records',
      action: 'update',
      tenantId,
      userId,
      verifyResource: async (resource: { tenantId: string }) =>
        resource.tenantId === tenantId,
    };
    await expect(
      checkResourceOperationPermission({
        ...base,
        resource: {
          tenantId,
          resourceType,
          resourceId: 'project-a',
        },
      }),
    ).resolves.toMatchObject({ allowed: true });
    await expect(
      checkResourceOperationPermission({
        ...base,
        resource: {
          tenantId,
          resourceType,
          resourceId: 'project-b',
        },
      }),
    ).resolves.toMatchObject({
      allowed: false,
      reason: 'resource_grant_missing',
    });
    const explicitDeny = await grants.create({
      tenantId,
      userId,
      resourceType,
      resourceId: 'project-a',
      permission: 'operation_permission_records.update',
      effect: 'deny',
    });
    await explicitDeny.save();
    await expect(
      checkResourceOperationPermission({
        ...base,
        resource: { tenantId, resourceType, resourceId: 'project-a' },
      }),
    ).resolves.toMatchObject({
      allowed: false,
      reason: 'resource_grant_denied',
    });
    await explicitDeny.delete();
    await expect(
      checkResourceOperationPermission({
        ...base,
        resource: {
          tenantId: 'other-tenant',
          resourceType,
          resourceId: 'project-a',
        },
      }),
    ).resolves.toMatchObject({
      allowed: false,
      reason: 'resource_not_verified',
    });
    grant.revokedAt = new Date().toISOString();
    await grant.save();
    await expect(
      checkResourceOperationPermission({
        ...base,
        resource: {
          tenantId,
          resourceType,
          resourceId: 'project-a',
        },
      }),
    ).resolves.toMatchObject({
      allowed: false,
      reason: 'resource_grant_missing',
    });
  });

  it('invalidates delegated grants when an ancestor is revoked (#3018)', async () => {
    const actor = await createActor(['operation_permission_records.update']);
    const tenantId = actor.tenant.id;
    const userId = actor.user.id;
    if (!tenantId || !userId) throw new Error('Expected persisted actor ids.');
    const grants = await ResourceGrantCollection.create(options);
    const parent = await grants.create({
      tenantId,
      userId,
      resourceType: 'construction-project',
      resourceId: 'project-a',
      permission: 'operation_permission_records.update',
      canDelegate: true,
    });
    await parent.save();
    const child = await grants.create({
      tenantId,
      userId,
      resourceType: 'construction-project',
      resourceId: 'project-a',
      permission: 'operation_permission_records.update',
      parentGrantId: parent.id,
    });
    await child.save();
    const guard = () =>
      checkResourceOperationPermission({
        ...options,
        collection: 'operation_permission_records',
        action: 'update',
        tenantId,
        userId,
        verifyResource: () => true,
        resource: {
          tenantId,
          resourceType: 'construction-project',
          resourceId: 'project-a',
        },
      });
    await expect(guard()).resolves.toMatchObject({ allowed: true });
    parent.revokedAt = new Date().toISOString();
    await parent.save();
    await expect(guard()).resolves.toMatchObject({
      allowed: false,
      reason: 'resource_grant_missing',
    });
  });

  it('decides several resources as one by one, in a fixed number of queries (#6675)', async () => {
    const actor = await createActor(['operation_permission_records.update']);
    const tenantId = actor.tenant.id as string;
    const userId = actor.user.id as string;
    const resourceType = 'construction-project';
    const permission = 'operation_permission_records.update';
    const grants = await ResourceGrantCollection.create(options);
    const grant = async (
      resourceId: string,
      extra: Record<string, unknown> = {},
    ) => {
      const row = await grants.create({
        tenantId,
        userId,
        resourceType,
        resourceId,
        permission,
        ...extra,
      });
      await row.save();
      return row;
    };
    await grant('granted');
    await grant('denied');
    await grant('denied', { effect: 'deny' });
    const root = await grant('delegated', { canDelegate: true });
    await grant('chained', { parentGrantId: root.id });
    const revoked = await grant('elsewhere', {
      canDelegate: true,
      revokedAt: new Date().toISOString(),
    });
    await grant('orphaned', { parentGrantId: revoked.id });
    const base = {
      ...options,
      collection: 'operation_permission_records',
      action: 'update',
      tenantId,
      userId,
      verifyResource: ({ resourceId }: { resourceId: string }) =>
        resourceId !== 'unverified',
    };
    const ids = [
      'missing',
      'granted',
      'unverified',
      'denied',
      'chained',
      'orphaned',
      'granted',
    ];
    const resources = ids.map((resourceId) => ({
      tenantId,
      resourceType,
      resourceId,
    }));
    const together = await checkResourceOperationPermissions({
      ...base,
      resources,
    });
    expect(together.map(({ reason }) => reason)).toEqual([
      'resource_grant_missing',
      'resource_grant_allowed',
      'resource_not_verified',
      'resource_grant_denied',
      'resource_grant_allowed',
      'resource_grant_missing',
      'resource_grant_allowed',
    ]);
    for (const [index, resource] of resources.entries()) {
      const alone = await checkResourceOperationPermission({
        ...base,
        resource,
      });
      expect(alone.reason).toBe(together[index].reason);
      expect(alone.grant?.id).toBe(together[index].grant?.id);
    }

    const list = vi.spyOn(ResourceGrantCollection.prototype, 'list');
    const reads = async (count: number) => {
      list.mockClear();
      await checkResourceOperationPermissions({
        ...base,
        resources: Array.from({ length: count }, (_, i) => ({
          tenantId,
          resourceType,
          resourceId: `project-${i}`,
        })),
      });
      return list.mock.calls.length;
    };
    const few = await reads(1);
    expect(few).toBeGreaterThan(0);
    expect(await reads(60)).toBe(few);
    list.mockRestore();

    expect(
      await checkResourceOperationPermissions({ ...base, resources: [] }),
    ).toEqual([]);
    await expect(
      checkResourceOperationPermissions({
        ...base,
        resources: [resources[0], { ...resources[0], resourceType: 'other' }],
      }),
    ).rejects.toThrow('one tenant and one type');
  });

  it('decides each kind of resource grant as expected (#6675)', async () => {
    const actor = await createActor(['operation_permission_records.update']);
    const other = await createActor(['operation_permission_records.update']);
    const tenantId = actor.tenant.id as string;
    const userId = actor.user.id as string;
    const resourceType = 'construction-project';
    const permission = 'operation_permission_records.update';
    const grants = await ResourceGrantCollection.create(options);
    const grant = async (
      resourceId: string,
      extra: Record<string, unknown> = {},
    ): Promise<string> => {
      const row = await grants.create({
        tenantId,
        userId,
        resourceType,
        resourceId,
        permission,
        canDelegate: true,
        ...extra,
      });
      await row.save();
      return row.id as string;
    };
    const chain = async (resourceId: string, ancestors: number) => {
      let parentGrantId: string | null = null;
      for (let i = 0; i < ancestors; i++)
        parentGrantId = await grant(`ancestor-${resourceId}`, {
          parentGrantId,
          // One row per link under the natural key of a grant.
          userId: (await createActor([])).user.id,
        });
      await grant(resourceId, { parentGrantId });
    };
    const revokedAt = new Date().toISOString();
    const deny = { effect: 'deny' };

    await grant('granted');
    await grant('deny-only', deny);
    await grant('grant-and-deny');
    await grant('grant-and-deny', deny);
    await grant('revoked', { revokedAt });
    await grant('grant-and-revoked-deny');
    await grant('grant-and-revoked-deny', { ...deny, revokedAt });
    await grant('revoked-parent', {
      parentGrantId: await grant('above-1', { revokedAt }),
    });
    await grant('revoked-grandparent', {
      parentGrantId: await grant('above-2', {
        parentGrantId: await grant('above-3', { revokedAt }),
      }),
    });
    await grant('grant-and-deny-of-revoked-parent');
    await grant('grant-and-deny-of-revoked-parent', {
      ...deny,
      parentGrantId: await grant('above-4', { revokedAt }),
    });
    await chain('eight-ancestors', 8);
    await chain('nine-ancestors', 9);
    await grant('*');
    await grant('wildcard-permission', { permission: '*' });
    await grant('collection-wildcard-permission', {
      permission: 'operation_permission_records.*',
    });
    await grant('other-permission', {
      permission: 'operation_permission_records.read',
    });
    await grant('other-type', { resourceType: 'site' });
    await grant('other-user', { userId: other.user.id });
    await grant('other-tenant', { tenantId: other.tenant.id });

    const [yes, none, denied] = [
      'resource_grant_allowed',
      'resource_grant_missing',
      'resource_grant_denied',
    ];
    const expected: Record<string, string> = {
      granted: yes,
      'deny-only': denied,
      'grant-and-deny': denied,
      revoked: none,
      'grant-and-revoked-deny': yes,
      'revoked-parent': none,
      'revoked-grandparent': none,
      'grant-and-deny-of-revoked-parent': yes,
      'eight-ancestors': yes,
      'nine-ancestors': none,
      'covered-by-no-wildcard': none,
      'wildcard-permission': none,
      'collection-wildcard-permission': none,
      'other-permission': none,
      'other-type': none,
      'other-user': none,
      'other-tenant': none,
    };
    const base = {
      ...options,
      collection: 'operation_permission_records',
      action: 'update',
      tenantId,
      userId,
      verifyResource: () => true,
    };
    const resources = Object.keys(expected).map((resourceId) => ({
      tenantId,
      resourceType,
      resourceId,
    }));
    const table = (decisions: Array<{ allowed: boolean; reason: string }>) =>
      Object.fromEntries(
        decisions.map(({ allowed, reason }, index) => {
          expect(allowed).toBe(reason === yes);
          return [resources[index].resourceId, reason];
        }),
      );
    const alone = [];
    for (const resource of resources)
      alone.push(await checkResourceOperationPermission({ ...base, resource }));
    expect(table(alone)).toEqual(expected);
    expect(
      table(await checkResourceOperationPermissions({ ...base, resources })),
    ).toEqual(expected);

    // Without the tenant permission no grant opens anything.
    const outsider = await createActor([]);
    for (const { reason } of await checkResourceOperationPermissions({
      ...base,
      userId: outsider.user.id,
      resources,
    }))
      expect(reason).toBe('tenant_permission_denied');
    // A failed resolution denies as well, and says so.
    const [failed] = await checkResourceOperationPermissions({
      ...base,
      resolver: {
        hasPermission: async () => {
          throw new Error('lost');
        },
      } as never,
      resources: [resources[0]],
    });
    expect(failed).toMatchObject({
      allowed: false,
      reason: 'tenant_permission_denied',
      error: new Error('lost'),
    });
  });

  it('requires a verified resource and tenant permission to create or revoke grants (#3018)', async () => {
    const actor = await createActor(['operation_permission_records.update']);
    const tenantId = actor.tenant.id;
    const userId = actor.user.id;
    if (!tenantId || !userId) throw new Error('Expected persisted actor ids.');
    const service = new ResourceGrantService(options);
    const grants = await ResourceGrantCollection.create(options);
    const actorOperation = {
      ...options,
      collection: 'operation_permission_records',
      action: 'update',
      tenantId,
      userId,
    };
    const resource = {
      tenantId,
      resourceType: 'construction-project',
      resourceId: 'project-a',
    };
    await expect(
      service.create({
        ...options,
        actor: actorOperation,
        authorization: {
          ...actorOperation,
          resource,
          verifyResource: () => false,
        },
        grant: {
          ...resource,
          userId,
          permission: 'operation_permission_records.update',
        },
      }),
    ).rejects.toThrow('Resource identity was not verified.');
    const grant = await service.create({
      ...options,
      actor: actorOperation,
      authorization: {
        ...actorOperation,
        resource,
        verifyResource: () => true,
      },
      grant: {
        ...resource,
        userId,
        permission: 'operation_permission_records.update',
      },
    });
    if (!grant.id) throw new Error('Expected persisted resource grant id.');
    await expect(
      service.revoke(grant.id, {
        actor: actorOperation,
        verifyResource: () => false,
      }),
    ).rejects.toThrow('Resource identity was not verified.');
    const unauthorized = await createActor([]);
    await expect(
      service.revoke(grant.id, {
        actor: {
          ...actorOperation,
          tenantId: unauthorized.tenant.id,
          userId: unauthorized.user.id,
          onDeny: 'return',
        },
        verifyResource: () => true,
      }),
    ).rejects.toThrow(OperationPermissionError);
    expect((await grants.get({ id: grant.id }))?.revokedAt).toBeFalsy();
    await expect(
      service.create({
        ...options,
        actor: {
          ...actorOperation,
          tenantId: unauthorized.tenant.id,
          userId: unauthorized.user.id,
          onDeny: 'return',
        },
        authorization: {
          ...actorOperation,
          resource,
          verifyResource: () => true,
        },
        grant: {
          ...resource,
          userId,
          permission: 'operation_permission_records.update',
        },
      }),
    ).rejects.toThrow(OperationPermissionError);
    expect(
      await grants.findExact(
        tenantId,
        userId,
        resource.resourceType,
        resource.resourceId,
        'operation_permission_records.update',
      ),
    ).toHaveLength(1);
  });

  it('does not let a resource grant survive membership revocation (#3018)', async () => {
    const actor = await createActor(['operation_permission_records.update']);
    const tenantId = actor.tenant.id;
    const userId = actor.user.id;
    if (!tenantId || !userId) throw new Error('Expected persisted actor ids.');
    const grants = await ResourceGrantCollection.create(options);
    await (
      await grants.create({
        tenantId,
        userId,
        resourceType: 'construction-project',
        resourceId: 'project-a',
        permission: 'operation_permission_records.update',
      })
    ).save();
    const guard = () =>
      checkResourceOperationPermission({
        ...options,
        collection: 'operation_permission_records',
        action: 'update',
        tenantId,
        userId,
        verifyResource: () => true,
        resource: {
          tenantId,
          resourceType: 'construction-project',
          resourceId: 'project-a',
        },
      });
    await expect(guard()).resolves.toMatchObject({ allowed: true });
    const membership = await memberships.findByUserAndTenant(userId, tenantId);
    if (!membership) throw new Error('Expected membership.');
    membership.status = MembershipStatus.SUSPENDED;
    await membership.save();
    await expect(guard()).resolves.toMatchObject({
      allowed: false,
      reason: 'tenant_permission_denied',
    });
  });

  it('rejects delegation escalation and malformed parent chains (#3018)', async () => {
    const actor = await createActor(['operation_permission_records.update']);
    const tenantId = actor.tenant.id;
    const userId = actor.user.id;
    if (!tenantId || !userId) throw new Error('Expected persisted actor ids.');
    const grants = await ResourceGrantCollection.create(options);
    const parent = await grants.create({
      tenantId,
      userId,
      resourceType: 'construction-project',
      resourceId: 'project-a',
      permission: 'operation_permission_records.update',
      canDelegate: true,
    });
    await parent.save();
    if (!parent.id) throw new Error('Expected persisted parent grant id.');
    const service = new ResourceGrantService(options);
    const actorOperation = {
      ...options,
      collection: 'operation_permission_records',
      action: 'update',
      tenantId,
      userId,
    };
    const authorization = {
      ...actorOperation,
      resource: {
        tenantId,
        resourceType: 'construction-project',
        resourceId: 'project-b',
      },
      verifyResource: () => true,
    };
    await expect(
      service.create({
        ...options,
        actor: actorOperation,
        authorization,
        grant: {
          ...authorization.resource,
          userId,
          permission: 'operation_permission_records.update',
          parentGrantId: parent.id,
        },
      }),
    ).rejects.toThrow('Delegation parent does not cover this grant.');
    await expect(
      service.create({
        ...options,
        actor: actorOperation,
        authorization: {
          ...actorOperation,
          resource: {
            tenantId,
            resourceType: 'construction-project',
            resourceId: 'project-a',
          },
          verifyResource: () => true,
        },
        grant: {
          tenantId,
          userId,
          resourceType: 'construction-project',
          resourceId: 'project-a',
          permission: 'operation_permission_records.create',
          parentGrantId: parent.id,
        },
      }),
    ).rejects.toThrow('Delegation parent does not cover this grant.');
    parent.parentGrantId = parent.id;
    await parent.save();
    const guard = () =>
      checkResourceOperationPermission({
        ...actorOperation,
        verifyResource: () => true,
        resource: {
          tenantId,
          resourceType: 'construction-project',
          resourceId: 'project-a',
        },
      });
    await expect(guard()).resolves.toMatchObject({
      allowed: false,
      reason: 'resource_grant_missing',
    });
  });

  it('fails closed for a delegation chain deeper than eight ancestors (#3018)', async () => {
    const actor = await createActor(['operation_permission_records.update']);
    const tenantId = actor.tenant.id;
    const userId = actor.user.id;
    if (!tenantId || !userId) throw new Error('Expected persisted actor ids.');
    const grants = await ResourceGrantCollection.create(options);
    let parentGrantId: string | undefined;
    for (let index = 0; index < 10; index += 1) {
      const ancestor =
        index === 9
          ? undefined
          : await users.create({
              email: `resource-grant-ancestor-${index}-${randomUUID()}@example.com`,
            });
      await ancestor?.save();
      if (ancestor && !ancestor.id)
        throw new Error('Expected persisted ancestor id.');
      const grant = await grants.create({
        tenantId,
        // Only the deepest record belongs to the actor. Its ancestors still
        // have to be valid even though they are not independently usable by
        // this actor.
        userId: ancestor?.id ?? userId,
        resourceType: 'construction-project',
        resourceId: 'project-a',
        permission: 'operation_permission_records.update',
        canDelegate: true,
        parentGrantId,
      });
      await grant.save();
      parentGrantId = grant.id;
    }
    await expect(
      checkResourceOperationPermission({
        ...options,
        collection: 'operation_permission_records',
        action: 'update',
        tenantId,
        userId,
        verifyResource: () => true,
        resource: {
          tenantId,
          resourceType: 'construction-project',
          resourceId: 'project-a',
        },
      }),
    ).resolves.toMatchObject({
      allowed: false,
      reason: 'resource_grant_missing',
    });
  });

  it('fails closed for an orphaned persisted delegation grant (#3018)', async () => {
    const actor = await createActor(['operation_permission_records.update']);
    const tenantId = actor.tenant.id;
    const userId = actor.user.id;
    if (!tenantId || !userId) throw new Error('Expected persisted actor ids.');
    const grants = await ResourceGrantCollection.create(options);
    const orphan = await grants.create({
      tenantId,
      userId,
      resourceType: 'construction-project',
      resourceId: 'project-a',
      permission: 'operation_permission_records.update',
    });
    await orphan.save();
    if (!orphan.id) throw new Error('Expected persisted grant id.');
    // Simulate stale/corrupt historical data that pre-dates the FK; the guard
    // must still reject it rather than treating the unresolved parent as root.
    const db = await getDatabase(options.db);
    await db.query('PRAGMA foreign_keys = OFF');
    await db.query(
      'UPDATE resource_grants SET parent_grant_id = ? WHERE id = ?',
      randomUUID(),
      orphan.id,
    );
    await db.query('PRAGMA foreign_keys = ON');
    await expect(
      checkResourceOperationPermission({
        ...options,
        collection: 'operation_permission_records',
        action: 'update',
        tenantId,
        userId,
        verifyResource: () => true,
        resource: {
          tenantId,
          resourceType: 'construction-project',
          resourceId: 'project-a',
        },
      }),
    ).resolves.toMatchObject({
      allowed: false,
      reason: 'resource_grant_missing',
    });
  });

  it('allows holders and denies non-holders fail-closed', async () => {
    const holder = await createActor(['operation_permission_records.update']);
    const nonHolder = await createActor([]);

    const decision = await assertOperationPermission({
      ...options,
      action: 'update',
      collection: 'operation_permission_records',
      tenantId: holder.tenant.id,
      userId: holder.user.id,
    });
    expect(decision).toMatchObject({
      allowed: true,
      permission: 'operation_permission_records.update',
      reason: 'permission_granted',
    });
    await expect(
      hasOperationPermission({
        ...options,
        action: 'update',
        collection: OperationPermissionRecord,
        tenantId: holder.tenant.id,
        userId: holder.user.id,
      }),
    ).resolves.toBe(true);

    let thrown: unknown;
    try {
      await assertOperationPermission({
        ...options,
        action: 'update',
        collection: 'operation_permission_records',
        tenantId: nonHolder.tenant.id,
        userId: nonHolder.user.id,
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(OperationPermissionError);
    expect((thrown as OperationPermissionError).decision).toMatchObject({
      allowed: false,
      permission: 'operation_permission_records.update',
      reason: 'permission_denied',
    });
  });

  it('resolves opt-in ancestor authority when guarding with the resource tenant id (#1866)', async () => {
    await syncPermissionCatalog(options);

    const root = await tenants.create({ name: `Network ${randomUUID()}` });
    await root.save();
    const child = await tenants.createChild(root.id!, {
      name: `Publication ${randomUUID()}`,
    });

    const permission = await permissions.findBySlug(
      'operation_permission_records.update',
    );
    if (!permission?.id) {
      throw new Error('Expected synced operation permission.');
    }

    const flaggedAdminRole = await roles.create({
      name: `Network Admin ${randomUUID()}`,
      inheritsToDescendants: true,
    });
    await flaggedAdminRole.save();
    await rolePermissions.addPermission(flaggedAdminRole.id!, permission.id);

    // The unflagged role holds the SAME permission: possession at the root is
    // not enough, the role itself must opt in to descendant inheritance.
    const unflaggedMemberRole = await roles.create({
      name: `Member ${randomUUID()}`,
    });
    await unflaggedMemberRole.save();
    await rolePermissions.addPermission(unflaggedMemberRole.id!, permission.id);

    const rootAdmin = await users.create({
      email: `root-admin-${randomUUID()}@example.com`,
    });
    await rootAdmin.save();
    await (
      await memberships.create({
        roleId: flaggedAdminRole.id,
        tenantId: root.id,
        userId: rootAdmin.id,
      })
    ).save();

    const rootMember = await users.create({
      email: `root-member-${randomUUID()}@example.com`,
    });
    await rootMember.save();
    await (
      await memberships.create({
        roleId: unflaggedMemberRole.id,
        tenantId: root.id,
        userId: rootMember.id,
      })
    ).save();

    const unrelatedRoot = await tenants.create({
      name: `Unrelated Network ${randomUUID()}`,
    });
    await unrelatedRoot.save();
    const unrelatedAdmin = await users.create({
      email: `unrelated-admin-${randomUUID()}@example.com`,
    });
    await unrelatedAdmin.save();
    await (
      await memberships.create({
        roleId: flaggedAdminRole.id,
        tenantId: unrelatedRoot.id,
        userId: unrelatedAdmin.id,
      })
    ).save();

    // Flagged root admin passes for a child resource tenant even with the
    // super-admin bypass suppressed — authority follows the hierarchy.
    const adminDecision = await assertOperationPermission({
      ...options,
      action: 'update',
      allowSuperAdminBypass: false,
      collection: 'operation_permission_records',
      tenantId: child.id,
      userId: rootAdmin.id,
    });
    expect(adminDecision).toMatchObject({
      allowed: true,
      permission: 'operation_permission_records.update',
      reason: 'permission_granted',
    });

    const memberDecision = await assertOperationPermission({
      ...options,
      action: 'update',
      allowSuperAdminBypass: false,
      collection: 'operation_permission_records',
      onDeny: 'return',
      tenantId: child.id,
      userId: rootMember.id,
    });
    expect(memberDecision).toMatchObject({
      allowed: false,
      reason: 'permission_denied',
    });

    const unrelatedDecision = await assertOperationPermission({
      ...options,
      action: 'update',
      allowSuperAdminBypass: false,
      collection: 'operation_permission_records',
      onDeny: 'return',
      tenantId: child.id,
      userId: unrelatedAdmin.id,
    });
    expect(unrelatedDecision).toMatchObject({
      allowed: false,
      reason: 'permission_denied',
    });
  });

  it('returns a structured deny for unknown catalog operations', async () => {
    const actor = await createActor(['operation_permission_records.update']);

    const decision = await assertOperationPermission({
      ...options,
      action: 'destroy',
      collection: 'operation_permission_records',
      onDeny: 'return',
      tenantId: actor.tenant.id,
      userId: actor.user.id,
    });

    expect(decision).toMatchObject({
      allowed: false,
      permission: 'operation_permission_records.destroy',
      reason: 'unknown_permission',
    });
  });

  it('honors system and super-admin bypass signals and lets callers suppress super-admin bypass', async () => {
    const actor = await createActor([]);
    const tenantId = actor.tenant.id;
    if (!tenantId) {
      throw new Error('Expected test tenant to have an id.');
    }

    await withSystemContext(async () => {
      const decision = await assertOperationPermission({
        ...options,
        action: 'update',
        collection: 'operation_permission_records',
      });

      expect(decision).toMatchObject({
        allowed: true,
        permission: 'operation_permission_records.update',
        reason: 'system_context_bypass',
      });
    });

    await withTenant({ superAdminBypass: true, tenantId }, async () => {
      const allowed = await assertOperationPermission({
        ...options,
        action: 'update',
        collection: 'operation_permission_records',
        tenantId: actor.tenant.id,
        userId: actor.user.id,
      });
      expect(allowed).toMatchObject({
        allowed: true,
        permission: 'operation_permission_records.update',
        reason: 'super_admin_bypass',
      });

      const suppressed = await assertOperationPermission({
        ...options,
        action: 'update',
        allowSuperAdminBypass: false,
        collection: 'operation_permission_records',
        onDeny: 'return',
        tenantId: actor.tenant.id,
        userId: actor.user.id,
      });
      expect(suppressed).toMatchObject({
        allowed: false,
        permission: 'operation_permission_records.update',
        reason: 'permission_denied',
      });
    });
  });

  it('seeds default role permissions from catalog patterns idempotently', async () => {
    await roles.seedSystemRoles();

    const first = await rolePermissions.seedRolePermissions();
    expect(first.added.admin).toContain('operation_permission_records.update');
    expect(first.added.owner).toContain('operation_permission_records.update');
    expect(first.added.member).toContain('operation_permission_records.create');
    expect(first.added.member).not.toContain(
      'operation_permission_records.update',
    );
    for (const slug of authorityCreateSlugs) {
      expect(first.added.owner).toContain(slug);
      expect(first.added.member).not.toContain(slug);
    }
    expect(first.added.viewer).toContain('operation_permission_records.read');
    expect(first.added.viewer).not.toContain(
      'operation_permission_records.create',
    );

    const adminSlugs = await slugsForRole('admin');
    const memberSlugs = await slugsForRole('member');
    const viewerSlugs = await slugsForRole('viewer');
    expect(adminSlugs).toContain('operation_permission_records.update');
    for (const slug of authorityCreateSlugs) {
      expect(adminSlugs).toContain(slug);
      expect(memberSlugs).not.toContain(slug);
    }
    expect(viewerSlugs).toContain('operation_permission_records.read');
    expect(viewerSlugs).not.toContain('operation_permission_records.create');
    expect(viewerSlugs).not.toContain('operation_permission_records.update');

    const second = await rolePermissions.seedRolePermissions();
    expect(Object.values(second.added).flat()).toEqual([]);
    expect(second.unchanged.admin).toContain(
      'operation_permission_records.update',
    );

    const unregister = registerPermissionDefinitions([
      {
        category: 'campaigns',
        name: 'Approve Campaigns',
        slug: 'campaigns.approve',
      },
    ]);
    cleanupFns.push(unregister);

    const third = await rolePermissions.seedRolePermissions();
    expect(third.added.admin).toContain('campaigns.approve');
    expect(third.added.owner).toContain('campaigns.approve');
    expect(third.added.viewer).not.toContain('campaigns.approve');
  });

  it('default-grants registered self-personalization permissions to every system role', async () => {
    const unregister = registerPermissionDefinitions([
      {
        category: 'fields',
        name: 'Personalize Field Policies',
        slug: 'fields.policy.personalize',
      },
    ]);
    cleanupFns.push(unregister);

    await roles.seedSystemRoles();
    const seeded = await rolePermissions.seedRolePermissions();

    for (const role of ['owner', 'admin', 'member', 'viewer']) {
      expect(seeded.added[role]).toContain('fields.policy.personalize');
    }
  });

  it('default-grants the preference personalization slugs once registered (#3727)', async () => {
    const unregister = registerPermissionDefinitions([
      {
        category: 'preferences',
        name: 'Personalize Overviews',
        slug: 'overviews.personalize',
      },
      {
        category: 'preferences',
        name: 'Personalize Shell Layout',
        slug: 'shell.personalize',
      },
    ]);
    cleanupFns.push(unregister);

    await roles.seedSystemRoles();
    const seeded = await rolePermissions.seedRolePermissions();

    for (const role of ['owner', 'admin', 'member', 'viewer']) {
      expect(seeded.added[role]).toContain('overviews.personalize');
      expect(seeded.added[role]).toContain('shell.personalize');
    }
    // An unregistered self-personalization slug is never reported unmatched.
    expect(seeded.unmatchedPatterns.viewer ?? []).not.toContain(
      'fields.policy.personalize',
    );
  });

  it('never injects the built-in self-personalization grant into a custom role matrix', async () => {
    const unregister = registerPermissionDefinitions([
      {
        category: 'fields',
        name: 'Personalize Field Policies',
        slug: 'fields.policy.personalize',
      },
    ]);
    cleanupFns.push(unregister);

    await roles.seedSystemRoles();
    const auditor = await roles.create({ name: 'Auditor', slug: 'auditor' });
    await auditor.save();

    const seeded = await rolePermissions.seedRolePermissions({
      ...DEFAULT_ROLE_PERMISSION_PATTERNS,
      auditor: ['operation_permission_records.read'],
    });
    expect(seeded.matched.auditor).not.toContain('fields.policy.personalize');
    expect(await slugsForRole('auditor')).not.toContain(
      'fields.policy.personalize',
    );
  });

  it('upgrades existing built-in roles with the registered personalization grant only', async () => {
    await roles.seedSystemRoles();
    await rolePermissions.seedRolePermissions();
    const auditor = await roles.create({ name: 'Auditor', slug: 'auditor' });
    await auditor.save();
    const tenant = await tenants.create({ name: 'Tenant role collision' });
    await tenant.save();
    if (!tenant.id) throw new Error('Expected a persisted tenant id.');
    const tenantViewer = await roles.create({
      name: 'Tenant Viewer',
      slug: 'viewer',
      tenantId: tenant.id,
      context: tenant.id,
    });
    await tenantViewer.save();
    const tenantMember = await roles.create({
      name: 'Tenant Member',
      slug: 'member',
      tenantId: tenant.id,
      context: tenant.id,
    });
    await tenantMember.save();

    const unregister = registerPermissionDefinitions([
      {
        category: 'fields',
        name: 'Personalize Field Policies',
        slug: 'fields.policy.personalize',
      },
    ]);
    cleanupFns.push(unregister);

    const tenantSeeded = await rolePermissions.seedRolePermissions(
      {
        member: DEFAULT_ROLE_PERMISSION_PATTERNS.member,
        viewer: DEFAULT_ROLE_PERMISSION_PATTERNS.viewer,
      },
      { tenantId: tenant.id },
    );
    for (const role of ['member', 'viewer']) {
      expect(tenantSeeded.matched[role]).not.toContain(
        'fields.policy.personalize',
      );
    }
    for (const role of [tenantViewer, tenantMember]) {
      if (!role.id) throw new Error('Expected a persisted tenant role id.');
      const permissionIds = await rolePermissions.getPermissionIds(role.id);
      const permissionMap = await permissions.findByIds(permissionIds);
      expect(
        Array.from(permissionMap.values()).map((permission) => permission.slug),
      ).not.toContain('fields.policy.personalize');
    }

    const upgraded =
      await rolePermissions.seedDefaultRolePersonalizationPermissions({
        // A caller may be operating in this tenant, but the upgrade must still
        // target system roles only rather than these colliding custom slugs.
        tenantId: tenant.id,
      });
    for (const role of ['owner', 'admin', 'member', 'viewer']) {
      expect(upgraded.added[role]).toContain('fields.policy.personalize');
      expect(await slugsForRole(role)).toContain('fields.policy.personalize');
    }
    expect(upgraded.added.auditor).toBeUndefined();
    expect(await slugsForRole('auditor')).not.toContain(
      'fields.policy.personalize',
    );
    for (const role of [tenantViewer, tenantMember]) {
      if (!role.id) throw new Error('Expected a persisted tenant role id.');
      const permissionIds = await rolePermissions.getPermissionIds(role.id);
      const permissionMap = await permissions.findByIds(permissionIds);
      expect(
        Array.from(permissionMap.values()).map((permission) => permission.slug),
      ).not.toContain('fields.policy.personalize');
    }
  });

  describe('the reads generated surfaces require', () => {
    const READ = 'operation_permission_records.read';
    const UPDATE = 'operation_permission_records.update';
    const BUILT_IN = ['owner', 'admin', 'member', 'viewer'];

    /** Built-in roles without the read, and a custom role that never had it. */
    async function rolesWithoutTheRead(options: { catalogued: boolean }) {
      await roles.seedSystemRoles({ seedPermissions: true });
      await roles.create({
        slug: 'auditor',
        name: 'Auditor',
        isSystem: true,
        tenantId: null,
      });
      for (const slug of [READ, UPDATE]) {
        const permission = await permissions.findBySlug(slug);
        if (!permission?.id) throw new Error(`Expected ${slug} to be seeded.`);
        for (const name of BUILT_IN) {
          const role = await roles.findSystemRoleBySlug(name);
          await rolePermissions.removePermission(
            role?.id as string,
            permission.id,
          );
        }
        if (!options.catalogued) await permission.delete();
      }
    }

    it('grants a newly catalogued read to every built-in role, the rest to the owner', async () => {
      await rolesWithoutTheRead({ catalogued: false });

      const fresh = await rolePermissions.seedNewCatalogPermissions();
      expect(fresh).toEqual(expect.arrayContaining([READ, UPDATE]));
      for (const name of BUILT_IN) {
        const held = await slugsForRole(name);
        expect(held, name).toContain(READ);
        expect(held.includes(UPDATE), name).toBe(name === 'owner');
      }
      expect(await slugsForRole('auditor')).toEqual([]);
      expect(await rolePermissions.seedNewCatalogPermissions()).toEqual([]);
    });

    it('grants only the named roles when they are named', async () => {
      await rolesWithoutTheRead({ catalogued: false });
      await rolePermissions.seedNewCatalogPermissions({ roleSlugs: ['owner'] });
      expect(await slugsForRole('owner')).toContain(READ);
      expect(await slugsForRole('viewer')).not.toContain(READ);
    });

    it('upgrades built-in roles that lack a catalogued read, and no custom role', async () => {
      await rolesWithoutTheRead({ catalogued: true });
      // Known to the catalog, so the start-up path leaves it alone.
      expect(await rolePermissions.seedNewCatalogPermissions()).toEqual([]);
      expect(await slugsForRole('viewer')).not.toContain(READ);

      const upgraded = await rolePermissions.seedDefaultRoleReadPermissions();
      for (const name of BUILT_IN) {
        expect(upgraded.added[name], name).toContain(READ);
        const held = await slugsForRole(name);
        expect(held, name).toContain(READ);
        expect(held, name).not.toContain(UPDATE);
      }
      expect(await slugsForRole('auditor')).toEqual([]);

      const again = await rolePermissions.seedDefaultRoleReadPermissions();
      expect(Object.values(again.added).flat()).toEqual([]);
    });
  });

  it('can seed role permissions through seedSystemRoles opt-in', async () => {
    await roles.seedSystemRoles({
      permissionMatrix: DEFAULT_ROLE_PERMISSION_PATTERNS,
      seedPermissions: true,
    });

    const adminSlugs = await slugsForRole('admin');
    expect(adminSlugs).toContain('operation_permission_records.update');
  });
});
