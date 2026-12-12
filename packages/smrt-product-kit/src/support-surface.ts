/**
 * `@happyvertical/smrt-product-kit/support/surface`: in-app support for a
 * signed-in host, with REST, MCP and CLI projections of
 * `./support/operations` through one path.
 *
 * Tenant and actor come only from the host's session or credential, and the
 * identity Work is told comes from the host's `identify`; nothing in a
 * request names a person. There are no guests and no admin tier here (use
 * `createSupportHandler` for those). The Work secret stays in this module's
 * client and appears in no result, error or log.
 *
 * Server-only.
 *
 * @packageDocumentation
 */
import {
  createOperationSurface,
  type OperationContext,
  OperationError,
  type OperationErrorCode,
  type OperationSurface,
  type OperationSurfaceOptions,
} from '@happyvertical/smrt-core/operation-surface';
import {
  createSupportClient,
  isSupportExternalUserId,
  type SupportClient,
} from '@happyvertical/smrt-support-contract';
import type { ProductEnv } from './env.js';
import {
  isJsonContentType,
  MAX_SUPPORT_REQUEST_BODY_BYTES,
  readJsonBody,
} from './support/body.js';
import { resolveSupportConfig, type SupportConfig } from './support/config.js';
import { SupportKitError } from './support/errors.js';
import type { SupportCallerIdentity } from './support/guest.js';
import {
  createMemoryRateLimiter,
  type SupportRateLimiter,
} from './support/rate-limit.js';
import {
  getSupportRequest,
  listSupportRequests,
  replyToSupportRequest,
  submitSupportRequest,
} from './support/service.js';
import {
  SUPPORT_OPERATIONS,
  type SupportOperationName,
} from './support-operations.js';

export * from './support-operations.js';

/** Who Work is told the person is. */
export interface SupportPerson {
  externalUserId: string;
  displayName?: string;
  email?: string;
}

export interface SupportSurfaceOptions
  extends Pick<
    OperationSurfaceOptions<SupportOperationName>,
    'permit' | 'around' | 'onUnexpected'
  > {
  /** Environment holding the three support variables. Default: process env. */
  env?: ProductEnv;
  /** Instead of the environment. */
  config?: SupportConfig | null;
  /** Test seam: the in-memory client of `./support/testing`. */
  client?: SupportClient | null;
  /** Injected into the Work client; default global `fetch`. */
  fetch?: typeof fetch;
  now?: () => number;
  /**
   * The signed-in person, from the host's own records for this trusted
   * context. Return null to refuse. `externalUserId` decides which requests
   * they see: keep it stable, and include the tenant if requests must not
   * follow a person between organisations.
   */
  identify: (
    context: OperationContext,
  ) => SupportPerson | null | Promise<SupportPerson | null>;
  /** Default: per-process memory limiter on `report` and `reply`. */
  rateLimit?: SupportRateLimiter;
}

export interface SupportSurface extends OperationSurface<SupportOperationName> {
  /** False while support is not configured: offer no entry and no tools. */
  readonly enabled: boolean;
}

/** The status and code a refused call answers over REST. */
class SupportOperationError extends OperationError {
  override readonly status: number;
  constructor(readonly source: SupportKitError) {
    const codes: Record<number, OperationErrorCode> = {
      400: 'invalid',
      401: 'unauthenticated',
      403: 'forbidden',
      404: 'not_found',
      413: 'invalid',
    };
    super(codes[source.status] ?? 'unavailable', source.message);
    this.status = source.status;
  }
}

/** The codes the kit's browser client already understands. */
const REST_CODES: Record<OperationErrorCode, string> = {
  unauthenticated: 'unauthorized',
  forbidden: 'forbidden',
  not_found: 'not_found',
  conflict: 'conflict',
  invalid: 'invalid_request',
  unavailable: 'support_unavailable',
  internal: 'internal_error',
};

const notConfigured = () =>
  new OperationError('unavailable', 'Support is not configured');

function restTarget(
  method: string,
  path: string,
): { name: SupportOperationName; submissionId?: string } | null {
  const [head, id, tail, ...rest] = path.split('/').filter(Boolean);
  if (rest.length) return null;
  if (head === 'status' && !id && method === 'GET') return { name: 'status' };
  if (head !== 'requests') return null;
  if (!id)
    return method === 'GET'
      ? { name: 'list' }
      : method === 'POST'
        ? { name: 'report' }
        : null;
  let submissionId: string;
  try {
    submissionId = decodeURIComponent(id);
  } catch {
    return null;
  }
  if (!tail) return method === 'GET' ? { name: 'get', submissionId } : null;
  return tail === 'messages' && method === 'POST'
    ? { name: 'reply', submissionId }
    : null;
}

