/**
 * The dock's conversation actions on MCP and CLI, beside REST (parity and
 * isolation). Real databases; only the AI boundary is scripted. WebMCP calls
 * the REST routes through the dock's transport (see smrt-svelte).
 */
import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AIInterface, ChatOptions } from '@happyvertical/ai';
import type { PrincipalTool } from '@happyvertical/smrt-agents';
import {
  type OperationContext,
  parseOperationCommand,
} from '@happyvertical/smrt-core/operation-surface';
import {
  MembershipCollection,
  PermissionCollection,
  RoleCollection,
  RolePermissionCollection,
  TenantCollection,
  UserCollection,
} from '@happyvertical/smrt-users';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ASSISTANT_CONVERSATION_OPERATIONS,
  type AssistantConversationSurfaceOptions,
  createAssistantConversationSurface,
} from './assistant-conversations.js';
import { type AssistantRoutes, mountAssistantRoutes } from './sveltekit.js';

interface Actor {
  userId: string;
  profileId: string;
  tenantId: string;
}

let rounds = 0;
const scripted = (call?: string) =>
  ({
    async chat(_messages: unknown, options?: ChatOptions) {
      rounds += 1;
      if (call && rounds === 1)
        return {
          content: '',
          finishReason: 'tool_calls',
          toolCalls: [
            {
              id: 'call-1',
              type: 'function',
              function: { name: call, arguments: '{}' },
            },
          ],
        };
      options?.onProgress?.('Hello there.');
      return { content: 'Hello there.', finishReason: 'stop' };
    },
  }) as unknown as AIInterface;

