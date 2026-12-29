import { createHash, randomBytes, randomUUID, webcrypto } from 'node:crypto';
import {
  createAuthorizationServer,
  OAuthServerError,
} from '@happyvertical/auth/server';
import {
  parseDurableAttentionActionHref,
  parseDurableAttentionFeed,
} from '@happyvertical/smrt-attention';
import {
  MembershipCollection,
  PermissionCollection,
  RoleCollection,
  RolePermissionCollection,
  SessionService,
  SmrtOAuthAuthorizationService,
  SmrtOAuthAuthorizationStorage,
  TenantCollection,
  UserCollection,
} from '@happyvertical/smrt-users';
import { createIsolatedTestDbFromManifest } from '@happyvertical/smrt-vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDurableAttentionProducer,
  type DurableAttentionActor,
  type DurableAttentionProducerOptions,
  type DurableAttentionSourceRow,
  type DurableAttentionSourceScope,
} from '../attention.js';

const origin = 'https://issuer.example';
const callbackUrl = 'https://consumer.example/connect/callback';
const resource = `${origin}/api/attention/v2`;
const clientId = 'registered-consumer';
const scope = 'attention.read';
const verifier = randomBytes(48).toString('base64url');
const challenge = createHash('sha256').update(verifier).digest('base64url');
const cleanups: (() => Promise<void>)[] = [];

function form(
  url: string,
  values: Record<string, string> | URLSearchParams,
  headers?: HeadersInit,
) {
  return new Request(url, {
    method: 'POST',
    body: new URLSearchParams(values),
    headers,
  });
}

