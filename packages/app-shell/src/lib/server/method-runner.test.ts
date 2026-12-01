// The cloud profile's method runner settings (S3, refs #5597): a URL that
// cannot be honoured stops the server, no setting ever selects the in-process
// sandbox, and no value is echoed.
import { generateKeyPairSync } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { refusedMethodExecutor } from '../../engine/index.ts';

let profile: 'cloud' | 'local' = 'cloud';
vi.mock('./host.ts', () => ({
  shellProfile: async () => profile,
  brokerPoolSlots: () => 10,
}));

const {
  cloudMethodExecutor,
  drainMethodRunner,
  installMethodRunner,
  methodRunnerMetrics,
  remoteExecutorFromEnv,
  resetMethodRunnerWarning,
} = await import('./method-runner.ts');

const pkcs8 = () =>
  generateKeyPairSync('ed25519')
    .privateKey.export({ format: 'der', type: 'pkcs8' })
    .toString('base64url');

const good = (): NodeJS.ProcessEnv => ({
  SMRT_APP_SHELL_METHOD_RUNNER_URL: 'http://method-runner.svc:8080',
  SMRT_APP_SHELL_METHOD_RUNNER_AUDIENCE: 'runner.prod',
  SMRT_APP_SHELL_METHOD_RUNNER_KEYS: `k1:${pkcs8()}`,
});
const quiet = () => {};

afterEach(() => {
  profile = 'cloud';
  resetMethodRunnerWarning();
});

describe('cloud settings', () => {
  it('no URL: methods are refused, the server starts, one warning', async () => {
    const lines: string[] = [];
    await installMethodRunner({}, (l) => lines.push(l));
    await installMethodRunner({}, (l) => lines.push(l));
    expect(cloudMethodExecutor()).toBe(refusedMethodExecutor);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]).event).toBe('method_runner_not_configured');
    expect(methodRunnerMetrics()).toBeNull();
    expect(await drainMethodRunner()).toBe(0);
  });

  it('a complete setting installs the remote executor', async () => {
    await installMethodRunner(good(), quiet);
    const ex = cloudMethodExecutor();
    expect(ex.kind).toBe('remote');
    expect(ex.slots).toBeDefined();
    expect(methodRunnerMetrics()).toMatchObject({ calls: 0 });
  });

  it('two keys, the second chosen to sign; slots from settings', () => {
    const env = {
      ...good(),
      SMRT_APP_SHELL_METHOD_RUNNER_KEYS: `k1:${pkcs8()},k2:${pkcs8()}`,
      SMRT_APP_SHELL_METHOD_RUNNER_KEY_ID: 'k2',
      SMRT_APP_SHELL_METHOD_RUNNER_SLOTS: '3',
    };
    expect(remoteExecutorFromEnv(env, quiet).slots.limits.total).toBe(3);
  });

  it('never takes more than half the shared connection pool', () => {
    const lines: string[] = [];
    const env = { ...good(), SMRT_APP_SHELL_METHOD_RUNNER_SLOTS: '9' };
    const ex = remoteExecutorFromEnv(
      env,
      (l) => lines.push(l),
      () => 6,
    );
    expect(ex.slots.limits.total).toBe(3);
    const clamped = lines
      .map((l) => JSON.parse(l))
      .find((l) => l.event === 'method_runner_slots_clamped');
    expect(clamped).toMatchObject({ wanted: 9, slots: 3 });
    // A pool of 1 still leaves one run.
    expect(
      remoteExecutorFromEnv(good(), quiet, () => 1).slots.limits.total,
    ).toBe(1);
    expect(
      remoteExecutorFromEnv(good(), quiet, () => 10).slots.limits.total,
    ).toBe(2);
  });

  const refuse: [string, (e: NodeJS.ProcessEnv) => void, RegExp][] = [
    [
      'no audience',
      (e) => delete e.SMRT_APP_SHELL_METHOD_RUNNER_AUDIENCE,
      /AUDIENCE is required/,
    ],
    [
      'no keys',
      (e) => delete e.SMRT_APP_SHELL_METHOD_RUNNER_KEYS,
      /KEYS is required/,
    ],
    [
      'a key that is not a key',
      (e) => (e.SMRT_APP_SHELL_METHOD_RUNNER_KEYS = 'k1:AAAA'),
      /KEYS is not valid/,
    ],
    [
      'a key that is not Ed25519',
      (e) => {
        e.SMRT_APP_SHELL_METHOD_RUNNER_KEYS = `k1:${generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url').slice(0, 200)}`;
      },
      /KEYS is not valid/,
    ],
    [
      'no id',
      (e) => (e.SMRT_APP_SHELL_METHOD_RUNNER_KEYS = pkcs8()),
      /KEYS is not valid/,
    ],
    [
      'three keys',
      (e) =>
        (e.SMRT_APP_SHELL_METHOD_RUNNER_KEYS = `a:${pkcs8()},b:${pkcs8()},c:${pkcs8()}`),
      /KEYS is not valid/,
    ],
    [
      'an unknown active key id',
      (e) => (e.SMRT_APP_SHELL_METHOD_RUNNER_KEY_ID = 'nope'),
      /KEY_ID is not valid/,
    ],
    [
      'slots zero',
      (e) => (e.SMRT_APP_SHELL_METHOD_RUNNER_SLOTS = '0'),
      /SLOTS is not valid/,
    ],
    [
      'slots not a number',
      (e) => (e.SMRT_APP_SHELL_METHOD_RUNNER_SLOTS = 'many'),
      /SLOTS is not valid/,
    ],
    [
      'a URL with a path',
      (e) => (e.SMRT_APP_SHELL_METHOD_RUNNER_URL = 'http://x/y'),
      /not valid/,
    ],
    [
      'a URL that is not one',
      (e) => (e.SMRT_APP_SHELL_METHOD_RUNNER_URL = 'runner'),
      /not valid/,
    ],
    [
      'a URL with credentials',
      (e) => (e.SMRT_APP_SHELL_METHOD_RUNNER_URL = 'http://a:b@x'),
      /not valid/,
    ],
    [
      'an audience with a space',
      (e) => (e.SMRT_APP_SHELL_METHOD_RUNNER_AUDIENCE = 'a b'),
      /not valid/,
    ],
  ];
  for (const [name, change, message] of refuse)
    it(`a URL with ${name} stops the server, naming the setting and no value`, async () => {
      const env = good();
      change(env);
      const secret = env.SMRT_APP_SHELL_METHOD_RUNNER_KEYS ?? '';
      const e = await installMethodRunner(env, quiet).then(
        () => null,
        (x: Error) => x,
      );
      expect(e).toBeInstanceOf(Error);
      expect(e?.message).toMatch(message);
      if (secret.length > 20) expect(e?.message).not.toContain(secret.slice(3));
      // Nothing was installed: methods stay refused, never in-process.
      expect(cloudMethodExecutor()).toBe(refusedMethodExecutor);
    });

  it('the local profile ignores all of it', async () => {
    profile = 'local';
    await installMethodRunner(
      { SMRT_APP_SHELL_METHOD_RUNNER_URL: 'junk' },
      quiet,
    );
    expect(cloudMethodExecutor()).toBe(refusedMethodExecutor);
  });
});
