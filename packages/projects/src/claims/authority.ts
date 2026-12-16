import { usesPostgresDialect } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import type { WorkItemClaimActor } from './service.js';

export interface ClaimPrincipal {
  userId: string;
  profileId: string;
  kind: 'human' | 'agent';
}

/**
 * Read identity from the same executor that will write the item. SHARE locks
 * prevent edits or removals of the authorization rows until the mutation commits.
 * On SQLite the caller already holds the write transaction.
 */
export async function readClaimPrincipal(
  db: DatabaseInterface,
  actor: WorkItemClaimActor,
  lock: boolean,
): Promise<ClaimPrincipal | null> {
  const suffix = lock && usesPostgresDialect(db) ? ' FOR SHARE' : '';
  const { rows: tenants } = await db.query(
    `SELECT id FROM tenants WHERE id = ? AND status = 'active'${suffix}`,
    actor.tenantId,
  );
  if (tenants.length !== 1) return null;

  const { rows: users } = await db.query(
    `SELECT id, profile_id, principal_kind FROM users
     WHERE id = ? AND status = 'active' AND retired_at IS NULL
     AND (principal_kind IS NULL OR (principal_kind = 'service' AND service_principal_tenant_id = ?))${suffix}`,
    actor.userId,
    actor.tenantId,
  );
  const user = users[0];
  if (!user?.profile_id) return null;
  const { rows: memberships } = await db.query(
    `SELECT id FROM memberships WHERE user_id = ? AND tenant_id = ? AND status = 'active'${suffix}`,
    user.id,
    actor.tenantId,
  );
  if (memberships.length !== 1) return null;
  // A human's person profile may be global (no tenant) or belong to another
  // workspace; the active membership above is what places them in this tenant.
  // A service principal is created inside one tenant, so its profile must be too.
  const isService = user.principal_kind === 'service';
  const { rows: profiles } = await db.query(
    `SELECT id FROM profiles WHERE id = ?${isService ? ' AND tenant_id = ?' : ''}${suffix}`,
    user.profile_id,
    ...(isService ? [actor.tenantId] : []),
  );
  if (profiles.length !== 1) return null;
  return {
    userId: String(user.id),
    profileId: String(user.profile_id),
    kind: user.principal_kind === 'service' ? 'agent' : 'human',
  };
}

export async function isTenantGroup(
  db: DatabaseInterface,
  tenantId: string,
  groupId: string,
  lock: boolean,
): Promise<boolean> {
  const suffix = lock && usesPostgresDialect(db) ? ' FOR SHARE' : '';
  const { rows } = await db.query(
    `SELECT id FROM "groups" WHERE tenant_id = ? AND id = ?${suffix}`,
    tenantId,
    groupId,
  );
  return rows.length === 1;
}

export async function belongsToTenantGroup(
  db: DatabaseInterface,
  actor: WorkItemClaimActor,
  groupId: string,
  lock: boolean,
): Promise<boolean> {
  if (!(await isTenantGroup(db, actor.tenantId, groupId, lock))) return false;
  const suffix = lock && usesPostgresDialect(db) ? ' FOR SHARE' : '';
  const { rows } = await db.query(
    `SELECT id FROM group_members WHERE group_id = ? AND user_id = ?${suffix}`,
    groupId,
    actor.userId,
  );
  return rows.length === 1;
}

export async function isAssignablePerson(
  db: DatabaseInterface,
  tenantId: string,
  profileId: string,
): Promise<boolean> {
  const { rows } = await db.query(
    'SELECT id FROM users WHERE profile_id = ?',
    profileId,
  );
  if (rows.length !== 1) return false;
  const target = await readClaimPrincipal(
    db,
    { tenantId, userId: String(rows[0].id) },
    true,
  );
  return target?.kind === 'human' && target.profileId === profileId;
}
