/**
 * A generated tool writes a model only for a principal whose scopes hold the
 * model's `<collection>.<action>`, as its generated routes require: for a
 * browser session, for a bearer token, and when the call starts a durable task.
 */
import {
  getTestDatabase,
  ObjectRegistry,
  SmrtCollection,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import { backgroundEligible } from '@happyvertical/smrt-jobs';
import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
} from '@modelcontextprotocol/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMcpAppServer, type McpAppPrincipal } from '../server.js';
import { mountMcpAppRoute } from '../sveltekit.js';

@smrt({
  mcp: {
    include: [
      'list',
      'get',
      'create',
      'update',
      'delete',
      'closeOut',
      'reopen',
    ],
    tasks: ['closeOut', 'reopen'],
  },
})
class AppWriteNote extends SmrtObject {
  title = '';

  @backgroundEligible()
  async closeOut(): Promise<{ closed: boolean }> {
    this.title = 'closed';
    await this.save();
    return { closed: true };
  }

  /** Listed as a task, but never marked for background execution. */
  async reopen(): Promise<{ open: boolean }> {
    return { open: true };
  }
}
class AppWriteNoteCollection extends SmrtCollection<AppWriteNote> {
  static readonly _itemClass = AppWriteNote;
}

const URL_ = 'http://127.0.0.1:5173/mcp';
const TOKEN = `smrt_mcp_${'d'.repeat(43)}`;
const ABSENT = '00000000-0000-4000-8000-00000000dead';
const slug = (action: string) =>
  `${ObjectRegistry.getClass('AppWriteNote')?.collection}.${action}`;

