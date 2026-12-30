/**
 * UserCollection - Collection manager for User objects
 * @packageDocumentation
 */

import { isPostgresDatabase, SmrtCollection } from '@happyvertical/smrt-core';
import { BackfillTracker } from '@happyvertical/smrt-core/backfills';
import {
  AmbiguousOidcIdentityError,
  CanonicalPersonProfileError,
  normalizeIdentityEmail,
  OidcIdentity,
  OidcIdentityCollection,
  type Profile,
  ProfileCollection,
} from '@happyvertical/smrt-profiles/identity';
import {
  coordinateOidcProvisioning,
  createOidcProvisioningPerson,
  insertOidcProvisioningIdentity,
  isOidcProvisioningRaceConflict,
  saveOidcRaceArbiter,
} from '@happyvertical/smrt-profiles/internal/oidc-provisioning';
import {
  getCurrentTenant,
  withSystemContext,
} from '@happyvertical/smrt-tenancy';
import type { getDatabase } from '@happyvertical/sql';
import { USER_EMAIL_KEY_BACKFILL_NAME } from '../migrations/backfillUserEmailKeys.js';
import { User } from '../models/User.js';
import { MembershipStatus, TenantStatus, UserStatus } from '../types/index.js';
import { MembershipCollection } from './MembershipCollection.js';
import { TenantCollection } from './TenantCollection.js';

type DatabaseInterface = Awaited<ReturnType<typeof getDatabase>>;

/** Internal invitation validation; never authorizes a destination or rebinds identity. */
export async function requireExistingOwnedPerson(
  db: DatabaseInterface,
  userId: string,
  lock = true,
): Promise<Profile> {
  return withSystemContext(async () => {
    const unavailable = () =>
      new CanonicalPersonProfileError(
        'email_mismatch',
        'Owned Person identity is unavailable',
      );
    if (lock && isPostgresDatabase(db))
      await db.query('SELECT id FROM users WHERE id = ? FOR UPDATE', userId);
    const users = await UserCollection.create({ db });
    const user = await users.get({ id: userId }, { cache: false });
    if (
      !user ||
      user.status !== UserStatus.ACTIVE ||
      !user.profileId ||
      !user.email
    )
      throw unavailable();
    if ((await users.findCanonicalByEmail(user.email))?.id !== userId)
      throw unavailable();
    const owners = await users.list({
      where: { profileId: user.profileId },
      limit: 2,
    });
    if (owners.length !== 1 || owners[0].id !== userId) throw unavailable();
    if (lock && isPostgresDatabase(db))
      await db.query(
        'SELECT id FROM profiles WHERE id = ? FOR UPDATE',
        user.profileId,
      );
    const profiles = await ProfileCollection.create({ db });
    const profile = await profiles.get(
      { id: user.profileId },
      { cache: false },
    );
    const person = await db.get('profiles', {
      id: user.profileId,
      _meta_type: '@happyvertical/smrt-profiles:Person',
    });
    if (
      !person ||
      !profile ||
      (await profile.getTypeSlug()) !== 'person' ||
      normalizeIdentityEmail(profile.email ?? '') !==
        normalizeIdentityEmail(user.email)
    )
      throw unavailable();
    if (profile.tenantId == null) {
      return profiles.requireCanonicalGlobalPerson(user.profileId, user.email);
    }
    if (lock && isPostgresDatabase(db))
      await db.query(
        'SELECT id FROM memberships WHERE user_id = ? AND tenant_id = ? FOR UPDATE',
        userId,
        profile.tenantId,
      );
    const membership = await (
      await MembershipCollection.create({ db })
    ).findByUserAndTenant(userId, profile.tenantId);
    const tenant = await (await TenantCollection.create({ db })).get(
      { id: profile.tenantId },
      { cache: false },
    );
    if (
      !membership ||
      membership.status !== MembershipStatus.ACTIVE ||
      tenant?.status !== TenantStatus.ACTIVE
    )
      throw unavailable();
    return profile;
  });
}

/**
 * OIDC claims used for identity resolution
 */
export interface OidcClaims {
  /** Subject identifier from IdP */
  sub: string;
  /** Issuer URL */
  iss: string;
  /** User's email address */
  email?: string;
  /** Whether the IdP verified the email address */
  email_verified?: boolean;
  /** User's display name */
  name?: string;
  /** Preferred username */
  preferred_username?: string;
  /**
   * Hosted domain the provider asserts in the ID token (Google's `hd`, set for
   * Workspace accounts). Read only by the email-authority check (#5849); never
   * used to provision or select an account.
   */
  hd?: string;
  /**
   * Group names from the provider's groups claim, read only for the sign-in
   * allowlist (#6060). Never used to provision or select an account.
   */
  groups?: string[];
}

/** OIDC claims after the provisioning boundary validates and normalizes email. */
export type NormalizedOidcClaims = Readonly<OidcClaims & { email: string }>;

/**
 * Result of OIDC identity resolution
 */
