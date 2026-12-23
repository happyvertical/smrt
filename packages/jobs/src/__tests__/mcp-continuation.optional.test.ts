import { randomUUID } from 'node:crypto';
import {
  getTestDatabase,
  ObjectRegistry,
  SmrtCollection,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { JobExecutionContext } from '../logger-extension.js';
import { type McpTaskAuthority, McpTaskStore } from '../mcp-task.js';
import { TaskRunner } from '../runner.js';
import { SmrtJobCollection } from '../smrt-job.js';

const binding = {
  recordId: 'review-1',
  revision: 'immutable-1',
  inputKey: 'answer',
};
let applications = 0;
let unknownOutcome = false;
let beforeApply: (() => Promise<void>) | undefined;

@smrt()
class DurableContinuationProbe extends SmrtObject {
  static backgroundEligibleMethods = ['legacy', 'plain', 'review'];

  name = '';
  async legacy(_options: unknown, context?: JobExecutionContext) {
    const answer = await context?.task?.requestInput({
      answer: { type: 'string' },
    });
    applications++;
    return answer;
  }
  async plain() {
    applications++;
    return { done: true };
  }
  async review(_options: unknown, context?: JobExecutionContext) {
    const answer = await context?.task?.requestContinuation(binding, {
      type: 'string',
    });
    await beforeApply?.();
    await context?.task?.assertAuthorized();
    applications++;
    if (unknownOutcome)
      throw new Error('External outcome unknown; reconcile manually');
    return { answer };
  }
}
class DurableContinuationProbeCollection extends SmrtCollection<DurableContinuationProbe> {
  static readonly _itemClass = DurableContinuationProbe;
}

afterEach(() => {
  ObjectRegistry.configureCollectionCache(100);
  beforeApply = undefined;
  applications = 0;
  unknownOutcome = false;
});

async function fixture(
  tenantId: string | null = null,
  plain: boolean | 'legacy' = false,
) {
  ObjectRegistry.registerCollection(
    'DurableContinuationProbe',
    DurableContinuationProbeCollection,
  );
  const db = await getTestDatabase({
    type: process.env.SMRT_TEST_POSTGRES_URL ? 'postgres' : 'sqlite',
    url: process.env.SMRT_TEST_POSTGRES_URL ?? ':memory:',
    classes: [
      'DurableContinuationProbe',
      'SmrtJob',
      'SmrtJobEvent',
      'SmrtWorker',
    ],
  });
  const objects = await DurableContinuationProbeCollection.create({ db });
  const probe = await objects.create({ name: randomUUID() });
  const ownerId = randomUUID();
  const store = await McpTaskStore.create(db, {
    ownerId,
    tenantId,
    requireAuthorization: Boolean(plain),
  });
  const task = await store.createTask({
    objectType: 'DurableContinuationProbe',
    objectId: probe.id ?? '',
    method: plain === 'legacy' ? 'legacy' : plain ? 'plain' : 'review',
    invocationArgs: [{}],
    ...(plain ? {} : { continuation: binding }),
    tenantId,
  });
  const runners: TaskRunner[] = [];
  const start = async (
    authorize: (
      authority: Readonly<McpTaskAuthority>,
    ) => Promise<boolean> = async () => true,
  ) => {
    const runner = new TaskRunner({
      queues: ['mcp-tasks'],
      pollInterval: 5,
      concurrency: 1,
      authorizeMcpTask: authorize,
      retention: false,
    });
    await runner.initialize(db);
    await runner.start();
    runners.push(runner);
    return runner;
  };
  return {
    db,
    probe,
    store,
    task,
    start,
    ownerId,
    stop: async () => {
      for (const runner of runners) await runner.stop();
    },
  };
}

async function waitForStatus(store: McpTaskStore, id: string, status: string) {
  for (let count = 0; count < 300; count++) {
    const task = await store.getTask(id);
    if (task.status === status) return task;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Task did not reach ${status}`);
}

describe('durable MCP continuation persistence', () => {
  it.each([
    false,
    true,
  ])('drains an in-flight claim without dispatching after stop (timeout=%s)', async (timeout) => {
    const f = await fixture(null, true);
    const runner = new TaskRunner({
      queues: ['mcp-tasks'],
      concurrency: 1,
      retention: false,
      shutdownTimeout: timeout ? 10 : 5_000,
      authorizeMcpTask: async () => true,
    });
    await runner.initialize(f.db);
    const collection = (runner as unknown as { collection: SmrtJobCollection })
      .collection;
    const claim = collection.claimReady.bind(collection);
    let release!: () => void;
    let entered!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const claiming = new Promise<void>((resolve) => {
      entered = resolve;
    });
    collection.claimReady = async (options) => {
      const result = await claim(options);
      entered();
      await blocked;
      return result;
    };
    let stopping: Promise<void> | undefined;
    try {
      await runner.start();
      await claiming;
      stopping = runner.stop();
      if (timeout) {
        await stopping;
        await expect(runner.start()).rejects.toThrow('still draining');
      } else {
        expect(
          await Promise.race([
            stopping.then(() => 'stopped'),
            new Promise((resolve) => setTimeout(() => resolve('draining'), 30)),
          ]),
        ).toBe('draining');
      }
      release();
      await stopping;
      // A timed-out shutdown still forbids the late claim from dispatching.
      for (let count = 0; count < 300; count++) {
        const result = await f.db.query(
          'SELECT status, attempts, worker_id FROM _smrt_jobs WHERE task_id = ?',
          f.task.taskId,
        );
        const row = result.rows[0];
        if (row.status === 'pending' && row.worker_id === null) {
          expect(Number(row.attempts)).toBe(0);
          break;
        }
        if (count === 299) throw new Error('Stopped claim was not released');
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(applications).toBe(0);
      await f.start();
      await waitForStatus(f.store, f.task.taskId, 'completed');
      expect(applications).toBe(1);
    } finally {
      release();
      await stopping;
      await runner.stop();
      await f.stop();
    }
  });

  it('snapshots only validated binding fields before the awaited tenant enqueue', async () => {
    const tenantId = randomUUID();
    const f = await fixture(tenantId);
    await f.store.cancelTask(f.task.taskId);
    const caller = { ...binding, internalSecret: 'must-not-persist' };
    let release!: () => void;
    let entered!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const counting = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const cap = vi
      .spyOn(SmrtJobCollection.prototype, 'countInFlightForTenant')
      .mockImplementationOnce(async () => {
        entered();
        await blocked;
        return 0;
      });
    try {
      const probeId = f.probe.id;
      if (!probeId) throw new Error('Initialized probe has no id');
      const creating = f.store.createTask({
        objectType: 'DurableContinuationProbe',
        objectId: probeId,
        method: 'review',
        invocationArgs: [{}],
        tenantId,
        continuation: caller,
      });
      await counting;
      caller.recordId = 'substituted-review';
      caller.revision = 'substituted-revision';
      caller.inputKey = 'substituted-key';
      release();
      const task = await creating;
      const stored = await f.db.query(
        'SELECT args FROM _smrt_jobs WHERE task_id = ?',
        task.taskId,
      );
      const args =
        typeof stored.rows[0].args === 'string'
          ? JSON.parse(stored.rows[0].args)
          : stored.rows[0].args;
      expect(args._mcpTask.continuation).toEqual(binding);
      const checked: McpTaskAuthority[] = [];
      const authorize = async (authority: Readonly<McpTaskAuthority>) => {
        checked.push(authority);
        return (
          authority.continuation?.recordId === binding.recordId &&
          authority.continuation?.revision === binding.revision
        );
      };
      const first = await f.start(authorize);
      await waitForStatus(f.store, task.taskId, 'input_required');
      await first.stop();
      await f.store.updateTask(task.taskId, { answer: 'accepted' });
      await f.start(authorize);
      await waitForStatus(f.store, task.taskId, 'completed');
      expect(applications).toBe(1);
      expect(checked.length).toBeGreaterThanOrEqual(3);
      expect(
        checked.every(
          (authority) =>
            JSON.stringify(authority.continuation) === JSON.stringify(binding),
        ),
      ).toBe(true);
    } finally {
      release();
      cap.mockRestore();
      await f.stop();
    }
  });

  it('releases the worker, survives restart, and accepts only the first complete answer', async () => {
    const f = await fixture();
    try {
      const first = await f.start();
      await waitForStatus(f.store, f.task.taskId, 'input_required');
      await first.stop();
      const jobs = await SmrtJobCollection.create({ db: f.db });
      expect(
        await jobs.claimReady({ workerId: 'uninvited', queues: ['mcp-tasks'] }),
      ).toHaveLength(0);
      expect(await f.store.getContinuation(f.task.taskId)).toMatchObject({
        binding,
        inputRequests: { answer: { type: 'string' } },
      });
      const restored = await McpTaskStore.create(f.db, { ownerId: f.ownerId });
      await restored.updateTask(f.task.taskId, { unknown: 'ignored' });
      for (const answer of [undefined, Number.NaN, 'x'.repeat(65_537)]) {
        await expect(
          restored.updateTask(f.task.taskId, { answer }),
        ).rejects.toThrow('must be JSON');
      }
      await Promise.all([
        restored.updateTask(f.task.taskId, { answer: 'first' }),
        restored.updateTask(f.task.taskId, { answer: 'second' }),
      ]);
      await f.start();
      const result = await waitForStatus(restored, f.task.taskId, 'completed');
      if (!result.result) throw new Error('Missing task result');
      expect(['first', 'second']).toContain(
        (result.result.structuredContent as { data: { answer: string } }).data
          .answer,
      );
      await restored.updateTask(f.task.taskId, { answer: 'third' });
      expect(applications).toBe(1);
    } finally {
      await f.stop();
    }
  });

  it('reports working after an accepted answer while resumed application is paused', async () => {
    const f = await fixture();
    let release!: () => void;
    let entered!: () => void;
    const paused = new Promise<void>((resolve) => {
      release = resolve;
    });
    const applying = new Promise<void>((resolve) => {
      entered = resolve;
    });
    try {
      const first = await f.start();
      await waitForStatus(f.store, f.task.taskId, 'input_required');
      await first.stop();
      await f.store.updateTask(f.task.taskId, { answer: 'accepted' });
      expect((await f.store.getTask(f.task.taskId)).status).toBe('working');
      beforeApply = async () => {
        entered();
        await paused;
      };
      await f.start();
      await applying;
      expect(await f.store.getContinuation(f.task.taskId)).toBeNull();
      const active = await f.store.getTask(f.task.taskId);
      expect(active.status).toBe('working');
      expect(active.statusMessage).toBeUndefined();
      await f.store.updateTask(f.task.taskId, { answer: 'replacement' });
      release();
      const result = await waitForStatus(f.store, f.task.taskId, 'completed');
      expect(result.result?.structuredContent).toMatchObject({
        data: { answer: 'accepted' },
      });
      await f.store.updateTask(f.task.taskId, { answer: 'replay' });
      expect((await f.store.getTask(f.task.taskId)).result).toEqual(
        result.result,
      );
      expect(applications).toBe(1);
    } finally {
      release();
      await f.stop();
    }
  });

  it.each([
    'start',
    'resume',
    'apply',
  ])('conceals private authority failures at %s', async (stage) => {
    const f = await fixture(null, stage === 'start');
    const privateDetail =
      'Private policy shard marigold: account 9284 has internal risk classification amber';
    let unavailable = stage === 'start';
    const authorize = async () => {
      if (unavailable) throw new Error(privateDetail);
      return true;
    };
    try {
      const runner = await f.start(authorize);
      if (stage !== 'start') {
        await waitForStatus(f.store, f.task.taskId, 'input_required');
        await runner.stop();
        if (stage === 'resume') unavailable = true;
        else
          beforeApply = async () => {
            unavailable = true;
          };
        await f.store.updateTask(f.task.taskId, { answer: 'yes' });
        await f.start(authorize);
      }
      const failed = await waitForStatus(f.store, f.task.taskId, 'failed');
      expect(failed.error).toEqual({
        code: -32603,
        message: 'MCP task authorization denied',
      });
      expect(failed.statusMessage).toBe('MCP task authorization denied');
      expect(JSON.stringify(failed)).not.toContain(privateDetail);
      const persisted = await f.db.query(
        'SELECT last_error FROM _smrt_jobs WHERE task_id = ?',
        f.task.taskId,
      );
      expect(persisted.rows[0].last_error).toBe(
        'MCP task authorization denied',
      );
      expect(applications).toBe(0);
    } finally {
      await f.stop();
    }
  });

  it('fails closed when permission is revoked before resume', async () => {
    const f = await fixture();
    try {
      const first = await f.start();
      await waitForStatus(f.store, f.task.taskId, 'input_required');
      await first.stop();
      await f.store.updateTask(f.task.taskId, { answer: 'yes' });
      await f.start(async () => false);
      await waitForStatus(f.store, f.task.taskId, 'failed');
      expect(applications).toBe(0);
    } finally {
      await f.stop();
    }
  });

  it('denies a guessed task to another actor or active tenant', async () => {
    const tenantId = randomUUID();
    const f = await fixture(tenantId);
    try {
      for (const options of [
        { ownerId: 'other', tenantId },
        { ownerId: f.ownerId },
        { ownerId: f.ownerId, tenantId: randomUUID() },
      ]) {
        const other = await McpTaskStore.create(f.db, options);
        await expect(other.getContinuation(f.task.taskId)).rejects.toThrow(
          'not found',
        );
        await expect(other.getTask(f.task.taskId)).rejects.toThrow('not found');
        await expect(
          other.updateTask(f.task.taskId, { answer: 'yes' }),
        ).rejects.toThrow('not found');
        await expect(other.cancelTask(f.task.taskId)).rejects.toThrow(
          'not found',
        );
      }
    } finally {
      await f.stop();
    }
  });

  it('does not apply after cancellation races with an accepted answer', async () => {
    const f = await fixture();
    try {
      await f.start();
      await waitForStatus(f.store, f.task.taskId, 'input_required');
      beforeApply = () => f.store.cancelTask(f.task.taskId);
      await f.store.updateTask(f.task.taskId, { answer: 'yes' });
      await waitForStatus(f.store, f.task.taskId, 'cancelled');
      expect(applications).toBe(0);
    } finally {
      await f.stop();
    }
  });

  it('rolls back an answer and leaves the same task waiting', async () => {
    const f = await fixture();
    try {
      const runner = await f.start();
      await waitForStatus(f.store, f.task.taskId, 'input_required');
      await runner.stop();
      if (!f.db.transaction) throw new Error('Transaction support required');
      await expect(
        f.db.transaction(async (tx) => {
          const store = await McpTaskStore.create(tx, { ownerId: f.ownerId });
          await store.updateTask(f.task.taskId, { answer: 'rollback' });
          throw new Error('rollback');
        }),
      ).rejects.toThrow('rollback');
      const rows = await f.db.query(
        'SELECT task_input_responses FROM _smrt_jobs WHERE task_id = ?',
        f.task.taskId,
      );
      expect(rows.rows[0].task_input_responses).toBeNull();
      expect(applications).toBe(0);
    } finally {
      await f.stop();
    }
  });
  it('never automatically resubmits an unknown external outcome', async () => {
    const f = await fixture();
    try {
      await f.start();
      await waitForStatus(f.store, f.task.taskId, 'input_required');
      unknownOutcome = true;
      await f.store.updateTask(f.task.taskId, { answer: 'yes' });
      await waitForStatus(f.store, f.task.taskId, 'failed');
      await f.store.updateTask(f.task.taskId, { answer: 'retry' });
      expect(applications).toBe(1);
      expect(await f.store.getContinuation(f.task.taskId)).toBeNull();
    } finally {
      await f.stop();
    }
  });

  it('fails closed without a configured authorizer or when it is unavailable', async () => {
    for (const authorize of [
      undefined,
      async () => {
        throw new Error('authority unavailable');
      },
    ]) {
      const f = await fixture();
      const runner = new TaskRunner({
        queues: ['mcp-tasks'],
        pollInterval: 5,
        retention: false,
        ...(authorize ? { authorizeMcpTask: authorize } : {}),
      });
      try {
        await runner.initialize(f.db);
        await runner.start();
        await waitForStatus(f.store, f.task.taskId, 'failed');
        expect(applications).toBe(0);
      } finally {
        await runner.stop();
        await f.stop();
      }
    }
  });

  it('rejects stale immutable continuation bindings before asking for input', async () => {
    const f = await fixture();
    try {
      const rows = await f.db.query(
        'SELECT args FROM _smrt_jobs WHERE task_id = ?',
        f.task.taskId,
      );
      const args =
        typeof rows.rows[0].args === 'string'
          ? JSON.parse(rows.rows[0].args)
          : rows.rows[0].args;
      args._mcpTask.continuation.revision = 'stale';
      await f.db.query(
        'UPDATE _smrt_jobs SET args = ? WHERE task_id = ?',
        JSON.stringify(args),
        f.task.taskId,
      );
      await f.start();
      await waitForStatus(f.store, f.task.taskId, 'failed');
      expect(applications).toBe(0);
    } finally {
      await f.stop();
    }
  });
  it('observes cancellation while the live authorizer is in flight', async () => {
    const f = await fixture();
    let checks = 0;
    try {
      await f.start(async () => {
        if (++checks === 3) await f.store.cancelTask(f.task.taskId);
        return true;
      });
      await waitForStatus(f.store, f.task.taskId, 'input_required');
      await f.store.updateTask(f.task.taskId, { answer: 'yes' });
      await waitForStatus(f.store, f.task.taskId, 'cancelled');
      expect(applications).toBe(0);
    } finally {
      await f.stop();
    }
  });
  it('requires live authority for remote tasks without continuation metadata', async () => {
    const f = await fixture(null, true);
    const runner = new TaskRunner({
      queues: ['mcp-tasks'],
      pollInterval: 5,
      retention: false,
    });
    try {
      await runner.initialize(f.db);
      await runner.start();
      for (let attempt = 0; attempt < 300; attempt++) {
        const task = await f.store.getTask(f.task.taskId);
        if (task.status === 'completed' || task.status === 'failed') {
          expect(task.status).toBe('failed');
          expect(applications).toBe(0);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error('Remote task did not terminate');
    } finally {
      await runner.stop();
      await f.stop();
    }
  });
  it('rechecks live grants for ordinary remote task starts with the bound actor and tenant', async () => {
    for (const allowed of [true, false]) {
      const tenantId = randomUUID();
      const f = await fixture(tenantId, true);
      const before = applications;
      try {
        await f.start(async (authority) => {
          expect(authority.ownerId).toBe(f.ownerId);
          expect(authority.tenantId).toBe(tenantId);
          expect(authority.continuation).toBeUndefined();
          return allowed;
        });
        await waitForStatus(
          f.store,
          f.task.taskId,
          allowed ? 'completed' : 'failed',
        );
        expect(applications - before).toBe(allowed ? 1 : 0);
      } finally {
        await f.stop();
      }
    }
  });

  it('rechecks ordinary remote tasks after legacy input returns', async () => {
    const f = await fixture(null, 'legacy');
    let allowed = true;
    try {
      await f.start(async () => allowed);
      await waitForStatus(f.store, f.task.taskId, 'input_required');
      allowed = false;
      await f.store.updateTask(f.task.taskId, { answer: 'yes' });
      await waitForStatus(f.store, f.task.taskId, 'failed');
      expect(applications).toBe(0);
    } finally {
      await f.stop();
    }
  });
});
