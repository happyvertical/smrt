/**
 * SvelteKit server composition for the validated runtime profiles.
 *
 * Request foundation, in order:
 *
 * 0. Wait for the fail-closed runtime startup gate (`init`).
 * 1. Resolve a URL tenant candidate into `locals.selectedTenant*`. This is
 *    selection only and never enters AsyncLocalStorage tenant context.
 * 2. Load the signed session. Its tenant is accepted only for a verified
 *    active direct or legitimately inherited membership
 *    ({@link isSessionTenantAuthorized}, the deployed runtime's rule);
 *    otherwise the request is unauthenticated. An accepted session enters the
 *    tenant context and permission set for downstream code, inside the
 *    request RLS transaction when the profile selects `database-rls`.
 * 3. Publish the authorized context on `locals.tenantContext` only when it
 *    matches the verified session tenant.
 *
 * This ordering prevents a spoofed header or hostname from becoming query
 * authority. Membership-gated tenant switching belongs in an explicit action
 * using `switchSessionTenant()` from `@happyvertical/smrt-users/sveltekit`.
 */

import { createHash } from 'node:crypto';
import {
  getPackageConfig,
  loadConfig,
  type ResolvedApplicationRuntime,
  resolveEffectiveApplicationRuntime,
} from '@happyvertical/smrt-config';
import {
  assertDatabaseMigratedForBuild,
  createGuestRequestPrincipal,
  type GuestRequestPrincipal,
  ObjectRegistry,
  type SmrtClassOptions,
  type SmrtCollection,
  type SmrtObject,
} from '@happyvertical/smrt-core';
import {
  AGENT_PROFILE_TYPE_SLUG,
  OidcIdentityCollection,
  ProfileCollection,
} from '@happyvertical/smrt-profiles';
import {
  enableTenancy,
  getCurrentTenant,
  isTenancyEnabled,
  type MinimalTenantContext,
  withSystemContext,
} from '@happyvertical/smrt-tenancy';
import {
  getCurrentSessionPermissionContext,
  getRequestScopedDatabase,
  isBearerOnlySession,
  MembershipCollection,
  type PasswordPolicyOptions,
  PermissionResolver,
  type SessionContext,
  SessionService,
  type SessionServiceOptions,
  TenantCollection,
  UserCollection,
  UserStatus,
  withPrincipalPermissionContext,
  withSessionPermissionContext,
} from '@happyvertical/smrt-users';
import {
  type SessionHandlerOptions,
  type SessionLocals,
  shouldRefuseSessionCookie,
} from '@happyvertical/smrt-users/sveltekit';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { applicationPathIdentity } from '../app-private-root.js';
import {
  resolveApplicationId,
  runtimeConfigurationFingerprint,
} from '../application-identity.js';
import {
  type DeployedApplicationRuntime,
  type DeployedApplicationRuntimeProfile,
  initializeDeployedApplicationRuntime,
  isSessionTenantAuthorized,
  type PublicAuthenticationProvider,
} from '../deployed-runtime.js';
import {
  resolveBoundMembershipPermissions,
  type TenantBindingMode,
} from '../direct-membership.js';
import {
  initializeLocalApplicationRuntime,
  isLocalMcpTokenPrincipal,
  type LocalApplicationRuntime,
  type LocalMcpTokenPrincipal,
  type LocalOwnerBootstrapInvitation,
  type LocalOwnerSignInResult,
  type LocalOwnerTenantOptions,
  type LocalPasswordPolicyOptions,
  resolveLocalRuntimePaths,
  type SignInLocalOwnerInput,
  validateApplicationId,
} from '../index.js';
import { platformSecureFileCustody } from '../local-custody.js';
import type { PrepareDatabaseContext } from '../local-schema.js';
import { publishLocalOrigin } from '../origin-file.js';
import {
  deepFrozenPlainCopy,
  ownValue,
  PlainDataError,
} from '../plain-data.js';
import { createProviderReadinessProbe } from '../provider-readiness.js';
import {
  projectRuntimeDiagnostics,
  type RuntimeDiagnostics,
  type RuntimeDiagnosticsProjectionInput,
} from '../runtime-diagnostics.js';
import {
  prepareApplicationStateRoot,
  removeOnboardingHandoff,
  resolveApplicationStateRoot,
} from '../state-root.js';
import type { VaultKeyStore } from '../vault-key-store.js';
import {
  admitVaultWrite as admitWriteTo,
  createVaultWriter,
  followsVaultAccount,
  installVaultWriteGate,
  leaveVaultAccount as leaveAccountOf,
  recordedVaultWriterStatus,
  type VaultWriter,
  type VaultWriterOptions,
  type VaultWriterStatus,
} from '../vault-write-gate.js';
import { acquireWriterLease, type WriterLease } from '../writer-lease.js';
import {
  createGuestAdmitter,
  type GuestAdmission,
  type GuestAdmissionDeps,
} from './guest.js';
import {
  createSubdomainTenantSelector,
  normalizeTenantSelection,
  type TenantSelectionEvent,
  type TenantSelector,
} from './tenancy.js';

/** `App.Locals` fields populated by the SMRT runtime `handle`. */
export interface SmrtRuntimeLocals extends SessionLocals {
  /**
   * URL-selected tenant candidate. Never use this as authorization; the
   * session-authorized tenant remains `tenantId` from {@link SessionLocals}.
   */
  selectedTenantId: string | null;
  selectedTenantSlug: string | null;
  /** Full context for the authorized session tenant, when present. */
  tenantContext?: MinimalTenantContext;
  /**
   * The guest caller of this request (#5196): set only for an UNAUTHENTICATED
   * request in a tenant that grants guests access (`callerKind: 'guest'`, no
   * user). `locals.permissions` and `locals.tenantId` carry the same tenant
   * and set, so generated route checks and row-level security read one
   * principal. Absent for signed-in callers and whenever guests are off.
   */
  guestPrincipal?: GuestRequestPrincipal;
  /**
   * Display name of the signed-in user, read from the linked profile (the
   * `User` model has no name; a desktop owner has a name and an empty email).
   * `null` when signed out or the profile has none. Display only.
   */
  userName?: string | null;
  /**
   * The signed-in user's kind (`agent` for a `bot` profile, else `human`),
   * from the live profile. `null` when it could not be determined, which
   * `principalFromSessionLocals` treats as unauthenticated.
   */
  principalKind?: SmrtRuntimeMcpPrincipalKind | null;
}

/** Provider component whose readiness a deployed web process must prove. */
export type ProviderReadinessComponent =
  | 'authentication'
  | 'assets'
  | 'secrets';

/**
 * Build a provider-owned readiness probe. The probe must check the real
 * backing service and must never return or log credentials.
 */
export type ProviderReadinessFactory = (
  component: ProviderReadinessComponent,
  context: { readonly profile: string; readonly provider: string },
) => () => Promise<void>;

/** Context handed to an application-owned writer lease. */
export interface WriterLeaseContext {
  readonly appId: string;
  readonly dataDirectory: string | undefined;
  readonly sourceRoot: string;
}

/**
 * Held for the life of the local web process; released on failed startup.
 * The root entry's `acquireWriterLease()` returns one.
 */
export type { WriterLease } from '../writer-lease.js';

/** Inputs to the public diagnostics projection that only the app can supply. */
export interface ApplicationRuntimeDiagnosticsOptions {
  readonly toolNames: readonly string[];
  readonly observedAt: Date;
  /** Application-owned schema verification seam; runtime liveness is not proof. */
  readonly schemaStatus?: 'not-ready' | 'ready' | 'unknown';
  /** Application-owned migration tracker seam; database liveness is not proof. */
  readonly migrationStatus?: 'current' | 'failed' | 'pending' | 'unknown';
  /** Bounded worker seam supplied by the deployment's lease/heartbeat adapter. */
  readonly workerHeartbeatAt?: Date | string | null;
  /** Stable code/timestamp pairs only; raw errors never cross this seam. */
  readonly recentErrors?: readonly {
    readonly code?: unknown;
    readonly at?: unknown;
  }[];
}

/** Liveness body served by the mounted health route. */
export interface RuntimeHealthBody {
  readonly schemaVersion: 1;
  readonly status: 'ready';
  readonly profile: ResolvedApplicationRuntime['profile'];
  /** Local profile only: canonical application ID. */
  readonly application?: string;
  /** Local profile only: managed process instance (`SMRT_PROCESS_INSTANCE`). */
  readonly instance?: string | null;
  /** Local profile only: {@link runtimeConfigurationFingerprint}. */
  readonly configuration?: string;
}

/** Session-handler options the application may tune. */
export type SmrtRuntimeSessionOptions = Omit<
  SessionHandlerOptions,
  'enterTenantContext'
>;

/** App-specific options for {@link createSmrtSvelteKitRuntime}. */
/** How the running app reaches the vault writer lease. */
export type VaultWriterConnection = Omit<VaultWriterOptions, 'stateRoot'>;

