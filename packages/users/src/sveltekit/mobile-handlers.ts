/**
 * SvelteKit handlers for the SMRT mobile `/api/mobile` contract (issue
 * #1748). Thin adapters over {@link MobileAuthService} — parsing, error
 * mapping, and cache headers live here; protocol and session logic live in
 * the service.
 *
 * @packageDocumentation
 *
 * @example
 * ```ts
 * // src/lib/server/mobile.ts
 * import { createMobileAuthHandlers } from '@happyvertical/smrt-users/sveltekit';
 *
 * export const mobile = createMobileAuthHandlers({
 *   db: { type: 'postgres', url: process.env.DATABASE_URL! },
 *   defaultProvider: 'kanidm',
 *   providers: { kanidm: { issuer: '...', clientId: '...', clientSecret: '...' } },
 *   redirectUris: ['com.example.app://auth/callback'],
 * });
 *
 * // src/routes/api/mobile/auth/start/+server.ts
 * //   export const POST = mobile.authStart;
 * // src/routes/api/mobile/auth/complete/+server.ts
 * //   export const POST = mobile.authComplete;
 * // src/routes/api/mobile/session/+server.ts
 * //   export const GET = mobile.session.GET;
 * //   export const DELETE = mobile.session.DELETE;
 *
 * // src/routes/api/mobile/captures/+server.ts — an app route behind the guard.
 * // `db` is the app's own database config (the same one passed to
 * // createMobileAuthHandlers); the guard resolves ctx.userId/ctx.tenantId.
 * // export const POST = mobile.guard(async (event, ctx) => {
 * //   await assertOperationPermission({
 * //     db, collection: 'captures', action: 'create',
 * //   });
 * //   ... // domain ingestion stays app-side
 * // });
 * ```
 */

// Keeps this subpath self-sufficient when imported in isolation (mirrors
// `./index.ts` / `./resource-list-handler.ts`).
import '../__smrt-register__.js';

import { createLogger } from '@happyvertical/logger';
import type {
  MobileAuthCompleteRequest,
  MobileAuthStartRequest,
} from '@happyvertical/smrt-mobile-contract';
import { LoginRateLimitError } from '../services/LoginAttemptLimiter.js';
import {
  MobileAuthError,
  MobileAuthService,
  type MobileAuthServiceOptions,
  readMobileBearerToken,
} from '../services/MobileAuthService.js';
import { OperationPermissionError } from '../services/OperationPermissionService.js';
import {
  PasswordCredentialError,
  PasswordCredentialService,
  type PasswordCredentialServiceOptions,
  type PasswordSignInTenantResolver,
} from '../services/PasswordCredentialService.js';
import {
  type SessionPermissionRuntimeContext,
  withSessionPermissionContext,
} from '../services/SessionPermissionContext.js';

const logger = createLogger({ level: 'info' });

/**
 * Every `/api/mobile` response carries live credentials or per-user data —
 * never cacheable by an intermediary. Mirrors the terminal-auth handlers.
 */
const NO_STORE_HEADERS: Record<string, string> = {
  'cache-control': 'private, no-store',
  pragma: 'no-cache',
};

/**
 * Default bundled-app origins permitted to call `/api/mobile` routes across
 * origins (#6569). Wildcard (`*`) is always rejected.
 */
export const DEFAULT_MOBILE_ALLOWED_ORIGINS: readonly string[] = Object.freeze([
  'https://localhost',
  'capacitor://localhost',
]);

const DEFAULT_MOBILE_CORS_METHODS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
const DEFAULT_MOBILE_CORS_HEADERS =
  'Authorization, Content-Type, Idempotency-Key';
