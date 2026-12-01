import {
  createSupportClient,
  isSupportExternalUserId,
  type SupportClient,
} from '@happyvertical/smrt-support-contract';
import type { ProductEnv } from '../env.js';
import {
  isJsonContentType,
  MAX_SUPPORT_REQUEST_BODY_BYTES,
  readBoundedBody,
  readJsonBody,
  readOptionalJsonBody,
} from './body.js';
import { resolveSupportConfig, type SupportConfig } from './config.js';
import {
  SupportKitError,
  unauthorizedError,
  unavailableError,
  validationError,
} from './errors.js';
import {
  isGuestSupportToken,
  mintGuestSupportSession,
  type SupportCallerIdentity,
  verifyGuestSupportToken,
} from './guest.js';
import {
  createMemoryRateLimiter,
  type SupportRateLimiter,
} from './rate-limit.js';
import {
  claimGuestSupportRequests,
  downloadAdminSupportAttachment,
  getAdminSupportCase,
  getSupportRequest,
  listAdminSupportCases,
  listSupportRequests,
  replyToSupportRequest,
  submitSupportRequest,
  transcribeSupportAudio,
} from './service.js';

export const DEFAULT_SUPPORT_BASE_PATH = '/api/support';
export const GUEST_TOKEN_HEADER = 'x-support-guest-token';

export interface SupportHandlerOptions {
  /** Environment to read the three support variables from. Default: process env. */
  env?: ProductEnv;
  /** Test seam: use this configuration instead of reading the environment. */
  config?: SupportConfig | null;
  /** Test seam: use this client instead of building one from the config. */
  client?: SupportClient | null;
  /** Injected into the Work client; default global `fetch`. */
  fetch?: typeof fetch;
  now?: () => number;
  /** Where the routes mount. Default `/api/support`. */
  basePath?: string;
  /**
   * Resolves the signed-in person from the product's own session. Return null
   * when there is none; the kit then accepts a guest token. Never log or echo
   * the request's credentials.
   */
  authenticate?: (
    request: Request,
  ) => SupportCallerIdentity | null | Promise<SupportCallerIdentity | null>;
  /**
   * Admin tier (`/admin/cases...`). Absent means the routes answer 404. The
   * product decides who counts as an admin; the caller is passed when known.
   */
  authorizeAdmin?: (
    request: Request,
    caller: SupportCallerIdentity | null,
  ) => boolean | Promise<boolean>;
  /** Default: per-process memory limiter. Throw a 429 `SupportKitError` to refuse. */
  rateLimit?: SupportRateLimiter;
  /** The caller's address, from the product's trusted-proxy handling. */
  clientIp?: (request: Request) => string | undefined;
  /** Called with unexpected errors before a generic 500 is returned. */
  onError?: (error: unknown, request: Request) => void;
}

export interface SupportHandler {
  /** False when the three variables are unset: every route then answers 503. */
  readonly enabled: boolean;
  /**
   * Handles a request under the base path and returns its response. Returns
   * null for any other path so the host can fall through to its own routes.
   */
  (request: Request): Promise<Response | null>;
}

function json(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  });
}

function errorResponse(error: SupportKitError): Response {
  return json(
    error.status,
    { error: error.message, code: error.code },
    error.retryAfterSeconds
      ? { 'retry-after': String(error.retryAfterSeconds) }
      : {},
  );
}

function decodeSegment(raw: string, label: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw validationError(`Invalid ${label}`);
  }
}

