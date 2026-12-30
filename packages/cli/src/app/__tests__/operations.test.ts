/**
 * `smrt app` operations end to end in-process (#3371): real filesystem,
 * real state/lock/lease files, real local storage custody from
 * `@happyvertical/smrt-app-runtime`, real web-launcher child process; the
 * package manager, `smrt db:migrate`, and owner-bootstrap seeding are
 * replaced with recorders so each failure can be forced.
 */

import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { type FileHandle, open } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  LocalRuntimeError,
  MIGRATION_FAILED_MESSAGE,
  prepareLocalDatabaseStorage,
  resolveLocalRuntimePaths,
  validateLocalDatabaseStorage,
  withOperationLock,
} from '@happyvertical/smrt-app-runtime';
import {
  clearCache,
  resolveApplicationRuntime,
  resolveEffectiveApplicationRuntime,
  type SmrtConfig,
} from '@happyvertical/smrt-config';
import { getDatabase } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runAppCommand } from '../cli.js';
import {
  AppCommandError,
  WINDOWS_OPERATOR_COPY_UNSUPPORTED_MESSAGE,
} from '../errors.js';
import {
  prepareApplicationStateRoot,
  resolveApplicationStateRoot,
  runtimeConfigurationFingerprint,
} from '../identity.js';
import {
  type AppCommandDependencies,
  type CommandRunner,
  resolveConfiguredRuntime,
} from '../runtime.js';
import {
  decryptSnapshot,
  type SnapshotKeyProvider,
} from '../snapshot-framing.js';

const TOKEN = 'bootstrap-token-must-never-print-0123456789';
const ROTATED_TOKEN = 'rotated-token-must-never-print-9876543210';
const DB_PASSWORD = 'pg-password-must-never-print';
const ENV_KEYS = [
  'SMRT_DATA_DIR',
  'XDG_STATE_HOME',
  'SMRT_APP_ID',
  'PORT',
  'HOST',
  'ORIGIN',
  'DATABASE_URL',
  'DATABASE_TYPE',
  'SMRT_OPEN_STUB',
  'SMRT_MAINTENANCE_MODE',
  'SMRT_ASSETS_DIR',
  'SMRT_AUTH_READINESS_MODULE',
  'SMRT_ASSETS_READINESS_MODULE',
  'SMRT_SECRETS_READINESS_MODULE',
  'SMRT_RUNTIME_PROFILE',
  'FAKE_HEALTH',
  'SMRT_FROM_DOTENV',
  'SMRT_SECRET_KEY',
] as const;

const saved: Record<string, string | undefined> = {};
const roots: string[] = [];
const children: number[] = [];

beforeEach(() => {
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  for (const key of ENV_KEYS) delete process.env[key];
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  for (const pid of children.splice(0)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Already gone.
    }
  }
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

interface Fixture {
  root: string;
  app: string;
  data: string;
  appId: string;
  stateRoot: () => string;
  output: { stdout: string[]; stderr: string[] };
  /** Lines the operator terminal received; null sink when not interactive. */
  terminal: string[];
  interactive: boolean;
  calls: {
    pm: Array<{ args: string[]; env?: NodeJS.ProcessEnv }>;
    smrt: Array<{ args: string[]; env?: NodeJS.ProcessEnv }>;
  };
  run(
    argv: string[],
    overrides?: Partial<AppCommandDependencies>,
  ): Promise<number>;
  stdoutJson(): unknown;
  stderrJson(): Record<string, unknown>;
  bootstrapStatus: { value: 'available' | 'claimed' };
  setProfile(profile: 'local' | 'self-hosted'): void;
}

function makeFixture(): Fixture {
  const root = realpathSync(
    mkdtempSync(join(realpathSync(tmpdir()), 'smrt-app-ops-')),
  );
  roots.push(root);
  const app = join(root, 'app');
  const data = join(root, 'data');
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'ops-app' }));
  process.env.SMRT_DATA_DIR = data;
  process.env.XDG_STATE_HOME = join(root, 'state-home');
  let profile: 'local' | 'self-hosted' = 'local';
  const output = { stdout: [] as string[], stderr: [] as string[] };
  const calls = {
    pm: [] as Array<{ args: string[]; env?: NodeJS.ProcessEnv }>,
    smrt: [] as Array<{ args: string[]; env?: NodeJS.ProcessEnv }>,
  };
  const terminal: string[] = [];
  const bootstrapStatus = { value: 'available' as 'available' | 'claimed' };
  const ok = {
    status: 0,
    stdout: '',
    stderr: '',
    pid: 0,
    output: [],
    signal: null,
  };
  const runPackageManager: CommandRunner = (args, options) => {
    calls.pm.push({ args, env: options?.env });
    return ok;
  };
  const runSmrt: CommandRunner = (args, options) => {
    calls.smrt.push({ args, env: options?.env });
    return ok;
  };
  const fixture: Fixture = {
    root,
    app,
    data,
    appId: 'ops-app',
    stateRoot: () =>
      resolveApplicationStateRoot({
        appId: 'ops-app',
        dataDirectory: data,
        sourceRoot: app,
      }),
    output,
    terminal,
    interactive: false,
    calls,
    bootstrapStatus,
    setProfile(next) {
      profile = next;
    },
    async run(argv, overrides = {}) {
      output.stdout.length = 0;
      output.stderr.length = 0;
      terminal.length = 0;
      return runAppCommand(argv, {
        cwd: app,
        io: {
          stdout: (text) => output.stdout.push(text),
          stderr: (text) => output.stderr.push(text),
          operatorTerminal: fixture.interactive
            ? (text) => terminal.push(text)
            : undefined,
        },
        dependencies: {
          resolveRuntime: async () =>
            resolveApplicationRuntime({ profile }) as never,
          runPackageManager,
          runSmrt,
          openBrowser: vi.fn(),
          sleep: () => new Promise((resolve) => setTimeout(resolve, 50)),
          runtime: {
            ...(await import('@happyvertical/smrt-app-runtime')),
            initializeLocalApplicationRuntime: fakeInitialize(
              bootstrapStatus,
            ) as never,
          },
          ...overrides,
        },
      });
    },
    stdoutJson() {
      return JSON.parse(output.stdout.join(''));
    },
    stderrJson() {
      return JSON.parse(output.stderr.join(''));
    },
  };
  return fixture;
}

/**
 * Stand-in for owner bootstrap seeding: real storage custody, the explicit
 * migration hook, and app-runtime's own migration-failure normalization.
 */
function fakeInitialize(status: { value: 'available' | 'claimed' }) {
  return async (options: {
    appId: string;
    dataDirectory?: string;
    sourceRoot?: string;
    prepareDatabase?: (db: unknown) => Promise<void>;
  }) => {
    await prepareLocalDatabaseStorage(options);
    if (options.prepareDatabase) {
      try {
        await options.prepareDatabase({});
      } catch (cause) {
        const failure = new LocalRuntimeError(
          'migration_failed',
          MIGRATION_FAILED_MESSAGE,
        );
        Object.defineProperty(failure, 'cause', { value: cause });
        throw failure;
      }
    }
    const close = vi.fn(async () => {});
    return {
      bootstrap:
        status.value === 'available'
          ? { token: TOKEN, expiresAt: new Date().toISOString() }
          : null,
      diagnostics: {},
      runtime: {
        db: { close },
        diagnostics: async () => ({ bootstrap: { status: status.value } }),
        rotateBootstrapInvitation: async (options?: {
          existingOwner?: boolean;
        }) => {
          if (
            Boolean(options?.existingOwner) !==
            (status.value === 'claimed')
          ) {
            throw new LocalRuntimeError(
              options?.existingOwner
                ? 'owner_unavailable'
                : 'bootstrap_claimed',
              'refused',
            );
          }
          return {
            token: ROTATED_TOKEN,
            expiresAt: '2026-01-01T00:10:00.000Z',
          };
        },
      },
    };
  };
}

function allOutput(fixture: Fixture): string {
  return [...fixture.output.stdout, ...fixture.output.stderr].join('');
}

const SNAPSHOT_CONTEXT = {
  accountId: 'account-1',
  deviceId: 'device-1',
  sequence: 3n,
};
const SNAPSHOT_KEY = Buffer.alloc(32, 7);
const SNAPSHOT_KEY_ID = 'ab'.repeat(16);

/** In-memory vault key custody double (#4797). */
const snapshotKeys: SnapshotKeyProvider = {
  async sealingKey() {
    return {
      ...SNAPSHOT_CONTEXT,
      generation: 1n,
      keyId: SNAPSHOT_KEY_ID,
      key: new Uint8Array(SNAPSHOT_KEY),
    };
  },
  async openingKey({ generation, keyId }) {
    return generation === 1n && keyId === SNAPSHOT_KEY_ID
      ? new Uint8Array(SNAPSHOT_KEY)
      : undefined;
  },
};

function expectNoLocks(fixture: Fixture): void {
  expect(existsSync(join(fixture.stateRoot(), 'operation.lock'))).toBe(false);
  expect(existsSync(join(fixture.stateRoot(), 'writer.lease'))).toBe(false);
}

/** Observe completed native directory flushes without replacing real I/O. */
async function observeDirectoryFlushes(root: string) {
  const path = join(root, 'directory-sync-probe');
  const probe = await open(path, 'wx', 0o600);
  const prototype = Object.getPrototypeOf(probe);
  const original = prototype.sync;
  await probe.close();
  rmSync(path);
  const completed = new Set<string>();
  const spy = vi.spyOn(prototype, 'sync').mockImplementation(async function (
    this: FileHandle,
  ) {
    const stat = await this.stat({ bigint: true });
    await original.call(this);
    if (stat.isDirectory()) completed.add(`${stat.dev}:${stat.ino}`);
  } as never);
  return {
    expectFlushed(path: string) {
      const stat = statSync(path, { bigint: true });
      expect(completed.has(`${stat.dev}:${stat.ino}`), path).toBe(true);
    },
    restore: () => spy.mockRestore(),
  };
}

async function freePort(): Promise<string> {
  const socket = createServer();
  await new Promise<void>((resolve) => socket.listen(0, '127.0.0.1', resolve));
  const address = socket.address();
  if (!address || typeof address === 'string') throw new Error('No port');
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  return String(address.port);
}

