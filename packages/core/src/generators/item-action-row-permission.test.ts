/**
 * A custom action on one row is decided for the model whose tool or route it is
 * and for the row's own: a subtype's row reached through its base needs the
 * permission the subtype asks for that action, its own alias included.
 */
import { mkdtempSync, rmSync } from 'node:fs';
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

@smrt({
  tableStrategy: 'sti',
  api: {
    include: ['list', 'get', 'update', 'markDone', 'countWords'],
    routes: { countWords: { method: 'GET' } },
  },
  mcp: {
    include: ['list', 'update', 'markDone', 'countWords'],
    tasks: ['markDone'],
  },
})
class ActionBase extends SmrtObject {
  static backgroundEligibleMethods = ['markDone'];
  @field() title = '';

  @method({ effect: 'write' })
  async markDone(): Promise<{ done: boolean }> {
    this.title = 'done';
    await this.save();
    return { done: true };
  }

  @method({ effect: 'read' })
  async countWords(): Promise<{ words: number }> {
    return { words: this.title.split(' ').length };
  }
}
@smrt({
  collection: 'actionspecials',
  api: { include: ['list', 'get', 'update', 'markDone', 'countWords'] },
  mcp: { include: ['list', 'update', 'markDone', 'countWords'] },
  operationPermissions: { markDone: { action: 'update' } },
})
class ActionSpecial extends ActionBase {}

const CLASSES = [ActionBase.name, ActionSpecial.name];
const slug = (name: string, action: string) =>
  `${ObjectRegistry.getClass(name)?.collection}.${action}`;
type Action = 'markDone' | 'countWords';
type Call = (
  action: Action,
  id: string,
  permissions: string[],
) => Promise<{ refused: boolean; text: string }>;

