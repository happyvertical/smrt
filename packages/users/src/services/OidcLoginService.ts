/**
 * OidcLoginService - OAuth2/OIDC authorization-code login with PKCE.
 *
 * The service is provider-generic and works with standards-compliant IdPs such
 * as Kanidm, Dex, Keycloak, Authentik, Google, and others. It handles provider
 * discovery, authorization URL construction, token exchange, ID token
 * verification, and SMRT User/Profile creation.
 *
 * @packageDocumentation
 */

import { createLogger } from '@happyvertical/logger';
import { getPackageConfig } from '@happyvertical/smrt-config';
import type { SmrtClassOptions } from '@happyvertical/smrt-core';
import {
  normalizeIdentityEmail,
  type OidcIdentity,
  OidcIdentityCollection,
  type Profile,
  ProfileCollection,
} from '@happyvertical/smrt-profiles';
import { withSystemContext } from '@happyvertical/smrt-tenancy';
import {
  createRemoteJWKSet,
  customFetch,
  type JWTPayload,
  type JWTVerifyGetKey,
  jwtVerify,
} from 'jose';
import { SessionCollection } from '../collections/SessionCollection.js';
import {
  type OidcClaims,
  type OidcIdentityResult,
  type OidcProfileOwnerAuthorizer,
  type OidcProfileResolver,
  type OidcProfileResolverContext,
  UserCollection,
} from '../collections/UserCollection.js';
import type { User } from '../models/User.js';
import {
  isOidcIssuerTooLong,
  normalizeIssuer,
  OidcResponseTooLargeError,
  readBoundedJson,
} from '../oidc-limits.js';
import {
  DEFAULT_STEP_UP_MAX_AGE_SECONDS,
  requireRecentAuthentication,
  STEP_UP_MAX_AGE_CEILING_SECONDS,
  StepUpRequiredError,
} from '../step-up.js';
import {
  DurableLoginAuditSink,
  type LoginAuditSink,
} from './LoginAttemptLimiter.js';
import {
  evaluateOidcSignInAllowlist,
  type OidcSignInAllowlistConfig,
  readGroupsClaim,
  resolveOidcSignInAllowlist,
} from './oidc-signin-allowlist.js';

const logger = createLogger({ level: 'info' });

const DEFAULT_SCOPES = ['openid', 'profile', 'email'] as const;
const DEFAULT_CLOCK_TOLERANCE_SECONDS = 15;
const DEFAULT_METADATA_CACHE_TTL_MS = 5 * 60 * 1000;
const WELL_KNOWN_PATH = '/.well-known/openid-configuration';
/** Clock skew tolerated on `auth_time` and the step-up intent (30 s). */
const STEP_UP_SKEW_MS = 30_000;

export type OidcProviderKind = 'kanidm' | 'dex' | 'generic';

export type OidcTokenEndpointAuthMethod =
  | 'client_secret_basic'
  | 'client_secret_post'
  | 'none';

export interface OidcProviderConfig {
  /**
   * Optional preset label for documentation and UI.
   *
   * Kanidm and Dex are standards-compliant OIDC providers, so the preset does
   * not change protocol behavior; it lets apps name their intent clearly.
   */
  kind?: OidcProviderKind;
  /** OIDC issuer URL, e.g. https://id.example.com/dex */
  issuer: string;
  /** OAuth2/OIDC client ID registered with the provider */
  clientId: string;
  /** OAuth2/OIDC client secret for confidential clients */
  clientSecret?: string;
  /**
   * Redirect URI registered with the provider.
   *
   * SvelteKit helpers can derive this from the current request when omitted.
   */
  redirectUri?: string;
  /** Scopes to request. Defaults to openid profile email. */
  scopes?: string[];
  /** Override the discovery document URL when needed. */
  discoveryUrl?: string;
  /** Additional authorization request parameters. */
  authorizationParams?: Record<string, string | number | boolean | undefined>;
  /**
   * Client authentication method for the token endpoint.
   *
   * Defaults to client_secret_basic when clientSecret exists, otherwise none.
   */
  tokenEndpointAuthMethod?: OidcTokenEndpointAuthMethod;
}

export interface OidcProviderResolutionOptions {
  defaultProvider?: string;
  providers?: Record<string, OidcProviderConfig>;
}

export interface UsersOidcConfig extends OidcProviderResolutionOptions {
  /** Seconds before login transaction cookies expire. */
  transactionTtl?: number;
  /**
   * Who may sign in (#6060): verified `emails`, provider `subjects`, and/or
   * `groups` claim values. Absent means open sign-in; present, a person must
   * match at least one entry. Overridden per list by
   * `SMRT_USERS_OIDC_ALLOWED_EMAILS` / `_ALLOWED_SUBJECTS` / `_ALLOWED_GROUPS`
   * / `_GROUPS_CLAIM` (comma separated).
   */
  allowlist?: OidcSignInAllowlistConfig;
}

export interface OidcProviderResolution {
  provider: OidcProviderConfig;
  providerName: string;
}

export interface ResolvedOidcProviderConfig extends OidcProviderConfig {
  redirectUri: string;
}

export interface OidcProviderMetadata {
  authorization_response_iss_parameter_supported?: boolean;
  authorization_endpoint: string;
  end_session_endpoint?: string;
  issuer: string;
  jwks_uri: string;
  token_endpoint: string;
  userinfo_endpoint?: string;
  [key: string]: unknown;
}

export interface OidcTransaction {
  codeVerifier: string;
  createdAt: number;
  nonce: string;
  provider: string;
  returnTo?: string;
  state: string;
}

export interface CreateAuthorizationUrlOptions {
  authorizationParams?: Record<string, string | number | boolean | undefined>;
  transaction?: OidcTransaction;
}

export interface OidcTokenSet {
  accessToken?: string;
  expiresAt?: Date;
  idToken: string;
  refreshToken?: string;
  scope?: string;
  tokenType?: string;
}

export interface OidcCallbackResult {
  claims: OidcClaims;
  tokens: OidcTokenSet;
  /**
   * The ID token's `auth_time` (seconds since the epoch): when the provider
   * last actively authenticated the person. Present only when the provider
   * sent a numeric value. Step-up reads it; sign-in does not.
   */
  authTime?: number;
}

/** Result of {@link OidcLoginService.beginStepUp}. */
export interface OidcStepUpStart {
  /** The provider authorization URL to send the person to. */
  url: URL;
  /** The `state` the callback must carry (also held server-side). */
  state: string;
}

/** Result of {@link OidcLoginService.completeStepUp}. */
export interface OidcStepUpResult {
  sessionId: string;
  /** ISO time stamped on the session. */
  reauthenticatedAt: string;
}

/** What a session records when it starts an OIDC step-up (server-side). */
interface OidcStepUpIntent {
  transaction: OidcTransaction;
  /** ms since the epoch the intent was recorded. */
  createdAt: number;
  /** ms since the epoch after which the intent is refused. */
  expiresAt: number;
}

export interface OidcLoginResult extends OidcIdentityResult {
  claims: OidcClaims;
  tokens: OidcTokenSet;
}

