import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { hostOwner } from '../test/engine-principal.ts';
import { AppHost, bundledWorkerUrl, MemoryVersionStore } from './index.ts';

// The bundle exists after the package build (`tools/bundle-worker.mjs`). The
// whole engine suite also runs against it: `pnpm test:bundled-worker`.
const root = fileURLToPath(new URL('../..', import.meta.url));
// Build it fresh when the compiled engine is there (the package build leaves
// both), so the test never judges a stale bundle. Not under
// SMRT_REQUIRE_WORKER_BUNDLE=1 (`test:bundled-worker`): there every engine test
// runs on the bundle the package build just made, and the rebuild (which
// removes `worker-bundle/` first) would race the other files' worker boots.
if (
  process.env.SMRT_REQUIRE_WORKER_BUNDLE !== '1' &&
  existsSync(join(root, 'dist/engine/app-worker.js'))
)
  spawnSync(process.execPath, [join(root, 'tools/bundle-worker.mjs')], {
    stdio: 'ignore',
  });
const bundle = bundledWorkerUrl();
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

// `pnpm test:bundled-worker` (CI) sets SMRT_REQUIRE_WORKER_BUNDLE=1: a missing
// bundle there is a failure, never a skip (#6349).
it.runIf(process.env.SMRT_REQUIRE_WORKER_BUNDLE === '1')(
  'the worker bundle is built (SMRT_REQUIRE_WORKER_BUNDLE=1)',
  () => {
    expect(bundle, 'run the package build: worker-bundle/ is missing').not.toBe(
      null,
    );
  },
);

describe.skipIf(!bundle)('bundled worker (#5213)', () => {
  it('is found from a host build that inlines the engine, via the package URL', () => {
    // An adapter-node server inlines the engine into build/server/chunks/...,
    // where import.meta.url no longer sits next to the package's dist/.
    const inlined = new URL(
      '../../build/server/chunks/chunks/App2.js',
      import.meta.url,
    );
    expect(bundledWorkerUrl(inlined)).toBeNull();
    const published = new URL(
      '../../dist/engine/app-worker.js',
      import.meta.url,
    );
    expect(bundledWorkerUrl(published)?.href).toBe(bundle?.href);
  });

  it('serves an app, keeping model names (no identifier mangling)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'engine-bundle-'));
    dirs.push(dir);
    const host = await AppHost.open(dir, {
      store: new MemoryVersionStore(),
      workerUrl: bundle as URL,
    });
    try {
      for (const name of ['Chore', 'Chorus'])
        await host.execute(
          hostOwner(host),
          { type: 'defineModel', name, fields: { title: { type: 'text' } } },
          { author: 't' },
        );
      await host.create(hostOwner(host), 'Chore', { title: 'a' });
      await host.create(hostOwner(host), 'Chorus', { title: 'b' });
      expect(await host.list(hostOwner(host), 'Chore')).toHaveLength(1);
      expect(Object.keys(host.describe().models).sort()).toEqual([
        'Chore',
        'Chorus',
      ]);
    } finally {
      await host.close();
    }
  });

  it('has no bare __dirname/__filename use (ESM has neither) (#6349)', () => {
    // The lazy optional peers that read them (bull, bullmq, @google-cloud/tasks,
    // @mlc-ai/web-llm, msgpackr-extract) are external in the recipe, so they
    // resolve from the host install and fail with the stores' own "X is
    // required" message when absent. Only these two are allowed, by content:
    const allowed = [
      // A list of regexes the bundled `jiti`/config scanner tests sources with.
      /^\s*\/__(dirname|filename)\/i,$/,
      // jiti's CommonJS wrapper: the names are parameters it declares itself.
      /function \(exports, require, module, __filename, __dirname, /,
    ];
    const dir = fileURLToPath(new URL('../../worker-bundle/', import.meta.url));
    const found: string[] = [];
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.js')))
      readFileSync(join(dir, f), 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (
            /\b__(dirname|filename)\b/.test(line) &&
            !allowed.some((a) => a.test(line))
          )
            found.push(`${f}:${i + 1}: ${line.trim().slice(0, 100)}`);
        });
    expect(found).toEqual([]);
  });

  it('leaves the lazy optional peers external (#6349)', () => {
    const dir = fileURLToPath(new URL('../../worker-bundle/', import.meta.url));
    const text = readdirSync(dir)
      .filter((n) => n.endsWith('.js'))
      .map((f) => readFileSync(join(dir, f), 'utf8'))
      .join('\n');
    for (const m of [
      'bull',
      'bullmq',
      '@google-cloud/tasks',
      '@mlc-ai/web-llm',
    ])
      expect(text).toContain(`import("${m}")`);
  });

  it('auto mode picks the valid bundle and the host says so (#6349)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'engine-bundle-auto-'));
    dirs.push(dir);
    const before = process.env.SMRT_APP_SHELL_WORKER;
    process.env.SMRT_APP_SHELL_WORKER = 'auto';
    let host: AppHost | undefined;
    try {
      host = await AppHost.open(dir, { store: new MemoryVersionStore() });
      expect(host.workerMode).toEqual({ mode: 'bundle', reason: 'verified' });
    } finally {
      if (before === undefined) delete process.env.SMRT_APP_SHELL_WORKER;
      else process.env.SMRT_APP_SHELL_WORKER = before;
      await host?.close();
    }
  });

  it('bundle mode (SMRT_APP_SHELL_WORKER=bundle) runs an app: one write, one read, on the bundle', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'engine-bundle-mode-'));
    dirs.push(dir);
    const before = process.env.SMRT_APP_SHELL_WORKER;
    process.env.SMRT_APP_SHELL_WORKER = 'bundle';
    let host: AppHost | undefined;
    try {
      host = await AppHost.open(dir, { store: new MemoryVersionStore() });
    } finally {
      if (before === undefined) delete process.env.SMRT_APP_SHELL_WORKER;
      else process.env.SMRT_APP_SHELL_WORKER = before;
    }
    try {
      // The host chose the bundle (no workerUrl given) ...
      const url = (host as unknown as { workerUrl: URL }).workerUrl;
      expect(fileURLToPath(url)).toBe(fileURLToPath(bundle as URL));
      await host.execute(
        hostOwner(host),
        {
          type: 'defineModel',
          name: 'Chore',
          fields: { title: { type: 'text' } },
        },
        { author: 't' },
      );
      await host.create(hostOwner(host), 'Chore', { title: 'written' });
      expect(
        (await host.list(hostOwner(host), 'Chore')).map((r) => r.title),
      ).toEqual(['written']);
    } finally {
      await host.close();
    }
  });

  it('the worker thread really loads the bundle, not the engine modules', () => {
    const dir = mkdtempSync(join(tmpdir(), 'engine-bundle-loads-'));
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
        join(root, 'test-support/worker-loads-child.ts'),
        fileURLToPath(bundle as URL),
        dir,
        'plain',
      ],
      {
        env: { ...process.env, SMRT_LOAD_LOG: log },
        encoding: 'utf8',
        timeout: 120_000,
      },
    );
    expect(r.status, r.stderr.slice(-2000)).toBe(0);
    const urls = readFileSync(log, 'utf8').split('\n').filter(Boolean);
    expect(urls.some((u) => u.includes('/worker-bundle/'))).toBe(true);
    expect(urls.some((u) => u.endsWith('/engine/app-runtime.ts'))).toBe(false);
    expect(urls.some((u) => u.endsWith('/engine/app-runtime.js'))).toBe(false);
  }, 150_000);
});