describe('a custom action is decided for the row it runs on', () => {
  let db: Awaited<ReturnType<typeof getTestDatabase>>;
  let emitted: EmittedProject;
  let directory: string;

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'smrt-action-rows-'));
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

  const seed = async (model: string): Promise<string> => {
    const collection = await ObjectRegistry.getCollection(model, { db });
    return String((await collection.create({ title: 'stored' })).id);
  };
  const titleOf = async (id: string) =>
    (
      await db.query(
        `SELECT title FROM ${ObjectRegistry.getTableName('ActionBase')} WHERE id = $1`,
        id,
      )
    ).rows[0]?.title;

  const answerOf = (response: { isError?: boolean }) => ({
    refused: response.isError === true,
    text: JSON.stringify(response),
  });
  const contextOf = (permissions: string[]) => ({
    db,
    user: { id: 'member' },
    permissions,
  });
  const inProcess: Call = async (action, id, permissions) =>
    answerOf(
      await new MCPGenerator(
        { classNames: CLASSES },
        contextOf(permissions),
      ).handleToolCall({
        method: 'tools/call',
        params: {
          name: `actionbase_${action.toLowerCase()}`,
          arguments: { id },
        },
      }),
    );
  const server =
    (modular: boolean): Call =>
    async (action, id, permissions) => {
      const { call } = await emitted.mcp({
        modular,
        env: { SMRT_MCP_PERMISSIONS: permissions.join(',') },
      });
      return answerOf(await call(`actionbase_${action.toLowerCase()}`, { id }));
    };
  const route: Call = async (action, id, permissions) => {
    const { status, body } = await emitted.http(
      `${ObjectRegistry.getClass('ActionBase')?.collection}/[id]/${action}/+server.ts`,
      action === 'countWords' ? 'GET' : 'POST',
      {
        params: { id },
        ...(action === 'countWords' ? {} : { body: {} }),
        locals: { user: { id: 'member' }, permissions },
      },
    );
    return { refused: status >= 400, text: JSON.stringify({ status, body }) };
  };

  it.each<[string, Call]>([
    ['in process', inProcess],
    ['the emitted single-file server', server(false)],
    ['the emitted modular server', server(true)],
    ['the emitted route', route],
  ])('%s', async (_name, call) => {
    for (const [action, base, own] of [
      ['markDone', slug('ActionBase', 'markDone'), 'update'],
      ['countWords', slug('ActionBase', 'read'), 'read'],
    ] as const) {
      const special = slug('ActionSpecial', own);
      const id = await seed('ActionSpecial');
      const denied = 'PERMISSION_DENIED';
      const refusals: Array<[string[], string]> = [
        // A read serves no row of a subtype the caller may not read.
        [[base], action === 'markDone' ? denied : 'ot found'],
        [[special], denied],
      ];
      if (action === 'markDone') {
        const others = ['read', 'markDone'].map((name) =>
          slug('ActionSpecial', name),
        );
        refusals.push([[base, ...others], denied]);
      }
      for (const [held, reason] of refusals) {
        const answer = await call(action, id, held);
        expect(answer.refused, `${action} ${held} ${answer.text}`).toBe(true);
        expect(answer.text, held.join()).toContain(reason);
        expect(await titleOf(id)).toBe('stored');
      }
      const allowed = await call(action, id, [base, special]);
      expect(allowed.text).toContain(action === 'markDone' ? 'done' : 'words');
      expect(allowed.refused, allowed.text).toBe(false);
      expect(await titleOf(id)).toBe(action === 'markDone' ? 'done' : 'stored');

      // The base's own rows need the base's permission alone.
      const plain = await call(action, await seed('ActionBase'), [base]);
      expect(plain.text).toContain(action === 'markDone' ? 'done' : 'words');
    }
  });

  type Start = (
    id: string,
    permissions: string[],
    store: { createTask(): Promise<object> },
  ) => Promise<string>;
  const startInProcess: Start = (id, permissions, store) =>
    new MCPGenerator(
      { classNames: CLASSES },
      {
        ...contextOf(permissions),
        taskStore: store as unknown as MCPContext['taskStore'],
      },
    )
      .createTask({
        method: 'tools/call',
        params: { name: 'actionbase_markdone', arguments: { id } },
      })
      .then(() => 'started', String);
  const startEmitted: Start = async (id, permissions, store) => {
    const send = await emitted.mcpTasks({
      store,
      env: { SMRT_MCP_PERMISSIONS: permissions.join(',') },
    });
    const { error } = await send('tools/call', {
      name: 'actionbase_markdone',
      arguments: { id },
    });
    return error ? error.message : 'started';
  };

  it.each<[string, Start]>([
    ['in process', startInProcess],
    ['in the emitted server', startEmitted],
  ])('starts a durable task by the same rule %s', async (_name, start) => {
    let stored = 0;
    const store = {
      async createTask() {
        stored += 1;
        return { taskId: 'task-1' };
      },
    };
    const base = slug('ActionBase', 'markDone');
    const update = slug('ActionSpecial', 'update');
    const id = await seed('ActionSpecial');
    expect(await start(id, [base], store)).toMatch(/[Pp]ermission/);
    expect(stored).toBe(0);
    expect(await start(id, [base, update], store)).toBe('started');
    expect(await start(await seed('ActionBase'), [base], store)).toBe(
      'started',
    );
    expect(stored).toBe(2);
  });

  it('answers for a stored task in the emitted server by the same rule', async () => {
    const id = await seed('ActionSpecial');
    const calls: string[] = [];
    const store = {
      async getTaskOrigin(taskId: string) {
        if (taskId !== 'task-1')
          throw new Error(`MCP task not found: ${taskId}`);
        const objectType = ObjectRegistry.getClass('ActionBase')?.qualifiedName;
        return { objectType, objectId: id, method: 'markDone' };
      },
      async getTask() {
        calls.push('get');
        return { taskId: 'task-1', status: 'completed' };
      },
      async updateTask() {
        calls.push('update');
      },
      async cancelTask() {
        calls.push('cancel');
      },
    };
    const send = async (
      permissions: string[] | undefined,
      taskId = 'task-1',
    ) => {
      const message = await emitted.mcpTasks({
        store,
        env: { SMRT_MCP_PERMISSIONS: permissions?.join(',') },
      });
      const answers: Array<string | undefined> = [];
      for (const method of ['tasks/get', 'tasks/update', 'tasks/cancel']) {
        answers.push((await message(method, { taskId })).error?.message);
      }
      return answers;
    };
    const base = slug('ActionBase', 'markDone');
    const own = slug('ActionSpecial', 'update');
    const unknown = Array(3).fill('MCP task not found: task-1');
    for (const held of [[], [slug('ActionBase', 'read')], [base], [own]]) {
      expect(await send(held), held.join()).toEqual(unknown);
    }
    expect(calls).toEqual([]);
    for (const held of [[base, own], undefined]) {
      expect(await send(held)).toEqual([undefined, undefined, undefined]);
    }
    expect(calls).toEqual([
      'get',
      'update',
      'cancel',
      'get',
      'update',
      'cancel',
    ]);
  });
});