describe('runtime profile resolution (#3410 item 1)', () => {
  afterEach(() => {
    clearCache();
  });

  function withConfig(fixture: Fixture, source: string | null): void {
    if (source !== null) {
      writeFileSync(join(fixture.app, 'smrt.config.mjs'), source);
    }
  }

  it.each([
    ['a config with no runtime block', 'export default { knowledge: {} };\n'],
    ['no smrt.config at all', null],
  ])('defaults to the local profile for %s, as the web runtime does', async (_label, source) => {
    const fixture = makeFixture();
    withConfig(fixture, source);
    const runtime = await resolveConfiguredRuntime(fixture.app);
    expect(runtime.profile).toBe('local');
    expect(runtime).toEqual(resolveApplicationRuntime({ profile: 'local' }));
  });

  it('keeps an explicit profile and still fails closed on an invalid runtime block', async () => {
    // One fixture per config: Node caches an imported config module by URL.
    const explicit = makeFixture();
    withConfig(
      explicit,
      "export default { runtime: { profile: 'self-hosted' } };\n",
    );
    expect((await resolveConfiguredRuntime(explicit.app)).profile).toBe(
      'self-hosted',
    );
    const empty = makeFixture();
    withConfig(empty, 'export default { runtime: {} };\n');
    await expect(resolveConfiguredRuntime(empty.app)).rejects.toThrow(
      /must be local, self-hosted, or cloud/,
    );
    const bogus = makeFixture();
    withConfig(bogus, "export default { runtime: { profile: 'bogus' } };\n");
    await expect(resolveConfiguredRuntime(bogus.app)).rejects.toThrow(
      /Invalid application runtime profile/,
    );
  });

  it.each([
    'null',
    'false',
    '0',
    "''",
    "'local'",
    '[]',
    '42',
  ])('fails closed on a present runtime value that is not a runtime block (runtime: %s)', async (value) => {
    const fixture = makeFixture();
    withConfig(fixture, `export default { runtime: ${value} };\n`);
    await expect(resolveConfiguredRuntime(fixture.app)).rejects.toThrow(
      /Invalid application runtime profile/,
    );
  });

  it.each([
    ['null', null],
    ['false', false],
    ['0', 0],
    ["''", ''],
  ])('rejects runtime: %s with the shared resolver error the web runtime also throws (#3446)', async (literal, value) => {
    const fixture = makeFixture();
    withConfig(fixture, `export default { runtime: ${literal} };\n`);
    let expected = '';
    try {
      resolveEffectiveApplicationRuntime({
        runtime: value,
      } as unknown as SmrtConfig);
    } catch (error) {
      expected = (error as Error).message;
    }
    expect(expected).toMatch(/^Invalid application runtime profile/);
    await expect(resolveConfiguredRuntime(fixture.app)).rejects.toThrow(
      expected,
    );
  });

  it('treats an explicitly undefined runtime as absent', async () => {
    const fixture = makeFixture();
    withConfig(fixture, 'export default { runtime: undefined };\n');
    expect((await resolveConfiguredRuntime(fixture.app)).profile).toBe('local');
  });

  it('runs setup with the default resolver when the config declares no runtime', async () => {
    const fixture = makeFixture();
    withConfig(fixture, 'export default {};\n');
    expect(
      await fixture.run(['setup'], {
        resolveRuntime: resolveConfiguredRuntime,
      }),
      fixture.output.stderr.join(''),
    ).toBe(0);
    expect(fixture.stdoutJson()).toMatchObject({
      status: 'ready',
      profile: 'local',
    });
    expect(fixture.calls.smrt[0].env).toMatchObject({
      SMRT_RUNTIME_PROFILE: 'local',
      DATABASE_TYPE: 'sqlite',
    });
  });
});

describe('smrt app setup', () => {
  it('builds, migrates explicitly, and keeps the bootstrap token in private files only', async () => {
    const fixture = makeFixture();
    expect(await fixture.run(['setup'])).toBe(0);
    expect(fixture.stdoutJson()).toEqual({
      schemaVersion: 1,
      status: 'ready',
      profile: 'local',
      onboardingAvailable: true,
      onboardingRecovery: 'pnpm app:open',
      secretValuesIncluded: false,
    });
    expect(allOutput(fixture)).not.toContain(TOKEN);
    expect(fixture.calls.pm.map((call) => call.args)).toEqual([['build']]);
    expect(fixture.calls.smrt.map((call) => call.args)).toEqual([
      ['db:migrate'],
    ]);
    const paths = resolveLocalRuntimePaths({
      appId: fixture.appId,
      dataDirectory: fixture.data,
      sourceRoot: fixture.app,
    });
    expect(fixture.calls.smrt[0].env).toMatchObject({
      DATABASE_TYPE: 'sqlite',
      DATABASE_URL: paths.database,
      SMRT_ASSETS_DIR: paths.assets,
      SMRT_APP_ID: 'ops-app',
      HOST: '127.0.0.1',
    });
    const handoff = join(fixture.stateRoot(), 'onboarding.json');
    const launch = join(fixture.stateRoot(), 'onboarding-launch.html');
    expect(statSync(handoff).mode & 0o777).toBe(0o600);
    expect(statSync(launch).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(handoff, 'utf8'))).toEqual({
      schemaVersion: 1,
      url: `http://127.0.0.1:5173/setup?token=${TOKEN}`,
    });
    expect(statSync(fixture.data).mode & 0o777).toBe(0o700);
    expectNoLocks(fixture);
  });

  it.each([
    true,
    false,
  ])('requires explicit CLI-first enrollment for managed web startup (%s)', async (enroll) => {
    const fixture = makeFixture();
    const real = await import('@happyvertical/smrt-app-runtime');
    const { createFileVaultKeyStore } = await import(
      '@happyvertical/smrt-app-runtime/vault-key-store'
    );
    const vaultKeyStore = createFileVaultKeyStore(
      join(fixture.root, 'test-keys'),
    );
    let setupPepper: string | undefined;
    const runtime: AppCommandDependencies['runtime'] = {
      ...real,
      initializeLocalApplicationRuntime: async (options) => {
        const initialized = await real.initializeLocalApplicationRuntime({
          ...options,
          createSchema: true,
          vaultKeyStore,
        });
        setupPepper = initialized.runtime.getPasswordPolicy?.()?.pepper;
        return initialized;
      },
    };
    expect(
      await fixture.run(
        enroll ? ['setup', '--local-password-policy'] : ['setup'],
        { runtime },
      ),
    ).toBe(0);
    const reopen = () =>
      real.initializeLocalApplicationRuntime({
        appId: fixture.appId,
        dataDirectory: fixture.data,
        sourceRoot: fixture.app,
        localPasswordPolicy: { minLength: 20 },
        vaultKeyStore,
      });
    if (!enroll) {
      await expect(reopen()).rejects.toMatchObject({
        code: 'local_password_policy_unavailable',
      });
      expect(
        await fixture.run(['setup', '--local-password-policy'], { runtime }),
      ).toBe(1);
      expect(fixture.stderrJson().runtimeCode).toBe(
        'local_password_policy_unavailable',
      );
      return;
    }
    expect(Boolean(setupPepper)).toBe(true);
    expect(allOutput(fixture).includes(setupPepper ?? '')).toBe(false);
    const { runtime: web } = await reopen();
    try {
      expect(web.getPasswordPolicy?.()?.pepper === setupPepper).toBe(true);
      expect(web.getPasswordPolicy?.()?.minLength).toBe(20);
    } finally {
      await web.db.close?.();
    }
  });

  it('rejects a mistyped password opt-in before publishing an unconfigured seed', async () => {
    const fixture = makeFixture();
    expect(await fixture.run(['setup', '--local-password-polcy'])).toBe(1);
    expect(fixture.stderrJson().message).toContain('Usage: smrt app setup');
    expect(fixture.calls.pm).toHaveLength(0);
    expect(existsSync(fixture.data)).toBe(false);
  });

  it('prints the one-time URL to an interactive operator terminal only', async () => {
    const fixture = makeFixture();
    fixture.interactive = true;
    expect(await fixture.run(['setup'])).toBe(0);
    expect(fixture.terminal.join('')).toContain(
      `http://127.0.0.1:5173/setup?token=${TOKEN}`,
    );
    // Never in the stdout/stderr streams that may be logged.
    expect(allOutput(fixture)).not.toContain(TOKEN);
    expect(await fixture.run(['recover'])).toBe(0);
    expect(fixture.terminal.join('')).toContain(ROTATED_TOKEN);
    expect(allOutput(fixture)).not.toContain(ROTATED_TOKEN);
  });

  it('prints no URL when there is no interactive terminal', async () => {
    const fixture = makeFixture();
    expect(await fixture.run(['setup'])).toBe(0);
    expect(fixture.terminal).toEqual([]);
    expect(allOutput(fixture)).not.toContain(TOKEN);
  });

  it('removes the handoff once the owner has claimed the application', async () => {
    const fixture = makeFixture();
    await fixture.run(['setup']);
    fixture.bootstrapStatus.value = 'claimed';
    expect(await fixture.run(['setup'])).toBe(0);
    expect(fixture.stdoutJson()).toMatchObject({
      onboardingAvailable: false,
      onboardingRecovery: null,
    });
    expect(existsSync(join(fixture.stateRoot(), 'onboarding.json'))).toBe(
      false,
    );
  });

  it('reports migration_failed with the fixed message and stays retryable', async () => {
    const fixture = makeFixture();
    const failingSmrt: CommandRunner = () => {
      throw new AppCommandError(
        `migrate failed for postgresql://owner:${DB_PASSWORD}@db/app`,
      );
    };
    expect(await fixture.run(['setup'], { runSmrt: failingSmrt })).toBe(1);
    const envelope = fixture.stderrJson();
    expect(envelope).toEqual({
      schemaVersion: 1,
      status: 'error',
      code: 'operation-failed',
      runtimeCode: 'migration_failed',
      message: MIGRATION_FAILED_MESSAGE,
      recovery: 'Run pnpm app:doctor and follow its recovery instructions.',
      secretValuesIncluded: false,
    });
    expect(allOutput(fixture)).not.toContain(DB_PASSWORD);
    expect(allOutput(fixture)).not.toContain(TOKEN);
    expectNoLocks(fixture);
    expect(await fixture.run(['setup'])).toBe(0);
  });

  it('fails before initialization when the application build fails', async () => {
    const fixture = makeFixture();
    const initialize = vi.fn();
    const failingBuild: CommandRunner = () => {
      throw new AppCommandError('pnpm build failed with exit code 2.', 2);
    };
    expect(
      await fixture.run(['setup'], {
        runPackageManager: failingBuild,
        runtime: {
          ...(await import('@happyvertical/smrt-app-runtime')),
          initializeLocalApplicationRuntime: initialize as never,
        },
      }),
    ).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      'pnpm build failed with exit code 2.',
    );
    expect(initialize).not.toHaveBeenCalled();
    expectNoLocks(fixture);
  });

  it('refuses to run while another operation or writer holds the state root', async () => {
    const fixture = makeFixture();
    await fixture.run(['setup']);
    const buildsBefore = fixture.calls.pm.length;
    await withOperationLock(fixture.stateRoot(), 'backup', async () => {
      expect(await fixture.run(['setup'])).toBe(1);
      expect(fixture.stderrJson().message).toContain(
        'Another application operation is active',
      );
    });
    writeFileSync(
      join(fixture.stateRoot(), 'writer.lease'),
      `${JSON.stringify({ schemaVersion: 1, pid: process.ppid, instance: '0123456789abcdef0123456789abcdef' })}\n`,
    );
    expect(await fixture.run(['setup'])).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      `Another application writer is active (process ${process.ppid}).`,
    );
    expect(fixture.calls.pm).toHaveLength(buildsBefore);
  });

  it('runs the deployed setup without a lease and redacts the database URL', async () => {
    const fixture = makeFixture();
    fixture.setProfile('self-hosted');
    expect(await fixture.run(['setup'])).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      'self-hosted requires DATABASE_URL; copy the matching env example and configure providers.',
    );
    process.env.DATABASE_URL = `postgresql://owner:${DB_PASSWORD}@db.example/app`;
    expect(await fixture.run(['setup'])).toBe(0);
    expect(fixture.stdoutJson()).toMatchObject({
      profile: 'self-hosted',
      onboardingAvailable: false,
    });
    expect(fixture.calls.smrt.at(-1)?.env).toMatchObject({
      DATABASE_TYPE: 'postgres',
      HOST: '0.0.0.0',
    });
    const leakingSmrt: CommandRunner = () => {
      throw new Error(`connect ${process.env.DATABASE_URL} refused`);
    };
    expect(await fixture.run(['setup'], { runSmrt: leakingSmrt })).toBe(1);
    expect(allOutput(fixture)).not.toContain(DB_PASSWORD);
    expect(fixture.stderrJson().message).toContain('[redacted]');
  });
});

