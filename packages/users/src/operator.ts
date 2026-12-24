/**
 * Trusted, offline database administration. Never mount this entrypoint in a
 * request handler or generated REST/MCP surface. Possession of the database
 * connection is the authority; this is deliberately not a session API.
 * @packageDocumentation
 */
import {
  isEmbeddedDatabase,
  isPostgresDatabase,
  usesPostgresDialect,
  withEmbeddedWriteTransaction,
} from '@happyvertical/smrt-core';
import { withSystemContext } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { MembershipCollection } from './collections/MembershipCollection.js';
import { MembershipOverrideCollection } from './collections/MembershipOverrideCollection.js';
import { UsersPasswordCredentialCollection } from './collections/PasswordCredentialCollection.js';
import { PermissionCollection } from './collections/PermissionCollection.js';
import { RoleCollection } from './collections/RoleCollection.js';
import { TenantCollection } from './collections/TenantCollection.js';
import { UserCollection } from './collections/UserCollection.js';
import {
  INSTALLATION_OWNER_PERMISSION,
  INSTALLATION_OWNER_PERMISSION_DEFINITION,
} from './installation-owner-permission.js';
import {
  isValidEmail,
  normalizeEmail,
  normalizeUsername,
} from './models/User.js';
import { verifySecretHash } from './services/credential-hash.js';
import {
  PasswordCredentialService,
  type PasswordPolicyOptions,
} from './services/PasswordCredentialService.js';
import { PermissionResolver } from './services/PermissionResolver.js';
import {
  configuredMainTenantId,
  isInstallationOwner,
} from './services/PersonPermissionService.js';
import { MembershipStatus, TenantStatus, UserStatus } from './types/index.js';

/** Explicit immutable identities make retries safe across operator processes. */
export interface ProvisionPasswordOwnerInput {
  tenantId: string;
  tenantName: string;
  userId: string;
  email?: string;
  username?: string;
  password: string;
}

/** Public-safe result; no credentials, user objects, or session are returned. */
export interface ProvisionPasswordOwnerResult {
  status: 'created' | 'unchanged';
  tenantId: string;
  userId: string;
}

/** No provider, SQL, or password-policy error text crosses this boundary. */
export class OperatorProvisioningError extends Error {
  constructor() {
    super(
      'Owner provisioning refused. Verify the identities, password policy, and database state.',
    );
    this.name = 'OperatorProvisioningError';
  }
}

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Matches a hash made with the pepper or before one was configured. */
async function passwordMatches(
  password: string,
  pepper: string,
  encoded: string,
): Promise<boolean> {
  if (await verifySecretHash(password, pepper, encoded)) return true;
  return pepper !== '' && verifySecretHash(password, '', encoded);
}

/**
 * Provision a new PostgreSQL deployment owner atomically. Existing identities
 * are never adopted or repaired. A complete exact retry verifies the existing
 * password and returns without writing; changed passwords or grants are never
 * reset. The database must already have the application's migrated manifest.
 *
 * Supports PostgreSQL only: the operator lock and atomicity are tested against
 * the deployed dialect. Local bootstrap continues to use its existing API.
 *
 * `passwordPolicy` must carry the pepper the application signs people in with,
 * or its `allowUnpepperedPasswords`; otherwise this throws before any work.
 */
