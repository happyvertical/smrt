/**
 * The two plain questions an application asks about a person:
 * `can()` ("may this person do X in this tenant?") and
 * `isInstallationOwner()` ("does this person run this installation?").
 *
 * Both read live rows through {@link PermissionResolver}. Neither looks at an
 * email address, a role name or how many owners there are.
 * @packageDocumentation
 */

import { getPackageConfig } from '@happyvertical/smrt-config';
import {
  getRequestPrincipal,
  type SmrtClassOptions,
  usesPostgresDialect,
} from '@happyvertical/smrt-core';
import { withSystemContext } from '@happyvertical/smrt-tenancy';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import {
  INSTALLATION_OWNER_PERMISSION,
  INSTALLATION_OWNER_PERMISSION_DEFINITION,
} from '../installation-owner-permission.js';
import { registerPermissionDefinitions } from '../permission-registry.js';
import { withoutListBounds } from './authorization-read-options.js';
import { PermissionResolver } from './PermissionResolver.js';
import { getCurrentSessionPermissionContext } from './SessionPermissionContext.js';

/** A stored row or its id. Only the id is used; the row is read again. */
export type PermissionSubject =
  | string
  | { readonly id?: string | null }
  | null
  | undefined;

/** Options for {@link isInstallationOwner}. */
export interface InstallationOwnerOptions extends SmrtClassOptions {
  /**
   * The installation's main tenant. Defaults to
   * `packages.users.installation.mainTenantId` in `smrt.config`. With neither,
   * nobody is an installation owner: the only tenant, or the first one, is
   * never assumed.
   */
  mainTenant?: PermissionSubject;
  /**
   * Ask only who the person is, not what the current request may do: a session
   * ceiling or the scopes of a token do not turn the answer into `false`. For a
   * host that applies those limits itself, operation by operation. Never use
   * the answer alone to let a limited request do something.
   */
  ignoreRequestLimits?: boolean;
}

