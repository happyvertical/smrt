/**
 * Safe, private, single-owner application runtime for the `local` profile.
 *
 * This Node-only subpath owns the small amount of operational composition that
 * does not belong in a generated application: user-owned paths, restrictive
 * local secret material, SQLite tuning, owner bootstrap, and an optional
 * embedded job runner. With `createSchema` the runtime creates the framework
 * schema on first start (smrt#4835, `local-schema.ts`); the application's own
 * schema work stays an explicit `prepareDatabase` step.
 */

import { createHash, createHmac, randomBytes } from 'node:crypto';
import { homedir, platform, userInfo } from 'node:os';
import { parse, resolve, win32 } from 'node:path';
import {
  type ResolvedApplicationRuntime,
  type RuntimeProviderOverrides,
  resolveApplicationRuntime,
} from '@happyvertical/smrt-config';
import {
  ObjectRegistry,
  SQLITE_BUSY_TIMEOUT_MS,
  setDatabaseSyncDeviceId,
} from '@happyvertical/smrt-core';
import { TaskRunner, type TaskRunnerConfig } from '@happyvertical/smrt-jobs';
import { Person, ProfileTypeCollection } from '@happyvertical/smrt-profiles';
import { withSystemContext } from '@happyvertical/smrt-tenancy';
import {
  can,
  DEFAULT_ROLE_SLUGS,
  ensurePasswordPermissionsRegistered,
  expireUnhashedSessions,
  INSTALLATION_OWNER_PERMISSION,
  MembershipCollection,
  MembershipStatus,
  PasswordCredentialService,
  type PasswordPolicyOptions,
  PermissionResolver,
  RoleCollection,
  RolePermissionCollection,
  registerInstallationOwnerPermission,
  SessionCollection,
  SessionService,
  type Tenant,
  TenantCollection,
  TenantService,
  TenantStatus,
  type TenantWithOwnershipResult,
  UserCollection,
  UserStatus,
} from '@happyvertical/smrt-users';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { assertIosStorageRoot } from './app-private-root.js';
import {
  type CloudLinkChallenge,
  CloudLinkError,
  type CloudLinkExpectations,
  type CloudLinkIdentities,
  deriveCloudLinkKeyPair,
  signCloudLinkProof,
  verifyCloudLinkChallenge,
} from './cloud-link.js';
import {
  type InstallationCustodyReport,
  inspectInstallationCustody,
  stateRootOptions,
} from './installation-custody.js';
import {
  acquireInitializationLock,
  acquireLocalDatabase,
  assertAllowedStateBase,
  BOOTSTRAP_TABLE,
  canonicalLocalSourceRoot,
  closeDatabaseAfterFailure,
  DATABASE_FILE_NAME,
  defaultApplicationDataRoot,
  installationUnverified,
  isInside,
  platformSecureFileCustody,
  preflightLocalApplicationRoot,
  prepareLocalFilesystem,
  preservePrimaryFailure,
  SECRET_FILE_NAME,
  sameFilesystemPath,
  validateApplicationSecret,
  validateLocalStorageCustody,
  withLocalInitializationLock,
} from './local-custody.js';
import {
  deriveLocalInstallationIdentity,
  type LocalInstallationIdentity,
} from './local-installation-identity.js';
import {
  findMainTenantId,
  type LocalInstallationOwner,
  type LocalOwnerSource,
  ownsInstallation,
  pickOwnerToActFor,
} from './local-installation-owner.js';
import {
  createLocalMcpTokenStore,
  ensureLocalMcpTokenTable,
  type LocalMcpTokenStore,
} from './local-mcp-tokens.js';
import {
  type LocalPasswordPolicyOptions,
  prepareFreshInstallationPasswordKey,
  readLocalPasswordPolicy,
} from './local-password-policy.js';
import { LocalRuntimeError } from './local-runtime-error.js';
import {
  databaseFileExists,
  discardCreatedDatabase,
  type LocalPrepareDatabase,
  LocalSchemaStepFailure,
  prepareLocalSchema,
} from './local-schema.js';
import {
  loadOrCreateSecretMasterKey,
  localVaultKeyStore,
  secretMasterKeyUnavailable,
} from './local-secret-master-key.js';
import {
  applicationStateRootSource,
  prepareApplicationStateRoot,
} from './state-root.js';
import type { VaultKeyStore } from './vault-key-store.js';
import { allowVaultExemptWrites } from './vault-write-gate.js';
import {
  validateWindowsApplicationId,
  validateWindowsPath,
  WINDOWS_DERIVED_PATH_RESERVE,
} from './windows-paths.js';

export * from './application-identity.js';
export * from './cloud-link.js';
export * from './data-root-swap.js';
export * from './deployed-runtime.js';
export * from './installation-custody.js';
export { withLocalInitializationLock } from './local-custody.js';
export {
  DEFAULT_LOCAL_MCP_TOKEN_TTL_SECONDS,
  type IssuedLocalMcpToken,
  type IssueLocalMcpTokenInput,
  isLocalMcpTokenPrincipal,
  LOCAL_MCP_TOKEN_PREFIX,
  LOCAL_MCP_TOKEN_PRINCIPAL,
  LOCAL_MCP_TOKEN_TABLE,
  type LocalMcpDesktopCredentialInput,
  type LocalMcpDesktopOwnerSession,
  type LocalMcpTokenPrincipal,
  type LocalMcpTokenRecord,
  type LocalMcpTokenStatus,
  type LocalMcpTokenStore,
  MAX_LOCAL_MCP_TOKEN_TTL_SECONDS,
} from './local-mcp-tokens.js';
export {
  LocalRuntimeError,
  type LocalRuntimeErrorCode,
} from './local-runtime-error.js';
export {
  type LocalPrepareDatabase,
  type LocalPrepareDatabaseContext,
  MIGRATION_FAILED_MESSAGE,
  type PrepareDatabaseContext,
  SCHEMA_CREATION_FAILED_MESSAGE,
} from './local-schema.js';
export {
  DESKTOP_KEYCHAIN_ENV,
  defaultLocalSealedKeyDirectory,
  defaultLocalVaultKeyDirectory,
  SECRET_MASTER_KEY_ITEM,
} from './local-secret-master-key.js';
export * from './operation-lock.js';
export {
  ORIGIN_FILE,
  type OriginRecord,
  parseLoopbackOrigin,
  readOriginFile,
  removeOriginFile,
  writeOriginFile,
} from './origin-file.js';
export { keepOwnAccess, leaveOutIssuedAccess } from './own-access.js';
export * from './phone-access-state.js';
export * from './private-files.js';
export * from './provider-readiness.js';
export * from './restore-pending.js';
export * from './runtime-diagnostics.js';
export * from './stale-reclaim.js';
export * from './state-root.js';
export * from './vault-lease.js';
export * from './vault-lineage.js';
export * from './vault-restart.js';
export * from './vault-sync-state.js';
export * from './vault-write-gate.js';
export { fitsWindowsPathLimit } from './windows-paths.js';
export * from './writer-lease.js';

const DEFAULT_BIND_HOST = '127.0.0.1';
const DEFAULT_BOOTSTRAP_TTL_SECONDS = 10 * 60;
const MAX_BOOTSTRAP_TTL_SECONDS = 15 * 60;
const DEFAULT_SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const DEFAULT_OWNER_TENANT_SLUG = 'default';
const DEFAULT_OWNER_TENANT_NAME = 'My Workspace';
const OWNER_TENANT_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

/** Paths owned by the local user, outside the source tree by default. */
export interface LocalRuntimePaths {
  readonly root: string;
  readonly database: string;
  readonly assets: string;
  readonly secrets: string;
  readonly applicationSecret: string;
}

export interface ResolveLocalRuntimePathsOptions {
  /** Stable application identifier, e.g. `lolaus`. */
  appId: string;
  /** Explicit user-owned data directory. Defaults to the OS application-data directory. */
  dataDirectory?: string;
  /** Source checkout to protect from accidental data placement. Defaults to cwd. */
  sourceRoot?: string;
  /** Testable default-root and filesystem case-sensitivity override. */
  platform?: NodeJS.Platform;
  /** Testable home-directory override. */
  homeDirectory?: string;
  /** Testable environment override. */
  env?: NodeJS.ProcessEnv;
}

export type { LocalPasswordPolicyOptions } from './local-password-policy.js';