/**
 * Whether the provider owns the address in a verified claim (#5849). Called
 * only after the framework has required `email_verified === true` and a
 * present `email`; return `true` only when this provider is the authority for
 * the address's domain, so that nobody else can hold a verified claim for it.
 */
export type OidcEmailAuthority = (
  claims: OidcClaims,
  provider: { issuer: string; providerName: string },
) => boolean;

/** Google's issuer, the only provider with built-in email authority. */
export const GOOGLE_OIDC_ISSUER = 'https://accounts.google.com';

const GOOGLE_OWNED_MAIL_DOMAINS = new Set(['gmail.com', 'googlemail.com']);

/**
 * Built-in email authority for Google (#5849). The issuer must be exactly
 * {@link GOOGLE_OIDC_ISSUER} and `email_verified` exactly `true`. Google owns
 * `gmail.com`/`googlemail.com` addresses; for any other domain the ID token's
 * `hd` (hosted domain, a Workspace tenant) must equal the address's domain,
 * so a consumer account that merely registered an address elsewhere is never
 * authoritative.
 */
export function isGoogleEmailAuthority(claims: OidcClaims): boolean {
  if (claims.iss !== GOOGLE_OIDC_ISSUER) return false;
  if (claims.email_verified !== true || typeof claims.email !== 'string') {
    return false;
  }
  const email = claims.email.trim().toLowerCase();
  const at = email.lastIndexOf('@');
  if (at <= 0 || at !== email.indexOf('@')) return false;
  const domain = email.slice(at + 1);
  if (!domain) return false;
  if (GOOGLE_OWNED_MAIL_DOMAINS.has(domain)) return true;
  const hostedDomain =
    typeof claims.hd === 'string' ? claims.hd.trim().toLowerCase() : '';
  return hostedDomain !== '' && hostedDomain === domain;
}

export interface OidcLoginServiceOptions extends SmrtClassOptions {
  /** Provider key, e.g. kanidm or dex */
  providerName: string;
  /** Fully resolved provider config. redirectUri is required here. */
  provider: ResolvedOidcProviderConfig;
  /** Optional fetch override for tests or custom runtimes. */
  fetch?: typeof fetch;
  /** JWT clock tolerance passed to jose. Defaults to 15 seconds. */
  clockTolerance?: number | string;
  /** Provider metadata cache TTL in milliseconds. Defaults to 5 minutes. */
  metadataCacheTtlMs?: number;
  /**
   * How recent a step-up re-authentication (`auth_time`) must be, and how long
   * a started step-up stays open, in seconds (1 to 3600). Defaults to the
   * step-up max age (300).
   */
  stepUpWindowSeconds?: number;
  /** Clock for the step-up checks, injectable for tests. Default `new Date()`. */
  now?: () => Date;
  /**
   * Application Profile resolver invoked after claims validation and before
   * OIDC identity, User, or session creation.
   */
  resolveProfile?: OidcProfileResolver;
  /**
   * Explicitly authorize first binding to a pre-provisioned canonical Profile
   * and its existing User owner after protocol claim validation.
   */
  authorizeProfileOwner?: OidcProfileOwnerAuthorizer;
  /**
   * Who may sign in through {@link OidcLoginService.completeLogin} (#5760).
   * `'open'` (default) keeps the provisioning rules of
   * `UserCollection.getOrCreateFromOidc`. `'existing-only'` signs in only an
   * exact stored issuer/subject whose Profile has one active User, and rejects
   * every other identity before any Profile, identity, User or session is
   * written: an invite-only app that binds identities itself, through
   * {@link OidcLoginService.completeLink}, never creates an account from a
   * provider login. A supplied `resolveProfile` still applies on top and may
   * only narrow the result.
   */
  provisioning?: 'open' | 'existing-only';
  /**
   * Under `provisioning: 'existing-only'`, sign in an identity that has no
   * stored binding by linking it to the one existing account whose email the
   * provider owns (#5849). Default `'provider-authoritative'`: built in for
   * Google only ({@link isGoogleEmailAuthority}); every other provider is
   * refused. `false` restores strict exact-binding sign-in. A function names
   * the providers and domains this app trusts instead; it runs only for a
   * verified email. Whatever decides authority, the link still needs exactly
   * one active person User owning the unique global Person for the address,
   * no other binding of that issuer on it, and the app's `resolveProfile`
   * hook (the one `completeLink` applies) to agree, all before any write.
   * Ignored unless `provisioning` is `'existing-only'`.
   */
  emailAuthority?: 'provider-authoritative' | false | OidcEmailAuthority;
  /**
   * Where an email-authority link is reported (a
   * {@link LoginAuditSink}; default a durable `UsersLoginAuditEvent`).
   * `false` disables it. A sink failure never blocks sign-in.
   */
  audit?: LoginAuditSink | false;
}

/** How long a started account link stays open (10 minutes), in seconds. */
const LINK_INTENT_TTL_SECONDS = 600;

export type OidcLinkErrorCode = 'refused';

/**
 * An account link was refused. One message and one code for every reason
 * (no session, wrong or replayed state, unverified or different email, an
 * identity that belongs to someone else), so the caller learns nothing about
 * which account or identity exists. Nothing was written.
 */
export class OidcLinkError extends Error {
  readonly code: OidcLinkErrorCode = 'refused';

  constructor(
    message = 'The provider account could not be connected.',
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'OidcLinkError';
  }
}

/** Result of {@link OidcLoginService.beginLink}. */
export interface OidcLinkStart {
  url: URL;
  state: string;
}

/** Result of {@link OidcLoginService.completeLink}. */
export interface OidcLinkResult {
  user: User;
  profile: Profile;
  oidcIdentity: OidcIdentity;
  claims: OidcClaims;
  /** False when this exact identity was already connected to the same person. */
  created: boolean;
}

export class OidcLoginError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OidcLoginError';
  }
}

/**
 * The sign-in allowlist refused a validated login (#6060). The message is
 * deliberately generic: it never says which entry failed, or whether the
 * person's email, subject, or groups were the reason.
 */
export class OidcSignInRefusedError extends OidcLoginError {
  constructor() {
    super('This account is not permitted to sign in.');
    this.name = 'OidcSignInRefusedError';
  }
}

interface UsersAuthPackageConfig extends Record<string, unknown> {
  auth?: {
    oidc?: UsersOidcConfig;
  };
}

interface TokenEndpointResponse {
  access_token?: unknown;
  error?: unknown;
  error_description?: unknown;
  expires_in?: unknown;
  id_token?: unknown;
  refresh_token?: unknown;
  scope?: unknown;
  token_type?: unknown;
}

type OidcClaimSource = JWTPayload | Record<string, unknown>;

export function getUsersOidcConfig(): UsersOidcConfig {
  const config = getPackageConfig<UsersAuthPackageConfig>('users', {});
  return config.auth?.oidc ?? {};
}

function resolveDiscoveryUrl(provider: OidcProviderConfig): string {
  if (provider.discoveryUrl) return provider.discoveryUrl;
  return `${normalizeIssuer(provider.issuer)}${WELL_KNOWN_PATH}`;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary)
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/u, '');
}