describe('smrt app recover / open / install', () => {
  it('rotates the invitation into the private handoff (local only)', async () => {
    const fixture = makeFixture();
    await fixture.run(['setup']);
    expect(await fixture.run(['recover'])).toBe(0);
    expect(fixture.stdoutJson()).toEqual({
      schemaVersion: 1,
      status: 'ready',
      onboardingAvailable: true,
      recovery: 'Run pnpm app:start, then pnpm app:open.',
      secretValuesIncluded: false,
    });
    expect(allOutput(fixture)).not.toContain(ROTATED_TOKEN);
    expect(
      readFileSync(join(fixture.stateRoot(), 'onboarding.json'), 'utf8'),
    ).toContain(ROTATED_TOKEN);
    fixture.setProfile('self-hosted');
    expect(await fixture.run(['recover'])).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      'app:recover is local-profile only; run the production Node build or container for deployed profiles.',
    );
  });

  function mountOwnerLink(fixture: Fixture): void {
    const route = join(fixture.app, 'src/routes/api/_runtime/owner-link');
    mkdirSync(route, { recursive: true });
    writeFileSync(join(route, '+server.ts'), '');
  }

  it('prints a sign-in link for an existing owner on the terminal only', async () => {
    const fixture = makeFixture();
    fixture.interactive = true;
    await fixture.run(['setup']);
    fixture.bootstrapStatus.value = 'claimed';
    mountOwnerLink(fixture);
    expect(await fixture.run(['recover'])).toBe(0);
    expect(fixture.terminal.join('')).toContain(
      `http://127.0.0.1:5173/api/_runtime/owner-link?token=${ROTATED_TOKEN}`,
    );
    expect(fixture.stdoutJson()).toEqual({
      schemaVersion: 1,
      status: 'ready',
      onboardingAvailable: false,
      recovery:
        'Run pnpm app:start, then open the sign-in link shown on this terminal.',
      secretValuesIncluded: false,
    });
    expect(allOutput(fixture)).not.toContain(ROTATED_TOKEN);
    // Nothing on disk: neither this link nor the spent setup handoff.
    for (const file of readdirSync(fixture.root, { recursive: true })) {
      const path = join(fixture.root, String(file));
      if (statSync(path).isFile()) {
        expect(readFileSync(path, 'utf8'), path).not.toContain(ROTATED_TOKEN);
      }
    }
    expect(existsSync(join(fixture.stateRoot(), 'onboarding.json'))).toBe(
      false,
    );
    expectNoLocks(fixture);
  });

  it('recovers the owner it names, with the owner tenant it is told', async () => {
    const fixture = makeFixture();
    fixture.interactive = true;
    fixture.bootstrapStatus.value = 'claimed';
    mountOwnerLink(fixture);
    const real = await import('@happyvertical/smrt-app-runtime');
    const initialize = fakeInitialize(fixture.bootstrapStatus);
    const seen: unknown[] = [];
    const runtime = {
      ...real,
      initializeLocalApplicationRuntime: async (
        options: Parameters<typeof initialize>[0],
      ) => {
        const initialized = await initialize(options);
        const { rotateBootstrapInvitation } = initialized.runtime;
        initialized.runtime.rotateBootstrapInvitation = async (choice) => {
          seen.push((options as { ownerTenant?: unknown }).ownerTenant, choice);
          return rotateBootstrapInvitation(choice);
        };
        return initialized;
      },
    } as never;
    const args = ['recover', '--user-id', 'u-1', '--owner-tenant=workspace'];
    expect(await fixture.run(args, { runtime })).toBe(0);
    expect(seen).toEqual([
      { slug: 'workspace' },
      { existingOwner: true, userId: 'u-1' },
    ]);

    for (const wrong of [
      ['--user-id'],
      ['--user-id='],
      ['--email', 'x'],
      ['x'],
    ]) {
      expect(await fixture.run(['recover', ...wrong], { runtime })).toBe(1);
      expect(fixture.stderrJson().message).toContain('Usage: smrt app recover');
    }
    // Nobody to name before setup.
    fixture.bootstrapStatus.value = 'available';
    expect(await fixture.run(args, { runtime })).toBe(1);
    expect(fixture.stderrJson().message).toContain('no owner yet');
    expect(seen).toHaveLength(2);
    expectNoLocks(fixture);
  });

  it('releases the writer lease when closing the database fails', async () => {
    const fixture = makeFixture();
    const real = await import('@happyvertical/smrt-app-runtime');
    const initialize = fakeInitialize(fixture.bootstrapStatus);
    const runtime = {
      ...real,
      initializeLocalApplicationRuntime: async (
        options: Parameters<typeof initialize>[0],
      ) => {
        const initialized = await initialize(options);
        initialized.runtime.db.close.mockRejectedValue(new Error('close'));
        return initialized;
      },
    } as never;
    expect(await fixture.run(['recover'], { runtime })).toBe(1);
    expectNoLocks(fixture);
  });

  it('uses a configured loopback origin for the sign-in link', async () => {
    const fixture = makeFixture();
    fixture.interactive = true;
    fixture.bootstrapStatus.value = 'claimed';
    mountOwnerLink(fixture);
    vi.stubEnv('ORIGIN', 'http://localhost:4100');
    try {
      expect(await fixture.run(['recover'])).toBe(0);
      expect(fixture.terminal.join('')).toContain(
        'http://localhost:4100/api/_runtime/owner-link?token=',
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('refuses owner sign-in recovery without a terminal, the route, or the writer lease', async () => {
    const fixture = makeFixture();
    fixture.bootstrapStatus.value = 'claimed';
    mountOwnerLink(fixture);
    expect(await fixture.run(['recover'])).toBe(1);
    expect(fixture.stderrJson().message).toContain('interactive terminal');

    fixture.interactive = true;
    rmSync(join(fixture.app, 'src/routes/api'), { recursive: true });
    expect(await fixture.run(['recover'])).toBe(1);
    expect(fixture.stderrJson().message).toContain(
      'src/routes/api/_runtime/owner-link/+server.ts',
    );

    mountOwnerLink(fixture);
    const lease = join(fixture.stateRoot(), 'writer.lease');
    writeFileSync(
      lease,
      `${JSON.stringify({ schemaVersion: 1, pid: process.ppid, instance: '0123456789abcdef0123456789abcdef' })}\n`,
    );
    expect(await fixture.run(['recover'])).toBe(1);
    expect(fixture.stderrJson().message).toContain(
      'Another application writer is active',
    );
    rmSync(lease);
    fixture.setProfile('self-hosted');
    expect(await fixture.run(['recover'])).toBe(1);
    expect(fixture.terminal).toEqual([]);
    expect(allOutput(fixture)).not.toContain(ROTATED_TOKEN);
  });

  it('opens the private launch file and discards a tampered handoff', async () => {
    const fixture = makeFixture();
    await fixture.run(['setup']);
    const stub = join(fixture.root, 'opened.txt');
    process.env.SMRT_OPEN_STUB = stub;
    const realOpener = (await import('../runtime.js')).createBrowserOpener(
      fixture.app,
    );
    expect(await fixture.run(['open'], { openBrowser: realOpener })).toBe(0);
    expect(fixture.stdoutJson()).toEqual({
      schemaVersion: 1,
      status: 'opened',
      url: 'http://127.0.0.1:5173/',
      serverRunning: false,
    });
    expect(readFileSync(stub, 'utf8').trim()).toBe(
      pathToFileURL(join(fixture.stateRoot(), 'onboarding-launch.html')).href,
    );
    expect(allOutput(fixture)).not.toContain(TOKEN);

    writeFileSync(
      join(fixture.stateRoot(), 'onboarding.json'),
      JSON.stringify({
        schemaVersion: 1,
        url: 'http://evil.example/setup?token=x',
      }),
      { mode: 0o600 },
    );
    expect(await fixture.run(['open'], { openBrowser: realOpener })).toBe(0);
    expect(readFileSync(stub, 'utf8').trim()).toBe('http://127.0.0.1:5173/');
    expect(existsSync(join(fixture.stateRoot(), 'onboarding.json'))).toBe(
      false,
    );
    expect(
      existsSync(join(fixture.stateRoot(), 'onboarding-launch.html')),
    ).toBe(false);
  });

  it('prints help instead of opening the browser for app open --help', async () => {
    const fixture = makeFixture();
    const openBrowser = vi.fn();
    for (const flag of ['--help', '-h']) {
      expect(await fixture.run(['open', flag], { openBrowser })).toBe(0);
      expect(fixture.output.stdout.join('')).toContain('Usage: smrt app');
    }
    expect(openBrowser).not.toHaveBeenCalled();
  });

  it('follows the live server to the port it really bound', async () => {
    const fixture = makeFixture();
    await fixture.run(['setup']);
    const openBrowser = vi.fn();
    const probed: string[] = [];
    const fetchLive = (async (input: URL | string) => {
      const url = new URL(String(input));
      probed.push(url.port);
      if (url.port === '5174') {
        return new Response(JSON.stringify({ application: 'ops-app' }), {
          status: 200,
        });
      }
      // 5173 is held by a different application.
      if (url.port === '5173') {
        return new Response(JSON.stringify({ application: 'other-app' }), {
          status: 200,
        });
      }
      throw new Error('ECONNREFUSED');
    }) as typeof fetch;
    expect(await fixture.run(['open'], { openBrowser, fetch: fetchLive })).toBe(
      0,
    );
    expect(probed.slice(0, 2)).toEqual(['5173', '5174']);
    expect(fixture.stdoutJson()).toEqual({
      schemaVersion: 1,
      status: 'opened',
      url: 'http://127.0.0.1:5174/',
      serverRunning: true,
    });
    const launch = readFileSync(
      join(fixture.stateRoot(), 'onboarding-launch.html'),
      'utf8',
    );
    expect(launch).toContain('127.0.0.1:5174/setup');
    expect(allOutput(fixture)).not.toContain(TOKEN);
  });

  it('keeps the configured port and reports the server as not running', async () => {
    const fixture = makeFixture();
    const refused = (async () => {
      throw new Error('ECONNREFUSED');
    }) as typeof fetch;
    expect(await fixture.run(['open'], { fetch: refused })).toBe(0);
    expect(fixture.stdoutJson()).toEqual({
      schemaVersion: 1,
      status: 'opened',
      url: 'http://127.0.0.1:5173/',
      serverRunning: false,
    });
  });

  it('refuses install and start on a deployed profile before taking the lock', async () => {
    const fixture = makeFixture();
    fixture.setProfile('self-hosted');
    for (const operation of ['install', 'start', 'stop']) {
      expect(await fixture.run([operation])).toBe(1);
      expect(fixture.stderrJson().message).toBe(
        `app:${operation} is local-profile only; run the production Node build or container for deployed profiles.`,
      );
    }
    expect(fixture.calls.pm).toHaveLength(0);
  });
});

/** A fake production build whose health endpoint is driven by the test. */
function writeFakeBuild(app: string, body = '', prefix = ''): void {
  mkdirSync(join(app, 'build'), { recursive: true });
  writeFileSync(
    join(app, 'build', 'index.js'),
    body ||
      `${prefix}
      import { createServer } from 'node:http';
      import { writeFileSync } from 'node:fs';
      writeFileSync('observed.json', JSON.stringify({ origin: process.env.ORIGIN, operation: process.env.SMRT_OPERATION_INSTANCE ?? null, argv: process.argv.slice(1) }));
      const health = JSON.parse(process.env.FAKE_HEALTH || '{}');
      createServer((request, response) => {
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ status: 'ready', application: process.env.SMRT_APP_ID, instance: health.instance ?? process.env.SMRT_PROCESS_INSTANCE, configuration: health.configuration }));
      }).listen(Number(process.env.PORT), process.env.HOST);
    `,
  );
}

function expectedFingerprint(fixture: Fixture, port: string, origin?: string) {
  const paths = resolveLocalRuntimePaths({
    appId: fixture.appId,
    dataDirectory: fixture.data,
    sourceRoot: fixture.app,
  });
  return runtimeConfigurationFingerprint(
    resolveApplicationRuntime({ profile: 'local' }),
    {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: port,
      ORIGIN: origin ?? `http://127.0.0.1:${port}/`,
      DATABASE_URL: paths.database,
    },
  );
}

describe('smrt app start / stop', () => {
  it.each([
    undefined,
    'https://trusted.example',
  ])('starts the launcher, proves identity, and stops it (ORIGIN %s)', async (origin) => {
    const fixture = makeFixture();
    const port = await freePort();
    process.env.PORT = port;
    if (origin) process.env.ORIGIN = origin;
    writeFakeBuild(fixture.app);
    process.env.FAKE_HEALTH = JSON.stringify({
      configuration: expectedFingerprint(fixture, port, origin),
    });
    expect(await fixture.run(['start'])).toBe(0);
    const started = fixture.stdoutJson() as { status: string; pid: number };
    expect(started.status).toBe('started');
    children.push(started.pid);
    const observed = JSON.parse(
      readFileSync(join(fixture.app, 'observed.json'), 'utf8'),
    );
    expect(observed.origin).toBe(origin ?? `http://127.0.0.1:${port}/`);
    expect(observed.operation).toMatch(/^[a-f0-9]{32}$/);
    const command = spawnSync(
      'ps',
      ['-p', String(started.pid), '-o', 'command='],
      {
        encoding: 'utf8',
      },
    ).stdout;
    expect(command).toContain('smrt-web.mjs --smrt-instance=');
    const record = join(fixture.stateRoot(), 'app.pid');
    expect(statSync(record).mode & 0o777).toBe(0o600);

    expect(await fixture.run(['start'])).toBe(0);
    expect(fixture.stdoutJson()).toEqual({
      schemaVersion: 1,
      status: 'running',
      pid: started.pid,
    });

    expect(await fixture.run(['stop'])).toBe(0);
    expect(fixture.stdoutJson()).toEqual({
      schemaVersion: 1,
      status: 'stopped',
      pid: started.pid,
    });
    expect(existsSync(record)).toBe(false);
    expect(() => process.kill(started.pid, 0)).toThrow();
    expect(await fixture.run(['stop'])).toBe(0);
    expect(fixture.stdoutJson()).toEqual({
      schemaVersion: 1,
      status: 'stopped',
    });
    expectNoLocks(fixture);
  });

  it('kills a server that never proves this instance and removes its record', async () => {
    const fixture = makeFixture();
    const port = await freePort();
    process.env.PORT = port;
    writeFakeBuild(fixture.app);
    process.env.FAKE_HEALTH = JSON.stringify({
      instance: 'ffffffffffffffffffffffffffffffff',
      configuration: expectedFingerprint(fixture, port),
    });
    expect(await fixture.run(['start'])).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      `The application did not become ready at http://127.0.0.1:${port}/.`,
    );
    expect(existsSync(join(fixture.stateRoot(), 'app.pid'))).toBe(false);
    expectNoLocks(fixture);
  });

  it('reports a launcher that exits before becoming ready', async () => {
    const fixture = makeFixture();
    process.env.PORT = await freePort();
    writeFakeBuild(fixture.app, 'process.exit(3);\n');
    expect(await fixture.run(['start'])).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      'The application process exited before becoming ready.',
    );
    expect(existsSync(join(fixture.stateRoot(), 'app.pid'))).toBe(false);
  });

  it('keeps a bounded, redacted tail of the launcher output in the failure envelope (#3410 item 4)', async () => {
    const fixture = makeFixture();
    process.env.PORT = await freePort();
    const secretKey = 'secret-key-value-must-never-print';
    process.env.SMRT_SECRET_KEY = secretKey;
    writeFakeBuild(
      fixture.app,
      `
      for (let line = 0; line < 4000; line += 1) console.log('startup noise ' + line);
      console.error('Error: connect ECONNREFUSED postgres://smrt:${DB_PASSWORD}@db.internal/app');
      console.error('loaded key ' + process.env.SMRT_SECRET_KEY);
      console.error('GET /setup?token=${TOKEN}');
      console.error('Authorization: Bearer ${TOKEN}');
      console.error("Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@happyvertical/sql'");
      process.exit(3);
      `,
    );
    expect(await fixture.run(['start'])).toBe(1);
    const envelope = fixture.stderrJson();
    expect(envelope.message).toBe(
      'The application process exited before becoming ready.',
    );
    expect(envelope.secretValuesIncluded).toBe(false);
    const output = envelope.output as string;
    expect(Buffer.byteLength(output)).toBeLessThanOrEqual(8 * 1024);
    expect(output).toContain('ERR_MODULE_NOT_FOUND');
    // Exact text depends on the runner's env: Vitest's BASE_URL=/ is a
    // short secret-named value, so strict redaction also masks each `/`.
    expect(output).toMatch(/postgres:.*\[redacted\]@db\.internal/);
    expect(output).toContain('loaded key [redacted]');
    expect(output).toContain('?token=[redacted]');
    expect(output).toContain('Bearer [redacted]');
    // Bounded to the tail: the first lines of noise are gone.
    expect(output).not.toContain('startup noise 0\n');
    const everything = allOutput(fixture);
    for (const secret of [DB_PASSWORD, secretKey, TOKEN]) {
      expect(everything).not.toContain(secret);
    }
    const log = join(fixture.stateRoot(), 'app.log');
    expect(envelope.logFile).toBe(log);
    expect(statSync(log).mode & 0o777).toBe(0o600);
    expect(existsSync(join(fixture.stateRoot(), 'app.pid'))).toBe(false);
  });

  it('redacts short secret values and short bearer tokens from the captured output (#3410 item 4, review F1)', async () => {
    const fixture = makeFixture();
    process.env.PORT = await freePort();
    process.env.SMRT_SECRET_KEY = 'abc123';
    writeFakeBuild(
      fixture.app,
      `
      console.error('loaded key ' + process.env.SMRT_SECRET_KEY);
      console.error('SMRT_SECRET_KEY=' + process.env.SMRT_SECRET_KEY);
      console.error('Authorization: Bearer x7k2');
      process.exit(4);
      `,
    );
    expect(await fixture.run(['start'])).toBe(1);
    const envelope = fixture.stderrJson();
    expect(envelope.secretValuesIncluded).toBe(false);
    const output = envelope.output as string;
    expect(output).toContain('loaded key [redacted]');
    expect(output).toContain('SMRT_SECRET_KEY=[redacted]');
    expect(output).toContain('Bearer [redacted]');
    const everything = allOutput(fixture);
    expect(everything).not.toContain('abc123');
    expect(everything).not.toContain('x7k2');
  });

  it('masks credentials an env value only partly matches in the captured output (#3410 item 4, review G1/G2)', async () => {
    const fixture = makeFixture();
    process.env.PORT = await freePort();
    const saved = {
      SMRT_TOKEN: process.env.SMRT_TOKEN,
      BASE_URL: process.env.BASE_URL,
    };
    process.env.SMRT_TOKEN = 'abcdefgh';
    process.env.BASE_URL = 'postgres://smrt';
    try {
      writeFakeBuild(
        fixture.app,
        `
        console.error('Authorization: Bearer abcdefghXYZ123');
        console.error('connect postgres://smrt:${DB_PASSWORD}@db/app');
        process.exit(5);
        `,
      );
      expect(await fixture.run(['start'])).toBe(1);
      const envelope = fixture.stderrJson();
      expect(envelope.secretValuesIncluded).toBe(false);
      expect(envelope.output).toContain('Bearer [redacted]');
      const everything = allOutput(fixture);
      for (const secret of ['abcdefgh', 'XYZ123', DB_PASSWORD]) {
        expect(everything).not.toContain(secret);
      }
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it('keeps a one-character secret masked once, markers intact, within the bound (#3410 item 4, review H1)', async () => {
    const fixture = makeFixture();
    process.env.PORT = await freePort();
    process.env.SMRT_SECRET_KEY = 'e';
    writeFakeBuild(
      fixture.app,
      `
      for (let line = 0; line < 5000; line += 1) console.error('e');
      process.exit(6);
      `,
    );
    expect(await fixture.run(['start'])).toBe(1);
    const envelope = fixture.stderrJson();
    expect(envelope.secretValuesIncluded).toBe(false);
    const output = envelope.output as string;
    expect(Buffer.byteLength(output)).toBeLessThanOrEqual(8 * 1024);
    const lines = output.split('\n').filter((line) => line !== '');
    expect(lines.length).toBeGreaterThan(100);
    for (const line of lines) expect(line).toBe('[redacted]');
    expect(output.replaceAll('[redacted]', '')).not.toContain('e');
  });

  it('drops an oversized record whose credential prefix lies before the window (#3410 item 4, review F2)', async () => {
    const fixture = makeFixture();
    process.env.PORT = await freePort();
    // One record longer than the 64 KiB redaction window and no newline in
    // it: the window holds only the credential's suffix, never `Bearer `.
    writeFakeBuild(
      fixture.app,
      `
      console.error('Error: startup failed');
      const token = 'tok' + 'q7'.repeat(40 * 1024) + 'CREDENTIALSUFFIX';
      process.stderr.write('Authorization: Bearer ' + token, () => process.exit(7));
      `,
    );
    expect(await fixture.run(['start'])).toBe(1);
    const envelope = fixture.stderrJson();
    expect(envelope.secretValuesIncluded).toBe(false);
    const output = envelope.output as string;
    expect(Buffer.byteLength(output)).toBeLessThanOrEqual(8 * 1024);
    const everything = allOutput(fixture);
    expect(everything).not.toContain('CREDENTIALSUFFIX');
    expect(everything).not.toContain('q7q7');
  });

  it('carries the output tail when a server never proves readiness', async () => {
    const fixture = makeFixture();
    const port = await freePort();
    process.env.PORT = port;
    writeFakeBuild(
      fixture.app,
      '',
      "console.error('readiness probe: database not migrated');",
    );
    process.env.FAKE_HEALTH = JSON.stringify({
      instance: 'ffffffffffffffffffffffffffffffff',
      configuration: expectedFingerprint(fixture, port),
    });
    expect(await fixture.run(['start'])).toBe(1);
    expect(fixture.stderrJson().output).toContain(
      'readiness probe: database not migrated',
    );
  });

  it('starts each run with a fresh private log and never follows a planted link', async () => {
    const fixture = makeFixture();
    const port = await freePort();
    process.env.PORT = port;
    writeFakeBuild(fixture.app, '', "console.log('started once');");
    process.env.FAKE_HEALTH = JSON.stringify({
      configuration: expectedFingerprint(fixture, port),
    });
    const outside = join(fixture.root, 'outside.txt');
    writeFileSync(outside, 'untouched\n');
    const log = join(fixture.stateRoot(), 'app.log');
    prepareApplicationStateRoot({
      appId: fixture.appId,
      dataDirectory: fixture.data,
      sourceRoot: fixture.app,
    });
    symlinkSync(outside, log);
    expect(await fixture.run(['start'])).toBe(0);
    const started = fixture.stdoutJson() as { pid: number };
    children.push(started.pid);
    expect(fixture.stdoutJson()).not.toHaveProperty('output');
    expect(readFileSync(outside, 'utf8')).toBe('untouched\n');
    expect(lstatSync(log).isSymbolicLink()).toBe(false);
    expect(statSync(log).mode & 0o777).toBe(0o600);
    expect(await fixture.run(['stop'])).toBe(0);
  });

  it('install forwards the local password opt-in and runs setup, start, and open under one operation lock', async () => {
    const fixture = makeFixture();
    const port = await freePort();
    process.env.PORT = port;
    writeFakeBuild(fixture.app);
    process.env.FAKE_HEALTH = JSON.stringify({
      configuration: expectedFingerprint(fixture, port),
    });
    const openBrowser = vi.fn();
    const initialize = vi.fn(fakeInitialize(fixture.bootstrapStatus));
    expect(
      await fixture.run(['install', '--local-password-policy'], {
        openBrowser,
        runtime: {
          ...(await import('@happyvertical/smrt-app-runtime')),
          initializeLocalApplicationRuntime: initialize as never,
        },
      }),
    ).toBe(0);
    expect(initialize).toHaveBeenCalledWith(
      expect.objectContaining({ localPasswordPolicy: {} }),
    );
    const lines = fixture.output.stdout.join('');
    expect(lines).toContain('"status": "ready"');
    const startedLine = lines.trim().split('\n').at(-1) as string;
    const started = JSON.parse(startedLine) as { status: string; pid: number };
    children.push(started.pid);
    expect(started.status).toBe('started');
    expect(openBrowser).toHaveBeenCalledWith(
      pathToFileURL(join(fixture.stateRoot(), 'onboarding-launch.html')).href,
    );
    expect(allOutput(fixture)).not.toContain(TOKEN);
    expect(await fixture.run(['stop'])).toBe(0);
  });

  it('install refreshes agent docs in write mode, and a failing refresh never stops it (#4878)', async () => {
    const fixture = makeFixture();
    const port = await freePort();
    process.env.PORT = port;
    writeFakeBuild(fixture.app);
    process.env.FAKE_HEALTH = JSON.stringify({
      configuration: expectedFingerprint(fixture, port),
    });
    const refresh = vi.fn(async () => {
      throw new Error('docs exploded');
    });
    expect(
      await fixture.run(['install'], {
        openBrowser: vi.fn(),
        agentDocs: { refresh },
      }),
    ).toBe(0);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledWith(
      expect.objectContaining({ cwd: fixture.app, mode: 'write' }),
    );
    // Plain text on stderr, no error envelope; stdout is the usual JSON.
    const stderr = fixture.output.stderr.join('');
    expect(stderr).toContain('agent docs refresh failed (docs exploded)');
    expect(() => JSON.parse(stderr)).toThrow();
    const lines = fixture.output.stdout.join('');
    expect(lines).toContain('"status": "ready"');
    const started = JSON.parse(lines.trim().split('\n').at(-1) as string) as {
      pid: number;
    };
    children.push(started.pid);
    expect(await fixture.run(['stop'])).toBe(0);
  });

  it('install does not refresh agent docs when the local-operation assertion refuses', async () => {
    const fixture = makeFixture();
    fixture.setProfile('self-hosted');
    const refresh = vi.fn();
    expect(await fixture.run(['install'], { agentDocs: { refresh } })).toBe(1);
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('smrt app doctor', () => {
  it('reports unavailable storage without creating it', async () => {
    const fixture = makeFixture();
    expect(await fixture.run(['doctor'])).toBe(1);
    const report = fixture.stdoutJson() as {
      status: string;
      findings: Array<{ code: string }>;
      secretValuesIncluded: boolean;
    };
    expect(report.status).toBe('error');
    expect(report.findings.map((finding) => finding.code)).toEqual([
      'runtime-path-unavailable',
    ]);
    expect(existsSync(fixture.data)).toBe(false);
    expect(fixture.calls.smrt).toHaveLength(0);
  });

  it('is the default operation and classifies migration status', async () => {
    const fixture = makeFixture();
    await fixture.run(['setup']);
    const statusRunner =
      (status: number, stdout: string): CommandRunner =>
      (args) => {
        expect(args).toEqual(['db:status', '--json']);
        return { status, stdout, stderr: '', pid: 0, output: [], signal: null };
      };
    expect(
      await fixture.run([], { runSmrt: statusRunner(0, '{"drift":[]}') }),
    ).toBe(0);
    const ready = fixture.stdoutJson() as Record<string, unknown>;
    expect(ready).toMatchObject({
      schemaVersion: 1,
      status: 'ready',
      profile: 'local',
      findings: [],
      secretValuesIncluded: false,
    });
    expect((ready.paths as { state: string }).state).toBe(fixture.stateRoot());

    const codes = async (runner: CommandRunner) => {
      await fixture.run(['doctor'], { runSmrt: runner });
      return (
        fixture.stdoutJson() as { findings: Array<{ code: string }> }
      ).findings.map((finding) => finding.code);
    };
    expect(await codes(statusRunner(0, '{"drift":[{"table":"x"}]}'))).toEqual([
      'migration-required',
    ]);
    expect(
      await codes(
        statusRunner(0, '{"migrations":{"failed":{"actionRequired":1}}}'),
      ),
    ).toEqual(['migration-required']);
    expect(await codes(statusRunner(1, ''))).toEqual([
      'migration-status-failed',
    ]);
    expect(await codes(statusRunner(0, 'not json'))).toEqual([
      'migration-status-failed',
    ]);
    process.env.HOST = '0.0.0.0';
    expect(await codes(statusRunner(0, '{}'))).toEqual(['unsafe-local-bind']);
  });

  it('reports an invalid profile and unready deployed providers', async () => {
    const fixture = makeFixture();
    expect(
      await fixture.run(['doctor'], {
        resolveRuntime: async () => {
          throw new Error(`bad config with ${DB_PASSWORD}`);
        },
      }),
    ).toBe(1);
    const invalid = fixture.stdoutJson() as {
      findings: Array<{ code: string }>;
    };
    expect(invalid.findings.map((finding) => finding.code)).toEqual([
      'invalid-runtime-profile',
    ]);
    expect(allOutput(fixture)).not.toContain(DB_PASSWORD);

    fixture.setProfile('self-hosted');
    process.env.DATABASE_URL = `postgresql://owner:${DB_PASSWORD}@db.example/app`;
    await fixture.run(['doctor'], {
      runSmrt: () => ({
        status: 0,
        stdout: '{}',
        stderr: '',
        pid: 0,
        output: [],
        signal: null,
      }),
    });
    const deployed = fixture.stdoutJson() as {
      findings: Array<{ code: string; component?: string }>;
    };
    expect(
      deployed.findings
        .filter((finding) => finding.code === 'provider-not-configured')
        .map((finding) => finding.component),
      // The environment secret store has a default readiness probe (#4864),
      // so only providers that still need a named module are reported.
    ).toEqual(['authentication', 'assets']);
    expect(allOutput(fixture)).not.toContain(DB_PASSWORD);
  });
});

describe('smrt app backup', () => {
  it.runIf(process.platform !== 'win32')(
    'flushes new encrypted backup parent entries through the CLI command',
    async () => {
      const fixture = makeFixture();
      expect(await fixture.run(['setup'])).toBe(0);
      const parent = join(fixture.root, 'backup-parents');
      const nested = join(parent, 'nested');
      const destination = join(nested, 'backup.hvsnap');
      const observer = await observeDirectoryFlushes(fixture.root);
      try {
        expect(
          await fixture.run(['backup', '--encrypted', destination], {
            snapshotKeys,
          }),
        ).toBe(0);
        observer.expectFlushed(nested);
        observer.expectFlushed(parent);
        observer.expectFlushed(fixture.root);
        expectNoLocks(fixture);
      } finally {
        observer.restore();
      }
    },
  );

  it('validates storage without creating it, then copies to a new private directory', async () => {
    const fixture = makeFixture();
    const destination = join(fixture.root, 'backups', 'first');
    expect(await fixture.run(['backup', destination])).toBe(1);
    expect(existsSync(fixture.data)).toBe(false);
    expect(existsSync(destination)).toBe(false);

    await fixture.run(['setup']);
    expect(await fixture.run(['backup', '--', destination])).toBe(0);
    expect(fixture.stdoutJson()).toEqual({
      schemaVersion: 1,
      status: 'backed-up',
      destination,
    });
    expect(statSync(destination).mode & 0o777).toBe(0o700);
    expect(readdirSync(destination).sort()).toEqual(
      readdirSync(fixture.data).sort(),
    );
    expectNoLocks(fixture);

    expect(await fixture.run(['backup', destination])).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      `Backup destination already exists: ${destination}`,
    );
    expect(await fixture.run(['backup', join(fixture.app, 'backup')])).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      'Backup destination must remain outside the source tree.',
    );
    expect(existsSync(join(fixture.app, 'backup'))).toBe(false);
    const nestedStorageDestination = join(fixture.data, 'backup');
    expect(await fixture.run(['backup', nestedStorageDestination])).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      'Backup destination must remain outside local storage.',
    );
    expect(existsSync(nestedStorageDestination)).toBe(false);
  });

  it('writes one encrypted snapshot file with --encrypted and restores it to a candidate', async () => {
    const fixture = makeFixture();
    await fixture.run(['setup']);
    writeFileSync(join(fixture.data, 'marker.txt'), 'plaintext-marker');
    const destination = join(fixture.root, 'backups', 'first.hvsnap');
    expect(await fixture.run(['backup', '--encrypted', destination])).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      'Encrypted snapshots need a vault key provider, and none is configured for this installation.',
    );
    expect(existsSync(destination)).toBe(false);

    expect(
      await fixture.run(['backup', '--', '--encrypted', destination], {
        snapshotKeys,
      }),
    ).toBe(0);
    const report = fixture.stdoutJson() as Record<string, unknown>;
    expect(report).toMatchObject({
      schemaVersion: 1,
      status: 'backed-up',
      destination,
      encrypted: true,
      snapshot: {
        format: 'hvsf-v2',
        kind: 'data-root',
        generation: '1',
        sequence: '3',
        // The producing device is printed so a lost laptop's file can be
        // matched to its origin on another machine.
        deviceId: 'device-1',
        keyId: SNAPSHOT_KEY_ID,
      },
    });
    expect(JSON.stringify(report)).not.toContain('digest');
    expect(statSync(destination).isFile()).toBe(true);
    expect(statSync(destination).mode & 0o777).toBe(0o600);
    expect(readFileSync(destination).includes('plaintext-marker')).toBe(false);
    expect(readdirSync(join(fixture.root, 'backups'))).toEqual([
      'first.hvsnap',
    ]);
    expectNoLocks(fixture);

    const candidate = join(fixture.root, 'candidate');
    await decryptSnapshot({
      source: destination,
      destination: candidate,
      context: SNAPSHOT_CONTEXT,
      keys: snapshotKeys,
      expectedKind: 'data-root',
    });
    expect(readdirSync(candidate).sort()).toEqual(
      readdirSync(fixture.data).sort(),
    );
    expect(readFileSync(join(candidate, 'marker.txt'), 'utf8')).toBe(
      'plaintext-marker',
    );

    expect(
      await fixture.run(['backup', '--encrypted', destination], {
        snapshotKeys,
      }),
    ).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      `Backup destination already exists: ${destination}`,
    );
  });

  it('refuses an unknown option instead of writing a plaintext backup to a path named after it', async () => {
    const fixture = makeFixture();
    await fixture.run(['setup']);
    const before = readdirSync(fixture.root).sort();
    for (const flag of ['--encrypt', '--encrypted=true', '--Encrypted', '-e']) {
      for (const args of [
        ['backup', flag],
        ['backup', flag, join(fixture.root, 'backups', 'x')],
        ['backup', join(fixture.root, 'backups', 'x'), flag],
      ]) {
        expect(await fixture.run(args, { snapshotKeys })).toBe(1);
        expect(String(fixture.stderrJson().message)).toContain(
          `Unknown option for app backup: ${JSON.stringify(flag)}`,
        );
      }
    }
    expect(readdirSync(fixture.root).sort()).toEqual(before);
    expect(existsSync(join(fixture.root, 'backups'))).toBe(false);
    expect(existsSync(join(fixture.app, '--encrypt'))).toBe(false);
    expect(existsSync(join(process.cwd(), '--encrypt'))).toBe(false);
    expectNoLocks(fixture);
  });

  it('defaults an encrypted backup to a .hvsnap file beside local storage', async () => {
    const fixture = makeFixture();
    await fixture.run(['setup']);
    expect(await fixture.run(['backup', '--encrypted'], { snapshotKeys })).toBe(
      0,
    );
    const { destination } = fixture.stdoutJson() as { destination: string };
    expect(destination.startsWith(join(fixture.root, 'backups'))).toBe(true);
    expect(destination.endsWith('.hvsnap')).toBe(true);
    expect(statSync(destination).isFile()).toBe(true);
  });

  it('preserves a destination created by a contender before ownership is acquired', async () => {
    const fixture = makeFixture();
    await fixture.run(['setup']);
    const destination = join(fixture.root, 'backup-contended');
    const marker = join(destination, 'owned-by-contender');
    const runtime = await import('@happyvertical/smrt-app-runtime');

    expect(
      await fixture.run(['backup', destination], {
        runtime: {
          ...runtime,
          initializeLocalApplicationRuntime: fakeInitialize(
            fixture.bootstrapStatus,
          ) as never,
          validateLocalDatabaseStorage: async (options) => {
            const paths = await validateLocalDatabaseStorage(options);
            mkdirSync(destination, { mode: 0o700 });
            writeFileSync(marker, 'preserve me');
            return paths;
          },
        },
      }),
    ).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      `Backup destination already exists: ${destination}`,
    );
    expect(readFileSync(marker, 'utf8')).toBe('preserve me');
  });

  it('preserves its partial destination and reports recovery when copying fails', async () => {
    const fixture = makeFixture();
    await fixture.run(['setup']);
    const unreadable = join(fixture.data, 'unreadable');
    const destination = join(fixture.root, 'backup-copy-failure');
    writeFileSync(unreadable, 'cannot copy');
    chmodSync(unreadable, 0o000);

    expect(await fixture.run(['backup', destination])).toBe(1);
    expect(existsSync(destination)).toBe(true);
    expect(fixture.stderrJson().message).toBe(
      `Backup copy failed; destination preserved at ${destination}`,
    );
    expect(statSync(destination).mode & 0o777).toBe(0o700);
    expect(existsSync(unreadable)).toBe(true);
    expectNoLocks(fixture);
  });

  it('refuses while the application writer is live and on deployed profiles', async () => {
    const fixture = makeFixture();
    await fixture.run(['setup']);
    writeFileSync(
      join(fixture.stateRoot(), 'writer.lease'),
      `${JSON.stringify({ schemaVersion: 1, pid: process.ppid, instance: '0123456789abcdef0123456789abcdef' })}\n`,
    );
    const destination = join(fixture.root, 'backup-live');
    expect(await fixture.run(['backup', destination])).toBe(1);
    expect(fixture.stderrJson().message).toContain(
      'Another application writer is active',
    );
    expect(existsSync(destination)).toBe(false);
    fixture.setProfile('self-hosted');
    expect(await fixture.run(['backup'])).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      'This scaffold delegates deployed backups to the selected operator or managed provider.',
    );
  });

  it('refuses storage with the wrong mode or a foreign app marker without repairing it', async () => {
    const fixture = makeFixture();
    await fixture.run(['setup']);
    chmodSync(fixture.data, 0o755);
    expect(await fixture.run(['backup', join(fixture.root, 'b1')])).toBe(1);
    expect(statSync(fixture.data).mode & 0o777).toBe(0o755);
    chmodSync(fixture.data, 0o700);
    process.env.SMRT_APP_ID = 'other-app';
    expect(await fixture.run(['backup', join(fixture.root, 'b2')])).toBe(1);
    expect(existsSync(join(fixture.root, 'b2'))).toBe(false);
  });
});

describe('smrt app operator copies on Windows (smrt#4837 C1)', () => {
  const onWindows = { platform: () => 'win32' as const };

  function snapshot(directory: string): string[] {
    const entries: string[] = [];
    const walk = (current: string) => {
      for (const name of readdirSync(current).sort()) {
        const path = join(current, name);
        entries.push(path);
        if (lstatSync(path).isDirectory()) walk(path);
      }
    };
    if (existsSync(directory)) walk(directory);
    return entries;
  }

  it.each([
    ['backup', 'backup-out'],
    ['export', 'export-out.json'],
    ['import', 'import-in.json'],
  ] as const)('refuses %s before touching any state or destination', async (operation, name) => {
    const fixture = makeFixture();
    await fixture.run(['setup']);
    const target = join(fixture.root, 'outside', name);
    writeFileSync(join(fixture.root, 'placeholder'), '');
    const beforeData = snapshot(fixture.data);
    const beforeState = snapshot(fixture.stateRoot());
    const beforeRoot = snapshot(fixture.root);

    expect(await fixture.run([operation, target], onWindows)).toBe(1);
    const envelope = fixture.stderrJson();
    expect(envelope.message).toBe(WINDOWS_OPERATOR_COPY_UNSUPPORTED_MESSAGE);
    expect(envelope.message).not.toContain(fixture.root);
    expect(existsSync(target)).toBe(false);
    expect(existsSync(join(fixture.root, 'outside'))).toBe(false);
    expect(snapshot(fixture.data)).toEqual(beforeData);
    expect(snapshot(fixture.stateRoot())).toEqual(beforeState);
    expect(snapshot(fixture.root)).toEqual(beforeRoot);
  });

  it('refuses before creating a missing state root, and still delegates deployed backups', async () => {
    const fixture = makeFixture();
    expect(
      await fixture.run(['backup', join(fixture.root, 'b')], onWindows),
    ).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      WINDOWS_OPERATOR_COPY_UNSUPPORTED_MESSAGE,
    );
    expect(existsSync(fixture.stateRoot())).toBe(false);
    expect(existsSync(fixture.data)).toBe(false);

    fixture.setProfile('self-hosted');
    expect(await fixture.run(['backup'], onWindows)).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      'This scaffold delegates deployed backups to the selected operator or managed provider.',
    );
  });
});

