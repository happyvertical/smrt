/**
 * RolePermissionCollection - Collection manager for RolePermission objects
 * @packageDocumentation
 */

import { SmrtCollection } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { INSTALLATION_OWNER_PERMISSION } from '../installation-owner-permission.js';
import { RolePermission } from '../models/RolePermission.js';
import { withoutListBounds } from '../services/authorization-read-options.js';
import {
  normalizeOperationPermissionAction,
  type PermissionCatalog,
  PermissionCatalogService,
} from '../services/PermissionCatalogService.js';
import { DEFAULT_ROLE_SLUGS, type DefaultRoleSlug } from '../types/index.js';
import { PermissionCollection } from './PermissionCollection.js';
import { RoleCollection } from './RoleCollection.js';
import {
  inSeedingTransaction,
  writeInSeedingBatches,
} from './seeding-transaction.js';

export type RolePermissionPatternMatrix = Partial<
  Record<string, readonly string[]>
>;

export interface SeedRolePermissionsOptions {
  /** Opt into canonical bulk creates; lifecycle/audit hooks retain core fallback. */
  bulkCreates?: boolean;
  catalog?: PermissionCatalog;
  /**
   * Remove existing role mappings not selected by the role's current patterns.
   * Defaults false to keep seeding additive and low-risk.
   */
  prune?: boolean;
  /**
   * Sync catalog definitions into the Permission table before assigning role
   * permissions. Defaults true.
   */
  syncCatalog?: boolean;
  tenantId?: string;
  /** @internal Restrict the matrix to system roles (tenantId null + isSystem). */
  systemRolesOnly?: boolean;
}

export interface SeedRolePermissionsResult {
  added: Record<string, string[]>;
  matched: Record<string, string[]>;
  missingPermissions: Record<string, string[]>;
  missingRoles: string[];
  removed: Record<string, string[]>;
  unchanged: Record<string, string[]>;
  unmatchedPatterns: Record<string, string[]>;
}

// smrt-permission-ok: seeds the stored grants that can() reads; nothing checks
// access against this table.
export const DEFAULT_ROLE_PERMISSION_PATTERNS: Record<
  DefaultRoleSlug,
  readonly string[]
> = {
  [DEFAULT_ROLE_SLUGS.OWNER]: ['*'],
  [DEFAULT_ROLE_SLUGS.ADMIN]: ['*'],
  [DEFAULT_ROLE_SLUGS.MEMBER]: ['*.read', '*.list', '*.get', '*.create'],
  [DEFAULT_ROLE_SLUGS.VIEWER]: ['*.read', '*.list', '*.get'],
};

/** The reads every default role holds: generated reads require them. */
const DEFAULT_ROLE_READ_PATTERNS: RolePermissionPatternMatrix =
  Object.fromEntries(
    Object.values(DEFAULT_ROLE_SLUGS).map((slug) => [slug, ['*.read']]),
  );

const DEFAULT_MEMBER_CREATE_DENIED_RESOURCES = new Set([
  // A schedule makes work run, and a tenant agent binding switches an agent on
  // with its permission overrides, so admins create both by default.
  'agent_schedules',
  'agentschedules',
  'group_members',
  'groupmembers',
  'group_roles',
  'grouproles',
  'groups',
  'membership_overrides',
  'membershipoverrides',
  'memberships',
  'permissions',
  'role_permissions',
  'rolepermissions',
  'roles',
  'sessions',
  'tenant_agents',
  'tenant_guest_grants',
  'tenantguestgrants',
  'tenant_permission_overrides',
  'tenantagents',
  'tenantpermissionoverrides',
  'tenants',
  'users',
  'users_magic_link_tokens',
  'usersmagiclinktokens',
]);

