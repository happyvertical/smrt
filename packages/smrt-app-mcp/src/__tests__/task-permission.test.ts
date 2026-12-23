/**
 * Reading, answering and cancelling a durable task needs the permission that
 * starts it, as the caller holds it now: the originating action's, its alias or
 * `.read` for a read-effect action, and that of the row's own model.
 */
import {
  field,
  getTestDatabase,
  method,
  ObjectRegistry,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import { backgroundEligible } from '@happyvertical/smrt-jobs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMcpAppServer } from '../server.js';

@smrt({
  tableStrategy: 'sti',
  api: { include: ['list', 'get', 'update'] },
  mcp: {
    include: ['list', 'update', 'purge', 'renew', 'measure'],
    tasks: ['purge', 'renew', 'measure'],
  },
  operationPermissions: { renew: { action: 'update' } },
})
class AppTaskNote extends SmrtObject {
  @field() title = '';

  @backgroundEligible()
  async purge(): Promise<{ done: boolean }> {
    return { done: true };
  }

  @backgroundEligible()
  async renew(): Promise<{ done: boolean }> {
    return { done: true };
  }

  @backgroundEligible()
  @method({ effect: 'read' })
  async measure(): Promise<{ size: number }> {
    return { size: this.title.length };
  }
}
@smrt({
  collection: 'apptaskspecials',
  api: { include: ['list', 'get', 'update'] },
  mcp: { include: ['list', 'update', 'purge', 'renew', 'measure'] },
})
class AppTaskSpecial extends AppTaskNote {}

const slug = (model: string, action: string) =>
  `${ObjectRegistry.getClass(model)?.collection}.${action}`;

describe('durable task calls and the originating permission', () => {
  let db: Awaited<ReturnType<typeof getTestDatabase>>;
  beforeAll(async () => {
    db = await getTestDatabase({
      classes: ['AppTaskNote', 'AppTaskSpecial', 'SmrtJob', 'SmrtJobEvent'],
    });
  });
  afterAll(async () => {
    await db?.close?.();
  });

  const server = () =>
    createMcpAppServer({
      smrtOptions: () => ({ db }),
      serverInfo: { name: 'tasks', version: '0' },
      allowedClassNames: ['AppTaskNote', 'AppTaskSpecial'],
    });
  const as = (scopes: string[]) => ({
    id: 'member',
    tenantId: 'tenant-a',
    scopes,
  });
  const seed = async (model: string) => {
    const collection = await ObjectRegistry.getCollection(model, { db });
    return String((await collection.create({ title: 'stored' })).id);
  };
  const start = async (action: string, id: string, scopes: string[]) => {
    const { taskId } = (await server().callTask({
      name: `apptasknote_${action}`,
      arguments: { id },
      principal: as(scopes),
    })) as unknown as { taskId: string };
    expect(taskId).toBeTruthy();
    return taskId;
  };
  const calls = (taskId: string, scopes: string[]) => {
    const input = { taskId, principal: as(scopes) };
    return {
      get: () => server().getTask(input),
      update: () => server().updateTask({ ...input, inputResponses: {} }),
      cancel: () => server().cancelTask(input),
    };
  };
  const refuses = async (taskId: string, scopes: string[]) => {
    for (const [name, call] of Object.entries(calls(taskId, scopes))) {
      await expect(call(), `${name} ${scopes}`).rejects.toMatchObject({
        status: 404,
        message: 'Unknown MCP task.',
      });
    }
  };
  const serves = async (taskId: string, scopes: string[]) => {
    const { get, update, cancel } = calls(taskId, scopes);
    await expect(get()).resolves.toMatchObject({ status: 'working' });
    await update();
    await cancel();
    await expect(get()).resolves.toMatchObject({ status: 'cancelled' });
  };

  it.each([
    ['purge', 'purge', ['read', 'update']],
    ['renew', 'update', ['read', 'renew']],
    ['measure', 'read', ['update', 'measure']],
  ])('%s asks for .%s', async (action, permission, others) => {
    const held = [slug('AppTaskNote', permission)];
    const taskId = await start(action, await seed('AppTaskNote'), held);
    await refuses(taskId, []);
    await refuses(
      taskId,
      others.map((name) => slug('AppTaskNote', name)),
    );
    await serves(taskId, held);
  });

  it("asks for the subtype's permission of a subtype's row", async () => {
    const base = slug('AppTaskNote', 'purge');
    const own = slug('AppTaskSpecial', 'purge');
    const id = await seed('AppTaskSpecial');
    const taskId = await start('purge', id, [base, own]);
    await refuses(taskId, [own]);
    await refuses(taskId, [base]);
    await serves(taskId, [base, own]);

    // A row removed since leaves the tool's own permission to decide.
    const removed = await start('purge', id, [base, own]);
    const rows = await ObjectRegistry.getCollection('AppTaskSpecial', { db });
    await rows.delete(id);
    await refuses(removed, [own]);
    await serves(removed, [base]);
  });

  it('serves a read task of a subtype only to its reader', async () => {
    const base = slug('AppTaskNote', 'read');
    const own = slug('AppTaskSpecial', 'read');
    const id = await seed('AppTaskSpecial');
    const taskId = await start('measure', id, [base, own]);
    await refuses(taskId, [base]);
    await serves(taskId, [base, own]);
  });
});
