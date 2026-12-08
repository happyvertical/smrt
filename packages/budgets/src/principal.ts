/**
 * The acting principal for the generated budget actions (REST, MCP, CLI).
 *
 * Identity comes only from the ambient request context, never from the
 * request body. Tenant, user and permissions come from ONE source: the tenancy
 * context when it carries a tenant, otherwise the authenticated smrt-users
 * session.
 *
 * Whether the caller is a person follows the framework's agent marker: an
 * agent is a `User` whose `Profile` has the `bot` type
 * (`AGENT_PROFILE_TYPE_SLUG`, the same classification the MCP principal and
 * `locals.principalKind` use). A caller is `human` only when its user row is a
 * person (`principalKind` empty) AND its profile resolves to a non-bot type;
 * a missing row, a missing or unreadable profile, a bot profile or a service
 * principal is NOT human, so an agent can never approve through the wire.
 *
 * @packageDocumentation
 */

import type {
  ApprovalPrincipal,
  ApprovalPrincipalType,
} from '@happyvertical/smrt-approvals';
import type { SmrtClassOptions } from '@happyvertical/smrt-core';
import {
  AGENT_PROFILE_TYPE_SLUG,
  ProfileCollection,
} from '@happyvertical/smrt-profiles';
import {
  getCurrentTenant,
  withSystemContext,
} from '@happyvertical/smrt-tenancy';
import {
  getCurrentSessionPermissionContext,
  UserCollection,
} from '@happyvertical/smrt-users';
import { BudgetError, type BudgetErrorCode } from './types.js';

/** A refused action with an HTTP-style status the transports serialize. */
export class BudgetActionError extends Error {
  /** HTTP-style status. */
  readonly status: number;
  /** Stable machine-readable code. */
  readonly code: string;
  /** Message safe to show the caller. */
  readonly publicMessage: string;

  /** Build a refusal. */
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'BudgetActionError';
    this.status = status;
    this.code = code;
    this.publicMessage = message;
  }
}

const STATUS: Record<BudgetErrorCode, number> = {
  BUDGET_INVALID: 400,
  BUDGET_NOT_FOUND: 404,
  BUDGET_EXISTS: 409,
  BUDGET_CLOSED: 409,
  BUDGET_STATE: 409,
  BUDGET_PERMISSION: 403,
  BUDGET_NOT_HUMAN: 403,
  BUDGET_APPROVAL_REFUSED: 409,
  BUDGET_COMMITMENT: 400,
};

/** Run `fn`, turning domain refusals into transport-ready errors. */
export async function domainCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof BudgetError) {
      throw new BudgetActionError(
        STATUS[error.code] ?? 400,
        error.code,
        error.message,
      );
    }
    throw error;
  }
}

/** Classify a user as a person, a service principal or an agent (fail closed). */
export async function principalTypeOf(
  userId: string,
  options: SmrtClassOptions,
): Promise<ApprovalPrincipalType> {
  try {
    const base = {
      db: options.db ?? options.persistence,
    } as SmrtClassOptions;
    // The user's own profile may sit outside the active tenant (an inherited
    // tenant), so classification reads both rows in system context.
    return await withSystemContext(async () => {
      const users = await UserCollection.create(base);
      const user = (await users.get({ id: userId })) as {
        principalKind?: string | null;
        profileId?: string | null;
      } | null;
      if (!user) return 'agent';
      if (user.principalKind) return 'service';
      if (!user.profileId) return 'agent';
      const profiles = await ProfileCollection.create(base);
      const profile = await profiles.get({ id: user.profileId });
      if (!profile) return 'agent';
      const slug = await profile.getTypeSlug();
      return slug && slug !== AGENT_PROFILE_TYPE_SLUG ? 'human' : 'agent';
    });
  } catch {
    return 'agent';
  }
}

/**
 * Resolve the ambient caller as an approval principal, failing closed (403)
 * without an authenticated, tenant-bound user.
 */
export async function resolveActionPrincipal(
  options: SmrtClassOptions,
): Promise<ApprovalPrincipal> {
  const tenant = getCurrentTenant();
  const session = getCurrentSessionPermissionContext();
  const tenantId = tenant?.tenantId ?? session?.tenantId ?? null;
  const userId = tenant?.tenantId
    ? (tenant.userId ?? null)
    : (session?.userId ?? null);
  const permissions: ReadonlySet<string> = tenant?.tenantId
    ? tenant.permissions
    : (session?.permissionSet ?? new Set<string>());
  if (!tenantId || !userId) {
    throw new BudgetActionError(
      403,
      'permission_denied',
      'Budget actions need an authenticated tenant context.',
    );
  }
  return {
    id: userId,
    tenantId,
    type: await principalTypeOf(userId, options),
    can: (slug: string) => permissions.has(slug),
  };
}
