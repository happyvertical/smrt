/**
 * The one authorization decision for generated and runtime routes (#5195).
 *
 * The runtime REST handler (`rest.ts`) and the generated SvelteKit routes
 * answer four questions about a request the same way, by calling this module:
 *
 * 1. sign-in: a route needs `principal.authenticated` unless the model's
 *    `api.public` opens it (`true` opens every operation, `'read'` only reads);
 * 2. operation permission: a mutating operation needs `<collection>.<action>`,
 *    except on an `api.public: true` model; a read needs `<collection>.read`,
 *    except on a model whose reads are public; a verified super-admin bypass
 *    stands in only on a model that opts in with `allowSuperAdminBypass`;
 * 3. tenant: a write body may not name another tenant ({@link authorize}),
 *    and a read filter may not select one ({@link stripTenantFilters});
 * 4. which principal: {@link apiPrincipalFromLocals} derives the principal of
 *    a SvelteKit request from `locals`, so both transports feed the same
 *    decision.
 *
 * Everything here is pure: no registry, no request, no I/O. A caller reads the
 * model's policy (public access, permission collection, tenant columns, the
 * bypass opt-in) from its own source (the registry at run time, the manifest at
 * generation time) and passes it in. The REST handler applies the decision only
 * when its host resolves principals; this module always enforces what it is
 * given.
 */

import { GUEST_CALLER_KIND, guestPrincipalOf } from '../guest-request';
import { principalFromLocals } from '../request-actor';
import { resolveWhereKey, whereColumnName } from '../where-keys';
import type { APIRequestPrincipal } from './request-principal';

/** Operations that only read; every other operation mutates unless told. */
const READ_OPERATIONS: ReadonlySet<string> = new Set([
  'list',
  'get',
  'count',
  'read',
]);

/** Tenant column a model's rows carry when it names no other. */
const DEFAULT_TENANT_COLUMN = 'tenant_id';

/** What one operation on one model is decided from. */
export interface AuthorizeInput {
  /** The caller. See {@link apiPrincipalFromLocals} for SvelteKit. */
  principal: APIRequestPrincipal;
  /**
   * The operation: `list`, `get`, `count`, `create`, `update`, `delete`,
   * `sync` or a custom action's name.
   */
  op: string;
  /** `<collection>` prefix of the permission slug (`resolvePermissionCollection`). */
  permissionCollection: string;
  /** The model's `api.public` posture (`getApiPublicAccess`). */
  publicAccess: boolean | 'read';
  /**
   * The model opted in with `tenantScoped: { allowSuperAdminBypass: true }`.
   * A principal's `superAdminBypass` counts only when this is set.
   */
  allowSuperAdminBypass?: boolean;
  /**
   * Whether the operation mutates. Defaults to false for `list`, `get`,
   * `count` and `read`, true for any other name; a custom action states it.
   */
  mutating?: boolean;
  /**
   * The permission action when it is not the operation's own (a custom
   * action's `operationPermissions` alias). A read's own action is `read`,
   * whatever the operation is called; a mutating operation's is `op`.
   */
  permissionAction?: string;
  /**
   * Decide sign-in alone. For a route that spans models (`_changes`,
   * `_events`) and applies each model's read permission itself
   * (`changeFeedReadAccess`); never for a route that serves one model.
   */
  signInOnly?: boolean;
  /**
   * Columns that record a row's tenant (snake_case), for the write-body check.
   * `tenant_id` is always checked, in addition to these.
   */
  tenantColumns?: ReadonlySet<string>;
  /**
   * The host checked that this caller is a guest (#5196, `callerKind:
   * 'guest'`) whose guest permission set grants `<collection>.read` for this
   * generated read. It stands in for sign-in on a non-public read only; it is
   * ignored for any other principal and for any mutating operation.
   */
  guestReadAllowed?: boolean;
  /**
   * The host checked that this caller is a guest (#5196) opted in to creating
   * in this collection (`guestCreateAdmission`). It stands in for sign-in on
   * the generated `create` operation ONLY; the `<collection>.create`
   * permission is still required, and it is ignored for any other principal
   * and any other operation.
   */
  guestCreateAllowed?: boolean;
  /** The write body, checked for a tenant other than the principal's. */
  body?: unknown;
}