export interface SmrtSvelteKitRuntimeOptions {
  /** Trusted server policy for hosted application authority. Default deny.
   * Called only for a validated session and within its persisted permission
   * ceiling. Tenant roles and request payloads do not supply this policy.
   */
  readonly applicationPermissionAuthorizer?: (
    session: SessionContext,
    permission: string,
  ) => boolean | Promise<boolean>;
  /** MCP resource-auth options (see {@link SmrtRuntimeMcpOptions}). */
  readonly mcp?: SmrtRuntimeMcpOptions;
  /**
   * Explicit application ID. Defaults to `SMRT_APP_ID` (strictly validated)
   * or the encoded `package.json` name under `sourceRoot`.
   */
  readonly appId?: string;
  /** Application source checkout. Defaults to `process.cwd()`. */
  readonly sourceRoot?: string;
  /** Local data root. Defaults to `SMRT_DATA_DIR`, then the OS data directory. */
  readonly dataDirectory?: string;
  /** Environment to read. Defaults to `process.env`. */
  readonly env?: NodeJS.ProcessEnv;
  /**
   * Resolved runtime profile. Defaults to `smrt.config` `runtime` when
   * present, otherwise the `local` profile; a present value that is not a
   * runtime block (`null`, `false`, `0`, `''`) fails closed.
   */
  readonly runtime?:
    | ResolvedApplicationRuntime
    | (() => ResolvedApplicationRuntime | Promise<ResolvedApplicationRuntime>);
  /**
   * Create and upgrade the framework schema before serving (local profile
   * only, default `true`, smrt#4835). On an empty data directory the runtime
   * creates the database through the framework migration path inside the
   * initialization lock and writer lease, then serves; a failure rolls back,
   * removes a database this start created, and fails startup with
   * `schema_creation_failed`. Deployed profiles never create schema: they
   * keep failing with `DB_SCHEMA_MISSING` and migrate through `smrt db:migrate`.
   * Pass `false` to migrate only through `smrt app setup` / `smrt db:migrate`.
   */
  readonly createSchema?: boolean;
  /**
   * The application's own database step (seeding, its own tables), run during
   * `init` on EVERY start, after the framework schema and in the same lock and
   * transaction, so it must be idempotent. `context.firstRun` is true only on
   * the start that found an empty database; `context.migrateSchemas()` is the
   * framework migration runner. A failure rolls the framework schema back too
   * and fails startup with `migration_failed`. The runtime never synthesizes
   * application model tables itself. A step that needs only the database may
   * take `(db)`. Deployed profiles call it with `profile` set to the deployed
   * profile, no `paths`, `firstRun` false and a `migrateSchemas` that rejects.
   */
  readonly prepareDatabase?: (
    db: DatabaseInterface,
    context: PrepareDatabaseContext,
  ) => Promise<void>;
  /**
   * Packages this build removed on purpose (local profile, with
   * `createSchema`). A package the installation's last migrate record lists and
   * this build lacks refuses the start (`schema_migration_refused`, nothing
   * changed) unless it is named here: what `smrt db:migrate
   * --confirm-removed-package <name>` is for the CLI. It confirms only the
   * names given; a name that is not missing is ignored. Keep a name until every
   * installation you support has run the release that removed the package.
   * Deployed profiles migrate through the CLI and ignore this.
   */
  readonly confirmRemovedPackages?: readonly string[];
  /**
   * Local HTTP bind host. Defaults to `HOST`, or `127.0.0.1` when
   * `NODE_ENV=development`. Local production startup without one fails.
   */
  readonly bindHost?: string;
  /** Opt in to persisted local background jobs. Default `SMRT_BACKGROUND_JOBS === 'true'`. */
  readonly backgroundJobs?: boolean;
  /** Opt in to application-defined paid capabilities. Default false. */
  readonly paidCapabilities?: boolean;
  /** Owner-bootstrap token lifetime (1..900 seconds). */
  readonly bootstrapTtlSeconds?: number;
  /** Session lifetime for the owner-bootstrap session cookie. Default 7 days. */
  readonly sessionTtlSeconds?: number;
  /**
   * Tenant the owner-setup claim creates or adopts (`slug`, `name`,
   * `adoptExisting`). Defaults to a new `default` tenant; an existing tenant
   * with the slug fails the claim closed unless adoption is enabled.
   */
  readonly ownerTenant?: LocalOwnerTenantOptions;
  /**
   * Server-only policy shared with the application password sign-in service.
   * Needs a `pepper` or `allowUnpepperedPasswords`; required before an owner
   * can be claimed with a password.
   */
  readonly passwordPolicy?: PasswordPolicyOptions;
  /**
   * Opt in to the local installation's password key. Applies only to the
   * local profile, which accepts either this or an operator passwordPolicy.
   */
  readonly localPasswordPolicy?: LocalPasswordPolicyOptions;
  /**
   * Custody for the local password key and secrets master key ({@link
   * SmrtSvelteKitRuntime.secretMasterKey}). An injected store always wins.
   * Else the OS-keychain-wrapped store when the desktop wrapper started the
   * process (`SMRT_DESKTOP_KEYCHAIN=1`), else an owner-only file store beside
   * the data root. Local profile only.
   */
  readonly vaultKeyStore?: VaultKeyStore;
  /**
   * Local single-writer lease held for the web process, released when local
   * startup fails. Defaults to the state-root writer lease shared with
   * `smrt app` operations ({@link defaultWriterLease}: `writer.lease` under
   * `prepareApplicationStateRoot()`, presenting `SMRT_OPERATION_INSTANCE`).
   * Pass a factory to replace it, or `false` to hold no lease. Deployed
   * profiles never take it.
   */
  readonly acquireWriterLease?:
    | ((context: WriterLeaseContext) => WriterLease)
    | false;
  /**
   * The vault account this installation writes for (#4810), for example
   * `() => vaultTarget.restoreProvider()`. The running app then holds the
   * relay writer lease. An unreachable relay or a lapsed plan never makes it
   * read-only; saves and deletes are refused with `must_restore_first` only
   * when the relay says another device writes or the account moved on, or
   * before this device has any position in the account. Local profile only.
   * Omit when no vault account is configured.
   *
   * A function answers `null` when the owner does not use the vault here (any
   * more): a refusal the relay left behind is then forgotten, as
   * {@link SmrtSvelteKitRuntime.leaveVaultAccount} does. `undefined`, or a
   * rejection, means that nobody can ask the relay now; its last recorded
   * answer stands.
   */
  readonly vaultWriter?:
    | VaultWriterConnection
    | (() => Promise<VaultWriterConnection | null | undefined>);
  /**
   * Deployed provider readiness probes for `self-hosted` and `cloud`. Omit to
   * use {@link createProviderReadinessProbe}: the module named by
   * `SMRT_AUTH_READINESS_MODULE` / `SMRT_ASSETS_READINESS_MODULE` /
   * `SMRT_SECRETS_READINESS_MODULE`, else the default for the configured
   * provider. Startup still fails closed when no probe resolves.
   */
  readonly providerReadiness?: ProviderReadinessFactory;
  /** Replace the default subdomain tenant selector. Selection only. */
  readonly selectTenant?: TenantSelector;
  /** Base domain for the default selector. Defaults to `TENANT_BASE_DOMAIN`. */
  readonly tenantBaseDomain?: string;
  /** Session handler tuning. `enterTenantContext` is always `true`. */
  readonly session?: SmrtRuntimeSessionOptions;
  /** Per-class overrides layered over the runtime database config. */
  readonly classOverrides?: Readonly<Record<string, Partial<SmrtClassOptions>>>;
  /** Call `enableTenancy()` if it is not already enabled. Default true. */
  readonly enableTenancy?: boolean;
  /**
   * Receives an owner-bootstrap invitation that this process's startup newly
   * issued (the plaintext is returned exactly once; only its HMAC is stored).
   * Use it to show a loopback `/setup?token=` URL. Errors are ignored so a
   * failing presenter never blocks startup. Default: not presented.
   */
  readonly onBootstrapInvitation?: (
    invitation: LocalOwnerBootstrapInvitation,
    context: { readonly bindHost: string },
  ) => void;
  /** Testable clock for the local runtime. */
  readonly now?: () => Date;
}

/** Cookie attributes for a session established outside the session handler. */
export interface SmrtRuntimeSessionCookie {
  readonly name: string;
  readonly path: string;
  readonly domain?: string;
  readonly sameSite: 'strict' | 'lax' | 'none';
  /** `undefined` means "secure when the request is HTTPS". */
  readonly secure?: boolean;
  readonly maxAgeSeconds: number;
}

export type { TenantBindingMode } from '../direct-membership.js';

/** The composed runtime; `handle` and `init` are bound and destructurable. */
/** A principal a route authenticated itself, for {@link SmrtSvelteKitRuntime.runAsPrincipal}. */
export interface SmrtRuntimeBoundPrincipal {
  readonly id: string;
  readonly tenantId?: string | null;
  /** Granted scopes that cap the live permission set (e.g. token scopes). */
  readonly scopes?: readonly string[];
  /**
   * How tenant authority may be established, set by the authenticating
   * adapter (never request input). `direct` (local owner tokens, the default
   * hosted resolver) needs an active direct membership in exactly
   * `tenantId`. `direct-or-inherited` (the default; hosted application-owned
   * mappings) applies the session step's rule: that direct row, or with no
   * direct row, authority inherited from an active inheritable ancestor.
   */
  readonly tenantBinding?: TenantBindingMode;
}

/** A verified hosted access-token identity (see `McpVerifiedIdentity`). */
export interface SmrtRuntimeMcpIdentity {
  /** Exact issuer the token was verified against. */
  readonly issuer: string;
  /** Verified `sub` claim. */
  readonly subject: string;
  /** Verified claims; read only for the app's own issuer. */
  readonly claims?: Readonly<Record<string, unknown>>;
}

/**
 * The app's own in-process OAuth issuer (smrt#5080), structurally satisfied
 * by `createAuthorizationServer` from `@happyvertical/auth/server` and
 * `SmrtOAuthAuthorizationService` from `@happyvertical/smrt-users`.
 */
export interface SmrtRuntimeMcpAuthorizationServer {
  /** The OAuth server that signs the access tokens. */
  readonly server: {
    verifyAccessToken(
      token: string,
      audience: string,
    ): Promise<Readonly<Record<string, unknown>>>;
    discovery(): { readonly issuer: string };
  };
  /** The consent service owning grants (`smrt_grant_id`). */
  readonly authorization: {
    validateAccessTokenClaims(payload: Record<string, unknown>): Promise<{
      readonly user: { readonly id?: string };
      readonly tenantId?: string | null;
    } | null>;
  };
  /** Public MCP resource (token audience). Defaults to `SMRT_MCP_RESOURCE`. */
  readonly resource?: string;
  /** Scopes `/mcp` requires. Defaults to `SMRT_MCP_SCOPES`. */
  readonly scopes?: readonly string[];
}

/** The `mcp` runtime option. */
export interface SmrtRuntimeMcpOptions {
  /**
   * Make this app its own MCP issuer: hosted `/mcp` accepts only tokens this
   * in-process server issued (no JWKS fetch), re-checks the grant and its
   * user and tenant on every call, advertises this issuer in
   * protected-resource metadata, and maps `sub`/`tenant_id` to the principal
   * by default. An explicit `resolvePrincipal` still overrides the mapping,
   * never the liveness check. External IdPs remain the login method.
   */
  readonly authorizationServer?: SmrtRuntimeMcpAuthorizationServer;
}

/** The kind of account an MCP principal acts as. */
export type SmrtRuntimeMcpPrincipalKind = 'human' | 'agent';

