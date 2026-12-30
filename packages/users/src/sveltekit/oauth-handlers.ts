/** Fetch/SvelteKit adapters; OAuth protocol handling stays in the SDK. */
import {
  type OAuthAuthorizationServer,
  OAuthServerError,
} from '@happyvertical/auth/server';
import type { SmrtOAuthAuthorizationService } from '../services/OAuthAuthorizationService.js';

/** Structural SvelteKit event, allowing hosts to use their existing session cookie. */
export interface OAuthHandlerEvent {
  request: Request;
  url: URL;
}
/** Hosts supply only their server-side session lookup and consent UI. */
export interface OAuthHandlerOptions<Event extends OAuthHandlerEvent> {
  server: OAuthAuthorizationServer;
  authorization: SmrtOAuthAuthorizationService;
  /** Return validated explicit refusals to the OAuth client. Defaults to a local 403. */
  redirectOnExplicitDenial?: boolean;
  /** The session's row id (`locals.sessionId`), not the cookie value. */
  getSessionId(event: Event): string | null | Promise<string | null>;
}
const authorizationParameters = [
  'client_id',
  'redirect_uri',
  'response_type',
  'response_mode',
  'scope',
  'code_challenge',
  'code_challenge_method',
  'resource',
  'state',
];
const authorizationResponseParameters = [
  'code',
  'state',
  'iss',
  'error',
  'error_description',
  'error_uri',
];

async function explicitDenial(
  server: OAuthAuthorizationServer,
  params: URLSearchParams,
): Promise<Response> {
  // The SDK parser reads the first value. Only a single query response is safe.
  const responseMode = params.get('response_mode');
  if (
    authorizationParameters.some((key) => params.getAll(key).length > 1) ||
    (responseMode !== null && responseMode !== 'query')
  ) {
    throw new OAuthServerError(
      'invalid_request',
      'Invalid authorization parameters.',
    );
  }
  const parsed = await server.parseAuthorizationRequest(params);
  const callback = URL.parse(parsed.redirectUri);
  if (
    !callback ||
    callback.href.includes('#') ||
    callback.username ||
    callback.password ||
    authorizationResponseParameters.some((key) =>
      callback.searchParams.has(key),
    )
  ) {
    throw new OAuthServerError('invalid_request', 'Invalid redirect_uri.');
  }
  const response = new URLSearchParams({ error: 'access_denied' });
  if (parsed.state !== undefined) response.set('state', parsed.state);
  response.set('iss', server.discovery().issuer);
  // Append without re-encoding the client's registered query string.
  callback.search += `${callback.search ? '&' : '?'}${response}`;
  return new Response(null, {
    status: 303,
    headers: {
      location: callback.href,
      'cache-control': 'private, no-store',
    },
  });
}

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'private, no-store',
    },
  });
}
function sameOrigin(event: OAuthHandlerEvent) {
  if (event.request.headers.get('origin') !== event.url.origin)
    throw new OAuthServerError(
      'access_denied',
      'Same-origin consent required.',
      403,
    );
}
async function guarded(action: () => Promise<Response>): Promise<Response> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof OAuthServerError)
      return json(
        { error: error.error, error_description: error.description },
        error.status,
      );
    throw error;
  }
}
/** Helpers for /authorize, consent POST and account grant management; no UI assumptions. */
export function createOAuthHandlers<Event extends OAuthHandlerEvent>(
  options: OAuthHandlerOptions<Event>,
) {
  const session = async (event: Event) => {
    const id = await options.getSessionId(event);
    if (!id)
      throw new OAuthServerError('access_denied', 'Sign in required.', 401);
    return id;
  };
  return {
    /** Validated client info for the consent page; `scopes` is what consent would grant. */
    authorize: (event: Event) =>
      guarded(async () => {
        const id = await session(event);
        await options.authorization.listGrants(id); // Prove a live session, not just a cookie.
        const parsed = await options.server.parseAuthorizationRequest(
          event.url.searchParams,
        );
        // Show what consent would grant, not what the client asked for.
        const { requested, granted } =
          await options.authorization.consentScopes(parsed, id);
        return json({
          ...parsed,
          scopes: granted,
          ...(granted.length === requested.length
            ? {}
            : { requestedScopes: requested }),
        });
      }),
    /** Same-origin consent POST for approval or an opt-in explicit denial. */
    consent: (event: Event) =>
      guarded(async () => {
        if (event.request.method !== 'POST')
          return new Response(null, { status: 405 });
        sameOrigin(event);
        const id = await session(event);
        const form = await event.request.formData();
        const decision = form.get('decision');
        const ambiguous =
          options.redirectOnExplicitDenial &&
          form.getAll('decision').length !== 1;
        if (
          !ambiguous &&
          decision === 'deny' &&
          options.redirectOnExplicitDenial
        ) {
          await options.authorization.listGrants(id); // Prove the session is still live.
          return explicitDenial(options.server, event.url.searchParams);
        }
        if (ambiguous || decision !== 'approve')
          throw new OAuthServerError(
            'access_denied',
            'Authorization denied.',
            403,
          );
        const parsed = await options.server.parseAuthorizationRequest(
          event.url.searchParams,
        );
        const approved = await options.authorization.approve(
          options.server,
          parsed,
          id,
        );
        return new Response(null, {
          status: 303,
          headers: {
            location: approved.redirectUri,
            'cache-control': 'private, no-store',
          },
        });
      }),
    grants: (event: Event) =>
      guarded(async () => {
        if (event.request.method === 'GET')
          return json(
            await options.authorization.listGrants(await session(event)),
          );
        if (event.request.method !== 'POST')
          return new Response(null, { status: 405 });
        sameOrigin(event);
        const id = await session(event);
        const form = await event.request.formData();
        const grantId = form.get('grantId');
        if (typeof grantId !== 'string' || !grantId)
          throw new OAuthServerError('invalid_request', 'grantId is required.');
        return json({
          revoked: await options.authorization.revokeGrant(id, grantId),
        });
      }),
    /** Mount the SDK handler at its configured issuer paths. */
    protocol: (event: Event) => options.server.handle(event.request),
  };
}
