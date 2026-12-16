import {
  createAuthorizationServer,
  type OAuthAuthorizationStorage,
  type OAuthClient,
  OAuthServerError,
} from '@happyvertical/auth/server';
import {
  DEFAULT_DURABLE_ATTENTION_ACTION_PREFIX,
  DURABLE_ATTENTION_MAX_FEED_BYTES,
  DURABLE_ATTENTION_MAX_ITEMS,
  DURABLE_ATTENTION_RESOURCE_PATH,
  DURABLE_ATTENTION_SCOPE,
  type DurableAttentionItem,
  durableAttentionActionHref,
  isDurableAttentionId,
  isDurableAttentionSourceId,
  parseDurableAttentionFeed,
} from '@happyvertical/smrt-attention';
import {
  SmrtOAuthAuthorizationService,
  SmrtOAuthAuthorizationStorage,
  type SmrtOAuthDurableAccess,
  type SmrtOAuthGrantSummary,
} from '@happyvertical/smrt-users';
import { createConsentTickets } from './consent-ticket.js';
import type {
  DurableAttentionActor,
  DurableAttentionConnection,
  DurableAttentionConnectionsView,
  DurableAttentionConsentView,
  DurableAttentionDiscovery,
  DurableAttentionProducer,
  DurableAttentionProducerOptions,
  DurableAttentionSourceScope,
} from './contracts.js';
import {
  accessDenied,
  assertUniqueParams,
  emptyResponse,
  handleErrors,
  invalidRequest,
  jsonBody,
  jsonResponse,
  MAX_OAUTH_REQUEST_BYTES,
  readForm,
  readHost,
} from './http.js';

const AUTHORIZE_PATH = '/oauth/authorize';
const TOKEN_PATH = '/oauth/token';
const REVOKE_PATH = '/oauth/revoke';
const MAX_GRANT_SECONDS = 30 * 24 * 60 * 60;
const MAX_TOKEN_LENGTH = 8 * 1024;
// The SDK's opaque refresh credentials have one separator. A JWT always goes through audience verification.
const REFRESH_TOKEN_PATTERN = /^[0-9a-f-]{36}\.[A-Za-z0-9_-]{32,}$/iu;
const AUTHORIZATION_FIELDS = new Set([
  'client_id',
  'redirect_uri',
  'response_type',
  'scope',
  'resource',
  'state',
  'code_challenge',
  'code_challenge_method',
]);

function httpsCallback(raw: string): boolean {
  try {
    const url = new URL(raw);
    return (
      raw.length <= 2048 &&
      url.href === raw &&
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !raw.includes('?') &&
      !raw.includes('#')
    );
  } catch {
    return false;
  }
}

function displayName(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length <= 512 && value.trim().length > 0
  );
}

function pinnedStorage(
  storage: SmrtOAuthAuthorizationStorage,
  client: OAuthClient,
): OAuthAuthorizationStorage {
  return {
    getClient: async (id) => (id === client.id ? client : null),
    registerClient: async () => {
      throw new Error('Attention client registration is fixed.');
    },
    createAuthorizationCode: storage.createAuthorizationCode.bind(storage),
    consumeAuthorizationCode: storage.consumeAuthorizationCode.bind(storage),
    createRefreshGrant: storage.createRefreshGrant.bind(storage),
    narrowRefreshGrant: storage.narrowRefreshGrant.bind(storage),
    rotateRefreshGrant: storage.rotateRefreshGrant.bind(storage),
    revokeRefreshGrant: storage.revokeRefreshGrant.bind(storage),
    revokeAccessToken: storage.revokeAccessToken.bind(storage),
    isAccessTokenRevoked: storage.isAccessTokenRevoked.bind(storage),
  };
}

function tokenRejected(error: unknown): boolean {
  if (error instanceof OAuthServerError) return error.error === 'invalid_token';
  if (
    error instanceof Error &&
    'code' in error &&
    typeof error.code === 'string'
  ) {
    return /^ERR_(?:JWT|JWS|JOSE)_/u.test(error.code);
  }
  return false;
}

