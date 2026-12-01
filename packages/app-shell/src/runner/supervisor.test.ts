import { type ChildProcess, spawn } from 'node:child_process';
import { connect } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AUDIENCE,
  Client,
  keyPair,
  send,
  until,
} from '../../test-support/runner/client.ts';
import { type DevelopmentOptions, developmentRunner } from './development.ts';
import { DevelopmentLauncher } from './development-launcher.ts';
import { Slot } from './slot.ts';
import type { Supervisor } from './supervisor.ts';
import { UidRange, UidsExhausted } from './uids.ts';
import { CHECK_PATH, MAX_REQUEST_BYTES, RUN_PATH } from './wire.ts';

const script = fileURLToPath(
  new URL('../../test-support/runner/hostile-child.mjs', import.meta.url),
);
const key = keyPair();
const open: Supervisor[] = [];

async function runner(o: Partial<DevelopmentOptions> = {}) {
  const events: [string, Record<string, string | number> | undefined][] = [];
  const stops: [number, string][] = [];
  const supervisor = developmentRunner({
    dir: '/nowhere',
    script,
    flags: [],
    audience: AUDIENCE,
    keys: new Map([[key.id, key.publicKey]]),
    log: (event, fields) => events.push([event, fields]),
    onStop: (code, reason) => stops.push([code, reason]),
    ...o,
  });
  open.push(supervisor);
  const { port } = await supervisor.start(0, '127.0.0.1');
  return { supervisor, port, client: new Client(port, key), events, stops };
}
const ready = (s: Supervisor) =>
  until('every child ready', () =>
    s.slots.every((slot) => slot.state === 'idle'),
  );

afterEach(async () => {
  for (const s of open.splice(0)) await s.drain();
});