async function fixture(lifetimeSeconds = 600) {
  const isolated = await createIsolatedTestDbFromManifest({
    prefix: 'durable-attention-producer',
    includeObjects: [
      'User',
      'Tenant',
      'Role',
      'Permission',
      'RolePermission',
      'Membership',
      'MembershipOverride',
      'TenantPermissionOverride',
      'Group',
      'GroupMember',
      'GroupRole',
      'Session',
      'UsersOAuthClient',
      'UsersOAuthAuthorizationCode',
      'UsersOAuthAuthorization',
      'UsersOAuthRefreshGrant',
      'UsersOAuthRefreshFamily',
      'UsersOAuthAccessTokenRevocation',
    ],
  });
  cleanups.push(isolated.cleanup);
  await isolated.db.rollback();
  const db = isolated.baseDb;
  const users = await UserCollection.create({ db });
  const tenants = await TenantCollection.create({ db });
  const memberships = await MembershipCollection.create({ db });
  const sessions = await SessionService.create({ db, autoExtend: false });
  const user = await users.create({ email: `${randomUUID()}@owner.example` });
  const other = await users.create({ email: `${randomUUID()}@other.example` });
  const tenant = await tenants.create({ name: 'Native company' });
  const otherTenant = await tenants.create({ name: 'Second company' });
  const role = await (await RoleCollection.create({ db })).create({
    name: 'Attention reader',
  });
  const permissions = await PermissionCollection.create({ db });
  const permission =
    (await permissions.findBySlug('catalog.read')) ??
    (await permissions.create({ slug: 'catalog.read', name: 'Catalog read' }));
  for (const object of [user, other, tenant, otherTenant, role, permission])
    await object.save();
  await (await RolePermissionCollection.create({ db })).addPermission(
    role.id as string,
    permission.id as string,
  );
  const subject = user.id as string;
  const tenantId = tenant.id as string;
  const otherTenantId = otherTenant.id as string;
  for (const pair of [
    { userId: subject, tenantId },
    { userId: subject, tenantId: otherTenantId },
    { userId: other.id, tenantId: otherTenantId },
  ])
    await (await memberships.create({ ...pair, roleId: role.id })).save();

  const newSession = async (sub = subject, company = tenantId) =>
    (await sessions.createSession(sub, company, { authMethod: 'magic-link' }))
      .sessionId;
  let sessionId = await newSession();
  const lookupActor = vi.fn(
    async (request: Request): Promise<DurableAttentionActor | null> => {
      const id = request.headers.get('x-test-interactive-session');
      if (!id) return null;
      const session = await sessions.loadSessionContextById(id);
      return session?.tenantId && session.authMethod === 'magic-link'
        ? {
            sessionId: id,
            subject: session.user.id as string,
            tenantId: session.tenantId,
          }
        : null;
    },
  );
  const signingKeys = await webcrypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  let authorityVersion = 'epoch-a';
  const firstRows = vi.fn(
    (
      sourceScope: DurableAttentionSourceScope,
    ): readonly DurableAttentionSourceRow[] | null => [
      {
        subject: sourceScope.subject,
        tenantId: sourceScope.tenantId,
        id: 'native-item',
        projectId: 'native-project',
        projectName: 'Actual project',
        title: 'Native pending item',
      },
    ],
  );
  const lastRows = vi.fn(
    async (
      sourceScope: DurableAttentionSourceScope,
    ): Promise<readonly DurableAttentionSourceRow[]> => [
      {
        subject: sourceScope.subject,
        tenantId: sourceScope.tenantId,
        id: 'native-item',
        projectId: 'second-project',
        projectName: 'Second project',
        title: 'Item from another source',
      },
    ],
  );
  const config: DurableAttentionProducerOptions = {
    db,
    origin,
    callbackUrl,
    clientId,
    clientName: 'Configured consumer',
    signingKey: {
      algorithm: 'ES256',
      keyId: 'attention',
      ...signingKeys,
      publicJwk: await webcrypto.subtle.exportKey('jwk', signingKeys.publicKey),
    },
    consentSecret: randomBytes(32),
    lifetimeSeconds,
    resolveAuthorityVersion: () => authorityVersion,
    scopePermissions: { [scope]: ['catalog.read'] },
    sources: [
      { id: 'review', list: firstRows },
      { id: 'assignment', list: lastRows },
    ],
    authenticate: lookupActor,
    companyName: async (id) => (await tenants.get(id))?.name ?? null,
  };
  const producer = await createDurableAttentionProducer(config);
  const metadata = producer.discovery();
  const authorizeUrl = new URL(metadata.authorizationEndpoint);
  authorizeUrl.search = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: callbackUrl,
    resource,
    scope,
    state: 'exact-request-state',
    code_challenge_method: 'S256',
    code_challenge: challenge,
  }).toString();
  const actorHeaders = (id = sessionId) => ({
    'x-test-interactive-session': id,
  });
  const preview = (url = authorizeUrl, id = sessionId) =>
    producer.prepareConsent(new Request(url, { headers: actorHeaders(id) }));
  const approve = (
    ticket: string,
    url = authorizeUrl,
    id = sessionId,
    from = origin,
    decision = 'approve',
  ) =>
    producer.submitConsent(
      form(
        url.href,
        { decision, ticket },
        { ...actorHeaders(id), origin: from },
      ),
    );
  const exchange = (code: string, binding = resource) =>
    producer.protocol(
      form(metadata.tokenEndpoint, {
        grant_type: 'authorization_code',
        client_id: clientId,
        redirect_uri: callbackUrl,
        resource: binding,
        code_verifier: verifier,
        code,
      }),
    );
  const refresh = (token: string, more?: Record<string, string>) =>
    producer.protocol(
      form(metadata.tokenEndpoint, {
        grant_type: 'refresh_token',
        client_id: clientId,
        resource,
        refresh_token: token,
        ...more,
      }),
    );
  const feed = (token: string, target = producer) =>
    target.feed(
      new Request(resource, { headers: { authorization: `Bearer ${token}` } }),
    );
  const codeFrom = (response: Response) =>
    new URL(response.headers.get('location') ?? '').searchParams.get(
      'code',
    ) as string;
  const issue = async () => {
    const response = await preview();
    expect(response.status).toBe(200);
    const { ticket } = await response.json();
    const approved = await approve(ticket);
    expect(approved.status).toBe(303);
    const tokenResponse = await exchange(codeFrom(approved));
    expect(tokenResponse?.status).toBe(200);
    return tokenResponse?.json() as Promise<{
      access_token: string;
      refresh_token: string;
    }>;
  };
  const settingsUrl = `${origin}/settings/connections`;
  const connections = (id = sessionId) =>
    producer.listConnections(
      new Request(settingsUrl, { headers: actorHeaders(id) }),
    );
  const revokeConnection = (grantId: string, id = sessionId) =>
    producer.revokeConnection(
      form(settingsUrl, { grantId }, { ...actorHeaders(id), origin }),
    );
  const revokeToken = (token: string, more?: Record<string, string>) =>
    producer.protocol(
      form(metadata.revocationEndpoint, {
        client_id: clientId,
        token,
        ...more,
      }),
    );
  return {
    config,
    producer,
    metadata,
    authorizeUrl,
    preview,
    approve,
    codeFrom,
    exchange,
    refresh,
    feed,
    issue,
    actorHeaders,
    firstRows,
    lastRows,
    subject,
    tenantId,
    otherTenantId,
    sessions,
    connections,
    revokeConnection,
    revokeToken,
    lookupActor,
    otherSignIn: () => newSession(other.id as string, otherTenantId),
    signOut: () => sessions.destroySession(sessionId),
    reauthenticateElsewhere: async () => {
      sessionId = await newSession(subject, otherTenantId);
    },
    switchTenant: async () => {
      const switched = await sessions.switchTenant(sessionId, otherTenantId);
      if (!switched.sessionId) throw new Error('Expected a switched session.');
      sessionId = switched.sessionId;
    },
    bumpEpoch: () => {
      authorityVersion += 'x';
    },
  };
}

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

