// An app worker thread does not inherit the process's environment (S2, refs
// #5597). A thread started without `env` gets a copy of `process.env`, which
// on a hosted server holds the database URL and the master key; the thread
// itself holds no database login, so an escape into it must not find them.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { mintSystemPrincipal } from './principal.ts';
import { AppWorker, WORKER_ENV_ALLOW, workerEnv } from './worker-handle.ts';

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const SECRETS = {
  DATABASE_URL: 'postgres://admin:hunter2@db/app',
  SMRT_SECRET_MASTER_KEY: 'master-key-value',
  SMRT_APP_SHELL_METHOD_RUNNER_KEY: 'signing-key',
  AWS_SECRET_ACCESS_KEY: 'aws',
  ANTHROPIC_API_KEY: 'sk-ant',
  HAVE_SQL_PASSWORD: 'pw',
  GITHUB_TOKEN: 'gh',
};

describe('workerEnv', () => {
  it('keeps the named runtime variables and drops everything else', () => {
    const env = workerEnv({
      ...SECRETS,
      NODE_ENV: 'production',
      TZ: 'UTC',
      SMRT_TEST_PGLITE: '1',
      PATH: '/usr/bin',
      HOME: '/root',
    });
    expect(env).toEqual({
      NODE_ENV: 'production',
      TZ: 'UTC',
      SMRT_TEST_PGLITE: '1',
    });
  });

  it('drops a SMRT_TEST_ database URL: only named switches pass', () => {
    expect(
      workerEnv({
        SMRT_TEST_POSTGRES_URL: 'postgres://u:p@h/db',
        SMRT_TEST_POSTGRES_ADMIN_URL: 'postgres://a:p@h/db',
        SMRT_TEST_PGLITE: '1',
      }),
    ).toEqual({ SMRT_TEST_PGLITE: '1' });
  });

  it('forwards only curated, case-insensitive OS inputs on Windows ARM64', () => {
    const supplied = {
      ...SECRETS,
      systemROOT: 'C:\\Windows',
      pathExt: '.COM;.EXE',
      LocalAppData: 'C:\\Users\\Me\\AppData\\Local',
      Path: 'C:\\private',
      SMRT_CUSTODY_PATHS: 'ignored',
      PSModulePath: 'ignored',
    };
    expect(workerEnv(supplied, 'win32', 'arm64')).toEqual({
      SystemRoot: supplied.systemROOT,
      PATHEXT: supplied.pathExt,
      LOCALAPPDATA: supplied.LocalAppData,
    });
    expect(workerEnv(supplied, 'win32', 'x64')).toEqual({});
    expect(workerEnv(supplied, 'linux', 'arm64')).toEqual({});
  });

  it('allows no name that looks like a credential', () => {
    for (const k of WORKER_ENV_ALLOW)
      expect(k, k).not.toMatch(/KEY|SECRET|TOKEN|PASSWORD|URL|DATABASE/);
  });
});

describe('a real worker thread', () => {
  it('sees none of the process secrets, and still sees what it legitimately reads', async () => {
    const saved = { ...process.env };
    Object.assign(process.env, SECRETS, { NODE_ENV: 'test', TZ: 'UTC' });
    try {
      const dataDir = mkdtempSync(join(tmpdir(), 'worker-env-'));
      dirs.push(dataDir);
      const worker = new AppWorker(
        new URL('../test/env-worker.mjs', import.meta.url),
        { dataDir, def: { version: 1, models: {} } as never, version: 1 },
      );
      await worker.ready;
      const names = await worker.call<string[]>(
        'list',
        mintSystemPrincipal(worker.tenantId),
        'x',
      );
      for (const k of Object.keys(SECRETS)) expect(names, k).not.toContain(k);
      expect(names).toContain('NODE_ENV');
      expect(names).toContain('TZ');
      await worker.terminate();
    } finally {
      for (const k of Object.keys(SECRETS)) delete process.env[k];
      Object.assign(process.env, saved);
    }
  }, 30_000);
});