export interface OidcIdentityResult {
  /** The User record */
  user: User;
  /** The linked Profile */
  profile: Profile;
  /** The OidcIdentity linking profile to IdP */
  oidcIdentity: OidcIdentity;
  /** Whether the profile was newly created */
  created: boolean;
}

/** Context passed after OIDC claims are validated and before provisioning. */
export interface OidcProfileResolverContext {
  /** Transaction-bound database; use this for every resolver read/write. */
  db: DatabaseInterface;
  /**
   * Frozen normalized claim snapshot. OidcLoginService supplies
   * protocol-validated claims; direct collection callers must provide claims
   * from a trusted boundary.
   */
  claims: NormalizedOidcClaims;
  /** Configured provider key. */
  provider: string;
  /** Transaction-bound User collection. */
  users: UserCollection;
}

/**
 * Resolve a consumer-owned canonical Profile before User/session creation.
 *
 * Return `undefined` for the secure default, `null` to reject login, or a
 * Profile to select it explicitly. For a new issuer/subject, a supplied Profile
 * is still required to be the unique, unowned global Person for the verified
 * email. For an exact existing issuer/subject, `null` still rejects login and a
 * supplied Profile must be the already-linked Profile; the hook cannot rebind
 * identity authority. Stable-link owner and canonical-Person checks still
 * apply. The hook may be retried after a concurrent unique-key race and must
 * therefore be idempotent.
 */
export type OidcProfileResolver = (
  context: OidcProfileResolverContext,
) => Profile | null | undefined | Promise<Profile | null | undefined>;

/** Application authorization for binding a new OIDC identity to an owner. */
export interface OidcProfileOwnerAuthorization {
  /** Canonical global Person selected by the application. */
  profile: Profile;
  /** Existing User the application authorizes as that Profile's owner. */
  user: User;
  /**
   * Refuse the binding when the Profile already holds an identity of this
   * issuer with another subject. Checked again after the owner's row lock is
   * held, so it also serializes concurrent first bindings across processes.
   */
  oneIdentityPerIssuer?: boolean;
}

/** Transaction-bound context supplied to the owner authorization callback. */
export type OidcProfileOwnerAuthorizerContext = OidcProfileResolverContext;

/**
 * Explicitly authorize first OIDC binding to a pre-provisioned Profile/User.
 *
 * Return `undefined` to preserve SMRT's secure default, `null` to reject the
 * login, or both the canonical Profile and its existing owning User. SMRT
 * reloads and verifies both records inside the provisioning transaction; the
 * returned objects are never trusted as proof of ownership. The callback may
 * be retried after a concurrent unique-key race and must be idempotent.
 */
export type OidcProfileOwnerAuthorizer = (
  context: OidcProfileOwnerAuthorizerContext,
) =>
  | OidcProfileOwnerAuthorization
  | null
  | undefined
  | Promise<OidcProfileOwnerAuthorization | null | undefined>;

export type OidcProvisioningErrorCode =
  | 'ambiguous_identity'
  | 'concurrency_conflict'
  | 'profile_owned'
  | 'rejected'
  | 'transaction_required'
  | 'user_email_backfill_required'
  | 'user_email_conflict';

/** Fail-closed OIDC identity provisioning error. */
export class OidcProvisioningError extends Error {
  constructor(
    readonly code: OidcProvisioningErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'OidcProvisioningError';
  }
}

/**
 * Options for getOrCreateFromOidc
 */
export interface GetOrCreateFromOidcOptions {
  /** If false, skip recording login timestamp (default: true) */
  recordLogin?: boolean;
  /**
   * Provision a user even when the IdP explicitly reported the email as
   * unverified (`email_verified: false`). Default false (#1400): refuse to
   * create/resolve a user from a known-unverified address. Has no effect when
   * the claim is absent — an IdP that omits `email_verified` makes no
   * assertion, so it cannot be enforced.
   */
  allowUnverifiedEmail?: boolean;
  /**
   * Optional application resolver invoked inside the provisioning transaction
   * after token/claim validation and before OIDC identity, User, or session
   * creation. Return a canonical Profile, `null` to reject, or `undefined` to
   * use SMRT's secure default.
   */
  resolveProfile?: OidcProfileResolver;
  /**
   * Explicitly authorize a first issuer/subject binding to a pre-provisioned
   * canonical Profile and its existing owner. A successful authorization
   * requires `email_verified === true` and is revalidated atomically by SMRT.
   */
  authorizeProfileOwner?: OidcProfileOwnerAuthorizer;
}

/**
 * Collection for managing User objects
 */
export class UserCollection extends SmrtCollection<User> {
  static readonly _itemClass = User;
  private userEmailKeysReadyPromise: Promise<void> | null = null;

  /**
   * Read only the current active tenant actor's exact owned Person, including a
   * preserved Person in another family. No identity or membership is created.
   */
  async requireOwnedPersonForTenant(
    userId: string,
    tenantId: string,
  ): Promise<Profile> {
    this.assertPersonActor(userId, tenantId);
    const profile = await this.loadOwnedPersonForTenant(userId, tenantId, true);
    if (!profile) throw new Error('Owned Person identity is unavailable');
    return profile;
  }