/** The current account and tenant a hosted MCP identity maps to. */
export interface SmrtRuntimeMcpPrincipalMapping {
  readonly id: string;
  readonly tenantId: string;
  /**
   * `agent` when the user's profile is a `bot` profile (the framework's
   * agent marker, see `resolveAgentProfile`), otherwise `human`. The default
   * principal policy accepts `agent` only when `principalKinds` lists it.
   */
  readonly kind: SmrtRuntimeMcpPrincipalKind;
  /** The default resolver maps only direct memberships. */
  readonly tenantBinding: 'direct';
}

/** The resolved self-issuer binding (see `McpSelfIssuer` in smrt-app-mcp). */
export interface SmrtRuntimeMcpSelfIssuer {
  readonly issuer: string;
  readonly resource?: string;
  readonly scopes?: readonly string[];
  verifyAccessToken(
    token: string,
    audience: string,
  ): Promise<Readonly<Record<string, unknown>>>;
  validateGrant(claims: Readonly<Record<string, unknown>>): Promise<boolean>;
}

/** `T` with every nested array and object field readonly. */
export type SmrtRuntimeDeepReadonly<T> = T extends readonly (infer U)[]
  ? readonly SmrtRuntimeDeepReadonly<U>[]
  : T extends object
    ? { readonly [K in keyof T]: SmrtRuntimeDeepReadonly<T[K]> }
    : T;

/**
 * The frozen principal `runAsPrincipal` hands its callback: a deep, frozen
 * snapshot of the caller's principal taken before any await, with the
 * effective `tenantBinding` and effective (frozen) `scopes`.
 */
export type SmrtRuntimeBoundPrincipalSnapshot<P> = SmrtRuntimeDeepReadonly<
  Omit<P, 'scopes' | 'tenantBinding'>
> & {
  readonly scopes: readonly string[];
  readonly tenantBinding: TenantBindingMode;
};

export interface SmrtSvelteKitRuntime {
  /** `hooks.server.ts` `handle`. */
  readonly handle: Handle;
  /** `hooks.server.ts` `init`: the fail-closed startup gate. */
  readonly init: ServerInit;
  /** Session cookie attributes shared with owner setup. */
  readonly sessionCookie: SmrtRuntimeSessionCookie;
  /** Resolve an admitted browser cookie for a trusted listener, without dispatching a route. */
  getVerifiedSessionId(
    event: TenantSelectionEvent,
    getCookie: (name: string) => string | undefined,
  ): Promise<string | null>;
  /** Resolve the runtime profile (memoized; retried after failure). */
  resolvedRuntime(): Promise<ResolvedApplicationRuntime>;
  /** Await profile-specific startup (same promise as `init`). */
  ready(): Promise<void>;
  /** Canonical application ID. */
  applicationId(): string;
  /**
   * Private state root shared with the `smrt app` operator commands (writer
   * lease, operation lock, onboarding hand-off files). Resolves the path only;
   * it does not create it.
   */
  applicationStateRoot(): string;
  /** Secret-free configuration fingerprint. Requires a resolved runtime. */
  configurationFingerprint(): string;
  /**
   * Database for SMRT collections. Requires a resolved runtime. Inside a
   * request running in the RLS transaction (`database-rls` isolation, or
   * `session.postgresRls`) this is the transaction-bound request database;
   * otherwise the base configuration. Call it per request and never retain
   * the result (or collections built from it) beyond that request.
   */
  databaseConfig(): SmrtClassOptions['db'];
  /**
   * Collection options for a class: {@link databaseConfig} plus
   * `classOverrides`. A class whose override sets `db` keeps that database.
   * Same per-request rule as {@link databaseConfig}.
   */
  classOptions(className: string): SmrtClassOptions;
  /**
   * The registered collection for a class, built from {@link classOptions}
   * evaluated on this call: inside an RLS request it is bound to the request
   * transaction. Generated API routes resolve collections through it. Call it
   * per request and never retain the result beyond that request.
   */
  getCollection<T extends SmrtObject = SmrtObject>(
    className: string,
  ): Promise<SmrtCollection<T>>;
  /**
   * Run `fn` as a principal the route verified itself (for example a bearer
   * token mapped by an MCP route), replacing the cookie session's permission
   * context for that call. The principal's permissions are resolved live from
   * its membership in `tenantId` and, when `scopes` is given, capped to it;
   * under the RLS transaction rule of {@link databaseConfig} a fresh
   * transaction publishes that user, tenant and permission set, and
   * `databaseConfig()`/`classOptions()` return it inside `fn`. Rejects (before
   * `fn` runs) without a user id, a tenant, or a membership its
   * `tenantBinding` accepts: `direct` needs an active direct membership in
   * exactly that tenant; `direct-or-inherited` (default) also accepts
   * authority inherited from an active inheritable ancestor when no direct
   * row exists. A suspended or pending direct row is always authoritative.
   *
   * `principal` is read once, before any await: `fn` receives a frozen copy
   * of that snapshot (its effective `tenantBinding`, and `scopes` replaced by
   * the effective, frozen permission set: live permissions capped by the
   * given scopes), never the caller's object. Callers
   * that authorize in code (rather than through database policy, as under
   * `application` isolation) must authorize with these effective scopes so a
   * revoked permission takes effect even while a token still carries it.
   */
  runAsPrincipal<
    T,
    P extends SmrtRuntimeBoundPrincipal = SmrtRuntimeBoundPrincipal,
  >(
    principal: P,
    fn: (bound: SmrtRuntimeBoundPrincipalSnapshot<P>) => Promise<T>,
  ): Promise<T>;
  /**
   * Verify an owner-minted local MCP token (`smrt app token`). Resolves the
   * token's owner principal with its scopes capped to the owner's live
   * permissions, or `null` for anything else: a malformed, unknown, revoked
   * or expired token, an inactive owner or membership, or any non-`local`
   * profile. Pass the runtime as `createHostedMcpResourceAuth({ runtime })`
   * so `/mcp` accepts these tokens in the local profile.
   */
  verifyLocalMcpToken(token: string): Promise<LocalMcpTokenPrincipal | null>;
  /**
   * Default membership-backed hosted MCP principal mapping: the verified
   * issuer/subject must be linked (`oidc_identities`) to exactly one active
   * user with exactly one active direct tenant membership. Anything else
   * (unlinked, ambiguous, inactive, several tenants, the `local` profile)
   * resolves `null`, which denies the request. Token claims never select the
   * tenant. Applications with multi-tenant users pass their own
   * `resolvePrincipal`, which takes precedence.
   */
  resolveMcpPrincipal(
    identity: SmrtRuntimeMcpIdentity,
  ): Promise<SmrtRuntimeMcpPrincipalMapping | null>;
  /**
   * Set only when `mcp.authorizationServer` is configured: the in-process
   * issuer binding `createHostedMcpResourceAuth({ runtime })` consumes.
   */
  readonly mcpSelfIssuer?: SmrtRuntimeMcpSelfIssuer;
  /**
   * The application's open database handle, for services that take a
   * `DatabaseInterface` rather than collection options (for example
   * `createPreferenceStore({ db })`). Awaits startup. In an RLS request this
   * is the transaction-bound request database; otherwise the local or
   * deployed runtime's own handle. The runtime owns and closes it: never
   * close it, and never keep a request-scoped one beyond the request.
   */
  database(): Promise<DatabaseInterface>;
  /** Installation authority locally; explicit trusted server policy when hosted.
   * Always restores the session and respects its persisted permission ceiling.
   * Takes the session's row id (`locals.sessionId`), not the cookie value.
   */
  hasApplicationPermission(
    sessionId: string,
    permission: string,
  ): Promise<boolean>;
  /** The local runtime. Rejects outside the `local` profile. */
  localRuntime(): Promise<LocalApplicationRuntime>;
  /**
   * The secrets master key for `SecretService.create({ masterKeyProvider })`
   * (`@happyvertical/smrt-secrets`), as 64 hex characters, or `null` outside
   * the `local` profile, where the key comes from `SMRT_SECRET_MASTER_KEY`
   * and nothing is ever generated. On the local profile the first call
   * creates the key in the vault key store and later calls and restarts load
   * the same one; the user never sees it. It is for that one call only: never
   * log it, return it from a route, or keep it. `SecretService` asks only
   * when the environment variable is unset, so the variable wins.
   */
  secretMasterKey(): Promise<string | null>;
  /**
   * Server-only policy for smrt-users password handlers and service. Do not
   * spread, return from a route, or serialize it. Returns null when no policy
   * is configured. Deployed profiles use the operator-supplied policy only.
   */
  getPasswordPolicy(): Promise<PasswordPolicyOptions | null>;
  /**
   * Where the desktop wrapper sends the owner: `/setup?token=<one-time token>`
   * while the local owner is unclaimed, `/` otherwise (claimed, deployed, or no
   * invitation can be issued). The token is the invitation this process's
   * startup issued, or a freshly rotated one when that is gone (a restart, or
   * it expired); it is only ever returned here, so mount it solely behind
   * `createOwnerLinkHandler`, which answers it as a loopback-only redirect.
   * Never log or serialize the result. Single use stays enforced by
   * `claimOwner()`.
   */
  ownerSetupLocation(): Promise<string>;
  /**
   * Form-free desktop sign-in for `createOwnerLinkHandler({ autoClaim: true })`:
   * creates the local owner when none exists, issues a session for an
   * installation owner otherwise, and issues nothing when `currentUserId`
   * already is one. `LocalApplicationRuntime.signInOwner` says who that is when there
   * are several, and when it rejects (`owner_unavailable`). Resolves `null`
   * outside the `local` profile. The caller must already have proven the local
   * person: never mount this behind anything but the launch-secret owner link.
   * The returned `sessionToken` is for the cookie only; never log it.
   */
  signInLocalOwner(
    input: SignInLocalOwnerInput,
  ): Promise<LocalOwnerSignInResult | null>;
  /**
   * Vault writer state for the product shell: `action: 'restore-first'` while
   * the app is read-only. `configured: false` without a vault account.
   */
  vaultWriterStatus(): Promise<VaultWriterStatus>;
  /**
   * Admit one write by the vault write gate's own rule, or reject with
   * `VaultWriteRefusedError`. For data the gate does not see, such as an engine
   * in a worker thread. Resolves at once without a vault account.
   */
  admitVaultWrite(): Promise<void>;
  /**
   * The owner stopped using the vault while the app runs: stop following the
   * account, forget a refusal of the relay and keep counting writes as
   * unpublished. Does not wait for the relay. Resolves at once without vault
   * state.
   */
  leaveVaultAccount(): Promise<void>;
  /** The deployed runtime. Rejects in the `local` profile. */
  deployedRuntime(): Promise<DeployedApplicationRuntime>;
  /** Liveness body for the health route (awaits startup). */
  health(): Promise<RuntimeHealthBody>;
  /**
   * Read private runtime state and project it onto the public allowlist.
   * Call only after the route has authenticated and authorized its caller.
   */
  readDiagnostics(
    options: ApplicationRuntimeDiagnosticsOptions,
  ): Promise<RuntimeDiagnostics>;
}

