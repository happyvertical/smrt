// The remote executor against the REAL method runner's supervisor and child
// (S3 with S4, refs #5597), in its development mode: real signature checks,
// framing, children, deadlines and the QuickJS sandbox in the child. Not the
// isolation (uids, capabilities): that is the runner's own privileged lane.
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { until } from '../../test-support/runner/client.ts';
import { signingKey } from '../../test-support/runner/fake-runner.ts';
import { bundleMethodRunner } from '../../tools/bundle-method-runner.ts';
import { developmentRunner } from '../runner/development.ts';
import type { Supervisor } from '../runner/supervisor.ts';
import { hostOwner } from '../test/engine-principal.ts';
import {
  AppHost,
  type Command,
  METHOD_RUNNER_UNAVAILABLE,
  MemoryVersionStore,
  parseMethodReply,
  RemoteMethodExecutor,
} from './index.ts';

const key = signingKey('k');
const AUD = 'dev.runner';
let dir = '';
let bundle = '';
let supervisor: Supervisor;
let port = 0;
const dirs: string[] = [];
const hosts: AppHost[] = [];

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'real-runner-'));
  await bundleMethodRunner(join(dir, 'bundle'));
  bundle = realpathSync(join(dir, 'bundle'));
  supervisor = developmentRunner({
    dir: bundle,
    audience: AUD,
    keys: new Map([['k', key.publicKey]]),
    onStop: () => {},
    log: () => {},
  });
  ({ port } = await supervisor.start(0, '127.0.0.1'));
  await until('children ready', () =>
    supervisor.slots.every((s) => s.state === 'idle'),
  );
}, 120_000);

afterAll(async () => {
  for (const h of hosts) await h.close();
  await supervisor?.drain();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  rmSync(dir, { recursive: true, force: true });
});

const executor = (o: ConstructorParameters<typeof RemoteMethodExecutor>[0]) =>
  new RemoteMethodExecutor(o);
const base = () => ({
  url: `http://127.0.0.1:${port}`,
  audience: AUD,
  keys: new Map([['k', key.privateKey]]),
});
const input = (record: unknown = null) =>
  JSON.stringify({ record, params: {}, data: { Note: [] } });

describe('the real runner through the remote executor', () => {
  it('runs code in a child and returns a reply parseMethodReply reads', async () => {
    const ex = executor(base());
    const text = await ex.run({
      code: "return { n: data.Note.length + 1, w: app.create('Note', { t: 'x' }) };",
      inputJson: input(),
    });
    const out = parseMethodReply(text, { forbidProto: true });
    expect(out.result).toMatchObject({ n: 1 });
    expect(out.writes).toHaveLength(1);
  });

  it("checks a batch, and a method that fails is the method's failure, not an outage", async () => {
    const ex = executor(base());
    const problems = await ex.check(['return 1;', 'this is (not code']);
    expect(problems[0]).toBeNull();
    expect(problems[1]).toEqual(expect.any(String));
    const text = await ex.run({
      code: "throw new Error('boom');",
      inputJson: input(),
    });
    expect(() => parseMethodReply(text)).toThrow(/boom/);
    expect(ex.metrics()).toMatchObject({
      unavailable: 0,
      breakerState: 'closed',
    });
  });

  it('an endless loop is stopped by the sandbox deadline, not by ours', async () => {
    const ex = executor({ ...base(), callTimeoutMs: 3000, totalMs: 6000 });
    const t0 = Date.now();
    const text = await ex.run({ code: 'while (true) {}', inputJson: input() });
    expect(() => parseMethodReply(text)).toThrow();
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it('more calls than the runner has slots all progress, through 429', async () => {
    const ex = executor({ ...base(), totalMs: 8000, callTimeoutMs: 4000 });
    const texts = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        ex.run({ code: `return ${i};`, inputJson: input() }),
      ),
    );
    expect(texts.map((t) => parseMethodReply(t).result).sort()).toEqual([
      0, 1, 2, 3, 4, 5,
    ]);
    expect(ex.metrics().breakerState).toBe('closed');
  }, 30_000);

  it('a key the runner does not hold, a retired key and the wrong audience are refused', async () => {
    const other = signingKey('k');
    for (const o of [
      { ...base(), keys: new Map([['k', other.privateKey]]) },
      { ...base(), keys: new Map([['gone', key.privateKey]]) },
      { ...base(), audience: 'someone.else' },
    ])
      await expect(
        executor(o).run({ code: 'return 1;', inputJson: input() }),
      ).rejects.toMatchObject({ details: { code: METHOD_RUNNER_UNAVAILABLE } });
  });
});