const DEFAULT_MOBILE_CORS_MAX_AGE_SECONDS = 600;
const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** CORS settings for bundled-app mobile API routes (#6569). */
export interface MobileCorsOptions {
  /**
   * Exact allow-list of bundled-app origins. Defaults to
   * {@link DEFAULT_MOBILE_ALLOWED_ORIGINS}. `*` and `null` are rejected.
   */
  allowedOrigins?: readonly string[];
  /** Allowed HTTP methods for `OPTIONS` preflight responses. */
  allowMethods?: string;
  /** Allowed request headers for `OPTIONS` preflight responses. */
  allowHeaders?: string;
  /** Optional `Access-Control-Expose-Headers` value for allowed origins. */
  exposeHeaders?: string;
  /** Preflight cache lifetime in seconds (default: `600`). */
  maxAgeSeconds?: number;
}

/** Options for {@link createMobileCorsHandle}. */
export interface CreateMobileCorsHandleOptions extends MobileCorsOptions {
  /** Mobile API route prefix (default: `'/api/mobile'`). */
  basePath?: string;
  /**
   * Paths under `basePath` that do not require an `Authorization: Bearer`
   * header on cross-origin writes (defaults to `<basePath>/auth/start` and
   * `<basePath>/auth/complete`).
   */
  publicPaths?: readonly string[];
}

type MobileCorsHandle = (input: {
  event: MobileRequestEvent & { url: { pathname: string } };
  resolve: (event: unknown) => Promise<Response>;
}) => Promise<Response>;

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]'
  );
}

/**
 * Parse and normalize a single origin string (`https://`, `capacitor://`, or
 * loopback `http://`) without relying on `URL.origin`, which returns `'null'`
 * for non-special schemes such as `capacitor:`.
 */
function parseMobileOrigin(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed === '*' ||
    trimmed.toLowerCase() === 'null'
  ) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  const scheme = parsed.protocol.toLowerCase();
  if (scheme !== 'https:' && scheme !== 'capacitor:' && scheme !== 'http:') {
    return null;
  }
  if (scheme === 'http:' && !isLoopbackHost(parsed.hostname)) {
    return null;
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return null;
  }
  if (parsed.pathname !== '' && parsed.pathname !== '/') {
    return null;
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) return null;
  const port = parsed.port;
  const defaultPort =
    port === '' ||
    (scheme === 'https:' && port === '443') ||
    (scheme === 'http:' && port === '80');
  return `${scheme}//${hostname}${defaultPort ? '' : `:${port}`}`;
}

function parseRequestOrigin(url: string): string | null {
  try {
    const parsed = new URL(url);
    const scheme = parsed.protocol.toLowerCase();
    if (scheme !== 'https:' && scheme !== 'http:') return null;
    const hostname = parsed.hostname.toLowerCase();
    const port = parsed.port;
    const defaultPort =
      port === '' ||
      (scheme === 'https:' && port === '443') ||
      (scheme === 'http:' && port === '80');
    return `${scheme}//${hostname}${defaultPort ? '' : `:${port}`}`;
  } catch {
    return null;
  }
}

/**
 * Validate and normalize a bundled-app origin allow-list (#6569).
 * Throws `TypeError` for `*`, `null`, non-loopback `http://`, or malformed
 * entries so unsafe configurations fail closed at startup.
 */
export function normalizeMobileAllowedOrigins(
  origins?: readonly string[],
): readonly string[] {
  const source =
    origins === undefined ? DEFAULT_MOBILE_ALLOWED_ORIGINS : origins;
  if (!Array.isArray(source)) {
    throw new TypeError('allowedOrigins must be an array of exact origins.');
  }
  const normalized = new Set<string>();
  for (const entry of source) {
    const parsed = parseMobileOrigin(entry);
    if (!parsed) {
      throw new TypeError(
        `Invalid mobile allowed origin: ${JSON.stringify(entry)}. Wildcards, "null", paths, credentials, and non-loopback http origins are forbidden.`,
      );
    }
    normalized.add(parsed);
  }
  return Object.freeze([...normalized]);
}