/**
 * Adapt the application's `prepareDatabase` to a deployed profile: the same
 * hook, but never a first run and never a schema creator (smrt#4835).
 */
function deployedPrepareDatabase(
  profile: DeployedApplicationRuntimeProfile,
  prepareDatabase: NonNullable<SmrtSvelteKitRuntimeOptions['prepareDatabase']>,
): (db: DatabaseInterface) => Promise<void> {
  return (db) =>
    prepareDatabase(
      db,
      Object.freeze({
        db,
        profile,
        paths: null,
        firstRun: false,
        migrateSchemas: () =>
          Promise.reject(
            new Error(
              'The framework schema is created only by the local profile; run smrt db:migrate.',
            ),
          ),
      }),
    );
}

/** @internal Test and composition seams; not part of the public entry. */
export interface SmrtSvelteKitRuntimeSeams {
  readonly initializeLocal?: typeof initializeLocalApplicationRuntime;
  readonly initializeDeployed?: typeof initializeDeployedApplicationRuntime;
  readonly loadRuntime?: () => Promise<ResolvedApplicationRuntime>;
  /** Replace parts of guest admission (catalog probe, resolver, config). */
  readonly guest?: Partial<GuestAdmissionDeps>;
}

const DEFAULT_SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
/** The owner-setup page `ownerSetupLocation()` sends the one-time token to. */
const OWNER_SETUP_PATH = '/setup';

/**
 * Compose runtime startup, tenant selection, the signed session, and
 * authorized-tenant locals into a SvelteKit `{ handle, init }` pair.
 *
 * @example
 * ```ts
 * // src/hooks.server.ts
 * import { createSmrtSvelteKitRuntime } from '@happyvertical/smrt-app-runtime/sveltekit';
 *
 * export const runtime = createSmrtSvelteKitRuntime();
 * export const { handle, init } = runtime;
 * ```
 */
export function createSmrtSvelteKitRuntime(
  options: SmrtSvelteKitRuntimeOptions = {},
): SmrtSvelteKitRuntime {
  return composeSmrtSvelteKitRuntime(options, {});
}