function base64UrlToBytes(value: string): Uint8Array {
  const normalized = value.replaceAll('-', '+').replaceAll('_', '/');
  const padded = normalized.padEnd(
    normalized.length + ((4 - (normalized.length % 4)) % 4),
    '=',
  );
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return bytes;
}

function randomBase64Url(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

async function pkceChallenge(codeVerifier: string): Promise<string> {
  const bytes = new TextEncoder().encode(codeVerifier);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return bytesToBase64Url(new Uint8Array(digest));
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary);
}

function formUrlEncode(value: string): string {
  const params = new URLSearchParams();
  params.set('value', value);
  return params.toString().slice('value='.length);
}

function encodeBasicAuth(clientId: string, clientSecret: string): string {
  const credentials = `${formUrlEncode(clientId)}:${formUrlEncode(clientSecret)}`;
  return bytesToBase64(new TextEncoder().encode(credentials));
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function asBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
}

function ensureFetch(fetchOverride?: typeof fetch): typeof fetch {
  const runtimeFetch = fetchOverride ?? globalThis.fetch;
  if (!runtimeFetch) {
    throw new OidcLoginError('OIDC login requires a fetch implementation.');
  }
  return runtimeFetch;
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new OidcLoginError(`OIDC provider metadata missing "${field}".`);
  }
  return value;
}

async function readJsonResponse<T>(
  response: Response,
  context: string,
): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new OidcLoginError(`${context} returned invalid JSON.`);
  }
}

function normalizeClaims(
  payload: OidcClaimSource,
  issuer: string,
  sourceName = 'OIDC claims',
  groupsClaim?: string,
): OidcClaims {
  const groups = groupsClaim
    ? readGroupsClaim(payload, groupsClaim)
    : undefined;
  const sub = asString(payload.sub);
  if (!sub) {
    throw new OidcLoginError(`${sourceName} missing required "sub" claim.`);
  }

  return {
    sub,
    iss: asString(payload.iss) ?? issuer,
    email: asString(payload.email),
    email_verified: asBoolean(payload.email_verified),
    name: asString(payload.name),
    preferred_username: asString(payload.preferred_username),
    // The hosted domain counts only from the signed ID token; userinfo never
    // supplies it.
    ...(sourceName === 'OIDC ID token' && asString(payload.hd)
      ? { hd: asString(payload.hd) }
      : {}),
    ...(groups ? { groups } : {}),
  };
}

function mergeClaims(
  idTokenClaims: OidcClaims,
  userInfoClaims: OidcClaims,
): OidcClaims {
  if (userInfoClaims.sub !== idTokenClaims.sub) {
    throw new OidcLoginError('OIDC userinfo subject does not match ID token.');
  }

  const useIdTokenEmail = idTokenClaims.email !== undefined;
  return {
    ...idTokenClaims,
    // Email verification is meaningful only for the email asserted by the
    // same source. Never borrow an ID-token verification flag for a userinfo
    // address (or vice versa).
    email: useIdTokenEmail ? idTokenClaims.email : userInfoClaims.email,
    email_verified: useIdTokenEmail
      ? idTokenClaims.email_verified
      : userInfoClaims.email_verified,
    name: idTokenClaims.name ?? userInfoClaims.name,
    preferred_username:
      idTokenClaims.preferred_username ?? userInfoClaims.preferred_username,
    ...((idTokenClaims.groups ?? userInfoClaims.groups)
      ? { groups: idTokenClaims.groups ?? userInfoClaims.groups }
      : {}),
  };
}

function validateAuthorizedParty(payload: JWTPayload, clientId: string): void {
  const authorizedParty = asString(payload.azp);

  if (authorizedParty && authorizedParty !== clientId) {
    throw new OidcLoginError('OIDC authorized party validation failed.');
  }

  if (
    Array.isArray(payload.aud) &&
    payload.aud.length > 1 &&
    authorizedParty !== clientId
  ) {
    throw new OidcLoginError('OIDC authorized party validation failed.');
  }
}

function getTokenEndpointAuthMethod(
  provider: OidcProviderConfig,
): OidcTokenEndpointAuthMethod {
  return (
    provider.tokenEndpointAuthMethod ??
    (provider.clientSecret ? 'client_secret_basic' : 'none')
  );
}

function getScopes(provider: OidcProviderConfig): string[] {
  return provider.scopes?.length ? provider.scopes : [...DEFAULT_SCOPES];
}

function parseTokenResponse(json: TokenEndpointResponse): OidcTokenSet {
  if (typeof json.id_token !== 'string') {
    throw new OidcLoginError('OIDC token response missing "id_token".');
  }

  return {
    accessToken: asString(json.access_token),
    expiresAt:
      typeof json.expires_in === 'number'
        ? new Date(Date.now() + json.expires_in * 1000)
        : undefined,
    idToken: json.id_token,
    refreshToken: asString(json.refresh_token),
    scope: asString(json.scope),
    tokenType: asString(json.token_type),
  };
}

function parseTransaction(value: unknown): OidcTransaction {
  if (!value || typeof value !== 'object') {
    throw new OidcLoginError('Invalid OIDC login transaction.');
  }

  const record = value as Partial<OidcTransaction>;
  if (
    !record.provider ||
    !record.state ||
    !record.nonce ||
    !record.codeVerifier ||
    typeof record.createdAt !== 'number'
  ) {
    throw new OidcLoginError('Invalid OIDC login transaction.');
  }

  return {
    codeVerifier: record.codeVerifier,
    createdAt: record.createdAt,
    nonce: record.nonce,
    provider: record.provider,
    returnTo: asString(record.returnTo),
    state: record.state,
  };
}

export function encodeOidcTransaction(transaction: OidcTransaction): string {
  const json = JSON.stringify(transaction);
  return bytesToBase64Url(new TextEncoder().encode(json));
}

export function decodeOidcTransaction(value: string): OidcTransaction {
  try {
    const json = new TextDecoder().decode(base64UrlToBytes(value));
    return parseTransaction(JSON.parse(json));
  } catch (error) {
    if (error instanceof OidcLoginError) throw error;
    throw new OidcLoginError('Invalid OIDC login transaction.');
  }
}

export function resolveOidcProviderConfig(
  providerName?: string,
  options: OidcProviderResolutionOptions = {},
): OidcProviderResolution {
  const oidcConfig = getUsersOidcConfig();
  const providers = {
    ...(oidcConfig.providers ?? {}),
    ...(options.providers ?? {}),
  };
  const resolvedProviderName =
    providerName ?? options.defaultProvider ?? oidcConfig.defaultProvider;

  if (!resolvedProviderName) {
    throw new OidcLoginError(
      'No OIDC provider specified. Pass a provider name or configure packages.users.auth.oidc.defaultProvider.',
    );
  }

  const provider = providers[resolvedProviderName];
  if (!provider) {
    throw new OidcLoginError(
      `Unknown OIDC provider "${resolvedProviderName}". Configure it under packages.users.auth.oidc.providers.`,
    );
  }

  if (!provider.issuer || !provider.clientId) {
    throw new OidcLoginError(
      `OIDC provider "${resolvedProviderName}" requires issuer and clientId.`,
    );
  }

  return {
    provider,
    providerName: resolvedProviderName,
  };
}