export async function provisionPasswordOwner(
  db: DatabaseInterface,
  input: ProvisionPasswordOwnerInput,
  passwordPolicy: PasswordPolicyOptions = {},
): Promise<ProvisionPasswordOwnerResult> {
  // Outside the sanitizing catch: a missing pepper is the operator's setting
  // to fix, and the message carries nothing private.
  const pepper =
    PasswordCredentialService.assertPepperConfigured(passwordPolicy);
  try {
    if (
      !isPostgresDatabase(db) ||
      !UUID.test(input.tenantId) ||
      !UUID.test(input.userId) ||
      typeof input.tenantName !== 'string' ||
      !input.tenantName.trim() ||
      input.tenantName.length > 200 ||
      (input.email !== undefined && !isValidEmail(input.email)) ||
      (input.username !== undefined && !normalizeUsername(input.username))
    )
      throw new OperatorProvisioningError();
    const email = normalizeEmail(input.email ?? '');
    const username = normalizeUsername(input.username);
    if (!email && !username) throw new OperatorProvisioningError();
    const tenantId = input.tenantId.toLowerCase();
    const userId = input.userId.toLowerCase();
    const tenantName = input.tenantName.trim();
    // Policy failures and hashing happen before any database mutation.
    const passwordHash = await PasswordCredentialService.preparePasswordHash(
      input.password,
      {
        id: userId,
        email,
        emailKey: email || null,
        username: username || null,
        usernameKey: username || null,
      },
      passwordPolicy,
    );
    return await withSystemContext(() =>
      withEmbeddedWriteTransaction(db, false, async (tx) => {
        // Serialize all operator provisioning, including overlapping identities
        // across tenants. Normal writers remain subject to unique constraints.
        await tx.query('SELECT pg_advisory_xact_lock(4158, 1)');
        const options = { db: tx };
        const users = await UserCollection.create(options);
        const tenants = await TenantCollection.create(options);
        const memberships = await MembershipCollection.create(options);
        const roles = await RoleCollection.create(options);
        const permissions = await PermissionResolver.create(options);
        const requireEffectivePermissions = async () => {
          // Resolve against the same transaction as the membership: role grants
          // alone do not account for tenant or membership DENY overrides.
          if (
            !(await permissions.resolvePermissions(userId, tenantId))
              .permissions.size
          )
            throw new OperatorProvisioningError();
        };
        const credentials =
          await UsersPasswordCredentialCollection.create(options);
        const tenant = await tenants.get({ id: tenantId });
        const user = await users.get({ id: userId });
        const emailMatches = email
          ? await users.list({ where: { emailKey: email }, limit: 2 })
          : [];
        const usernameMatches = username
          ? await users.list({ where: { usernameKey: username }, limit: 2 })
          : [];
        if (
          emailMatches.some((match) => match.id !== userId) ||
          usernameMatches.some((match) => match.id !== userId)
        )
          throw new OperatorProvisioningError();
        if (user) {
          const role = await roles.findBySlug('owner');
          const membership = await memberships.findByUserAndTenant(
            userId,
            tenantId,
          );
          const credential = await credentials.findByUserId(userId);
          if (
            !tenant ||
            tenant.name !== tenantName ||
            tenant.status !== TenantStatus.ACTIVE ||
            tenant.parentTenantId ||
            user.status !== UserStatus.ACTIVE ||
            (user.emailKey ?? '') !== email ||
            (user.usernameKey ?? '') !== username ||
            !role?.isSystem ||
            role.tenantId ||
            !membership ||
            membership.status !== MembershipStatus.ACTIVE ||
            membership.roleId !== role.id ||
            !credential ||
            credential.mustChange ||
            !(await passwordMatches(
              input.password.normalize('NFKC'),
              pepper,
              credential.passwordHash,
            ))
          )
            throw new OperatorProvisioningError();
          await requireEffectivePermissions();
          return { status: 'unchanged', tenantId, userId };
        }
        // Never attach an owner to an occupied or differently configured tenant.
        if (
          tenant &&
          (tenant.name !== tenantName ||
            tenant.status !== TenantStatus.ACTIVE ||
            tenant.parentTenantId ||
            (await memberships.list({ where: { tenantId }, limit: 1 })).length >
              0)
        )
          throw new OperatorProvisioningError();
        let role = await roles.findBySlug('owner');
        if (!role) {
          // Seed only a fresh authority catalog. Provisioning must never
          // re-grant permissions an operator removed from existing roles.
          if ((await roles.list({ limit: 1 })).length > 0)
            throw new OperatorProvisioningError();
          await roles.seedSystemRoles({ seedPermissions: true });
          role = await roles.findBySlug('owner');
        }
        if (!role?.id || !role.isSystem || role.tenantId)
          throw new OperatorProvisioningError();
        if (!tenant)
          await tenants.create({
            id: tenantId,
            slug: `operator-${tenantId}`,
            name: tenantName,
            _insertOnly: true,
          });
        await users.create({
          id: userId,
          slug: `operator-${userId}`,
          email,
          username: username || null,
          _insertOnly: true,
        });
        await memberships.create({
          userId,
          tenantId,
          roleId: role.id,
          _insertOnly: true,
        });
        await requireEffectivePermissions();
        if (
          !(await credentials.insertIfAbsent(userId, {
            passwordHash,
            mustChange: false,
            rotatedAt: new Date(),
            rotatedBy: 'operator',
          }))
        )
          throw new OperatorProvisioningError();
        return { status: 'created', tenantId, userId };
      }),
    );
  } catch {
    throw new OperatorProvisioningError();
  }
}