// Self-personalization is deliberately available to every built-in role. Each
// slug is appended only when its contributing package has registered the
// catalog definition, so users-only applications do not report an unmatched
// pattern (smrt-fields' form defaults, smrt-preferences' personal overview
// and shell layouts).
const DEFAULT_SELF_PERSONALIZATION_PERMISSIONS = [
  'fields.policy.personalize',
  'overviews.personalize',
  'shell.personalize',
] as const;

function isBuiltInDefaultRoleSlug(
  roleSlug: string,
): roleSlug is DefaultRoleSlug {
  return Object.values(DEFAULT_ROLE_SLUGS).includes(
    roleSlug as DefaultRoleSlug,
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizePattern(pattern: string): string {
  const trimmed = pattern.trim();
  if (trimmed === '*' || !trimmed.includes('.')) {
    return trimmed;
  }

  const [resource, action, ...rest] = trimmed.split('.');
  if (!resource || !action || rest.length > 0) {
    return trimmed;
  }

  return `${resource}.${normalizeOperationPermissionAction(action)}`;
}

function matchesPattern(slug: string, pattern: string): boolean {
  if (pattern === '*') {
    return true;
  }

  const regex = new RegExp(
    `^${escapeRegExp(pattern).replaceAll('\\*', '.*')}$`,
  );
  return regex.test(slug);
}

function shouldSeedDefaultRolePermission(
  roleSlug: string,
  permissionSlug: string,
): boolean {
  if (roleSlug !== DEFAULT_ROLE_SLUGS.MEMBER) {
    return true;
  }

  const [resource, action, ...rest] = permissionSlug.split('.');
  if (!resource || !action || rest.length > 0) {
    return true;
  }

  return (
    action !== 'create' || !DEFAULT_MEMBER_CREATE_DENIED_RESOURCES.has(resource)
  );
}

function emptyResult(): SeedRolePermissionsResult {
  return {
    added: {},
    matched: {},
    missingPermissions: {},
    missingRoles: [],
    removed: {},
    unchanged: {},
    unmatchedPatterns: {},
  };
}

function ensureResultSlot(
  result: SeedRolePermissionsResult,
  roleSlug: string,
): void {
  result.added[roleSlug] ??= [];
  result.matched[roleSlug] ??= [];
  result.missingPermissions[roleSlug] ??= [];
  result.removed[roleSlug] ??= [];
  result.unchanged[roleSlug] ??= [];
  result.unmatchedPatterns[roleSlug] ??= [];
}

/**
 * Collection for managing RolePermission objects
 */
export class RolePermissionCollection extends SmrtCollection<RolePermission> {
  static readonly _itemClass = RolePermission;

  /**
   * Find all permissions for a role
   */
  async findByRole(roleId: string): Promise<RolePermission[]> {
    return await this.list({
      where: { roleId },
    });
  }

  /**
   * Find all roles that have a permission
   */
  async findByPermission(permissionId: string): Promise<RolePermission[]> {
    return await this.list({
      where: { permissionId },
    });
  }

  /**
   * Check if a role has a specific permission
   */
  async hasPermission(roleId: string, permissionId: string): Promise<boolean> {
    const results = await this.list({
      where: { roleId, permissionId },
      limit: 1,
    });
    return results.length > 0;
  }

  /**
   * Add a permission to a role
   */
  async addPermission(
    roleId: string,
    permissionId: string,
  ): Promise<RolePermission> {
    // Check if already exists
    const existing = await this.list({
      where: { roleId, permissionId },
      limit: 1,
    });
    if (existing.length > 0) {
      return existing[0];
    }

    return await this.grantPermission(roleId, permissionId);
  }

  /**
   * Insert one grant whose absence the caller has already established.
   *
   * `addPermission()` re-reads the pair before inserting, which is right for a
   * caller holding no prior knowledge. `seedRolePermissions()` has just loaded
   * the role's whole grant set, so going through `addPermission()` paid a
   * second SELECT for every single grant it was about to add — O(roles ×
   * catalog) round trips on a cold bootstrap (#3022).
   *
   * `create()` already persists, so there is no second `save()` here: that had
   * been an extra UPDATE and an extra change-feed append per seeded row.
   *
   * @private Internal to the seeding path; external callers use
   *   `addPermission()`, which keeps the existence check.
   */
  private async grantPermission(
    roleId: string,
    permissionId: string,
  ): Promise<RolePermission> {
    return await this.create({ roleId, permissionId });
  }

  /**
   * Remove a permission from a role
   */
  async removePermission(
    roleId: string,
    permissionId: string,
  ): Promise<boolean> {
    const existing = await this.list({
      where: { roleId, permissionId },
      limit: 1,
    });
    if (existing.length === 0) {
      return false;
    }

    await existing[0].delete();
    return true;
  }

  /**
   * Get permission IDs for a role
   */
  async getPermissionIds(roleId: string): Promise<string[]> {
    // Projection read: only the id column is needed, and an owner role maps
    // the whole catalog, so hydrating one RolePermission per row dominated
    // permission resolution (#3047).
    const rows = await this.list({
      where: { roleId },
      select: ['permissionId'],
      pageRead: true,
      cache: false,
    });
    return rows.map((row) => row.permissionId as string);
  }

  /**
   * Seed role-to-permission mappings from catalog-aware glob patterns.
   *
   * Defaults to the system owner/admin/member/viewer matrix. Re-running is
   * idempotent: existing mappings are reported as `unchanged`, new catalog
   * slugs are added, and stale mappings are only removed when `prune` is true.
   *
   * Grants and revocations are planned from one read per role, then committed
   * in batches rather than one durable commit per row (#3323). Inside a
   * caller transaction, pass that transaction's handle.
   */
  async seedRolePermissions(
    matrix: RolePermissionPatternMatrix = DEFAULT_ROLE_PERMISSION_PATTERNS,
    options: SeedRolePermissionsOptions = {},
  ): Promise<SeedRolePermissionsResult> {
    const result = emptyResult();
    const catalogService = PermissionCatalogService.create(this.options);
    const syncResult =
      options.syncCatalog === false
        ? undefined
        : await catalogService.syncPermissionCatalog({
            bulkCreates: options.bulkCreates,
          });
    const catalog =
      options.catalog ?? syncResult?.catalog ?? catalogService.getCatalog();
    // Seeding reads must be complete: a caller's list bounds would drop
    // permissions (reported missing) and, with `prune`, existing grants (#3050).
    const unboundedOptions = withoutListBounds(this.options);
    const permissions = await PermissionCollection.create(unboundedOptions);
    const roles = await RoleCollection.create(unboundedOptions);
    const unboundedGrants =
      await RolePermissionCollection.create(unboundedOptions);
    const catalogSlugs = catalog.permissions.map(
      (permission) => permission.slug,
    );
    const permissionIdBySlug = new Map<string, string>();
    const writes: Array<{
      permissionId: string;
      revoke: boolean;
      roleId: string;
    }> = [];
    for (const permission of await permissions.list({})) {
      if (
        typeof permission.id === 'string' &&
        typeof permission.slug === 'string' &&
        permission.slug.length > 0
      ) {
        permissionIdBySlug.set(permission.slug, permission.id);
      }
    }

    for (const [roleSlug, rawPatterns] of Object.entries(matrix)) {
      ensureResultSlot(result, roleSlug);

      const role = options.systemRolesOnly
        ? await roles.findSystemRoleBySlug(roleSlug)
        : await roles.findBySlug(roleSlug, options.tenantId);
      if (!role?.id) {
        result.missingRoles.push(roleSlug);
        continue;
      }

      const patterns = (rawPatterns ?? []).map(normalizePattern);
      const matchedSlugs = new Set<string>();
      for (const pattern of patterns) {
        const matches = catalogSlugs.filter((slug) =>
          matchesPattern(slug, pattern),
        );
        if (matches.length === 0) {
          result.unmatchedPatterns[roleSlug].push(pattern);
        }
        for (const slug of matches) {
          if (!shouldSeedDefaultRolePermission(roleSlug, slug)) {
            continue;
          }
          // Never by wildcard, except for the built-in owner role: `admin`
          // and custom `*` roles must not become installation owners.
          if (
            slug === INSTALLATION_OWNER_PERMISSION &&
            pattern !== slug &&
            !(roleSlug === DEFAULT_ROLE_SLUGS.OWNER && role.isSystem === true)
          ) {
            continue;
          }
          matchedSlugs.add(slug);
        }
      }

      for (const slug of DEFAULT_SELF_PERSONALIZATION_PERMISSIONS) {
        if (
          isBuiltInDefaultRoleSlug(roleSlug) &&
          role.tenantId === null &&
          role.isSystem === true &&
          catalogSlugs.includes(slug) &&
          shouldSeedDefaultRolePermission(roleSlug, slug)
        ) {
          matchedSlugs.add(slug);
        }
      }

      const sortedMatchedSlugs = Array.from(matchedSlugs).sort();
      result.matched[roleSlug].push(...sortedMatchedSlugs);

      const existingPermissionIds = new Set(
        await unboundedGrants.getPermissionIds(role.id),
      );
      const targetPermissionIds = new Set<string>();

      for (const slug of sortedMatchedSlugs) {
        const permissionId = permissionIdBySlug.get(slug);
        if (!permissionId) {
          result.missingPermissions[roleSlug].push(slug);
          continue;
        }

        targetPermissionIds.add(permissionId);
        if (existingPermissionIds.has(permissionId)) {
          result.unchanged[roleSlug].push(slug);
          continue;
        }

        // Absence was just established from `existingPermissionIds`, so the
        // write skips `addPermission()`'s own per-pair re-read (#3022).
        writes.push({ permissionId, revoke: false, roleId: role.id });
        result.added[roleSlug].push(slug);
      }

      if (!options.prune) {
        continue;
      }

      const existingPermissions = await permissions.findByIds(
        Array.from(existingPermissionIds),
      );
      for (const permissionId of existingPermissionIds) {
        if (targetPermissionIds.has(permissionId)) {
          continue;
        }

        writes.push({ permissionId, revoke: true, roleId: role.id });
        result.removed[roleSlug].push(
          existingPermissions.get(permissionId)?.slug ?? permissionId,
        );
      }
    }

    await writeInSeedingBatches(
      this.db as DatabaseInterface,
      writes,
      async (database, batch) => {
        const batchGrants = await RolePermissionCollection.create({
          ...this.options,
          db: database,
        });
        for (let index = 0; index < batch.length; index++) {
          const { permissionId, revoke, roleId } = batch[index];
          if (revoke) {
            await batchGrants.removePermission(roleId, permissionId);
          } else if (options.bulkCreates) {
            const additions = [{ roleId, permissionId }];
            const pairs = new Set([JSON.stringify([roleId, permissionId])]);
            while (index + 1 < batch.length && !batch[index + 1].revoke) {
              const candidate = batch[index + 1];
              const key = JSON.stringify([
                candidate.roleId,
                candidate.permissionId,
              ]);
              if (pairs.has(key)) break;
              pairs.add(key);
              const next = batch[++index];
              additions.push({
                roleId: next.roleId,
                permissionId: next.permissionId,
              });
            }
            await batchGrants.createMany(additions);
          } else {
            await batchGrants.grantPermission(roleId, permissionId);
          }
        }
      },
    );

    return result;
  }

  /**
   * Upgrade path for permissions registered after a role was seeded: grant
   * each catalog slug that has NO Permission row yet to the named system
   * roles, per the default matrix. Without `roleSlugs`, the system `owner`
   * gets its default matrix and the other default system roles get each new
   * collection's `.read` alone, because generated reads require it. A slug
   * already in the Permission table is never touched, so a grant an operator
   * removed from a role is not re-added, and no custom role changes.
   * Idempotent: once the new slugs have rows, a rerun finds nothing and writes
   * nothing.
   *
   * The rows and their grants commit in one transaction. A row that outlived an
   * interrupted call would read as known, and its grants would never be made.
   * Inside a caller transaction, pass that transaction's handle.
   *
   * Returns the slugs it introduced (empty when the catalog is unchanged).
   */
  async seedNewCatalogPermissions(
    options: { roleSlugs?: readonly string[] } = {},
  ): Promise<string[]> {
    return await inSeedingTransaction(
      this.db as DatabaseInterface,
      async (database) => {
        const grants = await RolePermissionCollection.create({
          ...this.options,
          db: database,
        });
        return await grants.seedNewPermissions(options);
      },
    );
  }

  /** The body of `seedNewCatalogPermissions()`, on a transaction's handle. */
  private async seedNewPermissions(options: {
    roleSlugs?: readonly string[];
  }): Promise<string[]> {
    const roleSlugs = options.roleSlugs ?? [DEFAULT_ROLE_SLUGS.OWNER];
    const catalog = PermissionCatalogService.create(this.options).getCatalog();
    const permissions = await PermissionCollection.create(
      withoutListBounds(this.options),
    );
    const known = new Set(
      (await permissions.list({})).map((permission) => permission.slug),
    );
    const fresh = catalog.permissions.filter(
      (permission) => !known.has(permission.slug),
    );
    if (fresh.length === 0) return [];
    const matrix: RolePermissionPatternMatrix = options.roleSlugs
      ? {}
      : { ...DEFAULT_ROLE_READ_PATTERNS };
    for (const slug of roleSlugs) {
      const patterns = (
        DEFAULT_ROLE_PERMISSION_PATTERNS as Record<string, readonly string[]>
      )[slug];
      if (patterns) matrix[slug] = [...patterns];
    }
    await this.seedRolePermissions(matrix, {
      catalog: { ...catalog, permissions: fresh },
      syncCatalog: true,
      systemRolesOnly: true,
    });
    return fresh.map((permission) => permission.slug);
  }

  /**
   * Grant every catalogued `<collection>.read` to the existing default system
   * roles (owner, admin, member, viewer). Generated reads require it; roles
   * seeded before a collection was catalogued, or never seeded, lack it. This
   * is the explicit, idempotent upgrade path for those databases. It re-adds a
   * `.read` an operator removed from a default role. Custom and tenant-owned
   * roles are never changed: grant them the reads they need.
   */
  async seedDefaultRoleReadPermissions(
    options: Omit<SeedRolePermissionsOptions, 'prune'> = {},
  ): Promise<SeedRolePermissionsResult> {
    const { tenantId: _ignoredTenantId, ...systemOptions } = options;
    return await this.seedRolePermissions(DEFAULT_ROLE_READ_PATTERNS, {
      ...systemOptions,
      prune: false,
      systemRolesOnly: true,
    });
  }

  /**
   * Add the catalog-registered self-personalization grant to existing built-in
   * roles. This is the explicit, idempotent upgrade path for applications
   * whose roles predate the Fields permission; custom role matrices are never
   * considered here.
   */
  async seedDefaultRolePersonalizationPermissions(
    options: Omit<SeedRolePermissionsOptions, 'prune'> = {},
  ): Promise<SeedRolePermissionsResult> {
    const builtInMatrix = Object.fromEntries(
      Object.values(DEFAULT_ROLE_SLUGS).map((slug) => [slug, []]),
    ) as RolePermissionPatternMatrix;
    const { tenantId: _ignoredTenantId, ...systemOptions } = options;
    return await this.seedRolePermissions(builtInMatrix, {
      ...systemOptions,
      prune: false,
      systemRolesOnly: true,
    });
  }
}