/** Why a request was refused: the HTTP status and a stable code. */
export interface AuthorizeDenial {
  allow: false;
  status: 401 | 403;
  code: 'AUTHENTICATION_REQUIRED' | 'PERMISSION_DENIED' | 'TENANT_MISMATCH';
  message: string;
}

/** The request is admitted for `principal`. */
export interface AuthorizeAllowed {
  allow: true;
  principal: APIRequestPrincipal;
}

export type AuthorizeDecision = AuthorizeAllowed | AuthorizeDenial;

function deny(
  status: AuthorizeDenial['status'],
  code: AuthorizeDenial['code'],
  message: string,
): AuthorizeDenial {
  return { allow: false, status, code, message };
}

/** Whether an operation mutates, from its name unless stated. */
export function isMutatingOperation(op: string, mutating?: boolean): boolean {
  return mutating ?? !READ_OPERATIONS.has(op);
}

/** Whether the model's `api.public` lets an unsigned caller run the operation. */
export function isOperationPublic(
  publicAccess: boolean | 'read',
  mutating: boolean,
): boolean {
  return publicAccess === true || (publicAccess === 'read' && !mutating);
}

/**
 * The `<collection>.<action>` slug an operation needs: every read of a
 * collection is `<collection>.read` (the slug the permission catalog lists for
 * `list` and `get`), any other operation is named after itself.
 */
function permissionSlug(input: AuthorizeInput, mutating: boolean): string {
  const action = input.permissionAction ?? (mutating ? input.op : 'read');
  return `${input.permissionCollection}.${action}`;
}

function holds(
  permissions: Iterable<string> | undefined,
  slug: string,
): boolean {
  if (!permissions) return false;
  // A `Set`, or the principal's read-only set view, answers in O(1).
  const set = permissions as { has?: unknown };
  if (typeof set.has === 'function') {
    return (permissions as ReadonlySet<string>).has(slug);
  }
  for (const granted of permissions) {
    if (granted === slug) return true;
  }
  return false;
}

/**
 * Decide one operation on one model for one principal.
 *
 * Order: sign-in (401), operation permission (403 `PERMISSION_DENIED`), write
 * body tenant (403 `TENANT_MISMATCH`). A signed-in caller needs the permission
 * to read as well as to write; it is decided before any row is looked up, so a
 * refusal never tells whether a row exists. A `body` key on a tenant column passes
 * only when its value equals `principal.tenantId`; `null` and any other value
 * are refused.
 *
 * Guests (`callerKind: 'guest'`) carry a bound `tenantId`, unlike anonymous
 * callers (`tenantId: null`), so `api.public` never opens an ungranted route or
 * mutation for a guest: only `guestReadAllowed` (`list`/`get`) or
 * `guestCreateAllowed` (`create`, still requiring `<collection>.create`) may
 * admit a guest.
 */
export function authorize(input: AuthorizeInput): AuthorizeDecision {
  const { principal, op, publicAccess } = input;
  const mutating = isMutatingOperation(op, input.mutating);
  const isGuest =
    !principal.authenticated && principal.callerKind === GUEST_CALLER_KIND;

  const guestRead = isGuest && input.guestReadAllowed === true && !mutating;
  const guestCreate =
    isGuest &&
    input.guestCreateAllowed === true &&
    input.op === 'create' &&
    mutating;
  if (isGuest) {
    if (!guestRead && !guestCreate) {
      return deny(401, 'AUTHENTICATION_REQUIRED', 'Authentication required');
    }
    if (guestCreate) {
      if (!holds(principal.permissions, permissionSlug(input, mutating))) {
        return deny(403, 'PERMISSION_DENIED', 'Permission denied.');
      }
    }
  } else if (
    !principal.authenticated &&
    !isOperationPublic(publicAccess, mutating)
  ) {
    return deny(401, 'AUTHENTICATION_REQUIRED', 'Authentication required');
  }

  if (input.signInOnly) return { allow: true, principal };

  if (!isGuest && !isOperationPublic(publicAccess, mutating)) {
    const bypass =
      principal.superAdminBypass === true &&
      input.allowSuperAdminBypass === true;
    if (
      !bypass &&
      !holds(principal.permissions, permissionSlug(input, mutating))
    ) {
      return deny(403, 'PERMISSION_DENIED', 'Permission denied.');
    }
  }

  if (
    input.body &&
    typeof input.body === 'object' &&
    !Array.isArray(input.body)
  ) {
    const columns = new Set([
      ...(input.tenantColumns ?? []),
      DEFAULT_TENANT_COLUMN,
    ]);
    for (const [key, value] of Object.entries(input.body)) {
      if (columns.has(whereColumnName(key)) && value !== principal.tenantId) {
        return deny(
          403,
          'TENANT_MISMATCH',
          'The request names a tenant other than the caller’s.',
        );
      }
    }
  }

  return { allow: true, principal };
}