export class OidcLoginService {
  private readonly classOptions: SmrtClassOptions;
  private readonly clockTolerance: number | string;
  private readonly fetchImpl: typeof fetch;
  private readonly metadataCacheTtlMs: number;
  private readonly stepUpWindowSeconds: number;
  private readonly now: () => Date;
  private readonly authorizeProfileOwner?: OidcProfileOwnerAuthorizer;
  private readonly resolveProfile?: OidcProfileResolver;
  private readonly existingOnly: boolean;
  /** The app's own resolver, kept raw: `completeLink` applies it too. */
  private readonly appResolveProfile?: OidcProfileResolver;
  /** Email-authority predicate for `existing-only` auto-link; null when off. */
  private readonly autoLink: OidcEmailAuthority | null;
  private readonly auditOption?: LoginAuditSink | false;
  private metadataFetchedAt = 0;
  private metadataPromise?: Promise<OidcProviderMetadata>;
  private remoteJwks?: JWTVerifyGetKey;
  readonly provider: ResolvedOidcProviderConfig;
  readonly providerName: string;

  constructor(options: OidcLoginServiceOptions) {
    const {
      clockTolerance,
      fetch: fetchOverride,
      metadataCacheTtlMs,
      now,
      provider,
      providerName,
      stepUpWindowSeconds,
      authorizeProfileOwner,
      audit,
      emailAuthority,
      provisioning,
      resolveProfile,
      ...classOptions
    } = options;

    if (!provider.redirectUri) {
      throw new OidcLoginError(
        `OIDC provider "${providerName}" requires a redirectUri.`,
      );
    }

    if (isOidcIssuerTooLong(provider.issuer)) {
      throw new OidcLoginError(
        `OIDC provider "${providerName}" issuer is too long.`,
      );
    }

    this.classOptions = classOptions;
    this.clockTolerance = clockTolerance ?? DEFAULT_CLOCK_TOLERANCE_SECONDS;
    this.fetchImpl = ensureFetch(fetchOverride);
    this.metadataCacheTtlMs =
      metadataCacheTtlMs ?? DEFAULT_METADATA_CACHE_TTL_MS;
    this.now = now ?? (() => new Date());
    this.stepUpWindowSeconds =
      typeof stepUpWindowSeconds === 'number' &&
      Number.isFinite(stepUpWindowSeconds) &&
      stepUpWindowSeconds >= 1 &&
      stepUpWindowSeconds <= STEP_UP_MAX_AGE_CEILING_SECONDS
        ? stepUpWindowSeconds
        : DEFAULT_STEP_UP_MAX_AGE_SECONDS;
    this.authorizeProfileOwner = authorizeProfileOwner;
    this.appResolveProfile = resolveProfile;
    this.existingOnly = provisioning === 'existing-only';
    this.autoLink =
      provisioning !== 'existing-only' || emailAuthority === false
        ? null
        : typeof emailAuthority === 'function'
          ? emailAuthority
          : isGoogleEmailAuthority;
    this.auditOption = audit;
    this.provider = {
      ...provider,
      issuer: normalizeIssuer(provider.issuer),
    };
    this.providerName = providerName;
    this.resolveProfile =
      provisioning === 'existing-only'
        ? existingOnlyProfileResolver(resolveProfile, this.autoLinkContext())
        : resolveProfile;
  }

  createTransaction(returnTo?: string): OidcTransaction {
    return {
      codeVerifier: randomBase64Url(32),
      createdAt: Date.now(),
      nonce: randomBase64Url(32),
      provider: this.providerName,
      returnTo,
      state: randomBase64Url(32),
    };
  }

  async getMetadata(): Promise<OidcProviderMetadata> {
    const cacheExpired =
      this.metadataFetchedAt > 0 &&
      Date.now() - this.metadataFetchedAt > this.metadataCacheTtlMs;

    if (!this.metadataPromise || cacheExpired) {
      this.metadataPromise = this.fetchMetadata()
        .then((metadata) => {
          this.metadataFetchedAt = Date.now();
          this.remoteJwks = undefined;
          return metadata;
        })
        .catch((error) => {
          this.metadataPromise = undefined;
          throw error;
        });
    }

    return this.metadataPromise;
  }

  private async fetchMetadata(): Promise<OidcProviderMetadata> {
    const discoveryUrl = resolveDiscoveryUrl(this.provider);
    const response = await this.fetchImpl(discoveryUrl, {
      headers: { accept: 'application/json' },
    });

    if (!response.ok) {
      throw new OidcLoginError(
        `OIDC discovery failed for "${this.providerName}" (${response.status}).`,
      );
    }

    let metadata: Partial<OidcProviderMetadata>;
    try {
      metadata = (await readBoundedJson(
        response,
      )) as Partial<OidcProviderMetadata>;
    } catch (error) {
      throw new OidcLoginError(
        error instanceof OidcResponseTooLargeError
          ? 'OIDC discovery response is too large.'
          : 'OIDC discovery returned invalid JSON.',
      );
    }
    const issuer = requireString(
      metadata.issuer ?? this.provider.issuer,
      'issuer',
    );

    if (
      isOidcIssuerTooLong(issuer) ||
      normalizeIssuer(issuer) !== this.provider.issuer
    ) {
      throw new OidcLoginError(
        `OIDC discovery issuer mismatch for "${this.providerName}".`,
      );
    }

    return {
      ...metadata,
      authorization_endpoint: requireString(
        metadata.authorization_endpoint,
        'authorization_endpoint',
      ),
      issuer,
      jwks_uri: requireString(metadata.jwks_uri, 'jwks_uri'),
      token_endpoint: requireString(metadata.token_endpoint, 'token_endpoint'),
    };
  }