describe('method runner supervisor', () => {
  it('runs each request in a process of its own', async () => {
    const { supervisor, client } = await runner();
    await ready(supervisor);
    const pids = new Set<number>();
    for (let i = 0; i < 6; i++) {
      const r = await client.patiently('{"mode":"echo"}');
      expect(r.status).toBe(200);
      expect(r.headers['x-runner-id']).toMatch(/^[0-9a-f]{32}$/);
      expect(r.headers.connection).toBe('close');
      pids.add(JSON.parse(r.body).pid);
    }
    expect(pids.size).toBe(6);
    expect(pids.has(process.pid)).toBe(false);
  });

  it('gives a child no environment but the system one, and cwd /', async () => {
    const { supervisor, client } = await runner();
    await ready(supervisor);
    const r = JSON.parse((await client.call('{"mode":"env"}')).body);
    // macOS adds this one to every process.
    expect(
      r.env.filter((k: string) => k !== '__CF_USER_TEXT_ENCODING'),
    ).toEqual([]);
    expect(r.cwd).toBe('/');
  });

  it('answers health, readiness and unknown paths', async () => {
    const { supervisor, port } = await runner({
      version: '9.9.9',
      build: 'abc',
    });
    expect(
      (await send(port, '/healthz', {}, null, { method: 'GET' })).status,
    ).toBe(200);
    await ready(supervisor);
    const r = await send(port, '/readyz', {}, null, { method: 'GET' });
    expect(r.status).toBe(200);
    expect(r.headers['x-runner-version']).toBe('9.9.9');
    expect(r.headers['x-runner-build']).toBe('abc');
    expect((await send(port, '/v1/other', {}, null)).status).toBe(404);
  });

  it('stays up, unready and idle when the self-test fails', async () => {
    const launcher = new DevelopmentLauncher({
      dir: '/nowhere',
      script,
      flags: [],
    });
    const launch = vi.spyOn(launcher, 'launch');
    const { Supervisor } = await import('./supervisor.ts');
    const events: string[] = [];
    const s = new Supervisor({
      audience: AUDIENCE,
      keys: new Map([[key.id, key.publicKey]]),
      launcher,
      selfTest: async () => {
        throw new Error('isolation is absent');
      },
      onStop: () => {},
      log: (event) => events.push(event),
    });
    open.push(s);
    const { port } = await s.start(0, '127.0.0.1');
    await until('the failed self-test', () =>
      events.includes('self_test_failed'),
    );
    expect(
      (await send(port, '/healthz', {}, null, { method: 'GET' })).status,
    ).toBe(200);
    expect(
      (await send(port, '/readyz', {}, null, { method: 'GET' })).status,
    ).toBe(503);
    expect((await new Client(port, key).call('{"mode":"echo"}')).status).toBe(
      503,
    );
    expect(launch).not.toHaveBeenCalled();
  });

  it('refuses a request it cannot authenticate before any child sees it', async () => {
    const { supervisor, port, client } = await runner();
    await ready(supervisor);
    const body = Buffer.from('{"mode":"echo"}');
    const pids = supervisor.slots.map((s) => s.state);
    const bad = async (
      h: Record<string, string>,
      path: string = RUN_PATH,
      b = body,
    ) => (await send(port, path, h, b)).status;
    const good = client.sign(body);
    expect(await bad({ ...good, 'x-runner-digest': 'a'.repeat(64) })).toBe(401);
    expect(await bad(good, CHECK_PATH)).toBe(401);
    expect(await bad({ ...good, 'x-runner-key': 'nobody' })).toBe(401);
    expect(
      await bad(client.sign(body, RUN_PATH, { now: Date.now() - 13_000 })),
    ).toBe(401);
    expect(await bad(client.sign(body, RUN_PATH, { audience: 'else' }))).toBe(
      401,
    );
    expect(
      await bad(
        client.sign(body, RUN_PATH, { privateKey: keyPair().privateKey }),
      ),
    ).toBe(401);
    expect(await bad({ ...good, 'x-runner-protocol': '2' })).toBe(426);
    // Signed for other bytes of the same length: read, compared, refused.
    expect(await bad(good, RUN_PATH, Buffer.from('{"mode":"hang"}'))).toBe(401);
    expect(supervisor.slots.map((s) => s.state)).toEqual(pids);
    expect((await client.call(body)).status).toBe(200);
  });

  it('does not read the body of an unsigned request', async () => {
    const { supervisor, port, client } = await runner();
    await ready(supervisor);
    const head = {
      ...client.sign(Buffer.alloc(MAX_REQUEST_BYTES, 0x20)),
      'x-runner-signature': 'A'.repeat(86),
    };
    let taken = 0;
    supervisor.server.on('connection', (s) =>
      s.on('close', () => {
        taken = s.bytesRead;
      }),
    );
    const socket = connect(port, '127.0.0.1');
    socket.on('error', () => {});
    let text = '';
    socket.on('data', (b) => {
      text += b.toString('latin1');
    });
    const lines = Object.entries(head).map(([k, v]) => `${k}: ${v}`);
    socket.write(
      `POST ${RUN_PATH} HTTP/1.1\r\nhost: x\r\n${lines.join('\r\n')}\r\n\r\n`,
    );
    await until('the refusal', () => text.includes('401'));
    for (let i = 0; i < 128 && socket.writable; i++) {
      socket.write(Buffer.alloc(65536));
      await new Promise((r) => setImmediate(r));
    }
    await until('the end of the connection', () => taken > 0);
    expect(taken).toBeLessThan(512 * 1024);
  });

  it('passes bytes through that are not JSON, up to the limit', async () => {
    const { supervisor, client } = await runner({
      times: { callMs: 5_000 },
      bodyMs: 5_000,
    });
    await ready(supervisor);
    const bytes = Buffer.alloc(MAX_REQUEST_BYTES, 0xff);
    const r = await client.call(bytes);
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body).n).toBe(MAX_REQUEST_BYTES);
    expect(
      JSON.parse((await client.patiently('x', CHECK_PATH)).body).kind,
    ).toBe(2);
  });

  it('refuses oversized, chunked, repeated and malformed requests', async () => {
    const { supervisor, port, client } = await runner();
    await ready(supervisor);
    const body = Buffer.from('{}');
    const good = client.sign(body);
    expect(
      (
        await send(
          port,
          RUN_PATH,
          { ...good, 'content-length': String(MAX_REQUEST_BYTES + 1) },
          body,
          { end: false },
        )
      ).status,
    ).toBe(413);
    const raw = (text: string) =>
      new Promise<string>((resolve) => {
        const s = connect(port, '127.0.0.1');
        let out = '';
        s.on('data', (b) => {
          out += b.toString('latin1');
        });
        s.on('error', () => {});
        s.on('close', () => resolve(out.split('\r\n')[0]));
        s.write(text);
      });
    expect(await raw('nonsense\r\n\r\n')).toContain('400');
    expect(
      await raw(
        `GET /healthz HTTP/1.1\r\nhost: x\r\nx: ${'y'.repeat(9000)}\r\n\r\n`,
      ),
    ).toMatch(/400|431/);
    expect(
      await raw(
        `POST ${RUN_PATH} HTTP/1.1\r\nhost: x\r\ncontent-length: 2\r\ntransfer-encoding: chunked\r\n\r\n{}`,
      ),
    ).toContain('400');
    expect(await raw('CONNECT x:1 HTTP/1.1\r\nhost: x\r\n\r\n')).toBe('');
    const lines = Object.entries(good).map(([k, v]) => `${k}: ${v}`);
    expect(
      await raw(
        `POST ${RUN_PATH} HTTP/1.1\r\nhost: x\r\n${lines.join('\r\n')}\r\nexpect: 100-continue\r\n\r\n`,
      ),
    ).toContain('400');
    expect(
      await raw(
        `POST ${RUN_PATH} HTTP/1.1\r\nhost: x\r\n${lines.join('\r\n')}\r\nx-runner-id: ${'0'.repeat(32)}\r\n\r\n{}`,
      ),
    ).toContain('400');
    expect((await client.call('{"mode":"echo"}')).status).toBe(200);
  });

  it('gives up a slow or truncated body and keeps the child for the next', async () => {
    const { supervisor, port, client } = await runner({
      slots: 1,
      bodyMs: 150,
    });
    await ready(supervisor);
    const body = Buffer.from('{"mode":"echo"}');
    const slow = await send(
      port,
      RUN_PATH,
      client.sign(body),
      body.subarray(0, 4),
      { end: false },
    );
    expect(slow.status).toBe(400);
    const socket = connect(port, '127.0.0.1');
    socket.on('error', () => {});
    const lines = Object.entries(client.sign(body)).map(
      ([k, v]) => `${k}: ${v}`,
    );
    socket.write(
      `POST ${RUN_PATH} HTTP/1.1\r\nhost: x\r\n${lines.join('\r\n')}\r\n\r\n{"mo`,
    );
    await until(
      'the reservation',
      () => supervisor.slots[0].state === 'reserved',
    );
    socket.destroy();
    await until(
      'the child free again',
      () => supervisor.slots[0].state === 'idle',
    );
    expect((await client.call(body)).status).toBe(200);
  });

  it('drops a second request on the same connection', async () => {
    const { supervisor, port, client } = await runner();
    await ready(supervisor);
    const body = Buffer.from('{"mode":"echo"}');
    const text = () => {
      const lines = Object.entries(client.sign(body)).map(
        ([k, v]) => `${k}: ${v}`,
      );
      return `POST ${RUN_PATH} HTTP/1.1\r\nhost: x\r\n${lines.join('\r\n')}\r\n\r\n${body}`;
    };
    const out = await new Promise<string>((resolve) => {
      const s = connect(port, '127.0.0.1');
      let all = '';
      s.on('data', (b) => {
        all += b.toString('latin1');
      });
      s.on('error', () => {});
      s.on('close', () => resolve(all));
      s.write(text() + text());
    });
    expect(out.match(/HTTP\/1\.1/g)?.length ?? 0).toBeLessThanOrEqual(1);
    await ready(supervisor);
  });

  it.each([
    ['exits early', 'early', 502],
    ['exits without a reply', 'silent', 502],
    ['exits inside a frame', 'partial', 502],
    ['exits inside a frame head', 'head', 502],
    ['hangs inside a frame', 'partialHang', 504],
    ['hangs', 'hang', 504],
    ['writes more than its frame', 'extra', 502],
    ['writes two frames', 'two', 502],
    ['writes an empty frame', 'empty', 502],
    ['announces and floods an oversized frame', 'huge', 502],
    ['floods junk', 'flood', 502],
    ['dies by a signal', 'signal', 502],
    ['is killed', 'kill', 502],
  ])('a child that %s (%s) costs that request alone: %i', async (_w, mode, status) => {
    const { supervisor, client } = await runner({
      slots: 1,
      times: { callMs: 400 },
    });
    await ready(supervisor);
    const bad = await client.call(JSON.stringify({ mode }));
    expect(bad.status).toBe(status);
    expect(bad.body).toBe('');
    expect(bad.headers['x-runner-id']).toBeUndefined();
    const next = await client.patiently('{"mode":"echo"}');
    expect(next.status).toBe(200);
  });

  it('never serves a second request from a child that asks for one', async () => {
    const { supervisor, client } = await runner({ slots: 1 });
    await ready(supervisor);
    expect((await client.call('{"mode":"second"}')).body).toBe('first');
    expect((await client.patiently('{"mode":"second"}')).body).toBe('first');
  });

  it('takes headers and status from itself, whatever a child writes', async () => {
    const { supervisor, client } = await runner();
    await ready(supervisor);
    const r = await client.call('{"mode":"http"}');
    expect(r.status).toBe(200);
    expect(r.headers['x-runner-id']).not.toBe('forged');
    expect(r.body).toContain('forged');
  });

  it('refuses more than its slots at once, and counts a refusal as not run', async () => {
    const { supervisor, client } = await runner({ times: { callMs: 500 } });
    await ready(supervisor);
    const busy = [
      client.call('{"mode":"hang"}'),
      client.call('{"mode":"hang"}'),
    ];
    await until('both busy', () =>
      supervisor.slots.every((s) => s.state === 'busy'),
    );
    // A full body of refused bytes is let go by: the status is what is seen.
    const refused = await client.call(Buffer.alloc(2_000_000, 0x20));
    expect(refused.status).toBe(429);
    expect(supervisor.ready).toBe(true);
    expect((await Promise.all(busy)).map((r) => r.status)).toEqual([504, 504]);
    expect((await client.patiently('{"mode":"echo"}')).status).toBe(200);
  });

  it('keeps concurrent requests apart', async () => {
    const { client, supervisor } = await runner();
    await ready(supervisor);
    const modes = [
      'echo',
      'extra',
      'echo',
      'signal',
      'echo',
      'partial',
      'echo',
      'http',
    ];
    const replies = await Promise.all(
      modes.map((mode, i) =>
        client.patiently(JSON.stringify({ mode, pad: 'x'.repeat(i * 100) })),
      ),
    );
    for (const [i, r] of replies.entries()) {
      if (modes[i] !== 'echo') continue;
      expect(r.status).toBe(200);
      expect(JSON.parse(r.body).n).toBe(
        JSON.stringify({ mode: 'echo', pad: 'x'.repeat(i * 100) }).length,
      );
    }
  });

  it('replaces an idle child that is killed, and one that is ready twice', async () => {
    const { supervisor, client } = await runner({ slots: 1 });
    await ready(supervisor);
    const pid = JSON.parse((await client.call('{"mode":"echo"}')).body).pid;
    await ready(supervisor);
    const held = supervisor.slots[0].reserve();
    const idle = held?.life.child.process.pid as number;
    expect(idle).not.toBe(pid);
    process.kill(idle, 'SIGKILL');
    await until(
      'the death seen',
      () => supervisor.slots[0].state !== 'reserved',
    );
    // The reservation is of the dead child, never of the one after it.
    await ready(supervisor);
    expect(
      await supervisor.slots[0].run(held as never, RUN_PATH, [
        Buffer.from('{}'),
      ]),
    ).toEqual({ status: 502 });
    expect(supervisor.slots[0].state).toBe('idle');
    expect((await client.call('{"mode":"echo"}')).status).toBe(200);
  });

  it('is unready, not down, while no child can start', async () => {
    const { supervisor, port, client } = await runner({
      script: '/no/such/script.mjs',
    });
    await until('failures', () =>
      supervisor.slots.every((s) => s.failures > 1),
    );
    expect(supervisor.ready).toBe(false);
    expect(
      (await send(port, '/readyz', {}, null, { method: 'GET' })).status,
    ).toBe(503);
    expect((await client.call('{}')).status).toBe(503);
  });

  it('backs off from children that junk their ready byte', async () => {
    let launched = 0;
    const launcher = new DevelopmentLauncher({ dir: '/nowhere' });
    launcher.launch = () => {
      launched++;
      return {
        process: spawn(process.execPath, [script, 'twice'], {
          env: {},
          detached: true,
          stdio: ['pipe', 'pipe', 'ignore'],
        }),
        uid: null,
      };
    };
    const slot = new Slot(
      launcher,
      { crash: () => {}, fatal: () => {} },
      { firstBackoffMs: 50 },
    );
    slot.start();
    await until('three failures', () => slot.failures >= 3);
    expect(slot.state).not.toBe('idle');
    expect(launched).toBeLessThan(6);
    await slot.stop();
  });

  it('drains: finishes what runs, takes nothing new, ends every child', async () => {
    const { supervisor, port, client, stops } = await runner({
      times: { callMs: 300 },
    });
    await ready(supervisor);
    const held = supervisor.slots.map((s) => {
      const r = s.reserve();
      const pid = r?.life.child.process.pid as number;
      if (r) s.release(r);
      return pid;
    });
    const running = client.call('{"mode":"hang"}');
    await until('one busy', () =>
      supervisor.slots.some((s) => s.state === 'busy'),
    );
    const drained = supervisor.drain();
    expect(supervisor.ready).toBe(false);
    // Still listening: no child may find the port free.
    expect((await client.call('{"mode":"echo"}')).status).toBe(503);
    expect((await running).status).toBe(504);
    await drained;
    expect(stops).toEqual([[0, 'signal']]);
    for (const pid of held) expect(() => process.kill(pid, 0)).toThrow();
    await expect(
      send(port, '/healthz', {}, null, { method: 'GET' }),
    ).rejects.toThrow();
  });

  it('stops to be started fresh: after its calls, its age, or a crash', async () => {
    const calls = await runner({ recycleCalls: 2 });
    await ready(calls.supervisor);
    expect((await calls.client.call('{"mode":"echo"}')).status).toBe(200);
    expect((await calls.client.patiently('{"mode":"echo"}')).status).toBe(200);
    await until('the stop', () => calls.stops.length > 0);
    expect(calls.stops).toEqual([[0, 'calls']]);

    const age = await runner({ recycleAgeMs: 50 });
    await until('the stop', () => age.stops.length > 0);
    expect(age.stops).toEqual([[0, 'age']]);

    const crash = await runner({ keepAfterCrash: false });
    await ready(crash.supervisor);
    expect((await crash.client.call('{"mode":"signal"}')).status).toBe(502);
    await until('the stop', () => crash.stops.length > 0);
    expect(crash.stops).toEqual([[1, 'child_crash']]);
    expect(crash.events.some(([e]) => e === 'runner_child_crash')).toBe(true);
  });

  it('ends with 1 when a child crashes during a drain of another reason', async () => {
    const r = await runner({ keepAfterCrash: false, times: { callMs: 5_000 } });
    await ready(r.supervisor);
    const call = r.client.call('{"mode":"lateSignal"}');
    await until('the call', () =>
      r.supervisor.slots.some((s) => s.state === 'busy'),
    );
    await r.supervisor.drain(0, 'signal');
    expect((await call).status).toBe(502);
    expect(r.stops).toEqual([[1, 'child_crash']]);
  });

  it('stops at once, with no reply, when the end of a child cannot be confirmed', async () => {
    const launcher = new DevelopmentLauncher({
      dir: '/nowhere',
      script,
      flags: [],
    });
    launcher.reap = async () => {
      throw new Error('survivor');
    };
    const launched: ChildProcess[] = [];
    const launch = launcher.launch.bind(launcher);
    launcher.launch = () => {
      const child = launch();
      launched.push(child.process);
      return child;
    };
    const { Supervisor } = await import('./supervisor.ts');
    const stops: [number, string][] = [];
    const s = new Supervisor({
      audience: AUDIENCE,
      keys: new Map([[key.id, key.publicKey]]),
      launcher,
      selfTest: async () => {},
      onStop: (code, reason) => stops.push([code, reason]),
    });
    const { port } = await s.start(0, '127.0.0.1');
    await ready(s);
    await expect(
      new Client(port, key).call('{"mode":"echo"}'),
    ).rejects.toThrow();
    expect(stops).toEqual([[1, 'reap']]);
    expect(s.ready).toBe(false);
    // The other slot's child is killed with it.
    await until('every child gone', () =>
      launched.every((p) => p.exitCode !== null || p.signalCode !== null),
    );
    expect(launched.length).toBe(s.slots.length);
    for (const slot of s.slots) await slot.stop();
    // The listener lasts as long as the process, which `onStop` ends.
    expect(s.server.listening).toBe(true);
    s.server.close();
  });

  it('logs nothing of a body', async () => {
    const { supervisor, client, events } = await runner({
      times: { callMs: 300 },
    });
    await ready(supervisor);
    const canary = 'CANARY-5781';
    for (const mode of ['echo', 'signal', 'hang', 'partial'])
      await client.patiently(JSON.stringify({ mode, canary }));
    expect(JSON.stringify(events)).not.toContain(canary);
  });

  it('refuses the development launcher in production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    try {
      expect(() => new DevelopmentLauncher({ dir: '/' })).toThrow(/production/);
    } finally {
      vi.unstubAllEnvs();
    }
    const root = vi
      .spyOn(process as { getuid(): number }, 'getuid')
      .mockReturnValue(0);
    expect(() => new DevelopmentLauncher({ dir: '/' })).toThrow(/root/);
    root.mockRestore();
  });

  it('hands out every uid once', () => {
    const uids = new UidRange(20_000, 20_003);
    expect([uids.next(), uids.next(), uids.next(), uids.next()]).toEqual([
      20_000, 20_001, 20_002, 20_003,
    ]);
    expect(() => uids.next()).toThrow(UidsExhausted);
    expect(() => uids.next()).toThrow(UidsExhausted);
    expect(uids.has(19_999)).toBe(false);
    expect(uids.has(20_003)).toBe(true);
    expect(() => new UidRange(0, 10)).toThrow(RangeError);
  });

  it('ends when its uids are used up', async () => {
    const launcher = new DevelopmentLauncher({
      dir: '/nowhere',
      script,
      flags: [],
    });
    launcher.launch = () => {
      throw new UidsExhausted();
    };
    const fatal: string[] = [];
    new Slot(launcher, {
      crash: () => {},
      fatal: (k) => fatal.push(k),
    }).start();
    expect(fatal).toEqual(['uids_exhausted']);
  });
});