/** @internal */
export function composeSmrtSvelteKitRuntime(
  options: SmrtSvelteKitRuntimeOptions,
  seams: SmrtSvelteKitRuntimeSeams,
): SmrtSvelteKitRuntime {
  const env = options.env ?? process.env;
  const sourceRoot = options.sourceRoot ?? process.cwd();
  const dataDirectory = options.dataDirectory ?? env.SMRT_DATA_DIR;
  const initializeLocal =
    seams.initializeLocal ?? initializeLocalApplicationRuntime;
  const initializeDeployed =
    seams.initializeDeployed ?? initializeDeployedApplicationRuntime;

  if (options.enableTenancy !== false && !isTenancyEnabled()) {
    enableTenancy();
  }

  let appId: string | undefined;
  const applicationId = (): string => {
    appId ??= options.appId
      ? validateApplicationId(options.appId)
      : resolveApplicationId({ sourceRoot, explicitId: env.SMRT_APP_ID });
    return appId;
  };

  let resolved: ResolvedApplicationRuntime | undefined;
  let resolvedPromise: Promise<ResolvedApplicationRuntime> | undefined;
  const resolvedRuntime = (): Promise<ResolvedApplicationRuntime> => {
    resolvedPromise ??= (async () => {
      const value =
        typeof options.runtime === 'function'
          ? await options.runtime()
          : (options.runtime ??
            (await (seams.loadRuntime ?? loadConfiguredRuntime)()));
      resolved = value;
      return value;
    })().catch((error: unknown) => {
      resolvedPromise = undefined;
      throw error;
    });
    return resolvedPromise;
  };

  const requireResolved = (): ResolvedApplicationRuntime => {
    if (!resolved) {
      throw new Error(
        'The SMRT application runtime is not resolved yet; await init() first.',
      );
    }
    return resolved;
  };

  /** Base (connection-level) database config; never request-scoped. */
  const baseDatabaseConfig = (): SmrtClassOptions['db'] => {
    const runtime = requireResolved();
    if (runtime.profile === 'local') {
      const paths = resolveLocalRuntimePaths({
        appId: applicationId(),
        dataDirectory,
        sourceRoot,
        env,
      });
      return {
        type: 'sqlite',
        url: paths.database,
        secureFile: {
          driver: 'node:sqlite',
          custody: 'trusted-parent',
          root: paths.root,
          ...platformSecureFileCustody(paths),
        },
      };
    }
    const databaseUrl = env.DATABASE_URL;
    if (!databaseUrl) {
      throw new Error(`${runtime.profile} requires DATABASE_URL.`);
    }
    return { type: 'postgres', url: databaseUrl };
  };

  /** Base collection options; used for anything that outlives a request. */
  const baseClassOptions = (className: string): SmrtClassOptions => {
    const defaults: SmrtClassOptions = { db: baseDatabaseConfig() };
    const override = options.classOverrides?.[className];
    return override ? { ...defaults, ...override } : defaults;
  };

  /**
   * Inside a request running in the RLS transaction, the transaction-bound
   * request database (it carries the `smrt.*` session variables); otherwise
   * undefined. Never cache the returned handle beyond the request.
   */
  const rlsRequestDatabase = (): SmrtClassOptions['db'] | undefined => {
    const context = getCurrentSessionPermissionContext();
    if (context?.postgresRls !== true) return undefined;
    return (getRequestScopedDatabase() ?? undefined) as
      | SmrtClassOptions['db']
      | undefined;
  };

  const databaseConfig = (): SmrtClassOptions['db'] =>
    rlsRequestDatabase() ?? baseDatabaseConfig();

  const classOptions = (className: string): SmrtClassOptions => {
    const base = baseClassOptions(className);
    if (options.classOverrides?.[className]?.db !== undefined) return base;
    const requestDb = rlsRequestDatabase();
    return requestDb ? { ...base, db: requestDb } : base;
  };

  const getCollection = <T extends SmrtObject = SmrtObject>(
    className: string,
  ): Promise<SmrtCollection<T>> =>
    ObjectRegistry.getCollection<T>(className, classOptions(className));

  const database = async (): Promise<DatabaseInterface> => {
    const requestDb = rlsRequestDatabase();
    if (requestDb) return requestDb as unknown as DatabaseInterface;
    const runtime = await resolvedRuntime();
    return runtime.profile === 'local'
      ? (await localRuntime()).db
      : (await deployedRuntime()).db;
  };

  const writerLease =
    options.acquireWriterLease === false
      ? undefined
      : (options.acquireWriterLease ??
        ((context: WriterLeaseContext) => defaultWriterLease(context, env)));

  let localPromise: Promise<LocalApplicationRuntime> | undefined;
  // The plaintext of the invitation this process issued; memory only.
  let startupInvitation: LocalOwnerBootstrapInvitation | undefined;
  let localLease: WriterLease | undefined;
  let vaultWriter: VaultWriter | undefined;
  /**
   * Gate writes of a vault-following location (#4810). Installed after local
   * startup, so schema and seed writes never count as the person's writes.
   * Without a connection and without vault state nothing is registered.
   */
  const gateVaultWrites = async (appId: string): Promise<void> => {
    let connection: VaultWriterConnection | null | undefined;
    try {
      connection =
        typeof options.vaultWriter === 'function'
          ? await options.vaultWriter()
          : options.vaultWriter;
    } catch {
      // No signer or relay client: the recorded state decides.
      connection = undefined;
    }
    const location = { appId, dataDirectory, sourceRoot };
    if (connection) {
      const stateRoot = prepareApplicationStateRoot(location);
      await vaultWriter?.stop();
      vaultWriter = createVaultWriter({ ...connection, stateRoot });
      installVaultWriteGate({ stateRoot, writer: vaultWriter });
      // Not awaited: reads never wait for the relay; writes do, in the gate.
      void vaultWriter.start();
      return;
    }
    const stateRoot = resolveApplicationStateRoot(location);
    if (connection === null) {
      try {
        leaveAccountOf({ stateRoot });
        return;
      } catch {
        // The state root cannot be written now: the next start tries again.
      }
    }
    if (followsVaultAccount(stateRoot)) installVaultWriteGate({ stateRoot });
  };
  const localRuntime = async (): Promise<LocalApplicationRuntime> => {
    const runtime = await resolvedRuntime();
    if (runtime.profile !== 'local') {
      throw new Error(
        'Owner bootstrap is available only in the local profile.',
      );
    }
    if (localPromise) return localPromise;
    const bindHost =
      options.bindHost ||
      env.HOST ||
      (env.NODE_ENV === 'development' ? '127.0.0.1' : null);
    if (!bindHost) {
      throw new Error(
        'Local production startup requires an explicit loopback HOST; use pnpm app:start.',
      );
    }
    const id = applicationId();
    localLease ??= writerLease?.({
      appId: id,
      dataDirectory,
      sourceRoot,
    });
    localPromise = initializeLocal({
      appId: id,
      dataDirectory,
      sourceRoot,
      env,
      bindHost,
      providers: {
        database: runtime.providers.database,
        authentication: runtime.providers.authentication,
        tenancy: runtime.providers.tenancy,
        assets: runtime.providers.assets,
        secrets: runtime.providers.secrets,
        jobs: runtime.providers.jobs,
        network: runtime.providers.network,
      },
      backgroundJobs:
        options.backgroundJobs ?? env.SMRT_BACKGROUND_JOBS === 'true',
      paidCapabilities: options.paidCapabilities,
      bootstrapTtlSeconds: options.bootstrapTtlSeconds,
      sessionTtlSeconds: options.sessionTtlSeconds,
      ownerTenant: options.ownerTenant,
      passwordPolicy: options.passwordPolicy,
      localPasswordPolicy: options.localPasswordPolicy,
      vaultKeyStore: options.vaultKeyStore,
      createSchema: options.createSchema ?? true,
      prepareDatabase: options.prepareDatabase,
      confirmRemovedPackages: options.confirmRemovedPackages,
      now: options.now,
    })
      .then(async ({ runtime: initialized, bootstrap }) => {
        await gateVaultWrites(id);
        if (bootstrap) {
          startupInvitation = bootstrap;
          try {
            options.onBootstrapInvitation?.(bootstrap, { bindHost });
          } catch {
            // Presentation is best effort; the invitation stays claimable.
          }
        }
        // The desktop plugin launcher finds this instance through it.
        publishLocalOrigin(env, () =>
          prepareApplicationStateRoot({
            appId: id,
            dataDirectory,
            sourceRoot,
          }),
        );
        return initialized;
      })
      .catch((error: unknown) => {
        localLease?.release();
        localLease = undefined;
        localPromise = undefined;
        throw error;
      });
    return localPromise;
  };

  const secretMasterKey = async (): Promise<string | null> => {
    if ((await resolvedRuntime()).profile !== 'local') return null;
    const local = await localRuntime();
    return local.secretMasterKey ? local.secretMasterKey() : null;
  };

  const getPasswordPolicy = async (): Promise<PasswordPolicyOptions | null> => {
    if ((await resolvedRuntime()).profile !== 'local') {
      return options.passwordPolicy ?? null;
    }
    const local = await localRuntime();
    return local.getPasswordPolicy?.() ?? null;
  };

  const ownerSetupLocation = async (): Promise<string> => {
    const resolved = await resolvedRuntime();
    if (resolved.profile !== 'local') return '/';
    try {
      const local = await localRuntime();
      const status = (await local.diagnostics()).bootstrap.status;
      if (status === 'claimed') {
        startupInvitation = undefined;
        return '/';
      }
      let invitation = startupInvitation;
      if (!invitation || status !== 'available') {
        invitation = await local.rotateBootstrapInvitation();
        startupInvitation = invitation;
      }
      return `${OWNER_SETUP_PATH}?token=${encodeURIComponent(invitation.token)}`;
    } catch {
      // Claimed in the meantime or not issuable: the home page is the answer.
      return '/';
    }
  };

  const signInLocalOwner = async (
    input: SignInLocalOwnerInput,
  ): Promise<LocalOwnerSignInResult | null> => {
    if ((await resolvedRuntime()).profile !== 'local') return null;
    const local = await localRuntime();
    if (!local.signInOwner) {
      throw new Error('owner_sign_in_unavailable');
    }
    const result = await local.signInOwner(input);
    if (result.outcome === 'claimed') {
      // The owner now exists: the in-memory invitation and the `smrt app`
      // hand-off files are spent, exactly as after a form claim.
      startupInvitation = undefined;
      try {
        removeOnboardingHandoff(
          resolveApplicationStateRoot({
            appId: applicationId(),
            dataDirectory,
            sourceRoot,
          }),
        );
      } catch {
        // Best effort: the spent token already fails closed.
      }
    }
    return result;
  };

  const vaultWriterStatus = async (): Promise<VaultWriterStatus> => {
    const unconfigured: VaultWriterStatus = {
      configured: false,
      state: 'idle',
      writable: true,
      action: null,
    };
    if ((await resolvedRuntime()).profile !== 'local') return unconfigured;
    await localRuntime();
    if (vaultWriter) return vaultWriter.status();
    return recordedVaultWriterStatus(
      resolveApplicationStateRoot({
        appId: applicationId(),
        dataDirectory,
        sourceRoot,
      }),
    );
  };

  const admitVaultWrite = async (): Promise<void> => {
    if ((await resolvedRuntime()).profile !== 'local') return;
    await localRuntime();
    await admitWriteTo({
      stateRoot: resolveApplicationStateRoot({
        appId: applicationId(),
        dataDirectory,
        sourceRoot,
      }),
      writer: vaultWriter,
    });
  };

  const leaveVaultAccount = async (): Promise<void> => {
    if ((await resolvedRuntime()).profile !== 'local') return;
    await localRuntime();
    const writer = vaultWriter;
    vaultWriter = undefined;
    leaveAccountOf({
      stateRoot: resolveApplicationStateRoot({
        appId: applicationId(),
        dataDirectory,
        sourceRoot,
      }),
      writer,
    });
  };

  let deployedPromise: Promise<DeployedApplicationRuntime> | undefined;
  const deployedRuntime = async (): Promise<DeployedApplicationRuntime> => {
    const runtime = await resolvedRuntime();
    if (runtime.profile === 'local') {
      throw new Error('deployed_runtime_unavailable');
    }
    const profile = runtime.profile as DeployedApplicationRuntimeProfile;
    const databaseUrl = env.DATABASE_URL;
    if (!databaseUrl) {
      throw new Error(`${profile} requires DATABASE_URL.`);
    }
    const authenticationProvider = runtime.providers.authentication.provider;
    if (authenticationProvider === 'owner-bootstrap') {
      throw new Error('Deployed profiles require public authentication.');
    }
    const readiness: ProviderReadinessFactory =
      options.providerReadiness ??
      ((component, context) =>
        createProviderReadinessProbe(component, context, {
          environment: env,
          sourceRoot,
        }));
    deployedPromise ??= initializeDeployed({
      profile,
      providers: {
        database: runtime.providers.database,
        authentication: runtime.providers.authentication,
        tenancy: runtime.providers.tenancy,
        assets: runtime.providers.assets,
        secrets: runtime.providers.secrets,
        jobs: runtime.providers.jobs,
        network: runtime.providers.network,
      },
      database: {
        engine: 'postgres',
        connect: () => getDatabase({ type: 'postgres', url: databaseUrl }),
        close: async (db) => {
          await db.close?.();
        },
      },
      authentication: {
        provider: authenticationProvider as PublicAuthenticationProvider,
        readiness: readiness('authentication', {
          profile,
          provider: authenticationProvider,
        }),
      },
      assets: {
        provider: runtime.providers.assets.provider,
        readiness: readiness('assets', {
          profile,
          provider: runtime.providers.assets.provider,
        }),
      },
      secrets: {
        provider: runtime.providers.secrets.provider,
        readiness: readiness('secrets', {
          profile,
          provider: runtime.providers.secrets.provider,
        }),
      },
      prepareDatabase: options.prepareDatabase
        ? deployedPrepareDatabase(profile, options.prepareDatabase)
        : undefined,
    });
    return deployedPromise;
  };

  const ready = async (): Promise<void> => {
    const runtime = await resolvedRuntime();
    const { db } =
      runtime.profile === 'local'
        ? await localRuntime()
        : await deployedRuntime();
    // Rule 7 (#4929): this build serves only a database migrated for it. The
    // build's schema comes from its bundled registration; the check runs once
    // per database and refuses in production, naming smrt db:migrate.
    await assertDatabaseMigratedForBuild(db);
  };

  const configurationFingerprint = (): string =>
    runtimeConfigurationFingerprint(requireResolved(), env);

  const health = async (): Promise<RuntimeHealthBody> => {
    await ready();
    const runtime = requireResolved();
    const publicHealth = {
      schemaVersion: 1 as const,
      status: 'ready' as const,
      profile: runtime.profile,
    };
    return runtime.profile === 'local'
      ? {
          ...publicHealth,
          application: applicationId(),
          instance: env.SMRT_PROCESS_INSTANCE || null,
          configuration: configurationFingerprint(),
        }
      : publicHealth;
  };

  const readDiagnostics = async (
    diagnosticsOptions: ApplicationRuntimeDiagnosticsOptions,
  ): Promise<RuntimeDiagnostics> => {
    await ready();
    const runtime = requireResolved();
    const schema = {
      status: diagnosticsOptions.schemaStatus ?? 'unknown',
      migrations: diagnosticsOptions.migrationStatus ?? 'unknown',
    } as const;

    if (runtime.profile === 'local') {
      const local = await localRuntime();
      const diagnostics = await local.diagnostics();
      return projectRuntimeDiagnostics({
        profile: 'local',
        health: 'healthy',
        schema,
        capabilities: {
          'asset-storage': 'available',
          authentication: 'available',
          'background-jobs': diagnostics.jobs.backgroundEnabled
            ? 'available'
            : 'disabled',
          database: 'available',
          'paid-capabilities': diagnostics.paidCapabilitiesEnabled
            ? 'available'
            : 'disabled',
          'secret-storage': 'available',
        },
        toolNames: diagnosticsOptions.toolNames,
        worker: {
          topology: diagnostics.jobs.topology,
          required: diagnostics.jobs.backgroundEnabled,
          heartbeatAt: diagnosticsOptions.workerHeartbeatAt,
        },
        recentErrors: diagnosticsOptions.recentErrors,
        observedAt: diagnosticsOptions.observedAt,
      });
    }

    const deployed = await deployedPromise;
    if (!deployed) throw new Error('deployed_runtime_unavailable');
    const readiness = await deployed.readiness();
    const componentStatus = (
      component: keyof typeof readiness.components,
    ): 'available' | 'unavailable' =>
      readiness.components[component].status === 'ready'
        ? 'available'
        : 'unavailable';
    const input: RuntimeDiagnosticsProjectionInput = {
      profile: runtime.profile,
      health:
        deployed.health().status === 'healthy'
          ? readiness.status === 'ready'
            ? 'healthy'
            : 'degraded'
          : 'stopped',
      schema,
      capabilities: {
        'asset-storage': componentStatus('assets'),
        authentication: componentStatus('authentication'),
        'background-jobs': 'available',
        database: componentStatus('database'),
        'paid-capabilities': 'unknown',
        'secret-storage': componentStatus('secrets'),
      },
      toolNames: diagnosticsOptions.toolNames,
      worker: {
        topology: deployed.resolvedRuntime.providers.jobs.topology,
        required: true,
        heartbeatAt: diagnosticsOptions.workerHeartbeatAt,
      },
      recentErrors: diagnosticsOptions.recentErrors,
      observedAt: diagnosticsOptions.observedAt,
    };
    return projectRuntimeDiagnostics(input);
  };

  const selectTenant: TenantSelector =
    options.selectTenant ??
    createSubdomainTenantSelector({
      baseDomain: options.tenantBaseDomain ?? env.TENANT_BASE_DOMAIN,
      classOptions: () => baseClassOptions('Tenant'),
    });
  const requestTenant = async (event: TenantSelectionEvent) =>
    normalizeTenantSelection(await selectTenant(event));

  const readinessHandle: Handle = async ({ event, resolve }) => {
    await ready();
    return resolve(event);
  };

  const tenantSelectionHandle: Handle = async ({ event, resolve }) => {
    const locals = runtimeLocals(event.locals);
    const selection = await requestTenant(event);
    locals.selectedTenantId = selection.tenantId;
    locals.selectedTenantSlug = selection.tenantSlug;
    return resolve(event);
  };

  const sessionCookieName = () =>
    options.session?.cookieName ??
    `smrt_${createHash('sha256')
      .update(
        JSON.stringify([
          applicationId(),
          applicationPathIdentity(
            resolveApplicationStateRoot({
              appId: applicationId(),
              dataDirectory,
              sourceRoot,
            }),
          ),
        ]),
      )
      .digest('hex')
      .slice(0, 24)}_sid`;
  const sessionSkipPaths = options.session?.skipPaths ?? [];
  const skipsSession = (url: URL) =>
    sessionSkipPaths.some((path) => url.pathname.startsWith(path));
  const requestSessionCookie = (
    getCookie: (name: string) => string | undefined,
  ) => {
    const scopedSession = getCookie(sessionCookieName());
    // Never replace an existing scoped cookie with a different app's legacy sid.
    const legacySession =
      !scopedSession && !options.session?.cookieName
        ? getCookie('sid')
        : undefined;
    return { cookieToken: scopedSession ?? legacySession, legacySession };
  };
  const sessionServiceOptions = (): SessionServiceOptions => ({
    ...baseClassOptions('Session'),
    ...options.session,
    defaultTTL: options.session?.ttl ?? DEFAULT_SESSION_TTL_SECONDS,
    autoExtend: options.session?.autoExtend ?? false,
  });
  /** `database-rls` isolation always runs the request RLS transaction. */
  const postgresRls = (): boolean | undefined =>
    requireResolved().providers.tenancy.isolation === 'database-rls'
      ? true
      : options.session?.postgresRls;
  /**
   * Guest admission (#5196). Guests need the request RLS transaction on a
   * deployed PostgreSQL connection; `postgresRls()` alone is not enough (the
   * local SQLite profile can say true and still has no row-level security).
   */
  const guestAdmitter = createGuestAdmitter({
    rawConfig: () =>
      getPackageConfig<{ permissions?: { guest?: unknown } }>('users', {})
        .permissions?.guest,
    postgresRls: () =>
      postgresRls() === true && requireResolved().profile !== 'local',
    defaultSelector: options.selectTenant === undefined,
    baseDomain: () => options.tenantBaseDomain ?? env.TENANT_BASE_DOMAIN,
    baseClassOptions: () => baseClassOptions('Permission'),
    // The same connection config the request transaction opens (`Session`
    // class options), so the role gate checks the role requests run as.
    baseDatabase: async () =>
      (await getDatabase(
        baseClassOptions('Session').db as never,
      )) as unknown as DatabaseInterface,
    ...seams.guest,
  });
  let permissionResolverPromise: Promise<PermissionResolver> | undefined;
  const permissionResolver = (): Promise<PermissionResolver> => {
    permissionResolverPromise ??= PermissionResolver.create(
      baseClassOptions('Permission'),
    ).catch((error: unknown) => {
      permissionResolverPromise = undefined;
      throw error;
    });
    return permissionResolverPromise;
  };

  const runAsPrincipal = async <
    T,
    P extends SmrtRuntimeBoundPrincipal = SmrtRuntimeBoundPrincipal,
  >(
    principal: P,
    fn: (bound: SmrtRuntimeBoundPrincipalSnapshot<P>) => Promise<T>,
  ): Promise<T> => {
    // One complete snapshot before the first await: authorization, the
    // permission/RLS context and the principal handed to `fn` all come from
    // it, and the caller's object is never read again (a caller mutating it
    // mid-flight cannot change the bound identity, tenant, binding or scopes).
    if (!principal || typeof principal !== 'object') {
      throw new Error('A bound principal is required.');
    }
    const snapshot = snapshotBoundPrincipal(principal) as P;
    // The snapshot has a null prototype: every read below is own data.
    const tokenDerived = isLocalMcpTokenPrincipal(snapshot);
    const userId = ownValue(snapshot, 'id') as P['id'];
    const tenantId = ownValue(snapshot, 'tenantId') as P['tenantId'];
    const snapshotScopes = ownValue(snapshot, 'scopes') as
      | readonly string[]
      | undefined;
    const requestedTenantBinding = ownValue(snapshot, 'tenantBinding') as
      | TenantBindingMode
      | undefined;
    const requestedScopes =
      snapshotScopes === undefined
        ? undefined
        : Object.freeze([...snapshotScopes]);
    if (
      requestedScopes !== undefined &&
      !requestedScopes.every((scope) => typeof scope === 'string')
    ) {
      throw new Error('A bound principal has malformed scopes.');
    }
    if (typeof userId !== 'string' || userId.length === 0) {
      throw new Error('A bound principal requires a user id.');
    }
    if (typeof tenantId !== 'string' || tenantId.length === 0) {
      throw new Error('A bound principal requires a tenant.');
    }
    // Resolution reads the base connection, before any RLS transaction opens.
    // A token-derived principal is direct-only. A copy that tries to widen
    // its binding is refused rather than silently narrowed.
    if (
      tokenDerived &&
      requestedTenantBinding !== undefined &&
      requestedTenantBinding !== 'direct'
    ) {
      throw new Error(
        'A local MCP token principal binds only through its direct membership.',
      );
    }
    const binding: TenantBindingMode = tokenDerived
      ? 'direct'
      : (requestedTenantBinding ?? 'direct-or-inherited');
    if (binding !== 'direct' && binding !== 'direct-or-inherited') {
      throw new Error('Unknown tenant binding mode for a bound principal.');
    }
    const resolved = await resolveBoundMembershipPermissions({
      memberships: await MembershipCollection.create(
        baseClassOptions('Membership'),
      ),
      resolver: await permissionResolver(),
      userId,
      tenantId,
      binding,
    });
    if (!resolved) {
      throw new Error(
        binding === 'direct'
          ? 'The bound principal has no active direct membership in its tenant.'
          : 'The bound principal has no authorized membership in its tenant.',
      );
    }
    const cap = requestedScopes ? new Set(requestedScopes) : undefined;
    const permissions = [...resolved.permissions].filter(
      (permission) => !cap || cap.has(permission),
    );
    return withPrincipalPermissionContext(
      {
        ...baseClassOptions('Session'),
        userId,
        tenantId,
        permissions,
        enterTenantContext: true,
        postgresRls: postgresRls(),
      },
      () =>
        fn(
          // Null prototype like the snapshot: a field the principal lacks
          // (say `allowCrossTenant`) never resolves to an inherited value.
          Object.freeze(
            Object.assign(Object.create(null), snapshot, {
              id: userId,
              tenantId,
              tenantBinding: binding,
              scopes: Object.freeze([...permissions]),
            }),
          ) as SmrtRuntimeBoundPrincipalSnapshot<P>,
        ),
    );
  };

  const verifyLocalMcpToken = async (
    token: string,
  ): Promise<LocalMcpTokenPrincipal | null> => {
    if ((await resolvedRuntime()).profile !== 'local') return null;
    const local = await localRuntime();
    // A runtime without a token store has no tokens: fail closed.
    return (await local.mcpTokens?.verify(token)) ?? null;
  };

  const selfServer = options.mcp?.authorizationServer;
  const selfIssuerId = selfServer?.server.discovery().issuer;

  /**
   * Live state behind an app-issued token, or `null` (fail closed): the grant
   * is not revoked and matches the token, its session and tenant are live,
   * the user is active, and holds an active direct membership in the grant's
   * tenant. Every id comes from the grant row, never from a request argument.
   */
  const liveSelfGrant = async (
    claims: Readonly<Record<string, unknown>> | undefined,
  ): Promise<{
    userId: string;
    tenantId: string;
    kind: SmrtRuntimeMcpPrincipalKind | null;
  } | null> => {
    if (!selfServer || !claims || typeof claims !== 'object') return null;
    try {
      if ((await resolvedRuntime()).profile === 'local') return null;
      const context = await selfServer.authorization.validateAccessTokenClaims({
        ...claims,
      });
      const userId = context?.user.id;
      const tenantId = context?.tenantId;
      if (
        typeof userId !== 'string' ||
        userId.length === 0 ||
        typeof tenantId !== 'string' ||
        tenantId.length === 0 ||
        claims.sub !== userId ||
        claims.tenant_id !== tenantId
      ) {
        return null;
      }
      return await withSystemContext(async () => {
        const user = await (
          await UserCollection.create(baseClassOptions('User'))
        ).get(userId);
        if (!user || user.status !== UserStatus.ACTIVE) return null;
        const memberships = await MembershipCollection.create(
          baseClassOptions('Membership'),
        );
        const active = (await memberships.findActiveByUser(userId)).some(
          (membership) => membership.tenantId === tenantId,
        );
        if (!active) return null;
        return { userId, tenantId, kind: (await profileFactsOf(user)).kind };
      });
    } catch {
      return null;
    }
  };

  const mcpSelfIssuer: SmrtRuntimeMcpSelfIssuer | undefined = selfServer
    ? Object.freeze({
        issuer: selfIssuerId as string,
        ...(selfServer.resource ? { resource: selfServer.resource } : {}),
        ...(selfServer.scopes ? { scopes: selfServer.scopes } : {}),
        verifyAccessToken: (token: string, audience: string) =>
          selfServer.server.verifyAccessToken(token, audience),
        validateGrant: async (claims: Readonly<Record<string, unknown>>) =>
          (await liveSelfGrant(claims)) !== null,
      })
    : undefined;

  const resolveMcpPrincipal = async (
    identity: SmrtRuntimeMcpIdentity,
  ): Promise<SmrtRuntimeMcpPrincipalMapping | null> => {
    if ((await resolvedRuntime()).profile === 'local') return null;
    if (!identity || typeof identity !== 'object') return null;
    const issuer = ownValue(identity, 'issuer');
    const subject = ownValue(identity, 'subject');
    if (
      typeof issuer !== 'string' ||
      issuer.length === 0 ||
      typeof subject !== 'string' ||
      subject.length === 0
    ) {
      return null;
    }
    // A token this app issued itself: `sub` is the user, `tenant_id` the
    // grant's tenant; both are re-derived from the live grant, so claims
    // alone never select a tenant. Every other issuer takes the OIDC path.
    if (selfIssuerId !== undefined && issuer === selfIssuerId) {
      const live = await liveSelfGrant(ownValue(identity, 'claims') as never);
      if (!live || live.userId !== subject) return null;
      // Unclassifiable (profile or type unresolved): deny rather than
      // default to a kind the policy might accept.
      if (!live.kind) return null;
      return Object.freeze({
        id: live.userId,
        tenantId: live.tenantId,
        kind: live.kind,
        tenantBinding: 'direct' as const,
      });
    }
    // Every read is keyed by the verified issuer/subject and the ids derived
    // from it, and only ids leave this block (the PermissionResolver rule).
    return withSystemContext(async () => {
      const identities = await OidcIdentityCollection.create(
        baseClassOptions('OidcIdentity'),
      );
      let linked: Awaited<ReturnType<typeof identities.findBySubject>>;
      try {
        linked = await identities.findBySubject(issuer, subject);
      } catch {
        return null; // Ambiguous identity: deny.
      }
      if (!linked?.profileId) return null;
      const users = await UserCollection.create(baseClassOptions('User'));
      const owners = await users.list({
        where: { profileId: linked.profileId },
        limit: 2,
      });
      const user = owners.length === 1 ? owners[0] : undefined;
      if (
        typeof user?.id !== 'string' ||
        user.id.length === 0 ||
        user.status !== UserStatus.ACTIVE ||
        // A non-login service principal (#5245) never resolves as an
        // external identity's principal, even if an identity is linked to it.
        !user.canHoldSession()
      ) {
        return null;
      }
      const memberships = await MembershipCollection.create(
        baseClassOptions('Membership'),
      );
      const tenants = new Set(
        (await memberships.findActiveByUser(user.id))
          .map((membership) => membership.tenantId)
          .filter(
            (tenantId): tenantId is string =>
              typeof tenantId === 'string' && tenantId.length > 0,
          ),
      );
      if (tenants.size !== 1) return null;
      const [tenantId] = tenants;
      const { kind } = await profileFactsOf(user);
      if (!kind) return null;
      return Object.freeze({
        id: user.id,
        tenantId,
        kind,
        tenantBinding: 'direct' as const,
      });
    });
  };

  let sessionServicePromise: Promise<SessionService> | undefined;
  const sessionService = (): Promise<SessionService> => {
    sessionServicePromise ??= (async () => {
      const service = new TenantAuthorizingSessionService(
        sessionServiceOptions(),
        requireResolved().providers.tenancy.context === 'required',
      );
      await service.initialize();
      return service;
    })().catch((error: unknown) => {
      sessionServicePromise = undefined;
      throw error;
    });
    return sessionServicePromise;
  };

  const admitSessionCookie = async (
    service: SessionService,
    cookieToken: string | undefined,
    policy = options.session?.refuseCookieSessions,
  ) =>
    cookieToken &&
    (await shouldRefuseSessionCookie(service, cookieToken, policy))
      ? undefined
      : cookieToken;

  // The listener consumes browser cookies exclusively, even when the app
  // accepts a bearer-only session through its own authenticated paths.
  const configuredCookiePolicy = options.session?.refuseCookieSessions;
  const listenerCookiePolicy =
    typeof configuredCookiePolicy === 'function'
      ? (session: Parameters<typeof isBearerOnlySession>[0]) =>
          isBearerOnlySession(session) || configuredCookiePolicy(session)
      : true;

  const requestSessionOptions = (service: SessionService, token?: string) => ({
    ...sessionServiceOptions(),
    enterTenantContext: true,
    postgresRls: postgresRls(),
    sessionToken: token ?? null,
    sessionService: service,
  });

  const getVerifiedSessionId: SmrtSvelteKitRuntime['getVerifiedSessionId'] =
    async (event, getCookie) => {
      try {
        await ready();
        if (skipsSession(event.url)) return null;
        const { cookieToken } = requestSessionCookie(getCookie);
        if (!cookieToken) return null;
        const selected = await requestTenant(event);
        const service = await sessionService();
        const token = await admitSessionCookie(
          service,
          cookieToken,
          listenerCookiePolicy,
        );
        if (!token) return null;
        return await withSessionPermissionContext(
          requestSessionOptions(service, token),
          async ({ sessionId, tenantId }) => {
            // A named (possibly inactive or unknown) host must match. A neutral
            // host can use the caller's own tenant from the authenticated row.
            if (!sessionId) return null;
            if (
              (selected.tenantSlug || selected.tenantId) &&
              (!selected.tenantId || selected.tenantId !== tenantId)
            )
              return null;
            if (tenantId) {
              const tenant = await withSystemContext(async () => {
                const tenants = await TenantCollection.create(
                  classOptions('Tenant'),
                );
                return tenants.get({ id: tenantId });
              });
              if (!tenant?.isActive()) return null;
            }
            return sessionId;
          },
        );
      } catch {
        return null;
      }
    };

  /**
   * The linked profile's display name (layout greeting; display only) and the
   * user's principal kind. Never throws; the kind is `null` (fail closed)
   * when the profile or its type cannot be resolved.
   */
  const profileFactsOf = async (
    user: { profileId?: string } | null,
  ): Promise<{
    name: string | null;
    kind: SmrtRuntimeMcpPrincipalKind | null;
  }> => {
    if (!user?.profileId) return { name: null, kind: null };
    const profileId = user.profileId;
    // Keyed by the authenticated user's own profile id, and only a display
    // name and a kind leave. A session in an inherited (child) tenant must
    // still classify a user whose profile belongs to an ancestor, which a
    // tenant-scoped read cannot see.
    return withSystemContext(async () => {
      let profile: Awaited<ReturnType<ProfileCollection['get']>>;
      try {
        const profiles = await ProfileCollection.create(
          baseClassOptions('Profile'),
        );
        profile = await profiles.get(profileId);
      } catch {
        return { name: null, kind: null };
      }
      if (!profile) return { name: null, kind: null };
      const rawName = (profile as { name?: unknown }).name;
      const name =
        typeof rawName === 'string' && rawName.trim() ? rawName.trim() : null;
      // A type that cannot be read must not drop the display name; the kind
      // alone fails closed.
      try {
        const slug = await profile.getTypeSlug();
        const kind = slug
          ? slug === AGENT_PROFILE_TYPE_SLUG
            ? 'agent'
            : 'human'
          : null;
        return { name, kind };
      } catch {
        return { name, kind: null };
      }
    });
  };

  /**
   * Step 2. Downstream code runs at most once: a downstream throw (or a
   * failure after `resolve` was entered, such as an RLS commit) propagates
   * unchanged and `resolve` is never re-entered. A session-layer failure
   * before `resolve` fails closed with 500 and no authenticated locals, for
   * both RLS and non-RLS isolation.
   */
  const sessionStep: Handle = async ({ event, resolve }) => {
    const locals = runtimeLocals(event.locals);
    clearSessionLocals(locals);
    const rls = postgresRls();
    // A skipped path skips session loading only. Under RLS it still runs in
    // the request transaction, as an anonymous principal.
    const skipped = skipsSession(event.url);
    if (skipped && !rls) return resolve(event);
    const { cookieToken, legacySession } = skipped
      ? {}
      : requestSessionCookie((name) => event.cookies.get(name));
    if (!cookieToken && !rls) return resolve(event);

    let resolveEntered = false;
    let downstream: { error: unknown } | undefined;
    try {
      const service = await sessionService();
      const sessionToken = await admitSessionCookie(service, cookieToken);
      // Guests (#5196) apply only when there is NO valid session. A session
      // the tenant check rejected belongs to a signed-in caller and keeps
      // today's behaviour (no guest fallback); a skipped path never loads a
      // session, so it cannot be known to be signed out.
      let guest: GuestAdmission | null = null;
      if (!skipped && guestAdmitter.mayAdmit(locals.selectedTenantId)) {
        const state = sessionToken
          ? await (service as TenantAuthorizingSessionService).classify(
              sessionToken,
            )
          : 'none';
        if (state === 'none') {
          guest = await guestAdmitter.admit(locals.selectedTenantId);
        }
      }
      if (guest) {
        const admitted = guest;
        return await withPrincipalPermissionContext(
          {
            ...baseClassOptions('Session'),
            callerKind: 'guest',
            userId: null,
            tenantId: admitted.tenantId,
            permissions: admitted.permissions,
            enterTenantContext: true,
            postgresRls: rls,
          },
          async (context) => {
            // The door carries a guest only inside the RLS transaction; if
            // it did not enter one, the request stays anonymous.
            if (
              context.callerKind === 'guest' &&
              context.postgresRls === true &&
              context.tenantId === admitted.tenantId
            ) {
              locals.permissions = context.permissions;
              locals.tenantId = context.tenantId;
              locals.guestPrincipal = createGuestRequestPrincipal({
                tenantId: admitted.tenantId,
                permissions: context.permissions,
                runtime: admitted.runtime,
                slugModels: admitted.slugModels,
              });
            }
            resolveEntered = true;
            try {
              return await resolve(event);
            } catch (error) {
              downstream = { error };
              throw error;
            }
          },
        );
      }
      return await withSessionPermissionContext(
        requestSessionOptions(service, sessionToken),
        async (context) => {
          if (context.session) {
            if (legacySession) {
              const cookie = sessionCookie;
              event.cookies.set(cookie.name, legacySession, {
                path: cookie.path,
                ...(cookie.domain ? { domain: cookie.domain } : {}),
                httpOnly: true,
                secure: cookie.secure ?? event.url.protocol === 'https:',
                sameSite: cookie.sameSite,
                maxAge: cookie.maxAgeSeconds,
              });
            }
            locals.user = context.user;
            const facts = await profileFactsOf(context.user);
            locals.userName = facts.name;
            locals.principalKind = facts.kind;
            locals.membership = context.membership ?? null;
            locals.permissions = context.permissions;
            locals.tenantId = context.tenantId;
            locals.sessionId = context.sessionId;
            locals.authMethod = context.session.authMethod ?? null;
            locals.sessionParent = context.session.parent ?? null;
            if (context.tenantId) {
              verifiedSessionTenants.set(locals, context.tenantId);
            }
          }
          resolveEntered = true;
          try {
            return await resolve(event);
          } catch (error) {
            downstream = { error };
            throw error;
          }
        },
      );
    } catch (error) {
      if (downstream) throw downstream.error;
      if (resolveEntered) throw error;
      clearSessionLocals(locals);
      return new Response('Internal Server Error', { status: 500 });
    }
  };

  const sessionCookie: SmrtRuntimeSessionCookie = Object.freeze({
    get name() {
      return sessionCookieName();
    },
    path: options.session?.cookiePath ?? '/',
    ...(options.session?.cookieDomain
      ? { domain: options.session.cookieDomain }
      : {}),
    sameSite: options.session?.cookieSameSite ?? 'lax',
    ...(options.session?.cookieSecure !== undefined
      ? { secure: options.session.cookieSecure }
      : {}),
    maxAgeSeconds: options.sessionTtlSeconds ?? DEFAULT_SESSION_TTL_SECONDS,
  });

  const hasApplicationPermission = async (
    sessionId: string,
    permission: string,
  ): Promise<boolean> => {
    if (!sessionId || !permission) return false;
    await ready();
    if ((await resolvedRuntime()).profile === 'local') {
      return (await localRuntime()).hasApplicationPermission(
        sessionId,
        permission,
      );
    }
    const authorizer = options.applicationPermissionAuthorizer;
    if (!authorizer) return false;
    return withSystemContext(async () => {
      const service = await sessionService();
      const session = await service.revalidateSessionContextById(sessionId);
      if (
        !session ||
        (session.permissionCeiling &&
          !session.permissionCeiling.includes(permission))
      ) {
        return false;
      }
      return (await authorizer(session, permission)) === true;
    });
  };

  const init: ServerInit = () => ready();

  return Object.freeze({
    handle: composeHandles(
      readinessHandle,
      tenantSelectionHandle,
      sessionStep,
      authorizedTenantLocalsHandle,
    ),
    init,
    sessionCookie,
    getVerifiedSessionId,
    resolvedRuntime,
    ready,
    applicationId,
    applicationStateRoot: () =>
      resolveApplicationStateRoot({
        appId: applicationId(),
        dataDirectory,
        sourceRoot,
      }),
    configurationFingerprint,
    databaseConfig,
    classOptions,
    getCollection,
    runAsPrincipal,
    verifyLocalMcpToken,
    resolveMcpPrincipal,
    ...(mcpSelfIssuer ? { mcpSelfIssuer } : {}),
    database,
    localRuntime,
    hasApplicationPermission,
    secretMasterKey,
    getPasswordPolicy,
    ownerSetupLocation,
    signInLocalOwner,
    vaultWriterStatus,
    admitVaultWrite,
    leaveVaultAccount,
    deployedRuntime,
    health,
    readDiagnostics,
  });
}

