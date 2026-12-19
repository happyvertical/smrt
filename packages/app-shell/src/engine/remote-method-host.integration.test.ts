// Hosts running method code through the real remote executor against a fake
// runner (S3, refs #5597): the failures that must leave nothing behind, the
// fairness that must keep one tenant's slow method away from everyone else's
// records, and the budgets. SQLite and in-process PGlite only; the pool-level
// version of the stalled-tenants test is broker-pool.postgres.test.ts.
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  type Action,
  AUDIENCE,
  eventually,
  FakeRunner,
  okReply,
  signingKey,
} from '../../test-support/runner/fake-runner.ts';
import { hostOwner } from '../test/engine-principal.ts';
import { DatabaseBusyError } from './errors.ts';
import {
  AppHost,
  type Command,
  METHOD_RUNNER_UNAVAILABLE,
  MemoryVersionStore,
  type MethodExecutor,
  MethodSlots,
} from './index.ts';
import { onPglite } from './pglite-env.ts';
import {
  RemoteMethodExecutor,
  type RemoteMethodExecutorOptions,
} from './remote-method-executor.ts';

const dirs: string[] = [];
const hosts: AppHost[] = [];
const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const f of cleanups.splice(0)) await f();
  for (const h of hosts.splice(0)) await h.close();
});
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const NOTE_WRITE = { op: 'create', model: 'Note', data: { t: 'by method' } };
const unavailable = {
  code: 'unavailable',
  details: { code: METHOD_RUNNER_UNAVAILABLE },
};

async function runner() {
  const key = signingKey('k');
  const fake = new FakeRunner(new Map([['k', key.publicKey]]));
  await fake.start();
  cleanups.push(() => fake.stop());
  const executor = (o: Partial<RemoteMethodExecutorOptions> = {}) =>
    new RemoteMethodExecutor({
      url: fake.url,
      audience: AUDIENCE,
      keys: new Map([['k', key.privateKey]]),
      retryDelayMs: () => 5,
      ...o,
    });
  // By default a method named `go` writes one Note and returns 7.
  fake.script = (s) =>
    s.path === '/v1/check'
      ? {
          reply: JSON.stringify({
            ok: true,
            problems: ((s.json?.codes ?? []) as unknown[]).map(() => null),
          }),
        }
      : { reply: okReply(7, [NOTE_WRITE]) };
  return { fake, executor };
}

/** An app with a Note model and a method `go`, on a host using `methods`. */
async function app(methods: RemoteMethodExecutor, tenantId?: string) {
  const dir = mkdtempSync(join(tmpdir(), 'remote-method-'));
  dirs.push(dir);
  const host = await AppHost.open(dir, {
    store: new MemoryVersionStore(),
    methods,
    // Each app is its own tenant: slots are per tenant.
    tenantId: tenantId ?? randomUUID(),
  });
  hosts.push(host);
  const run = (cmd: Command) =>
    host.execute(hostOwner(host), cmd, { author: 't', approved: true });
  await run({
    type: 'defineModel',
    name: 'Note',
    fields: { t: { type: 'text' } },
  });
  await run({
    type: 'addMethod',
    model: 'Note',
    name: 'go',
    method: { description: 'x', code: 'return 7;' },
  } as Command);
  const owner = () => hostOwner(host);
  // Start the app's worker now: the timed parts of a test measure the
  // executor, not a worker starting (#5956).
  await host.list(owner(), 'Note');
  return {
    host,
    run,
    dir,
    owner,
    go: () => host.runMethod(owner(), 'Note', 'go'),
    rows: () => host.list(owner(), 'Note'),
    // Method snapshots only (defining the app takes others).
    snapshots: () =>
      readdirSync(join(dir, 'snapshots')).filter((f) => f.includes('-method-'))
        .length,
  };
}