export function createSupportSurface(
  options: SupportSurfaceOptions,
): SupportSurface {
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
            ...config,
            fetch: options.fetch,
            now: options.now,
          })
        : null;
  const enabled = client !== null;
  const limit =
    options.rateLimit ?? createMemoryRateLimiter({ now: options.now });

  const person = async (
    context: OperationContext,
  ): Promise<SupportCallerIdentity> => {
    // Requests belong to a person; a service identity has none.
    const found =
      context.actor.type === 'user' ? await options.identify(context) : null;
    if (!found || !isSupportExternalUserId(found.externalUserId))
      throw new OperationError(
        'forbidden',
        'Support requests belong to a signed-in person.',
      );
    return {
      externalUserId: found.externalUserId,
      ...(found.displayName ? { displayName: found.displayName } : {}),
      ...(found.email ? { email: found.email } : {}),
      isAnonymous: false,
    };
  };

  const around = options.around;
  const surface = createOperationSurface<SupportOperationName>({
    operations: SUPPORT_OPERATIONS,
    permit: options.permit,
    onUnexpected: options.onUnexpected,
    // Audit the call without storing the report's diagnostic payload.
    around:
      around &&
      ((call, run) => {
        const input = { ...call.input };
        for (const field of ['screenshot', 'diagnostics', 'logExcerpt']) {
          if (Object.hasOwn(input, field)) input[field] = '[omitted]';
        }
        return around({ ...call, input }, run);
      }),
    async run(name, context, input) {
      if (name === 'status') return { enabled };
      if (!client) throw notConfigured();
      const caller = await person(context);
      try {
        if (name === 'list') {
          const query = new URLSearchParams();
          for (const key of ['limit', 'cursor', 'since'])
            if (input[key] !== undefined) query.set(key, String(input[key]));
          return { ...(await listSupportRequests(client, caller, query)) };
        }
        if (name === 'get')
          return {
            ...(await getSupportRequest(
              client,
              caller,
              input.submissionId as string,
            )),
          };
        await limit({
          action: name === 'report' ? 'submit' : 'reply',
          subject: caller.externalUserId,
        });
        if (name === 'report')
          return { ...(await submitSupportRequest(client, caller, input)) };
        const { submissionId, ...reply } = input;
        return {
          ...(await replyToSupportRequest(
            client,
            caller,
            submissionId as string,
            reply,
          )),
        };
      } catch (error) {
        if (error instanceof SupportKitError)
          throw new SupportOperationError(error);
        throw error;
      }
    },
  });

  const reply = (body: unknown, status = 200, headers?: HeadersInit) =>
    Response.json(body, {
      status,
      headers: { 'cache-control': 'no-store', ...headers },
    });
  const failed = (error: unknown) => {
    const failure =
      error instanceof OperationError
        ? error
        : new OperationError('internal', 'Support request failed');
    const source =
      failure instanceof SupportOperationError ? failure.source : null;
    return reply(
      {
        error: failure.message,
        code: source?.code ?? REST_CODES[failure.code],
      },
      failure.status,
      source?.retryAfterSeconds
        ? { 'retry-after': String(source.retryAfterSeconds) }
        : undefined,
    );
  };

  return {
    ...surface,
    enabled,
    /** The routes the kit's browser client calls, under the host's mount. */
    async rest(request, { path, context }) {
      try {
        const target = restTarget(request.method, path);
        if (!target) throw new OperationError('not_found', 'Not found');
        // Refuse an anonymous caller before reading what they sent.
        if (!context)
          throw new OperationError('unauthenticated', 'Sign in to continue.');
        let input: Record<string, unknown> = {};
        if (request.method === 'POST') {
          const origin = request.headers.get('origin');
          if (origin && origin !== new URL(request.url).origin)
            throw new OperationError(
              'forbidden',
              'Cross-origin requests are not accepted.',
            );
          // JSON only: a cross-site form cannot send it without a preflight.
          if (!isJsonContentType(request.headers.get('content-type')))
            throw new OperationError(
              'invalid',
              'The request body must be application/json.',
            );
          let body: unknown;
          try {
            body = await readJsonBody(request, MAX_SUPPORT_REQUEST_BODY_BYTES);
          } catch (error) {
            if (error instanceof SupportKitError)
              throw new SupportOperationError(error);
            throw error;
          }
          if (!body || typeof body !== 'object' || Array.isArray(body))
            throw new OperationError(
              'invalid',
              'Request body must be a JSON object',
            );
          input = { ...(body as Record<string, unknown>) };
        } else if (target.name === 'list') {
          const query = new URL(request.url).searchParams;
          for (const key of ['cursor', 'since']) {
            const value = query.get(key)?.trim();
            if (value) input[key] = value;
          }
          const size = query.get('limit')?.trim();
          if (size) input.limit = Number(size);
        }
        // The path names the request; a body cannot name another.
        if (target.submissionId !== undefined)
          input.submissionId = target.submissionId;
        const result = await surface.invoke(target.name, context, input);
        return reply(
          result,
          request.method === 'POST' && result.created === true ? 201 : 200,
        );
      } catch (error) {
        return failed(error);
      }
    },
    // A host that is not configured offers agents nothing.
    mcpTools: (toolOptions) => (enabled ? surface.mcpTools(toolOptions) : []),
    toolScopes: () => (enabled ? surface.toolScopes() : {}),
  };
}