describe('smrt app local-profile commands on Windows (smrt#4837)', () => {
  const onWindows = { platform: () => 'win32' as const };

  it('no longer refuses setup, migrate, token or doctor for the local profile', async () => {
    const fixture = makeFixture();
    // The refusal existed only because the database could not be opened on
    // Windows; with `windowsCustody.verify` it can, so the commands run.
    expect(await fixture.run(['setup'], onWindows)).toBe(0);
    expect(existsSync(fixture.stateRoot())).toBe(true);
    expect(fixture.calls.smrt.length).toBeGreaterThan(0);
    expect(await fixture.run(['migrate'], onWindows)).toBe(0);
    expect(fixture.calls.smrt.at(-1)?.args).toEqual(['db:migrate']);
    expect(await fixture.run(['token', '--help'], onWindows)).toBe(0);
  });

  it('doctor reads migration status again instead of reporting a refusal', async () => {
    const fixture = makeFixture();
    await fixture.run(['setup']);
    const runSmrt = vi.fn(() => ({
      status: 0,
      stdout: JSON.stringify({ drift: [] }),
      stderr: '',
    }));
    await fixture.run(['doctor'], {
      ...onWindows,
      runSmrt: runSmrt as never,
    });
    const report = fixture.stdoutJson() as {
      findings: Array<{ code: string }>;
    };
    expect(report.findings.map((finding) => finding.code)).not.toContain(
      'windows-local-profile-unsupported',
    );
    expect(runSmrt).toHaveBeenCalled();
  });

  it('keeps the destination-custody refusal of the operator copies', () => {
    expect(WINDOWS_OPERATOR_COPY_UNSUPPORTED_MESSAGE).toContain(
      'for the local profile',
    );
    expect(WINDOWS_OPERATOR_COPY_UNSUPPORTED_MESSAGE).toContain(
      'would inherit the destination folder permissions',
    );
  });

  it('does not gate a deployed profile, help, or other hosts', async () => {
    const fixture = makeFixture();
    fixture.setProfile('self-hosted');
    process.env.DATABASE_URL = `postgresql://owner:${DB_PASSWORD}@db.example/app`;
    expect(await fixture.run(['setup'], onWindows)).toBe(0);
    expect(fixture.calls.pm).toHaveLength(1);
    expect(await fixture.run(['migrate'], onWindows)).toBe(0);
    expect(fixture.calls.smrt.at(-1)?.args).toEqual(['db:migrate']);
    expect(await fixture.run(['help'], onWindows)).toBe(0);

    const local = makeFixture();
    expect(await local.run(['setup'], { platform: () => 'linux' })).toBe(0);
    expect(existsSync(local.stateRoot())).toBe(true);
  });

  it('leaves a malformed migrate usage as usage output', async () => {
    const fixture = makeFixture();
    expect(await fixture.run(['migrate', '--bogus'], onWindows)).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      'Usage: smrt app migrate [--relax-columns]',
    );
  });
});