  /**
   * Read the current actor's own Person in this tenant by account binding.
   * A local account may have no email. Email never proves ownership here.
   * This does not verify a mailbox or resolve a global or preserved Person.
   */
  async requireTenantOwnedPerson(
    userId: string,
    tenantId: string,
  ): Promise<Profile> {
    this.assertPersonActor(userId, tenantId);
    const unavailable = () =>
      new CanonicalPersonProfileError(
        'email_mismatch',
        'Owned Person identity is unavailable',
      );
    if (!(await this.hasActivePersonMembership(userId, tenantId, true)))
      throw unavailable();

    const db = this.options.db as DatabaseInterface;
    const user = await this.get({ id: userId }, { cache: false });
    if (user?.status !== UserStatus.ACTIVE || !user.profileId)
      throw unavailable();
    const owners = await this.list({
      where: { profileId: user.profileId },
      limit: 2,
    });
    if (owners.length !== 1 || owners[0].id !== userId) throw unavailable();

    if (isPostgresDatabase(db))
      await db.query(
        'SELECT id FROM profiles WHERE id = ? AND tenant_id = ? FOR UPDATE',
        user.profileId,
        tenantId,
      );
    const person = await db.get('profiles', {
      id: user.profileId,
      tenant_id: tenantId,
      _meta_type: '@happyvertical/smrt-profiles:Person',
    });
    if (!person) throw unavailable();
    const profile = await (await ProfileCollection.create({ db })).get(
      { id: user.profileId, tenantId },
      { cache: false },
    );
    if (
      profile?.id !== user.profileId ||
      profile.tenantId !== tenantId ||
      (await profile.getTypeSlug()) !== 'person' ||
      (profile.email ?? '').trim().toLowerCase() !==
        user.email.trim().toLowerCase()
    )
      throw unavailable();
    return profile;
  }

  private assertPersonActor(userId: string, tenantId: string): void {
    const context = getCurrentTenant();
    if (
      !userId ||
      !tenantId ||
      context?.userId !== userId ||
      context.tenantId !== tenantId ||
      context.superAdminBypass
    )
      throw new Error('Owned Person identity is unavailable');
  }

  /**
   * Test an exact User/Person pair for an already-authorized server workflow.
   * The active tenant must match the authority tenant. No identity is returned,
   * and this check grants no authority over a resource or another tenant.
   */
  async matchesOwnedPersonForTenant(
    userId: string,
    profileId: string,
    tenantId: string,
  ): Promise<boolean> {
    const context = getCurrentTenant();
    if (
      !userId ||
      !profileId ||
      context?.tenantId !== tenantId ||
      context.superAdminBypass
    )
      return false;
    try {
      const profile = await this.loadOwnedPersonForTenant(
        userId,
        tenantId,
        false,
      );
      return profile?.id === profileId;
    } catch (cause) {
      if (cause instanceof CanonicalPersonProfileError) return false;
      throw cause;
    }
  }

  private async loadOwnedPersonForTenant(
    userId: string,
    tenantId: string,
    lock: boolean,
  ): Promise<Profile | null> {
    if (!(await this.hasActivePersonMembership(userId, tenantId, lock)))
      return null;
    return requireExistingOwnedPerson(
      this.options.db as DatabaseInterface,
      userId,
      lock,
    );
  }

  private async hasActivePersonMembership(
    userId: string,
    tenantId: string,
    lock: boolean,
  ): Promise<boolean> {
    const db = this.options.db as DatabaseInterface;
    if (lock && isPostgresDatabase(db)) {
      await db.query('SELECT id FROM users WHERE id = ? FOR UPDATE', userId);
      await db.query(
        'SELECT id FROM memberships WHERE user_id = ? AND tenant_id = ? FOR UPDATE',
        userId,
        tenantId,
      );
    }
    const membership = await (
      await MembershipCollection.create({ db })
    ).findByUserAndTenant(userId, tenantId);
    const tenant = await (await TenantCollection.create({ db })).get(
      { id: tenantId },
      { cache: false },
    );
    return Boolean(
      membership?.isActive() && tenant?.status === TenantStatus.ACTIVE,
    );
  }

  /**
   * Find user by email address
   */
  async findByEmail(email: string): Promise<User | null> {
    // An empty address names no one; service principals (#5245) carry ''.
    if (typeof email !== 'string' || email.trim() === '') return null;
    const results = await this.list({
      where: { email },
      limit: 1,
    });
    return results.length > 0 ? results[0] : null;
  }

  /** Indexed identity lookup with readiness and ambiguity guards. */
  async findCanonicalByEmail(email: string): Promise<User | null> {
    const matches = await this.findUsersByNormalizedEmail(
      normalizeIdentityEmail(email),
    );
    if (matches.length > 1) throw new Error('Ambiguous User email identity');
    return matches[0] ?? null;
  }