export interface LocalApplicationRuntimeOptions
  extends ResolveLocalRuntimePathsOptions {
  /** Actual HTTP bind host. Owner bootstrap refuses non-loopback values. */
  bindHost?: string;
  /**
   * Create and upgrade the framework schema when this process starts, inside
   * the initialization lock and one transaction (smrt#4835). On an empty data
   * directory the database is created, migrated, and only then served; a
   * failure rolls back, removes a database this attempt created, and throws
   * `schema_creation_failed`. Default `false` here so operator tooling that
   * migrates through another path (`smrt app setup` spawns `smrt db:migrate`)
   * is unchanged; the SvelteKit runtime enables it. Local profile only.
   */
  createSchema?: boolean;
  /**
   * The application's own database step, run on EVERY start after the
   * framework schema and inside the same lock and transaction (when
   * {@link LocalApplicationRuntimeOptions.createSchema} is on, so a failure
   * rolls both back). It must be idempotent; runtime code never synthesizes
   * application model tables itself. `context.firstRun` is true only on the
   * start that found an empty database. A step that needs only the database
   * may take `(db)`. A rejection surfaces as `migration_failed`.
   */
  prepareDatabase?: LocalPrepareDatabase;
  /**
   * Packages this build removed on purpose. A package the last migrate record
   * lists and this build lacks stops the upgrade (`schema_migration_refused`,
   * nothing changed) unless it is named here: what `smrt db:migrate
   * --confirm-removed-package <name>` is for the CLI, and it confirms only the
   * names given. A name that is not missing is ignored, so a stale name is
   * harmless, but it pre-confirms a later accidental removal of that package;
   * drop it once every installation you support has migrated past the removing
   * release, and when the package comes back. Local profile only, with
   * {@link LocalApplicationRuntimeOptions.createSchema}.
   */
  confirmRemovedPackages?: readonly string[];
  /** Local profile provider overrides (only validated local combinations survive). */
  providers?: RuntimeProviderOverrides;
  /** Short-lived bootstrap token lifetime. Range: 1..900 seconds. */
  bootstrapTtlSeconds?: number;
  /** Normal authenticated session lifetime in whole seconds. Minimum 1. */
  sessionTtlSeconds?: number;
  /** Explicit opt-in for persisted background work. Default false. */
  backgroundJobs?: boolean;
  /** Explicit opt-in for application-defined paid capabilities. Default false. */
  paidCapabilities?: boolean;
  /**
   * The tenant `claimOwner()` creates or adopts for the owner. Defaults to a
   * new tenant with slug `default`; see {@link LocalOwnerTenantOptions}.
   */
  ownerTenant?: LocalOwnerTenantOptions;
  /**
   * Server-only policy shared with the application password sign-in service.
   * When given it needs a `pepper` or `allowUnpepperedPasswords`, or
   * initialization fails. Without it an owner cannot be claimed with a
   * password.
   */
  passwordPolicy?: PasswordPolicyOptions;
  /**
   * Use a password key issued to this local installation at fresh setup.
   * Mutually exclusive with an operator-supplied passwordPolicy.
   */
  localPasswordPolicy?: LocalPasswordPolicyOptions;
  /**
   * Custody for the password key and the secrets master key (see
   * {@link LocalApplicationRuntime.secretMasterKey}). Defaults to an
   * owner-only file store beside the data root; the desktop wrapper injects an
   * OS keychain provider through this seam.
   */
  vaultKeyStore?: VaultKeyStore;
  /** Testable clock. */
  now?: () => Date;
}

/**
 * Bootstrap tenant selection for `claimOwner()` (#3032).
 *
 * The claim never writes over an existing tenant: when a tenant with `slug`
 * already exists the claim fails closed with `owner_tenant_conflict` unless
 * `adoptExisting` is set, and adoption itself fails closed unless that tenant
 * is an active root tenant with no memberships of any status.
 */
export interface LocalOwnerTenantOptions {
  /**
   * Slug of the owner's tenant: lowercase letters, digits, and inner hyphens,
   * at most 64 characters. Default `default`.
   */
  readonly slug?: string;
  /**
   * Name of a newly created tenant when the claim supplies no `tenantName`.
   * Default `My Workspace`. An adopted tenant keeps its own name.
   */
  readonly name?: string;
  /**
   * Adopt an application-seeded tenant with `slug` instead of failing: the
   * owner gets an owner membership in it and its id (and every row that
   * points at it) is kept. When no tenant has the slug, one is created.
   * Default false.
   */
  readonly adoptExisting?: boolean;
}

interface ResolvedOwnerTenant {
  readonly slug: string;
  readonly name: string;
  readonly adoptExisting: boolean;
}

/**
 * Claim the secure local database root before a standalone migration command
 * opens SQLite. This does not create application schema or bootstrap records.
 */
export async function prepareLocalDatabaseStorage(
  options: ResolveLocalRuntimePathsOptions,
): Promise<LocalRuntimePaths> {
  const paths = resolveLocalRuntimePaths(options);
  const sourceRoot = resolveSourceRoot(options);
  const appId = validateApplicationId(options.appId);
  await preflightLocalApplicationRoot(paths.root, sourceRoot, appId);
  const initializationLock = await acquireInitializationLock(paths.root);
  let db: DatabaseInterface | undefined;
  let failure: unknown;
  try {
    await preflightLocalApplicationRoot(paths.root, sourceRoot, appId);
    const acquired = await acquireLocalDatabase(paths, sourceRoot, appId);
    db = acquired.db;
    await db.close?.();
    db = undefined;
  } catch (error) {
    failure = db ? await closeDatabaseAfterFailure(db, error) : error;
    db = undefined;
  }
  try {
    await initializationLock.release();
  } catch (releaseError) {
    failure = failure
      ? preservePrimaryFailure(
          failure,
          releaseError,
          'initializationLockReleaseError',
          'Local database storage preparation and initialization-lock release both failed.',
        )
      : releaseError;
  }
  if (failure) throw failure;
  return paths;
}

/**
 * Verify an already-initialized local database root without creating or
 * changing any filesystem/database artifact. Operator read/copy/import paths
 * use this boundary before opening SQLite outside the runtime bootstrap.
 */
export async function validateLocalDatabaseStorage(
  options: ResolveLocalRuntimePathsOptions,
): Promise<LocalRuntimePaths> {
  const paths = resolveLocalRuntimePaths(options);
  const sourceRoot = resolveSourceRoot(options);
  const appId = validateApplicationId(options.appId);
  await validateLocalStorageCustody(paths, sourceRoot, appId);
  return paths;
}

/** Options for {@link openLocalMcpTokenStore}. */
export interface OpenLocalMcpTokenStoreOptions
  extends ResolveLocalRuntimePathsOptions {
  /**
   * The application's `ownerTenant`, when it sets a slug. Only an installation
   * claimed at v0.60.9 or earlier needs it: later ones recorded their tenant.
   */
  ownerTenant?: Pick<LocalOwnerTenantOptions, 'slug'>;
  /** Testable clock. */
  now?: () => Date;
}

/** A {@link LocalMcpTokenStore} over its own connection; call `close()`. */
export interface OpenedLocalMcpTokenStore extends LocalMcpTokenStore {
  close(): Promise<void>;
}

/**
 * Open the local MCP token store of an already-initialized application for
 * an operator command (`smrt app token`). It validates the existing storage
 * custody exactly like `validateLocalDatabaseStorage()` and opens SQLite
 * without running migrations or owner bootstrap. It does not take the writer
 * lease: issuing or revoking a token while the web process runs is the
 * expected use, and revocation takes effect on the next request.
 */
export async function openLocalMcpTokenStore(
  options: OpenLocalMcpTokenStoreOptions,
): Promise<OpenedLocalMcpTokenStore> {
  const { slug: ownerTenantSlug } = resolveOwnerTenant(options.ownerTenant);
  const paths = await validateLocalDatabaseStorage(options);
  const canonicalSourceRoot = await canonicalLocalSourceRoot(
    resolveSourceRoot(options),
  );
  // Uncached: `close()` must never close a connection another caller in
  // this process (for example the web runtime) shares.
  const db = await getDatabase({
    type: 'sqlite',
    url: paths.database,
    cache: false,
    secureFile: {
      driver: 'node:sqlite',
      custody: 'trusted-parent',
      root: paths.root,
      ...platformSecureFileCustody(paths),
    },
  });
  try {
    await tuneLocalSqlite(db);
    await ensureLocalMcpTokenTable(db);
  } catch (error) {
    throw await closeDatabaseAfterFailure(db, error);
  }
  const store = localMcpTokenStore(
    db,
    paths,
    canonicalSourceRoot,
    options.now ?? (() => new Date()),
    async () => ({
      identity: deriveLocalInstallationIdentity(
        await validateApplicationSecret(
          paths.applicationSecret,
          canonicalSourceRoot,
        ),
      ),
      ownerTenantSlug,
    }),
  );
  return Object.freeze({
    issue: store.issue,
    list: store.list,
    revoke: store.revoke,
    revokeHolder: store.revokeHolder,
    verify: store.verify,
    close: async () => {
      await db.close?.();
    },
  });
}

/** The local half of a cloud link (#4806); holds no secret material. */
export interface LocalCloudLinkIdentity {
  /** The public device ID. */
  readonly installationId: string;
  readonly identities: CloudLinkIdentities;
  /** Raw Ed25519 link public key, base64url. */
  readonly linkPublicKey: string;
  /**
   * Check a challenge against this installation and the operator's
   * expectations (`verifyCloudLinkChallenge()`), then sign it. The seed is
   * re-read for each signature and never retained.
   */
  signProof(
    challenge: unknown,
    expected: LocalCloudLinkExpectations,
  ): Promise<{ challenge: CloudLinkChallenge; signature: string }>;
}

/** Operator expectations for {@link LocalCloudLinkIdentity.signProof}. */
export type LocalCloudLinkExpectations = Omit<
  CloudLinkExpectations,
  'appId' | 'installationId' | 'linkPublicKey'
>;

/** Options for {@link openLocalCloudLinkIdentity}. */
export interface OpenLocalCloudLinkIdentityOptions
  extends ResolveLocalRuntimePathsOptions {
  /**
   * The installation a per-user cloud migration began at this location (#4806).
   * Beginning retires the location before the bundle is exported, yet the
   * per-user link can only be made after that bundle is imported, so a
   * location retired for this exact installation may still sign the per-user
   * link of its own migration, and nothing else: a shared-target challenge is
   * refused. The caller must have checked its migration record
   * (`openMigrationCloudLinkIdentity` in `@happyvertical/smrt-cli/app`).
   */
  retiredInstallationId?: string;
}