/**
 * Remove every filter on a tenant column from a request `where`, unless the
 * principal is explicitly cross-tenant: the tenant a read acts in comes from
 * the principal, never from a query parameter.
 */
export function stripTenantFilters<T extends Record<string, unknown>>(
  principal: Pick<APIRequestPrincipal, 'allowCrossTenant'>,
  tenantColumns: ReadonlySet<string>,
  where: T | undefined,
): T | undefined {
  if (principal.allowCrossTenant || !where || tenantColumns.size === 0) {
    return where;
  }
  const kept: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(where)) {
    if (tenantColumns.has(resolveWhereKey(key).column)) continue;
    kept[key] = value;
  }
  return kept as T;
}

/**
 * The principal of a SvelteKit request, from `locals`, by the rules the
 * generated guard has always used (`principalFromLocals`): signed in when
 * `user` or `session` is an object or `smrtAuth === true` (never a callable
 * `locals.auth`); tenant from `tenantId`, then `user`, `session`,
 * `tenantContext`; permissions from the first defined of `permissions`, `permissionSet`,
 * `smrtPermissions`, `tenantContext.permissions` (an empty list is defined and
 * grants nothing; only string entries count; a deliberate narrowing of the old
 * any-source guard); a super-admin
 * bypass only from `tenantContext.superAdminBypass === true`. `locals` has no
 * cross-tenant marker, so `allowCrossTenant` is false.
 *
 * Pass `activeTenantId` (the tenant context the host already entered) as the
 * tenant when `locals` names none.
 */
export function apiPrincipalFromLocals(
  locals: unknown,
  activeTenantId?: string | null,
): APIRequestPrincipal {
  const fromLocals = principalFromLocals(locals);
  const l = (locals && typeof locals === 'object' ? locals : {}) as Record<
    string,
    unknown
  >;
  const context = l.tenantContext;
  const contextPermissions =
    context && typeof context === 'object'
      ? (context as Record<string, unknown>).permissions
      : undefined;
  const permissions = new Set<string>();
  // One authoritative source, as REST's single `principal.permissions`: the
  // first defined one. An empty list is defined and grants nothing.
  const source = [
    l.permissions,
    l.permissionSet,
    l.smrtPermissions,
    contextPermissions,
  ].find((candidate) => candidate !== undefined && candidate !== null);
  if (Array.isArray(source) || source instanceof Set) {
    for (const slug of source as Iterable<unknown>) {
      if (typeof slug === 'string') permissions.add(slug);
    }
  }
  // A guest (#5196) is this contract's unauthenticated principal of kind
  // `guest`; `locals.permissions` and `locals.tenantId` already carry its set.
  const guest = guestPrincipalOf(locals) !== null;
  return {
    tenantId: fromLocals.tenantId ?? activeTenantId ?? null,
    allowCrossTenant: false,
    ...(guest ? { callerKind: GUEST_CALLER_KIND } : {}),
    authenticated: fromLocals.authenticated,
    ...(fromLocals.userId ? { userId: fromLocals.userId } : {}),
    permissions,
    superAdminBypass: fromLocals.bypass,
    // The host's own marker, as REST's `callerKind` from `resolvePrincipal`:
    // an opaque string (a guest, an agent, a service), never client input.
    ...(typeof l.callerKind === 'string' &&
    l.callerKind.length > 0 &&
    l.callerKind.length <= 64
      ? { callerKind: l.callerKind }
      : {}),
  };
}