describe('a method through the remote executor', () => {
  it('runs on the runner, applies its writes, holds a slot only for the call', async () => {
    const { fake, executor } = await runner();
    const slots = new MethodSlots({ total: 2 });
    const a = await app(executor({ slots }));
    const out = await a.go();
    expect(out.result).toBe(7);
    expect(await a.rows()).toHaveLength(1);
    expect(a.snapshots()).toBeGreaterThan(0);
    expect(fake.seen.filter((s) => s.path === '/v1/run')).toHaveLength(1);
    expect(slots.stats).toEqual({ inFlight: 0, waiting: 0 });
  });

  it('a method with no writes needs no snapshot', async () => {
    const { fake, executor } = await runner();
    const a = await app(executor());
    fake.script = () => ({ reply: okReply('nothing') });
    expect((await a.go()).result).toBe('nothing');
    expect(a.snapshots()).toBe(0);
  });

  it('the generated tool reaches it the same way', async () => {
    const { fake, executor } = await runner();
    const a = await app(executor());
    const made = await a.host.create(a.owner(), 'Note', { t: 'seed' });
    const tool = await a.host.callAppTool(a.owner(), 'note_go', {
      id: made.id,
    });
    expect(tool).not.toMatchObject({ isError: true });
    expect(fake.seen.filter((s) => s.path === '/v1/run')).toHaveLength(1);
  });
});

describe('every failure leaves nothing behind', () => {
  const failures: [string, Action][] = [
    ['reset', { destroy: true }],
    ['500', { status: 500 }],
    ['502', { status: 502 }],
    ['504', { status: 504 }],
    ['401', { status: 401 }],
    [
      'wrong echo',
      {
        reply: okReply(1, [NOTE_WRITE]),
        headers: { 'x-runner-id': 'f'.repeat(32) },
      },
    ],
    ['truncated', { truncate: '{"ok":true,"res' }],
    ['3 MiB', { reply: ' '.repeat(3 * 1024 * 1024) }],
  ];
  for (const [name, action] of failures)
    it(`${name}: unavailable, no write, no snapshot, the next call works, a change applies`, async () => {
      const { fake, executor } = await runner();
      const a = await app(executor());
      const good = fake.script;
      fake.script = (s) => (s.path === '/v1/check' ? good(s, 0) : action);
      await expect(a.go()).rejects.toMatchObject(unavailable);
      expect(await a.rows()).toHaveLength(0);
      expect(a.snapshots()).toBe(0);
      fake.script = good;
      expect((await a.go()).result).toBe(7);
      expect(await a.rows()).toHaveLength(1);
      // Publish and structural changes are not held behind the failed call.
      await a.run({
        type: 'addField',
        model: 'Note',
        field: 'n',
        definition: { type: 'integer' },
      } as Command);
    });

  it('the runner killed mid-call: 503, nothing written, the next call works, a change is not wedged', async () => {
    const { fake, executor } = await runner();
    const a = await app(executor({ callTimeoutMs: 5000, totalMs: 5000 }));
    const good = fake.script;
    fake.script = (s) => (s.path === '/v1/check' ? good(s, 0) : { hang: true });
    const call = a.go();
    const assertion = expect(call).rejects.toMatchObject(unavailable);
    await eventually('the run request', () =>
      fake.seen.some((x) => x.path === '/v1/run'),
    );
    fake.kill();
    await assertion;
    expect(await a.rows()).toHaveLength(0);
    expect(a.snapshots()).toBe(0);
    const t0 = Date.now();
    await a.run({
      type: 'addField',
      model: 'Note',
      field: 'n',
      definition: { type: 'integer' },
    } as Command);
    expect(Date.now() - t0).toBeLessThan(3000);
    fake.script = good;
    expect((await a.go()).result).toBe(7);
  });

  it('a call that outlives its budget is cancelled, and its worker call ends', async () => {
    const { fake, executor } = await runner();
    const a = await app(executor({ callTimeoutMs: 5000, totalMs: 400 }));
    const good = fake.script;
    fake.script = (s) => (s.path === '/v1/check' ? good(s, 0) : { hang: true });
    const t0 = Date.now();
    await expect(a.go()).rejects.toMatchObject(unavailable);
    expect(Date.now() - t0).toBeLessThan(2500);
    expect(
      (a.host as unknown as { app: { pending: Map<unknown, unknown> } }).app
        .pending.size,
    ).toBe(0);
  });

  it('refuses before a slot, a connection or a worker call once the circuit is open', async () => {
    const { fake, executor } = await runner();
    const slots = new MethodSlots({ total: 2 });
    const ex = executor({ slots, breaker: { threshold: 2, openMs: 60_000 } });
    const a = await app(ex);
    const good = fake.script;
    fake.script = (s) =>
      s.path === '/v1/check' ? good(s, 0) : { status: 500 };
    for (let i = 0; i < 2; i++)
      await expect(a.go()).rejects.toMatchObject(unavailable);
    const seen = fake.seen.length;
    const taken: number[] = [];
    const reserve = slots.reserve.bind(slots);
    slots.reserve = (...args) => {
      taken.push(1);
      return reserve(...args);
    };
    await expect(a.go()).rejects.toMatchObject(unavailable);
    expect(taken).toEqual([]);
    expect(fake.seen.length).toBe(seen);
  });
});

