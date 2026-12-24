// A real cookbook host (SQLite, in-process, no providers) with an owner, an
// admin who is NOT the owner, and an owner-token MCP caller, for the attention
// and approvals tests.
import { randomUUID } from 'node:crypto';
import { LOCAL_MCP_TOKEN_PRINCIPAL } from '@happyvertical/smrt-app-runtime';
import type { SmrtSvelteKitRuntime } from '@happyvertical/smrt-app-runtime/sveltekit';
import { ObjectRegistry } from '@happyvertical/smrt-core';
import {
  getTestDatabase,
  snapshotObjectRegistryState,
} from '@happyvertical/smrt-core/testing';
import { ProfileTypeCollection } from '@happyvertical/smrt-profiles';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import {
  MembershipCollection,
  MembershipStatus,
  PermissionResolver,
  RoleCollection,
  TenantCollection,
  UserCollection,
  UserStatus,
} from '@happyvertical/smrt-users';
import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
} from '@modelcontextprotocol/server';
import type { RequestEvent } from '@sveltejs/kit';
import { createCookbookHost } from '../../host/server.js';
import { catalog, cookbook, PROFILE } from './cookbookHostFixtures.js';

export const OWNER_TOKEN = 'owner-token-fixture-123456789';
export const OTHER_TOKEN = 'other-token-fixture-123456789';
/** A second, distinct credential issued to the same owner. */
export const OWNER_TOKEN_2 = 'owner-token-two-fixture-123456789';
export const ORIGIN = 'http://127.0.0.1:4999';

export type Actor = 'owner' | 'other' | 'anonymous';

interface Person {
  id: string;
  profileId: string;
  permissions: string[];
}