export function createSupportHandler(
  options: SupportHandlerOptions = {},
): SupportHandler {
  const config =
    options.config !== undefined
      ? options.config
      : options.client !== undefined
        ? null
        : (resolveSupportConfig(options.env) ?? null);
  const client: SupportClient | null =
    options.client !== undefined
      ? options.client
      : config
        ? createSupportClient({
            baseUrl: config.baseUrl,
            productKey: config.productKey,
            secret: config.secret,
            fetch: options.fetch,
            now: options.now,
          })
        : null;
  // Guest tokens need a signing secret. With an injected client and no
  // config there is none, so guest sessions are unavailable.
  const secret = config?.secret ?? null;
  const base = (options.basePath ?? DEFAULT_SUPPORT_BASE_PATH).replace(
    /\/+$/,
    '',
  );
  const now = options.now ?? (() => Date.now());
  const limiter = options.rateLimit ?? createMemoryRateLimiter({ now });

  async function resolveCaller(
    request: Request,
  ): Promise<SupportCallerIdentity> {
    const signedIn = options.authenticate
      ? await options.authenticate(request)
      : null;
    if (signedIn) {
      if (!isSupportExternalUserId(signedIn.externalUserId)) {
        throw unauthorizedError('Caller identity is not usable for support');
      }
      return signedIn;
    }
    const bearer = /^Bearer\s+(\S+)$/i.exec(
      request.headers.get('authorization') ?? '',
    )?.[1];
    const token =
      bearer && isGuestSupportToken(bearer)
        ? bearer
        : request.headers.get(GUEST_TOKEN_HEADER)?.trim();
    if (token && secret) return verifyGuestSupportToken(token, secret, now());
    throw unauthorizedError('Sign in or start a guest support session');
  }

  async function route(
    request: Request,
    relative: string,
    url: URL,
  ): Promise<Response> {
    const method = request.method.toUpperCase();
    const ip = options.clientIp?.(request);
    const nowMs = now();
    const allow = (...methods: string[]): void => {
      if (!methods.includes(method)) {
        throw new SupportKitError(
          405,
          'method_not_allowed',
          'Method not allowed',
        );
      }
    };

    if (relative === '/status') {
      allow('GET');
      return json(200, { enabled: client !== null });
    }
    if (client === null && !relative.startsWith('/admin')) {
      throw unavailableError('Support is not configured');
    }

    if (relative === '/guest-session') {
      allow('POST');
      if (!secret) throw unavailableError('Support is not configured');
      await limiter({ action: 'guest-session', ip });
      const body = await readOptionalJsonBody(request, 16 * 1024);
      const name =
        body && typeof body === 'object' && !Array.isArray(body)
          ? (body as Record<string, unknown>).displayName
          : undefined;
      return json(201, mintGuestSupportSession(secret, nowMs, name));
    }

    if (relative === '/transcribe') {
      allow('POST');
      const caller = await resolveCaller(request);
      await limiter({
        action: 'transcribe',
        subject: caller.externalUserId,
        ip,
      });
      const contentType = request.headers.get('content-type');
      if (isJsonContentType(contentType)) {
        const body = await readJsonBody(request);
        return json(
          200,
          await transcribeSupportAudio(client, { kind: 'json', body }),
        );
      }
      const bytes = await readBoundedBody(
        request,
        MAX_SUPPORT_REQUEST_BODY_BYTES,
      );
      return json(
        200,
        await transcribeSupportAudio(client, {
          kind: 'binary',
          bytes,
          contentType,
        }),
      );
    }

    if (relative === '/requests') {
      allow('GET', 'POST');
      const caller = await resolveCaller(request);
      if (method === 'GET') {
        return json(
          200,
          await listSupportRequests(client, caller, url.searchParams),
        );
      }
      await limiter({ action: 'submit', subject: caller.externalUserId, ip });
      const res = await submitSupportRequest(
        client,
        caller,
        await readJsonBody(request),
      );
      return json(res.created ? 201 : 200, res);
    }

    const requestMatch = /^\/requests\/([^/]+)$/.exec(relative);
    if (requestMatch) {
      allow('GET');
      const submissionId = decodeSegment(
        requestMatch[1] as string,
        'submissionId',
      );
      const caller = await resolveCaller(request);
      return json(200, await getSupportRequest(client, caller, submissionId));
    }

    const replyMatch = /^\/requests\/([^/]+)\/messages$/.exec(relative);
    if (replyMatch) {
      allow('POST');
      const submissionId = decodeSegment(
        replyMatch[1] as string,
        'submissionId',
      );
      const caller = await resolveCaller(request);
      await limiter({ action: 'reply', subject: caller.externalUserId, ip });
      const res = await replyToSupportRequest(
        client,
        caller,
        submissionId,
        await readJsonBody(request),
      );
      return json(res.created ? 201 : 200, res);
    }

    if (relative === '/claim') {
      allow('POST');
      if (!secret) throw unavailableError('Support is not configured');
      const caller = await resolveCaller(request);
      await limiter({ action: 'claim', subject: caller.externalUserId, ip });
      const body = await readJsonBody(request);
      const record =
        body && typeof body === 'object' && !Array.isArray(body)
          ? (body as Record<string, unknown>)
          : {};
      const guestToken =
        typeof record.guestToken === 'string' && record.guestToken.trim()
          ? record.guestToken
          : request.headers.get(GUEST_TOKEN_HEADER);
      return json(
        200,
        await claimGuestSupportRequests(
          client,
          caller,
          guestToken,
          secret,
          nowMs,
        ),
      );
    }

    if (relative.startsWith('/admin/')) {
      const admin =
        /^\/admin\/cases(?:\/([^/]+)(?:\/attachments\/([^/]+))?)?$/.exec(
          relative,
        );
      if (!options.authorizeAdmin || !admin) {
        throw new SupportKitError(404, 'not_found', 'Not found');
      }
      allow('GET');
      let caller: SupportCallerIdentity | null = null;
      try {
        caller = options.authenticate
          ? await options.authenticate(request)
          : null;
      } catch {
        caller = null;
      }
      if (!(await options.authorizeAdmin(request, caller))) {
        throw new SupportKitError(403, 'forbidden', 'Not authorized');
      }
      if (!admin[1]) {
        return json(
          200,
          await listAdminSupportCases(client, url.searchParams, nowMs),
        );
      }
      const caseNumber = decodeSegment(admin[1], 'caseNumber');
      if (!admin[2])
        return json(200, await getAdminSupportCase(client, caseNumber));
      const file = await downloadAdminSupportAttachment(
        client,
        caseNumber,
        decodeSegment(admin[2], 'attachmentId'),
      );
      return new Response(
        file.bytes as ConstructorParameters<typeof Response>[0],
        {
          status: 200,
          headers: {
            'content-type': file.contentType,
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
            'content-disposition': 'attachment',
          },
        },
      );
    }

    throw new SupportKitError(404, 'not_found', 'Not found');
  }

  const handler = async (request: Request): Promise<Response | null> => {
    const url = new URL(request.url);
    if (url.pathname !== base && !url.pathname.startsWith(`${base}/`)) {
      return null;
    }
    const relative = url.pathname.slice(base.length) || '/';
    try {
      return await route(request, relative, url);
    } catch (error) {
      if (error instanceof SupportKitError) {
        return errorResponse(error);
      }
      options.onError?.(error, request);
      return json(500, {
        error: 'Support request failed',
        code: 'internal_error',
      });
    }
  };

  return Object.assign(handler, { enabled: client !== null }) as SupportHandler;
}
