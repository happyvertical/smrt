// The MethodExecutor seam (S2, refs #5597): where a host's method code runs.
// A host with nowhere to run it refuses before anything is queued; an executor
// outside the process is reached only by a call that already holds a method
// slot, reserved before the worker call. SQLite and in-process PGlite only.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { hostOwner } from '../test/engine-principal.ts';
import { DatabaseBusyError } from './errors.ts';
import {
  AppHost,
  type Command,
  defaultMethodExecutor,
  inProcessMethodExecutor,
  METHOD_RUNNER_NOT_CONFIGURED,
  MemoryVersionStore,
  type MethodExecutor,
  MethodSlots,
  refusedMethodExecutor,
} from './index.ts';

const dirs: string[] = [];
const hosts: AppHost[] = [];
/** Close a host once: `afterAll` closes whatever is still listed. */
const closeHost = async (h: AppHost) => {
  const i = hosts.indexOf(h);
  if (i >= 0) hosts.splice(i, 1);
  await h.close();
};
afterAll(async () => {
  for (const h of hosts) await h.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const METHOD = {
  description: 'add a row',
  code: `app.create('Note', { t: 'made by code' }); return 7;`,
};

async function open(
  methods: MethodExecutor | undefined,
  store = new MemoryVersionStore(),
  dir = mkdtempSync(join(tmpdir(), 'method-executor-')),
) {
  dirs.push(dir);
  const host = await AppHost.open(dir, {
    store,
    ...(methods ? { methods } : {}),
  });
  hosts.push(host);
  const run = (cmd: Command) =>
    host.execute(hostOwner(host), cmd, { author: 't', approved: true });
  return { host, run, store, dir };
}

/** An app with a Note model and one method, made on an in-process host, then closed. */
async function seeded() {
  const first = await open(undefined);
  await first.run({
    type: 'defineModel',
    name: 'Note',
    fields: { t: { type: 'text' } },
  });
  await first.run({
    type: 'addMethod',
    model: 'Note',
    name: 'go',
    method: METHOD,
  } as Command);
  await closeHost(first.host);
  return first;
}

const reopen = (
  s: { store: MemoryVersionStore; dir: string },
  methods: MethodExecutor,
) => open(methods, s.store, s.dir);

describe('which executor a host gets', () => {
  it('in-process for SQLite and PGlite, nothing for a PostgreSQL server', () => {
    expect(defaultMethodExecutor('sqlite')).toBe(inProcessMethodExecutor);
    expect(defaultMethodExecutor('pglite')).toBe(inProcessMethodExecutor);
    expect(defaultMethodExecutor(undefined)).toBe(inProcessMethodExecutor);
    expect(defaultMethodExecutor('postgres')).toBe(refusedMethodExecutor);
    expect(refusedMethodExecutor.kind).toBe('refused');
  });

  it('the desktop default still adds and runs method code', async () => {
    const s = await seeded();
    const { host } = await reopen(s, inProcessMethodExecutor);
    const out = await host.runMethod(hostOwner(host), 'Note', 'go');
    expect(out.result).toBe(7);
    expect(await host.list(hostOwner(host), 'Note')).toHaveLength(1);
  });
});

describe('a host with a refusing executor', () => {
  it('refuses a run on every route that can reach method code, nothing queued', async () => {
    const s = await seeded();
    const { host } = await reopen(s, refusedMethodExecutor);
    const owner = hostOwner(host);
    const refused = { details: { code: METHOD_RUNNER_NOT_CONFIGURED } };
    await expect(host.runMethod(owner, 'Note', 'go')).rejects.toMatchObject(
      refused,
    );
    await expect(host.callAppTool(owner, 'note_go', {})).rejects.toMatchObject(
      refused,
    );
    await expect(
      host.rest(owner, { method: 'POST', url: '/api/notes/go', body: '{}' }),
    ).rejects.toMatchObject(refused);
    expect(await host.list(owner, 'Note')).toHaveLength(0);
  });

  it('refuses to add or import method code, before it is looked at', async () => {
    const { run, host } = await open(refusedMethodExecutor);
    await run({
      type: 'defineModel',
      name: 'Note',
      fields: { t: { type: 'text' } },
    });
    await expect(
      run({
        type: 'addMethod',
        model: 'Note',
        name: 'go',
        method: METHOD,
      } as Command),
    ).rejects.toMatchObject({
      details: { code: METHOD_RUNNER_NOT_CONFIGURED },
    });
    // Records and formulas are untouched.
    await host.create(hostOwner(host), 'Note', { t: 'ok' });
    expect(await host.list(hostOwner(host), 'Note')).toHaveLength(1);
  });

  it('refuses to undo back to method code, though nothing asked to run it', async () => {
    const s = await seeded();
    const first = await reopen(s, inProcessMethodExecutor);
    await first.run({ type: 'removeModel', model: 'Note' } as Command);
    await closeHost(first.host);
    const { run } = await reopen(s, refusedMethodExecutor);
    await expect(run({ type: 'undo' } as Command)).rejects.toMatchObject({
      details: { code: METHOD_RUNNER_NOT_CONFIGURED },
    });
  });

  it('inherits into a draft', async () => {
    const s = await seeded();
    const { host } = await reopen(s, refusedMethodExecutor);
    const dir = mkdtempSync(join(tmpdir(), 'method-executor-draft-'));
    dirs.push(dir);
    const draftDir = join(dir, 'draft');
    const draft = await host.forkDraft(hostOwner(host), draftDir, {
      store: new MemoryVersionStore(),
    });
    hosts.push(draft);
    await expect(
      draft.runMethod(hostOwner(draft), 'Note', 'go'),
    ).rejects.toMatchObject({
      details: { code: METHOD_RUNNER_NOT_CONFIGURED },
    });
  });
});

describe('an executor outside the process', () => {
  /** Stands in for a runner: runs the sandbox, counting what it was asked. */
  function stub(slots: MethodSlots) {
    const seen = { runs: 0, checks: 0, inFlightAtRun: [] as number[] };
    const executor: MethodExecutor = {
      kind: 'remote',
      slots,
      check: async (codes) => {
        seen.checks++;
        return inProcessMethodExecutor.check(codes);
      },
      run: async (call, signal) => {
        seen.runs++;
        seen.inFlightAtRun.push(slots.stats.inFlight);
        return inProcessMethodExecutor.run(call, signal);
      },
    };
    return { executor, seen };
  }

  it('runs a method through the host, holding a slot for the call', async () => {
    const slots = new MethodSlots({ total: 2 });
    const { executor, seen } = stub(slots);
    const s = await seeded();
    const { host } = await reopen(s, executor);
    const out = await host.runMethod(hostOwner(host), 'Note', 'go');
    expect(out.result).toBe(7);
    expect(await host.list(hostOwner(host), 'Note')).toHaveLength(1);
    expect(seen.runs).toBe(1);
    expect(seen.inFlightAtRun).toEqual([1]); // the slot was held while it ran
    expect(slots.stats).toEqual({ inFlight: 0, waiting: 0 }); // and released after
  });

  it('sends a batch check through the executor, once', async () => {
    const { executor, seen } = stub(new MethodSlots());
    const { run } = await open(executor);
    await run({
      type: 'defineModel',
      name: 'Note',
      fields: { t: { type: 'text' } },
    });
    await run({
      type: 'addMethod',
      model: 'Note',
      name: 'go',
      method: METHOD,
    } as Command);
    expect(seen.checks).toBe(1);
  });

  it('a caller waiting for a slot holds no worker place: other work goes on, then the run completes', async () => {
    const slots = new MethodSlots({ total: 1, waitMs: 10_000 });
    const { executor, seen } = stub(slots);
    const s = await seeded();
    const { host, run } = await reopen(s, executor);
    const owner = hostOwner(host);
    const held = await slots.reserve('someone-else');
    const waiting = host.runMethod(owner, 'Note', 'go');
    const settled: string[] = [];
    waiting.then(() => settled.push('run'));
    // The run is parked on the slot; it is not inside the worker, so records
    // and a structural change are not held behind it.
    await host.create(owner, 'Note', { t: 'while waiting' });
    await run({
      type: 'addField',
      model: 'Note',
      field: 'n',
      definition: { type: 'integer' },
    } as Command);
    expect(settled).toEqual([]);
    expect(seen.runs).toBe(0);
    held.release();
    expect((await waiting).result).toBe(7);
    expect(seen.runs).toBe(1);
  }, 30_000);

  it('answers busy when no slot frees in time, and nothing ran', async () => {
    const slots = new MethodSlots({ total: 1, waitMs: 150 });
    const { executor, seen } = stub(slots);
    const s = await seeded();
    const { host } = await reopen(s, executor);
    const held = await slots.reserve('someone-else');
    await expect(
      host.runMethod(hostOwner(host), 'Note', 'go'),
    ).rejects.toBeInstanceOf(DatabaseBusyError);
    expect(seen.runs).toBe(0);
    held.release();
  });

  it('a worker asking for a run with no slot is refused', async () => {
    const { AppWorker } = await import('./worker-handle.ts');
    const { executor, seen } = stub(new MethodSlots());
    const s = await seeded();
    const first = await reopen(s, executor);
    const def = structuredClone(first.host.def);
    await closeHost(first.host);
    const worker = new AppWorker(new URL('./app-worker.ts', import.meta.url), {
      // A fresh app on its own file: only the tenant matters here.
      dataDir: mkdtempSync(join(tmpdir(), 'method-executor-worker-')),
      tenantId: first.host.tenantId,
      def,
      version: first.host.version,
      methodExecutor: executor,
    });
    await worker.ready;
    const owner = hostOwner(first.host);
    // `call` holds no slot (only the host's `onApp` reserves one): no run.
    await expect(
      worker.call('runMethod', owner, 'Note', 'go', null, {}),
    ).rejects.toThrow(/no method slot/);
    expect(seen.runs).toBe(0);
    await worker.terminate();
  }, 60_000);
});

describe('MethodSlots', () => {
  it('holds one slot per tenant and serves waiting tenants round-robin', async () => {
    const slots = new MethodSlots({ total: 2, perTenant: 1, waitMs: 5000 });
    const a1 = await slots.reserve('a');
    const b1 = await slots.reserve('b');
    const order: string[] = [];
    const mark = async (tenant: string, name: string) => {
      const l = await slots.reserve(tenant);
      order.push(name);
      return l;
    };
    const a2 = mark('a', 'a2');
    const a3 = mark('a', 'a3');
    const c1 = mark('c', 'c1');
    expect(slots.stats).toEqual({ inFlight: 2, waiting: 3 });
    a1.release(); // a's slot frees: tenant a already has the head of the ring
    const l1 = await Promise.race([a2, c1]);
    b1.release();
    await new Promise((r) => setTimeout(r, 20));
    // c was waiting behind a; after a's first turn, c is served before a's second.
    expect(order.slice(0, 2)).toEqual(['a2', 'c1']);
    l1.release();
    for (const l of await Promise.all([a2, c1])) l.release();
    (await a3).release();
    expect(slots.stats).toEqual({ inFlight: 0, waiting: 0 });
  });

  it('bounds the queue per tenant and the wait', async () => {
    const slots = new MethodSlots({ total: 1, queuePerTenant: 2, waitMs: 100 });
    const held = await slots.reserve('a');
    const w1 = slots.reserve('a');
    const w2 = slots.reserve('a');
    await expect(slots.reserve('a')).rejects.toBeInstanceOf(DatabaseBusyError);
    await expect(w1).rejects.toBeInstanceOf(DatabaseBusyError); // waited too long
    await expect(w2).rejects.toBeInstanceOf(DatabaseBusyError);
    expect(slots.stats.waiting).toBe(0);
    held.release();
    held.release(); // idempotent
    expect(slots.stats.inFlight).toBe(0);
  });

  it('an aborted waiter holds nothing', async () => {
    const slots = new MethodSlots({ total: 1, waitMs: 5000 });
    const held = await slots.reserve('a');
    const ac = new AbortController();
    const w = slots.reserve('b', ac.signal);
    ac.abort();
    await expect(w).rejects.toBeInstanceOf(DatabaseBusyError);
    expect(slots.stats.waiting).toBe(0);
    held.release();
  });
});