  /**
   * Find user by profile ID
   */
  async findByProfile(profileId: string): Promise<User | null> {
    const results = await this.list({
      where: { profileId },
      limit: 1,
    });
    return results.length > 0 ? results[0] : null;
  }

  /**
   * Find users by status
   */
  async findByStatus(status: UserStatus): Promise<User[]> {
    return await this.list({
      where: { status },
      orderBy: 'created_at DESC',
    });
  }

  /**
   * Find all active users
   */
  async findActive(): Promise<User[]> {
    return await this.findByStatus(UserStatus.ACTIVE);
  }

  /**
   * Find all pending users
   */
  async findPending(): Promise<User[]> {
    return await this.findByStatus(UserStatus.PENDING);
  }

  /**
   * Get or create user for a profile
   */
  async getOrCreateForProfile(
    profileId: string,
    email: string,
    defaults: Partial<{ status: UserStatus }> = {},
  ): Promise<User> {
    const existing = await this.findByProfile(profileId);
    if (existing) {
      return existing;
    }

    const user = await this.create({
      profileId,
      email,
      status: defaults.status ?? UserStatus.ACTIVE,
    });
    await user.save();
    return user;
  }

  /**
   * Get or create user from OIDC claims
   *
   * This is the primary method for resolving identity from an OIDC login.
   * It handles the full flow:
   * 1. Find or create Profile from OIDC claims (via smrt-profiles)
   * 2. Link OidcIdentity to the Profile
   * 3. Find or create User linked to the Profile
   *
   * Direct callers must supply claims from a trusted, already validated token
   * boundary. OidcLoginService performs discovery, token exchange, issuer and
   * subject validation, and verified-email source pairing before calling this
   * collection method.
   *
   * @param claims - Trusted OIDC token claims (sub, iss, email, name)
   * @param provider - Provider name (e.g., 'kanidm', 'keycloak', 'google')
   * @param options - Login recording, unverified-email compatibility, Profile
   * resolution, and explicit owner authorization. Hooks run inside the
   * provisioning transaction, may be retried, and must be idempotent. A
   * resolver result must still be the unique, global, unowned Person. An owner
   * authorization must select both the canonical Person and its existing sole
   * approved User owner. Existing identities can only be confirmed, never
   * rebound.
   * @returns User, Profile, OidcIdentity, and whether profile was created
   *
   * @example
   * ```typescript
   * const userCollection = await UserCollection.create({ db: dbConfig });
   *
   * // In your OIDC callback handler:
   * const { user, profile } = await userCollection.getOrCreateFromOidc(
   *   {
   *     sub: tokenClaims.sub,
   *     iss: tokenClaims.iss,
   *     email: tokenClaims.email,
   *     name: tokenClaims.name,
   *   },
   *   'kanidm'
   * );
   *
   * // User and profile are now available
   * // Login was auto-recorded; pass { recordLogin: false } to skip
   * ```
   */
  async getOrCreateFromOidc(
    claims: OidcClaims,
    provider: string,
    options?: GetOrCreateFromOidcOptions,
  ): Promise<OidcIdentityResult> {
    // Validate required OIDC claims at runtime
    const sub = claims?.sub;
    const iss = claims?.iss;
    if (
      typeof sub !== 'string' ||
      sub.trim().length === 0 ||
      typeof iss !== 'string' ||
      iss.trim().length === 0
    ) {
      throw new Error(
        'Invalid OIDC claims: both "sub" and "iss" must be non-empty strings.',
      );
    }

    // Email is required for user creation and is canonicalized before any
    // resolver or persistence operation.
    const suppliedEmail = claims.email;
    if (typeof suppliedEmail !== 'string' || !suppliedEmail.trim()) {
      throw new Error(
        'OIDC claims missing required "email" for user creation.',
      );
    }
    const email = normalizeIdentityEmail(suppliedEmail);

    // #1400: refuse an email the IdP explicitly marked unverified. Only an
    // explicit `email_verified === false` hard-fails; an absent claim makes no
    // assertion and cannot be enforced. Opt out with allowUnverifiedEmail.
    const allowUnverified = options?.allowUnverifiedEmail === true;
    if (claims.email_verified === false && !allowUnverified) {
      throw new Error(
        'OIDC claims report an unverified email; refusing to provision a user.',
      );
    }

    const normalizedClaims: NormalizedOidcClaims = Object.freeze({
      ...claims,
      sub,
      iss,
      email,
    });
    const db = this.requireProvisioningDatabase();
    return coordinateOidcProvisioning({
      db,
      lockKeys: [
        `identity:${OidcIdentity.buildIdentityKey(iss, sub)}`,
        `email:${email}`,
      ],
      isRaceConflict: isUserOidcRaceConflict,
      createTransactionError: (message, cause) =>
        new OidcProvisioningError('transaction_required', message, {
          cause,
        }),
      createConcurrencyError: (cause) =>
        new OidcProvisioningError(
          'concurrency_conflict',
          'Concurrent OIDC provisioning did not converge on one identity.',
          { cause },
        ),
      rebindRootResult: (result, rootDb) =>
        this.rebindOidcProvisioningResult(result, rootDb),
      provision: (tx) =>
        withSystemContext(async () => {
          const users =
            tx === db ? this : await UserCollection.create({ db: tx });
          return users.provisionOidcIdentity(
            normalizedClaims,
            provider,
            options,
            tx,
          );
        }),
    });
  }