function unauthorizedFeed(): Response {
  return new Response(JSON.stringify({ error: 'invalid_token' }), {
    status: 401,
    headers: {
      'cache-control': 'private, no-store',
      'content-type': 'application/json',
      'www-authenticate': 'Bearer error="invalid_token"',
    },
  });
}

function accessAgrees(
  before: SmrtOAuthDurableAccess,
  after: SmrtOAuthDurableAccess | null,
): boolean {
  return (
    !!after &&
    after.grantId === before.grantId &&
    after.subject === before.subject &&
    after.tenantId === before.tenantId &&
    after.expiresAt.getTime() === before.expiresAt.getTime() &&
    after.permissions.length === before.permissions.length &&
    before.permissions.every((permission) =>
      after.permissions.includes(permission),
    )
  );
}

/** Mount the pinned durable Attention client alongside the product's ordinary OAuth endpoints. */
export async function createDurableAttentionProducer(
  options: DurableAttentionProducerOptions,
): Promise<DurableAttentionProducer> {
  const {
    origin,
    callbackUrl,
    clientId,
    clientName,
    lifetimeSeconds,
    resolveAuthorityVersion,
    emitExtendedFeed = false,
  } = options;
  const actionPathPrefix =
    options.actionPathPrefix ?? DEFAULT_DURABLE_ATTENTION_ACTION_PREFIX;
  const action = { origin, actionPathPrefix };
  const secret = Buffer.from(options.consentSecret);
  const scope = DURABLE_ATTENTION_SCOPE;
  const permissions = options.scopePermissions?.[scope];
  if (
    !durableAttentionActionHref(action, {
      companyId: 'company',
      projectId: 'project',
      id: 'item',
    }) ||
    !httpsCallback(callbackUrl) ||
    !isDurableAttentionId(clientId) ||
    !displayName(clientName) ||
    clientName.length > 256 ||
    secret.length < 32 ||
    !Number.isInteger(lifetimeSeconds) ||
    lifetimeSeconds < 1 ||
    lifetimeSeconds > MAX_GRANT_SECONDS ||
    typeof resolveAuthorityVersion !== 'function' ||
    typeof emitExtendedFeed !== 'boolean' ||
    typeof options.authenticate !== 'function' ||
    typeof options.companyName !== 'function' ||
    !Object.hasOwn(options.scopePermissions ?? {}, scope) ||
    !Array.isArray(permissions) ||
    permissions.some(
      (permission) => typeof permission !== 'string' || !permission.trim(),
    ) ||
    !Array.isArray(options.sources) ||
    options.sources.length === 0 ||
    options.sources.length > DURABLE_ATTENTION_MAX_ITEMS ||
    options.sources.some(
      (source) =>
        !isDurableAttentionSourceId(source?.id) ||
        typeof source.list !== 'function',
    ) ||
    new Set(options.sources.map((source) => source.id)).size !==
      options.sources.length
  )
    throw new TypeError('Invalid durable Attention producer configuration.');

  const sources = options.sources.map((source) => ({
    id: source.id,
    list: source.list.bind(source),
  }));
  const resource = `${origin}${DURABLE_ATTENTION_RESOURCE_PATH}`;
  const issuer = `${origin}/oauth`;
  const discovery: DurableAttentionDiscovery = {
    version: 2,
    issuer,
    clientId,
    clientName,
    redirectUri: callbackUrl,
    authorizationEndpoint: `${origin}${AUTHORIZE_PATH}`,
    tokenEndpoint: `${origin}${TOKEN_PATH}`,
    revocationEndpoint: `${origin}${REVOKE_PATH}`,
    resource,
    scope,
    actionPathPrefix,
    codeChallengeMethod: 'S256',
  };
  const authorization = await SmrtOAuthAuthorizationService.create({
    db: options.db,
    scopePermissions: { [scope]: [...permissions] },
    durableConsent: {
      allowedGrants: [{ clientId, resource, scopes: [scope] }],
      lifetimeSeconds,
      resolveAuthorityVersion,
    },
  });
  const storage = await SmrtOAuthAuthorizationStorage.create({
    db: options.db,
    refreshRevocationBinding: { clientId, resource },
  });
  const server = createAuthorizationServer({
    issuer,
    signingKey: options.signingKey,
    storage: pinnedStorage(storage, {
      id: clientId,
      createdAt: new Date(),
      tokenEndpointAuthMethod: 'none',
      redirectUris: [callbackUrl],
      allowedScopes: [scope],
      allowedResources: [resource],
    }),
    identity: authorization.identity,
    scopes: [scope],
    resources: [resource],
    dynamicClientRegistration: false,
    issueRefreshTokens: true,
    refreshTokenLifetimeSeconds: Math.max(30, lifetimeSeconds),
    accessTokenLifetimeSeconds: Math.max(30, Math.min(300, lifetimeSeconds)),
  });
  const tickets = createConsentTickets(secret, issuer);

  async function authenticated(
    request: Request,
  ): Promise<DurableAttentionActor> {
    if (new URL(request.url).origin !== origin) throw accessDenied();
    const actor = await readHost(() => options.authenticate(request));
    if (!actor)
      throw new OAuthServerError('access_denied', 'Sign in required.', 401);
    if (
      !actor.sessionId ||
      !isDurableAttentionId(actor.subject) ||
      !isDurableAttentionId(actor.tenantId)
    ) {
      throw accessDenied();
    }
    return {
      sessionId: actor.sessionId,
      subject: actor.subject,
      tenantId: actor.tenantId,
    };
  }

  async function authorizationRequest(request: Request) {
    const url = new URL(request.url);
    const params = url.searchParams;
    if (
      url.origin !== origin ||
      url.pathname !== AUTHORIZE_PATH ||
      url.search.length > MAX_OAUTH_REQUEST_BYTES ||
      [...params.keys()].some((key) => !AUTHORIZATION_FIELDS.has(key)) ||
      params.get('client_id') !== clientId ||
      params.get('resource') !== resource ||
      params.get('scope') !== scope ||
      (params.get('state')?.length ?? 0) > 512
    )
      throw invalidRequest();
    assertUniqueParams(params);
    return server.parseAuthorizationRequest(params);
  }

  async function preview(request: Request) {
    const parsed = await authorizationRequest(request);
    const actor = await authenticated(request);
    const approval = await authorization.previewDurableConsent(
      parsed,
      actor.sessionId,
    );
    if (
      approval.subject !== actor.subject ||
      approval.tenantId !== actor.tenantId
    )
      throw accessDenied();
    return { parsed, actor, approval };
  }

  function sameOriginPost(request: Request) {
    if (
      request.headers.get('origin') !== origin ||
      new URL(request.url).origin !== origin
    )
      throw accessDenied();
  }

  async function prepareConsent(request: Request) {
    if (request.method !== 'GET') return emptyResponse(405, { allow: 'GET' });
    return handleErrors(async () => {
      const { parsed, actor, approval } = await preview(request);
      const companyName = await readHost(() =>
        options.companyName(actor.tenantId),
      );
      if (!displayName(companyName)) throw accessDenied();
      return jsonResponse({
        clientName,
        companyName,
        scope,
        expiresInSeconds: approval.lifetimeSeconds,
        ticket: tickets.issue(parsed, actor, approval),
      } satisfies DurableAttentionConsentView);
    });
  }

  async function submitConsent(request: Request) {
    if (request.method !== 'POST') return emptyResponse(405, { allow: 'POST' });
    return handleErrors(async () => {
      sameOriginPost(request);
      const form = await readForm(request);
      const decision = form.get('decision');
      const ticket = form.get('ticket');
      if (
        (decision !== 'approve' && decision !== 'deny') ||
        !ticket ||
        form.size !== 2
      )
        throw invalidRequest();
      const { parsed, actor, approval } = await preview(request);
      const approvalId = tickets.verify(ticket, parsed, actor, approval);
      if (decision === 'deny') {
        const redirect = new URL(callbackUrl);
        redirect.searchParams.set('error', 'access_denied');
        if (parsed.state) redirect.searchParams.set('state', parsed.state);
        redirect.searchParams.set('iss', issuer);
        return emptyResponse(303, { location: redirect.href });
      }
      const approved = await authorization.approveDurable(
        server,
        parsed,
        actor.sessionId,
        { ...approval, approvalId },
      );
      return emptyResponse(303, { location: approved.redirectUri });
    });
  }

  function marked(params: URLSearchParams): boolean {
    return (
      params.getAll('client_id').includes(clientId) ||
      params.getAll('resource').includes(resource)
    );
  }

  async function verifiedToken(token: string) {
    try {
      const payload = await server.verifyAccessToken(token, resource);
      return payload.client_id === clientId && payload.scope === scope
        ? payload
        : null;
    } catch (error) {
      if (tokenRejected(error)) return null;
      throw error;
    }
  }

  async function protocol(request: Request): Promise<Response | null> {
    return handleErrors(async () => {
      const url = new URL(request.url);
      const query = url.searchParams;
      if (url.pathname === AUTHORIZE_PATH) {
        if (!marked(query)) return null;
        if (request.method === 'GET') return prepareConsent(request);
        if (request.method === 'POST') return submitConsent(request);
        return emptyResponse(405, { allow: 'GET, POST' });
      }
      if (url.pathname !== TOKEN_PATH && url.pathname !== REVOKE_PATH)
        return null;
      if (request.method !== 'POST')
        return marked(query) ? emptyResponse(405, { allow: 'POST' }) : null;
      const form = await readForm(request.clone());
      if (!marked(form) && !marked(query)) return null;
      if (
        url.origin !== origin ||
        url.search ||
        form.get('client_id') !== clientId ||
        request.headers.has('authorization') ||
        form.has('client_secret')
      )
        throw invalidRequest();
      if (url.pathname === TOKEN_PATH) {
        if (
          form.get('resource') !== resource ||
          (form.has('scope') && form.get('scope') !== scope)
        )
          throw invalidRequest();
        return jsonResponse(await server.token(form));
      }
      if (form.has('resource') && form.get('resource') !== resource)
        throw invalidRequest();
      const token = form.get('token');
      if (!token || token.length > MAX_TOKEN_LENGTH) throw invalidRequest();
      if (REFRESH_TOKEN_PATTERN.test(token) || (await verifiedToken(token)))
        await server.revoke(form);
      return emptyResponse(200);
    });
  }

  async function liveAccess(token: string) {
    const payload = await verifiedToken(token);
    return payload
      ? authorization.validateDurableAccessTokenClaims(payload)
      : null;
  }

  async function feed(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.href !== resource) return emptyResponse(404);
    if (request.method !== 'GET') return emptyResponse(405, { allow: 'GET' });
    return handleErrors(async () => {
      const token = /^Bearer ([A-Za-z0-9._~-]+)$/iu.exec(
        request.headers.get('authorization') ?? '',
      )?.[1];
      if (!token || token.length > MAX_TOKEN_LENGTH) return unauthorizedFeed();
      const live = await liveAccess(token);
      if (!live) return unauthorizedFeed();
      const { subject, tenantId } = live;
      const sourceScope: DurableAttentionSourceScope = Object.freeze({
        subject,
        tenantId,
        permissions: Object.freeze([...live.permissions]),
      });
      const companyName = await readHost(() => options.companyName(tenantId));
      const items: DurableAttentionItem[] = [];
      for (const source of sources) {
        if (!accessAgrees(live, await liveAccess(token)))
          return unauthorizedFeed();
        const rows = await readHost(() => source.list(sourceScope));
        if (rows === null) throw accessDenied();
        if (
          !Array.isArray(rows) ||
          rows.length > DURABLE_ATTENTION_MAX_ITEMS - items.length
        ) {
          throw new Error('Invalid Attention source result.');
        }
        for (const row of rows) {
          if (row?.tenantId !== tenantId || row.subject !== subject)
            throw new Error('Invalid Attention source authority.');
          const {
            id,
            projectId,
            projectName,
            title,
            externalProjectRef,
            kind,
            raisedAt,
            dueAt,
            urgency,
          } = row;
          const href = durableAttentionActionHref(action, {
            companyId: tenantId,
            projectId,
            id,
          });
          if (!href) throw new Error('Invalid Attention action.');
          items.push({
            sourceId: source.id,
            id,
            ...(projectId !== undefined && { projectId }),
            ...(projectName !== undefined && { projectName }),
            title,
            href,
            ...(externalProjectRef !== undefined && { externalProjectRef }),
            ...(kind !== undefined && { kind }),
            ...(raisedAt !== undefined && { raisedAt }),
            ...(dueAt !== undefined && { dueAt }),
            ...(urgency !== undefined && { urgency }),
          });
        }
      }
      const result = parseDurableAttentionFeed(
        {
          authority: {
            subject,
            grantId: live.grantId,
            expiresAt: live.expiresAt.toISOString(),
          },
          company: { id: tenantId, name: companyName },
          items,
        },
        action,
      );
      const wireFeed = emitExtendedFeed
        ? result
        : {
            ...result,
            items: result.items.flatMap(
              ({ sourceId, id, projectId, projectName, title, href }) =>
                projectId === undefined
                  ? []
                  : [{ sourceId, id, projectId, projectName, title, href }],
            ),
          };
      const body = JSON.stringify(wireFeed);
      if (Buffer.byteLength(body) > DURABLE_ATTENTION_MAX_FEED_BYTES)
        throw new Error('Attention feed exceeds its byte limit.');
      if (!accessAgrees(live, await liveAccess(token)))
        return unauthorizedFeed();
      return jsonBody(body);
    });
  }

  function attentionConnection(
    grant: SmrtOAuthGrantSummary,
  ): grant is SmrtOAuthGrantSummary & {
    tenantId: string;
    durableExpiresAt: Date;
  } {
    return (
      grant.clientId === clientId &&
      grant.resource === resource &&
      grant.scopes.length === 1 &&
      grant.scopes[0] === scope &&
      isDurableAttentionId(grant.tenantId) &&
      !!grant.durableExpiresAt
    );
  }

  async function listConnections(request: Request): Promise<Response> {
    if (request.method !== 'GET') return emptyResponse(405, { allow: 'GET' });
    return handleErrors(async () => {
      const actor = await authenticated(request);
      const grants = (await authorization.listGrants(actor.sessionId)).filter(
        attentionConnection,
      );
      const connections: DurableAttentionConnection[] = await Promise.all(
        grants.map(async (grant) => {
          const name = await readHost(() =>
            options.companyName(grant.tenantId),
          );
          return {
            id: grant.id,
            companyId: grant.tenantId,
            companyName: displayName(name) ? name : null,
            createdAt: grant.createdAt?.toISOString() ?? null,
            expiresAt: grant.durableExpiresAt.toISOString(),
            revokedAt: grant.revokedAt?.toISOString() ?? null,
          };
        }),
      );
      return jsonResponse({
        connections,
      } satisfies DurableAttentionConnectionsView);
    });
  }

  async function revokeConnection(request: Request): Promise<Response> {
    if (request.method !== 'POST') return emptyResponse(405, { allow: 'POST' });
    return handleErrors(async () => {
      sameOriginPost(request);
      const actor = await authenticated(request);
      const form = await readForm(request);
      const id = form.get('grantId');
      if (form.size !== 1 || !isDurableAttentionId(id)) throw invalidRequest();
      const grants = await authorization.listGrants(actor.sessionId);
      const owned = grants.some(
        (grant) => grant.id === id && attentionConnection(grant),
      );
      return jsonResponse({
        revoked:
          owned && (await authorization.revokeGrant(actor.sessionId, id)),
      });
    });
  }

  return {
    discovery: () => ({ ...discovery }),
    feed,
    protocol,
    prepareConsent,
    submitConsent,
    listConnections,
    revokeConnection,
  };
}
