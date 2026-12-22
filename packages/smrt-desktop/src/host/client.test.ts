// Each case runs the client in a child process whose stdin and stdout this
// test holds, as the wrapper does.
import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { withIdleSleepInhibition } from '../local-llama/idle-sleep.js';
import { connectDesktopHost, DesktopHostError } from './index.js';

const client = new URL('./client.ts', import.meta.url).href;
const PREFIX = '@smrt-desktop-host ';
const token = 'per-launch-token';
const children: ChildProcess[] = [];

interface Request {
  token: string;
  id: string;
  method: string;
  lease?: string;
  ticket?: string;
  title?: string;
}

function sidecar(body: string, env: Record<string, string> = {}) {
  const child = spawn(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import { connectDesktopHost } from ${JSON.stringify(client)};\n${body}`,
    ],
    {
      stdio: ['pipe', 'pipe', 'inherit'],
      detached: process.platform !== 'win32',
      env: { ...process.env, SMRT_DESKTOP_HOST_CHANNEL: 'stdio-1', ...env },
    },
  );
  children.push(child);
  const exited = once(child, 'exit').then(([code]) => code as number | null);
  const lines: string[] = [];
  let buffered = '';
  child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
    const parts = (buffered + chunk).split('\n');
    buffered = parts.pop() ?? '';
    lines.push(...parts);
  });
  const next = async (): Promise<string> => {
    const deadline = Date.now() + 10_000;
    while (lines.length === 0) {
      if (Date.now() > deadline) throw new Error('no line from the sidecar');
      await new Promise((done) => setTimeout(done, 5));
    }
    return lines.shift() as string;
  };
  return {
    child,
    exited,
    lines,
    next,
    async request(): Promise<Request> {
      const line = await next();
      expect(line.startsWith(PREFIX), line).toBe(true);
      const frame = JSON.parse(line.slice(PREFIX.length)) as Request;
      expect(frame.token).toBe(token);
      return frame;
    },
    send(frame: object) {
      child.stdin?.write(`${JSON.stringify(frame)}\n`);
    },
    hello() {
      this.send({ type: 'hello', protocol: 1, token });
    },
    ok(request: Request) {
      this.send({ type: 'reply', id: request.id, ok: true });
    },
  };
}

afterEach(() => {
  for (const child of children.splice(0)) child.kill('SIGKILL');
});

const REPORT =
  "const report = (value) => process.stdout.write(JSON.stringify(value) + '\\n');\n";

describe('outside a wrapper', () => {
  it('is unavailable and says so instead of pretending to hold a lease', async () => {
    const host = connectDesktopHost();
    expect(host.available).toBe(false);
    expect(connectDesktopHost()).toBe(host);
    const failure = { name: 'DesktopHostError', code: 'host-unavailable' };
    await expect(host.acquireIdleSleep()).rejects.toMatchObject(failure);
    await expect(host.offerFolderPick()).rejects.toBeInstanceOf(
      DesktopHostError,
    );
    await expect(
      withIdleSleepInhibition(host.acquireIdleSleep, async () => 'ran'),
    ).rejects.toMatchObject(failure);
  });

  it('ignores the end of stdin and does not hold the process open', async () => {
    const run = sidecar(
      `${REPORT}report(connectDesktopHost().available); setTimeout(() => report('alive'), 300);`,
      { SMRT_DESKTOP_HOST_CHANNEL: '' },
    );
    run.child.stdin?.end();
    expect(await run.next()).toBe('false');
    expect(await run.next()).toBe('"alive"');
    expect(await run.exited).toBe(0);
  });
});

describe('under a wrapper', () => {
  it('acquires, releases once, and hides the marker from child processes', async () => {
    const run = sidecar(`${REPORT}
      const host = connectDesktopHost();
      const release = await host.acquireIdleSleep();
      report([host.available, process.env.SMRT_DESKTOP_HOST_CHANNEL ?? null]);
      await Promise.all([release(), release()]);
      report('released');`);
    run.hello();
    const acquire = await run.request();
    expect(acquire.method).toBe('idle-sleep.acquire');
    expect(run.lines).toEqual([]);
    run.ok(acquire);
    expect(await run.next()).toBe('[true,null]');
    const release = await run.request();
    expect(release).toMatchObject({
      method: 'idle-sleep.release',
      lease: acquire.lease,
    });
    run.ok(release);
    expect(await run.next()).toBe('"released"');
    // Nothing left to do: watching the wrapper does not keep it alive.
    expect(await run.exited).toBe(0);
    expect(run.lines).toEqual([]);
  });

  it('rejects with the reason when the system has no inhibitor', async () => {
    const run = sidecar(`${REPORT}
      await connectDesktopHost().acquireIdleSleep().catch((e) => report([e.code, e.message]));`);
    run.hello();
    const { id } = await run.request();
    run.send({
      type: 'reply',
      id,
      ok: false,
      code: 'unsupported',
      message: 'nothing here',
    });
    expect(await run.next()).toBe('["unsupported","nothing here"]');
  });

  it('delivers a pick, a cancel and an expiry to their own offers', async () => {
    const run = sidecar(`${REPORT}
      setInterval(() => {}, 1000);
      const host = connectDesktopHost();
      for (const title of ['one', 'two', 'three', 'four']) {
        const offer = await host.offerFolderPick({ title });
        report(offer.href);
        offer.result.then((r) => report([title, r]), (e) => report([title, e.code]));
        if (title === 'four') offer.withdraw();
      }`);
    run.hello();
    const tickets: string[] = [];
    for (const title of ['one', 'two', 'three', 'four']) {
      const request = await run.request();
      expect(request).toMatchObject({ method: 'folder.offer', title });
      run.ok(request);
      expect(await run.next()).toBe(
        `"smrt-desktop-action://pick-folder/?ticket=${request.ticket}"`,
      );
      tickets.push(request.ticket ?? '');
    }
    const rest = [await run.next(), await run.next()];
    expect(rest).toContain('["four","expired"]');
    expect(rest.join()).toContain('folder.withdraw');
    const pick = { type: 'folder-pick' };
    run.send({ ...pick, ticket: tickets[1], status: 'cancelled' });
    run.send({ ...pick, ticket: tickets[0], status: 'picked', path: '/a b' });
    run.send({ ...pick, ticket: tickets[2], status: 'expired' });
    expect(await run.next()).toBe('["two",{"status":"cancelled"}]');
    expect(await run.next()).toBe('["one",{"status":"picked","path":"/a b"}]');
    expect(await run.next()).toBe('["three","expired"]');
  });

  it('runs the SIGTERM listeners when the wrapper disappears', async () => {
    const run = sidecar(`${REPORT}
      setInterval(() => {}, 1000);
      process.on('SIGTERM', () => { report('stopping'); setTimeout(() => { report('stopped'); process.exit(0); }, 50); });
      const host = connectDesktopHost();
      host.acquireIdleSleep().catch((e) => report(e.code));`);
    run.hello();
    await run.request();
    run.child.stdin?.end();
    const seen = [await run.next(), await run.next(), await run.next()];
    expect(seen.sort()).toEqual(['"host-gone"', '"stopped"', '"stopping"']);
    await run.exited;
  });

  it('prefers onHostExit, and one from a later call counts', async () => {
    const run = sidecar(`${REPORT}
      setInterval(() => {}, 1000);
      process.on('SIGTERM', () => report('sigterm'));
      connectDesktopHost();
      connectDesktopHost({ onHostExit: () => { report('own stop'); process.exit(0); } });
      report('up');`);
    run.hello();
    expect(await run.next()).toBe('"up"');
    run.child.stdin?.end();
    expect(await run.next()).toBe('"own stop"');
    await run.exited;
    expect(run.lines).toEqual([]);
  });
});

it('imports only node modules and types, so the wrapper tests can run it', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(fileURLToPath(client), 'utf8');
  for (const [line, specifier] of source.matchAll(
    /^import .*from '([^']+)';$/gm,
  )) {
    expect(
      specifier.startsWith('node:') || line.startsWith('import type'),
      line,
    ).toBe(true);
  }
});