  /**
   * Disconnect one OIDC identity from a User (#5760), only while another
   * working sign-in method remains. The check and the delete run in one
   * transaction under the same per-email lock OIDC linking uses, so two
   * concurrent removals cannot both pass it. Another OIDC identity of the same
   * Profile counts as a remaining method; `hasOtherSignInMethod` is the app's
   * answer for everything else (password, passkey, emailed link: the set is
   * app-defined), must not count OIDC identities, and is required so a caller
   * cannot forget the guard. A false answer refuses with
   * `OidcProvisioningError('rejected')` and removes nothing. The identity must
   * belong to the User's own Profile. Returns false when there was nothing to
   * remove.
   */
  async unlinkOidcIdentity(
    userId: string,
    identity: { issuer: string; subject: string },
    options: {
      hasOtherSignInMethod: (context: {
        db: DatabaseInterface;
      }) => boolean | Promise<boolean>;
    },
  ): Promise<boolean> {
    if (typeof options?.hasOtherSignInMethod !== 'function') {
      throw new TypeError('unlinkOidcIdentity requires hasOtherSignInMethod.');
    }
    const user = await this.get({ id: userId }, { cache: false });
    if (!user?.profileId || !user.email) return false;
    const profileId = user.profileId;
    const db = this.requireProvisioningDatabase();
    return coordinateOidcProvisioning({
      db,
      lockKeys: [`email:${normalizeIdentityEmail(user.email)}`],
      isRaceConflict: isUserOidcRaceConflict,
      createTransactionError: (message, cause) =>
        new OidcProvisioningError('transaction_required', message, { cause }),
      createConcurrencyError: (cause) =>
        new OidcProvisioningError(
          'concurrency_conflict',
          'Concurrent OIDC changes did not converge.',
          { cause },
        ),
      provision: (tx) =>
        withSystemContext(async () => {
          const identities = await OidcIdentityCollection.create({ db: tx });
          const held = await identities.findByProfile(profileId);
          const target = held.find(
            (item) =>
              item.issuer === identity.issuer &&
              item.subject === identity.subject,
          );
          if (!target) return false;
          const otherOidc = held.some(
            (item) => item !== target && item.id !== target.id,
          );
          if (!otherOidc && !(await options.hasOtherSignInMethod({ db: tx }))) {
            throw new OidcProvisioningError(
              'rejected',
              'Another sign-in method is required before disconnecting.',
            );
          }
          return identities.unlinkFromProfile(
            profileId,
            identity.issuer,
            identity.subject,
          );
        }),
    });
  }

  private requireProvisioningDatabase(): DatabaseInterface {
    const db = this.options.db;
    if (!db || typeof db !== 'object' || !('query' in db)) {
      throw new OidcProvisioningError(
        'transaction_required',
        'OIDC provisioning requires an initialized database.',
      );
    }
    return db as DatabaseInterface;
  }