/**
 * The default local writer lease: the state-root `writer.lease` shared with
 * `smrt app` operations, presenting the managed operation instance
 * (`SMRT_OPERATION_INSTANCE`) that `smrt app start` passes to its writer.
 */
export function defaultWriterLease(
  context: WriterLeaseContext,
  env: NodeJS.ProcessEnv = process.env,
): WriterLease {
  return acquireWriterLease(
    prepareApplicationStateRoot({
      appId: context.appId,
      dataDirectory: context.dataDirectory,
      sourceRoot: context.sourceRoot,
    }),
    { operationInstance: env.SMRT_OPERATION_INSTANCE },
  );
}

/** Locals whose session tenant passed {@link isSessionTenantAuthorized}. */
const verifiedSessionTenants = new WeakMap<object, string>();

/**
 * Session service whose loaded context carries a tenant only when that
 * tenant passed {@link isSessionTenantAuthorized}. A session bound to an
 * unauthorized tenant (or missing a required tenant) loads as no session, so
 * no identity, permissions, or tenant context is established for it.
 */
class TenantAuthorizingSessionService extends SessionService {
  private readonly tenantRequired: boolean;

  constructor(options: SessionServiceOptions, tenantRequired: boolean) {
    super(options);
    this.tenantRequired = tenantRequired;
  }

