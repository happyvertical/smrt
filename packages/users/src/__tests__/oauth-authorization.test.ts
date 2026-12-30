import { createHash, randomUUID } from 'node:crypto';
import {
  createAuthorizationServer,
  type OAuthAuthorizationCodeGrant,
  type OAuthAuthorizationRequest,
  type OAuthRefreshGrant,
} from '@happyvertical/auth/server';
import { getRetentionTasks } from '@happyvertical/smrt-core';
import {
  createIsolatedTestDbFromManifest,
  getTestDbConfig,
  type IsolatedTestDbResult,
} from '@happyvertical/smrt-vitest';
import type { DatabaseInterface } from '@happyvertical/sql';
import { exportJWK, generateKeyPair } from 'jose';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { UsersOAuthAuthorizationCollection } from '../collections/OAuthAuthorizationCollection.js';
import { PermissionCollection } from '../collections/PermissionCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import { RolePermissionCollection } from '../collections/RolePermissionCollection.js';
import { SessionCollection } from '../collections/SessionCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import {
  OAUTH_CREDENTIALS_RETENTION_TASK,
  registerUserRetentionTasks,
  unregisterUserRetentionTasks,
} from '../retention.js';
import {
  SmrtOAuthAuthorizationService,
  type SmrtOAuthDurableConsentPolicy,
} from '../services/OAuthAuthorizationService.js';
import { SmrtOAuthAuthorizationStorage } from '../services/OAuthAuthorizationStorage.js';
import {
  OAUTH_REFRESH_REPLAY_RETENTION_MS,
  pruneOAuthCredentials,
} from '../services/oauth-retention.js';
import { SessionService } from '../services/SessionService.js';
import { createOAuthHandlers } from '../sveltekit/oauth-handlers.js';
import { MembershipStatus, TenantStatus, UserStatus } from '../types/index.js';

const objects = [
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
];
const resource = 'https://service.example/mcp';
const redirectUri = 'https://client.example/callback';
const expiresAt = () => new Date(Date.now() + 60_000);
function code(): OAuthAuthorizationCodeGrant {
  return {
    id: randomUUID(),
    codeHash: randomUUID(),
    clientId: 'client',
    subject: 'subject',
    scopes: ['read'],
    redirectUri,
    codeChallenge: 'challenge',
    expiresAt: expiresAt(),
  };
}
function refresh(): OAuthRefreshGrant {
  return {
    id: randomUUID(),
    tokenHash: randomUUID(),
    familyId: randomUUID(),
    clientId: 'client',
    subject: 'subject',
    scopes: ['read'],
    expiresAt: expiresAt(),
  };
}
function replacement() {
  return { id: randomUUID(), tokenHash: randomUUID(), expiresAt: expiresAt() };
}