/**
 * Open the link identity of an initialized local installation. Refuses unless
 * custody is `in-custody`: an arrived copy, a retired location or a seed
 * mismatch cannot link, except the narrow `retiredInstallationId` case above.
 * Read-only; it never opens the database.
 */
export async function openLocalCloudLinkIdentity(
  options: OpenLocalCloudLinkIdentityOptions,
): Promise<LocalCloudLinkIdentity> {
  const paths = await validateLocalDatabaseStorage(options);
  const canonicalSourceRoot = await canonicalLocalSourceRoot(
    resolveSourceRoot(options),
  );
  const retiredFor = options.retiredInstallationId;
  const unverified = (report: InstallationCustodyReport) => {
    const stateOptions = stateRootOptions(options);
    return installationUnverified(report, {
      stateRoot: prepareApplicationStateRoot(stateOptions),
      source: applicationStateRootSource(stateOptions),
    });
  };
  const custodyUsable = (report: InstallationCustodyReport) =>
    report.status === 'in-custody' ||
    (retiredFor !== undefined &&
      report.status === 'retired' &&
      report.installationId === retiredFor);
  const report = await inspectInstallationCustody(options);
  if (!custodyUsable(report)) throw unverified(report);
  const readIdentity = async () => {
    const secret = await validateApplicationSecret(
      paths.applicationSecret,
      canonicalSourceRoot,
    );
    return {
      identity: deriveLocalInstallationIdentity(secret),
      keys: deriveCloudLinkKeyPair(secret),
    };
  };
  const { identity, keys } = await readIdentity();
  if (identity.deviceId !== report.installationId) {
    throw unverified(report);
  }
  const identities: CloudLinkIdentities = Object.freeze({
    tenantId: identity.tenantId,
    ownerId: identity.ownerId,
    profileId: identity.profileId,
    membershipId: identity.membershipId,
  });
  const linkPublicKey = keys.publicKey;
  return Object.freeze({
    installationId: identity.deviceId,
    identities,
    linkPublicKey,
    async signProof(value: unknown, expected: LocalCloudLinkExpectations) {
      const challenge = verifyCloudLinkChallenge(value, {
        ...expected,
        appId: validateApplicationId(options.appId),
        installationId: identity.deviceId,
        linkPublicKey,
      });
      if (retiredFor !== undefined && challenge.target !== 'per-user') {
        throw new CloudLinkError(
          'challenge_mismatch',
          'A retired location can only sign the per-user link of its own migration.',
        );
      }
      if (
        challenge.target === 'per-user' &&
        (challenge.accountId !== identities.ownerId ||
          challenge.tenantId !== identities.tenantId)
      ) {
        throw new CloudLinkError(
          'challenge_mismatch',
          'A per-user link must be signed in as the imported local owner and tenant.',
        );
      }
      const custody = await inspectInstallationCustody(options);
      if (
        !custodyUsable(custody) ||
        custody.installationId !== identity.deviceId
      ) {
        throw unverified(custody);
      }
      const current = await readIdentity();
      if (current.keys.publicKey !== linkPublicKey) {
        throw new LocalRuntimeError(
          'installation_unverified',
          'The installation seed changed while linking; nothing was signed.',
        );
      }
      return {
        challenge,
        signature: signCloudLinkProof(
          current.keys.privateKey,
          challenge,
          identities,
        ),
      };
    },
  });
}

function localMcpTokenStore(
  db: DatabaseInterface,
  paths: LocalRuntimePaths,
  canonicalSourceRoot: string,
  now: () => Date,
  readOwnerSource: () => Promise<LocalOwnerSource>,
): LocalMcpTokenStore {
  return createLocalMcpTokenStore({
    db,
    now,
    readSecret: () =>
      validateApplicationSecret(paths.applicationSecret, canonicalSourceRoot),
    findMainTenantId: async () => findMainTenantId(db, await readOwnerSource()),
    pickOwner: async () => pickOwnerToActFor(db, await readOwnerSource()),
    fail: (code, message) => new LocalRuntimeError(code, message),
  });
}

export interface LocalOwnerBootstrapInvitation {
  /** Plaintext is returned exactly when a new claim is issued; it is never persisted. */
  readonly token: string;
  readonly expiresAt: string;
}

export interface LocalRuntimeInitialization {
  readonly runtime: LocalApplicationRuntime;
  readonly bootstrap: LocalOwnerBootstrapInvitation | null;
  readonly diagnostics: LocalRuntimeDiagnostics;
}

export interface ClaimLocalOwnerInput {
  token: string;
  name: string;
  email: string;
  /** Optional initial owner password, stored atomically with the owner claim. */
  password?: string;
  tenantName?: string;
  userAgent?: string;
  ipAddress?: string;
}

export interface LocalOwnerClaimResult {
  readonly profileId: string;
  readonly userId: string;
  readonly tenantId: string;
  readonly membershipId: string;
  /** The session's row id: a reference, not a credential. */
  readonly sessionId: string;
  /** The session cookie value. Never store or log it. */
  readonly sessionToken: string;
}

/** Input of {@link LocalApplicationRuntime.signInOwner}. */
export interface SignInLocalOwnerInput {
  /**
   * Display name for an owner created by this call. Defaults to the OS
   * account's user name (`Owner` when none is readable). Ignored when the
   * owner already exists.
   */
  readonly name?: string;
  /**
   * The user id of the request's valid session, if any. When it is an
   * owner, no new session is issued.
   */
  readonly currentUserId?: string | null;
  /**
   * The token of a recovery link. It is spent by this call, which then signs
   * in the existing owner and never creates one.
   */
  readonly recoveryToken?: string;
  readonly userAgent?: string;
  readonly ipAddress?: string;
}

/** Result of {@link LocalApplicationRuntime.signInOwner}. */
export interface LocalOwnerSignInResult {
  /**
   * `claimed`: the owner did not exist and was created with a session.
   * `session_issued`: the installation's owner exists and got a new session.
   * `session_present`: the caller's session already belongs to the owner.
   */
  readonly outcome: 'claimed' | 'session_issued' | 'session_present';
  readonly userId: string;
  readonly tenantId: string;
  /** The new session's row id, or null for `session_present`. */
  readonly sessionId: string | null;
  /** The session cookie value, or null for `session_present`. Never log it. */
  readonly sessionToken: string | null;
}

export type LocalBootstrapStatus =
  | 'available'
  | 'expired'
  | 'claimed'
  | 'unavailable';

/** Secret-free, machine-readable local runtime state. */
export interface LocalRuntimeDiagnostics {
  readonly schemaVersion: 1;
  readonly runtime: ResolvedApplicationRuntime;
  readonly bind: {
    readonly host: string;
    readonly loopback: true;
  };
  readonly paths: LocalRuntimePaths;
  readonly storage: {
    readonly database: 'sqlite-file';
    readonly assets: 'user-owned-directory';
    readonly secrets: 'mode-0600-local-file';
  };
  readonly bootstrap: {
    readonly status: LocalBootstrapStatus;
    readonly expiresAt: string | null;
    readonly tokenValuesIncluded: false;
    readonly tokenHashesIncluded: false;
  };
  readonly tenancy: {
    readonly mode: 'real-default-tenant';
    readonly ui: 'hidden';
  };
  readonly jobs: {
    readonly topology: 'inline' | 'embedded';
    readonly backgroundEnabled: boolean;
  };
  readonly paidCapabilitiesEnabled: boolean;
  readonly secretValuesIncluded: false;
}

interface BootstrapRow {
  expires_at?: unknown;
  consumed_at?: unknown;
}

interface ExistingOwner {
  userId: string;
  tenantId: string;
}

/**
 * Resolve deterministic user-owned paths and reject source-tree placement.
 */
export function resolveLocalRuntimePaths(
  options: ResolveLocalRuntimePathsOptions,
): LocalRuntimePaths {
  const appId = validateApplicationId(options.appId);
  const runtimePlatform = options.platform ?? platform();
  const runtimeHome = options.homeDirectory ?? homedir();
  const env = options.env ?? process.env;
  if (runtimePlatform === 'win32') {
    return resolveWindowsRuntimePaths(options, appId, runtimeHome, env);
  }
  const defaultRoot = defaultApplicationDataRoot(
    runtimePlatform,
    runtimeHome,
    env,
  );
  if (options.dataDirectory === undefined)
    assertAllowedStateBase(defaultRoot, runtimePlatform);
  const root = resolve(options.dataDirectory ?? resolve(defaultRoot, appId));
  assertIosStorageRoot(root);
  const sourceRoot = resolveSourceRoot(options);

  if (
    sameFilesystemPath(root, runtimeHome, runtimePlatform) ||
    sameFilesystemPath(root, parse(root).root, runtimePlatform) ||
    isInside(sourceRoot, root, runtimePlatform) ||
    isInside(root, sourceRoot, runtimePlatform)
  ) {
    throw new LocalRuntimeError(
      'invalid_configuration',
      'Local application data must be a dedicated directory that does not overlap the source tree.',
    );
  }

  return Object.freeze({
    root,
    database: resolve(root, DATABASE_FILE_NAME),
    assets: resolve(root, 'assets'),
    secrets: resolve(root, 'secrets'),
    applicationSecret: resolve(root, 'secrets', SECRET_FILE_NAME),
  });
}

