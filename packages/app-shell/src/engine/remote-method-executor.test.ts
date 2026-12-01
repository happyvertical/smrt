// The remote method executor against a fake runner that verifies requests with
// the real wire code (S3, refs #5597). Nothing here loads the sandbox.
import { afterEach, describe, expect, it } from 'vitest';
import {
  type Action,
  AUDIENCE,
  eventually,
  FakeRunner,
  okReply,
  signingKey,
} from '../../test-support/runner/fake-runner.ts';
import { MAX_REPLY_BYTES } from '../runner/wire.ts';
import { DatabaseBusyError } from './errors.ts';
import {
  METHOD_RUNNER_UNAVAILABLE,
  MethodRunnerBusyError,
} from './method-executor.ts';
import { parseMethodReply } from './method-writes.ts';
import {
  RemoteMethodExecutor,
  type RemoteMethodExecutorOptions,
} from './remote-method-executor.ts';

const hasControl = (t: string) => [...t].some((c) => c.charCodeAt(0) < 32);
const toClean: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const f of toClean.splice(0)) await f();
});

const INPUT = JSON.stringify({ record: null, params: {}, data: {} });
const CALL = { code: 'return 1;', inputJson: INPUT };

async function setup(
  o: Partial<RemoteMethodExecutorOptions> & { keys?: number } = {},
) {
  const a = signingKey('a');
  const b = signingKey('b');
  const runner = new FakeRunner(
    new Map([
      [a.id, a.publicKey],
      [b.id, b.publicKey],
    ]),
  );
  const url = await runner.start();
  toClean.push(() => runner.stop());
  const executor = new RemoteMethodExecutor({
    url,
    audience: AUDIENCE,
    keys: new Map([
      [a.id, a.privateKey],
      [b.id, b.privateKey],
    ]),
    retryDelayMs: () => 5,
    ...o,
  });
  return { runner, executor, a, b };
}

const unavailable = {
  code: 'unavailable',
  details: { code: METHOD_RUNNER_UNAVAILABLE },
};

describe('a call that works', () => {
  it('signs the request, runs it and returns the reply text', async () => {
    const { runner, executor } = await setup();
    runner.script = () => ({ reply: okReply({ n: 5 }) });
    const text = await executor.run(CALL);
    expect(parseMethodReply(text).result).toEqual({ n: 5 });
    const [seen] = runner.seen;
    expect(seen.path).toBe('/v1/run');
    expect(seen.json?.code).toBe('return 1;');
    expect(seen.json).toHaveProperty('record');
    expect(executor.metrics()).toMatchObject({
      calls: 1,
      answered: 1,
      unavailable: 0,
      inFlight: 0,
    });
  });

  it('every call has a fresh request id', async () => {
    const { runner, executor } = await setup();
    await executor.run(CALL);
    await executor.run(CALL);
    expect(new Set(runner.seen.map((s) => s.id)).size).toBe(2);
  });

  it('checks a batch of codes and returns one problem or null each', async () => {
    const { runner, executor } = await setup();
    runner.script = (s) => ({
      reply: JSON.stringify({
        ok: true,
        problems: ((s.json?.codes ?? []) as string[]).map((c) =>
          c.includes('bad') ? 'SyntaxError: nope' : null,
        ),
      }),
    });
    expect(await executor.check(['return 1', 'bad ((', 'return 2'])).toEqual([
      null,
      'SyntaxError: nope',
      null,
    ]);
    expect(runner.seen[0].path).toBe('/v1/check');
  });

  it('refuses a check bigger than the import cap, and a malformed answer', async () => {
    const { runner, executor } = await setup();
    await expect(
      executor.check(Array.from({ length: 201 }, () => 'x')),
    ).rejects.toMatchObject({ code: 'refused' });
    await expect(executor.check(['x'.repeat(200_001)])).rejects.toMatchObject({
      code: 'refused',
    });
    expect(runner.seen).toHaveLength(0);
    for (const reply of [
      'not json',
      '{"ok":true,"problems":[]}', // wrong length
      '{"ok":true,"problems":[1]}',
      '{"ok":true,"problems":[null],"extra":1}',
      '{"ok":false,"error":"x"}',
      '[]',
    ]) {
      runner.script = () => ({ reply });
      await expect(executor.check(['x'])).rejects.toMatchObject(unavailable);
    }
  });

  it('cleans the text of a problem it is told', async () => {
    const { runner, executor } = await setup();
    runner.script = () => ({
      reply: JSON.stringify({
        ok: true,
        problems: [`bad\u0000\n${'z'.repeat(2000)}`],
      }),
    });
    const [p] = await executor.check(['x']);
    expect(p?.length).toBeLessThanOrEqual(503);
    expect(hasControl(p ?? '')).toBe(false);
  });
});