describe('smrt app export / import', () => {
  async function seededApplication() {
    const fixture = makeFixture();
    await fixture.run(['setup']);
    mkdirSync(join(fixture.app, '.smrt'), { recursive: true });
    writeFileSync(
      join(fixture.app, '.smrt', 'manifest.json'),
      JSON.stringify({
        objects: {
          'ops:Item': {
            className: 'Item',
            schema: {
              tableName: 'items',
              columns: { id: { primaryKey: true }, title: {} },
            },
          },
          'ops:Session': {
            className: 'Session',
            schema: {
              tableName: 'sessions',
              columns: { id: { primaryKey: true }, token: {} },
            },
          },
        },
      }),
    );
    const paths = resolveLocalRuntimePaths({
      appId: fixture.appId,
      dataDirectory: fixture.data,
      sourceRoot: fixture.app,
    });
    const db = await getDatabase({ type: 'sqlite', url: paths.database });
    await db.query('CREATE TABLE items (id TEXT PRIMARY KEY, title TEXT)');
    await db.query('CREATE TABLE sessions (id TEXT PRIMARY KEY, token TEXT)');
    await db.query("INSERT INTO items VALUES ('item-1', 'First')");
    await db.query(`INSERT INTO sessions VALUES ('s-1', '${TOKEN}')`);
    await db.close?.();
    return { fixture, paths };
  }

  it('exports without secrets, never replaces a file, and imports into an empty target only', async () => {
    const { fixture, paths } = await seededApplication();
    const bundle = join(fixture.root, 'exports', 'app.json');
    expect(await fixture.run(['export', bundle])).toBe(0);
    expect(fixture.stdoutJson()).toEqual({
      schemaVersion: 1,
      status: 'exported',
      path: bundle,
      tableCount: 2,
      assetsIncluded: true,
      assetCount: 0,
    });
    expect(statSync(bundle).mode & 0o777).toBe(0o600);
    const serialized = readFileSync(bundle, 'utf8');
    expect(serialized).not.toContain(TOKEN);
    expect(JSON.parse(serialized)).toMatchObject({
      schemaVersion: 3,
      application: 'ops-app',
    });

    expect(await fixture.run(['export', bundle])).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      `Export destination already exists: ${bundle}`,
    );
    expect(
      await fixture.run(['export', join(fixture.app, 'export.json')]),
    ).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      'Export destination must remain outside the source tree.',
    );

    // The live database is never merged into or overwritten.
    expect(await fixture.run(['import', bundle])).toBe(1);
    expect(fixture.stderrJson().message).toBe('Import target is not empty.');

    const db = await getDatabase({ type: 'sqlite', url: paths.database });
    await db.query('DELETE FROM items');
    await db.query('DELETE FROM sessions');
    await db.close?.();
    expect(await fixture.run(['import', '--', bundle])).toBe(0);
    expect(fixture.stdoutJson()).toEqual({
      schemaVersion: 1,
      status: 'imported',
      path: bundle,
      rowCount: 1,
      assetsIncluded: true,
      assetCount: 0,
    });
    expectNoLocks(fixture);
  });

  it('refuses unsafe, foreign, and missing import sources', async () => {
    const { fixture } = await seededApplication();
    const bundle = join(fixture.root, 'exports', 'app.json');
    await fixture.run(['export', bundle]);

    expect(await fixture.run(['import'])).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      'Usage: pnpm app:import -- /absolute/path/export.json',
    );

    const readable = join(fixture.root, 'readable.json');
    writeFileSync(readable, readFileSync(bundle));
    chmodSync(readable, 0o644);
    expect(await fixture.run(['import', readable])).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      'Asset portability validation failed (unsafe-bundle-file).',
    );
    // An operator-supplied symlink is resolved (as the template did) and the
    // target must itself be a private regular file outside the checkout.
    const linked = join(fixture.root, 'linked.json');
    symlinkSync(readable, linked);
    expect(await fixture.run(['import', linked])).toBe(1);
    expect(fixture.stderrJson().message).toContain('unsafe-bundle-file');
    writeFileSync(join(fixture.app, 'inside.json'), '{}', { mode: 0o600 });
    const intoSource = join(fixture.root, 'into-source.json');
    symlinkSync(join(fixture.app, 'inside.json'), intoSource);
    expect(await fixture.run(['import', intoSource])).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      'Import source must remain outside the source tree.',
    );

    const foreign = join(fixture.root, 'foreign.json');
    const parsed = JSON.parse(readFileSync(bundle, 'utf8'));
    writeFileSync(
      foreign,
      JSON.stringify({ ...parsed, application: 'other-app' }),
      { mode: 0o600 },
    );
    expect(await fixture.run(['import', foreign])).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      'The export belongs to a different application.',
    );

    expect(
      await fixture.run(['import', join(fixture.app, '..', 'app', 'x.json')]),
    ).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      'Import source must remain outside the source tree.',
    );
  });

  it('requires maintenance mode for a deployed import', async () => {
    const fixture = makeFixture();
    fixture.setProfile('self-hosted');
    process.env.DATABASE_URL = `postgresql://owner:${DB_PASSWORD}@db.example/app`;
    expect(
      await fixture.run(['import', join(fixture.root, 'bundle.json')]),
    ).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      'Stop deployed web/workers and set SMRT_MAINTENANCE_MODE=true before importing.',
    );
    expect(allOutput(fixture)).not.toContain(DB_PASSWORD);
  });

  it.runIf(process.platform !== 'win32')(
    'flushes new encrypted export parent entries through the CLI command',
    async () => {
      const { fixture } = await seededApplication();
      const parent = join(fixture.root, 'export-parents');
      const nested = join(parent, 'nested');
      const destination = join(nested, 'bundle.hvsnap');
      const observer = await observeDirectoryFlushes(fixture.root);
      try {
        expect(
          await fixture.run(['export', '--encrypted', destination], {
            snapshotKeys,
          }),
        ).toBe(0);
        observer.expectFlushed(nested);
        observer.expectFlushed(parent);
        observer.expectFlushed(fixture.root);
        expectNoLocks(fixture);
      } finally {
        observer.restore();
      }
    },
  );

  it('exports an encrypted bundle with --encrypted that decrypts to the logical bundle', async () => {
    const { fixture } = await seededApplication();
    const bundle = join(fixture.root, 'exports', 'app.json.hvsnap');
    expect(await fixture.run(['export', '--encrypted', bundle])).toBe(1);
    expect(existsSync(bundle)).toBe(false);

    expect(
      await fixture.run(['export', '--encrypted', bundle], { snapshotKeys }),
    ).toBe(0);
    expect(fixture.stdoutJson()).toMatchObject({
      schemaVersion: 1,
      status: 'exported',
      path: bundle,
      tableCount: 2,
      encrypted: true,
      snapshot: {
        kind: 'export-bundle',
        generation: '1',
        sequence: '3',
        deviceId: 'device-1',
      },
    });
    expect(statSync(bundle).mode & 0o777).toBe(0o600);
    expect(readFileSync(bundle).includes('First')).toBe(false);
    expect(readdirSync(join(fixture.root, 'exports'))).toEqual([
      'app.json.hvsnap',
    ]);

    const restored = join(fixture.root, 'restored', 'app.json');
    await decryptSnapshot({
      source: bundle,
      destination: restored,
      context: SNAPSHOT_CONTEXT,
      keys: snapshotKeys,
      expectedKind: 'export-bundle',
    });
    const parsed = JSON.parse(readFileSync(restored, 'utf8'));
    expect(parsed).toMatchObject({ schemaVersion: 3, application: 'ops-app' });
    expect(readFileSync(restored, 'utf8')).not.toContain(TOKEN);

    expect(
      await fixture.run(['import', '--encrypted', bundle], { snapshotKeys }),
    ).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      'Encrypted bundles cannot be imported directly yet; decrypt the snapshot first.',
    );
    mkdirSync(join(fixture.app, 'scripts'), { recursive: true });
    writeFileSync(
      join(fixture.app, 'scripts', 'smrt-portability.mjs'),
      'export async function exportApplication(context) { return { path: context.path }; }\n',
    );
    expect(
      await fixture.run(
        ['export', '--encrypted', join(fixture.root, 'custom.hvsnap')],
        { snapshotKeys },
      ),
    ).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      'Encrypted export is not available with a custom scripts/smrt-portability.mjs adapter.',
    );
  });

  it('refuses an unknown export or import option instead of exporting plaintext to a path named after it', async () => {
    const { fixture } = await seededApplication();
    const destination = join(fixture.root, 'exports', 'app.json');
    for (const [operation, flag] of [
      ['export', '--encrypt'],
      ['export', '--encrypted=1'],
      ['import', '--encrypt'],
    ] as const) {
      expect(
        await fixture.run([operation, flag, destination], { snapshotKeys }),
      ).toBe(1);
      expect(String(fixture.stderrJson().message)).toContain(
        `Unknown option for app ${operation}: ${JSON.stringify(flag)}`,
      );
      expect(
        await fixture.run([operation, destination, flag], { snapshotKeys }),
      ).toBe(1);
    }
    expect(await fixture.run(['export', '--encrypt'], { snapshotKeys })).toBe(
      1,
    );
    expect(existsSync(join(fixture.root, 'exports'))).toBe(false);
    expect(existsSync(destination)).toBe(false);
    expect(existsSync(join(fixture.app, '--encrypt'))).toBe(false);
    expect(existsSync(join(process.cwd(), '--encrypt'))).toBe(false);
  });

  it("keeps the application's scripts/smrt-portability.mjs adapter as the extension point", async () => {
    const { fixture } = await seededApplication();
    mkdirSync(join(fixture.app, 'scripts'), { recursive: true });
    writeFileSync(
      join(fixture.app, 'scripts', 'smrt-portability.mjs'),
      'export async function exportApplication(context) { return { path: context.path, custom: true }; }\n',
    );
    const destination = join(fixture.root, 'custom.json');
    expect(await fixture.run(['export', destination])).toBe(0);
    expect(fixture.stdoutJson()).toEqual({
      schemaVersion: 1,
      status: 'exported',
      path: destination,
      custom: true,
    });
  });
});