/** Return `true` when `origin` exactly matches an entry in `allowedOrigins`. */
export function isAllowedMobileOrigin(
  origin: string | null | undefined,
  allowedOrigins: readonly string[] = DEFAULT_MOBILE_ALLOWED_ORIGINS,
): boolean {
  const normalizedCandidate = parseMobileOrigin(origin);
  if (!normalizedCandidate) return false;
  return normalizeMobileAllowedOrigins(allowedOrigins).includes(
    normalizedCandidate,
  );
}

function appendVaryOrigin(headers: Headers): void {
  const existing = headers.get('vary');
  if (!existing) {
    headers.set('vary', 'Origin');
    return;
  }
  const parts = existing
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  if (!parts.includes('origin')) {
    headers.set('vary', `${existing}, Origin`);
  }
}

function clearCorsHeaders(headers: Headers): void {
  headers.delete('access-control-allow-origin');
  headers.delete('access-control-allow-credentials');
  headers.delete('access-control-allow-methods');
  headers.delete('access-control-allow-headers');
  headers.delete('access-control-expose-headers');
  headers.delete('access-control-max-age');
}

function resolveAllowedOriginForRequest(
  request: Request,
  allowedOrigins: readonly string[],
): string | null {
  const originHeader = request.headers.get('origin');
  const candidate = parseMobileOrigin(originHeader);
  if (!candidate) return null;
  return allowedOrigins.includes(candidate) ? candidate : null;
}

function isLoopbackHttpOrigin(raw: string | null): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return (
      parsed.protocol.toLowerCase() === 'http:' &&
      isLoopbackHost(parsed.hostname)
    );
  } catch {
    return false;
  }
}

function isDisallowedCrossOriginWrite(
  request: Request,
  allowedOrigins: readonly string[],
): boolean {
  if (!STATE_CHANGING_METHODS.has(request.method.toUpperCase())) return false;
  const originHeader = request.headers.get('origin');
  if (originHeader === null) return false;
  const requestOrigin = parseRequestOrigin(request.url);
  if (requestOrigin && parseSameOrigin(originHeader) === requestOrigin) {
    return false;
  }
  const candidate = parseMobileOrigin(originHeader);
  if (candidate === null) return true;
  if (isLoopbackHttpOrigin(requestOrigin) && isLoopbackHttpOrigin(candidate)) {
    return false;
  }
  return !allowedOrigins.includes(candidate);
}

function parseSameOrigin(raw: string): string | null {
  return parseRequestOrigin(raw.trim());
}

/**
 * Apply strict mobile-route CORS headers to a response (#6569):
 * - Always removes `Access-Control-Allow-Credentials`.
 * - Adds `Vary: Origin`.
 * - Sets `Access-Control-Allow-Origin` only for an exact match in
 *   `allowedOrigins` (never `*`, never reflected for unlisted origins).
 */