describe('durable OAuth on the configured SQLite/PostgreSQL executor', () => {
  // Replica tests commit transactions, so a shared rollback fixture cannot
  // isolate their rows from other PostgreSQL files (notably permission catalogs).
  let postgresAdmin: DatabaseInterface | undefined;
  let postgresName: string | undefined;
  beforeAll(async () => {
    const config = getTestDbConfig();
    if (config.type !== 'postgres') return;
    const sql =
      await vi.importActual<typeof import('@happyvertical/sql')>(
        '@happyvertical/sql',
      );
    postgresAdmin = await sql.getDatabase({ ...config, dbid: randomUUID() });
    postgresName = `smrt_oauth_${randomUUID().replaceAll('-', '')}`;
    await postgresAdmin.query(`CREATE DATABASE "${postgresName}"`);
    const url = new URL(config.url);
    url.pathname = `/${postgresName}`;
    vi.stubEnv('DATABASE_URL', url.toString());
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (postgresAdmin && postgresName) {
      // Every connection this suite opened is closed by afterEach. FORCE needs
      // permission to terminate other roles' sessions (42501 on shared CI
      // servers), so drop plainly and retry while closed pools drain.
      const drop = `DROP DATABASE IF EXISTS "${postgresName}"`;
      try {
        for (let attempt = 0; ; attempt++) {
          try {
            await postgresAdmin.query(drop);
            break;
          } catch (error) {
            if (attempt >= 4) throw error;
            await new Promise((resolve) => setTimeout(resolve, 250));
          }
        }
      } finally {
        await postgresAdmin.close?.();
      }
    }
  });
  let isolated: IsolatedTestDbResult;
  let storage: SmrtOAuthAuthorizationStorage;
  let replica: SmrtOAuthAuthorizationStorage;
  let connections: DatabaseInterface[];
  let reconnect: () => Promise<DatabaseInterface>;
  beforeEach(async () => {
    isolated = await createIsolatedTestDbFromManifest({
      includeObjects: objects,
    });
    // These tests exercise real committed service transactions, not nested
    // savepoints in an enclosing fixture transaction.
    await isolated.db.rollback();
    connections = [];
    // Open real connections against the fixture's already migrated schema.
    // The test setup's getDatabase wrapper syncs schema and is not a runtime factory.
    const sql =
      await vi.importActual<typeof import('@happyvertical/sql')>(
        '@happyvertical/sql',
      );
    const recoverDatabase = async () => {
      const db = await sql.getDatabase({
        ...isolated.config,
        dbid: randomUUID(),
      });
      connections.push(db);
      if (isolated.config.type === 'sqlite')
        await db.query('PRAGMA foreign_keys = ON');
      return db;
    };
    reconnect = recoverDatabase;
    storage = await SmrtOAuthAuthorizationStorage.create({
      db: isolated.baseDb,
      recoverDatabase,
    });
    replica = await SmrtOAuthAuthorizationStorage.create({
      db: isolated.baseDb,
      recoverDatabase,
    });
  });
  afterEach(async () => {
    for (const db of connections ?? [])
      await (
        db as DatabaseInterface & { close?: () => Promise<void> }
      ).close?.();
    await isolated?.cleanup();
  });

  it('registers OAuth retention and previews expiry without mutating live authority', async () => {
    const now = new Date();
    const old = new Date(
      now.getTime() - OAUTH_REFRESH_REPLAY_RETENTION_MS - 1000,
    );
    const expiredCode = { ...code(), expiresAt: old };
    const liveCode = code();
    await storage.createAuthorizationCode(expiredCode);
    await storage.createAuthorizationCode(liveCode);
    await storage.revokeAccessToken({ jti: 'expired', expiresAt: old });
    await storage.revokeAccessToken({ jti: 'live', expiresAt: expiresAt() });
    const dead = { ...refresh(), expiresAt: old };
    const grace = { ...refresh(), expiresAt: new Date(now.getTime() - 1000) };
    const live = refresh();
    await storage.createRefreshGrant(dead);
    await storage.createRefreshGrant(grace);
    await storage.createRefreshGrant(live);
    const db = isolated.baseDb;
    const before = await db.query(
      'SELECT * FROM users_oauth_refresh_families ORDER BY id',
    );
    registerUserRetentionTasks();
    const task = getRetentionTasks().find(
      (entry) => entry.name === OAUTH_CREDENTIALS_RETENTION_TASK,
    );
    if (!task) throw new Error('OAuth retention task was not registered');
    expect(await task.run(db, { dryRun: true, now })).toBe(4);
    expect(
      (await db.query('SELECT * FROM users_oauth_refresh_families ORDER BY id'))
        .rows,
    ).toEqual(before.rows);
    expect(await task.run(db, { dryRun: false, now })).toBe(4);
    expect(await pruneOAuthCredentials(db, { now })).toBe(0);
    expect(
      (await db.query('SELECT id FROM users_oauth_refresh_grants')).rows,
    ).toHaveLength(2);
    expect(await storage.isAccessTokenRevoked('live', now)).toBe(true);
    expect(
      (await storage.consumeAuthorizationCode({ ...liveCode, now })).status,
    ).toBe('consumed');
    expect(
      (
        await storage.rotateRefreshGrant({
          ...live,
          replacement: replacement(),
          now,
        })
      ).status,
    ).toBe('rotated');
    unregisterUserRetentionTasks();
    expect(
      getRetentionTasks().some(
        (entry) => entry.name === OAUTH_CREDENTIALS_RETENTION_TASK,
      ),
    ).toBe(false);
  });

  it('bounds old family history while preserving valid and grace-window replay detection', async () => {
    const now = new Date();
    const old = {
      ...refresh(),
      expiresAt: new Date(
        now.getTime() - OAUTH_REFRESH_REPLAY_RETENTION_MS - 1000,
      ),
    };
    await storage.createRefreshGrant(old);
    const live = replacement();
    // Model a long-lived family: this rotation happened before the old expiry.
    expect(
      (
        await storage.rotateRefreshGrant({
          ...old,
          replacement: live,
          now: new Date(old.expiresAt.getTime() - 1000),
        })
      ).status,
    ).toBe('rotated');
    expect(await pruneOAuthCredentials(isolated.baseDb, { now })).toBe(1);
    expect(
      (
        await storage.rotateRefreshGrant({
          ...live,
          clientId: old.clientId,
          replacement: replacement(),
          now,
        })
      ).status,
    ).toBe('rotated');
    // The live consumed hash survives cleanup and replay still revokes all descendants.
    await pruneOAuthCredentials(isolated.baseDb, { now });
    expect(
      (
        await replica.rotateRefreshGrant({
          ...live,
          clientId: old.clientId,
          replacement: replacement(),
          now,
        })
      ).status,
    ).toBe('replayed');
    const grace = { ...refresh(), expiresAt: new Date(now.getTime() - 1000) };
    await storage.createRefreshGrant(grace);
    await storage.rotateRefreshGrant({
      ...grace,
      replacement: replacement(),
      now: new Date(grace.expiresAt.getTime() - 1000),
    });
    await pruneOAuthCredentials(isolated.baseDb, { now });
    expect(
      (
        await replica.rotateRefreshGrant({
          ...grace,
          replacement: replacement(),
          now,
        })
      ).status,
    ).toBe('replayed');
  });

  it('serializes cleanup with rotation without orphaning the replacement family', async () => {
    const now = new Date();
    const old = {
      ...refresh(),
      expiresAt: new Date(
        now.getTime() - OAUTH_REFRESH_REPLAY_RETENTION_MS - 1000,
      ),
    };
    await storage.createRefreshGrant(old);
    const live = replacement();
    await storage.rotateRefreshGrant({
      ...old,
      replacement: live,
      now: new Date(old.expiresAt.getTime() - 1000),
    });
    const next = replacement();
    const [swept, rotated] = await Promise.allSettled([
      pruneOAuthCredentials(await reconnect(), { now }),
      replica.rotateRefreshGrant({
        ...live,
        clientId: old.clientId,
        replacement: next,
        now,
      }),
    ]);
    expect(rotated.status).toBe('fulfilled');
    if (rotated.status !== 'fulfilled') throw rotated.reason;
    expect(rotated.value.status).toBe('rotated');
    if (swept.status === 'rejected') {
      // SQLite deliberately invalidates a connection on contended rollback.
      // The sweep reports failure instead of reusing it or deleting unsafely;
      // its host must acquire a fresh connection before retrying.
      expect(isolated.config.type).toBe('sqlite');
      const failures: Array<{
        code?: string;
        connectionInvalidated?: boolean;
        message?: string;
      }> = [];
      for (
        let failure = swept.reason;
        failure && failures.length < 6;
        failure = failure.cause
      ) {
        failures.push({
          code: failure.code,
          connectionInvalidated: failure.connectionInvalidated,
          message: failure.message,
        });
      }
      expect(failures).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'SQLITE_BUSY',
            connectionInvalidated: true,
          }),
        ]),
      );
      await pruneOAuthCredentials(await reconnect(), { now });
    }
    expect(
      (
        await storage.rotateRefreshGrant({
          ...next,
          clientId: old.clientId,
          replacement: replacement(),
          now,
        })
      ).status,
    ).toBe('rotated');
  });

  it('persists client metadata and allows exactly one concurrent code consume', async () => {
    const clientId = randomUUID();
    await storage.registerClient({
      id: clientId,
      redirectUris: [redirectUri],
      allowedScopes: ['read'],
      tokenEndpointAuthMethod: 'none',
      createdAt: new Date(),
    });
    expect(await replica.getClient(clientId)).toMatchObject({
      redirectUris: [redirectUri],
    });
    const restrictedId = randomUUID();
    await storage.registerClient({
      id: restrictedId,
      redirectUris: [redirectUri],
      allowedScopes: ['read'],
      allowedResources: [],
      tokenEndpointAuthMethod: 'none',
      createdAt: new Date(),
    });
    expect((await replica.getClient(restrictedId))?.allowedResources).toEqual(
      [],
    );
    expect(
      (await replica.getClient(clientId))?.allowedResources,
    ).toBeUndefined();
    const grant = code();
    await storage.createAuthorizationCode(grant);
    const input = { ...grant, now: new Date() };
    expect(
      await storage.consumeAuthorizationCode({ ...input, clientId: 'foreign' }),
    ).toEqual({ status: 'invalid' });
    expect(
      await storage.consumeAuthorizationCode({
        ...input,
        redirectUri: 'https://evil.example',
      }),
    ).toEqual({ status: 'invalid' });
    expect(
      await storage.consumeAuthorizationCode({ ...input, resource }),
    ).toEqual({ status: 'invalid' });
    const results = await Promise.all([
      storage.consumeAuthorizationCode(input),
      replica.consumeAuthorizationCode(input),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([
      'consumed',
      'replayed',
    ]);
    const expired = { ...code(), expiresAt: new Date(0) };
    await storage.createAuthorizationCode(expired);
    expect(
      await replica.consumeAuthorizationCode({ ...expired, now: new Date() }),
    ).toEqual({ status: 'expired' });
  });

  it('serializes refresh reuse and revokes every descendant, including concurrent replacements', async () => {
    const grant = refresh();
    await storage.createRefreshGrant(grant);
    const input = { ...grant, replacement: replacement(), now: new Date() };
    expect(
      await storage.rotateRefreshGrant({ ...input, tokenHash: 'wrong' }),
    ).toEqual({ status: 'invalid' });
    expect(
      await storage.rotateRefreshGrant({ ...input, clientId: 'foreign' }),
    ).toEqual({ status: 'invalid' });
    const next = replacement();
    const result = await Promise.all([
      storage.rotateRefreshGrant(input),
      replica.rotateRefreshGrant({ ...input, replacement: next }),
    ]);
    expect(result.map((r) => r.status).sort()).toEqual(['replayed', 'rotated']);
    const winner = result[0].status === 'rotated' ? input.replacement : next;
    expect(
      await storage.rotateRefreshGrant({
        ...winner,
        clientId: grant.clientId,
        replacement: replacement(),
        now: new Date(),
      }),
    ).toEqual({ status: 'revoked' });
    await storage.revokeRefreshGrant({ ...grant, now: new Date() });
    await storage.revokeRefreshGrant({ ...grant, now: new Date() });
  });

  it('rolls back consume if replacement insertion fails and never resurrects revoked families', async () => {
    const grant = refresh();
    await storage.createRefreshGrant(grant);
    await expect(
      storage.rotateRefreshGrant({
        ...grant,
        replacement: {
          id: grant.id,
          tokenHash: 'collision',
          expiresAt: expiresAt(),
        },
        now: new Date(),
      }),
    ).rejects.toThrow();
    const next = replacement();
    expect(
      await storage.rotateRefreshGrant({
        ...grant,
        replacement: next,
        now: new Date(),
      }),
    ).toMatchObject({ status: 'rotated' });
    const outcomes = await Promise.all([
      storage.rotateRefreshGrant({
        ...next,
        clientId: grant.clientId,
        replacement: replacement(),
        now: new Date(),
      }),
      replica.revokeRefreshGrant({ ...grant, now: new Date() }),
    ]);
    expect(['rotated', 'revoked']).toContain(
      (outcomes[0] as { status: string }).status,
    );
    const rows = await isolated.baseDb.query(
      'SELECT revoked_at FROM users_oauth_refresh_grants WHERE family_id = ?',
      grant.familyId,
    );
    expect(rows.rows.every((row) => row.revoked_at != null)).toBe(true);
  });

  it('persists refresh scope narrowing and refuses expansion, reuse and revoked replacements', async () => {
    const grant = {
      ...refresh(),
      scopes: ['read', 'write'],
      claims: { permission: 'write', obsolete: true },
    };
    await storage.createRefreshGrant(grant);
    await storage.narrowRefreshGrant({
      ...grant,
      scopes: ['read'],
      claims: { permission: 'read' },
    });
    await expect(
      replica.narrowRefreshGrant({ ...grant, scopes: ['read', 'write'] }),
    ).rejects.toThrow();
    await expect(
      replica.narrowRefreshGrant({ ...grant, tokenHash: 'wrong', scopes: [] }),
    ).rejects.toThrow();
    const next = replacement();
    expect(
      await replica.rotateRefreshGrant({
        ...grant,
        replacement: next,
        now: new Date(),
      }),
    ).toMatchObject({
      status: 'rotated',
      grant: { scopes: ['read'], claims: { permission: 'read' } },
    });
    await expect(
      storage.narrowRefreshGrant({ ...grant, scopes: [] }),
    ).rejects.toThrow();
    await storage.narrowRefreshGrant({
      ...next,
      scopes: ['read'],
      claims: undefined,
    });
    const cleared = await isolated.baseDb.query(
      'SELECT claims FROM users_oauth_refresh_grants WHERE id = ?',
      next.id,
    );
    expect(JSON.parse(String(cleared.rows[0]?.claims))).toEqual({});
    await storage.revokeRefreshGrant({ ...next, now: new Date() });
    await expect(
      replica.narrowRefreshGrant({ ...next, scopes: [], claims: undefined }),
    ).rejects.toThrow();
  });

  it('requires explicit connection recovery and propagates ordinary storage failures', async () => {
    const invalidated = Object.assign(
      new Error('Connection invalidated; recreate configured adapter.'),
      { code: 'SQLITE_BUSY', connectionInvalidated: true },
    );
    const failed = {
      ...isolated.baseDb,
      transaction: async () => {
        throw invalidated;
      },
    } as DatabaseInterface;
    const fixed = await SmrtOAuthAuthorizationStorage.create({ db: failed });
    await expect(fixed.createAuthorizationCode(code())).rejects.toBe(
      invalidated,
    );
    let creations = 0;
    const recovered = await SmrtOAuthAuthorizationStorage.create({
      db: isolated.baseDb,
      recoverDatabase: async () =>
        ++creations === 1 ? failed : isolated.baseDb,
    });
    const grant = code();
    await recovered.createAuthorizationCode(grant);
    expect(creations).toBe(2);
    expect(
      await recovered.consumeAuthorizationCode({ ...grant, now: new Date() }),
    ).toMatchObject({ status: 'consumed' });
    const ordinary = new Error('Storage unavailable');
    const unavailable = await SmrtOAuthAuthorizationStorage.create({
      db: {
        ...isolated.baseDb,
        transaction: async () => {
          throw ordinary;
        },
      } as DatabaseInterface,
    });
    await expect(unavailable.createAuthorizationCode(code())).rejects.toBe(
      ordinary,
    );
  });

  it('makes access revocation durable and repeat-safe', async () => {
    const jti = randomUUID();
    expect(await storage.isAccessTokenRevoked(jti, new Date())).toBe(false);
    await Promise.all([
      storage.revokeAccessToken({ jti, expiresAt: expiresAt() }),
      storage.revokeAccessToken({ jti, expiresAt: expiresAt() }),
    ]);
    expect(await storage.isAccessTokenRevoked(jti, new Date())).toBe(true);
    expect(
      await storage.isAccessTokenRevoked(jti, new Date(Date.now() + 120_000)),
    ).toBe(false);
  });

  it('limits dedicated opaque-token revocation to the pinned client and resource', async () => {
    const pinned = await SmrtOAuthAuthorizationStorage.create({
      db: isolated.baseDb,
      refreshRevocationBinding: { clientId: 'pinned', resource },
    });
    const own = { ...refresh(), clientId: 'pinned', resource };
    const foreignClient = { ...refresh(), resource };
    const foreignResource = {
      ...refresh(),
      clientId: 'pinned',
      resource: 'https://service.example/other',
    };
    const now = new Date();
    for (const grant of [own, foreignClient, foreignResource]) {
      await storage.createRefreshGrant(grant);
      await pinned.revokeRefreshGrant({ ...grant, now });
    }
    for (const grant of [foreignClient, foreignResource]) {
      expect(
        await storage.rotateRefreshGrant({
          ...grant,
          replacement: replacement(),
          now,
        }),
      ).toMatchObject({ status: 'rotated' });
    }
    expect(
      await storage.rotateRefreshGrant({
        ...own,
        replacement: replacement(),
        now,
      }),
    ).toMatchObject({ status: 'revoked' });
  });

  async function fixture(
    narrowing: {
      scopePermissions?: Record<string, string[]>;
      requested?: string;
      callback?: string;
      refuseUnheldScopes?: boolean;
      serverScopes?: string[];
      durableConsent?: (clientId: string) => SmrtOAuthDurableConsentPolicy;
      approvalStorage?: SmrtOAuthAuthorizationStorage;
    } = {},
  ) {
    const scopePermissions = narrowing.scopePermissions ?? {
      read: ['catalog.read'],
    };
    const scopeNames = narrowing.serverScopes ?? Object.keys(scopePermissions);
    const options = { db: isolated.baseDb };
    const users = await UserCollection.create(options);
    const user = await users.create({
      email: `${randomUUID()}@owner.example.com`,
    });
    await user.save();
    const foreign = await users.create({
      email: `${randomUUID()}@foreign.example.com`,
    });
    await foreign.save();
    const tenant = await (await TenantCollection.create(options)).create({
      name: 'Workspace',
    });
    await tenant.save();
    const role = await (await RoleCollection.create(options)).create({
      name: 'Reader',
    });
    await role.save();
    const permissions = await PermissionCollection.create(options);
    const permission =
      (await permissions.findBySlug('catalog.read')) ??
      (await permissions.create({
        slug: 'catalog.read',
        name: 'Read catalog',
      }));
    await permission.save();
    await (await RolePermissionCollection.create(options)).addPermission(
      role.id as string,
      permission.id as string,
    );
    const membership = await (
      await MembershipCollection.create(options)
    ).create({ userId: user.id, tenantId: tenant.id, roleId: role.id });
    await membership.save();
    const sessions = await SessionService.create(options);
    const { sessionId } = await sessions.createSession(
      user.id as string,
      tenant.id as string,
      { authMethod: 'magic-link' },
    );
    const { sessionId: foreignSession } = await sessions.createSession(
      foreign.id as string,
    );
    const clientId = randomUUID();
    const authorization = await SmrtOAuthAuthorizationService.create({
      ...options,
      scopePermissions,
      refuseUnheldScopes: narrowing.refuseUnheldScopes,
      durableConsent: narrowing.durableConsent?.(clientId),
    });
    const keys = await generateKeyPair('ES256');
    const server = createAuthorizationServer({
      issuer: 'https://service.example/oauth',
      storage: narrowing.approvalStorage ?? storage,
      identity: authorization.identity,
      signingKey: {
        ...keys,
        publicJwk: await exportJWK(keys.publicKey),
        algorithm: 'ES256',
        keyId: 'test',
      },
      scopes: scopeNames,
      resources: [resource],
    });
    const callback = narrowing.callback ?? redirectUri;
    const register = (id: string, registeredCallback = callback) =>
      storage.registerClient({
        id,
        redirectUris: [registeredCallback],
        allowedScopes: scopeNames,
        tokenEndpointAuthMethod: 'none',
        createdAt: new Date(),
      });
    await register(clientId);
    const verifier = 'a'.repeat(43);
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: callback,
      response_type: 'code',
      scope: narrowing.requested ?? 'read',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      resource,
    });
    const request = await server.parseAuthorizationRequest(params);
    const exchange = (
      approved: { redirectUri: string },
      exchangeClient = clientId,
    ) =>
      server.token(
        new URLSearchParams({
          grant_type: 'authorization_code',
          code: new URL(approved.redirectUri).searchParams.get(
            'code',
          ) as string,
          client_id: exchangeClient,
          redirect_uri: callback,
          code_verifier: verifier,
          resource,
        }),
      );
    const issue = async (as = sessionId) =>
      exchange(await authorization.approve(server, request, as));
    return {
      clientId,
      user,
      foreign,
      tenant,
      membership,
      role,
      permission,
      sessions,
      sessionId,
      foreignSession,
      authorization,
      server,
      params,
      request,
      exchange,
      issue,
      register,
    };
  }

  describe('explicit durable tenant consent', () => {
    async function durableFixture(
      initiallyAllowed = true,
      approvalStorage?: SmrtOAuthAuthorizationStorage,
    ) {
      let epoch = 'generation-1';
      let allowed = initiallyAllowed;
      let available = true;
      let allowedOtherMembership: string | undefined;
      let duringCheck: (() => Promise<void>) | undefined;
      const options = { db: isolated.baseDb };
      const f = await fixture({
        approvalStorage,
        scopePermissions: { read: ['catalog.read'], other: ['catalog.read'] },
        durableConsent: (clientId) => ({
          get allowedGrants() {
            return allowed ? [{ clientId, resource, scopes: ['read'] }] : [];
          },
          lifetimeSeconds: 600,
          resolveAuthorityVersion: async (binding) => {
            if (!available) throw new Error('Generation is unavailable');
            if (duringCheck) {
              const callback = duringCheck;
              duringCheck = undefined;
              await callback();
            }
            return binding.subject === f.user.id &&
              ((binding.tenantId === f.tenant.id &&
                binding.membershipId === f.membership.id) ||
                binding.membershipId === allowedOtherMembership)
              ? epoch
              : null;
          },
        }),
      });
      const otherTenant = await (await TenantCollection.create(options)).create(
        {
          name: 'Second company',
        },
      );
      await otherTenant.save();
      const otherMembership = await (
        await MembershipCollection.create(options)
      ).create({
        userId: f.user.id,
        tenantId: otherTenant.id,
        roleId: f.role.id,
      });
      await otherMembership.save();
      const approve = (
        request: OAuthAuthorizationRequest = f.request,
        sessionId = f.sessionId,
      ) => f.authorization.approveDurable(f.server, request, sessionId);
      const verified = async (accessToken: string) =>
        f.server.verifyAccessToken(accessToken, resource);
      const refreshToken = (value: string, scope?: string) =>
        f.server.token(
          new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: value,
            client_id: f.clientId,
            resource,
            ...(scope === undefined ? {} : { scope }),
          }),
        );
      return {
        ...f,
        otherTenant,
        approve,
        verified,
        refreshToken,
        issueDurable: async (sessionId = f.sessionId) =>
          f.exchange(await approve(f.request, sessionId)),
        setAllowed: (value: boolean) => {
          allowed = value;
        },
        setAvailable: (value: boolean) => {
          available = value;
        },
        allowOtherMembership: () => {
          allowedOtherMembership = otherMembership.id as string;
        },
        setEpoch: (value: string) => {
          epoch = value;
        },
        onNextAuthorityCheck: (callback: () => Promise<void>) => {
          duringCheck = callback;
        },
      };
    }

    it('previews without writing and rejects bindings stale by authority or tenant switch', async () => {
      const f = await durableFixture();
      const storedGrants = async () =>
        (
          await isolated.baseDb.query(
            'SELECT id FROM users_oauth_authorizations WHERE subject = ?',
            f.user.id,
          )
        ).rows;
      const expected = await f.authorization.previewDurableConsent(
        f.request,
        f.sessionId,
      );
      expect(expected).toEqual({
        subject: f.user.id,
        tenantId: f.tenant.id,
        membershipId: f.membership.id,
        authorityVersion: 'generation-1',
        lifetimeSeconds: 600,
      });
      expect(await storedGrants()).toEqual([]);

      f.setEpoch('generation-2');
      await expect(
        f.authorization.approveDurable(
          f.server,
          f.request,
          f.sessionId,
          expected,
        ),
      ).rejects.toMatchObject({ error: 'access_denied' });
      const originalTenant = await f.authorization.previewDurableConsent(
        f.request,
        f.sessionId,
      );
      f.allowOtherMembership();
      const switched = await f.sessions.switchTenant(
        f.sessionId,
        f.otherTenant.id as string,
      );
      if (!switched.sessionId) throw new Error('Expected a rotated session');
      const newTenant = await f.authorization.previewDurableConsent(
        f.request,
        switched.sessionId,
      );
      expect(newTenant).toMatchObject({
        tenantId: f.otherTenant.id,
        authorityVersion: originalTenant.authorityVersion,
      });
      await expect(
        f.authorization.approveDurable(
          f.server,
          f.request,
          switched.sessionId,
          originalTenant,
        ),
      ).rejects.toMatchObject({ error: 'access_denied' });
      expect(await storedGrants()).toEqual([]);
    });

    it('issues one code per approval ID and keeps it consumed after revocation', async () => {
      // Use the same executor for the ORM grant and SDK code writes, as a
      // mounted producer can do. Exercise their concurrent lock ordering.
      const approvalStorage = await SmrtOAuthAuthorizationStorage.create({
        db: isolated.baseDb,
      });
      const f = await durableFixture(true, approvalStorage);
      const expected = {
        ...(await f.authorization.previewDurableConsent(
          f.request,
          f.sessionId,
        )),
        approvalId: randomUUID(),
      };
      const approve = () =>
        f.authorization.approveDurable(
          f.server,
          f.request,
          f.sessionId,
          expected,
        );
      const results = await Promise.allSettled([approve(), approve()]);
      const accepted = results.find((result) => result.status === 'fulfilled');
      const refused = results.find((result) => result.status === 'rejected');
      if (!accepted || !refused)
        throw new Error('Expected one accepted consent');
      expect(refused.reason).toMatchObject({ error: 'access_denied' });
      const result = await f.exchange(accepted.value);
      const payload = await f.verified(result.access_token);
      expect(
        await f.authorization.validateDurableAccessTokenClaims(payload),
      ).toMatchObject({
        grantId: expected.approvalId,
        permissions: ['catalog.read'],
      });
      expect(
        await f.authorization.revokeGrant(f.sessionId, expected.approvalId),
      ).toBe(true);
      await expect(approve()).rejects.toMatchObject({ error: 'access_denied' });
      expect(
        await f.authorization.validateDurableAccessTokenClaims(payload),
      ).toBeNull();
    });

    it('keeps the approval ID consumed when SDK code issuance fails', async () => {
      const f = await durableFixture();
      const failure = new Error('SDK write failed');
      const approveCode = vi
        .spyOn(f.server, 'approve')
        .mockRejectedValueOnce(failure);
      const expected = {
        ...(await f.authorization.previewDurableConsent(
          f.request,
          f.sessionId,
        )),
        approvalId: randomUUID(),
      };
      const approve = () =>
        f.authorization.approveDurable(
          f.server,
          f.request,
          f.sessionId,
          expected,
        );
      await expect(approve()).rejects.toBe(failure);
      await expect(approve()).rejects.toMatchObject({ error: 'access_denied' });
      expect(approveCode).toHaveBeenCalledTimes(1);
      expect(await f.authorization.listGrants(f.sessionId)).toEqual([
        expect.objectContaining({
          id: expected.approvalId,
          revokedAt: expect.any(Date),
        }),
      ]);
    });

    it('reserves a configured client for durable approval and invalidates its earlier session grants', async () => {
      const f = await durableFixture(false);
      const tokens = await f.issue();
      const payload = await f.verified(tokens.access_token);
      const outstanding = await f.authorization.approve(
        f.server,
        f.request,
        f.sessionId,
      );
      expect(
        await f.authorization.validateAccessTokenClaims(payload),
      ).not.toBeNull();

      f.setAllowed(true);
      await expect(
        f.authorization.consentScopes(f.request, f.sessionId),
      ).rejects.toMatchObject({ error: 'access_denied' });
      await expect(
        f.authorization.approve(f.server, f.request, f.sessionId),
      ).rejects.toMatchObject({ error: 'access_denied' });
      await expect(
        f.authorization.approve(
          f.server,
          { ...f.request, resource: undefined },
          f.sessionId,
        ),
      ).rejects.toMatchObject({ error: 'access_denied' });
      expect(
        await f.authorization.validateAccessTokenClaims(payload),
      ).toBeNull();
      await expect(f.exchange(outstanding)).rejects.toMatchObject({
        error: 'invalid_grant',
      });
      await expect(
        f.refreshToken(tokens.refresh_token as string),
      ).rejects.toMatchObject({ error: 'invalid_grant' });
      expect(
        await f.authorization.validateDurableAccessTokenClaims(
          await f.verified((await f.issueDurable()).access_token),
        ),
      ).not.toBeNull();
    });

    it('survives a switch and ordinary logout, and lets the same subject revoke independently', async () => {
      const f = await durableFixture();
      const ordinaryClient = randomUUID();
      await f.register(ordinaryClient);
      const ordinaryParams = new URLSearchParams(f.params);
      ordinaryParams.set('client_id', ordinaryClient);
      const ordinary = await f.server.parseAuthorizationRequest(ordinaryParams);
      const approved = await f.authorization.approve(
        f.server,
        ordinary,
        f.sessionId,
      );
      const legacy = await f.verified(
        (await f.exchange(approved, ordinaryClient)).access_token,
      );
      expect(
        await f.authorization.validateAccessTokenClaims(legacy),
      ).not.toBeNull();
      expect(
        await f.authorization.validateDurableAccessTokenClaims(legacy),
      ).toBeNull();
      const tokens = await f.issueDurable();
      const payload = await f.verified(tokens.access_token);
      expect(
        await f.authorization.validateAccessTokenClaims(payload),
      ).toBeNull();
      const grant =
        await f.authorization.validateDurableAccessTokenClaims(payload);
      if (!grant) throw new Error('Expected a durable grant');
      const rows = await UsersOAuthAuthorizationCollection.create({
        db: isolated.baseDb,
      });
      const row = await rows.get(grant.grantId);
      if (!row) throw new Error('Expected persisted durable consent');
      expect(row.toJSON()).toMatchObject({
        durableMembershipId: f.membership.id,
        durableAuthorityVersion: 'generation-1',
        durableExpiresAt: expect.anything(),
        durableScopePermissions: JSON.stringify({ read: ['catalog.read'] }),
      });
      const publicGrant = row.toPublicJSON();
      for (const field of [
        'durableMembershipId',
        'durableAuthorityVersion',
        'durableExpiresAt',
        'durableScopePermissions',
      ]) {
        expect(publicGrant).not.toHaveProperty(field);
      }
      expect(grant).toEqual({
        grantId: expect.any(String),
        subject: f.user.id,
        tenantId: f.tenant.id,
        clientId: f.clientId,
        resource,
        scopes: ['read'],
        permissions: ['catalog.read'],
        expiresAt: expect.any(Date),
      });
      const switched = await f.sessions.switchTenant(
        f.sessionId,
        f.otherTenant.id as string,
      );
      expect(switched.rotated).toBe(true);
      if (!switched.sessionId) throw new Error('Expected a rotated session');
      expect(
        await f.authorization.validateAccessTokenClaims(legacy),
      ).toBeNull();
      expect(
        await f.authorization.validateDurableAccessTokenClaims(payload),
      ).toEqual(grant);
      expect(
        await f.authorization.revokeGrant(f.foreignSession, grant.grantId),
      ).toBe(false);

      const rotated = await f.refreshToken(tokens.refresh_token as string);
      const rotatedPayload = await f.verified(rotated.access_token);
      expect(
        await f.authorization.validateDurableAccessTokenClaims(rotatedPayload),
      ).toEqual(grant);
      expect(await f.sessions.destroySession(switched.sessionId)).toBe(true);
      expect(
        await f.authorization.validateDurableAccessTokenClaims(rotatedPayload),
      ).toEqual(grant);
      const { sessionId: signedInElsewhere } = await f.sessions.createSession(
        f.user.id as string,
        f.otherTenant.id as string,
      );
      expect(
        await f.authorization.listGrants(signedInElsewhere),
      ).toContainEqual(
        expect.objectContaining({
          id: grant.grantId,
          durableExpiresAt: expect.any(Date),
        }),
      );
      expect(
        await f.authorization.revokeGrant(signedInElsewhere, grant.grantId),
      ).toBe(true);
      expect(
        await f.authorization.validateDurableAccessTokenClaims(rotatedPayload),
      ).toBeNull();
      await expect(
        f.refreshToken(rotated.refresh_token as string),
      ).rejects.toMatchObject({ error: 'invalid_grant' });
    });

    it('rejects unsafe consent sessions, wrong bindings, and a missing or unavailable policy', async () => {
      const f = await durableFixture();
      await expect(
        f.authorization.approveDurable(f.server, f.request, f.foreignSession),
      ).rejects.toMatchObject({ error: 'access_denied' });
      for (const options of [
        { authMethod: 'terminal' },
        { authMethod: 'mobile' },
        { authMethod: 'pin', parentSessionId: f.sessionId },
        {
          authMethod: 'magic-link',
          data: { permissionCeiling: ['catalog.read'] },
        },
        {},
      ]) {
        const { sessionId } = await f.sessions.createSession(
          f.user.id as string,
          f.tenant.id as string,
          options,
        );
        await expect(f.approve(f.request, sessionId)).rejects.toMatchObject({
          error: 'access_denied',
        });
      }
      for (const changes of [
        { clientId: randomUUID() },
        { resource: 'https://service.example/other' },
        { resource: undefined },
        { scopes: ['read', 'other'] },
        { scopes: [] },
      ]) {
        await expect(
          f.authorization.previewDurableConsent(
            { ...f.request, ...changes },
            f.sessionId,
          ),
        ).rejects.toMatchObject({ error: 'access_denied' });
        await expect(
          f.approve({ ...f.request, ...changes }),
        ).rejects.toMatchObject({ error: 'access_denied' });
      }

      const child = await (
        await TenantCollection.create({ db: isolated.baseDb })
      ).create({
        name: 'Inherited workspace',
        parentTenantId: f.tenant.id,
      });
      await child.save();
      f.role.inheritsToDescendants = true;
      await f.role.save();
      const { sessionId: inherited } = await f.sessions.createSession(
        f.user.id as string,
        child.id as string,
        {
          authMethod: 'magic-link',
        },
      );
      expect(
        (await f.sessions.loadSessionContextById(inherited))
          ?.tenantAuthorization?.membershipId,
      ).toBe(f.membership.id);
      await expect(f.approve(f.request, inherited)).rejects.toMatchObject({
        error: 'access_denied',
      });

      const payload = await f.verified((await f.issueDurable()).access_token);
      for (const changes of [
        { sub: f.foreign.id },
        { tenant_id: f.otherTenant.id },
        { client_id: randomUUID() },
        { aud: 'https://service.example/other' },
        { scope: 'other' },
        { scope: '' },
      ]) {
        expect(
          await f.authorization.validateDurableAccessTokenClaims({
            ...payload,
            ...changes,
          }),
        ).toBeNull();
      }
      const disabled = await SmrtOAuthAuthorizationService.create({
        db: isolated.baseDb,
        scopePermissions: { read: ['catalog.read'] },
      });
      await expect(
        disabled.approveDurable(f.server, f.request, f.sessionId),
      ).rejects.toMatchObject({ error: 'access_denied' });
      expect(
        await disabled.validateDurableAccessTokenClaims(payload),
      ).toBeNull();
      f.setAllowed(false);
      expect(
        await f.authorization.validateDurableAccessTokenClaims(payload),
      ).toBeNull();
      f.setAllowed(true);
      f.setAvailable(false);
      expect(
        await f.authorization.validateDurableAccessTokenClaims(payload),
      ).toBeNull();
      f.setAvailable(true);
      f.setEpoch('  ');
      await expect(f.approve()).rejects.toMatchObject({
        error: 'access_denied',
      });
      expect(
        await f.authorization.validateDurableAccessTokenClaims(payload),
      ).toBeNull();
    });

    it('requires live permissions, the exact active membership, and continuous authority', async () => {
      const f = await durableFixture();
      const tokens = await f.issueDurable();
      const payload = await f.verified(tokens.access_token);
      const db = isolated.baseDb;
      const options = { db };
      const roles = await RolePermissionCollection.create(options);
      const write = await (await PermissionCollection.create(options)).create({
        slug: 'catalog.write',
        name: 'Write catalog',
      });
      await write.save();
      await roles.addPermission(f.role.id as string, write.id as string);
      const expanded = await SmrtOAuthAuthorizationService.create({
        db,
        scopePermissions: { read: ['catalog.read', 'catalog.write'] },
        durableConsent: {
          allowedGrants: [{ clientId: f.clientId, resource, scopes: ['read'] }],
          lifetimeSeconds: 600,
          resolveAuthorityVersion: () => 'generation-1',
        },
      });
      expect(
        await expanded.validateDurableAccessTokenClaims(payload),
      ).toBeNull();
      await roles.removePermission(
        f.role.id as string,
        f.permission.id as string,
      );
      expect(
        await f.authorization.validateDurableAccessTokenClaims(payload),
      ).toBeNull();
      await roles.addPermission(f.role.id as string, f.permission.id as string);
      expect(
        await f.authorization.validateDurableAccessTokenClaims(payload),
      ).not.toBeNull();

      f.tenant.status = TenantStatus.INACTIVE;
      await f.tenant.save();
      expect(
        await f.authorization.validateDurableAccessTokenClaims(payload),
      ).toBeNull();
      f.tenant.status = TenantStatus.ACTIVE;
      await f.tenant.save();
      f.user.status = UserStatus.SUSPENDED;
      await f.user.save();
      expect(
        await f.authorization.validateDurableAccessTokenClaims(payload),
      ).toBeNull();
      f.user.status = UserStatus.ACTIVE;
      await f.user.save();

      const outstanding = await f.approve();
      f.membership.status = MembershipStatus.SUSPENDED;
      await f.membership.save();
      expect(
        await f.authorization.validateDurableAccessTokenClaims(payload),
      ).toBeNull();
      await expect(f.exchange(outstanding)).rejects.toMatchObject({
        error: 'invalid_grant',
      });
      f.membership.status = MembershipStatus.ACTIVE;
      f.setEpoch('generation-2');
      await f.membership.save();
      expect(
        await f.authorization.validateDurableAccessTokenClaims(payload),
      ).toBeNull();
      await expect(
        f.refreshToken(tokens.refresh_token as string),
      ).rejects.toMatchObject({ error: 'invalid_grant' });

      await expect(f.approve()).rejects.toMatchObject({
        error: 'access_denied',
      });
      const { sessionId: freshSessionId } = await f.sessions.createSession(
        f.user.id as string,
        f.tenant.id as string,
        { authMethod: 'magic-link' },
      );
      const nextPayload = await f.verified(
        (await f.issueDurable(freshSessionId)).access_token,
      );
      await db.query(
        'UPDATE memberships SET id = ? WHERE id = ?',
        randomUUID(),
        f.membership.id,
      );
      expect(
        await f.authorization.validateDurableAccessTokenClaims(nextPayload),
      ).toBeNull();
    });

    it('rechecks the interactive session before issuing a durable approval', async () => {
      const f = await durableFixture();
      f.onNextAuthorityCheck(async () => {
        await f.sessions.destroySession(f.sessionId);
      });
      await expect(f.approve()).rejects.toMatchObject({
        error: 'access_denied',
      });
      expect(
        (
          await isolated.baseDb.query(
            'SELECT id FROM users_oauth_authorizations WHERE subject = ?',
            f.user.id,
          )
        ).rows,
      ).toEqual([]);
    });

    it('denies after absolute expiry, refresh replay, and a revoke racing live authorization', async () => {
      const f = await durableFixture();
      const original = await f.issueDurable();
      const rotated = await f.refreshToken(original.refresh_token as string);
      const payload = await f.verified(rotated.access_token);
      expect(
        await f.authorization.validateDurableAccessTokenClaims(payload),
      ).not.toBeNull();
      await expect(
        f.refreshToken(original.refresh_token as string),
      ).rejects.toMatchObject({ error: 'invalid_grant' });
      expect(
        await f.authorization.validateDurableAccessTokenClaims(payload),
      ).toBeNull();
      await expect(
        f.refreshToken(rotated.refresh_token as string),
      ).rejects.toMatchObject({ error: 'invalid_grant' });

      const revokeTokens = await f.issueDurable();
      const revokePayload = await f.verified(revokeTokens.access_token);
      await f.server.revoke(
        new URLSearchParams({
          token: revokeTokens.refresh_token as string,
          token_type_hint: 'refresh_token',
          client_id: f.clientId,
        }),
      );
      expect(
        await f.authorization.validateDurableAccessTokenClaims(revokePayload),
      ).toBeNull();

      const expiring = await f.issueDurable();
      const expiringPayload = await f.verified(expiring.access_token);
      const access =
        await f.authorization.validateDurableAccessTokenClaims(expiringPayload);
      if (!access) throw new Error('Expected a durable grant');
      await isolated.baseDb.query(
        'UPDATE users_oauth_authorizations SET durable_expires_at = ? WHERE id = ?',
        new Date(Date.now() - 1000).toISOString(),
        access.grantId,
      );
      expect(
        await f.authorization.validateDurableAccessTokenClaims(expiringPayload),
      ).toBeNull();
      await expect(
        f.refreshToken(expiring.refresh_token as string),
      ).rejects.toMatchObject({ error: 'invalid_grant' });

      const racingPayload = await f.verified(
        (await f.issueDurable()).access_token,
      );
      const racing =
        await f.authorization.validateDurableAccessTokenClaims(racingPayload);
      if (!racing) throw new Error('Expected a durable grant');
      f.onNextAuthorityCheck(async () => {
        await f.authorization.revokeGrant(f.sessionId, racing.grantId);
      });
      expect(
        await f.authorization.validateDurableAccessTokenClaims(racingPayload),
      ).toBeNull();
    });
  });

  it('binds grants to live session/tenant/permissions and confines listing/revoke to the subject', async () => {
    const f = await fixture();
    const tokens = await f.issue();
    const payload = await f.server.verifyAccessToken(
      tokens.access_token,
      resource,
    );
    expect(
      (await f.authorization.validateAccessTokenClaims(payload))?.user.id,
    ).toBe(f.user.id);
    const grants = await f.authorization.listGrants(f.sessionId);
    expect(grants).toHaveLength(1);
    expect(JSON.stringify(grants)).not.toContain(f.sessionId);
    expect(await f.authorization.listGrants(f.foreignSession)).toEqual([]);
    expect(
      await f.authorization.revokeGrant(f.foreignSession, grants[0].id),
    ).toBe(false);
    expect(
      await f.authorization.validateAccessTokenClaims({
        ...payload,
        sub: f.foreign.id,
      }),
    ).toBeNull();
    expect(
      await f.authorization.validateAccessTokenClaims({
        ...payload,
        tenant_id: randomUUID(),
      }),
    ).toBeNull();
    expect(
      await f.authorization.validateAccessTokenClaims({
        ...payload,
        scope: 'write',
      }),
    ).toBeNull();
    expect(await f.authorization.revokeGrant(f.sessionId, grants[0].id)).toBe(
      true,
    );
    expect(await f.authorization.revokeGrant(f.sessionId, grants[0].id)).toBe(
      true,
    );
    expect(await f.authorization.validateAccessTokenClaims(payload)).toBeNull();
    await expect(
      f.server.token(
        new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: tokens.refresh_token as string,
          client_id: f.clientId,
          resource,
        }),
      ),
    ).rejects.toThrow();
  });

  it('denies live membership loss, user disablement, ceiling changes and destroyed sessions', async () => {
    const f = await fixture();
    const tokens = await f.issue();
    const payload = await f.server.verifyAccessToken(
      tokens.access_token,
      resource,
    );
    f.membership.status = MembershipStatus.INACTIVE;
    await f.membership.save();
    expect(await f.authorization.validateAccessTokenClaims(payload)).toBeNull();
    f.membership.status = MembershipStatus.ACTIVE;
    await f.membership.save();
    f.user.status = UserStatus.SUSPENDED;
    await f.user.save();
    expect(await f.authorization.validateAccessTokenClaims(payload)).toBeNull();
    f.user.status = UserStatus.ACTIVE;
    await f.user.save();
    const sessions = await SessionCollection.create({ db: isolated.baseDb });
    const session = await sessions.get(f.sessionId);
    session?.setData('permissionCeiling', []);
    await session?.save();
    expect(await f.authorization.validateAccessTokenClaims(payload)).toBeNull();
    await f.sessions.destroySession(f.sessionId);
    expect(await f.authorization.validateAccessTokenClaims(payload)).toBeNull();
  });

  it('rechecks consent before exchanging codes and cascades refresh revocation to live access', async () => {
    const f = await fixture();
    const approved = await f.authorization.approve(
      f.server,
      f.request,
      f.sessionId,
    );
    f.membership.status = MembershipStatus.INACTIVE;
    await f.membership.save();
    await expect(
      f.server.token(
        new URLSearchParams({
          grant_type: 'authorization_code',
          code: new URL(approved.redirectUri).searchParams.get(
            'code',
          ) as string,
          client_id: f.clientId,
          redirect_uri: redirectUri,
          code_verifier: 'a'.repeat(43),
          resource,
        }),
      ),
    ).rejects.toThrow();
    f.membership.status = MembershipStatus.ACTIVE;
    await f.membership.save();
    // Suspension revoked the session for good (#6044): sign in again.
    await expect(f.issue()).rejects.toThrow('Authorization denied');
    const { sessionId } = await f.sessions.createSession(
      f.user.id as string,
      f.tenant.id as string,
      { authMethod: 'magic-link' },
    );
    const tokens = await f.issue(sessionId);
    const payload = await f.server.verifyAccessToken(
      tokens.access_token,
      resource,
    );
    await f.server.revoke(
      new URLSearchParams({ token: tokens.refresh_token as string }),
    );
    expect(await f.authorization.validateAccessTokenClaims(payload)).toBeNull();
  });

  it('preserves consent permission ceilings across mapping changes and denies inactive tenants', async () => {
    const f = await fixture();
    const tokens = await f.issue();
    const payload = await f.server.verifyAccessToken(
      tokens.access_token,
      resource,
    );
    const permissions = await PermissionCollection.create({
      db: isolated.baseDb,
    });
    const elevated = await permissions.create({
      slug: `catalog.write-${randomUUID()}`,
      name: 'Write catalog',
    });
    await (
      await RolePermissionCollection.create({ db: isolated.baseDb })
    ).addPermission(f.membership.roleId, elevated.id as string);
    const changedPolicy = await SmrtOAuthAuthorizationService.create({
      db: isolated.baseDb,
      scopePermissions: { read: [elevated.slug as string] },
    });
    expect(await changedPolicy.validateAccessTokenClaims(payload)).toBeNull();
    f.tenant.status = TenantStatus.INACTIVE;
    await f.tenant.save();
    expect(await f.authorization.validateAccessTokenClaims(payload)).toBeNull();
  });

  it('denies an expired session and a revoked parent without storing bearer credentials in tokens', async () => {
    const f = await fixture();
    const { sessionId: child } = await f.sessions.createSession(
      f.user.id as string,
      f.tenant.id as string,
      {
        authMethod: 'pin',
        parentSessionId: f.sessionId,
        data: { permissionCeiling: ['catalog.read'] },
      },
    );
    const approved = await f.authorization.approve(f.server, f.request, child);
    const tokens = await f.server.token(
      new URLSearchParams({
        grant_type: 'authorization_code',
        code: new URL(approved.redirectUri).searchParams.get('code') as string,
        client_id: f.clientId,
        redirect_uri: redirectUri,
        code_verifier: 'a'.repeat(43),
        resource,
      }),
    );
    const payload = await f.server.verifyAccessToken(
      tokens.access_token,
      resource,
    );
    expect(JSON.stringify(payload)).not.toContain(child);
    expect(JSON.stringify(payload)).not.toContain(f.sessionId);
    expect(
      (await f.authorization.validateAccessTokenClaims(payload))?.permissions,
    ).toEqual(['catalog.read']);
    await f.sessions.destroySession(f.sessionId);
    expect(await f.authorization.validateAccessTokenClaims(payload)).toBeNull();
    const { sessionId: expired } = await f.sessions.createSession(
      f.user.id as string,
      f.tenant.id as string,
      { ttl: -1 },
    );
    await expect(
      f.authorization.approve(f.server, f.request, expired),
    ).rejects.toThrow();
  });

  it('requires explicit same-origin session consent and isolates account grant routes', async () => {
    const f = await fixture();
    const handlers = createOAuthHandlers({
      server: f.server,
      authorization: f.authorization,
      getSessionId: () => f.sessionId,
    });
    const url = new URL(`https://service.example/oauth/authorize?${f.params}`);
    const event = (origin: string | null, decision = 'approve') => ({
      url,
      request: new Request(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          ...(origin ? { origin } : {}),
        },
        body: new URLSearchParams({ decision }),
      }),
    });
    expect((await handlers.consent(event(null))).status).toBe(403);
    expect((await handlers.consent(event('https://evil.example'))).status).toBe(
      403,
    );
    expect((await handlers.consent(event(url.origin, 'deny'))).status).toBe(
      403,
    );
    expect((await handlers.consent(event(url.origin))).status).toBe(303);
    await f.sessions.destroySession(f.sessionId);
    expect((await handlers.consent(event(url.origin))).status).toBe(403);
  });

  describe('explicit consent denial callbacks (#6681)', () => {
    function denialEvent(
      params: URLSearchParams,
      {
        origin = 'https://service.example',
        form = new URLSearchParams({ decision: 'deny' }),
      }: { origin?: string | null; form?: URLSearchParams } = {},
    ) {
      const url = new URL('https://service.example/oauth/authorize');
      url.search = params.toString();
      return {
        url,
        request: new Request(url, {
          method: 'POST',
          headers: origin ? { origin } : {},
          body: form,
        }),
      };
    }

    it('returns a repeatable, write-free denial to the registered client, including a durable client', async () => {
      const callback = 'https://client.example/callback?keep=a%20b&keep=c';
      const f = await fixture({
        callback,
        durableConsent: (clientId) => ({
          allowedGrants: [{ clientId, resource, scopes: ['read'] }],
          lifetimeSeconds: 600,
          resolveAuthorityVersion: async () => 'generation-1',
        }),
      });
      const handlers = createOAuthHandlers({
        server: f.server,
        authorization: f.authorization,
        getSessionId: () => f.sessionId,
        redirectOnExplicitDenial: true,
      });
      const state = 'original +/#? state';
      f.params.set('state', state);
      const form = new URLSearchParams({
        decision: 'deny',
        redirect_uri: 'https://other.example/callback',
        state: 'incorrect',
        iss: 'https://other.example/',
      });

      const storedCodes = () =>
        isolated.baseDb.query(
          'SELECT id FROM users_oauth_authorization_codes WHERE client_id = ?',
          f.clientId,
        );
      expect((await storedCodes()).rows).toEqual([]);
      const response = await handlers.consent(denialEvent(f.params, { form }));
      expect(response.status).toBe(303);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      const location = response.headers.get('location') ?? '';
      expect(location.startsWith(`${callback}&`)).toBe(true);
      expect([...new URL(location).searchParams]).toEqual([
        ['keep', 'a b'],
        ['keep', 'c'],
        ['error', 'access_denied'],
        ['state', state],
        ['iss', 'https://service.example/oauth'],
      ]);
      const retry = await handlers.consent(denialEvent(f.params));
      expect(retry.headers.get('location')).toBe(location);
      f.params.delete('state');
      const noState = await handlers.consent(denialEvent(f.params));
      expect(
        new URL(noState.headers.get('location') ?? '').searchParams.has(
          'state',
        ),
      ).toBe(false);

      expect(await f.authorization.listGrants(f.sessionId)).toEqual([]);
      expect((await storedCodes()).rows).toEqual([]);
    });

    it('keeps invalid submissions and inactive sessions local', async () => {
      const f = await fixture();
      let sessionId: string | null = f.sessionId;
      const handlers = createOAuthHandlers({
        server: f.server,
        authorization: f.authorization,
        getSessionId: () => sessionId,
        redirectOnExplicitDenial: true,
      });
      async function expectLocal(
        event: ReturnType<typeof denialEvent>,
        status: number,
      ) {
        const response = await handlers.consent(event);
        expect(response.status).toBe(status);
        expect(response.headers.get('location')).toBeNull();
      }
      for (const origin of [null, 'https://foreign.example']) {
        await expectLocal(denialEvent(f.params, { origin }), 403);
      }
      for (const body of [
        '',
        'decision=other',
        'decision=deny&decision=approve',
        'decision=approve&decision=deny',
      ]) {
        await expectLocal(
          denialEvent(f.params, { form: new URLSearchParams(body) }),
          403,
        );
      }
      for (const [key, value] of [
        ['redirect_uri', 'https://client.example/callback?unregistered=true'],
        ['client_id', 'unknown'],
        ['code_challenge_method', 'plain'],
        ['code_challenge', 'invalid'],
        ['resource', 'https://foreign.example/mcp'],
        ['scope', 'unknown'],
        ['response_type', 'token'],
        ['response_mode', 'form_post'],
      ]) {
        const params = new URLSearchParams(f.params);
        params.set(key, value);
        await expectLocal(denialEvent(params), 400);
      }
      for (const key of [...f.params.keys(), 'state']) {
        const params = new URLSearchParams(f.params);
        if (key === 'state') params.set(key, 'first');
        params.append(key, 'conflicting');
        await expectLocal(denialEvent(params), 400);
      }
      for (const key of [
        'code',
        'state',
        'iss',
        'error',
        'error_description',
        'error_uri',
      ]) {
        const id = randomUUID();
        const callback = `${redirectUri}?${key}=preexisting`;
        await f.register(id, callback);
        const params = new URLSearchParams(f.params);
        params.set('client_id', id);
        params.set('redirect_uri', callback);
        await expectLocal(denialEvent(params), 400);
      }
      expect(await f.authorization.listGrants(f.sessionId)).toEqual([]);
      const approved = await handlers.consent(
        denialEvent(f.params, {
          form: new URLSearchParams({ decision: 'approve' }),
        }),
      );
      expect(approved.status).toBe(303);
      const approvedParams = new URL(approved.headers.get('location') ?? '')
        .searchParams;
      expect(approvedParams.get('code')).toBeTruthy();
      expect(approvedParams.get('iss')).toBe('https://service.example/oauth');
      expect(approvedParams.has('error')).toBe(false);

      sessionId = null;
      await expectLocal(denialEvent(f.params), 401);
      sessionId = f.sessionId;
      await f.sessions.destroySession(f.sessionId);
      await expectLocal(denialEvent(f.params), 401);
    });
  });

  describe('consent narrows to the scopes the user holds (#5110)', () => {
    // The fixture user holds catalog.read only.
    const mapping = {
      read: ['catalog.read'],
      write: ['catalog.write'],
      open: [],
    };
    const exchange = async (
      f: Awaited<ReturnType<typeof fixture>>,
      approved: { redirectUri: string },
    ) =>
      f.server.token(
        new URLSearchParams({
          grant_type: 'authorization_code',
          code: new URL(approved.redirectUri).searchParams.get(
            'code',
          ) as string,
          client_id: f.clientId,
          redirect_uri: redirectUri,
          code_verifier: 'a'.repeat(43),
          resource,
        }),
      );

    it('issues the held subset: stored grant, token response and access token', async () => {
      const f = await fixture({
        scopePermissions: mapping,
        requested: 'read write',
      });
      const tokens = await exchange(
        f,
        await f.authorization.approve(f.server, f.request, f.sessionId),
      );
      expect(tokens.scope).toBe('read');
      const payload = await f.server.verifyAccessToken(
        tokens.access_token,
        resource,
      );
      expect(payload.scope).toBe('read');
      expect(
        (await f.authorization.listGrants(f.sessionId)).map(
          (grant) => grant.scopes,
        ),
      ).toEqual([['read']]);
      expect(await f.authorization.validateAccessTokenClaims(payload)).not.toBe(
        null,
      );
      // The narrowed grant never covers what it was narrowed away from.
      expect(
        await f.authorization.validateAccessTokenClaims({
          ...payload,
          scope: 'read write',
        }),
      ).toBeNull();
      const [grant] = await f.authorization.listGrants(f.sessionId);
      await f.authorization.revokeGrant(f.sessionId, grant.id);
      expect(
        await f.authorization.validateAccessTokenClaims(payload),
      ).toBeNull();
    });

    it('grants everything requested to a user who holds every permission, unmapped scopes never', async () => {
      const f = await fixture({
        scopePermissions: mapping,
        requested: 'read open',
      });
      const tokens = await exchange(
        f,
        await f.authorization.approve(f.server, f.request, f.sessionId),
      );
      expect(tokens.scope).toBe('read open');
      expect(f.request.scopes).toEqual(['read', 'open']);
    });

    it('refuses with access_denied when nothing requested is held', async () => {
      const f = await fixture({
        scopePermissions: mapping,
        requested: 'write',
      });
      await expect(
        f.authorization.approve(f.server, f.request, f.sessionId),
      ).rejects.toMatchObject({ error: 'access_denied', status: 403 });
      expect(await f.authorization.listGrants(f.sessionId)).toEqual([]);
    });

    it('can be set to refuse any unheld scope instead of narrowing', async () => {
      const strict = await fixture({
        scopePermissions: mapping,
        requested: 'read write',
        refuseUnheldScopes: true,
      });
      await expect(
        strict.authorization.approve(
          strict.server,
          strict.request,
          strict.sessionId,
        ),
      ).rejects.toMatchObject({ error: 'access_denied' });
      const held = await fixture({
        scopePermissions: mapping,
        requested: 'read',
        refuseUnheldScopes: true,
      });
      expect(
        (
          await exchange(
            held,
            await held.authorization.approve(
              held.server,
              held.request,
              held.sessionId,
            ),
          )
        ).scope,
      ).toBe('read');
    });

    it('shows the narrowed set on the consent data and refuses an empty one', async () => {
      const f = await fixture({
        scopePermissions: mapping,
        requested: 'read write',
      });
      const handlers = createOAuthHandlers({
        server: f.server,
        authorization: f.authorization,
        getSessionId: () => f.sessionId,
      });
      const url = new URL(
        `https://service.example/oauth/authorize?${f.params}`,
      );
      const shown = await (
        await handlers.authorize({ url, request: new Request(url) })
      ).json();
      expect(shown.scopes).toEqual(['read']);
      expect(shown.requestedScopes).toEqual(['read', 'write']);

      const none = new URLSearchParams(f.params);
      none.set('scope', 'write');
      const noneUrl = new URL(
        `https://service.example/oauth/authorize?${none}`,
      );
      const refused = await handlers.authorize({
        url: noneUrl,
        request: new Request(noneUrl),
      });
      expect(refused.status).toBe(403);
      expect((await refused.json()).error).toBe('access_denied');

      const full = new URLSearchParams(f.params);
      full.set('scope', 'read open');
      const fullUrl = new URL(
        `https://service.example/oauth/authorize?${full}`,
      );
      const all = await (
        await handlers.authorize({
          url: fullUrl,
          request: new Request(fullUrl),
        })
      ).json();
      expect(all.scopes).toEqual(['read', 'open']);
      expect(all.requestedScopes).toBeUndefined();
    });

    it('refuses a refresh once the role loses the permission, never widening or clamping up', async () => {
      const f = await fixture({
        scopePermissions: mapping,
        requested: 'read write',
      });
      const tokens = await exchange(
        f,
        await f.authorization.approve(f.server, f.request, f.sessionId),
      );
      expect(tokens.scope).toBe('read');
      await (
        await RolePermissionCollection.create({ db: isolated.baseDb })
      ).removePermission(f.role.id as string, f.permission.id as string);
      await expect(
        f.server.token(
          new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: tokens.refresh_token as string,
            client_id: f.clientId,
            resource,
          }),
        ),
      ).rejects.toThrow();
      const payload = await f.server.verifyAccessToken(
        tokens.access_token,
        resource,
      );
      expect(
        await f.authorization.validateAccessTokenClaims(payload),
      ).toBeNull();
    });

    it('drops a scope with no permission mapping (never grants it); strict mode refuses', async () => {
      const options = {
        scopePermissions: { read: ['catalog.read'] },
        serverScopes: ['read', 'extra'],
        requested: 'read extra',
      };
      const f = await fixture(options);
      expect(
        (
          await exchange(
            f,
            await f.authorization.approve(f.server, f.request, f.sessionId),
          )
        ).scope,
      ).toBe('read');
      const strict = await fixture({ ...options, refuseUnheldScopes: true });
      await expect(
        strict.authorization.approve(
          strict.server,
          strict.request,
          strict.sessionId,
        ),
      ).rejects.toMatchObject({ error: 'access_denied' });
    });

    it('refuses an authorization request with no scope parameter', async () => {
      const f = await fixture({ scopePermissions: mapping });
      const params = new URLSearchParams(f.params);
      params.delete('scope');
      const handlers = createOAuthHandlers({
        server: f.server,
        authorization: f.authorization,
        getSessionId: () => f.sessionId,
      });
      const url = new URL(`https://service.example/oauth/authorize?${params}`);
      const response = await handlers.authorize({
        url,
        request: new Request(url),
      });
      // Either the SDK rejects the request or consent grants nothing.
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(await f.authorization.listGrants(f.sessionId)).toEqual([]);
      await expect(
        f.authorization.approve(
          f.server,
          { ...f.request, scopes: [] },
          f.sessionId,
        ),
      ).rejects.toMatchObject({ error: 'access_denied' });
    });

    it('never widens on refresh', async () => {
      const f = await fixture({
        scopePermissions: mapping,
        requested: 'read write',
      });
      const tokens = await exchange(
        f,
        await f.authorization.approve(f.server, f.request, f.sessionId),
      );
      const refresh = (scope?: string, token = tokens.refresh_token) =>
        f.server.token(
          new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: token as string,
            client_id: f.clientId,
            resource,
            ...(scope ? { scope } : {}),
          }),
        );
      await expect(refresh('read write')).rejects.toMatchObject({
        error: 'invalid_scope',
      });
      // A refused widening burns that refresh token; start from a fresh grant.
      const again = await exchange(
        f,
        await f.authorization.approve(f.server, f.request, f.sessionId),
      );
      const rotated = await refresh(undefined, again.refresh_token);
      expect(rotated.scope).toBe('read');
      const payload = await f.server.verifyAccessToken(
        rotated.access_token,
        resource,
      );
      expect(payload.scope).toBe('read');
      expect(await f.authorization.validateAccessTokenClaims(payload)).not.toBe(
        null,
      );
    });
  });
});
