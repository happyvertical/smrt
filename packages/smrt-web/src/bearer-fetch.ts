/**
 * @happyvertical/smrt-web — bearer-authenticated fetch wrapper for bundled apps (#6569).
 *
 * Bundled Capacitor (and other bearer-only) web clients cannot rely on ambient
 * cookies: they hold an opaque bearer session token in secure storage and talk
 * to a cross-origin API server using `Authorization: Bearer <token>`.
 *
 * This leaf module has zero `@tanstack/*` and zero `@happyvertical/*` imports,
 * so lightweight shells can import `@happyvertical/smrt-web/bearer` without
 * pulling in the client-data engine.
 *
 * On a missing bearer token (when `requireToken` is enabled, the default) or
 * an HTTP `401` response, {@link createBearerFetch} notifies `onSignedOut` and
 * throws {@link BearerAuthPausedError}. {@link bearerErrorToOutboxResult} maps
 * that error to `{ status: 'rejected', reason: 'auth_required' }`, which pauses
 * {@link offlineCommandQueue} / {@link offlineOutbox} instead of dropping
 * queued work.
 */

import type { OutboxCommandResult } from './offline/types.js';

/** Supplies the current bearer token on each request (e.g. from secure storage). */
export type BearerTokenProvider = () =>
  | string
  | null
  | undefined
  | Promise<string | null | undefined>;

/** Why a bearer request paused with signed-out status. */
export type BearerAuthPauseReason = 'missing_token' | 'unauthorized';

/** Details passed to {@link CreateBearerFetchOptions.onSignedOut}. */
export interface BearerSignedOutEvent {
  readonly reason: BearerAuthPauseReason;
  readonly url: string;
  readonly status: 401;
}

/**
 * Thrown when a bearer-authenticated request cannot proceed because the client
 * is signed out (either no token was supplied or the server answered HTTP 401).
 *
 * Distinct from transient network errors and generic 4xx/5xx responses so an
 * offline queue can pause instead of retrying blindly or dropping work.
 */
export class BearerAuthPausedError extends Error {
  readonly status = 401 as const;
  readonly code = 'auth_required' as const;
  readonly reason: BearerAuthPauseReason;
  readonly signedOut = true as const;
  readonly url: string;
  readonly response?: Response;

  constructor(
    reason: BearerAuthPauseReason,
    url: string,
    message?: string,
    response?: Response,
  ) {
    super(
      message ??
        (reason === 'missing_token'
          ? 'Signed out: missing bearer token.'
          : 'Signed out: server rejected bearer token (HTTP 401).'),
    );
    this.name = 'BearerAuthPausedError';
    this.reason = reason;
    this.url = url;
    if (response !== undefined) this.response = response;
  }
}

/** Type guard for {@link BearerAuthPausedError}. */
export function isBearerAuthPausedError(
  error: unknown,
): error is BearerAuthPausedError {
  if (error instanceof BearerAuthPausedError) return true;
  if (!error || typeof error !== 'object') return false;
  const candidate = error as Partial<BearerAuthPausedError>;
  return (
    candidate.name === 'BearerAuthPausedError' &&
    candidate.signedOut === true &&
    candidate.status === 401 &&
    candidate.code === 'auth_required' &&
    (candidate.reason === 'missing_token' ||
      candidate.reason === 'unauthorized')
  );
}

/** Returns `true` when an HTTP response represents a signed-out (`401`) state. */
export function isSignedOutResponse(
  response: Pick<Response, 'status'>,
): boolean {
  return response.status === 401;
}

/**
 * Convert a {@link BearerAuthPausedError} into the outbox rejection outcome
 * that pauses replay (`{ status: 'rejected', reason: 'auth_required' }`), or
 * `null` for any other error.
 */
export function bearerErrorToOutboxResult(
  error: unknown,
): OutboxCommandResult | null {
  if (!isBearerAuthPausedError(error)) return null;
  return { status: 'rejected', reason: 'auth_required' };
}

/** Options for {@link createBearerFetch}. */
export interface CreateBearerFetchOptions {
  /**
   * Optional API base URL (e.g. `https://api.example.test`). When set,
   * relative request paths starting with `/` (and not `//`) are resolved
   * against it, and absolute URLs targeting a different origin are refused so
   * the bearer token is never leaked to an unexpected host.
   */
  baseUrl?: string;
  /** Supplies the opaque bearer token for each request. */
  getToken: BearerTokenProvider;
  /** Underlying fetch implementation (defaults to `globalThis.fetch`). */
  fetchFn?: typeof fetch;
  /**
   * Called whenever a request pauses as signed out (`missing_token` or HTTP
   * `401`). Errors thrown by this callback are caught and warned so they never
   * mask the auth-pause signal.
   */
  onSignedOut?: (event: BearerSignedOutEvent) => void | Promise<void>;
  /**
   * When `true` (default), reject locally with {@link BearerAuthPausedError}
   * (`reason: 'missing_token'`) instead of issuing an unauthenticated network
   * request. Set `false` only for optional-auth endpoints.
   */
  requireToken?: boolean;
  /**
   * `credentials` mode passed to fetch. Defaults to `'omit'` so a bundled app
   * never sends ambient WebView cookies alongside bearer auth.
   */
  credentials?: RequestCredentials;
}