describe('the generated tool and REST with a runner that is down', () => {
  it('the tool answers an error result naming the outage, nothing written; REST has no method route', async () => {
    const { fake, executor } = await runner();
    const a = await app(executor());
    const made = await a.host.create(a.owner(), 'Note', { t: 'seed' });
    const good = fake.script;
    fake.script = (s, n) =>
      s.path === '/v1/check' ? good(s, n) : { status: 500 };
    const before = fake.seen.filter((s) => s.path === '/v1/run').length;
    const tool = (await a.host.callAppTool(a.owner(), 'note_go', {
      id: made.id,
    })) as { isError?: boolean; content: { text: string }[] };
    expect(tool.isError).toBe(true);
    expect(tool.content[0].text).toMatch(/temporarily unavailable/);
    expect(await a.rows()).toHaveLength(1); // only the seed
    expect(a.snapshots()).toBe(0);
    expect(fake.seen.filter((s) => s.path === '/v1/run').length).toBe(
      before + 1,
    );
    // `/api/<model>/<x>` is a record route (a create), never a method: it
    // reaches no runner, whatever the runner's state.
    const route = await a.host.rest(a.owner(), {
      method: 'POST',
      url: '/api/notes/go',
      body: '{}',
    });
    expect(route.status).toBe(201);
    expect(fake.seen.filter((s) => s.path === '/v1/run').length).toBe(
      before + 1,
    );
  });
});

describe('a hostile reply that is well-formed enough to reach the runtime', () => {
  const nest = (n: number) => `${'['.repeat(n)}${']'.repeat(n)}`;
  // [name, reply, what the caller sees]: a reply that is no answer at all is
  // the runner's failure (unavailable); a well-formed refusal, bad writes or a
  // result that breaks the value bounds (which the method itself can produce
  // through an honest runner) are the method's (an app error, 'invalid').
  const cases: [string, string, 'unavailable' | 'invalid'][] = [
    ['2,500 deep', `{"ok":true,"result":${nest(2500)},"writes":[]}`, 'invalid'],
    [
      '__proto__',
      '{"ok":true,"result":{"__proto__":{"a":1}},"writes":[]}',
      'invalid',
    ],
    ['1e400', '{"ok":true,"result":1e400,"writes":[]}', 'invalid'],
    [
      'an unknown model',
      '{"ok":true,"result":1,"writes":[{"op":"create","model":"Nope","data":{}}]}',
      'invalid',
    ],
    [
      'an unknown field',
      '{"ok":true,"result":1,"writes":[{"op":"create","model":"Note","data":{"zz":1}}]}',
      'invalid',
    ],
    ['an extra key', '{"ok":true,"result":1,"writes":[],"x":1}', 'unavailable'],
    ['not JSON', '{"ok":tru', 'unavailable'],
    [
      'a 20 KB error',
      `{"ok":false,"error":"${'e'.repeat(20_000)}"}`,
      'invalid',
    ],
  ];
  for (const [name, reply, kind] of cases)
    it(`${name}: ${kind}, nothing written, nothing written, the call settles, the app is not wedged`, async () => {
      const { fake, executor } = await runner();
      const a = await app(executor());
      const good = fake.script;
      fake.script = (s) => (s.path === '/v1/check' ? good(s, 0) : { reply });
      const e = await a.go().catch((x) => x);
      expect(e).toBeInstanceOf(Error);
      expect(e.code).toBe(kind);
      if (kind === 'unavailable')
        expect(e.details).toMatchObject({ code: METHOD_RUNNER_UNAVAILABLE });
      expect(String(e.message).length).toBeLessThan(1200);
      expect(await a.rows()).toHaveLength(0);
      expect(a.snapshots()).toBe(0);
      fake.script = good;
      expect((await a.go()).result).toBe(7);
      await a.run({
        type: 'addField',
        model: 'Note',
        field: 'n',
        definition: { type: 'integer' },
      } as Command);
    });
});

