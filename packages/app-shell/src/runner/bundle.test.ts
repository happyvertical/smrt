// The published bundle: what is in it, and the real child under its real flags.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AUDIENCE,
  Client,
  keyPair,
  until,
} from '../../test-support/runner/client.ts';
import {
  bundleMethodRunner,
  type RunnerBundle,
} from '../../tools/bundle-method-runner.ts';
import {
  parseMethodReply,
  SANDBOX_LIMITS,
  safeSandboxText,
} from '../engine/method-bounds.ts';
import { checkSyntax, runMethod } from '../engine/sandbox.ts';
import conformance from './conformance.json' with { type: 'json' };
import { developmentRunner } from './development.ts';
import { READY } from './frame.ts';
import { BOOT_MS, childFlags, SUPERVISOR_FLAGS } from './limits.ts';
import { FLAG_CHECKS, parseProbe } from './self-test.ts';
import type { Supervisor } from './supervisor.ts';
import { CHECK_PATH, checkBody, MAX_REQUEST_BYTES, runBody } from './wire.ts';

const key = keyPair();
let dir: string;
let bundle: RunnerBundle;
let supervisor: Supervisor;
let client: Client;

/**
 * The sandbox checks its time limit after every error too, so on a loaded
 * machine any refusal can read "ran too long" on one side and not the other.
 * What is not about time runs with a limit that load does not reach: in process
 * as an argument, and in a second runner whose child differs in that number
 * alone, because a child takes no limits from anybody.
 */
const UNHURRIED_MS = 50_000;
/** The runner's own deadlines: a loaded machine must not fail on them. */
const PATIENT = {
  callMs: UNHURRIED_MS + 5_000,
  bootMs: 30_000,
  exitMs: 30_000,
};
let unhurriedSupervisor: Supervisor;
let unhurried: Client;

function unhurriedBundle(): string {
  const copy = join(dir, '..', 'unhurried');
  cpSync(dir, copy, { recursive: true });
  const child = join(copy, 'child.mjs');
  const parts = readFileSync(child, 'utf8').split(
    `timeoutMs: ${SANDBOX_LIMITS.timeoutMs},`,
  );
  expect(parts, 'one time limit in the child').toHaveLength(2);
  writeFileSync(child, parts.join(`timeoutMs: ${UNHURRIED_MS},`));
  return copy;
}

beforeAll(async () => {
  dir = join(realpathSync(mkdtempSync(join(tmpdir(), 'smrt-runner-'))), 'app');
  bundle = await bundleMethodRunner(dir);
  supervisor = developmentRunner({
    dir,
    audience: AUDIENCE,
    keys: new Map([[key.id, key.publicKey]]),
    times: PATIENT,
    bodyMs: PATIENT.callMs,
  });
  const { port } = await supervisor.start(0, '127.0.0.1');
  client = new Client(port, key);
  unhurriedSupervisor = developmentRunner({
    dir: unhurriedBundle(),
    audience: AUDIENCE,
    keys: new Map([[key.id, key.publicKey]]),
    times: PATIENT,
    bodyMs: PATIENT.callMs,
  });
  const second = await unhurriedSupervisor.start(0, '127.0.0.1');
  unhurried = new Client(second.port, key);
  await until(
    'a ready child in each runner',
    () => supervisor.ready && unhurriedSupervisor.ready,
    60_000,
  );
});
afterAll(async () => {
  await Promise.all([supervisor?.drain(), unhurriedSupervisor?.drain()]);
  if (dir) rmSync(join(dir, '..'), { recursive: true, force: true });
});

const EMPTY = '{"record":null,"params":{},"data":{}}';
const run = async (code: string, inputJson = EMPTY, by = client) => {
  const reply = await by.patiently(runBody(code, inputJson));
  expect(reply.status).toBe(200);
  return reply.body;
};
const text = (name: string) => readFileSync(join(dir, name), 'utf8');