/** Who to make an installation owner. Ids only: never an email address. */
export interface GrantInstallationOwnerInput {
  userId: string;
  /**
   * The main tenant. Defaults to `packages.users.installation.mainTenantId`;
   * refused when it names a different tenant than that setting.
   */
  mainTenantId?: string;
}

/** Outcome of {@link grantInstallationOwner}. */
export interface GrantInstallationOwnerResult {
  status: 'granted' | 'unchanged';
  mainTenantId: string;
  userId: string;
}

/** Why {@link grantInstallationOwner} changed nothing. Safe to print. */
export class InstallationOwnerGrantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InstallationOwnerGrantError';
  }
}

/**
 * Give one person the installation-owner permission, in one transaction, as a
 * grant on their own membership in the main tenant. Works on SQLite and
 * PostgreSQL. Possession of the database connection is the authority: never
 * call this from a request handler or a REST, MCP or browser surface.
 *
 * It creates no user, tenant, membership or role grant, never removes a
 * denial, and changes nothing when the person already is an owner. Take the
 * permission away with `MembershipOverrideCollection.removeOverride()`, or
 * `denyPermission()` to also block a role that grants it.
 */
export async function grantInstallationOwner(
  db: DatabaseInterface,
  input: GrantInstallationOwnerInput,
): Promise<GrantInstallationOwnerResult> {
  const configured = configuredMainTenantId();
  const mainTenantId = input.mainTenantId?.trim() || configured;
  const userId = input.userId?.trim();
  if (!mainTenantId) {
    throw new InstallationOwnerGrantError(
      'No main tenant: set packages.users.installation.mainTenantId or pass its id.',
    );
  }
  if (configured && configured !== mainTenantId) {
    throw new InstallationOwnerGrantError(
      'The tenant given is not the configured main tenant.',
    );
  }
  if (!userId) throw new InstallationOwnerGrantError('No user id given.');
  if (
    usesPostgresDialect(db) &&
    !(UUID.test(mainTenantId) && UUID.test(userId))
  )
    throw new InstallationOwnerGrantError('Tenant and user ids must be UUIDs.');

  return withSystemContext(() =>
    withEmbeddedWriteTransaction(db, isEmbeddedDatabase(db), async (tx) => {
      // First statement, before any snapshot: a denial being written now is
      // either seen below or waits and then replaces this grant. SQLite
      // already holds the write lock.
      if (usesPostgresDialect(db))
        await tx.query(
          'LOCK TABLE membership_overrides IN SHARE ROW EXCLUSIVE MODE',
        );
      const options = { db: tx };
      const owner = () =>
        isInstallationOwner(userId, { ...options, mainTenant: mainTenantId });
      if (await owner()) return { status: 'unchanged', mainTenantId, userId };

      const tenant = await (await TenantCollection.create(options)).get({
        id: mainTenantId,
      });
      if (!tenant?.isActive() || tenant.parentTenantId)
        throw new InstallationOwnerGrantError(
          'The main tenant must be an existing, active tenant with no parent.',
        );
      const user = await (await UserCollection.create(options)).get({
        id: userId,
      });
      if (!user?.isActive() || !user.canHoldSession())
        throw new InstallationOwnerGrantError(
          'The user must be an existing, active person.',
        );
      const membership = await (
        await MembershipCollection.create(options)
      ).findByUserAndTenant(userId, mainTenantId);
      if (!membership?.id || !membership.isActive())
        throw new InstallationOwnerGrantError(
          'The user must be an active member of the main tenant.',
        );
      const permissions = await PermissionCollection.create(options);
      const permission = await permissions.findOrCreate(
        INSTALLATION_OWNER_PERMISSION,
        INSTALLATION_OWNER_PERMISSION_DEFINITION,
      );
      const overrides = await MembershipOverrideCollection.create(options);
      const permissionId = permission.id as string;
      if (
        (await overrides.getDeniedPermissionIds(membership.id)).includes(
          permissionId,
        )
      )
        throw new InstallationOwnerGrantError(
          'The user is explicitly denied this permission; remove the denial first.',
        );
      await overrides.grantPermission(membership.id, permissionId);
      if (!(await owner()))
        throw new InstallationOwnerGrantError('The grant did not take effect.');
      return { status: 'granted', mainTenantId, userId };
    }),
  );
}