/** The absolute source checkout, resolved with the flavour of the platform. */
function resolveSourceRoot(options: ResolveLocalRuntimePathsOptions): string {
  const runtimePlatform = options.platform ?? platform();
  const source = options.sourceRoot ?? process.cwd();
  return runtimePlatform === 'win32' ? win32.resolve(source) : resolve(source);
}

/**
 * The Windows branch of {@link resolveLocalRuntimePaths}: the Windows lexical
 * rule (W1) applies to the root *before* resolution can fold aliases away, the
 * appId must be a plain NTFS name, and the default root is the machine-local
 * `%LOCALAPPDATA%` (never the roaming profile or the home directory).
 */
function resolveWindowsRuntimePaths(
  options: ResolveLocalRuntimePathsOptions,
  appId: string,
  runtimeHome: string,
  env: NodeJS.ProcessEnv,
): LocalRuntimePaths {
  validateWindowsApplicationId(appId);
  const root = validateWindowsPath(
    options.dataDirectory ??
      win32.join(defaultApplicationDataRoot('win32', runtimeHome, env), appId),
    'Local application data directory',
    WINDOWS_DERIVED_PATH_RESERVE,
  );
  if (options.dataDirectory === undefined)
    assertAllowedStateBase(win32.dirname(root), 'win32');
  const sourceRoot = resolveSourceRoot({ ...options, platform: 'win32' });
  if (
    sameFilesystemPath(root, runtimeHome, 'win32') ||
    sameFilesystemPath(root, win32.parse(root).root, 'win32') ||
    isInside(sourceRoot, root, 'win32') ||
    isInside(root, sourceRoot, 'win32')
  ) {
    throw new LocalRuntimeError(
      'invalid_configuration',
      'Local application data must be a dedicated directory that does not overlap the source tree.',
    );
  }
  return Object.freeze({
    root,
    database: win32.join(root, DATABASE_FILE_NAME),
    assets: win32.join(root, 'assets'),
    secrets: win32.join(root, 'secrets'),
    applicationSecret: win32.join(root, 'secrets', SECRET_FILE_NAME),
  });
}

function validateConfirmedRemovedPackages(
  value: readonly string[] | undefined,
): readonly string[] {
  if (value === undefined) return [];
  if (
    !Array.isArray(value) ||
    value.some((name) => typeof name !== 'string' || name.trim() === '')
  ) {
    throw new LocalRuntimeError(
      'invalid_configuration',
      'confirmRemovedPackages must be a list of package names.',
    );
  }
  return Object.freeze([...value]);
}

/**
 * Initialize or reopen a local application runtime.
 *
 * A plaintext bootstrap token is returned only when this call creates a new
 * invitation. Existing unexpired invitations remain valid but cannot be read
 * back because only their HMAC is stored.
 */
export async function initializeLocalApplicationRuntime(
  options: LocalApplicationRuntimeOptions,
): Promise<LocalRuntimeInitialization> {
  const bindHost = normalizeLoopbackHost(options.bindHost ?? DEFAULT_BIND_HOST);
  const bootstrapTtlSeconds = validateBootstrapTtl(
    options.bootstrapTtlSeconds ?? DEFAULT_BOOTSTRAP_TTL_SECONDS,
  );
  const sessionTtlSeconds = validateSessionTtl(
    options.sessionTtlSeconds ?? DEFAULT_SESSION_TTL_SECONDS,
  );
  const ownerTenant = resolveOwnerTenant(options.ownerTenant);
  const localPasswordPolicy = options.localPasswordPolicy;
  if (
    localPasswordPolicy !== undefined &&
    (options.passwordPolicy !== undefined ||
      localPasswordPolicy === null ||
      typeof localPasswordPolicy !== 'object' ||
      Array.isArray(localPasswordPolicy) ||
      'pepper' in localPasswordPolicy ||
      'allowUnpepperedPasswords' in localPasswordPolicy)
  ) {
    throw new LocalRuntimeError(
      'invalid_configuration',
      'Choose either a locally stored password key or an operator-supplied password policy.',
    );
  }
  if (options.passwordPolicy !== undefined) {
    assertPasswordPolicyConfigured(options.passwordPolicy);
  }
  const resolvedRuntime = resolveApplicationRuntime({
    profile: 'local',
    providers: options.providers,
  });
  const paths = resolveLocalRuntimePaths(options);
  const sourceRoot = resolveSourceRoot(options);
  const appId = validateApplicationId(options.appId);
  const confirmRemovedPackages = validateConfirmedRemovedPackages(
    options.confirmRemovedPackages,
  );
  await preflightLocalApplicationRoot(paths.root, sourceRoot, appId);
  const initializationLock = await acquireInitializationLock(paths.root);
  let db: DatabaseInterface | undefined;
  let initialization: LocalRuntimeInitialization | undefined;
  let initializationFailure: unknown;
  let initializationFailed = false;
  let discardCreatedDatabaseOnFailure = false;
  try {
    await preflightLocalApplicationRoot(paths.root, sourceRoot, appId);
    // Under the lock, so nobody else creates it between this and the open.
    const databaseExisted = await databaseFileExists(paths.database);
    const acquired = await acquireLocalDatabase(paths, sourceRoot, appId);
    db = acquired.db;
    const { canonicalSourceRoot } = acquired;
    const passwordKeyStore =
      localPasswordPolicy === undefined
        ? undefined
        : localVaultKeyStore(paths.root, options.vaultKeyStore, { appId });
    const identity = await prepareLocalFilesystem(
      paths,
      canonicalSourceRoot,
      db,
      options,
      passwordKeyStore
        ? ({ deviceId }) =>
            prepareFreshInstallationPasswordKey(
              acquired.db,
              passwordKeyStore,
              deviceId,
            )
        : undefined,
    );
    const passwordPolicy =
      localPasswordPolicy && passwordKeyStore
        ? await readLocalPasswordPolicy(
            passwordKeyStore,
            identity.deviceId,
            localPasswordPolicy,
          )
        : options.passwordPolicy;
    setDatabaseSyncDeviceId(db, identity.deviceId);
    await tuneLocalSqlite(db);
    try {
      await prepareLocalSchema({
        db,
        paths,
        appId,
        createSchema: options.createSchema === true,
        prepareDatabase: options.prepareDatabase,
        confirmRemovedPackages,
      });
    } catch (stepFailure) {
      if (!(stepFailure instanceof LocalSchemaStepFailure)) throw stepFailure;
      // The transaction rolled back. A database this attempt created holds
      // nothing worth keeping, so it is removed once the handle is closed.
      discardCreatedDatabaseOnFailure = stepFailure.discard && !databaseExisted;
      throw stepFailure.error;
    }
    await ensureBootstrapTable(db);
    await ensureLocalMcpTokenTable(db);
    // A local installation has one main tenant, whose owner role carries this.
    // After the app's own database step, so that a catalog sync there cannot
    // record the permission without its grant, and before seeding.
    registerInstallationOwnerPermission();
    await grantNewPermissionsToExistingOwner(db);
    // Sessions from before bearer tokens were hashed end here, once.
    await expireUnhashedSessions(db);

    const runtime = new InitializedLocalApplicationRuntime({
      db,
      paths,
      bindHost,
      resolvedRuntime,
      bootstrapTtlSeconds,
      sessionTtlSeconds,
      backgroundJobs: options.backgroundJobs === true,
      paidCapabilities: options.paidCapabilities === true,
      ownerTenant,
      passwordPolicy,
      vaultKeyStore: options.vaultKeyStore,
      appId,
      identity,
      now: options.now ?? (() => new Date()),
      canonicalSourceRoot,
    });
    const bootstrap = await runtime.ensureBootstrapInvitation();
    initialization = {
      runtime,
      bootstrap,
      diagnostics: await runtime.diagnostics(),
    };
  } catch (error) {
    initializationFailed = true;
    initializationFailure = db
      ? await closeDatabaseAfterFailure(db, error)
      : error;
    db = undefined;
    if (discardCreatedDatabaseOnFailure) {
      try {
        await discardCreatedDatabase(paths.database);
      } catch (discardError) {
        initializationFailure = preservePrimaryFailure(
          initializationFailure,
          discardError,
          'databaseDiscardError',
          'Local runtime schema creation and database cleanup both failed.',
        );
      }
    }
  }

  try {
    await initializationLock.release();
  } catch (releaseError) {
    if (initializationFailed) {
      initializationFailure = preservePrimaryFailure(
        initializationFailure,
        releaseError,
        'initializationLockReleaseError',
        'Local runtime initialization and initialization-lock release both failed.',
      );
    } else if (db) {
      initializationFailed = true;
      initializationFailure = await closeDatabaseAfterFailure(db, releaseError);
      db = undefined;
    } else {
      initializationFailed = true;
      initializationFailure = releaseError;
    }
  }

  if (initializationFailed) throw initializationFailure;
  if (!initialization) {
    throw new Error('Local runtime initialization completed without a result.');
  }
  return initialization;
}

interface LocalApplicationRuntimeState {
  identity: LocalInstallationIdentity;
  db: DatabaseInterface;
  paths: LocalRuntimePaths;
  bindHost: string;
  resolvedRuntime: ResolvedApplicationRuntime;
  bootstrapTtlSeconds: number;
  sessionTtlSeconds: number;
  backgroundJobs: boolean;
  paidCapabilities: boolean;
  ownerTenant: ResolvedOwnerTenant;
  passwordPolicy?: PasswordPolicyOptions;
  vaultKeyStore?: VaultKeyStore;
  appId: string;
  now: () => Date;
  canonicalSourceRoot: string;
}

