import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EngineError } from './errors.ts';
import {
  sha256,
  WORKER_BUNDLE_INPUT,
  workerBundleInputDigest,
} from './worker-bundle-recipe.ts';
import {
  resetWorkerSelection,
  selectWorker,
  suppliedWorkerMode,
  workerBundleChecksRun,
} from './worker-select.ts';

// A fake package: dist/engine/app-worker.js, worker-bundle/{app-worker.js,manifest.json}.
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

interface Fake {
  root: string;
  near: URL;
  bundle: string;
  manifest: Record<string, unknown>;
  writeManifest: (m?: Record<string, unknown>) => void;
}

function fakePackage(): Fake {
  const root = mkdtempSync(join(tmpdir(), 'worker-select-'));
  dirs.push(root);
  mkdirSync(join(root, 'dist/engine'), { recursive: true });
  mkdirSync(join(root, 'worker-bundle'));
  writeFileSync(join(root, 'package.json'), '{"version":"1.2.3"}');
  writeFileSync(join(root, WORKER_BUNDLE_INPUT), 'compiled worker');
  const bundle = join(root, 'worker-bundle/app-worker.js');
  writeFileSync(bundle, 'bundled worker');
  const inputs = { [WORKER_BUNDLE_INPUT]: sha256('compiled worker') };
  const manifest: Record<string, unknown> = {
    schema: 1,
    appShellVersion: '1.2.3',
    esbuildVersion: '0.0.0',
    entry: 'app-worker.js',
    inputDigest: workerBundleInputDigest(inputs),
    outputs: { 'app-worker.js': sha256('bundled worker') },
    inputs,
  };
  const fake: Fake = {
    root,
    near: pathToFileURL(join(root, 'dist/engine/index.js')),
    bundle,
    manifest,
    writeManifest: (m = manifest) =>
      writeFileSync(
        join(root, 'worker-bundle/manifest.json'),
        JSON.stringify(m),
      ),
  };
  fake.writeManifest();
  return fake;
}

const source = () => new URL('file:///source/app-worker.ts');
const pick = (f: Fake, mode?: string) =>
  selectWorker({
    near: [f.near],
    source,
    env: mode === undefined ? {} : { SMRT_APP_SHELL_WORKER: mode },
  });

beforeEach(() => resetWorkerSelection());

describe('worker selection (#6349)', () => {
  it('unset and source use the source worker, never looking at the bundle', () => {
    const f = fakePackage();
    expect(pick(f)).toMatchObject({ mode: 'source', reason: 'default' });
    expect(pick(f, 'source')).toMatchObject({
      mode: 'source',
      reason: 'requested',
    });
    expect(workerBundleChecksRun()).toBe(0);
  });

  it('auto and bundle use a valid bundle', () => {
    const f = fakePackage();
    expect(pick(f, 'auto')).toMatchObject({
      mode: 'bundle',
      reason: 'verified',
    });
    expect(pick(f, 'bundle')).toMatchObject({
      mode: 'bundle',
      reason: 'requested',
    });
    expect(pick(f, 'auto').url.toString()).toBe(pathToFileURL(f.bundle).href);
  });

  const cases: Array<[string, string, (f: Fake) => void]> = [
    [
      'missing',
      'missing',
      (f) => rmSync(join(f.root, 'worker-bundle'), { recursive: true }),
    ],
    [
      'manifest-invalid (absent)',
      'manifest-invalid',
      (f) => rmSync(join(f.root, 'worker-bundle/manifest.json')),
    ],
    [
      'manifest-invalid (not JSON)',
      'manifest-invalid',
      (f) => writeFileSync(join(f.root, 'worker-bundle/manifest.json'), '{'),
    ],
    [
      'manifest-invalid (wrong schema)',
      'manifest-invalid',
      (f) => f.writeManifest({ ...f.manifest, schema: 2 }),
    ],
    [
      'manifest-invalid (entry escapes the directory)',
      'manifest-invalid',
      (f) => f.writeManifest({ ...f.manifest, entry: '../app-worker.js' }),
    ],
    [
      'manifest-invalid (inputDigest missing)',
      'manifest-invalid',
      (f) => {
        const { inputDigest: _omit, ...rest } = f.manifest;
        f.writeManifest(rest);
      },
    ],
    [
      'manifest-invalid (inputDigest does not cover inputs)',
      'manifest-invalid',
      (f) => f.writeManifest({ ...f.manifest, inputDigest: sha256('other') }),
    ],
    [
      'manifest-invalid (an input entry was altered)',
      'manifest-invalid',
      (f) =>
        f.writeManifest({
          ...f.manifest,
          inputs: {
            ...(f.manifest.inputs as Record<string, string>),
            'dist/engine/extra.js': sha256('extra'),
          },
        }),
    ],
    [
      'version-mismatch',
      'version-mismatch',
      (f) => f.writeManifest({ ...f.manifest, appShellVersion: '9.9.9' }),
    ],
    [
      'digest-mismatch (entry output changed)',
      'digest-mismatch',
      (f) => writeFileSync(f.bundle, 'tampered'),
    ],
    [
      'digest-mismatch (compiled worker changed: stale bundle)',
      'digest-mismatch',
      (f) => writeFileSync(join(f.root, WORKER_BUNDLE_INPUT), 'newer worker'),
    ],
  ];
  for (const [name, reason, damage] of cases) {
    it(`${name}: auto falls back to source with reason ${reason}`, () => {
      const f = fakePackage();
      damage(f);
      expect(pick(f, 'auto')).toMatchObject({ mode: 'source', reason });
    });
    it(`${name}: strict bundle still refuses`, () => {
      const f = fakePackage();
      damage(f);
      let error: unknown;
      try {
        pick(f, 'bundle');
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(EngineError);
      expect((error as EngineError).code).toBe('refused');
      expect(String(error)).toContain('SMRT_APP_SHELL_WORKER=bundle');
    });
  }

  it('validates once per process across many selections (memoized)', () => {
    const f = fakePackage();
    for (let i = 0; i < 12; i++) pick(f, 'auto');
    expect(workerBundleChecksRun()).toBe(1);
    // The result is memoized, so a later change is not noticed this process.
    writeFileSync(f.bundle, 'tampered');
    expect(pick(f, 'auto').mode).toBe('bundle');
    expect(workerBundleChecksRun()).toBe(1);
  });

  it('logs one structured line per process', () => {
    const f = fakePackage();
    const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    try {
      for (let i = 0; i < 3; i++) pick(f, 'auto');
      expect(write.mock.calls.map((c) => c[0])).toEqual([
        'app-shell worker mode=bundle reason=verified\n',
      ]);
    } finally {
      write.mockRestore();
    }
  });

  it('tries each near candidate and skips one that throws', () => {
    const f = fakePackage();
    const sel = selectWorker({
      near: [
        () => {
          throw new Error('unresolvable');
        },
        pathToFileURL(join(f.root, 'build/server/chunks/x.js')),
        f.near,
      ],
      source,
      env: { SMRT_APP_SHELL_WORKER: 'auto' },
    });
    expect(sel.mode).toBe('bundle');
  });

  it('names the mode of a host-supplied workerUrl', () => {
    expect(
      suppliedWorkerMode(new URL('file:///p/worker-bundle/app-worker.js')),
    ).toEqual({
      mode: 'bundle',
      reason: 'host-supplied',
    });
    expect(suppliedWorkerMode('/p/dist/engine/app-worker.js')).toEqual({
      mode: 'source',
      reason: 'host-supplied',
    });
  });
});