  /**
   * Whether `sessionToken` is no session (`none`: absent, expired, unknown), a
   * session this runtime admits (`valid`), or a session whose tenant failed
   * the authorization check (`rejected`: a signed-in caller). Only `none`
   * may become a guest.
   */
  async classify(sessionToken: string): Promise<'none' | 'valid' | 'rejected'> {
    const sessionId = await this.resolveSessionIdByToken(sessionToken);
    if (sessionId === null) return 'none';
    const context = await super.revalidateSessionContextById(sessionId);
    if (!context) {
      return (await this.isSessionTenantRefusedByToken(sessionToken))
        ? 'rejected'
        : 'none';
    }
    return this.admits(context) ? 'valid' : 'rejected';
  }

  private admits(
    context: NonNullable<
      Awaited<ReturnType<SessionService['loadSessionContextById']>>
    >,
  ): boolean {
    if (typeof context.tenantId === 'string' && context.tenantId.length > 0) {
      return isSessionTenantAuthorized(context);
    }
    return !this.tenantRequired;
  }

  /** Loading by token resolves through this override as well. */
  override async loadSessionContextById(
    sessionId: string,
  ): ReturnType<SessionService['loadSessionContextById']> {
    const context = await super.loadSessionContextById(sessionId);
    if (!context) return null;
    return this.admits(context) ? context : null;
  }

