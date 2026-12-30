/**
 * SvelteKit integration for session management
 * @packageDocumentation
 *
 * @example
 * ```typescript
 * // hooks.server.ts
 * import { createSessionHandler } from '@happyvertical/smrt-users/sveltekit';
 * import { sequence } from '@sveltejs/kit/hooks';
 *
 * const sessionHandler = createSessionHandler({
 *   db: { type: 'postgres', url: process.env.DATABASE_URL }
 * });
 *
 * export const handle = sequence(sessionHandler);
 * ```
 */

// Consumers that import from this subpath (e.g.
// `@happyvertical/smrt-users/sveltekit`) typically do NOT also import the
// package root, so the root's `__smrt-register__` side effect never runs
// — and `SessionService` / `Session` would then evaluate their @smrt()
// decorators against an empty manifest, falling back to zero-field
// metadata (the original bug from issue #1132). Importing the registration
// shim here makes this subpath self-sufficient.
import '../__smrt-register__.js';

import { createLogger } from '@happyvertical/logger';
import type { SmrtClassOptions } from '@happyvertical/smrt-core';
import type {
  OidcProfileOwnerAuthorizer,
  OidcProfileResolver,
} from '../collections/UserCollection.js';
import {
  assertSessionTtlConfig,
  DEFAULT_SESSION_TTL,
  MAX_SESSION_COOKIE_MAX_AGE,
  SESSION_NEVER_EXPIRES,
  type SessionAuthMethod,
  type SessionTtl,
} from '../models/Session.js';
import type { LoginAuditSink } from '../services/LoginAttemptLimiter.js';
import {
  decodeOidcTransaction,
  encodeOidcTransaction,
  getUsersOidcConfig,
  type OidcEmailAuthority,
  type OidcLinkResult,
  type OidcLinkStart,
  OidcLoginError,
  type OidcLoginResult,
  OidcLoginService,
  type OidcProviderConfig,
  type OidcProviderResolutionOptions,
  OidcSignInRefusedError,
  type OidcTransaction,
  type ResolvedOidcProviderConfig,
  resolveOidcProviderConfig,
} from '../services/OidcLoginService.js';
import { withSessionPermissionContext } from '../services/SessionPermissionContext.js';
import {
  isBearerOnlySession,
  type SessionCookieInspection,
  SessionService,
} from '../services/SessionService.js';
import {
  type ApproveCliAuthRequestInput,
  TerminalAuthError,
  TerminalAuthRateLimitError,
  TerminalAuthService,
  type TerminalAuthServiceOptions,
} from '../services/TerminalAuthService.js';
import { dbCacheKey } from './db-cache-key.js';
import type { SessionLocals } from './types.js';

export {
  type AppResultContract,
  type AppResultMetadata,
  type CommandRequirements,
  canonicalizeDiscoveryArtifact,
  createDiscoveryConformanceArtifact,
  type DeclaredActionField,
  type DiscoveryArtifactIntegrity,
  DiscoveryArtifactValidationError,
  type DiscoveryConformanceArtifact,
  type DiscoveryPayload,
  deriveCommandRequirements,
  type JsonValue,
  SMRT_APP_RESULT_CONTRACT,
  SMRT_APP_RESULT_SCHEMA,
  SMRT_APP_RESULT_VERSION,
  SMRT_DISCOVERY_CONFORMANCE_ARTIFACT_SCHEMA,
  SMRT_DISCOVERY_CONFORMANCE_SCHEMA,
  SMRT_DISCOVERY_CONFORMANCE_VERSION,
  SMRT_MCP_RESULT_METADATA_KEY,
  validateDiscoveryConformanceArtifact,
} from '../app-contract.js';
export type {
  NormalizedOidcClaims,
  OidcProfileOwnerAuthorization,
  OidcProfileOwnerAuthorizer,
  OidcProfileOwnerAuthorizerContext,
  OidcProfileResolver,
  OidcProfileResolverContext,
} from '../collections/UserCollection.js';
export { DEFAULT_BEARER_ONLY_AUTH_METHODS } from '../models/Session.js';
export {
  MobileAuthError,
  type MobileAuthErrorCode,
  MobileAuthService,
  type MobileAuthServiceOptions,
  type MobileBootstrapContext,
  type MobileLoginContext,
  type MobileLogoutResult,
  type MobileRequestMeta,
  type MobileResolvedUser,
  type MobileTenantContext,
  readMobileBearerToken,
  validateMobileRedirectUri,
} from '../services/MobileAuthService.js';
export {
  isBearerOnlySession,
  type SessionCookieInspection,
  type SessionCookieParentInspection,
} from '../services/SessionService.js';
export {
  createDeviceCredentialHandlers,
  type DeviceCredentialHandlers,
} from './device-credential-handlers.js';
export {
  applyMobileCorsHeaders,
  type CreateMobileAuthHandlersOptions,
  type CreateMobileCorsHandleOptions,
  createMobileAuthHandlers,
  createMobileCorsHandle,
  createMobileCorsPreflightHandler,
  DEFAULT_MOBILE_ALLOWED_ORIGINS,
  isAllowedMobileOrigin,
  type MobileAuthHandlers,
  type MobileCorsOptions,
  type MobilePasswordSignInOptions,
  type MobileRequestEvent,
  type MobileRequestHandler,
  normalizeMobileAllowedOrigins,
  resolveMobileUploadDedupKey,
} from './mobile-handlers.js';
export {
  type CreatePasskeyCredentialHandlersOptions,
  createPasskeyCredentialHandlers,
  type PasskeyCredentialHandlers,
  type PasskeyRequestEvent,
} from './passkey-handlers.js';
export {
  type CreatePasswordCredentialHandlersOptions,
  createPasswordCredentialHandlers,
  type PasswordCredentialHandlers,
  type PasswordRequestEvent,
} from './password-handlers.js';
export {
  type CliResource,
  type CommandDefinition,
  type CommandKind,
  type CommandPolicyContext,
  type CommandScope,
  type CreateResourceListHandlerOptions,
  createResourceListHandler,
  InvalidBearerError,
  type ResolvedSession,
  type ResourceListResponseBody,
} from './resource-list-handler.js';
export { defaultSessionLocals, type SessionLocals } from './types.js';

const logger = createLogger({ level: 'info' });

/**
 * Options for session handler
 */