describe('the runner bundle', () => {
  it('is three scripts and the WebAssembly, with nothing to resolve', () => {
    expect(readdirSync(dir).sort()).toEqual([
      'child.mjs',
      'package.json',
      'probe.mjs',
      'quickjs.wasm',
      'supervisor.mjs',
    ]);
    for (const name of ['child.mjs', 'probe.mjs', 'supervisor.mjs'])
      for (const [, from] of text(name).matchAll(
        /^\s*import\s[^'"]*['"]([^'"]+)['"]/gm,
      ))
        expect(from, name).toMatch(/^node:|^(?:fs|module|path|url|crypto)$/);
  });

  it('has a supervisor that can parse, decode and compile nothing', () => {
    const code = text('supervisor.mjs');
    for (const word of [
      'quickjs',
      'JSON.parse',
      'eval(',
      'Function(',
      'node:vm',
      'node:worker_threads',
      'WebAssembly',
      'node:inspector',
    ])
      expect(code.toLowerCase(), word).not.toContain(word.toLowerCase());
    // Nothing of the engine, and no way into development mode.
    for (const path of bundle.inputs.supervisor)
      expect(path).toMatch(/^src\/runner\//);
    expect(bundle.inputs.supervisor.join()).not.toContain('development');
    expect(code).not.toContain('DevelopmentLauncher');
    expect(code).not.toContain('keepAfterCrash: true');
    expect(code).not.toContain('signRequest');
  });

  it('has a child whose code compiles nothing in V8 and knows no engine host', () => {
    expect(text('child.mjs')).not.toContain('parsesAsBody');
    const engine = bundle.inputs.child.filter((p) => p.includes('src/engine/'));
    expect(engine.sort()).toEqual([
      'src/engine/errors.ts',
      'src/engine/method-bounds.ts',
      'src/engine/sandbox.ts',
    ]);
  });

  it('starts from a bin that passes exactly the supervisor flags', () => {
    const bin = readFileSync(
      new URL('../../bin/smrt-method-runner.mjs', import.meta.url),
      'utf8',
    );
    expect(bin.split('\n')[0]).toBe(
      `#!/usr/bin/env -S node ${SUPERVISOR_FLAGS.join(' ')}`,
    );
  });

  it('refuses to start here, unprivileged, whatever it is told', async () => {
    const proc = spawn(
      process.execPath,
      [...SUPERVISOR_FLAGS, join(dir, 'supervisor.mjs')],
      {
        env: { SMRT_METHOD_RUNNER_REQUIRE_GVISOR: '0' },
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    );
    let out = '';
    proc.stdout.on('data', (b) => {
      out += b.toString();
    });
    const code = await new Promise((r) => proc.once('exit', r));
    expect(code).toBe(1);
    expect(out).toContain('event=refused_to_start');
  });

  it('gives its child flags that Node enforces (the flags probe)', async () => {
    const proc = spawn(
      process.execPath,
      [...childFlags(dir), join(dir, 'probe.mjs'), 'flags'],
      { env: {}, cwd: '/', stdio: ['ignore', 'pipe', 'ignore'] },
    );
    let out = '';
    proc.stdout.on('data', (b) => {
      out += b.toString();
    });
    await new Promise((r) => proc.once('close', r));
    const result = parseProbe(out);
    for (const check of [...FLAG_CHECKS, 'done'])
      expect([check, result.get(check)]).toEqual([check, 'ok']);
  });

  it.each([
    ['has a child that opens no inspector on SIGUSR1', false],
    ['would see one: SIGUSR1 opens it in an idle process that allows it', true],
  ] as const)('%s', async (_name, allowInspector) => {
    // Not the child itself: the signal interrupts its blocking read, and it
    // mostly exits before it can say that its inspector listens.
    const folder = allowInspector ? join(dir, '..', 'idle') : dir;
    if (allowInspector) {
      mkdirSync(folder, { recursive: true });
      writeFileSync(
        join(folder, 'child.mjs'),
        `setInterval(() => {}, 1000); process.stdout.write(Buffer.from([${READY}]));`,
      );
    }
    const flags = childFlags(folder);
    const proc = spawn(
      process.execPath,
      [
        ...(allowInspector
          ? [
              ...flags.filter((flag) => flag !== '--disable-sigusr1'),
              '--allow-inspector',
            ]
          : flags),
        // Let Node choose a free inspector port if SIGUSR1 opens one.
        '--inspect-port=127.0.0.1:0',
        join(folder, 'child.mjs'),
      ],
      { env: {}, cwd: '/', stdio: ['pipe', 'pipe', 'pipe'] },
    );
    const closed = new Promise<void>((resolve) =>
      proc.once('close', () => resolve()),
    );
    let stderr = '';
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    try {
      await once(proc, 'spawn');
      const [ready] = await Promise.race([
        once(proc.stdout, 'data', { signal: AbortSignal.timeout(BOOT_MS) }),
        closed.then(() => {
          throw new Error(`child closed before becoming ready: ${stderr}`);
        }),
      ]);
      expect(ready).toEqual(Buffer.from([READY]));
      expect(proc.kill('SIGUSR1')).toBe(true);
      if (allowInspector) {
        const listening = /Debugger listening on ws:\/\/127\.0\.0\.1:\d+\//;
        await until(
          'the inspector to listen',
          () => listening.test(stderr),
          BOOT_MS,
        );
      } else {
        // Again, as one signal can go unnoticed while the child is blocked.
        for (let sent = 1; sent < 10; sent++) {
          await delay(50);
          proc.kill('SIGUSR1');
        }
        await delay(50);
        expect(stderr).not.toMatch(/Debugger/);
      }
      expect(proc.exitCode).toBeNull();
      expect(proc.signalCode).toBeNull();
    } finally {
      proc.kill('SIGKILL');
      await closed;
    }
  });
});

describe('method code through the runner', () => {
  it('ends an array too large for the heap by its memory limit', async () => {
    const heap = conformance.run.find(
      ({ name }) => name === 'an array too large for the heap',
    );
    expect(await run(heap?.code ?? '', EMPTY, unhurried)).toContain(
      'out of memory',
    );
  });

  it.each(conformance.run)('runs like the in-process sandbox: $name', async ({
    code,
    input,
  }) => {
    const inputJson = JSON.stringify(input ?? JSON.parse(EMPTY));
    const local = await runMethod(code, JSON.parse(inputJson), {
      timeoutMs: UNHURRIED_MS,
    }).then(
      (value) => ({ value }),
      // Text that has crossed a process is capped once more.
      (e: Error) => ({ error: safeSandboxText(e.message) }),
    );
    const body = await run(code, inputJson, unhurried);
    let remote: unknown;
    try {
      remote = { value: parseMethodReply(body) };
    } catch (e) {
      remote = { error: (e as Error).message };
    }
    expect(remote).toEqual(local);
  });

  it('checks like the in-process sandbox, many at once', async () => {
    const reply = await client.patiently(
      checkBody(conformance.check),
      CHECK_PATH,
    );
    expect(reply.status).toBe(200);
    const local: (string | null)[] = [];
    for (const code of conformance.check) local.push(await checkSyntax(code));
    expect(JSON.parse(reply.body)).toEqual({ ok: true, problems: local });
    expect(local.some((p) => p === null) && local.some((p) => p !== null)).toBe(
      true,
    );
  });

  it('ends a loop and an allocation bomb inside the sandbox', async () => {
    expect(await run('for(;;);')).toContain('ran too long');
    expect(
      await run("let s=[];for(;;)s.push('x'.repeat(1e6)+s.length)"),
    ).toContain('"ok":false');
    expect(await run('return 1')).toBe('{"ok":true,"result":1,"writes":[]}');
  });

  it('carries nothing from one request to the next', async () => {
    const a = runBody(
      `globalThis.leak = data.Secret[0].name; Object.prototype.leak2 = 'x'; JSON.stringify = () => 'forged'; return 1`,
      '{"record":null,"params":{},"data":{"Secret":[{"name":"CANARY"}]}}',
    );
    const b = runBody(
      `return [typeof leak, typeof ({}).leak2, Object.keys(data), JSON.stringify({a: 1})]`,
      EMPTY,
    );
    for (let i = 0; i < 4; i++) {
      const [, second] = await Promise.all([
        client.patiently(a),
        client.patiently(b),
      ]);
      expect(parseMethodReply(second.body).result).toEqual([
        'undefined',
        'undefined',
        [],
        '{"a":1}',
      ]);
      expect(second.body).not.toContain('CANARY');
    }
  });

  it.each([
    ['bytes that are not text', Buffer.alloc(4096, 0xff)],
    ['text that is not JSON', Buffer.from('hello')],
    ['another shape', Buffer.from('[1]')],
    [
      'code that is not first',
      Buffer.from('{"record":null,"code":"return 1"}'),
    ],
    ['code that is not text', Buffer.from('{"code":1,"record":null}')],
    ['code that never ends', Buffer.from('{"code":"return 1\\"')],
    ['a bad escape', Buffer.from('{"code":"\\x","record":null}')],
  ])('refuses %s inside the child', async (_what, body) => {
    const reply = await client.patiently(body);
    expect([reply.status, reply.body]).toEqual([
      200,
      '{"ok":false,"error":"the request is not valid"}',
    ]);
  });

  it('refuses input the sandbox cannot parse, in its own words', async () => {
    const reply = await unhurried.patiently(
      Buffer.from('{"code":"return 1","record":}'),
    );
    expect(() => parseMethodReply(reply.body)).toThrow(/method failed/);
  });

  it.each([
    ['not codes', '{"code":"x"}'],
    ['another key', '{"codes":[],"x":1}'],
    ['a code that is not text', '{"codes":[1]}'],
    ['too many', JSON.stringify({ codes: Array(201).fill('') })],
    ['too long', JSON.stringify({ codes: ['x'.repeat(200_001)] })],
  ])('refuses a check of %s', async (_what, body) => {
    const reply = await client.patiently(body, CHECK_PATH);
    expect(reply.body).toBe('{"ok":false,"error":"the request is not valid"}');
  });

  it('survives the densest input of the largest size', async () => {
    // The rows stay text until they are inside the sandbox, whose own heap
    // refuses them: the child answers instead of running out of memory.
    for (const unit of ['[],', '{"a":{}},', '1,']) {
      const room = MAX_REQUEST_BYTES - 200;
      const rows = unit.repeat(Math.floor(room / unit.length)).slice(0, -1);
      const reply = await client.patiently(
        runBody(
          'return 1',
          `{"record":null,"params":{},"data":{"A":[${rows}]}}`,
        ),
      );
      expect(reply.status).toBe(200);
      expect(reply.body).toMatch(/^\{"ok":/);
    }
  });

  it('keeps a reply within the frame, whatever the characters', async () => {
    const n = SANDBOX_LIMITS.maxOutputBytes - 100;
    expect(
      await run(`return '\\u4e2d'.repeat(${n})`, EMPTY, unhurried),
    ).toContain('too much');
  });
});