describe('durable Attention producer on real OAuth storage', () => {
  it('pins discovery and consent to the current interactive browser, request and generation', async () => {
    const f = await fixture();
    expect(f.metadata).toEqual({
      version: 2,
      issuer: `${origin}/oauth`,
      clientId,
      clientName: 'Configured consumer',
      redirectUri: callbackUrl,
      authorizationEndpoint: `${origin}/oauth/authorize`,
      tokenEndpoint: `${origin}/oauth/token`,
      revocationEndpoint: `${origin}/oauth/revoke`,
      resource,
      scope,
      actionPathPrefix: '/app/attention/open',
      codeChallengeMethod: 'S256',
    });
    expect(
      await f.producer.protocol(
        new Request(`${origin}/oauth/authorize?client_id=mobile`),
      ),
    ).toBeNull();
    expect(
      await f.producer.protocol(new Request(`${origin}/oauth/jwks`)),
    ).toBeNull();
    expect(
      (await f.producer.prepareConsent(new Request(f.authorizeUrl))).status,
    ).toBe(401);
    const consent = await f.producer.protocol(
      new Request(f.authorizeUrl, { headers: f.actorHeaders() }),
    );
    expect(consent?.status).toBe(200);
    expect(consent?.headers.get('cache-control')).toContain('no-store');
    expect(consent?.headers.get('x-frame-options')).toBe('DENY');
    const view = await consent?.json();
    expect(view).toEqual({
      clientName: 'Configured consumer',
      companyName: 'Native company',
      scope,
      expiresInSeconds: 600,
      ticket: expect.any(String),
    });
    expect(
      (
        await f.approve(
          view.ticket,
          undefined,
          undefined,
          'https://foreign.example',
        )
      ).status,
    ).toBe(403);
    expect(
      (await f.approve(view.ticket, undefined, await f.otherSignIn())).status,
    ).toBe(403);
    expect((await f.approve(`${view.ticket}tampered`)).status).toBe(403);
    const different = new URL(f.authorizeUrl);
    different.searchParams.set('state', 'different');
    expect((await f.approve(view.ticket, different)).status).toBe(403);
    different.searchParams.set('scope', 'different.read');
    expect((await f.preview(different)).status).toBe(400);
    vi.setSystemTime(Date.now() + 300_001);
    expect((await f.approve(view.ticket)).status).toBe(403);
    vi.useRealTimers();
    f.bumpEpoch();
    expect((await f.approve(view.ticket)).status).toBe(403);
    const next = await (await f.preview()).json();
    const refused = await f.approve(
      next.ticket,
      undefined,
      undefined,
      undefined,
      'deny',
    );
    expect(refused.status).toBe(303);
    expect(
      new URL(refused.headers.get('location') ?? '').searchParams.get('error'),
    ).toBe('access_denied');
    const approved = await (await f.preview()).json();
    const outcomes = await Promise.all([
      f.approve(approved.ticket),
      f.approve(approved.ticket),
    ]);
    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual([
      303, 403,
    ]);
    const code = f.codeFrom(
      outcomes.find((outcome) => outcome.status === 303) as Response,
    );
    expect((await f.exchange(code, `${origin}/api/attention`))?.status).toBe(
      400,
    );
    expect((await f.exchange(code))?.status).toBe(200);
    expect((await f.exchange(code))?.status).toBe(400);
  });

  it('projects multiple sources with durable live authority across a company switch and owns account revoke', async () => {
    const f = await fixture();
    const tokens = await f.issue();
    const oldResponse = await f.feed(tokens.access_token);
    expect(oldResponse.status).toBe(200);
    const body = await oldResponse.json();
    expect(body).toMatchObject({
      authority: { subject: f.subject, grantId: expect.any(String) },
      company: { id: f.tenantId, name: 'Native company' },
      items: [
        { sourceId: 'review', id: 'native-item' },
        { sourceId: 'assignment', id: 'native-item' },
      ],
    });
    expect(
      parseDurableAttentionActionHref(body.items[0].href, { origin }),
    ).toEqual({
      companyId: f.tenantId,
      projectId: 'native-project',
      id: 'native-item',
    });
    expect(f.firstRows).toHaveBeenCalledWith({
      subject: f.subject,
      tenantId: f.tenantId,
      permissions: ['catalog.read'],
    });
    expect(f.firstRows.mock.calls[0][0]).toSatisfy(Object.isFrozen);
    expect(
      await (
        await f.revokeConnection(body.authority.grantId, await f.otherSignIn())
      ).json(),
    ).toEqual({ revoked: false });
    await f.switchTenant();
    expect(await (await f.connections()).json()).toEqual({
      connections: [
        expect.objectContaining({
          id: body.authority.grantId,
          companyId: f.tenantId,
        }),
      ],
    });
    expect(await f.signOut()).toBe(true);
    expect((await f.connections()).status).toBe(401);
    const rotated = await f.refresh(tokens.refresh_token);
    expect(rotated?.status).toBe(200);
    const rotatedTokens = await rotated?.json();
    expect(await (await f.feed(rotatedTokens.access_token)).json()).toEqual(
      body,
    );
    await f.reauthenticateElsewhere();
    expect(
      await (await f.revokeConnection(body.authority.grantId)).json(),
    ).toEqual({ revoked: true });
    expect((await f.feed(rotatedTokens.access_token)).status).toBe(401);
    expect((await f.refresh(rotatedTokens.refresh_token))?.status).toBe(400);
  });

  it('emits the closed legacy feed until enabled and restores it after rollback', async () => {
    const f = await fixture();
    const tokens = await f.issue();
    const extended = await createDurableAttentionProducer({
      ...f.config,
      emitExtendedFeed: true,
    });
    const externalProjectRef = {
      product: 'destination',
      tenantId: f.otherTenantId,
      projectId: 'destination-project',
      projectTypeKey: 'future-type',
    };
    const metadata = {
      externalProjectRef,
      kind: 'project-question',
      raisedAt: '2028-02-28T12:00:00.000Z',
      dueAt: '2028-02-29T12:00:00.000Z',
      urgency: 'critical',
    } as const;
    const projected = {
      id: 'source-item',
      title: 'Native pending item',
      projectId: 'source-project',
      projectName: 'Actual project',
    };
    const standalone = { id: 'standalone-item', title: 'Company review' };
    f.firstRows.mockImplementation((bound) => [
      {
        ...bound,
        ...projected,
        ...metadata,
        href: 'https://other.example/path',
      },
      { ...bound, ...standalone, ...metadata },
    ]);
    f.lastRows.mockResolvedValue([]);

    const projectHref = `${origin}/app/attention/open/${f.tenantId}/${projected.projectId}/${projected.id}`;
    const projectlessHref = `${origin}/app/attention/open/${f.tenantId}/${standalone.id}`;
    const legacyItem = { sourceId: 'review', ...projected, href: projectHref };
    const legacy = await f.feed(tokens.access_token);
    expect(legacy.status).toBe(200);
    const legacyBody = await legacy.json();
    expect(legacyBody.items).toStrictEqual([legacyItem]);

    const optIn = await f.feed(tokens.access_token, extended);
    expect(optIn.status).toBe(200);
    const payload = parseDurableAttentionFeed(await optIn.json(), { origin });
    expect(payload).toStrictEqual({
      authority: legacyBody.authority,
      company: { id: f.tenantId, name: 'Native company' },
      items: [
        { ...legacyItem, ...metadata },
        {
          sourceId: 'review',
          ...standalone,
          href: projectlessHref,
          ...metadata,
        },
      ],
    });
    expect(extended.discovery()).toStrictEqual(f.metadata);
    const rolledBack = await createDurableAttentionProducer({
      ...f.config,
      emitExtendedFeed: false,
    });
    expect(
      await (await f.feed(tokens.access_token, rolledBack)).json(),
    ).toStrictEqual(legacyBody);
    expect(
      parseDurableAttentionActionHref(projectlessHref, { origin }),
    ).toBeNull();
    expect(
      parseDurableAttentionActionHref(projectlessHref, {
        origin,
        allowProjectless: true,
      }),
    ).toStrictEqual({ companyId: f.tenantId, id: standalone.id });
    const action = new Request(projectlessHref);
    expect(await rolledBack.protocol(action)).toBeNull();
    expect((await rolledBack.feed(action)).status).toBe(404);
  });

  it('rejects forged source scope, duplicate projectless actions, and revocation during the extended feed', async () => {
    const f = await fixture();
    const tokens = await f.issue();
    const extended = await createDurableAttentionProducer({
      ...f.config,
      emitExtendedFeed: true,
    });
    const row = {
      tenantId: f.tenantId,
      subject: f.subject,
      id: 'standalone',
      title: 'Projectless item',
      externalProjectRef: {
        product: 'destination',
        tenantId: f.tenantId,
        projectId: 'plausible-project',
      },
    };
    for (const forged of [
      { ...row, tenantId: f.otherTenantId },
      { ...row, subject: 'other-person' },
      {
        ...row,
        externalProjectRef: {
          ...row.externalProjectRef,
          projectId: '../project',
        },
      },
    ]) {
      f.firstRows.mockReturnValueOnce([forged]);
      const denied = await f.feed(tokens.access_token, extended);
      expect(denied.status).toBe(503);
      expect(await denied.text()).not.toContain('Projectless item');
    }
    f.firstRows.mockReturnValueOnce([row]);
    f.lastRows.mockResolvedValueOnce([row]);
    expect((await f.feed(tokens.access_token, extended)).status).toBe(503);

    f.lastRows.mockClear();
    f.firstRows.mockImplementationOnce(() => {
      f.bumpEpoch();
      return [row];
    });
    expect((await f.feed(tokens.access_token, extended)).status).toBe(401);
    expect(f.lastRows).not.toHaveBeenCalled();

    const current = await f.issue();
    f.firstRows.mockReturnValueOnce([row]);
    const authorized = await f.feed(current.access_token, extended);
    expect(authorized.status).toBe(200);
    const body = await authorized.json();
    expect(
      await (await f.revokeConnection(body.authority.grantId)).json(),
    ).toEqual({ revoked: true });
    expect((await f.feed(current.access_token, extended)).status).toBe(401);
  });

  it('denies refresh replay, absolute expiry, live authority change, and partial or cross-tenant output', async () => {
    const f = await fixture();
    const replay = await f.issue();
    const replacement = await (await f.refresh(replay.refresh_token))?.json();
    expect((await f.refresh(replay.refresh_token))?.status).toBe(400);
    expect((await f.feed(replacement.access_token)).status).toBe(401);
    const expiring = await f.issue();
    const start = Date.now();
    vi.setSystemTime(start + 590_000);
    const beforeDeadline = await f.refresh(expiring.refresh_token);
    expect(beforeDeadline?.status).toBe(200);
    const renewed = await beforeDeadline?.json();
    expect((await f.feed(renewed.access_token)).status).toBe(200);
    vi.setSystemTime(start + 601_000);
    expect((await f.feed(renewed.access_token)).status).toBe(401);
    expect((await f.refresh(renewed.refresh_token))?.status).toBe(400);
    vi.useRealTimers();
    const current = await f.issue();
    f.firstRows.mockReturnValueOnce(null);
    expect((await f.feed(current.access_token)).status).toBe(403);
    f.lastRows.mockRejectedValueOnce(
      new OAuthServerError('access_denied', 'Internal provider details'),
    );
    const failure = await f.feed(current.access_token);
    expect(failure.status).toBe(503);
    expect(await failure.text()).not.toContain('Internal provider details');
    f.firstRows.mockReturnValueOnce([
      {
        id: 'foreign',
        tenantId: f.otherTenantId,
        subject: f.subject,
        projectId: 'project',
        projectName: 'Foreign',
        title: 'Foreign title',
      },
    ]);
    expect((await f.feed(current.access_token)).status).toBe(503);
    f.lastRows.mockImplementationOnce(async () => {
      f.bumpEpoch();
      return [];
    });
    expect((await f.feed(current.access_token)).status).toBe(401);
  });

  it('rejects an ambiguous native action shared by two registered sources', async () => {
    const f = await fixture();
    const current = await f.issue();
    expect((await f.feed(current.access_token)).status).toBe(200);
    f.lastRows.mockImplementationOnce(async (source) => [
      {
        ...source,
        id: 'native-item',
        projectId: 'native-project',
        projectName: 'Actual project',
        title: 'Ambiguous native action',
      },
    ]);
    expect((await f.feed(current.access_token)).status).toBe(503);
  });

  it('bounds both the number and encoded size of native source rows', async () => {
    const f = await fixture();
    const tokens = await f.issue();
    const row = {
      tenantId: f.tenantId,
      subject: f.subject,
      projectId: 'project',
      projectName: 'Project',
      title: '🌟'.repeat(512),
    };
    f.firstRows.mockReturnValueOnce(
      Array.from({ length: 501 }, (_, index) => ({
        ...row,
        id: `item-${index}`,
      })),
    );
    expect((await f.feed(tokens.access_token)).status).toBe(503);
    f.firstRows.mockReturnValueOnce(
      Array.from({ length: 500 }, (_, index) => ({
        ...row,
        id: `item-${index}`,
      })),
    );
    f.lastRows.mockResolvedValueOnce([]);
    expect((await f.feed(tokens.access_token)).status).toBe(503);
  });

  it('drops the constructed feed if account revocation or SDK access revocation happens during a provider read', async () => {
    const f = await fixture();
    const first = await f.issue();
    const listing = await (await f.connections()).json();
    f.lastRows.mockImplementationOnce(async () => {
      expect(
        await (await f.revokeConnection(listing.connections[0].id)).json(),
      ).toEqual({ revoked: true });
      return [];
    });
    expect((await f.feed(first.access_token)).status).toBe(401);
    const next = await f.issue();
    f.lastRows.mockImplementationOnce(async () => {
      expect((await f.revokeToken(next.access_token))?.status).toBe(200);
      return [];
    });
    expect((await f.feed(next.access_token)).status).toBe(401);
    const rotated = await (await f.refresh(next.refresh_token))?.json();
    expect((await f.revokeToken(rotated.refresh_token))?.status).toBe(200);
    expect((await f.feed(rotated.access_token)).status).toBe(401);
  });

  it('keeps ordinary OAuth routes usable with shared storage and rejects ambiguous pinned dispatch', async () => {
    const f = await fixture();
    const legacyId = `mobile-${randomUUID()}`;
    const legacyResource = `${origin}/api/attention`;
    const storage = await SmrtOAuthAuthorizationStorage.create({
      db: f.config.db,
    });
    const auth = await SmrtOAuthAuthorizationService.create({
      db: f.config.db,
      scopePermissions: { [scope]: ['catalog.read'] },
    });
    const legacy = createAuthorizationServer({
      issuer: f.metadata.issuer,
      storage,
      identity: auth.identity,
      signingKey: f.config.signingKey,
      scopes: [scope],
      resources: [legacyResource],
    });
    await storage.registerClient({
      id: legacyId,
      createdAt: new Date(),
      allowedResources: [legacyResource],
      allowedScopes: [scope],
      redirectUris: [callbackUrl],
      tokenEndpointAuthMethod: 'none',
    });
    const params = new URLSearchParams(f.authorizeUrl.searchParams);
    params.set('client_id', legacyId);
    params.set('resource', legacyResource);
    const legacyActor = await f.lookupActor(
      new Request(f.authorizeUrl, { headers: f.actorHeaders() }),
    );
    const approved = await auth.approve(
      legacy,
      await legacy.parseAuthorizationRequest(params),
      legacyActor?.sessionId as string,
    );
    const exchangeValues = {
      client_id: legacyId,
      resource: legacyResource,
      grant_type: 'authorization_code',
      redirect_uri: callbackUrl,
      code: new URL(approved.redirectUri).searchParams.get('code') as string,
      code_verifier: verifier,
    };
    const ordinaryToken = form(f.metadata.tokenEndpoint, exchangeValues);
    expect(await f.producer.protocol(ordinaryToken)).toBeNull();
    expect(ordinaryToken.bodyUsed).toBe(false);
    const ordinary = await legacy.handle(ordinaryToken);
    expect(ordinary.status).toBe(200);
    const legacyTokens = await ordinary.json();
    expect((await f.feed(legacyTokens.access_token)).status).toBe(401);
    expect((await f.revokeToken(legacyTokens.access_token))?.status).toBe(200);
    expect(
      await legacy.verifyAccessToken(legacyTokens.access_token, legacyResource),
    ).toMatchObject({ client_id: legacyId });
    expect((await f.revokeToken(legacyTokens.refresh_token))?.status).toBe(200);
    const ordinaryRefresh = form(f.metadata.tokenEndpoint, {
      client_id: legacyId,
      resource: legacyResource,
      grant_type: 'refresh_token',
      refresh_token: legacyTokens.refresh_token,
    });
    expect(await f.producer.protocol(ordinaryRefresh)).toBeNull();
    expect((await legacy.handle(ordinaryRefresh)).status).toBe(200);
    expect(
      (
        await f.producer.protocol(
          form(f.metadata.tokenEndpoint, { ...exchangeValues, resource }),
        )
      )?.status,
    ).toBe(400);
    expect(
      (
        await f.producer.protocol(
          form(
            `${f.metadata.tokenEndpoint}?client_id=${clientId}`,
            exchangeValues,
          ),
        )
      )?.status,
    ).toBe(400);
    const duplicate = new URLSearchParams({
      ...exchangeValues,
      client_id: clientId,
      resource,
    });
    duplicate.append('client_id', legacyId);
    expect(
      (await f.producer.protocol(form(f.metadata.tokenEndpoint, duplicate)))
        ?.status,
    ).toBe(400);
    expect(
      (
        await f.revokeToken(legacyTokens.refresh_token, {
          resource: legacyResource,
        })
      )?.status,
    ).toBe(400);
    expect(
      (
        await f.producer.protocol(
          form(f.metadata.tokenEndpoint, {
            ...exchangeValues,
            client_id: clientId,
            code: 'x'.repeat(20_000),
          }),
        )
      )?.status,
    ).toBe(413);
  });

  it('rejects unsafe configuration before processing requests', async () => {
    const f = await fixture();
    for (const changes of [
      { origin: `${origin}/` },
      { callbackUrl: 'javascript:alert(1)' },
      { actionPathPrefix: '//bad.example' },
      { consentSecret: 'too short' },
      { lifetimeSeconds: 2_592_001 },
      { sources: [f.config.sources[0], f.config.sources[0]] },
    ])
      await expect(
        createDurableAttentionProducer({ ...f.config, ...changes }),
      ).rejects.toThrow(TypeError);
  });
});