export interface SessionHandlerOptions extends SmrtClassOptions {
  /** Cookie name (default: 'sid') */
  cookieName?: string;
  /** Session TTL in seconds, or `'never'` (default: 7 days) */
  ttl?: SessionTtl;
  /**
   * Renew on use (default: false): extends the stored session like
   * `autoExtend` and re-sends the cookie, so an active browser stays signed
   * in. Pass the same cookie options the session was set with. The cookie is
   * re-sent at most hourly per session and process, with shorter intervals
   * for short handler lifetimes or session idle limits; layered sessions never.
   */
  renewOnUse?: boolean;
  /** Paths to skip session loading (e.g., '/api/health') */
  skipPaths?: string[];
  /** Whether to auto-extend sessions on each request (default: false) */
  autoExtend?: boolean;
  /**
   * Cookie domain (default: undefined, uses request domain). The session
   * handler only reads the cookie; this is consumed by `createSessionCookie`
   * / `destroySessionCookie` when the same options object is shared with them.
   */
  cookieDomain?: string;
  /** Cookie path (default: '/') */
  cookiePath?: string;
  /** Whether cookies are secure (default: true in production) */
  cookieSecure?: boolean;
  /** SameSite cookie attribute (default: 'lax') */
  cookieSameSite?: 'strict' | 'lax' | 'none';
  /** Whether to enter smrt-tenancy request context when tenant data exists */
  enterTenantContext?: boolean;
  /** Whether to enforce Postgres RLS via request-scoped transactions */
  postgresRls?: boolean;
  /**
   * Refuse bearer-only sessions when presented as a cookie (#6488):
   * - `true`: uses {@link isBearerOnlySession} (refuses `terminal`, `mobile`,
   *   `device-enrollment`, `data.bearerOnly === true`, and layered sessions
   *   whose parent matches).
   * - predicate: called with the stored session row (and parent row for a
   *   layered session) without recording activity; returning `true` or
   *   throwing ignores the cookie for this request.
   *
   * Refused cookies load as signed out while leaving both the stored session
   * row and the browser cookie untouched. `Authorization: Bearer` loading is
   * unaffected.
   */
  refuseCookieSessions?:
    | boolean
    | ((session: SessionCookieInspection) => boolean);
}

/** Apply the browser cookie policy before using a token to load a session. */
export async function shouldRefuseSessionCookie(
  service: Pick<SessionService, 'inspectSessionByToken'>,
  token: string,
  policy: SessionHandlerOptions['refuseCookieSessions'],
): Promise<boolean> {
  if (!policy) return false;
  const inspection = await service.inspectSessionByToken(token);
  if (!inspection) return false;
  if (policy === true) return isBearerOnlySession(inspection);
  try {
    return policy(inspection) === true;
  } catch (error) {
    logger.error('refuseCookieSessions predicate threw; refusing cookie', {
      error,
    });
    return true;
  }
}

/**
 * SvelteKit Handle type (minimal definition to avoid requiring @sveltejs/kit as dependency)
 */
type HandleInput = {
  event: {
    cookies: {
      get: (name: string) => string | undefined;
      set: (
        name: string,
        value: string,
        options: Record<string, unknown> & { path: string },
      ) => void;
      delete: (
        name: string,
        options: Record<string, unknown> & { path: string },
      ) => void;
    };
    locals: Partial<SessionLocals>;
    url: { pathname: string; protocol?: string };
    request: { headers: Headers };
  };
  resolve: (event: unknown) => Promise<Response>;
};

type Handle = (input: HandleInput) => Promise<Response>;

type SvelteKitRequestEvent = {
  cookies: HandleInput['event']['cookies'];
  getClientAddress?: () => string;
  locals?: Record<string, unknown>;
  params?: Record<string, string | undefined>;
  request: Request;
  url: URL;
};

type OidcProviderResolver =
  | string
  | ((event: SvelteKitRequestEvent) => string | undefined);

type OidcStringResolver<T> =
  | T
  | ((result: OidcLoginResult, event: SvelteKitRequestEvent) => T | Promise<T>);

export interface OidcSvelteKitOptions
  extends SmrtClassOptions,
    OidcProviderResolutionOptions {
  /** Optional fetch override for tests or custom runtimes. */
  fetch?: typeof fetch;
  /** JWT clock tolerance passed to jose. */
  clockTolerance?: number | string;
  /** Provider name, or a resolver. Defaults to event.params.provider. */
  provider?: OidcProviderResolver;
  /** Callback path used when provider.redirectUri is omitted. */
  callbackPath?: string | ((providerName: string) => string);
  /**
   * Path of the route that starts the login (the `createOidcLoginHandler`
   * route). Defaults to `/auth/<provider>/login`. Only used to derive the
   * IdP landing URL in {@link getOidcClientRegistration}.
   */
  loginPath?: string | ((providerName: string) => string);
  /** Query parameter used to preserve post-login redirects. */
  returnToParam?: string;
  /** Prefix for the temporary OIDC transaction cookie. */
  transactionCookiePrefix?: string;
  /** Temporary transaction cookie TTL in seconds. Default: 10 minutes. */
  transactionTtl?: number;
  /** Cookie path for the temporary OIDC transaction. */
  transactionCookiePath?: string;
  /** Secure flag for the temporary OIDC transaction cookie. */
  transactionCookieSecure?: boolean;
  /** SameSite value for the temporary OIDC transaction cookie. */
  transactionCookieSameSite?: 'strict' | 'lax' | 'none';
  /** HMAC secret for transaction cookie integrity. Defaults to clientSecret. */
  transactionCookieSecret?: string;
  /** Session cookie name. Defaults to sid. */
  sessionCookieName?: string;
  /** Session cookie path. Defaults to /. */
  sessionCookiePath?: string;
  /** Secure flag for the session cookie. Defaults to true on HTTPS. */
  sessionCookieSecure?: boolean;
  /** SameSite value for the session cookie. */
  sessionCookieSameSite?: 'strict' | 'lax' | 'none';
  /** Session TTL in seconds or `'never'`. Defaults to the package default. */
  sessionTtl?: SessionTtl;
  /** Optional tenant to bind to the session. */
  tenantId?: OidcStringResolver<string | null | undefined>;
  /**
   * Resolve or reject the canonical Profile after validated claims and before
   * User/session creation. The resolver runs inside the provisioning
   * transaction and may be retried after a concurrent unique-key race.
   */
  resolveProfile?: OidcProfileResolver;
  /**
   * Explicitly authorize a first issuer/subject binding to a pre-provisioned
   * canonical Profile and its existing owner. SMRT revalidates both records
   * in the provisioning transaction before identity or session creation.
   */
  authorizeProfileOwner?: OidcProfileOwnerAuthorizer;
  /**
   * `'existing-only'` signs in only an exact stored issuer/subject for an
   * existing active User and rejects anything else before any write (#5760).
   * Default `'open'` keeps the provisioning rules.
   */
  provisioning?: 'open' | 'existing-only';
  /**
   * With `provisioning: 'existing-only'`, link an unbound identity to the one
   * existing account whose email the provider owns (#5849). Default
   * `'provider-authoritative'` (Google only); `false` disables it; a function
   * names the providers and domains this app trusts. Never creates an account.
   */
  emailAuthority?: 'provider-authoritative' | false | OidcEmailAuthority;
  /** Sink for the email-authority link event; `false` disables it. */
  audit?: LoginAuditSink | false;
  /** Redirect target after successful callback. */
  successRedirect?: OidcStringResolver<string>;
  /** Redirect target after failed callback. If omitted, failures return 401. */
  failureRedirect?:
    | string
    | ((error: unknown, event: SvelteKitRequestEvent) => string);
}

/** URLs to register with the IdP for one SMRT OIDC client. */
export interface OidcClientRegistration {
  providerName: string;
  /** Callback URL: register as the client's allowed redirect URL. */
  redirectUri: string;
  /**
   * Login start URL: register as the client's landing / initiate-login URL
   * (Kanidm `set-landing-url`). The IdP links its app tile here, so a user
   * whose pending authorization the IdP discarded can resume sign-in.
   */
  landingUrl: string;
}

