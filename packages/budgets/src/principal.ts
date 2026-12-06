/**
 * The acting principal for the generated budget actions (REST, MCP, CLI).
 *
 * Identity comes only from the ambient request context, never from the
 * request body: the tenancy ALS first, then the authenticated smrt-users
 * session. A principal is `human` only when its user row is a person
 * (`principalKind` empty); a missing row, a service principal or anything
 * unknown is NOT human, so an agent can never approve through the wire.
 *
 * @packageDocumentation
 */

import type {
  ApprovalPrincipal,
  ApprovalPrincipalType,
} from '@happyvertical/smrt-approvals';
import type { SmrtClassOptions } from '@happyvertical/smrt-core';
import { getCurrentTenant } from '@happyvertical/smrt-tenancy';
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

async function principalType(
  userId: string,
  options: SmrtClassOptions,
): Promise<ApprovalPrincipalType> {
  try {
    const users = await UserCollection.create({
      db: options.db ?? options.persistence,
    } as SmrtClassOptions);
    const user = await users.get({ id: userId });
    if (!user) return 'agent';
    return (user as { principalKind?: string | null }).principalKind
      ? 'service'
      : 'human';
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
  const userId = tenant?.userId ?? session?.userId ?? null;
  const permissions: ReadonlySet<string> =
    tenant?.permissions ?? session?.permissionSet ?? new Set<string>();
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
    type: await principalType(userId, options),
    can: (slug: string) => permissions.has(slug),
  };
}