/** Initialized local runtime used by server startup and onboarding handlers. */
export interface LocalApplicationRuntime {
  readonly db: DatabaseInterface;
  readonly paths: LocalRuntimePaths;
  readonly bindHost: string;
  readonly resolvedRuntime: ResolvedApplicationRuntime;
  readonly backgroundJobsEnabled: boolean;
  readonly paidCapabilitiesEnabled: boolean;
  ensureBootstrapInvitation(): Promise<LocalOwnerBootstrapInvitation | null>;
  /**
   * Replace the unclaimed setup invitation. With `existingOwner`, issue a
   * single-use sign-in token for an installation owner instead, chosen as
   * {@link signInOwner} does and accepted only there (`smrt app recover`).
   * `userId` names the owner when several qualify. The token stays with that
   * person, who is checked again when it is used.
   */
  rotateBootstrapInvitation(options?: {
    readonly existingOwner?: boolean;
    readonly userId?: string;
  }): Promise<LocalOwnerBootstrapInvitation>;
  claimOwner(input: ClaimLocalOwnerInput): Promise<LocalOwnerClaimResult>;
  /**
   * Desktop sign-in without a form: the caller has already proven it is the
   * local person (the wrapper's launch secret on a loopback request) and this
   * method trusts that. Creates the owner through the same claim transaction as
   * {@link claimOwner} when none exists (with no email), issues a new session
   * for an owner when one does, and does nothing when `currentUserId` is
   * already an installation owner. Calls are serialized per process.
   *
   * An owner is a person who holds `installation.owner` in the main tenant
   * now (`isInstallationOwner()` in smrt-users); the session is in that tenant.
   * Among several it is the one signed in, else the one who set the
   * installation up, else the only one there is. That choice grants nothing.
   * Fails closed with `owner_unavailable` when nobody holds the permission, or
   * several others do ({@link rotateBootstrapInvitation} takes a `userId`).
   * Optional only so structural test doubles stay valid.
   */
  signInOwner?(input: SignInLocalOwnerInput): Promise<LocalOwnerSignInResult>;
  /** Load the session a cookie value belongs to; null for anything else. */
  restoreSession(
    sessionToken: string,
  ): ReturnType<SessionService['loadSessionContextByToken']>;
  /** Installation-owner authority, independent of the session's selected tenant.
   * Takes the session's row id (`locals.sessionId`), not the cookie value.
   * True when the session's person is an installation owner now and holds the
   * permission in the main tenant. A session with a permission ceiling needs
   * both `installation.owner` and the permission in it.
   */
  hasApplicationPermission(
    sessionId: string,
    permission: string,
  ): Promise<boolean>;
  createEmbeddedJobRunner(config?: TaskRunnerConfig): Promise<TaskRunner>;
  diagnostics(): Promise<LocalRuntimeDiagnostics>;
  /**
   * Owner-minted bearer tokens for local MCP clients. Always present on a
   * runtime returned by {@link initializeLocalApplicationRuntime}; optional
   * only so structural test doubles stay valid. Absent means "no tokens":
   * callers fail closed.
   */
  readonly mcpTokens?: LocalMcpTokenStore;
  /**
   * The application secrets master key as 64 hex characters, for
   * `SecretService.create({ masterKeyProvider })` in `@happyvertical/smrt-secrets`
   * and nothing else. The first call creates a random key in the vault key
   * store (under the data root's initialization lock, so concurrent processes
   * agree) and every later call, in this process or after a restart, loads
   * the same one. The user never sees or types it. Never log, return from a
   * route, or persist it. Fails with `secret_master_key_unavailable`, naming
   * no key material, when the store cannot be read or holds a malformed item;
   * it never falls back to a generated or default key. Optional only so
   * structural test doubles stay valid.
   */
  secretMasterKey?(): Promise<string>;
  /** The effective server-only password policy. Pass directly to smrt-users. */
  getPasswordPolicy?(): PasswordPolicyOptions | null;
}

class InitializedLocalApplicationRuntime implements LocalApplicationRuntime {
  readonly db: DatabaseInterface;
  readonly paths: LocalRuntimePaths;
  readonly bindHost: string;
  readonly resolvedRuntime: ResolvedApplicationRuntime;
  readonly backgroundJobsEnabled: boolean;
  readonly paidCapabilitiesEnabled: boolean;
  readonly mcpTokens: LocalMcpTokenStore;
  private readonly bootstrapTtlSeconds: number;
  private readonly sessionTtlSeconds: number;
  private readonly ownerTenant: ResolvedOwnerTenant;
  readonly #passwordPolicy?: PasswordPolicyOptions;
  private readonly now: () => Date;
  private readonly canonicalSourceRoot: string;
  private readonly identity: LocalInstallationIdentity;
  private readonly vaultKeyStore?: VaultKeyStore;
  private readonly appId: string;
  private masterKey?: Promise<string>;

  private get ownerSource(): LocalOwnerSource {
    return {
      identity: this.identity,
      ownerTenantSlug: this.ownerTenant.slug,
    };
  }

  constructor(state: LocalApplicationRuntimeState) {
    this.db = state.db;
    this.paths = state.paths;
    this.bindHost = state.bindHost;
    this.resolvedRuntime = state.resolvedRuntime;
    this.bootstrapTtlSeconds = state.bootstrapTtlSeconds;
    this.sessionTtlSeconds = state.sessionTtlSeconds;
    this.ownerTenant = state.ownerTenant;
    this.#passwordPolicy = state.passwordPolicy;
    this.backgroundJobsEnabled = state.backgroundJobs;
    this.paidCapabilitiesEnabled = state.paidCapabilities;
    this.now = state.now;
    this.canonicalSourceRoot = state.canonicalSourceRoot;
    this.identity = state.identity;
    this.vaultKeyStore = state.vaultKeyStore;
    this.appId = state.appId;
    this.mcpTokens = localMcpTokenStore(
      state.db,
      state.paths,
      state.canonicalSourceRoot,
      state.now,
      async () => this.ownerSource,
    );
  }

  /**
   * Issue the first short-lived owner invitation when none is active.
   * Repeated startup never rotates an unexpired token or duplicates an owner.
   */
  secretMasterKey(): Promise<string> {
    this.masterKey ??= withLocalInitializationLock(this.paths.root, () =>
      loadOrCreateSecretMasterKey(
        localVaultKeyStore(this.paths.root, this.vaultKeyStore, {
          appId: this.appId,
        }),
      ),
    ).catch((error: unknown) => {
      this.masterKey = undefined;
      throw error instanceof LocalRuntimeError
        ? error
        : secretMasterKeyUnavailable();
    });
    return this.masterKey;
  }

  getPasswordPolicy(): PasswordPolicyOptions | null {
    return this.#passwordPolicy ?? null;
  }

  async ensureBootstrapInvitation(): Promise<LocalOwnerBootstrapInvitation | null> {
    if (await findExistingOwner(this.db)) return null;
    const current = await readBootstrapRow(this.db);
    if (current?.consumed_at != null) return null;
    const now = this.now();
    const currentExpiry = parseStoredDate(current?.expires_at);
    if (
      current &&
      current.consumed_at == null &&
      currentExpiry !== null &&
      currentExpiry.getTime() > now.getTime()
    ) {
      return null;
    }
    return this.issueBootstrapInvitation(false);
  }

  /** Explicit recovery when an installer lost the one-time plaintext token. */
  async rotateBootstrapInvitation(
    options: {
      readonly existingOwner?: boolean;
      readonly userId?: string;
    } = {},
  ): Promise<LocalOwnerBootstrapInvitation> {
    if (options.existingOwner) return this.issueOwnerRecovery(options.userId);
    if (await findExistingOwner(this.db)) {
      throw new LocalRuntimeError(
        'bootstrap_claimed',
        'The local owner has already been claimed.',
      );
    }
    if ((await readBootstrapRow(this.db))?.consumed_at != null) {
      throw new LocalRuntimeError(
        'bootstrap_claimed',
        'The local owner bootstrap invitation has already been consumed.',
      );
    }
    const invitation = await this.issueBootstrapInvitation(true);
    if (!invitation) {
      if ((await readBootstrapRow(this.db))?.consumed_at != null) {
        throw new LocalRuntimeError(
          'bootstrap_claimed',
          'The local owner bootstrap invitation has already been consumed.',
        );
      }
      throw new LocalRuntimeError(
        'bootstrap_unavailable',
        'A local owner bootstrap invitation could not be issued.',
      );
    }
    return invitation;
  }

  /**
   * Consume a bootstrap token and atomically create normal identity/RBAC/session
   * records. The token transition and every record write share one transaction.
   */
  async claimOwner(
    input: ClaimLocalOwnerInput,
  ): Promise<LocalOwnerClaimResult> {
    // A read-only device still has to be able to open its own app (#4810).
    return allowVaultExemptWrites(() => this.claimOwnerRecords(input, false));
  }

  private ownerSignInQueue: Promise<unknown> = Promise.resolve();

  signInOwner(input: SignInLocalOwnerInput): Promise<LocalOwnerSignInResult> {
    const run = this.ownerSignInQueue.then(
      () => allowVaultExemptWrites(() => this.signInOwnerSerialized(input)),
      () => allowVaultExemptWrites(() => this.signInOwnerSerialized(input)),
    );
    this.ownerSignInQueue = run.catch(() => undefined);
    return run;
  }

