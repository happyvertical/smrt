/**
 * MCP tools write a model only for a caller holding what the model's routes
 * require: `<collection>.<action>`, or the alias a custom action declares, in
 * process and in both emitted servers. The REST handler is asked the same
 * questions beside them, so they stay one rule.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type EmittedProject,
  emitTransports,
} from '../__tests__/fixtures/emitted-transports.js';
import { field, method } from '../decorators/index.js';
import { SmrtObject } from '../object.js';
import { ObjectRegistry, smrt } from '../registry.js';
import { getTestDatabase } from '../testing/database.js';
import { type MCPContext, MCPGenerator } from './mcp.js';
import { APIGenerator } from './rest.js';

@smrt({
  api: {
    include: ['list', 'get', 'create', 'update', 'delete'],
  },
  mcp: {
    include: [
      'list',
      'get',
      'create',
      'update',
      'delete',
      'markDone',
      'sendNow',
      'countWords',
    ],
  },
  operationPermissions: {
    sendNow: { action: 'update' },
    countWords: { action: 'update' },
  },
})
class LedgerNote extends SmrtObject {
  @field() title = '';

  async markDone(): Promise<{ done: boolean }> {
    this.title = 'done';
    await this.save();
    return { done: true };
  }

  async sendNow(): Promise<{ sent: boolean }> {
    this.title = 'sent';
    await this.save();
    return { sent: true };
  }

  @method({ effect: 'read' })
  async countWords(): Promise<{ words: number }> {
    return { words: this.title.split(' ').length };
  }
}

@smrt({
  mcp: { include: ['markDone', 'sendNow'], tasks: ['markDone', 'sendNow'] },
  operationPermissions: { sendNow: { action: 'update' } },
})
class LedgerTask extends SmrtObject {
  static backgroundEligibleMethods = ['markDone', 'sendNow'];

  async markDone(): Promise<{ done: boolean }> {
    return { done: true };
  }

  async sendNow(): Promise<{ sent: boolean }> {
    return { sent: true };
  }
}

@smrt({
  api: { public: true, include: ['create', 'update'] },
  mcp: { include: ['create', 'update'] },
})
class LedgerOpen extends SmrtObject {
  @field() title = '';
}

@smrt({
  api: { public: 'read', include: ['list', 'create'] },
  mcp: { include: ['list', 'create'] },
})
class LedgerShown extends SmrtObject {
  @field() title = '';
}

@smrt({
  api: { include: ['list', 'get', 'create', 'update', 'delete'] },
  mcp: { include: ['list', 'get', 'create', 'update', 'delete'] },
  tableStrategy: 'sti',
})
class LedgerBase extends SmrtObject {
  @field() title = '';
}
// Its own permission collection, not the base's.
@smrt({
  api: { include: ['list', 'get', 'create', 'update', 'delete'] },
  mcp: { include: ['list', 'get', 'create', 'update', 'delete'] },
  collection: 'ledgerchildren',
})
class LedgerChild extends LedgerBase {}

const CLASSES = [
  'LedgerNote',
  'LedgerOpen',
  'LedgerShown',
  'LedgerBase',
  'LedgerChild',
];
const ABSENT = '00000000-0000-4000-8000-00000000dead';
const slug = (name: string, action: string) =>
  `${ObjectRegistry.getClass(name)?.collection}.${action}`;

describe('writes require <collection>.<action>', () => {
  let db: Awaited<ReturnType<typeof getTestDatabase>>;
  let emitted: EmittedProject;
  let directory: string;

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'smrt-mcp-writes-'));
    const dbUrl = join(directory, 'app.db');
    db = await getTestDatabase({
      type: 'sqlite',
      url: dbUrl,
      classes: CLASSES,
    });
    emitted = await emitTransports(CLASSES, { db, dbUrl });
  }, 60_000);
  afterAll(async () => {
    emitted?.dispose();
    await db?.close?.();
    rmSync(directory, { recursive: true, force: true });
  });

  const seed = async (model: string, title = 'stored'): Promise<string> => {
    const collection = await ObjectRegistry.getCollection(model, { db });
    const row = await collection.create({ title });
    await row.save();
    return String(row.id);
  };
  const titleOf = async (model: string, id: string) => {
    const collection = await ObjectRegistry.getCollection(model, { db });
    const row = (await collection.get(id)) as { title?: string } | null;
    return row?.title;
  };
  const countOf = async (model: string) =>
    (await ObjectRegistry.getCollection(model, { db })).count({});

  type Held = { permissions?: string[]; trustedOperator?: boolean };
  type Call = (
    tool: string,
    held: Held,
    args?: Record<string, unknown>,
    signedIn?: boolean,
  ) => Promise<{ refused: boolean; text: string }>;
  const answerOf = (response: { isError?: boolean }) => ({
    refused: response.isError === true,
    text: JSON.stringify(response),
  });
  const inProcess: Call = async (tool, held, args = {}, signedIn = true) =>
    answerOf(
      await new MCPGenerator(
        { classNames: CLASSES },
        { db, ...(signedIn ? { user: { id: 'member' } } : {}), ...held },
      ).handleToolCall({
        method: 'tools/call',
        params: { name: tool, arguments: args },
      }),
    );
  // An emitted server is told what its caller holds by its environment.
  const servers = new Map<string, ReturnType<EmittedProject['mcp']>>();
  const emittedServer =
    (modular: boolean): Call =>
    async (tool, held, args = {}) => {
      const SMRT_MCP_PERMISSIONS = held.trustedOperator
        ? undefined
        : (held.permissions ?? []).join(',');
      const key = `${modular} ${SMRT_MCP_PERMISSIONS}`;
      const server =
        servers.get(key) ??
        emitted.mcp({ modular, env: { SMRT_MCP_PERMISSIONS } });
      servers.set(key, server);
      return answerOf(await (await server).call(tool, args));
    };
  const rest = async (
    model: string,
    method: string,
    permissions: string[],
    id = '',
    body?: Record<string, unknown>,
  ) => {
    const handler = new APIGenerator(
      {
        basePath: '/api',
        resolvePrincipal: () => ({
          tenantId: null,
          allowCrossTenant: false,
          authenticated: true,
          userId: 'member',
          permissions,
        }),
      },
      { db },
    ).generateHandler();
    const segment = ObjectRegistry.getClass(model)?.collection;
    const response = await handler(
      new Request(`http://localhost/api/${segment}${id && `/${id}`}`, {
        method,
        headers: { 'content-type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
    );
    return response.status;
  };

  describe.each<[string, Call]>([
    ['in process', inProcess],
    ['the emitted single-file server', emittedServer(false)],
    ['the emitted modular server', emittedServer(true)],
  ])('%s', (_transport, call) => {
    it.each([
      ['no permission set', () => ({})],
      ['an empty set', () => ({ permissions: [] })],
      [
        'the read permission and other grants',
        () => ({
          permissions: [
            slug('LedgerNote', 'read'),
            slug('LedgerNote', 'list'),
            slug('LedgerOpen', 'create'),
            slug('LedgerOpen', 'update'),
            slug('LedgerOpen', 'delete'),
          ],
        }),
      ],
    ])('refuses a signed-in caller with %s', async (_name, contextOf) => {
      const context = contextOf();
      const id = await seed('LedgerNote');
      const before = await countOf('LedgerNote');

      const created = await call('ledgernote_create', context, {
        title: 'new',
      });
      expect(created.refused).toBe(true);
      expect(created.text).toContain('PERMISSION_DENIED');

      for (const tool of ['update', 'delete', 'markdone', 'sendnow']) {
        const args = tool === 'update' ? { title: 'changed' } : {};
        const name = `ledgernote_${tool}`;
        const existing = await call(name, context, { id, ...args });
        const absent = await call(name, context, { id: ABSENT, ...args });
        expect(existing.refused, tool).toBe(true);
        expect(existing.text, tool).toContain('PERMISSION_DENIED');
        expect(existing.text, tool).not.toContain('stored');
        // The same answer for a row that exists and one that does not.
        expect(absent.text, tool).toBe(existing.text);
      }
      expect(await titleOf('LedgerNote', id)).toBe('stored');
      expect(await countOf('LedgerNote')).toBe(before);
    });

    it('asks for the one permission the REST route asks for', async () => {
      for (const held of ['create', 'update', 'delete']) {
        const permissions = [slug('LedgerNote', held)];
        const id = await seed('LedgerNote');
        const other = await seed('LedgerNote');
        const body = { title: 'new' };
        const status = {
          create: await rest('LedgerNote', 'POST', permissions, '', body),
          update: await rest('LedgerNote', 'PUT', permissions, other, body),
          delete: await rest('LedgerNote', 'DELETE', permissions, other),
        };
        const refused = {
          create: (await call('ledgernote_create', { permissions }, body))
            .refused,
          update: (
            await call('ledgernote_update', { permissions }, { id, ...body })
          ).refused,
          delete: (await call('ledgernote_delete', { permissions }, { id }))
            .refused,
        };
        for (const action of ['create', 'update', 'delete'] as const) {
          expect(refused[action], `${held} -> ${action}`).toBe(action !== held);
          expect(status[action] === 403, `${held} -> ${action}`).toBe(
            action !== held,
          );
        }
      }
    });

    it('decides a custom action by its method name or its alias', async () => {
      const id = await seed('LedgerNote');
      const run = async (tool: string, permission: string) =>
        (await call(tool, { permissions: [permission] }, { id })).refused;

      expect(
        await run('ledgernote_markdone', slug('LedgerNote', 'update')),
      ).toBe(true);
      expect(
        await run('ledgernote_markdone', slug('LedgerNote', 'markDone')),
      ).toBe(false);
      expect(await titleOf('LedgerNote', id)).toBe('done');
      expect(
        await run('ledgernote_sendnow', slug('LedgerNote', 'sendNow')),
      ).toBe(true);
      expect(
        await run('ledgernote_sendnow', slug('LedgerNote', 'update')),
      ).toBe(false);
      expect(await titleOf('LedgerNote', id)).toBe('sent');
      // A read-effect action asks for its alias, else for `.read`.
      expect(
        await run('ledgernote_countwords', slug('LedgerNote', 'read')),
      ).toBe(true);
      expect(
        await run('ledgernote_countwords', slug('LedgerNote', 'update')),
      ).toBe(false);
    });

    it('leaves a public model and a trusted operator open', async () => {
      const open = await seed('LedgerOpen');
      expect(
        (await call('ledgeropen_update', {}, { id: open, title: 'x' })).refused,
      ).toBe(false);
      // `public: 'read'` opens reads alone.
      expect((await call('ledgershown_list', {})).refused).toBe(false);
      expect(
        (await call('ledgershown_create', {}, { title: 'x' })).text,
      ).toContain('PERMISSION_DENIED');
      const id = await seed('LedgerNote');
      const operator = { trustedOperator: true };
      expect(
        (await call('ledgernote_update', operator, { id, title: 'x' })).refused,
      ).toBe(false);
      expect((await call('ledgernote_delete', operator, { id })).refused).toBe(
        false,
      );
    });

    it("asks the subtype's permission as well when a write goes through its base", async () => {
      const base = ['create', 'update', 'delete'].map((action) =>
        slug('LedgerBase', action),
      );
      const child = ['create', 'update', 'delete'].map((action) =>
        slug('LedgerChild', action),
      );
      const _meta_type = ObjectRegistry.getClass('LedgerChild')?.qualifiedName;
      const row = { title: 'new', _meta_type };

      for (const permissions of [base, child]) {
        const id = await seed('LedgerChild');
        const before = await countOf('LedgerBase');
        const answers = [
          await call('ledgerbase_create', { permissions }, row),
          await call(
            'ledgerbase_update',
            { permissions },
            { id, title: 'new' },
          ),
          await call('ledgerbase_delete', { permissions }, { id }),
        ];
        for (const answer of answers) {
          expect(answer.refused).toBe(true);
          expect(answer.text).toContain('PERMISSION_DENIED');
        }
        expect(await rest('LedgerBase', 'POST', permissions, '', row)).toBe(
          403,
        );
        expect(
          await rest('LedgerBase', 'PUT', permissions, id, { title: 'new' }),
        ).toBe(403);
        expect(await rest('LedgerBase', 'DELETE', permissions, id)).toBe(403);
        expect(await titleOf('LedgerChild', id)).toBe('stored');
        expect(await countOf('LedgerBase')).toBe(before);
      }

      const permissions = [...base, ...child];
      const id = await seed('LedgerChild');
      expect(
        (await call('ledgerbase_create', { permissions }, row)).refused,
      ).toBe(false);
      expect(
        (await call('ledgerbase_update', { permissions }, { id, title: 'new' }))
          .refused,
      ).toBe(false);
      expect(
        (await call('ledgerbase_delete', { permissions }, { id })).refused,
      ).toBe(false);
      // The base's own rows need the base's permission alone.
      const own = await seed('LedgerBase');
      expect(
        (
          await call(
            'ledgerbase_update',
            { permissions: base },
            { id: own, title: 'new' },
          )
        ).refused,
      ).toBe(false);
    });
  });

  it('still asks for sign-in first', async () => {
    const permissions = [slug('LedgerNote', 'create')];
    expect(
      (await inProcess('ledgernote_create', { permissions }, {}, false)).text,
    ).toContain('Authentication required');
    expect(
      (await inProcess('ledgeropen_create', {}, { title: 'x' }, false)).refused,
    ).toBe(false);
  });

  describe('durable tasks', () => {
    const start = async (
      tool: string,
      context: Partial<MCPContext>,
      id: string,
    ) => {
      const created: unknown[] = [];
      const generator = new MCPGenerator(
        { classNames: ['LedgerTask'] },
        {
          db,
          user: { id: 'member' },
          ...context,
          taskStore: {
            async createTask(task: unknown) {
              created.push(task);
              return { taskId: 'task-1' };
            },
          } as unknown as MCPContext['taskStore'],
        },
      );
      const outcome = await generator
        .createTask({
          method: 'tools/call',
          params: { name: tool, arguments: { id } },
        })
        .then(
          () => 'started',
          (error: { code?: string }) => String(error.code ?? error),
        );
      return { outcome, stored: created.length };
    };

    it('starts a task only for a holder of the action', async () => {
      const id = ABSENT.replace('dead', 'beef');
      for (const context of [
        {},
        { permissions: [] },
        { permissions: [slug('LedgerTask', 'read')] },
        { permissions: [slug('LedgerTask', 'sendNow')] },
      ]) {
        for (const tool of ['ledgertask_markdone', 'ledgertask_sendnow']) {
          for (const target of [id, ABSENT]) {
            expect(await start(tool, context, target)).toEqual({
              outcome: 'PERMISSION_DENIED',
              stored: 0,
            });
          }
        }
      }
      const done = { permissions: [slug('LedgerTask', 'markDone')] };
      const update = { permissions: [slug('LedgerTask', 'update')] };
      const started = { outcome: 'started', stored: 1 };
      expect(await start('ledgertask_markdone', done, id)).toEqual(started);
      expect(await start('ledgertask_sendnow', update, id)).toEqual(started);
      expect(
        await start('ledgertask_markdone', { trustedOperator: true }, id),
      ).toEqual(started);
    });

    it('is decided in the emitted server before the task is stored', async () => {
      const outputPath = join(directory, 'tasks', 'index.mjs');
      await new MCPGenerator({ classNames: ['LedgerTask'] }).generateServer({
        outputPath,
        generateClaudeConfigFile: false,
        generateReadme: false,
      });
      const source = readFileSync(outputPath, 'utf8');
      const decided = source.indexOf('requireToolPermission(params.name');
      expect(decided).toBeGreaterThan(0);
      expect(source.indexOf('store.createTask(')).toBeGreaterThan(decided);
    });
  });
});