describe('429 through a host', () => {
  it('twice then success: the run applies once', async () => {
    const { fake, executor } = await runner();
    const a = await app(executor());
    fake.busyNext(2);
    const before = fake.seen.length;
    expect((await a.go()).result).toBe(7);
    expect(await a.rows()).toHaveLength(1);
    expect(fake.refused).toEqual([429, 429]);
    expect(fake.seen.length - before).toBe(3); // two refused, one run
  });

  it('until the budget ends: busy (a 503), nothing written, breaker untouched', async () => {
    const { fake, executor } = await runner();
    const ex = executor({ totalMs: 500, breaker: { threshold: 1 } });
    const a = await app(ex);
    fake.maxConcurrent = 0;
    await expect(a.go()).rejects.toBeInstanceOf(DatabaseBusyError);
    expect(await a.rows()).toHaveLength(0);
    expect(ex.metrics().breakerState).toBe('closed');
    fake.maxConcurrent = Infinity;
    expect((await a.go()).result).toBe(7);
  });

  // SQLite only: another writer changes the app's file while the run is away.
  it.skipIf(onPglite)(
    'a retry whose data changed re-runs remotely and converges',
    async () => {
      const { fake, executor } = await runner();
      const a = await app(executor());
      let runs = 0;
      const good = fake.script;
      fake.script = (s, n) => {
        if (s.path === '/v1/check') return good(s, n);
        runs++;
        if (runs === 1) {
          const db = new DatabaseSync(join(a.dir, 'app.db'));
          db.exec(
            "INSERT INTO u_notes (id, slug, t) VALUES ('other-writer', 'other-writer', 'x')",
          );
          db.close();
        }
        return { reply: okReply(runs, [NOTE_WRITE]) };
      };
      const out = await a.go();
      expect(runs).toBe(2);
      expect(out.result).toBe(2);
      expect(await a.rows()).toHaveLength(2); // the other writer's, and the method's
      expect(fake.seen.filter((s) => s.path === '/v1/run')).toHaveLength(2);
    },
  );
});

