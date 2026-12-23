import {
  getTestDatabase,
  ObjectRegistry,
  SmrtCollection,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { backgroundEligible } from '../background-policy.js';
import type { JobExecutionContext } from '../logger-extension.js';
import { McpTaskStore } from '../mcp-task.js';
import { isRunnerExecutionContext, TaskRunner } from '../runner.js';
import { SmrtJobEventCollection } from '../smrt-job-event.js';

@smrt()
class McpTaskProbe extends SmrtObject {
  name = '';

  @backgroundEligible()
  async voidResult(): Promise<void> {}

  @backgroundEligible()
  async slow(
    options: { value: string },
    _context?: JobExecutionContext,
  ): Promise<{ value: string }> {
    await new Promise((resolve) => setTimeout(resolve, 15));
    return { value: options.value };
  }

  @backgroundEligible()
  async needsInput(
    _options: Record<string, never>,
    context?: JobExecutionContext,
  ): Promise<{ answer: unknown }> {
    const answers = await context?.task?.requestInput({
      answer: { type: 'string', description: 'A required answer' },
    });
    return { answer: answers?.answer };
  }

  @backgroundEligible()
  async needsTwoInputs(
    _options: Record<string, never>,
    context?: JobExecutionContext,
  ): Promise<{ first: unknown; second: unknown }> {
    const first = await context?.task?.requestInput({
      first: { type: 'string' },
    });
    const second = await context?.task?.requestInput({
      second: { type: 'string' },
    });
    return { first: first?.first, second: second?.second };
  }
}

class McpTaskProbeCollection extends SmrtCollection<McpTaskProbe> {
  static readonly _itemClass = McpTaskProbe;
}

afterEach(() => {
  ObjectRegistry.configureCollectionCache(100);
});

async function createProbe() {
  ObjectRegistry.registerCollection('McpTaskProbe', McpTaskProbeCollection);
  const db = await getTestDatabase({
    type: 'sqlite',
    url: ':memory:',
    classes: ['McpTaskProbe', 'SmrtJob', 'SmrtJobEvent', 'SmrtWorker'],
  });
  const collection = await McpTaskProbeCollection.create({ db });
  const probe = await collection.create({ name: 'task probe' });
  return { db, probe };
}

async function waitFor<T>(
  read: () => Promise<T>,
  predicate: (value: T) => boolean,
): Promise<T> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const value = await read();
    if (predicate(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Timed out waiting for task state');
}

describe('MCP Tasks durable jobs adapter', () => {
  it('rejects a Proxy that claims every symbol is a runner context brand', () => {
    const forged = new Proxy(
      {},
      { get: (_target, key) => (typeof key === 'symbol' ? true : undefined) },
    );
    expect(isRunnerExecutionContext(forged)).toBe(false);
  });

  it('tells what a stored task runs to its own principal only', async () => {
    const { db, probe } = await createProbe();
    const store = (ownerId: string, tenantId: string | null = null) =>
      McpTaskStore.create(db, { ownerId, tenantId });
    const origin = {
      objectType: 'McpTaskProbe',
      objectId: probe.id ?? '',
      method: 'slow',
    };
    const owner = await store('principal-a');
    const { taskId } = await owner.createTask({
      ...origin,
      invocationArgs: [],
    });
    expect(await owner.getTaskOrigin(taskId)).toEqual(origin);
    for (const other of [
      await store('principal-b'),
      await store('principal-a', 'tenant-b'),
    ]) {
      await expect(other.getTaskOrigin(taskId)).rejects.toThrow(
        `MCP task not found: ${taskId}`,
      );
    }
  });

  it('persists one correlated job, runs it, and returns its CallToolResult', async () => {
    const { db, probe } = await createProbe();
    const store = await McpTaskStore.create(db, { ownerId: 'principal-a' });
    const created = await store.createTask({
      objectType: 'McpTaskProbe',
      objectId: probe.id ?? '',
      method: 'slow',
      invocationArgs: [{ value: 'done' }],
    });

    const correlated = await db.query(
      'SELECT id, task_id, task_owner_id, status FROM _smrt_jobs WHERE task_id = ?',
      created.taskId,
    );
    expect(correlated.rows).toHaveLength(1);
    expect(correlated.rows[0]).toMatchObject({
      task_id: created.taskId,
      task_owner_id: 'principal-a',
      status: 'pending',
    });

    const runner = new TaskRunner({
      queues: ['mcp-tasks'],
      pollInterval: 5,
      concurrency: 1,
    });
    await runner.initialize(db);
    await runner.start();
    try {
      const completed = await waitFor(
        () => store.getTask(created.taskId),
        (task) => task.status === 'completed',
      );
      expect(completed.result).toEqual({
        content: [{ type: 'text', text: JSON.stringify({ value: 'done' }) }],
        structuredContent: { data: { value: 'done' } },
      });
    } finally {
      await runner.stop();
    }
  });

  it('normalizes a void action result to valid JSON in the durable task payload', async () => {
    const { db, probe } = await createProbe();
    const store = await McpTaskStore.create(db, { ownerId: 'principal-a' });
    const created = await store.createTask({
      objectType: 'McpTaskProbe',
      objectId: probe.id ?? '',
      method: 'voidResult',
      invocationArgs: [],
    });
    const runner = new TaskRunner({
      queues: ['mcp-tasks'],
      pollInterval: 5,
      concurrency: 1,
    });
    await runner.initialize(db);
    await runner.start();
    try {
      const completed = await waitFor(
        () => store.getTask(created.taskId),
        (task) => task.status === 'completed',
      );
      expect(completed.result).toEqual({
        content: [{ type: 'text', text: 'null' }],
        structuredContent: { data: null },
      });
    } finally {
      await runner.stop();
    }
  });

  it('cancels a task when a runner claims between its read and terminal update', async () => {
    const { db, probe } = await createProbe();
    const store = await McpTaskStore.create(db, { ownerId: 'principal-a' });
    const created = await store.createTask({
      objectType: 'McpTaskProbe',
      objectId: probe.id ?? '',
      method: 'slow',
      invocationArgs: [{ value: 'never' }],
    });
    const { SmrtJobCollection } = await import('../smrt-job.js');
    const { ensureTerminalOutcomeStorage } = await import(
      '../terminal-outcome.js'
    );
    await ensureTerminalOutcomeStorage(db);
    const jobs = await SmrtJobCollection.create({ db });
    const original = db.transaction!.bind(db);
    const spy = vi
      .spyOn(db, 'transaction')
      .mockImplementationOnce(async (callback) => {
        const [claimed] = await jobs.claimReady({
          workerId: 'racing-mcp-worker',
        });
        expect(claimed.taskId).toBe(created.taskId);
        return original(callback);
      });
    try {
      await store.cancelTask(created.taskId);
      expect((await store.getTask(created.taskId)).status).toBe('cancelled');
    } finally {
      spy.mockRestore();
      await db.close?.();
    }
  });

  it('uses the same job row for cancellation and never leaves it pending', async () => {
    const { db, probe } = await createProbe();
    const store = await McpTaskStore.create(db, { ownerId: 'principal-a' });
    const created = await store.createTask({
      objectType: 'McpTaskProbe',
      objectId: probe.id ?? '',
      method: 'slow',
      invocationArgs: [{ value: 'never' }],
    });

    await store.cancelTask(created.taskId);
    const task = await store.getTask(created.taskId);
    expect(task.status).toBe('cancelled');
    const rows = await db.query(
      'SELECT status FROM _smrt_jobs WHERE task_id = ?',
      created.taskId,
    );
    expect(rows.rows).toEqual([{ status: 'cancelled' }]);
    const outcomes = await (
      await SmrtJobEventCollection.create({ db })
    ).listTerminalOutcomes({ tenantId: null });
    expect(outcomes.outcomes).toMatchObject([
      { status: 'cancelled', queue: 'mcp-tasks' },
    ]);
  });

  it('accepts only outstanding task input keys and resumes the running job', async () => {
    const { db, probe } = await createProbe();
    const store = await McpTaskStore.create(db, { ownerId: 'principal-a' });
    const created = await store.createTask({
      objectType: 'McpTaskProbe',
      objectId: probe.id ?? '',
      method: 'needsInput',
      invocationArgs: [{}],
    });
    const runner = new TaskRunner({
      queues: ['mcp-tasks'],
      pollInterval: 5,
      concurrency: 1,
    });
    await runner.initialize(db);
    await runner.start();
    try {
      await waitFor(
        () => store.getTask(created.taskId),
        (task) => task.status === 'input_required',
      );
      await store.updateTask(created.taskId, { ignored: 'no', answer: 'yes' });
      const completed = await waitFor(
        () => store.getTask(created.taskId),
        (task) => task.status === 'completed',
      );
      expect(completed.result).toMatchObject({
        structuredContent: { data: { answer: 'yes' } },
      });
    } finally {
      await runner.stop();
    }
  });

  it('clears consumed input responses before requesting another input round', async () => {
    const { db, probe } = await createProbe();
    const store = await McpTaskStore.create(db, { ownerId: 'principal-a' });
    const created = await store.createTask({
      objectType: 'McpTaskProbe',
      objectId: probe.id ?? '',
      method: 'needsTwoInputs',
      invocationArgs: [{}],
    });
    const runner = new TaskRunner({
      queues: ['mcp-tasks'],
      pollInterval: 5,
      concurrency: 1,
    });
    await runner.initialize(db);
    await runner.start();
    try {
      await waitFor(
        () => store.getTask(created.taskId),
        (task) => task.status === 'input_required',
      );
      await store.updateTask(created.taskId, { first: 'one' });
      await waitFor(
        async () =>
          db.query(
            'SELECT task_input_requests FROM _smrt_jobs WHERE task_id = ?',
            created.taskId,
          ),
        (result) =>
          String(result.rows[0]?.task_input_requests).includes('second'),
      );
      await store.updateTask(created.taskId, { second: 'two' });
      const completed = await waitFor(
        () => store.getTask(created.taskId),
        (task) => task.status === 'completed',
      );
      expect(completed.result).toMatchObject({
        structuredContent: { data: { first: 'one', second: 'two' } },
      });
    } finally {
      await runner.stop();
    }
  });
});
