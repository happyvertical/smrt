// The sandbox escaped (S5, refs #5597): an attacker's JavaScript runs in the
// child itself, through a bundle made only here (test-support/runner/escape).
// This file needs no privileges and proves what does not need the kernel: that
// no production build can be that bundle, what the child's own Node flags stop,
// and that nothing a child writes reaches another request. What the kernel
// stops is escape.privileged.test.ts. What such an attacker DID reach is listed
// in agents/method-runner.md, and the lists below must match it.
import { createSocket } from 'node:dgram';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  AUDIENCE,
  Client,
  keyPair,
  until,
} from '../../test-support/runner/client.ts';
import {
  attackBody,
  bundleEscape,
} from '../../test-support/runner/escape/bundle.ts';
import { ESCAPE_MARK } from '../../test-support/runner/escape/request.ts';
import {
  bundleMethodRunner,
  type RunnerBundle,
} from '../../tools/bundle-method-runner.ts';
import { assertProcess, readConfig } from './config.ts';
import { type DevelopmentOptions, developmentRunner } from './development.ts';
import { SUPERVISOR_FLAGS } from './limits.ts';
import type { Supervisor } from './supervisor.ts';
import { runBody } from './wire.ts';

const pkg = fileURLToPath(new URL('../..', import.meta.url));
const attack = (name: string) =>
  readFileSync(
    join(pkg, `test-support/runner/escape/attacks/${name}.mjs`),
    'utf8',
  );
const EMPTY = '{"record":null,"params":{},"data":{}}';
const key = keyPair();
const open: Supervisor[] = [];
let top = '';
let real = '';
let escaped = '';
let production: RunnerBundle;

beforeAll(async () => {
  top = realpathSync(mkdtempSync(join(tmpdir(), 'smrt-escape-')));
  real = join(top, 'real');
  escaped = join(top, 'escaped');
  production = await bundleMethodRunner(real);
  await bundleEscape(escaped);
});
afterEach(async () => {
  for (const s of open.splice(0)) await s.drain();
});
afterAll(() => rmSync(top, { recursive: true, force: true }));

async function runner(o: Partial<DevelopmentOptions> = {}) {
  const events: string[] = [];
  const supervisor = developmentRunner({
    dir: escaped,
    audience: AUDIENCE,
    keys: new Map([[key.id, key.publicKey]]),
    log: (event) => events.push(event),
    ...o,
  });
  open.push(supervisor);
  const { port } = await supervisor.start(0, '127.0.0.1');
  await until(
    'every child ready',
    () => supervisor.slots.every((s) => s.state === 'idle'),
    60_000,
  );
  return { supervisor, port, client: new Client(port, key), events };
}