  private async provisionOidcIdentity(
    claims: NormalizedOidcClaims,
    provider: string,
    options: GetOrCreateFromOidcOptions | undefined,
    db: DatabaseInterface,
  ): Promise<OidcIdentityResult> {
    const { ProfileCollection } = await import(
      '@happyvertical/smrt-profiles/identity'
    );
    const profileCollection = await ProfileCollection.create({ db });
    const identityCollection = await OidcIdentityCollection.create({ db });
    const existingIdentity = await this.findUniqueOidcIdentity(
      identityCollection,
      claims,
    );
    const createResolverContext = (): OidcProfileResolverContext => ({
      // Never expose the internal snapshot used for retry locks and
      // persistence. A frozen copy keeps an application callback from
      // changing the authenticated identity across attempts.
      claims: Object.freeze({ ...claims }),
      db,
      provider,
      users: this,
    });
    const resolvedProfile = options?.resolveProfile
      ? await options.resolveProfile(createResolverContext())
      : undefined;
    if (resolvedProfile === null) {
      throw new OidcProvisioningError(
        'rejected',
        'OIDC provisioning was rejected by the application resolver.',
      );
    }
    const ownerAuthorization = options?.authorizeProfileOwner
      ? await options.authorizeProfileOwner(createResolverContext())
      : undefined;
    if (ownerAuthorization === null) {
      throw new OidcProvisioningError(
        'rejected',
        'OIDC provisioning was rejected by the application owner authorizer.',
      );
    }
    const validatedOwnerAuthorization = ownerAuthorization
      ? await this.validateProfileOwnerAuthorization(
          ownerAuthorization,
          claims,
          profileCollection,
        )
      : undefined;
    if (
      validatedOwnerAuthorization &&
      resolvedProfile &&
      requireId(resolvedProfile.id, 'Resolved Profile') !==
        requireId(validatedOwnerAuthorization.profile.id, 'Authorized Profile')
    ) {
      throw new OidcProvisioningError(
        'rejected',
        'Application Profile resolution and owner authorization selected different Profiles.',
      );
    }

    if (existingIdentity) {
      const profileId = requireId(
        existingIdentity.profileId,
        'OIDC identity Profile',
      );
      if (
        resolvedProfile &&
        requireId(resolvedProfile.id, 'Resolved Profile') !== profileId
      ) {
        throw new OidcProvisioningError(
          'rejected',
          'An application resolver cannot rebind an existing OIDC identity.',
        );
      }
      if (
        validatedOwnerAuthorization &&
        requireId(
          validatedOwnerAuthorization.profile.id,
          'Authorized Profile',
        ) !== profileId
      ) {
        throw new OidcProvisioningError(
          'rejected',
          'An application owner authorizer cannot rebind an existing OIDC identity.',
        );
      }
      const owners = validatedOwnerAuthorization
        ? [validatedOwnerAuthorization.user]
        : await this.findProfileOwners(profileId);
      if (owners.length > 1) {
        throw new OidcProvisioningError(
          'profile_owned',
          `Profile ${profileId} belongs to multiple Users.`,
        );
      }
      const profile = validatedOwnerAuthorization
        ? validatedOwnerAuthorization.profile
        : await profileCollection.reserveCanonicalIdentityEmail(
            profileId,
            owners[0] ? undefined : claims.email,
          );

      const user = await this.finishUserProvisioning(
        profile,
        owners[0],
        claims.email,
        options,
      );
      existingIdentity.email = claims.email;
      existingIdentity.lastUsedAt = new Date();
      await existingIdentity.save();
      return {
        user,
        profile,
        oidcIdentity: existingIdentity,
        created: false,
      };
    }

    let profile: Profile | null | undefined =
      validatedOwnerAuthorization?.profile ?? resolvedProfile;
    let created = false;

    if (profile && !validatedOwnerAuthorization) {
      if (claims.email_verified !== true) {
        throw new OidcProvisioningError(
          'rejected',
          'An application resolver cannot reuse a Profile without a verified OIDC email.',
        );
      }
      profile = await profileCollection.reserveCanonicalIdentityEmail(
        requireId(profile.id, 'Resolved Profile'),
        claims.email,
      );
    } else if (claims.email_verified === true) {
      profile = await profileCollection.findUniqueGlobalPersonByEmail(
        claims.email,
      );
      if (profile) {
        profile = await profileCollection.reserveCanonicalIdentityEmail(
          requireId(profile.id, 'Matched Profile'),
          claims.email,
        );
      }
    } else {
      // Never link an unverified/unspecified email to an existing identity.
      const collision = await profileCollection.findUniqueGlobalPersonByEmail(
        claims.email,
      );
      if (collision) {
        // The same login can commit in between the two lookups. Start again,
        // so that it is found by its identity and not refused by its email.
        if (await this.findUniqueOidcIdentity(identityCollection, claims)) {
          throw new CanonicalPersonProfileError(
            'reservation_conflict',
            'The OIDC identity was created by a concurrent login.',
          );
        }
        throw new OidcProvisioningError(
          'rejected',
          `OIDC email ${claims.email} is not verified and already belongs to a Profile.`,
        );
      }
    }

    if (!profile) {
      profile = await createOidcProvisioningPerson<Profile>(db, {
        email: claims.email,
        name: claims.name,
        preferredUsername: claims.preferred_username,
        subject: claims.sub,
      });
      created = true;
    }

    const profileId = requireId(profile.id, 'OIDC Profile');
    const owners = validatedOwnerAuthorization
      ? [validatedOwnerAuthorization.user]
      : await this.findProfileOwners(profileId);
    if (owners.length > 0) {
      if (validatedOwnerAuthorization) {
        const oidcIdentity = await insertOidcProvisioningIdentity<OidcIdentity>(
          db,
          {
            email: claims.email,
            issuer: claims.iss,
            profileId,
            provider,
            subject: claims.sub,
          },
        );
        const user = await this.finishUserProvisioning(
          profile,
          validatedOwnerAuthorization.user,
          claims.email,
          options,
        );
        return { user, profile, oidcIdentity, created: false };
      }
      // A concurrent first login can commit the exact issuer+subject mapping
      // after this transaction's initial identity lookup but before its
      // profile ownership check. Re-read the durable identity arbiter before
      // rejecting the now-owned Profile so the same identity converges while
      // every different identity still fails closed.
      const concurrentIdentity = await this.findUniqueOidcIdentity(
        identityCollection,
        claims,
      );
      if (owners.length === 1 && concurrentIdentity?.profileId === profileId) {
        const user = await this.finishUserProvisioning(
          profile,
          owners[0],
          claims.email,
          options,
        );
        concurrentIdentity.email = claims.email;
        concurrentIdentity.lastUsedAt = new Date();
        await concurrentIdentity.save();
        return {
          user,
          profile,
          oidcIdentity: concurrentIdentity,
          created: false,
        };
      }
      throw new OidcProvisioningError(
        'profile_owned',
        `Profile ${profileId} already belongs to another User.`,
      );
    }

    // Initial lookup already proved this issuer+subject absent. Insert only:
    // a concurrent winner must surface the unique identity-key conflict so the
    // whole transaction rolls back and retries against the committed winner.
    const oidcIdentity = await insertOidcProvisioningIdentity<OidcIdentity>(
      db,
      {
        email: claims.email,
        issuer: claims.iss,
        profileId,
        provider,
        subject: claims.sub,
      },
    );
    const user = await this.finishUserProvisioning(
      profile,
      undefined,
      claims.email,
      options,
    );

    return { user, profile, oidcIdentity, created };
  }