describe('keys', () => {
  it('signs with the chosen key; the runner accepts either of its two', async () => {
    const { runner, executor, a, b } = await setup({ keyId: 'b' });
    await executor.run(CALL);
    expect(runner.seen[0].keyId).toBe('b');
    // Rotation: the next process is configured with the other key.
    const next = new RemoteMethodExecutor({
      url: runner.url,
      audience: AUDIENCE,
      keys: new Map([
        [a.id, a.privateKey],
        [b.id, b.privateKey],
      ]),
      keyId: 'a',
    });
    await next.run(CALL);
    expect(runner.seen[1].keyId).toBe('a');
  });

  it('a key the runner does not hold, or the wrong audience, is unavailable at once, nothing ran', async () => {
    const stranger = signingKey('a');
    const { runner } = await setup();
    const url = runner.url;
    for (const [keys, audience] of [
      [new Map([['a', stranger.privateKey]]), AUDIENCE],
      [new Map([['zz', stranger.privateKey]]), AUDIENCE],
    ] as const) {
      const ex = new RemoteMethodExecutor({ url, audience, keys });
      await expect(ex.run(CALL)).rejects.toMatchObject(unavailable);
    }
    const good = signingKey('a');
    const r2 = new FakeRunner(new Map([['a', good.publicKey]]));
    toClean.push(() => r2.stop());
    const ex = new RemoteMethodExecutor({
      url: await r2.start(),
      audience: 'someone-else',
      keys: new Map([['a', good.privateKey]]),
    });
    await expect(ex.run(CALL)).rejects.toMatchObject(unavailable);
    expect(r2.seen).toHaveLength(0);
    expect(r2.refused).toEqual([401]);
  });

  it('an expired signature, or a runner whose clock is far off, is refused', async () => {
    const { runner, executor } = await setup();
    await executor.run(CALL); // in step: fine
    runner.clockSkewMs = 60_000; // the runner is a minute ahead: every request has expired
    await expect(executor.run(CALL)).rejects.toMatchObject(unavailable);
    runner.clockSkewMs = -60_000; // behind: a request lives longer than a runner allows
    await expect(executor.run(CALL)).rejects.toMatchObject(unavailable);
    runner.clockSkewMs = 1500; // inside the 2 s tolerance
    await executor.run(CALL);
    expect(runner.refused).toEqual([401, 401]);
  });

  it('a retired key stops working at once', async () => {
    const { runner, executor } = await setup({ keyId: 'a' });
    await executor.run(CALL);
    runner.keys.delete('a');
    await expect(executor.run(CALL)).rejects.toMatchObject(unavailable);
  });

  it('refuses a missing or unusable key at construction', () => {
    const k = signingKey();
    expect(
      () =>
        new RemoteMethodExecutor({
          url: 'http://127.0.0.1:1',
          audience: AUDIENCE,
          keys: new Map(),
        }),
    ).toThrow(/no signing key/);
    expect(
      () =>
        new RemoteMethodExecutor({
          url: 'http://127.0.0.1:1',
          audience: AUDIENCE,
          keys: new Map([['a', k.publicKey]]),
        }),
    ).toThrow();
    expect(
      () =>
        new RemoteMethodExecutor({
          url: 'http://127.0.0.1:1',
          audience: 'bad name with spaces',
          keys: new Map([['a', k.privateKey]]),
        }),
    ).toThrow();
    for (const url of [
      'not a url',
      'ftp://x',
      'http://u:p@x',
      'http://x/path',
      'http://x/?q=1',
    ])
      expect(
        () =>
          new RemoteMethodExecutor({
            url,
            audience: AUDIENCE,
            keys: new Map([['a', k.privateKey]]),
          }),
      ).toThrow(/URL/);
  });
});