  override async revalidateSessionContextById(
    sessionId: string,
  ): ReturnType<SessionService['revalidateSessionContextById']> {
    const context = await super.revalidateSessionContextById(sessionId);
    return context && this.admits(context) ? context : null;
  }
}

function clearSessionLocals(locals: SmrtRuntimeLocals): void {
  locals.user = null;
  locals.membership = null;
  locals.permissions = [];
  locals.tenantId = null;
  locals.sessionId = null;
  locals.authMethod = null;
  locals.sessionParent = null;
  locals.userName = null;
  locals.principalKind = undefined;
  locals.tenantContext = undefined;
  locals.guestPrincipal = undefined;
  verifiedSessionTenants.delete(locals);
}

/**
 * Step 3: publish the authorized tenant context only when this runtime's
 * session step verified the session tenant and it matches the active
 * AsyncLocalStorage context. Locals populated by any other session layer are
 * never published.
 */
export const authorizedTenantLocalsHandle: Handle = async ({
  event,
  resolve,
}) => {
  const locals = runtimeLocals(event.locals);
  const activeContext = getCurrentTenant();
  if (
    locals.user &&
    locals.tenantId &&
    verifiedSessionTenants.get(locals) === locals.tenantId &&
    activeContext?.tenantId === locals.tenantId
  ) {
    locals.tenantContext = activeContext;
  }
  return resolve(event);
};

/**
 * Run handles in order. Unlike `sequence()` from `@sveltejs/kit/hooks`, this
 * needs no SvelteKit request store, so the composed handle is usable (and
 * testable) outside the Kit server runtime. The runtime's own handles never
 * pass resolve options; any options a handle passes are forwarded unchanged.
 */
export function composeHandles(...handles: readonly Handle[]): Handle {
  return ({ event, resolve }) => {
    const run: (
      index: number,
      current: Parameters<Handle>[0]['event'],
      resolveOptions?: Parameters<Parameters<Handle>[0]['resolve']>[1],
    ) => ReturnType<Handle> = (index, current, resolveOptions) => {
      const next = handles[index];
      if (!next) return resolve(current, resolveOptions);
      return next({
        event: current,
        resolve: async (nextEvent, nextOptions) =>
          run(index + 1, nextEvent, nextOptions ?? resolveOptions),
      });
    };
    return run(0, event);
  };
}

function runtimeLocals(locals: unknown): SmrtRuntimeLocals {
  return locals as SmrtRuntimeLocals;
}

/**
 * No `runtime` block selects `local`; a present non-block value fails closed.
 * Shared with `smrt app` through smrt-config (#3446).
 */
async function loadConfiguredRuntime(): Promise<ResolvedApplicationRuntime> {
  return resolveEffectiveApplicationRuntime(await loadConfig());
}

/**
 * Deep, frozen, validated copy of a bound principal, taken before any await
 * (see `plain-data.ts` for what is rejected: poison keys, accessors,
 * inherited or non-plain data, sparse arrays, functions, deep nesting).
 * Known fields are type-checked from own data (`id`, `tenantId`, `kind`,
 * `tenantBinding`: strings; `scopes`, `roles`: string arrays;
 * `allowCrossTenant`: boolean). Other own enumerable fields (string or
 * symbol keys) are kept as deep-frozen copies.
 */
function snapshotBoundPrincipal(
  principal: unknown,
): Record<PropertyKey, unknown> {
  if (!principal || typeof principal !== 'object' || Array.isArray(principal)) {
    throw new Error('A bound principal is required.');
  }
  let snapshot: Record<PropertyKey, unknown>;
  try {
    snapshot = deepFrozenPlainCopy(principal) as Record<PropertyKey, unknown>;
  } catch (error) {
    if (error instanceof PlainDataError) {
      throw new Error(`A bound principal ${error.message}.`);
    }
    throw error;
  }
  for (const key of ['id', 'tenantId', 'kind', 'tenantBinding']) {
    const value = ownValue(snapshot, key);
    if (value !== undefined && typeof value !== 'string') {
      throw new Error(`A bound principal has a malformed ${key}.`);
    }
  }
  for (const key of ['scopes', 'roles']) {
    const value = ownValue(snapshot, key);
    if (
      value !== undefined &&
      (!Array.isArray(value) ||
        !value.every((entry) => typeof entry === 'string'))
    ) {
      throw new Error(`A bound principal has malformed ${key}.`);
    }
  }
  const allowCrossTenant = ownValue(snapshot, 'allowCrossTenant');
  if (allowCrossTenant !== undefined && typeof allowCrossTenant !== 'boolean') {
    throw new Error('A bound principal has a malformed allowCrossTenant.');
  }
  return snapshot;
}
