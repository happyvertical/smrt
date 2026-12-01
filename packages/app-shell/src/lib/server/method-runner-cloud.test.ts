// A running cloud shell end to end through the method runner settings (S3,
// refs #5597): `installMethodRunner` reads the environment, the shell's hosts
// run method code on the fake runner, and nothing runs in this process. SQLite
// app storage; the PostgreSQL server path has its own lane.
import { generateKeyPairSync } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  eventually,
  FakeRunner,
  okReply,
} from '../../../test-support/runner/fake-runner.ts';
import { METHOD_RUNNER_NOT_CONFIGURED } from '../../engine/index.ts';
import { hostOwner } from '../../test/engine-principal.ts';
import { type CloudHarness, openCloudShell } from './cloud-test-support.ts';
import { getHost } from './host.ts';
import {
  cloudMethodExecutor,
  drainMethodRunner,
  installMethodRunner,
  methodRunnerMetrics,
  resetMethodRunnerWarning,
} from './method-runner.ts';
import { runAs } from './owner.ts';

let cloud: CloudHarness | null = null;
let fake: FakeRunner | null = null;
afterEach(async () => {
  await cloud?.close();
  await fake?.stop();
  cloud = null;
  fake = null;
  resetMethodRunnerWarning();
});

const pair = generateKeyPairSync('ed25519');
const env = (url: string): NodeJS.ProcessEnv => ({
  SMRT_APP_SHELL_METHOD_RUNNER_URL: url,
  SMRT_APP_SHELL_METHOD_RUNNER_AUDIENCE: 'runner.test',
  SMRT_APP_SHELL_METHOD_RUNNER_KEYS: `k1:${pair.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url')}`,
});

async function open() {
  cloud = await openCloudShell({ methodExecutor: () => cloudMethodExecutor() });
  fake = new FakeRunner(new Map([['k1', pair.publicKey]]), 'runner.test');
  await fake.start();
  fake.script = (s) =>
    s.path === '/v1/check'
      ? { reply: JSON.stringify({ ok: true, problems: [null] }) }
      : {
          reply: okReply(7, [
            { op: 'create', model: 'Chore', data: { title: 'by runner' } },
          ]),
        };
  return { cloud, fake };
}

async function app(c: CloudHarness) {
  const host = await runAs(c.a, () => getHost());
  const run = (cmd: Parameters<typeof host.execute>[1]) =>
    host.execute(hostOwner(host), cmd, { author: 't', approved: true });
  await run({
    type: 'defineModel',
    name: 'Chore',
    fields: { title: { type: 'text' } },
  });
  return { host, run, owner: () => hostOwner(host) };
}

describe('a cloud shell with method runner settings', () => {
  it('without settings, methods are refused and records work', async () => {
    const { cloud: c } = await open();
    await installMethodRunner({}, () => {});
    const a = await app(c);
    await expect(
      a.run({
        type: 'addMethod',
        model: 'Chore',
        name: 'go',
        method: { description: 'x', code: 'return 1;' },
      } as never),
    ).rejects.toMatchObject({
      details: { code: METHOD_RUNNER_NOT_CONFIGURED },
    });
    await a.host.create(a.owner(), 'Chore', { title: 'ok' });
    expect(await a.host.list(a.owner(), 'Chore')).toHaveLength(1);
  });

  it('with settings, a method is checked and run on the runner, and writes apply', async () => {
    const { cloud: c, fake: f } = await open();
    await installMethodRunner(env(f.url), () => {});
    const a = await app(c);
    await a.run({
      type: 'addMethod',
      model: 'Chore',
      name: 'go',
      method: { description: 'x', code: 'return 7;' },
    } as never);
    const out = await a.host.runMethod(a.owner(), 'Chore', 'go');
    expect(out.result).toBe(7);
    expect(await a.host.list(a.owner(), 'Chore')).toHaveLength(1);
    expect(f.seen.map((s) => s.path)).toEqual(['/v1/check', '/v1/run']);
    expect(methodRunnerMetrics()).toMatchObject({
      answered: 2,
      unavailable: 0,
    });
  });

  it('a bad key stops the install and nothing falls back: methods stay refused', async () => {
    const { cloud: c, fake: f } = await open();
    await expect(
      installMethodRunner(
        { ...env(f.url), SMRT_APP_SHELL_METHOD_RUNNER_KEYS: 'k1:nope' },
        () => {},
      ),
    ).rejects.toThrow(/KEYS is not valid/);
    expect(cloudMethodExecutor().kind).toBe('refused');
    const a = await app(c);
    await expect(
      a.host.runMethod(a.owner(), 'Chore', 'go'),
    ).rejects.toBeDefined();
    expect(f.seen).toHaveLength(0);
  });

  it('after the shutdown drain, method calls are refused and none reaches the runner', async () => {
    const { cloud: c, fake: f } = await open();
    await installMethodRunner(env(f.url), () => {});
    const a = await app(c);
    await a.run({
      type: 'addMethod',
      model: 'Chore',
      name: 'go',
      method: { description: 'x', code: 'return 7;' },
    } as never);
    await drainMethodRunner(100);
    await eventually('idle', () => methodRunnerMetrics()?.inFlight === 0);
    const seen = f.seen.length;
    await expect(
      a.host.runMethod(a.owner(), 'Chore', 'go'),
    ).rejects.toMatchObject({
      code: 'unavailable',
    });
    expect(f.seen.length).toBe(seen);
  });
});