// Eleven apps are eleven app workers (and, on PGlite, eleven databases): CPU
// bound, and on a loaded CI shard they overran the test's own 60 s (#6090). They
// are built together, in a hook with its own budget, so the test times only what
// it proves. One test per describe: the file's afterEach closes what it opens.
describe('fairness across tenants: stalled tenants', () => {
  type Fleet = Awaited<ReturnType<typeof app>>;
  let fake: FakeRunner;
  let slots: MethodSlots;
  let tenants: Fleet[];
  let eleventh: Fleet;

  beforeAll(async () => {
    const r = await runner();
    fake = r.fake;
    slots = new MethodSlots({ total: 2, waitMs: 1500 });
    const ex = r.executor({ slots, callTimeoutMs: 1500, totalMs: 4000 });
    // Defining an app asks the runner to check its method; those checks share
    // one small queue (2 running, 4 waiting), so build four apps at a time.
    const all: Fleet[] = [];
    for (let n = 0; n < 11; n += 4)
      all.push(
        ...(await Promise.all(
          Array.from({ length: Math.min(4, 11 - n) }, () => app(ex)),
        )),
      );
    eleventh = all.pop() as Fleet;
    tenants = all;
  }, 240_000);

  it('10 stalled tenants hold no worker call, and an 11th does records in normal time', async () => {
    const good = fake.script;
    fake.script = (s) => (s.path === '/v1/check' ? good(s, 0) : { hang: true });
    const stalled = tenants.map((t) => t.go().catch((e) => e));
    await eventually(
      'two runs holding slots and eight waiting',
      () => slots.stats.inFlight === 2 && slots.stats.waiting === 8,
    );
    // Two hold slots (in the runner); the rest wait holding nothing.
    expect(slots.stats.inFlight).toBe(2);
    expect(slots.stats.waiting).toBe(8);
    const pending = tenants.map(
      (t) =>
        (t.host as unknown as { app: { pending: Map<unknown, unknown> } }).app
          .pending.size,
    );
    expect(pending.filter((n) => n > 0).length).toBeLessThanOrEqual(2);
    // The 11th: records, a structural change, all while the runner is stuck.
    const t0 = Date.now();
    await eleventh.host.create(eleventh.owner(), 'Note', { t: 'normal' });
    expect(await eleventh.rows()).toHaveLength(1);
    await eleventh.run({
      type: 'addField',
      model: 'Note',
      field: 'n',
      definition: { type: 'integer' },
    } as Command);
    expect(Date.now() - t0).toBeLessThan(2000);
    const results = await Promise.all(stalled);
    expect(results.every((e) => e instanceof Error)).toBe(true);
    for (const t of tenants) expect(await t.rows()).toHaveLength(0);
    expect(slots.stats).toEqual({ inFlight: 0, waiting: 0 });
  }, 60_000);
});

describe('fairness across tenants', () => {
  it('a tenant holds one slot: its second run waits, another tenant goes first', async () => {
    const { fake, executor } = await runner();
    const slots = new MethodSlots({ total: 2, perTenant: 1, waitMs: 5000 });
    const ex = executor({ slots, totalMs: 10_000, callTimeoutMs: 5000 });
    const a = await app(ex);
    const b = await app(ex);
    const order: string[] = [];
    const good = fake.script;
    fake.script = async (s, n) => {
      if (s.path === '/v1/check') return good(s, n);
      order.push(String(s.json?.tag ?? 'run'));
      await new Promise((r) => setTimeout(r, 150));
      return good(s, n);
    };
    const t0 = Date.now();
    const runs = [a.go(), a.go(), a.go(), b.go()];
    const done: Record<string, number> = {};
    const stamp = (k: string, p: Promise<unknown>) =>
      p.then(() => {
        done[k] = Date.now() - t0;
      });
    await Promise.all([
      stamp('a1', runs[0]),
      stamp('a2', runs[1]),
      stamp('a3', runs[2]),
      stamp('b', runs[3]),
    ]);
    // A's three runs are serial (one slot); B is not queued behind all three.
    expect(done.b).toBeLessThan(done.a3);
    expect(done.a3).toBeGreaterThanOrEqual(400);
  }, 30_000);

  it('a flooding tenant is refused past its queue, and never delays another beyond one slot', async () => {
    const { fake, executor } = await runner();
    const slots = new MethodSlots({
      total: 2,
      perTenant: 1,
      queuePerTenant: 2,
      waitMs: 5000,
    });
    const ex = executor({ slots, totalMs: 10_000, callTimeoutMs: 5000 });
    const flood = await app(ex);
    const quiet = await app(ex);
    const good = fake.script;
    fake.script = async (s, n) => {
      if (s.path !== '/v1/check') await new Promise((r) => setTimeout(r, 200));
      return good(s, n);
    };
    const floods = Array.from({ length: 6 }, () =>
      flood.go().then(
        () => 'ok',
        (e) => (e instanceof DatabaseBusyError ? 'busy' : 'other'),
      ),
    );
    const t0 = Date.now();
    await quiet.go();
    expect(Date.now() - t0).toBeLessThan(1000);
    const r = await Promise.all(floods);
    expect(r.filter((x) => x === 'busy').length).toBeGreaterThanOrEqual(3);
    expect(r).not.toContain('other');
  }, 30_000);
});