export function applyMobileCorsHeaders(
  response: Response,
  request: Request,
  options: MobileCorsOptions = {},
): Response {
  const allowedOrigins = normalizeMobileAllowedOrigins(options.allowedOrigins);
  const headers = new Headers(response.headers);
  clearCorsHeaders(headers);
  appendVaryOrigin(headers);
  const matchedOrigin = resolveAllowedOriginForRequest(request, allowedOrigins);
  if (matchedOrigin) {
    headers.set('access-control-allow-origin', matchedOrigin);
    if (options.exposeHeaders) {
      headers.set('access-control-expose-headers', options.exposeHeaders);
    }
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function originNotAllowedResponse(): Response {
  const headers = new Headers({
    'content-type': 'application/json',
    ...NO_STORE_HEADERS,
  });
  appendVaryOrigin(headers);
  return new Response(
    JSON.stringify({
      error: 'Origin is not allowed.',
      code: 'origin_not_allowed',
    }),
    { status: 403, headers },
  );
}

/**
 * Build an `OPTIONS` preflight handler for bundled-app mobile routes (#6569).
 * Allowed origins receive `204` with exact origin echoing and no credentials;
 * missing or unlisted origins receive `403` with no CORS headers.
 */
export function createMobileCorsPreflightHandler(
  options: MobileCorsOptions = {},
): MobileRequestHandler {
  const allowedOrigins = normalizeMobileAllowedOrigins(options.allowedOrigins);
  const allowMethods = options.allowMethods ?? DEFAULT_MOBILE_CORS_METHODS;
  const allowHeaders = options.allowHeaders ?? DEFAULT_MOBILE_CORS_HEADERS;
  const maxAge = String(
    options.maxAgeSeconds ?? DEFAULT_MOBILE_CORS_MAX_AGE_SECONDS,
  );
  return async (event) => {
    const matchedOrigin = resolveAllowedOriginForRequest(
      event.request,
      allowedOrigins,
    );
    if (!matchedOrigin) {
      return originNotAllowedResponse();
    }
    const headers = new Headers({
      'access-control-allow-origin': matchedOrigin,
      'access-control-allow-methods': allowMethods,
      'access-control-allow-headers': allowHeaders,
      'access-control-max-age': maxAge,
      ...NO_STORE_HEADERS,
    });
    appendVaryOrigin(headers);
    return new Response(null, { status: 204, headers });
  };
}

function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}

function normalizeBasePath(raw: string | undefined): string {
  const value = (raw ?? '/api/mobile').trim();
  if (!value.startsWith('/')) {
    throw new TypeError(`mobile CORS basePath must start with '/': ${value}`);
  }
  const trimmed = trimTrailingSlashes(value);
  return trimmed || '/api/mobile';
}

function matchesMobilePath(pathname: string, basePath: string): boolean {
  return pathname === basePath || pathname.startsWith(`${basePath}/`);
}

/**
 * SvelteKit handle scoped strictly to mobile API routes (`basePath`, default
 * `/api/mobile`) (#6569):
 * - Leaves all non-mobile routes untouched.
 * - Answers `OPTIONS` preflight requests using the configured origin allow-list
 *   with no credentials allowed.
 * - Refuses cross-origin writes (`POST`/`PUT`/`PATCH`/`DELETE`) from unlisted
 *   origins (`403 origin_not_allowed`, no CORS headers).
 * - Requires `Authorization: Bearer` on cross-origin writes from allowed app
 *   origins outside `publicPaths` (`401 missing_bearer_token`), allowing
 *   bearer-authenticated JSON and multipart uploads while blocking ambient
 *   cookie-only cross-origin writes.
 */
export function createMobileCorsHandle(
  options: CreateMobileCorsHandleOptions = {},
): MobileCorsHandle {
  const allowedOrigins = normalizeMobileAllowedOrigins(options.allowedOrigins);
  const corsOptions: MobileCorsOptions = { ...options, allowedOrigins };
  const basePath = normalizeBasePath(options.basePath);
  const publicPaths = new Set(
    (
      options.publicPaths ?? [
        `${basePath}/auth/start`,
        `${basePath}/auth/complete`,
      ]
    ).map((path) => trimTrailingSlashes(path)),
  );
  const preflight = createMobileCorsPreflightHandler(corsOptions);

  return async ({ event, resolve }) => {
    const pathname = event.url.pathname;
    if (!matchesMobilePath(pathname, basePath)) {
      return resolve(event);
    }
    if (event.request.method.toUpperCase() === 'OPTIONS') {
      return preflight(event);
    }
    if (isDisallowedCrossOriginWrite(event.request, allowedOrigins)) {
      return originNotAllowedResponse();
    }
    const normalizedPath = trimTrailingSlashes(pathname);
    const originHeader = event.request.headers.get('origin');
    const requestOrigin = parseRequestOrigin(event.request.url);
    const isCrossOriginAllowed =
      originHeader !== null &&
      !(requestOrigin && parseSameOrigin(originHeader) === requestOrigin) &&
      resolveAllowedOriginForRequest(event.request, allowedOrigins) !== null;
    if (
      isCrossOriginAllowed &&
      STATE_CHANGING_METHODS.has(event.request.method.toUpperCase()) &&
      !publicPaths.has(normalizedPath) &&
      !readMobileBearerToken(event.request.headers.get('authorization'))
    ) {
      return applyMobileCorsHeaders(
        jsonResponse(
          {
            error: 'Missing mobile bearer token.',
            code: 'missing_bearer_token',
          },
          401,
        ),
        event.request,
        corsOptions,
      );
    }
    const response = await resolve(event);
    return applyMobileCorsHeaders(response, event.request, corsOptions);
  };
}

/**
 * Minimal structural slice of SvelteKit's `RequestEvent` these handlers
 * touch (kept structural so `@sveltejs/kit` stays out of the dependency
 * tree, like the rest of this package's SvelteKit integration).
 */
export interface MobileRequestEvent {
  request: Request;
  getClientAddress?: () => string;
  locals?: Record<string, unknown>;
}

export type MobileRequestHandler = (
  event: MobileRequestEvent,
) => Promise<Response>;

export interface MobilePasswordSignInOptions
  extends Pick<
    PasswordCredentialServiceOptions,
    'loginLimiter' | 'limiter' | 'password' | 'sessionTtl'
  > {
  /** Trusted tenant policy. The account must hold an active direct membership there. */
  tenantId: string | PasswordSignInTenantResolver;
}

export interface CreateMobileAuthHandlersOptions
  extends MobileAuthServiceOptions {
  /**
   * Enter smrt-tenancy request context for guarded routes when the session
   * carries a tenant (default true — mobile domain routes are expected to
   * hit `@TenantScoped` models).
   */
  enterTenantContext?: boolean;
  /** Enforce Postgres RLS via request-scoped transactions in guarded routes. */
  postgresRls?: boolean;
  /**
   * Exact allow-list of bundled-app origins permitted to access these mobile
   * routes across origins (#6569). Defaults to
   * {@link DEFAULT_MOBILE_ALLOWED_ORIGINS}. `*` and `null` are rejected.
   */
  allowedOrigins?: readonly string[];
  /** Additional CORS header/preflight settings (credentials are never allowed). */
  cors?: Omit<MobileCorsOptions, 'allowedOrigins'>;
  /** Opt in to password sign-in that issues a bearer-only person session. */
  passwordSignIn?: MobilePasswordSignInOptions;
}

/** The mounted `/api/mobile` handler set. */
export interface MobileAuthHandlers {
  /** `POST /api/mobile/auth/start` */
  authStart: MobileRequestHandler;
  /** `POST /api/mobile/auth/complete` */
  authComplete: MobileRequestHandler;
  /** `POST /api/mobile/auth/password/sign-in` (requires `passwordSignIn`). */
  authPasswordSignIn: MobileRequestHandler;
  /** `GET /api/mobile/session` + `DELETE /api/mobile/session` */
  session: { GET: MobileRequestHandler; DELETE: MobileRequestHandler };
  /** `OPTIONS` preflight handler for `/api/mobile` routes (#6569). */
  OPTIONS: MobileRequestHandler;
  /**
   * Bearer-auth middleware for app-owned mobile routes: resolves the
   * `Authorization: Bearer` session, establishes the request permission
   * context ({@link withSessionPermissionContext} — so
   * `assertOperationPermission`, tenancy interceptors, and Postgres RLS all
   * see the caller), populates `event.locals` like the cookie session
   * handler does, and maps auth/permission failures to the JSON + status
   * semantics the mobile client expects (401 → client clears its session
   * and re-authenticates; 403 carries a machine-readable `reason`).
   */
  withSession: (
    event: MobileRequestEvent,
    fn: (
      event: MobileRequestEvent,
      context: SessionPermissionRuntimeContext,
    ) => Promise<Response>,
  ) => Promise<Response>;
  /** Route-wrapper form of {@link MobileAuthHandlers.withSession}. */
  guard: (
    fn: (
      event: MobileRequestEvent,
      context: SessionPermissionRuntimeContext,
    ) => Promise<Response>,
  ) => MobileRequestHandler;
  /** The lazily-created underlying service (shared by all handlers). */
  getService: () => Promise<MobileAuthService>;
}

function jsonResponse(
  body: unknown,
  status = 200,
  headers?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      ...NO_STORE_HEADERS,
      ...headers,
    },
  });
}