  private async findProfileOwners(profileId: string): Promise<User[]> {
    const db = this.requireProvisioningDatabase();
    const lockClause = /^postgres(?:ql)?:/iu.test(db.url ?? '')
      ? ' FOR UPDATE'
      : '';
    const result = await db.query(
      `SELECT id
       FROM users
       WHERE profile_id = ?
       ORDER BY created_at ASC, id ASC
       LIMIT 2${lockClause}`,
      profileId,
    );
    // Sequential by design: this runs on the caller's transaction handle, and
    // SQLite/DuckDB multiplex one native connection per handle (#2352).
    const owners: User[] = [];
    for (const row of result.rows) {
      if (typeof row.id !== 'string') continue;
      const owner = await this.get({ id: row.id });
      if (owner !== null && owner !== undefined) owners.push(owner);
    }
    return owners;
  }

  private async validateProfileOwnerAuthorization(
    authorization: OidcProfileOwnerAuthorization,
    claims: NormalizedOidcClaims,
    profiles: ProfileCollection,
  ): Promise<OidcProfileOwnerAuthorization> {
    if (claims.email_verified !== true) {
      throw new OidcProvisioningError(
        'rejected',
        'Owner-authorized OIDC binding requires email_verified to be exactly true.',
      );
    }
    if (
      !authorization ||
      typeof authorization !== 'object' ||
      !authorization.profile ||
      !authorization.user
    ) {
      throw new OidcProvisioningError(
        'rejected',
        'Owner-authorized OIDC binding requires both a Profile and User.',
      );
    }

    const profileId = requireId(authorization.profile.id, 'Authorized Profile');
    const authorizedUserId = requireId(
      authorization.user.id,
      'Authorized User',
    );
    const profile = await profiles.reserveCanonicalIdentityEmail(
      profileId,
      claims.email,
    );
    const owners = await this.findProfileOwners(profileId);
    if (owners.length !== 1) {
      throw new OidcProvisioningError(
        'profile_owned',
        `Owner-authorized Profile ${profileId} must belong to exactly one User.`,
      );
    }
    const owner = owners[0];
    const ownerId = requireId(owner.id, 'Profile owner');
    if (ownerId !== authorizedUserId) {
      throw new OidcProvisioningError(
        'profile_owned',
        `Authorized User ${authorizedUserId} is not the owner of Profile ${profileId}.`,
      );
    }
    if (authorization.oneIdentityPerIssuer) {
      // `findProfileOwners` holds the owner's row lock (FOR UPDATE on
      // PostgreSQL) in this transaction, so a concurrent binding of another
      // subject either committed before this read or waits behind it. The
      // callback's earlier check ran without that lock.
      const held = await withSystemContext(async () =>
        (
          await OidcIdentityCollection.create({
            db: this.requireProvisioningDatabase(),
          })
        ).findByProfile(profileId),
      );
      if (
        held.some(
          (identity) =>
            identity.issuer === claims.iss && identity.subject !== claims.sub,
        )
      ) {
        throw new OidcProvisioningError(
          'rejected',
          'The Profile already holds another identity of this issuer.',
        );
      }
    }

    const emailUsers = await this.findUsersByNormalizedEmail(claims.email);
    if (
      emailUsers.length !== 1 ||
      requireId(emailUsers[0]?.id, 'Authorized email User') !== ownerId
    ) {
      throw new OidcProvisioningError(
        'user_email_conflict',
        'The authorized Profile owner does not have the verified OIDC email.',
      );
    }
    return { profile, user: owner };
  }

  private async rebindOidcProvisioningResult(
    result: OidcIdentityResult,
    rootDb: DatabaseInterface,
  ): Promise<OidcIdentityResult> {
    const profileId = requireId(result.profile.id, 'OIDC Profile');
    const identityId = requireId(result.oidcIdentity.id, 'OIDC identity');
    const userId = requireId(result.user.id, 'OIDC User');
    return withSystemContext(async () => {
      const { ProfileCollection } = await import(
        '@happyvertical/smrt-profiles/identity'
      );
      const users = await UserCollection.create({ db: rootDb });
      const profiles = await ProfileCollection.create({ db: rootDb });
      const identities = await OidcIdentityCollection.create({ db: rootDb });
      // Read one statement at a time. SQLite and DuckDB handles multiplex a
      // single native connection, so overlapping statements on it fail the
      // losing prepared statement or abort the process outright (#2352).
      const user = await users.get({ id: userId });
      const profile = await profiles.get({ id: profileId });
      const oidcIdentity = await identities.get({ id: identityId });
      if (!user || !profile || !oidcIdentity) {
        throw new OidcProvisioningError(
          'concurrency_conflict',
          'Committed OIDC provisioning result was not found.',
        );
      }
      return { ...result, user, profile, oidcIdentity };
    });
  }

