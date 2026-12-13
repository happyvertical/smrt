/**
 * Membership model - User belongs to Tenant with a Role
 * @packageDocumentation
 */

import {
  field,
  foreignKey,
  isDatabaseTransactionActive,
  type SmrtDeleteOptions,
  SmrtObject,
  type SmrtObjectOptions,
  type SmrtSaveOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { withSystemContext } from '@happyvertical/smrt-tenancy';
import type { Membership as MembershipContract } from '@happyvertical/smrt-types';
import { SessionCollection } from '../collections/SessionCollection.js';
import { MembershipStatus } from '../types/index.js';

/**
 * Constructor options for {@link Membership}.
 */
export interface MembershipOptions extends SmrtObjectOptions {
  userId?: string;
  tenantId?: string;
  roleId?: string;
  status?: MembershipStatus;
  lastSelectedAt?: Date | string | number | null;
}

/**
 * Membership represents a user's membership in a tenant with an assigned role.
 *
 * A user can have only one membership per tenant (UNIQUE userId + tenantId).
 * The role determines the base permissions for the user in that tenant.
 *
 * Ending access revokes sessions: deleting the row, saving it with any status
 * but active, or moving it to another user or tenant revokes that person's
 * sessions for the tenant left (#6044). Restoring membership never revives
 * them. Writes that bypass `save()`/`delete()` (raw SQL) revoke nothing; the
 * session load check still refuses those sessions while access is gone.
 *
 * @example
 * ```typescript
 * const membership = await memberships.create({
 *   userId: user.id,
 *   tenantId: tenant.id,
 *   roleId: role.id,
 *   status: MembershipStatus.ACTIVE
 * });
 * await membership.save();
 * ```
 */
@smrt({
  // #1400: read-only generated surface — RBAC/identity writes go through
  // permission-gated services, not auth-only generated CRUD (requireRouteAuth
  // is authentication-only, so a generated POST/PUT here is privilege escalation).
  api: { include: ['list', 'get'] },
  mcp: { include: ['list', 'get'] },
  // #3742: CLI mirrors the read-only surface; `cli` without `include` is full CRUD.
  cli: { include: ['list', 'get'] },
  // Serves the tenant-scoped membership lookup without combining the two
  // foreign-key indexes at query time (#2821).
  indexes: [
    {
      name: 'memberships_tenant_id_user_id_idx',
      columns: ['tenantId', 'userId'],
    },
  ],
})
export class Membership extends SmrtObject implements MembershipContract {
  /**
   * Foreign key to User
   */
  @foreignKey('User', { required: true, requiredFor: 'identity' })
  @field({ description: 'The person who belongs to this organization.' })
  userId?: string;

  /**
   * Foreign key to Tenant
   */
  @foreignKey('Tenant', { required: true, requiredFor: 'tenant-scope' })
  tenantId?: string;

  /**
   * Foreign key to Role - determines base permissions
   */
  @foreignKey('Role', { required: true, requiredFor: 'identity' })
  @field({ description: "The role that determines this member's permissions." })
  roleId?: string;

  /**
   * Membership status
   */
  @field({
    description: 'Whether this membership is active, pending, or inactive.',
    type: 'text',
  })
  status: MembershipStatus = MembershipStatus.ACTIVE;

  /**
   * When the user last switched a session into this tenant (#5358). Server-side
   * "resume where you left off" hint read by
   * `SessionService.lastActiveTenantFor()`. It is a hint only and never grants
   * access: the active-membership check still runs on every switch.
   */
  @field({
    description:
      'When this person last switched into this organization, used to resume it at sign-in.',
    type: 'datetime',
    nullable: true,
  })
  lastSelectedAt: Date | null = null;

  constructor(options: MembershipOptions = {}) {
    super(options);
    if (options.userId !== undefined) this.userId = options.userId;
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.roleId !== undefined) this.roleId = options.roleId;
    if (options.status !== undefined) this.status = options.status;
    if (options.lastSelectedAt != null) {
      this.lastSelectedAt =
        options.lastSelectedAt instanceof Date
          ? options.lastSelectedAt
          : new Date(options.lastSelectedAt);
    }
  }

  override async save(options: SmrtSaveOptions = {}): Promise<this> {
    const previous = await this.storedPair();
    // UUID columns read back in lower case.
    const same = (a: string, b?: string) =>
      a.toLowerCase() === b?.toLowerCase();
    const moved =
      previous !== null &&
      !(
        same(previous.userId, this.userId) &&
        same(previous.tenantId, this.tenantId)
      );
    if (this.isActive() && !moved) return super.save(options);
    return this.atomically(async () => {
      await super.save(options);
      if (previous && moved) await this.revokeSessions(previous);
      if (!this.isActive()) await this.revokeSessions(this);
      return this;
    });
  }

  override async delete(options: SmrtDeleteOptions = {}): Promise<void> {
    await this.atomically(async () => {
      // The stored row, not the instance, says whose access this removes.
      const stored = await this.storedPair();
      await super.delete(options);
      if (stored) await this.revokeSessions(stored);
    });
  }

  /** One transaction for the write and its revocation, or the caller's own. */
  private async atomically<T>(operation: () => Promise<T>): Promise<T> {
    const db = this.db;
    if (!db.transaction || isDatabaseTransactionActive(db)) return operation();
    return this.withTransaction(() => operation());
  }

  private async storedPair(): Promise<{
    userId: string;
    tenantId: string;
  } | null> {
    if (!this.id) return null;
    await this.verifyStorageReady();
    const { rows } = await this.db.query(
      `SELECT user_id, tenant_id FROM ${this.tableName} WHERE id = ?`,
      this.id,
    );
    return rows[0]
      ? {
          userId: String(rows[0].user_id),
          tenantId: String(rows[0].tenant_id),
        }
      : null;
  }

  private async revokeSessions(pair: {
    userId?: string;
    tenantId?: string;
  }): Promise<void> {
    const { userId, tenantId } = pair;
    if (!userId || !tenantId) return;
    // Same executor as the membership write, so both commit or neither does.
    await withSystemContext(async () => {
      const collectionOptions = {
        db: this.db,
        _reuseInitializedDb: true,
        _deferRuntimeInitialization: true,
      };
      const sessions = await SessionCollection.create(collectionOptions);
      await sessions.revokeUserTenantSessions(userId, tenantId);
      const [
        { MembershipCollection },
        { TenantCollection },
        { PermissionResolver },
      ] = await Promise.all([
        import('../collections/MembershipCollection.js'),
        import('../collections/TenantCollection.js'),
        import('../services/PermissionResolver.js'),
      ]);
      const tenants = await TenantCollection.create(collectionOptions);
      const descendantIds = await tenants.getDescendantIds(tenantId);
      if (descendantIds.length === 0) return;
      const memberships = await MembershipCollection.create(collectionOptions);
      const resolver = await PermissionResolver.create(collectionOptions, {
        ancestorReadPolicy: null,
      });
      for (const descendantId of descendantIds) {
        const direct = await memberships.findByUserAndTenant(
          userId,
          descendantId,
        );
        if (direct?.isActive()) continue;
        if (!direct) {
          const inherited = await resolver.resolvePermissions(
            userId,
            descendantId,
            { membership: null },
          );
          if (inherited.membershipId !== null) continue;
        }
        await sessions.revokeUserTenantSessions(userId, descendantId);
      }
    });
  }

  /**
   * Check if membership is active
   */
  isActive(): boolean {
    return this.status === MembershipStatus.ACTIVE;
  }

  /**
   * Check if membership is pending (invitation not yet accepted)
   */
  isPending(): boolean {
    return this.status === MembershipStatus.PENDING;
  }
}
