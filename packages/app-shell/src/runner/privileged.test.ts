// The real isolation on a real Linux kernel: real uids, capabilities, /proc,
// signals and rlimits, without containers. Needs root through `sudo -n`, so it
// runs on GitHub's hosted Linux runners (where a missing sudo is a failure,
// not a skip) and anywhere on request:
//   SMRT_RUNNER_PRIVILEGED=1 pnpm exec vitest run src/runner/privileged.test.ts
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  AUDIENCE,
  Client,
  keyPair,
  send,
  until,
} from '../../test-support/runner/client.ts';
import { bundleMethodRunner } from '../../tools/bundle-method-runner.ts';
import { FIRST_UID, LAST_UID } from './limits.ts';
import { readStatus } from './proc.ts';
import { CHECK_PATH, checkBody, runBody } from './wire.ts';

const enabled =
  process.platform === 'linux' &&
  (process.env.SMRT_RUNNER_PRIVILEGED === '1' ||
    existsSync('/opt/hostedtoolcache'));
const script = fileURLToPath(
  new URL('../../test-support/runner/privileged.sh', import.meta.url),
);
const sudo = (...args: string[]) => {
  const r = spawnSync('sudo', ['-n', ...args], { encoding: 'utf8' });
  if (r.status !== 0)
    throw new Error(`sudo ${args[0]} failed: ${r.error ?? r.stderr}`);
  return r.stdout;
};
const key = keyPair();
const installed = `/var/lib/smrt-method-runner-test-${process.pid}`;
const node = `${installed}/node`;
const dir = `${installed}/app`;

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });

let bundle = '';
const running: { stop(): Promise<void> }[] = [];