describe('a host on the real runner', () => {
  async function app() {
    const d = mkdtempSync(join(tmpdir(), 'real-runner-app-'));
    dirs.push(d);
    const host = await AppHost.open(d, {
      store: new MemoryVersionStore(),
      methods: executor({ ...base(), totalMs: 8000, callTimeoutMs: 4000 }),
    });
    hosts.push(host);
    const run = (cmd: Command) =>
      host.execute(hostOwner(host), cmd, { author: 't', approved: true });
    await run({
      type: 'defineModel',
      name: 'Note',
      fields: { t: { type: 'text' } },
    });
    return { host, run, owner: () => hostOwner(host) };
  }

  it('adds a method (checked by the runner), runs it and applies its writes', async () => {
    const a = await app();
    await a.run({
      type: 'addMethod',
      model: 'Note',
      name: 'go',
      method: {
        description: 'x',
        code: "app.create('Note', { t: 'from a child' }); return data.Note.length;",
      },
    } as Command);
    const out = await a.host.runMethod(a.owner(), 'Note', 'go');
    expect(out.result).toBe(0);
    const rows = await a.host.list(a.owner(), 'Note');
    expect(rows).toHaveLength(1);
    // A method that does not parse is refused at add time by the runner's check.
    await expect(
      a.run({
        type: 'addMethod',
        model: 'Note',
        name: 'bad',
        method: { description: 'x', code: 'this is (not code' },
      } as Command),
    ).rejects.toThrow();
  }, 60_000);

  it("a result that breaks the value bounds is the method's error, not an outage", async () => {
    const a = await app();
    const cases: [string, string][] = [
      ['proto', 'return JSON.parse(\'{"__proto__": {"x": 1}, "y": 2}\');'],
      [
        'deep',
        'Object.keys = () => []; let o = {}; for (let i = 0; i < 3000; i++) o = { o }; return o;',
      ],
    ];
    for (const [name, code] of cases) {
      await a.run({
        type: 'addMethod',
        model: 'Note',
        name,
        method: { description: 'x', code },
      } as Command);
      const e = await a.host.runMethod(a.owner(), 'Note', name).catch((x) => x);
      expect(e, name).toBeInstanceOf(Error);
      expect(e.code, name).toBe('invalid');
    }
    // The runner answered both times: nothing to alert on.
    expect(await a.host.list(a.owner(), 'Note')).toHaveLength(0);
  }, 60_000);

  it('a runner that stops mid-call: the call ends, nothing is written, a change is not wedged', async () => {
    const second = developmentRunner({
      dir: bundle,
      audience: AUD,
      keys: new Map([['k', key.publicKey]]),
      onStop: () => {},
      log: () => {},
    });
    const { port: p2 } = await second.start(0, '127.0.0.1');
    const d = mkdtempSync(join(tmpdir(), 'real-runner-app2-'));
    dirs.push(d);
    const h = await AppHost.open(d, {
      store: new MemoryVersionStore(),
      methods: executor({
        ...base(),
        url: `http://127.0.0.1:${p2}`,
        callTimeoutMs: 4000,
        totalMs: 6000,
      }),
    });
    hosts.push(h);
    const run = (cmd: Command) =>
      h.execute(hostOwner(h), cmd, { author: 't', approved: true });
    await run({
      type: 'defineModel',
      name: 'Note',
      fields: { t: { type: 'text' } },
    });
    await run({
      type: 'addMethod',
      model: 'Note',
      name: 'spin',
      method: {
        description: 'x',
        code: "app.create('Note', { t: 'never' }); while (true) {}",
      },
    } as Command);
    const call = h
      .runMethod(hostOwner(h), 'Note', 'spin')
      .catch((x: unknown) => x);
    await new Promise((r) => setTimeout(r, 100));
    await second.drain();
    expect(await call).toBeInstanceOf(Error);
    expect(await h.list(hostOwner(h), 'Note')).toHaveLength(0);
    await run({
      type: 'addField',
      model: 'Note',
      field: 'n',
      definition: { type: 'integer' },
    } as Command);
    // The runner is gone now: the next call is unavailable, not a hang.
    await expect(
      h.runMethod(hostOwner(h), 'Note', 'spin'),
    ).rejects.toMatchObject({
      details: { code: METHOD_RUNNER_UNAVAILABLE },
    });
  }, 60_000);
});