  private async findUniqueOidcIdentity(
    identities: OidcIdentityCollection,
    claims: Pick<NormalizedOidcClaims, 'iss' | 'sub'>,
  ): Promise<OidcIdentity | undefined> {
    try {
      return (
        (await identities.findBySubject(claims.iss, claims.sub)) ?? undefined
      );
    } catch (error) {
      if (error instanceof AmbiguousOidcIdentityError) {
        throw new OidcProvisioningError(
          'ambiguous_identity',
          `Multiple OIDC identities exist for ${claims.iss} subject ${claims.sub}.`,
          { cause: error },
        );
      }
      throw error;
    }
  }

  private async finishUserProvisioning(
    profile: Profile,
    existingOwner: User | undefined,
    email: string,
    options: GetOrCreateFromOidcOptions | undefined,
  ): Promise<User> {
    const shouldRecordLogin = options?.recordLogin !== false;
    if (existingOwner) {
      if (shouldRecordLogin) {
        existingOwner.recordLogin();
        await existingOwner.save();
      }
      return existingOwner;
    }

    const emailUsers = await this.findUsersByNormalizedEmail(email);
    if (emailUsers.length > 0) {
      throw new OidcProvisioningError(
        'user_email_conflict',
        `A User already exists for ${email} without the selected Profile.`,
      );
    }

    return saveOidcRaceArbiter(() =>
      this.create({
        email,
        ...(shouldRecordLogin ? { lastLoginAt: new Date() } : {}),
        profileId: requireId(profile.id, 'OIDC Profile'),
        status: UserStatus.ACTIVE,
      }),
    );
  }

  private async findUsersByNormalizedEmail(email: string): Promise<User[]> {
    const db = this.requireProvisioningDatabase();
    await this.ensureUserEmailKeysReady(db);
    const result = await db.query(
      `SELECT id, email, email_key
       FROM users
       WHERE email_key = ?
       ORDER BY created_at ASC, id ASC
       LIMIT 2`,
      email,
    );
    for (const row of result.rows) {
      this.assertUserEmailKeyCurrent(row, email);
    }
    // Sequential by design: this runs on the caller's transaction handle, and
    // SQLite/DuckDB multiplex one native connection per handle (#2352).
    const matched: User[] = [];
    for (const row of result.rows) {
      if (typeof row.id !== 'string') continue;
      const user = await this.get({ id: row.id });
      if (user !== null && user !== undefined) matched.push(user);
    }
    return matched;
  }

  /** Require the deploy-time backfill marker before indexed identity reads. */
  private async ensureUserEmailKeysReady(db: DatabaseInterface): Promise<void> {
    if (!this.userEmailKeysReadyPromise) {
      this.userEmailKeysReadyPromise = this.checkUserEmailKeysReady(db).catch(
        (error) => {
          this.userEmailKeysReadyPromise = null;
          throw error;
        },
      );
    }
    return this.userEmailKeysReadyPromise;
  }

  private async checkUserEmailKeysReady(db: DatabaseInterface): Promise<void> {
    if (
      await new BackfillTracker({ db }).isApplied(USER_EMAIL_KEY_BACKFILL_NAME)
    )
      return;
    throw new OidcProvisioningError(
      'user_email_backfill_required',
      'User email keys are not marked ready; run backfillUserEmailKeys() before OIDC provisioning.',
    );
  }

  private assertUserEmailKeyCurrent(
    row: Record<string, unknown>,
    normalizedEmail?: string,
  ): void {
    const storedEmail = typeof row.email === 'string' ? row.email : '';
    const expectedKey = storedEmail.trim()
      ? normalizeIdentityEmail(storedEmail)
      : null;
    const storedKey = typeof row.email_key === 'string' ? row.email_key : null;
    if (
      storedKey !== expectedKey ||
      (normalizedEmail !== undefined && expectedKey !== normalizedEmail)
    ) {
      throw new OidcProvisioningError(
        'user_email_backfill_required',
        `User ${String(row.id ?? '<unknown>')} has a missing or stale email key; run backfillUserEmailKeys() before OIDC provisioning.`,
      );
    }
  }
}

function requireId(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value) {
    throw new Error(`${label} did not produce an id.`);
  }
  return value;
}

function isUserOidcRaceConflict(error: unknown): boolean {
  return isOidcProvisioningRaceConflict(error, {
    messagePatterns: [/users[._].*profile_id|users_profile_id/iu],
  });
}