describe('smrt app migrate', () => {
  it('forwards explicit constraint relaxation under the operation lock', async () => {
    const fixture = makeFixture();
    expect(await fixture.run(['migrate', '--relax-columns'])).toBe(0);
    expect(fixture.calls.smrt[0].args).toEqual([
      'db:migrate',
      '--relax-columns',
    ]);
    expectNoLocks(fixture);
    expect(await fixture.run(['migrate', '--unknown'])).toBe(1);
    expect(fixture.calls.smrt).toHaveLength(1);
  });

  it('prepares local custody and runs db:migrate with the local database', async () => {
    const fixture = makeFixture();
    expect(await fixture.run(['migrate'])).toBe(0);
    const paths = resolveLocalRuntimePaths({
      appId: fixture.appId,
      dataDirectory: fixture.data,
      sourceRoot: fixture.app,
    });
    expect(fixture.calls.smrt).toHaveLength(1);
    expect(fixture.calls.smrt[0].args).toEqual(['db:migrate']);
    expect(fixture.calls.smrt[0].env).toMatchObject({
      SMRT_APP_ID: 'ops-app',
      DATABASE_TYPE: 'sqlite',
      DATABASE_URL: paths.database,
      SMRT_ASSETS_DIR: paths.assets,
    });
    expect(lstatSync(fixture.data).mode & 0o777).toBe(0o700);
    expect(existsSync(join(fixture.data, '.smrt-local-runtime-ops-app'))).toBe(
      true,
    );
    expectNoLocks(fixture);
  });

  it('refuses while a writer is live and reports a failed migration', async () => {
    const fixture = makeFixture();
    await fixture.run(['migrate']);
    writeFileSync(
      join(fixture.stateRoot(), 'writer.lease'),
      `${JSON.stringify({ schemaVersion: 1, pid: process.ppid, instance: '0123456789abcdef0123456789abcdef' })}\n`,
    );
    expect(await fixture.run(['migrate'])).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      'Stop the local application before preparing its schema.',
    );
    rmSync(join(fixture.stateRoot(), 'writer.lease'));
    expect(
      await fixture.run(['migrate'], {
        runSmrt: () => ({
          status: 4,
          stdout: '',
          stderr: '',
          pid: 0,
          output: [],
          signal: null,
        }),
      }),
    ).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      's-m-r-t database migration failed.',
    );
    expectNoLocks(fixture);
  });
});