describe('generated write tools and principal scopes', () => {
  let db: Awaited<ReturnType<typeof getTestDatabase>>;

  beforeAll(async () => {
    ObjectRegistry.registerCollection('AppWriteNote', AppWriteNoteCollection);
    db = await getTestDatabase({ classes: ['AppWriteNote', 'SmrtJob'] });
  });
  afterAll(async () => {
    await db?.close?.();
  });

  const notes = () => AppWriteNoteCollection.create({ db });
  const seed = async () => {
    const note = await (await notes()).create({ title: 'stored' });
    await note.save();
    return String(note.id);
  };

  type Send = (
    scopes: string[],
    name: string,
    args: Record<string, unknown>,
  ) => Promise<string>;
  const send =
    (credential: 'session' | 'bearer', requiredScopes: string[] = []): Send =>
    async (scopes, name, args) => {
      const principal = { id: 'member', tenantId: 'tenant-a', kind: 'human' };
      const handler = mountMcpAppRoute({
        models: [AppWriteNote],
        requiredScopes,
        smrtOptions: () => ({ db }),
        ...(credential === 'bearer'
          ? {
              auth: {
                metadataUrl: '',
                metadataResponse: () => new Response(null, { status: 404 }),
                authenticate: async (request: Request) =>
                  request.headers.get('authorization') === `Bearer ${TOKEN}`
                    ? { ok: true as const, principal: { ...principal, scopes } }
                    : { ok: false as const, response: new Response() },
              },
              bindPrincipal: async <T>(
                _principal: McpAppPrincipal & { id: string },
                run: () => Promise<T>,
              ) => run(),
            }
          : {}),
      } as Parameters<typeof mountMcpAppRoute>[0]);
      const url = new URL(URL_);
      const response = await handler({
        url,
        locals:
          credential === 'session'
            ? {
                user: { id: principal.id },
                tenantId: principal.tenantId,
                principalKind: principal.kind,
                sessionId: 'session-1',
                permissions: scopes,
              }
            : {},
        request: new Request(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            'mcp-protocol-version': '2026-07-28',
            'mcp-method': 'tools/call',
            'mcp-name': name,
            ...(credential === 'bearer'
              ? { authorization: `Bearer ${TOKEN}` }
              : {}),
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: {
              name,
              arguments: args,
              _meta: {
                [PROTOCOL_VERSION_META_KEY]: '2026-07-28',
                [CLIENT_INFO_META_KEY]: { name: 'writes', version: '0' },
                [CLIENT_CAPABILITIES_META_KEY]: {},
              },
            },
          }),
        }),
      } as never);
      return response.text();
    };

  describe.each(['session', 'bearer'] as const)('%s', (credential) => {
    it('refuses a caller holding only the scope the endpoint requires', async () => {
      const call = send(credential, [slug('read')]);
      const id = await seed();
      const before = await (await notes()).count({});
      const scopes = [slug('read')];
      expect(
        await call(scopes, 'appwritenote_create', { title: 'new' }),
      ).toContain('PERMISSION_DENIED');
      for (const [tool, args] of [
        ['update', { title: 'changed' }],
        ['delete', {}],
        ['closeout', {}],
      ] as const) {
        const name = `appwritenote_${tool}`;
        const existing = await call(scopes, name, { id, ...args });
        expect(existing, tool).toContain('PERMISSION_DENIED');
        expect(existing, tool).not.toContain('stored');
        expect(await call(scopes, name, { id: ABSENT, ...args }), tool).toBe(
          existing,
        );
      }
      const collection = await notes();
      expect((await collection.get(id))?.title).toBe('stored');
      expect(await collection.count({})).toBe(before);
    });

    it('serves a caller holding the permission of the action', async () => {
      const call = send(credential);
      const id = await seed();
      const collection = await notes();
      const before = await collection.count({});
      const ok = async (action: string, args: Record<string, unknown>) => {
        const answer = await call(
          [slug(action)],
          `appwritenote_${action.toLowerCase()}`,
          args,
        );
        expect(answer, action).not.toContain('PERMISSION_DENIED');
        expect(answer, action).not.toContain('"isError":true');
      };
      await ok('create', { title: 'new' });
      expect(await collection.count({})).toBe(before + 1);
      await ok('update', { id, title: 'changed' });
      expect((await (await notes()).get(id))?.title).toBe('changed');
      await ok('closeOut', { id });
      expect((await (await notes()).get(id))?.title).toBe('closed');
      await ok('delete', { id });
      expect(await collection.count({})).toBe(before);
    });
  });

  it('starts a durable task only for a holder of the action', async () => {
    const id = await seed();
    const server = createMcpAppServer({
      smrtOptions: () => ({ db }),
      serverInfo: { name: 'writes', version: '0' },
      allowedClassNames: ['AppWriteNote'],
    });
    const queued = async () =>
      (await db.query('SELECT id FROM _smrt_jobs')).rows.length;
    const start = (scopes: string[], target: string, tool = 'closeout') =>
      server.callTask({
        name: `appwritenote_${tool}`,
        arguments: { id: target },
        principal: { id: 'member', tenantId: 'tenant-a', scopes },
      });
    await expect(start([slug('closeOut')], id)).resolves.toMatchObject({
      resultType: 'task',
    });
    const before = await queued();
    for (const scopes of [[], [slug('read')], [slug('update')]]) {
      for (const target of [id, ABSENT]) {
        await expect(start(scopes, target)).rejects.toMatchObject({
          code: 'PERMISSION_DENIED',
        });
      }
    }
    // A task needs both the permission and the background mark. No caller
    // learns which class or method lacks the mark.
    for (const scopes of [[slug('closeOut')], [slug('reopen')]]) {
      const refusal = await start(scopes, id, 'reopen').catch(
        (error: Error) => error.message,
      );
      expect(refusal).toBe(
        'MCP task execution is not enabled for tool: appwritenote_reopen',
      );
    }
    await expect(server.isTaskTool?.('appwritenote_closeout')).resolves.toBe(
      true,
    );
    await expect(server.isTaskTool?.('appwritenote_reopen')).resolves.toBe(
      false,
    );
    expect(await queued()).toBe(before);
  });
});