  private async signInOwnerSerialized(
    input: SignInLocalOwnerInput,
  ): Promise<LocalOwnerSignInResult> {
    if (input.recoveryToken !== undefined) return this.redeemRecovery(input);
    // A claimed installation never reopens setup, whoever is disabled.
    if (
      !(await findExistingOwner(this.db)) &&
      (await readBootstrapRow(this.db))?.consumed_at == null
    ) {
      // Reuse the claim transaction: a fresh invitation whose plaintext never
      // leaves this call, consumed immediately.
      const invitation = await this.rotateBootstrapInvitation();
      const claimed = await this.claimOwnerRecords(
        {
          token: invitation.token,
          name: input.name?.trim() || defaultOwnerName(),
          email: '',
          userAgent: input.userAgent,
          ipAddress: input.ipAddress,
        },
        true,
      );
      return Object.freeze({
        outcome: 'claimed' as const,
        userId: claimed.userId,
        tenantId: claimed.tenantId,
        sessionId: claimed.sessionId,
        sessionToken: claimed.sessionToken,
      });
    }
    const owner = await pickOwnerToActFor(this.db, this.ownerSource, {
      currentUserId: input.currentUserId,
    });
    if (input.currentUserId && input.currentUserId === owner.userId) {
      return Object.freeze({
        outcome: 'session_present' as const,
        userId: owner.userId,
        tenantId: owner.tenantId,
        sessionId: null,
        sessionToken: null,
      });
    }
    return this.issueOwnerSession(this.db, owner, input);
  }

  /**
   * Store a recovery token's hash in the bootstrap record. `consumed_at` stays
   * set, so the installation remains claimed and the token cannot claim it.
   * The token ends in the person's user id, which its hash covers.
   */
  private async issueOwnerRecovery(
    named?: string,
  ): Promise<LocalOwnerBootstrapInvitation> {
    const { userId } = await pickOwnerToActFor(this.db, this.ownerSource, {
      userId: named,
      operator: true,
    });
    const token = `${randomBytes(32).toString('base64url')}.${Buffer.from(userId).toString('base64url')}`;
    const now = this.now();
    const expiresAt = new Date(
      now.getTime() + this.bootstrapTtlSeconds * 1000,
    ).toISOString();
    await this.db.query(
      `INSERT INTO ${BOOTSTRAP_TABLE}
        (slot, token_hash, expires_at, consumed_at, created_at)
       VALUES (1, ?, ?, ?, ?)
       ON CONFLICT(slot) DO UPDATE SET
         token_hash = excluded.token_hash,
         expires_at = excluded.expires_at,
         consumed_at = COALESCE(
           ${BOOTSTRAP_TABLE}.consumed_at, excluded.consumed_at)`,
      await this.hashRecoveryToken(token),
      expiresAt,
      now.toISOString(),
      now.toISOString(),
    );
    return Object.freeze({ token, expiresAt });
  }

  /** Spend a recovery token and sign the owner in, in one transaction. */
  private async redeemRecovery(
    input: SignInLocalOwnerInput,
  ): Promise<LocalOwnerSignInResult> {
    const token = input.recoveryToken ?? '';
    const tokenHash = await this.hashRecoveryToken(token);
    if (typeof this.db.transaction !== 'function') {
      throw new LocalRuntimeError(
        'bootstrap_unavailable',
        'Owner recovery requires a database adapter with transaction support.',
      );
    }
    return this.db.transaction(async (tx) => {
      const spent = await tx.query(
        `UPDATE ${BOOTSTRAP_TABLE}
         SET token_hash = ''
         WHERE slot = 1
           AND token_hash = ?
           AND consumed_at IS NOT NULL
           AND expires_at > ?
         RETURNING slot`,
        tokenHash,
        this.now().toISOString(),
      );
      if (spent.rows.length === 0) {
        throw new LocalRuntimeError(
          'bootstrap_invalid',
          'The owner recovery link is invalid, used or expired.',
        );
      }
      return this.issueOwnerSession(
        tx,
        // The person it was issued for, if they are an owner now.
        await pickOwnerToActFor(tx, this.ownerSource, {
          userId: Buffer.from(
            token.slice(token.indexOf('.') + 1),
            'base64url',
          ).toString(),
        }),
        input,
      );
    });
  }

  private async issueOwnerSession(
    db: DatabaseInterface,
    owner: LocalInstallationOwner,
    input: SignInLocalOwnerInput,
  ): Promise<LocalOwnerSignInResult> {
    const sessions = await SessionCollection.create({ db });
    const { session, token } = await sessions.createSession({
      userId: owner.userId,
      tenantId: owner.tenantId,
      ttl: this.sessionTtlSeconds,
      userAgent: input.userAgent,
      ipAddress: input.ipAddress,
      data: { localOwner: true },
      authMethod: 'local-bootstrap',
    });
    return Object.freeze({
      outcome: 'session_issued' as const,
      userId: owner.userId,
      tenantId: owner.tenantId,
      sessionId: requireId(session.id, 'Session'),
      sessionToken: token,
    });
  }