  async createAuthorizationUrl(
    options: CreateAuthorizationUrlOptions = {},
  ): Promise<{ transaction: OidcTransaction; url: URL }> {
    const metadata = await this.getMetadata();
    const transaction = options.transaction ?? this.createTransaction();
    const codeChallenge = await pkceChallenge(transaction.codeVerifier);
    const url = new URL(metadata.authorization_endpoint);

    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', this.provider.clientId);
    url.searchParams.set('redirect_uri', this.provider.redirectUri);
    url.searchParams.set('scope', getScopes(this.provider).join(' '));
    url.searchParams.set('state', transaction.state);
    url.searchParams.set('nonce', transaction.nonce);
    url.searchParams.set('code_challenge', codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');

    for (const [key, value] of Object.entries({
      ...this.provider.authorizationParams,
      ...options.authorizationParams,
    })) {
      if (value !== undefined) {
        url.searchParams.set(key, String(value));
      }
    }

    return { transaction, url };
  }

  async exchangeCallback(
    callbackUrl: string | URL,
    transaction: OidcTransaction,
  ): Promise<OidcCallbackResult> {
    const { claims, tokens, authTime } = await this.exchangeAndVerify(
      callbackUrl,
      transaction,
    );
    const enriched = await this.enrichClaimsFromUserInfo(claims, tokens);
    // After token validation, before any caller can provision anything.
    this.assertSignInAllowed(enriched);
    return {
      claims: enriched,
      tokens,
      ...(authTime !== undefined ? { authTime } : {}),
    };
  }

  /**
   * Enforce the sign-in allowlist (#6060) on validated claims. No allowlist
   * configured is a no-op. A refusal is logged (provider, issuer, subject;
   * never tokens or the email) and thrown as {@link OidcSignInRefusedError}.
   */
  assertSignInAllowed(claims: OidcClaims): void {
    const allowlist = this.signInAllowlist();
    if (!allowlist) return;
    const decision = evaluateOidcSignInAllowlist(allowlist, claims);
    if (decision.allowed) return;
    logger.warn('OIDC sign-in refused by allowlist', {
      provider: this.providerName,
      issuer: claims.iss,
      subject: claims.sub,
      emailVerified: decision.emailVerified,
    });
    throw new OidcSignInRefusedError();
  }

  private signInAllowlist() {
    return resolveOidcSignInAllowlist(getUsersOidcConfig().allowlist);
  }

  private groupsClaimName(): string | undefined {
    return this.signInAllowlist()?.groupsClaim;
  }

  /** Validate the callback, exchange the code and verify the ID token. */
  private async exchangeAndVerify(
    callbackUrl: string | URL,
    transaction: OidcTransaction,
  ): Promise<{ claims: OidcClaims; tokens: OidcTokenSet; authTime?: number }> {
    this.validateCallbackEnvelope(callbackUrl, transaction);
    const metadata = await this.getMetadata();
    const code = this.validateCallback(callbackUrl, transaction, metadata);
    const tokens = await this.exchangeCode(code, transaction);
    const { claims, authTime } = await this.verifyIdToken(
      tokens.idToken,
      transaction.nonce,
    );
    return { claims, tokens, ...(authTime !== undefined ? { authTime } : {}) };
  }

  /**
   * Start a step-up (#4841) for an already signed-in session: an
   * authorization request that forces the provider to authenticate the person
   * again (`prompt=login`, `max_age=0`). The transaction (state, nonce, PKCE
   * verifier) is recorded on THIS session, server-side, as its one pending
   * step-up intent; nothing is minted. Finish it with
   * {@link OidcLoginService.completeStepUp}. Use a `redirectUri` registered
   * with the provider for step-up (it may be the sign-in callback if the host
   * routes by session). A session that cannot step up (unknown, expired,
   * layered, PIN, ceilinged) gets a {@link StepUpRequiredError}.
   */
  async beginStepUp(input: { sessionId: string }): Promise<OidcStepUpStart> {
    const sessionId =
      typeof input?.sessionId === 'string' ? input.sessionId.trim() : '';
    if (!sessionId) throw new StepUpRequiredError();
    const sessions = await SessionCollection.create(this.classOptions);
    const session = await sessions.findValidSession(sessionId);
    if (!session?.isStepUpEligible()) {
      throw new StepUpRequiredError();
    }
    const transaction = this.createTransaction();
    const { url } = await this.createAuthorizationUrl({
      transaction,
      authorizationParams: { prompt: 'login', max_age: 0 },
    });
    const createdAt = this.now().getTime();
    const intent: OidcStepUpIntent = {
      transaction,
      createdAt,
      expiresAt: createdAt + this.stepUpWindowSeconds * 1000,
    };
    const recorded = await sessions.recordStepUpIntent(
      sessionId,
      intent as unknown as Record<string, unknown>,
      { userId: session.userId },
    );
    if (!recorded) throw new StepUpRequiredError();
    return { url, state: transaction.state };
  }

  /**
   * Finish an OIDC step-up (#4841) and stamp `reauthenticatedAt` on the
   * EXISTING session (the same marking the password step-up uses); no session
   * is minted and no user is created or switched. The session's pending
   * intent is taken first, so it is single use whatever happens next. Then the
   * callback must carry that intent's state, the code must exchange, the ID
   * token must verify as at sign-in (signature, issuer, audience, nonce), it
   * must carry an `auth_time` that is within the step-up window, not before
   * the intent was started and not in the future beyond a small skew, and its
   * subject must be an EXISTING OIDC identity of the session's own user. A
   * provider that ignores `prompt`/`max_age` returns a stale (or no)
   * `auth_time` and is refused. Every refusal is one
   * {@link StepUpRequiredError}; which check failed is not revealed.
   */
  async completeStepUp(input: {
    sessionId: string;
    callbackUrl: string | URL;
  }): Promise<OidcStepUpResult> {
    const sessionId =
      typeof input?.sessionId === 'string' ? input.sessionId.trim() : '';
    if (!sessionId) throw new StepUpRequiredError();
    const sessions = await SessionCollection.create(this.classOptions);
    const session = await sessions.findValidSession(sessionId);
    if (!session?.isStepUpEligible()) {
      throw new StepUpRequiredError();
    }
    const userId = session.userId;
    const intent = parseStepUpIntent(
      await sessions.takeStepUpIntent(sessionId, { userId }),
    );
    const nowMs = this.now().getTime();
    if (
      !intent ||
      nowMs > intent.expiresAt ||
      nowMs + STEP_UP_SKEW_MS < intent.createdAt ||
      intent.transaction.provider !== this.providerName
    ) {
      throw new StepUpRequiredError();
    }

    let verified: Awaited<ReturnType<OidcLoginService['exchangeAndVerify']>>;
    try {
      verified = await this.exchangeAndVerify(
        input.callbackUrl,
        intent.transaction,
      );
    } catch {
      throw new StepUpRequiredError();
    }

    const authTimeMs =
      verified.authTime === undefined ? Number.NaN : verified.authTime * 1000;
    if (
      !Number.isFinite(authTimeMs) ||
      authTimeMs > nowMs + STEP_UP_SKEW_MS ||
      nowMs - authTimeMs > this.stepUpWindowSeconds * 1000 ||
      authTimeMs < intent.createdAt - STEP_UP_SKEW_MS
    ) {
      throw new StepUpRequiredError();
    }

    const users = await UserCollection.create(this.classOptions);
    const user = await users.get(userId);
    if (!user?.id || !user.isActive() || !user.profileId) {
      throw new StepUpRequiredError();
    }
    let identityProfileId: string | undefined;
    try {
      const identities = await OidcIdentityCollection.create(this.classOptions);
      const identity = await withSystemContext(() =>
        identities.findBySubject(verified.claims.iss, verified.claims.sub),
      );
      identityProfileId = identity?.profileId;
    } catch {
      throw new StepUpRequiredError();
    }
    if (!identityProfileId || identityProfileId !== user.profileId) {
      throw new StepUpRequiredError();
    }

    const at = await sessions.markReauthenticated(sessionId, {
      userId: user.id,
      at: this.now(),
    });
    if (!at) throw new StepUpRequiredError();
    return { sessionId, reauthenticatedAt: at.toISOString() };
  }

  /**
   * Start connecting this provider account to the person signed in on
   * `sessionId` (#5760). Mirrors {@link OidcLoginService.beginStepUp}: the
   * transaction (state, nonce, PKCE verifier) is recorded on THIS session,
   * server-side, as its one pending link intent, so the callback is bound to
   * the session that asked and cannot be started by a link or a form on
   * another site. The session must be first-class
   * ({@link Session.isStepUpEligible}) and recently authenticated
   * (`requireRecentAuthentication`, same window as step-up); otherwise a
   * {@link StepUpRequiredError}. Nothing is written but the intent.
   */
  async beginLink(input: { sessionId: string }): Promise<OidcLinkStart> {
    const sessionId =
      typeof input?.sessionId === 'string' ? input.sessionId.trim() : '';
    if (!sessionId) throw new StepUpRequiredError();
    const sessions = await SessionCollection.create(this.classOptions);
    const session = await sessions.findValidSession(sessionId);
    if (!session?.isStepUpEligible()) throw new StepUpRequiredError();
    requireRecentAuthentication(
      {
        sessionId,
        user: { id: session.userId } as User,
        reauthenticatedAt: session.getReauthenticatedAt(),
      },
      {
        expectedSessionId: sessionId,
        maxAgeSeconds: this.stepUpWindowSeconds,
        now: this.now,
      },
    );
    const transaction = this.createTransaction();
    const { url } = await this.createAuthorizationUrl({ transaction });
    const createdAt = this.now().getTime();
    const intent: OidcLinkIntent = {
      transaction,
      createdAt,
      expiresAt: createdAt + LINK_INTENT_TTL_SECONDS * 1000,
    };
    const recorded = await sessions.recordLinkIntent(
      sessionId,
      intent as unknown as Record<string, unknown>,
      { userId: session.userId },
    );
    if (!recorded) throw new StepUpRequiredError();
    return { url, state: transaction.state };
  }

  /**
   * Finish an account link (#5760): bind the verified provider identity to
   * the person signed in on `sessionId`. No session is minted and no User or
   * Profile is created. The session's pending intent is taken first, so it is
   * single use whatever happens next; the callback must carry that intent's
   * state and verify as at sign-in (code exchange, signature, issuer,
   * audience, nonce, PKCE). The provider must assert `email_verified: true`
   * and the address must equal the User's own normalized email: a matching
   * address alone never binds anything, the session does. An identity that
   * already belongs to anyone else, or a second identity from the same
   * issuer, is refused. The binding runs through the owner-authorized
   * provisioning path, so the atomic identity and email-key guarantees apply.
   * Every refusal is one {@link OidcLinkError}; which check failed is not
   * revealed.
   */
  async completeLink(input: {
    sessionId: string;
    callbackUrl: string | URL;
  }): Promise<OidcLinkResult> {
    const sessionId =
      typeof input?.sessionId === 'string' ? input.sessionId.trim() : '';
    if (!sessionId) throw new OidcLinkError();
    const sessions = await SessionCollection.create(this.classOptions);
    const session = await sessions.findValidSession(sessionId);
    if (!session?.isStepUpEligible()) throw new OidcLinkError();
    const userId = session.userId;
    // The person must still be recently authenticated when the link finishes,
    // not only when it started.
    try {
      requireRecentAuthentication(
        {
          sessionId,
          user: { id: userId } as User,
          reauthenticatedAt: session.getReauthenticatedAt(),
        },
        {
          expectedSessionId: sessionId,
          maxAgeSeconds: this.stepUpWindowSeconds,
          now: this.now,
        },
      );
    } catch {
      throw new OidcLinkError();
    }
    const callbackState =
      (input.callbackUrl instanceof URL
        ? input.callbackUrl
        : new URL(input.callbackUrl)
      ).searchParams.get('state') ?? '';
    const intent = parseLinkIntent(
      await sessions.takeLinkIntent(sessionId, {
        userId,
        expectState: callbackState,
      }),
    );
    const nowMs = this.now().getTime();
    if (
      !intent ||
      nowMs > intent.expiresAt ||
      nowMs + STEP_UP_SKEW_MS < intent.createdAt ||
      intent.transaction.provider !== this.providerName
    ) {
      throw new OidcLinkError();
    }

    let claims: OidcClaims;
    try {
      ({ claims } = await this.exchangeAndVerify(
        input.callbackUrl,
        intent.transaction,
      ));
    } catch {
      throw new OidcLinkError();
    }

    const users = await UserCollection.create(this.classOptions);
    const user = await users.get(userId);
    if (!user?.id || !user.isActive() || !user.profileId || !user.email) {
      throw new OidcLinkError();
    }
    const claimEmail = claims.email ? normalizeIdentityEmail(claims.email) : '';
    if (
      claims.email_verified !== true ||
      !claimEmail ||
      claimEmail !== normalizeIdentityEmail(user.email)
    ) {
      throw new OidcLinkError();
    }

    // Cheap early refusal, read sequentially (one statement at a time on a
    // handle). The binding transaction repeats both checks under its locks.
    const identities = await OidcIdentityCollection.create(this.classOptions);
    const exact = await withSystemContext(() =>
      identities.findBySubject(claims.iss, claims.sub),
    );
    if (exact && exact.profileId !== user.profileId) throw new OidcLinkError();

    try {
      const result = await users.getOrCreateFromOidc(
        claims,
        this.providerName,
        {
          recordLogin: false,
          authorizeProfileOwner: async (context) => {
            const { db, users: scoped } = context;
            const owner = await scoped.get({ id: userId }, { cache: false });
            if (!owner?.isActive()) return null;
            const profile = await (await ProfileCollection.create({ db })).get(
              { id: owner.profileId },
              { cache: false },
            );
            if (!profile) return null;
            // The app's own eligibility rule holds at the moment of binding,
            // and may only agree with the session owner's Profile.
            if (this.appResolveProfile) {
              const chosen = await this.appResolveProfile(context);
              if (chosen === null) return null;
              if (chosen !== undefined && chosen.id !== profile.id) return null;
            }
            // One identity per issuer, decided under the coordinator's
            // identity/email locks so two concurrent links cannot both win.
            const held = await (
              await OidcIdentityCollection.create({ db })
            ).findByProfile(owner.profileId as string);
            if (
              held.some(
                (identity) =>
                  identity.issuer === claims.iss &&
                  identity.subject !== claims.sub,
              )
            )
              return null;
            return { profile, user: owner, oneIdentityPerIssuer: true };
          },
        },
      );
      if (result.user.id !== userId) throw new OidcLinkError();
      return { ...result, claims, created: !exact };
    } catch (cause) {
      if (cause instanceof OidcLinkError) throw cause;
      // The cause is for logs only: callers see one message for every refusal.
      throw new OidcLinkError(undefined, { cause });
    }
  }

  async completeLogin(
    callbackUrl: string | URL,
    transaction: OidcTransaction,
  ): Promise<OidcLoginResult> {
    const { claims, tokens } = await this.exchangeCallback(
      callbackUrl,
      transaction,
    );
    const users = await UserCollection.create(this.classOptions);
    // Set by the owner authorizer on the attempt that binds by email
    // authority; reset on every attempt because a conflict retries the callback.
    let linkedByEmailAuthority = false;
    const autoLink = this.autoLinkContext(claims.email);
    const authorizeProfileOwner: OidcProfileOwnerAuthorizer | undefined =
      autoLink
        ? async (context) => {
            linkedByEmailAuthority = false;
            const chosen = this.authorizeProfileOwner
              ? await this.authorizeProfileOwner(context)
              : undefined;
            if (chosen !== undefined) return chosen;
            const candidate = await findEmailAuthorityCandidate(
              context,
              autoLink,
            );
            if (!candidate) return undefined;
            linkedByEmailAuthority = true;
            return {
              profile: candidate.profile,
              user: candidate.user,
              oneIdentityPerIssuer: true,
            };
          }
        : this.authorizeProfileOwner;
    const result = await users.getOrCreateFromOidc(claims, this.providerName, {
      authorizeProfileOwner,
      resolveProfile: this.existingOnly
        ? existingOnlyProfileResolver(this.appResolveProfile, autoLink)
        : this.resolveProfile,
    });
    if (linkedByEmailAuthority) await this.recordEmailAuthorityLink(result);

    return {
      ...result,
      claims,
      tokens,
    };
  }

  private autoLinkContext(rawEmail?: string): EmailAuthorityContext | null {
    if (!this.autoLink) return null;
    return {
      authority: this.autoLink,
      provider: {
        issuer: this.provider.issuer,
        providerName: this.providerName,
      },
      appResolveProfile: this.appResolveProfile,
      ...(rawEmail !== undefined ? { rawEmail } : {}),
    };
  }

  /** Report an email-authority link; the sink must never block sign-in. */
  private async recordEmailAuthorityLink(
    result: OidcIdentityResult,
  ): Promise<void> {
    if (this.auditOption === false) return;
    try {
      const sink =
        this.auditOption ??
        (await DurableLoginAuditSink.create(this.classOptions));
      await sink.record({
        kind: 'oidc',
        outcome: 'succeeded',
        subjectKeyHash: null,
        sourceKeyHash: null,
        occurredAt: this.now(),
        metadata: {
          linkedBy: 'email-authority',
          provider: this.providerName,
          issuer: result.oidcIdentity.issuer,
          oidcIdentityId: result.oidcIdentity.id,
        },
      });
    } catch (error) {
      // Best effort: the binding is already committed. No address, subject or
      // claim value goes into the message, only the error class.
      logger.warn(
        `OIDC email-authority link was not audited for provider "${this.providerName}" (${
          error instanceof Error ? error.name : 'unknown error'
        }).`,
      );
    }
  }

  private validateCallback(
    callbackUrl: string | URL,
    _transaction: OidcTransaction,
    metadata: OidcProviderMetadata,
  ): string {
    const url = callbackUrl instanceof URL ? callbackUrl : new URL(callbackUrl);

    const responseIssuer = url.searchParams.get('iss');
    if (
      !responseIssuer &&
      metadata.authorization_response_iss_parameter_supported === true
    ) {
      throw new OidcLoginError(
        'OIDC callback missing authorization response issuer.',
      );
    }
    if (responseIssuer && responseIssuer !== metadata.issuer) {
      throw new OidcLoginError('OIDC response issuer validation failed.');
    }

    const error = url.searchParams.get('error');
    if (error) {
      const description = url.searchParams.get('error_description');
      throw new OidcLoginError(
        description
          ? `OIDC provider returned "${error}": ${description}`
          : `OIDC provider returned "${error}".`,
      );
    }

    const code = url.searchParams.get('code');
    if (!code) {
      throw new OidcLoginError('OIDC callback missing authorization code.');
    }

    return code;
  }

  private validateCallbackEnvelope(
    callbackUrl: string | URL,
    transaction: OidcTransaction,
  ): void {
    if (transaction.provider !== this.providerName) {
      throw new OidcLoginError('OIDC login transaction provider mismatch.');
    }

    const url = callbackUrl instanceof URL ? callbackUrl : new URL(callbackUrl);
    const state = url.searchParams.get('state');
    if (!state || state !== transaction.state) {
      throw new OidcLoginError('OIDC state validation failed.');
    }
  }

  private async exchangeCode(
    code: string,
    transaction: OidcTransaction,
  ): Promise<OidcTokenSet> {
    const metadata = await this.getMetadata();
    const body = new URLSearchParams({
      code,
      code_verifier: transaction.codeVerifier,
      grant_type: 'authorization_code',
      redirect_uri: this.provider.redirectUri,
    });
    const headers = new Headers({
      accept: 'application/json',
      'content-type': 'application/x-www-form-urlencoded',
    });

    const authMethod = getTokenEndpointAuthMethod(this.provider);
    if (authMethod === 'client_secret_basic') {
      if (!this.provider.clientSecret) {
        throw new OidcLoginError(
          `OIDC provider "${this.providerName}" is missing clientSecret.`,
        );
      }
      headers.set(
        'authorization',
        `Basic ${encodeBasicAuth(this.provider.clientId, this.provider.clientSecret)}`,
      );
    } else {
      body.set('client_id', this.provider.clientId);
      if (authMethod === 'client_secret_post') {
        if (!this.provider.clientSecret) {
          throw new OidcLoginError(
            `OIDC provider "${this.providerName}" is missing clientSecret.`,
          );
        }
        body.set('client_secret', this.provider.clientSecret);
      }
    }

    const response = await this.fetchImpl(metadata.token_endpoint, {
      body,
      headers,
      method: 'POST',
    });
    const json = await readJsonResponse<TokenEndpointResponse>(
      response,
      'OIDC token endpoint',
    );

    if (!response.ok) {
      const providerError = asString(json.error);
      const description = asString(json.error_description);
      throw new OidcLoginError(
        description
          ? `OIDC token exchange failed (${providerError ?? response.status}): ${description}`
          : `OIDC token exchange failed (${providerError ?? response.status}).`,
      );
    }

    return parseTokenResponse(json);
  }

  private async enrichClaimsFromUserInfo(
    claims: OidcClaims,
    tokens: OidcTokenSet,
  ): Promise<OidcClaims> {
    // Groups may live only on userinfo: fetch it when the allowlist reads
    // groups and the ID token carried none.
    const needsGroups =
      this.signInAllowlist()?.groups.size && claims.groups === undefined;
    if ((claims.email && !needsGroups) || !tokens.accessToken) {
      return claims;
    }

    const metadata = await this.getMetadata();
    if (!metadata.userinfo_endpoint) {
      return claims;
    }

    const tokenType = tokens.tokenType ?? 'Bearer';
    const response = await this.fetchImpl(metadata.userinfo_endpoint, {
      headers: {
        accept: 'application/json',
        authorization: `${tokenType} ${tokens.accessToken}`,
      },
    });

    if (!response.ok) {
      throw new OidcLoginError(
        `OIDC userinfo request failed (${response.status}).`,
      );
    }

    const userInfo = await readJsonResponse<Record<string, unknown>>(
      response,
      'OIDC userinfo endpoint',
    );

    return mergeClaims(
      claims,
      normalizeClaims(
        userInfo,
        metadata.issuer,
        'OIDC userinfo',
        this.groupsClaimName(),
      ),
    );
  }

  /** The key-set fetch `jose` performs, read within the response size limit. */
  private async fetchKeySet(url: string, init: RequestInit): Promise<Response> {
    const response = await this.fetchImpl(url, init);
    // `jose` rejects any other status without reading the body.
    if (response.status !== 200) return response;
    try {
      return Response.json(await readBoundedJson(response));
    } catch (error) {
      throw new OidcLoginError(
        error instanceof OidcResponseTooLargeError
          ? 'OIDC key set response is too large.'
          : 'OIDC key set returned invalid JSON.',
      );
    }
  }

  private async verifyIdToken(
    idToken: string,
    expectedNonce: string,
  ): Promise<{ claims: OidcClaims; authTime?: number }> {
    const metadata = await this.getMetadata();
    this.remoteJwks ??= createRemoteJWKSet(new URL(metadata.jwks_uri), {
      [customFetch]: (url, init) => this.fetchKeySet(url, init),
    });

    const { payload } = await jwtVerify(idToken, this.remoteJwks, {
      audience: this.provider.clientId,
      clockTolerance: this.clockTolerance,
      issuer: metadata.issuer,
    });

    validateAuthorizedParty(payload, this.provider.clientId);

    if (payload.nonce !== expectedNonce) {
      throw new OidcLoginError('OIDC nonce validation failed.');
    }

    const authTime =
      typeof payload.auth_time === 'number' &&
      Number.isFinite(payload.auth_time)
        ? payload.auth_time
        : undefined;
    return {
      claims: normalizeClaims(
        payload,
        metadata.issuer,
        'OIDC ID token',
        this.groupsClaimName(),
      ),
      ...(authTime !== undefined ? { authTime } : {}),
    };
  }
}

/** Parse a stored step-up intent; null for anything malformed (fail closed). */
function parseStepUpIntent(
  value: Record<string, unknown> | null,
): OidcStepUpIntent | null {
  if (!value) return null;
  const { createdAt, expiresAt, transaction } = value;
  if (
    typeof createdAt !== 'number' ||
    typeof expiresAt !== 'number' ||
    !Number.isFinite(createdAt) ||
    !Number.isFinite(expiresAt)
  ) {
    return null;
  }
  try {
    return { createdAt, expiresAt, transaction: parseTransaction(transaction) };
  } catch {
    return null;
  }
}

/** What a session records when it starts an OIDC account link (server-side). */
interface OidcLinkIntent {
  transaction: OidcTransaction;
  createdAt: number;
  expiresAt: number;
}

/** Parse a stored link intent; null for anything malformed (fail closed). */
function parseLinkIntent(
  value: Record<string, unknown> | null,
): OidcLinkIntent | null {
  return parseStepUpIntent(value);
}

/**
 * The `resolveProfile` of `provisioning: 'existing-only'` (#5760): the exact
 * stored issuer/subject whose Profile has one active User, else `null`, which
 * rejects before any write. An app-supplied resolver may only narrow it.
 */
function existingOnlyProfileResolver(
  inner: OidcProfileResolver | undefined,
  autoLink: EmailAuthorityContext | null,
): OidcProfileResolver {
  return async (context) => {
    const { claims, db } = context;
    const identities = await OidcIdentityCollection.create({ db });
    const identity = await withSystemContext(() =>
      identities.findBySubject(claims.iss, claims.sub),
    );
    if (!identity) {
      // Unbound identity: refuse, unless the provider owns the email of
      // exactly one eligible account (#5849). The owner authorizer binds it.
      if (!autoLink) return null;
      const candidate = await findEmailAuthorityCandidate(context, autoLink);
      return candidate?.profile ?? null;
    }
    if (!identity.profileId) return null;
    const owners = await context.users.list({
      where: { profileId: identity.profileId },
      limit: 2,
    });
    if (owners.length !== 1 || !owners[0].isActive()) return null;
    // The provider must still vouch for the account's own address.
    if (
      claims.email_verified !== true ||
      !owners[0].email ||
      normalizeIdentityEmail(claims.email) !==
        normalizeIdentityEmail(owners[0].email)
    ) {
      return null;
    }
    const profile = await (await ProfileCollection.create({ db })).get(
      { id: identity.profileId },
      { cache: false },
    );
    if (!profile) return null;
    if (inner) {
      const chosen = await inner(context);
      if (chosen === null) return null;
      if (chosen !== undefined && chosen.id !== profile.id) return null;
    }
    return profile;
  };
}

/** What `existing-only` needs to link an unbound identity by email authority. */
interface EmailAuthorityContext {
  authority: OidcEmailAuthority;
  provider: { issuer: string; providerName: string };
  /** The app's own resolver, as `completeLink` applies it. */
  appResolveProfile?: OidcProfileResolver;
  /** The email exactly as the provider sent it, before canonicalization. */
  rawEmail?: string;
}

/**
 * The one account an unbound identity may be linked to by email authority
 * (#5849), or null (refuse; nothing is written here). Runs inside the
 * provisioning transaction, before any write, and again in the owner
 * authorizer, so it must stay read-only and idempotent. Every rule must hold:
 * the provider asserts a verified email and owns its domain; the address is the
 * unique global Person's and exactly one active person User's; the identity is
 * unbound and the User holds no other identity of this issuer; the app's
 * resolver (the hook `completeLink` applies) agrees.
 */
async function findEmailAuthorityCandidate(
  context: OidcProfileResolverContext,
  authority: EmailAuthorityContext,
): Promise<{ profile: Profile; user: User } | null> {
  const { claims, db } = context;
  if (claims.email_verified !== true || !claims.email) return null;
  // Printable ASCII only, checked on the claim as the provider sent it (the
  // resolver context already carries the canonical form): no whitespace
  // padding, and no lookalike that case folding could merge into another
  // account's key (Kelvin sign, fullwidth forms, ...).
  if (!/^[\x21-\x7e]+$/u.test(authority.rawEmail ?? claims.email)) return null;
  try {
    if (!authority.authority(claims, authority.provider)) return null;
  } catch {
    return null;
  }
  const email = normalizeIdentityEmail(claims.email);

  const identities = await OidcIdentityCollection.create({ db });
  const bound = await withSystemContext(() =>
    identities.findBySubject(claims.iss, claims.sub),
  );
  if (bound) return null;

  // Throws for a tenant-scoped, non-Person or duplicate match: all refuse.
  let profile: Profile | null;
  try {
    profile = await (
      await ProfileCollection.create({ db })
    ).findUniqueGlobalPersonByEmail(email);
  } catch {
    return null;
  }
  if (!profile?.id) return null;

  const owners = await context.users.list({
    where: { profileId: profile.id },
    limit: 2,
  });
  if (owners.length !== 1) return null;
  const user = owners[0];
  if (
    !user.isActive() ||
    !user.canHoldSession() ||
    user.retiredAt ||
    !user.email ||
    normalizeIdentityEmail(user.email) !== email
  ) {
    return null;
  }

  // One identity per issuer on an account.
  const held = await withSystemContext(() =>
    identities.findByProfile(profile.id as string),
  );
  if (held.some((identity) => identity.issuer === claims.iss)) return null;

  if (authority.appResolveProfile) {
    const chosen = await authority.appResolveProfile(context);
    if (chosen === null) return null;
    if (chosen !== undefined && chosen.id !== profile.id) return null;
  }
  return { profile, user };
}