/**
 * Apply the no-store cache policy to a guarded app-route response UNLESS it
 * already declares its own `Cache-Control`. Re-wraps the response (headers are
 * otherwise immutable once constructed) preserving status, body, and headers.
 */
function withNoStoreDefault(response: Response): Response {
  if (response.headers.has('cache-control')) {
    return response;
  }
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(NO_STORE_HEADERS)) {
    headers.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Map a thrown error to the mobile wire error shape `{ error, code?, … }`.
 * Unexpected errors are logged and returned as a generic 500 so internal
 * details never reach the client (and the mobile write queue treats them as
 * retryable server faults, not permanent 4xx).
 */
function errorResponse(error: unknown): Response {
  if (error instanceof MobileAuthError) {
    // Server-fault mobile errors (e.g. server_misconfigured) still carry a
    // client-safe message, but log them so operators see the misconfiguration
    // rather than only the client seeing a 500.
    if (error.status >= 500) {
      logger.error('Mobile handler server error', {
        code: error.code,
        message: error.message,
      });
    }
    return jsonResponse(
      { error: error.message, code: error.code },
      error.status,
    );
  }
  if (error instanceof OperationPermissionError) {
    return jsonResponse(
      {
        error: error.message,
        code: 'permission_denied',
        reason: error.decision.reason,
        permission: error.permission,
      },
      error.status,
    );
  }
  logger.error('Unexpected mobile handler error', { error });
  return jsonResponse(
    { error: 'Internal server error', code: 'internal_error' },
    500,
  );
}

async function readJsonBody(
  event: MobileRequestEvent,
): Promise<Record<string, unknown>> {
  try {
    const body = (await event.request.json()) as unknown;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new Error('not an object');
    }
    return body as Record<string, unknown>;
  } catch {
    throw new MobileAuthError(
      400,
      'invalid_request',
      'Request body must be a JSON object.',
    );
  }
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function parseStartRequest(
  body: Record<string, unknown>,
): MobileAuthStartRequest {
  return {
    providerId: optionalString(body.providerId),
    redirectUri: optionalString(body.redirectUri) ?? '',
    scopes: Array.isArray(body.scopes)
      ? body.scopes.filter(
          (scope): scope is string => typeof scope === 'string',
        )
      : undefined,
    state: optionalString(body.state),
    loginHint: optionalString(body.loginHint),
  };
}

function parseCompleteRequest(
  body: Record<string, unknown>,
): MobileAuthCompleteRequest {
  return {
    providerId: optionalString(body.providerId),
    code: optionalString(body.code) ?? '',
    state: optionalString(body.state),
    codeVerifier: optionalString(body.codeVerifier),
    redirectUri: optionalString(body.redirectUri) ?? '',
  };
}

function clientAddress(event: MobileRequestEvent): string | undefined {
  // SvelteKit's getClientAddress throws on adapters that cannot supply one
  // (e.g. during prerender) — treat that as "unknown", not a failure.
  try {
    return event.getClientAddress?.();
  } catch {
    return undefined;
  }
}

function populateLocals(
  event: MobileRequestEvent,
  context: SessionPermissionRuntimeContext,
): void {
  if (!event.locals) return;
  event.locals.user = context.user;
  event.locals.membership = context.membership ?? null;
  event.locals.permissions = context.permissions;
  event.locals.tenantId = context.tenantId;
  event.locals.sessionId = context.sessionId;
}

/**
 * Build the mountable `/api/mobile` handler set. Call ONCE per app (module
 * scope) and export the members from the route files — the returned handlers
 * share one lazily-initialized {@link MobileAuthService}.
 */
export function createMobileAuthHandlers({
  passwordSignIn,
  ...options
}: CreateMobileAuthHandlersOptions): MobileAuthHandlers {
  const allowedOrigins = normalizeMobileAllowedOrigins(options.allowedOrigins);
  const corsOptions: MobileCorsOptions = { ...options.cors, allowedOrigins };
  const preflight = createMobileCorsPreflightHandler(corsOptions);

  const finalize = (request: Request, response: Response): Response =>
    applyMobileCorsHeaders(response, request, corsOptions);

  let servicePromise: Promise<MobileAuthService> | null = null;
  const getService = (): Promise<MobileAuthService> => {
    servicePromise ??= MobileAuthService.create(options).catch((error) => {
      // A failed init must not poison every later request.
      servicePromise = null;
      throw error;
    });
    return servicePromise;
  };

  if (passwordSignIn) {
    PasswordCredentialService.assertPepperConfigured(passwordSignIn.password);
  }
  let passwordService: Promise<PasswordCredentialService> | null = null;
  const authPasswordSignIn: MobileRequestHandler = async (event) => {
    const { request } = event;
    const origin = request.headers.get('origin');
    if (
      origin !== null &&
      origin !== parseRequestOrigin(request.url) &&
      !resolveAllowedOriginForRequest(request, allowedOrigins)
    ) {
      return originNotAllowedResponse();
    }
    const reply = (
      body: unknown,
      status = 200,
      headers?: Record<string, string>,
    ) => finalize(request, jsonResponse(body, status, headers));
    if (!passwordSignIn) {
      return reply({ error: 'Not found.', code: 'not_found' }, 404);
    }
    const contentType = request.headers
      .get('content-type')
      ?.split(';', 1)[0]
      ?.trim()
      .toLowerCase();
    if (contentType !== 'application/json') {
      return reply(
        { error: 'Expected application/json.', code: 'unsupported_media_type' },
        415,
      );
    }

    const body = await readJsonBody(event).catch(() => null);
    if (!body) {
      return reply(
        {
          error: 'Request body must be a JSON object.',
          code: 'invalid_request',
        },
        400,
      );
    }
    try {
      const { tenantId, ...credentials } = passwordSignIn;
      passwordService ??= PasswordCredentialService.create({
        ...credentials,
        db: options.db ?? options.persistence,
      }).catch((error) => {
        passwordService = null;
        throw error;
      });
      const result = await (await passwordService).signIn({
        identifier:
          optionalString(body.identifier) || optionalString(body.email) || '',
        password: optionalString(body.password) ?? '',
        tenantId,
        ipAddress: clientAddress(event),
        userAgent: request.headers.get('user-agent') ?? undefined,
        bearerOnly: true,
      });
      return reply({
        authenticated: true,
        accessToken: result.sessionToken,
        tokenType: 'Bearer',
        userId: result.userId,
        tenantId: result.tenantId,
        expiresAt: result.expiresAt,
        mustChange: result.mustChange,
      });
    } catch (error) {
      if (error instanceof PasswordCredentialError) {
        return reply(
          { error: 'Invalid credentials.', code: 'invalid_credentials' },
          401,
        );
      }
      if (error instanceof LoginRateLimitError) {
        return reply(
          {
            error: 'Too many attempts. Try again later.',
            code: 'rate_limited',
          },
          429,
          { 'retry-after': String(error.retryAfterSeconds) },
        );
      }
      logger.error('Mobile password sign-in error', {
        error: error instanceof Error ? error.name : 'unknown',
      });
      return reply(
        { error: 'Internal server error', code: 'internal_error' },
        500,
      );
    }
  };

  const authStart: MobileRequestHandler = async (event) => {
    if (isDisallowedCrossOriginWrite(event.request, allowedOrigins)) {
      return originNotAllowedResponse();
    }
    try {
      const service = await getService();
      const body = await readJsonBody(event);
      const response = await service.start(parseStartRequest(body));
      return finalize(event.request, jsonResponse(response));
    } catch (error) {
      return finalize(event.request, errorResponse(error));
    }
  };

  const authComplete: MobileRequestHandler = async (event) => {
    if (isDisallowedCrossOriginWrite(event.request, allowedOrigins)) {
      return originNotAllowedResponse();
    }
    try {
      const service = await getService();
      const body = await readJsonBody(event);
      const session = await service.complete(parseCompleteRequest(body), {
        userAgent: event.request.headers.get('user-agent') ?? undefined,
        ipAddress: clientAddress(event),
      });
      return finalize(event.request, jsonResponse(session));
    } catch (error) {
      return finalize(event.request, errorResponse(error));
    }
  };

  const sessionGet: MobileRequestHandler = async (event) => {
    try {
      const service = await getService();
      const bootstrap = await service.bootstrap(
        event.request.headers.get('authorization'),
      );
      return finalize(event.request, jsonResponse(bootstrap));
    } catch (error) {
      return finalize(event.request, errorResponse(error));
    }
  };

  const sessionDelete: MobileRequestHandler = async (event) => {
    if (isDisallowedCrossOriginWrite(event.request, allowedOrigins)) {
      return originNotAllowedResponse();
    }
    try {
      const service = await getService();
      const result = await service.logout(
        event.request.headers.get('authorization'),
      );
      return finalize(event.request, jsonResponse(result));
    } catch (error) {
      return finalize(event.request, errorResponse(error));
    }
  };

  const withSession: MobileAuthHandlers['withSession'] = async (event, fn) => {
    if (isDisallowedCrossOriginWrite(event.request, allowedOrigins)) {
      return originNotAllowedResponse();
    }
    try {
      const service = await getService();
      const token = readMobileBearerToken(
        event.request.headers.get('authorization'),
      );
      if (!token) {
        throw new MobileAuthError(
          401,
          'missing_bearer_token',
          'Missing mobile bearer token.',
        );
      }
      const response = await withSessionPermissionContext(
        {
          ...options,
          sessionToken: token,
          sessionService: service.getSessionService(),
          enterTenantContext: options.enterTenantContext ?? true,
          postgresRls: options.postgresRls,
        },
        async (context) => {
          if (!context.session) {
            throw new MobileAuthError(
              401,
              'invalid_bearer_token',
              'Invalid or expired mobile bearer token.',
            );
          }
          populateLocals(event, context);
          const inner = await fn(event, context);
          // Guarded routes serve per-user authenticated data. Default it to
          // non-cacheable — matching the built-in auth/session responses — so
          // an app handler that forgets cache headers can't leave a user's
          // data cacheable by a browser or intermediary. An app that sets its
          // own Cache-Control (e.g. a deliberately public sub-resource) keeps
          // it.
          return withNoStoreDefault(inner);
        },
      );
      return finalize(event.request, response);
    } catch (error) {
      return finalize(event.request, errorResponse(error));
    }
  };

  return {
    authStart,
    authComplete,
    authPasswordSignIn,
    session: { GET: sessionGet, DELETE: sessionDelete },
    OPTIONS: preflight,
    withSession,
    guard: (fn) => (event) => withSession(event, fn),
    getService,
  };
}

/**
 * Resolve the dedup key for a mobile multipart upload per the documented
 * contract (`docs/content/architecture/mobile-upload-contract.md`): the
 * `clientCaptureId` form field wins; the `Idempotency-Key` header — which
 * the shared mobile client sets to the durable queue entry's id — is the
 * fallback. Returns `null` when neither is present (the upload then has no
 * dedup guarantee).
 */
export function resolveMobileUploadDedupKey(
  formData: FormData | null,
  headers: Headers,
  fieldName = 'clientCaptureId',
): string | null {
  const field = formData?.get(fieldName);
  if (typeof field === 'string' && field.trim().length > 0) {
    return field.trim();
  }
  const header = headers.get('idempotency-key')?.trim();
  return header && header.length > 0 ? header : null;
}