  private async claimOwnerRecords(
    input: ClaimLocalOwnerInput,
    allowNoEmail: boolean,
  ): Promise<LocalOwnerClaimResult> {
    validateOwnerInput(input, allowNoEmail);
    if (await findExistingOwner(this.db)) {
      throw new LocalRuntimeError(
        'bootstrap_claimed',
        'The local owner has already been claimed.',
      );
    }
    if (typeof this.db.transaction !== 'function') {
      throw new LocalRuntimeError(
        'bootstrap_unavailable',
        'Owner bootstrap requires a database adapter with transaction support.',
      );
    }

    // Before the token is touched, so it stays usable once this is configured.
    if (input.password) assertPasswordPolicyConfigured(this.#passwordPolicy);

    const tokenHash = await this.hashBootstrapToken(input.token);
    const now = this.now();
    const nowIso = now.toISOString();
    // A token that cannot claim is rejected before seeding, so a wrong,
    // replayed, or expired token stays read-only and never pays for a
    // catalog-wide write (#3323). This is a preflight only: the conditional
    // UPDATE in the claim transaction below remains the single authority.
    if (!(await isBootstrapTokenClaimable(this.db, tokenHash, nowIso))) {
      await throwBootstrapClaimFailure(this.db, now);
    }
    // Generated write routes require `<collection>.<action>` grants (#2977),
    // so the owner role must hold the default role matrix over the manifest
    // permission catalog, not only the role itself. Seeding is idempotent and
    // additive, and commits in its own transaction before the claim
    // transaction.
    if (input.password) ensurePasswordPermissionsRegistered();
    const roles = await RoleCollection.create({ db: this.db });
    await roles.seedSystemRoles({ seedPermissions: true });
    return this.db.transaction(async (tx) => {
      const claimed = await tx.query(
        `UPDATE ${BOOTSTRAP_TABLE}
         SET consumed_at = ?
         WHERE slot = 1
           AND token_hash = ?
           AND consumed_at IS NULL
           AND expires_at > ?
         RETURNING expires_at`,
        nowIso,
        tokenHash,
        nowIso,
      );
      if (claimed.rows.length === 0) {
        await throwBootstrapClaimFailure(tx, now);
      }

      const concurrentOwner = await findExistingOwner(tx);
      if (concurrentOwner) {
        throw new LocalRuntimeError(
          'bootstrap_claimed',
          'The local owner has already been claimed.',
        );
      }

      return createLocalOwnerRecords(
        tx,
        input,
        this.sessionTtlSeconds,
        this.ownerTenant,
        this.identity,
        this.#passwordPolicy,
        allowNoEmail,
      );
    });
  }

  /** Restore the normal server-side session created by owner bootstrap. */
  async restoreSession(sessionToken: string) {
    const service = await SessionService.create({ db: this.db });
    return service.loadSessionContextByToken(sessionToken);
  }

  async hasApplicationPermission(
    sessionId: string,
    permission: string,
  ): Promise<boolean> {
    if (!sessionId || !permission) return false;
    // The caller's selected tenant must neither hide nor replace installation
    // ownership: both permissions are read in the main tenant.
    return withSystemContext(async () => {
      const service = await SessionService.create({ db: this.db });
      const session = await service.revalidateSessionContextById(sessionId);
      const userId = session?.user.id;
      if (!session || !userId) return false;
      const ceiling = session.permissionCeiling;
      if (
        ceiling &&
        !(
          ceiling.includes(INSTALLATION_OWNER_PERMISSION) &&
          ceiling.includes(permission)
        )
      ) {
        return false;
      }
      const mainTenantId = await findMainTenantId(this.db, this.ownerSource);
      if (
        !mainTenantId ||
        !(await ownsInstallation(this.db, mainTenantId, userId))
      ) {
        return false;
      }
      return can(userId, permission, mainTenantId, { db: this.db });
    });
  }

  /**
   * Create an in-process persisted-job runner. Background work is default-off
   * and must be explicitly enabled by runtime configuration.
   */
  async createEmbeddedJobRunner(
    config: TaskRunnerConfig = {},
  ): Promise<TaskRunner> {
    if (!this.backgroundJobsEnabled) {
      throw new LocalRuntimeError(
        'capability_disabled',
        'Background jobs are disabled; enable them explicitly for this local application.',
      );
    }
    if (this.resolvedRuntime.providers.jobs.topology !== 'embedded') {
      throw new LocalRuntimeError(
        'invalid_configuration',
        'An embedded runner requires the local embedded job topology.',
      );
    }
    const runner = new TaskRunner({
      concurrency: 1,
      retention: false,
      ...config,
    });
    await runner.initialize(this.db);
    return runner;
  }

  /** Return a deterministic snapshot that never reads secret file contents. */
  async diagnostics(): Promise<LocalRuntimeDiagnostics> {
    const owner = await findExistingOwner(this.db);
    const bootstrap = await readBootstrapRow(this.db);
    const now = this.now();
    const expiresAt = parseStoredDate(bootstrap?.expires_at);
    let status: LocalBootstrapStatus = 'unavailable';
    if (owner || bootstrap?.consumed_at != null) status = 'claimed';
    else if (expiresAt && expiresAt.getTime() > now.getTime())
      status = 'available';
    else if (expiresAt) status = 'expired';

    return Object.freeze({
      schemaVersion: 1,
      runtime: this.resolvedRuntime,
      bind: Object.freeze({ host: this.bindHost, loopback: true as const }),
      paths: this.paths,
      storage: Object.freeze({
        database: 'sqlite-file' as const,
        assets: 'user-owned-directory' as const,
        secrets: 'mode-0600-local-file' as const,
      }),
      bootstrap: Object.freeze({
        status,
        expiresAt: expiresAt?.toISOString() ?? null,
        tokenValuesIncluded: false as const,
        tokenHashesIncluded: false as const,
      }),
      tenancy: Object.freeze({
        mode: 'real-default-tenant' as const,
        ui: 'hidden' as const,
      }),
      jobs: Object.freeze({
        topology: this.resolvedRuntime.providers.jobs.topology as
          | 'inline'
          | 'embedded',
        backgroundEnabled: this.backgroundJobsEnabled,
      }),
      paidCapabilitiesEnabled: this.paidCapabilitiesEnabled,
      secretValuesIncluded: false as const,
    });
  }

  private async issueBootstrapInvitation(
    replaceActive: boolean,
  ): Promise<LocalOwnerBootstrapInvitation | null> {
    const token = randomBytes(32).toString('base64url');
    const tokenHash = await this.hashBootstrapToken(token);
    const now = this.now();
    const expiresAt = new Date(now.getTime() + this.bootstrapTtlSeconds * 1000);
    const stored = await this.db.query(
      `INSERT INTO ${BOOTSTRAP_TABLE}
        (slot, token_hash, expires_at, consumed_at, created_at)
       VALUES (1, ?, ?, NULL, ?)
       ON CONFLICT(slot) DO UPDATE SET
         token_hash = excluded.token_hash,
         expires_at = excluded.expires_at,
         consumed_at = NULL,
         created_at = excluded.created_at
       WHERE ${BOOTSTRAP_TABLE}.consumed_at IS NULL
         AND (? = 1 OR ${BOOTSTRAP_TABLE}.expires_at <= ?)
       RETURNING token_hash`,
      tokenHash,
      expiresAt.toISOString(),
      now.toISOString(),
      replaceActive ? 1 : 0,
      now.toISOString(),
    );
    const persistedHash = (
      stored.rows[0] as { token_hash?: unknown } | undefined
    )?.token_hash;
    if (persistedHash !== tokenHash) return null;
    return Object.freeze({ token, expiresAt: expiresAt.toISOString() });
  }

  /** Prefixed, so a setup token and a recovery token never share a hash. */
  private hashRecoveryToken(token: string): Promise<string> {
    return this.hashBootstrapToken(`owner-recovery:${token}`);
  }

  private async hashBootstrapToken(token: string): Promise<string> {
    const secret = await validateApplicationSecret(
      this.paths.applicationSecret,
      this.canonicalSourceRoot,
    );
    return createHmac('sha256', secret.trim()).update(token).digest('hex');
  }
}

function assertPasswordPolicyConfigured(
  policy: PasswordPolicyOptions | undefined,
): void {
  try {
    PasswordCredentialService.assertPepperConfigured(policy);
  } catch {
    throw new LocalRuntimeError(
      'password_pepper_required',
      'Owner passwords need passwordPolicy.pepper: a persistent server-side secret. To store them without one, set passwordPolicy.allowUnpepperedPasswords to true.',
    );
  }
}

async function createLocalOwnerRecords(
  db: DatabaseInterface,
  input: ClaimLocalOwnerInput,
  sessionTtlSeconds: number,
  ownerTenant: ResolvedOwnerTenant,
  identity: LocalInstallationIdentity,
  passwordPolicy?: PasswordPolicyOptions,
  allowNoEmail = false,
): Promise<LocalOwnerClaimResult> {
  // Resolve the tenant before writing anything: `Tenant` upserts on its slug,
  // so creating over an existing slug would replace that row with a new id
  // and orphan every row that points at it (#3032).
  const tenants = await TenantCollection.create({ db });
  const existingTenant = await tenants.findBySlug(ownerTenant.slug);
  const defaultTenant = ownerTenant.slug === DEFAULT_OWNER_TENANT_SLUG;
  const reservedTenant = defaultTenant
    ? await tenants.get(identity.tenantId)
    : null;
  if (reservedTenant && reservedTenant.id !== existingTenant?.id) {
    throw new LocalRuntimeError(
      'owner_tenant_conflict',
      'The reserved local tenant identity is already in use.',
    );
  }
  const users = await UserCollection.create({ db });
  const ownerEmail = input.email.trim();
  if (
    (await users.get(identity.ownerId)) ||
    (ownerEmail && (await users.findByEmail(ownerEmail)))
  ) {
    throw new LocalRuntimeError(
      'owner_identity_conflict',
      'The local owner identity is already in use.',
    );
  }
  const memberships = await MembershipCollection.create({ db });
  if (existingTenant) {
    await assertAdoptableOwnerTenant(existingTenant, ownerTenant, memberships);
  }

  const profileTypes = await ProfileTypeCollection.create({ db });
  const personType = await withSystemContext(() =>
    profileTypes.getOrCreateGlobalBySlug('person', {
      name: 'Person',
      description: 'An individual person',
    }),
  );
  const person = new (ObjectRegistry.resolveEffectiveConstructor(Person))({
    db,
    id: identity.profileId,
    _skipLoad: true,
    typeId: requireId(personType.id, 'Person profile type'),
    tenantId: null,
    name: input.name.trim(),
    // No email yet (desktop sign-in): leave the Profile email unset so its
    // lookup key stays null instead of reserving an invented address.
    ...(ownerEmail ? { email: ownerEmail } : {}),
  });
  await person.initialize();
  person.requireInsertOnSave({ preserveDerivedSlug: true });
  await person.save();

  const user = await users.create({
    id: identity.ownerId,
    _insertOnly: true,
    profileId: requireId(person.id, 'Person'),
    email: ownerEmail,
    status: UserStatus.ACTIVE,
    lastLoginAt: new Date(),
  });
  const userId = requireId(user.id, 'User');

  let ownership: TenantWithOwnershipResult;
  if (existingTenant) {
    const roles = await RoleCollection.create({ db });
    const ownerRole = await roles.findSystemRoleBySlug(
      DEFAULT_ROLE_SLUGS.OWNER,
    );
    ownership = {
      tenant: existingTenant,
      membership: await memberships.create({
        id: identity.membershipId,
        _insertOnly: true,
        userId,
        tenantId: requireId(existingTenant.id, 'Tenant'),
        roleId: requireId(ownerRole?.id, 'Owner role'),
        status: MembershipStatus.ACTIVE,
      }),
    };
  } else {
    const tenantName = input.tenantName?.trim() || ownerTenant.name;
    const service = await TenantService.create(
      { db },
      { mode: 'required', maxTenants: 1, defaultName: tenantName },
    );
    ownership = await service.createTenantWithOwnership(userId, tenantName, {
      slug: ownerTenant.slug,
      reservedIdentity: {
        tenantId: defaultTenant ? identity.tenantId : undefined,
        membershipId: identity.membershipId,
      },
    });
  }
  const { tenant, membership } = ownership;

  // Bind the owner's profile to the actual created or adopted tenant before
  // committing the claim; the shared Person profile type remains global.
  person.tenantId = requireId(tenant.id, 'Tenant');
  await person.save();

  const sessions = await SessionCollection.create({ db });
  const { session, token } = await sessions.createSession({
    userId,
    tenantId: requireId(tenant.id, 'Tenant'),
    ttl: sessionTtlSeconds,
    userAgent: input.userAgent,
    ipAddress: input.ipAddress,
    data: { localOwner: true },
    authMethod: input.password ? 'password' : 'local-bootstrap',
  });

  if (input.password) {
    const passwords = await PasswordCredentialService.create({
      db,
      sessionTtl: sessionTtlSeconds,
      password: passwordPolicy,
    });
    await passwords.setPassword({
      actor: {
        user,
        membership: membership as never,
        permissions: [],
        tenantId: requireId(tenant.id, 'Tenant'),
        sessionId: requireId(session.id, 'Session'),
        authMethod: 'password',
        parent: null,
      },
      userId,
      password: input.password,
    });
  }

  return Object.freeze({
    profileId: requireId(person.id, 'Person'),
    userId,
    tenantId: requireId(tenant.id, 'Tenant'),
    membershipId: requireId(membership.id, 'Membership'),
    sessionId: requireId(session.id, 'Session'),
    sessionToken: token,
  });
}

async function assertAdoptableOwnerTenant(
  tenant: Tenant,
  ownerTenant: ResolvedOwnerTenant,
  memberships: MembershipCollection,
): Promise<void> {
  if (!ownerTenant.adoptExisting) {
    throw new LocalRuntimeError(
      'owner_tenant_conflict',
      'A tenant with the owner tenant slug already exists; set ownerTenant.adoptExisting to adopt it or choose another slug.',
    );
  }
  // Only an untouched, application-seeded tenant may be adopted. A child
  // tenant can grant inherited access through its parent, and any membership
  // (active, invited, or suspended) means someone else already has a claim.
  const tenantId = requireId(tenant.id, 'Tenant');
  if (
    tenant.status !== TenantStatus.ACTIVE ||
    tenant.parentTenantId ||
    (await memberships.findByTenant(tenantId)).length > 0
  ) {
    throw new LocalRuntimeError(
      'owner_tenant_conflict',
      'The existing owner tenant cannot be adopted: it must be an active root tenant with no memberships.',
    );
  }
}

function resolveOwnerTenant(
  options: LocalOwnerTenantOptions | undefined,
): ResolvedOwnerTenant {
  const slug = options?.slug ?? DEFAULT_OWNER_TENANT_SLUG;
  if (typeof slug !== 'string' || !OWNER_TENANT_SLUG_PATTERN.test(slug)) {
    throw new LocalRuntimeError(
      'invalid_configuration',
      'ownerTenant.slug must be 1-64 lowercase letters, digits, or inner hyphens.',
    );
  }
  const name =
    typeof options?.name === 'string' && options.name.trim()
      ? options.name.trim()
      : DEFAULT_OWNER_TENANT_NAME;
  return Object.freeze({
    slug,
    name,
    adoptExisting: options?.adoptExisting === true,
  });
}

/**
 * An active owner of some tenant: the installation has been claimed. Not a
 * test of who owns it, and a disabled owner does not reopen setup.
 */
async function findExistingOwner(
  db: DatabaseInterface,
): Promise<ExistingOwner | null> {
  const roles = await RoleCollection.create({ db });
  const ownerRole = await roles.findSystemRoleBySlug(DEFAULT_ROLE_SLUGS.OWNER);
  if (!ownerRole?.id) return null;
  const memberships = await MembershipCollection.create({ db });
  const owner = (await memberships.findByRole(ownerRole.id)).find(
    (membership) =>
      membership.status === MembershipStatus.ACTIVE &&
      typeof membership.userId === 'string' &&
      typeof membership.tenantId === 'string',
  );
  return owner
    ? { userId: owner.userId as string, tenantId: owner.tenantId as string }
    : null;
}

/**
 * Upgrade path for an owner claimed before a permission existed. Claiming
 * seeds the owner role over the catalog registered at that moment, so a
 * permission an app registers in a later release (the shell's `assistant.use`,
 * a template's `prompts.customize`) had no Permission row and no owner grant,
 * and nothing granted it on later starts. Each start now adds the catalog
 * slugs that have no Permission row yet to the system `owner` role, and each new
 * collection's `.read` to the other default roles, which generated reads
 * require. Slugs that already have a row are never re-granted (a removal stays
 * removed) and no custom role is touched. Registrations must run before the runtime starts.
 */
async function grantNewPermissionsToExistingOwner(
  db: DatabaseInterface,
): Promise<void> {
  // Also while the owner is disabled: a slug that gets its row some other way
  // meanwhile would never be granted.
  if (
    !(await findExistingOwner(db)) &&
    (await readBootstrapRow(db))?.consumed_at == null
  )
    return;
  const grants = await RolePermissionCollection.create({ db });
  await grants.seedNewCatalogPermissions();
}

/**
 * The OS account's user name, for an owner created without a form. Never an
 * email address; `Owner` when the account name cannot be read.
 */
function defaultOwnerName(): string {
  // Android names each app's account itself (`u0_a339`); that is nobody's name.
  if (process.platform === 'android') return 'Owner';
  let raw = '';
  try {
    raw = userInfo().username;
  } catch {
    // No passwd entry (containers): fall back to the environment.
  }
  raw ||= process.env.USER || process.env.USERNAME || '';
  const cleaned = Array.from(raw)
    .filter((char) => char >= ' ' && char !== '\u007f')
    .join('')
    .trim()
    .slice(0, 80);
  return cleaned || 'Owner';
}

async function throwBootstrapClaimFailure(
  db: DatabaseInterface,
  now: Date,
): Promise<never> {
  const row = await readBootstrapRow(db);
  if (!row) {
    throw new LocalRuntimeError(
      'bootstrap_unavailable',
      'No local owner bootstrap invitation is available.',
    );
  }
  if (row.consumed_at != null) {
    throw new LocalRuntimeError(
      'bootstrap_claimed',
      'The local owner bootstrap invitation has already been consumed.',
    );
  }
  const expiresAt = parseStoredDate(row.expires_at);
  if (!expiresAt || expiresAt.getTime() <= now.getTime()) {
    throw new LocalRuntimeError(
      'bootstrap_expired',
      'The local owner bootstrap invitation has expired.',
    );
  }
  throw new LocalRuntimeError(
    'bootstrap_invalid',
    'The local owner bootstrap token is invalid.',
  );
}

async function isBootstrapTokenClaimable(
  db: DatabaseInterface,
  tokenHash: string,
  nowIso: string,
): Promise<boolean> {
  const result = await db.query(
    `SELECT 1 AS claimable
     FROM ${BOOTSTRAP_TABLE}
     WHERE slot = 1
       AND token_hash = ?
       AND consumed_at IS NULL
       AND expires_at > ?
     LIMIT 1`,
    tokenHash,
    nowIso,
  );
  return result.rows.length > 0;
}

async function readBootstrapRow(
  db: DatabaseInterface,
): Promise<BootstrapRow | null> {
  const result = await db.query(
    `SELECT expires_at, consumed_at
     FROM ${BOOTSTRAP_TABLE}
     WHERE slot = 1
     LIMIT 1`,
  );
  return (result.rows[0] as BootstrapRow | undefined) ?? null;
}

async function ensureBootstrapTable(db: DatabaseInterface): Promise<void> {
  await db.query(
    `CREATE TABLE IF NOT EXISTS ${BOOTSTRAP_TABLE} (
      slot INTEGER PRIMARY KEY CHECK (slot = 1),
      token_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      consumed_at TEXT NULL,
      created_at TEXT NOT NULL
    )`,
  );
}

async function tuneLocalSqlite(db: DatabaseInterface): Promise<void> {
  await db.query('PRAGMA foreign_keys = ON');
  await db.query('PRAGMA journal_mode = WAL');
  await db.query('PRAGMA synchronous = FULL');
  await db.query(`PRAGMA busy_timeout = ${SQLITE_BUSY_TIMEOUT_MS}`);
}

function validateBootstrapTtl(value: number): number {
  if (
    !Number.isInteger(value) ||
    value < 1 ||
    value > MAX_BOOTSTRAP_TTL_SECONDS
  ) {
    throw new LocalRuntimeError(
      'invalid_configuration',
      `Owner bootstrap TTL must be an integer from 1 to ${MAX_BOOTSTRAP_TTL_SECONDS} seconds.`,
    );
  }
  return value;
}

function validateSessionTtl(value: number): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new LocalRuntimeError(
      'invalid_configuration',
      'Session TTL must be a whole number of seconds greater than or equal to 1.',
    );
  }
  return value;
}