export interface BeginOidcLoginResult {
  providerName: string;
  transaction: OidcTransaction;
  url: URL;
}

export interface CompleteOidcLoginResult extends OidcLoginResult {
  providerName: string;
  returnTo?: string;
  /** Row id of the new session. The bearer is only in the cookie. */
  sessionId: string;
}

/**
 * Longest wait between two renewals of one session's cookie. A short lifetime
 * waits a tenth of itself, so an active browser never outlives its cookie.
 */
const COOKIE_RENEW_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Creates a SvelteKit handle hook for session management.
 *
 * This hook:
 * 1. Reads the session cookie
 * 2. Loads session context (user + permissions) if valid
 * 3. Populates event.locals with user, permissions, tenantId, sessionId
 * 4. Optionally extends session on each request
 *
 * @example
 * ```typescript
 * // hooks.server.ts
 * import { createSessionHandler } from '@happyvertical/smrt-users/sveltekit';
 *
 * const sessionHandler = createSessionHandler({
 *   db: { type: 'sqlite', url: 'app.db' },
 *   cookieName: 'sid',
 *   ttl: 7 * 24 * 60 * 60, // 7 days
 *   skipPaths: ['/api/health', '/api/public'],
 * });
 *
 * export const handle = sessionHandler;
 * // Or with sequence:
 * // export const handle = sequence(sessionHandler, otherHandler);
 * ```
 */
export function createSessionHandler(options: SessionHandlerOptions): Handle {
  const cookieName = options.cookieName ?? 'sid';
  const ttl = options.ttl === undefined ? DEFAULT_SESSION_TTL : options.ttl;
  // Here, not in the lazy service: its failure would read as "signed out".
  assertSessionTtlConfig(ttl, 'ttl');
  const skipPaths = options.skipPaths ?? [];

  // When each session's cookie was last re-sent by this process. Re-sending on
  // every response would widen the race with a tenant switch or sign-out.
  const renewedCookies = new Map<string, number>();
  const handlerRenewInterval =
    ttl === 'never'
      ? COOKIE_RENEW_INTERVAL_MS
      : Math.min(COOKIE_RENEW_INTERVAL_MS, ttl * 100);
  const cookieDue = (
    id: string,
    idleSeconds: number | null = null,
  ): boolean => {
    const renewInterval =
      idleSeconds === null
        ? handlerRenewInterval
        : Math.min(handlerRenewInterval, idleSeconds * 100);
    const now = Date.now();
    if (now - (renewedCookies.get(id) ?? 0) < renewInterval) {
      return false;
    }
    if (renewedCookies.size >= 10_000) renewedCookies.clear();
    renewedCookies.set(id, now);
    return true;
  };

  // Lazy-initialized session service
  let sessionService: SessionService | null = null;

  const getSessionService = async (): Promise<SessionService> => {
    if (!sessionService) {
      sessionService = await SessionService.create({
        ...options,
        defaultTTL: ttl,
        autoExtend:
          options.renewOnUse === true || (options.autoExtend ?? false),
      });
    }
    return sessionService;
  };

  return async ({ event, resolve }) => {
    // Initialize locals with defaults (use property assignment for type safety)
    event.locals.user = null;
    event.locals.membership = null;
    event.locals.permissions = [];
    event.locals.tenantId = null;
    event.locals.sessionId = null;
    event.locals.authMethod = null;
    event.locals.sessionParent = null;

    // Skip session loading for certain paths
    if (skipPaths.some((path) => event.url.pathname.startsWith(path))) {
      return resolve(event);
    }

    // The cookie carries the bearer token; `locals.sessionId` is the row id.
    const sessionToken = event.cookies.get(cookieName);
    if (!sessionToken && !options.postgresRls) {
      return resolve(event);
    }

    // Only session/context initialisation failures are handled here (#3377).
    // Once the downstream chain has started, its errors — including SvelteKit
    // `redirect()` thrown by a later handle — propagate unchanged, so the
    // chain runs exactly once and never outside the session/tenant context.
    let resolveStarted = false;
    try {
      const service = await getSessionService();
      let effectiveSessionToken = sessionToken;
      if (
        effectiveSessionToken &&
        options.refuseCookieSessions &&
        (await shouldRefuseSessionCookie(
          service,
          effectiveSessionToken,
          options.refuseCookieSessions,
        ))
      ) {
        if (!options.postgresRls) {
          resolveStarted = true;
          return resolve(event);
        }
        effectiveSessionToken = undefined;
      }
      return await withSessionPermissionContext(
        {
          ...options,
          enterTenantContext: options.enterTenantContext,
          postgresRls: options.postgresRls,
          sessionToken: effectiveSessionToken,
          sessionService: service,
        },
        async (context) => {
          if (context.session) {
            event.locals.user = context.user;
            event.locals.membership = context.membership ?? null;
            event.locals.permissions = context.permissions;
            event.locals.tenantId = context.tenantId;
            event.locals.sessionId = context.sessionId;
            event.locals.authMethod = context.session.authMethod ?? null;
            event.locals.sessionParent = context.session.parent ?? null;
          }

          // Before `resolve`, so a sign-out or tenant switch downstream wins.
          let renewed = false;
          const { expiresAt, idleSeconds, parent } = context.session ?? {};
          if (
            options.renewOnUse === true &&
            effectiveSessionToken &&
            context.sessionId &&
            expiresAt &&
            !parent &&
            cookieDue(context.sessionId, idleSeconds)
          ) {
            event.cookies.set(cookieName, effectiveSessionToken, {
              path: options.cookiePath ?? '/',
              domain: options.cookieDomain,
              httpOnly: true,
              secure: options.cookieSecure ?? event.url.protocol === 'https:',
              sameSite: options.cookieSameSite ?? 'lax',
              maxAge: cookieMaxAgeUntil(expiresAt),
            });
            renewed = true;
          }

          resolveStarted = true;
          const response = await resolve(event);
          if (!renewed || !context.sessionId) return response;
          // Revoked or rotated while this request ran (here or in another
          // request): never hand the dead token back to the browser. A failed
          // check drops the renewal too.
          const live = await service
            .isSessionLive(context.sessionId)
            .catch(() => false);
          return live
            ? response
            : withoutSetCookie(
                response,
                `${cookieName}=${effectiveSessionToken};`,
              );
        },
      );
    } catch (error) {
      if (resolveStarted) {
        throw error;
      }

      logger.error('Session or request context initialization error', {
        error,
      });

      if (options.postgresRls) {
        return new Response('Internal Server Error', { status: 500 });
      }

      return resolve(event);
    }
  };
}

/**
 * Options for creating a session cookie
 */
export interface CreateSessionCookieOptions {
  /** Session TTL in seconds, or `'never'` (default: 7 days) */
  ttl?: SessionTtl;
  /** User agent string */
  userAgent?: string;
  /** Client IP address */
  ipAddress?: string;
  /** Custom session data */
  data?: Record<string, unknown>;
  /**
   * How the session was established (#2944). Login helpers in this package
   * set it (`oidc`, `pin`, …); hosts minting cookies for their own flows
   * should pass their own value so gates can tell channels apart.
   */
  authMethod?: SessionAuthMethod | null;
  /** Parent session for a layered session (#3276). */
  parentSessionId?: string | null;
}

