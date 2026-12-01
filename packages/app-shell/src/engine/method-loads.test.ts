// A host with nowhere to run method code never loads the sandbox and never
// hands the method's text to the `Function` constructor (S2, refs #5597); a
// host with the in-process executor does (the control).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../..', import.meta.url));
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function run(mode: 'refused' | 'in-process' | 'remote') {
  const dir = mkdtempSync(join(tmpdir(), 'method-loads-'));
  dirs.push(dir);
  const log = join(dir, 'loads.log');
  writeFileSync(log, '');
  const r = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--import',
      join(root, 'test-support/load-recorder.mjs'),
      join(root, 'test-support/method-loads-child.ts'),
      mode,
      dir,
    ],
    {
      env: { ...process.env, SMRT_LOAD_LOG: log },
      encoding: 'utf8',
      timeout: 120_000,
    },
  );
  expect(r.status, r.stderr.slice(-2000)).toBe(0);
  const line = r.stdout.split('\n').find((l) => l.startsWith('RESULT '));
  return {
    urls: readFileSync(log, 'utf8').split('\n').filter(Boolean),
    ...(JSON.parse((line ?? 'RESULT {}').slice(7)) as {
      hits: number;
      outcome: string;
    }),
  };
}
const sandbox = (urls: string[]) =>
  urls.filter((u) => /quickjs|\/engine\/sandbox\.ts/.test(u));

describe('method code and the module graph', () => {
  it('a refusing host loads neither the sandbox nor QuickJS, and no V8 compile sees user text', () => {
    const r = run('refused');
    expect(r.outcome).toMatch(/^refused:/);
    expect(sandbox(r.urls)).toEqual([]);
    expect(r.hits).toBe(0);
  }, 150_000);

  it('the remote executor adds and runs a method without loading the sandbox or handing text to V8', () => {
    const r = run('remote');
    expect(r.outcome).toBe('added:from the runner');
    expect(sandbox(r.urls)).toEqual([]);
    expect(r.hits).toBe(0);
  }, 150_000);

  it('control: the in-process host loads the sandbox (and its V8 check sees the text)', () => {
    const r = run('in-process');
    expect(r.outcome).toBe('added');
    expect(sandbox(r.urls).length).toBeGreaterThan(0);
    expect(r.hits).toBeGreaterThan(0);
  }, 150_000);
});
