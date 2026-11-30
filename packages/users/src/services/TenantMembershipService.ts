/** Transaction-affine, host-authorized tenant membership administration. @packageDocumentation */
import type { SmrtClassOptions } from '@happyvertical/smrt-core';
import { withSystemContext } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import type { Membership } from '../models/Membership.js';
import { MembershipStatus, TenantStatus, UserStatus } from '../types/index.js';

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
/** Membership data returned to the trusted host; contains no credentials. */
export interface MembershipSnapshot {
  membershipId: string;
  userId: string;
  roleSlug: string;
  status: MembershipStatus;
}
/** Immutable mutation evidence, delivered before the caller commits. */
export interface TenantMembershipAuditEvent {
  action: 'add' | 'setRole' | 'setStatus' | 'remove';
  tenantId: string;
  membershipId: string;
  before: Readonly<MembershipSnapshot> | null;
  after: Readonly<MembershipSnapshot> | null;
}
/** The host supplies an initialized transaction and an atomic audit sink. */
export interface TenantMembershipServiceOptions extends SmrtClassOptions {
  transaction: 'caller';
  audit: (
    event: Readonly<TenantMembershipAuditEvent>,
    tx: DatabaseInterface,
  ) => Promise<void>;
}
/** Explicit host policy decision, rechecked against the locked membership. */
export interface TenantMembershipMutationInput {
  tenantId: string;
  membershipId: string;
  allowOwnerChanges?: boolean;
}
/** Expected membership refusal; database/audit failures remain distinct. */
export class TenantMembershipError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 409 = 400,
  ) {
    super(message);
    this.name = 'TenantMembershipError';
  }
}
/**
 * The host authorizes actor and tenant before calling this service. No session,
 * permission grant or transaction is created here. Every operation first locks
 * the tenant, then reads current state using the exact caller executor. Errors
 * MUST escape the caller transaction; retry the whole transaction after rollback.
 * All cooperating membership writers must use this tenant serialization seam.
 */
export class TenantMembershipService {
  private readonly options: SmrtClassOptions;
  private constructor(
    private readonly db: DatabaseInterface,
    private readonly audit: TenantMembershipServiceOptions['audit'],
  ) {
    this.options = {
      db,
      _reuseInitializedDb: true,
      _deferRuntimeInitialization: true,
    };
  }

  /** Bind an initialized caller transaction; never begin or nest one. */
  static async create(
    options: TenantMembershipServiceOptions,
  ): Promise<TenantMembershipService> {
    if (
      !options.db ||
      typeof (options.db as DatabaseInterface).query !== 'function' ||
      options.transaction !== 'caller' ||
      typeof options.audit !== 'function'
    )
      throw new Error(
        'Tenant membership requires a caller-owned transaction and audit callback',
      );
    return new TenantMembershipService(
      options.db as DatabaseInterface,
      options.audit,
    );
  }

  /** List exact-tenant memberships without implicit collection pagination. */
  async list(input: { tenantId: string }): Promise<MembershipSnapshot[]> {
    return withSystemContext(async () => {
      await this.lockTenant(input.tenantId);
      return this.snapshots(input.tenantId);
    });
  }

  /** Immediately grant an existing human User access; invitation proof is separate. */
  async add(input: {
    tenantId: string;
    userId: string;
    roleSlug: string;
    allowOwnerChanges?: boolean;
  }): Promise<MembershipSnapshot> {
    return withSystemContext(async () => {
      this.id(input.userId);
      await this.lockTenant(input.tenantId);
      const role = await this.role(input.tenantId, input.roleSlug);
      this.ownerPolicy(input.allowOwnerChanges, role.slug);
      const user = await (await UserCollection.create(this.options)).get(
        { id: input.userId },
        { cache: false },
      );
      if (!user?.canHoldSession())
        throw new TenantMembershipError('Human user is unavailable', 403);
      const existing = (await this.snapshots(input.tenantId)).find(
        (row) => row.userId === input.userId,
      );
      if (existing) {
        if (
          existing.roleSlug !== role.slug ||
          existing.status !== MembershipStatus.ACTIVE
        )
          throw new TenantMembershipError(
            'Membership already exists; change its role or status explicitly',
            409,
          );
        return existing;
      }
      const membership = await (
        await MembershipCollection.create(this.options)
      ).create({
        tenantId: input.tenantId,
        userId: input.userId,
        roleId: role.id as string,
        status: MembershipStatus.ACTIVE,
      });
      const after = this.snapshot(membership, role.slug);
      await this.emit('add', input.tenantId, null, after);
      return after;
    });
  }