/** Fetch function decorated with bearer authentication and 401 signed-out pauses. */
export type BearerFetch = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}

function normalizeBaseUrl(raw: string): { origin: string; href: string } {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new TypeError(`Invalid bearer fetch baseUrl: ${raw}`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new TypeError(
      `bearer fetch baseUrl must use http(s): ${parsed.protocol}`,
    );
  }
  if (parsed.username || parsed.password) {
    throw new TypeError('bearer fetch baseUrl must not include credentials');
  }
  if (parsed.search || parsed.hash) {
    throw new TypeError('bearer fetch baseUrl must not include query or hash');
  }
  const normalizedPath = trimTrailingSlashes(parsed.pathname);
  return {
    origin: parsed.origin,
    href: `${parsed.origin}${normalizedPath}`,
  };
}

function resolveRequestUrl(
  input: RequestInfo | URL,
  base: { origin: string; href: string } | null,
): string {
  const raw =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;
  if (!base) return raw;
  if (raw.startsWith('/')) {
    if (raw.startsWith('//')) {
      throw new TypeError(`Protocol-relative URLs are refused: ${raw}`);
    }
    return `${base.href}${raw}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new TypeError(`Invalid request URL: ${raw}`);
  }
  if (parsed.origin !== base.origin) {
    throw new TypeError(
      `Refusing to send bearer token to foreign origin: ${parsed.origin}`,
    );
  }
  return parsed.toString();
}

function mergeRequestHeaders(
  input: RequestInfo | URL,
  initHeaders: HeadersInit | undefined,
): Headers {
  const headers = new Headers(
    typeof input === 'object' && !(input instanceof URL)
      ? input.headers
      : undefined,
  );
  if (initHeaders) {
    new Headers(initHeaders).forEach((value, key) => {
      headers.set(key, value);
    });
  }
  return headers;
}

async function notifySignedOut(
  callback: CreateBearerFetchOptions['onSignedOut'],
  event: BearerSignedOutEvent,
): Promise<void> {
  if (!callback) return;
  try {
    await callback(event);
  } catch (error) {
    // biome-ignore lint/suspicious/noConsole: smrt-web has no logger dep; a throwing callback must not mask auth pause
    console.warn('[smrt-web] onSignedOut callback threw', error);
  }
}

/**
 * Create a fetch wrapper that attaches `Authorization: Bearer <token>`,
 * defaults `credentials` to `'omit'`, refuses to leak tokens to foreign
 * origins when `baseUrl` is configured, and throws {@link BearerAuthPausedError}
 * when signed out (`missing_token` or HTTP `401`).
 */
export function createBearerFetch(
  options: CreateBearerFetchOptions,
): BearerFetch {
  if (typeof options.getToken !== 'function') {
    throw new TypeError('createBearerFetch requires a getToken function');
  }
  const base = options.baseUrl ? normalizeBaseUrl(options.baseUrl) : null;
  const fetchFn =
    options.fetchFn ??
    ((input: RequestInfo | URL, init?: RequestInit) =>
      globalThis.fetch(input, init));
  const requireToken = options.requireToken ?? true;
  const credentials = options.credentials ?? 'omit';

  return async (input, init) => {
    const url = resolveRequestUrl(input, base);
    const rawToken = await options.getToken();
    const token =
      typeof rawToken === 'string' && rawToken.trim().length > 0
        ? rawToken.trim()
        : null;

    if (!token && requireToken) {
      await notifySignedOut(options.onSignedOut, {
        reason: 'missing_token',
        url,
        status: 401,
      });
      throw new BearerAuthPausedError('missing_token', url);
    }

    const headers = mergeRequestHeaders(input, init?.headers);
    if (token) {
      headers.set('authorization', `Bearer ${token}`);
    }

    let requestInput: RequestInfo | URL = url;
    let requestInit: RequestInit = {
      ...init,
      headers,
      credentials,
    };
    if (typeof input === 'object' && !(input instanceof URL)) {
      // Preserve method/body/signal when the caller passed a Request object.
      requestInput = new Request(input, {
        ...init,
        headers,
        credentials,
      });
      requestInit = {};
      if (url !== input.url) {
        requestInput = new Request(url, {
          method: input.method,
          body: input.body,
          cache: input.cache,
          integrity: input.integrity,
          keepalive: input.keepalive,
          mode: input.mode,
          redirect: input.redirect,
          referrer: input.referrer,
          referrerPolicy: input.referrerPolicy,
          signal: input.signal,
          ...init,
          headers,
          credentials,
        });
      }
    }

    const response = await fetchFn(requestInput, requestInit);
    if (isSignedOutResponse(response)) {
      await notifySignedOut(options.onSignedOut, {
        reason: 'unauthorized',
        url,
        status: 401,
      });
      throw new BearerAuthPausedError('unauthorized', url, undefined, response);
    }
    return response;
  };
}