describe('the simulated escape', () => {
  it('is in no production build', () => {
    const marks = ['smrtEscapeTest', 'data:text/javascript', 'test-support'];
    for (const name of readdirSync(real))
      for (const mark of marks)
        expect(
          readFileSync(join(real, name)).includes(mark),
          `${name}: ${mark}`,
        ).toBe(false);
    for (const [name, from] of Object.entries(production.inputs))
      for (const path of from)
        expect(path, name).toMatch(/^(?:src\/|(?:\.\.\/)*node_modules\/)/);
    // It is a file of the escape bundle, so the search above can find it.
    expect(readFileSync(join(escaped, 'child.mjs'), 'utf8')).toContain(
      'smrtEscapeTest',
    );
  });

  it('cannot be reached from the production bundler, sources or package', () => {
    // The production bundler takes a folder and nothing else.
    expect(bundleMethodRunner.length).toBe(1);
    const bundler = readFileSync(
      join(pkg, 'tools/bundle-method-runner.ts'),
      'utf8',
    );
    expect(bundler).not.toMatch(/process\.env|test-support|plugins/);
    const sources = ['src', 'tools', 'bin'].flatMap((dir) =>
      readdirSync(join(pkg, dir), { recursive: true, encoding: 'utf8' })
        .filter((f) => /\.(?:[cm]?[jt]s|svelte)$/.test(f))
        .filter((f) => !/\.test\.[cm]?ts$/.test(f))
        .map((f) => join(dir, f)),
    );
    expect(sources).toContain(join('src', 'runner', 'child.ts'));
    for (const f of sources)
      expect(readFileSync(join(pkg, f), 'utf8'), f).not.toMatch(
        /smrtEscapeTest|runner\/escape/,
      );
    const manifest = JSON.parse(
      readFileSync(join(pkg, 'package.json'), 'utf8'),
    ) as { files: string[]; scripts: Record<string, string> };
    expect(manifest.files).not.toContain('test-support');
    expect(manifest.files).not.toContain('.');
    expect(manifest.scripts.build).not.toContain('test-support');
  });

  it('cannot be switched on: no setting, argument or flag, and the real child does not run it', async () => {
    const good = {
      SMRT_METHOD_RUNNER_AUDIENCE: AUDIENCE,
      SMRT_METHOD_RUNNER_PUBLIC_KEYS: `${key.id}:${key.raw}`,
      SMRT_METHOD_RUNNER_REQUIRE_GVISOR: '1',
    };
    expect(readConfig(good).requireGvisor).toBe(true);
    for (const name of ['ESCAPE', 'TEST', 'CHILD', 'CHILD_FLAGS', 'SCRIPT'])
      expect(() =>
        readConfig({ ...good, [`SMRT_METHOD_RUNNER_${name}`]: '1' }),
      ).toThrow(/unknown setting/);
    const started = {
      platform: 'linux',
      uid: 0,
      execArgv: SUPERVISOR_FLAGS,
      argv: [] as string[],
      env: {},
    };
    expect(() => assertProcess(started)).not.toThrow();
    for (const change of [
      { argv: ['--escape'] },
      { execArgv: [...SUPERVISOR_FLAGS, '--import=/x.mjs'] },
      { env: { NODE_OPTIONS: '--import=/x.mjs' } },
      { env: { LD_PRELOAD: '/x.so' } },
    ])
      expect(() => assertProcess({ ...started, ...change })).toThrow();

    const r = await runner({ dir: real, times: { callMs: 5_000 } });
    const body = attackBody('export default () => "escaped"');
    expect(body.startsWith(ESCAPE_MARK)).toBe(true);
    expect((await r.client.patiently(body)).body).toBe(
      '{"ok":false,"error":"the request is not valid"}',
    );
    // Nor as a method's own code.
    const method = await r.client.patiently(
      runBody('return import("data:text/javascript,0")', EMPTY),
    );
    expect(method.body).toMatch(/^\{"ok":(?:false|true,"result":\{\})/);
  });

  it('runs an attacker in the escape bundle, and real methods beside it', async () => {
    const r = await runner({ times: { callMs: 5_000 } });
    const answer = await r.client.patiently(
      attackBody('export default (x) => [x, typeof process.binding]', 7),
    );
    expect(JSON.parse(answer.body)).toEqual({ out: [7, 'function'] });
    const method = await r.client.patiently(runBody('return 1 + 1', EMPTY));
    expect(method.body).toBe('{"ok":true,"result":2,"writes":[]}');
  });
});

describe("an escape that stays inside V8, under the child's own flags", () => {
  it('is refused files, processes and the network, and reaches what is listed', async () => {
    const dir = join(top, 'loot');
    mkdirSync(dir);
    const tcp = createServer();
    const unix = createServer();
    const udp = createSocket('udp4');
    const met: string[] = [];
    tcp.on('connection', (s) => met.push('tcp') && s.destroy());
    unix.on('connection', (s) => met.push('unix') && s.destroy());
    udp.on('message', () => met.push('udp'));
    const listening = (s: Server, at: string | number) =>
      new Promise<void>((ok) =>
        typeof at === 'string'
          ? s.listen(at, ok)
          : s.listen(at, '127.0.0.1', ok),
      );
    const path = join(top, 'u');
    await listening(tcp, 0);
    await listening(unix, path);
    await new Promise<void>((ok) => udp.bind(0, '127.0.0.1', ok));
    try {
      const r = await runner({ times: { callMs: 10_000 } });
      const reply = await r.client.patiently(
        attackBody(attack('own-flags'), {
          tcp: (tcp.address() as { port: number }).port,
          udp: udp.address().port,
          unix: path,
          dir,
        }),
      );
      expect(reply.status).toBe(200);
      const { out: seen, env } = JSON.parse(reply.body).out as {
        out: Record<string, string>;
        env: string[];
      };
      expect(env).toEqual([]);
      // agents/method-runner.md, "What an escape reaches": exactly this.
      expect(
        Object.keys(seen)
          .filter((k) => seen[k] === 'allowed')
          .sort(),
      ).toEqual([
        'code as a module',
        'code through vm',
        'probe the parent',
        'v8 flags',
      ]);
      expect(met).toEqual([]);
      expect(readdirSync(dir)).toEqual([]);
    } finally {
      tcp.close();
      unix.close();
      udp.close();
    }
  });
});

describe('one child, one request, one reply', () => {
  it.each([
    ['drip', 504],
    ['lastByte', 504],
    ['oversized', 502],
    ['zero', 502],
    ['closed', 504],
    ['next', 502],
  ])('%s: %i, and the next request is served clean', async (mode, status) => {
    const r = await runner({ times: { callMs: 700 } });
    const t0 = performance.now();
    const reply = await r.client.patiently(
      attackBody(attack('frames'), { mode }),
    );
    expect([reply.status, reply.body]).toEqual([status, '']);
    expect(performance.now() - t0).toBeLessThan(5_000);
    for (let i = 0; i < 3; i++)
      expect(
        (await r.client.patiently(runBody(`return ${i}`, EMPTY))).body,
      ).toBe(`{"ok":true,"result":${i},"writes":[]}`);
  });

  it('cannot choose headers, and holds nothing that signs or names a request', async () => {
    const r = await runner({ times: { callMs: 5_000 } });
    const body = Buffer.from(attackBody(attack('frames'), { mode: 'headers' }));
    const headers = r.client.sign(body);
    const forged = await r.client.call(body);
    expect(forged.status).toBe(200);
    expect(forged.headers['x-runner-id']).toMatch(/^[0-9a-f]{32}$/);
    expect(forged.headers['x-runner-id']).not.toBe('f'.repeat(32));
    const held = await r.client.patiently(
      attackBody(attack('frames'), { mode: 'held' }),
    );
    // The request's own body, a command line and stdio: nothing else.
    const { body: held_, ...rest } = JSON.parse(held.body).out as {
      body: string;
      argv: string[];
      stdin: string;
    };
    expect(held_.startsWith(ESCAPE_MARK)).toBe(true);
    expect(Object.keys(rest).sort()).toEqual(['argv', 'env', 'stdin']);
    const all = JSON.stringify(rest);
    expect(held.body).not.toContain(held.headers['x-runner-id'] as string);
    expect(held.body).not.toContain(AUDIENCE);
    for (const name of Object.keys(headers)) expect(all).not.toContain(name);
  });

  it('gets no second request, and a flood of its input pipe harms only itself', async () => {
    const r = await runner({ times: { callMs: 700 } });
    const second = await r.client.patiently(
      attackBody(attack('frames'), { mode: 'second' }),
    );
    // The first frame ends the child; whatever it writes later is not read.
    expect(second.body).not.toContain('second');
    const flood = await r.client.patiently(
      attackBody(attack('frames'), { mode: 'stdin' }),
    );
    expect([200, 502, 504]).toContain(flood.status);
    expect((await r.client.patiently(runBody('return 5', EMPTY))).body).toBe(
      '{"ok":true,"result":5,"writes":[]}',
    );
  });
});

describe('the runner port', () => {
  it.each([
    'drain',
    'crash',
  ])('is never free while a child lives (%s)', async (how) => {
    const r = await runner({
      flags: [],
      times: { callMs: 3_000 },
      keepAfterCrash: false,
    });
    const thief = r.client.call(
      attackBody(attack('rebind'), {
        port: r.port,
        host: '127.0.0.1',
        ms: 1_500,
      }),
    );
    await until('the attack', () =>
      r.supervisor.slots.some((s) => s.state === 'busy'),
    );
    if (how === 'crash') {
      const idle = r.supervisor.slots.find((s) => s.state === 'idle');
      const held = idle?.reserve();
      if (held && idle) idle.release(held);
      held?.life.child.process.kill('SIGALRM');
    } else void r.supervisor.drain();
    await until('the drain', () => !r.supervisor.ready);
    await new Promise((x) => setTimeout(x, 300));
    // Another tenant's request, sent to the runner's address meanwhile.
    const other = await r.client
      .call(runBody('return 1', '{"record":"CANARY-B"}'))
      .catch(() => undefined);
    const answer = JSON.parse((await thief).body).out as {
      bound: boolean;
      stolen?: string;
    };
    expect(answer.stolen ?? '').toBe('');
    expect(answer.bound).toBe(false);
    expect(other?.status ?? 503).toBe(503);
  });
});