function validateOwnerInput(
  input: ClaimLocalOwnerInput,
  allowNoEmail = false,
): void {
  if (
    !input.token ||
    !input.name.trim() ||
    (!allowNoEmail && !input.email.trim())
  ) {
    throw new LocalRuntimeError(
      'bootstrap_invalid',
      'Owner bootstrap requires a token, name, and email address.',
    );
  }
}

function normalizeLoopbackHost(value: string): string {
  const host = value
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  if (host === '::1') return host;
  const octets = host.split('.');
  if (
    octets.length === 4 &&
    octets.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255) &&
    Number(octets[0]) === 127
  ) {
    return host;
  }
  throw new LocalRuntimeError(
    'unsafe_public_exposure',
    'Owner bootstrap is restricted to a loopback IP literal. Use ::1 or 127.0.0.0/8.',
  );
}

/** Validate an explicit runtime identity. */
export function validateApplicationId(value: string): string {
  const appId = value.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9.-]{0,62}$/.test(appId)) {
    throw new LocalRuntimeError(
      'invalid_configuration',
      'appId must contain only lowercase letters, digits, dots, or hyphens.',
    );
  }
  return appId;
}

/** Encode a package/project identity into a collision-resistant runtime ID. */
export function encodeApplicationId(value: string): string {
  const source = value.trim().toLowerCase();
  if (/^[a-z0-9][a-z0-9.-]{0,62}$/.test(source)) return source;
  const digest = createHash('sha256')
    .update(value.trim())
    .digest('hex')
    .slice(0, 10);
  const slug =
    source
      .replace(/[^a-z0-9.-]+/g, '-')
      .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '')
      .slice(0, 52)
      .replace(/[^a-z0-9]+$/g, '') || 'app';
  return validateApplicationId(`${slug}-${digest}`);
}

function parseStoredDate(value: unknown): Date | null {
  if (!(typeof value === 'string' || value instanceof Date)) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function requireId(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${label} was not persisted with an id.`);
  }
  return value;
}

export * from './owner-approvals.js';