describe('smrt app worker', () => {
  it('refuses local profiles, missing DATABASE_URL, and a missing registration', async () => {
    const fixture = makeFixture();
    expect(await fixture.run(['worker'])).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      'Local jobs run inline or embedded; a separate worker requires self-hosted or cloud.',
    );
    fixture.setProfile('self-hosted');
    expect(await fixture.run(['worker'])).toBe(1);
    expect(fixture.stderrJson().message).toBe('DATABASE_URL is required.');
    process.env.DATABASE_URL = `postgresql://owner:${DB_PASSWORD}@db.example/app`;
    expect(await fixture.run(['worker'])).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      'Missing .smrt/runtime/register.js: run pnpm build before starting a worker.',
    );
  });

  it.each([
    [['scheduel']],
    [['Schedule']],
    [['tasks']],
    [['task', 'extra']],
  ])('rejects worker kind %j with a usage error before any runtime initialisation', async (args) => {
    const fixture = makeFixture();
    fixture.setProfile('self-hosted');
    process.env.DATABASE_URL = `postgresql://owner:${DB_PASSWORD}@db.example/app`;
    mkdirSync(join(fixture.app, '.smrt', 'runtime'), { recursive: true });
    writeFileSync(
      join(fixture.app, '.smrt', 'runtime', 'register.js'),
      `globalThis.__smrtRegisteredByRejected = true;\n`,
    );
    const initialize = vi.fn();
    expect(
      await fixture.run(['worker', ...args], {
        runtime: {
          ...(await import('@happyvertical/smrt-app-runtime')),
          initializeDeployedApplicationRuntime: initialize as never,
        },
      }),
    ).toBe(1);
    expect(fixture.stderrJson().message).toBe(
      'Usage: smrt app worker [task|schedule]',
    );
    expect(fixture.output.stdout.join('')).toBe('');
    expect(initialize).not.toHaveBeenCalled();
    expect(
      (globalThis as { __smrtRegisteredByRejected?: boolean })
        .__smrtRegisteredByRejected,
    ).toBeUndefined();
  });

  it.each([
    [[], 'task'],
    [['task'], 'task'],
    [['schedule'], 'schedule'],
  ])('imports the registration before starting the %s runner and closes on SIGTERM', async (args, kind) => {
    const fixture = makeFixture();
    fixture.setProfile('self-hosted');
    process.env.DATABASE_URL = `postgresql://owner:${DB_PASSWORD}@db.example/app`;
    mkdirSync(join(fixture.app, '.smrt', 'runtime'), { recursive: true });
    writeFileSync(
      join(fixture.app, '.smrt', 'runtime', 'register.js'),
      `globalThis.__smrtRegistered = (globalThis.__smrtRegistered ?? 0) + 1;\n`,
    );
    const events: string[] = [];
    const close = vi.fn(async () => {
      events.push('close');
    });
    const runner = {
      start: vi.fn(async () => {
        events.push('start');
      }),
    };
    const initialize = vi.fn(async (options: Record<string, unknown>) => {
      events.push(
        `init:${(globalThis as { __smrtRegistered?: number }).__smrtRegistered ? 'registered' : 'unregistered'}`,
      );
      expect(options).toMatchObject({
        profile: 'self-hosted',
        database: { engine: 'postgres' },
      });
      return {
        createTaskWorker: vi.fn(async () => {
          events.push('task');
          return runner;
        }),
        createScheduleWorker: vi.fn(async () => {
          events.push('schedule');
          return runner;
        }),
        close,
      };
    });
    expect(
      await fixture.run(['worker', ...args], {
        runtime: {
          ...(await import('@happyvertical/smrt-app-runtime')),
          initializeDeployedApplicationRuntime: initialize as never,
        },
      }),
    ).toBe(0);
    expect(fixture.stdoutJson()).toEqual({
      schemaVersion: 1,
      status: 'ready',
      kind,
      secretValuesIncluded: false,
    });
    expect(events).toEqual(['init:registered', kind, 'start']);
    process.emit('SIGTERM');
    await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    process.removeAllListeners('SIGINT');
    expect(allOutput(fixture)).not.toContain(DB_PASSWORD);
  });
});