/** The `installation` slice of the `users` package config. */
export interface InstallationPackageConfig extends Record<string, unknown> {
  installation?: { mainTenantId?: string };
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function subjectId(subject: PermissionSubject): string | null {
  const id = typeof subject === 'string' ? subject : subject?.id;
  return typeof id === 'string' && id.trim() ? id.trim() : null;
}

/**
 * What the current request already withheld from this person. A session with a
 * permission ceiling, a REST principal, or work run as a person with a fixed
 * permission set stays capped here too; none of them can add anything. A check
 * about somebody else is not capped by the caller's own permissions.
 */
function withheldByRequest(
  userId: string,
  permission: string,
  tenantId: string,
): boolean {
  const principal = getRequestPrincipal();
  if (principal?.userId === userId && !principal.permissions.has(permission)) {
    // These slugs are what the person holds in the principal's own tenant. They
    // say nothing about another one, but only a host that states the caller is
    // the user themself rules out an agent or a reduced token.
    if (principal.tenantId === tenantId || principal.callerKind !== 'user') {
      return true;
    }
  }
  const context = getCurrentSessionPermissionContext();
  if (context?.userId !== userId) return false;
  const ceiling = context.session?.permissionCeiling;
  if (Array.isArray(ceiling)) return !ceiling.includes(permission);
  return (
    context.session === null &&
    !context.systemContext &&
    !context.permissionSet.has(permission)
  );
}

async function holds(
  person: PermissionSubject,
  permission: string,
  tenant: PermissionSubject,
  options: SmrtClassOptions,
  requireMainTenant: boolean,
  ignoreRequestLimits = false,
): Promise<boolean> {
  const userId = subjectId(person);
  const tenantId = subjectId(tenant);
  if (!userId || !tenantId || !permission) return false;
  if (!ignoreRequestLimits && withheldByRequest(userId, permission, tenantId))
    return false;

  return withSystemContext(async () => {
    const bounded = withoutListBounds(options);
    const users = await UserCollection.create(bounded);
    // PostgreSQL ids are native UUIDs: any other text is an error there, not
    // "no such row".
    if (
      usesPostgresDialect(users.db) &&
      !(UUID.test(userId) && UUID.test(tenantId))
    ) {
      return false;
    }
    const user = await users.get({ id: userId });
    if (!user?.isActive()) return false;
    // A service principal is valid in its one tenant; an unknown kind nowhere.
    if (
      !user.canHoldSession() &&
      !(user.isServicePrincipal() && user.servicePrincipalTenantId === tenantId)
    ) {
      return false;
    }
    const tenants = await TenantCollection.create(bounded);
    const row = await tenants.get({ id: tenantId });
    if (!row?.isActive()) return false;
    const memberships = await MembershipCollection.create(bounded);
    const membership = await memberships.findByUserAndTenant(userId, tenantId);
    if (membership && !membership.isActive()) return false;
    if (requireMainTenant) {
      // A person, holding it directly, in a tenant nobody sits above: a parent
      // tenant could otherwise pass authority down into the main tenant.
      if (!user.canHoldSession() || !membership || row.parentTenantId) {
        return false;
      }
    }
    const resolver = await PermissionResolver.create(options);
    return resolver.hasPermission(userId, tenantId, permission, { membership });
  });
}

/**
 * Whether this person holds this permission in this tenant right now.
 *
 * Reads live rows on every call: a disabled person, an inactive tenant, an
 * ended or suspended membership and a denied permission all answer `false`.
 * Role, group, override and tenant-hierarchy rules are
 * {@link PermissionResolver}'s. System context and super-admin bypass never
 * turn the answer into `true`, and a permission ceiling on the person's own
 * request still applies. A failed read throws; treat that as a refusal.
 *
 * @example
 * ```typescript
 * if (!(await can(user, 'invoices.approve', tenant, { db }))) error(403);
 * ```
 */
export async function can(
  person: PermissionSubject,
  permission: string,
  tenant: PermissionSubject,
  options: SmrtClassOptions,
): Promise<boolean> {
  return holds(person, permission, tenant, options, false);
}

/**
 * Whether this person is an owner of the installation: they hold
 * {@link INSTALLATION_OWNER_PERMISSION} through their own active membership in
 * the main tenant. There can be any number of owners.
 *
 * Owning another tenant answers `false`, and so does a main tenant that is not
 * stated, does not exist, is inactive, or sits under a parent tenant. Grant the
 * first one with `smrt users:grant-installation-owner`.
 *
 * @example
 * ```typescript
 * if (!(await isInstallationOwner(user, { db }))) error(403);
 * ```
 */
export async function isInstallationOwner(
  person: PermissionSubject,
  options: InstallationOwnerOptions,
): Promise<boolean> {
  const { mainTenant, ignoreRequestLimits, ...classOptions } = options;
  return holds(
    person,
    INSTALLATION_OWNER_PERMISSION,
    mainTenant === undefined ? configuredMainTenantId() : mainTenant,
    classOptions,
    true,
    ignoreRequestLimits === true,
  );
}

/** `packages.users.installation.mainTenantId`, or `null` when unset. */
export function configuredMainTenantId(): string | null {
  const config = getPackageConfig<InstallationPackageConfig>('users', {});
  return subjectId(config.installation?.mainTenantId);
}

let registered = false;

/**
 * Put the installation-owner permission in the permission catalog, so role
 * seeding gives it to the built-in `owner` role. For an application with one
 * tenant (a local installation), where the tenant's owner is the
 * installation's owner. Call it before the runtime starts.
 *
 * Without this call no role ever receives the permission, and a wildcard
 * pattern (`*`) never matches it for any role but the built-in `owner`.
 */
export function registerInstallationOwnerPermission(): void {
  if (registered) return;
  registered = true;
  registerPermissionDefinitions([INSTALLATION_OWNER_PERMISSION_DEFINITION]);
}