async function start(setup = 'good', env: Record<string, string> = {}) {
  const port = await freePort();
  const settings = {
    SMRT_METHOD_RUNNER_AUDIENCE: AUDIENCE,
    SMRT_METHOD_RUNNER_PUBLIC_KEYS: `${key.id}:${key.raw}`,
    SMRT_METHOD_RUNNER_REQUIRE_GVISOR: '0',
    SMRT_METHOD_RUNNER_HOST: '127.0.0.1',
    SMRT_METHOD_RUNNER_PORT: String(port),
    SMRT_METHOD_RUNNER_READY_DELAY_MS: '0',
    ...env,
  };
  const pidfile = join(bundle, `pid-${port}`);
  const proc = spawn(
    'sudo',
    [
      '-n',
      'sh',
      '-c',
      // The outer pid of `unshare`, whose one child is the supervisor.
      'echo $$ > "$1"; shift; exec "$@"',
      'sh',
      pidfile,
      'unshare',
      '--mount',
      '--propagation',
      'private',
      '--pid',
      '--fork',
      '--kill-child',
      '--mount-proc',
      'sh',
      `${installed}/privileged.sh`,
      setup,
      node,
      dir,
      ...Object.entries(settings).map(([k, v]) => `${k}=${v}`),
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let log = '';
  for (const out of [proc.stdout, proc.stderr])
    out.on('data', (b) => {
      log += b.toString();
    });
  let code: number | null | undefined;
  proc.once('exit', (c) => {
    code = c;
  });
  /** The supervisor itself, the one child of `unshare`. */
  const signal = (name: string) => {
    const outer = readFileSync(pidfile, 'utf8').trim();
    const children = `/proc/${outer}/task/${outer}/children`;
    for (const pid of readFileSync(children, 'utf8').trim().split(' '))
      sudo('kill', `-${name}`, pid);
  };
  const runner = {
    port,
    signal,
    client: new Client(port, key),
    log: () => log,
    code: () => code,
    async stop() {
      if (code === undefined) {
        // SIGTERM to the supervisor itself: the end is its own drain.
        signal('TERM');
        await until('the drain', () => code !== undefined);
        expect(code).toBe(0);
        expect(log).toContain('event=stopped reason=signal');
      }
    },
  };
  running.push(runner);
  return runner;
}

/** Child uids alive now, as the host's process list shows them. */
const childUids = () => {
  const uids = new Set<number>();
  for (const pid of readdirSync('/proc').filter((n) => /^\d+$/.test(n)))
    try {
      const uid = readStatus(Number(pid)).uids[0];
      if (uid >= FIRST_UID && uid <= LAST_UID) uids.add(uid);
    } catch {
      // Gone.
    }
  return uids;
};

const ready = async (r: Awaited<ReturnType<typeof start>>) => {
  for (let i = 0; i < 300; i++) {
    if (r.code() !== undefined || r.log().includes('self_test_failed'))
      throw new Error(`not ready: ${r.log()}`);
    const status = await send(r.port, '/readyz', {}, null, { method: 'GET' })
      .then((x) => x.status)
      .catch(() => 0);
    if (status === 200) return;
    await new Promise((x) => setTimeout(x, 100));
  }
  throw new Error(`never ready: ${r.log()}`);
};

describe.skipIf(!enabled)('method runner with real privileges', () => {
  beforeAll(async () => {
    bundle = realpathSync(mkdtempSync(join(tmpdir(), 'smrt-runner-priv-')));
    await bundleMethodRunner(join(bundle, 'app'));
    sudo('mkdir', '-p', dir);
    sudo('cp', '-r', `${join(bundle, 'app')}/.`, dir);
    sudo('cp', realpathSync(process.execPath), node);
    sudo('cp', script, `${installed}/privileged.sh`);
    sudo('chown', '-R', 'root:root', installed);
    sudo('chmod', '-R', 'u=rwX,go=rX', installed);
  });
  afterEach(async () => {
    for (const r of running.splice(0)) await r.stop();
  });
  afterAll(() => {
    if (!enabled) return;
    sudo('rm', '-rf', installed);
    rmSync(bundle, { recursive: true, force: true });
  });

  it('proves its isolation, serves, and gives every call a new uid', async () => {
    const r = await start();
    await ready(r);
    expect(r.log()).toContain('event=self_test_passed');
    // /dev/shm is shared by design here: found, and swept after each child.
    expect(r.log()).toContain('shared_folders=1');
    const seen = new Set<number>();
    for (let i = 0; i < 8; i++) {
      await until('two idle children', () => childUids().size >= 2);
      for (const uid of childUids()) seen.add(uid);
      const reply = await r.client.patiently(
        runBody(`return ${i}`, '{"record":null,"params":{},"data":{}}'),
      );
      expect([reply.status, reply.body]).toEqual([
        200,
        `{"ok":true,"result":${i},"writes":[]}`,
      ]);
    }
    expect(seen.size).toBeGreaterThanOrEqual(8);
    const checked = await r.client.patiently(
      checkBody(['return 1', '}); (function(){']),
      CHECK_PATH,
    );
    expect(JSON.parse(checked.body).problems[0]).toBeNull();
    expect(JSON.parse(checked.body).problems[1]).toMatch(/SyntaxError/);
    // Loops, bombs and junk leave it serving.
    const bad = await Promise.all(
      ['for(;;);', "let s=[];for(;;)s.push('x'.repeat(1e6)+s.length)"].map(
        (code) =>
          r.client.patiently(
            runBody(code, '{"record":null,"params":{},"data":{}}'),
          ),
      ),
    );
    for (const b of bad) expect([200, 504]).toContain(b.status);
    const after = await r.client.patiently(
      runBody('return 7', '{"record":null,"params":{},"data":{}}'),
    );
    expect(after.body).toContain('"result":7');
    expect(r.log()).not.toContain('runner_child_crash');
  });

  it('finds a shared folder below a mount point no child can write', async () => {
    const r = await start('nested-folder');
    await ready(r);
    expect(r.log()).toContain('shared_folders=2');
  });

  it('opens no inspector on SIGUSR1, and serves on', async () => {
    const r = await start();
    await ready(r);
    r.signal('USR1');
    await new Promise((x) => setTimeout(x, 500));
    const inspector = await new Promise<boolean>((resolve) => {
      const s = connect(9229, '127.0.0.1');
      s.once('connect', () => {
        s.destroy();
        resolve(true);
      });
      s.once('error', () => resolve(false));
    });
    expect(inspector).toBe(false);
    expect(r.log()).not.toMatch(/Debugger/);
    const reply = await r.client.patiently(
      runBody('return 1', '{"record":null,"params":{},"data":{}}'),
    );
    expect(reply.status).toBe(200);
  });

  it.each([
    'extra-capability',
    'no-kill',
    'no-nnp',
    'no-flags',
    'not-root',
  ])('does not start with %s', async (setup) => {
    const r = await start(setup);
    await until('the refusal', () => r.code() !== undefined);
    expect(r.code()).not.toBe(0);
    expect(r.log()).toContain('event=refused_to_start');
  });

  it.each([
    ['writable-root', {}, 'self_test_failed'],
    ['used-shared-folder', {}, 'self_test_failed'],
    ['used-nested-folder', {}, 'self_test_failed'],
    ['open-nested-folder', {}, 'self_test_failed'],
    ['writable-file', {}, 'self_test_failed'],
    ['good', { SMRT_METHOD_RUNNER_REQUIRE_GVISOR: '1' }, 'self_test_failed'],
  ])('starts but never serves: %s %o', async (setup, env, event) => {
    const r = await start(setup, env as Record<string, string>);
    await until('the failed self-test', () => r.log().includes(event), 60_000);
    const status = await send(r.port, '/readyz', {}, null, { method: 'GET' });
    expect(status.status).toBe(503);
    expect(
      (await r.client.call('{"code":"return 1","record":null}')).status,
    ).toBe(503);
  });

  it('does not start with NODE_OPTIONS', async () => {
    const r = await start('good', { NODE_OPTIONS: '--inspect=0' });
    await until('the refusal', () => r.code() !== undefined);
    expect(r.code()).not.toBe(0);
    expect(r.log()).toContain('NODE_OPTIONS');
  });
});