describe('smrt app dispatch', () => {
  it('renders help, rejects unknown operations, and loads .env without overriding the shell', async () => {
    const fixture = makeFixture();
    expect(await fixture.run(['help'])).toBe(0);
    expect(fixture.output.stdout.join('')).toContain(
      'Usage: smrt app <operation> [args]',
    );
    expect(await fixture.run(['launch'])).toBe(1);
    expect(fixture.stderrJson()).toMatchObject({
      status: 'error',
      code: 'operation-failed',
      message: 'Unknown app operation: launch',
    });
    writeFileSync(
      join(fixture.app, '.env'),
      `SMRT_APP_ID=from-dotenv\nSMRT_FROM_DOTENV=yes\n`,
    );
    process.env.SMRT_APP_ID = 'shell-app';
    await fixture.run(['doctor']);
    expect(process.env.SMRT_APP_ID).toBe('shell-app');
    expect(process.env.SMRT_FROM_DOTENV).toBe('yes');
  });

  it('fails with the envelope when the application has no package.json', async () => {
    const fixture = makeFixture();
    rmSync(join(fixture.app, 'package.json'));
    expect(await fixture.run(['setup'])).toBe(1);
    expect(fixture.stderrJson()).toMatchObject({
      status: 'error',
      secretValuesIncluded: false,
    });
  });
});