describe('a call queued behind a slow operation', () => {
  it('gives its slot back at its budget and fails unavailable, having run nothing', async () => {
    const { fake, executor } = await runner();
    const a = await app(executor());
    const def = structuredClone(a.host.def);
    const { tenantId, version } = a.host;
    const owner = a.owner();
    await a.host.close();
    hosts.splice(hosts.indexOf(a.host), 1);
    const slots = new MethodSlots({ total: 2, perTenant: 1 });
    let runs = 0;
    // Establish the blocker independently of the queued call's short budget.
    let methodBudget = 30_000;
    let signalStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      signalStarted = resolve;
    });
    // Takes 1.5 s whatever it is told: the slow operation the next call waits behind.
    const stub: MethodExecutor = {
      kind: 'remote',
      slots,
      get totalMs() {
        return methodBudget;
      },
      check: async (codes) => codes.map(() => null),
      run: async () => {
        runs++;
        signalStarted();
        await new Promise((r) => setTimeout(r, 1500));
        return okReply(1);
      },
    };
    const { AppWorker } = await import('./worker-handle.ts');
    const dir = mkdtempSync(join(tmpdir(), 'remote-method-queued-'));
    dirs.push(dir);
    const worker = new AppWorker(new URL('./app-worker.ts', import.meta.url), {
      dataDir: dir,
      tenantId,
      def,
      version,
      methodExecutor: stub,
    });
    await worker.ready;
    const first = await slots.reserve('one');
    // Exercise a setup delay longer than the queued call's method budget.
    await new Promise((resolve) => setTimeout(resolve, 400));
    const slow = worker
      .callLeased(first, 'runMethod', owner, 'Note', 'go', null, {})
      .catch((e: unknown) => e);
    const blockerStarted = await Promise.race([
      started.then(() => true),
      slow.then(() => false),
    ]);
    expect(
      blockerStarted,
      'the blocker must enter the executor before queuing',
    ).toBe(true);
    methodBudget = 300;
    const second = await slots.reserve('two');
    const t0 = Date.now();
    const queued = await worker
      .callLeased(second, 'runMethod', owner, 'Note', 'go', null, {})
      .catch((e: unknown) => e);
    expect(Date.now() - t0).toBeLessThan(1300); // not after the slow one ended
    expect(queued).toMatchObject(unavailable);
    expect(runs).toBe(1); // it never reached the executor
    second.release(); // the host does this when the call settles
    expect(slots.stats.inFlight).toBe(1);
    // The call that had begun is untouched by the cancel: it gets its own reply.
    expect(await slow).toMatchObject({ result: 1 });
    first.release();
    expect(slots.stats.inFlight).toBe(0);
    fake.kill();
    await worker.terminate();
  }, 60_000);
});

describe('drain', () => {
  it('a host in the middle of a run finishes it, and a new one is refused', async () => {
    const { fake, executor } = await runner();
    const ex = executor();
    const a = await app(ex);
    const good = fake.script;
    fake.script = async (s, n) => {
      if (s.path !== '/v1/check') await new Promise((r) => setTimeout(r, 150));
      return good(s, n);
    };
    const inflight = a.go();
    while (!fake.seen.some((x) => x.path === '/v1/run'))
      await new Promise((r) => setTimeout(r, 10));
    expect(await ex.drain(3000)).toBe(0);
    expect((await inflight).result).toBe(7);
    await expect(a.go()).rejects.toMatchObject(unavailable);
  });
});