describe('every way a reply can be wrong is unavailable', () => {
  const bad: [string, Action][] = [
    ...[400, 401, 404, 413, 426, 500, 502, 503, 504].map(
      (status): [string, Action] => [`status ${status}`, { status }],
    ),
    ['a 3xx', { status: 302, headers: { location: 'http://x/' } }],
    ['a 204', { status: 204 }],
    [
      'wrong request id',
      { reply: okReply(), headers: { 'x-runner-id': '0'.repeat(32) } },
    ],
    [
      'wrong digest',
      { reply: okReply(), headers: { 'x-runner-digest': '0'.repeat(64) } },
    ],
    ['no echo of the id', { reply: okReply(), headers: { 'x-runner-id': '' } }],
    [
      'wrong protocol',
      { reply: okReply(), headers: { 'x-runner-protocol': '2' } },
    ],
    [
      'wrong content type',
      { reply: okReply(), headers: { 'content-type': 'text/html' } },
    ],
    [
      'content type with a charset',
      {
        reply: okReply(),
        headers: { 'content-type': 'application/json; charset=utf-8' },
      },
    ],
    [
      'compressed',
      { reply: okReply(), headers: { 'content-encoding': 'gzip' } },
    ],
    ['an empty body', { reply: '' }],
    ['reset', { destroy: true }],
    ['truncated', { truncate: '{"ok":true,"res' }],
    ['3 MiB', { reply: ' '.repeat(3 * 1024 * 1024) }],
  ];
  for (const [name, action] of bad)
    it(name, async () => {
      const { runner, executor } = await setup({ totalMs: 1000 });
      runner.script = () => action;
      await expect(executor.run(CALL)).rejects.toMatchObject(unavailable);
      expect(executor.metrics().answered).toBe(0);
    });

  it('a reply that is not UTF-8 is refused', async () => {
    const { runner, executor } = await setup();
    runner.script = () => ({
      reply: Buffer.from([0x7b, 0xc3, 0x28, 0x7d]), // { <bad sequence> }
    });
    await expect(executor.run(CALL)).rejects.toMatchObject(unavailable);
  });

  it('a slow drip is cut at the call deadline', async () => {
    const { runner, executor } = await setup({ callTimeoutMs: 150 });
    runner.script = () => ({ drip: 20 });
    const t0 = Date.now();
    await expect(executor.run(CALL)).rejects.toMatchObject(unavailable);
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it('a runner that never answers is cut at the call deadline', async () => {
    const { runner, executor } = await setup({ callTimeoutMs: 100 });
    runner.script = () => ({ hang: true });
    await expect(executor.run(CALL)).rejects.toMatchObject(unavailable);
  });

  it('an endless stream is cut at 2 MiB, long before 10 GB', async () => {
    const { runner, executor } = await setup({ callTimeoutMs: 5000 });
    runner.script = () => ({ endless: true });
    await expect(executor.run(CALL)).rejects.toMatchObject(unavailable);
    // The reader stops reading; the sender is bounded by socket buffers.
    await new Promise((r) => setTimeout(r, 100));
    expect(runner.bytesSent).toBeLessThan(MAX_REPLY_BYTES + 64 * 1024 * 1024);
    expect(runner.bytesSent).toBeLessThan(10 * 1024 * 1024 * 1024);
  });

  it('nothing listening: unavailable', async () => {
    const k = signingKey('a');
    const ex = new RemoteMethodExecutor({
      url: 'http://127.0.0.1:1',
      audience: AUDIENCE,
      keys: new Map([['a', k.privateKey]]),
    });
    await expect(ex.run(CALL)).rejects.toMatchObject(unavailable);
  });

  it('the runner killed mid-call is unavailable, and the next call works', async () => {
    const { runner, executor } = await setup();
    runner.script = () => ({ hang: true });
    const call = executor.run(CALL);
    await eventually('the request', () => runner.seen.length > 0);
    runner.kill();
    await expect(call).rejects.toMatchObject(unavailable);
    runner.script = () => ({ reply: okReply(3) });
    expect(parseMethodReply(await executor.run(CALL)).result).toBe(3);
  });

  it("a method answered ok:false is the method's failure, not an outage", async () => {
    const { runner, executor } = await setup();
    runner.script = () => ({
      reply: JSON.stringify({ ok: false, error: 'boom' }),
    });
    const text = await executor.run(CALL);
    expect(() => parseMethodReply(text)).toThrow('boom');
    expect(executor.metrics().answered).toBe(1);
  });

  it('a child that failed (502, 504) does not open the circuit', async () => {
    const { runner, executor } = await setup({ breaker: { threshold: 2 } });
    runner.script = () => ({ status: 504 });
    for (let i = 0; i < 4; i++)
      await expect(executor.run(CALL)).rejects.toMatchObject(unavailable);
    expect(executor.metrics().breakerState).toBe('closed');
    runner.script = () => ({ status: 500 });
    for (let i = 0; i < 2; i++)
      await expect(executor.run(CALL)).rejects.toMatchObject(unavailable);
    expect(executor.metrics().breakerState).toBe('open');
  });
});

describe('429: the one status that is retried', () => {
  it('twice, then a reply, inside the budget', async () => {
    const { runner, executor } = await setup();
    runner.busyFirst = 2;
    expect(parseMethodReply(await executor.run(CALL)).result).toBe(1);
    expect(runner.refused).toEqual([429, 429]);
    expect(executor.metrics()).toMatchObject({ retries: 2, answered: 1 });
  });

  it('until the budget ends is busy (503), and the breaker is untouched', async () => {
    const { runner, executor } = await setup({
      totalMs: 400,
      breaker: { threshold: 1 },
    });
    runner.busyFirst = 1e9;
    const t0 = Date.now();
    const e = await executor.run(CALL).catch((x) => x);
    expect(e).toBeInstanceOf(MethodRunnerBusyError);
    expect(e).toBeInstanceOf(DatabaseBusyError);
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(executor.metrics()).toMatchObject({
      busy: 1,
      breakerState: 'closed',
      breakerOpened: 0,
    });
  });

  it('paces retries with a capped backoff: a runner that stays full is asked about 8 times, not dozens', async () => {
    const { retryDelay } = await import('./remote-method-executor.ts');
    const lo = (n: number) => retryDelay(n, (a) => a);
    const hi = (n: number) => retryDelay(n, (_a, b) => b - 1);
    expect([0, 1, 2, 3, 4, 20].map(lo)).toEqual([50, 100, 200, 400, 400, 400]);
    expect([0, 1, 2, 3, 4, 20].map(hi)).toEqual([100, 200, 400, 800, 800, 800]);
    // End to end with the real pacing: a full runner over a 2 s budget.
    const { runner, executor } = await setup({
      totalMs: 2000,
      retryDelayMs: undefined,
    });
    runner.busyFirst = 1e9;
    await expect(executor.run(CALL)).rejects.toBeInstanceOf(
      MethodRunnerBusyError,
    );
    const asked = runner.refused.length;
    expect(asked).toBeGreaterThanOrEqual(3);
    expect(asked).toBeLessThanOrEqual(8);
    expect(executor.metrics().retries).toBe(asked);
  });

  it('a 429 with an endless body is closed on its headers, not read', async () => {
    // `bytesSent` counts what the SERVER wrote into socket buffers (the kernel
    // takes several MiB per connection before it blocks), so it says nothing
    // about what the client read. The honest checks: each connection is closed
    // by the client while the server is still writing (the server sees the
    // close, and is never allowed to finish the endless body), none holds more
    // than socket buffers, and once the call has ended nothing more flows.
    const { runner, executor } = await setup({
      totalMs: 300,
      retryDelayMs: () => 50,
    });
    runner.script = () => ({ status: 429, endlessBody: true });
    await expect(executor.run(CALL)).rejects.toBeInstanceOf(
      MethodRunnerBusyError,
    );
    await eventually(
      'the responses to close',
      () => runner.perResponse.length > 0,
    );
    await new Promise((r) => setTimeout(r, 200));
    expect(runner.perResponse.length).toBeGreaterThan(0);
    expect(Math.max(...runner.perResponse)).toBeLessThan(16 * 1024 * 1024);
    const sent = runner.bytesSent;
    await new Promise((r) => setTimeout(r, 200));
    expect(runner.bytesSent).toBe(sent);
  });

  it('no other status is retried', async () => {
    const { runner, executor } = await setup();
    runner.script = () => ({ status: 503 });
    await expect(executor.run(CALL)).rejects.toMatchObject(unavailable);
    expect(runner.seen).toHaveLength(1);
  });

  it('a cancelled call stops retrying at once', async () => {
    const { runner, executor } = await setup({ retryDelayMs: () => 50 });
    runner.busyFirst = 1e9;
    const ac = new AbortController();
    const call = executor.run(CALL, ac.signal);
    setTimeout(() => ac.abort(), 80);
    await expect(call).rejects.toBeInstanceOf(MethodRunnerBusyError);
    const n = runner.seen.length;
    await new Promise((r) => setTimeout(r, 150));
    expect(runner.seen.length).toBe(n);
  });

  it('two engine processes on a runner of 2 slots both progress', async () => {
    const { runner, executor, a, b } = await setup({ totalMs: 3000 });
    runner.maxConcurrent = 2;
    runner.script = async () => {
      await new Promise((r) => setTimeout(r, 60));
      return { reply: okReply() };
    };
    const other = new RemoteMethodExecutor({
      url: runner.url,
      audience: AUDIENCE,
      keys: new Map([
        [a.id, a.privateKey],
        [b.id, b.privateKey],
      ]),
      totalMs: 3000,
      retryDelayMs: () => 5,
    });
    const results = await Promise.all([
      ...Array.from({ length: 4 }, () => executor.run(CALL)),
      ...Array.from({ length: 4 }, () => other.run(CALL)),
    ]);
    expect(results).toHaveLength(8);
    expect(runner.refused).toContain(429);
    expect(executor.metrics().breakerState).toBe('closed');
  });
});

describe('deadlines and the breaker', () => {
  it('the total budget bounds a call across its attempts', async () => {
    const { runner, executor } = await setup({
      callTimeoutMs: 100,
      totalMs: 350,
    });
    runner.script = () => ({ hang: true });
    const t0 = Date.now();
    await expect(executor.run(CALL)).rejects.toMatchObject(unavailable);
    expect(Date.now() - t0).toBeLessThan(900);
  });

  it('opens after 5 failures in a row, refuses at once, closes after a good probe', async () => {
    let t = 1_000_000;
    const states: string[] = [];
    const { runner, executor } = await setup({
      now: () => t,
      onBreaker: (s) => states.push(s),
    });
    runner.script = () => ({ status: 500 });
    for (let i = 0; i < 5; i++)
      await expect(executor.run(CALL)).rejects.toMatchObject(unavailable);
    expect(executor.metrics().breakerState).toBe('open');
    const n = runner.seen.length;
    expect(() => executor.preflight()).toThrow(/not answering/);
    await expect(executor.run(CALL)).rejects.toMatchObject(unavailable);
    expect(runner.seen.length).toBe(n); // refused without a request
    expect(executor.metrics().shortCircuited).toBeGreaterThan(0);
    // After 5 s one probe goes through; a good answer closes it.
    t += 5001;
    runner.script = () => ({ reply: okReply() });
    await executor.run(CALL);
    expect(executor.metrics().breakerState).toBe('closed');
    expect(states).toEqual(['open', 'half-open', 'closed']);
    expect(() => executor.preflight()).not.toThrow();
  });

  it('a failed probe opens it again', async () => {
    let t = 1_000_000;
    const { runner, executor } = await setup({
      now: () => t,
      breaker: { threshold: 1 },
    });
    runner.script = () => ({ status: 500 });
    await expect(executor.run(CALL)).rejects.toMatchObject(unavailable);
    t += 5001;
    await expect(executor.run(CALL)).rejects.toMatchObject(unavailable);
    expect(executor.metrics().breakerState).toBe('open');
    expect(executor.metrics().breakerOpened).toBe(2);
  });
});

describe('drain', () => {
  it('waits for calls in flight, refuses new ones, cancels what is left', async () => {
    const { runner, executor } = await setup({
      callTimeoutMs: 3000,
      totalMs: 3000,
    });
    runner.script = () => ({ hang: true });
    const stuck = executor.run(CALL);
    await eventually('the request', () => runner.seen.length > 0);
    const cut = await executor.drain(100);
    expect(cut).toBe(1);
    await expect(stuck).rejects.toMatchObject(unavailable);
    await expect(executor.run(CALL)).rejects.toMatchObject(unavailable);
    expect(() => executor.preflight()).toThrow();
    expect(executor.metrics().inFlight).toBe(0);
  });

  it('lets a quick call finish', async () => {
    const { runner, executor } = await setup();
    runner.script = async () => {
      await new Promise((r) => setTimeout(r, 80));
      return { reply: okReply(9) };
    };
    const call = executor.run(CALL);
    await eventually('the request', () => runner.seen.length > 0);
    expect(await executor.drain(2000)).toBe(0);
    expect(parseMethodReply(await call).result).toBe(9);
  });
});

describe('a hostile reply is refused by parseMethodReply, whatever the transport said', () => {
  const nest = (n: number) => `${'['.repeat(n)}${']'.repeat(n)}`;
  const replies: [string, string][] = [
    ['2,500 deep', `{"ok":true,"result":${nest(2500)},"writes":[]}`],
    ['200,000 deep', `{"ok":true,"result":${nest(200_000)},"writes":[]}`],
    [
      'a million values',
      `{"ok":true,"result":[${'1,'.repeat(1_000_000)}1],"writes":[]}`.slice(
        0,
        2 * 1024 * 1024,
      ),
    ],
    [
      '__proto__ in the result',
      '{"ok":true,"result":{"__proto__":{"x":1}},"writes":[]}',
    ],
    [
      '__proto__ in a write',
      '{"ok":true,"result":1,"writes":[{"op":"create","model":"A","data":{"__proto__":1}}]}',
    ],
    ['1e400', '{"ok":true,"result":1e400,"writes":[]}'],
    ['a duplicate key', '{"ok":true,"ok":false,"result":1,"writes":[]}'],
    ['an extra key', '{"ok":true,"result":1,"writes":[],"admin":true}'],
    ['a missing key', '{"ok":true,"result":1}'],
    ['writes not a list', '{"ok":true,"result":1,"writes":{}}'],
    ['not JSON', '{"ok":true,"result":'],
    ['an array', '[]'],
    ['null', 'null'],
    ['a string', '"ok"'],
  ];
  for (const [name, reply] of replies)
    it(name, async () => {
      const { runner, executor } = await setup();
      runner.script = () => ({ reply });
      const text = await executor.run(CALL);
      expect(() => parseMethodReply(text, { forbidProto: true })).toThrow();
    });

  it('a 20 KB error is cut and cleaned', async () => {
    const { runner, executor } = await setup();
    runner.script = () => ({
      reply: JSON.stringify({
        ok: false,
        error: `\u0007${'e'.repeat(20_000)}`,
      }),
    });
    const text = await executor.run(CALL);
    let message = '';
    try {
      parseMethodReply(text);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message.length).toBeLessThanOrEqual(503);
    expect(hasControl(message ?? '')).toBe(false);
  });
});