  /** Change only the role; owner changes require explicit trusted-host approval. */
  async setRole(
    input: TenantMembershipMutationInput & { roleSlug: string },
  ): Promise<MembershipSnapshot> {
    return withSystemContext(async () => {
      const { membership, before } = await this.target(input);
      const role = await this.role(input.tenantId, input.roleSlug);
      this.ownerPolicy(input.allowOwnerChanges, before.roleSlug, role.slug);
      if (membership.roleId === role.id) return before;
      await this.protectOwner(
        input.tenantId,
        before,
        role.slug === 'owner' && before.status === MembershipStatus.ACTIVE,
      );
      membership.roleId = role.id;
      await membership.save();
      const after = this.snapshot(membership, role.slug);
      await this.emit('setRole', input.tenantId, before, after);
      return after;
    });
  }

  /** Activate or deactivate access. Pending invitation acceptance is a separate protocol. */
  async setStatus(
    input: TenantMembershipMutationInput & { status: 'active' | 'inactive' },
  ): Promise<MembershipSnapshot> {
    return withSystemContext(async () => {
      if (!['active', 'inactive'].includes(input.status))
        throw new TenantMembershipError('Invalid membership status');
      const { membership, before } = await this.target(input);
      this.ownerPolicy(input.allowOwnerChanges, before.roleSlug);
      if (before.status === MembershipStatus.PENDING)
        throw new TenantMembershipError(
          'Pending membership requires invitation acceptance',
          409,
        );
      if (before.status === input.status) return before;
      await this.protectOwner(
        input.tenantId,
        before,
        input.status === 'active',
      );
      membership.status =
        input.status === 'active'
          ? MembershipStatus.ACTIVE
          : MembershipStatus.INACTIVE;
      await membership.save();
      const after = this.snapshot(membership, before.roleSlug);
      await this.emit('setStatus', input.tenantId, before, after);
      return after;
    });
  }

  /** Remove only the exact tenant membership, preserving global User/Profile identity. */
  async remove(
    input: TenantMembershipMutationInput,
  ): Promise<MembershipSnapshot> {
    return withSystemContext(async () => {
      const { membership, before } = await this.target(input);
      this.ownerPolicy(input.allowOwnerChanges, before.roleSlug);
      await this.protectOwner(input.tenantId, before, false);
      await membership.delete();
      await this.emit('remove', input.tenantId, before, null);
      return before;
    });
  }

  private id(value: string): void {
    if (typeof value !== 'string' || !UUID.test(value))
      throw new TenantMembershipError('Invalid membership identifier');
  }

  private async lockTenant(tenantId: string): Promise<void> {
    this.id(tenantId);
    // The no-op write reserves SQLite before its first read and versions the
    // PostgreSQL tenant tuple: a competing repeatable-read transaction must
    // abort/retry rather than inspect a stale membership snapshot after waiting.
    // No timestamp or domain metadata is changed.
    await this.db.query('UPDATE tenants SET id = id WHERE id = ?', tenantId);
    const tenant = await (await TenantCollection.create(this.options)).get(
      { id: tenantId },
      { cache: false },
    );
    if (!tenant || tenant.status !== TenantStatus.ACTIVE)
      throw new TenantMembershipError('Tenant is unavailable', 403);
  }