describe.each([
  'sqlite',
  'pglite',
] as const)('assistant conversation surface (%s)', (engine) => {
  let dbPath: string;
  let db: { type: 'sqlite' | 'pglite'; url: string };
  let ada: Actor;
  let bo: Actor;
  let adaElsewhere: Actor;

  beforeEach(async () => {
    rounds = 0;
    dbPath = join(tmpdir(), `smrt-conv-${Date.now()}-${Math.random()}.db`);
    db = { type: engine, url: dbPath };
    const users = await UserCollection.create({ db });
    const tenants = await TenantCollection.create({ db });
    const roles = await RoleCollection.create({ db });
    const memberships = await MembershipCollection.create({ db });
    const one = await tenants.create({ name: 'One' });
    await one.save();
    const two = await tenants.create({ name: 'Two' });
    await two.save();
    const role = await roles.create({ name: 'Member' });
    await role.save();
    const permission = await (await PermissionCollection.create({ db })).create(
      {
        slug: 'profiles.read',
        name: 'Read profiles',
      },
    );
    await permission.save();
    await (await RolePermissionCollection.create({ db })).addPermission(
      String(role.id),
      String(permission.id),
    );
    const person = async (email: string, profileId: string) => {
      const user = await users.create({ email, profileId });
      await user.save();
      return { userId: String(user.id), profileId };
    };
    const a = await person('a@example.com', crypto.randomUUID());
    const b = await person('b@example.com', crypto.randomUUID());
    ada = { ...a, tenantId: String(one.id) };
    bo = { ...b, tenantId: String(one.id) };
    adaElsewhere = { ...a, tenantId: String(two.id) };
    for (const actor of [ada, bo, adaElsewhere])
      await (
        await memberships.create({
          userId: actor.userId,
          tenantId: actor.tenantId,
          roleId: role.id,
        })
      ).save();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (existsSync(dbPath)) rmSync(dbPath, { force: true, recursive: true });
  });

  const everyone = () => [ada, bo, adaElsewhere];
  const contextOf = (actor: Actor): OperationContext => ({
    tenantId: actor.tenantId,
    actor: { type: 'user', id: actor.userId },
  });

  const mount = (extra: Parameters<typeof mountAssistantRoutes>[0] = {}) =>
    mountAssistantRoutes({
      ai: scripted(),
      db,
      audit: () => {},
      onError: () => {},
      ...extra,
    });

  function surfaceFor(
    routes: AssistantRoutes,
    permissions: string[] = [],
    options: Partial<AssistantConversationSurfaceOptions> = {},
  ) {
    return createAssistantConversationSurface({
      routes,
      caller: (context) => {
        const found = everyone().find(
          (actor) =>
            actor.userId === context.actor.id &&
            actor.tenantId === context.tenantId,
        );
        return found ? { principal: { ...found, permissions } } : null;
      },
      ...options,
    });
  }

  const rest = async (
    routes: AssistantRoutes,
    actor: Actor,
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ) => {
    const url = new URL(`http://app.test/api/assistant/${path}`);
    const response = await routes.handle({
      request: new Request(url, {
        method,
        headers: {
          origin: 'http://app.test',
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      url,
      params: { path },
      locals: {
        user: { id: actor.userId, profileId: actor.profileId },
        tenantId: actor.tenantId,
      },
    });
    return response;
  };

  const mcp = (
    surface: ReturnType<typeof surfaceFor>,
    actor: Actor,
    name: string,
    args: Record<string, unknown> = {},
  ) =>
    surface
      .mcpTools({ context: () => contextOf(actor) })
      .find((tool) => tool.name === name)!
      .handler({
        arguments: args,
        principal: { tenantId: actor.tenantId },
      }) as Promise<Record<string, any>>;

  const cli = async (
    surface: ReturnType<typeof surfaceFor>,
    actor: Actor,
    argv: string[],
  ) => {
    const { operation, input } = await parseOperationCommand(
      ASSISTANT_CONVERSATION_OPERATIONS,
      argv,
    );
    return surface.invoke(operation.name, contextOf(actor), input) as Promise<
      Record<string, any>
    >;
  };

  it('shares conversations across REST, MCP and CLI', async () => {
    const routes = mount();
    const surface = surfaceFor(routes);
    const made = await mcp(surface, ada, 'assistant_conversations_create', {
      title: 'From a tool',
    });
    await cli(surface, ada, ['new', '--title', 'From a command']);
    await rest(routes, ada, 'POST', 'threads', { title: 'From the dock' });

    const titles = (result: Record<string, any>) =>
      result.items.map((item: { title: string }) => item.title).sort();
    const expected = ['From a command', 'From a tool', 'From the dock'];
    const viaRest = await (await rest(routes, ada, 'GET', 'threads')).json();
    expect(titles(viaRest)).toEqual(expected);
    expect(
      titles(await mcp(surface, ada, 'assistant_conversations_list')),
    ).toEqual(expected);
    expect(titles(await cli(surface, ada, ['list']))).toEqual(expected);

    const id = made.thread.id as string;
    const sent = await mcp(surface, ada, 'assistant_conversations_send', {
      conversationId: id,
      content: 'Hello',
      clientRequestId: 'once',
    });
    expect(sent.status).toBe('completed');
    expect(JSON.stringify(sent.items)).toContain('Hello there.');
    // The same id sends nothing again.
    const again = await cli(surface, ada, [
      'send',
      '--conversation-id',
      id,
      '--content',
      'Hello',
      '--client-request-id',
      'once',
    ]);
    expect(again.duplicate).toBe(true);
    const read = await cli(surface, ada, ['read', '--conversation-id', id]);
    expect(
      read.items.filter((item: { role: string }) => item.role === 'user'),
    ).toHaveLength(1);
    expect(
      await mcp(surface, ada, 'assistant_conversations_read', {
        conversationId: id,
      }),
    ).toEqual(read);
    expect(
      await (await rest(routes, ada, 'GET', `threads/${id}/messages`)).json(),
    ).toEqual(read);
  });

  it('names a REST route for every operation', async () => {
    const routes = mount();
    for (const operation of ASSISTANT_CONVERSATION_OPERATIONS) {
      const made = await rest(routes, ada, 'POST', 'threads', { title: 'x' });
      const { thread } = await made.json();
      const response = await rest(
        routes,
        ada,
        operation.http.method,
        operation.http.path.slice(1).replace(':conversationId', thread.id),
        operation.http.method === 'POST'
          ? { title: 'x', content: 'x', clientRequestId: operation.name }
          : undefined,
      );
      expect(response.status, operation.name).toBeLessThan(300);
      await response.text();
    }
    expect(Object.values(surfaceFor(routes).toolScopes()).flat()).toEqual(
      ASSISTANT_CONVERSATION_OPERATIONS.map(() => 'assistant.use'),
    );
  });

  it('reaches only your own conversations, in your own tenant', async () => {
    const routes = mount();
    const surface = surfaceFor(routes);
    const { thread } = await mcp(
      surface,
      ada,
      'assistant_conversations_create',
      { title: 'Private plans' },
    );
    const conversationId = thread.id as string;
    for (const other of [bo, adaElsewhere]) {
      // With and without a conversation space of their own.
      for (const pass of [0, 1]) {
        if (pass)
          await cli(surface, other, ['new', '--title', 'Their own thing']);
        expect(
          JSON.stringify(await cli(surface, other, ['list'])),
        ).not.toContain('Private plans');
        for (const attempt of [
          () =>
            mcp(surface, other, 'assistant_conversations_read', {
              conversationId,
            }),
          () =>
            mcp(surface, other, 'assistant_conversations_send', {
              conversationId,
              content: 'intruding',
            }),
          () =>
            cli(surface, other, ['read', '--conversation-id', conversationId]),
          () =>
            cli(surface, other, [
              'send',
              '--conversation-id',
              conversationId,
              '--content',
              'intruding',
            ]),
        ])
          await expect(attempt()).rejects.toMatchObject({ code: 'not_found' });
      }
    }
    const mine = await cli(surface, ada, [
      'read',
      '--conversation-id',
      conversationId,
    ]);
    expect(mine.items).toEqual([]);
  });

  it('opens only the conversation routes in process', async () => {
    const routes = mount();
    for (const path of [
      'approvals',
      'approvals/x/decide',
      'threads/x/approvals',
      'threads/x/resume',
      'attachments',
      'actions/apply',
    ])
      for (const method of ['GET', 'POST'] as const) {
        const { response } = await routes.asPrincipal(
          { ...ada, permissions: [] },
          { method, path, ...(method === 'POST' ? { body: {} } : {}) },
        );
        expect(response.status, `${method} ${path}`).toBe(404);
      }
  });

  it('refuses identities it cannot vouch for', async () => {
    const routes = mount();
    const surface = surfaceFor(routes);
    await expect(surface.invoke('list', null)).rejects.toMatchObject({
      code: 'unauthenticated',
    });
    await expect(
      surface.invoke('list', {
        tenantId: ada.tenantId,
        actor: { type: 'agent', id: ada.userId },
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    for (const principal of [
      { ...bo, permissions: [] },
      { ...adaElsewhere, permissions: [] },
      // No ceiling would mean every live permission.
      { ...ada, permissions: undefined as unknown as string[] },
    ])
      await expect(
        surfaceFor(routes, [], { caller: () => ({ principal }) }).invoke(
          'list',
          contextOf(ada),
        ),
      ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      surfaceFor(routes, [], { permit: () => false }).invoke(
        'list',
        contextOf(ada),
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
    for (const conversationId of ['a/b', '..', 'x?y'])
      await expect(
        surface.invoke('read', contextOf(ada), { conversationId }),
      ).rejects.toMatchObject({ code: 'invalid' });
    const crossed = surface.mcpTools({ context: () => contextOf(ada) })[0];
    await expect(
      crossed.handler({
        arguments: {},
        principal: { tenantId: adaElsewhere.tenantId },
      }),
    ).rejects.toMatchObject({ code: 'unauthenticated' });
  });

  it.each([
    [[] as string[], 0, true],
    [['profiles.read'], 1, true],
    // The credential claims a permission the person no longer holds.
    [['profiles.read'], 0, false],
  ])('caps the assistant at the credential: %j', async (permissions, runs, held) => {
    if (!held) {
      const membership = await (
        await MembershipCollection.create({ db })
      ).findByUserAndTenant(ada.userId, ada.tenantId);
      const permission = await (await PermissionCollection.create({ db })).list(
        { where: { slug: 'profiles.read' } },
      );
      await (await RolePermissionCollection.create({ db })).removePermission(
        String(membership?.roleId),
        String(permission[0]?.id),
      );
    }
    const ran = vi.fn();
    const tool: PrincipalTool = {
      slug: 'data.discover',
      aiTool: {
        type: 'function',
        function: {
          name: 'data-discover',
          description: 'Discover data.',
          parameters: { type: 'object', properties: {} },
        },
      },
      async execute({ run }) {
        await run.assertOperation('profiles', 'read');
        ran();
        return {};
      },
    };
    const routes = mount({
      ai: scripted('data-discover'),
      allowedTools: [tool.slug],
      extraTools: [tool],
    });
    const surface = surfaceFor(routes, permissions);
    const { thread } = await surface
      .invoke('create', contextOf(ada), { title: 'Ceiling' })
      .then((result) => result as { thread: { id: string } });
    await surface.invoke('send', contextOf(ada), {
      conversationId: thread.id,
      content: 'Look',
    });
    expect(ran).toHaveBeenCalledTimes(runs);
  });
});