/** `response` without the `Set-Cookie` headers starting with `prefix`. */
function withoutSetCookie(response: Response, prefix: string): Response {
  const cookies = response.headers.getSetCookie();
  const kept = cookies.filter((cookie) => !`${cookie};`.startsWith(prefix));
  if (kept.length === cookies.length) return response;
  const headers = new Headers(response.headers);
  headers.delete('set-cookie');
  for (const cookie of kept) headers.append('set-cookie', cookie);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** Seconds until `expiresAt`, within what browsers keep a cookie. */
function cookieMaxAgeUntil(expiresAt: Date | string): number {
  const left = Math.round((new Date(expiresAt).getTime() - Date.now()) / 1000);
  return Math.min(MAX_SESSION_COOKIE_MAX_AGE, Math.max(0, left));
}

// Store for session service instances (keyed by db identity/config and lifetime)
const sessionServiceCache = new Map<string, SessionService>();

/**
 * Get or create a cached session service instance
 */
async function getOrCreateSessionService(
  options: SmrtClassOptions,
  ttl: SessionTtl,
): Promise<SessionService> {
  // Live handles by identity, config by value (#6120), plus lifetime (#6027).
  const cacheKey = `${dbCacheKey(options.db) ?? ''}|${ttl}`;

  let service = sessionServiceCache.get(cacheKey);
  if (!service) {
    service = await SessionService.create({
      ...options,
      defaultTTL: ttl,
    });
    sessionServiceCache.set(cacheKey, service);
  }
  return service;
}

/**
 * Helper to create a session and set the cookie after login.
 *
 * @example
 * ```typescript
 * // +page.server.ts
 * import { createSessionCookie } from '@happyvertical/smrt-users/sveltekit';
 * import { redirect } from '@sveltejs/kit';
 *
 * export const actions = {
 *   login: async (event) => {
 *     // Validate credentials...
 *     const user = await validateLogin(email, password);
 *
 *     await createSessionCookie(event, user.id, tenantId, {
 *       db: { type: 'sqlite', url: 'app.db' },
 *       ipAddress: event.getClientAddress(),
 *       userAgent: event.request.headers.get('user-agent') ?? '',
 *     });
 *
 *     throw redirect(303, '/dashboard');
 *   }
 * };
 * ```
 */
export async function createSessionCookie(
  event: HandleInput['event'],
  userId: string,
  tenantId: string | undefined,
  options: SmrtClassOptions &
    CreateSessionCookieOptions & {
      cookieName?: string;
      cookiePath?: string;
      cookieDomain?: string;
      cookieSecure?: boolean;
      cookieSameSite?: 'strict' | 'lax' | 'none';
    },
): Promise<string> {
  const cookieName = options.cookieName ?? 'sid';
  const ttl = options.ttl ?? DEFAULT_SESSION_TTL;
  const cookiePath = options.cookiePath ?? '/';
  const cookieSameSite = options.cookieSameSite ?? 'lax';
  const cookieSecure = options.cookieSecure ?? event.url.protocol === 'https:';

  const service = await getOrCreateSessionService(options, ttl);

  const { sessionId, token } = await service.createSession(userId, tenantId, {
    ttl,
    userAgent: options.userAgent,
    ipAddress: options.ipAddress,
    data: options.data,
    authMethod: options.authMethod,
    parentSessionId: options.parentSessionId,
  });

  event.cookies.set(cookieName, token, {
    path: cookiePath,
    // undefined => SvelteKit scopes the cookie to the request host.
    domain: options.cookieDomain,
    httpOnly: true,
    secure: cookieSecure,
    sameSite: cookieSameSite,
    // Browsers cap cookies; `renewOnUse` keeps re-sending this one.
    maxAge: ttl === SESSION_NEVER_EXPIRES ? MAX_SESSION_COOKIE_MAX_AGE : ttl,
  });

  return sessionId;
}

/**
 * Helper to destroy a session and delete the cookie on logout.
 *
 * @example
 * ```typescript
 * // +page.server.ts
 * import { destroySessionCookie } from '@happyvertical/smrt-users/sveltekit';
 * import { redirect } from '@sveltejs/kit';
 *
 * export const actions = {
 *   logout: async (event) => {
 *     await destroySessionCookie(event, {
 *       db: { type: 'sqlite', url: 'app.db' }
 *     });
 *     throw redirect(303, '/');
 *   }
 * };
 * ```
 */
export async function destroySessionCookie(
  event: HandleInput['event'],
  options: SmrtClassOptions & {
    cookieName?: string;
    cookiePath?: string;
    cookieDomain?: string;
    ttl?: SessionTtl;
  },
): Promise<void> {
  const cookieName = options.cookieName ?? 'sid';
  const cookiePath = options.cookiePath ?? '/';
  const ttl = options.ttl ?? DEFAULT_SESSION_TTL;

  const sessionToken = event.cookies.get(cookieName);

  if (sessionToken) {
    try {
      const service = await getOrCreateSessionService(options, ttl);
      await service.destroySessionByToken(sessionToken);
    } catch (error) {
      // Log but don't fail - cookie will be deleted regardless
      logger.error('Session destruction error', { error });
    }
  }

  // A cookie set with a domain must be cleared with the same domain attribute.
  event.cookies.delete(cookieName, {
    path: cookiePath,
    domain: options.cookieDomain,
  });
}

/**
 * Helper to switch tenant context for the current session.
 *
 * Returns `false` without switching when there is no session, or — fail-closed
 * (#1400) — when the session's user is not an active member of `tenantId`. The
 * target tenant id is therefore safe to take straight from untrusted form data,
 * but callers MUST honour the boolean result rather than assuming success.
 *
 * ROTATION (#1354 follow-up): a successful switch into a non-null
 * tenant mints a fresh session and revokes the old one. This helper transparently
 * re-sets the session COOKIE to the new token (same flags), so the old cookie
 * value stops working. A `null` clear leaves the session and cookie unchanged.
 *
 * @example
 * ```typescript
 * // +page.server.ts
 * import { switchSessionTenant } from '@happyvertical/smrt-users/sveltekit';
 * import { fail } from '@sveltejs/kit';
 *
 * export const actions = {
 *   switchTenant: async (event) => {
 *     const data = await event.request.formData();
 *     const tenantId = data.get('tenantId') as string;
 *
 *     const switched = await switchSessionTenant(event, tenantId, {
 *       db: { type: 'sqlite', url: 'app.db' }
 *     });
 *     if (!switched) {
 *       return fail(403, { error: 'Not a member of that tenant.' });
 *     }
 *
 *     return { success: true };
 *   }
 * };
 * ```
 */
export async function switchSessionTenant(
  event: HandleInput['event'],
  tenantId: string | null,
  options: SmrtClassOptions & {
    cookieName?: string;
    cookiePath?: string;
    cookieDomain?: string;
    cookieSecure?: boolean;
    cookieSameSite?: 'strict' | 'lax' | 'none';
    ttl?: SessionTtl;
  },
): Promise<boolean> {
  const cookieName = options.cookieName ?? 'sid';
  const ttl = options.ttl ?? DEFAULT_SESSION_TTL;

  const sessionToken = event.cookies.get(cookieName);
  if (!sessionToken) return false;

  const service = await getOrCreateSessionService(options, ttl);
  const sessionId = await service.findLiveSessionIdByToken(sessionToken);
  if (!sessionId) return false;
  const result = await service.switchTenant(sessionId, tenantId);

  // On rotation the old session is revoked; give the cookie the new token so
  // the previous cookie value can no longer be replayed. Preserve cookie flags.
  if (result.rotated && result.token) {
    const cookiePath = options.cookiePath ?? '/';
    const cookieSameSite = options.cookieSameSite ?? 'lax';
    const cookieSecure =
      options.cookieSecure ?? event.url.protocol === 'https:';
    // Match the cookie lifetime to the rotated session's ACTUAL expiry rather
    // than the request `ttl` — a cached SessionService (keyed on db config only)
    // may have been created with a different defaultTTL, so `ttl` here can
    // diverge from the session the service actually minted.
    const maxAge = result.session
      ? cookieMaxAgeUntil(result.session.expiresAt)
      : ttl === SESSION_NEVER_EXPIRES
        ? MAX_SESSION_COOKIE_MAX_AGE
        : ttl;

    event.cookies.set(cookieName, result.token, {
      path: cookiePath,
      // undefined => SvelteKit scopes the cookie to the request host.
      domain: options.cookieDomain,
      httpOnly: true,
      secure: cookieSecure,
      sameSite: cookieSameSite,
      maxAge,
    });
  }

  return result.switched;
}

/**
 * The tenant `userId` last switched into via {@link switchSessionTenant} (or
 * `SessionService.switchTenant`), for an app's post-sign-in step to resume
 * (#5358). Works while the session is tenantless. Returns `null` unless the user
 * still holds an ACTIVE membership there and the tenant is ACTIVE. It grants
 * nothing: pass the result to {@link switchSessionTenant}, which runs the normal
 * membership checks. Opt-in; apps that never call it behave as before.
 *
 * @example
 * ```typescript
 * const last = await lastActiveTenantFor(locals.user.id, { db });
 * if (last) await switchSessionTenant(event, last, { db });
 * ```
 */
export async function lastActiveTenantFor(
  userId: string,
  options: SmrtClassOptions & { ttl?: SessionTtl },
): Promise<string | null> {
  const service = await getOrCreateSessionService(
    options,
    options.ttl ?? DEFAULT_SESSION_TTL,
  );
  return service.lastActiveTenantFor(userId);
}

function getOidcProviderName(
  event: SvelteKitRequestEvent,
  options: OidcSvelteKitOptions,
): string | undefined {
  if (typeof options.provider === 'function') {
    return options.provider(event);
  }

  return options.provider ?? event.params?.provider ?? options.defaultProvider;
}

function getOidcTransactionCookieName(
  providerName: string,
  options: OidcSvelteKitOptions,
): string {
  const prefix = options.transactionCookiePrefix ?? 'smrt_oidc';
  const safeProvider = providerName.replace(/[^a-z0-9_-]/giu, '_');
  return `${prefix}_${safeProvider}`;
}

function useSecureCookie(
  event: SvelteKitRequestEvent,
  explicit?: boolean,
): boolean {
  return explicit ?? event.url.protocol === 'https:';
}

function resolveCallbackPath(
  providerName: string,
  options: OidcSvelteKitOptions,
): string {
  if (typeof options.callbackPath === 'function') {
    return options.callbackPath(providerName);
  }

  return options.callbackPath ?? `/auth/${providerName}/callback`;
}

function resolveLoginPath(
  providerName: string,
  options: OidcSvelteKitOptions,
): string {
  if (typeof options.loginPath === 'function') {
    return options.loginPath(providerName);
  }

  return options.loginPath ?? `/auth/${providerName}/login`;
}

function resolveProviderWithRedirectUri(
  event: SvelteKitRequestEvent,
  providerName: string,
  provider: OidcProviderConfig,
  options: OidcSvelteKitOptions,
): ResolvedOidcProviderConfig {
  return {
    ...provider,
    redirectUri:
      provider.redirectUri ??
      new URL(
        resolveCallbackPath(providerName, options),
        event.url.origin,
      ).toString(),
  };
}

function createOidcService(
  event: SvelteKitRequestEvent,
  options: OidcSvelteKitOptions,
): OidcLoginService {
  const providerName = getOidcProviderName(event, options);
  const resolved = resolveOidcProviderConfig(providerName, options);
  const provider = resolveProviderWithRedirectUri(
    event,
    resolved.providerName,
    resolved.provider,
    options,
  );

  return new OidcLoginService({
    ...options,
    provider,
    providerName: resolved.providerName,
  });
}

function getReturnTo(
  event: SvelteKitRequestEvent,
  options: OidcSvelteKitOptions,
): string | undefined {
  const param = options.returnToParam ?? 'returnTo';
  return getLocalReturnTo(event.url.searchParams.get(param));
}

/** Any fixed origin: only used to see whether a return target leaves it. */
const RETURN_TO_BASE = 'https://return-to.invalid';

/**
 * The path, query and hash a browser would open, or undefined when it would
 * leave this origin. Resolved rather than matched by prefix: browsers read a
 * backslash as a slash and drop tabs and newlines.
 */
function getLocalReturnTo(
  returnTo: string | null | undefined,
): string | undefined {
  if (!returnTo?.startsWith('/')) return undefined;
  let url: URL;
  try {
    url = new URL(returnTo, RETURN_TO_BASE);
  } catch {
    return undefined;
  }
  // `/.//host` stays here, but its normalised path would not.
  if (url.origin !== RETURN_TO_BASE || url.pathname.startsWith('//')) {
    return undefined;
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

function getTransactionCookieSameSite(
  event: SvelteKitRequestEvent,
  options: OidcSvelteKitOptions,
): 'strict' | 'lax' | 'none' {
  if (options.transactionCookieSameSite) {
    return options.transactionCookieSameSite;
  }

  return useSecureCookie(event, options.transactionCookieSecure)
    ? 'none'
    : 'lax';
}

function getTransactionCookieSecret(
  provider: ResolvedOidcProviderConfig,
  options: OidcSvelteKitOptions,
): string | undefined {
  const secret = options.transactionCookieSecret ?? provider.clientSecret;
  return secret && secret.length > 0 ? secret : undefined;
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

async function signTransactionPayload(
  payload: string,
  secret: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { hash: 'SHA-256', name: 'HMAC' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(payload),
  );
  return bytesToBase64Url(new Uint8Array(signature));
}

function timingSafeEqual(left: string, right: string): boolean {
  const leftBytes = new TextEncoder().encode(left);
  const rightBytes = new TextEncoder().encode(right);
  let diff = leftBytes.length ^ rightBytes.length;
  const length = Math.max(leftBytes.length, rightBytes.length);

  for (let index = 0; index < length; index += 1) {
    diff |= (leftBytes[index] ?? 0) ^ (rightBytes[index] ?? 0);
  }

  return diff === 0;
}

async function encodeOidcTransactionCookie(
  transaction: OidcTransaction,
  secret?: string,
): Promise<string> {
  const payload = encodeOidcTransaction(transaction);
  if (!secret) return payload;

  const signature = await signTransactionPayload(payload, secret);
  return `${payload}.${signature}`;
}

async function decodeOidcTransactionCookie(
  value: string,
  secret?: string,
): Promise<OidcTransaction> {
  if (!secret) return decodeOidcTransaction(value);

  const separatorIndex = value.lastIndexOf('.');
  if (separatorIndex < 0) {
    throw new OidcLoginError('Invalid OIDC login transaction signature.');
  }

  const payload = value.slice(0, separatorIndex);
  const signature = value.slice(separatorIndex + 1);
  const expectedSignature = await signTransactionPayload(payload, secret);
  if (!timingSafeEqual(signature, expectedSignature)) {
    throw new OidcLoginError('Invalid OIDC login transaction signature.');
  }

  return decodeOidcTransaction(payload);
}

function getTransactionTtl(options: OidcSvelteKitOptions): number {
  return (
    options.transactionTtl ?? getUsersOidcConfig().transactionTtl ?? 10 * 60
  );
}

async function resolveTenantId(
  result: OidcLoginResult,
  event: SvelteKitRequestEvent,
  options: OidcSvelteKitOptions,
): Promise<string | null | undefined> {
  if (typeof options.tenantId === 'function') {
    return options.tenantId(result, event);
  }

  return options.tenantId;
}

function redirectResponse(location: string | URL): Response {
  return new Response(null, {
    headers: { location: location.toString() },
    status: 303,
  });
}

function failureResponse(error: unknown): Response {
  // An allowlist refusal (#6060) is its own, equally generic, 403: it names
  // neither the entry nor the claim that failed.
  if (error instanceof OidcSignInRefusedError) {
    return new Response('This account is not permitted to sign in.', {
      status: 403,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }
  // The callback is unauthenticated. Provisioning and resolver errors can
  // contain emails, Profile IDs, tenancy state, or database details; expose
  // the full Error only through the server-side failureRedirect callback.
  return new Response('OIDC login failed.', {
    status: 401,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
    },
  });
}

function resolveSuccessRedirect(
  result: CompleteOidcLoginResult,
  event: SvelteKitRequestEvent,
  options: OidcSvelteKitOptions,
): string | Promise<string> {
  if (typeof options.successRedirect === 'function') {
    return options.successRedirect(result, event);
  }

  return options.successRedirect ?? result.returnTo ?? '/';
}

function resolveFailureRedirect(
  error: unknown,
  event: SvelteKitRequestEvent,
  options: OidcSvelteKitOptions,
): string | undefined {
  if (!options.failureRedirect) return undefined;

  if (typeof options.failureRedirect === 'function') {
    return options.failureRedirect(error, event);
  }

  return options.failureRedirect;
}

/**
 * Start an OIDC login from a SvelteKit route.
 *
 * Sets a short-lived, HTTP-only transaction cookie containing state, nonce,
 * and PKCE verifier, then returns the provider authorization URL.
 */
export async function beginOidcLogin(
  event: SvelteKitRequestEvent,
  options: OidcSvelteKitOptions,
): Promise<BeginOidcLoginResult> {
  const service = createOidcService(event, options);
  const transaction = service.createTransaction(getReturnTo(event, options));
  const result = await service.createAuthorizationUrl({ transaction });

  event.cookies.set(
    getOidcTransactionCookieName(service.providerName, options),
    await encodeOidcTransactionCookie(
      transaction,
      getTransactionCookieSecret(service.provider, options),
    ),
    {
      httpOnly: true,
      maxAge: getTransactionTtl(options),
      path: options.transactionCookiePath ?? '/',
      sameSite: getTransactionCookieSameSite(event, options),
      secure: useSecureCookie(event, options.transactionCookieSecure),
    },
  );

  return {
    providerName: service.providerName,
    transaction,
    url: result.url,
  };
}

/**
 * Complete an OIDC callback, create or update the SMRT user/profile, and set
 * the session cookie.
 */
export async function completeOidcLogin(
  event: SvelteKitRequestEvent,
  options: OidcSvelteKitOptions,
): Promise<CompleteOidcLoginResult> {
  const service = createOidcService(event, options);
  const cookieName = getOidcTransactionCookieName(
    service.providerName,
    options,
  );
  const cookiePath = options.transactionCookiePath ?? '/';

  try {
    const rawTransaction = event.cookies.get(cookieName);
    if (!rawTransaction) {
      throw new OidcLoginError('Missing OIDC login transaction cookie.');
    }

    const decodedTransaction = await decodeOidcTransactionCookie(
      rawTransaction,
      getTransactionCookieSecret(service.provider, options),
    );
    const transaction = {
      ...decodedTransaction,
      returnTo: getLocalReturnTo(decodedTransaction.returnTo),
    };
    const ttl = getTransactionTtl(options);
    if (Date.now() - transaction.createdAt > ttl * 1000) {
      throw new OidcLoginError('OIDC login transaction has expired.');
    }

    const result = await service.completeLogin(event.url, transaction);
    const tenantId = await resolveTenantId(result, event, options);
    const sessionId = await createSessionCookie(
      event as unknown as HandleInput['event'],
      result.user.id as string,
      tenantId ?? undefined,
      {
        ...options,
        cookieName: options.sessionCookieName,
        cookiePath: options.sessionCookiePath,
        cookieSameSite: options.sessionCookieSameSite,
        cookieSecure: useSecureCookie(event, options.sessionCookieSecure),
        authMethod: 'oidc',
        data: {
          oidcIssuer: result.claims.iss,
          oidcProvider: service.providerName,
        },
        ipAddress: event.getClientAddress?.(),
        ttl: options.sessionTtl,
        userAgent: event.request.headers.get('user-agent') ?? undefined,
      },
    );

    return {
      ...result,
      providerName: service.providerName,
      returnTo: transaction.returnTo,
      sessionId,
    };
  } finally {
    event.cookies.delete(cookieName, { path: cookiePath });
  }
}

/**
 * Start connecting the provider account to the signed-in person (#5760). The
 * transaction is recorded on `sessionId` server-side (see
 * `OidcLoginService.beginLink`); the host redirects to the returned URL and
 * must call this from a POST so it cannot be started cross-site.
 */
export async function beginOidcLink(
  event: SvelteKitRequestEvent,
  options: OidcSvelteKitOptions,
  input: { sessionId: string },
): Promise<OidcLinkStart> {
  return createOidcService(event, options).beginLink(input);
}

/**
 * Finish an account link on the callback (#5760): the intent comes from the
 * signed-in session, never from a cookie or a query parameter. Mints no
 * session. Throws `OidcLinkError` for every refusal.
 */
export async function completeOidcLink(
  event: SvelteKitRequestEvent,
  options: OidcSvelteKitOptions,
  input: { sessionId: string },
): Promise<OidcLinkResult> {
  return createOidcService(event, options).completeLink({
    sessionId: input.sessionId,
    callbackUrl: event.url,
  });
}

/**
 * Derive the URLs an IdP client registration must carry for this app, from the
 * same options the login and callback handlers use.
 *
 * Register `redirectUri` as the allowed redirect URL and `landingUrl` as the
 * client's landing URL. Kanidm discards a pending authorization whenever the
 * user detours through its own login page (for example "Return to Login"
 * after a mistyped password) and then lands the user in its apps panel; the
 * landing URL is the only way back, so it must start the app's login rather
 * than open its signed-out home page.
 *
 * @example
 * ```typescript
 * const { redirectUri, landingUrl } = getOidcClientRegistration(
 *   'https://app.example.com',
 *   { provider: 'kanidm' },
 * );
 * // kanidm system oauth2 add-redirect-url <client> <redirectUri>
 * // kanidm system oauth2 set-landing-url <client> <landingUrl>
 * ```
 */
export function getOidcClientRegistration(
  origin: string | URL,
  options: Omit<OidcSvelteKitOptions, 'provider'> & { provider?: string } = {},
): OidcClientRegistration {
  const resolved = resolveOidcProviderConfig(options.provider, options);
  const baseOrigin = new URL(origin).origin;

  return {
    providerName: resolved.providerName,
    redirectUri:
      resolved.provider.redirectUri ??
      new URL(
        resolveCallbackPath(resolved.providerName, options),
        baseOrigin,
      ).toString(),
    landingUrl: new URL(
      resolveLoginPath(resolved.providerName, options),
      baseOrigin,
    ).toString(),
  };
}

/**
 * Create a SvelteKit GET handler that redirects to an OIDC provider.
 *
 * @example
 * ```typescript
 * // src/routes/auth/[provider]/login/+server.ts
 * import { createOidcLoginHandler } from '@happyvertical/smrt-users/sveltekit';
 *
 * export const GET = createOidcLoginHandler({
 *   db: { type: 'postgres', url: process.env.DATABASE_URL! },
 * });
 * ```
 *
 * Register this route as the IdP client's landing URL; see
 * {@link getOidcClientRegistration}.
 */
export function createOidcLoginHandler(options: OidcSvelteKitOptions) {
  return async (event: SvelteKitRequestEvent): Promise<Response> => {
    const { url } = await beginOidcLogin(event, options);
    return redirectResponse(url);
  };
}

/**
 * Create a SvelteKit GET handler for the provider callback.
 */
export function createOidcCallbackHandler(options: OidcSvelteKitOptions) {
  return async (event: SvelteKitRequestEvent): Promise<Response> => {
    try {
      const result = await completeOidcLogin(event, options);
      const redirectTo = await resolveSuccessRedirect(result, event, options);
      return redirectResponse(redirectTo);
    } catch (error) {
      const failureRedirect = resolveFailureRedirect(error, event, options);
      if (failureRedirect) return redirectResponse(failureRedirect);
      return failureResponse(error);
    }
  };
}

// ---------------------------------------------------------------------------
// Terminal / CLI device-code auth
// ---------------------------------------------------------------------------

/** Cached TerminalAuthService instances keyed by options identity. */
const terminalAuthServiceCache = new Map<string, TerminalAuthService>();

function terminalAuthCacheKey(options: TerminalAuthServiceOptions): string {
  return JSON.stringify({
    db: dbCacheKey(options.db),
    cookie: options.sessionCookieName,
    prefix: options.userCodePrefix,
    reqTtl: options.requestTtlSeconds,
    sessTtl: options.sessionTtlSeconds,
    maxSessTtl: options.maxSessionTtlSeconds,
    poll: options.pollIntervalSeconds,
    path: options.verificationPath,
    autoExtend: options.sessionAutoExtend,
    maxAttempts: options.maxApproveAttempts,
    attemptWindow: options.approveAttemptWindowSeconds,
  });
}

async function getOrCreateTerminalAuthService(
  options: TerminalAuthServiceOptions,
): Promise<TerminalAuthService> {
  const key = terminalAuthCacheKey(options);
  let service = terminalAuthServiceCache.get(key);
  if (!service) {
    service = await TerminalAuthService.create(options);
    terminalAuthServiceCache.set(key, service);
  }
  return service;
}

/**
 * Pull `Bearer <token>` out of an `Authorization` header. Returns `null` if
 * the header is missing or malformed.
 */
export function parseBearerToken(authorization: string | null): string | null {
  const match = authorization?.match(/^Bearer\s+(.+)$/iu);
  return match?.[1]?.trim() || null;
}

/** Options for the terminal-auth start handler. */
export interface CreateTerminalAuthStartHandlerOptions
  extends TerminalAuthServiceOptions {
  /**
   * Override the verification origin returned to the CLI (e.g. when the
   * public origin differs from the request origin behind a proxy). Defaults
   * to `event.url.origin`.
   */
  verificationOrigin?: string | ((event: SvelteKitRequestEvent) => string);
}

/**
 * Create a SvelteKit POST handler that starts a new terminal-auth request.
 * Mount under `/api/cli/auth/start/+server.ts`:
 *
 * ```ts
 * export const POST = createTerminalAuthStartHandler({
 *   db: { type: 'postgres', url: process.env.DATABASE_URL! },
 *   userCodePrefix: 'WG',
 * });
 * ```
 */
export function createTerminalAuthStartHandler(
  options: CreateTerminalAuthStartHandlerOptions,
) {
  return async (event: SvelteKitRequestEvent): Promise<Response> => {
    const service = await getOrCreateTerminalAuthService(options);
    const origin =
      typeof options.verificationOrigin === 'function'
        ? options.verificationOrigin(event)
        : (options.verificationOrigin ?? event.url.origin);
    const result = await service.createRequest(origin);
    // Carries the device/user codes — must never be cached by an intermediary.
    return jsonResponse(result, 201, NO_STORE_HEADERS);
  };
}

/**
 * Create a SvelteKit POST handler that exchanges a polling device code for a
 * bearer token once the request has been approved. Mount under
 * `/api/cli/auth/token/+server.ts`.
 */
export function createTerminalAuthTokenHandler(
  options: TerminalAuthServiceOptions,
) {
  return async (event: SvelteKitRequestEvent): Promise<Response> => {
    const body = (await event.request.json().catch(() => null)) as {
      deviceCode?: unknown;
    } | null;
    const deviceCode =
      typeof body?.deviceCode === 'string' ? body.deviceCode.trim() : '';
    if (!deviceCode) {
      return jsonResponse({ error: 'deviceCode is required.' }, 400);
    }

    const service = await getOrCreateTerminalAuthService(options);
    const result = await service.exchangeDeviceCode(deviceCode);
    // Carries the bearer session token — must never be cached by an intermediary.
    return jsonResponse(result, 200, NO_STORE_HEADERS);
  };
}

/**
 * Create a SvelteKit DELETE handler that revokes the bearer token in the
 * request's `Authorization` header. Always returns `{ authenticated: false }`
 * — does not leak whether the token was actually live, by design.
 */
export function createBearerSessionDeleteHandler(
  options: TerminalAuthServiceOptions,
) {
  return async (event: SvelteKitRequestEvent): Promise<Response> => {
    const token = parseBearerToken(event.request.headers.get('authorization'));
    if (token) {
      try {
        const service = await getOrCreateTerminalAuthService(options);
        await service.destroyBearerSession(token);
      } catch (error) {
        logger.error('Terminal bearer session revocation error', { error });
      }
    }
    return jsonResponse({ authenticated: false });
  };
}

/**
 * Look up the session associated with a bearer token. Use from
 * `hooks.server.ts` to resolve `Authorization: Bearer <sid>` headers
 * alongside cookie-based sessions.
 */
export async function loadBearerSessionContext(
  token: string,
  options: TerminalAuthServiceOptions,
) {
  const service = await getOrCreateTerminalAuthService(options);
  return service.loadBearerSession(token);
}

/** Shape passed back to `+page.server.ts` `load`. */
export interface TerminalLoginPageData {
  userCode: string;
  requestStatus: string | null;
}

/** Shape returned by the approve action on success. */
export interface TerminalLoginApproveSuccess {
  approved: true;
  requestStatus: string;
  userCode: string;
}

/** Shape returned by the approve action on failure (HTTP 4xx or 5xx). */
export interface TerminalLoginApproveFailure {
  status: number;
  error: string;
  userCode: string;
}

/**
 * Page-server helper for the terminal-login approval page. Returns
 * `{ load, approve }` you can spread into a `+page.server.ts` module.
 *
 * `approve` is the action implementation, not a wrapped object — wire it up
 * as you like, e.g. `export const actions = { approve: handler.approve }`.
 *
 * @example
 * ```ts
 * // src/routes/terminal-login/+page.server.ts
 * import { mountTerminalLoginPage } from '@happyvertical/smrt-users/sveltekit';
 *
 * const handlers = mountTerminalLoginPage({
 *   db: { type: 'postgres', url: process.env.DATABASE_URL! },
 *   userCodePrefix: 'WG',
 *   requireUser: (event) => Boolean(event.locals.user),
 *   resolveUser: (event) => event.locals.user,
 *   resolveTenantId: (event) => event.locals.tenantId,
 * });
 *
 * export const load = handlers.load;
 * export const actions = { approve: handlers.approve };
 * ```
 */
export interface MountTerminalLoginPageOptions
  extends TerminalAuthServiceOptions {
  /** Resolve the authenticated user from `event.locals`. */
  resolveUser: (
    event: SvelteKitRequestEvent,
  ) => { id?: string | null; email?: string | null } | null | undefined;
  /** Resolve the tenant id from `event.locals`. */
  resolveTenantId: (event: SvelteKitRequestEvent) => string | null | undefined;
  /** Query-string parameter holding the user code on the page URL. */
  codeQueryParam?: string;
  /**
   * Permission ceiling for the approved session (#5927). Decide it on the
   * server; `form` is there so a choice the page offered can be mapped to
   * slugs, never copied. `undefined` means no ceiling beyond the approver's.
   */
  resolvePermissionCeiling?: (
    event: SvelteKitRequestEvent,
    form: FormData,
  ) => string[] | undefined | Promise<string[] | undefined>;
  /**
   * Lifetime for this approval, at most `maxSessionTtlSeconds`. A number is a
   * hard end; `'never'` needs `maxSessionTtlSeconds: 'never'`. `undefined`
   * means the configured `sessionTtlSeconds`.
   */
  resolveSessionTtlSeconds?: (
    event: SvelteKitRequestEvent,
    form: FormData,
  ) => SessionTtl | undefined | Promise<SessionTtl | undefined>;
}

export interface MountedTerminalLoginPage {
  load: (event: SvelteKitRequestEvent) => Promise<TerminalLoginPageData>;
  approve: (
    event: SvelteKitRequestEvent,
  ) => Promise<
    | TerminalLoginApproveSuccess
    | { type: 'failure'; status: number; data: TerminalLoginApproveFailure }
  >;
}

export function mountTerminalLoginPage(
  options: MountTerminalLoginPageOptions,
): MountedTerminalLoginPage {
  const codeParam = options.codeQueryParam ?? 'code';

  return {
    load: async (event) => {
      const userCode =
        event.url.searchParams.get(codeParam)?.trim().toUpperCase() ?? '';
      let requestStatus: string | null = null;
      if (userCode) {
        const service = await getOrCreateTerminalAuthService(options);
        const request = await service.getRequestForUserCode(userCode);
        requestStatus = request?.status ?? null;
      }
      return { requestStatus, userCode };
    },

    approve: async (event) => {
      const formData = await event.request.formData();
      const userCode =
        formData.get('userCode')?.toString().trim().toUpperCase() ?? '';

      if (!userCode) {
        return {
          type: 'failure',
          status: 400,
          data: {
            status: 400,
            error: 'Enter a terminal login code.',
            userCode,
          },
        };
      }

      const user = options.resolveUser(event);
      const tenantId = options.resolveTenantId(event);
      const approverSessionId = event.locals?.sessionId;
      // The approving session bounds the new one, so a user without one is not
      // signed in as far as this page is concerned.
      if (
        !user?.id ||
        typeof approverSessionId !== 'string' ||
        !approverSessionId
      ) {
        return {
          type: 'failure',
          status: 401,
          data: {
            status: 401,
            error: 'Sign in before approving terminal access.',
            userCode,
          },
        };
      }

      try {
        const service = await getOrCreateTerminalAuthService(options);
        const approveInput: ApproveCliAuthRequestInput = {
          approverSessionId,
          permissionCeiling: await options.resolvePermissionCeiling?.(
            event,
            formData,
          ),
          sessionTtlSeconds: await options.resolveSessionTtlSeconds?.(
            event,
            formData,
          ),
          ipAddress: event.getClientAddress?.(),
          tenantId: tenantId ?? null,
          user: {
            email: user.email ?? '',
            id: user.id,
          },
          userAgent: event.request.headers.get('user-agent') ?? undefined,
          userCode,
        };
        const request = await service.approveRequest(approveInput);
        return {
          approved: true,
          requestStatus: request.status,
          userCode,
        };
      } catch (error) {
        if (error instanceof TerminalAuthRateLimitError) {
          return {
            type: 'failure',
            status: 429,
            data: { status: 429, error: error.message, userCode },
          };
        }
        const expected = error instanceof TerminalAuthError;
        const status = expected ? 400 : 500;
        const message = expected
          ? error.message
          : 'Unable to approve terminal login.';
        return {
          type: 'failure',
          status,
          data: { status, error: message, userCode },
        };
      }
    },
  };
}

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...extraHeaders },
  });
}

/**
 * Cache headers for terminal-auth responses that carry live credentials
 * (device/user codes, bearer session tokens). Mirrors the `private, no-store`
 * guard on the resource-list handler so no intermediary or CDN caches a token.
 */
const NO_STORE_HEADERS: Record<string, string> = {
  'cache-control': 'private, no-store',
  pragma: 'no-cache',
};

export {
  type AccountSessionRequestEvent,
  createAccountSessionHandlers,
} from './account-session-handlers.js';
export {
  createOAuthHandlers,
  type OAuthHandlerEvent,
  type OAuthHandlerOptions,
} from './oauth-handlers.js';
export {
  TerminalAuthError,
  TerminalAuthRateLimitError,
  TerminalAuthService,
  type TerminalAuthServiceOptions,
};