  private async role(tenantId: string, roleSlug: string) {
    if (
      typeof roleSlug !== 'string' ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(roleSlug) ||
      roleSlug.length > 200
    )
      throw new TenantMembershipError('Invalid membership role');
    const roles = await (
      await RoleCollection.create(this.options)
    ).findByTenant(tenantId);
    const candidates = roles.filter(
      (role) =>
        role.slug === roleSlug &&
        (role.tenantId === tenantId ||
          (role.tenantId == null && role.isSystem)),
    );
    if (candidates.length !== 1)
      throw new TenantMembershipError(
        'Membership role is unavailable or ambiguous',
      );
    return { id: candidates[0].id as string, slug: roleSlug };
  }

  private ownerPolicy(allowed: boolean | undefined, ...slugs: string[]): void {
    if (allowed !== true && slugs.includes('owner'))
      throw new TenantMembershipError(
        'Owner changes require explicit authorization',
        403,
      );
  }

  private async target(input: TenantMembershipMutationInput) {
    this.id(input.membershipId);
    await this.lockTenant(input.tenantId);
    const membership = await (
      await MembershipCollection.create(this.options)
    ).get({ id: input.membershipId }, { cache: false });
    if (!membership || membership.tenantId !== input.tenantId)
      throw new TenantMembershipError('Membership is unavailable', 403);
    const user = await (await UserCollection.create(this.options)).get(
      { id: membership.userId },
      { cache: false },
    );
    if (!user?.canHoldSession())
      throw new TenantMembershipError(
        'Non-human membership requires its principal lifecycle service',
        403,
      );
    const before = (await this.snapshots(input.tenantId)).find(
      (row) => row.membershipId === input.membershipId,
    );
    if (!before)
      throw new TenantMembershipError('Membership is unavailable', 403);
    return { membership, before };
  }

  private async snapshots(tenantId: string): Promise<MembershipSnapshot[]> {
    const { rows } = await this.db.query(
      `SELECT m.id AS membership_id, m.user_id, r.slug AS role_slug, m.status
       FROM memberships m JOIN roles r ON r.id = m.role_id
       WHERE m.tenant_id = ? AND (r.tenant_id = ? OR (r.tenant_id IS NULL AND r.is_system = ?)) ORDER BY m.id`,
      tenantId,
      tenantId,
      true,
    );
    return rows.map((row) => ({
      membershipId: row.membership_id,
      userId: row.user_id,
      roleSlug: row.role_slug,
      status: row.status,
    }));
  }

  private snapshot(
    membership: Membership,
    roleSlug: string,
  ): MembershipSnapshot {
    return {
      membershipId: membership.id as string,
      userId: membership.userId as string,
      roleSlug,
      status: membership.status,
    };
  }

  private async protectOwner(
    tenantId: string,
    before: MembershipSnapshot,
    remainsActiveOwner: boolean,
  ): Promise<void> {
    if (
      before.roleSlug !== 'owner' ||
      before.status !== MembershipStatus.ACTIVE ||
      remainsActiveOwner
    )
      return;
    const { rows: owners } = await this.db.query(
      `SELECT m.user_id FROM memberships m JOIN roles r ON r.id = m.role_id JOIN users u ON u.id = m.user_id
       WHERE m.tenant_id = ? AND m.status = ? AND r.slug = ?
       AND (r.tenant_id = ? OR (r.tenant_id IS NULL AND r.is_system = ?))
       AND u.principal_kind IS NULL AND u.status = ?`,
      tenantId,
      MembershipStatus.ACTIVE,
      'owner',
      tenantId,
      true,
      UserStatus.ACTIVE,
    );
    if (
      owners.some((row) => row.user_id === before.userId) &&
      owners.length <= 1
    )
      throw new TenantMembershipError(
        'Tenant must retain an active human owner',
        409,
      );
  }

  private async emit(
    action: TenantMembershipAuditEvent['action'],
    tenantId: string,
    before: MembershipSnapshot | null,
    after: MembershipSnapshot | null,
  ): Promise<void> {
    const record = after ?? before;
    if (!record) throw new Error('Membership audit requires a snapshot');
    await this.audit(
      Object.freeze({
        action,
        tenantId,
        membershipId: record.membershipId,
        before: before ? Object.freeze({ ...before }) : null,
        after: after ? Object.freeze({ ...after }) : null,
      }),
      this.db,
    );
  }
}