export async function createAttentionHarness(
  options: {
    hostOptions?: Record<string, unknown>;
    /** A file database, so the host can be rebooted against the same profile. */
    database?: { type: 'sqlite'; url: string };
    /** Issues the local MCP credential an agent turn is bound to. */
    issueLocalToken?: () => string;
  } = {},
) {
  const restoreRegistry = snapshotObjectRegistryState();
  enableTenancy();
  let db = await getTestDatabase(options.database ?? {});
  const tenant = await (await TenantCollection.create({ db })).create({
    name: 'Host business',
  });
  await tenant.save();
  const tenantId = tenant.id!;
  const profileType = await (
    await ProfileTypeCollection.create({ db })
  ).getOrCreateBySlug('person', { name: 'Person' });
  const roles = await RoleCollection.create({ db });
  await roles.seedSystemRoles({ seedPermissions: true });
  const people = {} as Record<'owner' | 'other', Person>;
  for (const [key, roleSlug] of [
    ['owner', 'owner'],
    ['other', 'admin'],
  ] as const) {
    const profile = await (
      await ObjectRegistry.getCollection(PROFILE, { db })
    ).create({ name: key, typeId: profileType.id! });
    await profile.save();
    const user = await (await UserCollection.create({ db })).create({
      profileId: profile.id!,
      email: `${randomUUID()}@test.invalid`,
      status: UserStatus.ACTIVE,
    });
    await user.save();
    const role = await roles.findSystemRoleBySlug(roleSlug);
    const membership = await (await MembershipCollection.create({ db })).create(
      {
        userId: user.id!,
        tenantId,
        roleId: role!.id!,
        status: MembershipStatus.ACTIVE,
      },
    );
    await membership.save();
    people[key] = {
      id: user.id!,
      profileId: profile.id!,
      permissions: [
        ...(
          await (
            await PermissionResolver.create({ db })
          ).resolvePermissions(user.id!, tenantId)
        ).permissions,
      ],
    };
  }

  let current: Person = people.owner;
  let host!: ReturnType<typeof createCookbookHost>;
  async function boot() {
    // The runtime's tenant context follows whoever the request is for.
    const runtime = {
      init: async () => {},
      resolvedRuntime: async () => ({ profile: 'local' }),
      database: async () => db,
      databaseConfig: () => db,
      classOptions: () => ({ db }),
      secretMasterKey: async () => null,
      signInLocalOwner: async () => {
        throw new Error('Not used by these tests');
      },
      handle: async ({
        event: e,
        resolve,
      }: {
        event: RequestEvent;
        resolve(e: RequestEvent): Promise<Response>;
      }) => {
        const who = (e.locals as { user?: { id: string } | null }).user?.id;
        const person =
          Object.values(people).find((p) => p.id === who) ?? current;
        return withTenant(
          {
            tenantId,
            userId: person.id,
            permissions: new Set(person.permissions),
          },
          () => resolve(e),
        );
      },
      runAsPrincipal: async (
        p: { id: string; tenantId: string; scopes?: string[] },
        run: (p: unknown) => Promise<unknown>,
      ) => {
        const live = (
          await (
            await PermissionResolver.create({ db })
          ).resolvePermissions(p.id, p.tenantId)
        ).permissions;
        const scopes = [...live].filter((s) => !p.scopes || p.scopes.includes(s));
        return withTenant(
          { tenantId: p.tenantId, userId: p.id, permissions: new Set(scopes) },
          () => run({ ...p, scopes }),
        );
      },
      verifyLocalMcpToken: async (token: string) => {
        const person =
          token === OWNER_TOKEN || token === OWNER_TOKEN_2
            ? people.owner
            : token === OTHER_TOKEN
              ? people.other
              : null;
        return person
          ? Object.freeze({
              id: person.id,
              tenantId,
              scopes: Object.freeze([...person.permissions]),
              kind: 'human',
              tenantBinding: 'direct',
              tokenId: `id-${token.replace(/[^a-z0-9]/g, '').slice(0, 20)}`,
              [LOCAL_MCP_TOKEN_PRINCIPAL]: true as const,
            })
          : null;
      },
      resolveMcpPrincipal: async () => null,
      localRuntime: async () => ({
        paths: { root: '/nonexistent' },
        mcpTokens: {
          list: async () => [],
          issue: async () => {
            if (!options.issueLocalToken)
              throw new Error('Not used by these tests');
            return { token: options.issueLocalToken() };
          },
          revokeHolder: async () => 'revoked',
        },
      }),
      sessionCookie: { name: 'session' },
    } as unknown as SmrtSvelteKitRuntime;

    host = createCookbookHost({
      runtime,
      app: { cookbook, catalog },
      // This database has no document tables, so that source is left out.
      intake: { attention: false },
      ...(options.hostOptions ?? {}),
    } as Parameters<typeof createCookbookHost>[0]);
    await host.init();


  }
  await boot();

  function event(
    path: string,
    init: { method?: string; body?: unknown; actor?: Actor; origin?: string } = {},
  ): RequestEvent {
    const actor = init.actor ?? 'owner';
    const url = new URL(path, ORIGIN);
    const person = actor === 'anonymous' ? null : people[actor];
    const method = init.method ?? 'GET';
    return {
      url,
      request: new Request(url, {
        method,
        headers: {
          origin: init.origin ?? ORIGIN,
          host: url.host,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      }),
      params: { path: url.pathname.replace('/api/assistant/', '') },
      locals: person
        ? {
            user: { id: person.id, profileId: person.profileId },
            tenantId,
            permissions: person.permissions,
            sessionId: `verified-${actor}-session`,
          }
        : { user: null },
    } as unknown as RequestEvent;
  }

  /** Runs `handler` the way the host's request hook would, for this event. */
  function through<T>(e: RequestEvent, handler: (e: RequestEvent) => Promise<T>) {
    return host.handle({
      event: e,
      resolve: async (inner) => (await handler(inner)) as unknown as Response,
    }) as unknown as Promise<T>;
  }

  async function chat(
    path: string,
    body?: unknown,
    init: { method?: string; actor?: Actor; origin?: string } = {},
  ) {
    return through(
      event(`/api/assistant/${path}`, {
        method: init.method ?? 'POST',
        body,
        actor: init.actor,
        origin: init.origin,
      }),
      (e) => host.assistant.handle(e) as Promise<Response>,
    ) as Promise<Response>;
  }

  async function mcp(
    method = 'tools/list',
    params?: unknown,
    token: string = OWNER_TOKEN,
  ) {
    const e = event('/mcp', {
      method: 'POST',
      actor: 'anonymous',
      body: {
        jsonrpc: '2.0',
        id: 1,
        method,
        params: {
          ...((params as object) ?? {}),
          _meta: {
            [PROTOCOL_VERSION_META_KEY]: '2026-07-28',
            [CLIENT_INFO_META_KEY]: { name: 'host-test', version: '1' },
            [CLIENT_CAPABILITIES_META_KEY]: {},
          },
        },
      },
    });
    e.request.headers.set('authorization', `Bearer ${token}`);
    e.request.headers.delete('accept');
    e.request.headers.set('mcp-protocol-version', '2026-07-28');
    e.request.headers.set('mcp-method', method);
    if (method === 'tools/call')
      e.request.headers.set(
        'mcp-name',
        String((params as { name: string }).name),
      );
    const r = (await through(e, (inner) =>
      host.mcp(inner),
    )) as unknown as Response;
    const raw = await r.text();
    return { status: r.status, raw, body: raw ? JSON.parse(raw) : null };
  }

  return {
    get host() {
      return host;
    },
    get db() {
      return db;
    },
    tenantId,
    people,
    event,
    through,
    chat,
    mcp,
    setCurrent(person: Person) {
      current = person;
    },
    /** Stop the host (its background work included); the database stays open to read. */
    async stop() {
      await host.shutdown();
      host.dispose();
    },
    /**
     * Start a fresh host on the same profile database (a restart, as the other
     * host tests do it: the open file connection stays). Call after `stop`.
     */
    async start() {
      await boot();
    },
    async dispose() {
      await host.shutdown();
      host.dispose();
      disableTenancy();
      await db.close?.();
      restoreRegistry();
    },
  };
}

export type AttentionHarness = Awaited<
  ReturnType<typeof createAttentionHarness>
>;
